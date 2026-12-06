// 畫布的格點顯示（Preferences › Display Options › Grid Display）：點、線或小十字；格點太密（小於最小間距）時間距加倍。
import { gridLabel } from './grid-prefs';

export type GridStyle = 'dots' | 'lines' | 'crosses';
export type SnapMode = 'always' | 'shown' | 'never';

export interface GridDrawOptions {
  style: GridStyle;
  /** 像素。 */
  thickness: number;
  /** 格點間距小於這個像素數時加倍。 */
  minSpacing: number;
  color: string;
}

/** 實際顯示的格點間距（mm）：太密時一直加倍到不小於最小間距。 */
export function effectiveGrid(gridMm: number, scale: number, minSpacing: number): number {
  let g = gridMm;
  if (!(g > 0) || !(scale > 0)) return 0;
  while (g * scale < minSpacing) g *= 2;
  return g;
}

/** 目前吸附要用的格點：Always＝一直吸附、When grid shown＝格點顯示時才吸附、Never＝不吸附（回傳 0）。 */
export function snapGridFor(mode: SnapMode, gridShown: boolean, gridMm: number): number {
  return mode === 'never' || (mode === 'shown' && !gridShown) ? 0 : gridMm;
}

export function drawGrid(
  ctx: CanvasRenderingContext2D,
  o: GridDrawOptions,
  view: { minX: number; minY: number; maxX: number; maxY: number },
  gridMm: number,
  scale: number,
  toScreen: (x: number, y: number) => readonly [number, number],
): void {
  const g = effectiveGrid(gridMm, scale, o.minSpacing);
  if (g <= 0) return;
  const x0 = Math.floor(view.minX / g) * g;
  const y0 = Math.floor(view.minY / g) * g;
  const t = Math.max(1, Math.round(o.thickness));
  ctx.fillStyle = o.color;
  ctx.strokeStyle = o.color;
  ctx.lineWidth = o.thickness;
  if (o.style === 'lines') {
    ctx.beginPath();
    for (let x = x0; x <= view.maxX; x += g) {
      const [sx, sy0] = toScreen(x, view.minY);
      const [, sy1] = toScreen(x, view.maxY);
      ctx.moveTo(Math.round(sx) + 0.5, sy0);
      ctx.lineTo(Math.round(sx) + 0.5, sy1);
    }
    for (let y = y0; y <= view.maxY; y += g) {
      const [sx0, sy] = toScreen(view.minX, y);
      const [sx1] = toScreen(view.maxX, y);
      ctx.moveTo(sx0, Math.round(sy) + 0.5);
      ctx.lineTo(sx1, Math.round(sy) + 0.5);
    }
    ctx.stroke();
    return;
  }
  if (o.style === 'crosses') {
    const r = Math.max(2, Math.round(o.thickness * 2 + 1));
    ctx.beginPath();
    for (let x = x0; x <= view.maxX; x += g)
      for (let y = y0; y <= view.maxY; y += g) {
        const [sx, sy] = toScreen(x, y);
        const px = Math.round(sx) + 0.5;
        const py = Math.round(sy) + 0.5;
        ctx.moveTo(px - r, py);
        ctx.lineTo(px + r, py);
        ctx.moveTo(px, py - r);
        ctx.lineTo(px, py + r);
      }
    ctx.stroke();
    return;
  }
  for (let x = x0; x <= view.maxX; x += g)
    for (let y = y0; y <= view.maxY; y += g) {
      const [sx, sy] = toScreen(x, y);
      ctx.fillRect(Math.round(sx - t / 2), Math.round(sy - t / 2), t, t);
    }
}

export { gridLabel };
