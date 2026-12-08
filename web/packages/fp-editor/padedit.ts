// Pad Edit Mode（D14-14）：Edit Pad as Graphic Shapes（Ctrl+E）把自訂焊盤的圖元拆成焊盤所在銅層的圖形，
// Finish Pad Edit（再按一次 Ctrl+E）把和焊盤重疊的圖形合回焊盤。行為照 KiCad 10.0.8 的錄製（rec-fpstack.sh 的
// st-explode／st-explode-save）：
// - 拆開：圖元換成 fp_* 圖形，座標加上焊盤位置（含旋轉），`(width w)` 變成 `(stroke (width w) (type solid))`，填滿照舊；
// - 合回：只合「有面積重疊」的圖形。錄製裡與錨點方塊只共用一條邊的三角形留在 F.Cu，和錨點重疊的圓合回成 gr_circle；
//   合進來的圖形也算焊盤的一部分（碰到它們的圖形一起合，推定）；
// - 仍在 Pad Edit Mode 時存檔，存出來的是合回之後的樣子（st-explode-save 與 st-explode 的檔案相同）。
// 這裡的函式就地修改節點，呼叫端包在 `EdaEditor.edit(...)` 裡取得復原／重做。
import { SList, circlePolygon, list, newUuid, padOutline, pointInPolygon, pointSegmentDistance, polygonCentroid, polygonSignedArea, readPad, rectPolygon, round6, sym, type Vec2 } from '@webos/eda-core';
import { rotateNode, translateNode } from './edit';

const SHAPE_HEADS = ['line', 'rect', 'circle', 'arc', 'poly'] as const;
const FP_SHAPES = new Set(SHAPE_HEADS.map((h) => `fp_${h}`));
const GR_SHAPES = new Set(SHAPE_HEADS.map((h) => `gr_${h}`));
/** 有填滿欄位的圖形。 */
const CLOSED = new Set(['rect', 'circle', 'poly']);

/** 焊盤拆開時圖形放的層：焊盤的第一個外層銅（`*.Cu`／`F&B.Cu` 算 F.Cu）。 */
export function padEditLayer(pad: SList): string {
  const layers = (pad.child('layers')?.atoms() ?? []).map(String);
  if (layers.some((l) => l === 'F.Cu' || l === '*.Cu' || l === 'F&B.Cu')) return 'F.Cu';
  if (layers.includes('B.Cu')) return 'B.Cu';
  return layers.find((l) => l.endsWith('.Cu')) ?? 'F.Cu';
}

/** 能不能拆開：自訂形狀的焊盤。 */
export const canExplodePad = (pad: SList): boolean => pad.head === 'pad' && pad.argText(2) === 'custom';

/** 焊盤的形狀原點（`(at)` 加上跟著焊盤旋轉的 `(drill (offset))`）與角度。 */
export function shapeFrame(pad: SList): { pos: Vec2; angle: number } {
  const at = pad.child('at');
  const angle = at && at.items.length > 3 ? at.argNum(2) : 0;
  const pos = { x: at?.argNum(0) ?? 0, y: at?.argNum(1) ?? 0 };
  const off = pad.child('drill')?.child('offset');
  if (!off) return { pos, angle };
  const o = { x: off.argNum(0), y: off.argNum(1) };
  const r = rotateVec(o, angle);
  return { pos: { x: pos.x + r.x, y: pos.y + r.y }, angle };
}

const rotateVec = (p: Vec2, deg: number): Vec2 => {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x * c + p.y * s, y: -p.x * s + p.y * c };
};

const widthOf = (n: SList): number => n.child('width')?.argNum(0) ?? n.child('stroke')?.num('width', 0) ?? 0;
const filledOf = (n: SList): boolean => {
  const f = n.child('fill');
  if (!f) return false;
  const a = f.argText(0);
  return a === undefined || a === 'yes' || a === 'solid';
};
const pointsOf = (n: SList): SList[] => n.lists().filter((c) => c.head === 'start' || c.head === 'mid' || c.head === 'end' || c.head === 'center' || c.head === 'pts');

/** 方塊以非 90° 的倍數旋轉時改成多邊形（方塊只能沿座標軸）。 */
function rectAsPoly(n: SList): SList {
  const s = n.child('start');
  const e = n.child('end');
  const x0 = s?.argNum(0) ?? 0;
  const y0 = s?.argNum(1) ?? 0;
  const x1 = e?.argNum(0) ?? 0;
  const y1 = e?.argNum(1) ?? 0;
  return list('pts', list('xy', x0, y0), list('xy', x1, y0), list('xy', x1, y1), list('xy', x0, y1));
}

/** gr_* 圖元 → 焊盤所在層的 fp_* 圖形（座標仍是焊盤本地座標，之後再旋轉、平移）。 */
function primitiveToShape(g: SList, layer: string, angle: number): SList {
  let kind = g.head.slice(3);
  let pts = pointsOf(g).map((p) => p.clone());
  if (kind === 'rect' && angle % 90 !== 0) {
    kind = 'poly';
    pts = [rectAsPoly(g)];
  }
  const n = list(`fp_${kind}`, ...pts, list('stroke', list('width', round6(widthOf(g))), list('type', sym('solid'))));
  if (CLOSED.has(kind)) n.push(list('fill', sym(filledOf(g) ? 'yes' : 'no')));
  n.push(list('layer', layer), list('uuid', newUuid()));
  return n;
}

/** 封裝座標的 fp_* 圖形 → 焊盤本地座標的 gr_* 圖元（不改原節點）。 */
export function padLocalPrimitive(shape: SList, pad: SList): SList {
  const { pos, angle } = shapeFrame(pad);
  const local = shape.clone();
  translateNode(local, -pos.x, -pos.y);
  if (angle !== 0) rotateNode(local, -angle, { x: 0, y: 0 });
  return shapeToPrimitive(local, angle);
}

/** fp_* 圖形（已換成焊盤本地座標）→ gr_* 圖元。 */
function shapeToPrimitive(s: SList, angle: number): SList {
  let kind = s.head.slice(3);
  let pts = pointsOf(s).map((p) => p.clone());
  if (kind === 'rect' && angle % 90 !== 0) {
    kind = 'poly';
    pts = [rectAsPoly(s)];
  }
  const n = list(`gr_${kind}`, ...pts, list('width', round6(widthOf(s))));
  if (CLOSED.has(kind)) n.push(list('fill', sym(filledOf(s) ? 'yes' : 'no')));
  return n;
}

/** 焊盤圖元拆開後的圖形（不改焊盤；座標已是封裝座標）。 */
export function padShapes(pad: SList): SList[] {
  const prims = pad.child('primitives');
  if (!canExplodePad(pad) || !prims) return [];
  const layer = padEditLayer(pad);
  const { pos, angle } = shapeFrame(pad);
  const out: SList[] = [];
  for (const g of prims.lists()) {
    if (!GR_SHAPES.has(g.head)) continue;
    const n = primitiveToShape(g, layer, angle);
    if (angle !== 0) rotateNode(n, angle, { x: 0, y: 0 });
    translateNode(n, pos.x, pos.y);
    out.push(n);
  }
  return out;
}

/** 拆開後焊盤只留錨點：清掉 primitives 裡的圖元。 */
export function clearPrimitives(pad: SList): void {
  const prims = pad.child('primitives');
  if (prims) prims.items.splice(1, prims.items.length - 1, ...prims.items.slice(1).filter((x) => !(x instanceof SList && GR_SHAPES.has(x.head))));
}

/** 拆開的圖形放在 `root` 的哪裡：最後一個圖形之後（沒有圖形時放在第一個焊盤前）；存檔時照 KiCad 的順序重排。 */
export function shapeInsertIndex(root: SList): number {
  const lastShape = root.items.reduce<number>((acc, x, i) => (x instanceof SList && FP_SHAPES.has(x.head) ? i : acc), -1);
  const firstPad = root.items.findIndex((x) => x instanceof SList && x.head === 'pad');
  return lastShape >= 0 ? lastShape + 1 : firstPad >= 0 ? firstPad : root.items.length;
}

/** 拆開焊盤（就地）：圖元變成 `root` 裡的圖形，焊盤留下錨點與空的 primitives。回傳新的圖形節點。 */
export function explodePad(root: SList, pad: SList): SList[] {
  const out = padShapes(pad);
  if (out.length === 0) return out;
  clearPrimitives(pad);
  root.items.splice(shapeInsertIndex(root), 0, ...out);
  return out;
}

/** 圖元在焊盤本地座標的多邊形（用焊盤外形的算法：有線寬的加粗、填滿的含內部）。 */
export function primitivePolygons(g: SList): Vec2[][] {
  const tmp = list('pad', '', sym('smd'), sym('custom'), list('at', 0, 0), list('size', 0, 0), list('layers', 'F.Cu'), list('options', list('anchor', sym('circle'))), list('primitives', g));
  const p = readPad(tmp);
  return padOutline({ at: { x: 0, y: 0 }, rotation: 0, shape: 'custom', size: { x: 0, y: 0 }, anchor: 'circle', primitives: p.primitives }).slice(1);
}

const EPS = 1e-6;
/** 點在多邊形內部（離邊界超過容許誤差）。 */
const strictlyInside = (p: Vec2, poly: readonly Vec2[]): boolean => {
  if (!pointInPolygon(p, poly)) return false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (pointSegmentDistance(p, poly[j]!, poly[i]!) <= EPS) return false;
  return true;
};

/** 兩線段真正交叉（不是端點相碰、也不是共線重疊）。 */
function properCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a);
  const d2 = o(c, d, b);
  const d3 = o(a, b, c);
  const d4 = o(a, b, d);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

/** 一個多邊形內部的幾個取樣點：頂點、重心、每條邊中點往內推一點。 */
function samples(poly: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [...poly, polygonCentroid(poly as Vec2[])];
  const ccw = polygonSignedArea(poly as Vec2[]) > 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < EPS) continue;
    const nx = ((ccw ? -1 : 1) * (b.y - a.y)) / len;
    const ny = ((ccw ? 1 : -1) * (b.x - a.x)) / len;
    const h = Math.min(len / 4, 1e-3);
    for (const s of [1, -1]) out.push({ x: (a.x + b.x) / 2 + s * nx * h, y: (a.y + b.y) / 2 + s * ny * h });
  }
  return out.filter((p) => strictlyInside(p, poly));
}

/** 兩個多邊形有沒有面積重疊（只碰到邊或角不算：st-explode 的三角形與錨點方塊共用一條邊，沒有合回）。 */
export function polygonsOverlap(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  if (Math.abs(polygonSignedArea(a as Vec2[])) < EPS * EPS || Math.abs(polygonSignedArea(b as Vec2[])) < EPS * EPS) return false;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) if (properCross(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!)) return true;
  return samples(a).some((p) => strictlyInside(p, b)) || samples(b).some((p) => strictlyInside(p, a));
}

/**
 * 合回焊盤的計畫（不改任何節點）：`root` 裡在焊盤層上、和焊盤（錨點與已在焊盤裡的圖元）有面積重疊的圖形，
 * 換成焊盤本地座標的 gr_* 圖元。照文件順序；合進來的圖形也算焊盤，一直重複到沒有新的。
 */
export function recombinePlan(root: SList, pad: SList): { nodes: SList[]; prims: SList[] } {
  if (!canExplodePad(pad)) return { nodes: [], prims: [] };
  const layer = padEditLayer(pad);
  const size = pad.child('size');
  const sx = size?.argNum(0) ?? 0;
  const sy = size?.argNum(1) ?? sx;
  const anchor = pad.child('options')?.child('anchor')?.argText(0) === 'rect' ? 'rect' : 'circle';
  const o = { x: 0, y: 0 };
  const region: Vec2[][] = [anchor === 'rect' ? rectPolygon(o, sx, sy) : circlePolygon(o, sx / 2, 32)];
  for (const g of pad.child('primitives')?.lists() ?? []) region.push(...primitivePolygons(g));
  // 候選：同一層的 fp_* 圖形，換到焊盤本地座標
  const cands = root
    .lists()
    .filter((n) => FP_SHAPES.has(n.head) && n.child('layer')?.argText(0) === layer)
    .map((n) => {
      const prim = padLocalPrimitive(n, pad);
      return { node: n, prim, polys: primitivePolygons(prim), merged: false };
    });
  for (let changed = true; changed; ) {
    changed = false;
    for (const c of cands) {
      if (c.merged || !c.polys.some((p) => region.some((r) => polygonsOverlap(p, r)))) continue;
      c.merged = true;
      region.push(...c.polys);
      changed = true;
    }
  }
  const merged = cands.filter((c) => c.merged);
  return { nodes: merged.map((c) => c.node), prims: merged.map((c) => c.prim) };
}

/** 把圖元加進焊盤的 primitives（沒有就建立）。 */
export function addPrimitives(pad: SList, prims: readonly SList[]): void {
  const into = pad.child('primitives') ?? pad.set('primitives', []);
  for (const p of prims) into.push(p);
}

/** 合回焊盤（就地）：照 `recombinePlan` 把圖形換成圖元加進焊盤、從 `root` 移除。回傳被合回的圖形節點。 */
export function recombinePad(root: SList, pad: SList): SList[] {
  const { nodes, prims } = recombinePlan(root, pad);
  addPrimitives(pad, prims);
  const gone = new Set(nodes);
  root.items.splice(0, root.items.length, ...root.items.filter((x) => !(x instanceof SList && gone.has(x))));
  return nodes;
}
