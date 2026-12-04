/** Helvetica（PDF 標準字型）0x20–0x7E 的字寬（1/1000 em，取自 Adobe AFM）。 */
const W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/**
 * KiCad 筆畫字型（newstroke）0x20–0x7E 的「外框寬度」，以字高（KiCad 的 text size）為單位。
 * 由 kicad-cli 匯出的 SVG 實測擬合（7 個 demo 專案、6,196 段水平文字，最小平方法；`tools/textcmp.mjs` 的 FIT 模式）：
 * 寬度 ≈ size ×（Σ 字寬 + KICAD_BIAS），中位誤差 0.23 mm。樣本少於 20 的字元用外形相近者的值。
 */
const KICAD_W = [
  0.759, 0.42, 0.75, 1.488, 0.95, 1.008, 1.02, 0.42, 0.62, 0.62, 0.8, 1.183, 0.42, 1.2, 0.382, 1.137, 0.894, 0.944, 0.942, 0.965, 0.973, 0.949, 0.937, 0.949, 0.965, 0.976, 0.443, 0.45, 1.1, 1.11, 1.1, 0.85, 1.3, 0.921,
  0.933, 0.969, 0.981, 0.823, 0.937, 1.007, 1.059, 0.439, 0.786, 1.092, 0.874, 1.062, 0.984, 1.096, 1.029, 1.23, 0.932, 0.914, 0.777, 1.071, 0.846, 1.211, 0.867, 1.241, 0.908, 0.926, 1.15, 0.926, 0.8, 0.732, 0.5, 0.897,
  0.88, 0.843, 0.872, 0.84, 0.634, 0.895, 0.864, 0.497, 0.5, 0.761, 0.579, 1.405, 0.815, 0.91, 0.792, 0.88, 0.615, 0.818, 0.622, 0.808, 0.77, 1, 0.796, 0.8, 0.791, 0.7, 0.42, 0.7, 1.1,
];
const KICAD_BIAS = -0.182;
const KICAD_OTHER = 1.0;

/**
 * 以 Helvetica 模擬 KiCad 文字時的字級倍率：Helvetica 大寫高 0.718 em，KiCad 的大寫高約等於 text size（扣掉筆畫粗細約 0.95）。
 * 繪製時字級＝size × FONT_EM，水平再縮放到 `textWidthMm`。
 */
export const FONT_EM = 1.32;
/** Helvetica 大寫高（em）。 */
export const CAP_HEIGHT_EM = 0.718;

/** Helvetica 的自然寬度（mm），`em` 為字級。 */
export function helveticaWidthMm(text: string, em: number): number {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    w += c >= 32 && c <= 126 ? W[c - 32]! : 556;
  }
  return (w / 1000) * em;
}

/** KiCad 顯示的文字寬度（mm）：去掉格式標記後，以 KiCad 筆畫字型的字寬估計。 */
export function textWidthMm(text: string, size: number): number {
  const s = text.includes('{') ? parseMarkup(text).text : text;
  if (s === '') return 0;
  let w = KICAD_BIAS;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    w += c >= 32 && c <= 126 ? KICAD_W[c - 32]! : KICAD_OTHER;
  }
  return Math.max(0, w) * size;
}

/** 以 Helvetica 畫出 KiCad 寬度時的水平縮放（字級為 size × FONT_EM）。 */
export function textScaleX(text: string, size: number): number {
  const natural = helveticaWidthMm(text, size * FONT_EM);
  return natural > 0 ? textWidthMm(text, size) / natural : 1;
}

export interface MarkupText {
  /** 去掉標記後顯示的文字。 */
  text: string;
  /** 上劃線範圍（顯示文字的字元索引，[起, 迄)）。 */
  overbars: [number, number][];
}

/**
 * KiCad 文字標記：`~{…}` 上劃線、`_{…}` 下標、`^{…}` 上標（可巢狀）。下標／上標以一般文字顯示。
 * 不成對的 `}` 原樣保留；沒有 `{` 的 `~`、`_`、`^` 也原樣保留（KiCad 6 起的格式）。
 */
export function parseMarkup(raw: string): MarkupText {
  let text = '';
  const overbars: [number, number][] = [];
  const stack: { kind: string; start: number }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if ((ch === '~' || ch === '_' || ch === '^') && raw[i + 1] === '{') {
      stack.push({ kind: ch, start: text.length });
      i++;
      continue;
    }
    if (ch === '}' && stack.length > 0) {
      const top = stack.pop()!;
      if (top.kind === '~' && text.length > top.start) overbars.push([top.start, text.length]);
      continue;
    }
    text += ch;
  }
  return { text, overbars };
}

/** 一段文字在「文字座標」（原點＝錨點，x 沿文字方向、y 向下，未旋轉）中的版面，供畫布／SVG／PDF 共用。 */
export interface TextLayout {
  /** 起點 x（左對齊的位置）。 */
  x: number;
  /** 基線 y。 */
  baseline: number;
  /** Helvetica 字級（mm）。 */
  em: number;
  /** 水平縮放（讓寬度等於 KiCad 的寬度）。 */
  scaleX: number;
  /** KiCad 寬度（mm）。 */
  width: number;
  /** 上劃線：[x0, x1, y]（文字座標）。 */
  overbars: [number, number, number][];
}

export function layoutText(p: { text: string; size: number; h: 'left' | 'center' | 'right'; v: 'top' | 'center' | 'bottom'; overbars?: [number, number][] }): TextLayout {
  const em = p.size * FONT_EM;
  const width = textWidthMm(p.text, p.size);
  const scaleX = textScaleX(p.text, p.size);
  const cap = em * CAP_HEIGHT_EM;
  const x = p.h === 'left' ? 0 : p.h === 'right' ? -width : -width / 2;
  const baseline = p.v === 'top' ? cap : p.v === 'center' ? cap / 2 : 0;
  const overbars = (p.overbars ?? []).map(([a, b]): [number, number, number] => [
    x + helveticaWidthMm(p.text.slice(0, a), em) * scaleX,
    x + helveticaWidthMm(p.text.slice(0, b), em) * scaleX,
    baseline - cap - p.size * 0.2,
  ]);
  return { x, baseline, em, scaleX, width, overbars };
}
