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
// - 標記（15-F2，scripts/kicad-oracle/textbox.py 量 26 種標記字串 × 3 種尺寸 × 6 種對齊）：
//   `~{…}` 上劃線：字元不變；一段劃線從群組起筆 +2.1 單位到收筆 −2.1 單位（群組在上下標裡時是 1.6 單位），
//   中心線在大寫頂端上方 0.2776 × 字高，粗細同筆畫。`^{…}`／`_{…}` 上下標：字寬字高縮 0.8 倍（粗細不變），
//   基線上移 0.28953 × 字高／下移 0.11047 × 字高；巢狀時不累加（以最內層為準），上劃線高度也不變。
//   標記不影響對齊的計算方式（行寬是縮放後的前進寬總和）；`~{}` 這種空群組沒有墨跡。
// - 結尾的一個換行不算一行（jetson 的 "24 V DC 15 A\nPeak 20 A\n"）；開頭或中間的空行照算。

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

/** 標記展開後的一個字元：縮放（1 或 0.8）、基線位移（字高的倍數，向下為正）、所在的上劃線群組。 */
interface MarkChar {
  ch: string;
  scale: number;
  dy: number;
  bar?: number;
}
const SUB_SCALE = 0.8;
const SUPER_DY = -0.28953;
const SUB_DY = 0.11047;
const BAR_DY = 0.2776;

/** 每個字元的前進寬（字型單位）。 */
export function strokeAdvanceUnits(text: string): number {
  let w = 0;
  for (const c of parseMarkup(text).chars) w += glyphOf(c.ch).adv * c.scale;
  return w;
}

/**
 * 解析一行的 `~{}`、`^{}`、`_{}` 標記。沒有配對的右括號時標記照字面排；群組裡的一般 `{` 與它配對的 `}` 也照字面排。
 * bars：每個上劃線群組是否在上下標裡（決定兩端內縮）。
 */
function parseMarkup(line: string): { chars: MarkChar[]; bars: boolean[] } {
  const chars: MarkChar[] = [];
  const bars: boolean[] = [];
  const cs = [...line];
  // 每個開著的群組：種類（'~'、'^'、'_' 或字面的 '{'）
  const stack: { kind: string; bar?: number }[] = [];
  const closes = (from: number): boolean => {
    let depth = 0;
    for (let j = from; j < cs.length; j++) {
      if (cs[j] === '{') depth++;
      else if (cs[j] === '}' && --depth === 0) return true;
    }
    return false;
  };
  for (let i = 0; i < cs.length; i++) {
    const ch = cs[i]!;
    if ((ch === '~' || ch === '^' || ch === '_') && cs[i + 1] === '{' && closes(i + 1)) {
      const g: { kind: string; bar?: number } = { kind: ch };
      if (ch === '~') {
        g.bar = bars.length;
        bars.push(stack.some((x) => x.kind === '^' || x.kind === '_'));
      }
      stack.push(g);
      i++;
      continue;
    }
    if (ch === '}' && stack.length) {
      const g = stack.pop()!;
      if (g.kind !== '{') continue;
      // 字面的 { 配上的 } 照排
    }
    if (ch === '{' && stack.length) stack.push({ kind: '{' });
    let level = '';
    let bar: number | undefined;
    for (const g of stack) {
      if (g.kind === '^' || g.kind === '_') level = g.kind;
      if (g.bar !== undefined) bar = g.bar;
    }
    chars.push({ ch, scale: level ? SUB_SCALE : 1, dy: level === '^' ? SUPER_DY : level === '_' ? SUB_DY : 0, bar });
  }
  return { chars, bars };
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
  // 結尾的一個換行不算一行（"A\nB\n" 是兩行；"A\nB\n\n" 是三行，最後一行空白）
  const lines = (s.text.endsWith('\n') ? s.text.slice(0, -1) : s.text).split('\n');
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
  const ink = (xa: number, xb: number, y0: number, y1: number, pivot: number): void => {
    for (const y of [y0, y1])
      for (const x of [xa, xb]) {
        const xs = x + (pivot - y) * slant;
        if (xs < minX) minX = xs;
        if (xs > maxX) maxX = xs;
      }
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;
  };
  lines.forEach((line, i) => {
    const base = capTop + i * pitch + s.height;
    const { chars, bars } = parseMarkup(line);
    let wu = 0;
    for (const c of chars) wu += glyphOf(c.ch).adv * c.scale;
    const w = wu * ux;
    let pen = h === 'left' ? X_OFFSET * t : h === 'right' ? -w - X_OFFSET * t : -w / 2;
    const pivot = base - uy;
    const span = bars.map(() => ({ a: Infinity, b: -Infinity }));
    for (const c of chars) {
      const g = glyphOf(c.ch);
      const sx = ux * c.scale;
      const sy = uy * c.scale;
      const b0 = base + c.dy * s.height;
      if (g.ink) ink(pen + g.ink.l * sx, pen + g.ink.r * sx, b0 + g.ink.t * sy, b0 + g.ink.b * sy, pivot);
      const adv = g.adv * sx;
      if (c.bar !== undefined) {
        const sp = span[c.bar]!;
        sp.a = Math.min(sp.a, pen);
        sp.b = Math.max(sp.b, pen + adv);
      }
      pen += adv;
    }
    // 上劃線：水平一段，兩端內縮
    const yBar = base - s.height - BAR_DY * s.height;
    span.forEach((sp, k) => {
      if (!(sp.b > sp.a)) return;
      const inset = (bars[k] ? 1.6 : 2.1) * ux;
      ink(sp.a + inset, sp.b - inset, yBar, yBar, pivot);
    });
  });
  if (!(maxX >= minX)) return undefined;
  const r = te / 2;
  const b = { minX: minX - r, minY: minY - r, maxX: maxX + r, maxY: maxY + r };
  return s.mirror ? { minX: -b.maxX, minY: b.minY, maxX: -b.minX, maxY: b.maxY } : b;
}

/**
 * 文字的排版外框（KiCad 的 GetBoundingBox；錨點在原點、未旋轉），不看字形墨跡：封裝外框含欄位時用這個
 * （rec-pcb27／29 Move Exactly 多選的旋轉中心）。由 textbox.py 量的 bbox 歸納（字寬×字高×粗細＝1×1×0.15、
 * 0.9×1.1×0.15、2×1.5×0.3、0.7×0.7×0.15，靠左／右 × 靠上／中／下，單行與多行）：
 * - 寬＝最寬一行的前進寬 − 0.2 × 字寬 ＋ 3 × 粗細；靠左 [0, 寬]、靠右 [−寬, 0]、置中 ±寬/2。
 * - 設 k＝字高 ＋ 3 × 粗細、多出的行高 e＝(行數 − 1) × 行距：靠上 [−0.17k, k＋e]、靠下 [−(k＋e), 0.17k]、
 *   置中 ±(1.17k＋e)/2。
 * 沒有量到、照推定處理的：粗體（粗細用字寬 / 5）、斜體（不錯切）；第一行是空行或有上劃線時 KiCad 的高度不同，這裡不管。
 */
export function strokeTextLayoutBox(s: StrokeTextSpec): { minX: number; minY: number; maxX: number; maxY: number } {
  const t = s.bold ? s.width / 5 : s.thickness;
  const lines = (s.text.endsWith('\n') ? s.text.slice(0, -1) : s.text).split('\n');
  let wu = 0;
  for (const line of lines) wu = Math.max(wu, strokeAdvanceUnits(line));
  const w = (wu * s.width) / 21 - 0.2 * s.width + 3 * t;
  const k = s.height + 3 * t;
  const e = (lines.length - 1) * STROKE_LINE_PITCH * s.height;
  const v = s.vJustify ?? 'center';
  const [minY, maxY] = v === 'top' ? [-0.17 * k, k + e] : v === 'bottom' ? [-(k + e), 0.17 * k] : [-(1.17 * k + e) / 2, (1.17 * k + e) / 2];
  const h = s.hJustify ?? 'center';
  const [x0, x1] = h === 'left' ? [0, w] : h === 'right' ? [-w, 0] : [-w / 2, w / 2];
  return s.mirror ? { minX: -x1, minY, maxX: -x0, maxY } : { minX: x0, minY, maxX: x1, maxY };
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
