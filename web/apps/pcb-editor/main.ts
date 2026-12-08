// PCB 編輯器（Phase 15-B）：KiCad 10.0.8 的框架——選單、四條工具列（KiCad 寫出的預設 JSON）、左邊 Properties、
// 右邊 Appearance（Layers／Objects／Nets）與 Selection Filter、訊息面板、狀態列。
// 畫面：`buildBoardScene`（D15-1，逐層與 `kicad-cli pcb export svg` 比對）編成批次後用 Canvas 2D 畫（D15-4）。
// 編輯（選取、移動…）是 15-C；這裡保留原型的存檔、Board Setup、DRC、覆銅填充、手動單線／過孔與 3D 視窗。
import '@webos/kicad-ui/style.css';
import './style.css';
import { BoardDoc, unescapeLabel, type BoardShape } from '@webos/eda-core';
import { fitView, kicadZoom, parseBoardColor, scaleFromKicadZoom, screenToWorld, zoomAt, type View } from '@webos/fp-editor';
import {
  DEFAULT_CONSTRAINTS,
  boardMargins,
  boardTextVars,
  buildBoardScene,
  compileBoard,
  defaultStackup,
  drawBoard,
  fillAllZones,
  inspectNets,
  pcbPalette,
  routeCorner,
  routeDiffPair,
  runBoardDrc,
  type BoardScene,
  type CompiledBoard,
  type FilledZoneResult,
  type PcbPalette,
} from '@webos/pcb-core';
import {
  ActionManager,
  BoardAppearance,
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
  PCBNEW_TOOLBARS,
  PropertyGrid,
  SelectionFilter,
  Toolbar,
  UnitCtrl,
  colorThemeStore,
  fileDialog,
  formGrid,
  implementHotkeyDialogs,
  kdLabel,
  kicadLengthFormat,
  pcbnewIncludes,
  resolveTheme,
  type AppearanceModel,
  type AppearanceNets,
  type FileFilter,
} from '@webos/kicad-ui';
import { Viewer3D } from '@webos/model3d';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';
import { PCB_OBJECT_ROWS, boardMessage, drawingSheetPrims, layerSelectorLabel, pcbLayerRows, predefinedSizes, trackWidthChoices, viaChoices, type PcbLayerRow, type PredefinedSizes } from './frame';

const PCB_FILTER: FileFilter = { label: 'KiCad PCB (*.kicad_pcb)', patterns: ['*.kicad_pcb'] };
/** 和封裝編輯器相同的格點清單（KiCad 預設）。 */
const PCB_GRIDS_MM = [25.4, 12.7, 6.35, 5.08, 2.54, 1.27, 0.635, 0.508, 0.254, 0.127, 0.0508, 0.0254, 5, 2.5, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.025, 0.01];
const gridText = (mm: number): string => `${mm.toFixed(4)} mm (${(mm / 0.0254).toFixed(2)} mils)`;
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
let constraints = { ...DEFAULT_CONSTRAINTS };
let filledCache: FilledZoneResult[] | null = null;
let tool: 'select' | 'track' | 'diffpair' | 'via' = 'select';
let postureAFirst = true;
let trackStart: { x: number; y: number } | null = null;
let actionsRef: ActionManager | undefined;
let appearancePanel: BoardAppearance | null = null;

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
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((name) => ({ name, label: unescapeLabel(name) })),
  classes: () => netClassNames().map((name) => ({ name, noSwatch: name === 'Default' })),
  onNetClassSettings: () => void openBoardSetup(),
  visible: {},
  netColorMode: 'ratsnest',
  ratsnestMode: 'all',
};
/** 左側工具列的顯示切換。 */
const display = { grid: true, ratsnest: true, zoneFill: true, sketchPads: false, sketchVias: false, sketchTracks: false, highContrast: false };

const canvas = h('canvas', { class: 'pcb-canvas', tabindex: 0 });
const ctx = canvas.getContext('2d')!;
const propGrid = new PropertyGrid(kicadLengthFormat(() => 'mm'));
const msgPanel = new MessagePanel();
const netEl = h('div', { class: 'pcb-panel-list' });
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
  if (filledCache === null) return board;
  const fills = filledCache;
  return { ...board, zones: board.zones.map((z, i) => ({ ...z, filled: fills.filter((f) => f.zoneIndex === i).flatMap((f) => f.polygons.map((pts) => ({ layer: f.layer, pts }))) })) };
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
  });
  const sheet = model.objects.drawingSheet !== false ? drawingSheetPrims(doc.root, filePath ? baseName(filePath) : '', textVars, parseBoardColor(themeBoard.worksheet) ?? { hex: '#c872ab', alpha: 1 }, parseBoardColor(themeBoard.page_limits) ?? { hex: '#848484', alpha: 1 }) : [];
  compiled = compileBoard(sheet.length ? [...sheet, ...scene.prims] : scene.prims, () => new Path2D());
  boardArea = null;
  if (board.outline.length) {
    boardArea = new Path2D();
    for (const ring of board.outline) {
      ring.forEach((p, i) => (i === 0 ? boardArea!.moveTo(p.x, p.y) : boardArea!.lineTo(p.x, p.y)));
      boardArea.closePath();
    }
  }
  msgPanel.set(boardMessage(board, scene.unrouted));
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
  if (interacting > 0 && snapshot && lastDrawMs > 30) {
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
    const st = drawBoard(ctx, compiled, view, w, hh, dpr, {
      background: palette.background.hex,
      grid: display.grid && model.objects.grid !== false ? { step: gridStep, color: palette.grid.hex } : null,
      boardArea: boardArea && model.objects.boardAreaShadow !== false ? { path: boardArea, ...areaColor() } : null,
      layerAlpha: layerAlphaOf,
      flip: model.flip,
      overlay: drawOverlay,
    });
    lastDrawMs = st.ms;
    (window as unknown as { __pcbDraw?: unknown }).__pcbDraw = st;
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
  if (trackStart && hover) {
    c.strokeStyle = palette.layers[model.active]?.hex ?? '#c83434';
    c.globalAlpha = 0.7;
    c.lineWidth = Math.max(constraints.minTrackWidthMm, 1 / scale);
    c.lineCap = 'round';
    const pts = routeCorner(trackStart, hover, '45', postureAFirst).points;
    c.beginPath();
    pts.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
    c.stroke();
    c.globalAlpha = 1;
  }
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
  const dx = p.x - localOrigin.x;
  const dy = p.y - localOrigin.y;
  statusXY.textContent = `X ${fmtLen(p.x)}  Y ${fmtLen(p.y)}`;
  statusDelta.textContent = `dx ${fmtLen(dx)}  dy ${fmtLen(dy)}  dist ${fmtLen(Math.hypot(dx, dy))}`;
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

function fillCombos(): void {
  gridSel.replaceChildren(...PCB_GRIDS_MM.map((mm) => h('option', { value: String(mm) }, gridText(mm))));
  gridSel.value = String(gridStep);
  zoomSel.replaceChildren(h('option', { value: '__auto' }, 'Zoom Auto'), h('option', { value: '__current', 'data-current': '1' }, 'Zoom'), ...ZOOM_STEPS.map((z) => h('option', { value: String(z) }, `Zoom ${z.toFixed(2)}`)));
  const combo = (sel: HTMLSelectElement, items: string[]): void => {
    sel.replaceChildren(...items.map((t, i) => (t === '---' ? h('option', { disabled: true }, '──────────') : h('option', { value: String(i) }, t))));
    sel.value = '0';
  };
  combo(trackSel, trackWidthChoices(sizes));
  combo(viaSel, viaChoices(sizes));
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

function setActiveLayer(id: string): void {
  if (!isBoardLayer(id)) return;
  model.active = id;
  appearancePanel?.refresh();
  fillLayers();
  rebuildScene();
  actionsRef?.notify();
}

function refreshNetInspector(): void {
  clear(netEl);
  for (const ns of inspectNets(board)) {
    netEl.append(h('div', { class: 'pcb-layer-row' }, h('span', { class: 'grow' }, ns.name || '(unconnected)'), h('span', { class: 'muted' }, `${ns.padCount}p ${ns.trackLengthMm.toFixed(1)}mm`)));
  }
}

function updateTitle(): void {
  document.title = `${filePath ? baseName(filePath).replace(/\.kicad_pcb$/, '') : 'untitled'} — PCB Editor`;
}

/** 換成另一塊板（開檔、新檔）。 */
function setBoard(d: BoardDoc, path: string, proj: unknown): void {
  doc = d;
  board = d.shape();
  filePath = path;
  project = proj;
  sizes = predefinedSizes(proj);
  filledCache = null;
  layerRows = pcbLayerRows(board);
  if (!isBoardLayer(model.active)) model.active = board.copperLayers[0] ?? 'F.Cu';
  fitted = false;
  fillCombos();
  appearancePanel?.el.replaceWith((appearancePanel = buildAppearance()).el);
  refreshNetInspector();
  propGrid.show('No objects selected', []);
  rebuildScene();
  updateTitle();
}

/** 板子旁邊的 `.kicad_pro`（預先定義的線寬、過孔、網路類別、文字變數）；先列目錄，沒有就不讀（不留 404）。 */
async function readProject(path: string): Promise<unknown> {
  const pro = path.replace(/\.kicad_pcb$/, '.kicad_pro');
  try {
    const names = (await webos.fs.list(parentOf(path))).map((f) => f.name);
    if (!names.includes(baseName(pro))) return undefined;
    return JSON.parse(await webos.fs.readText(pro));
  } catch {
    return undefined;
  }
}

async function openPath(path: string): Promise<void> {
  try {
    setStatus(`Loading ${baseName(path)}…`);
    const text = await webos.fs.readText(path);
    const d = BoardDoc.parse(text);
    setBoard(d, path, await readProject(path));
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

async function openBoardSetup(): Promise<void> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title: 'Board Setup', ok: 'OK', cancel: 'Cancel' });
    const clr = new UnitCtrl(d, constraints.minClearanceMm);
    const trk = new UnitCtrl(d, constraints.minTrackWidthMm);
    const via = new UnitCtrl(d, constraints.minViaDiaMm);
    const drl = new UnitCtrl(d, constraints.minViaDrillMm);
    const stack = defaultStackup(board.copperLayers.length, board.thickness || 1.6);
    d.body.append(
      formGrid(
        'auto 1fr',
        kdLabel('Min Clearance:'), clr.el,
        kdLabel('Min Track Width:'), trk.el,
        kdLabel('Min Via Diameter:'), via.el,
        kdLabel('Min Via Drill:'), drl.el,
        kdLabel('Stackup Layers:'), h('span', { class: 'muted' }, `${stack.length} layers (${board.copperLayers.join(', ')})`),
      ),
    );
    if (!(await d.show())) return;
    constraints = {
      ...constraints,
      minClearanceMm: clr.value ?? constraints.minClearanceMm,
      minTrackWidthMm: trk.value ?? constraints.minTrackWidthMm,
      minViaDiaMm: via.value ?? constraints.minViaDiaMm,
      minViaDrillMm: drl.value ?? constraints.minViaDrillMm,
    };
    setStatus('已更新 Board Setup 設計規則');
  } finally {
    dialogOpen = false;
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
  await webos.fs.write(target, doc.serialize(), true);
  filePath = target;
  updateTitle();
  setStatus(`已儲存 ${baseName(target)}`);
}

/** 文件改了（原型的佈線工具）：重新取形狀並重建。 */
function docChanged(): void {
  board = doc.shape();
  refreshNetInspector();
  rebuildScene();
}

function stepLayer(dir: number): void {
  const cu = board.copperLayers;
  const i = cu.indexOf(model.active);
  setActiveLayer(cu[i < 0 ? 0 : (i + dir + cu.length) % cu.length]!);
}

function stepGrid(dir: number): void {
  const i = PCB_GRIDS_MM.indexOf(gridStep);
  gridStep = PCB_GRIDS_MM[(i + dir + PCB_GRIDS_MM.length) % PCB_GRIDS_MM.length]!;
  gridSel.value = String(gridStep);
  syncStatus();
  requestDraw();
}

async function main(): Promise<void> {
  const settings = await openUserSettings(webos);
  const colors = colorThemeStore(settings);
  themeBoard = resolveTheme(colors.get(), colors.get().theme).board as Record<string, unknown>;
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
  propGrid.show('No objects selected', []);
  const dock = new Dock(
    'pcb-editor.dock',
    [
      { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left', visible: true },
      { id: 'appearance', title: 'Appearance', el: appearancePanel.el, side: 'right', visible: true },
      { id: 'selection-filter', title: 'Selection Filter', el: selFilter.el, side: 'right', visible: true, fixed: true },
      { id: 'nets', title: 'Net Inspector', el: netEl, side: 'left', visible: false },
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
  a('pcbnew.Control.showNetInspector', () => dock.toggle('nets'), undefined, () => dock.isVisible('nets'));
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
  a('pcbnew.Control.layerToggle', () => setActiveLayer(model.active === board.copperLayers[0] ? board.copperLayers[board.copperLayers.length - 1]! : board.copperLayers[0]!));
  for (let i = 1; i <= 30; i++) a(`pcbnew.Control.layerInner${i}`, () => setActiveLayer(`In${i}.Cu`), () => board.copperLayers.includes(`In${i}.Cu`));
  a('common.Control.gridNext', () => stepGrid(1));
  a('common.Control.gridPrev', () => stepGrid(-1));
  // 原型保留的工具（15-I 重做）
  a('pcbnew.InteractiveRouter.SingleTrack', () => {
    tool = tool === 'track' ? 'select' : 'track';
    trackStart = null;
    setStatus(tool === 'track' ? 'Route Single Track：點選起點與終點（/ 切換姿態，Esc 取消）' : '');
  }, undefined, () => tool === 'track');
  a('pcbnew.InteractiveRouter.DiffPair', () => {
    tool = tool === 'diffpair' ? 'select' : 'diffpair';
    trackStart = null;
    setStatus(tool === 'diffpair' ? 'Route Differential Pair：點選起點與終點（/ 切換姿態，Esc 取消）' : '');
  }, undefined, () => tool === 'diffpair');
  a('pcbnew.InteractiveDrawing.via', () => {
    tool = tool === 'via' ? 'select' : 'via';
    setStatus(tool === 'via' ? 'Place Via：點選放置過孔（Esc 取消）' : '');
  }, undefined, () => tool === 'via');
  a('common.Interactive.selectSetRect', () => ((tool = 'select'), (trackStart = null), actions.notify()), undefined, () => tool === 'select');
  a('pcbnew.DRCTool.runDRC', () => {
    const v = runBoardDrc(board, constraints);
    setStatus(v.length === 0 ? 'DRC：0 個違規' : `DRC：${v.length} 個違規（${v[0]!.message}）`, v.length > 0);
  });
  a('pcbnew.ZoneFiller.zoneFillAll', () => {
    setStatus('Filling zones…');
    void fillAllZones(board, { clearanceMm: constraints.minClearanceMm }).then((res) => {
      filledCache = res;
      rebuildScene();
      setStatus(`已填充 ${res.length} 個覆銅區`);
    });
  });
  a('pcbnew.ZoneFiller.zoneUnfillAll', () => {
    filledCache = [];
    rebuildScene();
    setStatus('已清除所有覆銅填充');
  });
  a('common.Interactive.cancel', () => {
    tool = 'select';
    trackStart = null;
    setStatus('');
    requestDraw();
    actions.notify();
  });

  implementHotkeyDialogs(actions, {
    editor: 'PCB Editor',
    settings,
    menus: PCBNEW_MENUS,
    menuActions: PCBNEW_MENU_ACTIONS,
    notify: (t) => setStatus(t),
    onClose: () => canvas.focus(),
  });
  actions.attach(window);

  fillCombos();
  const tbTop = new Toolbar(PCBNEW_TOOLBARS.TOP_MAIN, actions, 'horizontal', {
    'control.PCBCurrentVariant': () => variantSel,
    'control.IPCPlugin': () => null,
  });
  const tbAux = new Toolbar(PCBNEW_TOOLBARS.TOP_AUX ?? [], actions, 'horizontal', {
    'control.PCBTrackWidth': () => trackSel,
    'control.PCBViaDia': () => viaSel,
    'control.LayerSelector': () => h('span', { class: 'pcb-layer-wrap' }, layerChip, layerSel),
    'control.GridSelector': () => gridSel,
    'control.ZoomSelector': () => zoomSel,
    'control.OverrideLocks': () => h('label', { class: 'pcb-override-wrap' }, overrideLocks, 'Override locks'),
  });
  const tbLeft = new Toolbar(PCBNEW_TOOLBARS.LEFT, actions, 'vertical');
  const tbRight = new Toolbar(PCBNEW_TOOLBARS.RIGHT, actions, 'vertical');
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
  app.append(
    menubar.el,
    tbTop.el,
    tbAux.el,
    h('div', { class: 'kui-workspace' }, dock.left, tbLeft.el, h('div', { class: 'pcb-stage' }, canvas), tbRight.el, dock.right),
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

/** 滑鼠：滾輪以游標為中心縮放，中鍵或右鍵拖曳平移；左鍵給原型的佈線工具；游標座標顯示在狀態列。 */
function attachMouse(): void {
  let drag: { x: number; y: number; cx: number; cy: number } | null = null;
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
      drag = { ...pos(e), cx: view.cx, cy: view.cy };
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    const w = snap(world(pos(e)));
    if (tool === 'via') {
      doc.addVia({ at: w, size: constraints.minViaDiaMm, drill: constraints.minViaDrillMm });
      docChanged();
    } else if (tool === 'track' || tool === 'diffpair') {
      if (!trackStart) trackStart = w;
      else {
        if (tool === 'track') {
          const pts = routeCorner(trackStart, w, '45', postureAFirst).points;
          for (let i = 1; i < pts.length; i++) doc.addSegment({ start: pts[i - 1]!, end: pts[i]!, width: constraints.minTrackWidthMm, layer: model.active });
        } else {
          const dp = routeDiffPair(trackStart, w, constraints.minTrackWidthMm, constraints.minClearanceMm, '45', postureAFirst);
          for (const line of [dp.p, dp.n]) for (let i = 1; i < line.length; i++) doc.addSegment({ start: line[i - 1]!, end: line[i]!, width: constraints.minTrackWidthMm, layer: model.active });
        }
        trackStart = w;
        docChanged();
      }
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pos(e);
    mouseAt = model.flip ? { x: canvasSize().w - p.x, y: p.y } : p;
    if (drag) {
      const k = model.flip ? -1 : 1;
      interact();
      view = { ...view, cx: drag.cx - (k * (p.x - drag.x)) / view.scale, cy: drag.cy - (p.y - drag.y) / view.scale };
      requestDraw();
    }
    hover = snap(world(p));
    syncStatus();
    if (trackStart) requestDraw();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag) {
      drag = null;
      canvas.releasePointerCapture(e.pointerId);
    }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('keydown', (e) => {
    if (e.key === '/' && (tool === 'track' || tool === 'diffpair')) {
      postureAFirst = !postureAFirst;
      requestDraw();
    } else if (e.key === ' ') {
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

/** 游標吸附到格點。 */
function snap(p: { x: number; y: number }): { x: number; y: number } {
  return { x: Math.round(p.x / gridStep) * gridStep, y: Math.round(p.y / gridStep) * gridStep };
}

main().catch((e: unknown) => {
  clear(app);
  app.append(h('div', { class: 'empty error' }, `PCB 編輯器錯誤：${errorText(e)}`));
});
