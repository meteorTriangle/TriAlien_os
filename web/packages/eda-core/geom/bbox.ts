import type { Vec2 } from './vec';

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const bboxEmpty = (): BBox => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
export const bboxIsEmpty = (b: BBox): boolean => b.minX > b.maxX || b.minY > b.maxY;

/** 就地擴張 `b` 以包含點 `p`，回傳 `b`。 */
export function bboxAdd(b: BBox, p: Vec2): BBox {
  if (p.x < b.minX) b.minX = p.x;
  if (p.y < b.minY) b.minY = p.y;
  if (p.x > b.maxX) b.maxX = p.x;
  if (p.y > b.maxY) b.maxY = p.y;
  return b;
}

export function bboxOfPoints(pts: Iterable<Vec2>): BBox {
  const b = bboxEmpty();
  for (const p of pts) bboxAdd(b, p);
  return b;
}

export function bboxUnion(a: BBox, b: BBox): BBox {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

export function bboxInflate(b: BBox, d: number): BBox {
  return { minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d };
}

export const bboxContains = (b: BBox, p: Vec2): boolean => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
export const bboxIntersects = (a: BBox, b: BBox): boolean => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
export const bboxCenter = (b: BBox): Vec2 => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
export const bboxSize = (b: BBox): Vec2 => ({ x: b.maxX - b.minX, y: b.maxY - b.minY });
