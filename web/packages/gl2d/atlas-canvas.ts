// 以 Canvas 2D 繪製字元，建立 SDF 字型圖集（需要瀏覽器；邏輯在 text.ts）。
import { buildAtlas, type AtlasOptions, type GlyphAtlas, type GlyphSource } from './text';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function canvasGlyphSource(fontFamily: string, fontPx: number): GlyphSource {
  const canvas: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as Ctx2D;
  const font = `${fontPx}px ${fontFamily}`;
  return {
    measure(ch) {
      ctx.font = font;
      return ctx.measureText(ch).width;
    },
    draw(ch, cell) {
      canvas.width = cell.w;
      canvas.height = cell.h;
      ctx.clearRect(0, 0, cell.w, cell.h);
      ctx.font = font;
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#fff';
      ctx.fillText(ch, cell.padding, cell.baseline);
      const px = ctx.getImageData(0, 0, cell.w, cell.h).data;
      const alpha = new Uint8Array(cell.w * cell.h);
      for (let i = 0; i < alpha.length; i++) alpha[i] = px[4 * i + 3];
      return alpha;
    },
  };
}

export function createCanvasAtlas(fontFamily = 'system-ui, sans-serif', opts: AtlasOptions = {}): GlyphAtlas {
  return buildAtlas(canvasGlyphSource(fontFamily, opts.fontPx ?? 48), opts);
}
