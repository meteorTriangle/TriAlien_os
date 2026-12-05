// 符號編輯器選單（kicad10/symbol-editor.md）的項目 → KiCad 10 動作名稱，以及工具列（kicad10/toolbars/symbol_editor-toolbars.json）。
// 只列出能確定對應的項目；測試確認每個路徑都在選單中、每個動作都在動作清單中、選單上顯示的鍵等於動作的預設鍵。
import symbolMenuMd from './kicad10/symbol-editor.md?raw';
import symbolToolbars from './kicad10/toolbars/symbol_editor-toolbars.json?raw';
import treeLibraryMd from './kicad10/dialogs/symbol-editor/tree-library.md?raw';
import treeSymbolMd from './kicad10/dialogs/symbol-editor/tree-symbol.md?raw';
import { registerLabels, registerMenuLabels } from './labels';
import { parseMenuMarkdown } from './menu-data';
import { parseToolbars, toolbarActions } from './toolbar-data';

export const SYMEDIT_MENUS = parseMenuMarkdown(symbolMenuMd);

/** KiCad 10 符號編輯器的預設工具列（左、右、上）。 */
export const SYMEDIT_TOOLBARS = parseToolbars(symbolToolbars);

export const SYMEDIT_MENU_ACTIONS: Readonly<Record<string, string>> = {
  'File/New Library': 'common.Control.newLibrary',
  'File/Add Library': 'common.Control.addLibrary',
  'File/Save Library As': 'eeschema.SymbolLibraryControl.saveLibraryAs',
  'File/New Symbol': 'eeschema.SymbolLibraryControl.newSymbol',
  'File/Save': 'common.Control.save',
  'File/Save As': 'eeschema.SymbolLibraryControl.saveSymbolAs',
  'File/Save Copy As': 'eeschema.SymbolLibraryControl.saveSymbolCopyAs',
  'File/Save All': 'common.Control.saveAll',
  'File/Revert': 'common.Control.revert',
  'File/Import/Symbol': 'eeschema.SymbolLibraryControl.importSymbol',
  'File/Export/Symbol': 'eeschema.SymbolLibraryControl.exportSymbol',
  'File/Export/View as PNG': 'eeschema.SymbolLibraryControl.exportSymbolView',
  'File/Export/Symbol as SVG': 'eeschema.SymbolLibraryControl.exportSymbolAsSVG',
  'File/Symbol Properties': 'eeschema.InteractiveEdit.symbolProperties',
  'File/Close': 'common.Control.close',

  'Edit/Undo': 'common.Interactive.undo',
  'Edit/Redo': 'common.Interactive.redo',
  'Edit/Cut': 'common.Interactive.cut',
  'Edit/Copy': 'common.Interactive.copy',
  'Edit/Copy as Text': 'common.Interactive.copyAsText',
  'Edit/Paste': 'common.Interactive.paste',
  'Edit/Delete': 'common.Interactive.delete',
  'Edit/Duplicate': 'common.Interactive.duplicate',
  'Edit/Select All': 'common.Interactive.selectAll',
  'Edit/Unselect All': 'common.Interactive.unselectAll',
  'Edit/Find': 'common.Interactive.find',
  'Edit/Find and Replace': 'common.Interactive.findAndReplace',
  'Edit/Pin Table': 'eeschema.InteractiveEdit.pinTable',
  'Edit/Update Symbol Fields': 'eeschema.SymbolLibraryControl.updateSymbolFields',

  'View/Panels/Properties': 'common.Control.showProperties',
  'View/Panels/Library Tree': 'common.Control.showLibraryTree',
  'View/Symbol Library Browser': 'common.Control.showSymbolBrowser',
  'View/Zoom In': 'common.Control.zoomInCenter',
  'View/Zoom Out': 'common.Control.zoomOutCenter',
  'View/Zoom to Fit': 'common.Control.zoomFitScreen',
  'View/Zoom to Selection Area': 'common.Control.zoomTool',
  'View/Refresh': 'common.Control.zoomRedraw',
  'View/Show Hidden Pins': 'eeschema.SymbolLibraryControl.showHiddenPins',
  'View/Show Hidden Fields': 'eeschema.SymbolLibraryControl.showHiddenFields',
  'View/Show Pin Alternate Icons': 'eeschema.EditorControl.togglePinAltIcons',

  'Place/Draw Pins': 'eeschema.SymbolDrawing.placeSymbolPin',
  'Place/Draw Text': 'eeschema.SymbolDrawing.placeSymbolText',
  'Place/Draw Text Boxes': 'eeschema.SymbolDrawing.drawSymbolTextBox',
  'Place/Draw Rectangles': 'eeschema.InteractiveDrawing.drawRectangle',
  'Place/Draw Circles': 'eeschema.InteractiveDrawing.drawCircle',
  'Place/Draw Arcs': 'eeschema.InteractiveDrawing.drawArc',
  'Place/Draw Bezier Curve': 'eeschema.InteractiveDrawing.drawBezier',
  'Place/Draw Lines': 'eeschema.SymbolDrawing.drawSymbolLines',
  'Place/Draw Polygons': 'eeschema.SymbolDrawing.drawSymbolPolygon',

  'Inspect/Show Datasheet': 'common.Control.showDatasheet',
  'Inspect/Symbol Checker': 'eeschema.InspectionTool.checkSymbol',

  'Preferences/Configure Paths': 'common.SuiteControl.configurePaths',
  'Preferences/Manage Symbol Libraries': 'common.SuiteControl.showSymbolLibTable',
  'Preferences/Preferences': 'common.SuiteControl.openPreferences',

  'Help/Help': 'common.SuiteControl.help',
  'Help/Getting Started with KiCad': 'common.SuiteControl.gettingStarted',
  'Help/List Hotkeys': 'common.SuiteControl.listHotKeys',
  'Help/Get Involved': 'common.SuiteControl.getInvolved',
  'Help/Donate': 'common.SuiteControl.donate',
  'Help/Report Bug': 'common.SuiteControl.reportBug',
  'Help/About KiCad': 'common.SuiteControl.about',
};

registerMenuLabels(SYMEDIT_MENU_ACTIONS);
registerLabels({
  'eeschema.SymbolLibraryControl.showElectricalTypes': 'Show Pin Electrical Types',
  'common.InteractiveSelection.selectionTool': 'Select item(s)',
  'eeschema.SymbolDrawing.placeSymbolAnchor': 'Move Symbol Anchor',
  'eeschema.SymbolLibraryControl.toggleSyncedPinsMode': 'Synchronized Pins Edit Mode',
  'eeschema.SymbolLibraryControl.addSymbolToSchematic': 'Add Symbol to Schematic',
  'control.UnitSelector': 'Unit',
  'control.BodyStyleSelector': 'Body Style',
});

/** 符號編輯器的動作範圍（由內到外）：與 KiCad 相同屬於 `eeschema`。 */
/** 函式庫樹的右鍵選單（dialogs/rec-sym.sh 錄製）：符號列、函式庫列。 */
export const SYMEDIT_TREE_MENUS = { symbol: parseMenuMarkdown(treeSymbolMd), library: parseMenuMarkdown(treeLibraryMd) };

/** 右鍵選單中與主選單相同的動作（作用在目前的庫／符號）；針對右鍵那一列的項目由 App 以動態項目提供。 */
export const SYMEDIT_TREE_ACTIONS: Readonly<Record<string, string>> = {
  'Save As': 'eeschema.SymbolLibraryControl.saveSymbolAs',
  'Save Copy As': 'eeschema.SymbolLibraryControl.saveSymbolCopyAs',
  'Import Symbol': 'eeschema.SymbolLibraryControl.importSymbol',
  Export: 'eeschema.SymbolLibraryControl.exportSymbol',
  'Hide Library Tree': 'common.Control.showLibraryTree',
};

export const SYMEDIT_SCOPES = ['eeschema', 'common'];

/** 符號編輯器中可用的 `eeschema` 動作（KiCad 的符號編輯器只登錄這些工具；原理圖的 W、L、A… 等鍵在這裡沒有作用）。 */
const SYMEDIT_EESCHEMA = new Set<string>([
  ...Object.values(SYMEDIT_MENU_ACTIONS),
  ...toolbarActions([...SYMEDIT_TOOLBARS.LEFT, ...SYMEDIT_TOOLBARS.RIGHT, ...SYMEDIT_TOOLBARS.TOP_MAIN]),
  'eeschema.InteractiveEdit.rotateCCW',
  'eeschema.InteractiveEdit.rotateCW',
  'eeschema.InteractiveEdit.mirrorH',
  'eeschema.InteractiveEdit.mirrorV',
  'eeschema.InteractiveEdit.properties',
  'eeschema.InteractiveEdit.repeatDrawItem',
  'eeschema.InteractiveMove.move',
  'eeschema.InteractiveMove.drag',
]);

/** ActionManager 的 `include`：`common` 全部，`eeschema` 只有符號編輯器的動作。 */
export const symeditIncludes = (id: string): boolean => id.startsWith('common.') || SYMEDIT_EESCHEMA.has(id) || id.startsWith('eeschema.SymbolLibraryControl.') || id.startsWith('eeschema.SymbolDrawing.');
