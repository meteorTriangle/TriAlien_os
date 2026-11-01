import type { ErcReport, ErcViolation } from './erc-types';

/** `kicad-cli sch erc --format json` 的輸出結構（只列出比對用到的欄位）。 */
export interface KicadErcJson {
  $schema?: string;
  coordinate_units?: string;
  date?: string;
  kicad_version?: string;
  source?: string;
  sheets: { path: string; uuid_path: string; violations: KicadErcViolation[] }[];
}

export interface KicadErcViolation {
  type: string;
  severity: string;
  description: string;
  excluded?: boolean;
  items: { description: string; pos: { x: number; y: number }; uuid: string }[];
}

const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** 轉成與 kicad-cli 相同結構的 JSON 物件。 */
export function ercToKicadJson(report: ErcReport): KicadErcJson {
  const v = (x: ErcViolation): KicadErcViolation => {
    const o: KicadErcViolation = { description: x.description, items: x.items.map((i) => ({ description: i.description, pos: { x: r4(i.pos.x), y: r4(i.pos.y) }, uuid: i.uuid })), severity: x.severity, type: x.type };
    if (x.excluded) o.excluded = true;
    return o;
  };
  return {
    $schema: 'https://schemas.kicad.org/erc.v1.json',
    coordinate_units: 'mm',
    date: report.date,
    kicad_version: report.kicadVersion,
    sheets: report.sheets.map((s) => ({ path: s.path, uuid_path: s.uuidPath, violations: s.violations.map(v) })),
    source: report.source,
  };
}

export interface ErcTypeStat {
  type: string;
  oracle: number;
  ours: number;
  /** 以「類型＋項目 uuid 集合」配對成功的數量。 */
  matched: number;
}

export interface ErcDiff {
  perType: ErcTypeStat[];
  onlyOracle: { sheet: string; v: KicadErcViolation }[];
  onlyOurs: { sheet: string; v: KicadErcViolation }[];
  /** 配對成功但嚴重度、位置或所在圖紙不同的數量。 */
  fieldMismatch: { key: string; what: string }[];
}

export interface CompareOptions {
  ignoreTypes?: ReadonlySet<string>;
  /** 回傳項目（uuid）所在的 net 編號；提供時，`NET_LEVEL_TYPES` 以「類型＋net」配對（kicad-cli 在同一個 net 內選哪個腳位無法由輸出推得）。 */
  netOfUuid?: (uuid: string) => string | undefined;
}

/** kicad-cli 在 net 內挑哪個腳位／哪一對腳位來報告取決於內部的指標順序，所以這幾種以 net 為單位比對。 */
export const NET_LEVEL_TYPES: ReadonlySet<string> = new Set(['pin_not_driven', 'power_pin_not_driven', 'multiple_net_names', 'same_local_global_label', 'pin_to_pin']);

function makeSig(opts: CompareOptions): (v: KicadErcViolation) => string {
  return (v) => {
    // 「四個項目相連」的訊息本身含座標；kicad-cli 從這個點的四個以上連接點挑哪兩個當代表取決於內部順序
    if (v.type === 'four_way_junction') return `${v.type}|${v.description}`;
    if (opts.netOfUuid && NET_LEVEL_TYPES.has(v.type)) {
      const n = opts.netOfUuid(v.items[0]?.uuid ?? '');
      if (n !== undefined) return `${v.type}|net:${n}|${v.description}`;
    }
    return `${v.type}|${v.items.map((i) => i.uuid || `${r4(i.pos.x)};${r4(i.pos.y)}`).sort().join(',')}`;
  };
}

/** 比對我們的 ERC 與 kicad-cli 的輸出（`ignoreTypes`：不比對的類型）。 */
export function compareErc(oracle: KicadErcJson, mine: KicadErcJson, opts: CompareOptions = {}): ErcDiff {
  const ignoreTypes = opts.ignoreTypes ?? new Set<string>();
  const sig = makeSig(opts);
  const flat = (j: KicadErcJson): { sheet: string; v: KicadErcViolation }[] =>
    j.sheets.flatMap((s) => s.violations.filter((v) => !ignoreTypes.has(v.type)).map((v) => ({ sheet: s.path, v })));
  const o = flat(oracle);
  const m = flat(mine);
  const om = new Map<string, { sheet: string; v: KicadErcViolation }[]>();
  for (const x of o) {
    const k = sig(x.v);
    if (!om.has(k)) om.set(k, []);
    om.get(k)!.push(x);
  }
  const types = new Map<string, ErcTypeStat>();
  const stat = (t: string): ErcTypeStat => {
    let s = types.get(t);
    if (!s) types.set(t, (s = { type: t, oracle: 0, ours: 0, matched: 0 }));
    return s;
  };
  for (const x of o) stat(x.v.type).oracle++;
  const onlyOurs: ErcDiff['onlyOurs'] = [];
  const fieldMismatch: ErcDiff['fieldMismatch'] = [];
  for (const x of m) {
    stat(x.v.type).ours++;
    const k = sig(x.v);
    const cand = om.get(k);
    if (cand && cand.length > 0) {
      const y = cand.shift()!;
      stat(x.v.type).matched++;
      if (y.v.severity !== x.v.severity) fieldMismatch.push({ key: k, what: `severity ${y.v.severity} vs ${x.v.severity}` });
      if (y.sheet !== x.sheet) fieldMismatch.push({ key: k, what: `sheet ${y.sheet} vs ${x.sheet}` });
      if (y.v.description !== x.v.description) fieldMismatch.push({ key: k, what: `description "${y.v.description}" vs "${x.v.description}"` });
      const pos = (v: KicadErcViolation): string => v.items.map((i) => `${r4(i.pos.x)};${r4(i.pos.y)}`).join(' ');
      if (pos(y.v) !== pos(x.v)) fieldMismatch.push({ key: k, what: `pos ${pos(y.v)} vs ${pos(x.v)}` });
    } else onlyOurs.push(x);
  }
  const onlyOracle = [...om.values()].flat();
  return { perType: [...types.values()].sort((a, b) => a.type.localeCompare(b.type)), onlyOracle, onlyOurs, fieldMismatch };
}
