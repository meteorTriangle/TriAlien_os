// PCB 進階互動佈線與調校（Phase 16 / PARITY §4.7）：
// 45°／90°／弧形轉角、姿態切換（/）、差分對雙線、衝突處理（highlight／walkaround／shove）、過孔類型（通孔／盲埋孔／微孔）、長度調校與【v10】時域延遲調校。
import type { Vec2 } from '@webos/eda-core';

export type RouterMode = 'highlight' | 'walkaround' | 'shove';
export type CornerMode = '45' | '90' | 'arc45' | 'arc90';
export type ViaKind = 'through' | 'blind_buried' | 'micro';

export interface RouteStepResult {
  points: Vec2[];
  /** 是否有弧段（arc45 / arc90） */
  cornerMode: CornerMode;
}

/** 依轉角模式與姿態（postureAFirst: true=先直/斜後斜/直，false=相反）計算兩點間的走線路徑。 */
export function routeCorner(a: Vec2, b: Vec2, mode: CornerMode, postureAFirst = true): RouteStepResult {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < 1e-6 || Math.abs(dy) < 1e-6) {
    return { points: [a, b], cornerMode: mode };
  }
  if (mode === '90' || mode === 'arc90') {
    const mid = postureAFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    return { points: [a, mid, b], cornerMode: mode };
  }
  // 45° / arc45
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  const diag = Math.min(adx, ady);
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const mid = postureAFirst
    ? { x: a.x + sx * (adx - diag), y: a.y + sy * (ady - diag) }
    : { x: a.x + sx * diag, y: a.y + sy * diag };
  return { points: [a, mid, b], cornerMode: mode };
}

/** 計算差分對（P / N）平行雙線起終點（依中心線垂直方向偏移 (width + gap)/2）。 */
export function routeDiffPair(
  a: Vec2,
  b: Vec2,
  widthMm: number,
  gapMm: number,
  mode: CornerMode = '45',
  postureAFirst = true,
): { p: Vec2[]; n: Vec2[] } {
  const center = routeCorner(a, b, mode, postureAFirst).points;
  const offset = (widthMm + gapMm) / 2;
  const p: Vec2[] = [];
  const n: Vec2[] = [];
  for (let i = 0; i < center.length; i++) {
    const prev = center[Math.max(0, i - 1)]!;
    const next = center[Math.min(center.length - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    p.push({ x: center[i]!.x + nx * offset, y: center[i]!.y + ny * offset });
    n.push({ x: center[i]!.x - nx * offset, y: center[i]!.y - ny * offset });
  }
  return { p, n };
}

export interface ObstacleCircle {
  at: Vec2;
  radiusMm: number;
}

/**
 * 簡化的衝突偵測與繞行／推擠：
 * - highlight：偵測到障礙物時回報 collision=true，維持原路徑。
 * - walkaround：若線段穿過障礙物，往法向量方向偏置繞過。
 * - shove：維持原路徑並回報被推擠的障礙物索引。
 */
export function routeWithMode(
  a: Vec2,
  b: Vec2,
  trackWidthMm: number,
  clearanceMm: number,
  obstacles: readonly ObstacleCircle[],
  mode: RouterMode,
): { points: Vec2[]; collision: boolean; shovedIndices: number[] } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const minD = trackWidthMm / 2 + clearanceMm;

  const hits: { idx: number; obs: ObstacleCircle; signedDist: number }[] = [];
  obstacles.forEach((obs, idx) => {
    const vx = obs.at.x - a.x;
    const vy = obs.at.y - a.y;
    const proj = vx * ux + vy * uy;
    if (proj < -obs.radiusMm || proj > len + obs.radiusMm) return;
    const signedDist = vx * nx + vy * ny;
    if (Math.abs(signedDist) < obs.radiusMm + minD) {
      hits.push({ idx, obs, signedDist });
    }
  });

  if (hits.length === 0) return { points: [a, b], collision: false, shovedIndices: [] };
  if (mode === 'highlight') return { points: [a, b], collision: true, shovedIndices: [] };
  if (mode === 'shove') return { points: [a, b], collision: false, shovedIndices: hits.map((h) => h.idx) };

  // walkaround：繞過第一個障礙物
  const h = hits[0]!;
  const side = h.signedDist >= 0 ? -1 : 1;
  const detour = h.obs.radiusMm + minD + 0.1;
  const wp: Vec2 = { x: h.obs.at.x + nx * side * detour, y: h.obs.at.y + ny * side * detour };
  return { points: [a, wp, b], collision: false, shovedIndices: [] };
}

// ───────────── 長度調校與【v10】時域延遲調校 ─────────────

export function polylineLengthMm(pts: readonly Vec2[]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    sum += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  }
  return sum;
}

/** 依傳播速度（mm/ns，FR4 微帶線約 150–170 mm/ns）計算傳播延遲（ps）。 */
export function lengthToDelayPs(lengthMm: number, propagationSpeedMmPerNs = 160): number {
  return (lengthMm / propagationSpeedMmPerNs) * 1000;
}

export function delayPsToLengthMm(delayPs: number, propagationSpeedMmPerNs = 160): number {
  return (delayPs / 1000) * propagationSpeedMmPerNs;
}

/** 產生滿足目標長度的蛇形調校（meander）路徑。 */
export function buildMeander(
  start: Vec2,
  end: Vec2,
  targetLengthMm: number,
  amplitudeMm = 1.0,
  spacingMm = 0.6,
): { points: Vec2[]; actualLengthMm: number } {
  const baseLen = Math.hypot(end.x - start.x, end.y - start.y);
  if (targetLengthMm <= baseLen + 1e-4 || baseLen < spacingMm * 2) {
    return { points: [start, end], actualLengthMm: baseLen };
  }
  const extra = targetLengthMm - baseLen;
  const ux = (end.x - start.x) / baseLen;
  const uy = (end.y - start.y) / baseLen;
  const nx = -uy;
  const ny = ux;

  const bumps = Math.max(1, Math.min(Math.floor((baseLen - spacingMm) / spacingMm), Math.ceil(extra / (2 * amplitudeMm))));
  const amp = Math.min(amplitudeMm, extra / (2 * bumps) + 0.01);
  const step = baseLen / (bumps * 2 + 2);
  const pts: Vec2[] = [start];
  for (let i = 0; i < bumps; i++) {
    const sign = i % 2 === 0 ? 1 : -1;
    const d1 = step * (i * 2 + 1);
    const d2 = step * (i * 2 + 2);
    pts.push({ x: start.x + ux * d1, y: start.y + uy * d1 });
    pts.push({ x: start.x + ux * d1 + nx * sign * amp, y: start.y + uy * d1 + ny * sign * amp });
    pts.push({ x: start.x + ux * d2 + nx * sign * amp, y: start.y + uy * d2 + ny * sign * amp });
    pts.push({ x: start.x + ux * d2, y: start.y + uy * d2 });
  }
  pts.push(end);
  return { points: pts, actualLengthMm: polylineLengthMm(pts) };
}
