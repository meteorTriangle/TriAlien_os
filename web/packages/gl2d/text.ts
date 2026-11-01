// SDF 字型圖集（純邏輯部分）與文字排版。
import { alphaToSdf } from './sdf';

/** 單一字元的度量；所有長度以 em（字型大小）為單位，原點為基線起點，y 向下。 */
export interface GlyphMetric {
  advance: number;
  /** 圖集方塊的左上角相對於基線起點。 */
  ox: number;
  oy: number;
  w: number;
  h: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface GlyphAtlas {
  width: number;
  height: number;
  /** 單通道 SDF（R8），width×height。 */
  data: Uint8Array;
  glyphs: Map<string, GlyphMetric>;
  fontPx: number;
  spread: number;
  /** 行高（em）。 */
  lineHeight: number;
}

export const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');

export interface GlyphSource {
  /** 字元的前進寬度（像素，字型大小為 fontPx 時）。 */
  measure(ch: string): number;
  /**
   * 把字元畫在 cellW×cellH 的方塊上（黑底、白字以 alpha 表示），基線位於 baseline 列；左邊界留 padding 像素。
   * 回傳 cellW*cellH 個 alpha 值。
   */
  draw(ch: string, cell: { w: number; h: number; baseline: number; padding: number }): ArrayLike<number>;
}

export interface AtlasOptions {
  chars?: string;
  /** 圖集中字型的像素大小；預設 48。 */
  fontPx?: number;
  /** SDF 擴散半徑（像素）；預設 8。 */
  spread?: number;
  /** 貼圖寬度上限；預設 1024。 */
  maxWidth?: number;
}

/** 方塊的排版（單純的列優先格子）。 */
export function planAtlas(count: number, cellW: number, cellH: number, maxWidth: number): { width: number; height: number; cols: number } {
  const cols = Math.max(1, Math.floor(maxWidth / cellW));
  const rows = Math.ceil(count / cols);
  return { width: cols * cellW, height: Math.max(1, rows) * cellH, cols };
}

export function buildAtlas(src: GlyphSource, opts: AtlasOptions = {}): GlyphAtlas {
  const chars = [...new Set(Array.from(opts.chars ?? ASCII))];
  const fontPx = opts.fontPx ?? 48;
  const spread = opts.spread ?? 8;
  const widest = Math.max(fontPx * 0.5, ...chars.map((c) => src.measure(c)));
  const cellW = Math.ceil(widest) + 2 * spread;
  const baseline = Math.ceil(fontPx * 1.0) + spread;
  const cellH = Math.ceil(fontPx * 1.3) + 2 * spread;
  const plan = planAtlas(chars.length, cellW, cellH, opts.maxWidth ?? 1024);
  const data = new Uint8Array(plan.width * plan.height);
  const glyphs = new Map<string, GlyphMetric>();
  chars.forEach((ch, i) => {
    const cx = (i % plan.cols) * cellW;
    const cy = Math.floor(i / plan.cols) * cellH;
    const sdf = alphaToSdf(src.draw(ch, { w: cellW, h: cellH, baseline, padding: spread }), cellW, cellH, spread);
    for (let y = 0; y < cellH; y++) data.set(sdf.subarray(y * cellW, (y + 1) * cellW), (cy + y) * plan.width + cx);
    glyphs.set(ch, {
      advance: src.measure(ch) / fontPx,
      ox: -spread / fontPx,
      oy: -baseline / fontPx,
      w: cellW / fontPx,
      h: cellH / fontPx,
      u0: cx / plan.width,
      v0: cy / plan.height,
      u1: (cx + cellW) / plan.width,
      v1: (cy + cellH) / plan.height,
    });
  });
  return { width: plan.width, height: plan.height, data, glyphs, fontPx, spread, lineHeight: 1.3 };
}

export interface PlacedGlyph {
  ox: number;
  oy: number;
  w: number;
  h: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface TextLayout {
  glyphs: PlacedGlyph[];
  /** 最寬一行的寬度（em）。 */
  width: number;
  /** 所有行的總高度（em）。 */
  height: number;
}

export type TextAlign = 'left' | 'center' | 'right';

/** 排版文字（em 單位，錨點為第一行基線的對齊點）；\n 換行；圖集沒有的字元以 '?' 取代，仍沒有就留空白。 */
export function layoutText(atlas: GlyphAtlas, text: string, align: TextAlign = 'left'): TextLayout {
  const lines = text.split('\n');
  const fallback = atlas.glyphs.get('?');
  const placed: PlacedGlyph[][] = [];
  const widths: number[] = [];
  for (const line of lines) {
    const row: PlacedGlyph[] = [];
    let x = 0;
    for (const ch of Array.from(line)) {
      const g = atlas.glyphs.get(ch) ?? fallback;
      if (!g) {
        x += 0.5;
        continue;
      }
      if (ch !== ' ') row.push({ ox: x + g.ox, oy: g.oy, w: g.w, h: g.h, u0: g.u0, v0: g.v0, u1: g.u1, v1: g.v1 });
      x += g.advance;
    }
    placed.push(row);
    widths.push(x);
  }
  const width = Math.max(0, ...widths);
  const glyphs: PlacedGlyph[] = [];
  placed.forEach((row, li) => {
    const shift = align === 'left' ? 0 : align === 'center' ? -widths[li] / 2 : -widths[li];
    for (const g of row) glyphs.push({ ...g, ox: g.ox + shift, oy: g.oy + li * atlas.lineHeight });
  });
  return { glyphs, width, height: lines.length * atlas.lineHeight };
}
