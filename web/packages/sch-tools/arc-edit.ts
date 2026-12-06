// 弧的編輯模式（Preferences › Editing Options › Arc editing mode；Ctrl+Space 循環）。弧以起點、中點、終點三點表示（.kicad_sch 的 arc）。
//   center    Keep center, adjust radius：圓心不動；拖起點／終點／中點時半徑改變，其餘兩點沿半徑方向縮放。
//   endpoints Keep endpoints or direction of starting point：拖中點時兩端不動（改變曲率）；拖一端時另一端與它的切線方向不動。
//   radius    Keep center and radius, adjust endpoints：圓心與半徑不動，端點沿圓周移動（中點跟著保持在弧的中間）。
import type { Vec2 } from '@webos/eda-core';

export type ArcEditMode = 'center' | 'endpoints' | 'radius';
export const ARC_EDIT_MODES: readonly ArcEditMode[] = ['center', 'endpoints', 'radius'];
export const ARC_MODE_LABELS: Readonly<Record<ArcEditMode, string>> = {
  center: 'Keep center, adjust radius',
  endpoints: 'Keep endpoints or direction of starting point',
  radius: 'Keep center and radius, adjust endpoints',
};

export interface Arc3 {
  start: Vec2;
  mid: Vec2;
  end: Vec2;
}

const TAU = Math.PI * 2;
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Vec2): number => Math.hypot(a.x, a.y);
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const norm = (a: number): number => ((a % TAU) + TAU) % TAU;

/** 三點定圓；共線時回傳 undefined。 */
export function circumcircle(a: Vec2, b: Vec2, c: Vec2): { c: Vec2; r: number } | undefined {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return undefined;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const center = { x: ux, y: uy };
  return { c: center, r: len(sub(a, center)) };
}

const at = (c: Vec2, r: number, ang: number): Vec2 => ({ x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) });
const angleOf = (c: Vec2, p: Vec2): number => Math.atan2(p.y - c.y, p.x - c.x);

/** 起點到終點、經過中點的旋轉方向：+1＝角度增加（在數學座標逆時針）、-1＝減少。 */
function direction(arc: Arc3): 1 | -1 {
  const cross = (arc.mid.x - arc.start.x) * (arc.end.y - arc.mid.y) - (arc.mid.y - arc.start.y) * (arc.end.x - arc.mid.x);
  return cross >= 0 ? 1 : -1;
}

/** 以圓心、半徑、起訖角與方向建立弧（中點在掃過角度的一半）。 */
function build(c: Vec2, r: number, a0: number, a1: number, dir: 1 | -1): Arc3 {
  const sweep = dir === 1 ? norm(a1 - a0) : -norm(a0 - a1);
  return { start: at(c, r, a0), mid: at(c, r, a0 + sweep / 2), end: at(c, r, a1) };
}

const scaleAbout = (c: Vec2, p: Vec2, k: number): Vec2 => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k });

/** 拖曳弧的把手 `which` 到 `to`，依模式回傳新的三點；退化（共線等）時回傳原狀。 */
export function editArc(arc: Arc3, which: 'start' | 'mid' | 'end', to: Vec2, mode: ArcEditMode): Arc3 {
  const circ = circumcircle(arc.start, arc.mid, arc.end);
  if (!circ) return { ...arc, [which]: to };
  const dir = direction(arc);
  const { c, r } = circ;
  if (which === 'mid' && mode !== 'center') return { ...arc, mid: to };
  switch (mode) {
    case 'center': {
      const r2 = len(sub(to, c));
      if (r2 < 1e-6) return arc;
      const k = r2 / r;
      const moved = { start: scaleAbout(c, arc.start, k), mid: scaleAbout(c, arc.mid, k), end: scaleAbout(c, arc.end, k) };
      return { ...moved, [which]: to };
    }
    case 'radius': {
      const ang = angleOf(c, to);
      if (which === 'start') return build(c, r, ang, angleOf(c, arc.end), dir);
      return build(c, r, angleOf(c, arc.start), ang, dir);
    }
    case 'endpoints': {
      // 固定端：拖起點時固定終點與它的切線方向，拖終點時固定起點與它的切線方向
      const fixed = which === 'start' ? arc.end : arc.start;
      const u = sub(fixed, c);
      const ul = len(u);
      if (ul < 1e-9) return arc;
      const un = { x: u.x / ul, y: u.y / ul };
      const d = sub(fixed, to);
      const denom = 2 * dot(un, d);
      if (Math.abs(denom) < 1e-9) return arc;
      const rho = dot(d, d) / denom;
      const nc = { x: fixed.x - un.x * rho, y: fixed.y - un.y * rho };
      const nr = Math.abs(rho);
      if (nr < 1e-6) return arc;
      return which === 'start' ? build(nc, nr, angleOf(nc, to), angleOf(nc, fixed), dir) : build(nc, nr, angleOf(nc, fixed), angleOf(nc, to), dir);
    }
  }
}
