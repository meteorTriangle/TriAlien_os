// 繪圖示範：以 @webos/gl2d 繪製 10 萬條線段（單一 instanced draw call）、R-tree 點選／框選、
// @webos/cmd 復原重做、@webos/worker 背景運算（進度＋取消）、@webos/geom（Clipper2）疊加，
// 以及 @webos/settings 的快捷鍵與主題。網址加上 ?bench=1 會自動跑 5 秒平移／縮放並把結果放在 window.__bench。
import './style.css';
import { clear, h } from '../../src/dom';
import { WebOS } from '../../src/sdk/client';
import { Scene, View2D, createCanvasAtlas, createRenderer, parseColor, unpackColor, type GlyphAtlas, type LineBatch, type Renderer2D } from '@webos/gl2d';
import { createGeom, type Geom } from '@webos/geom';
import { Settings, Shortcuts, Theme, comboText, eventCombo, settingsStorageKey, type ThemeMode } from '@webos/settings';
import { WorkerPool, isAbortError } from '@webos/worker';
import { DemoModel, WORLD } from './model';
import { runStress } from './stress';
import { buildGeomDemo, flat, groupRings, type GeomDemo } from './geomdemo';

interface BenchResult {
  done: boolean;
  fps?: number;
  frames?: number;
  ms?: number;
  frameMsP50?: number;
  frameMsP95?: number;
  frameMsMax?: number;
  cpuMsAvg?: number;
  syncFrameMs?: number;
  syncFrames?: number;
  syncFps?: number;
  renderer?: string;
  segments?: number;
  drawCalls?: number;
  instances?: number;
  canvas?: string;
  dpr?: number;
  error?: string;
}

declare global {
  interface Window {
    __bench?: BenchResult;
  }
}

const params = new URLSearchParams(location.search);
const BENCH = params.get('bench') === '1';
const SEGMENTS = Math.max(1, Math.min(1_000_000, Number(params.get('n')) || 100_000));

const webos = new WebOS();
const app = document.getElementById('app')!;

// ---- 設定、主題、快捷鍵 ----

function openStorage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

// 嵌入殼層時使用使用者專屬的設定（與殼層、其他 App 共用）；單獨開啟時用匿名設定。
async function currentUser(): Promise<string> {
  if (!webos.embedded) return 'anonymous';
  try {
    return (await Promise.race([webos.me(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))])).user_id;
  } catch {
    return 'anonymous';
  }
}

const settings = new Settings({
  storage: openStorage() ?? { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  storageKey: settingsStorageKey(await currentUser()),
});
settings.watch(window);
const theme = new Theme(settings, { root: document.documentElement, matchMedia: (q) => matchMedia(q) });
const shortcuts = new Shortcuts({ settings });

// ---- 場景資料 ----

const model = new DemoModel(SEGMENTS);
const view = new View2D({ minZoom: 0.01, maxZoom: 200 });
const scene = new Scene();
let renderer: Renderer2D | null = null;
let geom: Geom | null = null;
let geomDemo: GeomDemo | null = null;
let atlas: GlyphAtlas | null = null;
let showGeom = false;
let boxMode = false;
let continuous = BENCH;
let syncTiming = false;

interface Palette {
  groups: number[];
  select: number;
  border: number;
  fill: number;
  hit: number;
  outlineA: number;
  outlineB: number;
  text: number;
  clear: [number, number, number, number];
}

function palette(): Palette {
  const dark = theme.resolved === 'dark';
  const css = (v: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || fallback;
  const [r, g, b] = unpackColor(parseColor(css('--canvas-bg', dark ? '#0d1117' : '#ffffff')));
  return dark
    ? { groups: ['#60a5facc', '#4ade80cc', '#fbbf24cc'].map(parseColor), select: parseColor('#fb7185'), border: parseColor('#475569'), fill: parseColor('#60a5fa59'), hit: parseColor('#fb718573'), outlineA: parseColor('#4ade80'), outlineB: parseColor('#fbbf24'), text: parseColor('#e5e9f0'), clear: [r, g, b, 1] }
    : { groups: ['#2563ebbf', '#16a34abf', '#d97706bf'].map(parseColor), select: parseColor('#e11d48'), border: parseColor('#94a3b8'), fill: parseColor('#3b82f659'), hit: parseColor('#e11d4873'), outlineA: parseColor('#15803d'), outlineB: parseColor('#b45309'), text: parseColor('#1d2330'), clear: [r, g, b, 1] };
}

let segBatch: LineBatch | null = null;
let selBatch: LineBatch | null = null;
let rebuildAll = true;
let rebuildSel = true;
let geomLayerDirty = true;

function buildScene() {
  const pal = palette();
  if (renderer) renderer.clearColor = pal.clear;
  if (rebuildAll) {
    const base = scene.layer('segments', { order: 0 });
    segBatch ??= base.addLines({ widthUnit: 'screen', cap: 'flat' }, model.store.n);
    segBatch.clear();
    segBatch.reserve(model.store.liveCount);
    const s = model.store;
    const colors = pal.groups;
    for (let i = 0; i < s.n; i++) if (s.alive[i]) segBatch.add(s.x0[i], s.y0[i], s.x1[i], s.y1[i], 1, colors[s.group[i]]);
    const border = scene.layer('border', { order: -1 });
    if (border.lines.length === 0) border.addLines({ widthUnit: 'screen', cap: 'flat' });
    border.lines[0].clear();
    border.lines[0].addPolyline([0, 0, WORLD.w, 0, WORLD.w, WORLD.h, 0, WORLD.h], 1, pal.border, true);
    rebuildAll = false;
    rebuildSel = true;
  }
  if (rebuildSel) {
    const l = scene.layer('selection', { order: 10 });
    selBatch ??= l.addLines({ widthUnit: 'screen', cap: 'round' });
    selBatch.clear();
    const s = model.store;
    for (const id of model.selection) if (s.alive[id]) selBatch.add(s.x0[id], s.y0[id], s.x1[id], s.y1[id], 2.5, pal.select);
    rebuildSel = false;
  }
  const g = scene.layer('geom', { order: 20, visible: showGeom });
  g.visible = showGeom;
  if (geomLayerDirty && geomDemo) {
    for (const old of [...g.lines, ...g.polygons, ...g.texts]) renderer?.release(old);
    g.lines.length = 0;
    g.polygons.length = 0;
    g.texts.length = 0;
    const fill = g.addPolygons();
    const hit = g.addPolygons();
    const outline = g.addLines({ widthUnit: 'screen', cap: 'round' });
    for (const poly of groupRings(geomDemo.union)) fill.addPolygon(flat(poly.outer), pal.fill, poly.holes.map(flat));
    for (const poly of groupRings(geomDemo.intersection)) hit.addPolygon(flat(poly.outer), pal.hit, poly.holes.map(flat));
    for (const poly of groupRings(geomDemo.stroke)) fill.addPolygon(flat(poly.outer), pal.fill, poly.holes.map(flat));
    for (const p of [...geomDemo.a, ...geomDemo.b]) outline.addPolyline(flat(p), 1.5, pal.text, true);
    for (const p of geomDemo.grown) outline.addPolyline(flat(p), 2, pal.outlineA, true);
    for (const p of geomDemo.shrunk) outline.addPolyline(flat(p), 2, pal.outlineB, true);
    if (atlas) {
      const t = g.addText(atlas, 'screen');
      const cx = WORLD.w / 2;
      const cy = WORLD.h / 2;
      const size = GEOM_SIZE;
      t.addText('A', cx - size * 0.7, cy - size * 0.55, pal.text, { size: 16 });
      t.addText('B', cx + size * 0.95, cy + size * 0.1, pal.text, { size: 16 });
      t.addText('union (A + B)', cx - size * 0.7, cy + size * 0.62, pal.outlineA, { size: 14 });
      t.addText('offset +  /  -', cx + size * 0.2, cy - size * 0.75, pal.outlineB, { size: 14 });
      t.addText('open path offset (round caps)', cx - size * 1.1, cy + size * 1.2, pal.text, { size: 14 });
    }
    geomLayerDirty = false;
  }
}

const GEOM_SIZE = 900;

async function ensureGeom() {
  if (geomDemo) return;
  setMsg('載入 Clipper2（WASM）…');
  try {
    geom ??= await createGeom({ precision: 3 });
    geomDemo = buildGeomDemo(geom, WORLD.w / 2, WORLD.h / 2, GEOM_SIZE);
    try {
      atlas ??= createCanvasAtlas('system-ui, sans-serif', { fontPx: 40, spread: 6 });
    } catch {
      atlas = null; // 沒有 Canvas 2D：只是沒有文字標籤
    }
    geomLayerDirty = true;
    setMsg(`Clipper2：聯集面積 ${fmt(geomDemo.unionArea)}、交集面積 ${fmt(geomDemo.intersectionArea)}（世界單位²）`, 'ok');
  } catch (e) {
    setMsg(`無法載入 Clipper2：${e instanceof Error ? e.message : String(e)}`, 'err');
    showGeom = false;
    syncButtons();
  }
}

const fmt = (n: number) => Math.round(n).toLocaleString();

// ---- 版面 ----

const btn = (label: string, title: string, onclick: () => void) => h('button', { type: 'button', title, onclick }, label);
const bUndo = btn('↶ 復原', '復原（Ctrl+Z）', () => doUndo());
const bRedo = btn('↷ 重做', '重做（Ctrl+Shift+Z）', () => doRedo());
const bDelete = btn('🗑 刪除選取', '刪除選取（Delete）', () => cmdDelete());
const bMove = btn('⇥ 移動選取', '把選取的線段往右下移動 10（方向鍵；連續移動合成一步）', () => cmdMove(10, 10));
const bBox = btn('▭ 框選模式', '拖曳框選（也可以按住 Shift 拖曳）', () => {
  boxMode = !boxMode;
  syncButtons();
});
const bFit = btn('⤢ 符合視窗', '符合視窗（F）', () => cmdFit());
const bStress = btn('壓力測試 1000 步', '執行 1000 個操作，再復原 1000 步、重做 1000 步，逐步比對狀態', () => void stress());
const jobSize = h('select', { title: '背景運算的線段數（兩兩比對相交，O(n²)）' }, ...[5000, 20000, 40000].map((n) => h('option', { value: String(n), selected: n === 20000 }, `${n.toLocaleString()} 條`)));
const bJob = btn('▶ 背景運算', '在 Worker 中計算線段相交對數（有進度、可取消）', () => void runJob());
const bCancel = btn('■ 取消', '取消背景運算（Esc）', () => cancelJob());
const progress = h('progress', { max: 1, value: 0 });
const bGeom = btn('◈ 幾何疊加', 'Clipper2：聯集／交集／位移', () => void toggleGeom());
const countSel = h('select', { title: '重新產生線段' }, ...[10_000, 100_000, 200_000, 500_000].map((n) => h('option', { value: String(n), selected: n === SEGMENTS }, `${n.toLocaleString()} 條`)));
const bRegen = btn('重新產生', '以選擇的數量重新產生線段', () => regenerate(Number(countSel.value)));
const themeSel = h('select', { title: '主題' }, h('option', { value: 'auto' }, '自動'), h('option', { value: 'light' }, '淺色'), h('option', { value: 'dark' }, '深色'));
const bKeys = btn('⌨ 快捷鍵', '檢視與變更快捷鍵', () => toggleKeys());
const contBox = h('input', { type: 'checkbox', checked: continuous });
const syncBox = h('input', { type: 'checkbox' });

const canvas = h('canvas', { tabindex: '0', 'aria-label': '繪圖區' });
const marquee = h('div', { class: 'marquee', hidden: true });
const hud = h('div', { class: 'hud' });
const keysPanel = h('div', { class: 'keys', hidden: true });
const stage = h('div', { class: 'stage' }, canvas, marquee, hud, keysPanel);
const sFps = h('span', {});
const sSel = h('span', {});
const sHist = h('span', {});
const sMsg = h('span', { class: 'grow' });

app.append(
  h(
    'div',
    { class: 'toolbar' },
    bUndo,
    bRedo,
    h('span', { class: 'sep' }),
    bDelete,
    bMove,
    bBox,
    bFit,
    h('span', { class: 'sep' }),
    bStress,
    h('span', { class: 'sep' }),
    jobSize,
    bJob,
    bCancel,
    progress,
    h('span', { class: 'sep' }),
    bGeom,
    countSel,
    bRegen,
    h('span', { class: 'grow' }),
    h('label', { class: 'toggle', title: '持續繪製（量測 FPS 用）' }, contBox, '持續繪製'),
    h('label', { class: 'toggle', title: '每幀等 GPU 完成才計時（較準確、較慢）' }, syncBox, '同步計時'),
    themeSel,
    bKeys,
  ),
  stage,
  h('div', { class: 'statusbar' }, sFps, sSel, sHist, sMsg),
);

function setMsg(text: string, kind: 'ok' | 'err' | '' = '') {
  sMsg.textContent = text;
  sMsg.className = `grow ${kind}`;
}

// ---- 命令 ----

function cmdDelete(): boolean {
  if (!model.deleteSelected()) return false;
  setMsg(`已刪除；可用 Ctrl+Z 復原（${model.history.undoName}）`);
  return true;
}

function cmdMove(dx: number, dy: number): boolean {
  return model.moveSelected(dx, dy);
}

function cmdFit() {
  view.fitBounds({ minX: 0, minY: 0, maxX: WORLD.w, maxY: WORLD.h }, 24);
  requestRender();
}

function doUndo(): boolean {
  const name = model.history.undoName;
  const ok = model.history.undo();
  if (ok) setMsg(`已復原：${name}`);
  return ok;
}

function doRedo(): boolean {
  const name = model.history.redoName;
  const ok = model.history.redo();
  if (ok) setMsg(`已重做：${name}`);
  return ok;
}

function regenerate(n: number) {
  model.reset(n);
  if (segBatch) renderer?.release(segBatch);
  segBatch = null;
  scene.remove('segments');
  rebuildAll = true;
  cmdFit();
}

async function stress() {
  bStress.disabled = true;
  setMsg('壓力測試執行中…');
  await new Promise((r) => setTimeout(r, 30));
  const r = runStress(model, 1000);
  setMsg(r.ok ? `✓ ${r.message}` : `✗ ${r.message}`, r.ok ? 'ok' : 'err');
  bStress.disabled = false;
}

async function toggleGeom() {
  showGeom = !showGeom;
  if (showGeom) await ensureGeom();
  syncButtons();
  requestRender();
}

// ---- 背景運算 ----

let pool: WorkerPool | null = null;
let jobAbort: AbortController | null = null;

function getPool(): WorkerPool {
  pool ??= new WorkerPool({ size: 2, factory: () => new Worker(new URL('./heavy.worker.ts', import.meta.url), { type: 'module' }) });
  return pool;
}

async function runJob() {
  if (jobAbort) return;
  const coords = model.store.liveCoords(Number(jobSize.value));
  const n = coords.length / 4;
  const ac = new AbortController();
  jobAbort = ac;
  progress.value = 0;
  syncButtons();
  const t0 = performance.now();
  setMsg(`背景運算中：${n.toLocaleString()} 條線段（約 ${Math.round((n * (n - 1)) / 2e6)} M 對）…`);
  try {
    const r = await getPool().run<{ pairs: number; checked: number }>('pairs', { coords }, { transfer: [coords.buffer], signal: ac.signal, onProgress: (v) => (progress.value = Number(v)) });
    progress.value = 1;
    setMsg(`✓ 完成：${r.pairs.toLocaleString()} 對線段相交（檢查 ${r.checked.toLocaleString()} 對，${((performance.now() - t0) / 1000).toFixed(2)} 秒）`, 'ok');
  } catch (e) {
    if (isAbortError(e)) setMsg(`已取消（${((performance.now() - t0) / 1000).toFixed(2)} 秒；Worker：${pool?.stats.workers ?? 0} 個存活）`);
    else setMsg(`背景運算失敗：${e instanceof Error ? e.message : String(e)}`, 'err');
  } finally {
    jobAbort = null;
    syncButtons();
  }
}

function cancelJob(): boolean {
  if (!jobAbort) return false;
  jobAbort.abort();
  return true;
}

// ---- 快捷鍵 ----

const MOVE_STEP = 10;
function register() {
  const defs: { id: string; combo: string; title: string; handler: () => void | false; repeat?: boolean }[] = [
    { id: 'edit.undo', combo: 'Mod+Z', title: '復原', handler: () => void doUndo() },
    { id: 'edit.redo', combo: 'Mod+Shift+Z', title: '重做', handler: () => void doRedo() },
    { id: 'edit.redoAlt', combo: 'Mod+Y', title: '重做（另一組）', handler: () => void doRedo() },
    { id: 'edit.delete', combo: 'Delete', title: '刪除選取', handler: () => (cmdDelete() ? undefined : false) },
    { id: 'edit.selectAll', combo: 'Mod+A', title: '全選', handler: () => void (model.selectAll(), setMsg(`已選取 ${model.selection.size.toLocaleString()} 條`)) },
    { id: 'edit.moveLeft', combo: 'Left', title: '選取往左移', repeat: true, handler: () => (cmdMove(-MOVE_STEP, 0) ? undefined : false) },
    { id: 'edit.moveRight', combo: 'Right', title: '選取往右移', repeat: true, handler: () => (cmdMove(MOVE_STEP, 0) ? undefined : false) },
    { id: 'edit.moveUp', combo: 'Up', title: '選取往上移', repeat: true, handler: () => (cmdMove(0, -MOVE_STEP) ? undefined : false) },
    { id: 'edit.moveDown', combo: 'Down', title: '選取往下移', repeat: true, handler: () => (cmdMove(0, MOVE_STEP) ? undefined : false) },
    { id: 'view.fit', combo: 'F', title: '符合視窗', handler: () => void cmdFit() },
    { id: 'job.cancel', combo: 'Escape', title: '取消背景運算／清除選取', handler: () => {
        if (cancelJob()) return;
        if (model.selection.size === 0) return false;
        model.selection.clear();
      },
    },
  ];
  for (const d of defs) shortcuts.register({ id: d.id, combo: d.combo, title: d.title, repeat: d.repeat, handler: d.handler });
}
register();
shortcuts.attach(window);

let rebinding: { id: string; note: HTMLElement } | null = null;

function renderKeys() {
  clear(keysPanel);
  const note = h('div', { class: 'note' }, '點「變更」後按下新的組合鍵；Esc 取消。');
  keysPanel.append(h('h2', {}, '快捷鍵'));
  for (const id of shortcuts.ids()) {
    const def = shortcuts.def(id)!;
    const changed = shortcuts.binding(id) !== def.combo;
    keysPanel.append(
      h(
        'div',
        { class: 'row' },
        h('span', { class: 'title' }, def.title ?? id),
        h('kbd', {}, shortcuts.display(id) || '（無）'),
        btn('變更', '變更組合鍵', () => startRebind(id, note)),
        btn('重設', '還原為預設', () => shortcuts.resetBinding(id)),
        changed ? h('span', { class: 'muted' }, '•') : null,
      ),
    );
  }
  keysPanel.append(note, btn('關閉', '關閉', () => toggleKeys(false)));
}

function startRebind(id: string, note: HTMLElement) {
  rebinding = { id, note };
  note.className = 'note';
  note.textContent = `請按下「${shortcuts.def(id)?.title ?? id}」的新組合鍵…（Esc 取消）`;
}

// 變更組合鍵時以擷取階段攔截所有按鍵
addEventListener(
  'keydown',
  (ev) => {
    if (!rebinding) return;
    ev.preventDefault();
    ev.stopPropagation();
    const { id, note } = rebinding;
    if (ev.key === 'Escape') {
      rebinding = null;
      note.textContent = '已取消。';
      return;
    }
    const text = comboText(eventCombo(ev));
    if (!text) return; // 只按了修飾鍵
    const conflicts = shortcuts.conflictsFor(text, id);
    if (conflicts.length) {
      note.className = 'note err';
      note.textContent = `「${text}」已被「${conflicts.map((c) => shortcuts.def(c)?.title ?? c).join('、')}」使用，請換一組。`;
      return;
    }
    rebinding = null;
    shortcuts.setBinding(id, text);
  },
  true,
);
shortcuts.onChange(() => {
  if (!keysPanel.hidden && !rebinding) renderKeys();
});

function toggleKeys(open = keysPanel.hidden) {
  keysPanel.hidden = !open;
  if (open) renderKeys();
  else rebinding = null;
}

// ---- 互動：平移、縮放、點選、框選 ----

interface Drag {
  mode: 'pan' | 'box';
  x0: number;
  y0: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  additive: boolean;
}
let drag: Drag | null = null;

const local = (ev: PointerEvent | WheelEvent) => {
  const r = canvas.getBoundingClientRect();
  return { x: ev.clientX - r.left, y: ev.clientY - r.top };
};

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return;
  canvas.focus();
  const p = local(ev);
  drag = { mode: boxMode || ev.shiftKey ? 'box' : 'pan', x0: p.x, y0: p.y, lastX: p.x, lastY: p.y, moved: false, additive: ev.ctrlKey || ev.metaKey };
  canvas.setPointerCapture(ev.pointerId);
  canvas.classList.toggle('panning', drag.mode === 'pan');
});

canvas.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const p = local(ev);
  if (!drag.moved && Math.hypot(p.x - drag.x0, p.y - drag.y0) < 3) return;
  drag.moved = true;
  if (drag.mode === 'pan') {
    view.panBy(p.x - drag.lastX, p.y - drag.lastY);
    requestRender();
  } else {
    marquee.hidden = false;
    marquee.style.left = `${Math.min(drag.x0, p.x)}px`;
    marquee.style.top = `${Math.min(drag.y0, p.y)}px`;
    marquee.style.width = `${Math.abs(p.x - drag.x0)}px`;
    marquee.style.height = `${Math.abs(p.y - drag.y0)}px`;
  }
  drag.lastX = p.x;
  drag.lastY = p.y;
});

function endDrag(ev: PointerEvent) {
  if (!drag) return;
  const d = drag;
  drag = null;
  canvas.classList.remove('panning');
  marquee.hidden = true;
  const p = local(ev);
  if (d.mode === 'box' && d.moved) {
    const a = view.screenToWorld(d.x0, d.y0);
    const b = view.screenToWorld(p.x, p.y);
    const t0 = performance.now();
    const n = model.selectBox({ minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) }, d.additive);
    setMsg(`框選 ${n.toLocaleString()} 條（R-tree 查詢 ${(performance.now() - t0).toFixed(1)} ms）`);
  } else if (!d.moved) {
    const w = view.screenToWorld(p.x, p.y);
    const id = model.selectAt(w.x, w.y, view.pxToWorld(5), ev.ctrlKey || ev.metaKey || ev.shiftKey);
    setMsg(id >= 0 ? `選取線段 #${id}` : '沒有選到線段');
  }
  requestRender();
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

canvas.addEventListener(
  'wheel',
  (ev) => {
    ev.preventDefault();
    const p = local(ev);
    view.zoomAt(p.x, p.y, Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0015)));
    requestRender();
  },
  { passive: false },
);

// ---- 繪製迴圈與 FPS ----

let scheduled = false;
const frameTimes: number[] = [];
let lastCpu = 0;
let lastStats = { drawCalls: 0, instances: 0, uploadedBytes: 0 };
let benchHook: ((now: number) => boolean) | null = null;

function requestRender() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(frame);
}

function renderOnce(): void {
  if (!renderer) return;
  const size = renderer.resize();
  view.resize(size.width, size.height);
  buildScene();
  const t0 = performance.now();
  const st = renderer.render(scene, view);
  if (syncTiming) renderer.finish();
  lastCpu = syncTiming ? performance.now() - t0 : st.cpuMs;
  lastStats = st;
}

function frame(now: number) {
  scheduled = false;
  if (benchHook && !benchHook(now)) return;
  renderOnce();
  frameTimes.push(now);
  while (frameTimes.length && now - frameTimes[0] > 1000) frameTimes.shift();
  updateHud(now);
  if (continuous || benchHook || dirtyAfterFrame()) requestRender();
}

function dirtyAfterFrame(): boolean {
  return rebuildAll || rebuildSel || geomLayerDirty;
}

function updateHud(now: number) {
  const fps = frameTimes.length > 1 ? ((frameTimes.length - 1) * 1000) / (now - frameTimes[0]) : 0;
  const cont = continuous || benchHook !== null;
  hud.textContent = `${cont || drag ? `FPS ${fps.toFixed(0)}` : 'FPS（拖曳／縮放時量測）'}\n繪製 ${lastCpu.toFixed(2)} ms${syncTiming ? '（含 GPU）' : '（CPU 提交）'}\ndraw call ${lastStats.drawCalls} · 實例 ${lastStats.instances.toLocaleString()}\n上傳 ${(lastStats.uploadedBytes / 1048576).toFixed(1)} MB`;
}

function updateStatus() {
  sFps.textContent = `線段 ${model.store.liveCount.toLocaleString()}／${model.store.n.toLocaleString()}`;
  sSel.textContent = `選取 ${model.selection.size.toLocaleString()}`;
  sHist.textContent = `復原 ${model.history.undoDepth}／重做 ${model.history.redoDepth}${model.history.dirty ? '（未儲存）' : ''}`;
}

function syncButtons() {
  updateStatus();
  bUndo.disabled = !model.history.canUndo;
  bRedo.disabled = !model.history.canRedo;
  const hasSel = model.selection.size > 0;
  bDelete.disabled = !hasSel;
  bMove.disabled = !hasSel;
  bBox.classList.toggle('on', boxMode);
  canvas.classList.toggle('boxmode', boxMode);
  bGeom.classList.toggle('on', showGeom);
  bJob.disabled = jobAbort !== null;
  jobSize.disabled = jobAbort !== null;
  bCancel.disabled = jobAbort === null;
  progress.hidden = jobAbort === null && progress.value === 0;
}

model.onChange(() => {
  rebuildAll = true;
  syncButtons();
  requestRender();
});
model.selection.on(() => {
  rebuildSel = true;
  syncButtons();
  requestRender();
});
model.history.on(() => {
  syncButtons();
  requestRender();
});

contBox.addEventListener('change', () => {
  continuous = contBox.checked;
  requestRender();
});
syncBox.addEventListener('change', () => {
  syncTiming = syncBox.checked;
  requestRender();
});
themeSel.addEventListener('change', () => theme.setMode(themeSel.value as ThemeMode));
themeSel.value = theme.mode;
theme.on(() => {
  rebuildAll = true;
  geomLayerDirty = true;
  requestRender();
});
settings.on((c) => {
  if (c.key === 'ui.theme') themeSel.value = theme.mode;
});
new ResizeObserver(() => requestRender()).observe(stage);
addEventListener('pagehide', () => pool?.terminate());

// ---- 基準測試（?bench=1） ----

async function runBench() {
  const r: BenchResult = { done: false };
  window.__bench = r;
  try {
    if (!renderer) throw new Error('WebGL2 not available');
    cmdFit();
    renderOnce();
    renderer.finish(); // 暖機：著色器編譯與第一次上傳不計入
    const gl = renderer.gl;
    r.renderer = renderer.rendererInfo();
    r.segments = model.store.liveCount;
    r.canvas = `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`;
    r.dpr = renderer.dpr;
    const animate = (t: number) => {
      const z = 1 + 0.6 * Math.sin(t / 600);
      view.zoomAt(view.width / 2, view.height / 2, 1 + 0.004 * Math.cos(t / 600));
      view.panBy(8 * Math.cos(t / 250) * z, 5 * Math.sin(t / 310));
    };
    const dts: number[] = [];
    const cpus: number[] = [];
    // 第 1 階段：不等 rAF，連續「提交 + 讀回像素等 GPU 完成」（最多 60 幀或 8 秒），得到不受垂直同步限制的每幀耗時
    let total = 0;
    let n = 0;
    const tStart = performance.now();
    while (n < 60 && performance.now() - tStart < 8000) {
      animate(performance.now() + n * 16);
      const t0 = performance.now();
      renderOnce();
      cpus.push(lastCpu);
      renderer.finish();
      total += performance.now() - t0;
      n++;
    }
    r.syncFrames = n;
    r.cpuMsAvg = cpus.reduce((a, b) => a + b, 0) / cpus.length;
    r.syncFrameMs = total / n;
    r.syncFps = 1000 / r.syncFrameMs;
    // 第 2 階段：5 秒 rAF 動畫（平移＋縮放）
    await new Promise<void>((resolve) => {
      let start = -1;
      let prev = 0;
      benchHook = (now) => {
        if (start < 0) {
          start = now;
          prev = now;
        } else {
          dts.push(now - prev);
          prev = now;
        }
        if (now - start >= 5000) {
          benchHook = null;
          r.ms = now - start;
          resolve();
          return false;
        }
        animate(now);
        return true;
      };
      requestRender();
    });
    r.frames = dts.length;
    r.fps = (dts.length * 1000) / r.ms!;
    const sorted = [...dts].sort((a, b) => a - b);
    r.frameMsP50 = sorted[Math.floor(sorted.length * 0.5)];
    r.frameMsP95 = sorted[Math.floor(sorted.length * 0.95)];
    r.frameMsMax = sorted[sorted.length - 1];
    r.drawCalls = lastStats.drawCalls;
    r.instances = lastStats.instances;
  } catch (e) {
    r.error = e instanceof Error ? e.message : String(e);
  }
  r.done = true;
  hud.textContent = `bench: ${r.fps?.toFixed(1)} fps（rAF）· ${r.syncFrameMs?.toFixed(1)} ms/幀（同步）\n${r.renderer ?? ''}`;
  window.__bench = { ...r };
}

// ---- 啟動 ----

try {
  renderer = createRenderer(canvas);
} catch (e) {
  hud.textContent = `無法使用 WebGL2：${e instanceof Error ? e.message : String(e)}`;
  setMsg('這個瀏覽器或環境沒有 WebGL2，無法繪圖。', 'err');
  if (BENCH) window.__bench = { done: true, error: 'WebGL2 not available' };
}

syncButtons();
if (renderer) {
  const size = renderer.resize();
  view.resize(size.width, size.height);
  cmdFit();
  setMsg(`${model.store.n.toLocaleString()} 條線段：拖曳平移、滾輪縮放、Shift+拖曳框選（R-tree）。Ctrl+Z／Ctrl+Shift+Z 復原重做。`);
  if (BENCH) void runBench();
}

