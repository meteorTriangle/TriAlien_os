// 文字的外框（封裝本地座標，mm）：選取命中、框選與 Zoom to Fit 共用。
import type { Vec2 } from '@webos/eda-core';
import { layoutText, parseMarkup } from '@webos/sch-tools';

/** 多行文字的行距（字高的倍數；kicad-cli 10.0.8 實測：字高 1 mm 的三行文字行距 1.61 mm）。 */
export const LINE_PITCH = 1.61;

/** 文字的各行（`\n` 分行；結尾的空行不算，kicad-cli 實測 `"HH\n"` 與單行 `"HH"` 位置相同）。 */
export function textLines(text: string): string[] {
  const lines = text.split('\n');
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** 第 `i` 行（共 `n` 行）基準點相對於文字錨點的垂直位移（依垂直對齊，行高 `h`）。 */
export function lineOffset(i: number, n: number, h: number, just: readonly string[]): number {
  const pitch = LINE_PITCH * h;
  if (just.includes('top')) return i * pitch;
  if (just.includes('bottom')) return -(n - 1 - i) * pitch;
  return (i - (n - 1) / 2) * pitch;
}

/**
 * 文字的四個角（依 justify 對齊於 `(x, y)`，再繞 `(x, y)` 旋轉 `angle` 度，畫面逆時針為正；鏡像時左右對調）。
 * 寬度用 `layoutText`（現用的文字排版，不是 KiCad 的 Newstroke 字型），高度是字高；多行文字取各行的聯集。
 */
export function textCorners(text: string, x: number, y: number, w: number, h: number, angle = 0, just: readonly string[] = [], mirror = false): Vec2[] {
  const lines = textLines(text);
  const width = Math.max(...lines.map((l) => layoutText({ text: parseMarkup(l).text, size: w, h: 'center', v: 'center' }).width));
  let hw = just.includes('left') ? [0, width] : just.includes('right') ? [-width, 0] : [-width / 2, width / 2];
  if (mirror) hw = [-hw[1]!, -hw[0]!];
  const one = just.includes('top') ? [0, h] : just.includes('bottom') ? [-h, 0] : [-h / 2, h / 2];
  const n = lines.length;
  const hh = [one[0]! + lineOffset(0, n, h, just), one[1]! + lineOffset(n - 1, n, h, just)];
  const r = (angle * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const at = (px: number, py: number): Vec2 => ({ x: x + px * cos + py * sin, y: y - px * sin + py * cos });
  return [at(hw[0]!, hh[0]!), at(hw[1]!, hh[0]!), at(hw[1]!, hh[1]!), at(hw[0]!, hh[1]!)];
}
