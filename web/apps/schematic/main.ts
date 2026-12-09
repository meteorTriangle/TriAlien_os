// 原理圖編輯器：畫面（Canvas）、工具列、階層導覽、屬性面板、ERC 面板與各種對話框。邏輯在 model.ts（有 Node 測試）。
import './style.css';
import { LibTable, ProjectDoc, SchematicDoc, groupIndex, groupLeaves, groupLibId, groupMembers, groupName, setGroupName, type LibEntry, type SList, type Vec2 } from '@webos/eda-core';
import {
  SEARCH_TABS,
  searchRows,
  type SearchRow,
  type SearchTab,
  COLORS,
  applyPalette,
  setOverrideItemColors,
  XProbeSchematic,
  applyAnnotation,
  attributeApplies,
  attributeOn,
  blockAnchor,
  bomToCsv,
  buildBom,
  buildScene,
  buildNetNavigator,
  designConnectivity,
  navNetName,
  type NavItem,
  exportNetlist,
  type NetlistFormat,
  exportPdf,
  findReferenceProblems,
  imageRect,
  isXProbeMessage,
  layoutText,
  makePowerSymbol,
  planAnnotation,
  postXProbe,
  readPage,
  POINT_EDITABLE,
  pointHandles,
  movePoint,
  cellHandles,
  cellRect,
  columnWidths,
  resizeColumn,
  resizeRow,
  rowHeights,
  setSizes,
  substituteVars,
  tableCells,
  titleVars,
  ARC_EDIT_MODES,
  DRAG_COLLISION_RADIUS_MM,
  DRAG_COLLISION_RING_MM,
  collisionColors,
  dashPattern,
  dragCollisions,
  ARC_MODE_LABELS,
  listEmbedded,
  embedRef,
  embedFontsOn,
  removeEmbedded,
  setEmbedFonts,
  type PasteMode,
  sceneToSvg,
  syncSheetPins,
  writePage,
  type LabelOrText,
  type Prim,
  type RenderOptions,
  type SchAttribute,
  type Scene,
} from '@webos/sch-tools';
import {
  ActionManager,
  CheckCtrl,
  ChoiceCtrl,
  ContextMenu,
  CoordState,
  Dock,
  SCH_FILTER_LAYOUT,
  SelectionFilter,
  clarifySelection,
  EESCHEMA_MENUS,
  EESCHEMA_MENU_ACTIONS,
  EESCHEMA_SCOPES,
  eeschemaIncludes,
  SCH_TOOLBAR_DEFAULTS,
  fileDialog,
  formGrid,
  KICAD10_HOTKEYS,
  KiDialog,
  kdLabel,
  MeasureTool,
  MenuBar,
  SCH_CONTEXT_ACTIONS,
  SCH_CONTEXT_MENUS,
  SCH_GRID_PRESETS,
  PropertyGrid,
  TextCtrl,
  Toolbar,
  actionLabel,
  boxInPolygon,
  composeContextMenu,
  implementHotkeyDialogs,
  MessagePanel,
  autoPanDelta,
  canDragItem,
  dragZoomFactor,
  motionPans,
  mousePrefsStore,
  isTextInput,
  readClipboardText,
  writeClipboardText,
  editPrefsStore,
  gridPrefsStore,
  formPageSpec,
  formStore,
  drawGrid,
  SCH_DISPLAY_SPEC,
  SCH_EDITING_SPEC,
  type FormStore,
  type FormValues,
  type GridDrawOptions,
  type GridStyle,
  gridsPageSpec,
  fieldTemplatesPageSpec,
  fieldTemplatesStore,
  type FieldTemplatesStore,
  toolbarsPageSpec,
  toolbarPrefsStore,
  effectiveToolbar,
  type ToolbarName,
  type ToolbarPrefsStore,
  gridLabel,
  type GridPrefsStore,
  type EditPrefsStore,
  traceCrosshair,
  trackCtrlKey,
  wheelAction,
  type MousePrefs,
  type MousePrefsStore,
  SearchPane,
  isCrossingBox,
  kicadLengthFormat,
  onReadOnlyVolume,
  replaceSubmenu,
  type Pt,
  schematicTitle,
  unitLetter,
  unitSubmenu,
  withoutEntries,
  type DynamicItem,
  type MenuEntry,
  KICAD_DEFAULT_THEME,
  colorThemeStore,
  colorsPageSpec,
  overridesItemColors,
  schPalette,
  schematicTheme,
  type ColorThemeStore,
  type SchPalette,
} from '@webos/kicad-ui';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import type { Settings } from '@webos/settings';
import type { FileDialogFs, FileFilter } from '@webos/kicad-ui';
import { Finder, openFindDialog } from './find';
import { openPageSettings } from './page-dialog';
import { openSchematicSetup } from './setup-dialog';
import { openPasteSpecial } from './paste-dialog';
import { planSaveAs, serializeWithSheetFiles, type SubsheetCopy } from './save-as';
import { openLibTables } from '@webos/kicad-ui';
import { messageFields } from './msg-panel';
import { SchDesignBlockUi } from './design-block-ui';
import type { BlockRef, PlaceOptions } from '../shared/design-blocks';
import { SaveGuard } from '../shared/save-guard';
import { rowMaker } from '../shared/kicad-props';
import { openUserSettings } from '../shared/user-settings';
import type { WindowState } from '../../src/sdk/protocol';
import { alertDialog, choose, confirmDialog, promptDialog } from '../shared/dialog';
import {
  snapPoint,
  Interaction,
  ProjectState,
  TABLE_CELL,
  arcMid,
  tableDims,
  Viewport,
  SheetHistory,
  bodyStyleOf,
  ambiguousHits,
  boxSelect,
  cellForHit,
  clarifyLabel,
  filterKeyOf,
  hitCandidates,
  childSheetAt,
  childSheetOf,
  contextKindOf,
  pickUnit,
  selectedGroups,
  selectionTops,
  hitTest,
  KICAD_PATH_VARS,
  GLOBAL_SYM_LIB_TABLE,
  USER_SYM_LIB_TABLE,
  joinPath,
  loadProject,
  nodeBounds,
  placedUnits,
  stemOf,
  symbolUnits,
  tableContextKind,
  type FileIO,
  type ToolId,
} from './model';
import { demoDocument } from './demo';
import { checkbox, field, openModal, select } from './ui';
import { chooseSymbol, type ChooserSource } from './chooser';
import { libIdOf, parseHistory, pushHistory, symbolInfo, type ChooserSymbol } from './chooser-model';
import { selectionProps } from './props';
import { boxTableSelection, cellSelection, registerTableActions, selectedTable, shiftClickCell } from './table-ui';
import { NetNavigator } from './net-nav';
import { dialogKind, editProperties, type DialogContext } from './dialogs';

/** 連點判定的間隔（毫秒）。 */
const DOUBLE_CLICK_MS = 400;
/** 右鍵按下後移動超過這個距離（px）就是平移畫面，不開右鍵選單。 */
const CONTEXT_DRAG_PX = 4;
/**
 * KiCad 的縮放倍率 Z 1.00 對應的像素／mm：KiCad 10.0.8 實測（Z 1.10 時 A4 圖框 277 mm 寬 1089 px），
 * 狀態列的 Z 與右鍵選單 Zoom 子選單的倍率都用它換算。
 */
const KICAD_ZOOM_PX_PER_MM = 3.574;
const webos = new WebOS();
const app = document.getElementById('app')!;

let state: ProjectState;
let io: FileIO;
let it: Interaction;
let scene: Scene | undefined;
let guard: SaveGuard;

const view = new Viewport();
const canvas = h('canvas', { class: 'sch-canvas', tabindex: 0 });
const ctx = canvas.getContext('2d')!;
const statusCursor = h('span', { class: 'muted kui-status-field' }, '');
const statusRel = h('span', { class: 'muted kui-status-field' }, '');
const statusGrid = h('span', { class: 'muted kui-status-field' }, '');
const statusMsg = h('span', { class: 'grow' }, '');
const hierBox = h('div', { class: 'sch-hier', role: 'tree', 'aria-label': 'Schematic Hierarchy' });
const ercBox = h('div', { class: 'sch-erc' });
const statusZoom = h('span', { class: 'muted kui-status-field' }, '');
const statusUnits = h('span', { class: 'muted kui-status-field' }, '');
const statusTool = h('span', { class: 'muted kui-status-field' }, '');
const messagePanel = new MessagePanel();
/** KiCad 左工具列的顯示選項（與 KiCad 原理圖編輯器的預設相同：顯示格點、mils、小十字游標）。 */
const display = { grid: true, units: 'mils' as 'in' | 'mils' | 'mm', crosshair: 'small' as 'small' | 'full' | '45' };
const coords = new CoordState(SCH_GRID_PRESETS);
const measure = new MeasureTool();
let selectMode: 'rect' | 'lasso' = 'rect';
let lassoPts: Pt[] = [];
const propGrid = new PropertyGrid(kicadLengthFormat(() => display.units));
let dock: Dock;
let netNav: NetNavigator;
/** Net Navigator 面板的選單（右鍵與齒輪）；與畫布的右鍵選單分開。 */
let netNavMenu: ContextMenu;
let ercItems: ReturnType<ProjectState['runErc']>['items'] = [];
let ercMarks: { sheet: number; pos: Vec2; severity: string; text: string }[] = [];
/** Inspect → Previous／Next Marker 目前的標記（ercMarks 的索引）。 */
let markerIndex = -1;
/** View → Zoom to Selection Area（Ctrl+F5）：拖曳範圍放大，Esc 結束。 */
let zoomArea = false;

/** View 選單的顯示開關（預設照 KiCad 10.0.8；存在使用者設定的 kicad.sch.display，與 Preferences › Display Options 同一份）。 */
const show = { hiddenPins: false, hiddenFields: false, directiveLabels: true, ercErrors: true, ercWarnings: true, ercExclusions: false };
let displayStore: FormStore;
let dispPrefs: FormValues = {};
/** Preferences › Colors 的主題（兩個編輯器共用 kicad.colors）與畫布色盤。 */
let colorStore: ColorThemeStore;
let pal: SchPalette = schPalette(KICAD_DEFAULT_THEME);
const gridDrawOptions = (): GridDrawOptions => ({ style: (dispPrefs.gridStyle as GridStyle) ?? 'dots', thickness: Number(dispPrefs.gridThickness ?? 1), minSpacing: Number(dispPrefs.minGridSpacing ?? 10), color: pal.grid });

/** 把目前的色彩主題套到畫布與繪圖程式（開啟時與偏好設定按 OK 後）。 */
function applyColorTheme(): void {
  const t = schematicTheme(colorStore.get());
  pal = schPalette(t);
  applyPalette(pal);
  setOverrideItemColors(overridesItemColors(t));
  if (scene) rebuildScene();
  draw();
}

/** 把 Display Options 的值套到畫面狀態（開啟時與偏好設定按 OK 後）。 */
function applyDisplayPrefs(): void {
  dispPrefs = displayStore.get();
  for (const k of Object.keys(show) as (keyof typeof show)[]) show[k] = dispPrefs[k] === true;
  display.crosshair = dispPrefs.cursor as typeof display.crosshair;
  it.snapEnabled = () => dispPrefs.snapMode === 'always' || (dispPrefs.snapMode === 'shown' && display.grid);
  if (scene) rebuildScene();
  draw();
}

/** View 選單與工具列改了顯示選項：寫回設定。 */
function persistDisplay(patch: FormValues): void {
  displayStore.set({ ...displayStore.get(), ...patch });
  dispPrefs = displayStore.get();
}
const markVisible = (m: { severity: string }): boolean => (m.severity === 'error' ? show.ercErrors : m.severity === 'warning' ? show.ercWarnings : show.ercExclusions);
let probeHighlight: SList[] = [];
let actions: ActionManager;
let menubar: MenuBar | undefined;
let ctxMenu: ContextMenu | undefined;
/** 剪貼簿（瀏覽器不允許讀系統剪貼簿時，貼上用這份）。 */
let clipboard = '';
/** 游標最後的畫布座標（px），供「在游標處縮放」（F1／F2）使用。 */
let lastMouse: Vec2 | null = null;

/** 工具 → KiCad 10 的動作名稱（快捷鍵與選單都由動作決定）。 */
const TOOLS: [ToolId, string, string][] = [
  ['select', '選取', 'common.InteractiveSelection'],
  ['wire', '導線', 'eeschema.InteractiveDrawingLineWireBus.drawWires'],
  ['bus', '匯流排', 'eeschema.InteractiveDrawingLineWireBus.drawBuses'],
  ['busentry', '匯流排入口', 'eeschema.InteractiveDrawing.placeBusWireEntry'],
  ['label', '區域標籤', 'eeschema.InteractiveDrawing.placeLabel'],
  ['global', '全域標籤', 'eeschema.InteractiveDrawing.placeGlobalLabel'],
  ['hier', '階層標籤', 'eeschema.InteractiveDrawing.placeHierarchicalLabel'],
  ['directive', 'Netclass 旗標', 'eeschema.InteractiveDrawing.placeClassLabel'],
  ['power', '電源符號', 'eeschema.InteractiveDrawing.placePowerSymbol'],
  ['noconnect', '不連接標記', 'eeschema.InteractiveDrawing.placeNoConnect'],
  ['junction', '接點', 'eeschema.InteractiveDrawing.placeJunction'],
  ['text', '文字', 'eeschema.InteractiveDrawing.placeSchematicText'],
  ['sheet', '階層圖紙', 'eeschema.InteractiveDrawing.drawSheet'],
  ['symbol', '放置符號', 'eeschema.InteractiveDrawing.placeSymbol'],
  ['gline', '圖形線', 'eeschema.InteractiveDrawingLineWireBus.drawLines'],
  ['rulearea', '規則區域', 'eeschema.InteractiveDrawing.drawRuleArea'],
  ['rect', '矩形', 'eeschema.InteractiveDrawing.drawRectangle'],
  ['circle', '圓', 'eeschema.InteractiveDrawing.drawCircle'],
  ['arc', '圓弧', 'eeschema.InteractiveDrawing.drawArc'],
  ['bezier', '貝茲曲線', 'eeschema.InteractiveDrawing.drawBezier'],
  ['textbox', '文字框', 'eeschema.InteractiveDrawing.drawTextBox'],
  ['table', '表格', 'eeschema.InteractiveDrawing.drawTable'],
  ['image', '圖片', 'eeschema.InteractiveDrawing.placeImage'],
];

function setMessage(text: string, error = false): void {
  statusMsg.textContent = text;
  statusMsg.classList.toggle('error', error);
}

// ───────────── 繪圖 ─────────────

/** 選取：以 Selection highlight 色畫外暈、物件維持自己的顏色；探測高亮（cross-probe）改用 Highlighted items 色。 */
const SEL = 'selected';
const PROBE = 'probe';

function resize(): void {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  draw();
}

/** 欄位（`property`）→ 所屬的符號或圖紙：選取符號時欄位一起高亮、一起跟著移動。 */
let fieldOwner = new Map<SList, SList>();

/** 圖框與文字變數需要的圖紙資訊（畫布與匯出共用）。 */
function sheetOptions(inst: typeof state.current): RenderOptions {
  const sheets = state.design.sheets;
  const textVars = Object.fromEntries(state.project?.textVariables() ?? []);
  return {
    instancePath: inst.instancePath,
    fileName: inst.file.split('/').pop() ?? inst.file,
    sheetPath: inst.namePath,
    page: Number(inst.page) || sheets.indexOf(inst) + 1,
    pageCount: sheets.length,
    textVars,
    drawingSheet: state.drawingSheet,
  };
}

/** KiCad 的 Selection Filter（腳位與 Rule Area 還不能單獨選取）。 */
let selFilter: SelectionFilter;
const selectable = (n: SList): boolean => selFilter.allows(filterKeyOf(fieldOwner.get(n) ?? n));

/** 按住不放多久開「釐清選取」選單。 */
const LONG_PRESS_MS = 500;

/** 開 Clarify Selection 並選取選中的物件（`add`：加入目前選取）。 */
async function clarify(at: { x: number; y: number }, nodes: SList[], add: boolean): Promise<void> {
  const owners = [...new Set(nodes.map((n) => fieldOwner.get(n) ?? n))];
  const i = await clarifySelection(at.x, at.y, owners.map(clarifyLabel));
  if (i !== undefined) {
    if (add) it.selection.replace([...new Set([...it.selection.items(), owners[i]!])]);
    else it.selection.select(owners[i]!);
    renderProps();
  }
  canvas.focus();
  afterInput();
}

function rebuildScene(): void {
  const inst = state.current;
  scene = buildScene(inst.doc, { ...sheetOptions(inst), pageLimits: dispPrefs.pageLimits !== false, showHiddenPins: show.hiddenPins, showHiddenFields: show.hiddenFields, showDirectiveLabels: show.directiveLabels });
  fieldOwner = new Map();
  for (const n of [...inst.doc.symbolNodes(), ...inst.doc.sheetNodes()]) for (const p of n.children('property')) fieldOwner.set(p, n);
}

function strokeOf(p: Prim, hl: string | undefined): string {
  if (hl === PROBE) return pal.brightened;
  return p.t === 'text' ? p.color : p.stroke;
}

/** 拖曳（G）符號時，腳位落在其他具名網路上的位置畫圓圈（Colors › Drag net collisions；Move 不畫）。 */
/**
 * 選到的群組：成員外框的聯集畫 1 px 的框，有名稱時上方多一條標題列、名稱置中斜體（rec-sdb1 place-moving：放置中的群組
 * blk1 畫成藍框、標題 blk1；外框的邊距、標題列的高度與字型照 PCB 的 rec-pcb31、32，推定）。
 */
const SCH_GROUP_BOX = '#0000ff';
function drawGroupBoxes(off: Vec2): void {
  if (!scene) return;
  const root = state.current.doc.root;
  const groups = selectedGroups(root, it.selection.items());
  if (!groups.length) return;
  const idx = groupIndex(root);
  ctx.save();
  ctx.strokeStyle = SCH_GROUP_BOX;
  ctx.lineWidth = 1;
  for (const g of groups) {
    const boxes = groupLeaves(idx, g).map((n) => nodeBounds(scene!, n)).filter((b): b is NonNullable<typeof b> => !!b);
    if (!boxes.length) continue;
    const m = 0.25;
    const a = view.toScreen({ x: Math.min(...boxes.map((b) => b.minX)) - m + off.x, y: Math.min(...boxes.map((b) => b.minY)) - m + off.y });
    const z = view.toScreen({ x: Math.max(...boxes.map((b) => b.maxX)) + m + off.x, y: Math.max(...boxes.map((b) => b.maxY)) + m + off.y });
    const l = Math.round(a.x) + 0.5;
    const t = Math.round(a.y) + 0.5;
    const w = Math.round(z.x - a.x);
    ctx.strokeRect(l, t, w, Math.round(z.y - a.y));
    const name = groupName(g);
    if (!name) continue;
    const hh = Math.round(7.2 + 0.416 * view.scale);
    ctx.strokeRect(l, t - hh, w, hh);
    const ink = 5.1 + 0.208 * view.scale;
    ctx.fillStyle = SCH_GROUP_BOX;
    ctx.font = `italic ${Math.max(6, Math.round(ink / 0.72))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(name, l + w / 2, t - hh / 2 - 0.04 * hh + ink / 2, Math.max(0, w - 4));
  }
  ctx.restore();
}

function drawDragCollisions(): void {
  const off = it.dragOffset;
  if (it.movingMode !== 'drag' || (off.x === 0 && off.y === 0)) return;
  const symbols = new Set(it.topItems().filter((n) => n.head === 'symbol'));
  const pts = dragCollisions(state.getGraph(), state.current.index, symbols, off);
  if (pts.length === 0) return;
  const col = collisionColors(pal.dragCollision);
  for (const p of pts) {
    const v = view.toScreen(p);
    ctx.beginPath();
    ctx.arc(v.x, v.y, DRAG_COLLISION_RADIUS_MM * view.scale, 0, Math.PI * 2);
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.strokeStyle = col.ring;
    ctx.lineWidth = Math.max(1, DRAG_COLLISION_RING_MM * view.scale);
    ctx.stroke();
  }
}

function drawPrim(p: Prim, hl?: string, off?: Vec2): void {
  const s = view.scale;
  const ox = off?.x ?? 0;
  const oy = off?.y ?? 0;
  const P = (q: Vec2): [number, number] => {
    const v = view.toScreen({ x: q.x + ox, y: q.y + oy });
    return [v.x, v.y];
  };
  if (p.t === 'poly') {
    if (p.pts.length < 2) return;
    ctx.beginPath();
    p.pts.forEach((q, i) => {
      const [x, y] = P(q);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    if (p.closed) ctx.closePath();
    const base = Math.max(1, p.width * s);
    const selW = Number(dispPrefs.selThickness ?? 3);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (hl === SEL) {
      ctx.strokeStyle = pal.selection;
      ctx.lineWidth = base + selW * 2;
      ctx.stroke();
    }
    if (p.fill !== 'none' && (!hl || dispPrefs.fillSel === true)) {
      ctx.fillStyle = p.fill;
      ctx.fill();
    }
    // 點陣圖的命中框（stroke none）只在選取時畫外框（外暈）
    if (p.stroke === 'none') {
      if (hl === PROBE) {
        ctx.strokeStyle = pal.brightened;
        ctx.lineWidth = Math.max(selW, base * 1.8);
        ctx.stroke();
      }
      return;
    }
    ctx.strokeStyle = strokeOf(p, hl);
    ctx.lineWidth = hl === PROBE ? Math.max(selW, base * 1.8) : base;
    // 虛線／點線：樣式以線寬為單位（KiCad 實測值，見 `dashPattern`）；縮得太小（週期不到 2 px）就畫成實線
    const dash = p.dash && hl !== PROBE ? dashPattern(p.dash, p.width).map((d) => d * s) : undefined;
    if (dash && dash.reduce((a, b) => a + b, 0) >= 2) ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (p.t === 'circle') {
    const [x, y] = P(p.c);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, p.r * s), 0, Math.PI * 2);
    if (hl === SEL) {
      ctx.strokeStyle = pal.selection;
      ctx.lineWidth = Math.max(1, p.width * s) + Number(dispPrefs.selThickness ?? 3) * 2;
      ctx.stroke();
    }
    if (p.fill !== 'none' && (!hl || dispPrefs.fillSel === true)) {
      ctx.fillStyle = p.fill;
      ctx.fill();
    }
    ctx.strokeStyle = strokeOf(p, hl);
    ctx.lineWidth = Math.max(1, p.width * s);
    if (p.width > 0 || p.fill === 'none') ctx.stroke();
  } else {
    const px = p.size * s;
    // KiCad 在整張圖紙的縮放下仍畫出 30 mil 的欄位（約 2 px），只略過已經看不見的文字
    if (px < 1.5) return;
    const [x, y] = P(p.at);
    ctx.save();
    ctx.translate(x, y);
    if (p.angle !== 0) ctx.rotate((-p.angle * Math.PI) / 180);
    // 與 SVG／PDF 相同的版面：Helvetica 放大到 KiCad 的字高，水平縮放到 KiCad 的寬度
    const L = layoutText(p);
    ctx.scale(s, s);
    ctx.font = `${p.italic ? 'italic ' : ''}${p.bold ? 'bold ' : ''}${L.em}px Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = strokeOf(p, hl);
    ctx.save();
    ctx.translate(L.x, L.baseline);
    ctx.scale(L.scaleX, 1);
    if (hl === SEL) {
      // 選取的文字：外暈是沿字形描邊的 Selection highlight 色
      ctx.strokeStyle = pal.selection;
      ctx.lineJoin = 'round';
      ctx.lineWidth = (Number(dispPrefs.selThickness ?? 3) * 2) / (s * L.scaleX);
      ctx.strokeText(p.text, 0, 0);
    }
    ctx.fillText(p.text, 0, 0);
    ctx.restore();
    if (L.overbars.length > 0) {
      ctx.strokeStyle = strokeOf(p, hl);
      ctx.lineWidth = p.size * 0.1;
      ctx.beginPath();
      for (const [a, b, y] of L.overbars) {
        ctx.moveTo(a, y);
        ctx.lineTo(b, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

// ───────────── 點陣圖（Place Images）與圖形工具的預覽（D12A-48） ─────────────

/** 圖檔節點 → 解碼後的點陣圖（解碼是非同步的，好了之後重畫）。以 data 字串為鍵，改內容時重新解碼。 */
const imageCache = new WeakMap<SList, { data: string; bmp?: ImageBitmap }>();

function imageData(n: SList): string {
  return (n.child('data')?.items.filter((x): x is string => typeof x === 'string') ?? []).join('');
}

function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/[^A-Za-z0-9+/=]/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function drawImages(sel: ReadonlySet<SList>, drag: Vec2): void {
  for (const n of state.current.doc.root.children('image')) {
    const data = imageData(n);
    let c = imageCache.get(n);
    if (!c || c.data !== data) {
      const entry: { data: string; bmp?: ImageBitmap } = { data };
      c = entry;
      imageCache.set(n, entry);
      void createImageBitmap(new Blob([base64Bytes(data) as BlobPart]))
        .then((b) => {
          entry.bmp = b;
          draw();
        })
        .catch(() => undefined);
    }
    const r = imageRect(n);
    if (!c.bmp || !r) continue;
    const off = sel.has(n) ? drag : { x: 0, y: 0 };
    const a = view.toScreen({ x: r.x + off.x, y: r.y + off.y });
    ctx.imageSmoothingEnabled = r.w * view.scale < c.bmp.width;
    ctx.drawImage(c.bmp, a.x, a.y, r.w * view.scale, r.h * view.scale);
  }
}

/** 選取的表格儲存格（整張表格被選取時是全部的格子）填上 KiCad 的淡藍色，畫在文字與線條下面。 */
function drawTableSelection(sel: ReadonlySet<SList>, off: Vec2): void {
  const cells = [...sel].flatMap((n) => (n.head === 'table' ? tableCells(n) : n.head === 'table_cell' ? [n] : []));
  if (cells.length === 0) return;
  // 深色背景用選取高亮色的半透明，淺色背景是 KiCad 的 rgb(170,230,255)（10.0.8 截圖取色）
  const bg = /^#?([0-9a-f]{6})/i.exec(pal.background)?.[1];
  const lum = bg ? (parseInt(bg.slice(0, 2), 16) * 0.3 + parseInt(bg.slice(2, 4), 16) * 0.59 + parseInt(bg.slice(4, 6), 16) * 0.11) / 255 : 1;
  ctx.fillStyle = lum < 0.4 ? pal.selection : 'rgb(170,230,255)';
  ctx.globalAlpha = lum < 0.4 ? 0.45 : 1;
  for (const c of cells) {
    const r = cellRect(c);
    const a = view.toScreen({ x: r.x + off.x, y: r.y + off.y });
    ctx.fillRect(a.x, a.y, r.w * view.scale, r.h * view.scale);
  }
  ctx.globalAlpha = 1;
}

/** 欄寬、列高的把手：只選一個儲存格時，右緣與下緣的中點各有一個黑色方塊（KiCad 10.0.8）；拖曳時改欄寬或列高。 */
let cellDrag: { table: SList; cell: SList; kind: 'col' | 'row'; widths: number[]; heights: number[]; to: Vec2; moved: boolean } | null = null;

function singleCell(): { table: SList; cell: SList } | undefined {
  if (it.tool !== 'select' || it.moving) return undefined;
  const s = cellSelection(state.current.doc.root, it.selection.items());
  return s && s.cells.length === 1 ? { table: s.table, cell: s.cells[0]! } : undefined;
}

function drawCellHandles(): void {
  const s = singleCell();
  if (!s) return;
  ctx.fillStyle = '#000';
  for (const hnd of cellHandles(s.cell)) {
    const v = view.toScreen(hnd.at);
    ctx.fillRect(Math.round(v.x) - 4, Math.round(v.y) - 4, 8, 8);
  }
}

/** 按在把手上就開始拖曳；回傳是否接手。 */
function startCellDrag(world: Vec2): boolean {
  const s = singleCell();
  if (!s) return false;
  const tol = 7 / view.scale;
  const hit = cellHandles(s.cell).find((hnd) => Math.hypot(hnd.at.x - world.x, hnd.at.y - world.y) <= tol);
  if (!hit) return false;
  cellDrag = { ...s, kind: hit.id, widths: columnWidths(s.table), heights: rowHeights(s.table), to: hit.at, moved: false };
  return true;
}

/** 拖曳中直接改節點預覽（resize 只設定絕對尺寸，重複套用不會累積）。 */
function applyCellDrag(d: NonNullable<typeof cellDrag>): void {
  if (d.kind === 'col') resizeColumn(d.table, d.cell, d.to.x);
  else resizeRow(d.table, d.cell, d.to.y);
}

function cellDragTo(world: Vec2): void {
  const d = cellDrag;
  if (!d) return;
  const to = coords.snapPoint(world);
  if (to.x === d.to.x && to.y === d.to.y) return;
  d.to = to;
  d.moved = true;
  applyCellDrag(d);
  rebuildScene();
  draw();
}

function endCellDrag(): void {
  const d = cellDrag;
  cellDrag = null;
  if (!d || !d.moved) return;
  // 還原成拖曳前的尺寸，再用一個復原步驟套用最後的結果
  setSizes(d.table, d.widths, d.heights);
  state.editorFor().ed.edit(d.kind === 'col' ? 'resize column' : 'resize row', d.table, () => applyCellDrag(d));
  it.notify();
  afterInput();
}

/** 點編輯器：選取單一圖形時的把手，以及拖曳中的狀態（拖曳中直接改節點，放開時還原再用一個復原步驟套用）。 */
let pointDrag: { node: SList; id: number; orig: SList; to: Vec2; moved: boolean } | null = null;

function pointEditNode(): SList | undefined {
  if (it.tool !== 'select' || it.moving) return undefined;
  const items = it.selection.items();
  return items.length === 1 && POINT_EDITABLE.has(items[0]!.head) ? items[0] : undefined;
}

function drawPointHandles(): void {
  const node = pointEditNode();
  if (!node) return;
  ctx.fillStyle = pal.background;
  ctx.strokeStyle = pal.notes;
  ctx.lineWidth = 1.5;
  for (const h of pointHandles(node)) {
    const s = view.toScreen(h.at);
    const r = h.kind === 'edge' ? 3 : 4.5;
    ctx.beginPath();
    if (h.kind === 'radius' || h.kind === 'center') ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    else ctx.rect(s.x - r, s.y - r, r * 2, r * 2);
    ctx.fill();
    ctx.stroke();
  }
}

/** 按在把手上就開始拖曳；回傳是否接手。 */
function startPointDrag(world: Vec2): boolean {
  const node = pointEditNode();
  if (!node) return false;
  const tol = 7 / view.scale;
  const hit = pointHandles(node).find((h) => Math.hypot(h.at.x - world.x, h.at.y - world.y) <= tol);
  if (!hit) return false;
  pointDrag = { node, id: hit.id, orig: node.clone(), to: hit.at, moved: false };
  return true;
}

function dragPoint(world: Vec2): void {
  if (!pointDrag) return;
  const to = coords.snapPoint(world);
  if (to.x === pointDrag.to.x && to.y === pointDrag.to.y) return;
  pointDrag.to = to;
  pointDrag.moved = true;
  // 每次從原狀態重算（弧的模式不是單純移動座標，累積套用會漂移）
  pointDrag.node.items.splice(0, pointDrag.node.items.length, ...pointDrag.orig.clone().items);
  movePoint(pointDrag.node, pointDrag.id, to, editPrefs.get().arcMode);
  rebuildScene();
  draw();
}

function endPointDrag(): void {
  const d = pointDrag;
  pointDrag = null;
  if (!d || !d.moved) return;
  d.node.items.splice(0, d.node.items.length, ...d.orig.clone().items);
  const ed = state.editorFor();
  ed.tx('edit point', () => {
    ed.ed.edit('edit point', d.node, () => movePoint(d.node, d.id, d.to, editPrefs.get().arcMode));
    if (ed.autoJunction) ed.updateJunctions({ remove: false });
  });
  it.notify();
  afterInput();
}

/** 圖形工具（矩形、圓、弧、曲線、文字框、表格）的橡皮筋預覽：KiCad 用 Notes 的顏色畫出完成後的樣子。 */
function drawShapePreview(): void {
  const pts = it.previewPts();
  if (pts.length < 2) return;
  const S = (q: Vec2): Vec2 => view.toScreen(q);
  ctx.strokeStyle = COLORS.notes;
  ctx.lineWidth = Math.max(1, 0.1524 * view.scale);
  ctx.beginPath();
  const [a, b, c, d] = pts.map(S) as [Vec2, Vec2, Vec2 | undefined, Vec2 | undefined];
  const rect = (): void => ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  switch (it.tool) {
    case 'rect':
    case 'textbox':
      rect();
      break;
    case 'circle':
      ctx.arc(a.x, a.y, Math.hypot(b.x - a.x, b.y - a.y), 0, Math.PI * 2);
      break;
    case 'arc': {
      if (!c) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        break;
      }
      const m = S(arcMid(pts[0]!, pts[1]!, pts[2]!));
      // 過起點、中點、終點的圓弧（螢幕座標）
      const D = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
      if (Math.abs(D) < 1e-9) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        break;
      }
      const sq = (v: Vec2): number => v.x * v.x + v.y * v.y;
      const ux = (sq(a) * (m.y - b.y) + sq(m) * (b.y - a.y) + sq(b) * (a.y - m.y)) / D;
      const uy = (sq(a) * (b.x - m.x) + sq(m) * (a.x - b.x) + sq(b) * (m.x - a.x)) / D;
      const ang = (v: Vec2): number => Math.atan2(v.y - uy, v.x - ux);
      const a0 = ang(a);
      const a1 = ang(b);
      const am = ang(m);
      const norm = (t: number): number => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const ccw = norm(am - a0) > norm(a1 - a0);
      ctx.arc(ux, uy, Math.hypot(a.x - ux, a.y - uy), a0, a1, ccw);
      break;
    }
    case 'bezier':
      ctx.moveTo(a.x, a.y);
      if (!c) ctx.lineTo(b.x, b.y);
      else ctx.bezierCurveTo(c.x, c.y, (d ?? c).x, (d ?? c).y, b.x, b.y);
      break;
    case 'table': {
      const { cols, rows } = tableDims(pts[0]!, pts[1]!);
      const tl = S({ x: Math.min(pts[0]!.x, pts[1]!.x), y: Math.min(pts[0]!.y, pts[1]!.y) });
      const cw = TABLE_CELL.w * view.scale;
      const rh = TABLE_CELL.h * view.scale;
      for (let i = 0; i <= cols; i++) {
        ctx.moveTo(tl.x + i * cw, tl.y);
        ctx.lineTo(tl.x + i * cw, tl.y + rows * rh);
      }
      for (let j = 0; j <= rows; j++) {
        ctx.moveTo(tl.x, tl.y + j * rh);
        ctx.lineTo(tl.x + cols * cw, tl.y + j * rh);
      }
      setMessage(`Table  ${cols} Columns  ${rows} Rows`);
      break;
    }
    default:
  }
  ctx.stroke();
}

function draw(): void {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = canvas.width / dpr;
  const hgt = canvas.height / dpr;
  ctx.fillStyle = pal.background;
  ctx.fillRect(0, 0, w, hgt);
  if (!scene) return;
  // 移動中，選取的儲存格連同整張表格一起跟著游標（Move／Rotate 是對整張表格作用）
  const moving = it.moving || it.dragOffset.x !== 0 || it.dragOffset.y !== 0;
  const sel = new Set(moving ? it.topItems() : it.selection.items());
  const probe = new Set(probeHighlight);
  // 格點（目前的吸附格點，KiCad 原理圖預設 50 mil；樣式、粗細與最小間距見 Preferences › Display Options）
  if (display.grid) {
    drawGrid(ctx, gridDrawOptions(), { minX: view.x, minY: view.y, maxX: view.x + w / view.scale, maxY: view.y + hgt / view.scale }, it.grid, view.scale, (x, y) => {
      const v = view.toScreen({ x, y });
      return [v.x, v.y];
    });
  }
  const drag = it.dragOffset;
  drawTableSelection(sel, moving ? drag : { x: 0, y: 0 });
  drawImages(sel, drag);
  // 選到整個群組時只畫群組的外框，成員照原本的顏色（移動時一樣跟著游標；rec-sdb2 group-click、repeat-moving）
  const root = state.current.doc.root;
  const quiet = new Set<SList>();
  const groups = root.has('group') ? selectedGroups(root, it.selection.items()) : [];
  if (groups.length > 0) {
    const idx = groupIndex(root);
    for (const g of groups) for (const n of groupLeaves(idx, g)) quiet.add(n);
  }
  for (const p of scene.prims) {
    const src = p.src && (sel.has(p.src) ? p.src : (fieldOwner.get(p.src) ?? p.src));
    const inSel = !!src && sel.has(src);
    const hl = inSel && !quiet.has(src) ? SEL : src && probe.has(src) ? PROBE : undefined;
    drawPrim(p, hl, inSel ? drag : undefined);
  }
  drawDragCollisions();
  drawGroupBoxes(moving ? drag : { x: 0, y: 0 });
  // ERC 標記（KiCad 預設配色：錯誤紅、警告橘；View → Show ERC Errors／Warnings 控制）
  ctx.lineWidth = 2;
  for (const [i, m] of ercMarks.entries()) {
    if (m.sheet !== state.currentIndex || !markVisible(m)) continue;
    const v = view.toScreen(m.pos);
    ctx.lineWidth = i === markerIndex ? 3.5 : 2;
    ctx.strokeStyle = m.severity === 'error' ? pal.ercError : m.severity === 'warning' ? pal.ercWarning : pal.ercExclusion;
    ctx.beginPath();
    ctx.arc(v.x, v.y, 10, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 工具預覽
  drawShapePreview();
  drawPointHandles();
  drawCellHandles();
  ctx.strokeStyle = it.tool === 'bus' ? pal.bus : it.tool === 'gline' ? pal.notes : it.tool === 'rulearea' ? pal.ruleArea : pal.wire;
  ctx.lineWidth = it.tool === 'rulearea' ? 1 : Math.max(1, 0.1524 * view.scale);
  if (it.path.length > 0) {
    ctx.beginPath();
    it.previewPath().forEach((q, i) => {
      const v = view.toScreen(q);
      if (i === 0) ctx.moveTo(v.x, v.y);
      else ctx.lineTo(v.x, v.y);
    });
    // 規則區域：畫的時候是封閉的多邊形，內部淡淡填色、框線 1 px（KiCad 10.0.8 實測），完成後才變成虛線
    if (it.tool === 'rulearea') {
      ctx.closePath();
      ctx.fillStyle = collisionColors(pal.ruleArea).fill;
      ctx.fill();
    }
    ctx.stroke();
  }
  // 游標（KiCad 的 GAL 游標）：在吸附後的位置畫十字，顏色是預設配色的 cursor rgb(15,15,15)、1 px；
  // 小十字長 80 px。選取工具中是「強制顯示」的游標，KiCad 以一半的不透明度畫（KiCad 10.0.8 截圖實測：底色 245 上為 130）
  if (lastMouse && (it.tool !== 'select' || dispPrefs.alwaysCursor !== false)) {
    const c = view.toScreen(it.cursor);
    const x = Math.round(c.x) + 0.5;
    const y = Math.round(c.y) + 0.5;
    ctx.strokeStyle = pal.cursor;
    ctx.globalAlpha = it.tool === 'select' ? 0.5 : 1;
    ctx.lineWidth = 1;
    ctx.beginPath();
    traceCrosshair(ctx, display.crosshair, x, y, w, hgt);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  statusZoom.textContent = `Z ${(view.scale / KICAD_ZOOM_PX_PER_MM).toFixed(2)}`;
  // 瀏覽器測試用：世界座標 → 畫布像素（同 PCB 的 __pcbView）
  (window as unknown as { __schView?: unknown }).__schView = { x: view.x, y: view.y, scale: view.scale };
  if (rubber) {
    const r = rubber;
    const crossing = !zoomArea && r.x1 < r.x0;
    ctx.strokeStyle = crossing ? '#2e9b3f' : '#4c8dff';
    ctx.fillStyle = crossing ? 'rgba(46,155,63,0.12)' : 'rgba(76,141,255,0.12)';
    ctx.lineWidth = 1;
    if (crossing) ctx.setLineDash([4, 3]);
    ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    ctx.setLineDash([]);
  }
  if (lassoPts.length > 1) {
    ctx.strokeStyle = '#4c8dff';
    ctx.fillStyle = 'rgba(76,141,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    lassoPts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  if (measure.active && measure.start && measure.end) {
    const p0 = view.toScreen(measure.start);
    const p1 = view.toScreen(measure.end);
    ctx.strokeStyle = '#e08a00';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    ctx.setLineDash([]);
    const m = measure.metrics(display.units);
    if (m) {
      ctx.font = '12px sans-serif';
      const pad = 4;
      const w = ctx.measureText(m.text).width + pad * 2;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(p1.x + 8, p1.y - 20, w, 18);
      ctx.strokeRect(p1.x + 8, p1.y - 20, w, 18);
      ctx.fillStyle = '#111';
      ctx.fillText(m.text, p1.x + 8 + pad, p1.y - 7);
    }
  }
}

// ───────────── 狀態變更後的重畫 ─────────────

function refresh(): void {
  history.clamp(state.design.sheets.length);
  rebuildScene();
  renderHier();
  renderProps();
  updateTitle();
  queueSearchRefresh();
  queueNetNavRefresh();
  renderMessagePanel();
  renderCoords();
  draw();
}

/** 可寫的磁碟（啟動時向殼層查詢）；位於其他磁碟的檔案在標題顯示 [Read Only]。 */
let writableVolumes: ReadonlySet<string> | null = null;

function updateTitle(): void {
  const doc = state.current.doc;
  const file = state.paths.get(doc) ?? state.current.file;
  const title = schematicTitle({
    file,
    rootFile: state.rootPath,
    namePath: state.current.namePath,
    modified: state.dirty,
    readOnly: !!writableVolumes && onReadOnlyVolume(file, writableVolumes),
    unsaved: state.newDocs.has(doc),
  });
  void webos.setTitle(title).catch(() => undefined);
}

// ───────────── 階層導覽 ─────────────

/** 階層樹中收合的圖紙（依圖紙路徑記住；重新載入設計時沿用）。 */
const hierCollapsed = new Set<string>();

function renderHier(): void {
  clear(hierBox);
  const sheets = state.design.sheets;
  let hideBelow = Infinity; // 收合的圖紙底下（depth 大於這個值）的列不顯示
  sheets.forEach((s, i) => {
    if (s.depth > hideBelow) return;
    hideBelow = Infinity;
    // 與 KiCad 的 Schematic Hierarchy 相同（錄製 schpanes2）：根圖紙用檔名（不含副檔名）、子圖紙用圖紙名稱，
    // 後面加「(page N)」；目前的圖紙粗體並反白、圓點變藍；有子圖紙的列前面有展開箭頭
    const name = s.depth === 0 ? baseName(state.rootPath).replace(/\.kicad_sch$/i, '') : (s.namePath.split('/').filter(Boolean).pop() ?? '');
    const hasKids = (sheets[i + 1]?.depth ?? -1) > s.depth;
    const closed = hasKids && hierCollapsed.has(s.namePath);
    if (closed) hideBelow = s.depth;
    const twist = h('span', { class: `sch-hier-twist${hasKids ? '' : ' leaf'}`, 'aria-hidden': 'true' }, hasKids ? (closed ? '▸' : '▾') : '');
    const label = h('span', { class: 'sch-hier-name' }, `${name} (page ${s.page})`);
    const row = h('div', { class: `sch-hier-row${i === state.currentIndex ? ' cur' : ''}`, tabindex: 0, title: s.file, role: 'treeitem', 'aria-level': String(s.depth + 1), ...(hasKids ? { 'aria-expanded': String(!closed) } : {}) }, twist, h('span', { class: 'sch-hier-dot', 'aria-hidden': 'true' }), label);
    row.style.paddingLeft = `${4 + s.depth * 16}px`;
    const toggle = (): void => {
      if (closed) hierCollapsed.delete(s.namePath);
      else hierCollapsed.add(s.namePath);
      renderHier();
    };
    twist.addEventListener('click', (e) => {
      if (!hasKids) return;
      e.stopPropagation();
      toggle();
    });
    row.addEventListener('click', () => gotoSheet(i));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') gotoSheet(i);
      else if (hasKids && ((e.key === 'ArrowLeft' && !closed) || (e.key === 'ArrowRight' && closed))) toggle();
    });
    hierBox.append(row);
  });
  if (state.dirty) hierBox.append(h('div', { class: 'muted sch-small' }, `未儲存：${state.dirtyDocs().length} 個檔案`));
}

const history = new SheetHistory();

/** 切換圖紙；`record` 為 false 時不記入導覽歷史（上一頁／下一頁本身）。 */
function gotoSheet(i: number, fit = true, record = true): void {
  if (i === state.currentIndex && scene) return;
  if (i < 0 || i >= state.design.sheets.length) return;
  if (record && scene) history.visit(state.currentIndex);
  state.currentIndex = i;
  it.cancel();
  it.selection.clear();
  rebuildScene();
  if (fit) fitView();
  refresh();
}

/** View → Zoom to Selected Objects：放大到選取物件的範圍。 */
function zoomToSelection(): void {
  if (!scene) return;
  let box: { minX: number; minY: number; maxX: number; maxY: number } | undefined;
  for (const n of it.selection.items()) {
    const b = nodeBounds(scene, n);
    if (!b) continue;
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  if (!box) return;
  const r = canvas.getBoundingClientRect();
  view.fit(box, r.width, r.height);
  draw();
}

/** Inspect → Previous／Next Marker：跳到上／下一個看得到的 ERC 標記（換頁並置中），狀態列顯示違規說明。 */
function stepMarker(dir: 1 | -1): void {
  const n = ercMarks.length;
  for (let k = 1; k <= n; k++) {
    const i = (((markerIndex < 0 && dir < 0 ? 0 : markerIndex) + dir * k) % n + n) % n;
    const m = ercMarks[i]!;
    if (!markVisible(m)) continue;
    markerIndex = i;
    jumpTo(m.sheet, undefined, m.pos);
    setMessage(m.text);
    return;
  }
}

/**
 * Zoom to Fit（Home；開檔與換頁時也是）＝整張圖紙，四周留白與 KiCad 相同（縮放再除以 1.1；KiCad 10 實測 A4 在 1023 px 寬的畫布上是 Z 0.87）；
 * Zoom to Objects（Ctrl+Home）＝全部物件。
 */
function fitView(target: 'page' | 'objects' = 'page'): void {
  const r = canvas.getBoundingClientRect();
  const paper = { minX: 0, minY: 0, maxX: scene?.paper[0] ?? 297, maxY: scene?.paper[1] ?? 210 };
  if (target === 'objects' && scene?.bounds) view.fit(scene.bounds, r.width, r.height);
  else view.fit(paper, r.width, r.height, 0, 1 / 1.1);
  draw();
}

function jumpTo(sheetIndex: number, node: SList | undefined, pos?: Vec2): void {
  gotoSheet(sheetIndex, false);
  if (node) it.selection.select(node);
  const r = canvas.getBoundingClientRect();
  const b = node && scene ? nodeBounds(scene, node) : undefined;
  if (b) {
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    view.scale = Math.max(view.scale, 6);
    view.x = cx - r.width / 2 / view.scale;
    view.y = cy - r.height / 2 / view.scale;
  } else if (pos) {
    view.x = pos.x - r.width / 2 / view.scale;
    view.y = pos.y - r.height / 2 / view.scale;
  }
  refresh();
}

// ───────────── 屬性面板與放置對話框 ─────────────

/** KiCad 的 Properties 面板：選取物件的種類與欄位（apps/schematic/props.ts）。 */
function renderProps(): void {
  const g = soleGroup();
  if (g) {
    // 群組（rec-sdb1 place-moving：標題 Group、Group Properties 底下只有 Name）
    const ed = state.editorFor();
    const row = rowMaker(() => it.notify());
    propGrid.show('Group', [{ name: 'Group Properties', rows: [row('Name', 'text', groupName(g), (v) => ed.ed.edit('rename group', g, () => setGroupName(g, String(v))))] }]);
    return;
  }
  const { title, groups } = selectionProps(it.selection.items(), { ed: state.editorFor(), doc: state.current.doc, changed: () => it.notify() });
  propGrid.show(title, groups);
}

/** 只選了一個群組（整組）時的群組。 */
function soleGroup(): SList | undefined {
  const tops = selectionTops(state.current.doc.root, it.selection.items());
  return tops.length === 1 && tops[0]!.head === 'group' ? tops[0] : undefined;
}

interface PlaceField {
  label: string;
  value: string;
  choices?: readonly string[];
}

/**
 * 簡化的放置對話框（圖紙名稱與檔名、Choose Power Symbol）：KiCad 對話框框架的外觀，只有必要的欄位。
 * OK 或 Enter 回傳各欄位的值，Cancel／Esc 回傳 null。
 */
async function placeDialog(title: string, fields: readonly PlaceField[]): Promise<string[] | null> {
  const d = new KiDialog({ title, units: () => display.units });
  const ctls = fields.map((f) => (f.choices ? new ChoiceCtrl(d, f.choices, f.value) : new TextCtrl(d, f.value)));
  d.body.append(formGrid('auto minmax(260px, 1fr)', ...fields.flatMap((f, i) => [kdLabel(f.label), ctls[i]!.el])));
  const ok = await d.show();
  return ok ? ctls.map((c) => c.value ?? '') : null;
}

/** 放置前要先填對話框的工具（KiCad：標籤、文字點下去先開屬性對話框；圖紙拉完外框後開 Sheet Properties）。 */
function needsPlaceDialog(): boolean {
  return ['label', 'global', 'hier', 'directive', 'text'].includes(it.tool) || (it.tool === 'sheet' && it.drawingSheet) || ((it.tool === 'textbox' || it.tool === 'table') && it.shapeCompletes);
}

const PLACE_TITLES: Record<string, string> = { label: 'Place Label', global: 'Place Global Label', hier: 'Place Hierarchical Label', directive: 'Place Directive Label', text: 'Place Text', textbox: 'Draw Text Box', table: 'Draw Table' };

async function placeWithDialog(w: Vec2): Promise<void> {
  const prm = it.params;
  const tool = it.tool;
  if (tool === 'sheet') {
    const r = await placeDialog('Sheet Properties', [
      { label: 'Sheet name:', value: prm.sheetName },
      { label: 'Sheet file:', value: prm.sheetFile },
    ]);
    if (r) {
      prm.sheetName = r[0]!;
      prm.sheetFile = /\.kicad_sch$/i.test(r[1]!) ? r[1]! : `${r[1]}.kicad_sch`;
    } else it.cancel();
    canvas.focus();
    if (r && it.tool === tool && r[0]!.trim() !== '') it.click(w);
    afterInput();
    return;
  }
  // KiCad：先放下物件、開它的屬性對話框；OK 才算放置（一個復原步驟），Cancel 收回
  const ed = state.editorFor();
  const doc = state.current.doc;
  const before = new Set(doc.root.items);
  ed.history.begin(PLACE_TITLES[tool] ?? 'Place');
  it.click(w);
  const node = doc.root.items.find((x): x is SList => typeof x === 'object' && x !== null && 'head' in x && !before.has(x));
  let keep = false;
  if (node) {
    afterInput();
    const ok = (await editProperties([node], dialogCtx())) === true;
    const text = node.argText(0) ?? '';
    // 表格按 OK 就保留；文字框沒有文字時不留下（KiCad 相同）
    keep = ok && (tool === 'directive' || tool === 'table' || text.trim() !== '');
    if (keep && tool !== 'directive' && tool !== 'table' && tool !== 'textbox') prm.text = text;
  }
  if (keep) ed.history.commit();
  else ed.history.rollback();
  if (tool === 'table') setMessage('');
  it.notify();
  canvas.focus();
  afterInput();
}

// ───────────── 符號選擇（Choose Symbol／Choose Power Symbol，D12A-46） ─────────────

const HISTORY_KEY = { symbol: 'webos.schematic.symbolHistory', power: 'webos.schematic.powerHistory' } as const;
const PLACE_OPTS_KEY = 'webos.schematic.placeOptions';
/** 沒有官方庫（示範模式、WEBOS_KICAD_LIBS=none）時 Choose Power Symbol 的內建電源符號。 */
const BUILTIN_POWER = ['GND', 'VCC', '+5V', '+3V3', '+12V', 'VDD', 'PWR_FLAG'];

const readPlaceOpts = (): { repeat: boolean; allUnits: boolean } => {
  try {
    const v = JSON.parse(localStorage.getItem(PLACE_OPTS_KEY) ?? '{}') as { repeat?: unknown; allUnits?: unknown };
    return { repeat: v.repeat === true, allUnits: v.allUnits !== false };
  } catch {
    return { repeat: false, allUnits: true };
  }
};

/** 選擇器的資料：庫表中的庫（已載入的庫直接讀，官方庫用索引）、最近使用、目前設計中已放置的符號。 */
async function chooserSource(power: boolean): Promise<ChooserSource> {
  const libs = await state.loadSymbolLibraries(io);
  const indexed = await state.indexedSymbols(io);
  const byLib = new Map<string, ChooserSymbol[]>();
  const all = new Map<string, ChooserSymbol>();
  const add = (s: ChooserSymbol): void => {
    if (power && !s.power) return;
    if (!byLib.has(s.lib)) byLib.set(s.lib, []);
    byLib.get(s.lib)!.push(s);
    all.set(libIdOf(s), s);
  };
  for (const [nick, lib] of libs)
    for (const node of lib.symbolNodes()) {
      const name = node.argText(0) ?? '';
      add({ ...symbolInfo(nick, lib.resolve(name) ?? node), name, extends: node.text('extends') });
    }
  for (const s of indexed) if (!libs.has(s.lib)) add({ lib: s.lib, name: s.name, desc: s.description, keywords: s.keywords, units: s.units, power: s.power, extends: s.extends });
  const builtin = power && byLib.size === 0;
  if (builtin) for (const n of BUILTIN_POWER) add({ lib: 'power', name: n, desc: n === 'PWR_FLAG' ? 'Special symbol for telling ERC where power comes from' : `Power symbol creates a global label with name "${n}"`, keywords: 'global power', units: 1, power: true });
  // 已嵌入在原理圖中的符號（庫裡沒有的也列在 Already Placed）
  const embedded = (id: string): SList | undefined => {
    for (const sh of state.design.sheets) {
      const n = sh.doc.libSymbolNode(id);
      if (n) return n;
    }
    return undefined;
  };
  const known = (id: string): ChooserSymbol | undefined => {
    const s = all.get(id);
    if (s) return s;
    const node = embedded(id);
    if (!node) return undefined;
    const i = id.indexOf(':');
    const info = { ...symbolInfo(id.slice(0, i), node), name: id.slice(i + 1) };
    return power && !info.power ? undefined : info;
  };
  const placed = new Map<string, ChooserSymbol>();
  for (const sh of state.design.sheets)
    for (const n of sh.doc.symbolNodes()) {
      const id = n.text('lib_id') ?? '';
      const k = !placed.has(id) ? known(id) : undefined;
      if (k) placed.set(id, k);
    }
  const history = parseHistory(localStorage.getItem(HISTORY_KEY[power ? 'power' : 'symbol']));
  const recent = history.map((e) => known(e.libId)).filter((x): x is ChooserSymbol => !!x);
  return {
    libs: [...byLib].map(([name, symbols]) => ({ name, desc: builtin ? 'Power symbols' : (state.symLibInfo.get(name)?.descr ?? ''), symbols })),
    recent,
    recentUnits: new Map(history.filter((e) => e.unit).map((e) => [e.libId, e.unit!])),
    placed: [...placed.values()],
    async load(s) {
      const id = libIdOf(s);
      if (builtin) return makePowerSymbol(s.name, s.name === 'PWR_FLAG' ? 'flag' : undefined);
      if (state.symLibInfo.has(s.lib) || libs.has(s.lib)) {
        const r = (await state.symbolLibrary(io, s.lib)).resolve(s.name);
        if (r) return r;
      }
      return embedded(id);
    },
  };
}

/** KiCad 的 Place Symbol／Place Power Symbol：先開選擇器；取消就結束工具回到選取。 */
async function pickSymbol(power = false): Promise<void> {
  const tool = power ? 'power' : 'symbol';
  setMessage('載入符號庫…');
  let source: ChooserSource;
  try {
    source = await chooserSource(power);
  } catch (e) {
    setMessage('');
    return void (await alertDialog('無法載入符號庫', errorText(e)));
  }
  setMessage(state.hasGlobalLibraries ? '' : 'KiCad 官方函式庫尚未下載（部署時由 kicad-libs 下載到 kicad: 磁碟）；目前只有專案庫與已放置的符號');
  const r = await chooseSymbol({ power, source, ...readPlaceOpts() });
  canvas.focus();
  if (!r) {
    if (it.tool === tool && !it.params.symbol) setTool('select');
    return;
  }
  localStorage.setItem(PLACE_OPTS_KEY, JSON.stringify({ repeat: r.repeat, allUnits: r.allUnits }));
  const libId = libIdOf(r.sym);
  const key = HISTORY_KEY[power ? 'power' : 'symbol'];
  localStorage.setItem(key, JSON.stringify(pushHistory(parseHistory(localStorage.getItem(key)), { libId, unit: r.unit })));
  const multi = r.sym.units > 1;
  it.params.symbol = { libId, libSymbol: r.libSymbol, unit: r.unit ?? (multi ? 1 : undefined), units: r.sym.units, allUnits: multi && r.unit === undefined && r.allUnits, repeat: r.repeat, firstUnit: r.unit ?? (multi ? 1 : undefined) };
  it.setTool(tool);
  syncToolUi();
}

// ───────────── ERC ─────────────

function runErcPanel(): void {
  const res = state.runErc();
  ercItems = res.items;
  ercMarks = res.items.flatMap((i) => i.violation.items.slice(0, 1).map((x) => ({ sheet: x.sheet?.index ?? 0, pos: x.pos, severity: i.violation.severity, text: i.violation.description })));
  markerIndex = -1;
  renderErc();
  draw();
}

let ercDialog: HTMLDialogElement | null = null;

/**
 * KiCad 的 Inspect → Electrical Rules Checker（DIALOG_ERC）：非 modal 的視窗，開著時仍可在畫布上操作；
 * 點違規項目跳到該位置。「整理接點」（依規則補齊／清除接點）也放在這裡。
 */
function openErcDialog(): void {
  if (!ercDialog) {
    const junctions = h('button', { type: 'button', title: '依規則補齊／清除接點', onclick: () => {
      const r = state.editorFor().updateJunctions();
      it.notify();
      setMessage(`接點：新增 ${r.added}、刪除 ${r.removed}`);
    } }, '整理接點');
    const dlg = h('dialog', { class: 'dlg sch-erc-dialog', 'aria-label': 'Electrical Rules Checker' });
    const close = (): void => {
      dlg.close();
      canvas.focus();
    };
    dlg.append(h('div', { class: 'sch-dlg-body' }, h('h2', {}, 'Electrical Rules Checker'), ercBox, h('div', { class: 'dlg-buttons' }, junctions, h('button', { type: 'button', onclick: close }, 'Close'))));
    // 視窗裡的按鍵不交給編輯器的快捷鍵；Esc 關閉
    dlg.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
      }
    });
    document.body.append(dlg);
    ercDialog = dlg;
  }
  renderErc();
  if (!ercDialog.open) ercDialog.show();
}

function renderErc(): void {
  clear(ercBox);
  const errors = ercItems.filter((i) => i.violation.severity === 'error').length;
  ercBox.append(
    h('div', { class: 'sch-row' }, h('button', { type: 'button', class: 'primary', onclick: runErcPanel }, '執行 ERC'), h('span', { class: 'muted' }, ercItems.length ? `${errors} 個錯誤、${ercItems.length - errors} 個警告` : '尚未執行')),
  );
  const list = h('div', { class: 'sch-list' });
  const types = new Map<string, number>();
  for (const i of ercItems) types.set(i.violation.type, (types.get(i.violation.type) ?? 0) + 1);
  if (types.size > 0) ercBox.append(h('div', { class: 'muted sch-small' }, [...types].map(([t, n]) => `${t}:${n}`).join('  ')));
  ercItems.slice(0, 500).forEach((e) => {
    const v = e.violation;
    const row = h('div', { class: `sch-list-row sch-erc-${v.severity}`, tabindex: 0, title: v.items.map((x) => x.description).join('\n') }, h('div', {}, e.label), h('div', { class: 'muted sch-small' }, `${v.type} · ${v.sheet.namePath}`));
    const go = (): void => {
      const target = v.items[0];
      jumpTo(target?.sheet?.index ?? v.sheet.index, target?.node, target?.pos);
      if (v.items.length > 1) it.selection.replace(v.items.map((x) => x.node).filter((n): n is SList => !!n && state.design.sheets[target?.sheet?.index ?? 0]?.doc === state.current.doc));
      draw();
    };
    row.addEventListener('click', go);
    row.addEventListener('keydown', (ev) => (ev.key === 'Enter' ? go() : undefined));
    list.append(row);
  });
  ercBox.append(list);
}

// ───────────── 註記、BOM／匯出、搜尋 ─────────────

function annotateDialog(): void {
  const scope = select([['all', '整個階層'], ['sheet', '目前圖紙']], 'all');
  const mode = select([['incremental', '只編號尚未編號的'], ['reset', '全部重新編號']], 'incremental');
  const order = select([['x-then-y', '先 X 再 Y'], ['y-then-x', '先 Y 再 X']], 'x-then-y');
  const start = h('input', { type: 'text', value: '1' });
  const sheetStart = select([['none', '不分圖紙'], ['x100', '每張圖紙從 頁碼×100 開始'], ['x1000', '每張圖紙從 頁碼×1000 開始']], 'none');
  const out = h('div', { class: 'muted' });
  const options = (): Parameters<typeof planAnnotation>[1] => ({ scope: scope.value as 'all' | 'sheet', sheet: state.current, mode: mode.value as 'incremental' | 'reset', order: order.value as 'x-then-y', startNumber: Math.max(1, Number(start.value) || 1), sheetStart: sheetStart.value as 'none' });
  const preview = (): void => {
    const ch = planAnnotation(state.design, options());
    const p = findReferenceProblems(state.design);
    out.textContent = `將變更 ${ch.length} 個參考編號；目前重複 ${p.duplicates.length} 組、未編號 ${p.unannotated.length} 個。${ch.slice(0, 8).map((c) => `${c.from}→${c.to}`).join('  ')}`;
  };
  for (const el of [scope, mode, order, sheetStart]) el.addEventListener('change', preview);
  start.addEventListener('input', preview);
  preview();
  openModal('註記（編號）', h('div', { class: 'sch-col' }, field('範圍', scope), field('模式', mode), field('排序', order), field('起始號碼', start), field('圖紙編號', sheetStart), out), [
    { label: '取消' },
    {
      label: '套用',
      kind: 'primary',
      onClick: () => {
        const ch = planAnnotation(state.design, options());
        applyAnnotation(ch, state.editorOfDoc);
        it.notify();
        setMessage(`已註記 ${ch.length} 個符號`);
      },
    },
  ]);
}

async function writeOut(name: string, data: string | Uint8Array): Promise<void> {
  const path = `${state.dir}${state.dir.endsWith('/') ? '' : '/'}${name}`;
  if (typeof data === 'string') await io.writeText(path, data);
  else await (io as FileIO & { writeBytes?: (p: string, d: Uint8Array) => Promise<void> }).writeBytes?.(path, data);
  setMessage(`已寫出 ${path}`);
}

function exportDialog(): void {
  const grouped = checkbox('依 Value＋Footprint 分組', true);
  const fields = h('input', { type: 'text', value: 'Reference,Value,Footprint,QUANTITY,DNP' });
  const dnp = checkbox('排除 DNP', false);
  const pre = h('pre', { class: 'sch-pre' });
  const bom = (): ReturnType<typeof buildBom> =>
    buildBom(state.design, { groupBy: grouped.input.checked ? ['Value', 'Footprint'] : [], fields: fields.value.split(',').map((s) => s.trim()).filter(Boolean), labels: undefined, excludeDnp: dnp.input.checked });
  const refresh2 = (): void => {
    const b = bom();
    pre.textContent = bomToCsv(b).split('\n').slice(0, 40).join('\n') + (b.rows.length > 39 ? `\n… 共 ${b.rows.length} 列` : '');
  };
  grouped.input.addEventListener('change', refresh2);
  dnp.input.addEventListener('change', refresh2);
  fields.addEventListener('input', refresh2);
  refresh2();
  const stem = stemOf(state.rootPath);
  const run = (fn: () => Promise<void>): (() => false) => () => {
    void fn().catch((e) => setMessage(errorText(e), true));
    return false;
  };
  // 網表格式與副檔名（與 KiCad 的「Export Netlist」對話框相同）
  const NETLIST_FORMATS: [NetlistFormat, string, string][] = [
    ['kicadsexpr', 'KiCad', 'net'],
    ['kicadxml', 'KiCad XML', 'xml'],
    ['orcadpcb2', 'OrcadPCB2', 'net'],
    ['allegro', 'Allegro', 'alg'],
    ['pads', 'PADS', 'asc'],
    ['cadstar', 'CADSTAR', 'frp'],
  ];
  const netlistFormat = h('select', { class: 'kui-tb-control' }, ...NETLIST_FORMATS.map(([id, label, ext]) => h('option', { value: id }, `${label}（.${ext}）`)));
  openModal(
    '匯出',
    h('div', { class: 'sch-col' }, h('div', { class: 'sch-title' }, 'BOM'), grouped.el, dnp.el, field('欄位（逗號分隔）', fields), pre, field('網表格式', netlistFormat), h('div', { class: 'muted sch-small' }, '輸出檔案寫入專案資料夾。')),
    [
      { label: '儲存 BOM（CSV）', onClick: run(() => writeOut(`${stem}-bom.csv`, bomToCsv(bom()))) },
      {
        label: '匯出網表',
        onClick: run(async () => {
          const [format, , ext] = NETLIST_FORMATS.find(([id]) => id === (netlistFormat as HTMLSelectElement).value) ?? NETLIST_FORMATS[0]!;
          const table = await io.readText(joinPath(state.dir, 'sym-lib-table')).then((t) => LibTable.parse(t).entries(), () => []);
          return writeOut(`${stem}.${ext}`, exportNetlist(state.design, { format, source: state.rootPath, symLibTable: table.map((e) => ({ name: e.name, uri: e.uri })) }));
        }),
      },
      { label: '目前圖紙 SVG', onClick: run(() => writeOut(`${stem}-${(state.current.namePath.split('/').filter(Boolean).pop() ?? 'root')}.svg`, sceneToSvg(buildScene(state.current.doc, sheetOptions(state.current))))) },
      { label: 'PDF（全部圖紙）', onClick: run(() => writeOut(`${stem}.pdf`, exportPdf(state.design))) },
      { label: '關閉' },
    ],
    { wide: true },
  );
}

// ───────────── 訊息面板 ─────────────

/** 專案只有預設網路類別時回傳 'Default'；有自訂類別或指派時回傳 undefined（解析尚未支援，不亂填）。 */
function defaultNetclass(): string | undefined {
  const net = state.project?.get('net_settings') as { classes?: unknown[]; netclass_patterns?: unknown[]; netclass_assignments?: object | null } | undefined;
  const custom = (net?.classes?.length ?? 0) > 1 || (net?.netclass_patterns?.length ?? 0) > 0 || Object.keys(net?.netclass_assignments ?? {}).length > 0;
  return custom ? undefined : 'Default';
}

/** 游標座標與格點欄位（滑鼠移動以外的時機：開檔、切換單位）。 */
function renderCoords(): void {
  // 與 KiCad 相同：顯示吸附到格點的游標位置
  const fc = coords.formatCoords(snapPoint(cursorWorld(), it.snapStep()), display.units);
  statusCursor.textContent = fc.abs;
  statusRel.textContent = fc.rel;
  statusGrid.textContent = fc.grid;
}

function renderMessagePanel(): void {
  const items = it.selection.items();
  // 群組：Group 名稱、Members 成員數（rec-sdb1 place-moving：「Group blk1｜Members 4」）
  const g = soleGroup();
  if (g) return messagePanel.set([['Group', groupName(g)], ['Members', String(groupMembers(g).length)]]);
  messagePanel.set(items.length === 1 ? messageFields(items[0]!, { sheet: state.current, projectName: state.projectName, graph: () => state.getGraph(), netclass: defaultNetclass(), length: lengthText }) : []);
}

// ───────────── 尋找與搜尋面板 ─────────────

const SEARCH_KEY = 'webos.schematic.search';
let finder: Finder;
let searchPane: SearchPane<SearchRow & { cells: string[] }>;
let searchQueued = false;

const searchVisible = (): boolean => !searchPane.el.hidden;

function setSearchVisible(on: boolean): void {
  searchPane.el.hidden = !on;
  localStorage.setItem(SEARCH_KEY, on ? '1' : '0');
  if (on) {
    searchPane.refresh();
    searchPane.input.focus();
  } else canvas.focus();
  actions.notify();
  requestAnimationFrame(resize);
}

/** 文件改變後更新面板（同一輪內的多次變更只更新一次）。 */
function queueSearchRefresh(): void {
  if (!searchPane || !searchVisible() || searchQueued) return;
  searchQueued = true;
  queueMicrotask(() => {
    searchQueued = false;
    searchPane.refresh();
  });
}

let netNavQueued = false;

/** Net Navigator 顯示中才在編輯後更新（同一輪的多次變更合併成一次）。 */
function queueNetNavRefresh(): void {
  if (!netNav || !dock?.isVisible('netnav') || netNavQueued) return;
  netNavQueued = true;
  queueMicrotask(() => {
    netNavQueued = false;
    netNav.refresh();
  });
}

/**
 * Net Navigator 點選物件（KiCad 實測）：需要時換到該圖紙（整頁置中），物件不在畫面內才平移到中央，縮放不變。
 * KiCad 只把游標移到物件上、不選取；WebOS 的游標就是滑鼠，所以改為選取物件，讓它看得出來。
 */
function focusNavItem(item: NavItem): void {
  if (item.sheetIndex !== state.currentIndex) gotoSheet(item.sheetIndex, true);
  it.selection.select(item.node);
  const b = scene ? nodeBounds(scene, item.node) : undefined;
  if (b) {
    const r = canvas.getBoundingClientRect();
    const w = r.width / view.scale;
    const hgt = r.height / view.scale;
    if (b.minX < view.x || b.maxX > view.x + w || b.minY < view.y || b.maxY > view.y + hgt) {
      view.x = (b.minX + b.maxX) / 2 - w / 2;
      view.y = (b.minY + b.maxY) / 2 - hgt / 2;
    }
  }
  refresh();
}

/** 選取的導線、匯流排、標籤等所在的網路名稱（Find in Net Navigator 用）；符號與其他物件沒有單一網路，回傳 undefined。 */
function selectedNetName(): string | undefined {
  const sel = [...it.selection.items()];
  if (sel.length !== 1) return undefined;
  const node = sel[0]!;
  const g = state.getGraph();
  const sub = g.subs.find((s) => s.sheet.index === state.currentIndex && s.items.some((i) => i.node === node && i.kind !== 'pin'));
  return sub ? navNetName(g, sub.net, () => designConnectivity(state.design)) : undefined;
}

function lengthText(mm: number): string {
  const [v, unit] = display.units === 'mm' ? [mm, 'mm'] : display.units === 'in' ? [mm / 25.4, 'in'] : [mm / 0.0254, 'mils'];
  return `${Math.round(v * 1e4) / 1e4} ${unit}`;
}

function paneRows(tab: string): (SearchRow & { cells: string[] })[] {
  return searchRows(state.design, tab as SearchTab).map((r) => ({ ...r, cells: [...r.cells, r.page, r.at ? lengthText(r.at.x) : '', r.at ? lengthText(r.at.y) : ''] }));
}

function buildSearch(): void {
  searchPane = new SearchPane({
    tabs: SEARCH_TABS.map((t) => ({ id: t.id, title: t.title, columns: [...t.columns, 'Page', 'X', 'Y'] })),
    rows: paneRows,
    select: (r) => jumpTo(r.sheet.index, r.node),
    activate: (r) => {
      jumpTo(r.sheet.index, r.node);
      void openPropertiesDialog();
    },
    close: () => setSearchVisible(false),
  });
  searchPane.el.hidden = localStorage.getItem(SEARCH_KEY) !== '1';
  if (searchVisible()) searchPane.refresh();
  finder = new Finder({
    design: () => state.design,
    currentSheet: () => state.currentIndex,
    selection: () => [...it.selection.items()],
    jump: (hit) => jumpTo(hit.sheet.index, hit.node.head === 'pin' ? undefined : hit.node),
    editorOfDoc: (d) => state.editorOfDoc(d),
    edited: () => it.notify(),
    message: (t) => setMessage(t),
  });
}

function showFind(replace: boolean): void {
  openFindDialog({ finder, replace, showSearchPanel: () => setSearchVisible(true), onClose: () => canvas.focus() });
}

// ───────────── 儲存 ─────────────

/** 寫出有變更的文件。自動儲存遇到外部改動或唯讀磁碟時放棄；手動儲存會先詢問。 */
async function save(auto = false): Promise<void> {
  try {
    if (!state.dirty) return auto ? undefined : setMessage('沒有未儲存的變更');
    if (auto && writableVolumes && onReadOnlyVolume(state.rootPath, writableVolumes)) return;
    if (webos.embedded) {
      const dirty = state.dirtyDocs().flatMap((d) => state.paths.get(d) ?? []);
      const changed = await guard.watcher.changed(dirty);
      if (changed.length) {
        if (auto) return setMessage(`未自動儲存：${changed.map(baseName).join('、')} 已被其他程式修改`, true);
        if (!(await confirmDialog('檔案已被其他程式修改', `${changed.map(baseName).join('、')} 在載入後變更過，仍要覆蓋嗎？`, '覆蓋', true))) return;
      }
    }
    const written = await guard.own(async () => {
      const w = await state.save(io);
      if (webos.embedded) await guard.watcher.track(...w);
      return w;
    });
    setMessage(`${auto ? '已自動儲存' : '已儲存'} ${written.length} 個檔案`);
    refresh();
    if (written.length) await guard.backup(state.dir, state.projectName);
  } catch (e) {
    setMessage(`儲存失敗：${errorText(e)}`, true);
  }
}

/** Preferences › Manage Symbol Libraries…：全域表（使用者的 `user:/.config/kicad/10.0/sym-lib-table`，沒有時以官方範本為底）與專案表。 */
async function manageSymbolLibraries(): Promise<void> {
  const load = async (path: string): Promise<LibTable | null> => io.readText(path).then((t) => LibTable.parse(t), () => null);
  const projectPath = joinPath(state.dir, 'sym-lib-table');
  const globalTable = (await load(USER_SYM_LIB_TABLE)) ?? (await load(GLOBAL_SYM_LIB_TABLE)) ?? LibTable.create('sym');
  const projectTable = (await load(projectPath)) ?? LibTable.create('sym');
  const template = async (): Promise<readonly LibEntry[] | null> => (await load(GLOBAL_SYM_LIB_TABLE))?.entries() ?? null;
  const res = await openLibTables({
    title: 'Symbol Libraries',
    tabs: [
      { title: 'Global Libraries', entries: globalTable.entries(), reset: template },
      { title: 'Project Specific Libraries', entries: projectTable.entries() },
    ],
    substitutions: [...Object.entries(KICAD_PATH_VARS).filter(([k]) => k.includes('SYMBOL')), ['KIPRJMOD', state.dir.replace(/\/+$/, '')]],
    pickLibrary: () => fileDialog({ title: 'Select Library', mode: 'open', fs: dialogFs(), dir: state.dir, filters: [{ label: 'KiCad symbol library files (*.kicad_sym)', patterns: ['*.kicad_sym'] }], places: placesFor() }),
  });
  canvas.focus();
  if (!res) return;
  try {
    globalTable.setEntries(res[0]!);
    projectTable.setEntries(res[1]!);
    if (res[0]!.length || (await load(USER_SYM_LIB_TABLE))) await io.writeText(USER_SYM_LIB_TABLE, globalTable.serialize());
    if (res[1]!.length || (await load(projectPath))) await io.writeText(projectPath, projectTable.serialize());
    state.resetLibraries();
    await state.loadSymbolLibraries(io).catch(() => undefined);
    setMessage('符號庫表已更新');
  } catch (e) {
    setMessage(`無法儲存庫表：${errorText(e)}`, true);
  }
}

/** Schematic Setup…：Text Variables（專案檔）與 Embedded Files（原理圖）兩頁。 */
async function schematicSetup(): Promise<void> {
  const root = state.current.doc.root;
  const res = await openSchematicSetup({
    textVars: state.project?.textVariables() ?? new Map(),
    embedded: listEmbedded(root).map((f) => [f.name, embedRef(f.name)] as const),
    embedFonts: embedFontsOn(root),
  });
  canvas.focus();
  if (!res) return;
  const old = state.project?.textVariables() ?? new Map<string, string>();
  if (old.size !== res.textVars.size || [...res.textVars].some(([k, v]) => old.get(k) !== v)) {
    state.project ??= ProjectDoc.create(state.projectPath.split('/').pop() ?? 'project.kicad_pro');
    state.project.set(['text_variables'], Object.fromEntries(res.textVars));
    state.projectDirty = true;
  }
  if (res.removedFiles.length || res.embedFonts !== embedFontsOn(root)) {
    const ed = state.editorFor();
    ed.ed.edit('schematic setup', root, () => {
      for (const n of res.removedFiles) removeEmbedded(root, n);
      setEmbedFonts(root, res.embedFonts);
    });
    it.notify();
  }
  rebuildScene();
  refresh();
  setMessage('已更新 Schematic Setup（文字變數在儲存時寫入專案檔）');
}

/** Page Settings…：紙張、標題欄、圖框檔；Export to other sheets 套用到專案的其他圖紙。圖框檔寫在 `.kicad_pro`。 */
async function pageSettings(): Promise<void> {
  const inst = state.current;
  const sheets = state.design.sheets;
  const res = await openPageSettings({ info: readPage(inst.doc), drawingSheetFile: String(state.project?.get('schematic', 'page_layout_descr_file') ?? ''), page: Number(inst.page) || sheets.indexOf(inst) + 1, pageCount: sheets.length,
    // 瀏覽：專案資料夾內的檔案存成相對路徑（KiCad 的做法），其他的存完整路徑
    browse: async () => {
      const cur = state.drawingSheetFile();
      const path = await fileDialog({ title: 'Drawing Sheet File', mode: 'open', fs: dialogFs(), dir: cur ? parentOf(cur) : state.dir, filters: [{ label: 'Drawing sheet files (*.kicad_wks)', patterns: ['*.kicad_wks'] }], places: placesFor() });
      const base = state.dir.endsWith('/') ? state.dir : state.dir + '/';
      return path === null ? null : path.startsWith(base) ? path.slice(base.length) : path;
    },
  });
  canvas.focus();
  if (!res) return;
  const sheetRef = res.drawingSheetFile;
  const before = String(state.project?.get('schematic', 'page_layout_descr_file') ?? '');
  if (sheetRef !== before) {
    state.project ??= ProjectDoc.create(state.projectPath.split('/').pop() ?? 'project.kicad_pro');
    if (sheetRef) state.project.set(['schematic', 'page_layout_descr_file'], sheetRef);
    else state.project.delete('schematic', 'page_layout_descr_file');
    state.projectDirty = true;
    await state.loadDrawingSheet(io);
    if (sheetRef && state.drawingSheet === undefined) setMessage(`找不到圖框檔 ${sheetRef}，改用內建圖框`, true);
  }
  const ed = state.editorFor(inst);
  ed.tx('page settings', () => {
    ed.ed.edit('page settings', inst.doc.root, () => writePage(inst.doc, res.info));
    for (const other of sheets) {
      if (other === inst || !res.exports.size) continue;
      state.editorFor(other).ed.edit('page settings', other.doc.root, () => writePage(other.doc, res.info, res.exports));
    }
  });
  it.notify();
  rebuildScene();
  refresh();
}

/** 從磁碟重新載入整個原理圖（保留目前圖紙與檢視；復原歷史清空，與 KiCad 的重新載入相同）。 */
async function reload(): Promise<void> {
  try {
    const sheet = state.current.instancePath;
    const next = await loadProject(io, state.rootPath);
    const tool = it.tool;
    it.cancel();
    state = next;
    const i = state.design.sheets.findIndex((s) => s.instancePath === sheet);
    if (i >= 0) state.currentIndex = i;
    bindInteraction();
    it.setTool(tool);
    ercItems = [];
    ercMarks = [];
    markerIndex = -1;
    probeHighlight = [];
    await state.loadSymbolLibraries(io).catch(() => undefined);
    await guard.watcher.track(...state.filePaths());
    rebuildScene();
    renderProps();
    renderHier();
    renderErc();
    syncToolUi();
    refresh();
    setMessage('已從磁碟重新載入');
  } catch (e) {
    setMessage(`重新載入失敗：${errorText(e)}`, true);
  }
}

async function externalChange(paths: string[]): Promise<void> {
  const names = paths.map(baseName).join('、');
  const warn = state.dirty ? '重新載入會放棄尚未儲存的變更。' : '';
  if (await confirmDialog('檔案已被其他程式修改', `${names} 已在磁碟上變更，要重新載入嗎？${warn}`, '重新載入', state.dirty)) await reload();
  else setMessage(`${names} 與磁碟上的版本不同；儲存時會再詢問`, true);
  canvas.focus();
}

function bindInteraction(): void {
  it = new Interaction(state, refresh);
  // 屬性面板跟著選取（右鍵、Change To、Duplicate 等改變選取時）
  let propsQueued = false;
  it.selection.on(() => {
    if (propsQueued) return;
    propsQueued = true;
    queueMicrotask(() => {
      propsQueued = false;
      renderProps();
      renderMessagePanel();
    });
  });
}

// ───────────── 輸入事件 ─────────────

let mousePrefs: MousePrefsStore;
let editPrefs: EditPrefsStore;
let gridPrefs: GridPrefsStore;
let fieldTemplates: FieldTemplatesStore;
let toolbarStore: ToolbarPrefsStore;
let tbTop: Toolbar;
let tbLeft: Toolbar;
let tbRight: Toolbar;
let variantControl: () => HTMLElement;

/** Preferences › Toolbars 按 OK 後：依新的內容重建三條工具列。 */
function applyToolbars(): void {
  const p = toolbarStore.get();
  const swap = (old: Toolbar, name: ToolbarName, orient: 'horizontal' | 'vertical', controls?: Record<string, () => HTMLElement | null>): Toolbar => {
    const t = new Toolbar(effectiveToolbar(p, name, SCH_TOOLBAR_DEFAULTS), actions, orient, controls);
    old.el.replaceWith(t.el);
    old.dispose();
    return t;
  };
  tbTop = swap(tbTop, 'Top main', 'horizontal', { 'control.currentVariant': variantControl, 'control.IPCPlugin': () => null });
  tbLeft = swap(tbLeft, 'Left', 'vertical');
  tbRight = swap(tbRight, 'Right', 'vertical');
  requestAnimationFrame(resize);
}
/** 中鍵／右鍵拖曳的動作（按下時決定）。 */
let dragButton: { action: MousePrefs['middleDrag']; anchor: Vec2 } = { action: 'pan', anchor: { x: 0, y: 0 } };
let lastPointer: Vec2 | null = null;
let lastWheel = 0;
/** 鍵盤上的 Ctrl 是否按著（分辨觸控板雙指縮放送來的 ctrlKey 滾輪事件）。 */
const ctrlKey = trackCtrlKey(window);

function applyWheel(e: WheelEvent): void {
  const action = wheelAction(mousePrefs.get(), e, ctrlKey(), e.timeStamp - lastWheel);
  lastWheel = e.timeStamp;
  if ('zoom' in action) view.zoomAt(evPos(e), action.zoom);
  else view.pan(action.pan.x, action.pan.y);
  draw();
}

let rubber: { x0: number; y0: number; x1: number; y1: number } | null = null;
let panning: { x: number; y: number } | null = null;
/** 右鍵按下的位置；放開時沒有拖曳（平移）就開右鍵選單。 */
let rightDown: { x: number; y: number; dragged: boolean } | null = null;

const evPos = (e: MouseEvent | WheelEvent): Vec2 => {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};

function syncToolUi(): void {
  const toolAction = TOOLS.find(([t]) => t === it.tool)?.[2];
  statusTool.textContent = it.tool !== 'select' && toolAction ? actionLabel(toolAction) : '';
  canvas.classList.toggle('drawing', it.tool !== 'select');
  draw();
  actions?.notify();
}

function setTool(t: ToolId): void {
  it.setTool(t);
  syncToolUi();
  // KiCad：Place Symbol（A）每次都先開符號選擇器；右鍵選單的 Place unit 已指定單元（once）就直接放
  if (t === 'symbol' && !it.params.symbol?.once) {
    it.params.symbol = undefined;
    void pickSymbol();
  }
  if (t === 'power') {
    it.params.symbol = undefined;
    void pickSymbol(true);
  }
  if (t === 'image') void pickImage();
}

// ───────────── Place Images（D12A-48） ─────────────

const CSV_FILTER: FileFilter = { label: 'CSV files (*.csv)', patterns: ['*.csv'] };
const IMAGE_FILTER: FileFilter = { label: 'Image files (*.png; *.jpg; *.jpeg; *.bmp; *.gif)', patterns: ['*.png', '*.jpg', '*.jpeg', '*.bmp', '*.gif'] };

/** 圖檔 → base64 PNG（KiCad 存 PNG；其他格式在瀏覽器裡解碼後重新編碼）。 */
async function toPngBase64(bytes: Uint8Array): Promise<string> {
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  let png = bytes;
  if (!isPng) {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
    const cv = document.createElement('canvas');
    cv.width = bmp.width;
    cv.height = bmp.height;
    cv.getContext('2d')!.drawImage(bmp, 0, 0);
    const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/png'));
    if (!blob) throw new Error('無法轉成 PNG');
    png = new Uint8Array(await blob.arrayBuffer());
  }
  let bin = '';
  for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** 讀使用者選的圖檔：WebOS 中用 KiCad 樣式的檔案對話框（VFS）；示範模式用瀏覽器的檔案選擇。 */
async function readImageFile(): Promise<Uint8Array | null> {
  if (webos.embedded) {
    const path = await fileDialog({ title: 'Choose Image', mode: 'open', fs: dialogFs(), dir: parentOf(state.rootPath), filters: [IMAGE_FILTER], places: placesFor() });
    return path ? new Uint8Array(await webos.fs.read(path)) : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.png,.jpg,.jpeg,.bmp,.gif';
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      void f.arrayBuffer().then((b) => resolve(new Uint8Array(b)), () => resolve(null));
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** KiCad 的 Place Images：先選圖檔，圖跟著游標，點一下放下（放一張後回到選取工具）。 */
async function pickImage(): Promise<void> {
  try {
    const bytes = await readImageFile();
    canvas.focus();
    if (!bytes || it.tool !== 'image') {
      if (it.tool === 'image') setTool('select');
      return;
    }
    it.image = await toPngBase64(bytes);
  } catch (e) {
    setMessage(`無法讀取圖片：${errorText(e)}`, true);
    setTool('select');
  }
}

function wireCanvas(): void {
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    applyWheel(e);
  }, { passive: false });
  // Chromium 的 pointerdown 的 detail 一律是 0（只有 mousedown／click 才有點擊次數），自己計算連點
  let lastDown = { t: -Infinity, x: 0, y: 0, n: 0 };
  const clickCount = (e: PointerEvent): number => {
    const near = e.timeStamp - lastDown.t < DOUBLE_CLICK_MS && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 5;
    lastDown = { t: e.timeStamp, x: e.clientX, y: e.clientY, n: near ? lastDown.n + 1 : 1 };
    return lastDown.n;
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    const p = evPos(e);
    const clicks = e.button === 0 ? clickCount(e) : 0;
    if (e.button === 1 || e.button === 2) {
      const action = e.button === 1 ? mousePrefs.get().middleDrag : mousePrefs.get().rightDrag;
      panning = p;
      dragButton = { action, anchor: p };
      rightDown = e.button === 2 ? { x: e.clientX, y: e.clientY, dragged: false } : null;
      return;
    }
    if (e.button !== 0 || !scene) return;
    if (zoomArea) {
      rubber = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      return;
    }
    const w = view.toWorld(p);
    if (measure.active) {
      measure.click(coords.snapPoint(w));
      const m = measure.metrics(display.units);
      if (m) setMessage(m.text);
      return draw();
    }
    if (e.button === 0 && !e.shiftKey && !it.moving && (startPointDrag(w) || startCellDrag(w))) return;
    // Move／Drag 中：點一下放下
    if (it.moving) {
      it.down(w, undefined);
      return afterInput();
    }
    const toolBefore = it.tool;
    if (it.tool === 'select') {
      // 雙擊階層圖紙：進入子圖紙（KiCad 的 Enter Sheet）
      if (clicks >= 2) {
        const child = childSheetAt(state, w);
        if (child) {
          canvas.releasePointerCapture(e.pointerId);
          gotoSheet(child.index);
          return;
        }
      }
      const candidates = hitCandidates(scene, w, 4 / view.scale, selectable);
      // 表格：命中的是游標下的儲存格（KiCad 點表格選到的是儲存格）
      const hit = cellForHit(candidates[0]?.node, w);
      const tied = e.altKey ? candidates.map((c) => c.node) : ambiguousHits(candidates);
      if (clicks < 2 && tied.length > 1) {
        canvas.releasePointerCapture(e.pointerId);
        window.addEventListener('pointerup', () => void clarify({ x: e.clientX, y: e.clientY }, tied, e.shiftKey), { once: true });
        return;
      }
      if (clicks < 2 && candidates.length > 1) armLongPress(e, candidates.map((c) => c.node));
      // 雙擊其他物件：開它的屬性對話框（KiCad 的雙擊＝Properties…）；放開滑鼠後才開，避免焦點被搶走
      if (clicks >= 2 && hit && !e.shiftKey) {
        const node = fieldOwner.get(hit) ?? hit;
        it.selection.select(node);
        renderProps();
        canvas.releasePointerCapture(e.pointerId);
        window.addEventListener('pointerup', () => void openPropertiesDialog(), { once: true });
        draw();
        return;
      }
      // 'selected'（KiCad 預設）：拖沒選取的物件是框選，不是拖走
      if (!e.shiftKey && editPrefs.get().autoStartWires && it.startWireAtPin(w)) {
        syncToolUi();
        afterInput();
        return;
      }
      // 儲存格不能拖走（KiCad 10.0.8：從選取的儲存格開始拖曳是框選）；Shift+點擊儲存格是擴張成矩形範圍
      const isCell = hit?.head === 'table_cell';
      const drags = !!hit && !isCell && canDragItem(mousePrefs.get(), it.selection.has(hit));
      if (isCell && e.shiftKey) it.selection.replace(shiftClickCell(state.current.doc.root, it.selection.items(), hit!));
      else it.down(w, hit, { shift: e.shiftKey, noDrag: !drags });
      if (!drags && !(hit && e.shiftKey)) {
        if (selectMode === 'lasso') lassoPts = [p];
        else rubber = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      }
      renderProps();
    } else if (clicks >= 2 && (it.tool === 'wire' || it.tool === 'bus' || it.tool === 'gline' || it.tool === 'rulearea')) it.finish();
    else if ((it.tool === 'symbol' || it.tool === 'power') && !it.params.symbol) {
      // 放完一個（沒有勾 Place repeated copies）後再點畫布：重新開選擇器（KiCad）
      window.addEventListener('pointerup', () => void pickSymbol(it.tool === 'power'), { once: true });
      return;
    } else if (needsPlaceDialog()) {
      // 放開滑鼠後才開對話框：按下時瀏覽器會把焦點移到被點的位置，搶走對話框輸入框的焦點
      window.addEventListener('pointerup', () => void placeWithDialog(w), { once: true });
      return;
    } else it.click(w);
    // 放置符號的其他單元（Place unit）放一個後回到選取工具
    if (it.tool !== toolBefore) syncToolUi();
    afterInput();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = evPos(e);
    lastMouse = p;
    const w = view.toWorld(p);
    const fc = coords.formatCoords(snapPoint(w, it.snapStep()), display.units);
    statusCursor.textContent = fc.abs;
    statusRel.textContent = fc.rel;
    statusGrid.textContent = fc.grid;
    if (panning) {
      if (rightDown && Math.hypot(e.clientX - rightDown.x, e.clientY - rightDown.y) > CONTEXT_DRAG_PX) rightDown.dragged = true;
      if (rightDown && !rightDown.dragged) return;
      if (dragButton.action === 'pan') view.pan(p.x - panning.x, p.y - panning.y);
      else if (dragButton.action === 'zoom') view.zoomAt(dragButton.anchor, dragZoomFactor(p.y - panning.y));
      panning = p;
      return draw();
    }
    if (motionPans(mousePrefs.get(), e) && lastPointer) view.pan(p.x - lastPointer.x, p.y - lastPointer.y);
    lastPointer = p;
    if (measure.active) {
      measure.move(coords.snapPoint(w));
      const m = measure.metrics(display.units);
      if (m) setMessage(m.text);
      return draw();
    }
    if (lassoPts.length > 0) {
      const prev = lassoPts[lassoPts.length - 1]!;
      if (Math.hypot(p.x - prev.x, p.y - prev.y) >= 4) lassoPts.push(p);
      return draw();
    }
    if (rubber) {
      rubber.x1 = p.x;
      rubber.y1 = p.y;
      return draw();
    }
    if (pointDrag) return dragPoint(w);
    if (cellDrag) return cellDragTo(w);
    it.move(w);
    if (it.moving) {
      const r = canvas.getBoundingClientRect();
      const d = autoPanDelta(mousePrefs.get(), p, { w: r.width, h: r.height });
      view.pan(d.x, d.y);
    }
    draw();
  });
  canvas.addEventListener('pointerup', (e) => {
    canvas.releasePointerCapture(e.pointerId);
    panning = null;
    if (pointDrag) return endPointDrag();
    if (cellDrag) return endCellDrag();
    const right = rightDown;
    rightDown = null;
    if (e.button === 2) {
      if (right && !right.dragged) openContextMenu(e);
      return;
    }
    if (rubber && zoomArea) {
      const a = view.toWorld({ x: Math.min(rubber.x0, rubber.x1), y: Math.min(rubber.y0, rubber.y1) });
      const b = view.toWorld({ x: Math.max(rubber.x0, rubber.x1), y: Math.max(rubber.y0, rubber.y1) });
      rubber = null;
      if (b.x - a.x > 0.5 && b.y - a.y > 0.5) {
        const r = canvas.getBoundingClientRect();
        view.fit({ minX: a.x, minY: a.y, maxX: b.x, maxY: b.y }, r.width, r.height);
      }
      return draw();
    }
    if (lassoPts.length > 0 && scene) {
      if (lassoPts.length >= 3) {
        const polyW = lassoPts.map((pt) => view.toWorld(pt));
        const hits = new Set<SList>();
        for (const pr of scene.prims) {
          if (!pr.src || pr.layer === 'frame') continue;
          const b = nodeBounds(scene, pr.src);
          if (b && boxInPolygon(b, polyW, true)) hits.add(pr.src);
        }
        it.selection.replace([...hits].filter(selectable));
      }
      lassoPts = [];
      renderProps();
      return draw();
    }
    if (rubber && scene) {
      const a = view.toWorld({ x: Math.min(rubber.x0, rubber.x1), y: Math.min(rubber.y0, rubber.y1) });
      const b = view.toWorld({ x: Math.max(rubber.x0, rubber.x1), y: Math.max(rubber.y0, rubber.y1) });
      const crossing = isCrossingBox({ x: rubber.x0, y: rubber.y0 }, { x: rubber.x1, y: rubber.y1 });
      if (Math.abs(rubber.x1 - rubber.x0) > 3 || Math.abs(rubber.y1 - rubber.y0) > 3) {
        const top = new Set<unknown>(state.current.doc.root.items);
        let hits = boxSelect(scene, { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y }, crossing);
        if (!crossing) {
          hits = hits.filter((n) => {
            const nb = nodeBounds(scene!, n);
            return nb ? nb.minX >= a.x && nb.maxX <= b.x && nb.minY >= a.y && nb.maxY <= b.y : true;
          });
        }
        // 表格：框住整張選表格本身，只碰到一部分時選碰到的儲存格（不分方向）
        const tables = new Set<unknown>(state.current.doc.root.children('table'));
        hits = hits.filter((n) => !tables.has(n));
        const box = { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
        // 只選頂層物件；crossing 時碰到欄位就選所屬的符號／圖紙
        it.selection.replace([...new Set(crossing ? hits.map((n) => fieldOwner.get(n) ?? n) : hits)].filter((n) => top.has(n) && selectable(n)).concat(boxTableSelection(state.current.doc.root, box, selectable)));
      }
      rubber = null;
      renderProps();
      return draw();
    }
    it.up();
    afterInput();
  });
}

/** 在有多個物件的位置按住不動：開 Clarify Selection。 */
function armLongPress(down: PointerEvent, nodes: SList[]): void {
  const cancel = (): void => {
    clearTimeout(timer);
    canvas.removeEventListener('pointermove', moved);
    canvas.removeEventListener('pointerup', cancel);
  };
  const moved = (e: PointerEvent): void => {
    if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > CONTEXT_DRAG_PX) cancel();
  };
  const timer = setTimeout(() => {
    cancel();
    it.up();
    window.addEventListener('pointerup', () => void clarify({ x: down.clientX, y: down.clientY }, nodes, down.shiftKey), { once: true });
  }, LONG_PRESS_MS);
  canvas.addEventListener('pointermove', moved);
  canvas.addEventListener('pointerup', cancel);
}

function afterInput(): void {
  // 文件有變更時 Interaction 會呼叫 refresh；這裡處理沒有變更的情況（選取、畫線中）並通知跨探測
  draw();
  actions.notify();
  if (webos.embedded && it.selection.size > 0) postXProbe(window.parent, probe.selected(it.selection.items()), location.origin);
}

// ───────────── 右鍵選單 ─────────────

/** 最近一次按右鍵的位置（世界座標）：Break 的斷點。 */
let ctxWorld: Vec2 | null = null;

/** 游標所在的世界座標（Move、Duplicate、Paste 的基準點）。 */
function cursorWorld(): Vec2 {
  if (lastMouse) return view.toWorld(lastMouse);
  const r = canvas.getBoundingClientRect();
  return view.toWorld({ x: r.width / 2, y: r.height / 2 });
}

/**
 * KiCad 的右鍵：游標下的物件不在選取中就改選它，空白處清除選取；再依選取物件開啟
 * KiCad 10 記錄的選單（kicad-ui 的 SCH_CONTEXT_MENUS）。繪圖工具中與 Move 中不開（KiCad 這時是工具自己的選單，尚未記錄）。
 */
function openContextMenu(e: PointerEvent): void {
  if (!scene || !ctxMenu || it.tool !== 'select' || it.moving) return;
  const p = evPos(e);
  const w = view.toWorld(p);
  ctxWorld = w;
  lastMouse = p;
  const hit = cellForHit(hitTest(scene, w, 4 / view.scale, selectable), w);
  if (hit) {
    if (!it.selection.has(hit)) it.selection.replace(pickUnit(state.current.doc.root, hit));
  } else it.selection.clear();
  renderProps();
  afterInput();
  const doc = state.current.doc;
  const items = it.selection.items();
  // 表格儲存格：單格、已合併的單格、多格各有自己的選單
  const tableKind = tableContextKind(items);
  const group = soleGroup();
  let menu = group ? structuredClone(SCH_CONTEXT_MENUS.group) : composeContextMenu(tableKind ? [tableKind] : items.map((n) => contextKindOf(doc, n)));
  const dyn: Record<string, DynamicItem> = {};
  const drop: string[] = [];
  // 沒有連結到區塊的群組沒有 Place／Save to Linked Design Block（推定：錄到的是連結的群組，rec-sdb1 ctx-placed）
  if (group && !groupLibId(group)) drop.push('Place Linked Design Block', 'Save to Linked Design Block');
  const sym = items.length === 1 && items[0]!.head === 'symbol' ? items[0]! : undefined;
  const info = sym ? symbolUnits(doc, sym) : { units: 1, alternate: false };
  if (sym && info.units > 1) {
    const placed = placedUnits(state, state.current, sym);
    const sub = unitSubmenu(info.units, placed);
    menu = replaceSubmenu(menu, 'Symbol Unit', sub);
    const cur = sym.num('unit', 1);
    const ref = sym.children('property').find((x) => x.argText(0) === 'Reference')?.argText(1) ?? '';
    for (const entry of sub) {
      if (entry.type !== 'item') continue;
      const path = `Symbol Unit/${entry.label}`;
      const place = /^Place unit (\w+)$/.exec(entry.label);
      if (place) {
        const u = Array.from({ length: info.units }, (_, i) => i + 1).find((x) => unitLetter(x) === place[1])!;
        dyn[path] = {
          // 同一個編號的其他單元：沿用庫符號（已嵌入）與編號，放一個後回到選取工具
          enabled: !sym.child('lib_name') && !ref.endsWith('?'),
          run: () => {
            it.params.symbol = { libId: sym.text('lib_id') ?? '', unit: u, reference: ref, once: true };
            setTool('symbol');
            setMessage(`放置 ${ref}${unitLetter(u)}：點擊放置，Esc 取消`);
          },
        };
      } else {
        const u = Array.from({ length: info.units }, (_, i) => i + 1).find((x) => entry.label === unitLetter(x) || entry.label.startsWith(`${unitLetter(x)} (`))!;
        dyn[path] = { checked: u === cur, run: () => editSel(() => state.editorFor().setUnit(sym, u)) };
      }
    }
  } else drop.push('Symbol Unit');
  if (sym && info.alternate) {
    const bs = bodyStyleOf(sym);
    dyn['Body Style/Standard'] = { checked: bs === 1, run: () => editSel(() => state.editorFor().setBodyStyle(sym, 1)) };
    dyn['Body Style/Alternate'] = { checked: bs === 2, run: () => editSel(() => state.editorFor().setBodyStyle(sym, 2)) };
  } else drop.push('Body Style');
  menu = withoutEntries(menu, drop);
  addViewItems(menu, dyn, p);
  ctxMenu.open(menu, e.clientX, e.clientY, dyn);
}

/** 套用 Preferences › Grids：格點清單、快速格點與各工具的覆寫格點。 */
function applyGridPrefs(): void {
  const p = gridPrefs.get();
  coords.setPresets(p.grids.map((mm) => ({ label: gridLabel(mm), mm })), p.fast1, p.fast2);
  it.grid = coords.gridMm;
  it.gridOverrides = () => (coords.gridOverride ? p : undefined);
  statusGrid.textContent = coords.formatCoords(cursorWorld(), display.units).grid;
}

/** Zoom 與 Grid 子選單（每種選單都有）：倍率與格點清單取自記錄，勾選目前的狀態。 */
function addViewItems(menu: MenuEntry[], dyn: Record<string, DynamicItem>, at: Vec2): void {
  const sub = (label: string) => menu.find((m): m is Extract<MenuEntry, { type: 'menu' }> => m.type === 'menu' && m.label === label)?.items ?? [];
  const z = view.scale / KICAD_ZOOM_PX_PER_MM;
  const zooms = sub('Zoom').flatMap((m) => (m.type === 'item' && /^Zoom: ([\d.]+)$/.test(m.label) ? [{ label: m.label, z: Number(/^Zoom: ([\d.]+)$/.exec(m.label)![1]) }] : []));
  // KiCad 勾選最接近目前倍率的一項
  const nearest = zooms.reduce<{ label: string; d: number } | null>((best, x) => {
    const d = Math.abs(Math.log(x.z / z));
    return !best || d < best.d ? { label: x.label, d } : best;
  }, null);
  for (const x of zooms) {
    dyn[`Zoom/${x.label}`] = {
      checked: x.label === nearest?.label,
      run: () => {
        view.zoomAt(at, (x.z * KICAD_ZOOM_PX_PER_MM) / view.scale);
        draw();
      },
    };
  }
  // 格點清單取自 Preferences › Grids（不是記錄的固定四項）
  const gridMenu = menu.find((m): m is Extract<MenuEntry, { type: 'menu' }> => m.type === 'menu' && m.label === 'Grid');
  if (gridMenu) {
    const isGrid = (m: MenuEntry): boolean => m.type === 'item' && /\([\d.]+ mm\)$/.test(m.label);
    const tpl = gridMenu.items.find(isGrid);
    if (tpl && tpl.type === 'item') {
      const rest = gridMenu.items.filter((m) => !isGrid(m));
      gridMenu.items = [...coords.presets.map((g): MenuEntry => ({ ...tpl, label: g.label })), ...rest];
    }
  }
  for (const g of coords.presets) {
    dyn[`Grid/${g.label}`] = {
      checked: Math.abs(it.grid - g.mm) < 1e-9,
      run: () => {
        it.grid = g.mm;
        coords.setGridMm(g.mm);
        setMessage(`格點：${g.label}`);
        draw();
      },
    };
  }
}

/** 對文件做一次修改後更新畫面（右鍵選單的動態項目用）。 */
function editSel(fn: () => void): void {
  fn();
  it.notify();
  afterInput();
}

// ───────────── 跨探測 ─────────────

let probe: XProbeSchematic;

function setupProbe(): void {
  probe = new XProbeSchematic(() => ({ design: state.design, graph: state.getGraph() }), {
    select(resolved, o) {
      const nodes = resolved.flatMap((r) => r.nodes);
      const first = resolved.find((r) => r.sheet && r.nodes.length > 0);
      if (!first) return setMessage('跨探測：找不到對應的物件', true);
      if (o.mode === 'replace') probeHighlight = [];
      probeHighlight.push(...nodes);
      jumpTo(first.sheet!.index, o.zoom ? first.nodes[0] : undefined);
    },
    clear() {
      probeHighlight = [];
      draw();
    },
  });
  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.origin !== location.origin || ev.source !== window.parent || !isXProbeMessage(ev.data)) return;
    probe.handle(ev.data);
  });
  if (webos.embedded) postXProbe(window.parent, probe.hello(), location.origin);
}

// ───────────── KiCad 動作（選單與快捷鍵）─────────────

const MENU_LABEL = new Map(Object.entries(EESCHEMA_MENU_ACTIONS).map(([path, id]) => [id, path.replace(/\//g, ' → ')]));

function setupActions(settings: Settings): void {
  actions = new ActionManager({
    hotkeys: KICAD10_HOTKEYS,
    scopes: EESCHEMA_SCOPES,
    include: eeschemaIncludes,
    settings,
    // 非 modal 的視窗（ERC）開著時快捷鍵照常作用
    blocked: () => !!document.querySelector('dialog:modal') || !!menubar?.isOpen || !!ctxMenu?.isOpen,
    nativeClipboard: true,
    onUnsupported: (id) => {
      const k = actions.keyText(id);
      setMessage(`尚未支援：${MENU_LABEL.get(id) ?? id}${k ? `（${k}）` : ''}`);
    },
  });
  // EDA 全螢幕＋Keyboard Lock（殼層標題列的 ⛶）：鎖定時 Ctrl+W 等保留鍵直接使用
  if (webos.embedded) webos.on('window', (d) => actions.setKeyboardLocked((d as WindowState).keyboardLocked === true));
  // Preferences（Ctrl+,）的 Hotkeys 頁與 List Hotkeys（Ctrl+F1）：自訂的快捷鍵存在使用者設定，與符號編輯器共用
  implementHotkeyDialogs(actions, { editor: 'Schematic Editor', settings, menus: EESCHEMA_MENUS, menuActions: EESCHEMA_MENU_ACTIONS, notify: (t) => setMessage(t), pages: {
      'Schematic Editor/Display Options': formPageSpec(displayStore, SCH_DISPLAY_SPEC),
      'Schematic Editor/Grids': gridsPageSpec(gridPrefs),
      'Schematic Editor/Editing Options': formPageSpec(editPrefs.raw, SCH_EDITING_SPEC),
      'Schematic Editor/Colors': colorsPageSpec(colorStore),
      'Schematic Editor/Toolbars': toolbarsPageSpec(toolbarStore, SCH_TOOLBAR_DEFAULTS),
      'Schematic Editor/Field Name Templates': fieldTemplatesPageSpec(fieldTemplates),
    }, onClose: () => { applyGridPrefs(); applyDisplayPrefs(); applyColorTheme(); applyToolbars(); canvas.focus(); } });
  const a = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean): void => void actions.implement(id, { run, enabled, checked });
  const hasSel = () => it.selection.size > 0;
  const edit = (fn: () => void) => () => {
    fn();
    afterInput();
  };
  const zoomBy = (factor: number, at?: Vec2 | null) => {
    const r = canvas.getBoundingClientRect();
    view.zoomAt(at ?? { x: r.width / 2, y: r.height / 2 }, factor);
    draw();
  };

  for (const [tool, , id] of TOOLS) a(id, () => setTool(tool), undefined, () => it.tool === tool);
  a('common.Interactive.cancel', () => {
    if (measure.active) {
      measure.cancel();
      setMessage('');
    }
    lassoPts = [];
    if (zoomArea) {
      zoomArea = false;
      canvas.classList.remove('zooming');
      setMessage('');
    }
    it.cancel();
    setTool('select');
  });
  a('common.Control.cursorDblClick', edit(() => it.finish()));

  a('common.Control.save', () => void save());
  a('common.Control.pageSettings', () => void pageSettings());
  a('common.SuiteControl.showSymbolLibTable', () => void manageSymbolLibraries());
  a('eeschema.EditorControl.schematicSetup', () => void schematicSetup());
  a('common.Control.open', () => void openSchematic());
  a('common.Control.saveAs', () => void saveSchematicAs());
  a('common.Control.quit', () => void quit(), () => webos.embedded);
  // KiCad 在專案管理員底下開啟時 File 選單是 Close（Ctrl+W），獨立執行時是 Quit（Ctrl+Q）；兩個鍵都關閉視窗
  a('common.Control.close', () => void quit(), () => webos.embedded);
  a('common.Interactive.undo', () => {
    it.undo();
    refresh();
  });
  a('common.Interactive.redo', () => {
    it.redo();
    refresh();
  });
  a('common.Interactive.delete', edit(() => it.deleteSelection()), hasSel);
  a('common.Interactive.unselectAll', edit(() => it.selection.clear()), hasSel);
  a('common.Interactive.find', () => showFind(false));
  a('common.Interactive.findAndReplace', () => showFind(true));
  const hasQuery = () => !!finder?.settings.query;
  a('common.Interactive.findNext', () => void finder.step(1), hasQuery);
  a('common.Interactive.findPrevious', () => void finder.step(-1), hasQuery);
  a('common.Interactive.search', () => setSearchVisible(!searchVisible()), undefined, () => !!searchPane && searchVisible());
  a('common.Interactive.measureTool', () => {
    if (measure.active) {
      measure.cancel();
      setMessage('');
    } else {
      measure.begin();
      setMessage('Measure Tool：點選起點與終點（Esc 取消）');
    }
    draw();
  }, undefined, () => measure.active);
  a('eeschema.InteractiveEdit.rotateCCW', edit(() => it.rotateSelection(90)), hasSel);
  a('eeschema.InteractiveEdit.rotateCW', edit(() => it.rotateSelection(-90)), hasSel);
  // KiCad：Mirror Horizontally（X）＝左右翻轉＝sch-tools 的 'y'；Mirror Vertically（Y）＝上下翻轉＝'x'
  a('eeschema.InteractiveEdit.mirrorH', edit(() => it.mirrorSelection('y')), hasSel);
  a('eeschema.InteractiveEdit.mirrorV', edit(() => it.mirrorSelection('x')), hasSel);
  setupSelectionActions(a, hasSel, edit);

  a('common.Control.zoomFitScreen', () => fitView('page'));
  a('common.Control.zoomFitObjects', () => fitView('objects'));
  a('common.Control.zoomInCenter', () => zoomBy(1.3));
  a('common.Control.zoomOutCenter', () => zoomBy(1 / 1.3));
  a('common.Control.zoomIn', () => zoomBy(1.3, lastMouse));
  a('common.Control.zoomOut', () => zoomBy(1 / 1.3, lastMouse));
  a('common.Control.zoomRedraw', draw);
  a('common.Control.zoomFitSelection', zoomToSelection, hasSel);
  a(
    'common.Control.zoomTool',
    () => {
      zoomArea = !zoomArea;
      canvas.classList.toggle('zooming', zoomArea);
      setMessage(zoomArea ? 'Zoom to Selection Area：拖曳要放大的範圍（Esc 結束）' : '');
    },
    undefined,
    () => zoomArea,
  );
  // View 的顯示開關（KiCad 的 EESCHEMA_SETTINGS appearance）
  const toggleShow = (id: string, k: keyof typeof show, scene = true): void =>
    a(
      id,
      () => {
        show[k] = !show[k];
        persistDisplay({ [k]: show[k] });
        if (scene) rebuildScene();
        draw();
      },
      undefined,
      () => show[k],
    );
  toggleShow('eeschema.EditorControl.showHiddenPins', 'hiddenPins');
  toggleShow('eeschema.EditorControl.showHiddenFields', 'hiddenFields');
  toggleShow('eeschema.EditorControl.showDirectiveLabels', 'directiveLabels');
  toggleShow('eeschema.EditorControl.showERCErrors', 'ercErrors', false);
  toggleShow('eeschema.EditorControl.showERCWarnings', 'ercWarnings', false);
  toggleShow('eeschema.EditorControl.showERCExclusions', 'ercExclusions', false);
  // Inspect → Previous／Next Marker：依 ERC 結果的順序跳到看得到的標記
  const hasMarks = (): boolean => ercMarks.some(markVisible);
  a('common.Checker.prevMarker', () => stepMarker(-1), hasMarks);
  a('common.Checker.nextMarker', () => stepMarker(1), hasMarks);
  a('common.Interactive.findNextMarker', () => stepMarker(1), hasMarks);
  const parentIndex = () => state.current.parent?.index;
  const selectedChild = () => (it.selection.size === 1 ? childSheetOf(state, it.selection.items()[0]) : undefined);
  a('eeschema.NavigateTool.enterSheet', () => {
    const c = selectedChild();
    if (c) gotoSheet(c.index);
  }, () => !!selectedChild());
  a('eeschema.NavigateTool.leaveSheet', () => gotoSheet(parentIndex()!), () => parentIndex() !== undefined);
  a('eeschema.NavigateTool.up', () => gotoSheet(parentIndex()!), () => parentIndex() !== undefined);
  a('eeschema.NavigateTool.back', () => {
    const t = history.goBack(state.currentIndex);
    if (t !== undefined) gotoSheet(t, true, false);
  }, () => history.canBack());
  a('eeschema.NavigateTool.forward', () => {
    const t = history.goForward(state.currentIndex);
    if (t !== undefined) gotoSheet(t, true, false);
  }, () => history.canForward());
  a('eeschema.NavigateTool.previous', () => gotoSheet(state.currentIndex - 1), () => state.currentIndex > 0);
  a('eeschema.NavigateTool.next', () => gotoSheet(state.currentIndex + 1), () => state.currentIndex < state.design.sheets.length - 1);

  a('eeschema.EditorControl.annotate', annotateDialog);
  a('eeschema.InspectionTool.runERC', openErcDialog);
  a('eeschema.EditorControl.generateBOM', exportDialog);
  a('eeschema.EditorControl.exportNetlist', exportDialog);
  a('common.Control.plot', exportDialog);

  // 左工具列：顯示選項
  const redraw = (fn: () => void) => () => {
    fn();
    draw();
  };
  a('common.Control.toggleGrid', redraw(() => (display.grid = !display.grid)), undefined, () => display.grid);
  const units = { 'common.Control.imperialUnits': 'in', 'common.Control.mils': 'mils', 'common.Control.metricUnits': 'mm' } as const;
  for (const [id, u] of Object.entries(units)) a(id, () => setUnits(u), undefined, () => display.units === u);
  a('common.Control.toggleUnits', () => setUnits(display.units === 'mm' ? 'mils' : 'mm'));
  const cross = { 'common.Control.cursorSmallCrosshairs': 'small', 'common.Control.cursorFullCrosshairs': 'full', 'common.Control.cursor45Crosshairs': '45' } as const;
  for (const [id, c] of Object.entries(cross)) a(id, redraw(() => { display.crosshair = c; persistDisplay({ cursor: c }); }), undefined, () => display.crosshair === c);
  const lineModes = { 'eeschema.EditorControl.lineModeFree': 'free', 'eeschema.EditorControl.lineModeOrthonal': '90', 'eeschema.EditorControl.lineMode45': '45' } as const;
  for (const [id, m] of Object.entries(lineModes)) a(id, redraw(() => editPrefs.set({ lineMode: m })), undefined, () => editPrefs.get().lineMode === m);
  a('eeschema.EditorControl.lineModeNext', redraw(() => editPrefs.set({ lineMode: ({ free: '90', '90': '45', '45': 'free' } as const)[editPrefs.get().lineMode] })));
  a('common.Interactive.cycleArcEditMode', () => {
    const next = ARC_EDIT_MODES[(ARC_EDIT_MODES.indexOf(editPrefs.get().arcMode) + 1) % ARC_EDIT_MODES.length]!;
    editPrefs.set({ arcMode: next });
    setMessage(`Arc editing mode: ${ARC_MODE_LABELS[next]}`);
  });
  a('eeschema.EditorTool.showHierarchy', () => dock.toggle('hierarchy'), undefined, () => dock.isVisible('hierarchy'));
  a('eeschema.EditorControl.showNetNavigator', () => dock.toggle('netnav'), undefined, () => dock.isVisible('netnav'));
  a(
    'eeschema.InteractiveEdit.findNetInInspector',
    () => {
      const name = selectedNetName();
      if (name === undefined) return;
      dock.show('netnav', true);
      netNav.refresh();
      netNav.findNet(name);
    },
    () => selectedNetName() !== undefined,
  );
  a('common.Control.showProperties', () => dock.toggle('properties'), undefined, () => dock.isVisible('properties'));
  a('common.Interactive.selectSetRect', () => { selectMode = 'rect'; }, undefined, () => selectMode === 'rect');
  a('common.Interactive.selectSetLasso', () => { selectMode = 'lasso'; }, undefined, () => selectMode === 'lasso');
  a('common.Control.resetLocalCoords', () => {
    coords.resetLocalCoords(snapPoint(cursorWorld(), it.snapStep()));
    const fc = coords.formatCoords(snapPoint(cursorWorld(), it.snapStep()), display.units);
    statusRel.textContent = fc.rel;
  });
  a('common.Control.togglePolarCoords', () => {
    coords.polar = !coords.polar;
    const fc = coords.formatCoords(snapPoint(cursorWorld(), it.snapStep()), display.units);
    statusRel.textContent = fc.rel;
  }, undefined, () => coords.polar);
  const applyGrid = (mm: number) => {
    it.grid = mm;
    statusGrid.textContent = coords.formatCoords(cursorWorld(), display.units).grid;
    draw();
  };
  a('common.Control.gridFast1', () => applyGrid(coords.gridFast1()));
  a('common.Control.gridFast2', () => applyGrid(coords.gridFast2()));
  a('common.Control.gridFastCycle', () => applyGrid(coords.gridFastCycle()));
  a('common.Control.gridNext', () => applyGrid(coords.gridNext()));
  a('common.Control.gridPrev', () => applyGrid(coords.gridPrev()));
  a('common.Control.toggleGridOverrides', () => {
    coords.gridOverride = !coords.gridOverride;
    statusGrid.textContent = coords.formatCoords(cursorWorld(), display.units).grid;
  }, undefined, () => coords.gridOverride);
  a('common.Control.gridSetOrigin', () => {
    coords.setGridOrigin(cursorWorld());
    setMessage('已設定格點原點');
  });
  a('common.Control.gridResetOrigin', () => {
    coords.resetGridOrigin();
    setMessage('已重設格點原點');
  });
  setupDesignBlocks(settings, a);
  actions.attach(window);
}

type ActionAdder = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void;

/** 選取物件的編輯（右鍵選單與 Edit 選單共用的 KiCad 動作）。 */
function setupSelectionActions(a: ActionAdder, hasSel: () => boolean, edit: (fn: () => void) => () => void): void {
  const sel = () => it.selection.items();
  const one = (head?: string) => (it.selection.size === 1 && (!head || sel()[0]!.head === head) ? sel()[0] : undefined);
  const symbolField = (n: SList, name: string) => n.children('property').find((p) => p.argText(0) === name)?.argText(1) ?? '';
  const ed = () => state.editorFor();

  a('common.Interactive.selectAll', edit(() => {
    // 只選頂層物件：欄位（property）算在所屬的符號／圖紙上，不能單獨被選
    const top = new Set<unknown>(state.current.doc.root.items);
    it.selection.replace([...new Set(scene?.prims.flatMap((p) => (p.src && p.layer !== 'frame' && selectable(p.src) ? [fieldOwner.get(p.src) ?? p.src] : [])).filter((n) => top.has(n)) ?? [])]);
  }), () => !!scene && scene.prims.some((p) => p.src && p.layer !== 'frame'));

  // 表格儲存格：Select Row／Column／Table、增刪列欄、合併、Edit Table、匯出 CSV
  registerTableActions(a, {
    ed,
    selection: it.selection,
    changed: () => it.notify(),
    message: setMessage,
    editTable: (t) => void editProperties([t], dialogCtx())?.then(() => canvas.focus()),
    shownText: (text) => substituteVars(text, titleVars(state.current.doc, sheetOptions(state.current))),
    saveCsv: async (text) => {
      const path = await fileDialog({ title: 'Export Table to CSV', mode: 'save', fs: dialogFs(), dir: state.dir, name: '', filters: [CSV_FILTER], places: placesFor() });
      canvas.focus();
      if (!path) return;
      const out = /\.csv$/i.test(path) ? path : `${path}.csv`;
      try {
        await io.writeText(out, text);
        setMessage(webos.embedded ? `已匯出 ${out}` : `示範模式：已匯出 ${out}（已下載）`);
      } catch (e) {
        setMessage(`匯出失敗：${errorText(e)}`, true);
      }
    },
  });
  // Ctrl+E：選了表格或儲存格時是 Edit Table（KiCad 的選單項目就是 Ctrl+E）
  a('eeschema.EditorControl.editWithSymbolEditor', () => {
    const t = selectedTable(state.current.doc.root, it.selection.items());
    if (t) void editProperties([t], dialogCtx())?.then(() => canvas.focus());
  }, () => !!selectedTable(state.current.doc.root, it.selection.items()));

  // Move（M）／Drag（G）：選取物件跟著游標，點一下放下，Esc 取消
  a('eeschema.InteractiveMove.move', edit(() => it.startMove(cursorWorld(), 'move')), hasSel);
  a('eeschema.InteractiveMove.drag', edit(() => it.startMove(cursorWorld(), 'drag')), hasSel);
  a('common.Interactive.duplicate', () => {
    const copies = ed().duplicate(it.topItems());
    it.notify();
    it.selection.replace(copies);
    it.startMove(cursorWorld(), 'move', { undoOnCancel: true });
    afterInput();
  }, hasSel);
  a('eeschema.InteractiveEdit.repeatDrawItem', () => {
    const p = editPrefs.get();
    const c = it.repeatLast(p.repeatDx * 0.0254, p.repeatDy * 0.0254, p.labelIncrement);
    if (!c) return setMessage('沒有可重複的物件（先放置一個）');
    afterInput();
  });
  a('eeschema.AlignToGrid', edit(() => {
    ed().alignToGrid(it.topItems(), it.grid);
    it.notify();
  }), hasSel);

  /** 複製的物件：欄位換成所屬的符號／圖紙、去重，只留文件的頂層物件（KiCad 貼上時遇到 property 等非頂層物件會整個中止）。 */
  const copyable = (nodes: SList[]): SList[] => {
    const top = new Set<unknown>(state.current.doc.root.items);
    return [...new Set(nodes.map((n) => fieldOwner.get(n) ?? n))].filter((n) => top.has(n));
  };
  // 剪貼簿：KiCad 的格式（可貼到桌面版 KiCad）；瀏覽器不允許讀系統剪貼簿時用上次複製的內容
  const copy = (): void => {
    const items = sel();
    // 儲存格不能單獨複製（KiCad 10.0.8：什麼都不會發生）
    if (copyable(items).length === 0) return;
    clipboard = ed().copyText(copyable(items));
    void writeClipboardText(clipboard).then((ok) => setMessage(ok ? `已複製 ${items.length} 個物件` : `已複製 ${items.length} 個物件（瀏覽器不讓寫入系統剪貼簿，只能貼回這裡）`, !ok));
  };
  // 鍵盤的 Ctrl+C／X／V 走瀏覽器的 copy／cut／paste 事件：不需要授權、區網 http 也能用，才會和瀏覽器外的剪貼簿互通
  document.addEventListener('copy', (e) => nativeCopy(e, false));
  document.addEventListener('cut', (e) => nativeCopy(e, true));
  document.addEventListener('paste', (e) => {
    if (isTextInput(e.target) || document.querySelector('dialog:modal') || it.moving) return;
    const text = e.clipboardData?.getData('text/plain') ?? '';
    e.preventDefault();
    void paste('unique', text);
  });
  const nativeCopy = (e: ClipboardEvent, cut: boolean): void => {
    if (isTextInput(e.target) || document.querySelector('dialog:modal') || !hasSel()) return;
    if (copyable(sel()).length === 0) {
      // 儲存格：Cut 只清掉文字，Copy 什麼都不做
      e.preventDefault();
      if (cut) {
        it.deleteSelection();
        afterInput();
      }
      return;
    }
    clipboard = ed().copyText(copyable(sel()));
    e.clipboardData?.setData('text/plain', clipboard);
    e.preventDefault();
    setMessage(`已${cut ? '剪下' : '複製'} ${sel().length} 個物件`);
    if (cut) {
      it.deleteSelection();
      afterInput();
    }
  };
  a('common.Interactive.copy', copy, hasSel);
  a('common.Interactive.cut', edit(() => {
    copy();
    it.deleteSelection();
  }), hasSel);
  a('common.Interactive.paste', () => void paste());
  a('common.Interactive.pasteSpecial', () => void openPasteSpecial().then((r) => {
    canvas.focus();
    if (r) return paste(r.mode);
  }));
  a('common.Interactive.copyAsText', () => {
    const texts = sel().flatMap((n) => {
      if (n.head === 'symbol') return [`${symbolField(n, 'Reference')} ${symbolField(n, 'Value')}`.trim()];
      if (n.head === 'sheet') return [symbolField(n, 'Sheetname')];
      const t = n.argText(0);
      return ['label', 'global_label', 'hierarchical_label', 'text', 'text_box'].includes(n.head) && t ? [t] : [];
    });
    if (texts.length === 0) return setMessage('選取的物件沒有文字');
    void writeClipboardText(texts.join('\n')).then((ok) => setMessage(ok ? `已複製 ${texts.length} 段文字` : '瀏覽器不允許寫入剪貼簿', !ok));
  }, hasSel);

  // 屬性
  a('eeschema.InteractiveEdit.properties', () => void openPropertiesDialog(), () => dialogKind(it.selection.items()) !== null);
  const mainField = (id: string, name: string, title: string) =>
    a(id, () => {
      const n = one('symbol');
      if (!n) return;
      void promptDialog(title, name, symbolField(n, name)).then((v) => {
        if (v === null || v === symbolField(n, name)) return;
        it.setField(n, name, v);
        afterInput();
      });
    }, () => !!one('symbol'));
  mainField('eeschema.InteractiveEdit.editReference', 'Reference', 'Edit Reference Designator');
  mainField('eeschema.InteractiveEdit.editValue', 'Value', 'Edit Value');
  mainField('eeschema.InteractiveEdit.editFootprint', 'Footprint', 'Edit Footprint');
  a('common.Control.showDatasheet', () => {
    const n = one('symbol');
    const url = n ? symbolField(n, 'Datasheet').trim() : '';
    if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
    else setMessage(url && url !== '~' ? `資料手冊：${url}（只能開啟 http(s) 網址）` : '這個符號沒有資料手冊', !!url && url !== '~');
  }, () => !!one('symbol'));

  // Edit → Attributes（勾選：選取的符號／圖紙全部成立時打勾；點選時全部設定或全部清除）
  const attrs: [string, SchAttribute][] = [
    ['eeschema.EditorControl.setExcludeFromSimulation', 'excludeFromSim'],
    ['eeschema.EditorControl.setExcludeFromBOM', 'excludeFromBom'],
    ['eeschema.EditorControl.setExcludeFromBoard', 'excludeFromBoard'],
    ['eeschema.EditorControl.setExcludeFromPosFiles', 'excludeFromPosFiles'],
    ['eeschema.EditorControl.setDNP', 'dnp'],
  ];
  for (const [id, attr] of attrs) {
    const targets = () => sel().filter((n) => attributeApplies(n, attr));
    const allOn = () => targets().length > 0 && targets().every((n) => attributeOn(n, attr));
    a(id, edit(() => {
      ed().setAttribute(targets(), attr, !allOn());
      it.notify();
    }), () => targets().length > 0, allOn);
  }

  // Change To（標籤與文字互換）
  const LABELISH = new Set(['label', 'global_label', 'hierarchical_label', 'netclass_flag', 'directive_label', 'text']);
  const KIND_HEAD: Record<LabelOrText, string> = { local: 'label', global: 'global_label', hierarchical: 'hierarchical_label', directive: 'netclass_flag', text: 'text' };
  const changeTo: [string, LabelOrText][] = [
    ['eeschema.InteractiveEdit.toLabel', 'local'],
    ['eeschema.InteractiveEdit.toCLabel', 'directive'],
    ['eeschema.InteractiveEdit.toHLabel', 'hierarchical'],
    ['eeschema.InteractiveEdit.toGLabel', 'global'],
    ['eeschema.InteractiveEdit.toText', 'text'],
  ];
  for (const [id, kind] of changeTo) {
    const targets = () => sel().filter((n) => LABELISH.has(n.head) && n.head !== KIND_HEAD[kind]);
    a(id, edit(() => {
      const made = ed().tx('change type', () => targets().map((n) => ed().changeLabelKind(n, kind)));
      it.notify();
      it.selection.replace(made);
    }), () => targets().length > 0 && sel().every((n) => LABELISH.has(n.head)));
  }

  // 導線：Break（在按右鍵的位置斷開）
  a('eeschema.InteractiveEdit.breakWire', edit(() => {
    const w = one();
    if (!w) return;
    const rest = ed().breakWire(w, ctxWorld ?? cursorWorld(), it.grid);
    if (rest) it.notify();
    else setMessage('斷點不能在導線的端點上');
  }), () => !!one() && (one()!.head === 'wire' || one()!.head === 'bus'));

  // 圖紙
  const sheets = () => sel().filter((n) => n.head === 'sheet');
  a('eeschema.InteractiveDrawing.syncSheetPins', edit(() => {
    for (const node of sheets()) {
      const child = state.design.sheets.find((x) => x.sheetNode === node);
      if (child) syncSheetPins(state.editorFor(state.current), node, state.editorFor(child), { addPins: true, addLabels: true, fixShapes: true });
    }
    it.notify();
  }), () => sheets().length > 0);
  a('eeschema.EditorControl.editPageNumber', () => {
    const node = one('sheet');
    const child = node && state.design.sheets.find((x) => x.sheetNode === node);
    if (!node || !child) return;
    void promptDialog('Edit Sheet Page Number', '頁碼', String(child.page)).then((v) => {
      if (v === null || v.trim() === '' || v.trim() === String(child.page)) return;
      ed().setSheetPage(node, v.trim());
      it.notify();
      afterInput();
    });
  }, () => !!one('sheet'));

  a('eeschema.EditorControl.selectOnPCB', () => postXProbe(window.parent, probe.selected(sel()), location.origin), () => webos.embedded && hasSel());

  // 群組（Grouping 子選單）：Group Items 把選取的頂層物件包成沒有名稱的群組；Ungroup Items 拿掉選到的群組（成員留著）
  const tops = (): SList[] => selectionTops(state.current.doc.root, it.selection.items());
  a('common.Interactive.group', edit(() => void state.editorFor().group(tops())), () => tops().length > 1);
  a('common.Interactive.ungroup', edit(() => state.editorFor().ungroup(selectedGroups(state.current.doc.root, it.selection.items()))), () => selectedGroups(state.current.doc.root, it.selection.items()).length > 0);

}


// ───────────── 設計區塊（13B，D15-32） ─────────────

let dbUi: SchDesignBlockUi | null = null;

function setupDesignBlocks(settings: Settings, a: ActionAdder): void {
  dbUi = new SchDesignBlockUi(
    {
      fs: webos.fs,
      settings,
      actions,
      projectDir: () => (webos.embedded ? state.dir : null),
      hasSelection: () => it.selection.size > 0,
      modal: async (fn) => {
        const r = await fn();
        canvas.focus();
        return r;
      },
      setStatus: (t) => setMessage(t),
      preview: drawBlockPreview,
      layoutChanged: () => requestAnimationFrame(resize),
      sheetText: () => state.current.doc.serialize(),
      sheetName: () => state.current.namePath.split('/').filter(Boolean).pop() ?? 'Root',
      selectionTops: () => selectionTops(state.current.doc.root, it.selection.items()),
      selectionText: () => state.editorFor().selectionBlockText(selectionTops(state.current.doc.root, it.selection.items())),
      linkSelection: (name, libId) => {
        const g = state.editorFor().linkSelectionToBlock(selectionTops(state.current.doc.root, it.selection.items()), name, libId);
        if (g) {
          it.notify();
          afterInput();
        }
      },
      place: placeBlockCopy,
      placeSheet: placeBlockSheet,
      soleGroup,
      groupText: (g) => state.editorFor().selectionBlockText(groupLeaves(groupIndex(state.current.doc.root), g)),
    },
    { isVisible: () => !!dock && dock.isVisible('dblocks'), show: (v) => dock.show('dblocks', v) },
  );
  dbUi.implement(a);
}

/**
 * 放置區塊的複本（rec-sdb1 place、rec-sdb2 single／repeat）：區塊的物件加進這張圖（uuid、群組與編號見
 * SchEditor.placeBlock），選取後跟著游標，點左鍵放下，Esc 取消時拿掉。
 */
function placeBlockCopy(text: string, ref: BlockRef, opts: PlaceOptions, done: (placed: boolean) => void): void {
  if (it.tool !== 'select' || it.moving) return done(false);
  let res: { nodes: SList[]; group?: SList };
  try {
    res = state.editorFor().placeBlock(text, { keepAnnotations: opts.keepAnnotations, group: opts.group ? { name: ref.name, libId: `${ref.lib}:${ref.name}` } : undefined });
  } catch (e) {
    setMessage(errorText(e), true);
    return done(false);
  }
  const items = res.nodes.filter((n) => n.head !== 'group');
  if (items.length === 0) return done(false);
  it.notify();
  it.selection.replace(items);
  const at = cursorWorld();
  it.startMove(blockAnchor(state.current.doc, items) ?? at, 'move', { undoOnCancel: true, onEnd: done });
  it.move(at);
  canvas.focus();
  afterInput();
}

/**
 * Place as sheet（rec-sdb1 sheet）：進入圖紙工具，兩點畫出圖紙後 Sheet Properties 預填區塊名稱與「區塊.kicad_sch」；
 * OK 後子圖就是區塊的內容（blockSheetDoc），勾了 Place as group 時圖紙包成連結到區塊的群組。
 */
function placeBlockSheet(text: string, ref: BlockRef, opts: PlaceOptions, done: (placed: boolean) => void): void {
  if (it.moving) return done(false);
  setTool('sheet');
  const prev = { name: it.params.sheetName, file: it.params.sheetFile };
  it.params.sheetName = ref.name;
  it.params.sheetFile = `${ref.name}.kicad_sch`;
  it.params.sheetBlock = {
    text,
    group: opts.group ? { name: ref.name, libId: `${ref.lib}:${ref.name}` } : undefined,
    done: (placed) => {
      it.params.sheetName = prev.name;
      it.params.sheetFile = prev.file;
      syncToolUi();
      done(placed);
    },
  };
  canvas.focus();
}

/** Design Blocks 面板的預覽（rec-sdb1 panel-tree：原理圖的底色與格點，內容縮放到置中填滿；邊界比例推定）。 */
function drawBlockPreview(cv: HTMLCanvasElement, text: string | undefined): void {
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width));
  const hh = Math.max(1, Math.round(r.height));
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(hh * dpr);
  const c = cv.getContext('2d');
  if (!c) return;
  const token = String(Number(cv.dataset.token ?? 0) + 1);
  cv.dataset.token = token;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = pal.background;
  c.fillRect(0, 0, w, hh);
  let sc: ReturnType<typeof buildScene> | undefined;
  try {
    sc = text ? buildScene(SchematicDoc.parse(text), { frame: false }) : undefined;
  } catch {
    sc = undefined;
  }
  const b = sc?.bounds;
  if (!sc || !b) return;
  const bw = Math.max(b.maxX - b.minX, 2.54);
  const bh = Math.max(b.maxY - b.minY, 2.54);
  const scale = Math.min(w / (bw * 1.2), hh / (bh * 1.2));
  const x0 = (b.minX + b.maxX) / 2 - w / 2 / scale;
  const y0 = (b.minY + b.maxY) / 2 - hh / 2 / scale;
  drawGrid(c, gridDrawOptions(), { minX: x0, minY: y0, maxX: x0 + w / scale, maxY: y0 + hh / scale }, it.grid, scale, (x, y) => [(x - x0) * scale, (y - y0) * scale]);
  const svg = sceneToSvg(sc, { background: 'none' })
    .replace(/viewBox="[^"]*"/, `viewBox="${x0} ${y0} ${w / scale} ${hh / scale}"`)
    .replace(/width="[^"]*" height="[^"]*"/, `width="${w}" height="${hh}"`);
  const img = new Image();
  img.onload = () => {
    if (cv.dataset.token === token) c.drawImage(img, 0, 0, w, hh);
  };
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function paste(mode: PasteMode = 'unique', given?: string): Promise<void> {
  // 鍵盤貼上由 paste 事件帶來文字；選單貼上才讀 navigator.clipboard（需要安全環境與授權，不行時用上次複製的內容）
  const text = given ?? (await readClipboardText()) ?? '';
  if (given === undefined && !text && !clipboard) setMessage('瀏覽器不允許讀取系統剪貼簿；請改用 Ctrl+V');
  const ed = state.editorFor();
  let nodes: SList[] = [];
  for (const t of [text, clipboard]) {
    if (!t.trim()) continue;
    try {
      // 圖紙只接受本專案已載入的子圖檔案
      nodes = ed.pasteText(t, (n) => n.head !== 'sheet' || state.byFile.has(n.children('property').find((p) => p.argText(0) === 'Sheetfile')?.argText(1) ?? ''), mode);
      break;
    } catch (e) {
      if (t === clipboard || !clipboard.trim()) return setMessage(errorText(e), true);
    }
  }
  if (nodes.length === 0) return setMessage('剪貼簿是空的');
  it.notify();
  it.selection.replace(nodes);
  // 貼上的物件跟著游標（中心對準游標），點一下放下，Esc 取消貼上
  const b = nodes.map((n) => (scene ? nodeBounds(scene, n) : undefined)).filter((x) => !!x);
  const from = b.length > 0 ? { x: (Math.min(...b.map((x) => x!.minX)) + Math.max(...b.map((x) => x!.maxX))) / 2, y: (Math.min(...b.map((x) => x!.minY)) + Math.max(...b.map((x) => x!.maxY))) / 2 } : cursorWorld();
  it.startMove(from, 'move', { undoOnCancel: true });
  it.move(cursorWorld());
  afterInput();
}

/** KiCad 的屬性對話框的環境：單位、改完後的通知、標籤名稱清單、圖紙的頁碼與階層路徑。 */
function dialogCtx(): DialogContext {
  const inst = state.current;
  return {
    ed: state.editorFor(),
    doc: inst.doc,
    units: () => display.units,
    changed: () => {
      it.notify();
      afterInput();
    },
    // KiCad 的訊息框：Error 只有 OK；Question（確認）是 Yes／No
    alert: async (title, message) => void (await choose(title, message, [{ label: 'OK', value: 'ok', kind: 'primary' }])),
    confirm: async (title, message) => (await choose(title, message, [{ label: 'No', value: '' }, { label: 'Yes', value: 'yes', kind: 'primary' }])) === 'yes',
    fieldTemplates: () => fieldTemplates.get(),
    editTable: (t) => void editProperties([t], dialogCtx())?.then(() => canvas.focus()),
    labelNames: () => [...new Set([...inst.doc.labels(), ...inst.doc.globalLabels(), ...inst.doc.root.children('hierarchical_label')].map((n) => n.argText(0) ?? '').filter(Boolean))].sort(),
    sheetPath: (sheet) => [stemOf(state.rootPath), ...inst.namePath.split('/').filter(Boolean), sheet.children('property').find((p) => p.argText(0) === 'Sheetname')?.argText(1) ?? ''].join('/'),
    sheetPage: (sheet) => {
      const paths = sheet.child('instances')?.children('project').flatMap((p) => p.children('path')) ?? [];
      return (paths.find((p) => p.argText(0) === inst.instancePath) ?? paths[0])?.text('page') ?? '';
    },
  };
}

/** KiCad 的 Properties…（E）：依選取的物件開對應的屬性對話框（dialogs.ts）。 */
async function openPropertiesDialog(): Promise<void> {
  await editProperties(it.selection.items(), dialogCtx());
  canvas.focus();
}

function setUnits(u: typeof display.units): void {
  display.units = u;
  statusUnits.textContent = u;
  queueNetNavRefresh();
  actions.notify();
}

async function quit(): Promise<void> {
  if (state.dirty && !(await confirmDialog('尚未儲存', '有未儲存的變更，仍要關閉嗎？', '關閉', true))) return;
  closing = true;
  await webos.close().catch(() => undefined);
}

let closing = false;

// ───────────── File → Open／Save As（VFS 檔案對話框，D12A-45） ─────────────

const SCH_FILTER: FileFilter = { label: 'KiCad s-expression schematic files (*.kicad_sch)', patterns: ['*.kicad_sch'] };
const OPEN_FILTERS: readonly FileFilter[] = [
  { label: 'All KiCad schematic files (*.kicad_sch; *.sch)', patterns: ['*.kicad_sch', '*.sch'] },
  SCH_FILTER,
  { label: 'KiCad legacy schematic files (*.sch)', patterns: ['*.sch'] },
];

/** 示範模式（不在 WebOS 殼層中）的檔案：記憶體中的 demo 磁碟區。 */
const demoFiles = new Map<string, string>();

/** 檔案對話框用的檔案系統：WebOS 的 VFS；示範模式是 demoFiles。 */
function dialogFs(): FileDialogFs {
  if (webos.embedded) return webos.fs;
  const now = new Date().toISOString();
  const dirs = (): Set<string> => {
    const out = new Set<string>(['demo:/']);
    for (const f of demoFiles.keys()) for (let d = parentOf(f); !out.has(d); d = parentOf(d)) out.add(d);
    return out;
  };
  return {
    list: async (d) => {
      const all = dirs();
      if (!all.has(d)) throw Object.assign(new Error(`not found: ${d}`), { status: 404 });
      return [
        ...[...all].filter((x) => x !== d && parentOf(x) === d).map((x) => ({ name: baseName(x), path: x, size: 0, mod_time: now, is_dir: true })),
        ...[...demoFiles].filter(([x]) => parentOf(x) === d).map(([x, t]) => ({ name: baseName(x), path: x, size: new TextEncoder().encode(t).length, mod_time: now, is_dir: false })),
      ];
    },
    volumes: async () => [{ name: 'demo', writable: true }],
    mkdir: async (p) => demoFiles.set(`${p}/.keep`, ''),
  };
}

const placesFor = (): { label: string; path: string }[] => [{ label: state.projectName, path: parentOf(state.rootPath) }];

/** 在新視窗開啟另一份原理圖並關閉這個（KiCad 的 Open 換掉目前的專案；WebOS 每個視窗一份原理圖）。 */
async function switchTo(path: string): Promise<void> {
  if (!webos.embedded) return setMessage(`示範模式：無法開啟 ${path}（請在 WebOS 中使用）`, true);
  await webos.launch('schematic', { path });
  closing = true;
  await webos.close().catch(() => undefined);
}

/** File → Open（KiCad：Open Schematic）。 */
async function openSchematic(): Promise<void> {
  const path = await fileDialog({ title: 'Open Schematic', mode: 'open', fs: dialogFs(), dir: parentOf(state.rootPath), filters: OPEN_FILTERS, places: placesFor() });
  canvas.focus();
  if (!path || path === state.rootPath) return;
  if (path.endsWith('.sch')) return void (await alertDialog('無法開啟', 'KiCad 舊格式原理圖（.sch）尚未支援，請先在 KiCad 中另存為 .kicad_sch。'));
  if (state.dirty && !(await confirmDialog('尚未儲存', '有未儲存的變更，仍要開啟其他原理圖嗎？', '開啟', true))) return;
  try {
    await switchTo(path);
  } catch (e) {
    setMessage(`無法開啟：${errorText(e)}`, true);
  }
}

/**
 * File → Save As（KiCad：Schematic Files）。子圖依 Copy all／Copy internal only／Do not copy 處理（見 save-as.ts，錄製自 KiCad 10.0.8）；
 * 勾選 Create a new project 時一併寫出 `<名稱>.kicad_pro`。完成後開啟新的檔案（與 KiCad 相同，之後編輯的是新檔案）。
 */
async function saveSchematicAs(): Promise<void> {
  const host = new KiDialog({ title: '' });
  const newProject = new CheckCtrl(host, 'Create a new project for this schematic', true);
  const sheets = new ChoiceCtrl(host, [{ value: 'all', label: 'Copy all subsheets' }, { value: 'internal', label: 'Copy internal subsheets only' }, { value: 'none', label: 'Do not copy subsheets' }], 'internal');
  const extra = h('div', { class: 'kd-file-extra-row' }, newProject.el, sheets.el);
  const path = await fileDialog({ title: 'Schematic Files', mode: 'save', fs: dialogFs(), dir: parentOf(state.rootPath), name: baseName(state.rootPath), filters: [SCH_FILTER], places: placesFor(), extra });
  canvas.focus();
  if (!path) return;
  const dir = parentOf(path);
  const files = [...state.byFile].map(([file, doc]) => ({ file, doc, path: state.paths.get(doc) ?? '' }));
  const plan = planSaveAs(state.dir, dir, files, sheets.select.value as SubsheetCopy);
  const writes = [{ path, doc: state.root }, ...plan.copies.map((c) => ({ path: c.to, doc: state.byFile.get(c.from)!, copy: true }))];
  try {
    for (const w of writes) {
      // 子圖的位置沒變（同一資料夾、只改根圖名稱）、沒有修改、也不必改 Sheetfile 時不必重寫
      const text = serializeWithSheetFiles(w.doc, plan.renames);
      if (w.path === state.paths.get(w.doc) && !state.dirtyDocs().includes(w.doc) && text === w.doc.serialize()) continue;
      await io.writeText(w.path, text);
    }
    if (newProject.input.checked) {
      const stem = baseName(path).replace(/\.kicad_sch$/, '');
      const old = await io.readText(state.rootPath.replace(/\.kicad_sch$/, '.kicad_pro')).catch(() => '');
      let json: Record<string, unknown> = {};
      try {
        json = old ? (JSON.parse(old) as Record<string, unknown>) : {};
      } catch {
        json = {};
      }
      json.meta = { ...((json.meta as object) ?? { version: 3 }), filename: `${stem}.kicad_pro` };
      await io.writeText(joinVfs(dir, `${stem}.kicad_pro`), JSON.stringify(json, null, 2) + '\n');
    }
  } catch (e) {
    return setMessage(`另存失敗：${errorText(e)}`, true);
  }
  if (!webos.embedded) return setMessage(`示範模式：已另存為 ${path}（已下載）`);
  await switchTo(path).catch((e) => setMessage(`已另存，但無法開啟 ${path}：${errorText(e)}`, true));
}

const joinVfs = (dir: string, rel: string): string => (dir.endsWith('/') ? dir : `${dir}/`) + rel;

// ───────────── 起動 ─────────────

function buildUi(): void {
  // KiCad 的版面：可停靠面板（屬性、階層）→ 左工具列 → 畫布 → 右工具列 →（停在右側的面板）。
  // 面板要先建立：選單與工具列建立時就會查詢 View → Panels 的勾選狀態
  selFilter = new SelectionFilter({ layout: SCH_FILTER_LAYOUT, storageKey: 'webos.schematic.selfilter', unsupported: ['pins'] });
  netNavMenu = new ContextMenu(actions, {});
  netNav = new NetNavigator({ nets: () => buildNetNavigator(state.design, state.getGraph(), lengthText), jump: focusNavItem, menu: netNavMenu, storageKey: 'webos.schematic.netnav.mode' });
  dock = new Dock('webos.schematic.dock', [
    { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left' },
    { id: 'netnav', title: 'Net Navigator', el: netNav.el, side: 'left', visible: false },
    { id: 'hierarchy', title: 'Schematic Hierarchy', el: hierBox, side: 'left' },
    { id: 'selfilter', title: 'Selection Filter', el: selFilter.el, side: 'left', fixed: true },
    // 設計區塊面板停在右側、寬 300（rec-sdb1 panel：x=1099、300×743，標題列 Design Blocks）
    ...(dbUi ? [{ id: 'dblocks', title: 'Design Blocks', el: dbUi.pane.el, side: 'right' as const, visible: false }] : []),
  ], { width: { left: 302, right: 300 } }); // KiCad 10.0.8 在 1400×900 視窗的預設左側寬度（錄製 schpanes-0）
  dock.onChange(() => {
    dbUi?.dockChanged();
    if (dock.isVisible('netnav')) netNav.refresh();
    actions.notify();
    requestAnimationFrame(resize);
  });
  buildSearch();
  menubar = new MenuBar(EESCHEMA_MENUS, actions, EESCHEMA_MENU_ACTIONS);
  ctxMenu = new ContextMenu(actions, SCH_CONTEXT_ACTIONS);
  ctxMenu.onClose(() => {
    if (!document.querySelector('dialog:modal')) canvas.focus();
    draw();
  });
  const variant = (): HTMLElement => {
    const s = h('select', { class: 'kui-tb-control', disabled: true, title: `${actionLabel('control.currentVariant')}（尚未支援）` }, h('option', {}, '< Default >'));
    return s;
  };
  variantControl = variant;
  const tp = toolbarStore.get();
  tbTop = new Toolbar(effectiveToolbar(tp, 'Top main', SCH_TOOLBAR_DEFAULTS), actions, 'horizontal', { 'control.currentVariant': variant, 'control.IPCPlugin': () => null });
  tbLeft = new Toolbar(effectiveToolbar(tp, 'Left', SCH_TOOLBAR_DEFAULTS), actions, 'vertical');
  tbRight = new Toolbar(effectiveToolbar(tp, 'Right', SCH_TOOLBAR_DEFAULTS), actions, 'vertical');
  const top = tbTop;
  const leftTb = tbLeft;
  const rightTb = tbRight;
  statusUnits.textContent = display.units;
  app.append(
    menubar.el,
    top.el,
    h('div', { class: 'kui-workspace' }, dock.left, leftTb.el, h('div', { class: 'sch-center' }, h('div', { class: 'sch-stage' }, canvas), searchPane.el), rightTb.el, dock.right),
    messagePanel.el,
    h('div', { class: 'statusbar' }, statusMsg, statusZoom, statusCursor, statusRel, statusGrid, statusUnits, statusTool),
  );
}

function makeIo(): FileIO & { writeBytes(p: string, d: Uint8Array): Promise<void> } {
  return {
    readText: (p) => webos.fs.readText(p),
    writeText: async (p, t) => void (await webos.fs.write(p, t, true)),
    async writeBytes(p, d) {
      const ab = d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer;
      await webos.fs.write(p, ab, true);
    },
    list: async (dir) => (await webos.fs.list(dir)).map((f) => f.name),
  };
}

/** 沒有在 WebOS 殼層中執行（獨立開啟頁面）時的示範：記憶體內的範例原理圖，儲存會以下載方式取得檔案。 */
async function demoProject(): Promise<ProjectState> {
  const files = demoFiles;
  files.set('demo:/demo/demo.kicad_sch', demoDocument().serialize());
  io = {
    readText: async (p) => {
      const t = files.get(p);
      if (t === undefined) throw new Error('not found');
      return t;
    },
    writeText: async (p, t) => {
      files.set(p, t);
      const a = h('a', { href: URL.createObjectURL(new Blob([t], { type: 'text/plain' })), download: baseName(p) });
      document.body.append(a);
      a.click();
      a.remove();
    },
    list: async () => [],
  };
  return loadProject(io, 'demo:/demo/demo.kicad_sch');
}

async function main(): Promise<void> {
  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  const path = args.path ?? '';
  try {
    if (webos.embedded && path.endsWith('.kicad_sch')) {
      io = makeIo();
      state = await loadProject(io, path);
      writableVolumes = await webos.fs
        .volumes()
        .then((vs) => new Set(vs.filter((v) => v.writable).map((v) => v.name)))
        .catch(() => null);
    } else if (!webos.embedded) state = await demoProject();
    else {
      app.append(h('div', { class: 'empty' }, '請在檔案管理員中雙擊 .kicad_sch 檔案，並選擇「原理圖編輯器」。'));
      return;
    }
  } catch (e) {
    app.append(h('div', { class: 'empty error' }, `無法開啟：${errorText(e)}`));
    return;
  }
  bindInteraction();
  const settings = await openUserSettings(webos);
  guard = new SaveGuard({ webos, settings, isDirty: () => state.dirty, idle: () => it.idle && !rubber && !panning, autoSave: () => save(true), externalChange, message: setMessage });
  mousePrefs = mousePrefsStore(settings);
  editPrefs = editPrefsStore(settings);
  gridPrefs = gridPrefsStore(settings);
  gridPrefs.current = () => coords.gridMm;
  fieldTemplates = fieldTemplatesStore(settings);
  displayStore = formStore(settings, 'kicad.sch.display', SCH_DISPLAY_SPEC);
  toolbarStore = toolbarPrefsStore(settings, 'kicad.sch.toolbars', SCH_TOOLBAR_DEFAULTS);
  colorStore = colorThemeStore(settings);
  setupActions(settings);
  applyGridPrefs();
  it.lineMode = () => editPrefs.get().lineMode;
  it.dragMode = () => (editPrefs.get().dragIsDrag ? 'drag' : 'move');
  it.autoAnnotate = () => editPrefs.get().autoAnnotate;
  it.sheetColors = () => ({ border: editPrefs.get().sheetBorder, background: editPrefs.get().sheetBackground });
  applyDisplayPrefs();
  applyColorTheme();
  buildUi();
  wireCanvas();
  setupProbe();
  new ResizeObserver(resize).observe(canvas);
  rebuildScene();
  renderProps();
  renderHier();
  syncToolUi();
  requestAnimationFrame(() => {
    resize();
    fitView();
    refresh();
  });
  void state.loadSymbolLibraries(io).catch(() => undefined);
  if (webos.embedded) void guard.watcher.track(...state.filePaths()).then(() => guard.start());
  setMessage(webos.embedded ? '' : '示範模式（不在 WebOS 殼層中）：儲存會下載檔案');
  window.addEventListener('beforeunload', (e) => {
    if (state.dirty && !closing) e.preventDefault();
  });
}

void main();
