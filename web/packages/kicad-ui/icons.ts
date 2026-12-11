// 自繪工具列圖示（24×24 SVG）。依 KICAD10_PARITY §0.1-2：語意與配色方向接近 KiCad，讓 KiCad 使用者認得，但不描摹 KiCad 的 GPL 圖示。
// 線條用 currentColor（隨深淺色主題），強調色固定。

const K = 'currentColor';
const G = '#2e9b3f'; // 導線
const B = '#1f5fbf'; // 匯流排、資訊
const R = '#d32f2f'; // 刪除、錯誤
const O = '#e08a00'; // 標籤、警示
const P = '#7b3fbf'; // 圖紙、規則區域

type Svg = string;
const line = (x1: number, y1: number, x2: number, y2: number, c = K, w = 2): Svg => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
const path = (d: string, c = K, w = 2, fill = 'none'): Svg => `<path d="${d}" fill="${fill}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const rect = (x: number, y: number, w: number, h: number, c = K, fill = 'none', sw = 2, rx = 0): Svg => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${c}" stroke-width="${sw}"/>`;
const circ = (cx: number, cy: number, r: number, c = K, fill = 'none', sw = 2): Svg => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${c}" stroke-width="${sw}"/>`;
const dot = (cx: number, cy: number, r: number, c = K): Svg => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}"/>`;
const text = (x: number, y: number, s: string, c = K, size = 9): Svg => `<text x="${x}" y="${y}" fill="${c}" font-size="${size}" font-family="sans-serif" font-weight="700" text-anchor="middle">${s}</text>`;
const dashed = (x: number, y: number, w: number, h: number, c = K): Svg => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="3 2"/>`;

const magnifier = (extra: Svg = ''): Svg => circ(10, 10, 6) + line(14.5, 14.5, 20, 20, K, 3) + extra;
const opamp = (c = K): Svg => path('M6 4 L19 12 L6 20 Z', c) + line(2, 8, 6, 8, c) + line(2, 16, 6, 16, c) + line(19, 12, 23, 12, c);
const pencil = (): Svg => path('M14 21 L22 13 L19.5 10.5 L11.5 18.5 Z', O, 1.5, '#ffd27a');
const page = (): Svg => path('M5 2 H15 L20 7 V22 H5 Z') + path('M15 2 V7 H20');
const gridDots = (): Svg => [4, 9.3, 14.6, 20].flatMap((x) => [4, 9.3, 14.6, 20].map((y) => dot(x, y, 1.3))).join('');
const curvedArrow = (cw: boolean): Svg => (cw ? path('M6 15 A7 7 0 1 1 13 19') + path('M6 9 V15 H12') : path('M18 15 A7 7 0 1 0 11 19') + path('M18 9 V15 H12'));

export const ICONS: Readonly<Record<string, Svg>> = {
  // ─── 左工具列 ───
  'common.Control.toggleGrid': gridDots(),
  'common.Control.toggleGridOverrides': gridDots() + line(3, 21, 21, 3, O, 2.5),
  'common.Control.imperialUnits': text(12, 12, 'in', K, 10) + line(3, 18, 21, 18) + line(3, 15, 3, 21) + line(21, 15, 21, 21),
  'common.Control.mils': text(12, 12, 'mil', K, 9) + line(3, 18, 21, 18) + line(3, 15, 3, 21) + line(21, 15, 21, 21),
  'common.Control.metricUnits': text(12, 12, 'mm', K, 9) + line(3, 18, 21, 18) + line(3, 15, 3, 21) + line(21, 15, 21, 21),
  'common.Control.cursorSmallCrosshairs': line(12, 6, 12, 18, B) + line(6, 12, 18, 12, B),
  'common.Control.cursorFullCrosshairs': line(12, 1, 12, 23, B) + line(1, 12, 23, 12, B),
  'common.Control.cursor45Crosshairs': line(4, 4, 20, 20, B) + line(20, 4, 4, 20, B),
  'eeschema.EditorControl.showHiddenPins': opamp() + `<line x1="19" y1="12" x2="23" y2="12" stroke="${B}" stroke-width="2" stroke-dasharray="2 1.5"/>`,
  'eeschema.EditorControl.lineModeFree': line(3, 20, 21, 4, G),
  'eeschema.EditorControl.lineModeOrthonal': path('M3 20 H12 V4 H21', G),
  'eeschema.EditorControl.lineMode45': path('M3 20 H9 L17 12 V4', G),
  'eeschema.EditorControl.annotateAutomatically': text(12, 10, 'R?', K, 9) + text(12, 21, 'R1', B, 9) + dot(21, 4, 2.5, G),
  'eeschema.EditorTool.showHierarchy': rect(2, 3, 8, 6) + rect(14, 9, 8, 5) + rect(14, 17, 8, 5) + path('M6 9 V19 H14 M6 11.5 H14'),
  'common.Control.showProperties': rect(3, 3, 18, 18, K, 'none', 2, 2) + line(7, 9, 17, 9, B) + line(7, 13, 17, 13) + line(7, 17, 13, 17),

  // ─── 右工具列 ───
  'common.Interactive.selectSetRect': dashed(3, 3, 14, 12) + path('M13 11 L13 22 L16 19 L19 23 L21 22 L18 18 L22 17 Z', K, 1.5, '#fff'),
  'common.Interactive.selectSetLasso': `<path d="M4 9 C4 3 18 2 19 8 C20 13 9 14 7 12" fill="none" stroke="${K}" stroke-width="1.5" stroke-dasharray="3 2"/>` + path('M13 11 L13 22 L16 19 L19 23 L21 22 L18 18 L22 17 Z', K, 1.5, '#fff'),
  'eeschema.EditorControl.highlightNetTool': line(2, 20, 14, 20, G, 3) + path('M12 16 L19 3 L22 5 L15 18 Z', O, 1.5, '#ffd27a'),
  'eeschema.InteractiveDrawing.placeSymbol': opamp() + text(9, 14, '+', B, 8),
  'eeschema.InteractiveDrawing.placePowerSymbol': line(12, 22, 12, 9, G) + line(5, 9, 19, 9, R, 2.5) + text(12, 6, 'V', R, 7),
  'eeschema.InteractiveDrawingLineWireBus.drawWires': path('M3 19 H11 V5 H21', G, 2.5) + dot(3, 19, 2, G) + dot(21, 5, 2, G),
  'eeschema.InteractiveDrawingLineWireBus.drawBuses': path('M3 19 H11 V5 H21', B, 4.5),
  'eeschema.InteractiveDrawing.placeBusWireEntry': line(7, 2, 7, 22, B, 4.5) + line(7, 14, 13, 8, G) + line(13, 8, 22, 8, G),
  'eeschema.InteractiveDrawing.placeNoConnect': line(2, 12, 12, 12, G) + line(9, 6, 21, 18, B, 2.5) + line(21, 6, 9, 18, B, 2.5),
  'eeschema.InteractiveDrawing.placeJunction': line(2, 12, 22, 12, G) + line(12, 12, 12, 22, G) + dot(12, 12, 4, G),
  'eeschema.InteractiveDrawing.placeLabel': text(12, 14, 'A', K, 13) + line(2, 18, 22, 18, G),
  'eeschema.InteractiveDrawing.placeClassLabel': line(5, 22, 5, 3) + path('M5 3 H19 L16 7.5 L19 12 H5', O, 2, '#ffe3b0'),
  'eeschema.InteractiveDrawing.placeGlobalLabel': path('M2 12 L7 6 H22 V18 H7 Z', R, 2) + text(14, 15.5, 'G', R, 9),
  'eeschema.InteractiveDrawing.placeHierarchicalLabel': path('M2 6 H14 L21 12 L14 18 H2 Z', O, 2) + text(10, 15.5, 'H', O, 9),
  'eeschema.InteractiveDrawing.drawRuleArea': `<rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="${P}" stroke-width="2" stroke-dasharray="4 2"/>`,
  'eeschema.InteractiveDrawing.drawSheet': rect(3, 3, 18, 18, P) + line(3, 8, 21, 8, P),
  'eeschema.InteractiveDrawing.placeSheetPin': rect(3, 3, 13, 18, P) + path('M16 9 H22 M16 15 H22', O) + path('M19 6 L22 9 L19 12', O),
  'eeschema.InteractiveDrawing.syncAllSheetsPins': rect(3, 3, 11, 18, P) + path('M17 7 A5 5 0 0 1 21 12', B) + path('M21 17 A5 5 0 0 1 17 12', B) + path('M19 5 L17 7 L19.5 8.5', B, 1.5),
  'eeschema.InteractiveDrawing.placeSchematicText': text(12, 19, 'T', K, 20),
  'eeschema.InteractiveDrawing.drawTextBox': rect(2, 4, 20, 16) + text(12, 17, 'T', K, 13),
  'eeschema.InteractiveDrawing.drawTable': rect(2, 4, 20, 16) + line(2, 9.5, 22, 9.5) + line(2, 15, 22, 15) + line(9, 4, 9, 20) + line(15, 4, 15, 20),
  'eeschema.InteractiveDrawing.drawRectangle': rect(3, 5, 18, 14),
  'eeschema.InteractiveDrawing.drawCircle': circ(12, 12, 9),
  'eeschema.InteractiveDrawing.drawArc': path('M4 19 A10 10 0 0 1 20 9'),
  'eeschema.InteractiveDrawing.drawBezier': path('M3 19 C6 3 18 21 21 5') + `<path d="M3 19 L6 5 M21 5 L18 19" stroke="${B}" stroke-width="1" fill="none"/>` + dot(6, 5, 1.8, B) + dot(18, 19, 1.8, B),
  'eeschema.InteractiveDrawingLineWireBus.drawLines': `<line x1="3" y1="20" x2="21" y2="4" stroke="${B}" stroke-width="2" stroke-dasharray="4 2"/>`,
  'eeschema.InteractiveDrawing.placeImage': rect(2, 4, 20, 16) + path('M3 19 L9 12 L13 16 L16 13 L21 19', G) + dot(16, 8, 2, O),
  'common.Interactive.deleteTool': path('M4 4 L20 20 M20 4 L4 20', R, 3),

  // ─── 上方主工具列 ───
  'common.Control.new': page() + line(10, 14, 16, 14, G) + line(13, 11, 13, 17, G),
  'common.Control.open': path('M2 6 H9 L11 8 H20 V19 H2 Z') + path('M2 19 L6 11 H23 L20 19', O),
  'common.Control.save': path('M3 3 H18 L21 6 V21 H3 Z') + rect(7, 3, 9, 6, K, 'none', 1.5) + rect(6, 13, 12, 8, K, 'none', 1.5),
  'common.Control.saveAs': path('M3 3 H18 L21 6 V21 H3 Z') + rect(7, 3, 9, 6, K, 'none', 1.5) + pencil(),
  'common.Control.openDirectory': path('M2 6 H9 L11 8 H22 V19 H2 Z') + line(12, 11, 12, 17, B) + path('M9 14 L12 17 L15 14', B),
  'common.SuiteControl.openPreferences': circ(12, 12, 4, B) + line(12, 3, 12, 6, B) + line(12, 18, 12, 21, B) + line(3, 12, 6, 12, B) + line(18, 12, 21, 12, B) + line(5.6, 5.6, 7.8, 7.8, B) + line(16.2, 16.2, 18.4, 18.4, B) + line(18.4, 5.6, 16.2, 7.8, B) + line(7.8, 16.2, 5.6, 18.4, B),
  'eeschema.EditorControl.schematicSetup': page() + circ(13, 15, 3.5, B) + line(13, 9.5, 13, 11, B) + line(13, 19, 13, 20.5, B) + line(7.5, 15, 9, 15, B) + line(17, 15, 18.5, 15, B),
  'common.Control.pageSettings': page() + line(8, 11, 17, 11, B, 1.5) + line(8, 15, 17, 15, B, 1.5) + line(8, 19, 14, 19, B, 1.5),
  'common.Control.print': rect(6, 2, 12, 7) + rect(2, 9, 20, 9, K, 'none', 2, 2) + rect(6, 14, 12, 8, K, '#fff'),
  'common.Control.plot': page() + path('M12 10 V19 M8.5 15.5 L12 19 L15.5 15.5', B),
  'common.Interactive.paste': rect(4, 4, 16, 18, K, 'none', 2, 2) + rect(8, 2, 8, 4, K, '#fff', 1.5) + line(8, 11, 16, 11, B, 1.5) + line(8, 15, 16, 15, B, 1.5),
  'common.Interactive.undo': path('M4 9 H15 A6 6 0 0 1 15 21 H9') + path('M8 5 L4 9 L8 13'),
  'common.Interactive.redo': path('M20 9 H9 A6 6 0 0 0 9 21 H15') + path('M16 5 L20 9 L16 13'),
  'common.Interactive.find': magnifier(),
  'common.Interactive.findAndReplace': magnifier() + text(19, 23, 'B', B, 8) + text(10, 12.5, 'A', K, 7),
  'common.Control.zoomRedraw': path('M19 8 A8 8 0 1 0 20 14') + path('M20 3 V8 H15'),
  'common.Control.zoomInCenter': magnifier(line(7, 10, 13, 10) + line(10, 7, 10, 13)),
  'common.Control.zoomOutCenter': magnifier(line(7, 10, 13, 10)),
  'common.Control.zoomFitScreen': magnifier(path('M6 8 V6 H8 M12 6 H14 V8 M14 12 V14 H12 M8 14 H6 V12', B, 1.5)),
  'common.Control.zoomFitObjects': magnifier(rect(7.5, 7.5, 5, 5, B, 'none', 1.5)),
  'common.Control.zoomTool': magnifier(`<rect x="6.5" y="6.5" width="7" height="7" fill="none" stroke="${B}" stroke-width="1.2" stroke-dasharray="2 1"/>`),
  'eeschema.NavigateTool.back': path('M20 12 H5 M11 5 L4 12 L11 19', B, 3),
  'eeschema.NavigateTool.up': path('M12 20 V5 M5 11 L12 4 L19 11', B, 3),
  'eeschema.NavigateTool.forward': path('M4 12 H19 M13 5 L20 12 L13 19', B, 3),
  'eeschema.InteractiveEdit.rotateCCW': curvedArrow(false),
  'eeschema.InteractiveEdit.rotateCW': curvedArrow(true),
  'eeschema.InteractiveEdit.mirrorV': path('M4 10 L12 3 L20 10 Z', K, 1.5, '#cfd8e6') + `<line x1="2" y1="12" x2="22" y2="12" stroke="${B}" stroke-width="1.5" stroke-dasharray="3 2"/>` + path('M4 14 L12 21 L20 14 Z', K, 1.5),
  'eeschema.InteractiveEdit.mirrorH': path('M10 4 L3 12 L10 20 Z', K, 1.5, '#cfd8e6') + `<line x1="12" y1="2" x2="12" y2="22" stroke="${B}" stroke-width="1.5" stroke-dasharray="3 2"/>` + path('M14 4 L21 12 L14 20 Z', K, 1.5),
  'common.Interactive.group': dashed(2, 2, 20, 20, B) + rect(5, 5, 7, 7) + circ(15.5, 15.5, 3.5),
  'common.Interactive.ungroup': rect(2, 2, 8, 8) + circ(17, 17, 4.5) + line(13, 5, 21, 5, R, 1.5) + line(3, 15, 3, 21, R, 1.5),
  'common.Control.showSymbolEditor': opamp() + pencil(),
  'common.Control.showSymbolBrowser': opamp() + circ(18, 18, 3.5, B) + line(20.5, 20.5, 23, 23, B),
  'common.Control.showFootprintEditor': rect(3, 4, 5, 4, O, '#ffd27a', 1.5) + rect(3, 12, 5, 4, O, '#ffd27a', 1.5) + rect(12, 4, 5, 4, O, '#ffd27a', 1.5) + pencil(),
  'common.Control.show3DViewer': rect(4, 6, 16, 12, B, '#dce9ff') + path('M4 6 L12 2 L20 6 M12 10 V18', B),
  'pcbnew.ModuleEditor.newFootprint': page() + rect(8, 12, 8, 6, O, '#ffd27a', 1.5),
  'pcbnew.PadTool.placePad': rect(4, 7, 16, 10, R, '#f7baba', 2, 2) + circ(12, 12, 2.5, K, '#fff'),
  'pcbnew.ModuleEditor.checkFootprint': circ(12, 12, 8, G) + path('M8 12 L11 15 L16 9', G, 2.2),
  'pcbnew.EditorControl.boardSetup': rect(3, 4, 18, 16, G, '#d8efd9') + circ(12, 12, 3.5, B),
  'pcbnew.InteractiveRouter.SingleTrack': path('M3 19 H11 L15 12 H21', R, 2.5) + dot(3, 19, 2, R) + dot(21, 12, 2, R),
  'pcbnew.InteractiveDrawing.via': circ(12, 12, 7, O, '#ffd27a') + circ(12, 12, 3, K, '#fff'),
  'pcbnew.ZoneFiller.zoneFillAll': rect(3, 4, 18, 16, R, '#f7baba'),
  'pcbnew.DRCTool.runDRC': rect(3, 4, 18, 16, G) + path('M8 12 L11 15 L16 9', G, 2.2),
  'eeschema.EditorControl.annotate': text(12, 10, 'R?', K, 9) + text(12, 21, 'R42', B, 8),
  'eeschema.InspectionTool.runERC': opamp() + circ(18, 17, 5, R, '#fff') + path('M15.5 17 L17.5 19 L21 15', R),
  'eeschema.EditorControl.showSimulator': rect(2, 3, 20, 18, K, 'none', 2, 2) + path('M4 12 C6 4 9 4 10 12 C11 20 14 20 15 12 C16 4 19 4 20 12', G),
  'eeschema.EditorControl.assignFootprints': opamp() + rect(15, 15, 4, 3, O, '#ffd27a', 1.2) + rect(15, 20, 4, 3, O, '#ffd27a', 1.2),
  'eeschema.EditorControl.editSymbolFields': rect(2, 3, 18, 15) + line(2, 8, 20, 8) + line(2, 13, 20, 13) + line(9, 3, 9, 18) + pencil(),
  'eeschema.EditorControl.generateBOM': rect(3, 2, 18, 20, K, 'none', 2, 2) + text(12, 10, 'BOM', B, 7) + line(7, 14, 17, 14, K, 1.5) + line(7, 18, 17, 18, K, 1.5),
  'eeschema.EditorControl.showPcbNew': rect(2, 4, 20, 16, G, '#d8efd9', 2, 2) + path('M6 9 H12 L15 12 H19 M6 15 H10', O, 1.8) + dot(6, 9, 1.8, O) + dot(19, 12, 1.8, O),

  // ─── 符號編輯器 ───
  'eeschema.SymbolLibraryControl.showElectricalTypes': rect(9, 4, 13, 16) + line(1, 9, 9, 9) + line(1, 15, 9, 15) + path('M5 6.5 L8 9 L5 11.5', B, 1.5) + path('M8 12.5 L5 15 L8 17.5', O, 1.5),
  'eeschema.SymbolLibraryControl.showHiddenPins': opamp() + `<line x1="19" y1="12" x2="23" y2="12" stroke="${B}" stroke-width="2" stroke-dasharray="2 1.5"/>`,
  'eeschema.SymbolLibraryControl.showHiddenFields': dashed(2, 5, 20, 14, B) + text(12, 16, 'Ref', K, 8),
  'common.Control.showLibraryTree': rect(2, 2, 7, 5) + path('M5 7 V19 H12 M5 12.5 H12') + rect(13, 10, 9, 5, B, 'none', 1.5) + rect(13, 17, 9, 5, B, 'none', 1.5),
  'common.InteractiveSelection.selectionTool': path('M6 3 L6 20 L10 16 L13.5 22 L16 21 L12.5 15 L18 15 Z', K, 1.5, '#fff'),
  'eeschema.SymbolDrawing.placeSymbolPin': line(2, 12, 15, 12, '#a00000', 2.5) + circ(18.5, 12, 3, '#a00000') + text(8, 9, '1', B, 7),
  'eeschema.SymbolDrawing.placeSymbolText': text(12, 19, 'T', K, 20),
  'eeschema.SymbolDrawing.drawSymbolTextBox': rect(2, 4, 20, 16) + text(12, 17, 'T', K, 13),
  'eeschema.SymbolDrawing.drawSymbolLines': path('M3 19 L9 7 L15 15 L21 5'),
  'eeschema.SymbolDrawing.drawSymbolPolygon': path('M4 19 L7 5 L17 4 L21 14 L12 20 Z', K, 2, '#ffe9b0'),
  'eeschema.SymbolDrawing.placeSymbolAnchor': circ(12, 12, 5, B) + line(12, 2, 12, 22, B, 1.5) + line(2, 12, 22, 12, B, 1.5),
  'eeschema.SymbolLibraryControl.newSymbol': opamp() + line(15, 4, 21, 4, G) + line(18, 1, 18, 7, G),
  'common.Control.saveAll': path('M6 2 H19 L22 5 V18') + path('M2 6 H15 L18 9 V22 H2 Z') + rect(5, 15, 10, 7, K, 'none', 1.5),
  'eeschema.InteractiveEdit.symbolProperties': opamp() + rect(13, 13, 10, 10, K, '#fff', 1.5) + line(15, 16, 21, 16, B, 1.5) + line(15, 20, 21, 20, B, 1.5),
  'eeschema.InteractiveEdit.pinTable': rect(2, 3, 20, 18) + line(2, 8, 22, 8) + line(2, 13, 22, 13) + line(2, 18, 22, 18, K, 1) + line(8, 3, 8, 21) + text(5, 7, '#', B, 5),
  'common.Control.showDatasheet': page() + text(12.5, 18, 'D', B, 9),
  'eeschema.InspectionTool.checkSymbol': opamp() + circ(18, 17, 5, R, '#fff') + path('M15.5 17 L17.5 19 L21 15', R),
  'eeschema.SymbolLibraryControl.toggleSyncedPinsMode': line(2, 6, 11, 6, '#a00000') + line(2, 18, 11, 18, '#a00000') + path('M15 6 H18 A3 3 0 0 1 18 12 H15 M15 12 H18 A3 3 0 0 1 18 18 H15', B, 1.5),
  'eeschema.SymbolLibraryControl.addSymbolToSchematic': opamp() + path('M14 21 H22 M19 18 L22 21 L19 24', G, 2),

  // ─── 封裝編輯器的工具列（`kicad10/toolbars/fpedit-toolbars.json`）───
  'common.Control.togglePolarCoords': path('M4 20 H20') + path('M4 20 A16 16 0 0 1 14 5', B, 1.5) + line(4, 20, 14, 5, B, 1.5) + text(16, 11, 'θ', B, 8),
  'pcbnew.EditorControl.lineModeFree': path('M4 19 L19 6', K, 2) + dot(4, 19, 2) + dot(19, 6, 2),
  'pcbnew.EditorControl.lineModeOrthonal': path('M4 19 V7 H19', K, 2) + dot(4, 19, 2) + dot(19, 7, 2),
  'pcbnew.EditorControl.lineMode45': path('M4 19 H9 L16 9 H20', K, 2) + dot(4, 19, 2) + dot(20, 9, 2),
  'pcbnew.Control.padDisplayMode': rect(3, 7, 18, 10, R, '#f7baba', 2, 2) + circ(12, 12, 2.5, K, '#fff'),
  'pcbnew.Control.graphicOutlines': rect(3, 5, 18, 14, K, 'none', 2) + path('M3 5 L21 19 M21 5 L3 19', B, 1),
  'pcbnew.Control.textOutlines': text(12, 18, 'A', K, 16) + line(3, 21, 21, 21, B, 1.5),
  'common.Control.highContrastMode': circ(12, 12, 8) + path('M12 4 A8 8 0 0 1 12 20 Z', K, 1.5, K),
  'pcbnew.Control.showLayersManager': path('M12 3 L22 8 L12 13 L2 8 Z', B, 1.5, '#dce9ff') + path('M2 12 L12 17 L22 12', B, 1.5) + path('M2 16 L12 21 L22 16', B, 1.5),
  'pcbnew.InteractiveDrawing.ruleArea': `<path d="M4 6 L14 3 L21 10 L16 20 L5 17 Z" fill="none" stroke="${P}" stroke-width="2" stroke-dasharray="3 2"/>`,
  'pcbnew.InteractiveDrawing.line': line(4, 20, 20, 4, K, 2.5) + dot(4, 20, 2, B) + dot(20, 4, 2, B),
  'pcbnew.InteractiveDrawing.arc': path('M4 20 A16 16 0 0 1 20 4', K, 2.5) + dot(4, 20, 2, B) + dot(20, 4, 2, B),
  'pcbnew.InteractiveDrawing.rectangle': rect(4, 6, 16, 12, K, 'none', 2.5),
  'pcbnew.InteractiveDrawing.circle': circ(12, 12, 8, K, 'none', 2.5),
  'pcbnew.InteractiveDrawing.graphicPolygon': path('M5 18 L4 8 L12 3 L20 9 L17 19 Z', K, 2.5),
  'pcbnew.InteractiveDrawing.bezier': path('M4 19 C4 5 20 19 20 5', K, 2.5) + dot(4, 19, 2, B) + dot(20, 5, 2, B),
  'pcbnew.InteractiveDrawing.placeReferenceImage': rect(3, 4, 18, 16, K, 'none', 2) + path('M3 17 L9 11 L13 15 L16 12 L21 17', B, 1.5) + circ(16, 8, 1.8, O),
  'pcbnew.InteractiveDrawing.text': text(12, 19, 'T', K, 20),
  'pcbnew.InteractiveDrawing.textbox': rect(3, 4, 18, 16, K, 'none', 2) + text(12, 16, 'A', K, 12),
  'pcbnew.InteractiveDrawing.drawTable': rect(3, 4, 18, 16) + line(3, 10, 21, 10, K, 1.5) + line(3, 15, 21, 15, K, 1.5) + line(10, 4, 10, 20, K, 1.5),
  'pcbnew.InteractiveDrawing.orthogonalDimension': path('M5 18 V7 M19 18 V7 M5 11 H19 M8 8 L5 11 L8 14 M16 8 L19 11 L16 14', B, 1.5),
  'pcbnew.InteractiveDrawing.alignedDimension': path('M4 20 L16 8 M10 21 L22 9 M8 11 L15 18', B, 1.5),
  'pcbnew.InteractiveDrawing.centerDimension': line(12, 3, 12, 21, B, 1.5) + line(3, 12, 21, 12, B, 1.5) + circ(12, 12, 3, B, 'none', 1.5),
  'pcbnew.InteractiveDrawing.radialDimension': circ(11, 12, 7, K, 'none', 1.5) + path('M11 12 L21 5 M17 5 H21 V9', B, 1.5),
  'pcbnew.InteractiveDrawing.leader': path('M4 20 L14 10 H21', B, 1.8) + path('M4 20 L4 15 M4 20 L9 20', B, 1.8),
  'pcbnew.InteractiveDrawing.placePoint': circ(12, 12, 6, K, 'none', 1.5) + line(12, 2, 12, 22, K, 1.5) + line(2, 12, 22, 12, K, 1.5) + dot(12, 12, 2, R),
  'pcbnew.InteractiveDrawing.setAnchor': path('M12 4 V16 M5 12 C5 18 9 21 12 21 C15 21 19 18 19 12 M3 12 H7 M17 12 H21', B, 2) + circ(12, 5, 2, B, 'none', 2),
  'common.Control.gridSetOrigin': line(4, 20, 20, 20, K, 1.5) + line(4, 20, 4, 4, K, 1.5) + dot(4, 20, 3, R) + gridDots().replace(/r="1.3"/g, 'r="0.8"'),
  'common.Interactive.measureTool': path('M3 17 L17 3 L21 7 L7 21 Z', K, 2, '#ffd27a') + path('M7 13 L9 15 M10 10 L12 12 M13 7 L15 9', K, 1.5),
  'pcbnew.ModuleEditor.createFootprint': path('M4 20 L16 8', K, 3) + path('M17 3 V9 M14 6 H20 M20 13 V17 M18 15 H22', O, 1.8) + rect(3, 4, 5, 4, O, '#ffd27a', 1.2),
  'pcbnew.InteractiveEdit.rotateCcw': curvedArrow(false),
  'pcbnew.InteractiveEdit.rotateCw': curvedArrow(true),
  'pcbnew.InteractiveEdit.mirrorVertically': path('M4 10 L12 3 L20 10 Z', K, 1.5, '#cfd8e6') + `<line x1="2" y1="12" x2="22" y2="12" stroke="${B}" stroke-width="1.5" stroke-dasharray="3 2"/>` + path('M4 14 L12 21 L20 14 Z', K, 1.5),
  'pcbnew.InteractiveEdit.mirrorHoriontally': path('M10 4 L3 12 L10 20 Z', K, 1.5, '#cfd8e6') + `<line x1="12" y1="2" x2="12" y2="22" stroke="${B}" stroke-width="1.5" stroke-dasharray="3 2"/>` + path('M14 4 L21 12 L14 20 Z', K, 1.5),
  'pcbnew.ModuleEditor.footprintProperties': page() + rect(8, 12, 8, 5, O, '#ffd27a', 1.5) + dot(12, 14.5, 1.2, K),
  'pcbnew.ModuleEditor.padTable': rect(3, 4, 18, 16) + line(3, 9, 21, 9, K, 1.5) + line(3, 14, 21, 14, K, 1.5) + rect(5, 5.5, 4, 2, R, '#f7baba', 1) + rect(5, 10.5, 4, 2, R, '#f7baba', 1) + rect(5, 15.5, 4, 2, R, '#f7baba', 1),
  'pcbnew.PadTool.defaultPadProperties': rect(3, 7, 14, 9, R, '#f7baba', 2, 2) + circ(10, 11.5, 2, K, '#fff', 1.5) + circ(18, 18, 3.5, B, '#fff', 1.5),
  // ─── Footprint Wizard 視窗（14-E） ───
  'pcbnew.FootprintWizard.resetWizardPrms': path('M5 8 A8 8 0 1 1 4 14') + path('M4 3 V8 H9') + dot(12, 12, 2, O),
  'pcbnew.FootprintWizard.previousPage': rect(9, 3, 12, 16, K, 'none', 1.8, 1) + path('M12 8 H18 M12 11 H18 M12 14 H16', K, 1.2) + path('M8 12 H1 M4 9 L1 12 L4 15', R, 2),
  'pcbnew.FootprintWizard.nextPage': rect(3, 3, 12, 16, K, 'none', 1.8, 1) + path('M6 8 H12 M6 11 H12 M6 14 H10', K, 1.2) + path('M16 12 H23 M20 9 L23 12 L20 15', R, 2),
  'pcbnew.FootprintWizard.exportFootprint': page() + rect(8, 13, 8, 5, O, '#ffd27a', 1.5) + path('M12 11 V3 M9 6 L12 3 L15 6', R, 2),
  'pcbnew.ModuleEditor.loadFootprintFromBoard': rect(8, 3, 14, 11, G, '#d8efd9', 2, 2) + path('M2 16 H14 M10 12 L14 16 L10 20', B, 2) + rect(3, 6, 4, 3, O, '#ffd27a', 1.2),
  'pcbnew.ModuleEditor.saveFootprintToBoard': rect(8, 3, 14, 11, G, '#d8efd9', 2, 2) + path('M14 18 H2 M6 14 L2 18 L6 22', B, 2) + rect(11, 6, 4, 3, O, '#ffd27a', 1.2),

  // ─── PCB 編輯器（15-B：kicad10/toolbars/pcbnew-toolbars.json 裡還沒有圖示的工具） ───
  'pcbnew.EditorControl.lock': rect(5, 11, 14, 10, K, '#cfd8e6', 2, 2) + path('M8 11 V7 A4 4 0 0 1 16 7 V11', K, 2),
  'pcbnew.EditorControl.unlock': rect(5, 11, 14, 10, K, 'none', 2, 2) + path('M8 11 V7 A4 4 0 0 1 16 7 V5', K, 2),
  'common.Control.showFootprintBrowser': rect(3, 4, 5, 4, O, '#ffd27a', 1.5) + rect(3, 12, 5, 4, O, '#ffd27a', 1.5) + circ(16, 14, 4.5, B) + line(19.5, 17.5, 22.5, 20.5, B, 2.5),
  'pcbnew.EditorControl.importNetlist': page() + text(12.5, 17, 'N', B, 9) + path('M12 23 V19', R, 1.5),
  'pcbnew.EditorControl.showEeschema': opamp(G),
  'pcbnew.EditorControl.autoTrackWidth': path('M3 17 H10 L14 9 H21', R, 3.5) + text(18, 22, 'A', B, 8),
  // 還沒設層對時是疊起來的三層（rec-pcb63 shiftv-1：藍、紅、灰）；設了之後 App 換成層對的兩個顏色
  'pcbnew.InteractiveRouter.SelectLayerPair':
    '<polygon points="12,13 21,17 12,21 3,17" fill="#c8c8c8" stroke="#a0a0a0" stroke-width="0.8"/>' +
    '<polygon points="12,8.5 21,12.5 12,16.5 3,12.5" fill="#d93a49" stroke="#9e2430" stroke-width="0.8"/>' +
    '<polygon points="12,3 21,7.5 12,12 3,7.5" fill="#3fb6ef" stroke="#1b86c4" stroke-width="0.8"/>',
  'pcbnew.Control.showRatsnest': dot(4, 18, 2.5, R) + dot(20, 6, 2.5, R) + dot(19, 19, 2.5, R) + line(4, 18, 20, 6, '#1aa0c8', 1.2) + line(20, 6, 19, 19, '#1aa0c8', 1.2),
  'pcbnew.Control.ratsnestLineMode': dot(4, 18, 2.5, R) + dot(20, 6, 2.5, R) + path('M4 18 Q6 6 20 6', '#1aa0c8', 1.2),
  'pcbnew.EditorControl.toggleNetHighlight': path('M3 18 H10 L15 9 H21', '#f2d33a', 5) + path('M3 18 H10 L15 9 H21', R, 2),
  'pcbnew.Control.zoneDisplayEnable': rect(3, 4, 18, 16, R, '#e88') + path('M3 4 L21 20', '#fff', 1),
  'pcbnew.Control.zoneDisplayDisable': `<rect x="3" y="4" width="18" height="16" fill="none" stroke="${R}" stroke-width="2" stroke-dasharray="3 2"/>`,
  'pcbnew.Control.viaDisplayMode': circ(12, 12, 7, O, 'none', 2) + circ(12, 12, 3, K, 'none', 1.5),
  'pcbnew.Control.trackDisplayMode': path('M3 16 H10 L15 8 H21', R, 1.2) + path('M3 20 H11 L16 12 H21', R, 1.2),
  'pcbnew.Control.localRatsnestTool': rect(3, 3, 6, 5, R, '#f7baba', 1.5) + rect(15, 16, 6, 5, R, '#f7baba', 1.5) + line(6, 8, 18, 16, '#1aa0c8', 1.2) + path('M14 4 L20 10', B, 2),
  'pcbnew.EditorControl.placeFootprint': rect(5, 6, 14, 12, K, 'none', 1.5, 1) + rect(2, 8, 4, 3, O, '#ffd27a', 1.2) + rect(2, 13, 4, 3, O, '#ffd27a', 1.2) + rect(18, 8, 4, 3, O, '#ffd27a', 1.2) + rect(18, 13, 4, 3, O, '#ffd27a', 1.2),
  'pcbnew.InteractiveRouter.DiffPair': path('M3 15 H10 L14 8 H21', R, 2) + path('M3 20 H12 L16 13 H21', R, 2),
  'pcbnew.LengthTuner.TuneSingleTrack': path('M2 18 H5 V8 H9 V18 H13 V8 H17 V18 H22', R, 2),
  'pcbnew.LengthTuner.TuneDiffPair': path('M2 14 H5 V6 H9 V14 H13 V6 H17 V14 H22', R, 1.6) + path('M2 19 H5 V11 H9 V19 H13 V11 H17 V19 H22', R, 1.6),
  'pcbnew.LengthTuner.TuneDiffPairSkew': path('M2 9 H22', R, 1.6) + path('M2 18 H6 V12 H10 V18 H22', R, 1.6),
  'pcbnew.InteractiveDrawing.zone': path('M4 6 L14 3 L21 10 L16 20 L5 17 Z', R, 2, '#f2a5a5'),
  'pcbnew.InteractiveDrawing.barcode': [3, 5, 8, 9, 12, 15, 16, 19, 21].map((x, i) => line(x, 4, x, 20, K, i % 3 === 0 ? 2 : 1)).join(''),
  'pcbnew.EditorControl.drillOrigin': circ(12, 12, 6, K, 'none', 1.5) + line(12, 2, 12, 22, B, 1.5) + line(2, 12, 22, 12, B, 1.5) + circ(12, 12, 2, R, '#fff', 1.5),
};

/** 沒有自繪圖示的動作：以名稱的前兩個字母產生。 */
export function fallbackIcon(label: string): Svg {
  const letters = label.replace(/[^A-Za-z0-9]/g, '').slice(0, 2) || '?';
  return rect(2, 2, 20, 20, K, 'none', 1.5, 4) + text(12, 16, letters, K, 9);
}

/** 建立 <svg> 元素（不使用 style 屬性，符合嚴格 CSP）。 */
export function iconElement(id: string, label: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '22');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[id] ?? fallbackIcon(label);
  return svg;
}
