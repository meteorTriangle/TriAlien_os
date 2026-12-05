// 圖框（drawing sheet，`.kicad_wks`）：讀取公開的 S-expression 格式並展開成線與文字。
// 內建的預設圖框尺寸由 kicad-cli 10.0.8 匯出的空白 A4 SVG 量得（不取自 KiCad 原始碼或其圖框檔）。
import { parse, type SList, type Vec2 } from '@webos/eda-core';

export type SheetItem =
  | { t: 'line'; a: Vec2; b: Vec2; width: number }
  | { t: 'text'; at: Vec2; text: string; size: number; h: 'left' | 'center' | 'right'; v: 'top' | 'center' | 'bottom'; bold: boolean; italic: boolean; angle: number };

const line = (name: string, start: string, end: string, extra = ''): string => `(line (name "${name}") (start ${start}) (end ${end}) ${extra})`;
const label = (text: string, pos: string, extra = ''): string => `(tbtext "${text}" (pos ${pos}) ${extra})`;
const ticks = (): string =>
  [
    line('col-top', '50 0 ltcorner', '50 2 ltcorner', '(repeat 30) (incrx 50)'),
    line('col-bottom', '50 2 lbcorner', '50 0 lbcorner', '(repeat 30) (incrx 50)'),
    line('row-left', '0 50 ltcorner', '2 50 ltcorner', '(repeat 30) (incry 50)'),
    line('row-right', '2 50 rtcorner', '0 50 rtcorner', '(repeat 30) (incry 50)'),
  ].join('\n');
const refs = (): string => {
  const f = '(font (size 1.3 1.3)) (justify center) (repeat 100) (incrlabel 1)';
  return [
    label('1', '25 1 ltcorner', `${f} (incrx 50)`),
    label('1', '25 1 lbcorner', `${f} (incrx 50)`),
    label('A', '1 25 ltcorner', `${f} (incry 50)`),
    label('A', '1 25 rtcorner', `${f} (incry 50)`),
  ].join('\n');
};

/** 內建預設圖框。座標：`x y 角落`，由頁邊（10 mm）矩形的該角往內量。 */
export const DEFAULT_DRAWING_SHEET = `(kicad_wks (version 20231118) (generator "webos")
(setup (textsize 1.5 1.5) (linewidth 0.15) (textlinewidth 0.15) (left_margin 10) (right_margin 10) (top_margin 10) (bottom_margin 10))
(rect (name "outer") (start 0 0 ltcorner) (end 0 0))
(rect (name "inner") (start 2 2 ltcorner) (end 2 2))
${ticks()}
${refs()}
(rect (name "title-box") (start 110 34) (end 2 2))
${line('r1', '110 5.5', '2 5.5')}
${line('r2', '110 8.5', '2 8.5')}
${line('r3', '110 12.5', '2 12.5')}
${line('r4', '110 18.5', '2 18.5')}
${line('c1', '90 8.5', '90 5.5')}
${line('c2', '26 8.5', '26 2')}
${label('Date: ${ISSUE_DATE}', '87 6.9')}
${label('${KICAD_VERSION}', '109 4.1')}
${label('Rev: ${REVISION}', '24 6.9', '(font bold)')}
${label('Size: ${PAPER}', '109 6.9')}
${label('Id: ${#}/${##}', '24 4.1')}
${label('Title: ${TITLE}', '109 10.7', '(font (size 2 2) bold italic)')}
${label('File: ${FILENAME}', '109 14.3')}
${label('Sheet: ${SHEETPATH}', '109 17')}
${label('${COMPANY}', '109 20', '(font bold)')}
${label('${COMMENT1}', '109 23')}
${label('${COMMENT2}', '109 26')}
${label('${COMMENT3}', '109 29')}
${label('${COMMENT4}', '109 32')}
)`;

/** `${VAR}` 展開（最多 8 層）；未定義的變數原樣保留。 */
export function substituteVars(text: string, vars: Readonly<Record<string, string>>): string {
  let cur = text;
  for (let pass = 0; pass < 8 && cur.includes('${'); pass++) {
    const next = cur.replace(/\$\{([^{}$]+)\}/g, (full, name: string) => (Object.prototype.hasOwnProperty.call(vars, name) ? vars[name]! : full));
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

type Corner = 'ltcorner' | 'lbcorner' | 'rtcorner' | 'rbcorner';
interface Anchor {
  x: number;
  y: number;
  corner: Corner;
}

const readAnchor = (n: SList | undefined): Anchor => {
  const c = n?.argText(2);
  return { x: n?.argNum(0) || 0, y: n?.argNum(1) || 0, corner: c === 'ltcorner' || c === 'lbcorner' || c === 'rtcorner' ? c : 'rbcorner' };
};

/** 重複項目的標籤遞增：數字相加，單一字母往後移。 */
function bumpLabel(text: string, by: number): string {
  if (/^\d+$/.test(text)) return String(Number(text) + by);
  if (/^[A-Za-z]$/.test(text)) return String.fromCharCode(text.charCodeAt(0) + by);
  return text;
}

export function layoutDrawingSheet(source: string, paper: [number, number], vars: Readonly<Record<string, string>>, page = 1): SheetItem[] {
  const root = parse(source);
  if (root.head !== 'kicad_wks' && root.head !== 'drawing_sheet' && root.head !== 'page_layout') throw new Error('not a .kicad_wks drawing sheet');
  const setup = root.child('setup');
  const margin = (k: string): number => setup?.num(k, 10) ?? 10;
  const left = margin('left_margin');
  const right = paper[0] - margin('right_margin');
  const top = margin('top_margin');
  const bottom = paper[1] - margin('bottom_margin');
  const defSize = setup?.child('textsize')?.argNum(1) || 1.5;
  const defLine = setup?.num('linewidth', 0.15) ?? 0.15;
  const at = (a: Anchor, dx: number, dy: number): Vec2 => ({
    x: a.corner.startsWith('l') ? left + a.x + dx : right - a.x - dx,
    y: a.corner[1] === 't' ? top + a.y + dy : bottom - a.y - dy,
  });
  const inside = (p: Vec2): boolean => p.x >= left - 1e-6 && p.x <= right + 1e-6 && p.y >= top - 1e-6 && p.y <= bottom + 1e-6;
  const out: SheetItem[] = [];
  for (const n of root.items) {
    if (typeof n !== 'object' || n === null || !('head' in n)) continue;
    const item = n as SList;
    if (item.head !== 'line' && item.head !== 'rect' && item.head !== 'tbtext') continue;
    // (option page1only) / (option notonpage1)
    const option = item.child('option')?.argText(0);
    if ((option === 'page1only' && page !== 1) || (option === 'notonpage1' && page === 1)) continue;
    const count = Math.min(Math.max(1, item.num('repeat', 1) || 1), 200);
    const incrx = item.num('incrx', 0) || 0;
    const incry = item.num('incry', 0) || 0;
    const width = item.num('linewidth', defLine) || defLine;
    for (let i = 0; i < count; i++) {
      const dx = incrx * i;
      const dy = incry * i;
      if (item.head === 'tbtext') {
        const p = at(readAnchor(item.child('pos')), dx, dy);
        if (i > 0 && !inside(p)) break;
        const font = item.child('font');
        const just = item.child('justify')?.items.filter((x) => typeof x !== 'number').map(String) ?? [];
        const raw = item.argText(0) ?? '';
        const text = substituteVars(i > 0 ? bumpLabel(raw, (item.num('incrlabel', 1) || 1) * i) : raw, vars);
        if (text === '') continue;
        const has = (w: string): boolean => font?.flag(w) === true || (font?.items.some((x) => String(x) === w) ?? false);
        const centered = just.includes('center');
        out.push({
          t: 'text',
          at: p,
          text,
          size: font?.child('size')?.argNum(1) || defSize,
          h: just.includes('right') ? 'right' : just.includes('left') || !centered ? 'left' : 'center',
          v: just.includes('top') ? 'top' : just.includes('bottom') ? 'bottom' : 'center',
          bold: has('bold'),
          italic: has('italic'),
          angle: (item.num('rotate', 0) || 0) % 180,
        });
        continue;
      }
      const a = at(readAnchor(item.child('start')), dx, dy);
      const b = at(readAnchor(item.child('end')), dx, dy);
      if (i > 0 && !(inside(a) && inside(b))) break;
      if (item.head === 'line') out.push({ t: 'line', a, b, width });
      else for (const [p, q] of [[a, { x: b.x, y: a.y }], [{ x: b.x, y: a.y }, b], [b, { x: a.x, y: b.y }], [{ x: a.x, y: b.y }, a]] as [Vec2, Vec2][]) out.push({ t: 'line', a: p, b: q, width });
    }
  }
  return out;
}
