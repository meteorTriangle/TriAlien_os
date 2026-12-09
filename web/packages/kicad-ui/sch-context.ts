// 原理圖編輯器的右鍵（情境）選單：kicad10/schematic-context-*.md 是 record.sh 在 KiCad 10.0.8 中
// 對各種物件按右鍵時記錄的選單（scripts/kicad10-ui/ctxdemo.py 的小原理圖）。項目 → 動作名稱的對照只列能確定的；
// 測試確認每個路徑都在某個記錄的選單中、每個動作都在動作清單中、選單上顯示的鍵等於動作的預設鍵。
import busMd from './kicad10/schematic-context-bus.md?raw';
import directiveLabelMd from './kicad10/schematic-context-directive-label.md?raw';
import globalLabelMd from './kicad10/schematic-context-global-label.md?raw';
import groupMd from './kicad10/schematic-context-group.md?raw';
import hierarchicalLabelMd from './kicad10/schematic-context-hierarchical-label.md?raw';
import junctionMd from './kicad10/schematic-context-junction.md?raw';
import labelMd from './kicad10/schematic-context-label.md?raw';
import multiUnitSymbolMd from './kicad10/schematic-context-multi-unit-symbol.md?raw';
import noConnectMd from './kicad10/schematic-context-no-connect.md?raw';
import noneMd from './kicad10/schematic-context-none.md?raw';
import powerSymbolMd from './kicad10/schematic-context-power-symbol.md?raw';
import sheetMd from './kicad10/schematic-context-sheet.md?raw';
import symbolMd from './kicad10/schematic-context-symbol.md?raw';
import tableCellMd from './kicad10/schematic-context-table-cell.md?raw';
import tableCellsMd from './kicad10/schematic-context-table-cells.md?raw';
import tableMergedCellMd from './kicad10/schematic-context-table-merged-cell.md?raw';
import tableMd from './kicad10/schematic-context-table.md?raw';
import textMd from './kicad10/schematic-context-text.md?raw';
import wireMd from './kicad10/schematic-context-wire.md?raw';
import { registerMenuLabels } from './labels';
import { normLabel, parseMenuMarkdown, type MenuEntry } from './menu-data';

/**
 * 有記錄的物件種類。`symbol` 是只有一個單元、沒有替代外形的符號；`multi-unit-symbol` 多了
 * Symbol Unit 與 Body Style 子選單（記錄用的 74LS00 兩者都有，App 依符號刪去不適用的子選單）。
 * `none` 是沒有選取（在空白處按右鍵）。
 */
export type SchContextKind =
  | 'none'
  | 'symbol'
  | 'multi-unit-symbol'
  | 'power-symbol'
  | 'wire'
  | 'bus'
  | 'junction'
  | 'no-connect'
  | 'label'
  | 'global-label'
  | 'hierarchical-label'
  | 'directive-label'
  | 'text'
  | 'sheet'
  | 'table'
  | 'table-cell'
  | 'table-cells'
  | 'table-merged-cell'
  | 'group';

export const SCH_CONTEXT_MENUS: Readonly<Record<SchContextKind, MenuEntry[]>> = {
  none: parseMenuMarkdown(noneMd),
  symbol: parseMenuMarkdown(symbolMd),
  'multi-unit-symbol': parseMenuMarkdown(multiUnitSymbolMd),
  'power-symbol': parseMenuMarkdown(powerSymbolMd),
  wire: parseMenuMarkdown(wireMd),
  bus: parseMenuMarkdown(busMd),
  junction: parseMenuMarkdown(junctionMd),
  'no-connect': parseMenuMarkdown(noConnectMd),
  label: parseMenuMarkdown(labelMd),
  'global-label': parseMenuMarkdown(globalLabelMd),
  'hierarchical-label': parseMenuMarkdown(hierarchicalLabelMd),
  'directive-label': parseMenuMarkdown(directiveLabelMd),
  text: parseMenuMarkdown(textMd),
  sheet: parseMenuMarkdown(sheetMd),
  table: parseMenuMarkdown(tableMd),
  'table-cell': parseMenuMarkdown(tableCellMd),
  'table-cells': parseMenuMarkdown(tableCellsMd),
  'table-merged-cell': parseMenuMarkdown(tableMergedCellMd),
  // 連結到設計區塊的群組（rec-sdb1 ctx-placed）；沒有連結的群組 App 去掉 Place／Save to Linked Design Block（推定）
  group: parseMenuMarkdown(groupMd),
};

/** 子選單的內容隨狀態產生（記錄中的內容只是當時的狀態）：App 以 DynamicItem 提供。 */
export const SCH_CONTEXT_DYNAMIC = ['Symbol Unit', 'Body Style', 'Zoom', 'Grid'] as const;

export const SCH_CONTEXT_ACTIONS: Readonly<Record<string, string>> = {
  'Select/Expand Connection': 'eeschema.InteractiveSelection.SelectConnection',
  'Select Column(s)': 'common.InteractiveSelection.SelectColumns',
  'Select Row(s)': 'common.InteractiveSelection.Rows',
  'Select Table': 'common.InteractiveSelection.SelectTable',
  'Align/Align to Left': 'eeschema.Align.alignLeft',
  'Align/Align to Horizontal Center': 'eeschema.Align.alignCenterX',
  'Align/Align to Right': 'eeschema.Align.alignRight',
  'Align/Align to Top': 'eeschema.Align.alignTop',
  'Align/Align to Vertical Center': 'eeschema.Align.alignCenterY',
  'Align/Align to Bottom': 'eeschema.Align.alignBottom',
  'Add Row Above': 'common.TableEditor.addRowAbove',
  'Add Row Below': 'common.TableEditor.addRowBelow',
  'Add Column Before': 'common.TableEditor.addColBefore',
  'Add Column After': 'common.TableEditor.addColAfter',
  'Delete Row(s)': 'common.TableEditor.deleteRows',
  'Delete Column(s)': 'common.TableEditor.deleteColumns',
  'Merge Cells': 'common.TableEditor.mergeCells',
  'Unmerge Cells': 'common.TableEditor.unmergeCell',
  'Edit Table': 'pcbnew.TableEditor.editTable',
  'Export Table to CSV': 'common.TableEditor.exportTableCSV',
  'Enter Group': 'common.Interactive.groupEnter',
  'Place Linked Design Block': 'eeschema.InteractiveDrawing.placeLinkedDesignBlock',
  'Save to Linked Design Block': 'eeschema.InteractiveDrawing.saveToLinkedDesignBlock',
  'Grouping/Group Items': 'common.Interactive.group',
  'Grouping/Ungroup Items': 'common.Interactive.ungroup',
  'Grouping/Add Items': 'common.Interactive.addToGroup',
  'Grouping/Remove Items': 'common.Interactive.removeFromGroup',
  'Select on PCB': 'eeschema.EditorControl.selectOnPCB',
  'Enter Sheet': 'eeschema.NavigateTool.enterSheet',
  'Leave Sheet': 'eeschema.NavigateTool.leaveSheet',
  Move: 'eeschema.InteractiveMove.move',
  Drag: 'eeschema.InteractiveMove.drag',
  'Align Items to Grid': 'eeschema.AlignToGrid',
  'Transform Selection/Rotate Counterclockwise': 'eeschema.InteractiveEdit.rotateCCW',
  'Transform Selection/Rotate Clockwise': 'eeschema.InteractiveEdit.rotateCW',
  'Transform Selection/Mirror Vertically': 'eeschema.InteractiveEdit.mirrorV',
  'Transform Selection/Mirror Horizontally': 'eeschema.InteractiveEdit.mirrorH',
  'Attributes/Exclude from Simulation': 'eeschema.EditorControl.setExcludeFromSimulation',
  'Attributes/Exclude from Bill of Materials': 'eeschema.EditorControl.setExcludeFromBOM',
  'Attributes/Exclude from Board': 'eeschema.EditorControl.setExcludeFromBoard',
  'Attributes/Exclude from Position Files': 'eeschema.EditorControl.setExcludeFromPosFiles',
  'Attributes/Do not Populate': 'eeschema.EditorControl.setDNP',
  Properties: 'eeschema.InteractiveEdit.properties',
  'Edit Main Fields/Edit Reference Designator': 'eeschema.InteractiveEdit.editReference',
  'Edit Main Fields/Edit Value': 'eeschema.InteractiveEdit.editValue',
  'Edit Main Fields/Edit Footprint': 'eeschema.InteractiveEdit.editFootprint',
  'Autoplace Fields': 'eeschema.InteractiveEdit.autoplaceFields',
  'Edit with Symbol Editor': 'eeschema.EditorControl.editWithSymbolEditor',
  'Change Symbol': 'eeschema.InteractiveEdit.changeSymbol',
  'Update Symbol': 'eeschema.InteractiveEdit.updateSymbol',
  'Show Datasheet': 'common.Control.showDatasheet',
  'Place Junctions': 'eeschema.InteractiveDrawing.placeJunction',
  'Place Net Labels': 'eeschema.InteractiveDrawing.placeLabel',
  'Place Directive Labels': 'eeschema.InteractiveDrawing.placeClassLabel',
  'Place Global Labels': 'eeschema.InteractiveDrawing.placeGlobalLabel',
  'Place Hierarchical Labels': 'eeschema.InteractiveDrawing.placeHierarchicalLabel',
  Break: 'eeschema.InteractiveEdit.breakWire',
  Slice: 'eeschema.InteractiveEdit.slice',
  'Assign Netclass': 'eeschema.InteractiveEdit.assignNetclass',
  'Find in Net Navigator': 'eeschema.InteractiveEdit.findNetInInspector',
  'Change To/Change to Label': 'eeschema.InteractiveEdit.toLabel',
  'Change To/Change to Directive Label': 'eeschema.InteractiveEdit.toCLabel',
  'Change To/Change to Hierarchical Label': 'eeschema.InteractiveEdit.toHLabel',
  'Change To/Change to Global Label': 'eeschema.InteractiveEdit.toGLabel',
  'Change To/Change to Text': 'eeschema.InteractiveEdit.toText',
  'Change To/Change to Text Box': 'eeschema.InteractiveEdit.toTextBox',
  'Place Pins from Sheet': 'eeschema.InteractiveDrawing.placeSheetPin',
  'Autoplace All Sheet Pins': 'eeschema.InteractiveDrawing.autoplaceAllSheetPins',
  'Sync Selected Sheet Pins': 'eeschema.InteractiveDrawing.syncSheetPins',
  'Edit Sheet Page Number': 'eeschema.EditorControl.editPageNumber',
  'Draw Wires': 'eeschema.InteractiveDrawingLineWireBus.drawWires',
  'Draw Buses': 'eeschema.InteractiveDrawingLineWireBus.drawBuses',
  Cut: 'common.Interactive.cut',
  Copy: 'common.Interactive.copy',
  'Copy as Text': 'common.Interactive.copyAsText',
  Paste: 'common.Interactive.paste',
  'Paste Special': 'common.Interactive.pasteSpecial',
  Delete: 'common.Interactive.delete',
  Duplicate: 'common.Interactive.duplicate',
  'Select All': 'common.Interactive.selectAll',
  'Unselect All': 'common.Interactive.unselectAll',
};

registerMenuLabels(SCH_CONTEXT_ACTIONS);

type Sub = Extract<MenuEntry, { type: 'menu' }>;

/** 去掉開頭、結尾與連續的分隔線。 */
export function tidySeparators(items: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of items) {
    if (e.type === 'separator' && (out.length === 0 || out[out.length - 1]!.type === 'separator')) continue;
    out.push(e);
  }
  while (out.length > 0 && out[out.length - 1]!.type === 'separator') out.pop();
  return out;
}

const same = (a: MenuEntry, b: MenuEntry): boolean => a.type !== 'separator' && a.type === b.type && normLabel(a.label) === normLabel((b as { label: string }).label);

/** 兩個選單的共同項目（順序依 `a`；子選單取交集）。 */
export function intersectMenus(a: MenuEntry[], b: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of a) {
    if (e.type === 'separator') {
      out.push(e);
      continue;
    }
    const m = b.find((x) => same(e, x));
    if (!m) continue;
    if (e.type === 'menu') {
      const items = intersectMenus(e.items, (m as Sub).items);
      if (items.some((x) => x.type !== 'separator')) out.push({ ...e, items });
    } else out.push(e);
  }
  return tidySeparators(out);
}

/** 表格的選單是儲存格專用的（不是一般物件）、群組是整組的選單，不納入「沒有記錄的物件」的共同項目。 */
const SELECTION_KINDS = (Object.keys(SCH_CONTEXT_MENUS) as SchContextKind[]).filter((k) => k !== 'none' && k !== 'group' && !k.startsWith('table'));

/** 沒有記錄的物件（圖形、匯流排入口、文字框…）：所有物件選單的共同項目。 */
export const SCH_CONTEXT_GENERIC: MenuEntry[] = SELECTION_KINDS.map((k) => SCH_CONTEXT_MENUS[k]).reduce((acc, m) => intersectMenus(acc, m));

/**
 * 選取內容的右鍵選單：沒有選取時是 `none`；一種物件用它的記錄；多種物件取共同項目；
 * `null`（沒有記錄的物件種類）用 SCH_CONTEXT_GENERIC。
 */
export function composeContextMenu(kinds: readonly (SchContextKind | null)[]): MenuEntry[] {
  const uniq = [...new Set(kinds)];
  if (uniq.length === 0) return SCH_CONTEXT_MENUS.none;
  return uniq.map((k) => (k === null ? SCH_CONTEXT_GENERIC : SCH_CONTEXT_MENUS[k])).reduce((acc, m) => intersectMenus(acc, m));
}

/** 刪去指定名稱的第一層項目（例如不適用的子選單）。 */
export function withoutEntries(items: MenuEntry[], labels: readonly string[]): MenuEntry[] {
  const drop = new Set(labels.map(normLabel));
  return tidySeparators(items.filter((e) => e.type === 'separator' || !drop.has(normLabel(e.label))));
}

/** 把第一層的子選單 `label` 換成 `sub`（沒有該子選單時不變）。 */
export function replaceSubmenu(items: MenuEntry[], label: string, sub: MenuEntry[]): MenuEntry[] {
  return items.map((e) => (e.type === 'menu' && e.label === label ? { ...e, items: sub } : e));
}

/** 符號單元的代號：1 → A、26 → Z、27 → AA（KiCad 的 sub-reference）。 */
export function unitLetter(unit: number): string {
  let s = '';
  for (let n = unit; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * Symbol Unit 子選單（KiCad 10 的格式）：每個單元一個勾選項目（已放置的加註「(already placed)」，
 * 目前的單元打勾），之後是尚未放置的單元的「Place unit X」。
 */
export function unitSubmenu(units: number, placed: ReadonlySet<number>): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (let u = 1; u <= units; u++) out.push({ type: 'item', label: `${unitLetter(u)}${placed.has(u) ? ' (already placed)' : ''}`, key: '', checkable: true });
  const todo = Array.from({ length: units }, (_, i) => i + 1).filter((u) => !placed.has(u));
  if (todo.length > 0) out.push({ type: 'separator' }, ...todo.map((u): MenuEntry => ({ type: 'item', label: `Place unit ${unitLetter(u)}`, key: '', checkable: false })));
  return out;
}

const submenuOf = (items: MenuEntry[], label: string): MenuEntry[] => (items.find((e): e is Sub => e.type === 'menu' && e.label === label)?.items ?? []);

/** Zoom 子選單的倍率（KiCad 10 預設的縮放清單，取自記錄）。 */
export const SCH_ZOOM_PRESETS: readonly number[] = submenuOf(SCH_CONTEXT_MENUS.none, 'Zoom').flatMap((e) => (e.type === 'item' && /^Zoom: ([\d.]+)$/.test(e.label) ? [Number(/^Zoom: ([\d.]+)$/.exec(e.label)![1])] : []));

/** Grid 子選單的格點（KiCad 10 原理圖預設的格點清單，取自記錄）：選單文字與 mm。 */
export const SCH_GRID_PRESETS: readonly { label: string; mm: number }[] = submenuOf(SCH_CONTEXT_MENUS.none, 'Grid').flatMap((e) => {
  const m = e.type === 'item' ? /\(([\d.]+) mm\)$/.exec(e.label) : null;
  return m && e.type === 'item' ? [{ label: e.label, mm: Number(m[1]) }] : [];
});
