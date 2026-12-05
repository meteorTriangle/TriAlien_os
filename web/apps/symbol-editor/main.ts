// 符號編輯器：編輯 .kicad_sym 符號庫。引擎在 @webos/sym-editor（所有修改可復原），本檔只負責畫面與互動。
// 繪圖用 2D canvas（原因見 docs/fragments/phase13-symbol-editor.md D13S-6）。
// 介面與 KiCad 10 的符號編輯器一致：選單、三條工具列與快捷鍵來自 @webos/kicad-ui（D12A-18）。
import './style.css';
import { fsApi } from '../../src/api';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, joinPath, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import type { Settings } from '@webos/settings';
import { openUserSettings } from '../shared/user-settings';
import type { WindowState } from '../../src/sdk/protocol';
import { alertDialog, choose, confirmDialog, promptDialog } from '../shared/dialog';
import { LibrarySet, SIDE_ANGLE, STROKE_TYPES, PIN_STYLES, PIN_TYPES, SymbolEditor, expandLibUri, libraryNameFromFile, readSymLibTable, newSymLibTable, registerLibrary, validSymbolName, type FieldInfo, type GraphicSpec, type ItemInfo, type ItemRef, type PinPatch, type Vec2 } from '@webos/sym-editor';
import { mcuPinList } from '../../packages/sym-editor/sample';
import { ActionManager, Dock, KICAD10_HOTKEYS, MenuBar, SYMEDIT_MENUS, SYMEDIT_MENU_ACTIONS, SYMEDIT_SCOPES, SYMEDIT_TOOLBARS, Toolbar, actionLabel, implementHotkeyDialogs, onReadOnlyVolume, symbolEditorTitle, symeditIncludes } from '@webos/kicad-ui';
import { Drafter, PIN_COLUMNS, TOOL_ACTIONS, buildScene, cellPatch, fitView, filterRows, graphicOps, hitTest, itemsInRect, nextPinNumber, pan, pinRows, sameRef, sceneBBox, sideFor, sideLabel, snap, sortRows, toScreen, toWorld, visibleItems, zoomAt, type DrawOp, type PinColumn, type Tool, type View } from './model';

const webos = new WebOS();
const app = document.getElementById('app')!;

// ---- 狀態 ----

interface OpenLib {
  name: string;
  path: string | null;
  ed: SymbolEditor;
  mtime: string;
  /** 在記憶體中新建、尚未存檔（不是從檔案開啟）。 */
  fresh: boolean;
}

const libs = new LibrarySet();
const open = new Map<string, OpenLib>();
let curLib: OpenLib | null = null;
let curSym = '';
/** 可寫的磁碟（啟動時向殼層查詢）；位於其他磁碟的符號庫在標題顯示 [Read Only Library]。 */
let writableVolumes: ReadonlySet<string> | null = null;
let unit = 1;
let bodyStyle = 1;
let selection: ItemRef[] = [];
let grid = 1.27;
let view: View = { cx: 0, cy: 0, scale: 12, w: 600, h: 400 };
let showHiddenPins = true;
let pinAngleOverride: number | null = null;
let sortKey: PinColumn | null = null;
let sortDir: 1 | -1 = 1;
let pinFilter = '';
let bottomTab: 'pins' | 'lint' = 'pins';
let message = '';
let libFilter = '';
const drafter = new Drafter();
let cursor: Vec2 = { x: 0, y: 0 };
const MAX_TABLE_ROWS = 600;
const tableLibs = new Map<string, string>(); // 庫表項目名稱 → 庫檔路徑

const drawStyle = { width: 0.254, fill: 'none' as 'none' | 'outline' | 'background' };

// ---- 版面 ----

const btn = (label: string, title: string, onclick: () => void, cls = ''): HTMLButtonElement => h('button', { type: 'button', title, class: cls, onclick }, label);
const banner = h('div', { class: 'banner error', hidden: true });
const tree = h('div', { class: 'tree', role: 'tree' });
const treeFilter = h('input', { type: 'search', placeholder: 'Filter', 'aria-label': '搜尋符號' });
const canvas = h('canvas', { class: 'canvas', tabindex: '0', 'aria-label': '符號畫布' });
const unitSel = h('select', { class: 'kui-tb-control', 'aria-label': 'Unit', title: 'Unit' });
const styleSel = h('select', { class: 'kui-tb-control', 'aria-label': 'Body Style', title: 'Body Style' });
const gridSel = h('select', { 'aria-label': '格點', title: '格點' }, ...['0.635', '1.27', '2.54'].map((g) => h('option', { value: g, selected: g === String(grid) }, `${g} mm`)));
const fillSel = h('select', { 'aria-label': '新圖形填色', title: '新畫的矩形、圓、弧、多段線的填色' }, ...[['none', '不填'], ['outline', '填線色'], ['background', '填背景色']].map(([v, l]) => h('option', { value: v }, l)));
const statusL = h('span', { class: 'grow' });
const statusR = h('span', { class: 'muted' });
const statusUnits = h('span', { class: 'muted' });
const side = h('div', { class: 'side-right' });
const bottom = h('div', { class: 'bottom' });
const libPanel = h('div', { class: 'side-left' });

let actions: ActionManager;
let menubar: MenuBar | undefined;
let dock: Dock;
// 預設單位與 KiCad 10 的符號編輯器相同（mils）
const display = { grid: true, units: 'mils' as 'mm' | 'mils' | 'in', hiddenFields: false, electricalTypes: false };

function build(): void {
  libPanel.append(h('div', { class: 'panel-head' }, h('span', { class: 'grow' }), btn('＋庫', '建立新符號庫（記憶體中，儲存時指定路徑）', () => void newLibrary()), btn('開啟…', '開啟 .kicad_sym 或 sym-lib-table', () => void openDialog())), treeFilter, tree);
  dock = new Dock('webos.symbol-editor.dock', [
    { id: 'libtree', title: 'Libraries', el: libPanel, side: 'left' },
    { id: 'properties', title: 'Properties', el: side, side: 'left' },
  ]);
  dock.onChange(() => {
    actions.notify();
    requestAnimationFrame(resize);
  });
  menubar = new MenuBar(SYMEDIT_MENUS, actions, SYMEDIT_MENU_ACTIONS);
  const top = new Toolbar(SYMEDIT_TOOLBARS.TOP_MAIN, actions, 'horizontal', { 'control.UnitSelector': () => unitSel, 'control.BodyStyleSelector': () => styleSel });
  const leftTb = new Toolbar(SYMEDIT_TOOLBARS.LEFT, actions, 'vertical');
  const rightTb = new Toolbar(SYMEDIT_TOOLBARS.RIGHT, actions, 'vertical');
  app.append(
    menubar.el,
    top.el,
    banner,
    h('div', { class: 'kui-workspace' }, dock.left, leftTb.el, h('div', { class: 'canvas-wrap' }, canvas), rightTb.el, dock.right),
    h('div', { class: 'statusbar' }, statusL, statusR, h('label', { class: 'inline muted' }, 'Grid ', gridSel), statusUnits),
  );
  treeFilter.addEventListener('input', () => {
    libFilter = treeFilter.value.trim().toLowerCase();
    renderTree();
  });
  unitSel.addEventListener('change', () => {
    unit = Number(unitSel.value);
    selection = [];
    refresh();
  });
  styleSel.addEventListener('change', () => {
    bodyStyle = Number(styleSel.value);
    selection = [];
    refresh();
  });
  gridSel.addEventListener('change', () => {
    grid = Number(gridSel.value);
    draw();
  });
  fillSel.addEventListener('change', () => {
    drawStyle.fill = fillSel.value as typeof drawStyle.fill;
  });
  setupCanvas();
  window.addEventListener('resize', () => resize());
  new ResizeObserver(() => resize()).observe(canvas.parentElement!);
}

// ---- 取得目前資料 ----

const ed = (): SymbolEditor | null => curLib?.ed ?? null;
const sym = (): string => (curLib && curLib.ed.has(curSym) ? curSym : '');

function items(): ItemInfo[] {
  const e = ed();
  return e && sym() ? e.items(curSym) : [];
}

const shown = (): ItemInfo[] => visibleItems(items(), unit, bodyStyle);

function showError(e: unknown): void {
  banner.hidden = false;
  clear(banner);
  banner.append(h('span', { class: 'grow' }, errorText(e)), btn('✕', '關閉', () => (banner.hidden = true), 'icon'));
}

/** 執行一個編輯操作：成功後重畫，失敗顯示訊息（引擎已還原）。 */
function run<T>(fn: () => T): T | undefined {
  try {
    banner.hidden = true;
    const r = fn();
    refresh();
    return r;
  } catch (e) {
    showError(e);
    refresh();
    return undefined;
  }
}

function undo(): void {
  const e = ed();
  if (!e) return;
  selection = [];
  run(() => e.undo());
}

function redo(): void {
  const e = ed();
  if (!e) return;
  selection = [];
  run(() => e.redo());
}

// ---- 檔案 ----

const decode = (b: ArrayBuffer): string => new TextDecoder('utf-8').decode(b);

function addLib(name: string, path: string | null, ed: SymbolEditor, mtime: string, fresh: boolean): OpenLib {
  let n = name;
  for (let i = 2; open.has(n); i++) n = `${name}_${i}`;
  const l: OpenLib = { name: n, path, ed, mtime, fresh };
  libs.adopt(n, ed);
  open.set(n, l);
  return l;
}

async function openFile(path: string): Promise<void> {
  const known = [...open.values()].find((l) => l.path === path);
  if (known) return selectSymbol(known, known.ed.names()[0] ?? '');
  const st = await fsApi.stat(path);
  const text = decode(await fsApi.read(path));
  const l = addLib(libraryNameFromFile(path), path, SymbolEditor.parse(text), st.mod_time, false);
  selectSymbol(l, l.ed.names()[0] ?? '');
}

async function newLibrary(): Promise<void> {
  const name = await promptDialog('新符號庫', '庫名稱（儲存時指定檔案路徑）', 'MyLib', { validate: (v) => (v.trim() === '' ? '名稱不可為空' : open.has(v.trim()) ? '已有同名的庫' : null) });
  if (!name) return;
  const l = addLib(name.trim(), null, SymbolEditor.create(), '', true);
  selectSymbol(l, '');
}

async function saveLib(l: OpenLib | null): Promise<void> {
  if (!l) return;
  try {
    const text = l.ed.serialize();
    let path = l.path;
    if (!path) {
      if (!webos.embedded) {
        download(`${l.name}.kicad_sym`, text);
        l.ed.markSaved();
        refresh();
        return;
      }
      const p = await promptDialog('儲存符號庫', '檔案路徑（例如 user:/libs/MyLib.kicad_sym）', `user:/${l.name}.kicad_sym`, { okLabel: '儲存', validate: (v) => (/^[a-z0-9_-]+:\/.+\.kicad_sym$/i.test(v.trim()) ? null : '路徑格式：<磁碟區>:/…/名稱.kicad_sym') });
      if (!p) return;
      path = p.trim();
    } else {
      const st = await fsApi.stat(path).catch(() => null);
      if (st && l.mtime && st.mod_time !== l.mtime && !(await confirmDialog('檔案已被修改', `「${baseName(path)}」在開啟後已被修改。要用目前的內容覆寫嗎？`, '覆寫', true))) return;
    }
    const fi = await fsApi.write(path, text, true);
    l.path = path;
    l.mtime = fi.mod_time;
    l.fresh = false;
    l.ed.markSaved();
    message = `已儲存 ${baseName(path)}`;
    refresh();
  } catch (e) {
    showError(`儲存失敗：${errorText(e)}`);
  }
}

function download(name: string, text: string): void {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
}

async function openDialog(): Promise<void> {
  const dir = curLib?.path ? parentOf(curLib.path) : 'user:/';
  let siblings: string[] = [];
  try {
    siblings = (await fsApi.list(dir)).filter((f) => !f.is_dir && /\.kicad_sym$/i.test(f.name) && ![...open.values()].some((l) => l.path === f.path)).map((f) => f.path);
  } catch {
    // 沒有權限或不是 WebOS 環境：只提供手動輸入
  }
  const choices = [{ label: '取消', value: '' }, { label: '輸入路徑…', value: '__path' }, ...siblings.slice(0, 8).map((p) => ({ label: baseName(p), value: p }))];
  const c = await choose('開啟符號庫', siblings.length ? `${dir} 裡的其他符號庫：` : '請輸入 .kicad_sym 或 sym-lib-table 的路徑', choices);
  if (!c) return;
  let path = c;
  if (c === '__path') {
    const p = await promptDialog('開啟', '路徑（.kicad_sym 或 sym-lib-table）', joinPath(dir, ''), { okLabel: '開啟' });
    if (!p) return;
    path = p.trim();
  }
  try {
    if (/sym-lib-table$/.test(path)) await openLibTable(path);
    else await openFile(path);
  } catch (e) {
    showError(`無法開啟「${path}」：${errorText(e)}`);
  }
}

/** 讀庫表，把項目列在庫樹（點擊才載入）；`${KIPRJMOD}` 解為庫表所在資料夾。 */
async function openLibTable(path: string): Promise<void> {
  const t = readSymLibTable(decode(await fsApi.read(path)));
  const dir = parentOf(path);
  for (const e of t.entries()) tableLibs.set(e.name, expandLibUri(e.uri, { KIPRJMOD: dir }));
  message = `庫表 ${baseName(path)}：${t.entries().length} 個庫`;
  renderTree();
  refreshStatus();
}

async function registerInTable(): Promise<void> {
  const l = curLib;
  if (!l?.path) return void showError('請先儲存符號庫');
  const tablePath = await promptDialog('加入庫表', 'sym-lib-table 的路徑（不存在則建立）', joinPath(parentOf(l.path), 'sym-lib-table'), { okLabel: '加入' });
  if (!tablePath) return;
  try {
    const exists = await fsApi.stat(tablePath).then(() => true, () => false);
    const t = exists ? readSymLibTable(decode(await fsApi.read(tablePath))) : newSymLibTable();
    registerLibrary(t, l.name, `\${KIPRJMOD}/${baseName(l.path)}`);
    await fsApi.write(tablePath, t.serialize(), true);
    message = `已更新 ${baseName(tablePath)}`;
    refreshStatus();
  } catch (e) {
    showError(errorText(e));
  }
}

// ---- 庫樹 ----

function selectSymbol(l: OpenLib, name: string): void {
  curLib = l;
  curSym = name;
  selection = [];
  drafter.cancel();
  unit = 1;
  bodyStyle = 1;
  refresh();
  fit();
}

function renderTree(): void {
  clear(tree);
  for (const [name, path] of tableLibs) {
    if (![...open.values()].some((l) => l.path === path) && !libFilter) {
      tree.append(h('div', { class: 'lib table', title: path }, h('span', { class: 'grow' }, `📚 ${name}`), btn('開啟', `開啟 ${path}`, () => void openFile(path).catch((e) => showError(e)))));
    }
  }
  for (const l of open.values()) {
    const e = l.ed;
    const head = h('div', { class: `lib${l === curLib ? ' current' : ''}`, draggable: 'false' }, h('span', { class: 'grow' }, `📘 ${l.name}${e.dirty ? ' *' : ''}`), btn('＋', '在這個庫新增符號', () => void newSymbol(l), 'icon'), btn('✕', '關閉這個庫', () => void closeLib(l), 'icon'));
    head.addEventListener('dragover', (ev) => ev.preventDefault());
    head.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const data = ev.dataTransfer?.getData('application/x-webos-symbol') ?? '';
      const [src, name] = data.split('\t');
      if (src && name) dropSymbol(src, name, l.name, ev.shiftKey);
    });
    tree.append(head);
    for (const n of e.names()) {
      if (libFilter && !n.toLowerCase().includes(libFilter)) continue;
      const parent = e.parentOf(n);
      const row = h('div', { class: `sym${l === curLib && n === curSym ? ' current' : ''}${parent ? ' derived' : ''}`, role: 'treeitem', draggable: 'true', title: parent ? `衍生自 ${parent}` : n, onclick: () => selectSymbol(l, n) }, parent ? `↳ ${n}` : n);
      row.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData('application/x-webos-symbol', `${l.name}\t${n}`);
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copyMove';
      });
      tree.append(row);
    }
  }
  if (open.size === 0 && tableLibs.size === 0) tree.append(h('div', { class: 'empty' }, '沒有開啟的符號庫'));
}

function dropSymbol(srcLib: string, name: string, dstLib: string, move: boolean): void {
  if (srcLib === dstLib && !move) return void showError('同一個庫內請用「複製」按鈕');
  run(() => {
    const dst = move ? libs.moveSymbol(srcLib, name, dstLib) : libs.copySymbol(srcLib, name, dstLib);
    const l = open.get(dstLib)!;
    selectSymbol(l, dst);
    message = `${move ? '已移動' : '已複製'}到 ${dstLib}：${dst}`;
  });
}

async function closeLib(l: OpenLib): Promise<void> {
  if (l.ed.dirty && !(await confirmDialog('尚未儲存', `「${l.name}」有未儲存的修改，仍要關閉嗎？`, '關閉', true))) return;
  open.delete(l.name);
  libs.close(l.name);
  if (curLib === l) {
    curLib = [...open.values()][0] ?? null;
    curSym = curLib?.ed.names()[0] ?? '';
  }
  refresh();
}

async function newSymbol(l: OpenLib): Promise<void> {
  const name = await promptDialog('新增符號', '符號名稱', 'NewSymbol', { validate: (v) => validSymbolName(v) ?? (l.ed.has(v) ? '已有同名的符號' : null) });
  if (!name) return;
  run(() => {
    l.ed.addSymbol({ name, reference: 'U', value: name, units: [{ unit: 1, bodyStyle: 1 }] });
    selectSymbol(l, name);
  });
}

// ---- 畫布 ----

const ctx = (): CanvasRenderingContext2D => canvas.getContext('2d')!;
let dpr = 1;

function resize(): void {
  const wrap = canvas.parentElement!;
  const w = Math.max(100, wrap.clientWidth);
  const hgt = Math.max(100, wrap.clientHeight);
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hgt * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${hgt}px`;
  view = { ...view, w, h: hgt };
  draw();
}

function fit(): void {
  view = fitView(sceneBBox(shown()), view.w, view.h);
  draw();
}

const COLORS = { bg: '#ffffff', grid: '#d9dee8', axis: '#9aa6bd', body: '#840000', fill: '#ffffc2', pin: '#840000', pinName: '#006464', pinNum: '#a90000', text: '#222222', sel: '#2563eb', conn: '#d97706', preview: '#2563eb' };

function drawOps(c: CanvasRenderingContext2D, ops: DrawOp[], opts: { color?: string; selectedOnly?: boolean; dim?: boolean } = {}): void {
  const isSel = (r?: ItemRef): boolean => !!r && selection.some((s) => sameRef(s, r));
  for (const op of ops) {
    const sel = isSel(op.ref);
    if (opts.selectedOnly && !sel) continue;
    const color = opts.color ?? (sel ? COLORS.sel : op.op === 'text' ? (op.role === 'pin-name' ? COLORS.pinName : op.role === 'pin-number' ? COLORS.pinNum : COLORS.text) : op.op === 'path' && op.role === 'pin' ? COLORS.pin : COLORS.body);
    if (op.op === 'text') {
      const p = toScreen(view, op.at);
      c.save();
      c.translate(p.x, p.y);
      if (op.rot === 90) c.rotate(-Math.PI / 2);
      c.fillStyle = color;
      c.textAlign = op.align;
      c.textBaseline = 'middle';
      c.font = `${Math.max(6, op.size * view.scale * 0.8)}px sans-serif`;
      c.fillText(op.text, 0, 0);
      c.restore();
      continue;
    }
    c.beginPath();
    if (op.op === 'circle') {
      const p = toScreen(view, op.c);
      c.arc(p.x, p.y, Math.max(0.5, op.r * view.scale), 0, Math.PI * 2);
    } else {
      op.pts.forEach((pt, i) => {
        const s = toScreen(view, pt);
        if (i === 0) c.moveTo(s.x, s.y);
        else c.lineTo(s.x, s.y);
      });
      if (op.closed) c.closePath();
    }
    if (op.fill !== 'none' && !opts.selectedOnly) {
      c.fillStyle = op.fill === 'background' ? COLORS.fill : color;
      c.fill();
    }
    c.lineWidth = Math.max(1, op.width * view.scale) + (sel ? 1.5 : 0);
    c.strokeStyle = color;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.setLineDash(op.dash.map((d) => d * view.scale * 0.5));
    c.stroke();
    c.setLineDash([]);
  }
}

function draw(): void {
  const c = ctx();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = COLORS.bg;
  c.fillRect(0, 0, view.w, view.h);
  // 格點（太密時略過）
  const g = !display.grid ? 0 : view.scale * grid >= 6 ? grid : view.scale * grid * 2 >= 6 ? grid * 2 : 0;
  if (g > 0) {
    const a = toWorld(view, { x: 0, y: view.h });
    const b = toWorld(view, { x: view.w, y: 0 });
    c.fillStyle = COLORS.grid;
    for (let x = Math.ceil(a.x / g) * g; x <= b.x; x += g) for (let y = Math.ceil(a.y / g) * g; y <= b.y; y += g) {
      const s = toScreen(view, { x, y });
      c.fillRect(s.x - 0.5, s.y - 0.5, 1.2, 1.2);
    }
  }
  const o = toScreen(view, { x: 0, y: 0 });
  c.strokeStyle = COLORS.axis;
  c.lineWidth = 1;
  c.beginPath();
  c.moveTo(o.x - 8, o.y);
  c.lineTo(o.x + 8, o.y);
  c.moveTo(o.x, o.y - 8);
  c.lineTo(o.x, o.y + 8);
  c.stroke();

  const e = ed();
  if (e && sym()) {
    const p = e.props(curSym);
    const list = shown();
    const ops = buildScene(list, { nameOffset: p.pinNamesOffset, hidePinNames: p.pinNamesHidden, hidePinNumbers: p.pinNumbersHidden, showHiddenPins });
    drawOps(c, ops);
    // 腳位連線端
    c.fillStyle = COLORS.conn;
    for (const i of list) {
      if (i.kind !== 'pin') continue;
      const s = toScreen(view, i.pin.at);
      c.fillRect(s.x - 2.5, s.y - 2.5, 5, 5);
    }
    if (display.electricalTypes) drawPinTypes(c, list);
    drawFieldsPreview(c, e);
  }
  if (drafter.active) {
    const pv = drafter.preview(cursor, drawStyle);
    if (pv) drawOps(c, graphicOpsOf(pv), { color: COLORS.preview });
    for (const pt of drafter.points) {
      const s = toScreen(view, pt);
      c.fillStyle = COLORS.preview;
      c.fillRect(s.x - 3, s.y - 3, 6, 6);
    }
  }
  if (marquee) {
    const a = toScreen(view, marquee.a);
    const b = toScreen(view, marquee.b);
    c.strokeStyle = COLORS.sel;
    c.setLineDash([4, 3]);
    c.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    c.setLineDash([]);
  }
}

const graphicOpsOf = (g: GraphicSpec): DrawOp[] => graphicOps(g);

/** View → Show Pin Electrical Types：在腳位的連接端外側標出電氣類型。 */
function drawPinTypes(c: CanvasRenderingContext2D, list: ItemInfo[]): void {
  c.fillStyle = '#1f5fbf';
  c.font = `${Math.max(7, 0.9 * view.scale)}px sans-serif`;
  c.textBaseline = 'middle';
  for (const i of list) {
    if (i.kind !== 'pin') continue;
    const s = toScreen(view, i.pin.at);
    const a = ((i.pin.angle % 360) + 360) % 360;
    // 腳位朝向是從連接端指向本體；類型標在連接端的另一側
    c.textAlign = a === 0 ? 'right' : a === 180 ? 'left' : 'center';
    const dx = a === 0 ? -6 : a === 180 ? 6 : 0;
    const dy = a === 90 ? 8 : a === 270 ? -8 : 0;
    c.fillText(i.pin.type, s.x + dx, s.y + dy);
  }
}

/** 欄位文字（Reference／Value）的位置示意。 */
function drawFieldsPreview(c: CanvasRenderingContext2D, e: SymbolEditor): void {
  for (const f of e.fields(curSym)) {
    if ((f.hidden && !display.hiddenFields) || f.value === '') continue;
    const s = toScreen(view, f.at);
    c.fillStyle = f.hidden ? '#a3aab8' : '#6b7385';
    c.font = `${Math.max(6, f.size * view.scale * 0.8)}px sans-serif`;
    c.textBaseline = 'middle';
    c.textAlign = f.justify.includes('right') ? 'right' : f.justify.includes('left') ? 'left' : 'center';
    c.fillText(f.value, s.x, s.y);
  }
}

// ---- 畫布互動 ----

let marquee: { a: Vec2; b: Vec2 } | null = null;
let drag: { start: Vec2; last: Vec2; moved: boolean } | null = null;
let panning: { x: number; y: number } | null = null;

const worldOf = (ev: MouseEvent): Vec2 => {
  const r = canvas.getBoundingClientRect();
  return toWorld(view, { x: ev.clientX - r.left, y: ev.clientY - r.top });
};

function setupCanvas(): void {
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const r = canvas.getBoundingClientRect();
    view = zoomAt(view, { x: ev.clientX - r.left, y: ev.clientY - r.top }, ev.deltaY < 0 ? 1.15 : 1 / 1.15);
    draw();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (ev) => {
    canvas.focus();
    canvas.setPointerCapture(ev.pointerId);
    if (ev.button === 1 || ev.button === 2 || ev.altKey) {
      if (ev.button === 2 && drafter.active) return void finishDrawing();
      panning = { x: ev.clientX, y: ev.clientY };
      return;
    }
    if (ev.button !== 0 || !sym()) return;
    const p = snap(worldOf(ev), grid);
    if (drafter.tool === 'select') {
      const hit = hitTest(shown(), worldOf(ev), 6 / view.scale);
      if (hit) {
        if (!selection.some((s) => sameRef(s, hit.ref))) selection = ev.shiftKey ? [...selection, hit.ref] : [hit.ref];
        else if (ev.shiftKey) selection = selection.filter((s) => !sameRef(s, hit.ref));
        drag = { start: p, last: p, moved: false };
        refreshSelection();
      } else {
        if (!ev.shiftKey) selection = [];
        marquee = { a: worldOf(ev), b: worldOf(ev) };
        refreshSelection();
      }
      return;
    }
    if (drafter.tool === 'pin') return void placePin(p);
    if (drafter.tool === 'delete') {
      // KiCad 的 Interactive Delete Tool：點到的項目直接刪除
      const hit = hitTest(shown(), worldOf(ev), 6 / view.scale);
      const e = ed();
      if (hit && e) {
        selection = [];
        run(() => e.removeItems([hit.ref]));
      }
      return;
    }
    const g = drafter.click(p, drawStyle);
    if (g) void commitGraphic(g);
    else draw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (panning) {
      view = pan(view, ev.clientX - panning.x, ev.clientY - panning.y);
      panning = { x: ev.clientX, y: ev.clientY };
      return draw();
    }
    cursor = snap(worldOf(ev), grid);
    const rc = canvas.getBoundingClientRect();
    lastMouse = { x: ev.clientX - rc.left, y: ev.clientY - rc.top };
    if (marquee) {
      marquee.b = worldOf(ev);
    } else if (drag) {
      const dx = round(cursor.x - drag.last.x);
      const dy = round(cursor.y - drag.last.y);
      if (dx !== 0 || dy !== 0) {
        const e = ed()!;
        try {
          if (!drag.moved) e.history.begin('move');
          drag.moved = true;
          e.moveItems(selection, dx, dy);
          drag.last = cursor;
        } catch (err) {
          e.history.rollback();
          drag = null;
          showError(err);
        }
      }
    }
    refreshStatus();
    draw();
  });
  canvas.addEventListener('pointerup', (ev) => {
    panning = null;
    if (drag) {
      if (drag.moved) ed()!.history.commit();
      drag = null;
      refresh();
    }
    if (marquee) {
      const list = itemsInRect(shown(), marquee.a, worldOf(ev));
      selection = list.map((i) => i.ref);
      marquee = null;
      refreshSelection();
    }
  });
  canvas.addEventListener('dblclick', () => {
    if (drafter.tool === 'polyline' || drafter.tool === 'polygon') finishDrawing();
  });
}

const round = (v: number): number => Math.round(v * 1e6) / 1e6;

function finishDrawing(): void {
  const g = drafter.finish(drawStyle);
  if (g) void commitGraphic(g);
  else draw();
}

async function commitGraphic(g: GraphicSpec): Promise<void> {
  const e = ed();
  if (!e || !sym()) return;
  if (g.kind === 'text') {
    const t = await promptDialog('文字', '文字內容', '', { validate: (v) => (v === '' ? '不可為空' : null) });
    if (!t) return draw();
    g = { ...g, text: t };
  }
  const where = { unit: unit, bodyStyle };
  const r = run(() => e.addGraphic(curSym, g, where));
  if (r) selection = [r];
  refresh();
}

function placePin(p: Vec2): void {
  const e = ed();
  if (!e) return;
  const body = sceneBBox(shown().filter((i) => i.kind === 'graphic' && i.graphic.kind === 'rectangle'));
  const angle = pinAngleOverride ?? SIDE_ANGLE[sideFor(p, body)];
  const r = run(() => e.addPin(curSym, { number: nextPinNumber(items()), name: '', type: 'passive', at: p, angle, length: 2.54 }, { unit, bodyStyle }));
  if (r) selection = [r];
  refresh();
}

function setTool(t: Tool): void {
  drafter.setTool(t);
  pinAngleOverride = null;
  canvas.classList.toggle('crosshair', t !== 'select');
  actions.notify();
  renderSide();
  refreshStatus();
  draw();
}

// ---- 鍵盤 ----

function selectionCenter(): Vec2 {
  const list = items().filter((i) => selection.some((s) => sameRef(s, i.ref)));
  const b = sceneBBox(list);
  return snap({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }, grid);
}

// ---- KiCad 動作（選單、工具列、快捷鍵） ----

const MENU_LABEL = new Map(Object.entries(SYMEDIT_MENU_ACTIONS).map(([path, id]) => [id, path.replace(/\//g, ' → ')]));

function setupActions(settings: Settings): void {
  actions = new ActionManager({
    hotkeys: KICAD10_HOTKEYS,
    scopes: SYMEDIT_SCOPES,
    include: symeditIncludes,
    settings,
    blocked: () => !!document.querySelector('dialog[open]') || !!menubar?.isOpen,
    onUnsupported: (id) => {
      const k = actions.keyText(id);
      message = `尚未支援：${MENU_LABEL.get(id) ?? actionLabel(id)}${k ? `（${k}）` : ''}`;
      refreshStatus();
    },
  });
  // EDA 全螢幕＋Keyboard Lock（殼層標題列的 ⛶）：鎖定時 Ctrl+W 等保留鍵直接使用
  if (webos.embedded) webos.on('window', (d) => actions.setKeyboardLocked((d as WindowState).keyboardLocked === true));
  // Preferences（Ctrl+,）的 Hotkeys 頁與 List Hotkeys（Ctrl+F1）：自訂的快捷鍵存在使用者設定，與原理圖編輯器共用
  implementHotkeyDialogs(actions, {
    editor: 'Symbol Editor',
    settings,
    menus: SYMEDIT_MENUS,
    menuActions: SYMEDIT_MENU_ACTIONS,
    notify: (t) => {
      message = t;
      refreshStatus();
    },
    onClose: () => canvas.focus(),
  });
  const a = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean): void => void actions.implement(id, { run, enabled, checked });
  const hasSym = (): boolean => !!sym();
  const hasSel = (): boolean => selection.length > 0;
  const hasLib = (): boolean => !!curLib;
  const zoomBy = (f: number, at?: Vec2): void => {
    view = zoomAt(view, at ?? { x: view.w / 2, y: view.h / 2 }, f);
    draw();
  };

  for (const [tool, id] of TOOL_ACTIONS) a(id, () => setTool(tool), tool === 'select' ? undefined : hasSym, () => drafter.tool === tool);
  a('common.Interactive.cancel', () => {
    if (drafter.active) drafter.cancel();
    else if (drafter.tool !== 'select') return setTool('select');
    else selection = [];
    refresh();
  });
  a('common.Interactive.finish', finishDrawing);
  a('common.Control.cursorDblClick', finishDrawing);
  a('common.Control.cursorClick', () => {
    if (drafter.tool === 'select' || !sym()) return;
    if (drafter.tool === 'pin') return placePin(cursor);
    const g = drafter.click(cursor, drawStyle);
    if (g) void commitGraphic(g);
    else draw();
  });

  // File
  a('common.Control.newLibrary', () => void newLibrary());
  a('common.Control.addLibrary', () => void openDialog());
  a('eeschema.SymbolLibraryControl.newSymbol', () => void newSymbol(curLib!), hasLib);
  a('common.Control.save', () => void saveLib(curLib), hasLib);
  a('common.Control.saveAll', () => void saveAll(), () => [...open.values()].some((l) => l.ed.dirty || !l.path));
  a('eeschema.SymbolLibraryControl.saveLibraryAs', () => void saveLibAs(curLib!), hasLib);
  a('common.Control.revert', () => void revertLib(curLib!), () => !!curLib?.path && curLib.ed.dirty);
  a('eeschema.SymbolLibraryControl.exportSymbolView', exportPng, hasSym);
  a('eeschema.InteractiveEdit.symbolProperties', () => dock.show('properties', true), hasSym);
  a('common.Control.quit', () => void quit(), () => webos.embedded);
  a('common.Control.close', () => void quit(), () => webos.embedded);

  // Edit
  a('common.Interactive.undo', undo, () => !!ed()?.canUndo);
  a('common.Interactive.redo', redo, () => !!ed()?.canRedo);
  a('common.Interactive.delete', () => {
    const e = ed()!;
    const refs = selection;
    selection = [];
    run(() => e.removeItems(refs));
  }, hasSel);
  a('common.Interactive.duplicate', () => {
    const refs = run(() => ed()!.copyItems(selection, { unit, bodyStyle }, { x: grid * 2, y: -grid * 2 }));
    if (refs) selection = refs;
    refresh();
  }, hasSel);
  a('common.Interactive.selectAll', () => {
    selection = shown().map((i) => i.ref);
    refreshSelection();
  }, hasSym);
  a('common.Interactive.unselectAll', () => {
    selection = [];
    refreshSelection();
  }, hasSel);
  a('eeschema.InteractiveEdit.pinTable', () => openToolDialog('pins'), hasSym);
  a('eeschema.InteractiveEdit.properties', () => dock.show('properties', true), hasSym);
  const rotate = (deg: number) => () => {
    if (drafter.tool === 'pin') {
      pinAngleOverride = (((pinAngleOverride ?? 0) + deg) % 360 + 360) % 360;
      return refreshStatus();
    }
    if (selection.length) run(() => ed()!.rotateItems(selection, deg, selectionCenter()));
  };
  const canTransform = (): boolean => hasSel() || drafter.tool === 'pin';
  a('eeschema.InteractiveEdit.rotateCCW', rotate(90), canTransform);
  a('eeschema.InteractiveEdit.rotateCW', rotate(-90), canTransform);
  // KiCad：Mirror Horizontally（X）＝左右翻轉；Mirror Vertically（Y）＝上下翻轉
  a('eeschema.InteractiveEdit.mirrorH', () => void run(() => ed()!.mirrorItems(selection, 'horizontal', selectionCenter().x)), hasSel);
  a('eeschema.InteractiveEdit.mirrorV', () => void run(() => ed()!.mirrorItems(selection, 'vertical', selectionCenter().y)), hasSel);
  // 方向鍵：有選取時以格點移動（KiCad 在移動工具中的行為），否則不動
  const nudge = (dx: number, dy: number) => () => {
    if (selection.length) run(() => ed()!.moveItems(selection, dx * grid, dy * grid));
  };
  a('common.Control.cursorLeft', nudge(-1, 0));
  a('common.Control.cursorRight', nudge(1, 0));
  a('common.Control.cursorUp', nudge(0, 1));
  a('common.Control.cursorDown', nudge(0, -1));

  // View
  a('common.Control.showLibraryTree', () => dock.toggle('libtree'), undefined, () => dock.isVisible('libtree'));
  a('common.Control.showProperties', () => dock.toggle('properties'), undefined, () => dock.isVisible('properties'));
  a('common.Control.zoomInCenter', () => zoomBy(1.3));
  a('common.Control.zoomOutCenter', () => zoomBy(1 / 1.3));
  a('common.Control.zoomIn', () => zoomBy(1.3, lastMouse ?? undefined));
  a('common.Control.zoomOut', () => zoomBy(1 / 1.3, lastMouse ?? undefined));
  a('common.Control.zoomFitScreen', fit);
  a('common.Control.zoomFitObjects', fit);
  a('common.Control.zoomRedraw', draw);
  const toggle = (get: () => boolean, set: (v: boolean) => void) => ({ run: () => (set(!get()), draw()), checked: get });
  actions.implement('eeschema.SymbolLibraryControl.showHiddenPins', toggle(() => showHiddenPins, (v) => (showHiddenPins = v)));
  actions.implement('eeschema.SymbolLibraryControl.showHiddenFields', toggle(() => display.hiddenFields, (v) => (display.hiddenFields = v)));
  actions.implement('eeschema.SymbolLibraryControl.showElectricalTypes', toggle(() => display.electricalTypes, (v) => (display.electricalTypes = v)));
  actions.implement('common.Control.toggleGrid', toggle(() => display.grid, (v) => (display.grid = v)));
  const units = { 'common.Control.metricUnits': 'mm', 'common.Control.mils': 'mils', 'common.Control.imperialUnits': 'in' } as const;
  for (const [id, u] of Object.entries(units)) a(id, () => setUnits(u), undefined, () => display.units === u);
  a('common.Control.toggleUnits', () => setUnits(display.units === 'mm' ? 'mils' : 'mm'));
  a('common.Control.cursorSmallCrosshairs', () => undefined, undefined, () => true);

  // Inspect
  a('common.Control.showDatasheet', showDatasheet, () => !!datasheetUrl());
  a('eeschema.InspectionTool.checkSymbol', () => openToolDialog('lint'), hasSym);
  actions.attach(window);
}

function setUnits(u: typeof display.units): void {
  display.units = u;
  statusUnits.textContent = u;
  for (const o of gridSel.options) o.textContent = fmtLen(Number(o.value)) + (u === 'mils' ? ' mil' : ` ${u}`);
  actions.notify();
  refreshStatus();
}

/** 以目前單位顯示長度（內部一律 mm）。 */
function fmtLen(mm: number): string {
  if (display.units === 'mils') return (mm / 0.0254).toFixed(0);
  if (display.units === 'in') return (mm / 25.4).toFixed(4);
  return mm.toFixed(2);
}

let lastMouse: Vec2 | null = null;

function datasheetUrl(): string | null {
  const e = ed();
  if (!e || !sym()) return null;
  const v = e.field(curSym, 'Datasheet')?.value.trim() ?? '';
  return /^https?:\/\//i.test(v) ? v : null;
}

function showDatasheet(): void {
  const u = datasheetUrl();
  if (u) window.open(u, '_blank', 'noopener,noreferrer');
}

function exportPng(): void {
  canvas.toBlob((b) => {
    if (!b) return;
    const a = h('a', { href: URL.createObjectURL(b), download: `${curSym || 'symbol'}.png`, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
  }, 'image/png');
}

async function saveAll(): Promise<void> {
  for (const l of [...open.values()]) if (l.ed.dirty || !l.path) await saveLib(l);
}

async function saveLibAs(l: OpenLib): Promise<void> {
  const p = await promptDialog('Save Library As', '新的檔案路徑（例如 user:/libs/MyLib.kicad_sym）', l.path ?? `user:/${l.name}.kicad_sym`, { okLabel: '儲存', validate: (v) => (/^[a-z0-9_-]+:\/.+\.kicad_sym$/i.test(v.trim()) ? null : '路徑格式：<磁碟區>:/…/名稱.kicad_sym') });
  if (!p) return;
  l.path = p.trim();
  l.mtime = '';
  await saveLib(l);
}

async function revertLib(l: OpenLib): Promise<void> {
  if (!l.path || !(await confirmDialog('Revert', `放棄「${l.name}」未儲存的修改，重新讀取檔案？`, '重新讀取', true))) return;
  try {
    const st = await fsApi.stat(l.path);
    const fresh = SymbolEditor.parse(decode(await fsApi.read(l.path)));
    l.ed = fresh;
    l.mtime = st.mod_time;
    libs.close(l.name);
    libs.adopt(l.name, fresh);
    selection = [];
    message = `已重新讀取 ${baseName(l.path)}`;
    refresh();
  } catch (e) {
    showError(e);
  }
}

async function quit(): Promise<void> {
  const dirty = [...open.values()].filter((l) => l.ed.dirty);
  if (dirty.length && !(await confirmDialog('尚未儲存', `${dirty.map((l) => l.name).join('、')} 有未儲存的修改，仍要關閉嗎？`, '關閉', true))) return;
  closing = true;
  await webos.close().catch(() => undefined);
}

let closing = false;

// ---- 右側：符號屬性與選取項目 ----

const input = (value: string, onchange: (v: string) => void, attrs: Record<string, string> = {}): HTMLInputElement => {
  const i = h('input', { type: 'text', value, spellcheck: 'false', ...attrs });
  i.addEventListener('change', () => onchange(i.value));
  return i;
};

const check = (checked: boolean, onchange: (v: boolean) => void, label: string): HTMLLabelElement => {
  const c = h('input', { type: 'checkbox', checked });
  c.addEventListener('change', () => onchange(c.checked));
  return h('label', { class: 'inline' }, c, label);
};

const select = (options: readonly string[], value: string, onchange: (v: string) => void): HTMLSelectElement => {
  const s = h('select', {}, ...options.map((o) => h('option', { value: o, selected: o === value }, o)));
  s.addEventListener('change', () => onchange(s.value));
  return s;
};

function renderSide(): void {
  clear(side);
  const e = ed();
  if (!e || !sym()) return void side.append(h('div', { class: 'empty' }, '選取左側的符號，或「＋」新增'));
  const name = curSym;
  if (['rectangle', 'circle', 'arc', 'polyline', 'polygon', 'bezier', 'line'].includes(drafter.tool)) {
    const width = h('input', { type: 'text', value: String(drawStyle.width), size: '6', 'aria-label': '線寬' });
    width.addEventListener('change', () => {
      const n = Number(width.value);
      if (Number.isFinite(n) && n >= 0) drawStyle.width = n;
      else width.value = String(drawStyle.width);
    });
    fillSel.value = drawStyle.fill;
    side.append(h('section', { class: 'sec' }, h('h3', {}, '繪圖預設'), h('div', { class: 'row' }, h('span', { class: 'lbl' }, '線寬 (mm)'), width), h('div', { class: 'row' }, h('span', { class: 'lbl' }, '填色'), fillSel)));
  }
  const props = e.props(name);
  const derived = e.parentOf(name);
  const sec = (title: string, ...kids: (Node | null)[]) => h('section', { class: 'sec' }, h('h3', {}, title), ...kids);

  // 符號操作
  side.append(
    sec(
      `符號：${name}`,
      h('div', { class: 'row wrap' }, btn('複製', '複製符號', () => void symbolAction('copy')), btn('更名', '更名符號', () => void symbolAction('rename')), btn('衍生', '建立衍生符號（extends）', () => void symbolAction('derive')), btn('刪除', '刪除符號', () => void symbolAction('delete'), 'danger')),
      derived ? h('div', { class: 'row' }, h('span', { class: 'muted' }, `衍生自 ${derived}（圖形與腳位唯讀）`), btn('展開', '展開成獨立符號', () => run(() => e.flattenSymbol(name)))) : null,
      h('div', { class: 'row wrap' }, btn('移到庫…', '移動或複製到另一個已開啟的庫', () => void symbolAction('move')), btn('加入庫表…', '把目前的庫登錄到 sym-lib-table', () => void registerInTable())),
    ),
  );

  // 單元／body style
  const units = e.units(name);
  side.append(
    sec(
      '單元與 Body style',
      h('div', { class: 'row wrap' }, btn('新增單元', '新增一個單元（複製目前單元的圖形）', () => run(() => void (unit = e.addUnit(name, { copyFrom: unit }))), ''), btn('刪除單元', '刪除目前單元', () => run(() => { e.removeUnit(name, unit); unit = Math.max(1, unit - 1); }))),
      h('div', { class: 'row' }, h('span', {}, `單元 ${unit} 名稱`), input(e.unitName(name, unit) ?? '', (v) => run(() => e.setUnitName(name, unit, v)))),
      check(props.bodyStyles !== 'single', (v) => run(() => e.setBodyStyles(name, v ? 'demorgan' : 'single')), 'De Morgan（第二個 body style）'),
      h('div', { class: 'muted' }, `${units.length} 個單元`),
    ),
  );

  // 旗標
  side.append(
    sec(
      '屬性',
      h('div', { class: 'row' }, h('span', {}, '電源符號'), select(['none', 'local', 'global'], props.power, (v) => run(() => e.setPower(name, v as 'none')))),
      check(props.inBom, (v) => run(() => e.setFlags(name, { inBom: v })), '列入 BOM（in_bom）'),
      check(props.onBoard, (v) => run(() => e.setFlags(name, { onBoard: v })), '放到板上（on_board）'),
      check(props.excludeFromSim, (v) => run(() => e.setFlags(name, { excludeFromSim: v })), '排除模擬'),
      check(props.duplicatePinNumbersAreJumpers, (v) => run(() => e.setFlags(name, { duplicatePinNumbersAreJumpers: v })), '重複腳號視為跳線'),
      check(props.pinNamesHidden, (v) => run(() => e.setPinNames(name, { hidden: v })), '隱藏腳位名稱'),
      check(props.pinNumbersHidden, (v) => run(() => e.setPinNumbersHidden(name, v)), '隱藏腳位編號'),
      h('div', { class: 'row' }, h('span', {}, '名稱偏移'), input(String(props.pinNamesOffset), (v) => run(() => e.setPinNames(name, { offset: Number(v) })), { size: '6' })),
    ),
  );

  // 欄位
  const fields = h('div', { class: 'fields' });
  for (const f of e.fields(name)) fields.append(fieldRow(e, name, f));
  side.append(sec('欄位', fields, h('div', { class: 'row' }, btn('新增欄位…', '新增自訂欄位', () => void addField()))));

  // 選取的項目
  const sel = items().filter((i) => selection.some((s) => sameRef(s, i.ref)));
  if (sel.length === 1) side.append(inspector(e, sel[0]!));
  else if (sel.length > 1) side.append(sec(`已選 ${sel.length} 個項目`, h('div', { class: 'muted' }, 'R 旋轉、X／Y 鏡射、Delete 刪除、Ctrl+D 複製')));
}

function fieldRow(e: SymbolEditor, name: string, f: FieldInfo): HTMLElement {
  const mandatory = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'].includes(f.name);
  const val = input(f.value, (v) => run(() => e.setField(name, f.name, v)));
  return h('div', { class: 'field' }, h('span', { class: 'fname', title: f.name }, f.name), val, check(!f.hidden, (v) => run(() => e.patchField(name, f.name, { hidden: !v })), '顯示'), mandatory ? h('span') : btn('✕', '刪除欄位', () => run(() => e.removeField(name, f.name)), 'icon'));
}

async function addField(): Promise<void> {
  const e = ed();
  if (!e) return;
  const n = await promptDialog('新增欄位', '欄位名稱', '', { validate: (v) => (v.trim() === '' ? '名稱不可為空' : e.field(curSym, v.trim()) ? '欄位已存在' : null) });
  if (n) run(() => e.setField(curSym, n.trim(), ''));
}

async function symbolAction(kind: 'copy' | 'rename' | 'derive' | 'delete' | 'move'): Promise<void> {
  const l = curLib;
  const e = ed();
  if (!l || !e || !sym()) return;
  const from = curSym;
  const validate = (v: string): string | null => validSymbolName(v) ?? (e.has(v) ? '已有同名的符號' : null);
  if (kind === 'delete') {
    const kids = e.derivedFrom(from);
    const msg = kids.length ? `「${from}」有衍生符號（${kids.join('、')}）。要連同展開成獨立符號後刪除嗎？` : `確定刪除「${from}」？（可復原）`;
    if (!(await confirmDialog('刪除符號', msg, '刪除', true))) return;
    run(() => {
      e.deleteSymbol(from, { derived: 'flatten' });
      curSym = e.names()[0] ?? '';
      selection = [];
    });
    return;
  }
  if (kind === 'move') {
    const others = [...open.keys()].filter((n) => n !== l.name);
    if (others.length === 0) return void showError('請先開啟另一個符號庫（可從庫樹拖放符號到另一個庫；Shift＝移動）');
    const dst = await choose('複製／移動到', `把「${from}」送到：`, [{ label: '取消', value: '' }, ...others.flatMap((n) => [{ label: `複製到 ${n}`, value: `c:${n}` }, { label: `移動到 ${n}`, value: `m:${n}`, kind: 'danger' as const }])]);
    if (dst) dropSymbol(l.name, from, dst.slice(2), dst.startsWith('m:'));
    return;
  }
  const label = { copy: '複製符號', rename: '更名符號', derive: '建立衍生符號' }[kind];
  const v = await promptDialog(label, '新名稱', kind === 'rename' ? from : `${from}_2`, { validate: (x) => (kind === 'rename' && x === from ? null : validate(x)) });
  if (!v) return;
  run(() => {
    if (kind === 'copy') curSym = e.copySymbol(from, v);
    else if (kind === 'derive') curSym = e.deriveSymbol(from, v);
    else {
      e.renameSymbol(from, v);
      curSym = v;
    }
  });
}

function inspector(e: SymbolEditor, i: ItemInfo): HTMLElement {
  const sec = h('section', { class: 'sec' }, h('h3', {}, i.kind === 'pin' ? `腳位 ${i.pin.number}` : i.kind === 'graphic' ? `圖形：${i.graphic.kind}` : '文字框'));
  const num = (v: number, set: (n: number) => void): HTMLInputElement => input(String(v), (t) => (Number.isFinite(Number(t)) && t.trim() !== '' ? set(Number(t)) : showError('請輸入數字')), { size: '7' });
  const row = (label: string, ...kids: Node[]) => h('div', { class: 'row' }, h('span', { class: 'lbl' }, label), ...kids);
  if (i.kind === 'pin') {
    const p = i.pin;
    const upd = (patch: PinPatch): void => void run(() => e.updatePin(i.ref, patch));
    sec.append(
      row('編號', input(p.number, (v) => upd({ number: v }))),
      row('名稱', input(p.name, (v) => upd({ name: v }))),
      row('電氣類型', select(PIN_TYPES, p.type, (v) => upd({ type: v as never }))),
      row('圖形樣式', select(PIN_STYLES, p.style, (v) => upd({ style: v as never }))),
      row('朝向', select(['left', 'right', 'top', 'bottom'], sideLabel(p.angle), (v) => upd({ angle: SIDE_ANGLE[v as 'left'] }))),
      row('長度', num(p.length, (n) => upd({ length: n }))),
      row('X', num(p.at.x, (n) => upd({ at: { x: n, y: p.at.y } }))),
      row('Y', num(p.at.y, (n) => upd({ at: { x: p.at.x, y: n } }))),
      check(p.hidden, (v) => upd({ hidden: v }), '隱藏'),
      row('替代名稱', input(p.alternates.map((a) => a.name).join('|'), (v) => upd({ alternates: v.split('|').map((s) => s.trim()).filter(Boolean).map((name) => ({ name, type: p.alternates.find((a) => a.name === name)?.type ?? p.type })) }))),
    );
  } else if (i.kind === 'graphic') {
    const g = i.graphic;
    const upd = (patch: Parameters<SymbolEditor['updateGraphic']>[1]): void => void run(() => e.updateGraphic(i.ref, patch));
    if (g.kind !== 'text') {
      sec.append(row('線寬', num(g.stroke?.width ?? 0, (n) => upd({ stroke: { width: n } }))), row('線型', select(STROKE_TYPES, g.stroke?.type ?? 'default', (v) => upd({ stroke: { type: v as never } }))), row('填色', select(['none', 'outline', 'background'], g.fill ?? 'none', (v) => upd({ fill: v as never }))));
    }
    if (g.kind === 'rectangle') sec.append(row('起點 X', num(g.start.x, (n) => upd({ start: { x: n, y: g.start.y } }))), row('起點 Y', num(g.start.y, (n) => upd({ start: { x: g.start.x, y: n } }))), row('終點 X', num(g.end.x, (n) => upd({ end: { x: n, y: g.end.y } }))), row('終點 Y', num(g.end.y, (n) => upd({ end: { x: g.end.x, y: n } }))));
    if (g.kind === 'circle') sec.append(row('圓心 X', num(g.center.x, (n) => upd({ center: { x: n, y: g.center.y } }))), row('圓心 Y', num(g.center.y, (n) => upd({ center: { x: g.center.x, y: n } }))), row('半徑', num(g.radius, (n) => upd({ radius: n }))));
    if (g.kind === 'text') sec.append(row('文字', input(g.text, (v) => upd({ text: v }))), row('大小', num(g.size ?? 1.27, (n) => upd({ size: n }))), row('角度', num(g.angle ?? 0, (n) => upd({ angle: n }))));
  }
  return sec;
}

// ---- 下方：腳位表、檢查 ----

/**
 * KiCad 的 Pin Table 與 Symbol Checker 是對話框。這裡的對話框不阻擋編輯結果：表格中的修改立即套用（可復原），
 * 關閉後畫面同步更新。
 */
let toolDialog: HTMLDialogElement | null = null;

function openToolDialog(kind: 'pins' | 'lint'): void {
  closeToolDialog();
  bottomTab = kind;
  const dlg = h('dialog', { class: 'dlg tool-dlg' });
  const close = btn('Close', '', () => closeToolDialog(), 'primary');
  dlg.append(h('div', { class: 'tool-dlg-head' }, h('h2', {}, kind === 'pins' ? `Pin Table — ${curSym}` : `Symbol Checker — ${curSym}`), h('span', { class: 'grow' }), close), bottom);
  dlg.addEventListener('close', () => {
    if (toolDialog === dlg) toolDialog = null;
    dlg.remove();
    refresh();
  });
  document.body.append(dlg);
  toolDialog = dlg;
  renderBottom();
  dlg.showModal();
}

function closeToolDialog(): void {
  toolDialog?.close();
}

function renderBottom(): void {
  clear(bottom);
  if (!toolDialog) return;
  const e = ed();
  if (!e || !sym()) return;
  if (bottomTab === 'lint') return void renderLint(e);
  const all = pinRows(items());
  const rows = sortRows(filterRows(all, pinFilter), sortKey, sortDir);
  const filter = input(pinFilter, (v) => {
    pinFilter = v;
    renderBottom();
  }, { placeholder: '篩選腳位…', type: 'search' });
  const head = h('div', { class: 'pin-tools' }, filter, h('span', { class: 'muted' }, `${rows.length}／${all.length} 腳`), btn('批次…', '對選取的腳位批次改名、編號、類型、單元', () => void batchDialog()), btn('貼上腳位表…', '貼上腳位表產生／取代腳位', () => void pasteDialog()), btn('＋腳位', '在目前單元新增一隻腳', () => run(() => void (selection = [e.addPin(curSym, { number: nextPinNumber(items()), name: '', at: { x: 0, y: 0 } }, { unit, bodyStyle })]))));
  const table = h('table', { class: 'pins' });
  const thead = h('tr', {}, h('th', {}, ''));
  for (const c of PIN_COLUMNS) {
    const th = h('th', { class: 'sortable', title: '按一下排序', onclick: () => {
      if (sortKey === c.key) sortDir = sortDir === 1 ? -1 : 1;
      else {
        sortKey = c.key;
        sortDir = 1;
      }
      renderBottom();
    } }, c.label + (sortKey === c.key ? (sortDir === 1 ? ' ▲' : ' ▼') : ''));
    thead.append(th);
  }
  table.append(h('thead', {}, thead));
  const body = h('tbody');
  const infoOf = new Map(items().filter((i): i is ItemInfo & { kind: 'pin' } => i.kind === 'pin').map((i) => [`${i.ref.unit}/${i.ref.bodyStyle}/${i.ref.index}`, i.pin]));
  for (const r of rows.slice(0, MAX_TABLE_ROWS)) {
    const sel = selection.some((s) => sameRef(s, r.ref));
    const tr = h('tr', { class: sel ? 'sel' : '' });
    tr.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).tagName === 'INPUT' || (ev.target as HTMLElement).tagName === 'SELECT') return;
      selection = ev.shiftKey || ev.ctrlKey ? (sel ? selection.filter((s) => !sameRef(s, r.ref)) : [...selection, r.ref]) : [r.ref];
      if (r.unit > 0 && (r.unit !== unit || (r.bodyStyle > 0 && r.bodyStyle !== bodyStyle))) {
        unit = r.unit;
        bodyStyle = r.bodyStyle || bodyStyle;
        refresh();
      } else refreshSelection();
    });
    tr.append(h('td', { class: 'muted' }, r.bodyStyle > 1 ? `S${r.bodyStyle}` : ''));
    for (const c of PIN_COLUMNS) tr.append(h('td', {}, pinCell(e, r, c.key, infoOf.get(`${r.ref.unit}/${r.ref.bodyStyle}/${r.ref.index}`))));
    body.append(tr);
  }
  table.append(body);
  bottom.append(head, h('div', { class: 'table-scroll' }, table));
  if (rows.length > MAX_TABLE_ROWS) bottom.append(h('div', { class: 'muted pad' }, `只顯示前 ${MAX_TABLE_ROWS} 筆；請用上方篩選縮小範圍。`));
}

function pinCell(e: SymbolEditor, r: ReturnType<typeof pinRows>[number], col: PinColumn, info: Parameters<typeof cellPatch>[3]): Node {
  const commit = (text: string): void => {
    const res = cellPatch(r, col, text, info);
    if ('error' in res) {
      showError(res.error);
      return renderBottom();
    }
    run(() => e.editPins(curSym, [{ ref: r.ref, patch: res.patch }]));
  };
  if (col === 'type') return select(PIN_TYPES, r.type, commit);
  if (col === 'style') return select(PIN_STYLES, r.style, commit);
  if (col === 'side') return select(['left', 'right', 'top', 'bottom', ...(['left', 'right', 'top', 'bottom'].includes(r.side) ? [] : [r.side])], r.side, commit);
  if (col === 'hidden') {
    const c = h('input', { type: 'checkbox', checked: r.hidden });
    c.addEventListener('change', () => commit(c.checked ? 'yes' : 'no'));
    return c;
  }
  const value = col === 'unit' ? String(r.unit) : col === 'length' ? String(r.length) : String(r[col]);
  return input(value, commit, { size: col === 'number' || col === 'length' || col === 'unit' ? '5' : '14' });
}

function renderLint(e: SymbolEditor): void {
  const issues = e.lint(curSym);
  bottom.append(h('div', { class: 'pin-tools' }, h('span', { class: 'muted' }, issues.length === 0 ? '沒有發現問題' : `${issues.length} 個問題`), btn('檢查整個庫', '對庫內所有符號執行檢查', () => void lintAll())));
  const ul = h('div', { class: 'table-scroll lint' });
  for (const i of issues) {
    ul.append(h('div', { class: `issue ${i.severity}`, title: i.code, onclick: () => {
      closeToolDialog();
      if (i.unit && i.unit > 0) unit = i.unit;
      if (i.pin !== undefined) {
        const m = items().find((x) => x.kind === 'pin' && x.pin.number === i.pin && x.ref.unit === i.unit && x.ref.bodyStyle === i.bodyStyle);
        if (m) selection = [m.ref];
      }
      refresh();
    } }, h('b', {}, i.severity === 'error' ? '錯誤' : i.severity === 'warning' ? '警告' : '資訊'), ` ${i.message}`));
  }
  bottom.append(ul);
}

async function lintAll(): Promise<void> {
  const e = ed();
  if (!e) return;
  const issues = e.lint();
  const worst = issues.filter((i) => i.severity !== 'info');
  await alertDialog('檢查結果', worst.length === 0 ? `整個庫（${e.names().length} 個符號）沒有錯誤或警告。` : worst.slice(0, 20).map((i) => `${i.symbol}：${i.message}`).join('\n') + (worst.length > 20 ? `\n…共 ${worst.length} 項` : ''));
}

// ---- 批次編輯與貼上腳位表 ----

async function batchDialog(): Promise<void> {
  const e = ed();
  if (!e || !sym()) return;
  const refs = selection.length ? selection : items().filter((i) => i.kind === 'pin').map((i) => i.ref);
  const what = await choose('批次編輯腳位', `套用到${selection.length ? `選取的 ${refs.length}` : `全部 ${refs.length}`} 隻腳`, [{ label: '取消', value: '' }, { label: '尋找／取代名稱', value: 'rename' }, { label: '重新編號', value: 'renumber' }, { label: '設定電氣類型', value: 'type' }, { label: '搬到單元', value: 'unit' }]);
  if (!what) return;
  if (what === 'rename') {
    const f = await promptDialog('尋找／取代', '尋找（可用正規表示式，以 /…/ 包住）', '');
    if (f === null || f === '') return;
    const r = await promptDialog('尋找／取代', '取代為', '');
    if (r === null) return;
    const rx = /^\/(.+)\/$/.exec(f);
    run(() => {
      const n = e.renamePins(curSym, refs, { find: rx ? rx[1]! : f, replace: r, regex: !!rx });
      message = `已修改 ${n} 隻腳的名稱`;
    });
  } else if (what === 'renumber') {
    const s = await promptDialog('重新編號', '起始編號（數字，可加前綴，例如 A1）', '1', { validate: (v) => (/^(\D*)(\d+)(\D*)$/.test(v) ? null : '格式：[前綴]數字[後綴]') });
    if (!s) return;
    const m = /^(\D*)(\d+)(\D*)$/.exec(s)!;
    run(() => e.renumberPins(curSym, refs, { prefix: m[1], start: Number(m[2]), suffix: m[3] }));
  } else if (what === 'type') {
    const t = await choose('電氣類型', '', [{ label: '取消', value: '' }, ...PIN_TYPES.map((x) => ({ label: x, value: x }))]);
    if (t) run(() => e.editPins(curSym, refs.map((ref) => ({ ref, patch: { type: t as never } }))));
  } else {
    const u = await promptDialog('搬到單元', '單元編號（0 = 共用）', String(unit), { validate: (v) => (/^\d+$/.test(v) ? null : '請輸入整數') });
    if (u !== null) run(() => e.editPins(curSym, refs.map((ref) => ({ ref, patch: { unit: Number(u) } }))));
  }
}

async function pasteDialog(): Promise<void> {
  const l = curLib;
  if (!l) return void showError('請先建立或開啟符號庫');
  const e = l.ed;
  const ta = h('textarea', { class: 'paste', rows: '10', placeholder: '貼上腳位表（TSV／CSV／空白分隔，標題列可有可無）：\n編號\t名稱\t類型\t邊\t單元\n1\tVDD\tpower\ttop\t1\n2\tPA0\tio\tleft\t1', spellcheck: 'false' });
  const info = h('div', { class: 'paste-info muted' });
  const nameIn = h('input', { type: 'text', value: sym() ? `${curSym}_new` : 'NewMCU', 'aria-label': '新符號名稱' });
  const maxPins = h('input', { type: 'text', value: '', size: '4', placeholder: '不分', 'aria-label': '每單元最多腳數' });
  const powerUnit = h('input', { type: 'checkbox' });
  const dense = h('input', { type: 'checkbox' });
  const slash = h('input', { type: 'checkbox' });
  const mode = select(['建立新符號', '取代目前符號的腳位', '追加成新單元'], '建立新符號', () => undefined);
  const dlg = h('dialog', { class: 'dlg wide' });
  const opts = () => ({ maxPinsPerUnit: maxPins.value.trim() ? Number(maxPins.value) : undefined, powerUnit: powerUnit.checked, spacing: dense.checked ? 1.27 : 2.54, splitSlash: slash.checked });
  const update = (): void => {
    try {
      const p = e.parsePins(ta.value, opts());
      const cols = p.columns.map((c, i) => `${i + 1}:${c}`).join('、');
      info.textContent = `${p.rows.length} 隻腳；${p.header ? '有標題列' : '無標題列'}；欄位 ${cols}${p.warnings.length ? `；${p.warnings.length} 個警告：${p.warnings.slice(0, 3).join('；')}` : ''}`;
    } catch (err) {
      info.textContent = errorText(err);
    }
  };
  ta.addEventListener('input', update);
  for (const x of [maxPins, powerUnit, dense, slash]) x.addEventListener('input', update);
  const demo = btn('範例（144 腳）', '填入 144 腳 MCU 範例', () => {
    ta.value = mcuPinList().text;
    update();
  });
  const go = btn('建立', '', () => {
    const m = mode.value;
    const text = ta.value;
    if (text.trim() === '') return void (info.textContent = '請先貼上腳位表');
    let ok = false;
    run(() => {
      if (m === '建立新符號') {
        const n = nameIn.value.trim();
        const err = validSymbolName(n) ?? (e.has(n) ? '已有同名的符號' : null);
        if (err) throw new Error(err);
        const rep = e.createSymbolFromPinList(n, text, opts());
        curSym = n;
        message = `已建立 ${n}：${rep.pins} 腳、${rep.units} 個單元${rep.warnings.length ? `（${rep.warnings.length} 個警告）` : ''}`;
      } else {
        if (!sym()) throw new Error('沒有選取符號');
        const rep = e.importPinList(curSym, text, { ...opts(), mode: m === '追加成新單元' ? 'append-units' : 'replace' });
        message = `已匯入 ${rep.pins} 腳、${rep.units} 個單元`;
      }
      selection = [];
      unit = 1;
      ok = true;
    });
    if (ok) {
      dlg.close();
      dlg.remove();
      fit();
    }
  }, 'primary');
  const cancel = btn('取消', '', () => {
    dlg.close();
    dlg.remove();
  });
  dlg.append(h('form', { onsubmit: (ev: Event) => ev.preventDefault() }, h('h2', {}, '貼上腳位表'), ta, info, h('div', { class: 'row wrap' }, h('label', { class: 'inline' }, '動作 ', mode), h('label', { class: 'inline' }, '名稱 ', nameIn), h('label', { class: 'inline' }, '每單元最多 ', maxPins, ' 腳'), h('label', { class: 'inline' }, powerUnit, '電源腳獨立單元'), h('label', { class: 'inline' }, dense, '1.27 mm 密間距'), h('label', { class: 'inline' }, slash, '名稱中的 / 拆成替代功能')), h('div', { class: 'dlg-buttons' }, demo, cancel, go)));
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  ta.focus();
}

// ---- 重繪 ----

function refreshStatus(): void {
  const pins = items().filter((i) => i.kind === 'pin').length;
  const toolId = TOOL_ACTIONS.find(([t]) => t === drafter.tool)?.[1];
  const tool = drafter.tool !== 'select' && toolId ? `${actionLabel(toolId)}${drafter.tool === 'pin' && pinAngleOverride !== null ? `（朝向 ${pinAngleOverride}°）` : ''}　` : '';
  statusL.textContent = `${curSym ? `${curSym}　` : ''}Unit ${unit}／Body ${bodyStyle}　${pins} pins　${selection.length ? `選取 ${selection.length}　` : ''}${tool}${message}`;
  statusR.textContent = `X ${fmtLen(cursor.x)}  Y ${fmtLen(cursor.y)}　Z ${(view.scale / 4).toFixed(2)}`;
}

function refreshSelection(): void {
  refreshStatus();
  renderSide();
  renderBottom();
  draw();
}

function refresh(): void {
  const e = ed();
  if (e && !e.has(curSym)) curSym = e.names()[0] ?? '';
  if (e && sym()) {
    const units = e.units(curSym);
    if (!units.includes(unit)) unit = units[0] ?? 1;
    const n = e.bodyStyleCount(curSym);
    if (bodyStyle > n) bodyStyle = 1;
    clear(unitSel);
    for (const u of units.length ? units : [1]) unitSel.append(h('option', { value: String(u), selected: u === unit }, e.unitName(curSym, u) ? `${u}（${e.unitName(curSym, u)}）` : String(u)));
    clear(styleSel);
    for (let s = 1; s <= Math.max(1, n); s++) styleSel.append(h('option', { value: String(s), selected: s === bodyStyle }, s === 1 ? '1（一般）' : `${s}（De Morgan）`));
  } else {
    clear(unitSel);
    clear(styleSel);
  }
  selection = selection.filter((r) => {
    try {
      return !!e && e.resolveRef(r) !== undefined;
    } catch {
      return false;
    }
  });
  actions.notify();
  // KiCad 的標題以目前的符號為單位；這裡的修改標記是整個符號庫的（SymbolEditor 只記錄整庫的復原歷史）
  const title = symbolEditorTitle({
    lib: curLib?.name,
    symbol: sym() || undefined,
    modified: curLib?.ed.dirty ?? false,
    readOnlyLib: !!curLib?.path && !!writableVolumes && onReadOnlyVolume(curLib.path, writableVolumes),
  });
  void webos.setTitle(title).catch(() => undefined);
  renderTree();
  renderSide();
  renderBottom();
  refreshStatus();
  draw();
}

// ---- 啟動 ----

async function boot(): Promise<void> {
  setupActions(await openUserSettings(webos));
  build();
  setTool('select');
  setUnits(display.units);
  resize();
  window.addEventListener('beforeunload', (e) => {
    if (!closing && [...open.values()].some((l) => l.ed.dirty)) e.preventDefault();
  });
  let args: Record<string, string> = {};
  if (webos.embedded) {
    args = await webos.args().catch(() => ({}) as Record<string, string>);
    writableVolumes = await webos.fs
      .volumes()
      .then((vs) => new Set(vs.filter((v) => v.writable).map((v) => v.name)))
      .catch(() => null);
  }
  else {
    const q = new URLSearchParams(location.search);
    if (q.get('path')) args = { path: q.get('path')! };
  }
  if (args.path) {
    try {
      await openFile(args.path);
    } catch (e) {
      showError(`無法開啟「${args.path}」：${errorText(e)}`);
    }
  }
  if (open.size === 0) {
    const l = addLib('新符號庫', null, SymbolEditor.create(), '', true);
    selectSymbol(l, '');
    // 在 WebOS 外開啟時（開發預覽），?sample=1 載入 144 腳 MCU 範例
    if (new URLSearchParams(location.search).get('sample') === '1') {
      l.ed.createSymbolFromPinList('SAMPLE_MCU_144', mcuPinList().text, { reference: 'U', footprint: 'Package_QFP:LQFP-144_20x20mm_P0.5mm' });
      selectSymbol(l, 'SAMPLE_MCU_144');
    }
  }
  refresh();
  fit();
}

void boot();
