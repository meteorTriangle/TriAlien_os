// 封裝編輯器（Phase 14）：2D 焊盤／圖形／Courtyard 檢視與編輯、IPC-7351 封裝精靈、封裝檢查器、3D 模型管理與 @webos/model3d 預覽。
import '@webos/kicad-ui/style.css';
import './style.css';
import { FootprintDoc, SList, yesNo } from '@webos/eda-core';
import { fpMessageRows, fpSelectionProps, layerId } from './props';
import {
  FpLibraries,
  FP_EXT,
  NEW_FOOTPRINT_NAME,
  normalizeLoaded,
  newFootprint,
  stampHeader,
  BOARD_LAYERS,
  LAYER_PRESETS,
  OBJECT_ROWS,
  applyLayerPreset,
  boardPalette,
  buildScene,
  footprintChecks,
  type CheckerMarker,
  defaultAppearance,
  duplicateUuidItems,
  repairMessage,
  replaceDuplicateUuids,
  drawFootprint,
  drawEditHandles,
  editHandles,
  fitView,
  footprintSaveText,
  kicadZoom,
  matchingPreset,
  normalizeAppearance,
  readModels,
  scaleFromKicadZoom,
  screenToWorld,
  zoomAt,
  type AppearanceData,
  type FpItem,
  type Scene,
  type View,
  addPrimitives,
  canExplodePad,
  cleanupGraphics,
  clearPrimitives,
  padEditLayer,
  padShapes,
  recombinePlan,
  shapeInsertIndex,
} from '@webos/fp-editor';
import {
  ActionManager,
  BoardAppearance,
  fpEditingStore,
  graphicDefaultsStore,
  ContextMenu,
  Dock,
  FPEDIT_MENUS,
  FPEDIT_MENU_ACTIONS,
  FPEDIT_SCOPES,
  FPEDIT_TREE_ACTIONS,
  FPEDIT_TREE_MENUS,
  RadioCtrl,
  footprintDefaultsStore,
  openLibTables,
  KICAD10_HOTKEYS,
  FP_FILTER_LAYOUT,
  KiDialog,
  MenuBar,
  MessagePanel,
  PropertyGrid,
  SelectionFilter,
  TextCtrl,
  Toolbar,
  KICAD_DEFAULT_THEME,
  fileDialog,
  formGrid,
  fpeditIncludes,
  implementHotkeyDialogs,
  kdLabel,
  kicadLengthFormat,
  setLengthDigits,
  COORD_ROW,
  FP_TOOLBAR_DEFAULTS,
  effectiveToolbar,
  fpEditorPages,
  fpPrefsStores,
  fpTheme,
  overrideFor,
  pcbGridLabel,
  userLayerName,
  type FileFilter,
  type FpPrefsStores,
} from '@webos/kicad-ui';
import { defaultFpPrefs, fpOverrideKindFor, fpToolOverrideKind, readFpPrefs } from './fp-editor-prefs';
import { setUserCoords, userCoordTransform, userCoords } from '../shared/user-coords';
import { drawCrosshair } from '../shared/crosshair';
import { FootprintPreview3D } from './preview3d';
import { ModelLoader } from './models3d';
import { configurePaths, readUserPathVars } from '../kicad-project/libmgr';
import { FpController, type DrawTool } from './controller';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';
import { applyTextSpec, textDialog, textSpecOf } from './text-dialog';
import { footprintInfoLine, shapeDialog, type ItemDialogCtx } from './item-dialogs';
import { footprintPropertiesDialog } from './fp-props-dialog';
import { gridOriginDialog, padEnumerationDialog } from './edit-dialogs';
import { padTableDialog } from './pad-table';
import { editTextAndGraphicsDialog } from './global-edit';
import { padDialog } from './pad-dialog';
import { cleanupGraphicsDialog } from './cleanup-dialog';
import { closeFootprintChecker, footprintCheckerDialog } from './checker-dialog';
import { openFootprintWizard } from './fp-wizard';
import { LibraryPanel } from '../shared/libpanel';
import { cleanName, titleOf } from './fpnames';
import { confirmFpDialog, errorDialog, infoDialog, revertDialog, saveAsDialog, saveChangesDialog } from './libdialogs';

const MOD_FILTER: FileFilter = { label: 'KiCad Footprint (*.kicad_mod)', patterns: ['*.kicad_mod'] };
const MODEL_FILTERS: FileFilter[] = [
  { label: 'All supported 3D files (*.step;*.stp;*.stpz;*.wrl;*.wrz)', patterns: ['*.step', '*.stp', '*.stpz', '*.wrl', '*.wrz'] },
  { label: 'All Files (*)', patterns: ['*'] },
];

const webos = new WebOS();
const app = document.getElementById('app')!;

/** 沒有開封裝時是空殼（KiCad 標題 `[no footprint loaded]`，畫布與屬性都是空的）。 */
let doc: FootprintDoc = FootprintDoc.create({ name: '' });
let loaded = false;
/** 目前封裝在庫裡的位置；null＝還沒存進任何庫（New Footprint、精靈、匯入）。 */
let cur: { lib: string; name: string } | null = null;
/** 以檔案開啟、不在任何已登錄庫裡的封裝（WebOS 檔案關聯）：Save 直接寫回該檔。 */
let filePath = '';
let libs: FpLibraries;
let libPanel: LibraryPanel;
let pinnedLibs = new Set<string>();
let savePinned: (v: string[]) => void = () => {};
let defaultsStore: ReturnType<typeof footprintDefaultsStore>;
/** Cut／Copy 的封裝（Paste Footprint 貼到右鍵的庫）。 */
let fpClip: { lib: string; name: string; cut: boolean } | null = null;
let treeMenu: ContextMenu | null = null;
let view: View = { scale: 40, cx: 0, cy: 0 };
let dialogOpen = false;
let viewer3d: FootprintPreview3D | null = null;
/** 3D 模型載入（STEP／WRL → GLB，Worker 轉檔、使用者磁碟快取）；第一次用到時建立。 */
let modelLoader: ModelLoader | null = null;
let userPathVars: Record<string, string> = {};
let saveSettings: (v: AppearanceData) => void = () => {};
let palette = boardPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);
let appearance: AppearanceData = defaultAppearance();
let appearancePanel: BoardAppearance | null = null;
let selFilter: SelectionFilter | null = null;
let gridStep = 0.5;
let scene: Scene = { prims: [], bbox: undefined };
let fitted = false;
let controller: FpController;
let tbTop: Toolbar | null = null;

/** Preferences › Footprint Editor（D15-31）：格點清單、格點樣式、游標、座標方向、主題、工具列、使用者層數。 */
let fpStores: FpPrefsStores | null = null;
let fpPrefs = defaultFpPrefs();
/** 主題的 board 區（游標色）。 */
let themeBoard = KICAD_DEFAULT_THEME.board as Record<string, unknown>;
let rebuildAppearance: () => void = () => undefined;
let applyToolbars: () => void = () => undefined;
/** View › Grid Overrides（左側工具列的切換）。 */
let gridOverridesOn = true;
/** 格點清單（Preferences › Grids；預設是 KiCad 10.0.8 的 22 個格點）。 */
const gridList = (): number[] => fpPrefs.grids.grids;
const gridText = pcbGridLabel;
/** 縮放下拉選單的數值（KiCad 的 Zoom 單位，90 dpi）：KiCad 10.0.8 實際清單；清單最前面是 `Zoom Auto`，其次是目前的縮放。 */
const ZOOM_STEPS = [0.13, 0.22, 0.35, 0.6, 1, 1.5, 2.2, 3.5, 5, 8, 13, 20, 35, 50, 80, 130, 220, 300];

const canvas = h('canvas', { class: 'fp-canvas', tabindex: 0 });
const ctx = canvas.getContext('2d')!;
const statusMsg = h('span', { class: 'grow' }, '');
const statusCoords = h('span', { class: 'muted' }, '');
// 內部單位是 nm：面板與對話框的 mm 都顯示到 6 位（rec-pcb10 pn-dim、dim-orth-dlg 的 0.58642）
setLengthDigits({ mm: 6 });
const propGrid = new PropertyGrid({ ...kicadLengthFormat(() => 'mm', { mm: 6 }), coord: userCoords, coordRow: COORD_ROW });
// 封裝編輯器的座標以封裝錨點為原點，只跟著 X／Y 方向（Origins & Axes 只有這兩項，rec-pcb51 row3）
setUserCoords(userCoordTransform(() => ({ origin: { x: 0, y: 0 }, invertX: fpPrefs.invertX, invertY: fpPrefs.invertY })));
const cursorCanvas = h('canvas', { class: 'fp-cursor', 'aria-hidden': 'true' });
/** 游標在畫布上（離開時不畫十字線）。 */
let cursorInside = false;
const msgPanel = new MessagePanel();
const gridSel = h('select', { class: 'fp-combo fp-combo-grid', 'aria-label': 'Grid' });
const zoomSel = h('select', { class: 'fp-combo fp-combo-zoom', 'aria-label': 'Zoom' });
const layerSel = h('select', { class: 'fp-combo fp-combo-layer', 'aria-label': 'Active layer' });
const layerChip = h('span', { class: 'fp-layer-chip' });
/** 唯讀庫的提示列（KiCad 10.0.8：Editing footprint from read-only library X. · Save as editable copy · ✕）。 */
const infoBar = h('div', { class: 'fp-infobar', hidden: true });
let infoDismissed = false;
/**
 * Pad Edit Mode（D14-14，Ctrl+E）：拆開中的自訂焊盤。進出模式各是一步復原，復原／重做時依歷史上最近一步的名稱同步
 * （復原了拆開就離開模式；復原了合回就回到模式）。
 */
const EXPLODE_PAD = 'Edit pad as graphic shapes';
const RECOMBINE_PAD = 'Finish pad edit';
let padEdit: SList | null = null;
let padEditLast: SList | null = null;
// Footprint Checker 的標記：關掉對話框後仍留在畫布上，直到重跑、刪除或換封裝（錄製 ck-run）
let markers: CheckerMarker[] = [];
let markerSel: CheckerMarker | null = null;
function syncInfoBar(): void {
  if (padEdit) {
    // KiCad 10.0.8 實測（st-explode-1）：只有一行字，沒有關閉鈕
    const key = actionsRef?.keyText('pcbnew.PadTool.recombinePad') || 'Ctrl+E';
    infoBar.hidden = false;
    infoBar.replaceChildren(h('span', { class: 'fp-infobar-icon' }, '💡'), h('span', { class: 'fp-infobar-text' }, `Pad Edit Mode.  Press ${key} again to exit.`));
    return;
  }
  const lib = loaded && cur && libs?.info(cur.lib)?.writable === false ? cur.lib : null;
  infoBar.hidden = !lib || infoDismissed;
  if (!lib) return;
  const link = h('a', { href: '#', class: 'fp-infobar-link' }, 'Save as editable copy');
  link.addEventListener('click', (ev) => {
    ev.preventDefault();
    void saveFootprintAs();
  });
  const close = h('button', { type: 'button', class: 'fp-infobar-close', title: 'Close', 'aria-label': 'Close' }, '✕');
  close.addEventListener('click', () => {
    infoDismissed = true;
    infoBar.hidden = true;
  });
  infoBar.replaceChildren(h('span', { class: 'fp-infobar-icon' }, '💡'), h('span', { class: 'fp-infobar-text' }, `Editing footprint from read-only library ${lib}.`), link, close);
}

/** `N`／`Shift+N`：換到下一個／上一個格點（KiCad 的格點清單順序）。 */
function stepGrid(dir: number): void {
  const list = gridList();
  const i = list.indexOf(gridStep);
  setGrid(list[(Math.max(i, 0) + dir + list.length) % list.length]!);
}

function setGrid(mm: number): void {
  gridStep = mm;
  gridSel.value = String(mm);
  draw();
}

/** Alt+1／Alt+2：Preferences › Grids 的 Fast Grid 1／2；Alt+4 在兩者間切換。 */
let activeFast: 1 | 2 = 1;
function fastGrid(n: 1 | 2): void {
  activeFast = n;
  const mm = gridList()[n === 1 ? fpPrefs.grids.fast1 : fpPrefs.grids.fast2];
  if (mm !== undefined) setGrid(mm);
}

const gridShown = (): boolean => appearance.objects.grid !== false;

/** 目前要吸附的格點：Grid Overrides 開著時，移動中的物件或作用中的工具那一類有勾選覆寫就用覆寫的格點（Pads／Text／Graphics）。 */
function snapGrid(): number {
  if (gridOverridesOn && controller) {
    const kind = controller.moving ? fpOverrideKindFor(controller.movingHeads) : fpToolOverrideKind(controller.activeTool);
    const o = kind ? overrideFor(fpPrefs.grids, kind) : undefined;
    if (o) return o;
  }
  return gridStep;
}

/** Display Options › Snap to grid。 */
const snapOn = (): boolean => fpPrefs.snapMode === 'always' || (fpPrefs.snapMode === 'shown' && gridShown());

/** 封裝編輯器的圖層：User.N 只到 User Layer Names 的數量（預設 4），有取名的顯示名稱。 */
function fpLayers(): { id: string; name: string }[] {
  const n = fpPrefs.userLayers.count;
  return BOARD_LAYERS.filter((l) => {
    const m = /^User\.(\d+)$/.exec(l.id);
    return !m || Number(m[1]) <= n;
  }).map((l) => ({ id: l.id, name: userLayerName(fpPrefs.userLayers, l.id) ?? l.name }));
}

/** 按 OK 後套用 Preferences › Footprint Editor 的設定。 */
function applyFpPrefs(): void {
  if (!fpStores) return;
  fpPrefs = readFpPrefs(fpStores);
  const t = fpTheme(fpStores.colors.get());
  themeBoard = (t.board ?? KICAD_DEFAULT_THEME.board) as Record<string, unknown>;
  palette = boardPalette(themeBoard);
  if (!gridList().some((g) => Math.abs(g - gridStep) < 1e-9)) gridStep = gridList()[fpPrefs.grids.fast1] ?? gridList()[0]!;
  fillCombos();
  applyToolbars();
  rebuildAppearance();
  rebuildScene();
  refreshProps();
  draw();
  actionsRef?.notify();
}

/**
 * 游標十字線（Display Options › Cursor；KiCad 的封裝編輯器預設也是 Small crosshairs，rec-pcb51 fpedit）：畫在吸附後的位置。
 * Always show crosshairs 關掉時只在繪圖工具或移動中畫（推定，和 PCB 編輯器相同）。
 */
function drawCursor(): void {
  const { w, h: hh, dpr } = canvasSize();
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(hh * dpr));
  if (cursorCanvas.width !== pw || cursorCanvas.height !== ph) Object.assign(cursorCanvas, { width: pw, height: ph });
  const c = cursorCanvas.getContext('2d');
  if (!c) return;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, pw, ph);
  if (!cursorInside || !controller || (!fpPrefs.alwaysCursor && controller.activeTool === null && !controller.moving)) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const p = controller.snappedCursor();
  const flip = appearance.flip ? -1 : 1;
  const x = w / 2 + flip * (p.x - view.cx) * view.scale;
  const y = hh / 2 + (p.y - view.cy) * view.scale;
  const col = typeof themeBoard.cursor === 'string' ? themeBoard.cursor : '#ffffff';
  // 繪圖工具中不透明（和 PCB 編輯器相同，推定）
  drawCrosshair(c, fpPrefs.cursor, x, y, w, hh, col, controller.activeTool !== null);
}

function setStatus(t: string, err = false): void {
  statusMsg.textContent = t;
  statusMsg.classList.toggle('error', err);
}

function saveAppearance(): void {
  saveSettings(appearance);
}

/** 依 Appearance 面板的狀態重新建立場景（層與物件類型的眼睛、透明度、非作用層的顯示方式）。 */
function rebuildScene(): void {
  if (!loaded) {
    scene = { prims: [], bbox: undefined };
    return;
  }
  const a = appearance;
  const obj = (id: string): boolean => a.objects[id] !== false;
  // 進行中的圖形（繪圖工具的預覽）：加進一份複本的封裝再建場景，不會進到文件
  const pv = controller?.previewNodes() ?? [];
  let shapeDoc = doc;
  if (pv.length > 0) {
    shapeDoc = new FootprintDoc(doc.root.clone());
    for (const n of pv) shapeDoc.root.push(n);
  }
  const sc = buildScene(shapeDoc.shape(), {
    palette,
    layerVisible: (l) => a.layers[l] !== false && (a.inactive !== 'hide' || l === a.active),
    showPads: obj('pads'),
    showReferences: obj('references'),
    showValues: obj('values'),
    showFootprintText: obj('footprintText'),
    showGraphics: true,
  });
  const padAlpha = (a.opacity.pads ?? 100) / 100;
  const shapeAlpha = (a.opacity.shapes ?? 100) / 100;
  for (const p of sc.prims) {
    if (p.kind === 'pad') p.alpha *= padAlpha;
    else if ((p.kind === 'poly' || p.kind === 'circle') && p.fill) p.alpha *= shapeAlpha;
    // Pad Edit Mode 時作用層以外都暗下來（st-explode-1：文字與絲印變暗，焊盤編號照常）
    if ((a.inactive === 'dim' || (padEdit && p.layer !== 'padnum')) && p.layer !== a.active && p.layer !== 'hole') p.alpha *= 0.35;
  }
  scene = sc;
}

/**
 * Zoom to Fit 的外框：不含 Value 文字（它常常比封裝寬好幾倍，KiCad 實測也沒有把它整個框進來）。
 * 邊距取 0.5：KiCad 10.0.8 在五個封裝上的縮放是「剛好塞滿」的 1/1.7～1/2.7，這裡取約 1/2；
 * KiCad 的外框細節（文字外框的算法）沒有逐一重現，所以縮放值不完全相同。
 */
const FIT_MARGIN = 0.5;
function fitBox() {
  return buildScene(doc.shape(), { palette, showValues: false }).bbox;
}

/**
 * 畫在物件之上（顏色與線寬都是 KiCad 10.0.8 截圖的像素值）：
 * 框選矩形：由左向右（物件要完全在框內）外框 #ffff66，由右向左（碰到就選）外框 #6666ff，兩者都是 1 px 實線；
 * 填色把底色混入 9.3% 白再加 (0,0,30) 的藍（背景 #001023 → #172655）。
 * 單選時畫編輯點（8×8 px 白色方塊）；選到的文字或欄位從封裝原點拉一條錨點色的細線到文字錨點。
 */
/** 檢查標記：尖端在標記位置、往右下的箭頭（警告黃色、錯誤紅色；形狀與大小是推測，KiCad 的標記在 ck-run 的截圖上約 0.9 mm）。 */
const MARKER_SHAPE: readonly [number, number][] = [[0, 0], [0.22, 0.82], [0.42, 0.58], [0.72, 0.9], [0.9, 0.72], [0.58, 0.42], [0.82, 0.22]];

function drawMarkers(c: CanvasRenderingContext2D, hair: number): void {
  for (const m of markers) {
    c.beginPath();
    for (const [x, y] of MARKER_SHAPE) c.lineTo(m.at.x + x, m.at.y + y);
    c.closePath();
    c.fillStyle = m.severity === 'error' ? '#ff3c3c' : '#f2d64b';
    c.fill();
    c.strokeStyle = m === markerSel ? '#ffffff' : 'rgba(0,0,0,0.75)';
    c.lineWidth = (m === markerSel ? 2.5 : 1) * hair;
    c.stroke();
  }
}

function drawOverlay(c: CanvasRenderingContext2D, scale: number): void {
  const hair = 1 / scale;
  drawMarkers(c, hair);
  const sel = controller?.selected() ?? [];
  if (sel.length === 1 && !controller?.boxOverlay()) {
    const it = sel[0]!;
    if (it.kind === 'field' || it.kind === 'text') {
      const at = it.node.child('at');
      c.strokeStyle = palette.anchor.hex;
      c.lineWidth = hair;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(at?.argNum(0) ?? 0, at?.argNum(1) ?? 0);
      c.stroke();
    }
    drawEditHandles(c, editHandles(it), hair);
  }
  const g = controller?.guideOrigin();
  if (g) {
    // 拖曳時的導引線：通過按下那一點的水平、垂直與兩條 45° 虛線（KiCad 畫洋紅色）
    const far = 1e4;
    c.save();
    c.strokeStyle = '#ff00ff';
    c.lineWidth = hair;
    c.setLineDash([6 * hair, 4 * hair]);
    c.beginPath();
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
      c.moveTo(g.x - dx * far, g.y - dy * far);
      c.lineTo(g.x + dx * far, g.y + dy * far);
    }
    c.stroke();
    c.restore();
  }
  const b = controller?.boxOverlay();
  if (!b) return;
  const w = b.box.maxX - b.box.minX;
  const h = b.box.maxY - b.box.minY;
  c.save();
  c.globalAlpha = 0.093;
  c.fillStyle = '#ffffff';
  c.fillRect(b.box.minX, b.box.minY, w, h);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = 'rgb(0,0,30)';
  c.fillRect(b.box.minX, b.box.minY, w, h);
  c.restore();
  c.lineWidth = hair;
  c.strokeStyle = b.touch ? '#6666ff' : '#ffff66';
  c.strokeRect(b.box.minX, b.box.minY, w, h);
}

function canvasSize(): { w: number; h: number; dpr: number } {
  const r = canvas.getBoundingClientRect();
  return { w: Math.max(1, r.width), h: Math.max(1, r.height), dpr: window.devicePixelRatio || 1 };
}

function draw(): void {
  const { w, h: hh, dpr } = canvasSize();
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(hh * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  if (!fitted && w > 10) {
    view = fitView(fitBox(), w, hh, FIT_MARGIN);
    fitted = true;
  }
  drawFootprint(ctx, scene, appearance.flip ? { ...view } : view, w, hh, dpr, {
    palette,
    grid: gridShown() ? gridStep : null,
    gridStyle: { style: fpPrefs.gridStyle, thickness: fpPrefs.gridThickness },
    minGridSpacing: fpPrefs.minGridSpacing,
    gridOrigin,
    showAxes: true,
    showAnchor: appearance.objects.points !== false,
    selection: controller?.selection,
    overlay: (c, scale) => drawOverlay(c, scale),
  });
  drawCursor();
  (window as unknown as { __fpView?: unknown }).__fpView = { ...view, w, h: hh, flip: appearance.flip };
  syncZoom();
}

function syncZoom(): void {
  const z = `Zoom ${kicadZoom(view.scale).toFixed(2)}`;
  const cur = zoomSel.querySelector<HTMLOptionElement>('option[data-current]');
  if (cur) {
    cur.textContent = z;
    cur.value = '__current';
  }
  zoomSel.value = '__current';
}

function fillCombos(): void {
  gridSel.replaceChildren(...gridList().map((mm) => h('option', { value: String(mm) }, gridText(mm))));
  gridSel.value = String(gridStep);
  zoomSel.replaceChildren(h('option', { value: '__auto' }, 'Zoom Auto'), h('option', { value: '__current', 'data-current': '1' }, 'Zoom'), ...ZOOM_STEPS.map((z) => h('option', { value: String(z) }, `Zoom ${z.toFixed(2)}`)));
  fillLayers();
}

function fillLayers(): void {
  layerSel.replaceChildren(...fpLayers().map((l) => h('option', { value: l.id }, l.name)));
  layerSel.value = appearance.active;
  layerChip.style.background = palette.layers[appearance.active]?.hex ?? '#808080';
}

function applyAppearance(): void {
  rebuildScene();
  fillLayers();
  draw();
  saveAppearance();
}

function setActiveLayer(id: string): void {
  appearance.active = id;
  appearancePanel?.refresh();
  applyAppearance();
}

function libraryName(): string {
  return cur?.lib ?? '';
}

/** 屬性面板與訊息面板：沒有選取是封裝本身，選取後是該物件（欄位可直接編輯，一步復原）。 */
function refreshProps(): void {
  if (!loaded) {
    propGrid.show('No objects selected', []);
    msgPanel.set([]);
    return;
  }
  const ctx = {
    editor: controller.editor,
    doc,
    libName: libraryName(),
    changed: () => reload(false),
  };
  const sel = controller.selected();
  const { title, groups } = fpSelectionProps(sel, ctx);
  // Layer 列在值前面畫該層的顏色（與電路板編輯器相同的 KiCad 屬性格，rec-pcb10 pn-line）
  for (const g of groups) for (const r of g.rows) if (r.name === 'Layer') r.swatch = (v) => layerColor(layerId(v));
  propGrid.show(title, groups);
  msgPanel.set(fpMessageRows(sel, ctx));
}

/** 文件變了（開檔、精靈、編輯）：重建場景、屬性與訊息列；`fit` 時一併縮放到整個封裝。 */
function reload(fit: boolean): void {
  rebuildScene();
  if (fit) fitted = false;
  refreshProps();
  draw();
}

/** 復原／重做後的 Pad Edit Mode：最近一步是拆開（或下一步重做是合回）就在模式裡，反過來就不在。 */
function syncPadEdit(): void {
  const hist = controller.editor.history;
  const before = padEdit;
  if (hist.undoName === EXPLODE_PAD || hist.redoName === RECOMBINE_PAD) padEdit = padEditLast && doc.padNodes().includes(padEditLast) ? padEditLast : null;
  else if (hist.redoName === EXPLODE_PAD || hist.undoName === RECOMBINE_PAD) padEdit = null;
  if (padEdit !== before) {
    syncInfoBar();
    rebuildScene();
    draw();
  }
}

/** 單選的自訂焊盤（Edit Pad as Graphic Shapes 的對象）。 */
function selectedCustomPad(): SList | null {
  const sel = controller.selected();
  const it = sel.length === 1 ? sel[0] : undefined;
  return it && it.kind === 'pad' && canExplodePad(it.node) ? it.node : null;
}

/** Edit Pad as Graphic Shapes：圖元拆成焊盤層上的圖形，作用層換到那一層，清掉選取（st-explode-1 的屬性面板是 Footprint）。 */
function explodeSelectedPad(): void {
  const pad = selectedCustomPad();
  if (!pad) return;
  const shapes = padShapes(pad);
  const ed = controller.editor;
  padEditLast = pad;
  ed.history.begin(EXPLODE_PAD);
  ed.edit(EXPLODE_PAD, [pad], () => clearPrimitives(pad));
  const at = shapeInsertIndex(doc.root);
  shapes.forEach((s, i) => ed.insert(s, doc.root, at + i, EXPLODE_PAD));
  ed.history.commit();
  controller.unselectAll();
  setActiveLayer(padEditLayer(pad));
  reload(false);
}

/** Finish Pad Edit：和焊盤重疊的圖形合回焊盤（也在存檔前執行：st-explode-save 存出來的是合回後的樣子）。 */
function finishPadEdit(): void {
  const pad = padEdit;
  if (!pad) return;
  const { nodes, prims } = recombinePlan(doc.root, pad);
  const ed = controller.editor;
  ed.history.begin(RECOMBINE_PAD);
  ed.edit(RECOMBINE_PAD, [pad], () => addPrimitives(pad, prims));
  if (nodes.length > 0) ed.remove(nodes, doc.root, RECOMBINE_PAD);
  ed.history.commit();
  controller.unselectAll();
  reload(false);
}

/** Tools › Cleanup Graphics…：按 Update Footprint 後一步復原地刪掉／合併（D14-11）。 */
async function runCleanup(): Promise<void> {
  const o = await modal(() => cleanupGraphicsDialog(doc.root));
  if (!o || cleanupGraphics(doc.root.clone(), o).length === 0) return;
  controller.unselectAll();
  controller.editor.edit('Cleanup graphics', [doc.root], () => void cleanupGraphics(doc.root, o, true));
  reload(false);
}

/** 換文件（開檔、精靈、新建）：重建編輯器與復原歷史，標題與工具列狀態跟著歷史更新。 */
function setDoc(d: FootprintDoc): void {
  doc = d;
  controller.reset();
  padEdit = null;
  padEditLast = null;
  markers = [];
  markerSel = null;
  closeFootprintChecker();
  controller.editor.history.on(() => {
    syncPadEdit();
    updateTitle();
    actionsRef?.notify();
  });
  updateTitle();
}

function updateTitle(): void {
  const dirty = controller?.editor.history.dirty ?? false;
  const title = filePath && !cur ? `${dirty ? '*' : ''}${doc.name} [${baseName(filePath)}] — Footprint Editor` : titleOf({ loaded, dirty, name: doc.name, lib: cur?.lib, readOnly: cur ? libs?.info(cur.lib)?.writable === false : false });
  void webos.setTitle(title).catch(() => undefined);
  syncInfoBar();
  libPanel?.refresh();
}

/** 這個物件現在能不能被選到：選取篩選器勾選的類別、鎖定、圖層與物件類型的可見性。 */
function acceptsItem(it: FpItem): boolean {
  const f = selFilter?.state;
  const cat = it.kind === 'pad' ? 'pads' : it.kind === 'text' || it.kind === 'textbox' || it.kind === 'field' ? 'text' : it.kind === 'bezier' || it.kind === 'poly' || it.kind === 'line' || it.kind === 'rect' || it.kind === 'circle' || it.kind === 'arc' ? 'graphics' : 'other';
  if (f && !f.allows(cat)) return false;
  if (it.locked && f && !f.allows('locked')) return false;
  const a = appearance;
  const visible = (l: string): boolean => a.layers[l] !== false && (a.inactive !== 'hide' || l === a.active);
  if (it.kind === 'pad') return (it.pad?.layers ?? []).some((l) => l === '*.Cu' || visible(l) || (l.endsWith('.Cu') && visible(l)));
  if (it.kind === 'field') return it.node.argText(0) === 'Reference' ? a.objects.references !== false && visible(it.layer) : a.objects.values !== false && visible(it.layer);
  return visible(it.layer);
}

let actionsRef: ActionManager | undefined;

/** File › Create Footprint…：Footprint Wizard 視窗（fp-wizard.ts，D14-13）；Export 時才問要不要離開目前的封裝。 */
async function openWizard(): Promise<void> {
  dialogOpen = true;
  try {
    await openFootprintWizard({
      palette,
      exportFootprint: async (fp) => {
        if (!(await confirmLeave())) return false;
        startUnsaved(new FootprintDoc(fp));
        setStatus(`已產生封裝 ${doc.name}`);
        return true;
      },
    });
  } finally {
    dialogOpen = false;
  }
}

/** 模型路徑的變數：內建（KICAD10_3DMODEL_DIR…）＋ kicad_common.json 的自訂值 ＋ KIPRJMOD。 */
function modelVars(): Record<string, string> {
  return { ...userPathVars, ...(libs.projectDir ? { KIPRJMOD: libs.projectDir.replace(/\/+$/, '') } : {}) };
}

function loader(): ModelLoader {
  // kicad-embed:// 從目前的封裝（含未存的修改）找內嵌檔案
  return (modelLoader ??= new ModelLoader(webos.fs, modelVars, undefined, () => [doc.root]));
}

function makePreview(host: HTMLElement, onStatus: (text: string, error: boolean) => void, initialView: 'top' | 'iso'): FootprintPreview3D {
  const l = loader();
  return new FootprintPreview3D(host, { palette, load: (path) => l.load(path), onStatus, forget: () => l.forget(), initialView });
}

/** 檔案對話框選到的模型：在 3D 模型庫或專案底下時改寫成變數路徑（KiCad 的 FILENAME_RESOLVER::ShortenPath）。 */
function shortenModelPath(path: string): string {
  const vars: Record<string, string> = { KICAD10_3DMODEL_DIR: 'kicad:/3dmodels', ...modelVars() };
  for (const k of ['KIPRJMOD', ...Object.keys(vars).filter((n) => n !== 'KIPRJMOD')]) {
    const base = vars[k]?.replace(/\/+$/, '');
    if (base && path.startsWith(`${base}/`)) return `\${${k}}${path.slice(base.length)}`;
  }
  return path;
}

async function browseModel(): Promise<string | null> {
  const p = await fileDialog({ title: 'Select 3D Model', mode: 'open', fs: webos.fs, dir: libs.projectDir ?? 'kicad:/3dmodels', filters: MODEL_FILTERS, places: [...placesFor(), { label: '3D Models', path: 'kicad:/3dmodels' }] });
  return p === null ? null : shortenModelPath(p);
}

async function configureModelPaths(): Promise<boolean> {
  const changed = await configurePaths(webos.fs);
  if (changed) userPathVars = await readUserPathVars(webos.fs);
  return changed;
}

/** View › 3D Viewer（Alt+3）：目前封裝（含未存的修改）與它的 3D 模型。 */
async function open3DViewer(): Promise<void> {
  dialogOpen = true;
  const host = h('div', { class: 'fp-3d' });
  const status = h('div', { class: 'fp-3d-status' });
  try {
    const d = new KiDialog({ title: `3D Viewer — ${doc.name}`, ok: 'Close', cancel: false, className: 'fp-3d-dialog' });
    host.append(status);
    d.body.append(host);
    const showPromise = d.show();
    const refs = readModels(doc.root);
    viewer3d = makePreview(host, (text, error) => {
      status.append(h('div', { class: error ? 'error' : '' }, text));
    }, 'iso');
    viewer3d.setFootprint(doc.shape());
    viewer3d.setModels(refs);
    setStatus(refs.length ? `3D 檢視器：${refs.length} 個模型` : '3D 檢視器：這個封裝沒有 3D 模型');
    await showPromise;
  } finally {
    viewer3d?.dispose();
    viewer3d = null;
    clear(host);
    dialogOpen = false;
  }
}

// ───────────── 物件與封裝的 Properties 對話框（D14-10） ─────────────

const layerColor = (id: string): string | undefined => palette.layers[id]?.hex ?? (id.startsWith('In') ? palette.innerCopper.hex : undefined);

function itemCtx(digits = 0): ItemDialogCtx {
  const s = doc.shape();
  return { editor: controller.editor, layerColor, footprintInfo: footprintInfoLine(s.reference, s.name, undefined, digits) };
}

/** Pad Properties 右下的預覽：只有這個焊盤（位置歸零）的封裝，縮放到焊盤約佔一半寬。 */
function drawPadPreview(c: HTMLCanvasElement, pad: SList, sketch: boolean): void {
  const root = doc.root.clone();
  root.items.splice(0, root.items.length, ...root.items.filter((x) => !(x instanceof SList) || x.head === 'layer'));
  root.push(pad);
  const sc = buildScene(new FootprintDoc(root).shape(), { palette, sketchPads: sketch, showReferences: false, showValues: false });
  const dpr = window.devicePixelRatio || 1;
  const w = Number(c.dataset.w ?? (c.dataset.w = String(c.width)));
  const hh = Number(c.dataset.h ?? (c.dataset.h = String(c.height)));
  if (c.width !== Math.round(w * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(hh * dpr);
    c.style.width = `${w}px`;
    c.style.height = `${hh}px`;
  }
  const cx = c.getContext('2d');
  if (cx) drawFootprint(cx, sc, fitView(sc.bbox, w, hh, 0.63), w, hh, dpr, { palette, grid: null, showAxes: true });
}

/** E：單選時開該物件的對話框；沒有選取時開 Footprint Properties（實測 10.0.8）。 */
async function editSelection(): Promise<void> {
  const sel = controller.selected();
  if (sel.length === 1) await editItem(sel[0]!);
  else if (sel.length === 0) await editFootprintProperties();
}

/** 格點原點（KiCad 存在板子的設計設定裡，不寫進封裝檔；這裡在工作階段內保留）。 */
let gridOrigin = { x: 0, y: 0 };

function setGridOrigin(p: { x: number; y: number }): void {
  gridOrigin = { x: p.x, y: p.y };
  draw();
}

/** 游標旁的提示框（KiCad 的 STATUS_TEXT_POPUP）。 */
let popup: HTMLElement | null = null;
function showPopup(text: string, x: number, y: number): void {
  if (!popup) {
    popup = document.createElement('div');
    popup.className = 'fp-status-popup';
    document.body.append(popup);
  }
  popup.textContent = text;
  popup.style.left = `${x + 18}px`;
  popup.style.top = `${y + 18}px`;
  popup.hidden = false;
}
function hidePopup(): void {
  if (popup) popup.hidden = true;
}

/** Edit › Renumber Pads…：設定後依序點焊盤；游標旁顯示下一個編號（KiCad 的 status popup）。 */
async function renumberPads(): Promise<void> {
  const r = await modal(() => padEnumerationDialog());
  if (!r) return;
  controller.beginRenumber(r.first, r.step, r.prefix);
  setStatus(controller.renumberHint()?.replace('\n', ' — ') ?? '');
}

/** Edit › Default Pad Properties…：Add Pad 用的主焊盤（不進復原記錄，KiCad 也一樣）。 */
async function editDefaultPad(): Promise<void> {
  const master = controller.masterPad;
  await modal(() =>
    padDialog(master, {
      ...itemCtx(),
      drawPadPreview,
      title: 'Default Pad Properties for Add Pad Tool',
      commit: (write) => write(),
    }),
  );
}

/** File › Footprint Properties…（也是沒有選取時的 E）：整個封裝的欄位、屬性與覆寫值，一步復原。 */
async function editFootprintProperties(): Promise<void> {
  if (!loaded) return;
  const ok = await modal(() =>
    footprintPropertiesDialog({
      editor: controller.editor,
      doc,
      error: (msg) => errorDialog(msg),
      models3d: { preview: (host, onStatus) => makePreview(host, onStatus, 'top'), browse: browseModel, configurePaths: configureModelPaths },
    }),
  );
  if (ok) {
    reload(false);
    updateTitle();
    actionsRef?.notify();
  }
}

/** 物件的 Properties 對話框（E、雙擊）。按 OK 寫回成一步復原。 */
async function editItem(it: FpItem): Promise<void> {
  const ok = await modal(async () => {
    switch (it.kind) {
      case 'text':
      case 'field': {
        const before = textSpecOf(it.node);
        const name = it.kind === 'field' ? (it.node.argText(0) ?? '') : '';
        const hidden = (): boolean => it.node.child('hide')?.argText(0) === 'yes' || it.node.flag('hide');
        const r = await textDialog(before, itemCtx(1).footprintInfo, { layerColor, ...(name ? { field: { name, show: !hidden() } } : {}) });
        if (!r) return false;
        controller.editor.edit('Edit text', [it.node], () => {
          applyTextSpec(it.node, before, r);
          if (r.show !== undefined && r.show === hidden()) {
            if (r.show) it.node.removeChild('hide');
            else it.node.set('hide', [yesNo(true)], ['layer', 'unlocked', 'at']);
          }
        });
        return true;
      }
      case 'pad':
        return padDialog(it.node, { ...itemCtx(), drawPadPreview });
      case 'line':
      case 'rect':
      case 'circle':
      case 'arc':
      case 'poly':
      case 'bezier':
        return shapeDialog(it, itemCtx());
      default:
        return false;
    }
  });
  if (ok) {
    reload(false);
    actionsRef?.notify();
  }
}

// ───────────── 函式庫與檔案（KiCad 10.0.8 錄製：dialogs/rec-fplib*.sh） ─────────────

const modal = async <T>(fn: () => Promise<T>): Promise<T> => {
  dialogOpen = true;
  try {
    return await fn();
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
};

const isDirty = (): boolean => loaded && (controller?.editor.history.dirty ?? false);

/** 換掉文件前：有未儲存的變更就問 Save Changes?（Discard Changes／Cancel／Save）；回傳是否可以繼續。 */
async function confirmLeave(): Promise<boolean> {
  if (!isDirty()) return true;
  const choice = await modal(() => saveChangesDialog());
  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  return saveFootprint();
}

/** 載入一個封裝成為目前的文件。 */
function showFootprint(d: FootprintDoc, where: { lib: string; name: string } | null): void {
  loaded = true;
  infoDismissed = false;
  cur = where;
  setDoc(d);
  fitted = false;
  reload(true);
  libPanel?.refresh();
  if (where) libPanel?.reveal(where.lib, where.name);
  canvas.focus();
}

/** 檔案所在資料夾的上層若有 `fp-lib-table`（`.pretty` 資料夾旁）就當作專案資料夾。 */
function projectDirOf(path: string): string | undefined {
  const dir = parentOf(path);
  return dir.endsWith('.pretty') ? parentOf(dir) : dir;
}

/** 以檔案開啟：在已登錄的庫裡就當庫裡的封裝，否則存檔時直接寫回該檔。 */
async function openStartFile(path: string): Promise<void> {
  try {
    const dir = parentOf(path);
    const lib = libs.libraries().find((l) => l.path === dir);
    const d = FootprintDoc.parse(await webos.fs.readText(path));
    normalizeLoaded(d);
    if (lib) return showFootprint(d, { lib: lib.name, name: baseName(path).replace(/\.kicad_mod$/, '') });
    filePath = path;
    showFootprint(d, null);
  } catch (e) {
    setStatus(`無法開啟：${errorText(e)}`, true);
  }
}

/** 沒有封裝的狀態（標題 `[no footprint loaded]`，畫布與屬性是空的）。 */
function unloadFootprint(): void {
  loaded = false;
  cur = null;
  filePath = '';
  setDoc(FootprintDoc.create({ name: '' }));
  reload(false);
  libPanel?.refresh();
}

/** 還沒有檔案的新封裝（New Footprint、精靈、匯入）：標題一開始就有 `*` 與 `[Unsaved]`。 */
function startUnsaved(d: FootprintDoc): void {
  filePath = '';
  showFootprint(d, null);
  controller.editor.history.markUnsaved();
}

/** 開啟庫裡的封裝（雙擊、Enter）。 */
async function openFootprint(lib: string, name: string): Promise<void> {
  if (loaded && cur?.lib === lib && cur.name === name) return;
  if (!(await confirmLeave())) return;
  try {
    const l = libs.library(lib);
    if (!l) throw new Error(`Library "${lib}" cannot be opened.`);
    const d = await l.read(name);
    normalizeLoaded(d);
    filePath = '';
    showFootprint(d, { lib, name });
    setStatus(`已開啟 ${lib}:${name}`);
  } catch (e) {
    await modal(() => errorDialog(`Error loading footprint "${name}" from library "${lib}".\n${errorText(e)}`));
  }
}

/** File › New Footprint：Untitled（依 Preferences › Footprint Defaults 的欄位與預設文字項目）。
 *  KiCad 10.0.8 錄製：樹上選了庫列或封裝列時，新封裝**立刻寫進那個庫**（`Untitled`，已有就 `Untitled_1`、`Untitled_2`…），
 *  載入後標題是 `庫:名稱`、不是未儲存；沒選取時才是 `*Untitled [Unsaved]`，第一次存檔問 Save As。 */
async function newFootprintAction(): Promise<void> {
  if (!(await confirmLeave())) return;
  const lib = libPanel?.selectedNode()?.lib;
  const l = lib ? libs.library(lib) : undefined;
  if (!lib || !l) {
    startUnsaved(newFootprint(NEW_FOOTPRINT_NAME, defaultsStore.get()));
    setStatus('新封裝 Untitled（尚未儲存）');
    return;
  }
  if (!l.writable) {
    await modal(() => errorDialog(`Library '${libs.info(lib)?.path ?? lib}' is read only.`));
    return;
  }
  try {
    let name = NEW_FOOTPRINT_NAME;
    for (let i = 1; await l.has(name); i++) name = `${NEW_FOOTPRINT_NAME}_${i}`;
    const d = newFootprint(name, defaultsStore.get());
    stampHeader(d);
    await l.write(d, false);
    libs.invalidate(lib);
    await refreshLibrary(lib);
    filePath = '';
    showFootprint(d, { lib, name });
    setStatus(`已在 ${lib} 新增 ${name}`);
  } catch (e) {
    await modal(() => errorDialog(`Unable to write "${lib}:${NEW_FOOTPRINT_NAME}".\n${errorText(e)}`));
  }
}

/** 把目前的封裝寫進庫（`stampHeader` 後存檔）。回傳是否成功。 */
async function writeToLibrary(lib: string, name: string): Promise<boolean> {
  finishPadEdit();
  const l = libs.library(lib);
  const info = libs.info(lib);
  if (!l || !l.writable) {
    await modal(() => errorDialog(`Library '${info?.path ?? lib}' is read only.`));
    return false;
  }
  try {
    stampHeader(doc);
    doc.name = name;
    await l.write(doc, true);
    controller.editor.history.markSaved();
    cur = { lib, name };
    filePath = '';
    libs.invalidate(lib);
    await refreshLibrary(lib);
    updateTitle();
    setStatus(`已儲存 ${lib}:${name}`);
    return true;
  } catch (e) {
    await modal(() => errorDialog(`Unable to save footprint "${name}" to library "${lib}".\n${errorText(e)}`));
    return false;
  }
}

/** File › Save（Ctrl+S）。 */
async function saveFootprint(): Promise<boolean> {
  if (!loaded) return false;
  if (filePath && !cur) {
    finishPadEdit();
    try {
      stampHeader(doc);
      await webos.fs.write(filePath, footprintSaveText(doc), true);
      controller.editor.history.markSaved();
      updateTitle();
      setStatus(`已儲存 ${baseName(filePath)}`);
      return true;
    } catch (e) {
      await modal(() => errorDialog(`Unable to save "${filePath}".\n${errorText(e)}`));
      return false;
    }
  }
  if (!cur) return saveFootprintAs();
  return writeToLibrary(cur.lib, cur.name);
}

/** File › Save As（Ctrl+Shift+S）：名稱＋要存進的庫。 */
async function saveFootprintAs(): Promise<boolean> {
  if (!loaded) return false;
  const r = await modal(() =>
    saveAsDialog({
      name: cur?.name ?? doc.name,
      libs: () => libs.libraries().map((l) => ({ name: l.name, descr: l.descr })),
      newLibrary: () => newLibrary(),
      clean: cleanName,
    }),
  );
  if (!r) return false;
  const l = libs.library(r.lib);
  if (l && (await l.has(r.name)) && !(cur?.lib === r.lib && cur.name === r.name)) {
    if (!(await modal(() => confirmFpDialog(`Footprint ${r.name} already exists in ${r.lib}.`, 'Overwrite')))) return false;
  }
  // 名稱改變時，Value 欄位若原本就等於舊名稱就跟著改（錄製：C_0603_1608Metric 另存成 C_COPY，Value 也是 C_COPY）
  const old = doc.name;
  const value = doc.shape().value;
  if (r.name !== old && (value === old || value === '')) doc.setProperty('Value', r.name);
  return writeToLibrary(r.lib, r.name);
}

/** File › Revert：從庫重新載入（丟掉所有變更）。 */
async function revertFootprint(): Promise<void> {
  if (!loaded || !cur) return;
  const c = cur;
  if (!(await modal(() => revertDialog(c.name)))) return;
  try {
    const d = await libs.library(c.lib)!.read(c.name);
    normalizeLoaded(d);
    showFootprint(d, c);
    setStatus(`已還原 ${c.lib}:${c.name}`);
  } catch (e) {
    await modal(() => errorDialog(`Unable to reload "${c.name}".\n${errorText(e)}`));
  }
}

/** File › Close（Ctrl+W）：有變更先問，再關閉編輯器。 */
async function closeEditor(): Promise<void> {
  if (!(await confirmLeave())) return;
  void webos.close();
}

/** 庫的封裝清單載入後更新樹。 */
async function refreshLibrary(name: string): Promise<void> {
  await libs.items(name, true);
  libPanel?.refresh();
}

// ── 庫表（New Library／Add Library） ──

/** New Library／Add Library 下方的「加到全域／專案庫表」選項。 */
function tableChoice(): { el: HTMLElement; scope: () => 'global' | 'project' } {
  const host = new KiDialog({ title: '' });
  const r = new RadioCtrl(host, [{ value: 'global', label: 'Add new library to global library table' }, { value: 'project', label: 'Add new library to project library table' }], libs.projectDir ? 'project' : 'global');
  if (!libs.projectDir) {
    r.option(1).querySelector('input')!.disabled = true;
    r.option(1).title = '沒有開啟專案';
  }
  return { el: r.el, scope: () => (r.value === 'project' && libs.projectDir ? 'project' : 'global') };
}

const PRETTY_FILTER: FileFilter = { label: 'KiCad footprint library folders (*.pretty)', patterns: ['*.pretty'] };
const startDir = (): string => libs.projectDir ?? 'user:/';
const placesFor = (): { label: string; path: string }[] => (libs.projectDir ? [{ label: baseName(libs.projectDir), path: libs.projectDir }, { label: 'Home', path: 'user:/' }] : [{ label: 'Home', path: 'user:/' }]);

/** File › New Library…：檔案對話框（名稱預設 Library.pretty），建立空的 .pretty 資料夾並登錄。回傳新庫的暱稱。 */
async function newLibrary(): Promise<string | undefined> {
  const choice = tableChoice();
  const path = await modal(() => fileDialog({ title: 'New Footprint Library', mode: 'save', fs: webos.fs, dir: startDir(), name: 'Library.pretty', filters: [PRETTY_FILTER], places: placesFor(), extra: choice.el }));
  if (!path) return undefined;
  try {
    const name = await libs.createLibrary(path.endsWith('.pretty') ? path : `${path}.pretty`, choice.scope());
    libPanel.refresh();
    libPanel.reveal(name);
    setStatus(`已建立封裝庫 ${name}`);
    return name;
  } catch (e) {
    await modal(() => errorDialog(errorText(e)));
    return undefined;
  }
}

/** File › Add Library…：選一個 .pretty 資料夾（或其中的封裝檔）加進庫表。 */
async function addLibrary(): Promise<void> {
  const choice = tableChoice();
  const picked = await modal(() => fileDialog({ title: 'Add Footprint Library', mode: 'open', fs: webos.fs, dir: startDir(), filters: [PRETTY_FILTER, MOD_FILTER], places: placesFor(), extra: choice.el }));
  if (!picked) return;
  const folder = picked.endsWith('.pretty') ? picked : parentOf(picked);
  if (!folder.endsWith('.pretty')) return void (await modal(() => errorDialog(`"${folder}" is not a footprint library folder (*.pretty).`)));
  try {
    const name = await libs.addLibrary(folder, choice.scope());
    libPanel.refresh();
    libPanel.reveal(name);
    setStatus(`已加入封裝庫 ${name}`);
  } catch (e) {
    await modal(() => errorDialog(errorText(e)));
  }
}

/** Preferences › Manage Footprint Libraries…（全域表＝官方庫＋使用者庫、專案表）。 */
async function manageLibraries(): Promise<void> {
  const proj = libs.projectDir;
  const res = await modal(() =>
    openLibTables({
      title: 'Footprint Libraries',
      tabs: [
        { title: 'Global Libraries', entries: libs.tableEntries('global') },
        ...(proj ? [{ title: 'Project Specific Libraries', entries: libs.tableEntries('project') }] : []),
      ],
      substitutions: [['KICAD10_FOOTPRINT_DIR', 'kicad:/footprints'], ...(proj ? ([['KIPRJMOD', proj.replace(/\/+$/, '')]] as [string, string][]) : [])],
      formats: ['KiCad'],
      pickLibrary: () => fileDialog({ title: 'Select Library', mode: 'open', fs: webos.fs, dir: startDir(), filters: [PRETTY_FILTER, MOD_FILTER], places: placesFor() }).then((p) => (p === null ? null : p.endsWith('.pretty') ? p : parentOf(p))),
      nicknameOf: (p) => FpLibraries.nickFor(p),
    }),
  );
  if (!res) return;
  try {
    await libs.saveTables(res[0]!, res[1]);
    libPanel.refresh();
    setStatus('封裝庫表已更新');
  } catch (e) {
    await modal(() => errorDialog(`Unable to save the library tables.\n${errorText(e)}`));
  }
}

// ── 匯入／匯出 ──

async function importFootprint(): Promise<void> {
  const path = await modal(() => fileDialog({ title: 'Import Footprint', mode: 'open', fs: webos.fs, dir: startDir(), filters: [MOD_FILTER], places: placesFor() }));
  if (!path) return;
  if (!(await confirmLeave())) return;
  try {
    const d = FootprintDoc.parse(await webos.fs.readText(path));
    normalizeLoaded(d);
    startUnsaved(d);
    setStatus(`已匯入 ${baseName(path)}`);
  } catch (e) {
    await modal(() => errorDialog(`Unable to load footprint from "${path}".\n${errorText(e)}`));
  }
}

async function exportFootprint(): Promise<void> {
  if (!loaded) return;
  const path = await modal(() => fileDialog({ title: 'Export Footprint', mode: 'save', fs: webos.fs, dir: startDir(), name: `${doc.name}${FP_EXT}`, filters: [MOD_FILTER], places: placesFor() }));
  if (!path) return;
  try {
    stampHeader(doc);
    await webos.fs.write(path, footprintSaveText(doc), true);
    setStatus(`已匯出 ${baseName(path)}`);
    await modal(() => errorDialog(`Footprint exported to file '${path}'.`, 'Information')); // KiCad 匯出後跳出 Information
  } catch (e) {
    await modal(() => errorDialog(`Unable to write "${path}".\n${errorText(e)}`));
  }
}

// ── 函式庫樹的右鍵選單（rec-fplib2.sh 錄製；Pin／Unpin 依庫的狀態只顯示一個） ──

function openTreeMenu(ev: MouseEvent, node: { kind: 'lib' | 'fp'; lib: string; label: string }): void {
  if (!treeMenu) {
    treeMenu = new ContextMenu(actionsRef!, FPEDIT_TREE_ACTIONS);
    treeMenu.onClose(() => canvas.focus());
  }
  const onFp = node.kind === 'fp';
  const isCur = onFp && cur?.lib === node.lib && cur.name === node.label;
  const info = libs.info(node.lib);
  const writable = !!info?.writable;
  const go = (fn: () => void | Promise<void>) => ({ run: () => void fn() });
  const pinned = pinnedLibs.has(node.lib);
  const dyn: Record<string, { run(): void; enabled?: boolean }> = {
    'Pin Library': go(() => togglePin(node.lib)),
    'Unpin Library': go(() => togglePin(node.lib)),
    'Paste Footprint': { ...go(() => pasteFootprint(node.lib)), enabled: !!fpClip && writable },
    // 錄製：庫列的選單 Save As 停用，封裝列啟用
    ...(onFp ? {} : { 'Save As': { run: () => undefined, enabled: false } }),
  };
  if (onFp) {
    const n = node.label;
    Object.assign(dyn, {
      'Cut Footprint': { ...go(() => void (fpClip = { lib: node.lib, name: n, cut: true })), enabled: writable },
      'Copy Footprint': go(() => void (fpClip = { lib: node.lib, name: n, cut: false })),
      'Duplicate Footprint': { ...go(() => duplicateFootprint(node.lib, n)), enabled: writable },
      'Rename Footprint': { ...go(() => renameFootprint(node.lib, n)), enabled: writable },
      'Delete Footprint from Library': { ...go(() => deleteFootprint(node.lib, n)), enabled: writable },
    });
  }
  const base = onFp ? (isCur ? FPEDIT_TREE_MENUS.current : FPEDIT_TREE_MENUS.footprint) : FPEDIT_TREE_MENUS.library;
  const menu = base.filter((m) => !(m.type === 'item' && (m.label === (pinned ? 'Pin Library' : 'Unpin Library'))));
  treeMenu.open(menu, ev.clientX, ev.clientY, dyn);
}

function togglePin(lib: string): void {
  if (!pinnedLibs.delete(lib)) pinnedLibs.add(lib);
  savePinned([...pinnedLibs]);
  libPanel.refresh();
}

/** 目前開著的封裝被改了名稱或刪除時跟著更新。 */
function isCurrent(lib: string, name: string): boolean {
  return loaded && cur?.lib === lib && cur.name === name;
}

async function pasteFootprint(lib: string): Promise<void> {
  const c = fpClip;
  const dst = libs.library(lib);
  if (!c || !dst) return;
  try {
    const src = libs.library(c.lib);
    const d = await src!.read(c.name);
    normalizeLoaded(d);
    let name = c.name;
    if (await dst.has(name)) {
      // 同一庫（或庫裡已有同名）：與 KiCad 相同，貼上的複本換一個不重複的名稱
      if (c.lib === lib && c.cut) return;
      let k = 1;
      while (await dst.has(`${c.name}_${k}`)) k++;
      name = `${c.name}_${k}`;
    }
    d.name = name;
    if (d.shape().value === c.name) d.setProperty('Value', name);
    stampHeader(d);
    await dst.write(d, false);
    if (c.cut) {
      await libs.library(c.lib)!.delete(c.name);
      fpClip = null;
      await refreshLibrary(c.lib);
    }
    await refreshLibrary(lib);
    setStatus(`已貼上 ${lib}:${name}`);
    await openFootprint(lib, name); // KiCad 貼上後會載入新的封裝
  } catch (e) {
    await modal(() => errorDialog(`Unable to paste the footprint.\n${errorText(e)}`));
  }
}

async function duplicateFootprint(lib: string, name: string): Promise<void> {
  const l = libs.library(lib);
  if (!l) return;
  try {
    let k = 1;
    while (await l.has(`${name}_${k}`)) k++;
    const copy = `${name}_${k}`;
    const d = await l.read(name);
    normalizeLoaded(d);
    d.name = copy;
    if (d.shape().value === name) d.setProperty('Value', copy);
    stampHeader(d);
    await l.write(d, false);
    await refreshLibrary(lib);
    setStatus(`已複製成 ${lib}:${copy}`);
    await openFootprint(lib, copy); // KiCad 複製後會載入新的封裝
  } catch (e) {
    await modal(() => errorDialog(`Unable to duplicate the footprint.\n${errorText(e)}`));
  }
}

async function renameFootprint(lib: string, name: string): Promise<void> {
  const l = libs.library(lib);
  if (!l) return;
  const next = await modal(() => renameDialog(name));
  if (!next || next === name) return;
  try {
    if (await l.has(next)) return void (await modal(() => errorDialog(`Footprint ${next} already exists in ${lib}.`)));
    const d = await l.read(name);
    normalizeLoaded(d);
    d.name = next;
    if (d.shape().value === name) d.setProperty('Value', next);
    stampHeader(d);
    await l.write(d, false);
    await l.delete(name);
    if (isCurrent(lib, name)) {
      // 目前開著的封裝跟著新名稱（未儲存的變更不受影響：只換名稱）
      cur = { lib, name: next };
      doc.name = next;
      if (doc.shape().value === name) doc.setProperty('Value', next);
      updateTitle();
      reload(false);
    }
    await refreshLibrary(lib);
    libPanel.reveal(lib, next);
    setStatus(`已將 ${name} 改名為 ${next}`);
  } catch (e) {
    await modal(() => errorDialog(`Unable to rename the footprint.\n${errorText(e)}`));
  }
}

async function deleteFootprint(lib: string, name: string): Promise<void> {
  const l = libs.library(lib);
  if (!l) return;
  if (!(await modal(() => confirmFpDialog(`Delete footprint '${name}' from library '${lib}'?`, 'Yes', 'Confirmation', false, 'No')))) return;
  try {
    await l.delete(name);
    if (isCurrent(lib, name)) {
      // 刪掉目前開著的封裝：編輯器回到沒有封裝的狀態
      unloadFootprint();
    }
    await refreshLibrary(lib);
    setStatus(`已從 ${lib} 刪除 ${name}`);
  } catch (e) {
    await modal(() => errorDialog(`Unable to delete the footprint.\n${errorText(e)}`));
  }
}

async function renameDialog(name: string): Promise<string | undefined> {
  const d = new KiDialog({ title: 'Change Footprint Name', ok: 'OK', cancel: 'Cancel' });
  const input = new TextCtrl(d, name);
  d.body.append(formGrid('auto 1fr', kdLabel('New name:'), input.el));
  if (!(await d.show())) return undefined;
  const v = cleanName(input.value?.trim() ?? '');
  return v || undefined;
}

let gfxStore: ReturnType<typeof graphicDefaultsStore>;
let editingStore: ReturnType<typeof fpEditingStore>;

async function main(): Promise<void> {
  const settings = await openUserSettings(webos);
  const key = settings.define('footprint-editor.appearance', { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
  appearance = normalizeAppearance(settings.get(key));
  saveSettings = (v) => settings.set(key, JSON.parse(JSON.stringify(v)) as Record<string, unknown>);
  gfxStore = graphicDefaultsStore(settings);
  editingStore = fpEditingStore(settings);
  defaultsStore = footprintDefaultsStore(settings);
  const pinKey = settings.define('footprint-editor.pinned-libraries', { default: [] as string[], validate: (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string') });
  pinnedLibs = new Set(settings.get(pinKey));
  savePinned = (v) => settings.set(pinKey, v);
  const startArgs = await webos.args().catch(() => ({}) as Record<string, string>);
  libs = new FpLibraries(webos.fs, { projectDir: startArgs.project ?? (startArgs.path ? projectDirOf(startArgs.path) : undefined) });
  await libs.load().catch(() => undefined);
  userPathVars = await readUserPathVars(webos.fs).catch(() => ({}));
  fpStores = fpPrefsStores(settings);
  fpPrefs = readFpPrefs(fpStores);
  gridStep = gridList()[fpPrefs.grids.fast1] ?? 0.5;
  themeBoard = (fpTheme(fpStores.colors.get()).board ?? KICAD_DEFAULT_THEME.board) as Record<string, unknown>;
  palette = boardPalette(themeBoard);
  const stores = fpStores;
  const actions = new ActionManager({
    hotkeys: KICAD10_HOTKEYS,
    scopes: FPEDIT_SCOPES,
    include: fpeditIncludes,
    settings,
    blocked: () => dialogOpen,
    onUnsupported: (id) => setStatus(`${id}：尚未支援`),
  });
  actionsRef = actions;
  const menubar = new MenuBar(FPEDIT_MENUS, actions, FPEDIT_MENU_ACTIONS);
  controller = new FpController({
    doc: () => doc,
    view: () => view,
    size: () => {
      const { w, h: hh } = canvasSize();
      return { w, h: hh };
    },
    grid: () => snapGrid(),
    gridOrigin: () => gridOrigin,
    snapOn,
    accepts: (it) => loaded && acceptsItem(it),
    changed: (what) => {
      if (what === 'doc') reload(false);
      else if (what === 'selection') {
        refreshProps();
        draw();
      } else {
        rebuildScene();
        draw();
      }
      if (what === 'tool') canvas.classList.toggle('fp-tool', controller.activeTool !== null);
      actionsRef?.notify();
    },
    status: (t) => setStatus(t),
    activeLayer: () => appearance.active,
    graphicDefaults: () => gfxStore.get(),
    constrain: () => editingStore.get().constrain === true,
    rotateStep: () => Number(editingStore.get().rotateStep) || 90,
    requestText: async (initial) => {
      dialogOpen = true;
      try {
        const s = doc.shape();
        return await textDialog(initial, `Footprint ${s.reference} (${s.name}), front side, rotated 0.0 deg`, { layerColor });
      } finally {
        dialogOpen = false;
        canvas.focus();
      }
    },
  });
  setDoc(doc);
  const buildAppearance = (): BoardAppearance => new BoardAppearance({
    layers: fpLayers().map((l) => ({ id: l.id, name: l.name, color: palette.layers[l.id]?.hex ?? '#808080', alpha: palette.layers[l.id]?.alpha })),
    innerColor: palette.innerCopper.hex,
    objects: OBJECT_ROWS.map((o) => ({ id: o.id, name: o.name, opacity: o.opacity, color: objectColor(o.theme) })),
    model: appearance,
    presets: () => [...LAYER_PRESETS.map((p) => ({ name: p.name })), ...appearance.userPresets.map((p) => ({ name: p.name, user: true }))],
    viewports: () => appearance.viewports.map((v) => ({ name: v.name, user: true })),
    currentPreset: () => matchingPreset(appearance) ?? appearance.userPresets.find((p) => sameLayers(p.layers))?.name,
    currentViewport: () => appearance.viewports.find((v) => Math.abs(v.cx - view.cx) < 1e-6 && Math.abs(v.cy - view.cy) < 1e-6 && Math.abs(v.scale - view.scale) < 1e-6)?.name,
    onChange: applyAppearance,
    onActiveLayer: setActiveLayer,
    onPreset: (name) => {
      if (!applyLayerPreset(appearance, name)) {
        const u = appearance.userPresets.find((p) => p.name === name);
        if (u) {
          appearance.layers = { ...u.layers };
          appearance.objects = { ...u.objects };
          appearance.active = u.active;
        }
      }
      appearancePanel?.refresh();
      applyAppearance();
    },
    onSavePreset: () => void saveNamed('preset'),
    onDeletePreset: () => void deleteNamed('preset'),
    onViewport: (name) => {
      const v = appearance.viewports.find((x) => x.name === name);
      if (v) {
        view = { scale: v.scale, cx: v.cx, cy: v.cy };
        draw();
      }
    },
    onSaveViewport: () => void saveNamed('viewport'),
    onDeleteViewport: () => void deleteNamed('viewport'),
  });
  appearancePanel = buildAppearance();
  rebuildAppearance = () => {
    const old = appearancePanel;
    appearancePanel = buildAppearance();
    old?.el.replaceWith(appearancePanel.el);
  };
  selFilter = new SelectionFilter({ layout: FP_FILTER_LAYOUT, storageKey: 'webos.footprint-editor.selfilter', unsupported: ['tracks', 'vias', 'zones', 'dimensions', 'ruleAreas', 'footprints', 'points'] });
  libPanel = new LibraryPanel({
    libs: () => libs.libraries().map((l) => ({ name: l.name, desc: l.descr, items: libs.cached(l.name) })),
    load: async (name) => void (await libs.items(name)),
    pinned: () => pinnedLibs,
    onOpen: (lib, name) => void openFootprint(lib, name),
    onContextMenu: (ev, node) => openTreeMenu(ev, node),
    current: () => (loaded && cur ? { key: `${cur.lib}:${cur.name}`, lib: cur.lib, dirty: isDirty() } : undefined),
  });
  const dock = new Dock('footprint-editor.dock', [
    { id: 'libtree', title: 'Libraries', el: libPanel.el, side: 'left', visible: true },
    { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left', visible: true },
    { id: 'appearance', title: 'Appearance', el: appearancePanel.el, side: 'right', visible: true },
    { id: 'selection-filter', title: 'Selection Filter', el: selFilter.el, side: 'right', visible: true, fixed: true },
  ]);

  const a = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void actions.implement(id, { run, enabled, checked });
  a('pcbnew.ModuleEditor.newFootprint', () => void newFootprintAction());
  a('pcbnew.ModuleEditor.createFootprint', () => void openWizard());
  a('common.Control.save', () => void saveFootprint());
  a('common.Control.saveAs', () => void saveFootprintAs());
  a('common.Control.revert', () => void revertFootprint(), () => loaded && !!cur);
  a('common.Control.close', () => void closeEditor());
  a('common.Control.newLibrary', () => void newLibrary());
  a('common.Control.addLibrary', () => void addLibrary());
  a('pcbnew.ModuleEditor.importFootprint', () => void importFootprint());
  a('pcbnew.ModuleEditor.exportFootprint', () => void exportFootprint(), () => loaded);
  a('common.Control.showLibraryTree', () => dock.toggle('libtree'), undefined, () => dock.isVisible('libtree'));
  a('common.SuiteControl.showFootprintLibTable', () => void manageLibraries());
  const zoomBy = (f: number): void => {
    const { w, h: hh } = canvasSize();
    view = zoomAt(view, w, hh, { x: w / 2, y: hh / 2 }, f);
    draw();
  };
  a('common.Control.zoomInCenter', () => zoomBy(1.3));
  a('common.Control.zoomOutCenter', () => zoomBy(1 / 1.3));
  a('common.Control.zoomFitScreen', () => {
    fitted = false;
    draw();
  });
  a('common.Control.zoomRedraw', draw);
  a('common.Control.showProperties', () => dock.toggle('properties'), undefined, () => dock.isVisible('properties'));
  a('pcbnew.Control.showLayersManager', () => dock.toggle('appearance'), undefined, () => dock.isVisible('appearance'));
  a('common.Control.show3DViewer', () => void open3DViewer());
  // Tools › Repair Footprint：重複的 uuid 換新（一步復原），之後跳出 KiCad 的訊息
  a(
    'pcbnew.ModuleEditor.repairFootprint',
    () =>
      void (async () => {
        const dup = duplicateUuidItems(doc.root);
        if (dup.length) {
          controller.editor.edit('Repair footprint', dup, () => replaceDuplicateUuids(dup));
          reload(false);
          updateTitle();
        }
        const m = repairMessage(dup.length);
        await modal(() => infoDialog(m.text, m.details));
      })(),
    () => loaded,
  );
  a('pcbnew.GlobalEdit.cleanupGraphics', () => void runCleanup(), () => loaded && controller.activeTool === null);
  a(
    'pcbnew.ModuleEditor.checkFootprint',
    () =>
      footprintCheckerDialog({
        markers: () => markers,
        run: () => {
          markers = footprintChecks(doc.root);
          markerSel = null;
          draw();
          return markers;
        },
        remove: (m) => {
          markers = m ? markers.filter((x) => x !== m) : [];
          if (!m || markerSel === m) markerSel = null;
          draw();
        },
        select: (m) => {
          markerSel = m;
          draw();
        },
      }),
    () => loaded,
  );
  // 繪圖工具：工具列按鈕要等第一次點擊；快捷鍵從游標位置立刻開始
  // 熱鍵撞鍵時 KiCad 先登錄的 common 動作勝出：實測 10.0.8 封裝編輯器按 Ctrl+Shift+A 不會啟動弧工具（那是 Unselect All），
  // 按 Ctrl+Shift+C 也不會啟動圓工具（那是 Copy as Text）；工具列與選單照常。`onKey` 是熱鍵實際執行的事。
  const tool = (id: string, t: DrawTool, onKey?: () => void): void =>
    a(
      id,
      () => {
        if (actions.via === 'key' && onKey) return onKey();
        controller.activeTool === t && actions.via === 'menu' ? controller.endTool() : controller.startTool(t, actions.via === 'key');
      },
      () => loaded,
      () => controller.activeTool === t,
    );
  tool('pcbnew.PadTool.placePad', 'pad');
  tool('pcbnew.InteractiveDrawing.line', 'line');
  tool('pcbnew.InteractiveDrawing.arc', 'arc', () => controller.unselectAll());
  tool('pcbnew.InteractiveDrawing.rectangle', 'rect');
  tool('pcbnew.InteractiveDrawing.circle', 'circle', () => undefined);
  tool('pcbnew.InteractiveDrawing.graphicPolygon', 'poly');
  tool('pcbnew.InteractiveDrawing.text', 'text');
  a('pcbnew.InteractiveDrawing.closeOutline', () => controller.closeOutline(), () => controller.activeTool === 'poly');
  a('common.Interactive.finish', () => controller.closeOutline(), () => controller.activeTool === 'poly');
  a('pcbnew.InteractiveDrawing.deleteLastPoint', () => controller.deleteLastPoint(), () => controller.activeTool === 'poly');
  a('common.Interactive.selectSetRect', () => controller.endTool(), undefined, () => controller.activeTool === null);

  // 編輯：選取、旋轉、翻面、鏡射、刪除、複製貼上、復原重做
  const hasSel = (): boolean => controller.selection.size > 0;
  a('pcbnew.InteractiveEdit.properties', () => void editSelection(), () => loaded && controller.activeTool === null);
  a('pcbnew.ModuleEditor.footprintProperties', () => void editFootprintProperties(), () => loaded);
  a('pcbnew.PadTool.defaultPadProperties', () => void editDefaultPad(), () => loaded);
  a('pcbnew.GlobalEdit.editTextAndGraphics', () => {
    void modal(() => editTextAndGraphicsDialog({ editor: controller.editor, doc, selection: controller.selection, defaults: gfxStore.get() })).then((ok) => {
      if (ok) {
        reload(false);
        actionsRef?.notify();
      }
    });
  }, () => loaded);
  a('pcbnew.ModuleEditor.padTable', () => void modal(() => padTableDialog(controller.editor, doc.padNodes())).then((ok) => ok && (reload(false), actionsRef?.notify())), () => loaded && doc.padNodes().length > 0);
  a('pcbnew.PadTool.enumeratePads', () => void renumberPads(), () => loaded && doc.padNodes().length > 0);
  // 兩個動作都是 Ctrl+E：在 Pad Edit Mode 裡合回，否則拆開選到的自訂焊盤
  const padEditToggle = (): void => (padEdit ? finishPadEdit() : explodeSelectedPad());
  const padEditEnabled = (): boolean => loaded && controller.activeTool === null && (padEdit !== null || selectedCustomPad() !== null);
  a('pcbnew.PadTool.explodePad', padEditToggle, padEditEnabled);
  a('pcbnew.PadTool.recombinePad', padEditToggle, padEditEnabled);
  a('common.Control.editGridOrigin', () => void modal(() => gridOriginDialog(gridOrigin)).then((p) => p && setGridOrigin(p)), () => loaded);
  a('common.Control.gridSetOrigin', () => controller.pickPoint((p) => setGridOrigin(p)), () => loaded);
  a('common.Control.gridResetOrigin', () => setGridOrigin({ x: 0, y: 0 }), () => loaded);
  a('common.Interactive.undo', () => controller.undo(), () => controller.editor.history.canUndo || controller.moving);
  a('common.Interactive.redo', () => controller.redo(), () => controller.editor.history.canRedo);
  a('common.Interactive.selectAll', () => controller.selectAll(), () => loaded);
  a('common.Interactive.unselectAll', () => controller.unselectAll(), hasSel);
  a('common.Interactive.cancel', () => {
    controller.cancel();
    if (!controller.renumbering) hidePopup();
  });
  a('common.Interactive.delete', () => controller.deleteSelection(), hasSel);
  a('common.Interactive.copy', () => void controller.copy(), hasSel);
  a('common.Interactive.cut', () => void controller.cut(), hasSel);
  a('common.Interactive.paste', () => void controller.paste(), () => loaded);
  a('common.Interactive.duplicate', () => controller.duplicate(false), hasSel);
  a('pcbnew.InteractiveEdit.duplicateIncrementPads', () => controller.duplicate(true), hasSel);
  a('pcbnew.InteractiveEdit.rotateCcw', () => controller.rotate(true), hasSel);
  a('pcbnew.InteractiveEdit.rotateCw', () => controller.rotate(false), hasSel);
  a('pcbnew.InteractiveEdit.flip', () => controller.flip(), hasSel);
  a('pcbnew.InteractiveEdit.mirrorVertically', () => controller.mirror('y'), hasSel);
  a('pcbnew.InteractiveEdit.mirrorHoriontally', () => controller.mirror('x'), hasSel);
  a('pcbnew.InteractiveMove.move', () => controller.startMove(), hasSel);
  a('common.Control.gridNext', () => stepGrid(1));
  a('common.Control.gridPrev', () => stepGrid(-1));
  a('common.Control.gridFast1', () => fastGrid(1));
  a('common.Control.gridFast2', () => fastGrid(2));
  a('common.Control.gridFastCycle', () => fastGrid(activeFast === 1 ? 2 : 1));
  a('common.Control.toggleGridOverrides', () => (gridOverridesOn = !gridOverridesOn), undefined, () => gridOverridesOn);
  a('common.Control.zoomIn', () => zoomBy(1.3));
  a('common.Control.zoomOut', () => zoomBy(1 / 1.3));

  implementHotkeyDialogs(actions, {
    editor: 'Footprint Editor',
    settings,
    menus: FPEDIT_MENUS,
    menuActions: FPEDIT_MENU_ACTIONS,
    notify: (t) => setStatus(t),
    pages: fpEditorPages(settings, stores),
    onClose: () => {
      applyFpPrefs();
      canvas.focus();
    },
  });
  actions.attach(window);

  fillCombos();
  const layerWrap = h('span', { class: 'fp-layer-wrap' }, layerChip, layerSel);
  const controls = {
    'control.GridSelector': () => gridSel,
    'control.ZoomSelector': () => zoomSel,
    'control.LayerSelector': () => layerWrap,
  };
  const tb = (name: 'Top main' | 'Left' | 'Right', dir: 'horizontal' | 'vertical'): Toolbar => new Toolbar(effectiveToolbar(stores.toolbars.get(), name, FP_TOOLBAR_DEFAULTS), actions, dir, controls);
  tbTop = tb('Top main', 'horizontal');
  let tbLeft = tb('Left', 'vertical');
  let tbRight = tb('Right', 'vertical');
  applyToolbars = () => {
    const next = [tb('Top main', 'horizontal'), tb('Left', 'vertical'), tb('Right', 'vertical')] as const;
    [tbTop!, tbLeft, tbRight].forEach((old, i) => old.el.replaceWith(next[i].el));
    [tbTop, tbLeft, tbRight] = next;
    actions.notify();
  };
  gridSel.addEventListener('change', () => {
    gridStep = Number(gridSel.value);
    draw();
  });
  zoomSel.addEventListener('change', () => {
    const v = zoomSel.value;
    if (v === '__auto') {
      fitted = false;
    } else if (v !== '__current') {
      view = { ...view, scale: scaleFromKicadZoom(Number(v)) };
    }
    draw();
  });
  layerSel.addEventListener('change', () => setActiveLayer(layerSel.value));
  app.append(
    menubar.el,
    tbTop.el,
    h('div', { class: 'kui-workspace' }, dock.left, tbLeft.el, h('div', { class: 'fp-stage' }, infoBar, canvas, cursorCanvas), tbRight.el, dock.right),
    msgPanel.el,
    h('div', { class: 'statusbar' }, statusMsg, statusCoords),
  );
  window.addEventListener('resize', draw);
  new ResizeObserver(draw).observe(canvas);
  attachMouse();

  const args = startArgs;
  reload(true);
  updateTitle();
  if (args.path) await openStartFile(args.path);
}

function sameLayers(l: Record<string, boolean>): boolean {
  return Object.keys(appearance.layers).every((k) => (l[k] ?? true) === appearance.layers[k]);
}

function objectColor(theme: string | undefined): string | undefined {
  if (!theme) return undefined;
  if (theme === 'copper.f') return palette.layers['F.Cu']?.hex;
  if (theme === 'pad_through_hole') return palette.holeRing.hex;
  if (theme === 'grid') return palette.grid.hex;
  if (theme === 'aux_items') return palette.anchor.hex;
  return palette.layers[theme === 'f_fab' ? 'F.Fab' : theme === 'f_silks' ? 'F.SilkS' : '']?.hex ?? '#c2c2c2';
}

/** 滑鼠：滾輪以游標為中心縮放，中鍵（或空白鍵＋左鍵）拖曳平移；游標的世界座標顯示在狀態列。 */
function attachMouse(): void {
  let drag: { x: number; y: number; cx: number; cy: number } | null = null;
  const pos = (e: MouseEvent): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const { w, h: hh } = canvasSize();
    view = zoomAt(view, w, hh, pos(e), e.deltaY < 0 ? 1.15 : 1 / 1.15);
    draw();
  }, { passive: false });
  const mods = (e: MouseEvent | KeyboardEvent): { shift: boolean; ctrl: boolean; alt: boolean } => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    if (e.button === 1 || e.button === 2) {
      drag = { ...pos(e), cx: view.cx, cy: view.cy };
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    } else if (e.button === 0) {
      const p = pos(e);
      canvas.setPointerCapture(e.pointerId);
      controller.pointerDown(p.x, p.y, mods(e));
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pos(e);
    const { w, h: hh } = canvasSize();
    if (drag) {
      view = { ...view, cx: drag.cx - (p.x - drag.x) / view.scale, cy: drag.cy - (p.y - drag.y) / view.scale };
      draw();
    } else {
      controller.pointerMove(p.x, p.y, mods(e));
    }
    const q = screenToWorld(view, w, hh, p);
    // Origins & Axes：X／Y 反向時狀態列的座標變號（和 PCB 編輯器相同，推定）
    const sx = fpPrefs.invertX ? -q.x : q.x;
    const sy = fpPrefs.invertY ? -q.y : q.y;
    statusCoords.textContent = `X ${(sx === 0 ? 0 : sx).toFixed(4)}  Y ${(sy === 0 ? 0 : sy).toFixed(4)} mm`;
    cursorInside = true;
    drawCursor();
    const hint = controller.renumberHint();
    if (hint) showPopup(hint, e.clientX, e.clientY);
    else hidePopup();
  });
  canvas.addEventListener('pointerleave', () => {
    cursorInside = false;
    drawCursor();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag) drag = null;
    else if (e.button === 0) controller.pointerUp();
  });
  canvas.addEventListener('dblclick', (e) => {
    if (e.button !== 0 || !loaded || dialogOpen) return;
    if (controller.renumbering) {
      controller.finishRenumber();
      hidePopup();
      setStatus('');
      return;
    }
    const p = pos(e);
    const it = controller.itemAt(p.x, p.y);
    if (it) void editItem(it);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && e.ctrlKey) {
      e.preventDefault();
      appearancePanel?.cyclePreset(e.shiftKey);
    } else if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      appearancePanel?.cycleViewport();
    } else if (e.key === 'h' || e.key === 'H') {
      appearance.inactive = appearance.inactive === 'normal' ? 'dim' : appearance.inactive === 'dim' ? 'hide' : 'normal';
      appearancePanel?.refresh();
      applyAppearance();
    }
  });
}

async function nameDialog(title: string): Promise<string | undefined> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title, ok: 'OK', cancel: 'Cancel' });
    const name = new TextCtrl(d, '');
    d.body.append(formGrid('auto 1fr', kdLabel('Name:'), name.el));
    if (!(await d.show())) return undefined;
    return name.value?.trim() || undefined;
  } finally {
    dialogOpen = false;
  }
}

async function saveNamed(kind: 'preset' | 'viewport'): Promise<void> {
  const name = await nameDialog(kind === 'preset' ? 'Save Layer Preset' : 'Save Viewport');
  if (!name) return;
  if (kind === 'preset') {
    appearance.userPresets = [...appearance.userPresets.filter((p) => p.name !== name), { name, layers: { ...appearance.layers }, objects: { ...appearance.objects }, active: appearance.active }];
  } else {
    appearance.viewports = [...appearance.viewports.filter((v) => v.name !== name), { name, cx: view.cx, cy: view.cy, scale: view.scale }];
  }
  appearancePanel?.refresh();
  saveAppearance();
}

async function deleteNamed(kind: 'preset' | 'viewport'): Promise<void> {
  const list = kind === 'preset' ? appearance.userPresets : appearance.viewports;
  const name = await nameDialog(kind === 'preset' ? 'Delete Layer Preset (name)' : 'Delete Viewport (name)');
  if (!name || !list.some((x) => x.name === name)) return;
  if (kind === 'preset') appearance.userPresets = appearance.userPresets.filter((p) => p.name !== name);
  else appearance.viewports = appearance.viewports.filter((v) => v.name !== name);
  appearancePanel?.refresh();
  saveAppearance();
}

main().catch((e: unknown) => {
  clear(app);
  app.append(h('div', { class: 'empty error' }, `封裝編輯器錯誤：${errorText(e)}`));
});
