// 不依賴 three.js 的純數學：矩陣、KiCad 模型變換語意、剖面平面、量測與吸附。可在 Node 單元測試。
import type { Mat4, Vec3 } from './mesh';

export const identity = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** a × b（欄優先；先套用 b 再套用 a）。 */
export function multiply(a: readonly number[], b: readonly number[]): Mat4 {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
      o[c * 4 + r] = s;
    }
  }
  return o;
}

export const translation = (v: readonly number[]): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, v[0]!, v[1]!, v[2]!, 1];
export const scaling = (v: readonly number[]): Mat4 => [v[0]!, 0, 0, 0, 0, v[1]!, 0, 0, 0, 0, v[2]!, 0, 0, 0, 0, 1];

/** 繞單位軸旋轉（Rodrigues）；軸長為 0 時回傳單位矩陣。 */
export function rotationAxisAngle(axis: readonly number[], rad: number): Mat4 {
  const len = Math.hypot(axis[0]!, axis[1]!, axis[2]!);
  if (!(len > 0) || !Number.isFinite(rad)) return identity();
  const x = axis[0]! / len;
  const y = axis[1]! / len;
  const z = axis[2]! / len;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const t = 1 - c;
  return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
}

export const rotationX = (rad: number): Mat4 => rotationAxisAngle([1, 0, 0], rad);
export const rotationY = (rad: number): Mat4 => rotationAxisAngle([0, 1, 0], rad);
export const rotationZ = (rad: number): Mat4 => rotationAxisAngle([0, 0, 1], rad);

export function transformPoint(m: readonly number[], p: readonly number[]): Vec3 {
  const x = p[0]!;
  const y = p[1]!;
  const z = p[2]!;
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  const iw = w !== 0 ? 1 / w : 1;
  return [(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * iw, (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * iw, (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * iw];
}

/** 仿射矩陣（最後一列為 0 0 0 1）的反矩陣；奇異時回傳 null。 */
export function invertAffine(m: readonly number[]): Mat4 | null {
  const a = m[0]!, b = m[4]!, c = m[8]!;
  const d = m[1]!, e = m[5]!, f = m[9]!;
  const g = m[2]!, h = m[6]!, i = m[10]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-30) return null;
  const k = 1 / det;
  const r00 = (e * i - f * h) * k, r01 = (c * h - b * i) * k, r02 = (b * f - c * e) * k;
  const r10 = (f * g - d * i) * k, r11 = (a * i - c * g) * k, r12 = (c * d - a * f) * k;
  const r20 = (d * h - e * g) * k, r21 = (b * g - a * h) * k, r22 = (a * e - b * d) * k;
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  return [r00, r10, r20, 0, r01, r11, r21, 0, r02, r12, r22, 0, -(r00 * tx + r01 * ty + r02 * tz), -(r10 * tx + r11 * ty + r12 * tz), -(r20 * tx + r21 * ty + r22 * tz), 1];
}

/** 把矩陣的平移量乘上係數（用於 WRL 的單位換算：M' = S·M·S⁻¹）。 */
export function scaleTranslation(m: readonly number[], s: number): Mat4 {
  const o = [...m];
  o[12] = m[12]! * s;
  o[13] = m[13]! * s;
  o[14] = m[14]! * s;
  return o;
}

export interface ModelPlacement {
  /** mm。 */
  offset?: Vec3;
  /** 度。 */
  rotation?: Vec3;
  scale?: Vec3;
}

const DEG = Math.PI / 180;

/**
 * KiCad 3D 模型的變換語意（`.kicad_mod` 的 `(model "x.step" (offset (xyz ..)) (scale (xyz ..)) (rotate (xyz ..)))`）：
 * 先縮放、再依 X→Y→Z 的順序旋轉（角度取負號，與 KiCad 3D 檢視器的 glRotate(-rz) · glRotate(-ry) · glRotate(-rx) 相同）、最後平移：
 * M = T(offset) · Rz(−rz) · Ry(−ry) · Rx(−rx) · S(scale)。座標系為 X 向右、Y 向上、Z 向上（封裝的 3D 座標；
 * 焊盤的 y（向下為正）要取負號才是這裡的 Y）。
 */
export function kicadModelMatrix(p: ModelPlacement = {}): Mat4 {
  const o = p.offset ?? [0, 0, 0];
  const r = p.rotation ?? [0, 0, 0];
  const s = p.scale ?? [1, 1, 1];
  return multiply(translation(o), multiply(rotationZ(-r[2]! * DEG), multiply(rotationY(-r[1]! * DEG), multiply(rotationX(-r[0]! * DEG), scaling(s)))));
}

export type Axis = 'x' | 'y' | 'z';

export interface ClipPlane {
  /** 保留 `normal·p + constant ≥ 0` 的一側（與 three.js 的 Plane 相同）。 */
  normal: Vec3;
  constant: number;
}

/** 軸向剖面：預設保留座標 ≤ offset 的一側（切掉上方）；`flip` 保留 ≥ offset 的一側。 */
export function clipPlane(axis: Axis, offset: number, flip = false): ClipPlane {
  const n: Vec3 = [0, 0, 0];
  n[axis === 'x' ? 0 : axis === 'y' ? 1 : 2] = flip ? 1 : -1;
  return { normal: n, constant: flip ? -offset : offset };
}

export const planeDistance = (pl: ClipPlane, p: readonly number[]): number => pl.normal[0] * p[0]! + pl.normal[1] * p[1]! + pl.normal[2] * p[2]! + pl.constant;
export const isClipped = (pl: ClipPlane | null, p: readonly number[]): boolean => pl !== null && planeDistance(pl, p) < 0;

export const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
export const distance = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

export function closestPointOnSegment(p: readonly number[], a: readonly number[], b: readonly number[]): Vec3 {
  const ab = sub(b, a);
  const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  if (len2 === 0) return [a[0]!, a[1]!, a[2]!];
  const ap = sub(p, a);
  const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2));
  return [a[0]! + ab[0] * t, a[1]! + ab[1] * t, a[2]! + ab[2] * t];
}

export interface Measurement {
  a: Vec3;
  b: Vec3;
  /** mm。 */
  distance: number;
  delta: Vec3;
}

export function measure(a: readonly number[], b: readonly number[]): Measurement {
  return { a: [a[0]!, a[1]!, a[2]!], b: [b[0]!, b[1]!, b[2]!], distance: distance(a, b), delta: sub(b, a) };
}

export type SnapKind = 'vertex' | 'edge' | 'surface';
export interface Snap {
  point: Vec3;
  kind: SnapKind;
}

/**
 * 把三角形上的命中點吸附到最近的頂點（優先）或邊上最近點；用螢幕像素距離判斷。
 * `project` 把世界座標轉成螢幕像素座標。都不在 `thresholdPx` 內時回傳原命中點（surface）。
 */
export function snapToTriangle(hit: readonly number[], tri: readonly [Vec3, Vec3, Vec3], project: (p: readonly number[]) => [number, number], thresholdPx: number): Snap {
  const h = project(hit);
  const px = (p: readonly number[]) => {
    const q = project(p);
    return Math.hypot(q[0] - h[0], q[1] - h[1]);
  };
  let best: Snap | null = null;
  let bestD = thresholdPx;
  for (const v of tri) {
    const d = px(v);
    if (d <= bestD) {
      bestD = d;
      best = { point: [v[0], v[1], v[2]], kind: 'vertex' };
    }
  }
  if (best) return best;
  for (let i = 0; i < 3; i++) {
    const c = closestPointOnSegment(hit, tri[i]!, tri[(i + 1) % 3]!);
    const d = px(c);
    if (d <= bestD) {
      bestD = d;
      best = { point: c, kind: 'edge' };
    }
  }
  return best ?? { point: [hit[0]!, hit[1]!, hit[2]!], kind: 'surface' };
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

export function boundsOfPositions(positions: ArrayLike<number>, m?: readonly number[]): Box | null {
  if (positions.length < 3) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const p = m ? transformPoint(m, [positions[i]!, positions[i + 1]!, positions[i + 2]!]) : [positions[i]!, positions[i + 1]!, positions[i + 2]!];
    for (let k = 0; k < 3; k++) {
      if (p[k]! < min[k]!) min[k] = p[k]!;
      if (p[k]! > max[k]!) max[k] = p[k]!;
    }
  }
  return min.every(Number.isFinite) ? { min, max } : null;
}

/** 對齊格線的間距：10 的冪次中，使整個範圍約有 10–100 格的那個。 */
export function niceGridStep(extent: number): number {
  if (!(extent > 0) || !Number.isFinite(extent)) return 1;
  return Math.pow(10, Math.floor(Math.log10(extent / 10)));
}
