// 不需要 WASM 的幾何函式（同步）。

export interface Point {
  x: number;
  y: number;
}

/** 多邊形（隱含封閉）或開放折線的頂點。 */
export type Path = Point[];

export type PointInPolygon = 'inside' | 'outside' | 'on';

/** 有號面積（鞋帶公式）：逆時針（y 向上）為正；與 Clipper2 的 Area 一致。 */
export function area(path: Path): number {
  let a = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) a += (path[j].x + path[i].x) * (path[i].y - path[j].y);
  return a / 2;
}

/** 多個路徑的有號面積總和（外框為正、孔為負，前提是孔的方向相反）。 */
export function pathsArea(paths: Path[]): number {
  let a = 0;
  for (const p of paths) a += area(p);
  return a;
}

export function isPositive(path: Path): boolean {
  return area(path) >= 0;
}

/** 點與封閉多邊形的關係；`epsilon` 內的距離視為在邊上。 */
export function pointInPolygon(pt: Point, poly: Path, epsilon = 0): PointInPolygon {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j];
    const b = poly[i];
    if (distToSegment(pt, a, b) <= epsilon) return 'on';
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside ? 'inside' : 'outside';
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** 所有路徑的外框；沒有任何點時回傳 null。 */
export function boundsOf(paths: Path[]): Bounds | null {
  let b: Bounds | null = null;
  for (const path of paths) {
    for (const p of path) {
      if (!b) b = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
      else {
        if (p.x < b.minX) b.minX = p.x;
        if (p.y < b.minY) b.minY = p.y;
        if (p.x > b.maxX) b.maxX = p.x;
        if (p.y > b.maxY) b.maxY = p.y;
      }
    }
  }
  return b;
}
