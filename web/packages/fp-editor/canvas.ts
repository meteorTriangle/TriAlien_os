// 封裝畫布（Canvas 2D）：把 `Scene` 畫在背景、格點與軸線上（D14-2）。視圖座標與換算是純函式，可在無 DOM 的測試中驗證。
import { arcToPolyline, padOutline, type SList, type Vec2 } from '@webos/eda-core';
import { layoutText, parseMarkup } from '@webos/sch-tools';
import type { BoardPalette } from './layers';
import type { Prim, Scene } from './scene';

/** KiCad 的 Zoom 數字與每 mm 像素數的換算：1 個縮放單位＝90 dpi（實測：Zoom 10.14 時 2.54 mm 腳距＝91.3 px）。 */
export const PX_PER_MM_PER_ZOOM = 90 / 25.4;

export interface View {
  /** 每 mm 的 CSS 像素數。 */
  scale: number;
  /** 畫布中心對應的世界座標（mm）。 */
  cx: number;
  cy: number;
}

export const kicadZoom = (scale: number): number => scale / PX_PER_MM_PER_ZOOM;
export const scaleFromKicadZoom = (zoom: number): number => zoom * PX_PER_MM_PER_ZOOM;

export function worldToScreen(v: View, w: number, h: number, p: Vec2): Vec2 {
  return { x: w / 2 + (p.x - v.cx) * v.scale, y: h / 2 + (p.y - v.cy) * v.scale };
}

export function screenToWorld(v: View, w: number, h: number, p: Vec2): Vec2 {
  return { x: v.cx + (p.x - w / 2) / v.scale, y: v.cy + (p.y - h / 2) / v.scale };
}

/** 讓外框完整顯示在 `w`×`h` 的畫布內（留 `margin` 比例的邊）。 */
export function fitView(b: { minX: number; minY: number; maxX: number; maxY: number } | undefined, w: number, h: number, margin = 0.1): View {
  if (!b) return { scale: 40, cx: 0, cy: 0 };
  const bw = Math.max(b.maxX - b.minX, 1e-6);
  const bh = Math.max(b.maxY - b.minY, 1e-6);
  const scale = Math.min(w / (bw * (1 + margin * 2)), h / (bh * (1 + margin * 2)));
  return { scale, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 };
}

/** 以 `at`（螢幕座標）為不動點縮放。 */
export function zoomAt(v: View, w: number, h: number, at: Vec2, factor: number): View {
  const before = screenToWorld(v, w, h, at);
  const scale = v.scale * factor;
  return { scale, cx: before.x - (at.x - w / 2) / scale, cy: before.y - (at.y - h / 2) / scale };
}

export interface DrawOptions {
  palette: BoardPalette;
  /** 格點間距（mm）；null＝不畫。 */
  grid: number | null;
  /** 格點原點（mm）；格點對齊它，原點不在 0,0 時畫一個標記。 */
  gridOrigin?: { x: number; y: number };
  showAxes?: boolean;
  /** 封裝錨點（原點）的十字。 */
  showAnchor?: boolean;
  /** 選取中的節點：選到的焊盤畫成較亮的原色，其他圖元畫成白色（KiCad 10.0.8 截圖實測）。 */
  selection?: ReadonlySet<SList>;
  /** 畫在物件之上的暫時圖形（框選的矩形、繪圖工具的預覽、移動中的游標）。 */
  overlay?: (ctx: CanvasRenderingContext2D, scale: number) => void;
}

/** 選取時的顏色：焊盤把原色往白色混 0.43（`#c83434` → `#df8b8b`）；其他圖元是純白（量測的畫面像素）。 */
export const SELECT_PAD_MIX = 0.43;
export const SELECT_COLOR = '#ffffff';
export function brighten(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number): string => Math.round(v + (255 - v) * f).toString(16).padStart(2, '0');
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

/** 螢幕上小於這個間距（CSS px）的格點不畫（KiCad 同樣在太密時隱藏格點）。 */
const MIN_GRID_PX = 10;

export function drawFootprint(ctx: CanvasRenderingContext2D, scene: Scene, v: View, w: number, h: number, dpr: number, o: DrawOptions): void {
  const pal = o.palette;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pal.background.hex;
  ctx.fillRect(0, 0, Math.round(w * dpr), Math.round(h * dpr));

  // 螢幕座標：格點、軸線
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const x0 = w / 2 - v.cx * v.scale;
  const y0 = h / 2 - v.cy * v.scale;
  const go = o.gridOrigin ?? { x: 0, y: 0 };
  const gx0 = x0 + go.x * v.scale;
  const gy0 = y0 + go.y * v.scale;
  if (o.grid && o.grid * v.scale >= MIN_GRID_PX) {
    ctx.fillStyle = pal.grid.hex;
    const step = o.grid * v.scale;
    const startX = gx0 + Math.ceil((0 - gx0) / step) * step;
    const startY = gy0 + Math.ceil((0 - gy0) / step) * step;
    for (let x = startX; x < w; x += step) for (let y = startY; y < h; y += step) ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
  }
  if (go.x !== 0 || go.y !== 0) {
    // 格點原點的標記：圓加十字
    ctx.strokeStyle = pal.gridAxes.hex;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(gx0, gy0, 6, 0, 2 * Math.PI);
    ctx.moveTo(gx0 - 10, gy0);
    ctx.lineTo(gx0 + 10, gy0);
    ctx.moveTo(gx0, gy0 - 10);
    ctx.lineTo(gx0, gy0 + 10);
    ctx.stroke();
  }
  if (o.showAxes ?? true) {
    ctx.strokeStyle = pal.gridAxes.hex;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const ax = Math.round(x0) + 0.5;
    const ay = Math.round(y0) + 0.5;
    ctx.moveTo(ax, 0);
    ctx.lineTo(ax, h);
    ctx.moveTo(0, ay);
    ctx.lineTo(w, ay);
    ctx.stroke();
  }

  // 世界座標（mm）
  ctx.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * x0, dpr * y0);
  const hair = 1 / v.scale;
  for (const p of scene.prims) {
    const sel = !!p.node && !!o.selection?.has(p.node);
    drawPrim(ctx, sel ? (p.kind === 'pad' ? { ...p, color: brighten(p.color, SELECT_PAD_MIX) } : p.kind === 'hole' || (p.kind === 'text' && p.layer === 'padnum') ? p : { ...p, color: SELECT_COLOR }) : p, hair, pal);
  }

  o.overlay?.(ctx, v.scale);
  if (o.showAnchor ?? true) {
    ctx.strokeStyle = pal.anchor.hex;
    ctx.lineWidth = hair;
    const r = 6 / v.scale;
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.moveTo(0, -r);
    ctx.lineTo(0, r);
    ctx.stroke();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function withAlpha(ctx: CanvasRenderingContext2D, p: Prim, fn: () => void): void {
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = p.alpha;
  fn();
  ctx.globalAlpha = prev;
}

function polyPath(ctx: CanvasRenderingContext2D, pts: readonly Vec2[], closed: boolean): void {
  ctx.beginPath();
  pts.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
  if (closed) ctx.closePath();
}

/** 焊盤形狀的路徑（世界座標；圓、橢圓、圓角矩形用真正的圓弧，其餘用多邊形外框）。 */
export function padPath(ctx: CanvasRenderingContext2D, geom: Extract<Prim, { kind: 'pad' }>['geom']): void {
  ctx.beginPath();
  const { at, rotation, size } = geom;
  const rot = (-rotation * Math.PI) / 180;
  if (geom.shape === 'circle') {
    ctx.arc(at.x, at.y, Math.max(size.x, size.y) / 2, 0, Math.PI * 2);
  } else if (geom.shape === 'oval') {
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(rot);
    const r = Math.min(size.x, size.y) / 2;
    ctx.roundRect(-size.x / 2, -size.y / 2, size.x, size.y, r);
    ctx.restore();
  } else if (geom.shape === 'roundrect') {
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(rot);
    ctx.roundRect(-size.x / 2, -size.y / 2, size.x, size.y, (geom.roundrectRatio ?? 0.25) * Math.min(size.x, size.y));
    ctx.restore();
  } else if (geom.shape === 'rect') {
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(rot);
    ctx.rect(-size.x / 2, -size.y / 2, size.x, size.y);
    ctx.restore();
  } else {
    for (const poly of padOutline(geom)) {
      poly.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
      ctx.closePath();
    }
  }
}

function drawPrim(ctx: CanvasRenderingContext2D, p: Prim, hair: number, pal: BoardPalette): void {
  switch (p.kind) {
    case 'pad':
      withAlpha(ctx, p, () => {
        padPath(ctx, p.geom);
        if (p.sketch) {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(0.1, hair);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.color;
          ctx.fill('nonzero');
        }
      });
      break;
    case 'hole':
      ctx.save();
      ctx.translate(p.at.x, p.at.y);
      ctx.rotate((-p.angle * Math.PI) / 180);
      ctx.beginPath();
      ctx.ellipse(0, 0, p.w / 2, p.h / 2, 0, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      if (p.ring) {
        ctx.strokeStyle = p.ringColor;
        ctx.lineWidth = hair;
        ctx.stroke();
      } else {
        // 非鍍通孔：只有孔的輪廓
        ctx.strokeStyle = p.ringColor;
        ctx.lineWidth = hair;
        ctx.stroke();
      }
      ctx.restore();
      break;
    case 'poly':
      withAlpha(ctx, p, () => {
        polyPath(ctx, p.pts, p.closed);
        if (p.fill) {
          ctx.fillStyle = p.color;
          ctx.fill();
        }
        if (p.width > 0 || !p.fill) {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(p.width, hair);
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      });
      break;
    case 'circle':
      withAlpha(ctx, p, () => {
        ctx.beginPath();
        ctx.arc(p.c.x, p.c.y, p.r, 0, Math.PI * 2);
        if (p.fill) {
          ctx.fillStyle = p.color;
          ctx.fill();
        }
        if (p.width > 0 || !p.fill) {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(p.width, hair);
          ctx.stroke();
        }
      });
      break;
    case 'arc':
      withAlpha(ctx, p, () => {
        const pts = arcPoints(p.arc.start, p.arc.mid, p.arc.end);
        polyPath(ctx, pts, false);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(p.width, hair);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      });
      break;
    case 'text':
      withAlpha(ctx, p, () => drawText(ctx, p));
      break;
  }
  void pal;
}

/** 三點圓弧 → 折線。 */
export function arcPoints(a: Vec2, m: Vec2, b: Vec2, deviation = 0.003): Vec2[] {
  return arcToPolyline({ start: a, mid: m, end: b }, deviation);
}

function drawText(ctx: CanvasRenderingContext2D, p: Extract<Prim, { kind: 'text' }>): void {
  const mk = parseMarkup(p.text);
  const text = mk.text;
  if (text === '') return;
  const hj = p.justify.includes('left') ? 'left' : p.justify.includes('right') ? 'right' : 'center';
  const vj = p.justify.includes('top') ? 'top' : p.justify.includes('bottom') ? 'bottom' : 'center';
  const lay = layoutText({ text, size: p.h, h: hj, v: vj, overbars: mk.overbars });
  ctx.save();
  ctx.translate(p.at.x, p.at.y);
  ctx.rotate((-p.angle * Math.PI) / 180);
  if (p.mirror) ctx.scale(-1, 1);
  ctx.fillStyle = p.color;
  ctx.strokeStyle = p.color;
  ctx.font = `${p.bold ? 'bold ' : ''}${p.italic ? 'italic ' : ''}${lay.em}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.save();
  ctx.translate(lay.x, lay.baseline);
  ctx.scale(lay.scaleX * (p.w / p.h), 1);
  ctx.fillText(text, 0, 0);
  ctx.restore();
  ctx.lineWidth = Math.max(p.thickness, 0.02);
  for (const [x0, x1, y] of lay.overbars) {
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  }
  ctx.restore();
}
