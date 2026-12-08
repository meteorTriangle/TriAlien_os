// KiCad 筆畫字型的排版外框（只有字寬與墨跡範圍，沒有字形資料）。
//
// 數字全部由 KiCad 10.0.8 的輸出量得（scripts/kicad-oracle/textbox.py 以 pcbnew 量文字的實際筆畫外框，
// 再與 zone 填充裡的文字挖空框交叉核對；15-E lab9），沒有讀 KiCad 原始碼或字型檔：
// - 字型單位 = 字寬（或字高）/ 21；每個字元的前進寬度是整數單位，墨跡範圍（筆畫中心線）也是整數單位。
// - 水平：靠左時第一個字的筆位置在 +0.65788 × 筆畫粗細，靠右在 −(總前進寬 + 0.65788 × 粗細)，置中在 −總前進寬 / 2；
//   多行時每行各自對齊。
// - 垂直：大寫頂端（第一行）靠上時在 +字高/21 − 0.052 × 粗細，靠下時在 −1.12238 × 字高 − (行數−1) × 行距 − 0.052 × 粗細，
//   置中取兩者平均；行距 1.60994 × 字高；基線 = 大寫頂端 + 字高。
// - 粗細：粗體固定為字寬 / 5；超過 min(字寬, 字高) / 4 時外框以該上限計（位置公式仍用原粗細）。
// - 斜體：以基線上方 1 單位為軸水平錯切 1/8（textbox.py 的 14 個斜體量測）。
// - 外框 = 墨跡 ± 粗細 / 2；鏡像對錨點左右翻轉；旋轉以錨點為中心。

import { vRotate, type Vec2 } from './vec';

/**
 * 0x20–0x7E 每個字元：前進寬、墨跡左、右、上、下（字型單位；x 自筆位置起算，y 自基線起算、向下為正，大寫高 21）。
 * 空白只有前進寬。
 */
const GLYPHS =
  '16,10 4 6 -21 0,16 4 12 -21 -17,21 2 19 -23 4,20 4 16 -24 3,24 4 20 -21 0,26 5 22 -21 0,10 4 6 -21 -17,14 5 11 -24 8,14 3 9 -24 8,16 3 13 -21 -12,26 5 21 -16 0,10 4 6 -1 3,26 5 21 -8 -8,10 4 6 -2 0,22 2 20 -22 5,20 4 16 -21 0,20 4 16 -21 0,20 3 16 -21 0,20 3 16 -21 0,20 4 17 -22 0,20 4 16 -21 0,20 4 16 -21 0,20 3 17 -21 0,20 4 16 -21 0,20 4 16 -21 0,10 4 6 -13 0,10 4 6 -13 3,26 5 21 -14 -2,26 5 21 -11 -5,26 5 21 -14 -2,18 4 14 -21 0,27 4 23 -17 3,18 2 16 -21 0,21 5 17 -21 0,21 4 17 -21 0,21 5 17 -21 0,19 5 15 -21 0,18 5 15 -21 0,21 4 17 -21 0,22 5 17 -21 0,10 5 5 -21 0,16 3 11 -21 0,21 5 17 -21 0,17 5 15 -21 0,24 5 19 -21 0,22 5 17 -21 0,22 4 18 -21 0,21 5 17 -21 0,22 4 19 -21 2,21 5 17 -21 0,20 4 16 -21 0,16 2 14 -21 0,22 5 17 -21 0,18 2 16 -21 0,24 3 21 -21 0,20 3 17 -21 0,18 2 16 -21 0,20 3 17 -21 0,14 6 11 -23 7,14 -2 16 -23 4,14 3 8 -23 7,12 2 10 -22 -19,16 0 16 2 2,8 2 5 -22 -19,19 4 14 -14 0,19 5 15 -21 0,18 4 14 -14 0,19 4 14 -21 0,18 4 14 -14 0,12 2 10 -21 0,19 4 14 -14 7,19 5 14 -21 0,10 4 6 -21 0,10 1 6 -21 7,17 5 13 -21 0,11 5 8 -21 0,28 5 23 -14 0,19 5 14 -14 0,19 4 15 -14 0,19 5 15 -14 7,19 4 14 -14 7,13 5 11 -14 0,17 4 13 -14 0,12 2 10 -21 0,19 5 14 -14 0,16 3 13 -14 0,22 3 19 -14 0,17 3 14 -14 0,16 3 13 -14 7,17 3 14 -14 0,14 4 11 -24 8,20 10 10 -23 7,14 3 10 -24 8,15 2 12 -10 -8';

interface Glyph {
  adv: number;
  ink?: { l: number; r: number; t: number; b: number };
}
const TABLE: Glyph[] = GLYPHS.split(',').map((g) => {
  const v = g.split(' ').map(Number);
  return v.length < 5 ? { adv: v[0]! } : { adv: v[0]!, ink: { l: v[1]!, r: v[2]!, t: v[3]!, b: v[4]! } };
});
/** 表外的字元（含中日韓文字等）：以 "H" 的外框近似。 */
const OTHER: Glyph = TABLE['H'.charCodeAt(0) - 32]!;

const glyphOf = (ch: string): Glyph => {
  const c = ch.codePointAt(0)!;
  return c >= 32 && c <= 126 ? TABLE[c - 32]! : OTHER;
};

/** 每個字元的前進寬（字型單位）。 */
export function strokeAdvanceUnits(text: string): number {
  let w = 0;
  for (const ch of text) w += glyphOf(ch).adv;
  return w;
}

export const STROKE_LINE_PITCH = 1.60994;
const X_OFFSET = 0.65788;
const Y_OFFSET = 0.052;
const BOTTOM = 1.12238;

export interface StrokeTextSpec {
  text: string;
  /** 字寬、字高（mm）。 */
  width: number;
  height: number;
  /** 筆畫粗細（mm）。 */
  thickness: number;
  bold?: boolean;
  italic?: boolean;
  hJustify?: 'left' | 'center' | 'right';
  vJustify?: 'top' | 'center' | 'bottom';
  mirror?: boolean;
}

/**
 * 文字筆畫的外框（錨點在原點、未旋轉；含筆畫粗細）。沒有墨跡（全是空白）時回傳 undefined。
 * 斜體時是錯切後墨跡四角的外框。
 */
export function strokeTextBox(s: StrokeTextSpec): { minX: number; minY: number; maxX: number; maxY: number } | undefined {
  const ux = s.width / 21;
  const uy = s.height / 21;
  const t = s.bold ? s.width / 5 : s.thickness;
  const te = Math.min(t, Math.min(s.width, s.height) / 4);
  const lines = s.text.split('\n');
  const n = lines.length;
  const pitch = STROKE_LINE_PITCH * s.height;
  const top = s.height / 21 - Y_OFFSET * t;
  const bottom = -BOTTOM * s.height - (n - 1) * pitch - Y_OFFSET * t;
  const v = s.vJustify ?? 'center';
  const capTop = v === 'top' ? top : v === 'bottom' ? bottom : (top + bottom) / 2;
  const h = s.hJustify ?? 'center';
  const slant = s.italic ? 1 / 8 : 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  lines.forEach((line, i) => {
    const base = capTop + i * pitch + s.height;
    const w = strokeAdvanceUnits(line) * ux;
    let pen = h === 'left' ? X_OFFSET * t : h === 'right' ? -w - X_OFFSET * t : -w / 2;
    for (const ch of line) {
      const g = glyphOf(ch);
      if (g.ink) {
        const y0 = base + g.ink.t * uy;
        const y1 = base + g.ink.b * uy;
        const pivot = base - uy;
        for (const y of [y0, y1])
          for (const x of [pen + g.ink.l * ux, pen + g.ink.r * ux]) {
            const xs = x + (pivot - y) * slant;
            if (xs < minX) minX = xs;
            if (xs > maxX) maxX = xs;
          }
        if (y0 < minY) minY = y0;
        if (y1 > maxY) maxY = y1;
      }
      pen += g.adv * ux;
    }
  });
  if (!(maxX >= minX)) return undefined;
  const r = te / 2;
  const b = { minX: minX - r, minY: minY - r, maxX: maxX + r, maxY: maxY + r };
  return s.mirror ? { minX: -b.maxX, minY: b.minY, maxX: -b.minX, maxY: b.maxY } : b;
}

/** 外框四角（順時針，板座標）：以 `d` 外擴、旋轉 `angleDeg`（KiCad 角度，逆時針為正）、移到 `at`。 */
export function strokeTextCorners(s: StrokeTextSpec, at: Vec2, angleDeg: number, d = 0): Vec2[] | undefined {
  const b = strokeTextBox(s);
  if (!b) return undefined;
  return [
    { x: b.minX - d, y: b.minY - d },
    { x: b.maxX + d, y: b.minY - d },
    { x: b.maxX + d, y: b.maxY + d },
    { x: b.minX - d, y: b.maxY + d },
  ].map((p) => {
    const r = vRotate(p, angleDeg);
    return { x: at.x + r.x, y: at.y + r.y };
  });
}
