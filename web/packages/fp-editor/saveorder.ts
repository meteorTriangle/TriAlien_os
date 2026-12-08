// KiCad 10 存封裝時的焊盤順序（D14-10）：PCB_IO_KICAD_SEXPR 以 std::set<PAD*, FOOTPRINT::cmp_pads> 寫出——
// 編號（StrNumCmp）、相對位置 X、Y、尺寸、形狀、層集合、uuid。官方庫 15,468 個封裝全都符合這個順序
// （saveorder.test.ts）；存檔時寫出排好序的複本，新加或改了編號的焊盤才會和 KiCad 存出來的一樣。
import { SList, Sym, serialize, type FootprintDoc } from '@webos/eda-core';
import { layerNumber } from './padprops';

const isDigit = (c: string): boolean => c >= '0' && c <= '9';

/**
 * KiCad 的 StrNumCmp（common/string_utils.cpp）：逐字比較，兩邊同時遇到數字時把整串數字當整數比；
 * 數字相同時接著比後面那個字元（且跳過它）。`ignoreCase` 時以大寫比較。
 */
export function strNumCmp(a: string, b: string, ignoreCase = false): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    let c1 = a[i]!;
    let c2 = b[j]!;
    if (isDigit(c1) && isDigit(c2)) {
      let n1 = 0;
      let n2 = 0;
      do n1 = n1 * 10 + (a.charCodeAt(i++) - 48);
      while (i < a.length && isDigit(a[i]!));
      do n2 = n2 * 10 + (b.charCodeAt(j++) - 48);
      while (j < b.length && isDigit(b[j]!));
      if (n1 < n2) return -1;
      if (n1 > n2) return 1;
      c1 = i < a.length ? a[i]! : '\0';
      c2 = j < b.length ? b[j]! : '\0';
    }
    if (ignoreCase) {
      c1 = c1.toUpperCase();
      c2 = c2.toUpperCase();
    }
    if (c1 < c2) return -1;
    if (c1 > c2) return 1;
    if (i < a.length) i++;
    if (j < b.length) j++;
  }
  if (i >= a.length && j < b.length) return -1;
  if (i < a.length && j >= b.length) return 1;
  return 0;
}

const nm = (v: number): number => Math.round(v * 1e6);

/** PAD_SHAPE 的列舉順序（KiCad 10 padstack.h）。 */
const SHAPE_ORDER: Record<string, number> = { circle: 0, rect: 1, oval: 2, trapezoid: 3, roundrect: 4, chamfered_rect: 5, custom: 6 };

const padShape = (p: SList): number => {
  if (p.child('chamfer') && p.argText(2) === 'roundrect' && p.num('chamfer_ratio', 0) > 0) return SHAPE_ORDER.chamfered_rect!;
  return SHAPE_ORDER[p.argText(2) ?? ''] ?? 0;
};

/** LSET::Seq()：層編號遞增的序列；*.Cu 展開成所有銅層，*.Mask 等萬用字元展開成正反兩面。 */
function layerSeq(p: SList): number[] {
  const out = new Set<number>();
  for (const a of p.child('layers')?.atoms() ?? []) {
    const id = a instanceof Sym ? a.text : String(a);
    if (id === '*.Cu') {
      out.add(0);
      for (let n = 2; n <= 62; n += 2) out.add(n);
    } else if (id.startsWith('*.')) {
      const suffix = id.slice(1);
      out.add(layerNumber(`F${suffix}`));
      out.add(layerNumber(`B${suffix}`));
    } else if (id === 'F&B.Cu') {
      out.add(0);
      out.add(2);
    } else out.add(layerNumber(id));
  }
  return [...out].sort((x, y) => x - y);
}

function seqCompare(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return a.length - b.length;
}

/**
 * FOOTPRINT::cmp_pads：編號（StrNumCmp）、相對位置 X、Y；位置也相同時比銅層上的尺寸 X、Y、形狀，
 * 再比層集合（LSET::Seq 的字典序），最後 uuid。只處理 Normal padstack（其他模式在 14-E）。
 */
export function comparePads(a: SList, b: SList): number {
  const na = a.argText(0) ?? '';
  const nb = b.argText(0) ?? '';
  if (na !== nb) return strNumCmp(na, nb);
  const pa = a.child('at');
  const pb = b.child('at');
  const xa = nm(pa?.argNum(0) ?? 0);
  const xb = nm(pb?.argNum(0) ?? 0);
  if (xa !== xb) return xa < xb ? -1 : 1;
  const ya = nm(pa?.argNum(1) ?? 0);
  const yb = nm(pb?.argNum(1) ?? 0);
  if (ya !== yb) return ya < yb ? -1 : 1;
  const sa = a.child('size');
  const sb = b.child('size');
  const wa = nm(sa?.argNum(0) ?? 0);
  const wb = nm(sb?.argNum(0) ?? 0);
  if (wa !== wb) return wa < wb ? -1 : 1;
  const ha = nm(sa?.argNum(1) ?? 0);
  const hb = nm(sb?.argNum(1) ?? 0);
  if (ha !== hb) return ha < hb ? -1 : 1;
  const ka = padShape(a);
  const kb = padShape(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  const la = layerSeq(a);
  const lb = layerSeq(b);
  const lc = seqCompare(la, lb);
  if (lc !== 0) return lc < 0 ? -1 : 1;
  const ua = a.text('uuid') ?? '';
  const ub = b.text('uuid') ?? '';
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/** 把封裝的 `(pad …)` 依 KiCad 存檔順序重排（其他項目的位置不動，焊盤只在原本焊盤佔的位置之間交換）。回傳是否有變動。 */
export function sortPadsForSave(root: SList): boolean {
  const slots: number[] = [];
  root.items.forEach((x, i) => {
    if (x instanceof SList && x.head === 'pad') slots.push(i);
  });
  const pads = slots.map((i) => root.items[i] as SList);
  const sorted = [...pads].sort(comparePads);
  if (sorted.every((p, k) => p === pads[k])) return false;
  slots.forEach((i, k) => (root.items[i] = sorted[k]!));
  return true;
}

// ───────────── 圖形（FOOTPRINT::cmp_drawings） ─────────────

/** KICAD_T 的順序：PCB_SHAPE_T < PCB_REFERENCE_IMAGE_T < PCB_TEXT_T < PCB_TEXTBOX_T < PCB_TABLE_T < PCB_DIMENSION_T…。 */
const DRAWING_TYPE: Record<string, number> = { fp_line: 0, fp_rect: 0, fp_circle: 0, fp_arc: 0, fp_poly: 0, fp_curve: 0, image: 1, fp_text: 2, fp_text_box: 3, table: 4, dimension: 5 };
const DIM_TYPE: Record<string, number> = { aligned: 0, leader: 1, center: 2, radial: 3, orthogonal: 4 };
/** SHAPE_T：SEGMENT、RECTANGLE、ARC、CIRCLE、POLY、BEZIER。 */
const SHAPE_T: Record<string, number> = { fp_line: 0, fp_rect: 1, fp_arc: 2, fp_circle: 3, fp_poly: 4, fp_curve: 5 };

const isDrawing = (x: unknown): x is SList => x instanceof SList && x.head in DRAWING_TYPE;

function drawingType(n: SList): number {
  const t = DRAWING_TYPE[n.head]!;
  return n.head === 'dimension' ? t + (DIM_TYPE[n.text('type') ?? ''] ?? 0) : t;
}

const xy = (n: SList | undefined): [number, number] => [nm(n?.argNum(0) ?? 0), nm(n?.argNum(1) ?? 0)];
const pts = (n: SList): [number, number][] => (n.child('pts')?.children('xy') ?? []).map((p) => xy(p));

/**
 * 多邊形的頂點（SHAPE_POLY_SET::TotalVertices 的近似）：`(arc …)` 在 KiCad 讀進來時會以 ARC_HIGH_DEF（0.005 mm）
 * 折線化（GetArcToSegmentCount），每段圓弧算 segCount+1 個點。官方庫只有一個封裝（Honeywell_ABPDAN）需要這條。
 */
function polyVertices(n: SList): [number, number][] {
  const out: [number, number][] = [];
  for (const c of n.child('pts')?.lists() ?? []) {
    if (c.head === 'xy') out.push(xy(c));
    else if (c.head === 'arc') {
      const s = xy(c.child('start'));
      const e = xy(c.child('end'));
      const [cx, cy] = arcCenter(c);
      const r = Math.hypot(s[0] - cx, s[1] - cy);
      const a0 = Math.atan2(s[1] - cy, s[0] - cx);
      const m = xy(c.child('mid'));
      let sweep = Math.atan2(e[1] - cy, e[0] - cx) - a0;
      const mid = Math.atan2(m[1] - cy, m[0] - cx) - a0;
      const norm = (x: number): number => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      sweep = norm(mid) <= norm(sweep) ? norm(sweep) : norm(sweep) - 2 * Math.PI;
      const inc = Math.min(45, ((180 / Math.PI) * Math.acos(1 - Math.min(1, 5000 / Math.max(1, r))) * 2));
      const seg = Math.max(2, Math.round(Math.abs((sweep * 180) / Math.PI) / inc));
      for (let k = 0; k <= seg; k++) {
        const t = a0 + (sweep * k) / seg;
        out.push([Math.round(cx + r * Math.cos(t)), Math.round(cy + r * Math.sin(t))]);
      }
    }
  }
  return out;
}

/** PCB_SHAPE 的 GetStart／GetEnd（圓：圓心與圓上一點；貝茲：第一與最後一點）。 */
function startEnd(n: SList): [[number, number], [number, number]] {
  if (n.head === 'fp_circle') return [xy(n.child('center')), xy(n.child('end'))];
  if (n.head === 'fp_curve') {
    const p = pts(n);
    return [p[0] ?? [0, 0], p[3] ?? [0, 0]];
  }
  return [xy(n.child('start')), xy(n.child('end'))];
}

/** 圓弧的圓心（三點外接圓，取到 nm）。 */
export function arcCenter(n: SList): [number, number] {
  const [ax, ay] = [n.child('start')?.argNum(0) ?? 0, n.child('start')?.argNum(1) ?? 0];
  const [bx, by] = [n.child('mid')?.argNum(0) ?? 0, n.child('mid')?.argNum(1) ?? 0];
  const [cx, cy] = [n.child('end')?.argNum(0) ?? 0, n.child('end')?.argNum(1) ?? 0];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return [nm(bx), nm(by)];
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  return [nm((a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d), nm((a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d)];
}

const cmpNum = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);
const cmpPt = (a: [number, number], b: [number, number]): number => cmpNum(a[0], b[0]) || cmpNum(a[1], b[1]);

function drawingLayer(n: SList): number {
  return layerNumber(n.text('layer') ?? '');
}

/**
 * FOOTPRINT::cmp_drawings：類型、層；圖形再比形狀、起點、終點（多邊形除外）、圓弧圓心／貝茲控制點／多邊形頂點、
 * 線寬；最後 uuid。
 */
export function compareDrawings(a: SList, b: SList): number {
  const t = cmpNum(drawingType(a), drawingType(b));
  if (t) return t;
  const l = cmpNum(drawingLayer(a), drawingLayer(b));
  if (l) return l;
  if (DRAWING_TYPE[a.head] === 0) {
    const s = cmpNum(SHAPE_T[a.head]!, SHAPE_T[b.head]!);
    if (s) return s;
    if (a.head !== 'fp_poly') {
      const [sa, ea] = startEnd(a);
      const [sb, eb] = startEnd(b);
      const c = cmpPt(sa, sb) || cmpPt(ea, eb);
      if (c) return c;
    }
    if (a.head === 'fp_arc') {
      const c = cmpPt(arcCenter(a), arcCenter(b));
      if (c) return c;
    } else if (a.head === 'fp_curve') {
      const pa = pts(a);
      const pb = pts(b);
      const c = cmpPt(pa[1] ?? [0, 0], pb[1] ?? [0, 0]) || cmpPt(pa[2] ?? [0, 0], pb[2] ?? [0, 0]);
      if (c) return c;
    } else if (a.head === 'fp_poly') {
      const pa = polyVertices(a);
      const pb = polyVertices(b);
      if (pa.length !== pb.length) return cmpNum(pa.length, pb.length);
      for (let i = 0; i < pa.length; i++) {
        const c = cmpPt(pa[i]!, pb[i]!);
        if (c) return c;
      }
    }
    const w = cmpNum(nm(a.child('stroke')?.num('width', 0) ?? 0), nm(b.child('stroke')?.num('width', 0) ?? 0));
    if (w) return w;
  } else if (a.head === 'fp_text') {
    // 官方庫：同一層的文字依位置 X、再 Y
    const c = cmpPt(xy(a.child('at')), xy(b.child('at')));
    if (c) return c;
  }
  const ua = a.text('uuid') ?? '';
  const ub = b.text('uuid') ?? '';
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/** 本體之後的項目（KiCad 寫在圖形與焊盤之後）。 */
const AFTER_BODY = new Set(['zone', 'group', 'point', 'embedded_fonts', 'embedded_files', 'model']);

/**
 * 依 KiCad 存檔順序重排封裝的本體：圖形（cmp_drawings）、焊盤（cmp_pads）放在第一個圖形／焊盤或
 * 第一個「本體之後」項目的位置；其他項目的相對順序不變。回傳是否有變動。
 */
export function sortForSave(root: SList): boolean {
  const items = root.items;
  let at = -1;
  const draws: SList[] = [];
  const pads: SList[] = [];
  const rest: (typeof items)[number][] = [items[0]!];
  for (let i = 1; i < items.length; i++) {
    const x = items[i]!;
    const body = isDrawing(x) || (x instanceof SList && x.head === 'pad');
    if (at < 0 && (body || (x instanceof SList && AFTER_BODY.has(x.head)))) at = rest.length;
    if (isDrawing(x)) draws.push(x);
    else if (x instanceof SList && x.head === 'pad') pads.push(x);
    else rest.push(x);
  }
  if (at < 0) at = rest.length;
  const next = [...rest.slice(0, at), ...[...draws].sort(compareDrawings), ...[...pads].sort(comparePads), ...rest.slice(at)];
  if (next.every((x, i) => x === items[i])) return false;
  items.splice(0, items.length, ...next);
  return true;
}

/** 存檔用的文字：排好焊盤順序的複本（編輯中的文件不動，復原記錄也不受影響）。 */
export function footprintSaveText(doc: FootprintDoc): string {
  const out = doc.root.clone();
  sortForSave(out);
  return serialize(out);
}
