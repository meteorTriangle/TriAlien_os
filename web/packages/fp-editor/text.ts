// 文字的外框（封裝本地座標，mm）：選取命中、框選與 Zoom to Fit 共用。
import type { Vec2 } from '@webos/eda-core';
import { layoutText, parseMarkup } from '@webos/sch-tools';

/**
 * 文字的四個角（依 justify 對齊於 `(x, y)`，再繞 `(x, y)` 旋轉 `angle` 度，畫面逆時針為正）。
 * 寬度用 `layoutText`（現用的文字排版，不是 KiCad 的 Newstroke 字型），高度是字高。
 */
export function textCorners(text: string, x: number, y: number, w: number, h: number, angle = 0, just: readonly string[] = []): Vec2[] {
  const width = layoutText({ text: parseMarkup(text).text, size: w, h: 'center', v: 'center' }).width;
  const hw = just.includes('left') ? [0, width] : just.includes('right') ? [-width, 0] : [-width / 2, width / 2];
  const hh = just.includes('top') ? [0, h] : just.includes('bottom') ? [-h, 0] : [-h / 2, h / 2];
  const r = (angle * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const at = (px: number, py: number): Vec2 => ({ x: x + px * cos + py * sin, y: y - px * sin + py * cos });
  return [at(hw[0]!, hh[0]!), at(hw[1]!, hh[0]!), at(hw[1]!, hh[1]!), at(hw[0]!, hh[1]!)];
}
