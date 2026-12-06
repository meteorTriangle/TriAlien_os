// 表格儲存格的選取與編輯動作（Select Column(s)／Row(s)／Table、新增／刪除列欄、合併、匯出 CSV）。
// 選取的是 `table_cell` 節點（KiCad 點表格選到的是儲存格）；整張表格被選取時是 `table` 節點。
// 不依賴 DOM：App（main.ts）把介面的部分（訊息、對話框、檔案）以 `TableHost` 傳進來。
import type { SList } from '@webos/eda-core';
import {
  addColumn,
  addRow,
  canMerge,
  canUnmerge,
  cellsBetween,
  cellsTouching,
  columnCells,
  columnCount,
  coveredColumns,
  coveredRows,
  deleteColumns,
  deleteRows,
  mergeCells,
  rowCells,
  rowHeights,
  tableOfCell,
  tableRect,
  tableToCsv,
  unmergeCell,
  type SchEditor,
} from '@webos/sch-tools';

/** 選取全是同一張表格的儲存格時，回傳那張表格與儲存格；否則 undefined。 */
export function cellSelection(root: SList, items: readonly SList[]): { table: SList; cells: SList[] } | undefined {
  if (items.length === 0 || !items.every((n) => n.head === 'table_cell')) return undefined;
  const table = tableOfCell(root, items[0]!);
  if (!table || !items.every((n) => tableOfCell(root, n) === table)) return undefined;
  return { table, cells: [...items] };
}

/** 選取中能指到的表格：選了儲存格（所屬的表格）或整張表格。 */
export function selectedTable(root: SList, items: readonly SList[]): SList | undefined {
  if (items.length === 1 && items[0]!.head === 'table') return items[0];
  return cellSelection(root, items)?.table;
}

/**
 * 框選與表格：框完全包住整張表格時選取表格本身；只碰到一部分時選取碰到的儲存格（不分框選方向，KiCad 實測）。
 * `selectable` 是選取過濾器。
 */
export function boxTableSelection(root: SList, box: { minX: number; minY: number; maxX: number; maxY: number }, selectable: (n: SList) => boolean): SList[] {
  const out: SList[] = [];
  for (const t of root.children('table')) {
    if (!selectable(t)) continue;
    const r = tableRect(t);
    if (r.x > box.maxX || r.x + r.w < box.minX || r.y > box.maxY || r.y + r.h < box.minY) continue;
    if (r.x >= box.minX && r.x + r.w <= box.maxX && r.y >= box.minY && r.y + r.h <= box.maxY) out.push(t);
    else out.push(...cellsTouching(t, box));
  }
  return out;
}

/** Shift+點擊儲存格：同一張表格上已有選取的儲存格時，擴張成外接矩形；否則只選這一格。 */
export function shiftClickCell(root: SList, current: readonly SList[], clicked: SList): SList[] {
  const table = tableOfCell(root, clicked);
  const cur = cellSelection(root, current);
  if (!table || !cur || cur.table !== table) return [clicked];
  return cellsBetween(table, cur.cells, clicked);
}

export type ActionAdder = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void;

/** App 提供給表格動作的介面。 */
export interface TableHost {
  /** 目前圖紙的原理圖編輯器與根節點。 */
  ed(): SchEditor;
  selection: { items(): SList[]; replace(items: SList[]): void; select(n: SList): void; clear(): void };
  /** 文件改變之後：重建場景、更新面板。 */
  changed(): void;
  message(text: string, error?: boolean): void;
  /** 開 Table Properties 對話框。 */
  editTable(table: SList): void;
  /** 儲存 CSV 檔（開存檔對話框）。 */
  saveCsv(text: string): Promise<void>;
  /** 展開文字變數（${REVISION} 等）。 */
  shownText(text: string): string;
}

/** 註冊表格相關的 KiCad 動作。 */
export function registerTableActions(a: ActionAdder, h: TableHost): void {
  const root = (): SList => h.ed().doc.root;
  const cells = () => cellSelection(root(), h.selection.items());
  const has = (): boolean => !!cells();

  /** 對表格做一次可復原的結構修改；之後只保留還在表格裡的選取。 */
  const run = <T>(label: string, fn: (table: SList, cells: SList[]) => T, after?: (result: T) => SList[] | undefined): void => {
    const s = cells();
    if (!s) return;
    const ed = h.ed();
    let result!: T;
    ed.tx(label, () => ed.ed.edit(label, s.table, () => void (result = fn(s.table, s.cells))));
    h.selection.replace(after?.(result) ?? h.selection.items().filter((n) => tableOfCell(root(), n)));
    h.changed();
  };

  a('common.InteractiveSelection.SelectColumns', () => {
    const s = cells();
    if (s) h.selection.replace(columnCells(s.table, s.cells));
    h.changed();
  }, has);
  a('common.InteractiveSelection.Rows', () => {
    const s = cells();
    if (s) h.selection.replace(rowCells(s.table, s.cells));
    h.changed();
  }, has);
  a('common.InteractiveSelection.SelectTable', () => {
    const s = cells();
    if (s) h.selection.select(s.table);
    h.changed();
  }, has);

  a('common.TableEditor.addRowAbove', () => run('add row above', (t, c) => addRow(t, c, 'above')), has);
  a('common.TableEditor.addRowBelow', () => run('add row below', (t, c) => addRow(t, c, 'below')), has);
  a('common.TableEditor.addColBefore', () => run('add column before', (t, c) => addColumn(t, c, 'before')), has);
  a('common.TableEditor.addColAfter', () => run('add column after', (t, c) => addColumn(t, c, 'after')), has);
  // 刪光所有列（欄）等於刪掉表格：不處理，請改用 Delete 刪整張表格
  const refuse = (): void => h.message('不能刪除全部的列（欄）：要刪除整張表格請先選取整張表格再按 Delete', true);
  a('common.TableEditor.deleteRows', () => {
    const s = cells();
    if (s && coveredRows(s.table, s.cells).length >= rowHeights(s.table).length) return refuse();
    run('delete rows', (t, c) => deleteRows(t, c));
  }, has);
  a('common.TableEditor.deleteColumns', () => {
    const s = cells();
    if (s && coveredColumns(s.table, s.cells).length >= columnCount(s.table)) return refuse();
    run('delete columns', (t, c) => deleteColumns(t, c));
  }, has);
  // KiCad 實測：合併後只剩合併出來的那一格被選取
  a('common.TableEditor.mergeCells', () => run('merge cells', (t, c) => mergeCells(t, c), (m) => (m ? [m] : undefined)), () => canMerge(cells()?.cells ?? []));
  a('common.TableEditor.unmergeCell', () => run('unmerge cell', (t, c) => unmergeCell(t, c[0]!)), () => canUnmerge(cells()?.cells ?? []));

  const table = (): SList | undefined => selectedTable(root(), h.selection.items());
  a('pcbnew.TableEditor.editTable', () => {
    const t = table();
    if (t) h.editTable(t);
  }, () => !!table());
  a('common.TableEditor.exportTableCSV', () => {
    const t = table();
    if (t) void h.saveCsv(tableToCsv(t, h.shownText));
  }, () => !!table());
}
