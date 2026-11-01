import { DEG2RAD } from '../units';

export interface Vec2 {
  x: number;
  y: number;
}

export const v2 = (x: number, y: number): Vec2 => ({ x, y });
export const vAdd = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const vSub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const vScale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const vDot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const vCross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const vLen = (a: Vec2): number => Math.hypot(a.x, a.y);
export const vDist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const vLerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const vEq = (a: Vec2, b: Vec2, eps = 1e-6): boolean => Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;

/**
 * 繞 `center` 旋轉 `deg` 度。KiCad 的座標 y 向下，正角度＝畫面上的逆時針：
 * x' = x·cosθ + y·sinθ，y' = −x·sinθ + y·cosθ。
 */
export function vRotate(p: Vec2, deg: number, center: Vec2 = { x: 0, y: 0 }): Vec2 {
  const d = ((deg % 360) + 360) % 360;
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  let c: number;
  let s: number;
  // 90 度倍數用精確值，避免 6.1e-17 之類的雜訊
  if (d === 0) return { x: p.x, y: p.y };
  else if (d === 90) [c, s] = [0, 1];
  else if (d === 180) [c, s] = [-1, 0];
  else if (d === 270) [c, s] = [0, -1];
  else [c, s] = [Math.cos(d * DEG2RAD), Math.sin(d * DEG2RAD)];
  return { x: center.x + dx * c + dy * s, y: center.y - dx * s + dy * c };
}

/** 向量方向角（度，與 `vRotate` 同方向：y 向下時逆時針為正）。 */
export function vAngle(a: Vec2): number {
  return (Math.atan2(-a.y, a.x) * 180) / Math.PI;
}
