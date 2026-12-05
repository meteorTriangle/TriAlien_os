// PCB 編輯器選單（kicad10/pcb-editor.md）的項目 → KiCad 10 動作名稱（kicad10/default.hotkeys）。
import pcbnewMenuMd from './kicad10/pcb-editor.md?raw';
import { registerMenuLabels } from './labels';
import { parseMenuMarkdown } from './menu-data';
import type { ToolbarItem } from './toolbar-data';

export const PCBNEW_MENUS = parseMenuMarkdown(pcbnewMenuMd);

export const PCBNEW_TOOLBAR: ToolbarItem[] = [
  { type: 'TOOL', name: 'common.Control.save' },
  { type: 'TOOL', name: 'pcbnew.EditorControl.boardSetup' },
  { type: 'SEPARATOR' },
  { type: 'TOOL', name: 'common.Interactive.undo' },
  { type: 'TOOL', name: 'common.Interactive.redo' },
  { type: 'SEPARATOR' },
  { type: 'TOOL', name: 'common.Control.zoomInCenter' },
  { type: 'TOOL', name: 'common.Control.zoomOutCenter' },
  { type: 'TOOL', name: 'common.Control.zoomFitScreen' },
  { type: 'SEPARATOR' },
  { type: 'TOOL', name: 'pcbnew.InteractiveRouter.SingleTrack' },
  { type: 'TOOL', name: 'pcbnew.InteractiveDrawing.via' },
  { type: 'TOOL', name: 'pcbnew.ZoneFiller.zoneFillAll' },
  { type: 'TOOL', name: 'pcbnew.DRCTool.runDRC' },
  { type: 'TOOL', name: 'common.Control.show3DViewer' },
];

export const PCBNEW_MENU_ACTIONS: Readonly<Record<string, string>> = {
  'File/New': 'common.Control.new',
  'File/Open': 'common.Control.open',
  'File/Save': 'common.Control.save',
  'File/Save As': 'common.Control.saveAs',
  'File/Revert': 'common.Control.revert',
  'File/Board Setup': 'pcbnew.EditorControl.boardSetup',
  'File/Quit': 'common.Control.quit',

  'Edit/Undo': 'common.Interactive.undo',
  'Edit/Redo': 'common.Interactive.redo',
  'Edit/Cut': 'common.Interactive.cut',
  'Edit/Copy': 'common.Interactive.copy',
  'Edit/Paste': 'common.Interactive.paste',
  'Edit/Delete': 'common.Interactive.delete',
  'Edit/Select/Select All': 'common.Interactive.selectAll',
  'Edit/Select/Unselect All': 'common.Interactive.unselectAll',
  'Edit/Find': 'common.Interactive.find',
  'Edit/Fill All Zones': 'pcbnew.ZoneFiller.zoneFillAll',
  'Edit/Unfill All Zones': 'pcbnew.ZoneFiller.zoneUnfillAll',

  'View/Panels/Properties': 'common.Control.showProperties',
  'View/Panels/Search': 'common.Interactive.search',
  'View/Panels/Appearance': 'pcbnew.Control.showLayersManager',
  'View/Panels/Net Inspector': 'pcbnew.Control.showNetInspector',
  'View/3D Viewer': 'common.Control.show3DViewer',
  'View/Zoom In': 'common.Control.zoomInCenter',
  'View/Zoom Out': 'common.Control.zoomOutCenter',
  'View/Zoom to Fit': 'common.Control.zoomFitScreen',
  'View/Zoom to All Objects': 'common.Control.zoomFitObjects',
  'View/Refresh': 'common.Control.zoomRedraw',
  'View/Contrast Mode/Inactive Layer View Mode': 'common.Control.highContrastMode',
  'View/Contrast Mode/Decrease Layer Opacity': 'pcbnew.Control.layerAlphaDec',
  'View/Contrast Mode/Increase Layer Opacity': 'pcbnew.Control.layerAlphaInc',
  'View/Flip Board View': 'pcbnew.Control.flipBoard',

  'Place/Place Footprints': 'pcbnew.EditorControl.placeFootprint',
  'Place/Place Vias': 'pcbnew.InteractiveDrawing.via',
  'Place/Draw Filled Zones': 'pcbnew.InteractiveDrawing.zone',
  'Place/Draw Rule Areas': 'pcbnew.InteractiveDrawing.ruleArea',
  'Place/Draw Lines': 'pcbnew.InteractiveDrawing.line',
  'Place/Draw Rectangles': 'pcbnew.InteractiveDrawing.rectangle',
  'Place/Draw Circles': 'pcbnew.InteractiveDrawing.circle',

  'Route/Route Single Track': 'pcbnew.InteractiveRouter.SingleTrack',
  'Route/Route Differential Pair': 'pcbnew.InteractiveRouter.DiffPair',

  'Inspect/Measure Tool': 'common.Interactive.measureTool',
  'Inspect/Design Rules Checker': 'pcbnew.DRCTool.runDRC',

  'Preferences/Preferences': 'common.SuiteControl.openPreferences',
  'Help/List Hotkeys': 'common.SuiteControl.listHotKeys',
};

registerMenuLabels(PCBNEW_MENU_ACTIONS);

export const PCBNEW_SCOPES = ['pcbnew', 'common'];

const PCBNEW_KNOWN = new Set([
  ...Object.values(PCBNEW_MENU_ACTIONS),
  'common.Interactive.cancel',
]);

export const pcbnewIncludes = (id: string): boolean => PCBNEW_KNOWN.has(id);
