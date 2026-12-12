// DRC 的幾何索引（15-F）：每個物件拆成「點／線段／多邊形 外擴 r」的片段，放進按層分格的索引，
// 距離 = 骨架距離 − 兩邊的 r（重疊為 ≤ 0）。圓、長圓、圓角矩形、走線、過孔都是精確的，不用多邊形近似；
// 大多邊形（覆銅填充）建邊索引，只看附近的邊。
import { EdgeIndex, arcGeometry, arcToPolyline, pointInPolygon, pointSegmentDistance, segmentSegmentDistance, vRotate, type BoardGraphic, type PlacedPad, type SList, type Vec2 } from '@webos/eda-core';
import type { Geom } from '@webos/geom';
import { padShapeOut } from '../zone-fill';

export type ShapeKind = 'pad' | 'track' | 'via' | 'zone' | 'shape' | 'hole' | 'text' | 'edge' | 'courtyard' | 'mask';

/** 一個片段：`pts` 為 1 點（圓）、2 點（膠囊）或 ≥ 3 點（多邊形），外擴 `r`。 */
export interface Piece {
  pts: Vec2[];
  r: number;
  /** 圓弧的弦：粗切（弦高 0.001 mm）放進索引，接近門檻時再用這裡的細切（弦高 0.00005 mm）重算距離。 */
  fine?: () => Piece[];
}

export interface DShape extends Piece {
  owner: SList;
  net: string;
  layer: string;
  kind: ShapeKind;
  /** 屬於哪個封裝（焊盤、封裝內的銅層圖形）。 */
  fp?: SList;
  /** 焊盤編號。 */
  num?: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  idx?: EdgeIndex;
}

const BIG = 64;

export function makeShape(owner: SList, net: string, layer: string, kind: ShapeKind, p: Piece): DShape {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of p.pts) {
    if (q.x < minX) minX = q.x;
    if (q.x > maxX) maxX = q.x;
    if (q.y < minY) minY = q.y;
    if (q.y > maxY) maxY = q.y;
  }
  const s: DShape = { owner, net, layer, kind, pts: p.pts, r: p.r, minX: minX - p.r, minY: minY - p.r, maxX: maxX + p.r, maxY: maxY + p.r };
  if (p.fine) s.fine = p.fine;
  if (p.pts.length > BIG) s.idx = new EdgeIndex(p.pts, 1);
  return s;
}

export class ShapeGrid {
  /** 層 → 格（i、j 合成一個數字當鍵，比字串鍵快）→ 形狀。 */
  private layers = new Map<string, Map<number, DShape[]>>();
  constructor(private readonly size = 2) {}
  private static key(i: number, j: number): number {
    return (i + 0x8000) * 0x10000 + (j + 0x8000);
  }
  add(s: DShape): void {
    let cells = this.layers.get(s.layer);
    if (!cells) this.layers.set(s.layer, (cells = new Map()));
    for (let i = Math.floor(s.minX / this.size); i <= Math.floor(s.maxX / this.size); i++)
      for (let j = Math.floor(s.minY / this.size); j <= Math.floor(s.maxY / this.size); j++) {
        const k = ShapeGrid.key(i, j);
        const a = cells.get(k);
        if (a) a.push(s);
        else cells.set(k, [s]);
      }
  }
  /** 外框與範圍相交的形狀。 */
  near(layer: string, minX: number, minY: number, maxX: number, maxY: number): Set<DShape> {
    const out = new Set<DShape>();
    const cells = this.layers.get(layer);
    if (!cells) return out;
    for (let i = Math.floor(minX / this.size); i <= Math.floor(maxX / this.size); i++)
      for (let j = Math.floor(minY / this.size); j <= Math.floor(maxY / this.size); j++) {
        const a = cells.get(ShapeGrid.key(i, j));
        if (a) for (const s of a) if (s.minX <= maxX && s.maxX >= minX && s.minY <= maxY && s.maxY >= minY) out.add(s);
      }
    return out;
  }
}

function contains(s: DShape | Piece, p: Vec2): boolean {
  if (s.pts.length < 3) return false;
  const idx = (s as DShape).idx;
  return idx ? idx.contains(p) : pointInPolygon(p, s.pts);
}

function edgeCount(s: Piece): number {
  return s.pts.length < 3 ? 1 : s.pts.length;
}
function edgeA(s: Piece, i: number): Vec2 {
  return s.pts[i]!;
}
function edgeB(s: Piece, i: number): Vec2 {
  const n = s.pts.length;
  return n === 1 ? s.pts[0]! : s.pts[(i + 1) % n]!;
}

/** 點到形狀的距離（在內部 ≤ 0）；超過 `limit` 時可能回傳任何大於 limit 的值。 */
export function pointDist(p: Vec2, s: DShape | Piece, limit = Infinity): number {
  if (contains(s, p)) return -s.r;
  let best = Infinity;
  const idx = (s as DShape).idx;
  if (idx && Number.isFinite(limit)) {
    const m = limit + s.r;
    for (const [a, b] of idx.near(p.x - m, p.y - m, p.x + m, p.y + m)) best = Math.min(best, pointSegmentDistance(p, a, b));
  } else for (let i = 0; i < edgeCount(s); i++) best = Math.min(best, pointSegmentDistance(p, edgeA(s, i), edgeB(s, i)));
  return best - s.r;
}

/** 兩形狀的距離（重疊為 ≤ 0）；超過 `limit` 時可能回傳任何大於 limit 的值。 */
export function shapeDist(s: DShape | Piece, t: DShape | Piece, limit = Infinity): number {
  const rr = s.r + t.r;
  if (contains(s, t.pts[0]!) || contains(t, s.pts[0]!)) return -rr;
  let best = Infinity;
  const si = (s as DShape).idx;
  const ti = (t as DShape).idx;
  if ((si || ti) && Number.isFinite(limit)) {
    // 用沒有索引（或較小）的一方逐邊，查另一方附近的邊
    const [small, big] = !ti || (si && s.pts.length < t.pts.length) ? [t, si!] : [s, ti];
    const m = limit + rr;
    for (let i = 0; i < edgeCount(small); i++) {
      const a = edgeA(small, i);
      const b = edgeB(small, i);
      for (const [c, d] of big.near(Math.min(a.x, b.x) - m, Math.min(a.y, b.y) - m, Math.max(a.x, b.x) + m, Math.max(a.y, b.y) + m)) {
        best = Math.min(best, segmentSegmentDistance(a, b, c, d));
        if (best === 0) return -rr;
      }
    }
    return best - rr;
  }
  for (let i = 0; i < edgeCount(s); i++)
    for (let k = 0; k < edgeCount(t); k++) {
      best = Math.min(best, segmentSegmentDistance(edgeA(s, i), edgeB(s, i), edgeA(t, k), edgeB(t, k)));
      if (best === 0) return -rr;
    }
  return best - rr;
}

/** 走線（直線或圓弧）的片段：直線一段膠囊；圓弧以 0.001 mm 的弦誤差拆成膠囊。 */
export function trackPieces(t: { kind: string; start: Vec2; mid?: Vec2; end: Vec2; width: number }): Piece[] {
  if (t.kind === 'arc' && t.mid) return arcPieces(t.start, t.mid, t.end, t.width / 2);
  return [{ pts: [t.start, t.end], r: t.width / 2 }];
}

/** 圓弧拆成膠囊（粗切），每段附細切。 */
export function arcPieces(start: Vec2, mid: Vec2, end: Vec2, r: number): Piece[] {
  const pl = arcToPolyline({ start, mid, end }, 0.001);
  const g = arcGeometry({ start, mid, end });
  const out: Piece[] = [];
  for (let i = 0; i + 1 < pl.length; i++) {
    const a = pl[i]!;
    const b = pl[i + 1]!;
    out.push({
      pts: [a, b],
      r,
      fine: g.degenerate
        ? undefined
        : () => {
            const mx = (a.x + b.x) / 2 - g.center.x;
            const my = (a.y + b.y) / 2 - g.center.y;
            const l = Math.hypot(mx, my) || 1;
            const m = { x: g.center.x + (mx / l) * g.radius, y: g.center.y + (my / l) * g.radius };
            const fp = arcToPolyline({ start: a, mid: m, end: b }, 0.00005);
            return fp.slice(1).map((p, k) => ({ pts: [fp[k]!, p], r }));
          },
    });
  }
  return out;
}

/** 精確一點的距離：有圓弧弦的一方改用細切再算。 */
export function fineDist(s: Piece, t: Piece, limit = Infinity): number {
  if (!s.fine && !t.fine) return shapeDist(s, t, limit);
  let best = Infinity;
  for (const x of s.fine ? s.fine() : [s]) for (const y of t.fine ? t.fine() : [t]) best = Math.min(best, shapeDist(x, y, limit));
  return best;
}

/**
 * 焊盤銅箔的片段（不含外擴）：圓、長圓、矩形、圓角矩形是精確的；倒角是直線切角（圓角部分用極細折線）；
 * 梯形、自訂用 padShapeOut 的多邊形。
 */
/** 量間距時圓弧折線的誤差（mm）。 */
const FINE_ERROR = 0.00005;

export function padPieces(pp: PlacedPad, geom: Geom): Piece[] {
  const g = pp.geometry;
  const sx = g.size.x;
  const sy = g.size.y;
  const place = (q: Vec2): Vec2 => {
    const r = vRotate(q, g.rotation);
    return { x: g.at.x + r.x, y: g.at.y + r.y };
  };
  const rect = (hx: number, hy: number, r: number): Piece => {
    if (hx < 1e-9 && hy < 1e-9) return { pts: [g.at], r };
    if (hx < 1e-9) return { pts: [place({ x: 0, y: -hy }), place({ x: 0, y: hy })], r };
    if (hy < 1e-9) return { pts: [place({ x: -hx, y: 0 }), place({ x: hx, y: 0 })], r };
    return { pts: [place({ x: -hx, y: -hy }), place({ x: hx, y: -hy }), place({ x: hx, y: hy }), place({ x: -hx, y: hy })], r };
  };
  switch (g.shape) {
    case 'circle':
      return [{ pts: [g.at], r: sx / 2 }];
    case 'oval':
      return sx >= sy ? [rect((sx - sy) / 2, 0, sy / 2)] : [rect(0, (sy - sx) / 2, sx / 2)];
    case 'rect':
      return [rect(sx / 2, sy / 2, 0)];
    case 'roundrect': {
      // KiCad 量的是精確的圓角（jetson 圓角焊盤 vs 覆銅的 actual 比內接折線小約 max_error；video U22 精確 0.1998 mm
      // 沒報是 0.5 µm 的容差）。沒有倒角：內矩形外擴圓角半徑（精確）；有倒角：倒角切直線（chamfer_ratio × 短邊），
      // 圓角用極細的折線（RoyalBlue J1 的 3 號焊盤：三個倒角、一個圓角，距離覆銅約 0.150 mm，不報）。
      const ch = new Set(pp.pad.node.num('chamfer_ratio', 0) > 0 ? (pp.pad.node.child('chamfer')?.atoms() ?? []).map(String) : []);
      const c = pp.pad.node.num('chamfer_ratio', 0) * Math.min(sx, sy);
      const rr = (g.roundrectRatio ?? 0.25) * Math.min(sx, sy);
      const hx = Math.max(0, sx / 2 - rr);
      const hy = Math.max(0, sy / 2 - rr);
      if (ch.size === 0 || c <= 0) return [rect(hx, hy, Math.max(0, rr))];
      const k = rr > 0 ? Math.max(1, Math.ceil(Math.PI / 2 / Math.acos(1 - Math.min(1, FINE_ERROR / rr)))) : 1;
      const pts: Vec2[] = [];
      const corners = [
        { sx: 1, sy: 1, a0: 0, name: 'bottom_right' },
        { sx: -1, sy: 1, a0: 90, name: 'bottom_left' },
        { sx: -1, sy: -1, a0: 180, name: 'top_left' },
        { sx: 1, sy: -1, a0: 270, name: 'top_right' },
      ];
      const rad = (d: number): number => (d * Math.PI) / 180;
      for (const q of corners) {
        const P = { x: (q.sx * sx) / 2, y: (q.sy * sy) / 2 };
        if (ch.has(q.name) && c > 0) {
          pts.push(place({ x: P.x + c * Math.cos(rad(q.a0 - 90)), y: P.y + c * Math.sin(rad(q.a0 - 90)) }));
          pts.push(place({ x: P.x + c * Math.cos(rad(q.a0 + 180)), y: P.y + c * Math.sin(rad(q.a0 + 180)) }));
        } else if (rr <= 0) pts.push(place(P));
        else
          for (let j = 0; j <= k; j++) {
            const ang = rad(q.a0 + (90 * j) / k);
            pts.push(place({ x: q.sx * hx + rr * Math.cos(ang), y: q.sy * hy + rr * Math.sin(ang) }));
          }
      }
      return [{ pts, r: 0 }];
    }
  }
  return padShapeOut(pp, 0, 0.005, geom).map((pts) => ({ pts, r: 0 }));
}

/** 圖形（已在板座標）的片段：線、弧是膠囊；填滿的矩形／多邊形是多邊形外擴線寬一半；沒填滿的只有外框；圓同理。文字不處理。 */
export function graphicPieces(g: BoardGraphic): Piece[] {
  const r = g.stroke.width / 2;
  const filled = g.fill !== 'none';
  const ring = (pts: Vec2[]): Piece[] => pts.map((p, i) => ({ pts: [p, pts[(i + 1) % pts.length]!], r }));
  switch (g.kind) {
    case 'line':
      return [{ pts: [g.start, g.end], r }];
    case 'arc':
      return arcPieces(g.start, g.mid, g.end, r);
    case 'circle': {
      const R = Math.hypot(g.end.x - g.center.x, g.end.y - g.center.y);
      if (filled) return [{ pts: [g.center], r: R + r }];
      const n = Math.max(16, Math.ceil((2 * Math.PI) / Math.acos(Math.max(-1, 1 - 0.001 / Math.max(R, 1e-6)))));
      return ring(Array.from({ length: n }, (_, k) => ({ x: g.center.x + R * Math.cos((2 * Math.PI * k) / n), y: g.center.y + R * Math.sin((2 * Math.PI * k) / n) })));
    }
    case 'rect': {
      const pts = [g.start, { x: g.end.x, y: g.start.y }, g.end, { x: g.start.x, y: g.end.y }];
      return filled ? [{ pts, r }] : ring(pts);
    }
    case 'poly':
      if (g.pts.length < 3) return g.pts.length === 2 ? [{ pts: g.pts, r }] : [];
      return filled ? [{ pts: g.pts, r }] : ring(g.pts);
    default:
      return [];
  }
}

/** 線段 ab 上離點 p 最近的點。 */
function nearestOnSeg(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** 兩線段的交點（沿 ab 方向的參數 t 一併回傳）；平行或不相交時 null。 */
function segCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { p: Vec2; t: number } | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-15) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  if (t < -1e-12 || t > 1 + 1e-12 || u < -1e-12 || u > 1 + 1e-12) return null;
  return { p: { x: a.x + rx * t, y: a.y + ry * t }, t };
}

/** 是否是軸向的矩形（4 個頂點、沒有外擴）。 */
export function isAxisRect(s: Piece): boolean {
  return (
    s.pts.length === 4 &&
    s.r === 0 &&
    s.pts.every((p, i) => {
      const q = s.pts[(i + 1) % 4]!;
      return Math.abs(p.x - q.x) < 1e-9 || Math.abs(p.y - q.y) < 1e-9;
    })
  );
}

/** 碰撞點計算時形狀的附加資訊：焊盤／過孔的中心，與是否是軸向的矩形焊盤（KiCad 的矩形，不當多邊形處理）。 */
export interface CollideInfo {
  center?: Vec2;
  rectPad?: boolean;
}

/**
 * DRC 標記的位置：兩個形狀碰撞（或最接近）的那一點。由 KiCad 10.0.8 排除鍵裡的標記座標歸納（rec-pcb17 的實驗板 short、nn、
 * zsh 與 microwave；DECISIONS D15-21），依序：
 *  1. 走線／線段的端點（起點先）在另一個形狀裡 → 那個端點（short U11、nn U5／U8）；
 *  2. 線段的中心線穿進另一個形狀 → 從起點走第一個碰到外框的點（nn U4：gr_line 穿過焊盤）；
 *  3. 焊盤／過孔的中心在多邊形裡 → 中心（nn U3、zsh cell3／5、microwave POLY 的 2 號焊盤）；
 *  4. 多邊形（銅層圖形、覆銅，不含矩形焊盤）的頂點在另一個形狀裡（含邊上）→ 第一個這樣的頂點（microwave POLY 的 1 號焊盤）；
 *  5. 兩個矩形焊盤：一個的左上角嚴格在另一個裡面 → 那個角（nn U6／U7 小焊盤在大焊盤裡）；否則重疊範圍上緣的中點
 *     （short U3／U4／U6／U10）；
 *  6. 外框相交 → 沿多邊形的邊走，第一個交點（short U9、zsh cell4）；
 *  7. 沒有重疊 → 最接近的一對點，取多邊形（只有一邊是時）或第一個形狀骨架上的那一點（eps 平行走線：第一條的起點；
 *     srcA、short U2 走線在矩形焊盤旁：焊盤的左上／左下角）。
 * 未量到的組合（圓弧、圓角、旋轉的焊盤、圓形過孔…）是推定，KiCad 可能在別的點（排除時用同類型、同物件配對補救）。
 */
export function collisionPoint(a: DShape | Piece, b: DShape | Piece, ia: CollideInfo = {}, ib: CollideInfo = {}): Vec2 {
  const inside = (p: Vec2, s: Piece): boolean => pointDist(p, { pts: s.pts, r: s.r }) <= 1e-9;
  const pairs = [
    [a, b, ia, ib],
    [b, a, ib, ia],
  ] as const;
  // 1. 線段端點
  for (const [x, y] of pairs) if (x.pts.length === 2) for (const p of x.pts) if (inside(p, y)) return p;
  // 2. 線段中心線穿進另一個形狀（另一個是多邊形時）
  for (const [x, y] of pairs) {
    if (x.pts.length !== 2 || y.pts.length < 3) continue;
    let best: { p: Vec2; t: number } | null = null;
    for (let k = 0; k < y.pts.length; k++) {
      const c = segCross(x.pts[0]!, x.pts[1]!, y.pts[k]!, y.pts[(k + 1) % y.pts.length]!);
      if (c && (!best || c.t < best.t)) best = c;
    }
    if (best) return best.p;
  }
  const poly = (s: Piece, i: CollideInfo): boolean => s.pts.length >= 3 && !i.rectPad;
  // 3. 焊盤中心在多邊形裡
  // （多邊形本身，不含線寬：microwave POLY 的 1 號焊盤中心只在線寬範圍內，KiCad 取的是頂點）
  for (const [, y, ix, iy] of pairs) if (ix.center && poly(y, iy) && contains(y, ix.center)) return ix.center;
  // 4. 多邊形頂點在另一個形狀裡（含剛好在邊上：microwave POLY 的頂點落在 1 號焊盤的上緣）
  for (const [x, y, ix] of pairs) if (poly(x, ix)) for (const p of x.pts) if (inside(p, y)) return p;
  if (ia.rectPad && ib.rectPad) {
    const box = (s: Piece) => ({ x0: Math.min(...s.pts.map((p) => p.x)), x1: Math.max(...s.pts.map((p) => p.x)), y0: Math.min(...s.pts.map((p) => p.y)), y1: Math.max(...s.pts.map((p) => p.y)) });
    const p = box(a);
    const q = box(b);
    const strictly = (x: number, y: number, r: typeof p): boolean => x > r.x0 + 5e-7 && x < r.x1 - 5e-7 && y > r.y0 + 5e-7 && y < r.y1 - 5e-7;
    if (strictly(q.x0, q.y0, p)) return { x: q.x0, y: q.y0 };
    if (strictly(p.x0, p.y0, q)) return { x: p.x0, y: p.y0 };
    const x0 = Math.max(p.x0, q.x0);
    const x1 = Math.min(p.x1, q.x1);
    const y0 = Math.max(p.y0, q.y0);
    const y1 = Math.min(p.y1, q.y1);
    if (x0 <= x1 + 1e-9 && y0 <= y1 + 1e-9) return { x: (x0 + x1) / 2, y: y0 };
  }
  // 6. 外框相交：沿多邊形（沒有時沿第一個形狀）的邊走
  const [walk, other] = poly(b, ib) && !poly(a, ia) ? [b, a] : [a, b];
  if (walk.pts.length >= 3 && other.pts.length >= 3) {
    const n = walk.pts.length;
    for (let i = 0; i < n; i++) {
      const p0 = walk.pts[i]!;
      const p1 = walk.pts[(i + 1) % n]!;
      let best: { p: Vec2; t: number } | null = null;
      for (let k = 0; k < other.pts.length; k++) {
        const c = segCross(p0, p1, other.pts[k]!, other.pts[(k + 1) % other.pts.length]!);
        if (c && (!best || c.t < best.t)) best = c;
      }
      if (best) return best.p;
    }
  }
  // 7. 最接近的一對點，取一個形狀骨架（中心線）上的那一點，同距離時先遇到的。只有一邊是多邊形（焊盤）時取多邊形上的點，
  //    否則取第一個形狀（rec-pcb18 eps：平行的兩條走線取第一條的起點；srcA：走線在焊盤上方或下方都取焊盤的角）。
  //    多邊形的邊從第一個頂點倒著走（矩形焊盤：左上 → 左下 → 右下 → 右上；srcA 取左上角、short U2 取左下角）
  const [pa, pb] = a.pts.length < 3 && b.pts.length >= 3 ? [b, a] : [a, b];
  let bp: Vec2 = pa.pts[0]!;
  let bd = Infinity;
  const segs = (s: Piece): [Vec2, Vec2][] => {
    const n = s.pts.length;
    if (n === 1) return [[s.pts[0]!, s.pts[0]!]];
    if (n === 2) return [[s.pts[0]!, s.pts[1]!]];
    return s.pts.map((_, i) => [s.pts[(n - i) % n]!, s.pts[(n - i - 1) % n]!] as [Vec2, Vec2]);
  };
  // 沿 pa 的路徑依序看每個候選點（線段起點、對方頂點在線段上的投影、線段終點），取第一個距離最小的
  const qs = segs(pb);
  const dist = (p: Vec2): number => {
    let d = Infinity;
    for (const [q0, q1] of qs) d = Math.min(d, pointSegmentDistance(p, q0, q1));
    return d;
  };
  for (const [p0, p1] of segs(pa)) {
    const len2 = (p1.x - p0.x) ** 2 + (p1.y - p0.y) ** 2;
    const mids = pb.pts
      .map((q) => nearestOnSeg(q, p0, p1))
      .map((p) => ({ p, t: len2 > 0 ? ((p.x - p0.x) * (p1.x - p0.x) + (p.y - p0.y) * (p1.y - p0.y)) / len2 : 0 }))
      .sort((x, y) => x.t - y.t)
      .map((m) => m.p);
    for (const p of [p0, ...mids, p1]) {
      const d = dist(p);
      if (d < bd - 1e-12) (bd = d), (bp = p);
    }
  }
  return bp;
}

/**
 * 物件對板邊的標記位置（rec-pcb18 實驗板 silk 的排除鍵）：骨架（中心線）相交時取交點（沿物件從起點走第一個）；
 * 否則取物件骨架上離板邊最近的點，同距離時取先遇到的（平行的絲印線取起點）。圓弧是折線近似，與 KiCad 不一定相同。
 */
export function edgeMarker(item: Piece, edge: Piece): Vec2 {
  const segs = (s: Piece): [Vec2, Vec2][] => (s.pts.length === 1 ? [[s.pts[0]!, s.pts[0]!]] : s.pts.length === 2 ? [[s.pts[0]!, s.pts[1]!]] : s.pts.map((p, i) => [p, s.pts[(i + 1) % s.pts.length]!] as [Vec2, Vec2]));
  const es = segs(edge);
  for (const [p0, p1] of segs(item)) {
    let best: { p: Vec2; t: number } | null = null;
    for (const [q0, q1] of es) {
      const c = segCross(p0, p1, q0, q1);
      if (c && (!best || c.t < best.t)) best = c;
    }
    if (best) return best.p;
  }
  let bp = item.pts[0]!;
  let bd = Infinity;
  for (const [p0, p1] of segs(item))
    for (const [q0, q1] of es)
      for (const p of [p0, p1, nearestOnSeg(q0, p0, p1), nearestOnSeg(q1, p0, p1)]) {
        const q = nearestOnSeg(p, q0, q1);
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < bd - 1e-12) (bd = d), (bp = p);
      }
  return bp;
}
