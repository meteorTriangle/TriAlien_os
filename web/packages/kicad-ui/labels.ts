// 動作的顯示名稱（KiCad 英文原名）：工具列提示、尚未支援的訊息。
// 來源：各編輯器的選單對照（選單項目名稱）＋只出現在工具列的動作（名稱取自 KiCad 10.0.8 的 Preferences → Toolbars 頁）
// ＋其餘動作用 KiCad 快捷鍵清單中的名稱（kicad10/actions.tsv）。
import { actionInfo } from './hotkeys';
import { normLabel } from './menu-data';

const labels = new Map<string, string>();

/** 從「選單路徑 → 動作」對照登錄名稱（取路徑最後一段）。已有名稱的不覆蓋。 */
export function registerMenuLabels(map: Readonly<Record<string, string>>): void {
  for (const [path, id] of Object.entries(map)) if (!labels.has(id)) labels.set(id, normLabel(path.split('/').pop()!));
}

export function registerLabels(map: Readonly<Record<string, string>>): void {
  for (const [id, label] of Object.entries(map)) labels.set(id, label);
}

/** 動作名稱：登錄的名稱 → KiCad 快捷鍵清單中的名稱 → 以動作名稱最後一段產生（camelCase → 空白分隔）。 */
export function actionLabel(id: string): string {
  const l = labels.get(id) ?? actionInfo(id)?.label;
  if (l) return l;
  const last = id.split('.').pop() ?? id;
  return last.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

registerLabels({
  'common.Control.toggleGrid': 'Show Grid',
  'common.Control.toggleGridOverrides': 'Grid Overrides',
  'common.Control.imperialUnits': 'Inches',
  'common.Control.mils': 'Mils',
  'common.Control.metricUnits': 'Millimeters',
  'common.Control.cursorSmallCrosshairs': 'Small crosshairs',
  'common.Control.cursorFullCrosshairs': 'Full-Window Crosshairs',
  'common.Control.cursor45Crosshairs': '45 Degree Crosshairs',
  'common.Interactive.selectSetRect': 'Rectangle Selection',
  'common.Interactive.selectSetLasso': 'Lasso Selection',
  'common.Interactive.group': 'Group Items',
  'common.Interactive.ungroup': 'Ungroup Items',
  'common.Control.showFootprintEditor': 'Footprint Editor',
  'common.Control.zoomIn': 'Zoom In at Cursor',
  'common.Control.zoomOut': 'Zoom Out at Cursor',
  'common.Interactive.cancel': 'Cancel',
  'common.InteractiveSelection': 'Select item(s)',
  'eeschema.EditorControl.showHiddenPins': 'Show Hidden Pins',
  'eeschema.EditorControl.lineModeFree': 'Line Mode for Wires and Buses: Free Angle',
  'eeschema.EditorControl.lineModeOrthonal': 'Line Mode for Wires and Buses: 90°',
  'eeschema.EditorControl.lineMode45': 'Line Mode for Wires and Buses: 45°',
  'eeschema.EditorControl.annotateAutomatically': 'Annotate Automatically',
  'eeschema.EditorControl.highlightNetTool': 'Highlight Nets',
  'eeschema.InteractiveEdit.rotateCCW': 'Rotate Counterclockwise',
  'eeschema.InteractiveEdit.rotateCW': 'Rotate Clockwise',
  'eeschema.InteractiveEdit.mirrorH': 'Mirror Horizontally',
  'eeschema.InteractiveEdit.mirrorV': 'Mirror Vertically',
  'eeschema.InteractiveMove.drag': 'Drag',
  'eeschema.InteractiveMove.move': 'Move',
  'pcbnew.ModuleEditor.newFootprint': 'New Footprint',
  'pcbnew.PadTool.placePad': 'Add Pad',
  'pcbnew.ModuleEditor.checkFootprint': 'Footprint Checker',
  'common.Control.show3DViewer': '3D Viewer',
  'pcbnew.EditorControl.boardSetup': 'Board Setup',
  'pcbnew.InteractiveRouter.SingleTrack': 'Route Single Track',
  'pcbnew.InteractiveDrawing.via': 'Place Vias',
  'pcbnew.ZoneFiller.zoneFillAll': 'Fill All Zones',
  'pcbnew.DRCTool.runDRC': 'Design Rules Checker',
});
