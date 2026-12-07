import { buildGraph, type GItem, type GNet, type SchGraph } from './graph';
import { PIN_TYPES, PIN_TYPE_LABEL, defaultErcSettings, type ErcSettings } from './erc-settings';
import { ercItem, type ErcReport, type ErcViolation } from './erc-types';
import { Collector, placedSymbols, type ErcContext, type ErcEnv } from './erc-core';
import { checkLabelsAndWires } from './erc-wires';
import { checkSheets, checkSymbols } from './erc-symbols';

export type { ErcContext } from './erc-core';

export interface ErcOptions {
  settings?: ErcSettings;
  context?: ErcContext;
  /** 已建立的連通圖（省略時由 `design` 建立）。 */
  graph?: SchGraph;
  /** 報告的 `source` 欄位。 */
  source?: string;
}

const typeIdx = (t: string): number => {
  const i = PIN_TYPES.indexOf(t as (typeof PIN_TYPES)[number]);
  return i < 0 ? PIN_TYPES.indexOf('unspecified') : i;
};

const NO_DRIVE = new Set(['input', 'power_in', 'unspecified', 'no_connect', 'free']);

/** 執行 ERC。結果的項目模型與 `kicad-cli sch erc --format json` 相容。 */
export function runErc(graph: SchGraph, opts: ErcOptions = {}): ErcReport {
  const settings = opts.settings ?? defaultErcSettings();
  const c = new Collector(settings);
  const env: ErcEnv = { graph, settings, ctx: opts.context ?? {}, placed: placedSymbols(graph), c };
  checkPins(env);
  checkLabelsAndWires(env);
  checkSymbols(env);
  checkSheets(env);

  const sheets = graph.design.sheets.map((s) => ({ path: s.namePath, uuidPath: s.instancePath, violations: [] as ErcViolation[] }));
  for (const v of c.out) {
    v.excluded = settings.exclusions.includes(violationKey(v));
    sheets[v.sheet.index]!.violations.push(v);
  }
  return { source: opts.source ?? graph.design.rootFile, date: new Date().toISOString().slice(0, 19), kicadVersion: '10.0.8', violations: c.out, sheets };
}

/** 排除清單使用的鍵：`類型|x;y;uuid|…`（座標以 1e-4 mm 為單位取整）。 */
export function violationKey(v: ErcViolation): string {
  return [v.type, ...v.items.map((i) => `${Math.round(i.pos.x * 1e4)};${Math.round(i.pos.y * 1e4)};${i.uuid}`)].join('|');
}

export function ercFromDesign(design: SchGraph['design'], opts: ErcOptions = {}): ErcReport {
  return runErc(opts.graph ?? buildGraph(design), opts);
}

const posKey = (it: GItem): string => `${it.sheet.index}:${Math.round(it.at.x * 1e4)},${Math.round(it.at.y * 1e4)}`;

function checkPins({ graph, settings, c }: ErcEnv): void {
  const root = graph.design.sheets[0]!;
  const reportedNotConnected = new Set<string>();
  for (const sub of graph.subs) {
    if (sub.virtual || sub.bus) continue;
    const pins = sub.items.filter((i) => i.kind === 'pin');
    const sheetPins = sub.items.filter((i) => i.kind === 'sheetpin');
    const labels = sub.items.filter((i) => i.kind === 'label' || i.kind === 'global' || i.kind === 'hier');
    const ncs = sub.items.filter((i) => i.kind === 'noconnect');
    const hasOther = labels.length > 0 || sheetPins.length > 0;

    for (const nc of ncs) {
      const at = pins.filter((p) => Math.abs(p.at.x - nc.at.x) < 1e-3 && Math.abs(p.at.y - nc.at.y) < 1e-3);
      if (at.length > 0) {
        // no-connect 在腳位上：同一組相連物件內其他位置的腳位代表「被接上了」
        for (const p of pins) if (!at.includes(p)) c.add('no_connect_connected', 'A pin with a "no connection" flag is connected', [ercItem(p), ercItem(nc)], nc.sheet);
      } else if (pins.length === 0 && !hasOther) c.add('no_connect_dangling', 'Unconnected "no connection" flag', [ercItem(nc)], nc.sheet);
    }
    if (ncs.length > 0) continue;

    for (const p of pins) {
      const pin = p.pin!;
      if (pin.type === 'no_connect' || pin.type === 'free') continue;
      if (pin.implicitNet !== undefined && !pin.isPowerSymbol) {
        // 隱藏的電源腳位用隱含的網路名稱和同名網路相連（D12A-84，kicad-cli 實測）：整個網路上沒有別的腳位（電源符號的腳位不算）、
        // 標籤或圖紙腳位時才算沒接。同名的隱藏腳位、可見腳位、全域標籤都算接上。
        const net = graph.nets[sub.net];
        if (!net || net.bus || net.labels.length > 0) continue;
        if (net.pins.some((o) => o !== p && !o.pin!.isPowerSymbol)) continue;
        if (net.subs.some((si) => graph.subs[si]!.items.some((i) => i.kind === 'sheetpin'))) continue;
      } else {
        // 電源符號的腳位只有接到電源符號以外的東西才算連接
        const otherPins = pins.filter((o) => o !== p && (!pin.isPowerSymbol || !o.pin!.isPowerSymbol));
        if (otherPins.length > 0 || hasOther) continue;
      }
      const k = posKey(p);
      if (reportedNotConnected.has(k)) continue;
      reportedNotConnected.add(k);
      c.add('pin_not_connected', 'Pin not connected', [ercItem(p)], p.sheet);
    }
    for (const sp of sheetPins) {
      if (sub.items.length === 1) c.add('pin_not_connected', 'Pin not connected', [ercItem(sp)], sp.sheet);
    }
    for (const l of labels) {
      if (l.kind === 'hier' && l.sheet.parent === undefined) {
        c.add('pin_not_connected', `Hierarchical label '${l.text ?? ''}' in root sheet cannot be connected to non-existent parent sheet`, [ercItem(l)], root);
      }
    }
  }
  for (const net of graph.nets) {
    if (net.bus || net.pins.length === 0) continue;
    pinToPin(net, settings, c);
    if (!net.subs.some((si) => graph.subs[si]!.items.some((i) => i.kind === 'noconnect'))) notDriven(net, c);
  }
}

/**
 * KiCad 把同一個 net 的腳位依型別排序（`unspecified` 排最後），每個腳位只和排在它前面、有衝突的腳位配成一對（每個腳位最多報一次）。
 * kicad-cli 輸出的規律：每個「前面存在衝突者」的腳位恰好一對；配對對象偏好同一組相連物件內的腳位。
 * 同一個 net 內選到哪個腳位取決於 KiCad 內部的指標順序，無法由輸出還原，所以配對對象只能近似（數量一致，型別組合約 85% 一致）。
 */
function pinOrder(t: string): number {
  return t === 'unspecified' ? 100 : typeIdx(t);
}

function pinToPin(net: GNet, settings: ErcSettings, c: Collector): void {
  const pins = net.pins.map((p, i) => ({ p, i })).sort((a, b) => pinOrder(a.p.pin!.type) - pinOrder(b.p.pin!.type) || a.i - b.i).map((x) => x.p);
  const label = (t: string): string => PIN_TYPE_LABEL[t] ?? t;
  const level = (a: GItem, b: GItem): number => settings.pinMap[typeIdx(a.pin!.type)]![typeIdx(b.pin!.type)]!;
  for (let i = 1; i < pins.length; i++) {
    const ref = pins[i]!;
    const earlier = pins.slice(0, i).filter((t) => level(ref, t) !== 0);
    if (earlier.length === 0) continue;
    const test = earlier.find((t) => t.sub === ref.sub) ?? earlier[0]!;
    c.add('pin_to_pin', `Pins of type ${label(ref.pin!.type)} and ${label(test.pin!.type)} are connected`, [ercItem(ref), ercItem(test)], ref.sheet, level(ref, test) === 2 ? 'error' : undefined);
  }
}

/**
 * 每個 net 只報一次：排序後最後一個需要驅動的腳位（input 或 power_in）決定報告種類；
 * power_in 需要 power_out；input 需要 output、bidirectional、passive… 等（unspecified、input、power_in 不算驅動）。
 */
function notDriven(net: GNet, c: Collector): void {
  const pins = net.pins.map((p, i) => ({ p, i })).sort((a, b) => pinOrder(a.p.pin!.type) - pinOrder(b.p.pin!.type) || a.i - b.i).map((x) => x.p);
  let needs: GItem | undefined;
  for (const p of pins) if (p.pin!.type === 'input' || p.pin!.type === 'power_in') needs = p;
  if (!needs) return;
  if (needs.pin!.type === 'power_in') {
    if (!pins.some((p) => p.pin!.type === 'power_out')) c.add('power_pin_not_driven', 'Input Power pin not driven by any Output Power pins', [ercItem(needs)], needs.sheet);
  } else if (!pins.some((p) => !NO_DRIVE.has(p.pin!.type))) c.add('pin_not_driven', 'Input pin not driven by any Output pins', [ercItem(needs)], needs.sheet);
}
