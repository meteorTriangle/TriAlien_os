// 把 VT 的行轉成 DOM（span）。顏色：16 色用 class（見 style.css），256 色與 24-bit 色用 CSSOM。
import { BOLD, DEFAULT, DIM, HIDDEN, INVERSE, ITALIC, STRIKE, TRUECOLOR, UNDERLINE, type Cell, type Line } from './vt';

const CUBE = [0, 95, 135, 175, 215, 255];

/** 256 色調色盤中 16–255 的顏色（0–15 由 CSS class 決定）。 */
export function color256(n: number): string {
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const i = n - 16;
  return `rgb(${CUBE[Math.floor(i / 36) % 6]},${CUBE[Math.floor(i / 6) % 6]},${CUBE[i % 6]})`;
}

export function cssColor(c: number): string | null {
  if (c === DEFAULT || c < 16) return null;
  if (c >= TRUECOLOR) {
    const v = c & 0xffffff;
    return `rgb(${(v >> 16) & 0xff},${(v >> 8) & 0xff},${v & 0xff})`;
  }
  return color256(c);
}

const sameStyle = (a: Cell, b: Cell) => a.fg === b.fg && a.bg === b.bg && a.fl === b.fl;
const isPlainBlank = (c: Cell) => c.ch === ' ' && c.bg === DEFAULT && !(c.fl & (INVERSE | UNDERLINE | STRIKE));

function styled(text: string, c: Cell, extra = ''): HTMLSpanElement {
  const s = document.createElement('span');
  s.textContent = text;
  let fg = c.fg;
  let bg = c.bg;
  const cls: string[] = [];
  if (c.fl & INVERSE) {
    [fg, bg] = [bg, fg];
    if (fg === DEFAULT) cls.push('fi'); // 前景 = 預設背景色
    if (bg === DEFAULT) cls.push('bi'); // 背景 = 預設前景色
  }
  if (fg !== DEFAULT && fg < 16) cls.push(`f${fg}`);
  if (bg !== DEFAULT && bg < 16) cls.push(`b${bg}`);
  if (c.fl & BOLD) cls.push('bo');
  if (c.fl & DIM) cls.push('dim');
  if (c.fl & ITALIC) cls.push('it');
  if (c.fl & UNDERLINE) cls.push('ul');
  if (c.fl & STRIKE) cls.push('st');
  if (c.fl & HIDDEN) cls.push('hid');
  if (extra) cls.push(extra);
  if (cls.length) s.className = cls.join(' ');
  const fc = cssColor(fg);
  const bc = cssColor(bg);
  if (fc) s.style.color = fc;
  if (bc) s.style.backgroundColor = bc;
  return s;
}

/** 繪製一行。cursorX >= 0 時在該格加上游標 class。結尾的預設空白不輸出（複製時不會多出空白）。 */
export function renderLine(el: HTMLElement, line: Line, cursorX = -1, cursorClass = 'cur') {
  const cells = line.cells;
  let end = cells.length;
  while (end > 0 && isPlainBlank(cells[end - 1]) && end - 1 !== cursorX) end--;
  const out: Node[] = [];
  let i = 0;
  while (i < end) {
    const c = cells[i];
    if (c.w === 0) {
      i++;
      continue; // 寬字元的第二格
    }
    if (i === cursorX || c.w === 2) {
      // 游標所在格與寬字元各自一個 span
      out.push(styled(c.ch, c, [c.w === 2 ? 'w' : '', i === cursorX ? cursorClass : ''].filter(Boolean).join(' ')));
      i += c.w;
      continue;
    }
    let j = i + 1;
    let text = c.ch;
    while (j < end && j !== cursorX && cells[j].w === 1 && sameStyle(cells[j], c)) {
      text += cells[j].ch;
      j++;
    }
    out.push(c.fg === DEFAULT && c.bg === DEFAULT && c.fl === 0 ? document.createTextNode(text) : styled(text, c));
    i = j;
  }
  el.replaceChildren(...out);
}
