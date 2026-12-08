import { bboxAdd, bboxEmpty, type BBox } from './bbox';
import { vCross, vDist, vRotate, type Vec2 } from './vec';

/** 鞋帶公式的有號面積（以原始座標計：y 向上時逆時針為正，y 向下時順時針為正）。 */
export function polygonSignedArea(pts: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export const polygonArea = (pts: readonly Vec2[]): number => Math.abs(polygonSignedArea(pts));

export function polygonBBox(pts: readonly Vec2[]): BBox {
  const b = bboxEmpty();
  for (const p of pts) bboxAdd(b, p);
  return b;
}

export function polygonCentroid(pts: readonly Vec2[]): Vec2 {
  const a = polygonSignedArea(pts);
  if (Math.abs(a) < 1e-12) {
    const s = pts.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: s.x / (pts.length || 1), y: s.y / (pts.length || 1) };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % n]!;
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

/** 奇偶規則的點在多邊形內判斷（邊界上的點不保證結果；需要容差請用 `pointPolygonDistance`）。 */
export function pointInPolygon(p: Vec2, pts: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** 點到線段的最短距離。 */
export function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return vDist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 兩線段是否相交（含端點接觸與共線重疊）。 */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2): number => {
    const v = vCross({ x: q.x - p.x, y: q.y - p.y }, { x: r.x - p.x, y: r.y - p.y });
    return v > 1e-12 ? 1 : v < -1e-12 ? -1 : 0;
  };
  const on = (p: Vec2, q: Vec2, r: Vec2): boolean => Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && on(a, b, c)) || (o2 === 0 && on(a, b, d)) || (o3 === 0 && on(c, d, a)) || (o4 === 0 && on(c, d, b));
}

/** 兩線段的最短距離（相交為 0）。 */
export function segmentSegmentDistance(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

/** 點到多邊形的距離：內部為 0，否則為到邊界的最短距離。 */
export function pointPolygonDistance(p: Vec2, pts: readonly Vec2[]): number {
  if (pts.length === 0) return Infinity;
  if (pointInPolygon(p, pts)) return 0;
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) best = Math.min(best, pointSegmentDistance(p, pts[j]!, pts[i]!));
  return best;
}

/** 線段到多邊形的距離（0 = 相交或在內部）。 */
export function segmentPolygonDistance(a: Vec2, b: Vec2, pts: readonly Vec2[]): number {
  if (pts.length === 0) return Infinity;
  if (pointInPolygon(a, pts) || pointInPolygon(b, pts)) return 0;
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    best = Math.min(best, segmentSegmentDistance(a, b, pts[j]!, pts[i]!));
    if (best === 0) return 0;
  }
  return best;
}

/** 兩多邊形的最短距離（重疊或包含為 0）。 */
export function polygonDistance(p: readonly Vec2[], q: readonly Vec2[]): number {
  if (p.length === 0 || q.length === 0) return Infinity;
  if (pointInPolygon(p[0]!, q) || pointInPolygon(q[0]!, p)) return 0;
  let best = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    for (let k = 0, l = q.length - 1; k < q.length; l = k++) {
      best = Math.min(best, segmentSegmentDistance(p[j]!, p[i]!, q[l]!, q[k]!));
      if (best === 0) return 0;
    }
  }
  return best;
}

export const polygonsOverlap = (p: readonly Vec2[], q: readonly Vec2[], tolerance = 0): boolean => polygonDistance(p, q) <= tolerance;

export function isConvex(pts: readonly Vec2[]): boolean {
  let sign = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const c = pts[(i + 2) % n]!;
    const z = vCross({ x: b.x - a.x, y: b.y - a.y }, { x: c.x - b.x, y: c.y - b.y });
    if (Math.abs(z) < 1e-12) continue;
    const s = z > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** 多邊形周長（閉合）。 */
export function polygonPerimeter(pts: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += vDist(pts[j]!, pts[i]!);
  return s;
}

/** 以中心、寬高、旋轉（度）建立矩形頂點（4 點）。 */
export function rectPolygon(center: Vec2, w: number, h: number, rotDeg = 0): Vec2[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ].map((p) => {
    const r = vRotate(p, rotDeg);
    return { x: center.x + r.x, y: center.y + r.y };
  });
}

/** 圓的多邊形近似（內接，`segments` 邊）。 */
export function circlePolygon(center: Vec2, r: number, segments = 32): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (2 * Math.PI * i) / segments;
    out.push({ x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a) });
  }
  return out;
}

/** 線段加寬成「膠囊」多邊形（兩端半圓），用於軌跡的實際銅箔形狀。 */
export function capsulePolygon(a: Vec2, b: Vec2, width: number, arcSegments = 8): Vec2[] {
  const r = width / 2;
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const out: Vec2[] = [];
  for (let i = 0; i <= arcSegments; i++) {
    const t = ang - Math.PI / 2 + (Math.PI * i) / arcSegments;
    out.push({ x: b.x + r * Math.cos(t), y: b.y + r * Math.sin(t) });
  }
  for (let i = 0; i <= arcSegments; i++) {
    const t = ang + Math.PI / 2 + (Math.PI * i) / arcSegments;
    out.push({ x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t) });
  }
  return out;
}

/** 圓角矩形（四角圓弧各 `cornerSegments` 段）。`radius` 會被限制在短邊的一半。 */
export function roundRectPolygon(center: Vec2, w: number, h: number, radius: number, rotDeg = 0, cornerSegments = 8): Vec2[] {
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
  if (r === 0) return rectPolygon(center, w, h, rotDeg);
  const hw = w / 2 - r;
  const hh = h / 2 - r;
  const corners: [number, number, number][] = [
    [hw, hh, 0],
    [-hw, hh, 90],
    [-hw, -hh, 180],
    [hw, -hh, 270],
  ];
  const out: Vec2[] = [];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= cornerSegments; i++) {
      const a = ((start + (90 * i) / cornerSegments) * Math.PI) / 180;
      const p = { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
      const q = vRotate(p, rotDeg);
      out.push({ x: center.x + q.x, y: center.y + q.y });
    }
  }
  return out;
}

/** 橢圓形（oval = 兩端半圓的長圓）。 */
export function ovalPolygon(center: Vec2, w: number, h: number, rotDeg = 0, arcSegments = 8): Vec2[] {
  return roundRectPolygon(center, w, h, Math.min(w, h) / 2, rotDeg, arcSegments);
}

/**
 * 大多邊形（銅區填充）的邊索引：依格子分桶，點是否在內只掃同一列的邊、距離只看附近的邊
 * （RoyalBlue54L-Feather 的大片填充逐邊比對要 100 秒，索引後不到 1 秒）。
 */
export class EdgeIndex {
  private readonly rows = new Map<number, number[]>();
  private readonly cells = new Map<string, number[]>();
  constructor(
    readonly pts: readonly Vec2[],
    private readonly cell: number,
  ) {
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % n]!;
      const y0 = Math.floor(Math.min(a.y, b.y) / cell);
      const y1 = Math.floor(Math.max(a.y, b.y) / cell);
      const x0 = Math.floor(Math.min(a.x, b.x) / cell);
      const x1 = Math.floor(Math.max(a.x, b.x) / cell);
      for (let y = y0; y <= y1; y++) {
        let r = this.rows.get(y);
        if (!r) this.rows.set(y, (r = []));
        r.push(i);
        for (let x = x0; x <= x1; x++) {
          const k = `${x}|${y}`;
          let c = this.cells.get(k);
          if (!c) this.cells.set(k, (c = []));
          c.push(i);
        }
      }
    }
  }
  /** 偶奇規則（與 pointInPolygon 相同）。 */
  contains(p: Vec2): boolean {
    const r = this.rows.get(Math.floor(p.y / this.cell));
    if (!r) return false;
    let inside = false;
    const n = this.pts.length;
    for (const i of r) {
      const a = this.pts[i]!;
      const b = this.pts[(i + 1) % n]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  /** 範圍內的邊（a、b 端點）。 */
  *near(minX: number, minY: number, maxX: number, maxY: number): Generator<[Vec2, Vec2]> {
    const seen = new Set<number>();
    const n = this.pts.length;
    for (let x = Math.floor(minX / this.cell); x <= Math.floor(maxX / this.cell); x++)
      for (let y = Math.floor(minY / this.cell); y <= Math.floor(maxY / this.cell); y++)
        for (const i of this.cells.get(`${x}|${y}`) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          yield [this.pts[i]!, this.pts[(i + 1) % n]!];
        }
  }
}
