// 封裝編輯器（Phase 14）：2D 焊盤／圖形／Courtyard 檢視與編輯、IPC-7351 封裝精靈、封裝檢查器、3D 模型管理與 @webos/model3d 預覽。
import '@webos/kicad-ui/style.css';
import './style.css';
import { FootprintDoc } from '@webos/eda-core';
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
  fitView,
  generateCourtyard,
  kicadZoom,
  matchingPreset,
  normalizeAppearance,
  scaleFromKicadZoom,
  screenToWorld,
  wizardChip,
  zoomAt,
  type AppearanceData,
  type Scene,
  type View,
} from '@webos/fp-editor';
import {
  ActionManager,
  BoardAppearance,
  ChoiceCtrl,
  Dock,
  FPEDIT_MENUS,
  FPEDIT_MENU_ACTIONS,
  FPEDIT_SCOPES,
  FPEDIT_TOOLBAR,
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
  type PropGroup,
} from '@webos/kicad-ui';
import { Viewer3D } from '@webos/model3d';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';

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

/** 電路板格點（mm）：KiCad 10 預設的 PCB 格點清單（1 mil 到 1000 mil、0.01 mm 到 5 mm）。 */
const PCB_GRIDS_MM = [25.4, 12.7, 6.35, 5.08, 2.54, 1.27, 0.635, 0.508, 0.254, 0.127, 0.0508, 0.0254, 5, 2.5, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.025, 0.01];
const gridText = (mm: number): string => `${mm.toFixed(4)} mm (${(mm / 0.0254).toFixed(2)} mils)`;
/** 縮放下拉選單的數值（KiCad 的 Zoom 單位，90 dpi）。 */
const ZOOM_STEPS = [0.1, 0.15, 0.2, 0.3, 0.5, 0.7, 1, 1.5, 2, 3, 4.5, 6.5, 10, 15, 20, 30, 45, 65, 100, 150, 200, 300, 450, 650, 1000];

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
  const sc = buildScene(doc.shape(), {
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
  drawFootprint(ctx, scene, appearance.flip ? { ...view } : view, w, hh, dpr, { palette, grid: appearance.objects.grid === false ? null : gridStep, showAxes: true, showAnchor: appearance.objects.points !== false });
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
  zoomSel.replaceChildren(h('option', { value: '__current', 'data-current': '1' }, 'Zoom'), h('option', { value: '__auto' }, 'Zoom Auto'), ...ZOOM_STEPS.map((z) => h('option', { value: String(z) }, `Zoom ${z}`)));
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

function refreshMessage(): void {
  const s = doc.shape();
  const lib = filePath ? parentOf(filePath).split('/').pop() ?? '' : '';
  const libName = lib.endsWith('.pretty') ? lib.slice(0, -'.pretty'.length) : '';
  msgPanel.set([
    [s.reference, s.value],
    ['Library', libName],
    ['Footprint Name', s.name],
    ['Pads', String(s.pads.length)],
    [`Doc: ${s.descr}`, `Keywords: ${s.tags}`],
  ]);
}

function refreshProps(): void {
  const s = doc.shape();
  const mm = (v: number): number => Math.round(v * 1e6) / 1e6;
  const has = (a: string): boolean => s.attr.includes(a);
  const lib = filePath ? (parentOf(filePath).split('/').pop() ?? '') : '';
  const libName = lib.endsWith('.pretty') ? lib.slice(0, -'.pretty'.length) : '';
  const m = (k: string): number | null => {
    const v = s.node.child(k)?.argNum(0);
    return v === undefined ? null : v;
  };
  const fieldNames = ['Reference', 'Value', 'Datasheet', 'Description'];
  const extra = [...s.properties.keys()].filter((k) => !fieldNames.includes(k));
  const groups: PropGroup[] = [
    {
      name: 'Basic Properties',
      rows: [
        { name: 'Position X', type: 'length', value: mm(s.at.x), readOnly: true },
        { name: 'Position Y', type: 'length', value: mm(s.at.y), readOnly: true },
      ],
    },
    {
      name: 'Fields',
      rows: [
        { name: 'Reference', type: 'text', value: s.reference, readOnly: true },
        { name: 'Value', type: 'text', value: s.value, readOnly: true },
        { name: 'Datasheet', type: 'text', value: s.properties.get('Datasheet') ?? '', readOnly: true },
        { name: 'Description', type: 'text', value: s.properties.get('Description') ?? '', readOnly: true },
        ...extra.map((k) => ({ name: k, type: 'text' as const, value: s.properties.get(k) ?? '', readOnly: true })),
      ],
    },
    {
      name: 'Footprint Properties',
      rows: [
        { name: 'Library Link', type: 'text', value: libName ? `${libName}:${s.name}` : s.name, readOnly: true },
        { name: 'Library Description', type: 'text', value: s.descr, readOnly: true },
        { name: 'Keywords', type: 'text', value: s.tags, readOnly: true },
      ],
    },
    {
      name: 'Attributes',
      rows: [
        { name: 'Not in Schematic', type: 'bool', value: has('board_only'), readOnly: true },
        { name: 'Exclude From Position Files', type: 'bool', value: has('exclude_from_pos_files'), readOnly: true },
        { name: 'Exclude From Bill of Materials', type: 'bool', value: has('exclude_from_bom'), readOnly: true },
        { name: 'Do not Populate', type: 'bool', value: has('dnp'), readOnly: true },
      ],
    },
    {
      name: 'Overrides',
      rows: [
        { name: 'Exempt From Courtyard Requirement', type: 'bool', value: has('allow_missing_courtyard'), readOnly: true },
        { name: 'Clearance Override', type: 'length', value: m('clearance'), readOnly: true },
        { name: 'Solderpaste Margin Override', type: 'length', value: m('solder_paste_margin'), readOnly: true },
        { name: 'Solderpaste Margin Ratio Override', type: 'text', value: s.node.child('solder_paste_margin_ratio') ? String(m('solder_paste_margin_ratio')) : '', readOnly: true },
        { name: 'Zone Connection Style', type: 'choice', value: ({ 0: 'Not connected', 1: 'Thermal relief', 2: 'Solid' } as Record<number, string>)[m('zone_connect') ?? -1] ?? 'Inherited', choices: ['Inherited', 'Solid', 'Thermal relief', 'Not connected'], readOnly: true },
      ],
    },
  ];
  propGrid.show('Footprint', groups);
  refreshMessage();
}

/** 文件變了（開檔、精靈、編輯）：重建場景、屬性與訊息列；`fit` 時一併縮放到整個封裝。 */
function reload(fit: boolean): void {
  rebuildScene();
  if (fit) fitted = false;
  refreshProps();
  draw();
}

async function openWizard(): Promise<void> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title: 'Footprint Wizard (IPC-7351)', ok: 'Generate', cancel: 'Cancel' });
    const preset = new ChoiceCtrl(d, ['0402', '0603', '0805', '1206', '2512'], '0603');
    const nameCtrl = new TextCtrl(d, '');
    d.body.append(formGrid('auto 1fr', kdLabel('Chip Preset:'), preset.el, kdLabel('Custom Name:'), nameCtrl.el));
    if (!(await d.show())) return;
    doc = wizardChip(preset.value ?? '0603', nameCtrl.value?.trim() ? { name: nameCtrl.value.trim() } : undefined);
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

async function main(): Promise<void> {
  const settings = await openUserSettings(webos);
  const key = settings.define('footprint-editor.appearance', { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
  appearance = normalizeAppearance(settings.get(key));
  saveSettings = (v) => settings.set(key, JSON.parse(JSON.stringify(v)) as Record<string, unknown>);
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
  const menubar = new MenuBar(FPEDIT_MENUS, actions, FPEDIT_MENU_ACTIONS);
  const toolbar = new Toolbar(FPEDIT_TOOLBAR, actions, 'horizontal');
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
  selFilter = new SelectionFilter({ layout: FP_FILTER_LAYOUT, storageKey: 'webos.footprint-editor.selfilter', unsupported: ['tracks', 'vias', 'zones', 'dimensions', 'ruleAreas', 'locked', 'footprints', 'points', 'other'] });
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
  a('pcbnew.PadTool.placePad', () => {
    const n = doc.padNodes().length + 1;
    doc.addPad({ number: String(n), type: 'smd', shape: 'roundrect', at: { x: n * 1.2, y: 0 }, size: { x: 0.8, y: 0.9 }, roundrectRatio: 0.25 });
    generateCourtyard(doc, 0.25);
    reload(false);
  });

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
  toolbar.el.append(h('span', { class: 'fp-tb-spacer' }), gridSel, zoomSel, h('span', { class: 'fp-layer-wrap' }, layerChip, layerSel));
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
    toolbar.el,
    h('div', { class: 'kui-workspace' }, dock.left, h('div', { class: 'fp-stage' }, canvas), dock.right),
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
      doc = FootprintDoc.parse(raw);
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
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey)) {
      drag = { ...pos(e), cx: view.cx, cy: view.cy };
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pos(e);
    const { w, h: hh } = canvasSize();
    if (drag) {
      view = { ...view, cx: drag.cx - (p.x - drag.x) / view.scale, cy: drag.cy - (p.y - drag.y) / view.scale };
      draw();
    }
    const q = screenToWorld(view, w, hh, p);
    statusCoords.textContent = `X ${q.x.toFixed(4)}  Y ${q.y.toFixed(4)} mm`;
  });
  canvas.addEventListener('pointerup', () => {
    drag = null;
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
