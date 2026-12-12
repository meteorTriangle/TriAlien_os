// 調校設定檔（16-M，KiCad 10.0.8：Board Setup › Design Rules › Tuning Profiles）：.kicad_pro 的
// tuning_profiles.tuning_profiles_impedance_geometric，網路類別的 tuning_profile 指定用哪一個。
// 寫法照 KiCad 存出的檔（rec-pcb79 tp1／tp2）：
//   {enable_time_domain_tuning, layer_entries: [{bottom_reference_layer, delay, diff_pair_gap, signal_layer, top_reference_layer, width}],
//    profile_name, target_impedance, type (0 Single／1 Differential), via_overrides: [{delay, signal_layer_from, signal_layer_to,
//    via_layer_from, via_layer_to}], via_prop_delay}
// 單位：線寬、間距是 nm；Unit Delay 與過孔的全域延遲是 as/mm（畫面上 70 ps/cm → 7000000）；過孔覆寫的延遲是 as（5 ps → 5000000）；
// 參考層沒有時是 "UNDEFINED"（畫面上 <None>）。鍵依字母順序（KiCad 的 JSON 設定檔都這樣存）。
import { netclassResolver } from './teardrop';

export interface TuningLayerEntry {
  signal: string;
  /** 參考層；沒有時 ''（檔案裡 UNDEFINED）。 */
  top: string;
  bottom: string;
  /** mm */
  width: number;
  /** mm（Differential 才顯示） */
  gap: number;
  /** ps/mm */
  delay: number;
}

export interface ViaOverride {
  sigFrom: string;
  sigTo: string;
  viaFrom: string;
  viaTo: string;
  /** ps */
  delay: number;
}

export interface TuningProfileDef {
  name: string;
  /** 0 Single、1 Differential */
  type: number;
  targetImpedance: number;
  timeDomain: boolean;
  layers: TuningLayerEntry[];
  /** 過孔的全域延遲，ps/mm */
  viaDelay: number;
  overrides: ViaOverride[];
}

const NONE = 'UNDEFINED';
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const ref = (v: unknown): string => (str(v) === NONE ? '' : str(v));
/** 檔案的整數（nm、as） → mm、ps */
const fromInt = (v: unknown): number => num(v) / 1e6;
/** mm、ps → 檔案的整數 */
const toInt = (v: number): number => Math.round(v * 1e6);

export function readTuningProfile(p: Record<string, unknown>): TuningProfileDef {
  return {
    name: str(p.profile_name),
    type: num(p.type),
    targetImpedance: num(p.target_impedance),
    timeDomain: p.enable_time_domain_tuning !== false,
    layers: (Array.isArray(p.layer_entries) ? p.layer_entries : []).map((e) => {
      const o = obj(e);
      return { signal: str(o.signal_layer), top: ref(o.top_reference_layer), bottom: ref(o.bottom_reference_layer), width: fromInt(o.width), gap: fromInt(o.diff_pair_gap), delay: fromInt(o.delay) };
    }),
    viaDelay: fromInt(p.via_prop_delay),
    overrides: (Array.isArray(p.via_overrides) ? p.via_overrides : []).map((e) => {
      const o = obj(e);
      return { sigFrom: str(o.signal_layer_from), sigTo: str(o.signal_layer_to), viaFrom: str(o.via_layer_from), viaTo: str(o.via_layer_to), delay: fromInt(o.delay) };
    }),
  };
}

/** .kicad_pro（物件）裡的全部設定檔。 */
export function readTuningProfiles(project: unknown): TuningProfileDef[] {
  const list = obj(obj(project).tuning_profiles).tuning_profiles_impedance_geometric;
  return (Array.isArray(list) ? list : []).map((p) => readTuningProfile(obj(p)));
}

/** 寫回 .kicad_pro 的樣子（鍵的順序照 KiCad）。 */
export function tuningProfileJson(p: TuningProfileDef): Record<string, unknown> {
  return {
    enable_time_domain_tuning: p.timeDomain,
    layer_entries: p.layers.map((e) => ({
      bottom_reference_layer: e.bottom || NONE,
      delay: toInt(e.delay),
      diff_pair_gap: toInt(e.gap),
      signal_layer: e.signal,
      top_reference_layer: e.top || NONE,
      width: toInt(e.width),
    })),
    profile_name: p.name,
    target_impedance: p.targetImpedance,
    type: p.type,
    via_overrides: p.overrides.map((o) => ({
      delay: toInt(o.delay),
      signal_layer_from: o.sigFrom,
      signal_layer_to: o.sigTo,
      via_layer_from: o.viaFrom,
      via_layer_to: o.viaTo,
    })),
    via_prop_delay: toInt(p.viaDelay),
  };
}

/** 網路 → 它的網路類別指定的設定檔（沒有指定、找不到時 undefined）。 */
export function tuningProfileResolver(project: unknown): (net: string) => TuningProfileDef | undefined {
  const profiles = new Map(readTuningProfiles(project).map((p) => [p.name, p]));
  const classOf = netclassResolver(project);
  const ns = obj(obj(project).net_settings);
  // net_settings 版本 < 5（KiCad 9 以前）時 KiCad 讀檔移轉會清掉 tuning_profile（rec-pcb80：延遲全是 0.00 ps）
  if (num(obj(ns.meta).version, 5) < 5) return () => undefined;
  const classes = ns.classes;
  const profOfClass = new Map<string, string>();
  for (const c of Array.isArray(classes) ? classes : []) {
    const o = obj(c);
    profOfClass.set(str(o.name), str(o.tuning_profile));
  }
  return (net) => {
    if (!profiles.size) return undefined;
    // 多個類別（逗號分隔）時取第一個有指定設定檔的（推定）；都沒有時用 Default 的（有效網路類別由 Default 補空欄，tdvar power）
    for (const c of [...classOf(net).split(','), 'Default']) {
      const p = profiles.get(profOfClass.get(c.trim()) ?? '');
      if (p) return p;
    }
    return undefined;
  };
}

// ── 延遲（16-M2）───────────────────────────────────────────
// 由 kicad-cli 10.0.8 的 DRC（.kicad_dru 的 length 規則用 ps，報告印出實際延遲）歸納（scratch 的 tdvar.py 變體）：
// · 走線：各層的走線長度（與 Net Inspector 的 Track Length 相同，伸進焊盤／過孔的部分已改直）× 該層的 Unit Delay；
//   設定檔沒有這一層時是 0（nob：B.Cu 的 5 mm 不算）。
// · 過孔：符合覆寫（訊號層、過孔層的起訖，不分方向）時是覆寫的延遲；否則是過孔長度（Via Length）× 全域延遲（base／via5）。
// · 焊盤：(die_delay ps) 的和；die_length 不影響延遲（die）。
// · 設定檔停用時域（enable_time_domain_tuning no）或網路沒有設定檔時全部是 0（notd）。
// · 網路類別：KiCad 的有效網路類別會用 Default 補沒填的欄位，所以類別沒指定設定檔時用 Default 的（power：L1 改成 Power 類別
//   延遲不變）；net_settings 的版本小於 5 時 KiCad 移轉會清掉 tuning_profile（見 tuningProfileResolver）。

/** 這一層每 mm 的延遲（ps）；沒有設定時 0。 */
export function layerDelay(p: TuningProfileDef | undefined, layer: string): number {
  if (!p?.timeDomain) return 0;
  return p.layers.find((e) => e.signal === layer)?.delay ?? 0;
}

const samePair = (a: string, b: string, c: string, d: string): boolean => (a === c && b === d) || (a === d && b === c);

/** 一個過孔的延遲（ps）：sig 是它連到的最上、最下的訊號層，span 是過孔的起訖層，len 是過孔長度（mm）。 */
export function viaDelay(p: TuningProfileDef | undefined, len: number, sig: readonly [string, string] | null, span: readonly [string, string]): number {
  if (!p?.timeDomain) return 0;
  if (sig) for (const o of p.overrides) if (samePair(o.sigFrom, o.sigTo, sig[0], sig[1]) && samePair(o.viaFrom, o.viaTo, span[0], span[1])) return o.delay;
  return len * p.viaDelay;
}
