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
  private cells = new Map<string, DShape[]>();
  constructor(private readonly size = 2) {}
  add(s: DShape): void {
    for (let i = Math.floor(s.minX / this.size); i <= Math.floor(s.maxX / this.size); i++)
      for (let j = Math.floor(s.minY / this.size); j <= Math.floor(s.maxY / this.size); j++) {
        const k = `${s.layer}|${i}|${j}`;
        const a = this.cells.get(k);
        if (a) a.push(s);
        else this.cells.set(k, [s]);
      }
  }
  /** 外框與範圍相交的形狀。 */
  near(layer: string, minX: number, minY: number, maxX: number, maxY: number): Set<DShape> {
    const out = new Set<DShape>();
    for (let i = Math.floor(minX / this.size); i <= Math.floor(maxX / this.size); i++)
      for (let j = Math.floor(minY / this.size); j <= Math.floor(maxY / this.size); j++)
        for (const s of this.cells.get(`${layer}|${i}|${j}`) ?? []) if (s.minX <= maxX && s.maxX >= minX && s.minY <= maxY && s.maxY >= minY) out.add(s);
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
