// PCB 編輯器（Phase 15-B）：KiCad 10.0.8 的框架——選單、四條工具列（KiCad 寫出的預設 JSON）、左邊 Properties、
// 右邊 Appearance（Layers／Objects／Nets）與 Selection Filter、訊息面板、狀態列。
// 畫面：`buildBoardScene`（D15-1，逐層與 `kicad-cli pcb export svg` 比對）編成批次後用 Canvas 2D 畫（D15-4）。
// 編輯（15-C，D15-5／D15-6）：點選、框選、Selection Filter、R／Shift+R／F／M／Del／Ctrl+Z／Ctrl+Y、拖曳移動、
// Properties 可編輯；運算在 `pcb-core/board-edit.ts`（與 KiCad 存出的檔逐位元組比對），存檔先照 KiCad 的順序排序。
// 原型保留的：Board Setup、DRC、覆銅填充、手動單線／過孔與 3D 視窗。
import '@webos/kicad-ui/style.css';
import './style.css';
import { BoardDoc, EdaEditor, SList, atomText, list, segmentSegmentDistance, serialize, sym, unescapeLabel, uuidOf, type BoardShape, type Via } from '@webos/eda-core';
import { drawEditHandles, fitView, kicadZoom, parseBoardColor, scaleFromKicadZoom, screenToWorld, zoomAt, type View } from '@webos/fp-editor';
import {
  DEFAULT_CONSTRAINTS,
  applyBlockLayout,
  blockAnchor,
  blockCopies,
  boardLayers,
  boardMargins,
  boardTextVars,
  buildBoardScene,
  buildPickIndex,
  categoryOf,
  compileBoard,
  drawBoard,
  drawItems,
  editCtx,
  flipPivot,
  netCodes,
  nm,
  normalizeLoaded,
  pickAt,
  pickBox,
  readBarcode,
  readTable,
  tableCellNodes,
  tableOfBoardCell,
  tablePrims,
  rotatePivot,
  sortForSave,
  transformChild,
  transformItem,
  normalizeAfterEdit,
  type BoardOp,
  type EditCtx,
  type Pickable,
  type PickIndex,
  applyZoneFills,
  fillZones,
  unfillZone,
  zoneFillProject,
  applyTeardropPlan,
  insertTopLevel,
  planTeardrops,
  TEARDROP_DIALOG_DEFAULTS,
  type TeardropDialogState,
  zoneNodes,
  graphicPrims,
  inspectBoardNets,
  netRefs,
  netclassResolver,
  readStackup,
  defaultStackup,
  type Stackup,
  unescapeNetName,
  type NetInspectorData,
  pcbPalette,
  nextCornerMode,
  type TrackCornerMode,
  MoveRatsnest,
  viaLayers,
  viaPrims,
  DrcRunner,
  drcReportText,
  druCompileError,
  drcSeverities,
  drcToKicadJson,
  exclusionsJson,
  readExclusions,
  withExclusion,
  type DrcItem,
  type DrcInclude,
  type DrcViolation,
  type BoardScene,
  type CompiledBoard,
  type PcbPalette,
  detachPlan,
  childPosition,
  groupIndex,
  groupLeaves,
  groupLibId,
  groupMembers,
  linkSelectionGroup,
  groupTree,
  isItemLocked,
  setItemLocked,
  makeGroup,
  removeFromGroup,
  selectableGroupOf,
  selectionBox,
  selectionItemBox,
  setTrackNet,
  trackNetChanges,
  setGroupLibId,
  setGroupMembers,
  type GroupIndex,
  areaName,
  areaSource,
  generateRuleAreas,
  matchFootprints,
  mcClasses,
  mcGroups,
  mcSheets,
  placementAreas,
  refOf,
  repeatLayout,
  RouteWorld,
  sourceFootprints,
  type McOps,
  netclassRules,
} from '@webos/pcb-core';
import {
  ActionManager,
  BoardAppearance,
  ContextMenu,
  Dock,
  FP_FILTER_LAYOUT,
  KICAD10_HOTKEYS,
  KICAD_DEFAULT_THEME,
  KiDialog,
  MenuBar,
  MessagePanel,
  PCBNEW_MENUS,
  PCBNEW_MENU_ACTIONS,
  PCBNEW_SCOPES,
  PCB_CONTEXT_ACTIONS,
  PCB_ROUTER_MENUS,
  PCB_TUNER_MENU,
  COORD_ROW,
  PropertyGrid,
  SelectionFilter,
  Toolbar,
  askText,
  clarifySelection,
  composePcbContextMenu,
  withLeaveGroup,
  fileDialog,
  implementHotkeyDialogs,
  kicadLengthFormat,
  lockingSubmenu,
  setLengthDigits,
  pcbnewIncludes,
  PCB_TOOLBAR_DEFAULTS,
  boardColorItems,
  effectiveToolbar,
  overrideFor,
  pcbEditorPages,
  pcbGridLabel,
  pcbPrefsStores,
  pcbTheme,
  type AppearanceModel,
  type AppearanceNets,
  type DynamicItem,
  type FileFilter,
  type MenuEntry,
  type PcbItemKind,
  type PcbPrefsStores,
} from '@webos/kicad-ui';
import { boardColorPreview } from './color-preview';
import { boardOrigin, defaultPcbPrefs, displayCoords, displayDelta, drawCrosshair, overrideKindFor, readPcbPrefs, setDisplayPref, type PcbPrefs } from './pcb-prefs';
import { Viewer3D } from '@webos/model3d';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';
import { PCB_OBJECT_ROWS, boardMessage, drawingSheetPrims, layerSelectorLabel, pcbLayerRows, predefinedSizes, trackWidthChoices, viaChoices, type PcbLayerRow, type PredefinedSizes } from './frame';
import { kindTitle, messageFor, rowsFor, setFootprintAttr, type PropsHost } from './props';
import { mergeRowGroups } from '../shared/kicad-props';
import { setUserCoords, userCoordTransform, userCoords } from '../shared/user-coords';
import type { Prim } from '@webos/fp-editor';
import { layerClassOf } from '../shared/draw';
import { NO_NET, shapeDialog } from '../shared/shape-dialog';
import { boardDefaults, type BoardDefaults } from './board-defaults';
import { applyBoardText, applyBoardTextBox, boardTextBoxSpec, boardTextSpec, newTextBoxSpec, newTextSpec, textBoxNode, textNode } from './board-text';
import { ShapeDrawTool, type LineMode, type ShapeTool } from './draw-tool';
import { boardTextBoxDialog, boardTextDialog, type BoardTextSpec } from './text-dialogs';
import { barcodeNode, pointNode, tableNode, tableSizeFromDrag } from './board-items';
import { barcodeDialog, type BarcodeSpec } from './barcode-dialog';
import { applyCellSpec, applyTableSpec, readCellSpec, readTableSpec, tableCellDialog, tablePropsDialog } from './table-dialogs';
import { dimensionDialog } from './dim-dialog';
import { DimTool } from './dim-tool';
import { boardEditHandles } from './edit-handles';
import type { DimType } from '@webos/pcb-core';
import { applyZone, newZoneSpec, zoneDefaultsFromPro, zoneDialog, zoneKindOf, zoneNode, zoneSpecOf, type ZoneKind, type ZoneSpec } from './zone-dialogs';
import { DrcDialog, type DrcHost, type DrcResults } from './drc-dialog';
import { boardSetupDialog } from './board-setup';
import { teardropDialog } from './teardrop-dialog';
import { designSettings, projectText } from './project-file';
import { NetInspectorPane } from './net-inspector-pane';
import { groupPropertiesDialog } from './group-dialog';
import { DesignBlockUi } from './design-block-ui';
import { applyTuneEdit, boardTiming, DELAY_TOLERANCE, deletePatternEdit, isTuningPattern, netLength, patternBox, patternHit, patternIndex, readPattern, regenerateEdit, stepTune, TUNE_TITLE, TUNE_TOLERANCE, tuneDefaults, TuneTool, type NetTiming, type PatternInfo, type TuneMode, type TuneSettings } from './length-tune';
import { drawTunePreview, TunePopupEl, tuningPropertiesDialog } from './tune-ui';
import { diffPairSizeDialog, drawRoutePreview, loadRouterSettings, placeViaOps, routeOps, routerSettingsDialog, RouteTool, saveRouterSettings, selectedRoutePads, trackViaSizeDialog, viaPlacement, type CustomTrackVia, type DiffPairSize, type RouterSettings, type ViaType } from './route-tool';
import { applyDrag, DragSession, dragStart, type DragMode } from './track-drag';
import { ShoveEngine, ShoveStack, shoveHidden } from './track-shove';
import { breakPoint, breakTrackOps, expandConnection, fullTrackSelection, selectedCopper, unrouteSelection } from './track-connect';
import { applyCleanupPlan, cleanupPlan, DEFAULT_CLEANUP, type CleanupOptions } from './track-cleanup';
import { cleanupTracksDialog } from './cleanup-dialog';
import { fmtArea, trackStats, tracksArea, tracksLength } from './copper-area';
import { layerPairDialog, layerPairIcon, nextLayerPair, readLayerPairPresets, selectLayerDialog, writeLayerPairPresets, type LayerPair, type LayerPairPreset } from './layer-pair';
import type { BlockRef, PlaceOptions } from '../shared/design-blocks';
import { generateRuleAreasDialog, repeatLayoutDialog } from './multichannel-dialogs';
import { align, centerOf, createArray, distribute, duplicateNodes, moveExact, packPlan, positionRelative, setLock, swap, type PlacementHost } from './placement-ui';

const PCB_FILTER: FileFilter = { label: 'KiCad PCB (*.kicad_pcb)', patterns: ['*.kicad_pcb'] };
/** 格點清單取自 Preferences › PCB Editor › Grids（預設是 KiCad 的 22 個）。 */
const gridList = (): readonly number[] => prefs.grids.grids;
const gridText = pcbGridLabel;
/** Preferences › PCB Editor 的設定（15-H4）；關閉偏好設定時 applyPcbPrefs 重讀。 */
let prefs: PcbPrefs = defaultPcbPrefs();
let prefStores: PcbPrefsStores | null = null;
/** Grid Overrides（左側工具列、Ctrl+Shift+G）：KiCad 預設開（pcbnew.json `overrides_enabled`），但各項覆寫預設都沒勾。 */
let gridOverridesOn = true;
/** 依 Preferences › Toolbars 重建四條工具列（main 裡設定）。 */
let applyToolbars: () => void = () => undefined;

/** 關閉偏好設定時：重讀 PCB Editor 頁的設定，套用到格點、色彩、工具列、場景與狀態列。 */
function applyPcbPrefs(): void {
  if (!prefStores) return;
  prefs = readPcbPrefs(prefStores);
  themeBoard = (pcbTheme(prefStores.colors.get()).board ?? KICAD_DEFAULT_THEME.board) as Record<string, unknown>;
  palette = pcbPalette(themeBoard);
  fillGridCombo();
  applyToolbars();
  appearancePanel?.el.replaceWith((appearancePanel = buildAppearance()).el);
  rebuildScene();
  syncStatus();
  // 顯示原點與座標方向可能變了：Properties 的座標重新顯示
  selectionChanged();
  actionsRef?.notify();
}
const ZOOM_STEPS = [0.13, 0.22, 0.35, 0.6, 1, 1.5, 2.2, 3.5, 5, 8, 13, 20, 35, 50, 80, 130, 220, 300];
/** Zoom to Fit 的邊（KiCad 的 Home：closeup 板在 781×722 的畫布上 Zoom 7.91）。 */
const FIT_MARGIN = 0.05;

type Units = 'mm' | 'in' | 'mils';

const webos = new WebOS();
const app = document.getElementById('app')!;

let doc: BoardDoc = BoardDoc.create({ copperLayers: 2 });
let board: BoardShape = doc.shape();
let filePath = '';
let project: unknown = undefined;
/** 讀進來時的 .kicad_pro 文字（寫回時只換改過的鍵，其他位元組不動）與 .kicad_dru。 */
let projectRaw: string | null = null;
let druText: string | undefined;
/** Board Setup › Custom Rules 改過（存板子時一起寫 .kicad_dru）。 */
let druChanged = false;
/** 層表的簽章（Board Setup 改了層名／類型、復原時重建層的清單）。 */
let layerSig = '';
/** 改過的 design_settings 鍵（DRC 的排除、嚴重度）；存檔時寫回 .kicad_pro。 */
const projectChanged = new Set<string>();
/** DRC 的結果（畫布上的標記；Delete All Markers 之後是 null）。 */
let drcResults: DrcResults | null = null;
let drcDialog: DrcDialog | null = null;
const drcRunner = new DrcRunner();
/** uuid → 節點（DRC 交叉探測用；文件改了就重建）。 */
let uuidCache: Map<string, SList> | null = null;
let sizes: PredefinedSizes = { trackWidths: [], vias: [] };
let palette: PcbPalette = pcbPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);
let themeBoard: Record<string, unknown> = KICAD_DEFAULT_THEME.board as Record<string, unknown>;
let view: View = { scale: 10, cx: 0, cy: 0 };
let fitted = false;
let scene: BoardScene = { prims: [], bbox: undefined, unrouted: 0 };
let compiled: CompiledBoard = { items: [], prims: 0 };
/** Board Area Shadow 的路徑（板框輪廓）。 */
let boardArea: Path2D | null = null;
let layerRows: PcbLayerRow[] = [];
let gridStep = 0.5;
let units: Units = 'mm';
let localOrigin = { x: 0, y: 0 };
let layerAlpha = 1;
let dialogOpen = false;
const constraints = { ...DEFAULT_CONSTRAINTS };
/** Fill All Zones 正在算（不重複觸發）。 */
let filling = false;
/** 佈線工具：單線（X）或差分對（6，16-J）。 */
const routeTool = (): boolean => tool === 'track' || tool === 'diffpair';
let tool: 'select' | 'track' | 'diffpair' | 'tune' | 'via' | 'draw' | 'text' | 'tbox' | 'zone' | 'dim' | 'point' | 'barcode' | 'table' = 'select';
/** Draw Filled Zones／Draw Rule Areas：哪一種，與對話框按 OK 之後正在畫外框的區域設定。 */
let zoneKind: ZoneKind = 'copper';
let pendingZone: ZoneSpec | null = null;
/** Board Setup › Text & Graphics 的預設（.kicad_pro）。 */
let gdefaults: BoardDefaults = boardDefaults(undefined);
/** 左側工具列的 Line modes（KiCad 10 預設 Free，rec-pcb9 ln-dwgs）。 */
let lineMode: LineMode = 'free';
/** 繪圖工具進行中的預覽批次。 */
let drawPreview: CompiledBoard | null = null;
/** Draw Text：對話框按 OK 後跟著游標走、點一下放下的文字。 */
let placingText: BoardTextSpec | null = null;
/** Draw Text Boxes：第一個角。 */
let tboxStart: { x: number; y: number } | null = null;
/**
 * 選取的表格格子的底色透明度：rec-pcb11 table-edge-sel 的格子是層色與背景各半（(139,141,109)，背景 (35,45,58)、
 * F.Silkscreen (242,237,161)）。拉表格時的預覽（table-big-prev，(147,152,124)）稍亮，取 0.55。
 */
const CELL_SEL_ALPHA = 0.5;
const TABLE_PREVIEW_ALPHA = 0.55;
/** Properties 正顯示拉出中的表格（showDraftTable）。 */
let draftTableShown = false;
/** Draw Tables 的第一點（15-D2）。 */
let tableStart: { x: number; y: number } | null = null;
/** Interactive Router Settings（Ctrl+<）。 */
let routerSettings: RouterSettings = loadRouterSettings();
/** 佈線中、有網路時：變暗的底圖（同網路的物件提亮），板子或網路改了就重編。 */
let routeBase: { compiled: CompiledBoard; key: string; prims: readonly Prim[]; hidden: ReadonlySet<object> | null } | null = null;
/** 佈線開始時這個網路的飛線：KiCad 佈線中不重算（rec-pcb52 x3-fixed：點一下固定一段後，U1.4→J1.3 的飛線還在、提亮）。 */
let routeRats: { net: string; prims: Prim[] } | null = null;
let actionsRef: ActionManager | undefined;
let appearancePanel: BoardAppearance | null = null;
let selFilterRef: SelectionFilter | null = null;

// ─── 編輯狀態（15-C） ───
let editor = new EdaEditor(doc);
let ectx: EditCtx = editCtx(doc.root);
/** 讀檔時的網路編號（舊格式的板存檔時照這個排序）。 */
let netsAtLoad = netCodes(doc.root);
let picks: PickIndex = { items: [], byNode: new Map(), parent: new Map() };
let selected: Pickable[] = [];
/**
 * 群組（15-H2）：板上的群組關係、每個群組的可選取物件（外框是成員外框的聯集，沒有自己的幾何：點到成員時換成群組），
 * 與雙擊進入的群組（進入後點選的是群組底下那一層）。
 */
let gidx: GroupIndex = { groups: [], parentOf: new Map(), byUuid: new Map() };
let groupPicks = new Map<SList, Pickable>();
/** tuning pattern（16-K）：generated 節點的可選取物件（外框＝base line 往兩側各 max_amplitude＋線寬一半，rec-pcb75 sel）與成員 → 圖樣。 */
let tunePicks = new Map<SList, Pickable>();
let tuneOfMember = new Map<SList, SList>();
let enteredGroup: SList | null = null;
/** 選取的物件高亮後的批次（選取改變或場景重建時重編）。 */
let selCompiled: CompiledBoard | null = null;
/** Net Inspector 的 Add Net... 加的網路（還沒有物件用到；KiCad 10 的檔案不寫沒用到的網路，所以不存檔）。 */
const addedNets = new Set<string>();
/** 框選中：起點、目前點（世界座標）與方向（右→左＝碰到就選）。 */
let dragBox: { a: { x: number; y: number }; b: { x: number; y: number }; crossing: boolean } | null = null;
/**
 * 移動中（M、拖曳、Duplicate 與 Pack and Move 之後）：被移動物件以外的畫面、移動中物件的高亮批次、錨點與目前位移（mm）。
 * `follow` 是錨點保持與游標的相對位置、點左鍵放下（Duplicate）；`tx` 表示開著一個復原交易（放下時提交，取消時整個復原）。
 */
let moving: {
  items: Pickable[];
  mode: 'key' | 'drag' | 'follow';
  tx?: boolean;
  anchor: { x: number; y: number };
  startRaw: { x: number; y: number };
  delta: { x: number; y: number };
  base: CompiledBoard;
  moved: CompiledBoard;
  /** 即時飛線（受影響網路的舊飛線不畫在 base 裡）。 */
  rats: MoveRatsnest | null;
  /** 放下（true）或取消（false）之後（設計區塊的連續放置）。 */
  after?: (commit: boolean) => void;
} | null = null;

// ─── 手動佈線（15-I，D15-33） ───
/**
 * 線寬與過孔尺寸的來源（16-D，rec-pcb62）：Track／Via 下拉選的預定義尺寸（trackIdx、viaIdx，第 0 項是 use netclass），
 * 或 Q（Custom Track/Via Size）設的自訂值——這時兩個下拉都是空白，線寬與過孔都用自訂的（qset、qvia）；之後按 W 從原本的
 * 位置往下一個，Via 下拉回到原本的選項（qw）。
 */
let trackIdx = 0;
let viaIdx = 0;
let customSize: CustomTrackVia = { track: 0.2, viaDiameter: 0.5, viaDrill: 0.3 };
let useCustomSize = false;
/** 右鍵 Select Differential Pair Dimensions › Use Custom Values… 設的差分對尺寸（16-J）；Use Net Class Values 改回類別的。 */
let dpCustom: DiffPairSize | null = null;
let useDpCustom = false;
/** 工具列的 Automatically select track width（預設按下；右鍵選單的 Use Starting Track Width）。 */
let autoTrackWidth = true;
/**
 * 層對（16-E，rec-pcb63）：Route › Set Layer Pair… 或 Shift+V 設的；null＝還沒設過（工具列的 Set Layer Pair 是一般的層
 * 圖示，層對是最上、最下層，shiftv）。預設存在專案檔 board.layer_pairs（preset）；層對本身不存檔（pair12 的 .kicad_prl 沒有）。
 */
let layerPair: LayerPair | null = null;
let layerPairPresets: LayerPairPreset[] = [];
function currentLayerPair(): LayerPair {
  const cu = board.copperLayers;
  if (layerPair && cu.includes(layerPair[0]) && cu.includes(layerPair[1])) return layerPair;
  return [cu[0] ?? 'F.Cu', cu[cu.length - 1] ?? 'B.Cu'];
}
function trackOverride(): number | null {
  if (useCustomSize) return customSize.track;
  return trackIdx >= 1 && trackIdx < sizes.trackWidths.length ? sizes.trackWidths[trackIdx]! : null;
}
function viaOverride(): { diameter: number; drill: number } | null {
  if (useCustomSize) return { diameter: customSize.viaDiameter, drill: customSize.viaDrill };
  return viaIdx >= 1 && viaIdx < sizes.vias.length ? sizes.vias[viaIdx]! : null;
}
/** Track／Via 下拉顯示目前的選項（自訂時空白）。 */
function showSizes(): void {
  trackIdx = Math.min(trackIdx, Math.max(0, sizes.trackWidths.length - 1));
  viaIdx = Math.min(viaIdx, Math.max(0, sizes.vias.length - 1));
  if (useCustomSize) trackSel.selectedIndex = viaSel.selectedIndex = -1;
  else {
    trackSel.value = String(trackIdx);
    viaSel.value = String(viaIdx);
  }
}
/** 換了尺寸：下拉、線頭與訊息面板跟著變。 */
function sizesChanged(): void {
  showSizes();
  if (router.routing) msgPanel.set(router.message());
  actionsRef?.notify();
  requestDraw();
}
function selectTrackSize(i: number): void {
  useCustomSize = false;
  trackIdx = i;
  sizesChanged();
}
function selectViaSize(i: number): void {
  useCustomSize = false;
  viaIdx = i;
  sizesChanged();
}
/**
 * 佈線中第一下 W／Shift+W 不換（wroute、wpow、wr3、wrsw、wrpre：之前選了什麼都一樣），只是之後不再沿用起點走線的寬度，
 * 第二下才一格一格換；用著 Q 的自訂尺寸時第一下就換（qw）；這次佈線已經從右鍵選單選過線寬時也照換（ctxww）；過孔的
 * '／\ 沒有這回事（vr）。推定和 Automatically select track width 有關（錄到的都是按著的時候），關掉時第一下也照換。
 * 回傳 true＝這一下被吃掉。
 */
let widthKeySession = -1;
function widthKeySwallowed(): boolean {
  if (!router.routing) return false;
  router.chooseWidth();
  if (widthKeySession === router.session) return false;
  widthKeySession = router.session;
  return autoTrackWidth && !useCustomSize;
}

/** 右鍵選單 Use Net Class Values：兩個下拉回到 netclass，並關掉 Automatically select track width（ctxnc：工具列按鈕彈起）。 */
function useNetclassSizes(): void {
  useCustomSize = false;
  autoTrackWidth = false;
  trackIdx = viaIdx = 0;
  sizesChanged();
}
function setAutoTrackWidth(on: boolean): void {
  autoTrackWidth = on;
  sizesChanged();
}
/**
 * 右鍵選單 Select Track/Via Width 的勾選（rec-pcb62）：自訂尺寸時只勾 Use Custom Values（ctxcu-2，工具列的自動線寬
 * 按鈕還按著）；否則自動線寬按著時只勾 Use Starting Track Width，選了 0.8 也不勾（ctxr、ctxw-2）；關掉時勾目前的線寬與
 * 過孔，兩個都是 netclass 時也勾 Use Net Class Values（ctxnc-2）。
 */
function sizeChecks(): { starting: boolean; netclass: boolean; custom: boolean; track: number; via: number } {
  const plain = !useCustomSize && !autoTrackWidth;
  return {
    starting: autoTrackWidth && !useCustomSize,
    netclass: plain && trackIdx === 0 && viaIdx === 0,
    custom: useCustomSize,
    track: plain ? trackIdx : -1,
    via: plain ? viaIdx : -1,
  };
}
/**
 * Q：Track and Via Dimensions 對話框；欄位是上次設的自訂值（一開始 0.2、0.5、0.3，和目前的線寬無關：rec-pcb62 qpow 在
 * Power 網路 0.4 的線上按 Q 也是 0.2），OK 後改用自訂尺寸。
 */
/** Differential Pair Dimensions 對話框（rec-pcb72 dcust）：初值是目前的差分對尺寸，OK 後改用自訂的。 */
async function openDiffPairSize(): Promise<void> {
  const r = netclassRules(project, router.nets[0] ?? '');
  const cur = useDpCustom && dpCustom ? dpCustom : { width: r.diffPairWidth, gap: r.diffPairGap, viaGap: r.diffPairViaGap };
  const v = await diffPairSizeDialog(cur);
  canvas.focus();
  if (!v) return;
  dpCustom = v;
  useDpCustom = true;
  router.cornerChanged();
  routeChanged();
}

/** Ctrl+L（調長工具中）：Tuning Pattern Properties 改工具的設定，拉蛇形中立刻照新的設定重算（rec-pcb73 tset）。 */
async function openTuneSettings(): Promise<void> {
  const r = await tuningPropertiesDialog(tuneSettings(), undefined, tuneMode);
  canvas.focus();
  if (!r) return;
  tuneSettingsCur[tuneMode] = r;
  tuner.refresh();
}

/** 選到 tuning pattern 按 E（或雙擊）：改屬性後照 base line 重做（rec-pcb75 seledit：目標 25 → 和 t25 相同）。 */
async function editTuningPattern(g: SList): Promise<void> {
  const info = readPattern(g);
  // 時域的圖樣：對話框顯示延遲目標（16-M）
  const cur: TuneSettings = info.time && info.time.target !== null ? { ...info.settings, target: info.time.target, delay: true } : info.settings;
  const r = await tuningPropertiesDialog(cur, undefined, info.mode);
  if (!r) return;
  if (r.delay) {
    const td = r.target ?? info.time?.target ?? 0;
    const { delay: _d, ...rest } = r;
    regenerateTuning(g, { ...info, settings: { ...rest, target: info.settings.target }, time: { target: info.mode === 'diff_pair_skew' ? null : td, min: td - DELAY_TOLERANCE, max: td + DELAY_TOLERANCE } }, 'Edit Tuning Pattern');
    return;
  }
  const t = r.target ?? info.settings.target ?? 0;
  const [targetMin, targetMax] = r.range ?? [t - TUNE_TOLERANCE, t + TUNE_TOLERANCE];
  const { time: _t, ...plain } = info;
  regenerateTuning(g, { ...plain, settings: { ...r, target: t }, targetMin, targetMax }, 'Edit Tuning Pattern');
}

/** 照新設定重新產生一個 tuning pattern，保持選取（E 的對話框、Properties 面板）。 */
function regenerateTuning(g: SList, next: PatternInfo, label: string): void {
  applyTuneEdit(editor, doc.root, label, regenerateEdit(board, g, next, routeWorld(), netTiming()));
  docChanged();
  const ng = doc.root.lists().find((n) => isTuningPattern(n) && uuidOf(n) === uuidOf(g));
  const pk = ng && tunePicks.get(ng);
  if (pk) setSelection([pk]);
}

/** Edit › Update All Tuning Patterns（rec-pcb75 upd：形狀照 target_length，狀態照存檔的 min／max）。 */
function updateAllTuning(): void {
  const pats = doc.root.lists().filter(isTuningPattern);
  if (!pats.length) return;
  const label = 'Update All Tuning Patterns';
  editor.history.transaction(label, () => {
    for (const g of pats) {
      const b = doc.shape();
      applyTuneEdit(editor, doc.root, label, regenerateEdit(b, g, undefined, new RouteWorld(b, project), boardTiming(doc.root, project, b)), false);
    }
  });
  docChanged();
}

async function openCustomSize(): Promise<void> {
  const r = await trackViaSizeDialog(customSize);
  if (!r) return;
  customSize = r;
  useCustomSize = true;
  sizesChanged();
}

/** 對話框裡的銅層（名稱用板上的層名，顏色是 Appearance 的層色）。 */
function copperRowInfo(ids: readonly string[]): { id: string; name: string; color: string }[] {
  return ids.map((id) => ({ id, name: layerRows.find((r) => r.id === id)?.name ?? id, color: layerColorOf(id) ?? '#808080' }));
}

/**
 * Select Layer and Place … Via（<、Alt+<、右鍵，rec-pcb63 sel、selb、selm）：通孔列出全部銅層，盲埋孔與微孔不列目前這一層；
 * 選了就讓線頭帶著那種過孔到選的層（selc、selbc、selmc）。
 */
async function selectLayerAndPlaceVia(type: ViaType): Promise<void> {
  const cur = router.layer;
  if (!cur) return;
  const ids = type === 'through' ? board.copperLayers : board.copperLayers.filter((l) => l !== cur);
  const layer = await selectLayerDialog(copperRowInfo(ids), board.copperLayers, lastClient);
  canvas.focus();
  if (layer && router.routing) router.placeViaTo(layer, type);
}

/** Route › Set Layer Pair…（rec-pcb63 pairdlg、pair12、preset）。 */
async function openLayerPairDialog(): Promise<void> {
  const r = await layerPairDialog(copperRowInfo(board.copperLayers), currentLayerPair(), layerPairPresets);
  canvas.focus();
  if (!r) return;
  layerPair = r.pair;
  const before = JSON.stringify(writeLayerPairPresets(layerPairPresets));
  layerPairPresets = r.presets;
  const after = writeLayerPairPresets(layerPairPresets);
  if (JSON.stringify(after) !== before) {
    const p = (project ?? (project = {})) as { board?: Record<string, unknown> };
    p.board ??= {};
    p.board.layer_pairs = after;
    projectChanged.add('board.layer_pairs');
    updateTitle();
  }
  refreshPairButton();
}

/** Shift+V：換到下一組層對（nextLayerPair；沒有預設時不動）。 */
function cycleLayerPair(): void {
  const next = nextLayerPair(currentLayerPair(), layerPairPresets, board.copperLayers);
  if (!next) return;
  layerPair = next;
  refreshPairButton();
}

/** 工具列的 Set Layer Pair：設過層對之後畫成層對的兩個顏色（rec-pcb63 pair12-after），之前是一般的層圖示（shiftv-1）。 */
function refreshPairButton(): void {
  const btn = document.querySelector<HTMLElement>('[data-action="pcbnew.InteractiveRouter.SelectLayerPair"]');
  if (!btn) return;
  btn.querySelector('.pcb-pair-icon')?.remove();
  const svg = btn.querySelector('svg');
  if (svg) svg.style.display = layerPair ? 'none' : '';
  if (!layerPair) return;
  const p = currentLayerPair();
  const icon = layerPairIcon(layerColorOf(p[0]) ?? '#808080', layerColorOf(p[1]) ?? '#808080', 22);
  btn.append(icon);
}
/**
 * 佈線的障礙物模型（16-A2）：板子或專案檔換了才重建。佈線中（固定、Backspace）板子的變動都是這條網路自己的物件，
 * 同網路本來就不算障礙，所以沿用（jetson 7.7 萬個片段重建要 0.5 s，查一次線頭 < 0.4 ms）。
 */
let routeWorldCache: { board: BoardShape; project: unknown; world: RouteWorld } | null = null;
function routeWorld(): RouteWorld {
  const c = routeWorldCache;
  if (c && c.project === project && (c.board === board || router.routing)) return c.world;
  routeWorldCache = { board, project, world: new RouteWorld(board, project) };
  return routeWorldCache.world;
}
const router = new RouteTool({
  board: () => board,
  project: () => project,
  activeLayer: () => model.active,
  showLayer: (l) => showActiveLayer(l),
  settings: () => routerSettings,
  trackWidth: trackOverride,
  autoTrackWidth: () => autoTrackWidth,
  viaSize: viaOverride,
  diffPairSize: () => (useDpCustom ? dpCustom : null),
  layerPair: currentLayerPair,
  commit: (label, fn) => {
    editor.history.transaction(label, () => fn(routeOps(editor, doc.root, label, board.copperLayers)));
    docChanged();
  },
  undo: () => {
    if (editor.undo()) docChanged();
  },
  postureRadius: () => 50 / view.scale,
  world: routeWorld,
  changed: (structural) => (structural ? routeChanged() : requestDraw()),
  // 瀏覽器不能移動滑鼠指標：只把游標（十字線、座標）移過去，下一次滑鼠移動就回到指標的位置
  warp: (p) => {
    hover = { ...p };
    syncStatus();
    requestDraw();
  },
  finished: () => routeQueueNext(),
});

/**
 * 調長（16-K 單線熱鍵 7、16-L 差分對 8、偏移 9，length-tune.ts）：各模式的設定在第一次用時取專案的預設（Board Setup ›
 * Tuning Patterns），之後 Ctrl+L、1～4 改的值在這次編輯中保留（推定：KiCad 存在工具裡）。
 */
let tuneMode: TuneMode = 'single';
const tuneSettingsCur: Partial<Record<TuneMode, TuneSettings>> = {};
const tuneSettings = (): TuneSettings => (tuneSettingsCur[tuneMode] ??= tuneDefaults(project, tuneMode));
let tuneMembersCache: { root: unknown; board: BoardShape; set: Set<string> } | null = null;
function tuneMembers(): Set<string> {
  if (tuneMembersCache?.board !== board) tuneMembersCache = { root: doc.root, board, set: new Set(patternIndex(doc.root).keys()) };
  return tuneMembersCache.set;
}
/** 網路的延遲（時域調校，16-M）：板子或專案換了才重算。 */
let timingCache: { board: BoardShape; project: unknown; t: NetTiming } | null = null;
function netTiming(): NetTiming {
  if (timingCache?.board !== board || timingCache.project !== project) timingCache = { board, project, t: boardTiming(doc.root, project, board) };
  return timingCache.t;
}
const tuner = new TuneTool({
  board: () => board,
  world: () => routeWorld(),
  timing: () => netTiming(),
  mode: () => tuneMode,
  settings: tuneSettings,
  layer: () => model.active,
  members: tuneMembers,
  pickTol: () => 4 / view.scale,
  commit: (label, edit) => {
    applyTuneEdit(editor, doc.root, label, edit);
    docChanged();
  },
  changed: () => {
    tuneHiCompiled = null;
    requestDraw();
    syncTunePopup();
  },
});
/** 調長工具待命時游標下那條網路（同一層）的高亮（KiCad 的 t30-click：(200,52,52) → (238,194,194)）。 */
let tuneHiCompiled: CompiledBoard | null = null;
let tunePopup: TunePopupEl | null = null;
function syncTunePopup(): void {
  if (!tunePopup) return;
  if (tool !== 'tune' || !cursorInside || !hoverRaw) return tunePopup.show(null, null);
  const { w, h: hh } = canvasSize();
  const flip = model.flip ? -1 : 1;
  tunePopup.show(tuner.popup(), { x: w / 2 + flip * (hoverRaw.x - view.cx) * view.scale, y: hh / 2 + (hoverRaw.y - view.cy) * view.scale });
}

/**
 * Route Selected（Shift+X）、Route Selected From Other End（Shift+E）、Attempt Finish Selected（Shift+F），rec-pcb64：
 * 選取的焊盤（封裝是它的每個焊盤，依序）一個一個佈，一條佈完（落在目標上）接著下一個，都佈完回到選取工具（rspad）；
 * 沒有網路或已經接好的焊盤跳過（推定）。佈的時候 Esc 一次就整個結束、回到選取工具（rsfp）。Shift+F 每一條先試
 * Attempt Finish，成功就接下一個，失敗時停在那一條讓人接手（sffp：N3 要換層，停在 N3，N4 沒有佈；推定接手佈完之後
 * 繼續）。Ctrl+E 之後的那一條也是佈完就回到選取工具（ctrle：雙擊的第二下打開了走線的屬性），用空的佇列表示。
 */
let routeQueue: { pads: { x: number; y: number }[]; fromEnd: boolean; auto: boolean; selected: boolean } | null = null;
let routeQueueBusy = false;

function routeQueueNext(): void {
  const q = routeQueue;
  if (!q || routeQueueBusy || router.routing) return;
  routeQueueBusy = true;
  try {
    while (q.pads.length) {
      const p = q.pads.shift()!;
      if (!router.beginSelected(p, q.fromEnd)) continue;
      if (!q.auto || !router.attemptFinish()) {
        if (router.routing) return;
      }
    }
    routeQueue = null;
    endTools();
  } finally {
    routeQueueBusy = false;
  }
}

function startRouteSelected(fromEnd: boolean, auto: boolean): void {
  const pads = selectedRoutePads(board, selected);
  // 沒有選焊盤或封裝時沒有作用（rsnone：游標在焊盤上也一樣；rsrat：飛線點不到）
  if (!pads.length) return;
  endTools();
  setSelection([]);
  tool = 'track';
  setStatus(auto ? 'Attempt Finish Selected (Autoroute)' : fromEnd ? 'Route Selected From Other End' : 'Route Selected');
  routeQueue = { pads, fromEnd, auto, selected: true };
  routeQueueNext();
  requestDraw();
}

/** 佈線狀態改了：訊息面板（佈線中是佈線的欄位，否則是板子的統計）與重畫。 */
function routeChanged(): void {
  if (router.routing) msgPanel.set(router.message());
  else if (!selected.length) msgPanel.set(boardMessage(board, scene.unrouted));
  requestDraw();
  actionsRef?.notify();
}

/**
 * 佈線中、有網路時的底圖：其他物件 RGB×0.5（背景不變）、同網路的焊盤／走線／過孔與飛線提亮 0.5（rec-pcb52 x2t-end 量到：
 * 白色絲印 (242,237,161) → (121,118,80)、J1.1 的環 (200,52,52) → (100,26,26)、J1.2 → (227,153,153)）。
 * 這次佈線已固定的段不畫在這裡（由 drawRoutePreview 畫外框）。
 */
function routeBaseCompiled(): CompiledBoard | null {
  // 差分對兩條網路都提亮（16-J，rec-pcb71 d0-mid）
  const nets = routeTool() ? router.nets : [];
  const net = nets.length ? nets.join('\n') : null;
  // 推擠中被推動的線與過孔：原本的位置藏掉（drawShoved 畫推過的位置）；沒有網路的線頭也一樣
  const hidden = routeTool() ? router.shovedNodes() : null;
  if (!net && !hidden) return null;
  const key = `${net}|${router.placed.length}`;
  if (routeBase && routeBase.key === key && sameSet(routeBase.hidden, hidden) && routeBase.prims === scene.prims) return routeBase.compiled;
  const placed = new Set<SList>(router.placed);
  const gone = (p: Prim): boolean => !!p.node && (placed.has(p.node) || !!hidden?.has(p.node));
  let src: Prim[];
  if (net) {
    const netRats = (p: Prim): boolean => p.layer === 'ratsnest' && !!p.net && nets.includes(p.net);
    if (router.placed.length === 0 || routeRats?.net !== net) routeRats = { net, prims: scene.prims.filter(netRats) };
    const frozen = routeRats.prims;
    const at = scene.prims.findIndex(netRats);
    src = scene.prims.filter((p) => !netRats(p));
    src.splice(at < 0 ? src.length : at, 0, ...frozen);
    src = netFocusPrims(src.filter((p) => !gone(p)), nets);
  } else src = scene.prims.filter((p) => !gone(p));
  routeBase = { compiled: compileBoard(src, () => new Path2D()), key, prims: scene.prims, hidden: hidden ? new Set(hidden) : null };
  return routeBase.compiled;
}

function sameSet(a: ReadonlySet<object> | null, b: ReadonlySet<object> | null): boolean {
  if (!a || !b) return a === b;
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** 佈線、拖曳中的底圖：網路 net 的物件提亮 0.5，其他 RGB×0.5（見 routeBaseCompiled）。 */
function netFocusPrims(src: readonly Prim[], focus: string | readonly string[]): Prim[] {
  const set = new Set<string>(typeof focus === 'string' ? [focus] : focus);
  const on = (n: string | undefined | null): boolean => !!n && set.has(n);
  const nodes = new Set<SList>();
  for (const t of board.tracks) if (on(t.net)) nodes.add(t.node);
  for (const v of board.vias) if (on(v.net)) nodes.add(v.node);
  for (const z of board.zones) if (on(z.net) && z.node) nodes.add(z.node);
  // 焊盤的間距外框、孔、編號是另外的圖元（node 是焊盤）：跟著焊盤一起提亮（rec-pcb52 x1-mid：J1.1 的外框變淺粉紅、孔變灰）
  for (const p of scene.prims) if (p.kind === 'pad' && on(p.pad.net) && p.node) nodes.add(p.node);
  const dim = (hex: string): string => scaleHex(hex, 0.5);
  return src.map((p): Prim => {
    const mine = p.kind === 'pad' ? on(p.pad.net) : p.layer === 'ratsnest' ? on(p.net) : !!p.node && nodes.has(p.node);
    if (p.kind === 'hole') return mine ? { ...p, color: tintHex(p.color, 0.5), ringColor: tintHex(p.ringColor, 0.5) } : { ...p, color: dim(p.color), ringColor: dim(p.ringColor) };
    if (mine && p.layer === 'ratsnest') {
      // 半透明的飛線先疊到背景上再提亮、不透明（rec-pcb52 x3-fixed：U1.4→J1.3 約 (128,163,173)，平常 (31,127,140)）
      return { ...p, color: tintHex(overHex(p.color, p.alpha, palette.background.hex), 0.5), alpha: 1 } as Prim;
    }
    if (mine) return p.layer === 'padnum' ? p : ({ ...p, color: tintHex(p.color, 0.5) } as Prim);
    return { ...p, color: dim(p.color) } as Prim;
  });
}

/** RGB 乘上 k（變暗）。 */
function scaleHex(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return hex;
  return `#${[1, 2, 3].map((i) => Math.round(Number.parseInt(m[i]!, 16) * k).toString(16).padStart(2, '0')).join('')}`;
}

/** 顏色以不透明度 a 疊在 bg 上的結果。 */
function overHex(hex: string, a: number, bg: string): string {
  const c = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  const b = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg);
  if (!c || !b) return hex;
  return `#${[1, 2, 3].map((i) => Math.round(Number.parseInt(b[i]!, 16) * (1 - a) + Number.parseInt(c[i]!, 16) * a).toString(16).padStart(2, '0')).join('')}`;
}

/** 往白色混 k（提亮）。 */
function tintHex(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return hex;
  return `#${[1, 2, 3].map((i) => { const c = Number.parseInt(m[i]!, 16); return Math.round(c + (255 - c) * k).toString(16).padStart(2, '0'); }).join('')}`;
}

/** Place Vias 的過孔（游標下的物件決定位置、網路與尺寸）。 */
function viaAt(p: { x: number; y: number }): { at: { x: number; y: number }; net: string; size: number; drill: number } {
  return viaPlacement(board, project, p, viaOverride());
}

function placeVia(p: { x: number; y: number }): void {
  const v = viaAt(p);
  editor.history.transaction('Place Via', () => placeViaOps(routeOps(editor, doc.root, 'Place Via', board.copperLayers), board, v));
  docChanged();
}

/** Interactive Router Settings（Ctrl+<）。 */
async function openRouterSettings(): Promise<void> {
  const r = await routerSettingsDialog(routerSettings);
  if (!r) return;
  routerSettings = r;
  saveRouterSettings(r);
  if (router.routing) msgPanel.set(router.message());
}

const model: AppearanceModel = {
  layers: {},
  objects: {},
  opacity: Object.fromEntries(PCB_OBJECT_ROWS.filter((r) => r.opacity !== undefined).map((r) => [r.id, Math.round(r.opacity! * 100)])),
  inactive: 'normal',
  flip: false,
  active: 'F.Cu',
};
const nets: AppearanceNets = {
  // KiCad 依檔案內（跳脫過）的名稱逐字元排序，大寫在小寫前：/VPP_ON、/VPP{slash}MCLR、/pic_sockets/VCC_PIC、GND（rec-pcb）
  nets: () =>
    [...new Set(board.footprints.flatMap((f) => f.pads.map((p) => p.net)).concat(board.tracks.map((t) => t.net), board.vias.map((v) => v.net)).filter((n): n is string => !!n))]
      .concat([...addedNets])
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((name) => ({ name, label: unescapeLabel(name) })),
  classes: () => netClassNames().map((name) => ({ name, noSwatch: name === 'Default' })),
  onNetClassSettings: () => void openBoardSetup('Net Classes'),
  visible: {},
  netColorMode: 'ratsnest',
  ratsnestMode: 'all',
};
/** 左側工具列的顯示切換。 */
const display = { grid: true, ratsnest: true, zoneFill: true, sketchPads: false, sketchVias: false, sketchTracks: false, highContrast: false };

const canvas = h('canvas', { class: 'pcb-canvas', tabindex: 0 });
/** 畫布上方的資訊列（KiCad 的警告，例如 Add Items 選到焊盤時）：幾秒後自動收起（推定）。 */
const infoBarEl = h('div', { class: 'pcb-infobar', role: 'status', hidden: true });
const cursorCanvas = h('canvas', { class: 'pcb-cursor', 'aria-hidden': 'true' });
/** 調長工具的長度小框（tune-ui 的 TunePopupEl）放在這裡。 */
const tunePopupHost = h('div', { class: 'pcb-tune-popup-host' });
tunePopup = new TunePopupEl(tunePopupHost);
/** 游標在畫布外時不畫十字線。 */
let cursorInside = false;

/**
 * 游標十字線（Display Options › Cursor，rec-pcb47）：畫在吸附後的位置。Always show crosshairs 關掉時，只有在選取以外的工具
 * 或移動物件中才畫（推定）。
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
  if (!cursorInside || !hover || (!prefs.alwaysCursor && tool === 'select' && !moving)) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const flip = model.flip ? -1 : 1;
  const x = w / 2 + flip * (hover.x - view.cx) * view.scale;
  const y = hh / 2 + (hover.y - view.cy) * view.scale;
  // 選取以外的工具中游標是不透明的（16-0：佈線、多邊形）；移動中照選取（推定）
  drawCrosshair(c, prefs.cursor, x, y, w, hh, parseBoardColor(themeBoard.cursor)?.hex ?? '#ffffff', tool !== 'select');
}
let infoBarTimer = 0;
function infobar(text: string): void {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('class', 'pcb-infobar-icon');
  icon.innerHTML = '<path d="M8 1.5 15 14.5H1Z" fill="#f2a516" stroke="#8a5a00" stroke-width="1" stroke-linejoin="round"/><path d="M8 6v4.2M8 12v.6" stroke="#2b2b2b" stroke-width="1.6" stroke-linecap="round"/>';
  infoBarEl.replaceChildren(icon, h('span', {}, text));
  infoBarEl.hidden = false;
  clearTimeout(infoBarTimer);
  infoBarTimer = window.setTimeout(() => (infoBarEl.hidden = true), 8000);
}
const ctx = canvas.getContext('2d')!;
// 內部單位是 nm：面板與對話框的 mm 都顯示到 6 位（rec-pcb10 pn-dim、dim-orth-dlg 的 0.58642）
setLengthDigits({ mm: 6 });
// 絕對座標（Position X／Y、Start／End…）依 Origins & Axes 顯示（rec-pcb50）
const propGrid = new PropertyGrid({ ...kicadLengthFormat(() => 'mm', { mm: 6 }), coord: userCoords, coordRow: COORD_ROW });
setUserCoords(userCoordTransform(() => ({ origin: displayOrigin(), invertX: prefs.invertX, invertY: prefs.invertY })));
const msgPanel = new MessagePanel();
// ─── Net Inspector（15-G3，D15-24） ───
/** 網路統計（板子改了就作廢，面板開著時重算）。 */
let netData: NetInspectorData | null = null;
/** 高亮的網路（檔案內的名稱）與它的圖元批次。 */
let netHi: string | null = null;
let netHiCompiled: CompiledBoard | null = null;
const netPane = new NetInspectorPane({
  get actions() {
    return actionsRef!;
  },
  data: () => (netData ??= netInspectorData()),
  units: () => units,
  highlighted: () => netHi,
  highlight: (raw) => setNetHighlight(raw),
  rename: (raw) => void renameNet(raw),
  remove: (raw) => deleteNet(raw),
  addNet: () => void addNet(),
  saveReport: (text) => void saveNetReport(text),
  askGroup: () => modalText('Add Custom Group', '', 'Group name or pattern (* ? wildcards, or a regular expression):'),
  close: () => {
    netPane.show(false);
    actionsRef?.notify();
  },
});
const statusZoom = h('span', { class: 'pcb-st-zoom' }, '');
const statusXY = h('span', { class: 'pcb-st-xy' }, '');
const statusDelta = h('span', { class: 'pcb-st-delta' }, '');
const statusGrid = h('span', { class: 'pcb-st-grid' }, '');
const statusUnits = h('span', { class: 'pcb-st-units' }, 'mm');
const statusMsg = h('span', { class: 'pcb-st-msg' }, '');
const variantSel = h('select', { class: 'pcb-combo pcb-combo-variant', 'aria-label': 'Variant' }, h('option', {}, '< Default >'));
const trackSel = h('select', { class: 'pcb-combo pcb-combo-track', 'aria-label': 'Track width' });
const viaSel = h('select', { class: 'pcb-combo pcb-combo-via', 'aria-label': 'Via size' });
const layerSel = h('select', { class: 'pcb-combo pcb-combo-layer', 'aria-label': 'Active layer' });
const layerChip = h('span', { class: 'pcb-layer-chip' });
const gridSel = h('select', { class: 'pcb-combo pcb-combo-grid', 'aria-label': 'Grid' });
const zoomSel = h('select', { class: 'pcb-combo pcb-combo-zoom', 'aria-label': 'Zoom' });
const overrideLocks = h('input', { type: 'checkbox', class: 'pcb-override' });

function setStatus(t: string, err = false): void {
  statusMsg.textContent = t;
  statusMsg.classList.toggle('error', err);
}

function netClassNames(): string[] {
  const classes = (project as { net_settings?: { classes?: { name?: string }[] } } | undefined)?.net_settings?.classes;
  const names = Array.isArray(classes) ? classes.map((c) => c.name).filter((n): n is string => typeof n === 'string') : [];
  return names.length ? names : ['Default'];
}

const isBoardLayer = (l: string): boolean => layerRows.some((r) => r.id === l);

/** 畫的時候每層的額外透明度：關掉的層、Inactive layers（Dim／Hide）、全部層的透明度（{ }）。 */
function layerAlphaOf(layer: string): number {
  if (layer === 'ratsnest' || layer === 'anchor') return 1;
  const base = layer.replace(/:ring$/, '');
  if (isBoardLayer(base)) {
    if (model.layers[base] === false) return 0;
    if (base !== model.active && (model.inactive !== 'normal' || display.highContrast)) {
      if (model.inactive === 'hide') return 0;
      return 0.3 * layerAlpha;
    }
  }
  return layerAlpha;
}

function sceneBoard(): BoardShape {
  return board;
}

/** 重建場景與批次（換作用層、開關物件、換檔時）。 */
function rebuildScene(): void {
  const t0 = performance.now();
  // Appearance 的滑桿是 0–100（Zones、Images 預設 60）
  const op = (id: string): number => (model.objects[id] === false ? 0 : (model.opacity[id] ?? 100 * (PCB_OBJECT_ROWS.find((r) => r.id === id)?.opacity ?? 1)) / 100);
  const textVars = boardTextVars(doc.root, projectTextVars());
  scene = buildBoardScene(sceneBoard(), {
    palette,
    activeLayer: model.active,
    root: doc.root,
    ...boardMargins(doc.root),
    textVars,
    layerVisible: (l) => model.layers[l] !== false,
    ratsnestNet: (net) => nets.visible[`net:${net}`] !== false && nets.ratsnestMode !== 'none',
    objects: {
      tracks: op('tracks'),
      vias: op('vias'),
      pads: op('pads'),
      zones: display.zoneFill ? op('zones') : 0,
      shapes: op('shapes'),
      footprintsFront: model.objects.footprintsFront !== false,
      footprintsBack: model.objects.footprintsBack !== false,
      values: model.objects.values !== false,
      references: model.objects.references !== false,
      footprintText: model.objects.footprintText !== false,
      ratsnest: display.ratsnest && model.objects.ratsnest !== false,
      anchors: model.objects.anchors !== false,
    },
    // Display Options › Annotations／Clearance Outlines
    padNumbers: prefs.padNumbers,
    padNetNames: prefs.padNetNames,
    padClearance: prefs.padClearance,
  });
  // Editing Options › Show page limits
  const limits = prefs.pageLimits ? parseBoardColor(themeBoard.page_limits) ?? { hex: '#848484', alpha: 1 } : undefined;
  const sheet = model.objects.drawingSheet !== false ? drawingSheetPrims(doc.root, filePath ? baseName(filePath) : '', textVars, parseBoardColor(themeBoard.worksheet) ?? { hex: '#c872ab', alpha: 1 }, limits) : [];
  compiled = compileBoard(sheet.length ? [...sheet, ...scene.prims] : scene.prims, () => new Path2D());
  boardArea = null;
  if (board.outline.length) {
    boardArea = new Path2D();
    for (const ring of board.outline) {
      ring.forEach((p, i) => (i === 0 ? boardArea!.moveTo(p.x, p.y) : boardArea!.lineTo(p.x, p.y)));
      boardArea.closePath();
    }
  }
  picks = buildPickIndex(scene.prims, doc.root);
  rebuildGroups();
  resolveSelection();
  if (netHi !== null) netHiCompiled = highlight(netPrims(netHi));
  // 場景變了：互動中暫用的舊點陣圖作廢
  snapshot = null;
  const ms = performance.now() - t0;
  (window as unknown as { __pcbStats?: unknown }).__pcbStats = { prims: scene.prims.length, items: compiled.items.length, buildMs: Math.round(ms) };
  requestDraw();
}

function projectTextVars(): Record<string, string> {
  const v = (project as { text_variables?: Record<string, unknown> } | undefined)?.text_variables;
  return Object.fromEntries(Object.entries(v ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

function canvasSize(): { w: number; h: number; dpr: number } {
  const r = canvas.getBoundingClientRect();
  return { w: Math.max(1, r.width), h: Math.max(1, r.height), dpr: window.devicePixelRatio || 1 };
}

/** 板框（Edge.Cuts）的範圍；沒有板框時用所有物件。 */
function fitBox(): { minX: number; minY: number; maxX: number; maxY: number } | undefined {
  const b = board.bbox;
  if (Number.isFinite(b.minX) && b.maxX > b.minX) return b;
  return scene.bbox;
}

let frameQueued = false;
let lastDrawMs = 0;
/** 互動中（拖曳平移、滾輪縮放）且上一幀很慢時，先移動上一張畫好的點陣圖，停下來再重畫。 */
let snapshot: { bitmap: HTMLCanvasElement; view: View; w: number; h: number } | null = null;
let interacting = 0;
let settleTimer = 0;

function requestDraw(): void {
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    draw();
  });
}

function draw(): void {
  const { w, h: hh, dpr } = canvasSize();
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(hh * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
    snapshot = null;
  }
  if (!fitted && w > 10) {
    view = fitView(fitBox(), w, hh, FIT_MARGIN);
    fitted = true;
  }
  if (interacting > 0 && snapshot && lastDrawMs > 30 && !moving && !trackDrag) {
    // 用上一張圖：新視圖下舊圖的位置與比例
    const k = view.scale / snapshot.view.scale;
    const flip = model.flip ? -1 : 1;
    const dx = (w / 2 - flip * (view.cx - snapshot.view.cx) * view.scale - (k * snapshot.w) / 2) * dpr;
    const dy = (hh / 2 - (view.cy - snapshot.view.cy) * view.scale - (k * snapshot.h) / 2) * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = palette.background.hex;
    ctx.fillRect(0, 0, pw, ph);
    ctx.drawImage(snapshot.bitmap, dx, dy, snapshot.bitmap.width * k, snapshot.bitmap.height * k);
  } else {
    const rb = moving || trackDrag ? null : routeBaseCompiled();
    const st = drawBoard(ctx, moving ? moving.base : trackDrag ? trackDrag.base : rb ?? compiled, view, w, hh, dpr, {
      background: palette.background.hex,
      grid: gridShown() ? { step: gridStep, color: palette.grid.hex, origin: gridOrigin(), minSpacing: prefs.minGridSpacing, style: prefs.gridStyle, thickness: prefs.gridThickness } : null,
      boardArea: boardArea && model.objects.boardAreaShadow !== false ? { path: boardArea, ...areaColor(), ...((rb && router.net) || trackDrag ? { color: scaleHex(areaColor().color, 0.5) } : {}) } : null,
      layerAlpha: layerAlphaOf,
      flip: model.flip,
      overlay: drawOverlay,
    });
    lastDrawMs = st.ms;
    (window as unknown as { __pcbDraw?: unknown }).__pcbDraw = st;
    // 瀏覽器測試用：世界座標 → 畫布座標
    (window as unknown as { __pcbView?: unknown }).__pcbView = { ...view, w, h: hh, flip: model.flip, netHi, hover, tool };
    drawCursor();
    if (lastDrawMs > 30) {
      const bmp = snapshot?.bitmap.width === pw && snapshot.bitmap.height === ph ? snapshot.bitmap : Object.assign(document.createElement('canvas'), { width: pw, height: ph });
      bmp.getContext('2d')!.drawImage(canvas, 0, 0);
      snapshot = { bitmap: bmp, view: { ...view }, w, h: hh };
    } else snapshot = null;
  }
  syncZoom();
}

/** 互動開始／結束：結束 120 ms 後重畫完整畫面。 */
function interact(): void {
  interacting = 1;
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    interacting = 0;
    requestDraw();
  }, 120);
}

function drawOverlay(c: CanvasRenderingContext2D, scale: number): void {
  const { w, h: hh } = canvasSize();
  const la = (l: string): number => layerAlphaOf(l) > 0 ? 1 : 0;
  if (moving) {
    c.save();
    c.translate(moving.delta.x, moving.delta.y);
    drawItems(c, moving.moved.items, scale, undefined, la);
    c.restore();
    // 即時飛線（rec-pcb52 rats-moving）
    if (moving.rats && display.ratsnest && model.objects.ratsnest !== false) {
      const es = moving.rats.edges(moving.delta).filter((e) => nets.visible[`net:${e.net}`] !== false && nets.ratsnestMode !== 'none');
      if (es.length) drawItems(c, compileBoard(es.map((e) => ({ kind: 'poly', layer: 'ratsnest', color: palette.ratsnest.hex, alpha: palette.ratsnest.alpha, pts: [e.a, e.b], width: 0, fill: false, closed: false }) as Prim), () => new Path2D()).items, scale, undefined, la);
    }
  } else {
    if (netHiCompiled) {
      // 網路高亮：其他物件蓋一層半透明的背景色，網路的物件再畫一次（提亮）
      const box = visibleBoxOf(w, hh);
      c.save();
      c.globalAlpha = 0.6;
      c.fillStyle = palette.background.hex;
      c.fillRect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY);
      c.restore();
      drawItems(c, netHiCompiled.items, scale, box, la);
    }
    if (selCompiled) {
      drawItems(c, selCompiled.items, scale, visibleBoxOf(w, hh), la);
      // 單選時的編輯點（rec-pcb10 pn-*）；封裝裡的子物件沒有錄到，不畫
      const one = selected.length === 1 && !dragBox ? selected[0] : undefined;
      const hs = one && !one.fp ? boardEditHandles(one.node) : null;
      if (hs) drawEditHandles(c, hs, 1 / scale);
    }
    drawGroupBoxes(c);
  }
  if (dragBox) {
    // KiCad：左→右（框住才選）黃框，右→左（碰到就選）藍框，裡面半透明藍（rec-pcb8 的 inside-live、cross-live）
    const { a, b } = dragBox;
    c.globalAlpha = 1;
    c.fillStyle = 'rgba(102, 102, 255, 0.25)';
    c.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    c.strokeStyle = dragBox.crossing ? '#6666ff' : '#ffff66';
    c.lineWidth = 1 / scale;
    c.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }
  if (drawPreview) drawItems(c, drawPreview.items, scale, undefined, la);
  if (trackDrag) drawTrackDrag(c, scale);
  drawDrcMarkers(c, scale);
  if (routeTool()) {
    const pv = router.preview();
    if (pv) {
      const placed = new Set<SList>(pv.placed);
      drawRoutePreview(c, pv, scale, {
        layerColor: (l) => palette.layers[l]?.hex ?? '#c83434',
        viaColor: '#ececec',
        ratsColor: tintHex(palette.ratsnest.hex, 0.5),
        placedSegments: board.tracks.filter((t) => placed.has(t.node)).map((t) => ({ a: t.start, b: t.end, mid: t.kind === 'arc' ? t.mid : undefined, width: t.width, layer: t.layer })),
      });
    }
  } else if (tool === 'tune') {
    const clearance = netclassRules(project, tuner.plan?.tl.line.net ?? '').clearance;
    if (!drawTunePreview(c, tuner, scale, { layerColor: (l) => palette.layers[l]?.hex ?? '#c83434', clearance })) {
      const hv = tuner.plan ? { nets: tuner.nets(), layer: tuner.plan.tl.line.layer } : tuner.hover ? { nets: tuner.nets(), layer: tuner.hover.tl.line.layer } : null;
      if (hv) {
        if (!tuneHiCompiled) {
          const nodes = new Set(board.tracks.filter((t) => hv.nets.includes(t.net ?? '') && t.layer === hv.layer).map((t) => t.node));
          tuneHiCompiled = highlight(scene.prims.filter((p) => !!p.node && nodes.has(p.node)));
        }
        drawItems(c, tuneHiCompiled.items, scale, visibleBoxOf(w, hh), la);
      }
    }
  } else if (tool === 'via' && hover && cursorInside) {
    // Place Vias：跟著游標的過孔和放下後一樣（rec-pcb52 via1-moving、via2-moving）
    const v = viaAt(hover);
    const via: Via = { at: v.at, size: v.size, drill: v.drill, layers: [board.copperLayers[0] ?? 'F.Cu', board.copperLayers[board.copperLayers.length - 1] ?? 'B.Cu'], type: 'through', net: v.net, node: list('via'), seq: 0 };
    drawItems(c, compileBoard(viaPrims(via, viaLayers(via, board.copperLayers), model.active, palette), () => new Path2D()).items, scale, undefined, la);
  }
}

/**
 * 群組的外框：選到的群組與進入的群組畫一個 1 px 的框，比成員外框（selectionItemBox）的聯集各邊大 0.25 mm（rec-pcb31 grpzoom：
 * Zoom 7.91、20 與縮小後都是 0.25 mm，不是固定像素）。選到的群組是亮的 #ff90f0（rec-pcb29 grpsel-p2），只是進入的群組是
 * #ff26e2（grpenter-in、rec-pcb30 grpleave-esc1）。有名稱的群組上方多一條標題列，名稱置中（rec-pcb31 grpname-sel）。
 */
const GROUP_BOX_SELECTED = '#ff90f0';
const GROUP_BOX_ENTERED = '#ff26e2';
const GROUP_BOX_MARGIN = 0.25;
function drawGroupBoxes(c: CanvasRenderingContext2D): void {
  drawTuningBoxes(c);
  const sel = new Set<SList>(selected.filter((it) => it.kind === 'group').map((it) => it.node));
  const gs = new Set<SList>(sel);
  if (enteredGroup) gs.add(enteredGroup);
  if (!gs.size) return;
  // 1 像素的線畫在裝置像素中心（世界座標直接畫會落在半格上，變成兩格各半亮）
  const t = c.getTransform();
  const lw = Math.max(1, Math.round(window.devicePixelRatio || 1));
  const off = lw % 2 ? 0.5 : 0;
  const px = (x: number, y: number): [number, number] => [Math.round(t.a * x + t.c * y + t.e) + off, Math.round(t.b * x + t.d * y + t.f) + off];
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.lineWidth = lw;
  for (const g of gs) {
    const b = groupPicks.get(g)?.box;
    if (!b || !Number.isFinite(b.minX) || b.maxX <= b.minX) continue;
    c.strokeStyle = sel.has(g) ? GROUP_BOX_SELECTED : GROUP_BOX_ENTERED;
    const m = GROUP_BOX_MARGIN;
    const [x1, y1] = px(b.minX - m, b.minY - m);
    const [x2, y2] = px(b.maxX + m, b.maxY + m);
    const l = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const w = Math.abs(x2 - x1);
    c.strokeRect(l, top, w, Math.abs(y2 - y1));
    const name = g.argText(0) ?? '';
    if (name) drawGroupTitle(c, name, l, top, w, Math.hypot(t.a, t.b) / lw, lw);
  }
  c.restore();
}

/** 選到的 tuning pattern：白色 1 px 的虛線框（rec-pcb75 sel：4 px 線、2 px 空）。 */
function drawTuningBoxes(c: CanvasRenderingContext2D): void {
  const boxes = selected.filter((it) => it.kind === 'tuning').map((it) => it.box);
  if (!boxes.length) return;
  const t = c.getTransform();
  const lw = Math.max(1, Math.round(window.devicePixelRatio || 1));
  const off = lw % 2 ? 0.5 : 0;
  const px = (x: number, y: number): [number, number] => [Math.round(t.a * x + t.c * y + t.e) + off, Math.round(t.b * x + t.d * y + t.f) + off];
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.lineWidth = lw;
  c.strokeStyle = '#ffffff';
  c.setLineDash([4 * lw, 2 * lw]);
  for (const b of boxes) {
    const [x1, y1] = px(b.minX, b.minY);
    const [x2, y2] = px(b.maxX, b.maxY);
    c.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  }
  c.restore();
}

/**
 * 命名群組的標題列：框的上緣再往上一條，名稱用斜體、左右置中（rec-pcb31 grpname-sel、rec-pcb32 grpnamezoom）。
 * 三個縮放（Zoom 3.5／7.91／20，12.49／28.29／71.53 px/mm）量到的列高 13／19／37 px、字的墨跡高 8／11／20 px，
 * 都不是固定像素也不是固定 mm，取直線：列高 ≈ 7.2 px ＋ 0.416 mm、字高 ≈ 5.1 px ＋ 0.208 mm（誤差 ±1 px）；
 * 字的中心比列的中心高 4%。KiCad 用筆畫字型，這裡用瀏覽器的斜體字（字形不同）。
 */
function drawGroupTitle(c: CanvasRenderingContext2D, name: string, l: number, top: number, w: number, pxPerMm: number, lw: number): void {
  const h = Math.round(7.2 + 0.416 * pxPerMm) * lw;
  c.strokeRect(l, top - h, w, h);
  const ink = (5.1 + 0.208 * pxPerMm) * lw;
  c.fillStyle = c.strokeStyle;
  c.font = `italic ${Math.max(6, Math.round(ink / 0.72))}px sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillText(name, l + w / 2, top - h / 2 - 0.04 * h + ink / 2, Math.max(0, w - 4));
}

function visibleBoxOf(w: number, hh: number): { minX: number; minY: number; maxX: number; maxY: number } {
  return { minX: view.cx - w / 2 / view.scale, maxX: view.cx + w / 2 / view.scale, minY: view.cy - hh / 2 / view.scale, maxY: view.cy + hh / 2 / view.scale };
}

function fmtLen(mm: number): string {
  if (units === 'mm') return mm.toFixed(4);
  if (units === 'in') return (mm / 25.4).toFixed(5);
  return (mm / 0.0254).toFixed(2);
}

const unitLabel = (): string => (units === 'mm' ? 'mm' : units === 'in' ? 'in' : 'mils');

let hover: { x: number; y: number } | null = null;
function syncStatus(): void {
  const p = hover ?? { x: 0, y: 0 };
  // Origins & Axes：座標以 Display Origin 為原點、X／Y 可反向（dx dy 也跟著反向，rec-pcb47 pcbprefs3-axes）
  const shown = displayCoords(p, displayOrigin(), prefs);
  const d = displayDelta({ x: p.x - localOrigin.x, y: p.y - localOrigin.y }, prefs);
  statusXY.textContent = `X ${fmtLen(shown.x)}  Y ${fmtLen(shown.y)}`;
  statusDelta.textContent = `dx ${fmtLen(d.x)}  dy ${fmtLen(d.y)}  dist ${fmtLen(Math.hypot(d.x, d.y))}`;
  statusGrid.textContent = `grid ${fmtLen(gridStep)}`;
  statusUnits.textContent = unitLabel();
}

function syncZoom(): void {
  const z = `Zoom ${kicadZoom(view.scale).toFixed(2)}`;
  statusZoom.textContent = `Z ${kicadZoom(view.scale).toFixed(2)}`;
  const cur = zoomSel.querySelector<HTMLOptionElement>('option[data-current]');
  if (cur) cur.textContent = z;
  zoomSel.value = '__current';
}

/** 格點下拉：清單改了而目前的格點不在裡面時，換成 Fast Grid 1。 */
function fillGridCombo(): void {
  if (!gridList().some((g) => Math.abs(g - gridStep) < 1e-9)) gridStep = gridList()[prefs.grids.fast1] ?? gridList()[0] ?? 0.5;
  gridSel.replaceChildren(...gridList().map((mm) => h('option', { value: String(mm) }, gridText(mm))));
  gridSel.value = String(gridStep);
}

function fillCombos(): void {
  fillGridCombo();
  zoomSel.replaceChildren(h('option', { value: '__auto' }, 'Zoom Auto'), h('option', { value: '__current', 'data-current': '1' }, 'Zoom'), ...ZOOM_STEPS.map((z) => h('option', { value: String(z) }, `Zoom ${z.toFixed(2)}`)));
  const combo = (sel: HTMLSelectElement, items: string[]): void => {
    sel.replaceChildren(...items.map((t, i) => (t === '---' ? h('option', { disabled: true }, '──────────') : h('option', { value: String(i) }, t))));
    sel.value = '0';
  };
  combo(trackSel, trackWidthChoices(sizes));
  combo(viaSel, viaChoices(sizes));
  showSizes();
  fillLayers();
}

function fillLayers(): void {
  layerSel.replaceChildren(...layerRows.map((r) => h('option', { value: r.id }, layerSelectorLabel(r, board.copperLayers))));
  layerSel.value = model.active;
  layerChip.style.background = palette.layers[model.active]?.hex ?? '#808080';
}

/** Board Area Shadow 的顏色（主題的 `outline_area`，預設 rgba(100, 100, 100, 0.349)）。 */
function areaColor(): { color: string; alpha: number } {
  const c = parseBoardColor(themeBoard.outline_area) ?? { hex: '#646464', alpha: 0.349 };
  return { color: c.hex, alpha: c.alpha };
}

function objectColor(theme: string | undefined): { color?: string; alpha?: number } {
  const c = theme ? parseBoardColor(themeBoard[theme]) : undefined;
  return c ? { color: c.hex, alpha: c.alpha } : {};
}

function buildAppearance(): BoardAppearance {
  return new BoardAppearance({
    layers: layerRows.map((r) => ({ id: r.id, name: r.name, color: palette.layers[r.id]?.hex ?? '#808080', alpha: palette.layers[r.id]?.alpha })),
    innerAfter: null,
    objects: PCB_OBJECT_ROWS.map((o) => ({ id: o.id, name: o.name, opacity: o.opacity !== undefined, ...objectColor(o.theme), noEye: o.noEye, separator: o.separator })),
    model,
    nets,
    checkerSwatch: true,
    presets: () => [],
    viewports: () => [],
    currentPreset: () => undefined,
    currentViewport: () => undefined,
    onChange: () => {
      rebuildScene();
      fillLayers();
    },
    onActiveLayer: setActiveLayer,
    onPreset: () => undefined,
    onSavePreset: () => undefined,
    onDeletePreset: () => undefined,
    onViewport: () => undefined,
    onSaveViewport: () => undefined,
    onDeleteViewport: () => undefined,
  });
}

/** 換作用層（PgUp／PgDn、層下拉、Appearance）：佈線中交給佈線（換層或帶過孔）。 */
function setActiveLayer(id: string): void {
  if (routeTool() && router.routing && board.copperLayers.includes(id)) return router.switchLayer(id);
  showActiveLayer(id);
}

function showActiveLayer(id: string): void {
  if (!isBoardLayer(id)) return;
  model.active = id;
  appearancePanel?.refresh();
  fillLayers();
  rebuildScene();
  actionsRef?.notify();
}

/** 板子改了：Net Inspector 的統計作廢（面板開著才重算），高亮的網路重編。 */
function refreshNetInspector(): void {
  netData = null;
  netPane.invalidate();
}

/** Net Inspector 的資料：板上的網路，加上 Add Net... 加的（全是 0）。 */
function netInspectorData(): NetInspectorData {
  const d = inspectBoardNets(doc.root, project, board);
  const have = new Set(d.rows.map((r) => r.raw));
  const classOf = netclassResolver(project);
  for (const raw of addedNets) {
    if (have.has(raw)) continue;
    const name = unescapeNetName(raw);
    d.rows.push({ name, raw, netclass: classOf(name), totalLength: 0, viaCount: 0, viaLength: 0, trackLength: 0, dieLength: 0, padCount: 0, layers: {}, order: d.rows.length });
  }
  return d;
}

/** 網路的圖元（走線、過孔、覆銅與焊盤）。 */
function netPrims(raw: string): Prim[] {
  const nodes = new Set<SList>();
  for (const t of board.tracks) if (t.net === raw) nodes.add(t.node);
  for (const v of board.vias) if (v.net === raw) nodes.add(v.node);
  for (const z of board.zones) if (z.net === raw && z.node) nodes.add(z.node);
  return scene.prims.filter((p) => (p.kind === 'pad' ? p.pad.net === raw : !!p.node && nodes.has(p.node)));
}

/** 高亮網路（null＝清除）：其他物件變暗，網路的物件提亮（外觀沒有錄到，自行設計，D15-24）。 */
function setNetHighlight(raw: string | null): void {
  netHi = raw;
  netHiCompiled = raw === null ? null : highlight(netPrims(raw));
  netPane.repaint();
  requestDraw();
  actionsRef?.notify();
}

/** 物件的網路（檔案內的名稱）：KiCad 10 的 (net "名稱")，或舊格式的 (net N "名稱")／(net N)＋(net_name "名稱")。 */
function netOfNode(n: SList): string | null {
  const c = n.child('net');
  if (!c) return null;
  const a = c.arg(0);
  const name = typeof a === 'number' ? (c.argText(1) ?? n.child('net_name')?.argText(0) ?? netNameOfCode(a)) : c.argText(0);
  return name || null;
}

function netNameOfCode(code: number): string | undefined {
  for (const [name, c] of netsAtLoad) if (c === code) return name;
  return undefined;
}

/** 兩個對話框都是單行文字（沒有錄到 KiCad 的對話框，自行設計）。 */
async function modalText(title: string, initial: string, label: string): Promise<string | null> {
  dialogOpen = true;
  try {
    return (await askText(title, initial, label, ''))?.trim() || null;
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

const netInUse = (raw: string): boolean => allNets().includes(raw);

async function renameNet(raw: string): Promise<void> {
  const name = unescapeNetName(raw);
  const to = await modalText('Rename Net', name, 'Net name:');
  if (!to || to === name) return;
  if (netInUse(to)) return setStatus(`網路「${to}」已經存在`, true);
  if (addedNets.delete(raw)) {
    addedNets.add(to);
    refreshNetInspector();
  } else {
    const refs = netRefs(doc.root, raw).filter((r) => r.kind !== 'code');
    editNodes('Rename Net', refs.map((r) => r.ref), () => {
      for (const r of refs) r.ref.items[r.kind === 'coded' ? 2 : 1] = to;
    });
  }
  if (netHi === raw) setNetHighlight(to);
  setStatus(`網路「${name}」改名為「${to}」`);
}

function deleteNet(raw: string): void {
  if (!addedNets.delete(raw)) {
    const refs = netRefs(doc.root, raw);
    editNodes('Delete Net', refs.map((r) => r.owner), () => {
      for (const r of refs) {
        if (r.kind === 'zoneName') r.ref.items[1] = '';
        else r.owner.items.splice(r.owner.items.indexOf(r.ref), 1);
      }
    });
  } else refreshNetInspector();
  if (netHi === raw) setNetHighlight(null);
  setStatus(`已刪除網路「${unescapeNetName(raw)}」`);
}

async function addNet(): Promise<void> {
  const to = await modalText('Add Net', '', 'Net name:');
  if (!to) return;
  if (netInUse(to)) return setStatus(`網路「${to}」已經存在`, true);
  addedNets.add(to);
  refreshNetInspector();
  appearancePanel?.refresh();
  setStatus(`已新增網路「${to}」（沒有焊盤，要勾 Show Zero Pad Nets 才看得到）`);
}

async function saveNetReport(text: string): Promise<void> {
  dialogOpen = true;
  try {
    // KiCad 的檔名欄預設是空的（rec-pcb25 report-dlg）
    let picked = await fileDialog({ title: 'Save Net Inspector Report File', mode: 'save', fs: webos.fs, dir: filePath ? parentOf(filePath) : 'user:/', name: '', filters: [{ label: 'Report file (*.csv)', patterns: ['*.csv'] }], places: [{ label: 'Home', path: 'user:/' }] });
    if (!picked) return;
    if (!/\.[^/.]+$/.test(picked)) picked += '.csv';
    await webos.fs.write(picked, text, true);
    setStatus(`已儲存 ${baseName(picked)}`);
  } catch (e) {
    setStatus(errorText(e), true);
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

function updateTitle(): void {
  // KiCad：有未存的修改時標題前加 *（rec-pcb6 的 rot-multi：`*closeup — PCB Editor`）
  document.title = `${editor.history.dirty || projectChanged.size || druChanged ? '*' : ''}${filePath ? baseName(filePath).replace(/\.kicad_pcb$/, '') : 'untitled'} — PCB Editor`;
}

/** 換成另一塊板（開檔、新檔）。 */
function setBoard(d: BoardDoc, path: string, proj: unknown, files: { text: string | null; dru?: string } = { text: null }): void {
  doc = d;
  projectRaw = files.text;
  druText = files.dru;
  druChanged = false;
  projectChanged.clear();
  drcResults = null;
  uuidCache = null;
  drcDialog?.close();
  // KiCad 讀檔後的狀態（矩形整理、非 90° 封裝的局部座標走一次）；不改就存也是這樣（D15-5）
  netsAtLoad = netCodes(d.root);
  ectx = editCtx(d.root);
  normalizeLoaded(d.root, ectx);
  // KiCad 讀檔時就依銅箔的連接改走線網路（rec-pcb30 netload：不改就存，碰到 N3 焊盤的 N1 走線也變成 N3）
  for (const c of trackNetChanges(d.root)) setTrackNet(d.root, c.node, c.net);
  editor = new EdaEditor(d);
  netFixPending = false;
  editor.history.on((ev) => {
    if (ev.type === 'execute' || ev.type === 'commit') netFixPending = true;
    updateTitle();
    actionsRef?.notify();
  });
  selected = [];
  selCompiled = null;
  moving = null;
  dragBox = null;
  board = d.shape();
  filePath = path;
  project = proj;
  gdefaults = boardDefaults(proj);
  sizes = predefinedSizes(proj);
  layerPair = null;
  layerPairPresets = readLayerPairPresets(proj, board.copperLayers);
  refreshPairButton();
  layerRows = pcbLayerRows(board);
  layerSig = layerSignature();
  if (!isBoardLayer(model.active)) model.active = board.copperLayers[0] ?? 'F.Cu';
  fitted = false;
  fillCombos();
  addedNets.clear();
  netHi = null;
  netHiCompiled = null;
  appearancePanel?.el.replaceWith((appearancePanel = buildAppearance()).el);
  refreshNetInspector();
  rebuildScene();
  selectionChanged();
  updateTitle();
  dbUi?.projectChanged();
}

/** 板子旁邊的 `.kicad_pro`（預先定義的線寬、過孔、網路類別、文字變數）；先列目錄，沒有就不讀（不留 404）。 */
async function readProject(path: string): Promise<{ json: unknown; text: string | null; dru?: string }> {
  const pro = path.replace(/\.kicad_pcb$/, '.kicad_pro');
  const dru = path.replace(/\.kicad_pcb$/, '.kicad_dru');
  try {
    const names = (await webos.fs.list(parentOf(path))).map((f) => f.name);
    const druText = names.includes(baseName(dru)) ? await webos.fs.readText(dru).catch(() => undefined) : undefined;
    if (!names.includes(baseName(pro))) return { json: undefined, text: null, dru: druText };
    const text = await webos.fs.readText(pro);
    return { json: JSON.parse(text), text, dru: druText };
  } catch {
    return { json: undefined, text: null };
  }
}

async function openPath(path: string): Promise<void> {
  try {
    setStatus(`Loading ${baseName(path)}…`);
    const text = await webos.fs.readText(path);
    const d = BoardDoc.parse(text);
    const p = await readProject(path);
    setBoard(d, path, p.json, p);
    setStatus('');
  } catch (e) {
    setStatus(`無法開啟：${errorText(e)}`, true);
  }
}

async function openBoardDialog(): Promise<void> {
  dialogOpen = true;
  try {
    const picked = await fileDialog({ title: 'Open Board', mode: 'open', fs: webos.fs, dir: filePath ? parentOf(filePath) : 'user:/', filters: [PCB_FILTER], places: [{ label: 'Home', path: 'user:/' }] });
    if (picked) await openPath(picked);
  } finally {
    dialogOpen = false;
  }
}

/** Set Teardrops 上次的設定（同一次執行中記住）。 */
let teardropState: TeardropDialogState = TEARDROP_DIALOG_DEFAULTS;

/**
 * Edit › Edit Teardrops…：Apply 時依 planTeardrops（與 KiCad 10.0.8 存檔比對過）寫入焊盤／過孔的 (teardrops …)、
 * 拿掉舊淚滴、加入新淚滴，整個是一個復原步驟「Edit Teardrops」。
 */
async function openTeardrops(): Promise<void> {
  if (dialogOpen || filling || moving) return;
  dialogOpen = true;
  try {
    teardropState = await teardropDialog({
      state: teardropState,
      nets: allNets().filter((n) => n !== ''),
      netclasses: netClassNames(),
      copperLayers: board.copperLayers,
      layerColor: (l) => layerColorOf(l) ?? '#808080',
      units: () => (units === 'mils' ? 'mils' : units),
      editDefaults: () => openBoardSetup('Teardrops'),
      apply: (st) => {
        // 選取的封裝：它的焊盤也算選取
        const sel = new Set<SList>();
        for (const it of selected) {
          sel.add(it.node);
          if (it.node.head === 'footprint') for (const p of it.node.children('pad')) sel.add(p);
        }
        const plan = planTeardrops(doc.root, st, { project, selected: sel });
        if (!plan.blocks.length && !plan.removeZones.length && !plan.addZones.length) return;
        editor.history.transaction('Edit Teardrops', () => {
          const withBlock = plan.blocks.filter((b) => b.params);
          const without = plan.blocks.filter((b) => !b.params);
          if (withBlock.length) editor.edit('Edit Teardrops', withBlock.map((b) => b.node), () => applyTeardropPlan(doc.root, { blocks: withBlock, removeZones: [], addZones: [] }));
          for (const b of without) {
            const td = b.node.child('teardrops');
            if (td) editor.remove(td, b.node, 'Edit Teardrops');
          }
          if (plan.removeZones.length) editor.remove(plan.removeZones, doc.root, 'Edit Teardrops');
          // 新的淚滴放在檔尾（embedded_fonts／embedded_files 之前），和 insertTopLevel 一樣
          const probe = list('probe');
          const items = doc.root.items.slice();
          insertTopLevel(doc.root, [probe]);
          let at = doc.root.items.indexOf(probe);
          doc.root.items.splice(0, doc.root.items.length, ...items);
          for (const z of plan.addZones) editor.insert(z, doc.root, at++, 'Edit Teardrops');
        });
        docChanged();
        const n = plan.addZones.length;
        setStatus(st.action === 'remove' || st.action === 'removeAll' ? `已移除 ${plan.removeZones.length} 個淚滴` : `已產生 ${n} 個淚滴`);
      },
    });
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

async function openBoardSetup(page?: string): Promise<void> {
  dialogOpen = true;
  try {
    const r = await boardSetupDialog({ project, root: doc.root, dru: druText, page, netNames: allNets(), units: () => (units === 'mils' ? 'mils' : units), layerColor: layerColorOf });
    if (!r) return;
    if (r.changed.length) {
      // .kicad_pro：存檔時只換改過的路徑（project-file.ts）
      project = r.project;
      for (const p of r.changed) projectChanged.add(p);
      gdefaults = boardDefaults(project);
      sizes = predefinedSizes(project);
      fillCombos();
      applyDrcSeverities();
    }
    // .kicad_pcb 的 setup／layers／general 與頂層 (property …)：一個復原步驟「Board Setup」
    const parts = (['general', 'layers', 'setup'] as const).filter((k) => r[k]);
    if (parts.length || r.boardVars) {
      editor.history.transaction('Board Setup', () => {
        if (parts.length) {
          const nodes = parts.map((k) => {
            let n = doc.root.child(k);
            if (!n) {
              n = list(k);
              const at = Math.max(1, doc.root.items.findIndex((x, i) => i > 0 && x instanceof SList && x.head === (k === 'setup' ? 'layers' : 'generator_version')) + 1);
              doc.root.items.splice(at, 0, n);
            }
            return n;
          });
          editor.edit('Board Setup', nodes, () => parts.forEach((k, i) => nodes[i]!.items.splice(0, nodes[i]!.items.length, ...r[k]!.items)));
        }
        if (r.boardVars) {
          // KiCad：(setup …) 之後、依名稱排序（rec-pcb20 textvars）
          const old = doc.root.children('property');
          if (old.length) editor.remove(old, doc.root, 'Board Setup');
          const anchor = doc.root.child('setup') ?? doc.root.child('layers');
          let at = anchor ? doc.root.items.indexOf(anchor) + 1 : doc.root.items.length;
          for (const [k, v] of r.boardVars) editor.insert(list('property', k, v), doc.root, at++, 'Board Setup');
        }
      });
      docChanged();
    }
    if (r.dru !== undefined) {
      druText = r.dru;
      druChanged = true;
    }
    updateTitle();
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

async function open3DViewer(): Promise<void> {
  dialogOpen = true;
  const host = h('div', { class: 'pcb-3d' });
  let viewer: Viewer3D | null = null;
  try {
    const d = new KiDialog({ title: '3D Viewer', ok: 'Close', cancel: false });
    d.body.append(host);
    const p = d.show();
    viewer = new Viewer3D(host);
    await p;
  } finally {
    viewer?.dispose();
    clear(host);
    dialogOpen = false;
  }
}

async function saveBoard(saveAs = false): Promise<void> {
  let target = filePath;
  if (!target || saveAs) {
    dialogOpen = true;
    try {
      const picked = await fileDialog({ title: 'Save Board As', mode: 'save', fs: webos.fs, dir: target ? parentOf(target) : 'user:/', name: 'board.kicad_pcb', filters: [PCB_FILTER], places: [{ label: 'Home', path: 'user:/' }] });
      if (!picked) return;
      target = picked;
    } finally {
      dialogOpen = false;
    }
  }
  // KiCad 存檔時重新排序物件（save-order.ts）；排序在複本上做，畫面與復原記錄不受影響
  const out = doc.root.clone();
  sortForSave(out, netsAtLoad);
  await webos.fs.write(target, serialize(out), true);
  // DRC 的排除與嚴重度在 .kicad_pro（KiCad 存板子時一起存專案檔）
  if (projectChanged.size || (target !== filePath && projectRaw)) {
    const proText = projectText(projectRaw, project, [...projectChanged]);
    await webos.fs.write(target.replace(/\.kicad_pcb$/, '.kicad_pro'), proText, true);
    projectRaw = proText;
    projectChanged.clear();
  }
  // Custom Rules 改過：一起寫 .kicad_dru（另存新檔時也帶著）
  if (druText !== undefined && (druChanged || target !== filePath)) {
    await webos.fs.write(target.replace(/\.kicad_pcb$/, '.kicad_dru'), druText, true);
    druChanged = false;
  }
  filePath = target;
  editor.history.markSaved();
  updateTitle();
  setStatus(`已儲存 ${baseName(target)}`);
}

/** 文件改了：重新取形狀並重建（選取跟著節點走，見 resolveSelection）。 */
/** Board Setup › Defaults 的新區域預設值（.kicad_pro 的 defaults.zones）。 */
const proZoneDefaults = (): unknown => (project as { board?: { design_settings?: { defaults?: { zones?: unknown } } } } | undefined)?.board?.design_settings?.defaults?.zones;

/** 層的名稱、類型（Board Setup 改了、復原時要重建層的清單）。 */
const layerSignature = (): string => board.layers.map((l) => `${l.name}:${l.userName ?? ''}:${l.type}`).join('|');

/** 有新的修改、還沒重算走線網路（undo／redo 不算：還原的狀態本來就算過）。 */
let netFixPending = false;

/**
 * 每次修改之後依銅箔的連接重算走線與過孔的網路（net-propagate.ts；rec-pcb28 netpad、rec-pcb30 netchain…），
 * 改動併入同一步復原（KiCad 復原移動時網路也一起回去）。交易中不算，等交易結束。
 */
function fixTrackNets(): void {
  if (!netFixPending || editor.history.inTransaction) return;
  netFixPending = false;
  const ch = trackNetChanges(doc.root, board);
  if (!ch.length) return;
  editor.amend(ch.map((c) => c.node), () => {
    for (const c of ch) setTrackNet(doc.root, c.node, c.net);
  }, 'Update Nets');
  netFixPending = false;
  board = doc.shape();
}

function docChanged(): void {
  board = doc.shape();
  fixTrackNets();
  uuidCache = null;
  const sig = layerSignature();
  if (sig !== layerSig) {
    layerSig = sig;
    layerRows = pcbLayerRows(board);
    ectx.layers = boardLayers(doc.root);
    if (!isBoardLayer(model.active)) model.active = board.copperLayers[0] ?? 'F.Cu';
    fillCombos();
    appearancePanel?.el.replaceWith((appearancePanel = buildAppearance()).el);
  }
  refreshNetInspector();
  rebuildScene();
  selectionChanged();
  updateTitle();
}

// ─── 選取與編輯（15-C） ───

const SILK = /\.SilkS$/;
/**
 * 選取的高亮顏色（rec-pcb4／6 量的像素）：銅 (200,52,52) → (223,139,139)，約往白色拉 43%；
 * F.Fab (175,175,175) → (231,231,231)，約 70%；絲印 (242,237,161) → 純白。
 */
function brighten(hex: string, layer: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return hex;
  const base = layer.replace(/:ring$/, '');
  const k = SILK.test(base) ? 1 : /\.Cu$|^via$|^Inner$|^pad/.test(base) ? 0.43 : 0.7;
  const ch = (i: number): string => Math.round(Number.parseInt(m[i]!, 16) + (255 - Number.parseInt(m[i]!, 16)) * k).toString(16).padStart(2, '0');
  return `#${ch(1)}${ch(2)}${ch(3)}`;
}

/** 選取物件在畫面上的圖元（封裝：它所有子物件的圖元，含欄位）。 */
function primsOf(items0: readonly Pickable[]): Prim[] {
  const nodes = new Set<SList>();
  const fps = new Set<SList>();
  for (const it of expandGroups(items0)) {
    (it.kind === 'footprint' ? fps : nodes).add(it.node);
    // 整張表格：框線之外還有每一格的底色與文字
    if (it.node.head === 'table') for (const c of tableCellNodes(it.node)) nodes.add(c);
  }
  return scene.prims.filter((p) => {
    const n = p.node;
    if (!n) return false;
    if (nodes.has(n) || fps.has(n)) return true;
    const par = picks.parent.get(n);
    return !!par && fps.has(par);
  });
}

/** 高亮的批次：孔與焊盤編號保持原色（KiCad 選取的封裝仍看得到孔與編號，rec-pcb6 sel-fp）。 */
const highlight = (ps: readonly Prim[]): CompiledBoard =>
  compileBoard(
    ps.map((p) =>
      p.kind === 'poly' && p.fill && p.alpha === 0 && p.node?.head === 'table_cell'
        ? { ...p, alpha: CELL_SEL_ALPHA }
        : p.kind === 'hole' || p.layer === 'padnum' || p.layer === 'anchor' ? p : ({ ...p, color: brighten(p.color, p.layer) } as Prim),
    ),
    () => new Path2D(),
  );

/** 場景重建後把選取對回新的可選取物件（復原會把封裝的子節點換成複本，所以用 uuid 找）。 */
function resolveSelection(): void {
  if (!selected.length) return;
  const byUuid = new Map<string, Pickable>();
  for (const it of [...picks.items, ...groupPicks.values(), ...tunePicks.values()]) {
    const u = uuidOf(it.node);
    if (u) byUuid.set(u, it);
  }
  selected = selected
    .map((s) => pickOfNode(s.node) ?? (uuidOf(s.node) ? byUuid.get(uuidOf(s.node)!) : undefined))
    .filter((x): x is Pickable => !!x);
  selCompiled = selected.length ? highlight(primsOf(selected)) : null;
}

const layerDisplay = (id: string): string => layerRows.find((r) => r.id === id)?.name ?? id;

function propsHost(): PropsHost {
  const cls = (project as { net_settings?: { classes?: { name?: string; clearance?: number; track_width?: number }[] } } | undefined)?.net_settings?.classes?.find((c) => c.name === 'Default');
  return {
    root: doc.root,
    board,
    ctx: ectx,
    layerName: layerDisplay,
    copperLayers: board.copperLayers,
    layers: layerRows.map((r) => r.id),
    layerColor: (id) => palette.layers[id]?.hex,
    edit: (name, targets, fn) => editNodes(name, targets, fn),
    rules: { clearance: cls?.clearance ?? constraints.minClearanceMm, trackWidth: cls?.track_width ?? 0.2, minTrackWidth: constraints.minTrackWidthMm, minAnnular: constraints.minAnnularRingMm },
    trackStats: (node) => trackStats(board, node, boardStackup()),
    tuningLengths: (node) => {
      const info = readPattern(node);
      const mem = new Set(info.members);
      const nets = new Set(board.tracks.filter((t) => mem.has(t.uuid ?? t.node.text('uuid') ?? '')).map((t) => t.net ?? ''));
      if (!nets.size) nets.add(info.net);
      return [...nets].sort().map((k) => [k, netLength(board, k)] as [string, number]);
    },
    tuningEdit: (node, info) => regenerateTuning(node, info, 'Edit Tuning Pattern'),
  };
}

/** 板子的疊層：檔案裡有 (stackup) 就用它，否則是 KiCad 的預設疊層（過孔長度用）。 */
function boardStackup(): Stackup {
  const names = new Set(board.layers.map((l) => l.name));
  return readStackup(doc.root.child('setup')) ?? defaultStackup(board.copperLayers, board.thickness || 1.6, (c) => names.has(c));
}

/** 選取改變：Properties、訊息面板、高亮。 */
function selectionChanged(): void {
  selCompiled = selected.length ? highlight(primsOf(selected)) : null;
  const host = propsHost();
  if (selected.length === 0) {
    propGrid.show('No objects selected', []);
    msgPanel.set(boardMessage(board, scene.unrouted));
  } else if (selected.length === 1) {
    const it = selected[0]!;
    const groups = rowsFor(it, host);
    propGrid.show(kindTitle(it), groups);
    msgPanel.set(messageFor(it, host));
  } else {
    // KiCad：標題是「N objects selected」（rec-pcb6 shift：兩條走線），同種物件列出共同的欄位
    const kinds = new Set(selected.map(kindTitle));
    const groups = kinds.size === 1 ? mergeRowGroups(selected.map((it) => rowsFor(it, host)), (name, fn) => editor.history.transaction(name, fn), () => docChanged()) : [];
    propGrid.show(`${selected.length} objects selected`, groups);
    msgPanel.set(multiMessage(selected));
  }
  actionsRef?.notify();
  requestDraw();
}

/**
 * 多選時的訊息面板：兩個物件時上面是後選的、下面是先選的物件描述（rec-pcb28 two-sel：P2 再 Shift 加選 B1 →「Footprint B1」
 * 「Footprint P2」；rec-pcb6 shift：兩條走線；rec-pcb30 grpadd2：「Unnamed Group, 2 members」「Pad 1 [N3] of P1 on F.Cu」）。
 * 三個以上同種物件是種類與數量（rec-pcb28 three-sel：Footprint｜3）。種類不同時見下面（rec-pcb31 msgmix）。
 * 選了走線時另有 Selected 2D Length、Selected 2D Copper Area（16-G）。
 */
function multiMessage(items: readonly Pickable[]): [string, string][] {
  const n = items.length;
  // 選了走線時加 Selected 2D Length 與 Selected 2D Copper Area（rec-pcb65 useg-u1、uvia1-u、uvia2-u；有過孔時的面積對不上，不顯示）
  const tracks = items.filter((it) => it.kind === 'track' || it.kind === 'arc').map((it) => board.tracks.find((t) => t.node === it.node)).filter((t): t is NonNullable<typeof t> => !!t);
  const sizes: [string, string][] = tracks.length ? [['Selected 2D Length', `${tracksLength(tracks).toFixed(4)} mm`]] : [];
  if (tracks.length && tracks.length === n) sizes.push(['Selected 2D Copper Area', fmtArea(tracksArea(tracks))]);
  const netRows = (): [string, string][] => {
    const nets = new Set(items.map((it) => netNameOf(it.node)).filter((x) => x));
    return nets.size === 1 ? [['Net', unescapeNetName([...nets][0]!)], ['Resolved Netclass', 'Default']] : [];
  };
  if (n === 2) {
    // 兩條走線：中間是 Actual Clearance（uvia1-u：接在一起的 0.0000 mm）
    const clr: [string, string][] = tracks.length === 2 ? [['Actual Clearance', `${Math.max(0, segmentSegmentDistance(tracks[0]!.start, tracks[0]!.end, tracks[1]!.start, tracks[1]!.end) - (tracks[0]!.width + tracks[1]!.width) / 2).toFixed(4)} mm`]] : [];
    return [[selectionDescription(items[1]!), selectionDescription(items[0]!)], ...clr, ...sizes];
  }
  const counts = new Map<string, number>();
  for (const it of items) counts.set(kindTitle(it), (counts.get(kindTitle(it)) ?? 0) + 1);
  // 三條以上的走線：Track｜3、Net、Resolved Netclass（useg-u1）
  if (counts.size === 1) return [[kindTitle(items[0]!), String(n)], ...(tracks.length ? [...netRows(), ...sizes] : [])];
  // 種類不同：「3 (Text: 1, Track: 1, Via: 1)」，有網路的物件都在同一個網路時加 Net 與 Resolved Netclass
  // （rec-pcb31 msgmix-sel；種類依字母排是推定，KiCad 另有 Selected 2D Total Area 沒做）
  const kinds = [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, c]) => `${k}: ${c}`);
  return [['Selected Items', `${n} (${kinds.join(', ')})`], ...netRows(), ...sizes];
}

/** 物件的網路名稱（`(net "N1")` 或舊格式 `(net 3 "N1")`）；沒有網路是空字串。 */
function netNameOf(node: SList): string {
  const c = node.child('net');
  return c ? (c.atoms().map(String).find((a) => Number.isNaN(Number(a))) ?? '') : '';
}

/** 訊息面板上的物件描述（KiCad 的 GetItemDescription）。焊盤：「Pad 1 [N3] of P1 on F.Cu」；群組：「Unnamed Group, 2 members」。 */
function selectionDescription(it: Pickable): string {
  const n = it.node;
  if (it.kind === 'tuning') return `Tuning Pattern ${readPattern(n).net}`;
  if (it.kind === 'group') {
    const name = n.argText(0) ?? '';
    // 有名稱的群組的寫法沒有錄到（推定）
    return `${name ? `Group ${name}` : 'Unnamed Group'}, ${groupMembers(n).length} members`;
  }
  if (it.kind === 'pad') {
    const ref = it.fp?.children('property').find((x) => x.argText(0) === 'Reference')?.argText(1) ?? '';
    const net = netNameOf(n);
    const layers = (n.child('layers')?.atoms() ?? []).map(String);
    const cu = layers.find((l) => /^[FB]\.Cu$/.test(l)) ?? (layers.includes('*.Cu') ? 'F.Cu' : (layers[0] ?? ''));
    // 通孔焊盤沒有層：「PTH pad 1 [N3] of P2」（rec-pcb31 fpdragpad）；NPTH 的寫法是推定
    const type = n.argText(1) ?? '';
    const netText = net ? ` [${unescapeNetName(net)}]` : '';
    if (type === 'thru_hole' || type === 'np_thru_hole') return `${type === 'thru_hole' ? 'PTH' : 'NPTH'} pad ${n.argText(0) ?? ''}${netText} of ${ref}`;
    return `Pad ${n.argText(0) ?? ''}${netText} of ${ref} on ${layerDisplay(cu)}`;
  }
  return describe(it);
}

function setSelection(items: Pickable[]): void {
  selected = items;
  selectionChanged();
}

/** 一個復原步驟：`targets` 是頂層節點（封裝子物件的修改以封裝為單位）。 */
function editNodes(name: string, targets: SList[], fn: () => void): void {
  const uniq = [...new Set(targets)];
  if (!uniq.length) return;
  editor.edit(name, uniq, fn);
  docChanged();
}

const topOf = (it: Pickable): SList => it.fp ?? it.node;

/** 群組的可選取物件與進入的群組跟著場景重建（復原後群組節點換成複本，用 uuid 找回進入的群組）。 */
function rebuildGroups(): void {
  gidx = groupIndex(doc.root);
  groupPicks = new Map();
  tunePicks = new Map();
  tuneOfMember = new Map();
  const byUuidTrack = new Map(board.tracks.map((t) => [t.uuid ?? uuidOf(t.node) ?? '', t] as const));
  for (const g of doc.root.lists()) {
    if (!isTuningPattern(g)) continue;
    const info = readPattern(g);
    for (const u of info.members) {
      const t = byUuidTrack.get(u);
      if (t) tuneOfMember.set(t.node, g);
    }
    tunePicks.set(g, { node: g, kind: 'tuning', strokes: [], fills: [], box: patternBox(info), locked: false });
  }
  for (const g of gidx.groups) {
    const ls = groupLeaves(gidx, g)
      .map((n) => picks.byNode.get(n))
      .filter((x): x is Pickable => !!x);
    // 外框：成員的 KiCad 外框（封裝含顯示的欄位文字）的聯集；算不出來的物件用畫面圖元的外框
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const it of ls) {
      const k = selectionItemBox(it.node);
      const x = k ? { minX: k.minX / 1e6, minY: k.minY / 1e6, maxX: k.maxX / 1e6, maxY: k.maxY / 1e6 } : it.box;
      b.minX = Math.min(b.minX, x.minX);
      b.minY = Math.min(b.minY, x.minY);
      b.maxX = Math.max(b.maxX, x.maxX);
      b.maxY = Math.max(b.maxY, x.maxY);
    }
    groupPicks.set(g, { node: g, kind: 'group', strokes: [], fills: [], box: Number.isFinite(b.minX) ? b : (selectionBox(ls) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }), locked: isItemLocked(g) });
  }
  if (enteredGroup && !groupPicks.has(enteredGroup)) {
    const u = uuidOf(enteredGroup);
    const g = u ? gidx.byUuid.get(u) : undefined;
    enteredGroup = g?.head === 'group' ? g : null;
  }
}

const pickOfNode = (n: SList): Pickable | undefined => picks.byNode.get(n) ?? groupPicks.get(n) ?? tunePicks.get(n);

/**
 * 點到（或框到）群組的成員：換成群組；進入群組後換成群組底下那一層（rec-pcb29 grpsel：點 P2 選到群組；grpbox：框住一個成員
 * 也選到群組；grpenter：進入後點 P2 選到 P2）。封裝的子物件（焊盤、欄位）不換（推定，沒有錄到）。
 */
function promote(it: Pickable): Pickable {
  // tuning pattern 的成員（蛇形與後面剩下的直線）選到整個圖樣（rec-pcb75 sel、selstr；外面的段不是成員，seltrk）
  const tp = tuneOfMember.get(it.node);
  if (tp && tunePicks.get(tp)) return tunePicks.get(tp)!;
  // 群組裡封裝的焊盤也選到群組（rec-pcb31 grppad-sel：點 P2 的焊盤是 Group，grpdragpad：從焊盤拖曳整個群組）
  const g = selectableGroupOf(gidx, it.fp ?? it.node, enteredGroup);
  return (g && groupPicks.get(g)) || it;
}

/** 群組換成它所有的成員（運算、高亮用），其他物件不變。 */
function expandGroups(items: readonly Pickable[]): Pickable[] {
  const out = new Set<Pickable>();
  for (const it of items) {
    if (it.kind === 'tuning') {
      for (const [m, g] of tuneOfMember) if (g === it.node) {
        const p = picks.byNode.get(m);
        if (p) out.add(p);
      }
      continue;
    }
    if (it.kind !== 'group') {
      out.add(it);
      continue;
    }
    for (const n of groupLeaves(gidx, it.node)) {
      const p = picks.byNode.get(n);
      if (p) out.add(p);
    }
  }
  return [...out];
}

/** Selection Filter：鎖住的物件要勾 Locked items 才選得到（KiCad 預設不勾）。 */
function accepts(it: Pickable): boolean {
  const f = selFilterRef?.state;
  if (!f) return true;
  if (it.locked && !f.allows('locked')) return false;
  const cat = categoryOf(it);
  if (it.fp && cat === 'text' && !f.allows('text')) return false;
  return f.allows(cat);
}

/**
 * 選到的表格格子換成整張表格：KiCad 對格子按 R、F、M、Delete 作用在整張表格，之後選取變成表格
 * （rec-pcb11 table-rot：點格子按 R，Properties 變成 Table）。刪除換成整張表格是推定。
 */
function promoteCells(items: readonly Pickable[]): Pickable[] {
  const out: Pickable[] = [];
  for (const it of items) {
    const t = it.node.head === 'table_cell' ? tableOfBoardCell(doc.root, it.node) : undefined;
    const p = t ? picks.byNode.get(t) : it;
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

/** 對選取的物件做運算；封裝的子物件不能翻面（回報）。 */
function applyOp(name: string, items0: readonly Pickable[], op: BoardOp): void {
  const items = expandGroups(items0);
  const tops = items.filter((it) => !it.fp);
  const kids = items.filter((it) => it.fp && !tops.some((t) => t.node === it.fp));
  if (op.k === 'flip' && kids.length && !tops.length) {
    setStatus('封裝裡的物件不能單獨翻面');
    return;
  }
  editNodes(name, [...tops.map(topOf), ...kids.map(topOf)], () => {
    for (const it of tops) {
      transformItem(it.node, op, ectx);
      if (op.k !== 'move') normalizeAfterEdit(it.node);
    }
    if (op.k !== 'flip') for (const it of kids) transformChild(it.fp!, it.node, op, ectx);
  });
}

/** 選取的是單一個群組。 */
const soleGroup = (): boolean => selected.length === 1 && selected[0]!.kind === 'group';

/**
 * 雙擊群組：進入群組，群組的成員全部成為選取（rec-pcb30 ctx-grpleave：雙擊 P2 進入群組（P2、B1）後 Properties 顯示
 * 「2 objects selected」，訊息面板 Footprint P2／Footprint B1）。進入後畫面上一直畫群組的外框。
 */
function enterGroup(g: SList): void {
  enteredGroup = g;
  // 選取的順序與 KiCad 的訊息面板相同（上面 P2、下面 B1：後選的在上，所以 B1 先選，推定）
  setSelection(groupMembers(g).reverse().map((u) => gidx.byUuid.get(u)).map((n) => (n ? pickOfNode(n) : undefined)).filter((x): x is Pickable => !!x));
}

function leaveGroup(): void {
  if (!enteredGroup) return;
  enteredGroup = null;
  setSelection([]);
}

/** Group Items：選取的物件（群組照原樣當成員）組成新群組；在進入的群組裡做時新群組放進那個群組（推定）。 */
function groupSelection(): void {
  const units = selectionTops();
  if (units.length < 2) return;
  const g = makeGroup(units.map((it) => uuidOf(it.node) ?? '').filter((u) => u));
  const inside = enteredGroup;
  editor.history.transaction('Group Items', () => {
    // 成員原本所屬的群組：拿掉它們（一個物件只能在一個群組）
    const moved = new Set(units.map((it) => uuidOf(it.node) ?? ''));
    for (const pg of new Set(units.map((it) => gidx.parentOf.get(uuidOf(it.node) ?? '')).filter((x): x is SList => !!x))) {
      editor.edit('Group Items', [pg], () => setGroupMembers(pg, [...groupMembers(pg).filter((u) => !moved.has(u)), ...(pg === inside ? [uuidOf(g)!] : [])]));
    }
    editor.insert(g, doc.root, undefined, 'Group Items');
  });
  docChanged();
  const gp = groupPicks.get(g) ?? [...groupPicks.values()].find((x) => uuidOf(x.node) === uuidOf(g));
  setSelection(gp ? [gp] : []);
}

/** Ungroup Items：拿掉選取的群組本身，成員留在板上（rec-pcb28 ungroup；rec-pcb30 grpungnest：解散外層後內層的群組還在）。 */
function ungroupSelection(): void {
  const gs = selectionTops().filter((it) => it.kind === 'group');
  if (!gs.length) return;
  const nodes = gs.map((it) => it.node);
  const members = nodes.flatMap((g) => groupMembers(g).map((u) => gidx.byUuid.get(u)).filter((n): n is SList => !!n));
  editor.history.transaction('Ungroup Items', () => editor.remove(nodes, doc.root, 'Ungroup Items'));
  docChanged();
  setSelection(members.map((n) => pickOfNode(n)).filter((x): x is Pickable => !!x));
}

/**
 * Add Items：選取中唯一的群組加入其他選取的物件。選到焊盤等封裝子物件時 KiCad 不加入，資訊列顯示警告
 * （rec-pcb30 grpadd2：「Footprint items cannot be grouped separately from their parent footprint.」，存檔沒變）。
 */
function addToGroup(): void {
  const units = selected;
  const gs = units.filter((it) => it.kind === 'group');
  if (gs.length !== 1) return;
  if (units.some((it) => it.fp)) return void infobar('Footprint items cannot be grouped separately from their parent footprint.');
  const g = gs[0]!.node;
  const add = units.filter((it) => it !== gs[0]).map((it) => uuidOf(it.node) ?? '').filter((u) => u);
  if (!add.length) return;
  editNodes('Add Items', [g], () => setGroupMembers(g, [...groupMembers(g), ...add]));
  const gp = pickOfNode(g) ?? [...groupPicks.values()].find((x) => uuidOf(x.node) === uuidOf(g));
  setSelection(gp ? [gp] : []);
}

/**
 * Remove Items：進入群組後選取的成員移出群組；剩不到兩個成員的群組整個拿掉（rec-pcb29 grpenter：兩個成員的群組移出 P2 後
 * 沒有群組；rec-pcb30 grprem3：三個成員移出 P2 剩 P1、B1）。
 */
function removeFromEntered(): void {
  const g = enteredGroup;
  if (!g) return;
  const out = new Set(selectionTops().map((it) => uuidOf(it.node) ?? '').filter((u) => groupMembers(g).includes(u)));
  if (!out.size) return;
  editor.history.transaction('Remove Items', () => {
    if (groupMembers(g).length - out.size < 2) editor.remove([g], doc.root, 'Remove Items');
    else editor.edit('Remove Items', [g], () => void removeFromGroup(doc.root, g, out));
  });
  docChanged();
}

/** R／Shift+R：逆時針／順時針 90°（KiCad 預設的旋轉角度）。 */
function rotateSelection(deg: number): void {
  if (!selected.length) return;
  if (selected.some((it) => it.node.head === 'table_cell')) setSelection(promoteCells(selected));
  if (moving) return void setStatus('移動中旋轉尚未支援');
  // 群組：繞群組外框的中心，不吸附格點（rec-pcb29 grprot）；群組與其他物件一起選時照多選（推定）
  const c = soleGroup() ? centerOf(expandGroups(selected)) : rotatePivot(expandGroups(selected), gridStep, ectx);
  if (!c) return;
  applyOp('rotate', selected, { k: 'rotate', c, deg });
}

/** F：左右翻面（KiCad 預設，rec-pcb6 的 B1：30° → 150°）。 */
function flipSelection(): void {
  if (!selected.length || moving) return;
  if (selected.some((it) => it.node.head === 'table_cell')) setSelection(promoteCells(selected));
  // 群組：以群組外框的中心左右翻面（rec-pcb30 grpflip：P2 99 → 108.05432、B1 108 → 99.05432，中心 103.52716）
  const c = soleGroup() ? centerOf(expandGroups(selected)) : flipPivot(expandGroups(selected), ectx);
  if (!c) return;
  // Editing Options › Flip board items：Left/right（預設）或 Top/bottom
  applyOp('flip', selected, { k: 'flip', c, dir: prefs.flip });
}

/** 右鍵選單打開的位置（吸附格點）：Break Track 用。 */
let ctxPoint: { x: number; y: number } | null = null;

/** 選取的走線、弧、過孔、焊盤、封裝（U、Unroute Selected、Shift+Del 從它們出發）。 */
const COPPER_KINDS = new Set(['track', 'arc', 'via', 'pad', 'footprint']);
const hasCopperSel = (): boolean => tool === 'select' && !moving && selected.some((it) => COPPER_KINDS.has(it.kind));

/** U（Select/Expand Connection，16-G）：選取換成連到的走線與過孔（三段，見 track-connect）。 */
function selectConnection(): void {
  const nodes = expandConnection(board, selected);
  setSelection(nodes.map((n) => picks.byNode.get(n)).filter((x): x is Pickable => !!x));
}

/** 刪掉一組走線與過孔（Back、Unroute Selected、Shift+Del），一個復原步驟。 */
function deleteCopper(label: string, nodes: SList[]): void {
  if (!nodes.length) return;
  editor.history.transaction(label, () => editor.remove(nodes, doc.root, label));
  selected = [];
  docChanged();
}

/** Break Track：游標下的線段在該處切成兩段（rec-pcb65 brk）；不在線段上、在端點或過孔上時不動。 */
function breakTrackAt(p: { x: number; y: number } | null): void {
  const hit = p ? breakPoint(board, p, model.active) : undefined;
  if (!hit) return;
  editor.history.transaction('Break Track', () => breakTrackOps(routeOps(editor, doc.root, 'Break Track', board.copperLayers), hit));
  selected = [];
  docChanged();
}

/**
 * 拖曳走線（16-H，track-drag）：D／G（熱鍵在游標處，右鍵選單在按右鍵的地方）、選取工具按住走線或過孔拖（Preferences ›
 * Editing Options › Track mouse-drag mode，預設 Drag (45 degree mode)）。拖曳中藏掉整條舊線，新的線用佈線線頭的顏色畫；
 * 點擊（按住拖的是放開）固定，Esc 取消。Walk around 模式時 D 會繞過障礙物（Router Settings）。
 */
let trackDrag: { s: DragSession; base: CompiledBoard; mouse: boolean; shoved: ReadonlySet<object> | null } | null = null;

function startTrackDrag(mode: DragMode, p: { x: number; y: number } | null, mouse: boolean): boolean {
  if (!p || (tool !== 'select' && !routeTool()) || moving || router.routing || trackDrag) return false;
  const st = dragStart(board, snap(p), mode, model.active);
  if (!st) return false;
  // Shove 模式的 D（45 度、拖線段或轉角）推開別的線（16-I，rec-pcb69 sdrag）；G 和拖過孔不推
  const shove = routerSettings.mode === 'shove' && mode === '45' && st.kind !== 'via';
  const engine = shove ? new ShoveEngine({ board, world: routeWorld(), layer: st.line.layer, shoveVias: routerSettings.shoveVias }) : null;
  const s = new DragSession(st, {
    mode,
    world: routerSettings.mode === 'walkaround' ? routeWorld() : null,
    optimizeEntire: routerSettings.optimizeEntire,
    shove: engine ? { engine, stack: new ShoveStack(engine) } : null,
  });
  trackDrag = { s, base: dragBase(s, null), mouse, shoved: null };
  setSelection([]);
  requestDraw();
  actionsRef?.notify();
  return true;
}

/** 拖曳中的底圖：藏掉整條舊線與被推動的線，拖的網路提亮、其他變暗（rec-pcb67 dobst2-mid）。 */
function dragBase(s: DragSession, shoved: ReadonlySet<object> | null): CompiledBoard {
  const hidden = s.hidden;
  const src = scene.prims.filter((q) => !(q.node && (hidden.has(q.node) || shoved?.has(q.node))));
  return compileBoard(s.net ? netFocusPrims(src, s.net) : src, () => new Path2D());
}

/** 拖曳中推動的物件變了：重做底圖。 */
function updateTrackDrag(p: { x: number; y: number }): void {
  const d = trackDrag!;
  d.s.update(p);
  const st = d.s.result.shove;
  const nodes = st && (st.lines.size || st.vias.size) ? shoveHidden(st) : null;
  if (!sameSet(d.shoved, nodes)) {
    d.shoved = nodes;
    d.base = dragBase(d.s, nodes);
  }
}

function finishTrackDrag(commit: boolean): void {
  const d = trackDrag;
  trackDrag = null;
  if (d && commit && d.s.changed) {
    const label = 'Drag';
    editor.history.transaction(label, () => {
      const ops = routeOps(editor, doc.root, label, board.copperLayers);
      applyDrag({ segment: ops.segment, remove: ops.remove, moveVia: (node, at) => editor.edit(label, node, () => void node.child('at')?.items.splice(1, 2, at.x, at.y)) }, d.s.result);
    });
    selected = [];
    docChanged();
  }
  requestDraw();
  actionsRef?.notify();
}

/** 拖曳中的線（層的顏色、原本的線寬）與過孔（淺灰的圓、孔是背景色；rec-pcb67 dvia-mid）。 */
function drawTrackDrag(c: CanvasRenderingContext2D, scale: number): void {
  const r = trackDrag!.s.result;
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // Shove 模式推動的線和拖的線同一種畫法、沒有間距外框（rec-pcb69 sdrag-mid：都是 (166,52,56)）
  const shoved = [...(r.shove?.lines ?? [])].map(([line, pts]) => ({ line, pts }));
  for (const { line, pts } of [...r.lines, ...shoved]) {
    if (pts.length < 2) continue;
    c.strokeStyle = palette.layers[line.layer]?.hex ?? '#c83434';
    c.lineWidth = Math.max(line.width, 1 / scale);
    c.beginPath();
    pts.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));
    c.stroke();
  }
  for (const [via, at] of r.shove?.vias ?? []) drawDragVia(c, via, at);
  if (r.via) drawDragVia(c, r.via.via, r.via.at);
  c.restore();
}

function drawDragVia(c: CanvasRenderingContext2D, via: Via, at: { x: number; y: number }): void {
  c.fillStyle = '#c8c8c8';
  c.beginPath();
  c.arc(at.x, at.y, via.size / 2, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = palette.background.hex;
  c.beginPath();
  c.arc(at.x, at.y, via.drill / 2, 0, Math.PI * 2);
  c.fill();
}

/** Cleanup Tracks and Vias 的選項（KiCad 記住上次的勾選）。 */
const cleanupOpts: CleanupOptions = { ...DEFAULT_CLEANUP };

/** Tools › Cleanup Tracks & Vias…（16-G，rec-pcb65 cl*）：Build Changes 列出清單、Update PCB 清理（一個復原步驟）。 */
async function openCleanupTracks(): Promise<void> {
  if (moving || router.routing) return;
  const nets = [...new Set([...board.tracks, ...board.vias, ...board.footprints.flatMap((f) => f.pads)].map((x) => x.net ?? '').filter((n) => n))].sort();
  const ns = (project as { net_settings?: { classes?: { name?: unknown }[] } } | undefined)?.net_settings;
  const classes = (ns?.classes ?? []).map((c) => String(c.name ?? '')).filter((n) => n);
  const netclassOf = netclassResolver(project);
  const res = await cleanupTracksDialog({
    options: cleanupOpts,
    nets,
    netclasses: classes.length ? classes : ['Default'],
    layers: copperRowInfo(board.copperLayers),
    build: (o) => cleanupPlan(board, o, selected, netclassOf, true).changes,
  });
  if (!res) return;
  // Update PCB 時選取已經清掉：勾著 Selected items only 時清單有列出、但實際什麼都沒刪（rec-pcb65 clsel）
  setSelection([]);
  const plan = cleanupPlan(board, res, [], netclassOf);
  if (!plan.remove.length && !plan.edits.length) return;
  editor.history.transaction('Cleanup Tracks and Vias', () => applyCleanupPlan(routeOps(editor, doc.root, 'Cleanup Tracks and Vias', board.copperLayers), plan));
  docChanged();
}

/** Delete：頂層物件整個刪除；封裝的欄位與焊盤不能刪（KiCad 在板上也不讓刪）。 */
function deleteSelection(): void {
  if (!selected.length || moving) return;
  // tuning pattern：成員拿掉、base line 換回直線（rec-pcb75 seldel）；和其他物件一起選時其他的照常刪（推定）
  const pats = selected.filter((it) => it.kind === 'tuning');
  if (pats.length) {
    const rest = selected.filter((it) => it.kind !== 'tuning');
    editor.history.transaction('delete', () => {
      for (const g of pats) applyTuneEdit(editor, doc.root, 'delete', deletePatternEdit(doc.shape(), g.node), false);
      const others = expandGroups(rest.filter((it) => !it.fp)).map((it) => it.node).filter((n) => doc.root.items.includes(n));
      if (others.length) editor.remove(others, doc.root, 'delete');
    });
    selected = [];
    docChanged();
    return;
  }
  if (selected.some((it) => it.node.head === 'table_cell')) selected = promoteCells(selected);
  const units = selected.filter((it) => !it.fp);
  // 群組：成員與群組（含巢狀的子群組）一起刪除（rec-pcb29 grpdel）；刪掉的物件從所屬的群組拿掉（推定，見 detachPlan）
  const groupNodes = units.filter((it) => it.kind === 'group').flatMap((it) => groupTree(gidx, it.node));
  const tops = [...new Set([...expandGroups(units).map((it) => it.node), ...groupNodes])];
  const kids = selected.filter((it) => it.fp && it.node.head === 'fp_text');
  if (!tops.length && !kids.length) return void setStatus('封裝的欄位與焊盤不能在板上刪除');
  const plan = detachPlan(gidx, new Set(tops.map((n) => uuidOf(n) ?? '').filter((u) => u)));
  editor.history.transaction('delete', () => {
    const all = [...new Set([...tops, ...plan.drop])];
    if (all.length) editor.remove(all, doc.root, 'delete');
    for (const [g, left] of plan.edit) editor.edit('delete', [g], () => setGroupMembers(g, left));
    for (const k of kids) editor.remove(k.node, k.fp!, 'delete');
  });
  selected = [];
  docChanged();
}

/** 封裝的錨點、單一物件的位置（mm）；多選時用游標。 */
function moveAnchor(items: readonly Pickable[], cursor: { x: number; y: number }): { x: number; y: number } {
  if (items.length === 1) {
    const it = items[0]!;
    const p = it.kind === 'footprint' ? it.node.child('at') : undefined;
    if (p) return { x: p.argNum(0), y: p.argNum(1) };
  }
  return snap(cursor);
}

/**
 * 開始移動（M 或拖曳）。KiCad 按 M 時把游標移到錨點（封裝的放置點），之後錨點就在吸附格點的游標上
 * （rec-pcb6 move：游標移到 (99.82, 107.93)，格點 0.5 → P2 放在 (100, 108)）。瀏覽器不能移動游標，
 * 所以 M 是讓錨點直接跳到游標（位置關係與 KiCad 相同）；拖曳時錨點保持與游標的相對位置再吸附格點
 * （KiCad 的拖曳沒有錄到，推定）。
 */
function startMove(mode: 'key' | 'drag' | 'follow', cursorRaw: { x: number; y: number }, opts: { tx?: boolean; anchor?: { x: number; y: number }; defer?: boolean; after?: (commit: boolean) => void } = {}): void {
  if (!selected.length) return;
  if (selected.some((it) => it.node.head === 'table_cell')) setSelection(promoteCells(selected));
  const items = expandGroups(selected.filter((it) => !it.fp || !selected.some((t) => t.node === it.fp)));
  const movedPrims = primsOf(items);
  const set = new Set(movedPrims);
  // 即時飛線：移動的封裝、走線、過孔所在網路的飛線改成每一幀重算（舊的不畫）
  let rats: MoveRatsnest | null = null;
  try {
    rats = new MoveRatsnest(board, new Set<object>(items.map((it) => it.node)));
  } catch {
    rats = null;
  }
  const hidden = rats?.nets;
  moving = {
    items,
    mode,
    tx: opts.tx,
    anchor: opts.anchor ?? moveAnchor(items, cursorRaw),
    startRaw: cursorRaw,
    delta: { x: 0, y: 0 },
    base: compileBoard(scene.prims.filter((p) => !set.has(p) && !(p.layer === 'ratsnest' && p.net !== undefined && hidden?.has(p.net))), () => new Path2D()),
    moved: highlight(movedPrims),
    rats,
    after: opts.after,
  };
  setStatus('Move：點左鍵放下，Esc 取消');
  // defer：第一次移動滑鼠才讓錨點跳到游標（Pack：KiCad 按 P 後版面先停在原選取的左上角，沒動滑鼠就點也放在那裡）
  if (mode === 'key' && !opts.defer) updateMove(cursorRaw);
  requestDraw();
}

function updateMove(cursorRaw: { x: number; y: number }): void {
  if (!moving) return;
  const a = moving.anchor;
  const to = moving.mode === 'key' ? snap(cursorRaw) : snap({ x: a.x + cursorRaw.x - moving.startRaw.x, y: a.y + cursorRaw.y - moving.startRaw.y });
  moving.delta = { x: to.x - a.x, y: to.y - a.y };
  requestDraw();
}

function finishMove(commit: boolean): void {
  const m = moving;
  moving = null;
  setStatus('');
  if (!m) return;
  const d = { x: nm(m.delta.x), y: nm(m.delta.y) };
  if (m.tx) {
    // Duplicate／Pack and Move：一起算一步復原；取消時複本拿掉、位置還原（KiCad 取消的結果沒有錄到，推定）
    if (commit) {
      if (d.x || d.y) applyOp('move', m.items, { k: 'move', d });
      editor.history.commit();
    } else editor.history.rollback();
    docChanged();
    m.after?.(commit);
    return;
  }
  if (commit && (d.x || d.y)) applyOp('move', m.items, { k: 'move', d });
  else requestDraw();
  m.after?.(commit);
}

/** 點選：Shift 加選，Ctrl 切換；多個同級候選時跳 Clarify Selection（KiCad 的行為）。 */
async function clickSelect(p: { x: number; y: number }, ev: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; clientX: number; clientY: number }): Promise<void> {
  // 點到 DRC 標記：打開 DRC 對話框並選到那一筆（KiCad 選取標記時對話框也跟著選）
  const mk = !ev.shiftKey && !ev.ctrlKey && !ev.metaKey ? markerAt(p) : undefined;
  if (mk && drcDialog) {
    drcDialog.open();
    drcDialog.selectViolation(mk, false);
    requestDraw();
    return;
  }
  const tol = 4 / view.scale;
  const hits = pickAt(picks, p, tol, accepts);
  // Editing Options › Ctrl: Highlight net (for pads/tracks)：Ctrl 點焊盤或走線時高亮它的網路（再點一次取消，同 Highlight Net 動作）；
  // 點到沒有網路的物件時照常切換選取（推定，沒有錄到）
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && prefs.ctrlClick === 'highlight') {
    const n = hits.find((x) => x.kind === 'pad' || x.kind === 'track' || x.kind === 'via' || x.kind === 'arc');
    const raw = n ? netOfNode(n.node) : null;
    if (raw !== null) {
      setNetHighlight(raw !== netHi ? raw : null);
      return;
    }
  }
  // tuning pattern 的成員換成圖樣、同一個只留一個（rec-pcb76 sk0-sel：點到兩個弧也是直接選到圖樣，不問）；沒點到東西但在
  // 圖樣的範圍裡也選到它（rec-pcb77 dpdel：點在蛇形的腳中間）
  const cand = [...new Set(hits.map((h) => tunePicks.get(tuneOfMember.get(h.node)!) ?? h))];
  let hit = cand[0] ?? [...tunePicks.values()].find((t) => patternHit(readPattern(t.node), p));
  if (cand.length > 1 && cand[1]!.kind === hit!.kind && sameRankArea(cand[0]!, cand[1]!)) {
    const cands = cand.filter((x) => x.kind === hit!.kind).slice(0, 10);
    const i = await clarifySelection(ev.clientX, ev.clientY, cands.map(describe));
    if (i === undefined) return;
    hit = cands[i];
  }
  const add = ev.shiftKey;
  const toggle = ev.ctrlKey || ev.metaKey;
  if (!hit) {
    if (!add && !toggle) setSelection([]);
    return;
  }
  hit = promote(hit);
  if (toggle) setSelection(selected.includes(hit) ? selected.filter((x) => x !== hit) : [...selected, hit]);
  else if (add) setSelection(selected.includes(hit) ? selected : [...selected, hit]);
  else setSelection([hit]);
}

const sameRankArea = (a: Pickable, b: Pickable): boolean => {
  const ar = (x: Pickable): number => (x.box.maxX - x.box.minX) * (x.box.maxY - x.box.minY);
  return Math.abs(ar(a) - ar(b)) <= 1e-9 + 0.05 * Math.max(ar(a), ar(b));
};

/** Clarify Selection 選單的文字（KiCad 的格式：種類、名稱與層）。 */
function describe(it: Pickable): string {
  const n = it.node;
  const layer = layerDisplay(n.text('layer') ?? '');
  switch (it.kind) {
    case 'footprint':
      return `Footprint ${n.children('property').find((x) => x.argText(0) === 'Reference')?.argText(1) ?? ''}`;
    case 'pad':
      return `Pad ${n.argText(0) ?? ''} of ${it.fp?.children('property').find((x) => x.argText(0) === 'Reference')?.argText(1) ?? ''}`;
    case 'track':
      return `Track [${n.text('net') ?? ''}] on ${layer}, length ${Math.hypot(n.child('end')!.argNum(0) - n.child('start')!.argNum(0), n.child('end')!.argNum(1) - n.child('start')!.argNum(1)).toFixed(4)} mm`;
    case 'via':
      return `Via [${n.text('net') ?? ''}]`;
    default:
      return `${kindTitle(it)} on ${layer}`;
  }
}

function stepLayer(dir: number): void {
  const cu = board.copperLayers;
  const i = cu.indexOf(model.active);
  setActiveLayer(cu[i < 0 ? 0 : (i + dir + cu.length) % cu.length]!);
}

function stepGrid(dir: number): void {
  const list = gridList();
  const i = list.indexOf(gridStep);
  setGrid(list[(i + dir + list.length) % list.length]!);
}

function setGrid(mm: number): void {
  gridStep = mm;
  gridSel.value = String(gridStep);
  syncStatus();
  requestDraw();
}

/** Alt+1／Alt+2：Preferences › Grids 的 Fast Grid 1／2；Alt+4 在兩者間切換。 */
let activeFast: 1 | 2 = 1;
function fastGrid(n: 1 | 2): void {
  activeFast = n;
  const mm = gridList()[n === 1 ? prefs.grids.fast1 : prefs.grids.fast2];
  if (mm !== undefined) setGrid(mm);
}

const gridShown = (): boolean => display.grid && model.objects.grid !== false;
const gridOrigin = (): { x: number; y: number } => boardOrigin(doc.root, 'grid_origin');
/** Display Origin（Preferences › Origins & Axes）：頁面左上角、鑽孔／放置檔原點或格點原點。 */
const displayOrigin = (): { x: number; y: number } => (prefs.origin === 'aux' ? boardOrigin(doc.root, 'aux_axis_origin') : prefs.origin === 'grid' ? gridOrigin() : { x: 0, y: 0 });

/** 目前要吸附的格點：Grid Overrides 開著時，工具或移動中物件那一類有勾選覆寫就用覆寫的格點。 */
function snapGrid(): number {
  if (gridOverridesOn) {
    const kind =
      moving ? overrideKindFor(moving.items.map((it) => it.node.head))
      : routeTool() ? 'tracks'
      : tool === 'via' ? 'vias'
      : tool === 'text' || tool === 'tbox' ? 'text'
      : tool === 'draw' || tool === 'zone' || tool === 'dim' ? 'graphics'
      : undefined;
    const o = kind ? overrideFor(prefs.grids, kind) : undefined;
    if (o) return o;
  }
  return gridStep;
}

// ─── 繪圖工具（15-D） ───

const drawTool = new ShapeDrawTool({
  activeLayer: () => model.active,
  snap: (p) => snap(p),
  lineWidth: (layer) => gdefaults.classes[layerClassOf(layer)].lineWidth,
  lineMode: () => lineMode,
  add: (nodes, label) => addNodes(nodes, label),
  changed: () => updatePreview(),
  closePoly: (pts) => {
    if (tool !== 'zone' || !pendingZone) return null;
    const z = pendingZone;
    pendingZone = null;
    // KiCad：外框封閉後回到「點一下開對話框」的狀態（工具保持啟用）
    queueMicrotask(() => drawTool.stop());
    return { nodes: [zoneNode(z, pts)], label: z.kind === 'rule' ? 'Add Rule Area' : 'Add Zone' };
  },
});

const dimTool = new DimTool({
  activeLayer: () => model.active,
  snap: (p) => snap(p),
  defaults: () => gdefaults,
  add: (n, label) => addNodes([n], label),
  confirmLeader: async (n) => {
    dialogOpen = true;
    try {
      let ok = false;
      await dimensionDialog(n, { units: () => (units === 'mils' ? 'mils' : units), layers: layerChoices(), layerColor: layerColorOf }, (fn) => {
        fn();
        ok = true;
      });
      return ok;
    } finally {
      dialogOpen = false;
      canvas.focus();
    }
  },
  changed: () => updatePreview(),
});

/** 新物件加到板上（一步復原）；存檔時由 sortForSave 排到 KiCad 的位置。 */
function addNodes(nodes: SList[], label: string): void {
  editor.history.transaction(label, () => {
    for (const n of nodes) editor.insert(n, doc.root, undefined, label);
  });
  docChanged();
}

/** 預覽：繪圖工具的臨時圖形、跟著游標的文字、文字框的外框。 */
function updatePreview(): void {
  const nodes = [...drawTool.preview(), ...dimTool.preview()];
  if (placingText && hover) nodes.push(textNode({ ...placingText, at: hover }, false));
  if (tool === 'tbox' && tboxStart && hover) {
    const w = gdefaults.classes[layerClassOf(model.active)].lineWidth;
    nodes.push(list('gr_rect', list('start', tboxStart.x, tboxStart.y), list('end', hover.x, hover.y), list('stroke', list('width', w), list('type', sym('solid'))), list('fill', sym('no')), list('layer', model.active)));
  }
  const extra: Prim[] = [];
  // Draw Tables：第二點之前畫出拉出的表格（rec-pcb11 table-big-prev：半透明填滿，大小照存出的規則）
  if (tool === 'table' && tableStart && hover) {
    const { widths, heights } = tableSizeFromDrag(tableStart, hover);
    const tn = tableNode(tableStart, widths, heights, model.active, false);
    const t = readTable(tn);
    showDraftTable(tn);
    draftTableShown = true;
    const c = palette.layers[model.active] ?? { hex: '#c2c2c2', alpha: 1 };
    extra.push(...tablePrims(t, { color: c.hex, alpha: c.alpha }).map((p) => (p.kind === 'poly' && p.fill ? { ...p, alpha: TABLE_PREVIEW_ALPHA } : p)));
  }
  if (draftTableShown && !(tool === 'table' && tableStart && hover)) {
    draftTableShown = false;
    selectionChanged();
  }
  drawPreview = nodes.length || extra.length ? compileBoard([...graphicPrims(nodes, palette), ...extra], () => new Path2D()) : null;
  requestDraw();
}

/**
 * 拉表格時 Properties 與訊息面板顯示還沒放下的表格（rec-pcb11 table-big-prev：Table、Position／Start 是第一點，
 * 訊息「Table | 1 Columns」）。面板上的修改不作用（表格還不在板上）。
 */
function showDraftTable(tn: SList): void {
  const it: Pickable = { node: tn, kind: 'other', strokes: [], fills: [], box: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, locked: false };
  const host = { ...propsHost(), edit: () => undefined };
  propGrid.show(kindTitle(it), rowsFor(it, host));
  msgPanel.set(messageFor(it, host));
}

/** 結束繪圖、文字、文字框與佈線工具，回到選取工具。 */
function endTools(): void {
  drawTool.stop();
  dimTool.stop();
  placingText = null;
  tboxStart = null;
  tableStart = null;
  pendingZone = null;
  const wasRouting = router.routing;
  router.stop();
  if (tool === 'tune') {
    tuner.stop();
    tunePopup?.show(null, null);
  }
  routeQueue = null;
  routeBase = null;
  if (routeTool() || tool === 'via' || tool === 'tune') setStatus('');
  tool = 'select';
  updatePreview();
  if (wasRouting) routeChanged();
  actionsRef?.notify();
}

function startShape(t: ShapeTool, fromKey: boolean): void {
  endTools();
  setSelection([]);
  tool = 'draw';
  drawTool.start(t, fromKey && hoverRaw ? hoverRaw : undefined);
  actionsRef?.notify();
}

const layerChoices = (): { value: string; label: string }[] => layerRows.map((r) => ({ value: r.id, label: r.name }));
const layerColorOf = (id: string): string | undefined => palette.layers[id]?.hex;
const allNets = (): string[] => nets.nets().map((n) => n.name);

/**
 * Draw Text：KiCad 10 按下工具就在游標處開 Text Properties（rec-pcb9 text-new），按 OK 後文字跟著游標，
 * 點一下放下；工具保持啟用，下一次點擊再開對話框。
 */
async function openNewText(at: { x: number; y: number }): Promise<void> {
  dialogOpen = true;
  try {
    const r = await boardTextDialog(newTextSpec(model.active, at, gdefaults), { units: () => units === 'mils' ? 'mils' : units, layers: layerChoices(), layerColor: layerColorOf });
    if (!r || r.text === '') return;
    placingText = r;
    updatePreview();
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

/** Draw Text Boxes：兩個角之後開 Text Box Properties，按 OK 才加入（文字空白時不加）。 */
async function openNewTextBox(a0: { x: number; y: number }, b0: { x: number; y: number }): Promise<void> {
  dialogOpen = true;
  try {
    const r = await boardTextBoxDialog(newTextBoxSpec(model.active, gdefaults), { units: () => (units === 'mils' ? 'mils' : units), layers: layerChoices(), layerColor: layerColorOf });
    if (r && r.text !== '') addNodes([textBoxNode(r, a0, b0)], 'Draw Text Box');
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

/**
 * Place › Add Barcode（15-D2）：點一下就在那裡開 Barcode Properties（rec-pcb9 barcode-new：Position 是點的位置、
 * Size 40 × 40、Text size 1、QR Code、L、Show text、層是作用層），按 OK 加入；工具保持啟用。
 */
async function openNewBarcode(at: { x: number; y: number }): Promise<void> {
  dialogOpen = true;
  try {
    const spec: BarcodeSpec = { text: '', locked: false, knockout: false, showText: true, layer: model.active, at, w: 40, h: 40, angle: 0, textHeight: 1, kind: 'qr', ecc: 'L' };
    const r = await barcodeDialog(spec, barcodeCtx());
    if (r) addNodes([barcodeNode(barcodeParams(r))], 'Add Barcode');
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

const barcodeCtx = () => ({ units: () => (units === 'mils' ? 'mils' : units) as 'mm' | 'in' | 'mils', layers: layerChoices(), layerColor: layerColorOf, background: palette.background.hex });
const barcodeParams = (r: BarcodeSpec) => ({ at: r.at, angle: r.angle, layer: r.layer, w: r.w, h: r.h, text: r.text, textHeight: r.textHeight, kind: r.kind, ecc: r.ecc, hide: !r.showText, knockout: r.knockout, locked: r.locked });
const tableCtx = () => ({ units: () => (units === 'mils' ? 'mils' : units) as 'mm' | 'in' | 'mils', layers: layerChoices(), layerColor: layerColorOf });

/** Draw Tables（15-D2）：兩點之後開 Table Properties，按 OK 才加入（rec-pcb11 table-*-new）。 */
async function openNewTable(a: { x: number; y: number }, b: { x: number; y: number }): Promise<void> {
  const { widths, heights } = tableSizeFromDrag(a, b);
  const n = tableNode(a, widths, heights, model.active);
  dialogOpen = true;
  try {
    const r = await tablePropsDialog(readTableSpec(n), tableCtx());
    if (!r) return;
    applyTableSpec(n, r);
    addNodes([n], 'Draw Table');
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

/** Table Properties（既有表格；Table Cell Properties 的 Edit Table... 也開這個）。 */
async function editTableDialog(t: SList): Promise<void> {
  dialogOpen = true;
  try {
    const r = await tablePropsDialog(readTableSpec(t), tableCtx());
    if (r) editNodes('Table Properties', [t], () => applyTableSpec(t, r));
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

/** 區域對話框的層清單：覆銅只有銅層；規則區域與非銅區列全部的層，再加上 User.1–User.45（KiCad 10 的清單，rec-pcb9 rule-new）。 */
function zoneLayerChoices(kind: ZoneKind): { value: string; label: string }[] {
  const rows = layerRows.map((r) => ({ value: r.id, label: r.name }));
  if (kind === 'copper') return rows.filter((r) => /\.Cu$/.test(r.value));
  const have = new Set(rows.map((r) => r.value));
  const users = Array.from({ length: 45 }, (_, i) => `User.${i + 1}`).filter((u) => !have.has(u)).map((u) => ({ value: u, label: u }));
  const all = [...rows, ...users];
  return kind === 'noncopper' ? all.filter((r) => !/\.Cu$/.test(r.value)) : all;
}

/** Draw Filled Zones／Rule Areas 的第一次點擊：先開屬性對話框（rec-pcb9 zone-new），按 OK 後從這一點開始畫外框。 */
async function startZone(at: { x: number; y: number }): Promise<void> {
  const kind: ZoneKind = zoneKind === 'rule' ? 'rule' : /\.Cu$/.test(model.active) ? 'copper' : 'noncopper';
  dialogOpen = true;
  try {
    const r = await zoneDialog(newZoneSpec(kind, model.active, doc.root, zoneDefaultsFromPro(proZoneDefaults())), { units: () => (units === 'mils' ? 'mils' : units), layers: zoneLayerChoices(kind), layerColor: layerColorOf, nets: allNets(), placementChoices: placementChoices() });
    if (!r || tool !== 'zone') return;
    pendingZone = r;
    drawTool.start('poly', at);
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

/** E（或雙擊）：圖形、文字、文字框開屬性對話框；其他物件顯示 Properties 面板。 */
/**
 * 群組的 Group Properties（rec-pcb30 grpname-dlg）：名稱、Locked（群組與成員一起，與 L 相同）、成員（+ 在畫布上點選加入、
 * 刪除移出；剩不到兩個成員時群組拿掉，推定）。Library link 的存檔格式還沒有錄到，先不寫入。
 */
async function openGroupDialog(g: SList): Promise<void> {
  const desc = (n: SList): string => {
    const p = pickOfNode(n);
    return p ? (p.kind === 'group' ? selectionDescription(p) : describe(p)) : n.head;
  };
  const members = groupMembers(g)
    .map((u) => ({ uuid: u, node: gidx.byUuid.get(u) }))
    .filter((m): m is { uuid: string; node: SList } => !!m.node)
    .map((m) => ({ uuid: m.uuid, label: desc(m.node) }));
  const v = await groupPropertiesDialog(
    { name: g.argText(0) ?? '', libLink: groupLibId(g), locked: isItemLocked(g) },
    {
      members,
      pickItem: async () => {
        const r = await pickOnCanvas('item');
        if (!r || !('node' in r)) return null;
        const top = promote(r.fp ? (picks.byNode.get(r.fp) ?? r) : r);
        const u = uuidOf(top.node);
        return u && top.node !== g ? { uuid: u, label: desc(top.node) } : null;
      },
    },
  );
  if (!v) return;
  const name = g.argText(0) ?? '';
  const before = groupMembers(g);
  const same = v.members.length === before.length && v.members.every((u) => before.includes(u));
  const lockNodes = v.locked !== isItemLocked(g) ? [g, ...groupLeaves(gidx, g)] : [];
  const lib = v.libLink.trim();
  if (v.name === name && same && !lockNodes.length && lib === groupLibId(g)) return;
  editor.history.transaction('Group Properties', () => {
    if (v.members.length < 2) {
      editor.remove([g], doc.root, 'Group Properties');
      return;
    }
    editor.edit('Group Properties', [g, ...lockNodes], () => {
      if (v.name !== name) g.items[1] = v.name;
      if (lib !== groupLibId(g)) setGroupLibId(g, lib);
      if (!same) setGroupMembers(g, v.members);
      for (const n of lockNodes) setItemLocked(n, v.locked);
    });
    // 加入的物件原本若在別的群組，從那裡拿掉
    for (const u of v.members.filter((x) => !before.includes(x))) {
      const pg = gidx.parentOf.get(u);
      if (pg && pg !== g) editor.edit('Group Properties', [pg], () => setGroupMembers(pg, groupMembers(pg).filter((x) => x !== u)));
    }
  });
  docChanged();
}

async function openItemDialog(it: Pickable): Promise<boolean> {
  if (it.kind === 'tuning') {
    if (dialogOpen) return true;
    dialogOpen = true;
    try {
      await editTuningPattern(it.node);
    } finally {
      dialogOpen = false;
      canvas.focus();
    }
    return true;
  }
  if (it.kind === 'group') {
    if (dialogOpen) return true;
    dialogOpen = true;
    try {
      await openGroupDialog(it.node);
    } finally {
      dialogOpen = false;
      canvas.focus();
    }
    return true;
  }
  const n = it.node;
  const unitsFn = () => (units === 'mils' ? 'mils' : units) as 'mm' | 'in' | 'mils';
  dialogOpen = true;
  try {
    if (it.kind === 'shape') {
      const kind = n.head === 'gr_curve' ? 'bezier' : n.head.replace(/^gr_/, '');
      const netOf = (x: SList): string => x.text('net') ?? (typeof x.child('net')?.arg(1) === 'string' ? x.child('net')!.argText(1)! : '');
      await shapeDialog(
        { kind: kind as 'line', node: n, layer: n.text('layer') ?? '', locked: it.locked },
        {
          editor,
          units: unitsFn,
          layerColor: layerColorOf,
          footprintInfo: '',
          layers: layerChoices(),
          board: {
            nets: allNets(),
            net: (x) => netOf(x) || NO_NET,
            locked: (x) => x.flag('locked') || x.child('locked')?.argText(0) === 'yes',
            apply: (x, r) => {
              if (r.net) x.set('net', [r.net], ['layer']);
              else x.removeChild('net');
              const was = x.flag('locked') || x.child('locked')?.argText(0) === 'yes';
              if (r.locked !== was) {
                if (r.locked) x.set('locked', [sym('yes')], ['fill', 'stroke']);
                else x.removeChild('locked');
              }
            },
          },
        },
      );
      docChanged();
      return true;
    }
    if (it.kind === 'text') {
      const before = boardTextSpec(n);
      const r = await boardTextDialog(before, { units: unitsFn, layers: layerChoices(), layerColor: layerColorOf });
      if (r) editNodes('Text Properties', [n], () => applyBoardText(n, before, r));
      return true;
    }
    if (it.kind === 'dimension') {
      await dimensionDialog(n, { units: unitsFn, layers: layerChoices(), layerColor: layerColorOf }, (fn) => editNodes('Dimension Properties', [n], fn));
      return true;
    }
    if (it.kind === 'zone') {
      const before = zoneSpecOf(n);
      const kind = zoneKindOf(n);
      const r = await zoneDialog(before, { units: unitsFn, layers: zoneLayerChoices(kind), layerColor: layerColorOf, nets: allNets(), existing: true, placementChoices: placementChoices() });
      if (r) editNodes(kind === 'rule' ? 'Rule Area Properties' : 'Zone Properties', [n], () => applyZone(n, before, r));
      return true;
    }
    if (n.head === 'barcode') {
      const b = readBarcode(n);
      const r = await barcodeDialog({ text: b.text, locked: b.locked, knockout: b.knockout, showText: !b.hide, layer: b.layer, at: b.at, w: b.w, h: b.h, angle: b.angle, textHeight: b.textHeight, kind: b.kind, ecc: b.ecc }, barcodeCtx());
      if (r) {
        const uuid = n.child('uuid');
        editNodes('Barcode Properties', [n], () => {
          const fresh = barcodeNode(barcodeParams(r), false);
          if (uuid) fresh.push(uuid);
          n.items.splice(1, n.items.length - 1, ...fresh.items.slice(1));
        });
      }
      return true;
    }
    if (n.head === 'table_cell') {
      const t = tableOfBoardCell(doc.root, n);
      let toTable = false;
      const r = await tableCellDialog(readCellSpec(n), tableCtx(), () => (toTable = true));
      if (r && t) editNodes('Table Cell Properties', [t], () => applyCellSpec(n, r));
      if (toTable && t) {
        dialogOpen = false;
        await editTableDialog(t);
      }
      return true;
    }
    if (n.head === 'table') {
      await editTableDialog(n);
      return true;
    }
    if (it.kind === 'textbox') {
      const before = boardTextBoxSpec(n);
      const r = await boardTextBoxDialog(before, { units: unitsFn, layers: layerChoices(), layerColor: layerColorOf });
      if (r) editNodes('Text Box Properties', [n], () => applyBoardTextBox(n, before, r));
      return true;
    }
    return false;
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

// ─── DRC（15-F2b） ───

/** uuid → 節點（封裝裡的焊盤、欄位也算）；文件改了才重建。 */
function nodeOfUuid(u: string): SList | undefined {
  if (!uuidCache) {
    const m = new Map<string, SList>();
    const walk = (n: SList): void => {
      for (const c of n.items) {
        if (!(c instanceof SList) || c.head === 'filled_polygon' || c.head === 'pts' || c.head === 'polygon') continue;
        const id = uuidOf(c);
        if (id && !m.has(id)) m.set(id, c);
        walk(c);
      }
    };
    walk(doc.root);
    uuidCache = m;
  }
  return uuidCache.get(u);
}

/** 排除或取消排除（comment 為 null）：寫進專案的 drc_exclusions（存檔時寫回 .kicad_pro），標題加 *。 */
function drcExclude(v: DrcViolation, comment: string | null): void {
  const ds = designSettings((project ??= {}));
  ds.drc_exclusions = exclusionsJson(withExclusion(readExclusions(project), v, comment !== null, comment ?? ''));
  v.excluded = comment !== null;
  if (comment) v.comment = comment;
  else delete v.comment;
  if (comment === null) delete v.excludedBy;
  projectChanged.add('drc_exclusions');
  updateTitle();
  drcDialog?.refresh();
  requestDraw();
}

/** 嚴重度改了：現有的標記照新的設定改成 error／warning，設成 ignore 的拿掉並列進 Ignored Tests。 */
function applyDrcSeverities(): void {
  if (!drcResults) return;
  const sev = drcSeverities(project);
  const keep = (list: DrcViolation[]): DrcViolation[] =>
    list.filter((v) => {
      const s = sev.of(v.type);
      if (s === 'ignore') return false;
      v.severity = s;
      return true;
    });
  // Ignored Tests：原本的順序不動，新忽略的接在最後（rec-pcb17 ign：Ignore all 'Items shorting two nets' 後它排在第 8 個）
  const now = sev.ignored();
  const prev = drcResults.ignored.filter((i) => now.some((n) => n.key === i.key));
  const ignored = [...prev, ...now.filter((n) => !prev.some((p) => p.key === n.key))];
  drcResults = { ...drcResults, violations: keep(drcResults.violations), unconnected: keep(drcResults.unconnected), ignored };
  drcDialog?.refresh();
  requestDraw();
}

function drcHost(actions: ActionManager): DrcHost {
  return {
    actions,
    results: () => drcResults,
    run: async (o, progress, signal) => {
      const target = doc;
      const out = await drcRunner.run(target.root, { project, dru: druText, refill: o.refill, allTrackErrors: o.allTrackErrors, source: filePath ? baseName(filePath) : 'untitled.kicad_pcb', signal, onProgress: progress });
      if (target !== doc) return;
      if (out.fills.length) {
        // 重新填充的結果寫進文件（一步復原，KiCad 的 DRC 也會改到覆銅）
        const zs = zoneNodes(doc.root);
        const fills = out.fills.flatMap((f) => (zs[f.index] ? [{ zone: zs[f.index]!, index: f.index, layers: f.layers }] : []));
        editor.edit('Fill All Zones', fills.map((f) => f.zone), () => applyZoneFills(fills));
        docChanged();
      }
      drcResults = { violations: out.report.violations, unconnected: out.report.unconnected, ignored: out.report.ignored, ms: out.ms };
      requestDraw();
    },
    crossProbe: (v, item, center) => {
      const its = (item ? [item] : v.items).flatMap((i: DrcItem) => {
        const n = nodeOfUuid(i.uuid);
        const p = n ? picks.byNode.get(n) : undefined;
        return p ? [p] : [];
      });
      setSelection(its);
      if (center) {
        const p = item ? item.pos : v.marker;
        view = { ...view, cx: p.x, cy: p.y };
        requestDraw();
      }
    },
    exclude: drcExclude,
    setSeverity: (type, sev) => {
      const ds = designSettings((project ??= {}));
      ds.rule_severities = { ...((ds.rule_severities as Record<string, string> | undefined) ?? {}), [type]: sev };
      projectChanged.add('rule_severities');
      updateTitle();
      applyDrcSeverities();
    },
    editSeverities: () => void openBoardSetup('Violation Severity'),
    deleteMarkers: (vs) => {
      if (!vs) drcResults = null;
      else if (drcResults) {
        const gone = new Set(vs);
        drcResults = { ...drcResults, violations: drcResults.violations.filter((v) => !gone.has(v)), unconnected: drcResults.unconnected.filter((v) => !gone.has(v)) };
      }
      requestDraw();
    },
    saveReport: (inc) => void saveDrcReport(inc),
    ruleError: () => (druText ? druCompileError(druText) : null),
    // Board Setup 的 Custom Rules 頁在 15-G；先打開 Board Setup
    showRules: () => void openBoardSetup(),
    closed: () => {
      requestDraw();
      canvas.focus();
    },
  };
}

/** Save…：KiCad 的「Save Report File」，預設 DRC.rpt；副檔名 .json 時寫 kicad-cli 的 JSON。 */
async function saveDrcReport(include: DrcInclude): Promise<void> {
  const r = drcResults;
  if (!r) return void setStatus('先執行 DRC');
  const picked = await fileDialog({
    title: 'Save Report File',
    mode: 'save',
    fs: webos.fs,
    dir: filePath ? parentOf(filePath) : 'user:/',
    name: 'DRC.rpt',
    filters: [
      { label: 'Report files (*.rpt)', patterns: ['*.rpt'] },
      { label: 'JSON files (*.json)', patterns: ['*.json'] },
    ],
    places: [{ label: 'Home', path: 'user:/' }],
  });
  if (!picked) return;
  const report = { source: filePath ? baseName(filePath) : 'untitled.kicad_pcb', date: localIsoTime(), violations: r.violations, unconnected: r.unconnected, ignored: r.ignored };
  const text = /\.json$/i.test(picked) ? `${JSON.stringify(drcToKicadJson(report, include), null, 4)}\n` : drcReportText(report, include);
  await webos.fs.write(picked, text, true);
  setStatus(`已儲存 ${baseName(picked)}`);
}

/** 本地時間的 ISO 字串到秒（KiCad 報告的「Created on 2026-12-08T22:08:27」）。 */
function localIsoTime(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const markerList = (): DrcViolation[] => (drcResults ? [...drcResults.violations, ...drcResults.unconnected] : []);

function markerVisible(v: DrcViolation): boolean {
  if (v.excluded) return model.objects.drcExclusions !== false;
  return v.severity === 'error' ? model.objects.drcErrors !== false : model.objects.drcWarnings !== false;
}

/** 標記的顏色：配色主題的 drc_error／drc_warning／drc_exclusion。 */
function markerColor(v: DrcViolation): string {
  const key = v.excluded ? 'drc_exclusion' : v.severity === 'error' ? 'drc_error' : 'drc_warning';
  const c = parseBoardColor(themeBoard[key]) ?? { hex: v.excluded ? '#ffffff' : v.severity === 'error' ? '#d75b6b' : '#ffd042', alpha: 0.8 };
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c.hex);
  return m ? `rgba(${parseInt(m[1]!, 16)}, ${parseInt(m[2]!, 16)}, ${parseInt(m[3]!, 16)}, ${c.alpha})` : c.hex;
}

/**
 * 標記的圖形（我們自己的設計，不是 KiCad 的箭頭）：尖端在違規的位置、往右上的「圖釘」——圓頭（半徑 5 px，中間挖一個小孔）
 * 接一段收尖的身體；大小固定在螢幕像素。排除的只畫外框。選取的加白色外框。
 */
const MARKER = { len: 13, r: 5, hole: 1.6, dx: 0.54, dy: -0.84 };

function markerHead(p: { x: number; y: number }, k: number): { x: number; y: number } {
  return { x: p.x + MARKER.dx * MARKER.len * k, y: p.y + MARKER.dy * MARKER.len * k };
}

function drawDrcMarkers(c: CanvasRenderingContext2D, scale: number): void {
  const list = markerList();
  if (!list.length) return;
  const k = 1 / scale;
  const sel = drcDialog?.selected;
  c.save();
  c.globalAlpha = 1;
  for (const v of list) {
    if (!markerVisible(v)) continue;
    const p = v.marker;
    const hd = markerHead(p, k);
    const ang = Math.atan2(MARKER.dy, MARKER.dx);
    const r = MARKER.r * k;
    c.beginPath();
    c.moveTo(p.x, p.y);
    c.arc(hd.x, hd.y, r, ang + Math.PI / 2 + 0.35, ang - Math.PI / 2 - 0.35 + 2 * Math.PI);
    c.closePath();
    c.moveTo(hd.x + MARKER.hole * k, hd.y);
    c.arc(hd.x, hd.y, MARKER.hole * k, 0, 2 * Math.PI, true);
    const col = markerColor(v);
    if (v.excluded) {
      c.lineWidth = 1.5 * k;
      c.strokeStyle = col;
      c.stroke();
    } else {
      c.fillStyle = col;
      c.fill('evenodd');
      c.lineWidth = k;
      c.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      c.stroke();
    }
    if (v === sel) {
      c.lineWidth = 2 * k;
      c.strokeStyle = '#ffffff';
      c.stroke();
    }
  }
  c.restore();
}

/** 游標下的標記（圓頭或尖端附近）。 */
function markerAt(p: { x: number; y: number }): DrcViolation | undefined {
  const k = 1 / view.scale;
  for (const v of markerList().reverse()) {
    if (!markerVisible(v)) continue;
    const hd = markerHead(v.marker, k);
    if (Math.hypot(p.x - hd.x, p.y - hd.y) <= (MARKER.r + 2) * k || Math.hypot(p.x - v.marker.x, p.y - v.marker.y) <= 3 * k) return v;
  }
  return undefined;
}

// ───────────── 放置與排列（15-H）、右鍵選單 ─────────────

let ctxMenu: ContextMenu | undefined;
/** 右鍵選單打開時游標下的選取物件（對齊的參考物件）。 */
let ctxUnder: Pickable | undefined;
/** Select Item…／Select Point…：對話框暫時關著，下一次左鍵回傳物件或吸附後的點，Esc 取消。 */
let picking: { kind: 'item' | 'point'; filter?: (it: Pickable) => boolean; resolve: (v: Pickable | { x: number; y: number } | null) => void } | null = null;
/** 挑選時跟著游標的提示（KiCad 的狀態彈出框：rec-pcb36 repick-hover，游標右 20、上 50 px，底色 #f1f0ee、沒有框線）。 */
const pickTip = document.createElement('div');
pickTip.className = 'pcb-pick-tip';
pickTip.hidden = true;
document.body.append(pickTip);
function movePickTip(clientX: number, clientY: number): void {
  if (pickTip.hidden) return;
  pickTip.style.left = `${clientX + 20}px`;
  pickTip.style.top = `${clientY - 50}px`;
}

/** 選取換成頂層物件：封裝的子物件換成封裝，表格格子換成表格。 */
function selectionTops(): Pickable[] {
  const out: Pickable[] = [];
  for (const it of promoteCells(selected)) {
    const t = it.fp ? picks.byNode.get(it.fp) : it;
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** 游標下的選取物件（換成頂層），對齊用。 */
function selectedUnder(p: { x: number; y: number } | null): Pickable | undefined {
  if (!p) return undefined;
  const tops = selectionTops();
  for (const hit of pickAt(picks, p, 4 / view.scale, accepts)) {
    const t = hit.fp ? picks.byNode.get(hit.fp) : promote(hit);
    if (t && tops.includes(t)) return t;
  }
  return undefined;
}

/**
 * 在畫布上點選物件或點。`tip`：跟著游標的提示文字；`filter`：只接受符合的物件（點到其他地方時繼續挑選）。
 */
function pickOnCanvas(kind: 'item' | 'point', opts: { tip?: string; filter?: (it: Pickable) => boolean } = {}): Promise<Pickable | { x: number; y: number } | null> {
  const was = dialogOpen;
  dialogOpen = false;
  if (opts.tip) {
    pickTip.textContent = opts.tip;
    pickTip.hidden = false;
    if (lastClient) movePickTip(lastClient.x, lastClient.y);
  } else setStatus(kind === 'item' ? 'Select Item：點選參考物件，Esc 取消' : 'Select Point：點選參考點，Esc 取消');
  return new Promise((resolve) => {
    picking = {
      kind,
      filter: opts.filter,
      resolve: (v) => {
        dialogOpen = was;
        pickTip.hidden = true;
        setStatus('');
        resolve(v);
      },
    };
  });
}

// ── 多通道（15-H3）──────────────────────────────────────────────────

/** 規則區 Placement 頁三個下拉的選項（rec-pcb36 rpsheet-popup：/、/CH1/…/CH4/）。 */
const placementChoices = (): { sheets: string[]; classes: string[]; groups: string[] } => ({
  sheets: mcSheets(doc.root).map((s) => s.path),
  classes: mcClasses(doc.root),
  groups: mcGroups(doc.root),
});

const mcOps = (name: string): McOps => ({
  insert: (n) => editor.insert(n, doc.root, undefined, name),
  remove: (n) => editor.remove([n], doc.root, name),
  edit: (n, fn) => editor.edit(name, [n], fn),
});

/** Tools › Multi-Channel › Generate Placement Rule Areas（rec-pcb35 genall／gench1／gengrp）。 */
async function generatePlacementAreas(): Promise<void> {
  const root = doc.root;
  const v = await generateRuleAreasDialog({ sheets: mcSheets(root), classes: mcClasses(root), groups: mcGroups(root) });
  if (!v || !v.sources.length) return;
  const name = 'Generate Placement Rule Areas';
  editor.history.transaction(name, () => void generateRuleAreas(root, v.sources, v, mcOps(name)));
  docChanged();
}

/** 可以當 Repeat Layout 參考的規則區：啟用了 placement、而且不在（沒有進入的）群組裡（rec-pcb35：點到群組裡的規則區時選到群組，不接受）。 */
const isRepeatArea = (it: Pickable): boolean => !it.fp && !!areaSource(it.node) && !selectableGroupOf(gidx, it.node, enteredGroup);

/**
 * Tools › Multi-Channel › Repeat Layout：選取中只有一個啟用 placement 的規則區時直接開對話框，否則先在畫布上點選
 * （rec-pcb36 repick：游標旁顯示「Select a reference Rule Area to copy from...」，點規則區的邊之後開對話框）。
 */
async function repeatMultichannelLayout(): Promise<void> {
  const tops = selectionTops();
  let ref = tops.length === 1 && isRepeatArea(tops[0]!) ? tops[0]!.node : undefined;
  if (!ref) {
    const v = await pickOnCanvas('item', { tip: 'Select a reference Rule Area to copy from...', filter: isRepeatArea });
    if (!v || !('node' in v)) return;
    ref = v.node;
    // 點到的規則區變成選取（rec-pcb36 repick-dlg：Properties 顯示 Rule Area、外框有控制點）
    setSelection([v]);
  }
  const root = doc.root;
  const refSrc = areaSource(ref)!;
  const refFps = sourceFootprints(root, refSrc);
  const targets = placementAreas(root)
    .filter((z) => z !== ref)
    .sort((a, b) => (areaName(a) < areaName(b) ? -1 : areaName(a) > areaName(b) ? 1 : 0));
  const rows = targets.map((z) => {
    const fps = sourceFootprints(root, areaSource(z)!);
    const n = matchFootprints(refFps, fps).size;
    // 封裝對不起來時的狀態文字沒有錄到（推定）
    return n === refFps.length && fps.length === refFps.length ? { name: areaName(z), status: 'OK', details: '' } : { name: areaName(z), status: 'Mismatch', details: `${n}/${refFps.length}` };
  });
  const refs = refFps.map((fp) => refOf(fp) ?? '').filter((r) => r).sort();
  const v = await repeatLayoutDialog({ refName: areaName(ref), refs, targets: rows });
  if (!v || !v.targets.length) return;
  const name = 'Repeat Layout';
  editor.history.transaction(name, () => void repeatLayout(root, ref, v.targets.map((i) => targets[i]!), v, ectx, mcOps(name)));
  docChanged();
}

const placementHost: PlacementHost = {
  root: () => doc.root,
  ectx: () => ectx,
  tops: selectionTops,
  leaves: (xs) => expandGroups(xs),
  groups: () => gidx,
  pickOf: (n) => pickOfNode(n),
  setSelection: (items) => setSelection(items),
  units: () => units,
  edit: (name, targets, fn) => editNodes(name, targets, fn),
  transaction: (name, fn) => {
    editor.history.transaction(name, () =>
      fn({
        insert: (nodes) => {
          for (const n of nodes) editor.insert(n, doc.root, undefined, name);
        },
        edit: (nodes, f) => editor.edit(name, nodes, f),
      }),
    );
    docChanged();
  },
  localOrigin: () => localOrigin,
  status: (t) => setStatus(t),
  pickItem: async () => {
    const v = await pickOnCanvas('item');
    return v && 'node' in v ? v : null;
  },
  pickPoint: async () => {
    const v = await pickOnCanvas('point');
    return v && !('node' in v) ? v : null;
  },
  describe: (it) => describe(it),
};

/** 開對話框的放置動作：同一時間只開一個，移動中不開。 */
let lastClient: { x: number; y: number } | null = null;

/** 從面板或選單開的對話框（設計區塊）：同一時間只開一個。 */
async function modalRun<T>(fn: () => Promise<T>): Promise<T | undefined> {
  if (dialogOpen) return undefined;
  dialogOpen = true;
  try {
    return await fn();
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

async function withDialog(fn: () => Promise<void>): Promise<void> {
  if (dialogOpen || moving || picking) return;
  dialogOpen = true;
  try {
    await fn();
  } finally {
    dialogOpen = false;
    canvas.focus();
  }
}

/**
 * Duplicate（Ctrl+D）：複本成為選取並跟著游標移動（rec-pcb28 dup：P2 的複本隨游標從 (99,107) 移到 (102,110)；duptrack 同），
 * 點左鍵放下；複製與移動是一步復原，Esc 取消時複本拿掉（推定）。
 */
function duplicateSelection(): void {
  if (moving || !selected.length) return;
  const cursor = hoverRaw ?? hover;
  editor.history.begin('Duplicate');
  const copies = duplicateNodes({ ...placementHost, transaction: (_name, fn) => fn({ insert: (nodes) => nodes.forEach((n) => editor.insert(n, doc.root, undefined, 'Duplicate')), edit: (nodes, f) => editor.edit('Duplicate', nodes, f) }) });
  if (!copies.nodes.length) {
    editor.history.rollback();
    return;
  }
  docChanged();
  setSelection(copies.selected.map((n) => pickOfNode(n)).filter((x): x is Pickable => !!x));
  if (cursor) startMove('follow', cursor, { tx: true });
  else editor.history.commit();
}

/**
 * Pack and Move（P）：選取的封裝排成一塊放在原選取範圍的左上角，再跟著游標移動（參考點是排好後離游標最近的焊盤或放置點，
 * 見 packPlan），點左鍵放下。KiCad 會把游標移到參考點；瀏覽器不能移動游標，所以第一次移動滑鼠時參考點跳到游標，
 * 沒動就點則放在排好的位置（rec-pcb29 packb／packe）。
 * 排列與移動是一步復原；Esc 取消時回到原位（rec-pcb29 packesc：存出的檔與原檔相同）。
 */
function packAndMove(): void {
  if (moving) return;
  const cursor = hover ?? hoverRaw;
  if (!cursor) return;
  const items = expandGroups(selectionTops()).filter((it) => it.node.head === 'footprint');
  const plan = packPlan(items, { x: nm(cursor.x), y: nm(cursor.y) });
  if (!plan) return;
  editor.history.begin('Pack and Move Footprints');
  editor.edit('Pack and Move Footprints', items.map((it) => it.node), () => {
    items.forEach((it, i) => transformItem(it.node, { k: 'move', d: plan.deltas[i]! }, ectx));
  });
  docChanged();
  const moved = items.map((it) => picks.byNode.get(it.node)).filter((x): x is Pickable => !!x);
  setSelection(moved);
  startMove('key', hoverRaw ?? cursor, { tx: true, defer: true, anchor: { x: plan.anchor.x / 1e6, y: plan.anchor.y / 1e6 } });
}

/** 選單上物件的種類（kicad-ui 的 composePcbContextMenu 依此組合）。 */
function contextKindOf(it: Pickable): PcbItemKind {
  switch (it.kind) {
    case 'footprint':
      return 'footprint';
    case 'pad':
      return 'pad';
    case 'track':
    case 'arc':
      return 'track';
    case 'via':
      return 'via';
    case 'zone':
      return 'zone';
    case 'shape':
      return 'shape';
    case 'text':
    case 'field':
    case 'fptext':
      return 'text';
    case 'group':
      return groupLibId(it.node) ? 'group-linked' : 'group';
    case 'tuning':
      return 'tuning';
    default:
      return null;
  }
}

const attrFlag = (fp: SList, flag: string): boolean => (fp.child('attr')?.atoms() ?? []).map(String).includes(flag);

/**
 * KiCad 的右鍵：游標下的物件不在選取中就改選它，空白處清除選取；再依選取物件組合 KiCad 10 記錄的選單（kicad-ui 的
 * PCB_CONTEXT_MENUS）。Route Single Track 時是佈線工具的選單（openRouterMenu）；其他繪圖工具中與移動中不開（KiCad 這時是
 * 工具自己的選單，尚未記錄）。
 */
let ctxClearOnCancel = false;
function openContextMenu(e: MouseEvent, p: { x: number; y: number }): void {
  // Break Track 切在按右鍵的位置（吸附格點，rec-pcb65 brk、brkr）
  ctxPoint = snap(p);
  if (ctxMenu && routeTool() && !moving && !picking) return openRouterMenu(e);
  if (ctxMenu && tool === 'tune' && !moving && !picking) {
    // 調長工具（rec-pcb73 tctx：待命與拉蛇形中相同）
    const dyn: Record<string, DynamicItem> = {};
    ctxMenu.open(viewSubmenus(PCB_TUNER_MENU, dyn), e.clientX, e.clientY, dyn);
    return;
  }
  if (!ctxMenu || tool !== 'select' || moving || picking) return;
  ctxClearOnCancel = false;
  const tol = 4 / view.scale;
  // 游標在選取中的物件上：保留選取（剛按 L 鎖住的物件不受 Selection Filter 影響，rec-pcb27 locked 顯示 Unlock）
  const inSel = (it: Pickable): boolean => selected.includes(it) || selected.includes(promote(it)) || (!!it.fp && selected.some((s) => s.node === it.fp));
  if (!pickAt(picks, p, tol, inSel).length) {
    const hit = pickAt(picks, p, tol, accepts)[0];
    // 進入群組時在空白處按右鍵保留選取（rec-pcb30 ctx-grpleave：雙擊進入後在 (104, 92.5) 按右鍵仍是 2 objects selected）
    if (hit) setSelection([promote(hit)]);
    else if (selected.length && !enteredGroup) setSelection([]);
    // 選單取消（Esc）後選取才清掉，仍在群組裡（rec-pcb30 grpleave-esc1：No objects selected，群組框還在）
    else if (selected.length) ctxClearOnCancel = true;
  }
  ctxUnder = selectedUnder(p);
  const tops = selectionTops();
  let menu: MenuEntry[] = composePcbContextMenu(selected.map(contextKindOf));
  menu = lockingSubmenu(menu, tops.length > 0 && tops.every((it) => it.locked));
  if (enteredGroup) menu = withLeaveGroup(menu);
  const dyn: Record<string, DynamicItem> = {};
  dyn['Locking/Lock'] = { run: () => setLock(placementHost, 'lock') };
  dyn['Locking/Unlock'] = { run: () => setLock(placementHost, 'unlock') };
  const fps = tops.filter((it) => it.node.head === 'footprint').map((it) => it.node);
  for (const [label, flag] of [
    ['Exclude from Bill of Materials', 'exclude_from_bom'],
    ['Exclude from Position Files', 'exclude_from_pos_files'],
  ] as const) {
    const all = fps.length > 0 && fps.every((fp) => attrFlag(fp, flag));
    dyn[`Attributes/${label}`] = { checked: all, enabled: fps.length > 0, run: () => editNodes('Footprint Attributes', fps, () => fps.forEach((fp) => setFootprintAttr(fp, flag, !all))) };
  }
  menu = viewSubmenus(menu, dyn);
  ctxMenu.open(menu, e.clientX, e.clientY, dyn);
}

/**
 * Route Single Track 的右鍵選單（rec-pcb62 ctxr：佈線中；ctxi：工具待命）。Select Track/Via Width 子選單照專案的預定義
 * 尺寸列出「Track 0.2500 mm」「Via 0.8000 mm, hole 0.4000 mm」（第 0 筆是 netclass），勾選見 sizeChecks。
 */
function openRouterMenu(e: MouseEvent): void {
  if (!ctxMenu) return;
  // 佈線中有網路時多了 Clear Net Highlighting、Route From Other End、Attempt Finish（rec-pcb63 selm：從 S1 焊盤出發）
  let menu = router.routing ? (router.diffPair ? PCB_ROUTER_MENUS.diffPair : router.net ? PCB_ROUTER_MENUS.routingNet : PCB_ROUTER_MENUS.routing) : PCB_ROUTER_MENUS.idle;
  const dyn: Record<string, DynamicItem> = {};
  const SW = 'Select Track/Via Width';
  const tpl = (m: MenuEntry): m is Extract<MenuEntry, { type: 'item' }> => m.type === 'item';
  const f4 = (v: number): string => v.toFixed(4);
  menu = menu.map((m): MenuEntry => {
    if (m.type !== 'menu' || m.label !== SW) return m;
    const head = m.items.slice(0, m.items.findIndex((x) => x.type === 'separator'));
    const item = (label: string): MenuEntry => ({ type: 'item', label, key: '', checkable: true });
    const tracks = sizes.trackWidths.map((w, i) => item(i === 0 ? 'Track netclass width' : `Track ${f4(w)} mm`));
    const vias = sizes.vias.map((v, i) => item(i === 0 ? 'Via netclass values' : `Via ${f4(v.diameter)} mm, hole ${f4(v.drill)} mm`));
    return { ...m, items: [...head.filter(tpl), { type: 'separator' }, ...tracks, { type: 'separator' }, ...vias] };
  });
  const c = sizeChecks();
  // 上面三項是單選（ctxst：已經勾著時再選還是勾著）；Use Starting Track Width 就是工具列的自動線寬按鈕
  dyn[`${SW}/Use Starting Track Width`] = {
    checked: c.starting,
    run: () => {
      useCustomSize = false;
      setAutoTrackWidth(true);
    },
  };
  dyn[`${SW}/Use Net Class Values`] = { checked: c.netclass, run: () => useNetclassSizes() };
  dyn[`${SW}/Use Custom Values`] = { checked: c.custom, run: () => void openCustomSize() };
  sizes.trackWidths.forEach((w, i) => {
    dyn[`${SW}/${i === 0 ? 'Track netclass width' : `Track ${f4(w)} mm`}`] = {
      checked: c.track === i,
      run: () => {
        // 佈線中從選單選線寬：直接換（ctxw），之後的 W 也不再吃掉第一下（ctxww）
        widthKeySwallowed();
        selectTrackSize(i);
      },
    };
  });
  sizes.vias.forEach((v, i) => {
    dyn[`${SW}/${i === 0 ? 'Via netclass values' : `Via ${f4(v.diameter)} mm, hole ${f4(v.drill)} mm`}`] = { checked: c.via === i, run: () => selectViaSize(i) };
  });
  // 差分對尺寸（16-J，rec-pcb71 dctx：Use Net Class Values 勾著；預設清單是空的）
  const DW = 'Select Differential Pair Dimensions';
  dyn[`${DW}/Use Net Class Values`] = {
    checked: !useDpCustom,
    run: () => {
      useDpCustom = false;
      router.cornerChanged();
      routeChanged();
    },
  };
  dyn[`${DW}/Use Custom Values`] = { checked: useDpCustom, run: () => void openDiffPairSize() };
  // KiCad 的佈線選單不停用任何項目（ctxi：還沒開始時 Finish、Undo Last Segment 也能按，只是沒有作用）
  const always = ['Finish', 'Undo Last Segment', 'Switch Track Posture', 'Place Through Via', 'Place Blind/Buried Via', 'Place Microvia'];
  for (const k of ['Through', 'Blind/Buried', 'Micro']) always.push(`Select Layer and Place ${k} Via`);
  for (const p of always) {
    const id = PCB_CONTEXT_ACTIONS[p]!;
    dyn[p] = { run: () => void actionsRef?.run(id) };
  }
  menu = viewSubmenus(menu, dyn);
  ctxMenu.open(menu, e.clientX, e.clientY, dyn);
}

/** 右鍵選單共同的 Zoom、Grid 子選單：勾選目前的倍率與格點，Grid 的格點清單取自 Preferences › Grids。 */
function viewSubmenus(menu: MenuEntry[], dyn: Record<string, DynamicItem>): MenuEntry[] {
  // Zoom：勾選最接近目前倍率的一項
  const z = kicadZoom(view.scale);
  const nearest = ZOOM_STEPS.reduce((b, x) => (Math.abs(Math.log(x / z)) < Math.abs(Math.log(b / z)) ? x : b), ZOOM_STEPS[0]!);
  const at = mouseAt;
  for (const zs of ZOOM_STEPS) {
    dyn[`Zoom/Zoom: ${zs.toFixed(2)}`] = {
      checked: zs === nearest,
      run: () => {
        const { w, h: hh } = canvasSize();
        view = zoomAt(view, w, hh, at ?? { x: w / 2, y: hh / 2 }, scaleFromKicadZoom(zs) / view.scale);
        requestDraw();
      },
    };
  }
  // Grid 子選單的格點取自 Preferences › Grids（記錄的是預設的 22 個）
  const gridMenu = menu.find((m): m is Extract<MenuEntry, { type: 'menu' }> => m.type === 'menu' && m.label === 'Grid');
  if (gridMenu) {
    const isGrid = (m: MenuEntry): boolean => m.type === 'item' && / mm \([\d.]+ mils\)$/.test(m.label);
    const tpl = gridMenu.items.find(isGrid);
    if (tpl && tpl.type === 'item') {
      const at0 = gridMenu.items.findIndex(isGrid);
      const rest = gridMenu.items.filter((m) => !isGrid(m));
      const grids = gridList().map((mm): MenuEntry => ({ ...tpl, label: gridText(mm) }));
      menu = menu.map((m) => (m === gridMenu ? { ...gridMenu, items: [...rest.slice(0, at0), ...grids, ...rest.slice(at0)] } : m));
    }
  }
  for (const mm of gridList()) {
    dyn[`Grid/${gridText(mm)}`] = {
      checked: Math.abs(mm - gridStep) < 1e-9,
      run: () => setGrid(mm),
    };
  }
  return menu;
}

// ── 設計區塊（15-H3b） ──────────────────────────────────────────────────

let dbUi: DesignBlockUi | null = null;

/** Design Blocks 面板的預覽：區塊的板子縮放到整個畫布（四周留 10%，rec-pcb42 found：25 mm 寬的板框畫成 250 px），所有層都畫。 */
function drawBlockPreview(cv: HTMLCanvasElement, text: string | undefined): void {
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width));
  const hh = Math.max(1, Math.round(r.height));
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(hh * dpr);
  const c = cv.getContext('2d');
  if (!c) return;
  let d: BoardDoc | undefined;
  try {
    d = text ? BoardDoc.parse(text) : undefined;
  } catch {
    d = undefined;
  }
  if (!d) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = palette.background.hex;
    c.fillRect(0, 0, cv.width, cv.height);
    return;
  }
  const sc = buildBoardScene(d.shape(), {
    palette,
    activeLayer: 'F.Cu',
    root: d.root,
    ...boardMargins(d.root),
    textVars: boardTextVars(d.root),
    ratsnestNet: () => false,
    objects: { ratsnest: false, anchors: false },
    // KiCad 的區塊預覽焊盤上只有編號、沒有網路名稱（rec-pcb42 bprops、rec-pcb44 anchor-found）
    padNetNames: false,
  });
  const v = fitView(sc.bbox, w, hh);
  drawBoard(c, compileBoard(sc.prims, () => new Path2D()), v, w, hh, dpr, { background: palette.background.hex, grid: null, boardArea: null });
}

/**
 * 放置區塊的複本：uuid 換新、加進板子，選取後跟著游標移動（參考點見 blockAnchor），點左鍵放下；放下與加入是一步復原，
 * Esc 取消時複本拿掉（推定，同 Duplicate）。
 */
function placeBlockCopies(blockRoot: SList, ref: BlockRef, opts: PlaceOptions, done: (placed: boolean) => void): void {
  if (moving || picking || tool !== 'select') return done(false);
  const copies = blockCopies(blockRoot, { asGroup: opts.group, libId: `${ref.lib}:${ref.name}`, name: ref.name });
  const anchor = blockAnchor(copies.nodes);
  if (!copies.nodes.length || !anchor) return done(false);
  const cursor = hoverRaw ?? hover ?? { x: view.cx, y: view.cy };
  editor.history.begin('Place Design Block');
  for (const n of copies.nodes) editor.insert(n, doc.root, undefined, 'Place Design Block');
  docChanged();
  setSelection(copies.top.map((n) => pickOfNode(n)).filter((x): x is Pickable => !!x));
  startMove('key', cursor, { tx: true, anchor: { x: anchor.x / 1e6, y: anchor.y / 1e6 }, after: done });
  canvas.focus();
}

/** Save Selection as Design Block 之後：選取變成連結到區塊的群組（rec-pcb41 savesel），一步復原。 */
function linkSelectionToBlock(items: SList[], libId: string, name: string): void {
  const inside = enteredGroup;
  let group: SList | undefined;
  editor.history.transaction('Save Selection as Design Block', () => {
    if (items.length === 1 && items[0]!.head === 'group') {
      editor.edit('Save Selection as Design Block', [items[0]!], () => void linkSelectionGroup(items, libId, name));
      group = items[0];
      return;
    }
    const g = linkSelectionGroup(items, libId, name).group;
    const moved = new Set(items.map((n) => uuidOf(n) ?? ''));
    for (const pg of new Set(items.map((n) => gidx.parentOf.get(uuidOf(n) ?? '')).filter((x): x is SList => !!x))) {
      editor.edit('Save Selection as Design Block', [pg], () => setGroupMembers(pg, [...groupMembers(pg).filter((u) => !moved.has(u)), ...(pg === inside ? [uuidOf(g)!] : [])]));
    }
    editor.insert(g, doc.root, undefined, 'Save Selection as Design Block');
    group = g;
  });
  docChanged();
  const gp = group ? pickOfNode(group) : undefined;
  setSelection(gp ? [gp] : []);
}

/** Apply Design Block Layout（rec-pcb45）：每個群組套用連結的區塊，一步復原；套用後不選任何物件（apply1-done：No objects selected）。 */
function applyBlockLayouts(jobs: { group: SList; block: SList }[]): (string | undefined)[] {
  const name = 'Apply Design Block Layout';
  const res: (string | undefined)[] = [];
  editor.history.transaction(name, () => {
    for (const j of jobs) res.push(applyBlockLayout(doc.root, j.group, j.block, ectx, mcOps(name)));
  });
  docChanged();
  setSelection([]);
  return res;
}

/** 放置與排列的動作（15-H1）。 */
function implementPlacement(a: (id: string, run: () => void, enabled?: () => boolean) => void): void {
  const sel = (): boolean => selected.length > 0;
  const many = (n: number) => (): boolean => selectionTops().length >= n;
  a('pcbnew.InteractiveEdit.moveExact', () => void withDialog(() => moveExact(placementHost)), sel);
  a('pcbnew.PositionRelative.positionRelative', () => void withDialog(() => positionRelative(placementHost)), sel);
  a('pcbnew.Array.createArray', () => void withDialog(() => createArray(placementHost)), sel);
  const al = (id: string, k: Parameters<typeof align>[1]): void =>
    a(id, () => {
      // 選單：右鍵時游標下的物件；熱鍵：現在游標下的物件
      const under = ctxMenu?.isOpen ? ctxUnder : (ctxUnder ?? selectedUnder(hoverRaw));
      ctxUnder = undefined;
      align(placementHost, k, under);
    }, many(2));
  al('pcbnew.AlignAndDistribute.alignLeft', 'left');
  al('pcbnew.AlignAndDistribute.alignCenterX', 'centerX');
  al('pcbnew.AlignAndDistribute.alignRight', 'right');
  al('pcbnew.AlignAndDistribute.alignTop', 'top');
  al('pcbnew.AlignAndDistribute.alignCenterY', 'centerY');
  al('pcbnew.AlignAndDistribute.alignBottom', 'bottom');
  a('pcbnew.AlignAndDistribute.distributeHorizontallyCenters', () => distribute(placementHost, 'hCenters'), many(3));
  a('pcbnew.AlignAndDistribute.distributeHorizontallyGaps', () => distribute(placementHost, 'hGaps'), many(3));
  a('pcbnew.AlignAndDistribute.distributeVerticallyCenters', () => distribute(placementHost, 'vCenters'), many(3));
  a('pcbnew.AlignAndDistribute.distributeVerticallyGaps', () => distribute(placementHost, 'vGaps'), many(3));
  a('pcbnew.EditorControl.lock', () => setLock(placementHost, 'lock'), sel);
  a('pcbnew.EditorControl.unlock', () => setLock(placementHost, 'unlock'), sel);
  a('pcbnew.EditorControl.toggleLock', () => setLock(placementHost, 'toggle'), sel);
  a('common.Interactive.duplicate', () => duplicateSelection(), sel);
  a('pcbnew.InteractiveEdit.packAndMoveFootprints', () => packAndMove(), () => selectionTops().some((it) => it.node.head === 'footprint'));
  a('pcbnew.InteractiveEdit.swap', () => swap(placementHost), many(2));
  // Tools › Multi-Channel（15-H3）
  a('pcbnew.Multichannel.generatePlacementRuleAreas', () => void withDialog(generatePlacementAreas));
  a('pcbnew.Multichannel.repeatLayout', () => void withDialog(repeatMultichannelLayout));
}

/**
 * 群組的動作（15-H2）。可用的條件照 KiCad 的右鍵選單（rec-pcb28 ctx-group：選群組時只有 Ungroup Items 可用；rec-pcb29 ctx-grpadd：
 * 群組＋其他物件時 Group Items、Ungroup Items、Add Items 可用；ctx-grpin：進入群組後選成員時 Remove Items 可用）。
 */
function implementGroups(a: (id: string, run: () => void, enabled?: () => boolean) => void): void {
  const groupsIn = (): Pickable[] => selectionTops().filter((it) => it.kind === 'group');
  a('common.Interactive.group', () => groupSelection(), () => selectionTops().length >= 2);
  a('common.Interactive.ungroup', () => ungroupSelection(), () => groupsIn().length > 0);
  a('common.Interactive.addToGroup', () => addToGroup(), () => groupsIn().length === 1 && selected.length >= 2);
  a('common.Interactive.removeFromGroup', () => removeFromEntered(), () => {
    const g = enteredGroup;
    return !!g && selectionTops().some((it) => groupMembers(g).includes(uuidOf(it.node) ?? ''));
  });
  a('common.Interactive.groupEnter', () => {
    const g = groupsIn()[0];
    if (g) enterGroup(g.node);
  }, () => soleGroup());
  a('common.Interactive.groupLeave', () => leaveGroup(), () => !!enteredGroup);
}

async function main(): Promise<void> {
  const settings = await openUserSettings(webos);
  const stores = (prefStores = pcbPrefsStores(settings));
  stores.grids.current = () => gridStep;
  prefs = readPcbPrefs(stores);
  // PCB 的色彩主題（Preferences › PCB Editor › Colors；沒選過時沿用原理圖編輯器的主題）
  themeBoard = (pcbTheme(stores.colors.get()).board ?? KICAD_DEFAULT_THEME.board) as Record<string, unknown>;
  palette = pcbPalette(themeBoard);
  const actions = new ActionManager({
    hotkeys: KICAD10_HOTKEYS,
    scopes: PCBNEW_SCOPES,
    include: pcbnewIncludes,
    settings,
    blocked: () => dialogOpen,
    onUnsupported: (id) => setStatus(`${id}：尚未支援`),
  });
  actionsRef = actions;
  const menubar = new MenuBar(PCBNEW_MENUS, actions, PCBNEW_MENU_ACTIONS);
  layerRows = pcbLayerRows(board);
  appearancePanel = buildAppearance();
  const selFilter = new SelectionFilter({ layout: FP_FILTER_LAYOUT, storageKey: 'webos.pcb-editor.selfilter' });
  selFilterRef = selFilter;
  propGrid.show('No objects selected', []);
  const dock = new Dock(
    'pcb-editor.dock',
    [
      { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left', visible: true },
      { id: 'appearance', title: 'Appearance', el: appearancePanel.el, side: 'right', visible: true },
      { id: 'selection-filter', title: 'Selection Filter', el: selFilter.el, side: 'right', visible: true, fixed: true },
    ],
    // KiCad 10.0.8（1400×900）：左側 Properties 300 px、右側 Appearance 239 px
    { width: { left: 300, right: 239 } },
  );

  const a = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void actions.implement(id, { run, enabled, checked });
  const toggle = (id: string, get: () => boolean, set: (v: boolean) => void, after = rebuildScene): void => a(id, () => (set(!get()), after(), actions.notify()), undefined, get);
  a('common.Control.new', () => setBoard(BoardDoc.create({ copperLayers: 2 }), '', undefined));
  a('common.Control.open', () => void openBoardDialog());
  a('common.Control.save', () => void saveBoard(false));
  a('common.Control.saveAs', () => void saveBoard(true));
  a('common.Control.quit', () => void webos.close());
  a('pcbnew.EditorControl.boardSetup', () => void openBoardSetup());
  const zoomBy = (f: number, at?: { x: number; y: number }): void => {
    const { w, h: hh } = canvasSize();
    view = zoomAt(view, w, hh, at ?? { x: w / 2, y: hh / 2 }, f);
    requestDraw();
  };
  a('common.Control.zoomInCenter', () => zoomBy(1.3));
  a('common.Control.zoomOutCenter', () => zoomBy(1 / 1.3));
  a('common.Control.zoomIn', () => zoomBy(1.3, mouseAt ?? undefined));
  a('common.Control.zoomOut', () => zoomBy(1 / 1.3, mouseAt ?? undefined));
  a('common.Control.zoomCenter', () => {
    if (hover) view = { ...view, cx: hover.x, cy: hover.y };
    requestDraw();
  });
  a('common.Control.zoomFitScreen', () => {
    fitted = false;
    requestDraw();
  });
  a('common.Control.zoomFitObjects', () => {
    const { w, h: hh } = canvasSize();
    view = fitView(scene.bbox, w, hh, FIT_MARGIN);
    requestDraw();
  });
  a('common.Control.zoomRedraw', () => {
    rebuildScene();
  });
  a('common.Control.showProperties', () => dock.toggle('properties'), undefined, () => dock.isVisible('properties'));
  a('pcbnew.Control.showLayersManager', () => dock.toggle('appearance'), undefined, () => dock.isVisible('appearance'));
  // Net Inspector 停在畫布下方（KiCad 的位置，rec-pcb25 open），不在左右的 Dock
  a('pcbnew.Control.showNetInspector', () => (netPane.show(!netPane.visible), actions.notify()), undefined, () => netPane.visible);
  // ` 高亮游標下物件的網路（同一個網路再按一次清除）；~ 清除
  a('pcbnew.EditorControl.highlightNet', () => {
    const hit = hover ? pickAt(picks, hover, 4 / view.scale, accepts)[0] : undefined;
    const raw = hit ? netOfNode(hit.node) : null;
    setNetHighlight(raw !== null && raw !== netHi ? raw : null);
  });
  a('pcbnew.EditorControl.clearHighlight', () => setNetHighlight(null), () => netHi !== null);
  a('common.Control.show3DViewer', () => void open3DViewer());
  toggle('common.Control.highContrastMode', () => display.highContrast, (v) => (display.highContrast = v), requestDraw);
  a('pcbnew.Control.layerAlphaDec', () => ((layerAlpha = Math.max(0.2, layerAlpha - 0.1)), requestDraw()));
  a('pcbnew.Control.layerAlphaInc', () => ((layerAlpha = Math.min(1, layerAlpha + 0.1)), requestDraw()));
  toggle('pcbnew.Control.flipBoard', () => model.flip, (v) => (model.flip = v), () => (appearancePanel?.refresh(), requestDraw()));
  // 左側工具列
  toggle('common.Control.toggleGrid', () => display.grid, (v) => (display.grid = v), requestDraw);
  const setUnits = (u: Units) => () => ((units = u), (statusUnits.textContent = unitLabel()), syncStatus(), actions.notify());
  a('common.Control.metricUnits', setUnits('mm'), undefined, () => units === 'mm');
  a('common.Control.imperialUnits', setUnits('in'), undefined, () => units === 'in');
  a('common.Control.mils', setUnits('mils'), undefined, () => units === 'mils');
  toggle('pcbnew.Control.showRatsnest', () => display.ratsnest, (v) => (display.ratsnest = v));
  a('pcbnew.Control.zoneDisplayEnable', () => ((display.zoneFill = true), rebuildScene(), actions.notify()), undefined, () => display.zoneFill);
  a('pcbnew.Control.zoneDisplayDisable', () => ((display.zoneFill = false), rebuildScene(), actions.notify()), undefined, () => !display.zoneFill);
  // 作用層
  a('pcbnew.Control.layerTop', () => setActiveLayer(board.copperLayers[0]!));
  a('pcbnew.Control.layerBottom', () => setActiveLayer(board.copperLayers[board.copperLayers.length - 1]!));
  a('pcbnew.Control.layerNext', () => stepLayer(1));
  a('pcbnew.Control.layerPrev', () => stepLayer(-1));
  // V：佈線中是 Place Through Via（KiCad 的佈線工具先處理自己的鍵；兩個動作都綁 V，Toggle Layer 在熱鍵表裡排前面）
  // 待命時在層對的兩層之間切換（推定：沒有錄到設了層對之後的 V）
  a('pcbnew.Control.layerToggle', () => {
    if (routeTool() && router.routing) return router.toggleVia();
    const [top, bottom] = currentLayerPair();
    setActiveLayer(model.active === top ? bottom : top);
  });
  for (let i = 1; i <= 30; i++) a(`pcbnew.Control.layerInner${i}`, () => setActiveLayer(`In${i}.Cu`), () => board.copperLayers.includes(`In${i}.Cu`));
  a('common.Control.gridNext', () => stepGrid(1));
  a('common.Control.gridPrev', () => stepGrid(-1));
  a('common.Control.gridFast1', () => fastGrid(1));
  a('common.Control.gridFast2', () => fastGrid(2));
  a('common.Control.gridFastCycle', () => fastGrid(activeFast === 1 ? 2 : 1));
  a('common.Control.toggleGridOverrides', () => (gridOverridesOn = !gridOverridesOn), undefined, () => gridOverridesOn);
  // 左側工具列的 Crosshair modes：與 Display Options › Cursor 是同一個設定
  for (const [id, mode] of [
    ['common.Control.cursorSmallCrosshairs', 'small'],
    ['common.Control.cursorFullCrosshairs', 'full'],
    ['common.Control.cursor45Crosshairs', '45'],
  ] as const) {
    a(
      id,
      () => {
        if (prefStores) setDisplayPref(prefStores, 'cursor', mode);
        prefs = { ...prefs, cursor: mode };
        drawCursor();
      },
      undefined,
      () => prefs.cursor === mode,
    );
  }
  // 手動佈線（15-I，D15-33）：熱鍵 X 從游標處立刻開始（rec-pcb52 每個實驗都是移到焊盤上按 X），工具列與選單等第一次點擊；
  // 狀態列顯示工具名稱（KiCad 的 Route Single Track／Place Vias）
  a('pcbnew.InteractiveRouter.SingleTrack', () => {
    if (tool !== 'track') {
      endTools();
      setSelection([]);
      tool = 'track';
    }
    setStatus('Route Single Track');
    if (actions.via === 'key' && hover && cursorInside && !router.routing) router.begin(hover);
    requestDraw();
    // Route Selected 等佈的時候工具列的 Route Single Track 沒有按下（rec-pcb64 rsfp-0；Ctrl+E 之後是按下的，ctrle-0）
  }, undefined, () => tool === 'track' && !routeQueue?.selected);
  a('pcbnew.InteractiveRouter.SwitchPosture', () => router.togglePosture(), () => routeTool() && router.routing);
  // 從選取開始佈線、從另一端、嘗試完成（16-F，rec-pcb64）
  a('pcbnew.InteractiveRouter.RouteSelected', () => startRouteSelected(false, false), () => selected.length > 0 && !router.routing);
  a('pcbnew.InteractiveRouter.RouteSelectedFromEnd', () => startRouteSelected(true, false), () => selected.length > 0 && !router.routing);
  a('pcbnew.InteractiveRouter.Autoroute', () => startRouteSelected(false, true), () => selected.length > 0 && !router.routing);
  a('pcbnew.InteractiveRouter.ContinueFromEnd', () => {
    router.continueFromEnd();
    routeQueue ??= { pads: [], fromEnd: false, auto: false, selected: false };
  }, () => routeTool() && router.routing);
  a('pcbnew.InteractiveRouter.AttemptFinish', () => void router.attemptFinish(), () => routeTool() && router.routing);
  a('pcbnew.InteractiveRouter.PlaceVia', () => router.toggleVia(), () => routeTool() && router.routing);
  // 選取連線、取消佈線、刪除整條、切斷走線（16-G，rec-pcb65）。Back 在佈線中是 Undo Last Segment、畫多邊形時是
  // Delete Last Point（同一個鍵，誰可以執行就給誰）
  a('pcbnew.InteractiveSelection.SelectConnection', () => selectConnection(), hasCopperSel);
  a('pcbnew.InteractiveSelection.unrouteSegment', () => deleteCopper('Unroute Segment', selectedCopper(board, selected)), () => tool === 'select' && !moving && selected.some((it) => it.kind === 'track' || it.kind === 'arc' || it.kind === 'via'));
  a('pcbnew.InteractiveSelection.unrouteSelected', () => deleteCopper('Unroute Selected', unrouteSelection(board, selected)), hasCopperSel);
  a('pcbnew.InteractiveEdit.deleteFull', () => deleteCopper('Delete Full Track', fullTrackSelection(board, selected)), hasCopperSel);
  a('pcbnew.GlobalEdit.cleanupTracksAndVias', () => void openCleanupTracks(), () => tool === 'select' && !moving);
  a('pcbnew.InteractiveRouter.BreakTrack', () => breakTrackAt(ctxPoint ?? (hover ? snap(hover) : null)), () => tool === 'select' || (routeTool() && !router.routing));
  // 拖曳（16-H，rec-pcb67／68）：熱鍵在游標處；從右鍵選單（游標在選單上、不在畫布裡）是按右鍵的地方
  const dragAt = (): { x: number; y: number } | null => (cursorInside && hoverRaw ? hoverRaw : ctxPoint);
  const canDrag = (): boolean => (tool === 'select' || routeTool()) && !moving && !trackDrag && !router.routing;
  a('pcbnew.InteractiveRouter.Drag45Degree', () => void startTrackDrag('45', dragAt(), false), canDrag);
  a('pcbnew.InteractiveRouter.DragFreeAngle', () => void startTrackDrag('free', dragAt(), false), canDrag);
  // 盲埋孔與微孔（16-E，rec-pcb63）：往層對的另一層；選層打孔（<、Alt+<、右鍵）開 Select Layer。待命時按 < 沒有作用（seli）
  a('pcbnew.InteractiveRouter.PlaceBlindVia', () => router.toggleVia('blind'), () => routeTool() && router.routing);
  a('pcbnew.InteractiveRouter.PlaceMicroVia', () => router.toggleVia('micro'), () => routeTool() && router.routing);
  a('pcbnew.InteractiveRouter.SelLayerAndPlaceVia', () => void selectLayerAndPlaceVia('through'), () => routeTool() && router.routing);
  a('pcbnew.InteractiveRouter.SelLayerAndPlaceBlindVia', () => void selectLayerAndPlaceVia('blind'), () => routeTool() && router.routing);
  a('pcbnew.InteractiveRouter.SelLayerAndPlaceMicroVia', () => void selectLayerAndPlaceVia('micro'), () => routeTool() && router.routing);
  a('pcbnew.InteractiveRouter.SelectLayerPair', () => void openLayerPairDialog());
  a('pcbnew.Control.layerPairPresetCycle', () => cycleLayerPair());
  a('pcbnew.InteractiveRouter.UndoLastSegment', () => router.undoLast(), () => routeTool() && router.routing);
  // 轉角模式（16-C，rec-pcb61）：只在佈線工具裡有作用（pre：選取工具時按 Ctrl+Alt+W 沒有改），離開工具後保留（keep），
  // Ctrl+/ 依 45 → 弧 45 → 90 → 弧 90 切換（cyc）
  const setCorner = (m: TrackCornerMode): void => {
    routerSettings = { ...routerSettings, corner: m };
    saveRouterSettings(routerSettings);
    router.cornerChanged();
  };
  for (const [id, m] of [
    ['pcbnew.InteractiveRouter.SwitchRounding45', 'mitred45'],
    ['pcbnew.InteractiveRouter.SwitchRounding90', 'mitred90'],
    ['pcbnew.InteractiveRouter.SwitchRoundingArc45', 'rounded45'],
    ['pcbnew.InteractiveRouter.SwitchRoundingArc90', 'rounded90'],
  ] as const)
    a(id, () => setCorner(m), () => routeTool(), () => routerSettings.corner === m);
  a('pcbnew.InteractiveRouter.SwitchRoundingToNext', () => setCorner(nextCornerMode(routerSettings.corner)), () => routeTool());
  // 預定義線寬／過孔尺寸（W／Shift+W、'／\，rec-pcb54 tw、vw，rec-pcb62）：Track／Via 下拉換到下一個或上一個，0 是
  // 「use netclass」，到頭繞回（wcyc、wback、vcyc）。佈線中換了，線頭的寬度跟著變（widthOf 每次重讀），已固定的段不變（wroute）。
  const stepTrack = (d: number): void => {
    const n = sizes.trackWidths.length;
    if (n < 1) return;
    if (widthKeySwallowed()) return sizesChanged();
    selectTrackSize((((trackIdx + d) % n) + n) % n);
  };
  const stepVia = (d: number): void => {
    const n = sizes.vias.length;
    if (n >= 1) selectViaSize((((viaIdx + d) % n) + n) % n);
  };
  a('pcbnew.EditorControl.trackWidthInc', () => stepTrack(1));
  a('pcbnew.EditorControl.trackWidthDec', () => stepTrack(-1));
  a('pcbnew.EditorControl.viaSizeInc', () => stepVia(1));
  a('pcbnew.EditorControl.viaSizeDec', () => stepVia(-1));
  a('pcbnew.InteractiveRouter.SettingsDialog', () => void openRouterSettings());
  a('pcbnew.InteractiveRouter.CustomTrackViaSize', () => void openCustomSize(), () => routeTool());
  a('pcbnew.EditorControl.autoTrackWidth', () => setAutoTrackWidth(!autoTrackWidth), undefined, () => autoTrackWidth);
  // 差分對（16-J，rec-pcb71／72）：熱鍵 6 從游標下的焊盤開始（要有成對的網路與同一層的對方焊盤），工具列與選單等第一次點擊
  a('pcbnew.InteractiveRouter.DiffPair', () => {
    if (tool !== 'diffpair') {
      endTools();
      setSelection([]);
      tool = 'diffpair';
    }
    setStatus('Route Differential Pair');
    if (actions.via === 'key' && hover && cursorInside && !router.routing) router.beginDiffPair(hover);
    requestDraw();
  }, undefined, () => tool === 'diffpair');
  // 調長（16-K，rec-pcb73／74／75）：熱鍵 7；1～4 改 spacing、振幅；Ctrl+L 屬性對話框
  // 差分對長度（8）與偏移（9），16-L（rec-pcb76／77）
  const startTune = (mode: TuneMode): void => {
    if (tool !== 'tune' || tuneMode !== mode) {
      endTools();
      setSelection([]);
      tool = 'tune';
      tuneMode = mode;
    }
    setStatus(TUNE_TITLE[mode]);
    if (hoverRaw && cursorInside) tuner.move(hoverRaw);
    requestDraw();
  };
  a('pcbnew.LengthTuner.TuneSingleTrack', () => startTune('single'), undefined, () => tool === 'tune' && tuneMode === 'single');
  a('pcbnew.LengthTuner.TuneDiffPair', () => startTune('diff_pair'), undefined, () => tool === 'tune' && tuneMode === 'diff_pair');
  a('pcbnew.LengthTuner.TuneDiffPairSkew', () => startTune('diff_pair_skew'), undefined, () => tool === 'tune' && tuneMode === 'diff_pair_skew');
  const tuneStep = (what: 'spacing' | 'amp', dir: 1 | -1): void => {
    tuneSettingsCur[tuneMode] = stepTune(tuneSettings(), what, dir);
    tuner.refresh();
  };
  a('pcbnew.lengthTuner.SpacingIncrease', () => tuneStep('spacing', 1), () => tool === 'tune');
  a('pcbnew.lengthTuner.SpacingDecrease', () => tuneStep('spacing', -1), () => tool === 'tune');
  a('pcbnew.lengthTuner.AmplIncrease', () => tuneStep('amp', 1), () => tool === 'tune');
  a('pcbnew.lengthTuner.AmplDecrease', () => tuneStep('amp', -1), () => tool === 'tune');
  a('pcbnew.LengthTuner.Settings', () => void openTuneSettings(), () => tool === 'tune');
  // Edit › Update All Tuning Patterns（rec-pcb75 upd）：每個圖樣照 base line 與 target_length 重做
  a('pcbnew.Generator.regenerateAllTuning', () => updateAllTuning());
  a('pcbnew.InteractiveDrawing.via', () => {
    if (tool !== 'via') {
      endTools();
      setSelection([]);
      tool = 'via';
    }
    setStatus('Place Vias');
    requestDraw();
  }, undefined, () => tool === 'via');
  a('common.Interactive.selectSetRect', () => endTools(), undefined, () => tool === 'select');
  drcDialog = new DrcDialog(drcHost(actions));
  // Inspect › Design Rules Checker：開 DRC 對話框（KiCad 不會自動執行，按 Run DRC 才跑）
  a('pcbnew.DRCTool.runDRC', () => drcDialog!.open());
  // Inspect › Previous／Next Marker：KiCad 會把 DRC 對話框叫出來並選到那一筆（rec-pcb15 excl-next）
  a('common.Checker.nextMarker', () => (drcDialog!.open(), drcDialog!.step(1)));
  a('common.Checker.prevMarker', () => (drcDialog!.open(), drcDialog!.step(-1)));
  a('common.Checker.excludeMarker', () => {
    const v = drcDialog!.selected;
    if (v && !v.excluded) drcExclude(v, '');
  }, () => !!drcResults);
  // Fill All Zones（B）：依 KiCad 10.0.8 的規則重新填充（15-E），寫進文件的 filled_polygon，可復原
  a('pcbnew.ZoneFiller.zoneFillAll', () => {
    if (filling || moving) return;
    const target = doc;
    filling = true;
    setStatus('Fill All Zones：填充中…');
    void fillZones(target.root, zoneFillProject(project))
      .then((fills) => {
        if (target !== doc) return;
        if (!fills.length) return void setStatus('');
        editor.edit('Fill All Zones', fills.map((f) => f.zone), () => applyZoneFills(fills));
        docChanged();
        const polys = fills.reduce((n, f) => n + f.layers.reduce((m, l) => m + l.polys.length, 0), 0);
        setStatus(`已填充 ${fills.length} 個覆銅區（${polys} 塊）`);
      })
      .catch((err: unknown) => setStatus(`Fill All Zones 失敗：${err instanceof Error ? err.message : String(err)}`, true))
      .finally(() => {
        filling = false;
      });
  });
  // Unfill All Zones（Ctrl+B）：拿掉所有填充（filled_polygon 與 fill 的 yes）
  a('pcbnew.ZoneFiller.zoneUnfillAll', () => {
    if (filling || moving) return;
    const zs = zoneNodes(doc.root).filter((z) => z.child('filled_polygon') || z.child('fill')?.items.some((x, k) => k > 0 && atomText(x as never) === 'yes'));
    if (!zs.length) return;
    editor.edit('Unfill All Zones', zs, () => zs.forEach(unfillZone));
    docChanged();
    setStatus('');
  });
  // Edit › Edit Teardrops…（15-G2）：Set Teardrops 對話框
  a('pcbnew.GlobalEdit.editTeardrops', () => void openTeardrops());
  a('common.Interactive.cancel', () => {
    // 畫到一半：Esc 先取消這一筆，再按一次才結束工具（rec-pcb9 每個實驗都是 Esc Esc）
    if (picking) {
      const pk = picking;
      picking = null;
      pk.resolve(null);
    } else if (trackDrag) finishTrackDrag(false);
    else if (moving) finishMove(false);
    else if (dragBox) dragBox = null;
    else if (tool === 'draw') {
      if (!drawTool.cancel()) endTools();
    } else if (tool === 'dim') {
      if (!dimTool.cancel()) endTools();
    } else if (routeTool() && router.routing && routeQueue) {
      // Route Selected 等佈到一半：Esc 一次就結束，回到選取工具（rec-pcb64 rsfp）
      routeQueue = null;
      endTools();
    } else if (routeTool() && router.routing) {
      // 佈線中：丟掉沒固定的部分，還在工具裡（rec-pcb52 x5-esc1）；再按一次才離開
      router.cancel();
      setStatus('Route Single Track');
      requestDraw();
      actions.notify();
      return;
    } else if (tool === 'tune' && tuner.cancel()) {
      // 拉蛇形中：取消這一次，還在工具裡；待命時再按才離開（rec-pcb74 每個實驗都是 Esc Esc）
      setStatus(TUNE_TITLE[tuneMode]);
      requestDraw();
      actions.notify();
      return;
    } else if (tool === 'zone' && (pendingZone || drawTool.drawing)) {
      drawTool.stop();
      pendingZone = null;
    } else if (tool === 'text' && placingText) {
      placingText = null;
      updatePreview();
    } else if (tool === 'tbox' && tboxStart) {
      tboxStart = null;
      updatePreview();
    } else if (tool === 'table' && tableStart) {
      tableStart = null;
      updatePreview();
    } else if (tool === 'select') {
      // 進入群組時：第一次 Esc 清除選取，沒有選取時再按才離開群組（rec-pcb30 grpleave-esc1、grpleave-sel）
      if (!selected.length && enteredGroup) leaveGroup();
      else setSelection([]);
      // Editing Options › <ESC> clears net highlighting（預設開）
      if (prefs.escClearsHighlight && netHi !== null) setNetHighlight(null);
    } else endTools();
    setStatus('');
    requestDraw();
    actions.notify();
  });
  // 繪圖工具（15-D）：工具列與選單等第一次點擊；熱鍵從游標位置開始。熱鍵撞鍵時 common 的動作勝出
  // （與封裝編輯器 D14-3 相同的 KiCad 工具框架：Ctrl+Shift+A 是 Unselect All、Ctrl+Shift+C 是 Copy as Text；板上未另外實測）
  const shapeTool = (id: string, t: ShapeTool, onKey?: () => void): void =>
    a(
      id,
      () => {
        if (actions.via === 'key' && onKey) return onKey();
        startShape(t, actions.via === 'key');
      },
      undefined,
      () => tool === 'draw' && drawTool.active === t,
    );
  shapeTool('pcbnew.InteractiveDrawing.line', 'line');
  shapeTool('pcbnew.InteractiveDrawing.arc', 'arc', () => setSelection([]));
  shapeTool('pcbnew.InteractiveDrawing.rectangle', 'rect');
  shapeTool('pcbnew.InteractiveDrawing.circle', 'circle', () => undefined);
  shapeTool('pcbnew.InteractiveDrawing.graphicPolygon', 'poly');
  shapeTool('pcbnew.InteractiveDrawing.bezier', 'bezier');
  a('pcbnew.InteractiveDrawing.text', () => {
    endTools();
    setSelection([]);
    tool = 'text';
    actions.notify();
    void openNewText(hover ?? { x: view.cx, y: view.cy });
  }, undefined, () => tool === 'text');
  a('pcbnew.InteractiveDrawing.textbox', () => {
    endTools();
    setSelection([]);
    tool = 'tbox';
    actions.notify();
  }, undefined, () => tool === 'tbox');
  const zoneTool = (id: string, k: ZoneKind): void =>
    a(id, () => {
      endTools();
      setSelection([]);
      tool = 'zone';
      zoneKind = k;
      actions.notify();
      if (actions.via === 'key' && hover) void startZone(hover);
    }, undefined, () => tool === 'zone' && zoneKind === k);
  const dimAction = (id: string, t: DimType): void =>
    a(id, () => {
      endTools();
      setSelection([]);
      tool = 'dim';
      dimTool.start(t);
      actions.notify();
    }, undefined, () => tool === 'dim' && dimTool.active === t);
  dimAction('pcbnew.InteractiveDrawing.alignedDimension', 'aligned');
  dimAction('pcbnew.InteractiveDrawing.orthogonalDimension', 'orthogonal');
  dimAction('pcbnew.InteractiveDrawing.centerDimension', 'center');
  dimAction('pcbnew.InteractiveDrawing.radialDimension', 'radial');
  dimAction('pcbnew.InteractiveDrawing.leader', 'leader');
  a('pcbnew.InteractiveDrawing.barcode', () => {
    endTools();
    setSelection([]);
    tool = 'barcode';
    actions.notify();
  }, undefined, () => tool === 'barcode');
  a('pcbnew.InteractiveDrawing.drawTable', () => {
    endTools();
    setSelection([]);
    tool = 'table';
    actions.notify();
  }, undefined, () => tool === 'table');
  a('pcbnew.InteractiveDrawing.placePoint', () => {
    endTools();
    setSelection([]);
    tool = 'point';
    actions.notify();
  }, undefined, () => tool === 'point');
  zoneTool('pcbnew.InteractiveDrawing.zone', 'copper');
  zoneTool('pcbnew.InteractiveDrawing.ruleArea', 'rule');
  const outlining = (): boolean => (tool === 'draw' || tool === 'zone') && drawTool.active === 'poly';
  a('pcbnew.InteractiveDrawing.closeOutline', () => drawTool.finish(), outlining);
  // Finish（End）：畫多邊形時閉合；佈線中固定到游標後結束這一條（16-D，佈線的右鍵選單也有）
  a('common.Interactive.finish', () => (routeTool() && router.routing ? router.finishHere() : drawTool.finish()), () => outlining() || (routeTool() && router.routing));
  a('pcbnew.InteractiveDrawing.deleteLastPoint', () => drawTool.backspace(), outlining);
  const mode = (id: string, m: LineMode): void => a(id, () => ((lineMode = m), updatePreview(), actions.notify()), undefined, () => lineMode === m);
  mode('pcbnew.EditorControl.lineModeFree', 'free');
  mode('pcbnew.EditorControl.lineModeOrthonal', '90');
  mode('pcbnew.EditorControl.lineMode45', '45');
  a('pcbnew.EditorControl.lineModeNext', () => {
    lineMode = lineMode === 'free' ? '90' : lineMode === '90' ? '45' : 'free';
    updatePreview();
    actions.notify();
  });
  // 編輯（15-C）
  const hasSel = (): boolean => selected.length > 0;
  a('common.Interactive.undo', () => {
    if (moving) finishMove(false);
    if (router.routing) {
      router.stop();
      routeChanged();
    }
    if (editor.undo()) docChanged();
  }, () => editor.history.canUndo);
  a('common.Interactive.redo', () => {
    if (moving) finishMove(false);
    if (editor.redo()) docChanged();
  }, () => editor.history.canRedo);
  a('common.Interactive.selectAll', () => setSelection([...new Set(picks.items.filter((it) => !it.fp && accepts(it)).map(promote))]));
  a('common.Interactive.unselectAll', () => setSelection([]), hasSel);
  a('common.Interactive.delete', () => deleteSelection(), hasSel);
  // Editing Options › Step for rotate commands（預設 90°）
  a('pcbnew.InteractiveEdit.rotateCcw', () => rotateSelection(prefs.rotateStep), hasSel);
  a('pcbnew.InteractiveEdit.rotateCw', () => rotateSelection(-prefs.rotateStep), hasSel);
  a('pcbnew.InteractiveEdit.flip', () => flipSelection(), hasSel);
  a('pcbnew.InteractiveMove.move', () => {
    if (moving || !hover) return;
    // 選了焊盤按 M：改成選它的封裝、移動整個封裝，參考點是焊盤中心（rec-pcb33 padm：Properties 變成 Footprint，
    // 游標從 (99, 108) 的焊盤移到 (101, 110) 時 P2 從 (99, 107) 到 (101, 109)）
    const pad = selected.find((it) => it.kind === 'pad' && it.fp);
    if (pad) {
      const next = selected.map((it) => (it.kind === 'pad' && it.fp ? (picks.byNode.get(it.fp) ?? it) : it)).map(promote);
      setSelection([...new Set(next)]);
      const c = childPosition(pad.fp!, pad.node);
      if (c) return startMove('key', hoverRaw ?? hover, { anchor: { x: c.x / 1e6, y: c.y / 1e6 } });
    }
    startMove('key', hoverRaw ?? hover);
  }, hasSel);
  implementPlacement(a);
  implementGroups(a);
  dbUi = new DesignBlockUi({
    fs: webos.fs,
    settings,
    actions,
    root: () => doc.root,
    nets: () => netsAtLoad,
    boardName: () => (filePath ? baseName(filePath).replace(/\.kicad_pcb$/, '') : 'untitled'),
    projectDir: () => (filePath ? parentOf(filePath) : null),
    selectionNodes: () => selectionTops().map((it) => it.node),
    soleGroup: () => (soleGroup() ? selected[0]!.node : undefined),
    modal: (fn) => modalRun(fn),
    setStatus,
    preview: drawBlockPreview,
    place: placeBlockCopies,
    linkSelection: linkSelectionToBlock,
    applyLayouts: applyBlockLayouts,
    layoutChanged: () => requestDraw(),
  });
  dbUi.implement(a);
  a('pcbnew.InteractiveEdit.properties', () => {
    if (selected.length === 1) void openItemDialog(selected[0]!).then((done) => !done && !dock.isVisible('properties') && dock.toggle('properties'));
    else if (!dock.isVisible('properties')) dock.toggle('properties');
  }, hasSel);

  // Preferences（Ctrl+,）的 PCB Editor 頁：Colors 的色票用板上的層名稱、預覽是 WebOS 自己的示範板
  const layerName = (id: string): string | undefined => layerRows.find((r) => r.id === id)?.name;
  implementHotkeyDialogs(actions, {
    editor: 'PCB Editor',
    settings,
    menus: PCBNEW_MENUS,
    menuActions: PCBNEW_MENU_ACTIONS,
    notify: (t) => setStatus(t),
    pages: pcbEditorPages(stores, { items: () => boardColorItems(layerName), preview: boardColorPreview }),
    onClose: () => {
      applyPcbPrefs();
      canvas.focus();
    },
  });
  actions.attach(window);
  ctxMenu = new ContextMenu(actions, PCB_CONTEXT_ACTIONS);
  ctxMenu.onClose((chosen) => {
    if (ctxClearOnCancel && !chosen) setSelection([]);
    ctxClearOnCancel = false;
    if (!document.querySelector('dialog:modal')) canvas.focus();
    requestDraw();
  });

  fillCombos();
  // Preferences › Toolbars：勾選 Customize toolbars 時用自訂的內容
  const layerWrap = h('span', { class: 'pcb-layer-wrap' }, layerChip, layerSel);
  const overrideWrap = h('label', { class: 'pcb-override-wrap' }, overrideLocks, 'Override locks');
  const controls = {
    'control.PCBCurrentVariant': () => variantSel,
    'control.IPCPlugin': () => null,
    'control.PCBTrackWidth': () => trackSel,
    'control.PCBViaDia': () => viaSel,
    'control.LayerSelector': () => layerWrap,
    'control.GridSelector': () => gridSel,
    'control.ZoomSelector': () => zoomSel,
    'control.OverrideLocks': () => overrideWrap,
  };
  const tb = (name: 'Top main' | 'Top auxiliary' | 'Left' | 'Right', dir: 'horizontal' | 'vertical'): Toolbar => new Toolbar(effectiveToolbar(stores.toolbars.get(), name, PCB_TOOLBAR_DEFAULTS), actions, dir, controls);
  let tbTop = tb('Top main', 'horizontal');
  let tbAux = tb('Top auxiliary', 'horizontal');
  let tbLeft = tb('Left', 'vertical');
  let tbRight = tb('Right', 'vertical');
  applyToolbars = () => {
    const next = [tb('Top main', 'horizontal'), tb('Top auxiliary', 'horizontal'), tb('Left', 'vertical'), tb('Right', 'vertical')] as const;
    [tbTop, tbAux, tbLeft, tbRight].forEach((old, i) => old.el.replaceWith(next[i].el));
    [tbTop, tbAux, tbLeft, tbRight] = next;
    actions.notify();
    refreshPairButton();
  };
  gridSel.addEventListener('change', () => {
    gridStep = Number(gridSel.value);
    syncStatus();
    requestDraw();
  });
  zoomSel.addEventListener('change', () => {
    const v = zoomSel.value;
    if (v === '__auto') fitted = false;
    else if (v !== '__current') view = { ...view, scale: scaleFromKicadZoom(Number(v)) };
    requestDraw();
  });
  layerSel.addEventListener('change', () => setActiveLayer(layerSel.value));
  // Track／Via 下拉：選預定義尺寸；最後一項 Edit Pre-defined Sizes... 開 Board Setup 那一頁（下拉回到原來的選項）
  for (const [sel, n, pick] of [
    [trackSel, () => sizes.trackWidths.length, selectTrackSize],
    [viaSel, () => sizes.vias.length, selectViaSize],
  ] as const) {
    sel.addEventListener('change', () => {
      const i = Number(sel.value);
      if (i < n()) pick(i);
      else {
        showSizes();
        void openBoardSetup('Pre-defined Sizes');
      }
      canvas.focus();
    });
  }
  app.append(
    menubar.el,
    tbTop.el,
    tbAux.el,
    h('div', { class: 'kui-workspace' }, dock.left, tbLeft.el, h('div', { class: 'pcb-center' }, h('div', { class: 'pcb-stage' }, canvas, cursorCanvas, infoBarEl, tunePopupHost), netPane.el), tbRight.el, dock.right, dbUi.pane.el),
    msgPanel.el,
    h('div', { class: 'statusbar pcb-statusbar' }, h('span', { class: 'pcb-st-lead' }), statusZoom, statusXY, statusDelta, statusGrid, statusUnits, statusMsg),
  );
  new ResizeObserver(() => requestDraw()).observe(canvas);
  attachMouse();
  syncStatus();

  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  setBoard(doc, '', undefined);
  if (args.path) await openPath(args.path);
}

let mouseAt: { x: number; y: number } | null = null;
/** 游標的世界座標（未吸附）。 */
let hoverRaw: { x: number; y: number } | null = null;
/** 左鍵按下（選取工具）：還沒超過拖曳門檻前是點選。 */
let press: { screen: { x: number; y: number }; raw: { x: number; y: number }; shift: boolean; ctrl: boolean; clientX: number; clientY: number; started: boolean } | null = null;

/** 滑鼠：滾輪以游標為中心縮放，中鍵或右鍵拖曳平移；左鍵給原型的佈線工具；游標座標顯示在狀態列。 */
function attachMouse(): void {
  let drag: { x: number; y: number; cx: number; cy: number; button: number; moved: boolean } | null = null;
  const pos = (e: MouseEvent): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const world = (p: { x: number; y: number }): { x: number; y: number } => {
    const { w, h: hh } = canvasSize();
    const q = screenToWorld(view, w, hh, model.flip ? { x: w - p.x, y: p.y } : p);
    return q;
  };
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { w, h: hh } = canvasSize();
      const p = pos(e);
      interact();
      view = zoomAt(view, w, hh, model.flip ? { x: w - p.x, y: p.y } : p, e.deltaY < 0 ? 1.15 : 1 / 1.15);
      requestDraw();
    },
    { passive: false },
  );
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    if (e.button === 1 || e.button === 2) {
      drag = { ...pos(e), cx: view.cx, cy: view.cy, button: e.button, moved: false };
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    // D／G 拖曳中：點擊固定（選取工具與佈線工具待命時都可以拖）
    if (trackDrag) {
      if (!trackDrag.mouse) finishTrackDrag(true);
      return;
    }
    const mods = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
    if (tool === 'draw' || (tool === 'zone' && pendingZone)) {
      drawTool.click(world(pos(e)), mods);
      return;
    }
    if (tool === 'zone') {
      void startZone(snap(world(pos(e))));
      return;
    }
    if (tool === 'dim') {
      dimTool.click(world(pos(e)));
      return;
    }
    if (tool === 'tune') {
      // 調長：游標的原始位置（不吸附格點）投影到走線上
      tuner.click(world(pos(e)));
      return;
    }
    if (routeTool()) {
      // 點擊：還沒開始＝從這裡開始；佈線中＝固定到這裡（同網路的物件上＝完成）
      const at = snap(world(pos(e)));
      if (router.routing) router.click(at);
      else if (tool === 'diffpair') router.beginDiffPair(at);
      else router.begin(at);
      return;
    }
    if (tool === 'via') {
      placeVia(snap(world(pos(e))));
      return;
    }
    if (tool === 'point') {
      addNodes([pointNode(snap(world(pos(e))), model.active)], 'Place Point');
      return;
    }
    if (tool === 'barcode') {
      void openNewBarcode(snap(world(pos(e))));
      return;
    }
    if (tool === 'table') {
      const at = snap(world(pos(e)));
      if (!tableStart) tableStart = at;
      else {
        const a0 = tableStart;
        tableStart = null;
        void openNewTable(a0, at);
      }
      updatePreview();
      return;
    }
    if (tool === 'text') {
      const at = snap(world(pos(e)));
      if (placingText) {
        addNodes([textNode({ ...placingText, at })], 'Draw Text');
        placingText = null;
        updatePreview();
      } else void openNewText(at);
      return;
    }
    if (tool === 'tbox') {
      const at = snap(world(pos(e)));
      if (!tboxStart) tboxStart = at;
      else {
        const a0 = tboxStart;
        tboxStart = null;
        if (a0.x !== at.x && a0.y !== at.y) void openNewTextBox(a0, at);
      }
      updatePreview();
      return;
    }
    if (tool === 'select') {
      const raw = world(pos(e));
      if (picking) {
        const pk = picking;
        if (pk.kind === 'point') {
          picking = null;
          pk.resolve(snap(raw));
          return;
        }
        const hits = pickAt(picks, raw, 4 / view.scale, accepts);
        const hit = pk.filter ? hits.find(pk.filter) : hits[0];
        // 有篩選時點到不符合的地方：繼續挑選（推定）
        if (pk.filter && !hit) return;
        picking = null;
        pk.resolve(hit ?? null);
        return;
      }
      if (moving) {
        // M、Duplicate、Pack and Move 的移動：點左鍵放下
        if (moving.mode !== 'drag') finishMove(true);
        return;
      }
      press = { screen: pos(e), raw, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, clientX: e.clientX, clientY: e.clientY, started: false };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
  });
  canvas.addEventListener('pointerleave', () => {
    cursorInside = false;
    drawCursor();
    syncTunePopup();
  });
  canvas.addEventListener('pointermove', (e) => {
    lastClient = { x: e.clientX, y: e.clientY };
    movePickTip(e.clientX, e.clientY);
    const p = pos(e);
    mouseAt = model.flip ? { x: canvasSize().w - p.x, y: p.y } : p;
    hoverRaw = world(p);
    if (press && !press.started && Math.hypot(p.x - press.screen.x, p.y - press.screen.y) > 4) {
      press.started = true;
      // 按下的地方有物件（且沒按 Shift／Ctrl）：拖曳移動它（沒選到就先選它）；否則框選
      const hit0 = press.shift || press.ctrl ? undefined : pickAt(picks, press.raw, 4 / view.scale, accepts)[0];
      const hit = hit0 && promote(hit0);
      if (hit?.kind === 'pad') {
        // 從焊盤拖曳：KiCad 選到焊盤與它的封裝、什麼都不動（rec-pcb31 fpdragpad、rec-pcb33 paddrag、padseldrag、smddrag：
        // 不論焊盤原本有沒有選取；訊息面板上面是焊盤、下面是封裝）。群組裡的封裝的焊盤已經換成群組，會移動整個群組。
        const fpPick = hit.fp ? picks.byNode.get(hit.fp) : undefined;
        setSelection(fpPick ? [fpPick, hit] : [hit]);
      } else if (hit && (hit.kind === 'track' || hit.kind === 'via') && prefs.trackDrag !== 'move' && startTrackDrag(prefs.trackDrag === 'dragFree' ? 'free' : '45', press.raw, true)) {
        // 按住走線或過孔拖：路由器的拖曳（Track mouse-drag mode，rec-pcb67 mdrag）
      } else if (hit) {
        if (!selected.includes(hit) && !(hit.fp && selected.some((s) => s.node === hit.fp))) setSelection([hit]);
        startMove('drag', press.raw);
      } else dragBox = { a: press.raw, b: press.raw, crossing: false };
    }
    if (moving) updateMove(hoverRaw);
    if (trackDrag) {
      updateTrackDrag(snap(hoverRaw));
      requestDraw();
    }
    if (dragBox && press) {
      dragBox.b = hoverRaw;
      // 方向看螢幕：翻面檢視時世界座標左右相反
      dragBox.crossing = p.x < press.screen.x;
      requestDraw();
    }
    if (drag && !drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) > 4) drag.moved = true;
    if (drag) {
      const k = model.flip ? -1 : 1;
      interact();
      view = { ...view, cx: drag.cx - (k * (p.x - drag.x)) / view.scale, cy: drag.cy - (p.y - drag.y) / view.scale };
      requestDraw();
    }
    hover = snap(world(p));
    cursorInside = true;
    drawCursor();
    if (tool === 'draw' || tool === 'zone') drawTool.move(hoverRaw, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
    else if (tool === 'dim') dimTool.move(hoverRaw);
    else if (placingText || tboxStart || tableStart) updatePreview();
    syncStatus();
    if (routeTool() && router.routing && hover) router.move(hover);
    else if (tool === 'via') requestDraw();
    else if (tool === 'tune' && hoverRaw) tuner.move(hoverRaw);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag) {
      const d = drag;
      drag = null;
      canvas.releasePointerCapture(e.pointerId);
      // 右鍵沒有拖曳：右鍵選單（拖曳是平移）
      if (d.button === 2 && e.button === 2 && !d.moved) openContextMenu(e, world(pos(e)));
    }
    if (e.button === 0 && press) {
      const pr = press;
      press = null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (moving && moving.mode === 'drag') finishMove(true);
      else if (trackDrag?.mouse) finishTrackDrag(true);
      else if (dragBox) {
        const b = dragBox;
        dragBox = null;
        const box = { minX: Math.min(b.a.x, b.b.x), minY: Math.min(b.a.y, b.b.y), maxX: Math.max(b.a.x, b.b.x), maxY: Math.max(b.a.y, b.b.y) };
        // 框選的順序是文件順序（KiCad 的 Swap 依選取順序兩兩交換，rec-pcb28 swap3 的 P1 經過背面）
        const order = new Map(doc.root.items.map((n, i) => [n, i] as const));
        const got = [...new Set(pickBox(picks, box, b.crossing, accepts).sort((x, y) => (order.get(topOf(x)) ?? 0) - (order.get(topOf(y)) ?? 0)).map(promote))];
        if (pr.ctrl) setSelection(selected.filter((x) => !got.includes(x)));
        else if (pr.shift) setSelection([...selected, ...got.filter((x) => !selected.includes(x))]);
        else setSelection(got);
      } else if (!pr.started) void clickSelect(pr.raw, { shiftKey: pr.shift, ctrlKey: pr.ctrl, metaKey: false, clientX: pr.clientX, clientY: pr.clientY });
    }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', (e) => {
    if (e.button !== 0) return;
    if (tool === 'draw' || tool === 'zone') drawTool.dblclick(world(pos(e)), { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
    // 雙擊：兩次按下已經固定到這裡，結束這一條（rec-pcb52 x4：線頭懸空，還在工具裡）
    else if (routeTool()) router.finish();
    else if (tool === 'select' && !moving) {
      // KiCad：雙擊物件開它的屬性對話框；雙擊群組的成員是進入群組（rec-pcb29 grpenter）
      const hit0 = pickAt(picks, world(pos(e)), 4 / view.scale, accepts)[0];
      const hit = hit0 && promote(hit0);
      if (hit?.kind === 'group') enterGroup(hit.node);
      else if (hit) void openItemDialog(hit);
    }
  });
  canvas.addEventListener('keydown', (e) => {
    if (e.key === ' ') {
      // 空白鍵：把相對座標的原點設在游標處（狀態列的 dx dy dist）
      e.preventDefault();
      if (hover) localOrigin = { ...hover };
      syncStatus();
    } else if ((e.key === 'h' || e.key === 'H') && !e.ctrlKey) {
      model.inactive = model.inactive === 'normal' ? 'dim' : model.inactive === 'dim' ? 'hide' : 'normal';
      appearancePanel?.refresh();
      requestDraw();
    }
  });
}

/**
 * 游標吸附到格點（從格點原點算起）。Snap to grid：Always／When grid shown（格點關掉時不吸附）／Never（Display Options）。
 */
function snap(p: { x: number; y: number }): { x: number; y: number } {
  if (prefs.snapMode === 'never' || (prefs.snapMode === 'shown' && !gridShown())) return { ...p };
  const g = snapGrid();
  const o = gridOrigin();
  return { x: o.x + Math.round((p.x - o.x) / g) * g, y: o.y + Math.round((p.y - o.y) / g) * g };
}

main().catch((e: unknown) => {
  clear(app);
  app.append(h('div', { class: 'empty error' }, `PCB 編輯器錯誤：${errorText(e)}`));
});
