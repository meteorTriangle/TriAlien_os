// 表格儲存格的選取、右鍵選單種類、動作、屬性面板與訊息面板（D12A-69）。
import { describe, expect, it } from 'vitest';
import { Selection } from '@webos/cmd';
import { SchematicDoc, type SList } from '@webos/eda-core';
import { demoSchematic, demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import { SchEditor, buildGraph, loadDesign, tableCells } from '@webos/sch-tools';
import { cellForHit, tableContextKind } from './model';
import { boxTableSelection, cellSelection, registerTableActions, selectedTable, shiftClickCell, type TableHost } from './table-ui';
import { dialogKind } from './dialogs';
import { demoDocument } from './demo';
import { messageFields, type MessageContext } from './msg-panel';
import { propTitle, selectionProps, type PropContext } from './props';

/** 3 欄 × 3 列的表格：左上 (50.8, 50.8)、欄寬 22.86、列高 5.08，儲存格內容 r<列>c<欄>。 */
function tableOn(doc: SchematicDoc): { ed: SchEditor; t: SList; cell: (r: number, c: number) => SList } {
  const ed = new SchEditor(doc);
  const t = ed.addTable({ x: 50.8, y: 50.8 }, [22.86, 22.86, 22.86], [5.08, 5.08, 5.08]);
  tableCells(t).forEach((c, i) => (c.items[1] = `r${Math.floor(i / 3) + 1}c${(i % 3) + 1}`));
  return { ed, t, cell: (r, c) => tableCells(t)[(r - 1) * 3 + (c - 1)]! };
}

function setup(): { doc: SchematicDoc; ed: SchEditor; t: SList; cell: (r: number, c: number) => SList } {
  const doc = SchematicDoc.parse(demoSchematic(demoSymbolLib()).serialize());
  return { doc, ...tableOn(doc) };
}

describe('table cell selection', () => {
  it('cellSelection needs cells of one table; selectedTable also takes a whole table', () => {
    const { doc, t, cell } = setup();
    expect(cellSelection(doc.root, [cell(1, 1), cell(2, 2)])?.table).toBe(t);
    expect(cellSelection(doc.root, [])).toBeUndefined();
    expect(cellSelection(doc.root, [cell(1, 1), t])).toBeUndefined();
    expect(selectedTable(doc.root, [t])).toBe(t);
    expect(selectedTable(doc.root, [cell(3, 3)])).toBe(t);
    expect(selectedTable(doc.root, [doc.root.children('wire')[0]!])).toBeUndefined();
  });

  it('a click on a table selects the cell under the cursor (a miss keeps the table)', () => {
    const { doc, t, cell } = setup();
    expect(cellForHit(t, { x: 51, y: 51 })).toBe(cell(1, 1));
    expect(cellForHit(t, { x: 51 + 22.86 * 2, y: 51 + 5.08 * 2 })).toBe(cell(3, 3));
    expect(cellForHit(t, { x: 0, y: 0 })).toBe(t);
    const wire = doc.root.children('wire')[0]!;
    expect(cellForHit(wire, { x: 0, y: 0 })).toBe(wire);
    expect(cellForHit(undefined, { x: 0, y: 0 })).toBeUndefined();
  });

  it('box select: whole table when fully enclosed, otherwise the touched cells', () => {
    const { doc, t, cell } = setup();
    const all = () => true;
    expect(boxTableSelection(doc.root, { minX: 40, minY: 40, maxX: 130, maxY: 80 }, all)).toEqual([t]);
    expect(boxTableSelection(doc.root, { minX: 40, minY: 40, maxX: 60, maxY: 54 }, all)).toEqual([cell(1, 1)]);
    expect(boxTableSelection(doc.root, { minX: 0, minY: 0, maxX: 10, maxY: 10 }, all)).toEqual([]);
    expect(boxTableSelection(doc.root, { minX: 40, minY: 40, maxX: 130, maxY: 80 }, (n) => n !== t)).toEqual([]);
  });

  it('Shift+click extends to the bounding rectangle in the same table, otherwise selects one cell', () => {
    const { doc, cell } = setup();
    expect(shiftClickCell(doc.root, [cell(1, 1)], cell(2, 2)).map((c) => c.argText(0))).toEqual(['r1c1', 'r1c2', 'r2c1', 'r2c2']);
    expect(shiftClickCell(doc.root, [], cell(2, 2))).toEqual([cell(2, 2)]);
    expect(shiftClickCell(doc.root, [doc.root.children('wire')[0]!], cell(2, 2))).toEqual([cell(2, 2)]);
  });

  it('right-click menu kind: one cell, merged cell, several cells', () => {
    const { t, cell } = setup();
    expect(tableContextKind([cell(1, 1)])).toBe('table-cell');
    expect(tableContextKind([cell(1, 1), cell(1, 2)])).toBe('table-cells');
    expect(tableContextKind([t])).toBeNull();
    expect(tableContextKind([])).toBeNull();
    cell(1, 1).set('span', [2, 1], ['size']);
    expect(tableContextKind([cell(1, 1)])).toBe('table-merged-cell');
  });

  it('only a single cell has a Properties dialog (Table Cell Properties)', () => {
    const { t, cell } = setup();
    expect(dialogKind([cell(2, 2)])).toBe('table-cell');
    expect(dialogKind([cell(2, 2), cell(2, 3)])).toBeNull();
    expect(dialogKind([t])).toBe('table');
  });
});

describe('table actions', () => {
  function host() {
    const s = setup();
    const sel = new Selection<SList>();
    const log: string[] = [];
    const actions = new Map<string, () => void>();
    const enabledFns = new Map<string, (() => boolean) | undefined>();
    const h: TableHost = {
      ed: () => s.ed,
      selection: sel,
      changed: () => log.push('changed'),
      message: (t, err) => log.push(`${err ? 'E:' : ''}${t}`),
      editTable: (t) => log.push(`edit:${tableCells(t).length}`),
      saveCsv: async (text) => void log.push(`csv:${text}`),
      shownText: (t) => t,
    };
    registerTableActions((id, run, enabled) => (actions.set(id, run), enabledFns.set(id, enabled)), h);
    const enabled = (id: string): boolean => enabledFns.get(id)?.() ?? true;
    return { actions, enabled, sel, log, ...s };
  }
  const texts = (items: SList[]): string[] => items.map((c) => c.argText(0) ?? '').sort();

  it('Select Row(s) / Column(s) / Table', () => {
    const x = host();
    x.sel.replace([x.cell(2, 2)]);
    x.actions.get('common.InteractiveSelection.Rows')!();
    expect(texts(x.sel.items())).toEqual(['r2c1', 'r2c2', 'r2c3']);
    x.sel.replace([x.cell(2, 2)]);
    x.actions.get('common.InteractiveSelection.SelectColumns')!();
    expect(texts(x.sel.items())).toEqual(['r1c2', 'r2c2', 'r3c2']);
    x.actions.get('common.InteractiveSelection.SelectTable')!();
    expect(x.sel.items()).toEqual([x.t]);
  });

  it('add/delete rows and columns are undoable', () => {
    const x = host();
    const rows = () => x.t.child('row_heights')!.items.length - 1;
    x.sel.replace([x.cell(1, 1)]);
    x.actions.get('common.TableEditor.addRowBelow')!();
    expect(rows()).toBe(4);
    x.ed.undo();
    expect(rows()).toBe(3);
    x.sel.replace([x.cell(1, 1)]);
    x.actions.get('common.TableEditor.addColAfter')!();
    expect(x.t.num('column_count', 0)).toBe(4);
    x.sel.replace([tableCells(x.t)[0]!]);
    x.actions.get('common.TableEditor.deleteColumns')!();
    expect(x.t.num('column_count', 0)).toBe(3);
  });

  it('refuses to delete every row or column (deleting the table is Delete on the table)', () => {
    const x = host();
    x.sel.replace(tableCells(x.t));
    x.actions.get('common.TableEditor.deleteRows')!();
    x.actions.get('common.TableEditor.deleteColumns')!();
    expect(x.log.filter((l) => l.startsWith('E:'))).toHaveLength(2);
    expect(tableCells(x.t)).toHaveLength(9);
  });

  it('Merge Cells needs two or more cells; Unmerge only one merged cell', () => {
    const x = host();
    x.sel.replace([x.cell(1, 1)]);
    expect(x.enabled('common.TableEditor.mergeCells')).toBe(false);
    expect(x.enabled('common.TableEditor.unmergeCell')).toBe(false);
    x.sel.replace([x.cell(1, 1), x.cell(1, 2)]);
    expect(x.enabled('common.TableEditor.mergeCells')).toBe(true);
    x.actions.get('common.TableEditor.mergeCells')!();
    expect(x.cell(1, 1).child('span')!.argNum(0)).toBe(2);
    expect(x.sel.items()).toEqual([x.cell(1, 1)]); // 合併後只剩合併出來的那一格被選取
    x.sel.replace([x.cell(1, 1)]);
    expect(x.enabled('common.TableEditor.unmergeCell')).toBe(true);
    x.actions.get('common.TableEditor.unmergeCell')!();
    expect(x.cell(1, 1).child('span')!.argNum(0)).toBe(1);
  });

  it('Edit Table and Export CSV work from a cell or the table', () => {
    const x = host();
    expect(x.enabled('pcbnew.TableEditor.editTable')).toBe(false);
    x.sel.replace([x.cell(1, 1)]);
    expect(x.enabled('pcbnew.TableEditor.editTable')).toBe(true);
    x.actions.get('pcbnew.TableEditor.editTable')!();
    x.sel.replace([x.t]);
    x.actions.get('common.TableEditor.exportTableCSV')!();
    expect(x.log).toContain('edit:9');
    expect(x.log.some((l) => l.startsWith('csv:') && l.includes('r1c1'))).toBe(true);
  });
});

describe('table properties panel and message panel', () => {
  const names = (groups: { name: string; rows: { name: string }[] }[]) => groups.map((g) => [g.name, g.rows.map((r) => r.name)]);
  const pctx = (s: ReturnType<typeof setup>): PropContext => ({ ed: s.ed, doc: s.doc, changed: () => undefined });

  it('a cell shows Table, Cell Properties, Margins and Text Properties', () => {
    const s = setup();
    const p = selectionProps([s.cell(1, 2)], pctx(s));
    expect(propTitle(s.cell(1, 2))).toBe('Table Cell');
    expect(p.groups.map((g) => g.name)).toEqual(['Table', 'Cell Properties', 'Margins', 'Text Properties']);
    expect(names(p.groups)[0]).toEqual(['Table', ['Column Width', 'Row Height']]);
    expect(names(p.groups)[2]).toEqual(['Margins', ['Margin Left', 'Margin Top', 'Margin Right', 'Margin Bottom']]);
  });

  it('a table shows Basic Properties and Table Properties', () => {
    const s = setup();
    const p = selectionProps([s.t], pctx(s));
    expect(propTitle(s.t)).toBe('Table');
    expect(names(p.groups)).toEqual([
      ['Basic Properties', ['Start X', 'Start Y']],
      ['Table Properties', ['External Border', 'Header Border', 'Border Width', 'Border Style', 'Border Color', 'Row Separators', 'Cell Separators', 'Separators Width', 'Separators Style', 'Separators Color']],
    ]);
  });

  it('Column Width edits the table and undoes in one step', () => {
    const s = setup();
    const p = selectionProps([s.cell(2, 2)], pctx(s));
    const row = p.groups.flatMap((g) => g.rows).find((r) => r.name === 'Column Width')!;
    expect(Number(row.value)).toBeCloseTo(22.86);
    row.set!(30);
    expect(s.t.child('column_widths')!.argNum(1)).toBeCloseTo(30);
    s.ed.undo();
    expect(s.t.child('column_widths')!.argNum(1)).toBeCloseTo(22.86);
  });

  it('message panel: cell address, text and sizes; table column count', () => {
    const design = loadDesign(demoDocument(), undefined, { projectName: 'demo' });
    const graph = buildGraph(design);
    const sheet = design.sheets[0]!;
    const s = tableOn(sheet.doc);
    const ctx: MessageContext = { sheet, projectName: 'demo', graph: () => graph, netclass: 'Default', length: (mm) => `${Math.round(mm / 0.0254)} mils` };
    expect(messageFields(s.t, ctx)).toEqual([['Table', '3 Columns']]);
    expect(messageFields(s.cell(2, 1), ctx).slice(0, 4)).toEqual([['Table Cell', 'A1'], ['Text', 'r2c1'], ['Cell Width', '900 mils'], ['Cell Height', '200 mils']]);
  });
});
