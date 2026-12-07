// 封裝編輯器（Phase 14）：2D 焊盤／圖形／Courtyard 檢視與編輯、IPC-7351 封裝精靈、封裝檢查器、3D 模型管理與 @webos/model3d 預覽。
import '@webos/kicad-ui/style.css';
import './style.css';
import { FootprintDoc } from '@webos/eda-core';
import { fpMessageRows, fpSelectionProps } from './props';
import {
  BOARD_LAYERS,
  LAYER_PRESETS,
  OBJECT_ROWS,
  applyLayerPreset,
  boardPalette,
  buildScene,
  checkFootprint,
  defaultAppearance,
  drawFootprint,
  editPoints,
  fitView,
  kicadZoom,
  matchingPreset,
  normalizeAppearance,
  scaleFromKicadZoom,
  screenToWorld,
  wizardChip,
  zoomAt,
  type AppearanceData,
  type FpItem,
  type Scene,
  type View,
} from '@webos/fp-editor';
import {
  ActionManager,
  BoardAppearance,
  fpEditingStore,
  graphicDefaultsStore,
  ChoiceCtrl,
  Dock,
  FPEDIT_MENUS,
  FPEDIT_MENU_ACTIONS,
  FPEDIT_SCOPES,
  FPEDIT_TOOLBARS,
  KICAD10_HOTKEYS,
  FP_FILTER_LAYOUT,
  KiDialog,
  MenuBar,
  MessagePanel,
  PropertyGrid,
  SelectionFilter,
  TextCtrl,
  Toolbar,
  colorThemeStore,
  KICAD_DEFAULT_THEME,
  fileDialog,
  formGrid,
  fpeditIncludes,
  implementHotkeyDialogs,
  kdLabel,
  kicadLengthFormat,
  resolveTheme,
  type FileFilter,
} from '@webos/kicad-ui';
import { Viewer3D } from '@webos/model3d';
import { FpController, type DrawTool } from './controller';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';
import { textDialog } from './text-dialog';

const MOD_FILTER: FileFilter = { label: 'KiCad Footprint (*.kicad_mod)', patterns: ['*.kicad_mod'] };

const webos = new WebOS();
const app = document.getElementById('app')!;

let doc: FootprintDoc = wizardChip('0603');
let filePath = '';
let view: View = { scale: 40, cx: 0, cy: 0 };
let dialogOpen = false;
let viewer3d: Viewer3D | null = null;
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

/** 電路板格點（mm）：KiCad 10.0.8 封裝編輯器格點下拉選單的實際內容與順序（`rec-fpedit.sh` 之前的探索錄製，另有 Edit Grids… 項目）。 */
const PCB_GRIDS_MM = [25.4, 12.7, 6.35, 5.08, 2.54, 1.27, 0.635, 0.508, 0.254, 0.127, 0.0508, 0.0254, 5, 2.5, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.025, 0.01];
const gridText = (mm: number): string => `${mm.toFixed(4)} mm (${(mm / 0.0254).toFixed(2)} mils)`;
/** 縮放下拉選單的數值（KiCad 的 Zoom 單位，90 dpi）：KiCad 10.0.8 實際清單；清單最前面是 `Zoom Auto`，其次是目前的縮放。 */
const ZOOM_STEPS = [0.13, 0.22, 0.35, 0.6, 1, 1.5, 2.2, 3.5, 5, 8, 13, 20, 35, 50, 80, 130, 220, 300];

const canvas = h('canvas', { class: 'fp-canvas', tabindex: 0 });
const ctx = canvas.getContext('2d')!;
const statusMsg = h('span', { class: 'grow' }, '');
const statusCoords = h('span', { class: 'muted' }, '');
const propGrid = new PropertyGrid(kicadLengthFormat(() => 'mm'));
const msgPanel = new MessagePanel();
const gridSel = h('select', { class: 'fp-combo fp-combo-grid', 'aria-label': 'Grid' });
const zoomSel = h('select', { class: 'fp-combo fp-combo-zoom', 'aria-label': 'Zoom' });
const layerSel = h('select', { class: 'fp-combo fp-combo-layer', 'aria-label': 'Active layer' });
const layerChip = h('span', { class: 'fp-layer-chip' });

/** `N`／`Shift+N`：換到下一個／上一個格點（KiCad 的格點清單順序）。 */
function stepGrid(dir: number): void {
  const i = PCB_GRIDS_MM.indexOf(gridStep);
  const next = PCB_GRIDS_MM[(Math.max(i, 0) + dir + PCB_GRIDS_MM.length) % PCB_GRIDS_MM.length]!;
  gridStep = next;
  gridSel.value = String(next);
  draw();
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
    if (a.inactive === 'dim' && p.layer !== a.active && p.layer !== 'hole') p.alpha *= 0.35;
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
function drawOverlay(c: CanvasRenderingContext2D, scale: number): void {
  const hair = 1 / scale;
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
    const half = 4 * hair;
    for (const p of editPoints(it)) {
      c.fillStyle = '#ffffff';
      c.fillRect(p.x - half, p.y - half, 2 * half, 2 * half);
      c.strokeStyle = 'rgba(31,42,55,0.9)';
      c.lineWidth = hair;
      c.strokeRect(p.x - half, p.y - half, 2 * half, 2 * half);
    }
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
    grid: appearance.objects.grid === false ? null : gridStep,
    showAxes: true,
    showAnchor: appearance.objects.points !== false,
    selection: controller?.selection,
    overlay: (c, scale) => drawOverlay(c, scale),
  });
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
  gridSel.replaceChildren(...PCB_GRIDS_MM.map((mm) => h('option', { value: String(mm) }, gridText(mm))));
  gridSel.value = String(gridStep);
  zoomSel.replaceChildren(h('option', { value: '__auto' }, 'Zoom Auto'), h('option', { value: '__current', 'data-current': '1' }, 'Zoom'), ...ZOOM_STEPS.map((z) => h('option', { value: String(z) }, `Zoom ${z.toFixed(2)}`)));
  fillLayers();
}

function fillLayers(): void {
  layerSel.replaceChildren(...BOARD_LAYERS.map((l) => h('option', { value: l.id }, l.name)));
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
  const lib = filePath ? (parentOf(filePath).split('/').pop() ?? '') : '';
  return lib.endsWith('.pretty') ? lib.slice(0, -'.pretty'.length) : '';
}

/** 屬性面板與訊息面板：沒有選取是封裝本身，選取後是該物件（欄位可直接編輯，一步復原）。 */
function refreshProps(): void {
  const ctx = {
    editor: controller.editor,
    doc,
    libName: libraryName(),
    changed: () => reload(false),
  };
  const sel = controller.selected();
  const { title, groups } = fpSelectionProps(sel, ctx);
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

/** 換文件（開檔、精靈、新建）：重建編輯器與復原歷史，標題與工具列狀態跟著歷史更新。 */
function setDoc(d: FootprintDoc): void {
  doc = d;
  controller.reset();
  controller.editor.history.on(() => {
    updateTitle();
    actionsRef?.notify();
  });
  updateTitle();
}

function updateTitle(): void {
  const dirty = controller?.editor.history.dirty ?? false;
  void webos.setTitle(`${dirty ? '*' : ''}${doc.name} — Footprint Editor`).catch(() => undefined);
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

async function openWizard(): Promise<void> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title: 'Footprint Wizard (IPC-7351)', ok: 'Generate', cancel: 'Cancel' });
    const preset = new ChoiceCtrl(d, ['0402', '0603', '0805', '1206', '2512'], '0603');
    const nameCtrl = new TextCtrl(d, '');
    d.body.append(formGrid('auto 1fr', kdLabel('Chip Preset:'), preset.el, kdLabel('Custom Name:'), nameCtrl.el));
    if (!(await d.show())) return;
    setDoc(wizardChip(preset.value ?? '0603', nameCtrl.value?.trim() ? { name: nameCtrl.value.trim() } : undefined));
    reload(true);
    setStatus(`已產生封裝 ${doc.name}`);
  } finally {
    dialogOpen = false;
  }
}

async function open3DViewer(): Promise<void> {
  dialogOpen = true;
  const host = h('div', { class: 'fp-3d' });
  try {
    const d = new KiDialog({ title: `3D Viewer — ${doc.name}`, ok: 'Close', cancel: false });
    d.body.append(host);
    const showPromise = d.show();
    viewer3d = new Viewer3D(host);
    const s = doc.shape();
    setStatus(`3D 檢視器已開啟（${s.models.length} 個模型參考）`);
    await showPromise;
  } finally {
    viewer3d?.dispose();
    viewer3d = null;
    clear(host);
    dialogOpen = false;
  }
}

async function saveFootprint(saveAs = false): Promise<void> {
  let target = filePath;
  if (!target || saveAs) {
    dialogOpen = true;
    try {
      const picked = await fileDialog({
        title: 'Save Footprint As',
        mode: 'save',
        fs: webos.fs,
        dir: target ? parentOf(target) : 'user:/',
        name: `${doc.name || 'footprint'}.kicad_mod`,
        filters: [MOD_FILTER],
        places: [{ label: 'Home', path: 'user:/' }],
      });
      if (!picked) return;
      target = picked;
    } finally {
      dialogOpen = false;
    }
  }
  await webos.fs.write(target, doc.serialize(), true);
  filePath = target;
  setStatus(`已儲存 ${baseName(target)}`);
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
  const colors = colorThemeStore(settings);
  palette = boardPalette(resolveTheme(colors.get(), colors.get().theme).board as Record<string, unknown>);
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
    grid: () => gridStep,
    accepts: acceptsItem,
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
        return await textDialog(initial, `Footprint ${s.reference} (${s.name}), front side, rotated 0.0 deg`);
      } finally {
        dialogOpen = false;
        canvas.focus();
      }
    },
  });
  setDoc(doc);
  appearancePanel = new BoardAppearance({
    layers: BOARD_LAYERS.map((l) => ({ id: l.id, name: l.name, color: palette.layers[l.id]?.hex ?? '#808080', alpha: palette.layers[l.id]?.alpha })),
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
  selFilter = new SelectionFilter({ layout: FP_FILTER_LAYOUT, storageKey: 'webos.footprint-editor.selfilter', unsupported: ['tracks', 'vias', 'zones', 'dimensions', 'ruleAreas', 'footprints', 'points'] });
  const dock = new Dock('footprint-editor.dock', [
    { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left', visible: true },
    { id: 'appearance', title: 'Appearance', el: appearancePanel.el, side: 'right', visible: true },
    { id: 'selection-filter', title: 'Selection Filter', el: selFilter.el, side: 'right', visible: true, fixed: true },
  ]);

  const a = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void actions.implement(id, { run, enabled, checked });
  a('pcbnew.ModuleEditor.newFootprint', () => void openWizard());
  a('pcbnew.ModuleEditor.createFootprint', () => void openWizard());
  a('common.Control.save', () => void saveFootprint(false));
  a('common.Control.saveAs', () => void saveFootprint(true));
  a('common.Control.close', () => void webos.close());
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
  a('pcbnew.ModuleEditor.checkFootprint', () => {
    const issues = checkFootprint(doc);
    setStatus(issues.length === 0 ? 'Footprint Checker：無問題' : `Footprint Checker：${issues.map((i) => i.message).join(' | ')}`, issues.length > 0);
  });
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
      undefined,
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
  a('common.Interactive.undo', () => controller.undo(), () => controller.editor.history.canUndo || controller.moving);
  a('common.Interactive.redo', () => controller.redo(), () => controller.editor.history.canRedo);
  a('common.Interactive.selectAll', () => controller.selectAll());
  a('common.Interactive.unselectAll', () => controller.unselectAll(), hasSel);
  a('common.Interactive.cancel', () => controller.cancel());
  a('common.Interactive.delete', () => controller.deleteSelection(), hasSel);
  a('common.Interactive.copy', () => void controller.copy(), hasSel);
  a('common.Interactive.cut', () => void controller.cut(), hasSel);
  a('common.Interactive.paste', () => void controller.paste());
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
  a('common.Control.zoomIn', () => zoomBy(1.3));
  a('common.Control.zoomOut', () => zoomBy(1 / 1.3));

  implementHotkeyDialogs(actions, {
    editor: 'Footprint Editor',
    settings,
    menus: FPEDIT_MENUS,
    menuActions: FPEDIT_MENU_ACTIONS,
    notify: (t) => setStatus(t),
    onClose: () => canvas.focus(),
  });
  actions.attach(window);

  fillCombos();
  tbTop = new Toolbar(FPEDIT_TOOLBARS.TOP_MAIN, actions, 'horizontal', {
    'control.GridSelector': () => gridSel,
    'control.ZoomSelector': () => zoomSel,
    'control.LayerSelector': () => h('span', { class: 'fp-layer-wrap' }, layerChip, layerSel),
  });
  const tbLeft = new Toolbar(FPEDIT_TOOLBARS.LEFT, actions, 'vertical');
  const tbRight = new Toolbar(FPEDIT_TOOLBARS.RIGHT, actions, 'vertical');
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
    h('div', { class: 'kui-workspace' }, dock.left, tbLeft.el, h('div', { class: 'fp-stage' }, canvas), tbRight.el, dock.right),
    msgPanel.el,
    h('div', { class: 'statusbar' }, statusMsg, statusCoords),
  );
  window.addEventListener('resize', draw);
  new ResizeObserver(draw).observe(canvas);
  attachMouse();

  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  if (args.path) {
    try {
      const raw = await webos.fs.readText(args.path);
      setDoc(FootprintDoc.parse(raw));
      filePath = args.path;
      fitted = false;
    } catch (e) {
      setStatus(`無法開啟：${errorText(e)}`, true);
    }
  }
  reload(true);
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
    statusCoords.textContent = `X ${q.x.toFixed(4)}  Y ${q.y.toFixed(4)} mm`;
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag) drag = null;
    else if (e.button === 0) controller.pointerUp();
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
