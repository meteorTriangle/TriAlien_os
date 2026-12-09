// PCB 淚滴（Teardrops，15-G2，D15-23）：產生、寫入與移除。
// 規則全部由 KiCad 10.0.8 的輸出歸納（scratch 的 rec-pcb22／23／24 錄製：8 塊範例板與 2 塊實驗板，
// 逐一比對每個淚滴的頂點），自行實作；沒有參考 KiCad 原始碼。
//
// 形狀（直邊）：
//   [P0, P1, 焊盤側 M, P3, 焊盤側 P]，跨兩段走線時在 P1 之後、P 之後插入轉角點。
//   P0/P1：沿走線往外 d + L 的位置（d＝從走線所在直線與焊盤中心的垂足 O 沿走線方向到焊盤邊界的距離），
//          寬度是走線寬（跨兩段時用第二段的寬度）。
//   焊盤側的點：從 P0/P1（跨兩段時是轉角處的走線邊）對焊盤多邊形的切點；切點離走線中線超過 W/2 時，
//          改用中線兩側 W/2 的平行線和焊盤的交點（沿走線最遠者）。
//   P3：O 往焊盤內縮 max(進入點 + 0.001, min(d − 短邊/2, 0) − 0.001)。
// 寬度：W = min(短邊 × best_width_ratio, max_width)，L = min(短邊 × best_length_ratio, max_length)；
//   走線寬 > 短邊 × filter_ratio 或 ≥ W 的不做。
// 碰撞：W/2 由大到小分 16 步（到走線寬的一半），取第一個和其他網路的物件距離都 ≥ 間距
//   （網路類別間距與 min_clearance 取大）的；都不行就不做。已經和自己的走線違規的物件不算。
// 多邊形化：圓弧以 max_error 切段（至少 16 段、8 的倍數），頂點在圓上。
import { arcToPolyline, extractBoard, list, makePts, padOutline, sym, yesNo, SList, type BoardShape, type PlacedPad, type Vec2, type Via } from '@webos/eda-core';
import { zoneFillProject } from './zone-fill';

// ───────────── 參數 ─────────────

/** 焊盤／過孔的 `(teardrops …)` 區塊（也是 Board Setup › Teardrops 的一組預設值）。 */
export interface TeardropParams {
  /** Best length（相對短邊的比例）。 */
  bestLengthRatio: number;
  /** Maximum length（mm）。 */
  maxLength: number;
  bestWidthRatio: number;
  maxWidth: number;
  curved: boolean;
  /** Track width limit（走線寬／短邊的上限比例）。 */
  filterRatio: number;
  enabled: boolean;
  allowTwoSegments: boolean;
  preferZone: boolean;
}

export const TEARDROP_DEFAULTS: TeardropParams = {
  bestLengthRatio: 0.5,
  maxLength: 1,
  bestWidthRatio: 1,
  maxWidth: 2,
  curved: false,
  filterRatio: 0.9,
  enabled: true,
  allowTwoSegments: true,
  preferZone: true,
};

const r6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** 讀 `(teardrops …)`；沒有區塊回傳 null（KiCad：沒有區塊＝沒有開）。 */
export function readTeardropParams(n: SList): TeardropParams | null {
  const td = n.child('teardrops');
  if (!td) return null;
  const f = (k: string, d: boolean): boolean => (td.child(k) ? td.flag(k, d) : d);
  return {
    bestLengthRatio: td.num('best_length_ratio', 0.5),
    maxLength: td.num('max_length', 1),
    bestWidthRatio: td.num('best_width_ratio', 1),
    maxWidth: td.num('max_width', 2),
    curved: f('curved_edges', false),
    filterRatio: td.num('filter_ratio', 0.9),
    enabled: f('enabled', false),
    allowTwoSegments: f('allow_two_segments', true),
    preferZone: f('prefer_zone_connections', true),
  };
}

/** 寫入 `(teardrops …)`：焊盤放在 uuid 前，過孔放在 net 前（KiCad 10.0.8 存出的位置）。 */
export function writeTeardropParams(n: SList, t: TeardropParams): void {
  const args = [
    list('best_length_ratio', r6(t.bestLengthRatio)),
    list('max_length', r6(t.maxLength)),
    list('best_width_ratio', r6(t.bestWidthRatio)),
    list('max_width', r6(t.maxWidth)),
    list('curved_edges', yesNo(t.curved)),
    list('filter_ratio', r6(t.filterRatio)),
    list('enabled', yesNo(t.enabled)),
    list('allow_two_segments', yesNo(t.allowTwoSegments)),
    list('prefer_zone_connections', yesNo(t.preferZone)),
  ];
  const cur = n.child('teardrops');
  if (cur) {
    cur.items.length = 1;
    cur.items.push(...args);
    return;
  }
  const block = new SList([sym('teardrops'), ...args]);
  const before = n.head === 'via' ? ['net', 'uuid'] : ['uuid'];
  const items = n.items;
  let at = -1;
  for (const b of before) {
    at = items.findIndex((x, i) => i > 0 && x instanceof SList && x.head === b);
    if (at >= 0) break;
  }
  if (at >= 0) items.splice(at, 0, block);
  else items.push(block);
}

/** Board Setup › Teardrops（`.kicad_pro` 的 teardrop_parameters）裡某一組的值。 */
export function boardTeardropParams(project: unknown, target: 'td_round_shape' | 'td_rect_shape' | 'td_track_end'): TeardropParams & { boardEnabled: boolean } {
  const list0 = (project as { board?: { design_settings?: { teardrop_parameters?: unknown } } } | undefined)?.board?.design_settings?.teardrop_parameters;
  const p = (Array.isArray(list0) ? (list0 as Record<string, unknown>[]).find((x) => x.td_target_name === target) : undefined) ?? {};
  const n = (k: string, d: number): number => (typeof p[k] === 'number' ? (p[k] as number) : d);
  const b = (k: string, d: boolean): boolean => (typeof p[k] === 'boolean' ? (p[k] as boolean) : d);
  return {
    bestLengthRatio: n('td_length_ratio', 0.5),
    maxLength: n('td_maxlen', 1),
    bestWidthRatio: n('td_height_ratio', 1),
    maxWidth: n('td_maxheight', 2),
    curved: n('td_curve_segcount', 0) > 0,
    filterRatio: n('td_width_to_size_filter_ratio', 0.9),
    enabled: true,
    allowTwoSegments: b('td_allow_use_two_tracks', true),
    preferZone: !b('td_on_pad_in_zone', false),
    boardEnabled: b('td_enabled', false),
  };
}

// ───────────── 向量 ─────────────

const V = (x: number, y: number): Vec2 => ({ x, y });
const add = (a: Vec2, b: Vec2): Vec2 => V(a.x + b.x, a.y + b.y);
const sub = (a: Vec2, b: Vec2): Vec2 => V(a.x - b.x, a.y - b.y);
const mul = (a: Vec2, k: number): Vec2 => V(a.x * k, a.y * k);
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
const len = (a: Vec2): number => Math.hypot(a.x, a.y);
const norm = (a: Vec2): Vec2 => mul(a, 1 / len(a));

// ───────────── 多邊形化（頂點在圓上） ─────────────

function segs360(r: number, e: number): number {
  if (r <= 0) return 8;
  return Math.max(4, Math.round(Math.PI / Math.acos(1 - Math.min(1, e / r))));
}
const circleSegs = (r: number, e: number): number => Math.max(16, Math.ceil(segs360(r, e) / 8) * 8);

/** 圓：n 段，頂點在 s/2 + k·s（不隨焊盤旋轉）。 */
export function teardropCircle(c: Vec2, r: number, e: number): Vec2[] {
  const n = circleSegs(r, e);
  const s = (2 * Math.PI) / n;
  const out: Vec2[] = [];
  for (let k = 0; k < n; k++) {
    const a = s / 2 + k * s;
    out.push(V(c.x + r * Math.cos(a), c.y + r * Math.sin(a)));
  }
  return out;
}

/** 本地座標轉到板上：KiCad 的角度是逆時針、y 向下。 */
function place(pts: readonly Vec2[], c: Vec2, deg: number): Vec2[] {
  const a = (-deg * Math.PI) / 180;
  const co = Math.cos(a);
  const si = Math.sin(a);
  return pts.map((p) => V(c.x + p.x * co - p.y * si, c.y + p.x * si + p.y * co));
}

/** 長圓（長軸沿 x，w ≥ h）：每個半圓兩端在直邊上，中間的頂點在半段處。 */
function ovalLocal(w: number, h: number, e: number): Vec2[] {
  const r = h / 2;
  const hx = w / 2 - r;
  const n = circleSegs(r, e);
  const s = (2 * Math.PI) / n;
  const out: Vec2[] = [];
  const cap = (cx: number, a0: number): void => {
    out.push(V(cx + r * Math.cos(a0), r * Math.sin(a0)));
    for (let k = 0; k < n / 2; k++) {
      const a = a0 + s / 2 + k * s;
      out.push(V(cx + r * Math.cos(a), r * Math.sin(a)));
    }
    out.push(V(cx + r * Math.cos(a0 + Math.PI), r * Math.sin(a0 + Math.PI)));
  };
  cap(hx, -Math.PI / 2);
  cap(-hx, Math.PI / 2);
  return out.filter((p, i) => i === 0 || Math.hypot(p.x - out[i - 1]!.x, p.y - out[i - 1]!.y) > 1e-12);
}

function roundRectLocal(w: number, h: number, rc: number, e: number): Vec2[] {
  if (rc <= 0) return [V(w / 2, h / 2), V(-w / 2, h / 2), V(-w / 2, -h / 2), V(w / 2, -h / 2)];
  const hx = w / 2 - rc;
  const hy = h / 2 - rc;
  const m = circleSegs(rc, e) / 4;
  const out: Vec2[] = [];
  [V(hx, hy), V(-hx, hy), V(-hx, -hy), V(hx, -hy)].forEach((cc, q) => {
    for (let j = 0; j <= m; j++) {
      const a = ((q * 90 + (j * 90) / m) * Math.PI) / 180;
      out.push(V(cc.x + rc * Math.cos(a), cc.y + rc * Math.sin(a)));
    }
  });
  return out;
}

// ───────────── 幾何 ─────────────

function inside(poly: readonly Vec2[], q: Vec2): boolean {
  let w = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) w = !w;
  }
  return w;
}

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const L2 = dot(ab, ab);
  const t = L2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2)) : 0;
  return len(sub(p, add(a, mul(ab, t))));
}

function onBoundary(poly: readonly Vec2[], q: Vec2, tol: number): boolean {
  for (let i = 0; i < poly.length; i++) if (segDist(q, poly[i]!, poly[(i + 1) % poly.length]!) < tol) return true;
  return false;
}

const strictlyInside = (poly: readonly Vec2[], q: Vec2): boolean => inside(poly, q) && !onBoundary(poly, q, 1e-7);

/** 從 o 沿 u 射出，和多邊形邊界最遠的交點參數。 */
function rayExit(poly: readonly Vec2[], o: Vec2, u: Vec2): number {
  let best = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const e = sub(poly[(i + 1) % poly.length]!, a);
    const den = cross(u, e);
    if (Math.abs(den) < 1e-15) continue;
    const t = cross(sub(a, o), e) / den;
    const s = cross(sub(a, o), u) / den;
    if (s >= -1e-12 && s <= 1 + 1e-12 && t > best) best = t;
  }
  return best;
}

/** 直線 (p − o)·v = c 和多邊形的交點中沿 u 最遠的。 */
function lineHit(poly: readonly Vec2[], o: Vec2, u: Vec2, v: Vec2, c: number): Vec2 | null {
  let best: Vec2 | null = null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const va = dot(sub(a, o), v) - c;
    const vb = dot(sub(b, o), v) - c;
    if ((va > 0 && vb > 0) || (va < 0 && vb < 0) || va === vb) continue;
    const p = add(a, mul(sub(b, a), va / (va - vb)));
    if (!best || dot(sub(p, o), u) > dot(sub(best, o), u)) best = p;
  }
  return best;
}

/** 從 q 看多邊形、在 side 那一側的切點（相對 −u 的角度最大的頂點）。 */
function tangentPt(poly: readonly Vec2[], q: Vec2, u: Vec2, v: Vec2, side: number): Vec2 {
  let best = poly[0]!;
  let bestA = -Infinity;
  for (const p of poly) {
    const d = sub(p, q);
    const a = Math.atan2(side * dot(d, v), -dot(d, u));
    if (a > bestA + 1e-12) {
      bestA = a;
      best = p;
    }
  }
  return best;
}

/** 走線直線 O + t·u 在含起點那一段弦的進入參數。 */
function entryT(poly: readonly Vec2[], O: Vec2, u: Vec2, su: number): number {
  const ts: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = u.x * ey - u.y * ex;
    if (Math.abs(den) < 1e-12) continue;
    const wx = a.x - O.x;
    const wy = a.y - O.y;
    const tt = (wx * ey - wy * ex) / den;
    const ss = (wx * u.y - wy * u.x) / den;
    if (ss >= -1e-12 && ss <= 1 + 1e-12) ts.push(tt);
  }
  ts.sort((a, b) => a - b);
  let e = -Infinity;
  for (const x of ts) if (x <= su + 1e-9) e = x;
  return e;
}

function segsCross(p: Vec2, q: Vec2, a: Vec2, b: Vec2): boolean {
  const d1 = cross(sub(q, p), sub(a, p));
  const d2 = cross(sub(q, p), sub(b, p));
  const d3 = cross(sub(b, a), sub(p, a));
  const d4 = cross(sub(b, a), sub(q, a));
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** 多邊形（含內部）到線段的距離。 */
function polyDistToSeg(poly: readonly Vec2[], a: Vec2, b: Vec2): number {
  if (inside(poly, a) || inside(poly, b)) return 0;
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    if (segsCross(p, q, a, b)) return 0;
    m = Math.min(m, segDist(p, a, b), segDist(q, a, b), segDist(a, p, q), segDist(b, p, q));
  }
  return m;
}

function polyDistToPoly(A: readonly Vec2[], B: readonly Vec2[]): number {
  if (inside(A, B[0]!) || inside(B, A[0]!)) return 0;
  let m = Infinity;
  for (let i = 0; i < B.length; i++) m = Math.min(m, polyDistToSeg(A, B[i]!, B[(i + 1) % B.length]!));
  return m;
}

function segSegDist(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
  const o = (p: Vec2, q: Vec2, r: Vec2): number => Math.sign(cross(sub(q, p), sub(r, p)));
  if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return 0;
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
}

// ───────────── 錨點與障礙物 ─────────────

/** 障礙物的精確外形：膠囊（線段＋半徑，圓與過孔是長度 0 的線段）或多邊形外擴 r（圓角矩形）。 */
type Exact = { kind: 'seg'; a: Vec2; b: Vec2; r: number } | { kind: 'poly'; poly: Vec2[]; r: number };

interface AnchorShape {
  poly: Vec2[];
  round: boolean;
  r: number;
  minor: number;
}

export interface TeardropAnchor {
  kind: 'pad' | 'via' | 'track';
  node: SList;
  c: Vec2;
  net: string;
  /** 所在銅層（null＝全部）。 */
  layers: string[] | null;
  shape: AnchorShape;
  exact: Exact;
  params: TeardropParams;
  pad?: PlacedPad;
}

function exactDist(o: Exact, poly: readonly Vec2[]): number {
  return o.kind === 'seg' ? polyDistToSeg(poly, o.a, o.b) - o.r : polyDistToPoly(poly, o.poly) - o.r;
}

/** 焊盤的多邊形（給淚滴用的切法）；不支援的形狀（梯形、自訂）回傳 null。 */
export function teardropPadShape(pp: PlacedPad, e: number): { shape: AnchorShape; exact: Exact } | null {
  const g = pp.geometry;
  const c = g.at;
  const w = g.size.x;
  const h = g.size.y;
  const minor = Math.min(w, h);
  if (g.shape === 'circle' || (g.shape === 'oval' && w === h)) {
    return { shape: { poly: teardropCircle(c, w / 2, e), round: true, r: w / 2, minor: w }, exact: { kind: 'seg', a: c, b: c, r: w / 2 } };
  }
  if (g.shape === 'oval') {
    const local = w >= h ? ovalLocal(w, h, e) : ovalLocal(h, w, e).map((q) => V(-q.y, q.x));
    const L = Math.abs(w - h) / 2;
    const [a, b] = place(w >= h ? [V(-L, 0), V(L, 0)] : [V(0, -L), V(0, L)], c, g.rotation);
    return { shape: { poly: place(local, c, g.rotation), round: false, r: minor / 2, minor }, exact: { kind: 'seg', a: a!, b: b!, r: minor / 2 } };
  }
  if (g.shape === 'rect' || g.shape === 'roundrect') {
    const rc = g.shape === 'roundrect' ? (g.roundrectRatio ?? 0.25) * minor : 0;
    return {
      shape: { poly: place(roundRectLocal(w, h, rc, e), c, g.rotation), round: false, r: minor / 2, minor },
      exact: { kind: 'poly', poly: place(roundRectLocal(w - 2 * rc, h - 2 * rc, 0, e), c, g.rotation), r: rc },
    };
  }
  return null;
}

/** 不支援淚滴的焊盤當障礙物時的外形。 */
function fallbackExact(pp: PlacedPad): Exact | null {
  const polys = padOutline(pp.geometry, 32);
  const p = polys[0];
  return p && p.length >= 3 ? { kind: 'poly', poly: p, r: 0 } : null;
}

function viaLayerSpan(v: Via, copper: readonly string[]): string[] | null {
  if (v.type === 'through') return null;
  const i = copper.indexOf(v.layers[0]);
  const j = copper.indexOf(v.layers[1]);
  if (i < 0 || j < 0) return [...v.layers];
  return copper.slice(Math.min(i, j), Math.max(i, j) + 1);
}

// ───────────── 產生 ─────────────

export interface TeardropZone {
  type: 'padvia' | 'track_end';
  net: string;
  layer: string;
  pts: Vec2[];
  /** 錨點（焊盤、過孔，或走線對走線時較寬的走線）。 */
  anchor: SList;
}

export interface TeardropOptions {
  /** `.kicad_pro` 的 JSON（間距、max_error）。 */
  project?: unknown;
  /** 每個焊盤／過孔用的參數；回傳 null 或 enabled 為 false 就不做。預設讀它自己的 `(teardrops …)`。 */
  paramsOf?(kind: 'pad' | 'via', node: SList): TeardropParams | null;
  /** 走線對走線（Board Setup 的 td_track_end）；null／undefined 不做。 */
  trackToTrack?: TeardropParams | null;
}

interface Seg {
  a: Vec2;
  b: Vec2;
  w: number;
  layer: string;
  net: string;
  node: SList;
}

interface Draft {
  A: TeardropAnchor;
  t: Seg;
  tw: number;
  tw2: number;
  W: number;
  Lt: number;
  u: Vec2;
  v: Vec2;
  O: Vec2;
  coff: number;
  d: number;
  start: Vec2;
  layer: string;
  net: string;
  E: Vec2;
  u2: Vec2;
  v2: Vec2;
  J: Vec2;
  rem: number;
  mode: 'single' | 'two' | 'trunc';
}

/** 簡單的格點索引（走線、障礙物用）。 */
class Grid<T> {
  private cells = new Map<string, T[]>();
  constructor(private size: number) {}
  private key(i: number, j: number): string {
    return `${i},${j}`;
  }
  insert(minX: number, minY: number, maxX: number, maxY: number, item: T): void {
    const s = this.size;
    for (let i = Math.floor(minX / s); i <= Math.floor(maxX / s); i++)
      for (let j = Math.floor(minY / s); j <= Math.floor(maxY / s); j++) {
        const k = this.key(i, j);
        const c = this.cells.get(k);
        if (c) c.push(item);
        else this.cells.set(k, [item]);
      }
  }
  query(minX: number, minY: number, maxX: number, maxY: number): Set<T> {
    const s = this.size;
    const out = new Set<T>();
    for (let i = Math.floor(minX / s); i <= Math.floor(maxX / s); i++)
      for (let j = Math.floor(minY / s); j <= Math.floor(maxY / s); j++) for (const x of this.cells.get(this.key(i, j)) ?? []) out.add(x);
    return out;
  }
}

function bboxOf(pts: readonly Vec2[], pad = 0): [number, number, number, number] {
  let a = Infinity;
  let b = Infinity;
  let c = -Infinity;
  let d = -Infinity;
  for (const p of pts) {
    a = Math.min(a, p.x);
    b = Math.min(b, p.y);
    c = Math.max(c, p.x);
    d = Math.max(d, p.y);
  }
  return [a - pad, b - pad, c + pad, d + pad];
}

/** 由電路板產生全部淚滴（不改文件）。 */
export function generateTeardrops(board: BoardShape, opt: TeardropOptions = {}): TeardropZone[] {
  const proj = zoneFillProject(opt.project);
  const e = proj.rules.maxError;
  const minClr = proj.rules.minClearance;
  const clearance = (a: string, b: string): number => Math.max(proj.clearanceOf(a || undefined), proj.clearanceOf(b || undefined), minClr);
  const paramsOf = opt.paramsOf ?? ((_k: 'pad' | 'via', n: SList) => readTeardropParams(n));
  const copper = board.copperLayers;

  // 走線（只有直線段會長淚滴；圓弧當障礙物）
  const segs: Seg[] = [];
  const obstSegs: Seg[] = [];
  for (const t of board.tracks) {
    if (!t.net) continue;
    if (t.kind === 'segment') {
      const s = { a: t.start, b: t.end, w: t.width, layer: t.layer, net: t.net, node: t.node };
      segs.push(s);
      obstSegs.push(s);
    } else {
      const pl = arcToPolyline({ start: t.start, mid: t.mid!, end: t.end }, e);
      for (let i = 0; i + 1 < pl.length; i++) obstSegs.push({ a: pl[i]!, b: pl[i + 1]!, w: t.width, layer: t.layer, net: t.net, node: t.node });
    }
  }
  const segGrid = new Grid<Seg>(2);
  for (const s of segs) segGrid.insert(Math.min(s.a.x, s.b.x), Math.min(s.a.y, s.b.y), Math.max(s.a.x, s.b.x), Math.max(s.a.y, s.b.y), s);

  // 錨點（焊盤、過孔）與障礙物
  const anchors: TeardropAnchor[] = [];
  const obstacles: { exact: Exact; net: string; layers: string[] | null; track?: true }[] = [];
  for (const v of board.vias) {
    const layers = viaLayerSpan(v, copper);
    const exact: Exact = { kind: 'seg', a: v.at, b: v.at, r: v.size / 2 };
    obstacles.push({ exact, net: v.net ?? '', layers });
    if (!v.net) continue;
    const params = paramsOf('via', v.node);
    if (!params?.enabled) continue;
    anchors.push({ kind: 'via', node: v.node, c: v.at, net: v.net, layers, shape: { poly: teardropCircle(v.at, v.size / 2, e), round: true, r: v.size / 2, minor: v.size }, exact, params });
  }
  for (const fp of board.footprints)
    for (const pp of fp.pads) {
      if (!pp.copperLayers.length) continue;
      const sh = teardropPadShape(pp, e);
      const layers = pp.pad.layers.includes('*.Cu') ? null : pp.copperLayers;
      const ex = sh?.exact ?? fallbackExact(pp);
      if (ex) obstacles.push({ exact: ex, net: pp.net ?? '', layers });
      if (!sh || !pp.net || pp.pad.type === 'np_thru_hole') continue;
      const params = paramsOf('pad', pp.pad.node);
      if (!params?.enabled) continue;
      anchors.push({ kind: 'pad', node: pp.pad.node, c: pp.geometry.at, net: pp.net, layers, shape: sh.shape, exact: sh.exact, params, pad: pp });
    }
  for (const s of obstSegs) obstacles.push({ exact: { kind: 'seg', a: s.a, b: s.b, r: s.w / 2 }, net: s.net, layers: [s.layer], track: true });
  const obstGrid = new Grid<(typeof obstacles)[number]>(2);
  for (const o of obstacles) {
    const x = o.exact;
    const [a, b, c, d] = x.kind === 'seg' ? bboxOf([x.a, x.b], x.r) : bboxOf(x.poly, x.r);
    obstGrid.insert(a, b, c, d, o);
  }

  // 同網路的填充覆銅（Prefer zone connection：接到覆銅的焊盤不做；過孔照做）
  const fills = board.zones.filter((z) => !z.node.child('attr')?.child('teardrop') && z.net).flatMap((z) => z.filled.map((f) => ({ net: z.net!, layer: f.layer, pts: f.pts })));
  const zoneConn = (A: TeardropAnchor, L: string): boolean => {
    const fs = fills.filter((f) => f.net === A.net && f.layer === L);
    if (!fs.length) return false;
    const poly = A.shape.poly;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const n = Math.max(1, Math.ceil(len(sub(b, a)) / 0.05));
      for (let k = 0; k < n; k++) {
        const p = add(a, mul(sub(b, a), k / n));
        const q = add(p, mul(norm(sub(p, A.c)), 0.01));
        if (fs.some((f) => inside(f.pts, q))) return true;
      }
    }
    return false;
  };

  const onLayer = (layers: string[] | null, L: string): boolean => (layers ? layers.includes(L) : true);
  const drafts: Draft[] = [];
  for (const A of anchors) {
    const [x0, y0, x1, y1] = bboxOf(A.shape.poly, 1e-6);
    for (const t of segGrid.query(x0, y0, x1, y1)) {
      if (t.net !== A.net || !onLayer(A.layers, t.layer)) continue;
      if (A.kind === 'pad' && A.params.preferZone && zoneConn(A, t.layer)) continue;
      const poly = A.shape.poly;
      const ina = strictlyInside(poly, t.a);
      const inb = strictlyInside(poly, t.b);
      if (ina === inb) {
        // 穿過錨點（兩端都在外面）：從離中心最近的點往兩端各做一個
        if (ina) continue;
        const ab = sub(t.b, t.a);
        const L2 = dot(ab, ab);
        if (L2 < 1e-12) continue;
        const m = add(t.a, mul(ab, Math.max(0, Math.min(1, dot(sub(A.c, t.a), ab) / L2))));
        if (!strictlyInside(poly, m)) continue;
        for (const far of [t.a, t.b]) {
          const d = build(A, t, m, far, segGrid);
          if (d) drafts.push(d);
        }
        continue;
      }
      const d = build(A, t, ina ? t.a : t.b, ina ? t.b : t.a, segGrid);
      if (d) drafts.push(d);
    }
  }

  // 走線對走線：寬度不同的兩段走線相接處，窄的那段在寬的端點長淚滴（錨點＝以寬線寬為直徑的圓）
  if (opt.trackToTrack?.enabled) {
    const P = opt.trackToTrack;
    for (const wide of segs)
      for (const end of [wide.a, wide.b]) {
        const r = wide.w / 2;
        for (const t of segGrid.query(end.x - 1e-6, end.y - 1e-6, end.x + 1e-6, end.y + 1e-6)) {
          if (t === wide || t.net !== wide.net || t.layer !== wide.layer || t.w >= wide.w) continue;
          const atA = len(sub(t.a, end)) < 1e-6;
          if (!atA && len(sub(t.b, end)) >= 1e-6) continue;
          const A: TeardropAnchor = { kind: 'track', node: wide.node, c: end, net: wide.net, layers: [wide.layer], shape: { poly: teardropCircle(end, r, e), round: true, r, minor: wide.w }, exact: { kind: 'seg', a: wide.a, b: wide.b, r }, params: P };
          const d = build(A, t, atA ? t.a : t.b, atA ? t.b : t.a, segGrid);
          if (d) drafts.push(d);
        }
      }
  }

  const out: TeardropZone[] = [];
  for (const td of drafts) {
    const pts = narrow(td, obstGrid, clearance);
    if (pts) out.push({ type: td.A.kind === 'track' ? 'track_end' : 'padvia', net: td.net, layer: td.layer, pts, anchor: td.A.node });
  }
  return out;
}

function build(A: TeardropAnchor, t: Seg, start: Vec2, far: Vec2, segGrid: Grid<Seg>): Draft | null {
  const P = A.params;
  const tw = t.w;
  const m = A.shape.minor;
  if (tw > P.filterRatio * m + 1e-9) return null;
  const W = Math.min(P.bestWidthRatio * m, P.maxWidth);
  const Lt = Math.min(P.bestLengthRatio * m, P.maxLength);
  if (W <= tw + 1e-9) return null;
  if (len(sub(far, start)) < 1e-9) return null;
  const u = norm(sub(far, start));
  const v = V(-u.y, u.x);
  const coff = dot(sub(start, A.c), v);
  const O = add(A.c, mul(v, coff));
  const d = rayExit(A.shape.poly, O, u);
  const T = d + Lt;
  const D1 = dot(sub(far, O), u);
  const base = { A, t, tw, tw2: tw, W, Lt, u, v, O, coff, d, start, layer: t.layer, net: t.net, J: far, rem: 0 };
  if (D1 >= T - 1e-9) return { ...base, E: add(O, mul(u, T)), u2: u, v2: v, mode: 'single' };
  // 走線不夠長：接到下一段（轉角 < 90°，取檔案中的第一段；下一段太短就截在它的終點），否則截在走線端點
  if (P.allowTwoSegments) {
    const near = [...segGrid.query(far.x - 1e-6, far.y - 1e-6, far.x + 1e-6, far.y + 1e-6)];
    for (const s of near) {
      if (s === t || s.net !== t.net || s.layer !== t.layer) continue;
      const fr = len(sub(s.a, far)) < 1e-6 ? s.b : len(sub(s.b, far)) < 1e-6 ? s.a : null;
      if (!fr) continue;
      const L2 = len(sub(fr, far));
      if (L2 < 1e-12) continue;
      const u2 = norm(sub(fr, far));
      if (dot(u2, u) <= 1e-9) continue;
      const rem = Math.min(T - D1, L2);
      return { ...base, E: add(far, mul(u2, rem)), u2, v2: V(-u2.y, u2.x), mode: 'two', rem, tw2: s.w };
    }
  }
  return { ...base, E: far, u2: u, v2: v, mode: 'trunc' };
}

/** 半寬 h 時的外形（直邊）。 */
function shapeFor(td: Draft, h: number): Vec2[] {
  const { A, u, v, O, coff, d, E, u2, v2 } = td;
  const tw = td.mode === 'two' ? td.tw2 : td.tw;
  const poly = A.shape.poly;
  const P0 = add(E, mul(v2, tw / 2));
  const P1 = add(E, mul(v2, -tw / 2));
  let padM: Vec2;
  let padP: Vec2;
  // 圓形錨點而走線偏離中心（超過半徑的 1/10）：焊盤側的點直接取在圓上（中線兩側各 min(h, r − |偏移|)）
  const offRule = td.mode !== 'trunc' && A.shape.round && Math.abs(coff) > 0.1 * A.shape.r;
  if (offRule && Math.min(h, A.shape.r - Math.abs(coff)) >= tw / 2 - 1e-9) {
    const r = A.shape.r;
    const hh = Math.min(h, r - Math.abs(coff));
    const at = (vv: number): Vec2 => add(A.c, add(mul(u, Math.sqrt(Math.max(0, r * r - vv * vv))), mul(v, vv)));
    padM = at(coff - hh);
    padP = at(coff + hh);
  } else {
    const q = (side: number): Vec2 => (td.mode === 'two' ? add(td.J, mul(v, (side * tw) / 2)) : side > 0 ? P0 : P1);
    const pick = (side: number): Vec2 => {
      const T = tangentPt(poly, q(side), u, v, side);
      const cref = A.shape.round && h >= A.shape.r - 1e-9 ? 0 : coff;
      if (offRule || Math.abs(dot(sub(T, A.c), v) - cref) <= h + 1e-9) return T;
      return lineHit(poly, O, u, v, side * h) ?? T;
    };
    padM = pick(-1);
    padP = pick(1);
  }
  const t3 = Math.max(entryT(poly, O, u, dot(sub(td.start, O), u)) + 0.001, Math.min(d - A.shape.minor / 2, 0) - 0.001);
  const P3 = add(O, mul(u, t3));
  // 焊盤側的點不能在 P3 後面：截到過 P3 的橫線和焊盤邊界的交點
  if (dot(sub(padM, O), u) < t3 - 1e-9) padM = add(P3, mul(v, -rayExit(poly, P3, mul(v, -1))));
  if (dot(sub(padP, O), u) < t3 - 1e-9) padP = add(P3, mul(v, rayExit(poly, P3, v)));
  if (td.mode !== 'two') return [P0, P1, padM, P3, padP];
  const J = td.J;
  const pts = [P0, P1];
  const innerSide = cross(u, u2) > 0 ? 1 : -1;
  const jointPts = (side: number): Vec2[] => {
    const p2 = add(J, mul(v2, (side * tw) / 2));
    const p1 = add(J, mul(v, (side * tw) / 2));
    return len(sub(p1, p2)) < 1e-9 ? [p1] : [p2, p1];
  };
  // 內側在第二段上的轉角點：轉角處已在焊盤內，或第二段用掉的長度 ≤ 線寬 × tan(轉角/2) 才留
  const innerKeep = (): boolean => {
    const th = Math.acos(Math.max(-1, Math.min(1, dot(u, u2))));
    if (dot(sub(J, O), u) <= d + 1e-9) return true;
    return td.rem <= tw * Math.tan(th / 2) + 1e-9;
  };
  {
    const j = jointPts(-1);
    if (j.length === 1) pts.push(j[0]!);
    else if (innerSide === -1) {
      if (innerKeep()) pts.push(j[0]!);
      pts.push(j[1]!);
    } else pts.push(j[0]!, j[1]!);
  }
  pts.push(padM, P3, padP);
  {
    const j = jointPts(1);
    if (j.length === 1) pts.push(j[0]!);
    else if (innerSide === 1) {
      pts.push(j[1]!);
      if (innerKeep()) pts.push(j[0]!);
    } else pts.push(j[1]!, j[0]!);
  }
  return pts;
}

/** 曲線邊（近似）：走線端點到焊盤側點改成三次貝茲曲線，各取 6 個中間點。KiCad 的取樣點不同（見 D15-23）。 */
function curveFor(td: Draft, pts: Vec2[]): Vec2[] {
  if (td.mode === 'two') return pts;
  const [P0, P1, padM, P3, padP] = pts as [Vec2, Vec2, Vec2, Vec2, Vec2];
  const A = td.A;
  const tangentAt = (p: Vec2, side: number): Vec2 => {
    if (!A.shape.round) return td.u;
    const r = norm(sub(p, A.c));
    const t = V(-r.y * side, r.x * side);
    return dot(t, td.u) >= 0 ? t : mul(t, -1);
  };
  const bez = (a: Vec2, c1: Vec2, c2: Vec2, b: Vec2, n: number): Vec2[] => {
    const out: Vec2[] = [];
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const s = 1 - t;
      out.push(V(s * s * s * a.x + 3 * s * s * t * c1.x + 3 * s * t * t * c2.x + t * t * t * b.x, s * s * s * a.y + 3 * s * s * t * c1.y + 3 * s * t * t * c2.y + t * t * t * b.y));
    }
    return out;
  };
  const side = (from: Vec2, to: Vec2, s: number): Vec2[] => {
    const k = 0.45 * len(sub(to, from));
    return bez(from, sub(from, mul(td.u2, k)), add(to, mul(tangentAt(to, s), k)), to, 7);
  };
  const a = side(P1, padM, 1);
  const b = side(P0, padP, -1).reverse();
  return [P1, ...a, padM, P3, padP, ...b, P0];
}

function narrow(td: Draft, grid: Grid<{ exact: Exact; net: string; layers: string[] | null; track?: true }>, clearance: (a: string, b: string) => number): Vec2[] | null {
  const h0 = td.W / 2;
  const hmin = td.tw / 2;
  const L = td.layer;
  const reach = td.d + td.Lt + td.W + len(sub(td.O, td.A.c)) + 2;
  const c = td.A.c;
  const own = td.t;
  const near: { exact: Exact; clr: number }[] = [];
  for (const o of grid.query(c.x - reach, c.y - reach, c.x + reach, c.y + reach)) {
    if (o.net === td.net || (o.layers && !o.layers.includes(L))) continue;
    if (o.exact === td.A.exact) continue;
    const clr = clearance(td.net, o.net);
    // 和錨點本身重疊的不算；和自己的走線已經違規的也不算
    if (exactDist(o.exact, td.A.shape.poly) <= 0) continue;
    const x = o.exact;
    const dT = x.kind === 'seg' ? segSegDist(own.a, own.b, x.a, x.b) - own.w / 2 - x.r : polyDistToSeg(x.poly, own.a, own.b) - own.w / 2 - x.r;
    if (dT < clr - 1e-9) continue;
    near.push({ exact: x, clr });
  }
  for (let k = 0; k <= 16; k++) {
    const h = hmin + ((h0 - hmin) * (16 - k)) / 16;
    let pts = shapeFor(td, h);
    if (td.A.params.curved) pts = curveFor(td, pts);
    if (near.every((o) => exactDist(o.exact, pts) >= o.clr - 1e-9)) return pts;
  }
  return null;
}

// ───────────── 文件 ─────────────

/** 淚滴覆銅區節點（KiCad 10.0.8：沒有 uuid、沒有名稱，填充＝外框）。 */
export function teardropZoneNode(z: TeardropZone, priority: number): SList {
  return list(
    'zone',
    list('net', z.net),
    list('layer', z.layer),
    list('hatch', sym('none'), 0.1),
    list('priority', priority),
    list('attr', list('teardrop', list('type', sym(z.type)))),
    list('connect_pads', sym('yes'), list('clearance', 0)),
    list('min_thickness', 0.0254),
    list('fill', sym('yes'), list('island_removal_mode', 1)),
    list('polygon', makePts(z.pts)),
    list('filled_polygon', list('layer', z.layer), makePts(z.pts)),
  );
}

/** 依產生順序給優先權：每一層各自從 30000 起算。 */
export function teardropZoneNodes(zones: readonly TeardropZone[]): SList[] {
  const next = new Map<string, number>();
  return zones.map((z) => {
    const p = next.get(z.layer) ?? 30000;
    next.set(z.layer, p + 1);
    return teardropZoneNode(z, p);
  });
}

/** 文件裡的淚滴覆銅區。 */
export function teardropZoneNodesOf(root: SList, type?: 'padvia' | 'track_end'): SList[] {
  return root.children('zone').filter((z) => {
    const t = z.child('attr')?.child('teardrop');
    return t !== undefined && (!type || t.child('type')?.argText(0) === type);
  });
}

/** 屬於某個焊盤／過孔的淚滴（同網路、同層，有頂點落在錨點裡或邊上）。 */
export function teardropsOfAnchor(board: BoardShape, zones: readonly SList[], anchor: SList, project?: unknown): SList[] {
  const e = zoneFillProject(project).rules.maxError;
  let poly: Vec2[] | null = null;
  let net = '';
  let layers: string[] | null = null;
  const v = board.vias.find((x) => x.node === anchor);
  if (v) {
    poly = teardropCircle(v.at, v.size / 2, e);
    net = v.net ?? '';
    layers = viaLayerSpan(v, board.copperLayers);
  } else {
    for (const fp of board.footprints)
      for (const pp of fp.pads)
        if (pp.pad.node === anchor) {
          poly = teardropPadShape(pp, e)?.shape.poly ?? padOutline(pp.geometry, 32)[0] ?? null;
          net = pp.net ?? '';
          layers = pp.pad.layers.includes('*.Cu') ? null : pp.copperLayers;
        }
  }
  if (!poly) return [];
  const P = poly;
  return zones.filter((z) => {
    const zn = z.child('net');
    const zNet = zn ? (typeof zn.arg(0) === 'number' ? (z.child('net_name')?.argText(0) ?? '') : (zn.argText(0) ?? '')) : '';
    if (zNet !== net) return false;
    const L = z.text('layer') ?? '';
    if (layers && !layers.includes(L)) return false;
    const pts = z.child('polygon')?.child('pts');
    if (!pts) return false;
    const xs = pts.compactXY;
    const list0: Vec2[] = xs ? Array.from({ length: xs.length / 2 }, (_, i) => V(xs[i * 2]!, xs[i * 2 + 1]!)) : pts.children('xy').map((q) => V(q.argNum(0), q.argNum(1)));
    return list0.some((q) => inside(P, q) || onBoundary(P, q, 2e-3));
  });
}


// ───────────── Set Teardrops 對話框的動作 ─────────────

/** 網路類別樣式：萬用字元（`*`、`?`）或正規表示式，都要整個名稱符合（rec-pcb25：tt 的 `.*out\\d+`、`in\\d+`）。 */
function patternTest(pattern: string): (net: string) => boolean {
  const wild = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  let re: RegExp | undefined;
  try {
    re = new RegExp(`^(?:${pattern})$`);
  } catch {
    re = undefined;
  }
  return (net) => wild.test(net) || !!re?.test(net);
}

/** 網路類別（`.kicad_pro`：明確指定優先，再看樣式；多個樣式符合時優先權數字小的；都沒有是 Default）。 */
export function netclassResolver(project: unknown): (net: string) => string {
  const ns = ((project as { net_settings?: Record<string, unknown> } | undefined)?.net_settings ?? {}) as Record<string, unknown>;
  const prio = new Map<string, number>();
  for (const c of (Array.isArray(ns.classes) ? ns.classes : []) as { name?: unknown; priority?: unknown }[])
    if (typeof c.name === 'string') prio.set(c.name, typeof c.priority === 'number' ? c.priority : Number.MAX_SAFE_INTEGER);
  const assign = (ns.netclass_assignments ?? {}) as Record<string, string | string[]>;
  const pats = ((Array.isArray(ns.netclass_patterns) ? ns.netclass_patterns : []) as { netclass?: unknown; pattern?: unknown }[])
    .filter((q): q is { netclass: string; pattern: string } => typeof q.netclass === 'string' && typeof q.pattern === 'string')
    .map((q) => ({ cls: q.netclass, test: patternTest(q.pattern) }));
  return (net) => {
    const a = assign[net];
    const direct = Array.isArray(a) ? a[0] : a;
    if (direct) return direct;
    let best: { cls: string; p: number } | undefined;
    for (const q of pats) if (q.test(net)) {
      const p = prio.get(q.cls) ?? Number.MAX_SAFE_INTEGER;
      if (!best || p < best.p) best = { cls: q.cls, p };
    }
    return best?.cls ?? 'Default';
  };
}

/** 對話框的「Add teardrops with specified values」：null＝保持原值（-- leave unchanged --）。比例以 % 表示。 */
export interface TeardropSpecified {
  preferZone: boolean | null;
  allowTwoSegments: boolean | null;
  filterRatio: number | null;
  bestLength: number | null;
  maxLength: number | null;
  bestWidth: number | null;
  maxWidth: number | null;
  curved: boolean | null;
}

export interface TeardropDialogState {
  pth: boolean;
  smd: boolean;
  vias: boolean;
  trackToTrack: boolean;
  /** 篩選（null＝不篩）。 */
  net: string | null;
  netclass: string | null;
  layer: string | null;
  roundOnly: boolean;
  existingOnly: boolean;
  selectedOnly: boolean;
  action: 'remove' | 'removeAll' | 'addDefault' | 'addSpecified';
  specified: TeardropSpecified;
}

export const TEARDROP_DIALOG_DEFAULTS: TeardropDialogState = {
  pth: true,
  smd: true,
  vias: true,
  trackToTrack: false,
  net: null,
  netclass: null,
  layer: null,
  roundOnly: false,
  existingOnly: false,
  selectedOnly: false,
  action: 'addDefault',
  specified: { preferZone: null, allowTwoSegments: null, filterRatio: null, bestLength: null, maxLength: null, bestWidth: null, maxWidth: null, curved: null },
};

/** 套用對話框要對文件做的改變（呼叫端包成一個復原步驟）。 */
export interface TeardropPlan {
  /** 焊盤／過孔的 `(teardrops …)`：null＝拿掉。 */
  blocks: { node: SList; params: TeardropParams | null }[];
  removeZones: SList[];
  addZones: SList[];
}

/**
 * KiCad 10.0.8 的 Set Teardrops（Edit › Edit Teardrops…）：
 * - Remove teardrops：範圍內（Scope＋Filter Items）的焊盤／過孔拿掉 `(teardrops …)` 與它們的淚滴（rec-pcb24 rmvias）。
 * - Remove all teardrops：全部的區塊與淚滴（rec-pcb22 rb-remove）。
 * - Add teardrops…：範圍內的寫入參數（預設值來自 Board Setup › Teardrops 的圓形／矩形那組），然後全板重新產生淚滴。
 * - Track to track：走線對走線的淚滴（Board Setup 的 td_track_end 那組）；沒勾時保留原有的走線對走線淚滴。
 */
export function planTeardrops(root: SList, st: TeardropDialogState, ctx: { project?: unknown; selected?: ReadonlySet<SList> } = {}): TeardropPlan {
  const board = extractBoard(root);
  const classOf = netclassResolver(ctx.project);
  const zonesPV = teardropZoneNodesOf(root, 'padvia');
  const zonesTT = teardropZoneNodesOf(root, 'track_end');
  const netOk = (net: string | undefined): boolean => (st.net === null || net === st.net) && (st.netclass === null || classOf(net ?? '') === st.netclass);
  const layerOk = (layers: string[] | null): boolean => st.layer === null || !layers || layers.includes(st.layer);
  const selOk = (n: SList): boolean => !st.selectedOnly || !!ctx.selected?.has(n);

  interface Item {
    node: SList;
    round: boolean;
    params: TeardropParams | null;
  }
  const items: Item[] = [];
  const all: Item[] = [];
  for (const v of board.vias) {
    const it = { node: v.node, round: true, params: readTeardropParams(v.node) };
    all.push(it);
    if (!st.vias || !v.net || !netOk(v.net) || !layerOk(viaLayerSpan(v, board.copperLayers)) || !selOk(v.node)) continue;
    if (st.existingOnly && !it.params?.enabled) continue;
    items.push(it);
  }
  for (const fp of board.footprints)
    for (const pp of fp.pads) {
      const p = pp.pad;
      if (p.type === 'np_thru_hole' || !pp.copperLayers.length) continue;
      const g = pp.geometry;
      const it = { node: p.node, round: g.shape === 'circle' || g.shape === 'oval', params: readTeardropParams(p.node) };
      all.push(it);
      if (!(p.type === 'thru_hole' ? st.pth : st.smd)) continue;
      if (!pp.net || !netOk(pp.net) || !layerOk(p.layers.includes('*.Cu') ? null : pp.copperLayers) || !selOk(p.node)) continue;
      if (st.roundOnly && g.shape !== 'circle') continue;
      if (st.existingOnly && !it.params?.enabled) continue;
      items.push(it);
    }

  const plan: TeardropPlan = { blocks: [], removeZones: [], addZones: [] };
  const ttFilter = (z: SList): boolean => {
    const net = z.child('net')?.argText(0) ?? '';
    return netOk(net) && (st.layer === null || z.text('layer') === st.layer);
  };
  if (st.action === 'removeAll') {
    for (const it of all) if (it.node.child('teardrops')) plan.blocks.push({ node: it.node, params: null });
    plan.removeZones.push(...zonesPV, ...zonesTT);
    return plan;
  }
  if (st.action === 'remove') {
    for (const it of items) {
      if (it.node.child('teardrops')) plan.blocks.push({ node: it.node, params: null });
      plan.removeZones.push(...teardropsOfAnchor(board, zonesPV, it.node, ctx.project));
    }
    if (st.trackToTrack) plan.removeZones.push(...zonesTT.filter(ttFilter));
    plan.removeZones = [...new Set(plan.removeZones)];
    return plan;
  }
  // Add：寫入參數，再全板重新產生
  const sp = st.specified;
  const merged = (base: TeardropParams): TeardropParams =>
    st.action === 'addDefault'
      ? { ...base, enabled: true }
      : {
          ...base,
          enabled: true,
          preferZone: sp.preferZone ?? base.preferZone,
          allowTwoSegments: sp.allowTwoSegments ?? base.allowTwoSegments,
          filterRatio: sp.filterRatio !== null ? sp.filterRatio / 100 : base.filterRatio,
          bestLengthRatio: sp.bestLength !== null ? sp.bestLength / 100 : base.bestLengthRatio,
          maxLength: sp.maxLength ?? base.maxLength,
          bestWidthRatio: sp.bestWidth !== null ? sp.bestWidth / 100 : base.bestWidthRatio,
          maxWidth: sp.maxWidth ?? base.maxWidth,
          curved: sp.curved ?? base.curved,
        };
  const fromBoard = (round: boolean): TeardropParams => {
    const { boardEnabled: _b, ...p } = boardTeardropParams(ctx.project, round ? 'td_round_shape' : 'td_rect_shape');
    return p;
  };
  const next = new Map<SList, TeardropParams>();
  for (const it of items) {
    const base = st.action === 'addDefault' ? fromBoard(it.round) : (it.params ?? fromBoard(it.round));
    const p = merged(base);
    next.set(it.node, p);
    plan.blocks.push({ node: it.node, params: p });
  }
  const tt = st.trackToTrack ? (() => { const { boardEnabled: _b, ...p } = boardTeardropParams(ctx.project, 'td_track_end'); return merged(p); })() : null;
  const gen = generateTeardrops(board, { project: ctx.project, paramsOf: (_k, n) => next.get(n) ?? readTeardropParams(n), trackToTrack: tt });
  const pv = gen.filter((z) => z.type === 'padvia');
  let tz = gen.filter((z) => z.type === 'track_end');
  plan.removeZones.push(...zonesPV);
  if (st.trackToTrack) {
    const sel = (z: TeardropZone): boolean => netOk(z.net) && (st.layer === null || z.layer === st.layer) && selOk(z.anchor);
    tz = tz.filter(sel);
    plan.removeZones.push(...zonesTT.filter(ttFilter));
  }
  plan.addZones = teardropZoneNodes([...pv, ...tz]);
  return plan;
}

/** 把計畫套用到文件（不含復原；呼叫端用 editor 包起來，或測試直接呼叫）。 */
export function applyTeardropPlan(root: SList, plan: TeardropPlan): void {
  for (const b of plan.blocks) {
    if (b.params) writeTeardropParams(b.node, b.params);
    else b.node.removeChild('teardrops');
  }
  for (const z of plan.removeZones) root.remove(z);
  insertTopLevel(root, plan.addZones);
}

/** 新的頂層節點放在 embedded_fonts／embedded_files 之前（KiCad 10 檔尾）。 */
export function insertTopLevel(root: SList, nodes: readonly SList[]): void {
  if (!nodes.length) return;
  const items = root.items;
  let at = items.length;
  while (at > 1) {
    const x = items[at - 1];
    if (x instanceof SList && (x.head === 'embedded_fonts' || x.head === 'embedded_files')) at--;
    else break;
  }
  items.splice(at, 0, ...nodes);
}
