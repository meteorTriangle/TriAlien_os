import { bboxAdd, bboxEmpty, type BBox } from './bbox';
import { vDist, vRotate, type Vec2 } from './vec';

/** KiCad 的三點圓弧：`(arc (start) (mid) (end))`，mid 在弧上。 */
export interface Arc3 {
  start: Vec2;
  mid: Vec2;
  end: Vec2;
}

export interface ArcGeometry {
  center: Vec2;
  radius: number;
  /** 起點角（度，畫面上逆時針為正，0 = +x 方向，y 向下時 90 = 畫面上方）。 */
  startAngle: number;
  /** 終點角（度）。 */
  endAngle: number;
  /** 從 start 經 mid 到 end 的掃過角度：逆時針為正、順時針為負，絕對值 ≤ 360。 */
  sweep: number;
  /** 三點共線（半徑無限大）時為 true；此時 center = mid、radius = 0。 */
  degenerate: boolean;
}

const angleOf = (c: Vec2, p: Vec2): number => (Math.atan2(-(p.y - c.y), p.x - c.x) * 180) / Math.PI;
const mod360 = (a: number): number => ((a % 360) + 360) % 360;

/** 由三點算出圓心、半徑、掃角。 */
export function arcGeometry(arc: Arc3): ArcGeometry {
  const { start: a, mid: b, end: c } = arc;
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  // 起點與終點重合、中點在對面：整圓（直徑是起點到中點，KiCad 的 `fp_arc` 這樣表示圓）
  if (vDist(a, c) < 1e-9 && vDist(a, b) > 1e-9) {
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const sa = angleOf(center, a);
    return { center, radius: vDist(center, a), startAngle: mod360(sa), endAngle: mod360(sa), sweep: 360, degenerate: false };
  }
  if (Math.abs(d) < 1e-12) {
    return { center: { ...b }, radius: 0, startAngle: 0, endAngle: 0, sweep: 0, degenerate: true };
  }
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const center = { x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d };
  const radius = vDist(center, a);
  const sa = angleOf(center, a);
  const ma = angleOf(center, b);
  const ea = angleOf(center, c);
  const ccw = mod360(ea - sa);
  const mccw = mod360(ma - sa);
  const sweep = mccw <= ccw ? ccw : ccw - 360;
  return { center, radius, startAngle: mod360(sa), endAngle: mod360(ea), sweep, degenerate: false };
}

/** 以圓心、起點、掃角（度，逆時針為正）建立三點弧。 */
export function arcFromCenter(center: Vec2, start: Vec2, sweepDeg: number): Arc3 {
  return { start: { ...start }, mid: vRotate(start, sweepDeg / 2, center), end: vRotate(start, sweepDeg, center) };
}

/** 弧長。 */
export function arcLength(arc: Arc3): number {
  const g = arcGeometry(arc);
  if (g.degenerate) return vDist(arc.start, arc.end);
  return (Math.abs(g.sweep) * Math.PI * g.radius) / 180;
}

/** 弧的角度範圍是否包含 `deg`（畫面逆時針角度）。 */
export function arcContainsAngle(g: ArcGeometry, deg: number): boolean {
  const rel = g.sweep >= 0 ? mod360(deg - g.startAngle) : mod360(g.startAngle - deg);
  return rel <= Math.abs(g.sweep) + 1e-9;
}

/** 圓弧本身（不含線寬）的包圍盒。 */
export function arcBBox(arc: Arc3): BBox {
  const b = bboxEmpty();
  bboxAdd(b, arc.start);
  bboxAdd(b, arc.end);
  const g = arcGeometry(arc);
  if (g.degenerate) return bboxAdd(b, arc.mid);
  for (const a of [0, 90, 180, 270]) {
    if (arcContainsAngle(g, a)) bboxAdd(b, vRotate({ x: g.center.x + g.radius, y: g.center.y }, a, g.center));
  }
  return b;
}

/** 把弧離散成折線（含起終點）。`maxSegDeviation`：弦與弧的最大誤差（mm）。 */
export function arcToPolyline(arc: Arc3, maxSegDeviation = 0.01): Vec2[] {
  const g = arcGeometry(arc);
  if (g.degenerate || g.radius === 0) return [arc.start, arc.end];
  const maxStep = 2 * Math.acos(Math.max(0, 1 - maxSegDeviation / g.radius));
  const n = Math.max(2, Math.ceil(Math.abs((g.sweep * Math.PI) / 180) / Math.max(maxStep, 1e-3)));
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    if (i === 0) out.push({ ...arc.start });
    else if (i === n) out.push({ ...arc.end });
    else out.push(vRotate(arc.start, (g.sweep * i) / n, g.center));
  }
  return out;
}

/** 點到圓弧（中心線）的最短距離。 */
export function pointArcDistance(p: Vec2, arc: Arc3): number {
  const g = arcGeometry(arc);
  if (g.degenerate) return Math.min(vDist(p, arc.start), vDist(p, arc.end));
  const a = angleOf(g.center, p);
  if (arcContainsAngle(g, a)) return Math.abs(vDist(p, g.center) - g.radius);
  return Math.min(vDist(p, arc.start), vDist(p, arc.end));
}

