// 封裝編輯器的編輯運算（D14-3）：平移、旋轉、翻面、鏡射。每個物件種類的樞紐與寫法都是 KiCad 10.0.8 實測
// （`rec-fpedit*.sh` 的錄製結果存在 `fixtures/kicad-edit/`，`edit.oracle.test.ts` 逐項比對）。
// 這裡的函式就地修改節點，呼叫端把它們包在 `EdaEditor.edit(...)` 裡取得復原／重做。
import { SList, Sym, arcGeometry, round6, sym, type Vec2 } from '@webos/eda-core';
import { itemBBox, type FpItem } from './items';

const rd = (v: number): number => round6(v);

/** 逆時針（畫面上，Y 向下）旋轉 `deg` 度；90 的倍數用精確的交換，其他角度用三角函數。 */
export function rotatePoint(p: Vec2, c: Vec2, deg: number): Vec2 {
  const q = ((deg % 360) + 360) % 360;
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  if (q === 0) return { x: p.x, y: p.y };
  if (q === 90) return { x: c.x + dy, y: c.y - dx };
  if (q === 180) return { x: c.x - dx, y: c.y - dy };
  if (q === 270) return { x: c.x - dy, y: c.y + dx };
  const r = (q * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { x: c.x + dx * cos + dy * sin, y: c.y - dx * sin + dy * cos };
}

const pt = (n: SList | undefined): Vec2 => ({ x: n?.argNum(0) ?? 0, y: n?.argNum(1) ?? 0 });

function setPt(n: SList | undefined, p: Vec2): void {
  if (!n) return;
  n.items[1] = rd(p.x);
  n.items[2] = rd(p.y);
}

/** 對節點的每個座標子節點（`start`、`end`、`mid`、`center`、`pts` 的 `xy`）套用 `f`。 */
function mapPoints(node: SList, f: (p: Vec2) => Vec2): void {
  for (const c of node.lists()) {
    if (c.head === 'start' || c.head === 'end' || c.head === 'mid' || c.head === 'center') setPt(c, f(pt(c)));
    else if (c.head === 'pts') mapPts(c, f);
  }
}

function mapPts(pts: SList, f: (p: Vec2) => Vec2): void {
  const xy = pts.compactXY;
  if (xy) {
    for (let i = 0; i < xy.length; i += 2) {
      const p = f({ x: xy[i]!, y: xy[i + 1]! });
      xy[i] = rd(p.x);
      xy[i + 1] = rd(p.y);
    }
    return;
  }
  for (const p of pts.lists()) if (p.head === 'xy') setPt(p, f(pt(p)));
}

/** 節點的 `(at x y [angle])`。 */
const atOf = (n: SList): { at: SList | undefined; pos: Vec2; angle: number } => {
  const at = n.child('at');
  const a = at ? at.argNum(2) : NaN;
  return { at, pos: pt(at), angle: Number.isNaN(a) ? 0 : a };
};

/** 文字與欄位預設 Keep Upright（`(at …)` 沒有 `unlocked`）：KiCad 實測旋轉、翻面之後角度折到 [0, 180)。 */
const keepsUpright = (n: SList): boolean =>
  (n.head === 'fp_text' || n.head === 'property') && !(n.child('at')?.atoms().some((a) => a instanceof Sym && a.text === 'unlocked') ?? false);

const foldAngle = (n: SList, angle: number): number => {
  const m = keepsUpright(n) ? 180 : 360;
  return ((angle % m) + m) % m;
};

/** 寫 `(at x y [angle])`：角度折到 [0, 360)（Keep Upright 的文字是 [0, 180)），為 0 且原本沒有角度欄位時不寫；保留 `unlocked` 等旗標。 */
function writeAt(n: SList, pos: Vec2, angle: number, force = false): void {
  const at = n.child('at');
  if (!at) return;
  const had = typeof at.items[3] === 'number';
  const flags = at.items.slice(1).filter((x) => x instanceof Sym);
  const a = foldAngle(n, angle);
  at.items.length = 1;
  at.items.push(rd(pos.x), rd(pos.y));
  if (had || a !== 0 || force) at.items.push(rd(a));
  at.items.push(...flags);
}

/** 單選時的樞紐：KiCad 以物件自己的「位置」為中心（線＝起點、矩形／多邊形／貝茲＝外框中心、圓與弧＝圓心、焊盤／文字／欄位＝錨點）。 */
export function itemPivot(it: FpItem): Vec2 {
  const n = it.node;
  switch (n.head) {
    case 'pad':
    case 'fp_text':
    case 'property':
      return atOf(n).pos;
    case 'fp_line':
      return pt(n.child('start'));
    case 'fp_circle':
      return pt(n.child('center'));
    case 'fp_arc': {
      const g = arcGeometry({ start: pt(n.child('start')), mid: pt(n.child('mid')), end: pt(n.child('end')) });
      return g.center;
    }
    default: {
      const b = itemBBox(it);
      return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    }
  }
}

/**
 * 翻面時單選的樞紐。KiCad 實測：和旋轉不同，多邊形以第一個頂點為軸（旋轉是外框中心）；
 * 其餘種類與旋轉相同（線＝起點、弧＝圓心、焊盤／文字／欄位＝錨點）。
 */
export function itemFlipPivot(it: FpItem): Vec2 {
  if (it.node.head === 'fp_poly') {
    const first = it.node.child('pts')?.items[1];
    if (first instanceof SList) return pt(first);
  }
  return itemPivot(it);
}

/**
 * 多選的樞紐：物件外框聯集的中心。KiCad 實測（Ctrl+A）欄位（Reference／Value）不算在內，但仍會跟著轉；
 * 只選到欄位時才用欄位自己的外框。
 */
export function boundsCenter(items: readonly FpItem[]): Vec2 {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const solid = items.filter((it) => it.kind !== 'field');
  for (const it of solid.length > 0 ? solid : items) {
    const b = itemBBox(it);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

const snapTo = (p: Vec2, grid: number): Vec2 => (grid > 0 ? { x: Math.round(p.x / grid) * grid, y: Math.round(p.y / grid) * grid } : p);

/**
 * 旋轉的樞紐：單選用該物件自己的樞紐；多選用外框中心**吸附到目前格點**（KiCad 實測：Ctrl+A 外框中心 (0, 0.495)，
 * 格點 0.5 mm 時實際樞紐是 (0, 0.5)）。
 */
export function selectionPivot(items: readonly FpItem[], grid = 0): Vec2 {
  return items.length === 1 ? itemPivot(items[0]!) : snapTo(boundsCenter(items), grid);
}

/** 弧的三點順序：KiCad 存檔時 start→mid→end 在畫面上一律順時針；逆時針的要把 start 與 end 對調。 */
export function normalizeArc(n: SList): void {
  const s = n.child('start');
  const e = n.child('end');
  if (!s || !e) return;
  const g = arcGeometry({ start: pt(s), mid: pt(n.child('mid')), end: pt(e) });
  if (g.degenerate || g.sweep <= 0) return;
  const a = pt(s);
  setPt(s, pt(e));
  setPt(e, a);
}

/** 矩形的 start 取左上、end 取右下（KiCad 旋轉與翻面後會這樣整理；鏡射不會）。 */
export function normalizeRect(n: SList): void {
  const s = n.child('start');
  const e = n.child('end');
  if (!s || !e) return;
  const a = pt(s);
  const b = pt(e);
  setPt(s, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) });
  setPt(e, { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) });
}

export function translateNode(n: SList, dx: number, dy: number): void {
  const f = (p: Vec2): Vec2 => ({ x: p.x + dx, y: p.y + dy });
  if (n.head === 'pad' || n.head === 'fp_text' || n.head === 'property') {
    const { pos, angle } = atOf(n);
    writeAt(n, f(pos), angle);
    return;
  }
  mapPoints(n, f);
}

export function rotateNode(n: SList, deg: number, c: Vec2): void {
  const f = (p: Vec2): Vec2 => rotatePoint(p, c, deg);
  if (n.head === 'pad' || n.head === 'fp_text' || n.head === 'property') {
    const { pos, angle } = atOf(n);
    writeAt(n, f(pos), angle + deg);
    return;
  }
  mapPoints(n, f);
  if (n.head === 'fp_arc') normalizeArc(n);
  else if (n.head === 'fp_rect') normalizeRect(n);
}

// ─── 翻面（F）與鏡射 ───

const LAYER_PAIRS: [string, string][] = [
  ['F.Cu', 'B.Cu'], ['F.Adhes', 'B.Adhes'], ['F.Paste', 'B.Paste'], ['F.SilkS', 'B.SilkS'], ['F.Mask', 'B.Mask'], ['F.CrtYd', 'B.CrtYd'], ['F.Fab', 'B.Fab'],
];
const FLIPPED = new Map<string, string>(LAYER_PAIRS.flatMap(([a, b]) => [[a, b], [b, a]] as [string, string][]));

/** 翻面時對應的層（銅、膠、錫膏、絲印、阻焊、庭院、組裝成對互換；其他層不變）。 */
export const flipLayer = (l: string): string => FLIPPED.get(l) ?? l;

function flipLayers(n: SList): void {
  const one = n.child('layer');
  if (one && typeof one.arg(0) !== 'undefined') one.items[1] = typeof one.arg(0) === 'string' ? flipLayer(one.argText(0)!) : sym(flipLayer(one.argText(0)!));
  const many = n.child('layers');
  if (many) for (let i = 1; i < many.items.length; i++) {
    const a = many.items[i];
    if (typeof a === 'string') many.items[i] = flipLayer(a);
    else if (a !== undefined && !(a instanceof SList)) many.items[i] = sym(flipLayer(String(a)));
  }
}

/** 文字的 `(justify …)`：翻面與水平鏡射時 `mirror` 切換、left／right 對調。 */
function flipJustify(n: SList, toggleMirror: boolean): void {
  const eff = n.child('effects');
  if (!eff) return;
  let j = eff.child('justify');
  const atoms = (j?.atoms() ?? []).map(String);
  const swapped = atoms.map((a) => (a === 'left' ? 'right' : a === 'right' ? 'left' : a));
  let out = swapped;
  if (toggleMirror) out = out.includes('mirror') ? out.filter((a) => a !== 'mirror') : [...out, 'mirror'];
  if (out.length === 0) {
    if (j) eff.remove(j);
    return;
  }
  if (!j) {
    j = new SList([sym('justify')]);
    const font = eff.child('font');
    const at = font ? eff.items.indexOf(font) + 1 : eff.items.length;
    eff.items.splice(at, 0, j);
  }
  j.items.length = 1;
  j.items.push(...out.map((a) => sym(a)));
}

export type MirrorAxis = 'x' | 'y';

/** 沿垂直軸（x = c.x）左右對調的座標變換；`'y'` 則沿水平軸（y = c.y）上下對調。 */
const mirrorPoint = (axis: MirrorAxis, c: Vec2) => (p: Vec2): Vec2 => (axis === 'x' ? { x: 2 * c.x - p.x, y: p.y } : { x: p.x, y: 2 * c.y - p.y });

function mirrorPadLocal(n: SList, axis: MirrorAxis): void {
  const off = n.child('drill')?.child('offset');
  if (off) setPt(off, axis === 'x' ? { x: -off.argNum(0), y: off.argNum(1) } : { x: off.argNum(0), y: -off.argNum(1) });
  const prims = n.child('primitives');
  if (prims) for (const g of prims.lists()) mapPoints(g, (p) => (axis === 'x' ? { x: -p.x, y: p.y } : { x: p.x, y: -p.y }));
}

/** 翻面：左右對調並換到另一面（層互換、文字鏡像）。 */
export function flipNode(n: SList, c: Vec2): void {
  const f = mirrorPoint('x', c);
  if (n.head === 'pad') {
    const { pos, angle } = atOf(n);
    writeAt(n, f(pos), -angle);
    mirrorPadLocal(n, 'x');
  } else if (n.head === 'fp_text' || n.head === 'property') {
    const { pos, angle } = atOf(n);
    // 角度取負再折（0 寫成字面的 `-0`，KiCad 實測）；Keep Upright 的文字折到 [0, 180)：15° → 165°
    writeAt(n, f(pos), -angle);
    if (angle === 0) {
      const at = n.child('at');
      if (at && at.length >= 4) at.items[3] = sym('-0');
      else at?.items.splice(3, 0, sym('-0'));
    }
    flipJustify(n, true);
  } else {
    mapPoints(n, f);
    if (n.head === 'fp_arc') normalizeArc(n);
    else if (n.head === 'fp_rect') normalizeRect(n);
  }
  flipLayers(n);
}

/**
 * 鏡射：不換層。KiCad 實測：焊盤的角度取負（兩個軸向相同）；文字與欄位只移動位置，角度與 justify 都不變；
 * 弧維持順時針；矩形不重新整理 start／end（翻面與旋轉才會）。
 */
export function mirrorNode(n: SList, axis: MirrorAxis, c: Vec2): void {
  const f = mirrorPoint(axis, c);
  if (n.head === 'pad') {
    const { pos, angle } = atOf(n);
    writeAt(n, f(pos), -angle);
    mirrorPadLocal(n, axis);
    return;
  }
  if (n.head === 'fp_text' || n.head === 'property') {
    const { at, pos } = atOf(n);
    const np = f(pos);
    at?.items.splice(1, 2, rd(np.x), rd(np.y));
    return;
  }
  mapPoints(n, f);
  if (n.head === 'fp_arc') normalizeArc(n);
}

/**
 * 翻面的樞紐：單一物件以自己的錨點（位置不動）；多選時 KiCad 10.0.8 一律以封裝原點 (0, 0) 為軸
 * （實測：外框中心不同的四種焊盤組合與兩種框選，x 都以 0 為軸；鏡射與旋轉才用外框中心）。
 */
export const flipPivot = (items: readonly FpItem[]): Vec2 => (items.length === 1 ? itemFlipPivot(items[0]!) : { x: 0, y: 0 });
/** 鏡射的樞紐：單一物件以自己的錨點，多選以外框中心（吸附格點）。 */
export const mirrorPivot = (items: readonly FpItem[], grid = 0): Vec2 => (items.length === 1 ? itemFlipPivot(items[0]!) : snapTo(boundsCenter(items), grid));
export const flipItems = (items: readonly FpItem[], c: Vec2 = flipPivot(items)): void => items.forEach((it) => flipNode(it.node, c));
export const mirrorItems = (items: readonly FpItem[], axis: MirrorAxis, c: Vec2 = mirrorPivot(items)): void => items.forEach((it) => mirrorNode(it.node, axis, c));

export const translateItems = (items: readonly FpItem[], dx: number, dy: number): void => items.forEach((it) => translateNode(it.node, dx, dy));
export const rotateItems = (items: readonly FpItem[], deg: number, c: Vec2 = selectionPivot(items)): void => items.forEach((it) => rotateNode(it.node, deg, c));

export { sym };
