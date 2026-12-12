// KiCad 10.0.8 存電路板時的物件順序（15-C，D15-5）。由 `scripts/kicad-oracle/sortlab.py` 的 10 塊亂數板
// （刻意讓前幾個比較條件相同）與 KiCad 範例板歸納，`save-order.test.ts` 把 KiCad 存出的檔打亂後用這裡的排序還原比對。
// 只排 KiCad 10 格式（version ≥ 20260206）的板：舊格式 KiCad 存檔時會整個升級，我們不模擬，保留原順序。
//
// 頂層：封裝、板面圖形（形狀、文字、標註、對位標記）、走線、覆銅區；群組等其他節點留在後面。
// - 封裝：（層編號、uuid）
// - 形狀：（層、起點、終點、形狀種類、頂點、線寬、uuid）；圓的起點是圓心，多邊形的起點與終點都當 (0, 0)，貝茲是第一與最後的控制點
// - 板面文字：（層、字高、字寬、角度、x、y、字串、uuid）
// - 標註：（種類 對齊 < 引線 < 圓心 < 半徑 < 正交、層、uuid）；對位標記：（層、uuid）
// - 走線：（網路代碼、層、種類 線段 < 過孔 < 弧、uuid）；過孔的層是第一個；網路代碼是讀檔時首次出現的順序，沒有網路是 0
// - 覆銅區：（層編號由小到大排的清單，逐一比較、uuid）
// 封裝內：圖形（層、種類、絕對起點、絕對終點、絕對頂點、線寬、uuid）、文字（層、絕對位置、字串）、焊盤（編號自然排序、局部位置）；
// 欄位（property）維持原順序。
import { SList, Sym } from '@webos/eda-core';
import { nm, rotNm, type Pt } from './kicad-num';
import { boardLayers, type BoardLayers } from './board-edit';

export const KICAD10_BOARD_VERSION = 20260206;

type Key = (number | string | number[])[];

function cmpKey(a: Key, b: Key): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (Array.isArray(x) && Array.isArray(y)) {
      for (let j = 0; j < Math.min(x.length, y.length); j++) if (x[j] !== y[j]) return x[j]! < y[j]! ? -1 : 1;
      if (x.length !== y.length) return x.length - y.length;
      continue;
    }
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

/** KiCad 的自然排序：數字段比數值，其他段比碼位（大小寫有別）。 */
export function naturalCompare(a: string, b: string): number {
  const ra = a.match(/\d+|\D+/g) ?? [];
  const rb = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
    const x = ra[i]!;
    const y = rb[i]!;
    const dx = /^\d/.test(x);
    const dy = /^\d/.test(y);
    if (dx && dy) {
      const nx = x.replace(/^0+(?=\d)/, '');
      const ny = y.replace(/^0+(?=\d)/, '');
      if (nx.length !== ny.length) return nx.length - ny.length;
      if (nx !== ny) return nx < ny ? -1 : 1;
      continue;
    }
    if (x !== y) return x < y ? -1 : 1;
  }
  return ra.length - rb.length;
}

/** 網路代碼：檔案裡 `(net "名稱")` 首次出現的順序（1 起算），沒有網路是 0。讀檔時算一次，之後新網路往後排。 */
export function netCodes(root: SList): Map<string, number> {
  const out = new Map<string, number>([['', 0]]);
  const walk = (n: SList): void => {
    for (const c of n.lists()) {
      if (c.head === 'net' && typeof c.items[1] === 'string' && c.items.length === 2) {
        if (!out.has(c.items[1])) out.set(c.items[1], out.size);
      } else if (c.head !== 'pts' && c.head !== 'filled_polygon' && c.head !== 'effects' && c.head !== 'stroke') walk(c);
    }
  };
  walk(root);
  return out;
}

const uuidOf = (n: SList): string => n.text('uuid') ?? '';
const layerId = (L: BoardLayers, n: SList): number => L.ids.get(n.text('layer') ?? '') ?? 999;
const ptOf = (n: SList | undefined): number[] => (n ? [nm(n.argNum(0)), nm(n.argNum(1))] : [0, 0]);

function ptsOf(n: SList | undefined): number[] {
  if (!n) return [];
  const xy = n.compactXY;
  if (xy) return Array.from(xy, (v) => nm(v));
  return n.lists().flatMap((p) => (p.head === 'xy' ? ptOf(p) : []));
}

const SHAPE_TYPE: Record<string, number> = { line: 0, rect: 1, arc: 2, circle: 3, poly: 4, curve: 5, bbox: 1 };

/** 形狀的（起點、終點、種類、頂點、線寬）；`f` 把局部座標轉成絕對座標（封裝內）。 */
function shapeParts(n: SList, f: (p: number[]) => number[] = (p) => p): { s: number[]; e: number[]; t: number; pts: number[]; w: number } {
  const kind = n.head.endsWith('_text_box') ? (n.child('pts') ? 'poly' : 'rect') : n.head.replace(/^(gr|fp)_/, '');
  const t = SHAPE_TYPE[kind] ?? 9;
  const w = nm(n.child('stroke')?.num('width', 0) ?? n.num('width', 0));
  const ptsRaw = ptsOf(n.child('pts'));
  const pts: number[] = [];
  for (let i = 0; i < ptsRaw.length; i += 2) pts.push(...f([ptsRaw[i]!, ptsRaw[i + 1]!]));
  let s: number[];
  let e: number[];
  if (kind === 'circle') [s, e] = [f(ptOf(n.child('center'))), f(ptOf(n.child('end')))];
  else if (kind === 'poly') [s, e] = [f([0, 0]), f([0, 0])];
  else if (kind === 'curve') [s, e] = [pts.slice(0, 2), pts.slice(-2)];
  else [s, e] = [f(ptOf(n.child('start'))), f(ptOf(n.child('end')))];
  const mid = n.child('mid');
  return { s, e, t, pts: kind === 'arc' && mid ? f(ptOf(mid)) : pts, w };
}

function fontSize(n: SList): number[] {
  const s = n.child('effects')?.child('font')?.child('size');
  return s ? [nm(s.argNum(0)), nm(s.argNum(1))] : [0, 0];
}

const angleOf = (at: SList | undefined): number => {
  const a = at?.items[3];
  return typeof a === 'number' ? a : a instanceof Sym ? Number(a.text) || 0 : 0;
};

const SHAPES = new Set(['gr_line', 'gr_rect', 'gr_circle', 'gr_arc', 'gr_poly', 'gr_curve', 'gr_bbox']);
/**
 * 圖形類裡的種類順序。point、table、barcode 都存在圖形之後、走線之前（rec-pcb9／pcb10 point、table、barcode，
 * 各只有一個樣本）；它們彼此、與標註之間的順序沒有量過，table 3、point 6、barcode 7 是推定。
 */
const DRAW_RANK: Record<string, number> = { gr_text: 1, gr_text_box: 2, table: 3, dimension: 4, target: 5, point: 6, barcode: 7 };
const TRACK_TYPE: Record<string, number> = { segment: 0, via: 1, arc: 2 };
/** 標註先依種類（editlab 實測：對齊 < 引線 < 圓心 < 半徑 < 正交），同種再依層與 uuid。 */
const DIM_TYPE: Record<string, number> = { aligned: 0, leader: 1, center: 2, radial: 3, orthogonal: 4 };

/** 頂層節點的類別（0 封裝、1 圖形、2 走線、3 覆銅區），其他回傳 -1。 */
/** 存檔時會排序的頂層物件（封裝、板面圖形、走線、覆銅、群組）；表頭（general、layers、setup…）不算。 */
export const isBoardItem = (n: SList): boolean => topClass(n) >= 0;

function topClass(n: SList): number {
  if (n.head === 'footprint') return 0;
  if (SHAPES.has(n.head) || n.head in DRAW_RANK) return 1;
  if (n.head in TRACK_TYPE) return 2;
  if (n.head === 'zone') return 3;
  // 群組在所有物件之後、依 uuid 排序（rec-pcb29 grpdup：0936…、3096… 兩個群組）
  if (n.head === 'group') return 4;
  // generated（tuning pattern，16-K）：存在走線之後、檔尾的 embedded_fonts 之前（rec-pcb74 t30）；和群組、覆銅的先後沒有量過，
  // 放在最後、依 uuid（推定）
  if (n.head === 'generated') return 5;
  return -1;
}

function topKey(n: SList, L: BoardLayers, nets: Map<string, number>): Key {
  const cls = topClass(n);
  const u = uuidOf(n);
  if (cls === 0) return [0, layerId(L, n), u];
  if (cls === 1) {
    if (SHAPES.has(n.head)) {
      const p = shapeParts(n);
      return [1, 0, layerId(L, n), p.s, p.e, p.t, p.pts, p.w, u];
    }
    if (n.head === 'gr_text_box') {
      // 文字框比照圖形（矩形或多邊形）：items-flip-tb、items-flip-lr、items-flip-tb+items-rot30 實測
      const p = shapeParts(n);
      return [1, DRAW_RANK.gr_text_box!, layerId(L, n), p.s, p.e, p.t, p.pts, p.w, u];
    }
    if (n.head === 'gr_text') {
      const at = n.child('at');
      return [1, 1, layerId(L, n), fontSize(n), angleOf(at), ptOf(at), n.argText(0) ?? '', u];
    }
    if (n.head === 'dimension') return [1, DRAW_RANK.dimension!, DIM_TYPE[n.text('type') ?? ''] ?? 9, layerId(L, n), u];
    return [1, DRAW_RANK[n.head]!, layerId(L, n), u];
  }
  if (cls === 2) {
    const net = n.child('net');
    const name = net && typeof net.items[1] === 'string' ? net.items[1] : '';
    const layer = n.head === 'via' ? (L.ids.get(n.child('layers')?.argText(0) ?? '') ?? 999) : layerId(L, n);
    return [2, nets.get(name) ?? nets.size, layer, TRACK_TYPE[n.head]!, u];
  }
  if (cls === 4 || cls === 5) return [cls, u];
  const names = n.child('layers')?.items.slice(1).filter((a): a is string => typeof a === 'string') ?? [n.text('layer') ?? ''];
  return [3, names.map((x) => L.ids.get(x) ?? 999).sort((a, b) => a - b), u];
}

// ─── 封裝內 ───

const FP_SHAPES = new Set(['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve']);

function sortFootprint(fp: SList, L: BoardLayers): void {
  const at = fp.child('at');
  const P: Pt = at ? { x: nm(at.argNum(0)), y: nm(at.argNum(1)) } : { x: 0, y: 0 };
  const A = angleOf(at);
  const abs = (p: number[]): number[] => {
    const r = rotNm({ x: p[0]!, y: p[1]! }, A);
    return [P.x + r.x, P.y + r.y];
  };
  const groups: [(n: SList) => boolean, (n: SList) => Key][] = [
    [(n) => FP_SHAPES.has(n.head), (n) => {
      const p = shapeParts(n, abs);
      return [layerId(L, n), p.t, p.s, p.e, p.pts, p.w, uuidOf(n)];
    }],
    [(n) => n.head === 'fp_text', (n) => [layerId(L, n), abs(ptOf(n.child('at'))), n.argText(1) ?? '']],
  ];
  for (const [is, key] of groups) sortInSlots(fp, is, (a, b) => cmpKey(key(a), key(b)));
  sortInSlots(fp, (n) => n.head === 'pad', (a, b) => naturalCompare(a.argText(0) ?? '', b.argText(0) ?? '') || cmpKey([ptOf(a.child('at'))], [ptOf(b.child('at'))]));
}

/** 把符合 `is` 的子節點排序後放回它們原本佔的位置。 */
function sortInSlots(n: SList, is: (c: SList) => boolean, cmp: (a: SList, b: SList) => number): void {
  const idx: number[] = [];
  const items = n.items;
  items.forEach((c, i) => {
    if (c instanceof SList && is(c)) idx.push(i);
  });
  if (idx.length < 2) return;
  const sorted = idx.map((i) => items[i] as SList).sort(cmp);
  idx.forEach((i, k) => (items[i] = sorted[k]!));
}

/** 依 KiCad 10 的存檔順序整理整塊板（就地）；不是 KiCad 10 格式就不動。 */
export function sortForSave(root: SList, nets: Map<string, number>): void {
  const ver = root.num('version', 0);
  if (!(ver >= KICAD10_BOARD_VERSION)) return;
  const L = boardLayers(root);
  const items = root.items;
  const sortable: SList[] = [];
  let first = -1;
  for (let i = 1; i < items.length; i++) {
    const c = items[i];
    if (c instanceof SList && topClass(c) >= 0) {
      if (first < 0) first = i;
      sortable.push(c);
    }
  }
  if (first < 0) return;
  const keyed = sortable.map((n) => ({ n, k: topKey(n, L, nets) }));
  keyed.sort((a, b) => cmpKey(a.k, b.k));
  const before = items.slice(0, first);
  const after = items.slice(first).filter((c) => !(c instanceof SList && topClass(c) >= 0));
  const out = [...before];
  for (const k of keyed) out.push(k.n);
  for (const c of after) out.push(c);
  items.length = 0;
  for (const c of out) items.push(c);
  for (const k of keyed) if (k.n.head === 'footprint') sortFootprint(k.n, L);
}
