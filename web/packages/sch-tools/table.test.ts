// 表格編輯（D12A-69）：每個操作的結果與 KiCad 10.0.8 實測錄製的檔案（kicad10/dialogs/table/）逐格比對（忽略 uuid）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SList, SchematicDoc, getAt, newUuid, parse } from '@webos/eda-core';
import {
  addColumn,
  addRow,
  canMerge,
  canUnmerge,
  cellAddress,
  cellAt,
  cellHandles,
  cellRect,
  cellsTouching,
  columnCells,
  deleteColumns,
  deleteRows,
  mergeCells,
  resizeColumn,
  resizeRow,
  rowCells,
  setColumnWidth,
  setRowHeight,
  tableCells,
  tableOfCell,
  tableRect,
  tableToCsv,
  unmergeCell,
} from './table';

const fixture = (n: string): string => readFileSync(new URL(`../kicad-ui/kicad10/dialogs/table/${n}`, import.meta.url), 'utf8');

/** 與 scripts/kicad10-ui/dialogs/tablegen.py 相同的 3×3 表格：左上角 (50.8, 50.8)、欄寬 22.86、列高 5.08、格子內容 r<列>c<欄>。 */
function gen(cols = 3, rows = 3, texts: Record<string, string> = {}): { doc: SchematicDoc; t: SList; cell: (r: number, c: number) => SList } {
  const doc = SchematicDoc.create({ uuid: newUuid() });
  const cells: string[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const key = `r${r + 1}c${c + 1}`;
      const text = (texts[key] ?? key).replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n');
      cells.push(`(table_cell "${text}" (exclude_from_sim no) (at ${Math.round((50.8 + c * 22.86) * 1e4) / 1e4} ${Math.round((50.8 + r * 5.08) * 1e4) / 1e4} 0) (size 22.86 5.08) (margins 0.9525 0.9525 0.9525 0.9525) (span 1 1) (fill (type none)) (effects (font (size 1.27 1.27)) (justify left top)) (uuid "${newUuid()}"))`);
    }
  }
  const t = parse(
    `(table (column_count ${cols}) (border (external yes) (header yes) (stroke (width 0) (type solid))) (separators (rows yes) (cols yes) (stroke (width 0) (type solid))) (column_widths ${Array(cols).fill(22.86).join(' ')}) (row_heights ${Array(rows).fill(5.08).join(' ')}) (uuid "${newUuid()}") (cells ${cells.join(' ')}))`,
  );
  doc.root.items.push(t);
  return { doc, t, cell: (r, c) => tableCells(t)[(r - 1) * cols + (c - 1)]! };
}

interface Summary {
  cols: number;
  widths: number[];
  heights: number[];
  cells: { text: string; at: number[]; size: number[]; span: number[] }[];
}

function summary(t: SList): Summary {
  const nums = (n: SList | undefined): number[] => (n?.items.slice(1) ?? []).filter((x): x is number => typeof x === 'number');
  return {
    cols: t.num('column_count'),
    widths: nums(t.child('column_widths')),
    heights: nums(t.child('row_heights')),
    cells: tableCells(t).map((c) => ({ text: c.argText(0) ?? '', at: [getAt(c).x, getAt(c).y], size: nums(c.child('size')), span: nums(c.child('span')) })),
  };
}

const recorded = (file: string): Summary => summary(parse(fixture(file)).child('table')!);

/** 檔案格式也要一致：除 uuid 外，每個 table_cell 的欄位與順序和 KiCad 相同。 */
const shape = (t: SList): string[] => tableCells(t).map((c) => c.lists().map((x) => x.head).join(','));

describe('表格：與 KiCad 10.0.8 錄製逐格比對', () => {
  it('Add Row Above／Below（選 r2c2）', () => {
    const a = gen();
    addRow(a.t, [a.cell(2, 2)], 'above');
    expect(summary(a.t)).toEqual(recorded('op-addRowAbove.kicad_sch'));
    const b = gen();
    addRow(b.t, [b.cell(2, 2)], 'below');
    expect(summary(b.t)).toEqual(recorded('op-addRowBelow.kicad_sch'));
    expect(shape(b.t)).toEqual(shape(parse(fixture('op-addRowBelow.kicad_sch')).child('table')!));
  });

  it('Add Column Before／After（選 r2c2）', () => {
    const a = gen();
    addColumn(a.t, [a.cell(2, 2)], 'before');
    expect(summary(a.t)).toEqual(recorded('op-addColBefore.kicad_sch'));
    const b = gen();
    addColumn(b.t, [b.cell(2, 2)], 'after');
    expect(summary(b.t)).toEqual(recorded('op-addColAfter.kicad_sch'));
  });

  it('Delete Row(s)／Column(s)：單一格與拖曳選的四格', () => {
    const a = gen();
    expect(deleteRows(a.t, [a.cell(2, 2)])).toBe(1);
    expect(summary(a.t)).toEqual(recorded('op-deleteRows.kicad_sch'));
    const b = gen();
    expect(deleteColumns(b.t, [b.cell(2, 2)])).toBe(1);
    expect(summary(b.t)).toEqual(recorded('op-deleteCols.kicad_sch'));
    const c = gen();
    deleteRows(c.t, [c.cell(1, 1), c.cell(1, 2), c.cell(2, 1), c.cell(2, 2)]);
    expect(summary(c.t)).toEqual(recorded('op-deleteRowsDrag.kicad_sch'));
    const d = gen();
    deleteColumns(d.t, [d.cell(1, 1), d.cell(1, 2), d.cell(2, 1), d.cell(2, 2)]);
    expect(summary(d.t)).toEqual(recorded('op-deleteColsDrag.kicad_sch'));
  });

  it('刪光所有列（欄）時回報整個表格', () => {
    const { t } = gen();
    expect(deleteRows(t, rowCells(t, [tableCells(t)[0]!, tableCells(t)[3]!, tableCells(t)[6]!]))).toBe('table');
    expect(deleteColumns(t, columnCells(t, [tableCells(t)[0]!, tableCells(t)[1]!, tableCells(t)[2]!]))).toBe('table');
    expect(tableCells(t)).toHaveLength(9);
  });

  it('Merge Cells：2×2、整欄（文字以換行接起來，被蓋住的格子 span 0 0）', () => {
    const a = gen();
    mergeCells(a.t, [a.cell(1, 1), a.cell(1, 2), a.cell(2, 1), a.cell(2, 2)]);
    expect(summary(a.t)).toEqual(recorded('op-mergeDrag.kicad_sch'));
    const b = gen();
    mergeCells(b.t, columnCells(b.t, [b.cell(2, 2)]));
    expect(summary(b.t)).toEqual(recorded('mergecol.kicad_sch'));
  });

  it('Unmerge Cells 還原左上格大小與所有 span，文字留在左上格', () => {
    const texts = { 'r1c1': 'a,b', 'r1c2': 'say "hi"', 'r2c1': 'two\nlines', 'r2c2': '${SHEETNAME}|${#}' };
    const { t, cell } = gen(3, 3, texts);
    const head = mergeCells(t, [cell(1, 1), cell(1, 2), cell(2, 1), cell(2, 2)])!;
    expect(summary(t)).toEqual(recorded('c-merged.kicad_sch'));
    expect(canUnmerge([head])).toBe(true);
    unmergeCell(t, head);
    expect(summary(t)).toEqual(recorded('c-unmerged.kicad_sch'));
    expect(canUnmerge([head])).toBe(false);
  });

  it('只有兩格以上才能合併', () => {
    const { cell } = gen();
    expect(canMerge([cell(1, 1)])).toBe(false);
    expect(canMerge([cell(1, 1), cell(1, 2)])).toBe(true);
  });

  it('拖曳右緣／下緣把手調欄寬、列高', () => {
    const a = gen();
    resizeColumn(a.t, a.cell(2, 2), 73.66 + 30.48);
    expect(summary(a.t)).toEqual(recorded('resize-col.kicad_sch'));
    const b = gen(3, 3, { 'r1c1': 'a,b', 'r1c2': 'say "hi"', 'r2c1': 'two\nlines', 'r2c2': '${SHEETNAME}|${#}' });
    resizeRow(b.t, b.cell(2, 2), 55.88 + 10.16);
    expect(summary(b.t)).toEqual(recorded('c-resize-row.kicad_sch'));
  });

  it('屬性面板的 Column Width／Row Height 改所在的欄與列', () => {
    const { t, cell } = gen();
    setColumnWidth(t, cell(2, 2), 30.48);
    setRowHeight(t, cell(2, 2), 7.62);
    const s = summary(t);
    expect(s.widths).toEqual([22.86, 30.48, 22.86]);
    expect(s.heights).toEqual([5.08, 7.62, 5.08]);
    expect(s.cells[5]!.at).toEqual([50.8 + 22.86 + 30.48, 55.88]);
    expect(s.cells[5]!.size).toEqual([22.86, 7.62]);
    expect(s.cells[8]!.at[0]).toBeCloseTo(50.8 + 22.86 + 30.48, 6);
    expect(s.cells[8]!.at[1]).toBeCloseTo(50.8 + 5.08 + 7.62, 6);
  });
});

describe('表格：CSV 匯出', () => {
  const texts = { 'r1c1': 'a,b', 'r1c2': 'say "hi"', 'r2c1': 'two\nlines', 'r2c2': '${SHEETNAME}|${#}' };
  const shown = (s: string): string => s.replace('${SHEETNAME}', 'Root').replace('${#}', '1');

  it('逗號、引號、換行加雙引號，文字變數先展開', () => {
    const { t } = gen(3, 3, texts);
    expect(tableToCsv(t, shown)).toBe(fixture('c-plain.csv'));
  });

  it('合併格：文字在左上格，被蓋住的格子是空的', () => {
    const { t, cell } = gen(3, 3, texts);
    mergeCells(t, [cell(1, 1), cell(1, 2), cell(2, 1), cell(2, 2)]);
    expect(tableToCsv(t, shown)).toBe(fixture('c-merged.csv'));
  });
});

describe('表格：位址、命中與幾何', () => {
  it('格子位址是欄字母＋從 0 起算的列（KiCad 的 A0、B1、C2）', () => {
    const { t, cell } = gen();
    expect(cellAddress(t, cell(1, 1))).toBe('A0');
    expect(cellAddress(t, cell(2, 2))).toBe('B1');
    expect(cellAddress(t, cell(3, 3))).toBe('C2');
    expect(cellAddress(t, cell(1, 3))).toBe('C0');
    expect(cellAddress(t, cell(3, 1))).toBe('A2');
  });

  it('cellAt 取點所在的格子；合併區域內任一點都是左上格', () => {
    const { t, cell } = gen();
    expect(cellAt(t, { x: 55, y: 53 })).toBe(cell(1, 1));
    expect(cellAt(t, { x: 100, y: 63 })).toBe(cell(3, 3));
    expect(cellAt(t, { x: 10, y: 10 })).toBeUndefined();
    const head = mergeCells(t, [cell(1, 1), cell(1, 2), cell(2, 1), cell(2, 2)])!;
    expect(cellAt(t, { x: 80, y: 58 })).toBe(head);
  });

  it('cellsTouching：框選碰到的格子（不分方向）', () => {
    const { t, cell } = gen();
    const hit = cellsTouching(t, { minX: 55, minY: 51, maxX: 80, maxY: 57 });
    expect(hit).toEqual([cell(1, 1), cell(1, 2), cell(2, 1), cell(2, 2)]);
    const head = mergeCells(t, [cell(1, 1), cell(1, 2), cell(2, 1), cell(2, 2)])!;
    expect(cellsTouching(t, { minX: 55, minY: 51, maxX: 80, maxY: 57 })).toEqual([head]);
  });

  it('把手在格子右緣中點與下緣中點；tableRect 是整張表格', () => {
    const { t, cell } = gen();
    const r = cellRect(cell(2, 2));
    expect(r).toEqual({ x: 73.66, y: 55.88, w: 22.86, h: 5.08 });
    expect(cellHandles(cell(2, 2))).toEqual([
      { id: 'col', at: { x: 96.52, y: 55.88 + 2.54 } },
      { id: 'row', at: { x: 73.66 + 11.43, y: 61 - 0.04 } },
    ]);
    expect(tableRect(t)).toEqual({ x: 50.8, y: 50.8, w: 68.58, h: 15.24 });
  });

  it('tableOfCell 由格子找回表格', () => {
    const { doc, t, cell } = gen();
    expect(tableOfCell(doc.root, cell(2, 2))).toBe(t);
  });
});

describe('表格：合併區域旁的增刪列欄', () => {
  it('在合併區域下方插入列不影響合併；Select Row／Column 回傳整列整欄', () => {
    const { t, cell } = gen();
    mergeCells(t, [cell(1, 1), cell(1, 2), cell(2, 1), cell(2, 2)]);
    addRow(t, [cell(3, 1)], 'above');
    const s = summary(t);
    expect(s.heights).toHaveLength(4);
    expect(s.cells[0]!.span).toEqual([2, 2]);
    expect(s.cells[0]!.size).toEqual([45.72, 10.16]);
    // 第 1 列：合併格（代表 r1c1～r2c2）與 r1c3；被蓋住的格子不能單獨被選
    expect(rowCells(t, [cell(1, 3)])).toHaveLength(2);
    expect(columnCells(t, [cell(1, 3)])).toHaveLength(4);
  });
});
