// 封裝編輯器選單（kicad10/footprint-editor.md）的項目 → KiCad 10 動作名稱（kicad10/default.hotkeys）。
import fpeditMenuMd from './kicad10/footprint-editor.md?raw';
import fpeditToolbars from './kicad10/toolbars/fpedit-toolbars.json?raw';
import treeFootprintMd from './kicad10/dialogs/footprint-editor/tree-footprint.md?raw';
import treeFootprintOpenMd from './kicad10/dialogs/footprint-editor/tree-footprint-open.md?raw';
import treeLibraryMd from './kicad10/dialogs/footprint-editor/tree-library.md?raw';
import { registerMenuLabels } from './labels';
import { parseMenuMarkdown } from './menu-data';
import { parseToolbars, toolbarActions } from './toolbar-data';

export const FPEDIT_MENUS = parseMenuMarkdown(fpeditMenuMd);

/** KiCad 10 封裝編輯器的預設工具列（左、右、上；`rec-fpedit.sh` 在「Customize toolbars」勾選後取得的 JSON）。 */
export const FPEDIT_TOOLBARS = parseToolbars(fpeditToolbars);

export const FPEDIT_MENU_ACTIONS: Readonly<Record<string, string>> = {
  'File/New Library': 'common.Control.newLibrary',
  'File/Add Library': 'common.Control.addLibrary',
  'File/New Footprint': 'pcbnew.ModuleEditor.newFootprint',
  'File/Create Footprint': 'pcbnew.ModuleEditor.createFootprint',
  'File/Save': 'common.Control.save',
  'File/Save As': 'common.Control.saveAs',
  'File/Revert': 'common.Control.revert',
  'File/Import/Footprint': 'pcbnew.ModuleEditor.importFootprint',
  'File/Export/Footprint': 'pcbnew.ModuleEditor.exportFootprint',
  'File/Footprint Properties': 'pcbnew.ModuleEditor.footprintProperties',
  'File/Close': 'common.Control.close',

  'Edit/Undo': 'common.Interactive.undo',
  'Edit/Redo': 'common.Interactive.redo',
  'Edit/Cut': 'common.Interactive.cut',
  'Edit/Copy': 'common.Interactive.copy',
  'Edit/Paste': 'common.Interactive.paste',
  'Edit/Delete': 'common.Interactive.delete',
  'Edit/Duplicate': 'common.Interactive.duplicate',
  'Edit/Select/Select All': 'common.Interactive.selectAll',
  'Edit/Select/Unselect All': 'common.Interactive.unselectAll',
  'Edit/Edit Text & Graphics Properties': 'pcbnew.GlobalEdit.editTextAndGraphics',
  'Edit/Pad Table': 'pcbnew.ModuleEditor.padTable',
  'Edit/Default Pad Properties': 'pcbnew.PadTool.defaultPadProperties',
  'Edit/Renumber Pads': 'pcbnew.PadTool.enumeratePads',
  'Edit/Grid Origin': 'common.Control.editGridOrigin',

  'View/Panels/Properties': 'common.Control.showProperties',
  'View/Panels/Library Tree': 'common.Control.showLibraryTree',
  'View/Panels/Appearance': 'pcbnew.Control.showLayersManager',
  'View/Footprint Library Browser': 'common.Control.showFootprintBrowser',
  'View/3D Viewer': 'common.Control.show3DViewer',
  'View/Zoom In': 'common.Control.zoomInCenter',
  'View/Zoom Out': 'common.Control.zoomOutCenter',
  'View/Zoom to Fit': 'common.Control.zoomFitScreen',
  'View/Refresh': 'common.Control.zoomRedraw',

  'Place/Add Pad': 'pcbnew.PadTool.placePad',
  'Place/Draw Lines': 'pcbnew.InteractiveDrawing.line',
  'Place/Draw Arcs': 'pcbnew.InteractiveDrawing.arc',
  'Place/Draw Rectangles': 'pcbnew.InteractiveDrawing.rectangle',
  'Place/Draw Circles': 'pcbnew.InteractiveDrawing.circle',
  'Place/Draw Polygons': 'pcbnew.InteractiveDrawing.graphicPolygon',
  'Place/Draw Text': 'pcbnew.InteractiveDrawing.text',
  'Place/Place the Footprint Anchor': 'pcbnew.InteractiveDrawing.setAnchor',
  'Place/Grid Origin': 'common.Control.gridSetOrigin',
  'Place/Reset Grid Origin': 'common.Control.gridResetOrigin',

  'Inspect/Measure Tool': 'common.Interactive.measureTool',
  'Inspect/Footprint Checker': 'pcbnew.ModuleEditor.checkFootprint',
  'Inspect/Show Datasheet': 'common.Control.showDatasheet',

  'Tools/Cleanup Graphics': 'pcbnew.GlobalEdit.cleanupGraphics',
  'Tools/Repair Footprint': 'pcbnew.ModuleEditor.repairFootprint',

  'Preferences/Preferences': 'common.SuiteControl.openPreferences',
  'Help/List Hotkeys': 'common.SuiteControl.listHotKeys',
};

registerMenuLabels(FPEDIT_MENU_ACTIONS);

/**
 * 函式庫樹的右鍵選單（`dialogs/rec-fplib2.sh` 在 KiCad 10.0.8 錄製）：庫列、封裝列、目前開啟的封裝列（多一個 Export Current Footprint）。
 * 錄製時兩個 Pin 項目都列在封裝列；實際一次只顯示一個（庫已釘選時是 Unpin Library），由 App 依狀態決定。
 */
export const FPEDIT_TREE_MENUS = { library: parseMenuMarkdown(treeLibraryMd), footprint: parseMenuMarkdown(treeFootprintMd), current: parseMenuMarkdown(treeFootprintOpenMd) };

/** 右鍵選單中與主選單相同的動作；針對右鍵那一列的項目（Rename、Delete、Cut… 與 Pin）由 App 以動態項目提供。 */
export const FPEDIT_TREE_ACTIONS: Readonly<Record<string, string>> = {
  'New Footprint': 'pcbnew.ModuleEditor.newFootprint',
  'Create Footprint': 'pcbnew.ModuleEditor.createFootprint',
  Save: 'common.Control.save',
  'Save As': 'common.Control.saveAs',
  Revert: 'common.Control.revert',
  'Footprint Properties': 'pcbnew.ModuleEditor.footprintProperties',
  'Import Footprint': 'pcbnew.ModuleEditor.importFootprint',
  'Export Current Footprint': 'pcbnew.ModuleEditor.exportFootprint',
  'Hide Library Tree': 'common.Control.showLibraryTree',
};

export const FPEDIT_SCOPES = ['pcbnew', 'common'];

/** 只有熱鍵、不在選單與工具列的編輯動作（KiCad 預設熱鍵）。 */
const FPEDIT_HOTKEY_ONLY = [
  'common.Interactive.cancel',
  'common.Control.gridNext',
  'common.Control.gridPrev',
  'common.Control.zoomIn',
  'common.Control.zoomOut',
  'common.Control.zoomCenter',
  'common.Control.zoomFitObjects',
  'pcbnew.InteractiveMove.move',
  'pcbnew.InteractiveEdit.flip',
  'pcbnew.InteractiveEdit.moveExact',
  'pcbnew.InteractiveEdit.properties',
  'pcbnew.InteractiveEdit.duplicateIncrementPads',
  'pcbnew.InteractiveDrawing.deleteLastPoint',
  'pcbnew.InteractiveDrawing.incWidth',
  'pcbnew.InteractiveDrawing.decWidth',
  'pcbnew.InteractiveDrawing.arcPosture',
  // Pad Edit Mode（Ctrl+E）：右鍵選單裡才有（rec-fpstack 的 st-explode）
  'pcbnew.PadTool.explodePad',
  'pcbnew.PadTool.recombinePad',
];

const FPEDIT_KNOWN = new Set([
  ...Object.values(FPEDIT_MENU_ACTIONS),
  ...toolbarActions([...FPEDIT_TOOLBARS.LEFT, ...FPEDIT_TOOLBARS.RIGHT, ...FPEDIT_TOOLBARS.TOP_MAIN]),
  ...FPEDIT_HOTKEY_ONLY,
]);

export const fpeditIncludes = (id: string): boolean => FPEDIT_KNOWN.has(id);
