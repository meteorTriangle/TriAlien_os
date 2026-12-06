// 表格編輯（KiCad 9 起的 `table`）：儲存格格線、合併／取消合併、增刪列與欄、調整欄寬列高、CSV 匯出。
// 純函式：直接改 `table` 節點（呼叫端用 `ed.edit(label, table, fn)` 包成可復原的命令）。行為取自 KiCad 10.0.8 的實測錄製
// （scripts/kicad10-ui/dialogs/rec-table*.sh）：
//  - `cells` 以列為主序列出每一格（含被合併蓋住的格子，後者 `(span 0 0)`、文字為空、位置與大小維持原格）；
//  - 合併：左上格 `(span 欄數 列數)`、大小為總和，文字是各格非空文字依序以換行接起來；取消合併還原左上格大小與各格 `(span 1 1)`；
//  - 新增的列／欄沿用參考列／欄的尺寸，格子複製參考格的格式、文字清空；
//  - 刪除列／欄後表格左上角不動，其餘往上／往左補；
//  - 格子的位址是「欄字母＋從 0 起算的列」（A0、C2…，KiCad 的行為）。
import { SList, getAt, list, newUuid, round6, setAt, type Vec2 } from '@webos/eda-core';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const nums = (n: SList | undefined): number[] => (n?.items.slice(1) ?? []).filter((x): x is number => typeof x === 'number');

export function tableCells(t: SList): SList[] {
  return t.child('cells')?.children('table_cell') ?? [];
}

export function columnWidths(t: SList): number[] {
  return nums(t.child('column_widths'));
}

export function rowHeights(t: SList): number[] {
  return nums(t.child('row_heights'));
}

export function columnCount(t: SList): number {
  return Math.max(1, t.num('column_count', columnWidths(t).length || 1));
}

/** 表格左上角（第一格的位置）。 */
export function tableOrigin(t: SList): Vec2 {
  const first = tableCells(t)[0];
  return first ? { x: getAt(first).x, y: getAt(first).y } : { x: 0, y: 0 };
}

/** `(span 欄 列)`；沒有時 1×1。 */
export function cellSpan(cell: SList): { cols: number; rows: number } {
  const s = cell.child('span');
  return s ? { cols: s.argNum(0), rows: s.argNum(1) } : { cols: 1, rows: 1 };
}

export const isCovered = (cell: SList): boolean => cellSpan(cell).cols === 0;
export const isMerged = (cell: SList): boolean => {
  const s = cellSpan(cell);
  return s.cols > 1 || s.rows > 1;
};

/** 格子在 `cells` 清單中的列、欄（以列為主序）。 */
export function cellRowCol(t: SList, cell: SList): { row: number; col: number } | undefined {
  const i = tableCells(t).indexOf(cell);
  if (i < 0) return undefined;
  const cols = columnCount(t);
  return { row: Math.floor(i / cols), col: i % cols };
}

/** 格子所屬的表格。 */
export function tableOfCell(root: SList, cell: SList): SList | undefined {
  return root.children('table').find((t) => tableCells(t).includes(cell));
}

/** 把選取中的儲存格換成所屬的表格（去重）：移動、旋轉、鏡射、複製等是對整張表格操作；其他物件原樣保留。 */
export function tableOwners(root: SList, items: readonly SList[]): SList[] {
  const out = new Set<SList>();
  for (const n of items) out.add(n.head === 'table_cell' ? (tableOfCell(root, n) ?? n) : n);
  return [...out];
}

/** KiCad 訊息面板的格子位址：欄字母＋從 0 起算的列（r2c2 → B1；KiCad 10.0.8 實測）。 */
export function cellAddress(t: SList, cell: SList): string {
  const p = cellRowCol(t, cell);
  return p ? `${String.fromCharCode(65 + p.col)}${p.row}` : '';
}

// ───────────── 邏輯格線（含合併區域） ─────────────

interface Ent {
  node: SList;
  /** 所屬合併區域的代表項（未合併的格子是自己）。 */
  slot: Ent;
}

interface Model {
  rows: number;
  cols: number;
  e: Ent[][];
  widths: number[];
  heights: number[];
  origin: Vec2;
}

function modelOf(t: SList): Model {
  const cols = columnCount(t);
  const cells = tableCells(t);
  const rows = Math.max(1, Math.ceil(cells.length / cols));
  const widths = columnWidths(t);
  const heights = rowHeights(t);
  while (widths.length < cols) widths.push(widths[widths.length - 1] ?? 22.86);
  while (heights.length < rows) heights.push(heights[heights.length - 1] ?? 5.08);
  const e: Ent[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: Ent[] = [];
    for (let c = 0; c < cols; c++) {
      const node = cells[r * cols + c]!;
      const ent = { node } as Ent;
      ent.slot = ent;
      row.push(ent);
    }
    e.push(row);
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const s = cellSpan(e[r]![c]!.node);
      for (let dr = 0; dr < s.rows; dr++) {
        for (let dc = 0; dc < s.cols; dc++) {
          if ((dr || dc) && e[r + dr]?.[c + dc]) e[r + dr]![c + dc]!.slot = e[r]![c]!;
        }
      }
    }
  }
  return { rows, cols, e, widths: widths.slice(0, cols), heights: heights.slice(0, rows), origin: tableOrigin(t) };
}

const clearedCopy = (n: SList): SList => {
  const c = n.clone();
  c.items[1] = '';
  c.set('span', [1, 1], ['size', 'margins']);
  const u = c.child('uuid');
  if (u) u.items[1] = newUuid();
  else c.push(list('uuid', newUuid()));
  return c;
};

/** 把邏輯格線寫回 `table` 節點：重新排列 cells、算 span、欄寬列高與每格位置大小。 */
function commit(t: SList, m: Model): void {
  type Box = { r0: number; c0: number; r1: number; c1: number };
  const boxes = new Map<Ent, Box>();
  for (let r = 0; r < m.rows; r++) {
    for (let c = 0; c < m.cols; c++) {
      const s = m.e[r]![c]!.slot;
      const b = boxes.get(s);
      if (b) {
        b.r1 = Math.max(b.r1, r);
        b.c1 = Math.max(b.c1, c);
      } else boxes.set(s, { r0: r, c0: c, r1: r, c1: c });
    }
  }
  const present = new Set<Ent>();
  for (const row of m.e) for (const ent of row) present.add(ent);
  const nodes: SList[] = [];
  for (let r = 0; r < m.rows; r++) {
    for (let c = 0; c < m.cols; c++) {
      const ent = m.e[r]![c]!;
      const b = boxes.get(ent.slot)!;
      const first = b.r0 === r && b.c0 === c;
      // 區域原本的代表格被刪掉時，文字交給新的左上格
      if (first && !present.has(ent.slot)) ent.node.items[1] = ent.slot.node.argText(0) ?? '';
      ent.node.set('span', first ? [b.c1 - b.c0 + 1, b.r1 - b.r0 + 1] : [0, 0], ['size', 'margins']);
      nodes.push(ent.node);
    }
  }
  const cells = t.child('cells');
  if (cells) cells.items.splice(1, cells.items.length - 1, ...nodes);
  t.set('column_count', [m.cols], []);
  t.set('column_widths', m.widths.map(round6), ['column_count', 'separators', 'border']);
  t.set('row_heights', m.heights.map(round6), ['column_widths']);
  layoutTable(t, m.origin);
}

const sum = (a: readonly number[], from: number, to: number): number => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] ?? 0;
  return s;
};

/** 依欄寬、列高與合併區域重新算每格的 `at`、`size`（原點取目前的左上角）。 */
export function layoutTable(t: SList, origin: Vec2 = tableOrigin(t)): void {
  const cols = columnCount(t);
  const widths = columnWidths(t);
  const heights = rowHeights(t);
  tableCells(t).forEach((cell, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const sp = cellSpan(cell);
    setAt(cell, { x: round6(origin.x + sum(widths, 0, c)), y: round6(origin.y + sum(heights, 0, r)), angle: 0 });
    const w = sp.cols > 1 ? sum(widths, c, c + sp.cols) : (widths[c] ?? 0);
    const h = sp.rows > 1 ? sum(heights, r, r + sp.rows) : (heights[r] ?? 0);
    cell.set('size', [round6(w), round6(h)], ['at']);
  });
}

// ───────────── 幾何 ─────────────

/** 格子（合併後含被蓋住的範圍）在文件上的矩形。被蓋住的格子回傳自己那一格的矩形。 */
export function cellRect(cell: SList): Rect {
  const at = getAt(cell);
  const sz = cell.child('size');
  return { x: at.x, y: at.y, w: sz?.argNum(0) ?? 0, h: sz?.argNum(1) ?? 0 };
}

export function tableRect(t: SList): Rect {
  const o = tableOrigin(t);
  return { x: o.x, y: o.y, w: sum(columnWidths(t), 0, columnCount(t)), h: sum(rowHeights(t), 0, rowHeights(t).length) };
}

const inRect = (r: Rect, p: Vec2): boolean => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** `p` 所在的格子（合併區域回傳它的左上格）；不在表格內時 undefined。 */
export function cellAt(t: SList, p: Vec2): SList | undefined {
  const cells = tableCells(t).filter((c) => !isCovered(c));
  // 由後往前找，使邊界上的點歸屬右／下方的格子
  for (let i = cells.length - 1; i >= 0; i--) if (inRect(cellRect(cells[i]!), p)) return cells[i];
  return undefined;
}

/** 與矩形 `box`（文件座標）相交的格子（被蓋住的不計；合併區域以整塊計）。 */
export function cellsTouching(t: SList, box: { minX: number; minY: number; maxX: number; maxY: number }): SList[] {
  return tableCells(t).filter((c) => {
    if (isCovered(c)) return false;
    const r = cellRect(c);
    return r.x <= box.maxX && r.x + r.w >= box.minX && r.y <= box.maxY && r.y + r.h >= box.minY;
  });
}

/** 單一格子的欄寬、列高把手（右緣中點、下緣中點）。 */
export function cellHandles(cell: SList): { id: 'col' | 'row'; at: Vec2 }[] {
  const r = cellRect(cell);
  return [
    { id: 'col', at: { x: r.x + r.w, y: r.y + r.h / 2 } },
    { id: 'row', at: { x: r.x + r.w / 2, y: r.y + r.h } },
  ];
}

// ───────────── 選取 ─────────────

/** 含這些格子的整欄（Select Column(s)）。 */
export function columnCells(t: SList, cells: readonly SList[]): SList[] {
  const m = modelOf(t);
  const cols = new Set(spannedLines(t, m, cells, 'col'));
  return representatives(m, (_, c) => cols.has(c));
}

/** 含這些格子的整列（Select Row(s)）。 */
export function rowCells(t: SList, cells: readonly SList[]): SList[] {
  const m = modelOf(t);
  const rows = new Set(spannedLines(t, m, cells, 'row'));
  return representatives(m, (r) => rows.has(r));
}

function representatives(m: Model, pick: (r: number, c: number) => boolean): SList[] {
  const out = new Set<SList>();
  for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) if (pick(r, c)) out.add(m.e[r]![c]!.slot.node);
  return [...out];
}

/** 被選格子涵蓋的所有列（或欄）索引。 */
function spannedLines(t: SList, m: Model, cells: readonly SList[], axis: 'row' | 'col'): number[] {
  const out = new Set<number>();
  for (const cell of cells) {
    const p = cellRowCol(t, cell);
    if (!p) continue;
    const s = cellSpan(cell);
    const n = axis === 'row' ? Math.max(1, s.rows) : Math.max(1, s.cols);
    const start = axis === 'row' ? p.row : p.col;
    for (let i = 0; i < n; i++) out.add(start + i);
  }
  return [...out].filter((i) => i < (axis === 'row' ? m.rows : m.cols)).sort((a, b) => a - b);
}

/** Shift+點擊：把 `current` 與 `clicked` 的外接矩形內的所有格子都選起來（KiCad 實測：先選 r1c1，Shift+點 r3c3 選到 9 格）。 */
export function cellsBetween(t: SList, current: readonly SList[], clicked: SList): SList[] {
  const m = modelOf(t);
  const rows = spannedLines(t, m, [...current, clicked], 'row');
  const cols = spannedLines(t, m, [...current, clicked], 'col');
  if (rows.length === 0 || cols.length === 0) return [clicked];
  const r0 = rows[0]!;
  const r1 = rows[rows.length - 1]!;
  const c0 = cols[0]!;
  const c1 = cols[cols.length - 1]!;
  return representatives(m, (r, c) => r >= r0 && r <= r1 && c >= c0 && c <= c1);
}

/** 被選格子涵蓋的列（欄）索引，由小到大。 */
export function coveredRows(t: SList, cells: readonly SList[]): number[] {
  return spannedLines(t, modelOf(t), cells, 'row');
}

export function coveredColumns(t: SList, cells: readonly SList[]): number[] {
  return spannedLines(t, modelOf(t), cells, 'col');
}

// ───────────── 新增列／欄 ─────────────

/** 在被選格子的上方（`above`）或下方插入一列；回傳新列的索引。 */
export function addRow(t: SList, cells: readonly SList[], where: 'above' | 'below'): number {
  const m = modelOf(t);
  const rows = spannedLines(t, m, cells, 'row');
  if (rows.length === 0) return -1;
  const ref = where === 'above' ? rows[0]! : rows[rows.length - 1]!;
  const at = where === 'above' ? ref : ref + 1;
  const row: Ent[] = [];
  for (let c = 0; c < m.cols; c++) {
    const ent = { node: clearedCopy(m.e[ref]![c]!.node) } as Ent;
    const above = m.e[at - 1]?.[c];
    const below = m.e[at]?.[c];
    ent.slot = above && below && above.slot === below.slot ? above.slot : ent;
    row.push(ent);
  }
  m.e.splice(at, 0, row);
  m.heights.splice(at, 0, m.heights[ref] ?? 5.08);
  m.rows++;
  commit(t, m);
  return at;
}

/** 在被選格子的前（`before`）或後（`after`）插入一欄；回傳新欄的索引。 */
export function addColumn(t: SList, cells: readonly SList[], where: 'before' | 'after'): number {
  const m = modelOf(t);
  const cols = spannedLines(t, m, cells, 'col');
  if (cols.length === 0) return -1;
  const ref = where === 'before' ? cols[0]! : cols[cols.length - 1]!;
  const at = where === 'before' ? ref : ref + 1;
  for (let r = 0; r < m.rows; r++) {
    const ent = { node: clearedCopy(m.e[r]![ref]!.node) } as Ent;
    const left = m.e[r]![at - 1];
    const right = m.e[r]![at];
    ent.slot = left && right && left.slot === right.slot ? left.slot : ent;
    m.e[r]!.splice(at, 0, ent);
  }
  m.widths.splice(at, 0, m.widths[ref] ?? 22.86);
  m.cols++;
  commit(t, m);
  return at;
}

// ───────────── 刪除列／欄 ─────────────

/** 刪除被選格子所在的列。刪光所有列時回傳 'table'（呼叫端應改刪整個表格），否則回傳刪掉的列數。 */
export function deleteRows(t: SList, cells: readonly SList[]): number | 'table' {
  const m = modelOf(t);
  const del = new Set(spannedLines(t, m, cells, 'row'));
  if (del.size === 0) return 0;
  if (del.size >= m.rows) return 'table';
  m.e = m.e.filter((_, r) => !del.has(r));
  m.heights = m.heights.filter((_, r) => !del.has(r));
  m.rows = m.e.length;
  commit(t, m);
  return del.size;
}

export function deleteColumns(t: SList, cells: readonly SList[]): number | 'table' {
  const m = modelOf(t);
  const del = new Set(spannedLines(t, m, cells, 'col'));
  if (del.size === 0) return 0;
  if (del.size >= m.cols) return 'table';
  m.e = m.e.map((row) => row.filter((_, c) => !del.has(c)));
  m.widths = m.widths.filter((_, c) => !del.has(c));
  m.cols = m.widths.length;
  commit(t, m);
  return del.size;
}

// ───────────── 合併／取消合併 ─────────────

/** 兩格以上的選取可以合併（Merge Cells）。 */
export const canMerge = (cells: readonly SList[]): boolean => cells.length > 1;

/** 只選了一個已合併的格子時可以取消合併（Unmerge Cells）。 */
export const canUnmerge = (cells: readonly SList[]): boolean => cells.length === 1 && isMerged(cells[0]!);

/**
 * 合併被選格子的外接矩形（碰到的合併區域一併納入）：左上格成為合併格，文字是各格非空文字以換行接起來；
 * 其餘格子清空、`(span 0 0)`。回傳合併後的左上格。
 */
export function mergeCells(t: SList, cells: readonly SList[]): SList | undefined {
  const m = modelOf(t);
  const rows = spannedLines(t, m, cells, 'row');
  const cols = spannedLines(t, m, cells, 'col');
  if (rows.length === 0 || cols.length === 0) return undefined;
  let r0 = rows[0]!;
  let r1 = rows[rows.length - 1]!;
  let c0 = cols[0]!;
  let c1 = cols[cols.length - 1]!;
  // 外接矩形碰到的合併區域整塊納入，直到穩定
  for (let changed = true; changed; ) {
    changed = false;
    for (let rr = 0; rr < m.rows; rr++) {
      for (let cc = 0; cc < m.cols; cc++) {
        if (rr >= r0 && rr <= r1 && cc >= c0 && cc <= c1) continue;
        const slot = m.e[rr]![cc]!.slot;
        let touches = false;
        for (let r = r0; r <= r1 && !touches; r++) for (let c = c0; c <= c1; c++) if (m.e[r]![c]!.slot === slot) touches = true;
        if (touches) {
          r0 = Math.min(r0, rr);
          r1 = Math.max(r1, rr);
          c0 = Math.min(c0, cc);
          c1 = Math.max(c1, cc);
          changed = true;
        }
      }
    }
  }
  const seen = new Set<Ent>();
  const texts: string[] = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const slot = m.e[r]![c]!.slot;
      if (seen.has(slot)) continue;
      seen.add(slot);
      const text = slot.node.argText(0) ?? '';
      if (text) texts.push(text);
    }
  }
  const head = m.e[r0]![c0]!;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const ent = m.e[r]![c]!;
      ent.node.items[1] = ent === head ? texts.join('\n') : '';
      ent.slot = head;
    }
  }
  commit(t, m);
  return head.node;
}

/** 取消合併：把合併區域還原成各自獨立的格子（文字留在左上格）。 */
export function unmergeCell(t: SList, cell: SList): void {
  const m = modelOf(t);
  const p = cellRowCol(t, cell);
  if (!p) return;
  const slot = m.e[p.row]![p.col]!.slot;
  for (const row of m.e) for (const ent of row) if (ent.slot === slot) ent.slot = ent;
  commit(t, m);
}

// ───────────── 調整欄寬、列高 ─────────────

const MIN_SIZE = 0.0254;

/** 直接設定全部的欄寬與列高（拖曳把手時還原成拖曳前的尺寸用）。 */
export function setSizes(t: SList, widths: readonly number[], heights: readonly number[]): void {
  t.set('column_widths', widths.map(round6), ['column_count', 'separators', 'border']);
  t.set('row_heights', heights.map(round6), ['column_widths']);
  layoutTable(t);
}

/** 把 `cell` 的右緣移到文件座標 `x`（合併格調整它涵蓋的最後一欄）。 */
export function resizeColumn(t: SList, cell: SList, x: number): void {
  const p = cellRowCol(t, cell);
  if (!p) return;
  const last = p.col + Math.max(1, cellSpan(cell).cols) - 1;
  const widths = columnWidths(t);
  const left = tableOrigin(t).x + sum(widths, 0, last);
  widths[last] = Math.max(MIN_SIZE, round6(x - left));
  t.set('column_widths', widths, ['column_count', 'separators', 'border']);
  layoutTable(t);
}

/** 把 `cell` 的下緣移到文件座標 `y`（合併格調整它涵蓋的最後一列）。 */
export function resizeRow(t: SList, cell: SList, y: number): void {
  const p = cellRowCol(t, cell);
  if (!p) return;
  const last = p.row + Math.max(1, cellSpan(cell).rows) - 1;
  const heights = rowHeights(t);
  const top = tableOrigin(t).y + sum(heights, 0, last);
  heights[last] = Math.max(MIN_SIZE, round6(y - top));
  t.set('row_heights', heights, ['column_widths']);
  layoutTable(t);
}

/** 設定 `cell` 所在欄的寬度（屬性面板的 Column Width）。 */
export function setColumnWidth(t: SList, cell: SList, w: number): void {
  const p = cellRowCol(t, cell);
  if (!p) return;
  const widths = columnWidths(t);
  widths[p.col] = Math.max(MIN_SIZE, round6(w));
  t.set('column_widths', widths, ['column_count', 'separators', 'border']);
  layoutTable(t);
}

/** 設定 `cell` 所在列的高度（屬性面板的 Row Height）。 */
export function setRowHeight(t: SList, cell: SList, h: number): void {
  const p = cellRowCol(t, cell);
  if (!p) return;
  const heights = rowHeights(t);
  heights[p.row] = Math.max(MIN_SIZE, round6(h));
  t.set('row_heights', heights, ['column_widths']);
  layoutTable(t);
}

/** 屬性面板的欄寬、列高（該格所在的那一欄、那一列，不含合併）。 */
export function columnWidthOf(t: SList, cell: SList): number {
  const p = cellRowCol(t, cell);
  return p ? (columnWidths(t)[p.col] ?? 0) : 0;
}

export function rowHeightOf(t: SList, cell: SList): number {
  const p = cellRowCol(t, cell);
  return p ? (rowHeights(t)[p.row] ?? 0) : 0;
}

// ───────────── CSV ─────────────

/** Export Table to CSV：以列為主序、逗號分隔，含逗號、引號或換行的格子加雙引號（內部引號重複），每列以 LF 結尾。 */
export function tableToCsv(t: SList, shownText: (text: string) => string = (s) => s): string {
  const cols = columnCount(t);
  const cells = tableCells(t);
  const lines: string[] = [];
  for (let i = 0; i < cells.length; i += cols) {
    lines.push(
      cells
        .slice(i, i + cols)
        .map((c) => {
          const s = shownText(c.argText(0) ?? '');
          return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
        })
        .join(','),
    );
  }
  return lines.map((l) => `${l}\n`).join('');
}
