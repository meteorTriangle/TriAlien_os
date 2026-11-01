import { vRotate, type Vec2 } from './vec';

/** 2D 仿射變換：x' = a·x + c·y + e，y' = b·x + d·y + f。 */
export interface Transform {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export const IDENTITY: Transform = Object.freeze({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });

export function applyT(t: Transform, p: Vec2): Vec2 {
  return { x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f };
}

/** 只套用線性部分（方向向量用）。 */
export function applyTVec(t: Transform, p: Vec2): Vec2 {
  return { x: t.a * p.x + t.c * p.y, y: t.b * p.x + t.d * p.y };
}

/** `compose(outer, inner)`：先套 inner，再套 outer。 */
export function compose(outer: Transform, inner: Transform): Transform {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    e: outer.a * inner.e + outer.c * inner.f + outer.e,
    f: outer.b * inner.e + outer.d * inner.f + outer.f,
  };
}

export const translateT = (dx: number, dy: number): Transform => ({ a: 1, b: 0, c: 0, d: 1, e: dx, f: dy });
export const scaleT = (sx: number, sy: number): Transform => ({ a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 });

/** 旋轉（度，KiCad 慣例：y 向下時逆時針為正），繞原點。 */
export function rotateT(deg: number): Transform {
  const o = vRotate({ x: 1, y: 0 }, deg);
  const p = vRotate({ x: 0, y: 1 }, deg);
  return { a: o.x, b: o.y, c: p.x, d: p.y, e: 0, f: 0 };
}

export function invertT(t: Transform): Transform {
  const det = t.a * t.d - t.b * t.c;
  const a = t.d / det;
  const b = -t.b / det;
  const c = -t.c / det;
  const d = t.a / det;
  return { a, b, c, d, e: -(a * t.e + c * t.f), f: -(b * t.e + d * t.f) };
}

/** 左右鏡射（x → −x）繞過 `cx` 的垂直軸；翻面（flip）footprint 用。 */
export function mirrorXT(cx = 0): Transform {
  return { a: -1, b: 0, c: 0, d: 1, e: 2 * cx, f: 0 };
}

/** 上下鏡射（y → −y）繞過 `cy` 的水平軸。 */
export function mirrorYT(cy = 0): Transform {
  return { a: 1, b: 0, c: 0, d: -1, e: 0, f: 2 * cy };
}

export function transformAngle(t: Transform, deg: number): number {
  const v = applyTVec(t, vRotate({ x: 1, y: 0 }, deg));
  const a = (Math.atan2(-v.y, v.x) * 180) / Math.PI;
  return ((a % 360) + 360) % 360;
}
