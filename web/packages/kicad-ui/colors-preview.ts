// Preferences › Colors 右側的預覽：KiCad 的「Color Preview」示範圖（運算放大器、標籤、文字方塊、圖紙與標題欄），
// 以目前主題的色盤用 SVG 畫出。畫面比例與元素排列照 KiCad 10.0.8 的截圖（kicad10/dialogs/preferences/sch-colors.png）。
import type { SchPalette } from './color-theme';

const NS = 'http://www.w3.org/2000/svg';

function node(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e as SVGElement;
}

/** 640×540 的示範圖（座標是畫面像素，不是 KiCad 單位）。 */
export function colorPreview(p: SchPalette): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg') as SVGSVGElement;
  svg.setAttribute('viewBox', '0 0 760 560');
  svg.setAttribute('class', 'kui-colors-preview');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Color preview');
  const add = (e: SVGElement): void => void svg.append(e);
  const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, w = 1.5): void => add(node('line', { x1, y1, x2, y2, stroke, 'stroke-width': w }));
  const rect = (x: number, y: number, w: number, h: number, stroke: string, fill = 'none', sw = 1.5): void => add(node('rect', { x, y, width: w, height: h, stroke, fill, 'stroke-width': sw }));
  const text = (x: number, y: number, s: string, fill: string, size = 9, anchor = 'start', weight = 'normal'): void =>
    add(node('text', { x, y, fill, 'font-size': size, 'font-family': 'Helvetica, Arial, sans-serif', 'text-anchor': anchor, 'font-weight': weight }, s));

  add(node('rect', { x: 0, y: 0, width: 760, height: 560, fill: p.background }));
  // 格點
  for (let x = 20; x < 760; x += 20) for (let y = 20; y < 560; y += 20) add(node('circle', { cx: x, cy: y, r: 0.9, fill: p.grid }));
  // 頁面界線與圖框
  rect(80, 40, 650, 480, p.pageLimits, 'none', 1);
  rect(130, 80, 540, 400, p.frame);
  rect(140, 90, 520, 380, p.frame, 'none', 1);
  for (const x of [270, 400, 530]) {
    line(x, 80, x, 90, p.frame, 1);
    line(x, 470, x, 480, p.frame, 1);
  }
  text(200, 87, '1', p.frame, 7, 'middle');
  text(335, 87, '2', p.frame, 7, 'middle');
  text(465, 87, '3', p.frame, 7, 'middle');
  text(595, 87, '4', p.frame, 7, 'middle');
  line(130, 280, 140, 280, p.frame, 1);
  text(135, 183, 'A', p.frame, 7, 'middle');
  text(135, 383, 'B', p.frame, 7, 'middle');
  // 標題欄
  rect(310, 360, 350, 110, p.frame, 'none', 1);
  line(310, 420, 660, 420, p.frame, 1);
  line(310, 435, 660, 435, p.frame, 1);
  line(310, 455, 660, 455, p.frame, 1);
  line(560, 455, 560, 470, p.frame, 1);
  text(314, 430, 'Sheet:', p.frame, 7);
  text(314, 446, 'Title: Color Preview', p.frame, 11, 'start', 'bold');
  text(314, 466, 'Size: User   Date: 12/06/26', p.frame, 7);
  text(564, 466, 'Id: 1/1', p.frame, 7);

  // 全域標籤與運算放大器
  add(node('polygon', { points: '170,185 176,179 232,179 238,185 232,191 176,191', fill: 'none', stroke: p.globalLabel, 'stroke-width': 1.5 }));
  text(180, 188, 'GLOBAL[0..3]', p.globalLabel, 7);
  line(240, 185, 262, 185, p.wire);
  line(262, 185, 262, 215, p.wire);
  line(262, 215, 290, 215, p.wire);
  // 被選取（Highlighted）的標籤
  add(node('rect', { x: 268, y: 193, width: 36, height: 11, fill: p.brightened, opacity: 0.35 }));
  text(272, 202, 'LABEL0', p.label, 8);
  // 運算放大器
  add(node('polygon', { points: '290,200 290,245 335,222', fill: p.bodyFill, stroke: p.body, 'stroke-width': 1.5 }));
  line(280, 207, 290, 207, p.pin, 1.5);
  line(280, 238, 290, 238, p.pin, 1.5);
  line(335, 222, 355, 222, p.pin, 1.5);
  text(294, 211, '−', p.pinName, 8);
  text(294, 242, '+', p.pinName, 8);
  text(318, 219, 'OUT', p.pinName, 7);
  text(282, 205, '1', p.pinNumber, 7, 'end');
  text(282, 245, '2', p.pinNumber, 7, 'end');
  text(348, 219, '3', p.pinNumber, 7, 'end');
  text(300, 172, 'U1', p.reference, 8);
  text(300, 182, 'OPA604', p.value, 8);
  line(355, 222, 405, 222, p.wire);
  add(node('circle', { cx: 405, cy: 222, r: 2.6, fill: p.junction }));
  line(405, 222, 450, 222, p.wire);
  line(405, 222, 405, 270, p.wire);
  line(280, 238, 270, 238, p.wire);
  line(270, 238, 270, 270, p.wire);
  line(270, 270, 405, 270, p.wire);
  // 階層標籤
  add(node('polygon', { points: '450,222 456,217 502,217 502,227 456,227', fill: 'none', stroke: p.hierLabel, 'stroke-width': 1.5 }));
  text(458, 224.5, 'HIER_LABEL', p.hierLabel, 7);
  // 文字方塊
  rect(310, 320, 78, 20, p.notes);
  text(349, 333, 'PLAIN TEXT', p.notes, 8, 'middle');
  // 另一個標籤與 No-connect
  line(262, 380, 262, 408, p.wire);
  line(262, 408, 330, 408, p.wire);
  text(268, 405, 'LABEL1', p.label, 8);
  line(330, 404, 336, 412, p.noconnect, 1.3);
  line(330, 412, 336, 404, p.noconnect, 1.3);
  // 圖紙符號
  rect(560, 200, 80, 100, p.sheet, p.sheetFill, 1.3);
  text(560, 195, 'SHEET', p.sheetName, 8);
  text(560, 312, 'File: /path/to/sheet', p.sheetFile, 7);
  add(node('rect', { x: 557, y: 218, width: 6, height: 6, fill: 'none', stroke: p.sheetPinName, 'stroke-width': 1 }));
  text(568, 224, 'SHEET PIN', p.sheetPinName, 7);
  // 其他欄位（Symbol fields 的顏色）
  text(300, 258, 'Field', p.field, 7);
  // 隱藏項目
  text(150, 170, '${INTERSHEET_REFS}', p.hidden, 7);
  return svg;
}
