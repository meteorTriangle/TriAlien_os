// 板上表格（`(table …)`，15-D2）。與原理圖的表格（sch-tools/table.ts，格子是 `(at)(size)`）不同，電路板的格子是
// `(start)(end)`，旋轉過時另有 `(angle)`（rec-pcb11 table-rot：(91,91)–(96,94) 繞中心轉 90° 存成 start (92,95)、
// end (95,90)、angle 90，start 仍是格子本地的左上角）。所以畫線與文字都從每一格自己的四角推，不靠欄寬列高：
//  - 外框：所有格子的外接矩形；
//  - 格子本地 +u 側（右邊）不在外框上的邊是欄分隔線，+v 側（下邊）是列分隔線，第 0 列的下邊是標題線（border header）；
//  - 文字在格子本地框內依對齊與內距（margins：左、上、右、下）放，角度是格子的角度。
// 翻面（rec-pcb11 table-flip）：層換到背面、文字加 mirror，一格的表格 start／end 不變；多格的表格翻面沒有量過。
import type { SList, Vec2 } from '@webos/eda-core';
import type { Prim } from '@webos/fp-editor';

export interface TableCell {
  node: SList;
  /** 在 cells 裡的順序（以列為主序）。 */
  index: number;
  row: number;
  col: number;
  text: string;
  start: Vec2;
  end: Vec2;
  angle: number;
  /** 被合併格蓋住（`(span 0 0)`）。 */
  covered: boolean;
  margins: [number, number, number, number];
  size: { w: number; h: number };
  thickness: number;
  bold: boolean;
  italic: boolean;
  mirror: boolean;
  halign: 'left' | 'center' | 'right';
  valign: 'top' | 'center' | 'bottom';
}

export interface TableInfo {
  node: SList;
  layer: string;
  cols: number;
  cells: TableCell[];
  external: boolean;
  header: boolean;
  borderWidth: number;
  rows: boolean;
  colsSep: boolean;
  sepWidth: number;
}

const pt = (n: SList | undefined): Vec2 => ({ x: n?.argNum(0) ?? 0, y: n?.argNum(1) ?? 0 });
const yes = (n: SList | undefined, k: string): boolean => (n?.child(k)?.argText(0) ?? 'yes') === 'yes';

export function tableCellNodes(t: SList): SList[] {
  return t.child('cells')?.children('table_cell') ?? [];
}

export function readTableCell(c: SList, index: number, cols: number): TableCell {
  const m = c.child('margins');
  const eff = c.child('effects');
  const font = eff?.child('font');
  const size = font?.child('size');
  const just = (eff?.child('justify')?.items.slice(1) ?? []).map(String);
  const h = size?.argNum(0) ?? 1.27;
  const span = c.child('span');
  return {
    node: c,
    index,
    row: Math.floor(index / cols),
    col: index % cols,
    text: c.argText(0) ?? '',
    start: pt(c.child('start')),
    end: pt(c.child('end')),
    angle: c.child('angle')?.argNum(0) ?? 0,
    covered: !!span && span.argNum(0) === 0,
    margins: m ? [m.argNum(0), m.argNum(1), m.argNum(2), m.argNum(3)] : [1.0025, 1.0025, 1.0025, 1.0025],
    size: { w: size?.argNum(1) ?? h, h },
    thickness: font?.child('thickness')?.argNum(0) ?? h / 8,
    bold: !!font?.child('bold') && font.child('bold')!.argText(0) !== 'no',
    italic: !!font?.child('italic') && font.child('italic')!.argText(0) !== 'no',
    mirror: just.includes('mirror'),
    halign: just.includes('right') ? 'right' : just.includes('center') ? 'center' : 'left',
    // 沒寫垂直對齊＝置中（rec-pcb11 table-text：Vertical Justification 顯示 Center）
    valign: just.includes('top') ? 'top' : just.includes('bottom') ? 'bottom' : 'center',
  };
}

export function readTable(t: SList): TableInfo {
  const cols = Math.max(1, t.child('column_count')?.argNum(0) ?? 1);
  const border = t.child('border');
  const sep = t.child('separators');
  return {
    node: t,
    layer: t.child('layer')?.argText(0) ?? 'F.SilkS',
    cols,
    cells: tableCellNodes(t).map((c, i) => readTableCell(c, i, cols)),
    external: yes(border, 'external'),
    header: yes(border, 'header'),
    borderWidth: border?.child('stroke')?.child('width')?.argNum(0) ?? 0.1,
    rows: yes(sep, 'rows'),
    colsSep: yes(sep, 'cols'),
    sepWidth: sep?.child('stroke')?.child('width')?.argNum(0) ?? 0.1,
  };
}

/** 格子本地的座標軸（KiCad 的角度：畫面上逆時針為正，Y 向下）與左上角。 */
export function cellFrame(c: TableCell): { o: Vec2; u: Vec2; v: Vec2; w: number; h: number } {
  const r = (c.angle * Math.PI) / 180;
  const u = { x: Math.cos(r), y: -Math.sin(r) };
  const v = { x: Math.sin(r), y: Math.cos(r) };
  const d = { x: c.end.x - c.start.x, y: c.end.y - c.start.y };
  return { o: c.start, u, v, w: d.x * u.x + d.y * u.y, h: d.x * v.x + d.y * v.y };
}

/** 格子的四角（板座標）：左上、右上、右下、左下（格子本地）。 */
export function cellCorners(c: TableCell): Vec2[] {
  const { o, u, v, w, h } = cellFrame(c);
  const at = (x: number, y: number): Vec2 => ({ x: o.x + u.x * x + v.x * y, y: o.y + u.y * x + v.y * y });
  return [at(0, 0), at(w, 0), at(w, h), at(0, h)];
}

/** 表格的外接矩形（板座標）。 */
export function tableBox(t: TableInfo): { minX: number; minY: number; maxX: number; maxY: number } {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const c of t.cells) {
    if (c.covered) continue;
    for (const p of cellCorners(c)) {
      b.minX = Math.min(b.minX, p.x);
      b.minY = Math.min(b.minY, p.y);
      b.maxX = Math.max(b.maxX, p.x);
      b.maxY = Math.max(b.maxY, p.y);
    }
  }
  return b;
}

/** 儲存格文字的錨點（板座標）與對齊：本地框內扣掉內距，依水平、垂直對齊。 */
export function cellTextAnchor(c: TableCell): Vec2 {
  const { o, u, v, w, h } = cellFrame(c);
  const [ml, mt, mr, mb] = c.margins;
  const x0 = c.halign === 'left' ? ml : c.halign === 'right' ? w - mr : (ml + w - mr) / 2;
  // 鏡射的文字往錨點左邊長：錨點換到本地框的另一側（推定，翻面後有文字的格子沒有量過）
  const x = c.mirror ? w - x0 : x0;
  const y = c.valign === 'top' ? mt : c.valign === 'bottom' ? h - mb : (mt + h - mb) / 2;
  return { x: o.x + u.x * x + v.x * y, y: o.y + u.y * x + v.y * y };
}

interface Paint {
  color: string;
  alpha: number;
}

/**
 * 表格的繪製圖元。每一格先放一個透明的填色矩形（點選命中與選取時的底色），節點是格子（KiCad 點表格選到的是格子，
 * 點在框線上也一樣——rec-pcb11 table-edge）；框線與分隔線屬於表格節點；文字屬於格子。
 */
export function tablePrims(t: TableInfo, paint: Paint): Prim[] {
  const out: Prim[] = [];
  const layer = t.layer;
  const box = tableBox(t);
  if (!Number.isFinite(box.minX)) return out;
  const eps = 1e-6;
  const onBox = (a: Vec2, b: Vec2): boolean =>
    (Math.abs(a.x - b.x) < eps && (Math.abs(a.x - box.minX) < eps || Math.abs(a.x - box.maxX) < eps)) ||
    (Math.abs(a.y - b.y) < eps && (Math.abs(a.y - box.minY) < eps || Math.abs(a.y - box.maxY) < eps));
  const line = (a: Vec2, b: Vec2, width: number): void => void out.push({ kind: 'poly', layer, ...paint, pts: [a, b], width, fill: false, closed: false, node: t.node });
  for (const c of t.cells) {
    if (c.covered) continue;
    out.push({ kind: 'poly', layer, color: paint.color, alpha: 0, pts: cellCorners(c), width: 0, fill: true, closed: true, node: c.node });
  }
  if (t.external) {
    const { minX, minY, maxX, maxY } = box;
    out.push({ kind: 'poly', layer, ...paint, pts: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }], width: t.borderWidth, fill: false, closed: true, node: t.node });
  }
  for (const c of t.cells) {
    if (c.covered) continue;
    const [, tr, br, bl] = cellCorners(c);
    // +u 側（本地右邊）：欄分隔線
    if (t.colsSep && !onBox(tr!, br!)) line(tr!, br!, t.sepWidth);
    // +v 側（本地下邊）：第 0 列是標題線（外框的線寬），其餘是列分隔線
    if (!onBox(bl!, br!)) {
      if (c.row === 0 && t.header) line(bl!, br!, t.borderWidth);
      else if (c.row > 0 && t.rows) line(bl!, br!, t.sepWidth);
    }
  }
  for (const c of t.cells) {
    if (c.covered || c.text === '') continue;
    const just = [c.halign, ...(c.valign === 'center' ? [] : [c.valign])];
    out.push({ kind: 'text', layer, ...paint, text: c.text, at: cellTextAnchor(c), angle: c.angle, w: c.size.w, h: c.size.h, thickness: c.thickness, bold: c.bold, italic: c.italic, mirror: c.mirror, justify: c.mirror ? [...just, 'mirror'] : just, knockout: false, node: c.node });
  }
  return out;
}

/** 選取時的編輯點（rec-pcb11：選格子時右邊中點與下邊中點各一個方塊；轉 90° 後變成上邊與右邊）。 */
export function tableCellHandles(c: TableCell): Vec2[] {
  const [, tr, br, bl] = cellCorners(c);
  return [
    { x: (tr!.x + br!.x) / 2, y: (tr!.y + br!.y) / 2 },
    { x: (bl!.x + br!.x) / 2, y: (bl!.y + br!.y) / 2 },
  ];
}

/** 格子所屬的表格。 */
export function tableOfBoardCell(root: SList, cell: SList): SList | undefined {
  return root.children('table').find((t) => tableCellNodes(t).includes(cell));
}

/** 欄字母＋從 1 起算的列（KiCad PCB 的訊息面板：`Table Cell A1`）。 */
export function boardCellAddress(c: TableCell): string {
  let s = '';
  let n = c.col;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `${s}${c.row + 1}`;
}

const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;

/**
 * 改欄寬或列高後重排每一格（Properties 面板的 Column Width／Row Height）：從第一格的左上角，沿格子本地的
 * u、v 方向依新的欄寬、列高累加。KiCad 的結果沒有量過（推定：其他格跟著移動，表格左上角不動）。
 */
export function relayoutTable(t: SList, widths: readonly number[], heights: readonly number[]): void {
  const info = readTable(t);
  const first = info.cells[0];
  if (!first) return;
  const { o, u, v } = cellFrame(first);
  const sum = (xs: readonly number[], a: number, b: number): number => xs.slice(a, b).reduce((s, x) => s + x, 0);
  const at = (x: number, y: number): number[] => [r6(o.x + u.x * x + v.x * y), r6(o.y + u.y * x + v.y * y)];
  for (const c of info.cells) {
    const span = c.node.child('span');
    const cs = Math.max(1, span?.argNum(0) ?? 1);
    const rs = Math.max(1, span?.argNum(1) ?? 1);
    const x0 = sum(widths, 0, c.col);
    const y0 = sum(heights, 0, c.row);
    c.node.set('start', at(x0, y0));
    c.node.set('end', at(x0 + sum(widths, c.col, c.col + cs), y0 + sum(heights, c.row, c.row + rs)));
  }
  t.set('column_widths', widths.map(r6));
  t.set('row_heights', heights.map(r6));
}
