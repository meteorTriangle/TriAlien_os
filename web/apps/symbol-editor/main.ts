// 符號編輯器：編輯 .kicad_sym 符號庫。引擎在 @webos/sym-editor（所有修改可復原），本檔只負責畫面與互動。
// 繪圖用 2D canvas（原因見 docs/fragments/phase13-symbol-editor.md D13S-6）。
// 介面與 KiCad 10 的符號編輯器一致：選單、三條工具列與快捷鍵來自 @webos/kicad-ui（D12A-18）。
import './style.css';
import { fsApi } from '../../src/api';
import { fileDialog, isTextInput, readClipboardText, writeClipboardText, type FileDialogEntry, type FileDialogFs, type FileFilter } from '@webos/kicad-ui';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, joinPath, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import type { Settings } from '@webos/settings';
import { SaveGuard } from '../shared/save-guard';
import { openUserSettings } from '../shared/user-settings';
import type { WindowState } from '../../src/sdk/protocol';
import { alertDialog, choose, confirmDialog, promptDialog } from '../shared/dialog';
import { LibrarySet, SIDE_ANGLE, PIN_STYLES, PIN_TYPES, SymbolEditor, transformSymItem, expandLibUri, libraryNameFromFile, readSymLibTable, newSymLibTable, registerLibrary, validSymbolName, type GraphicSpec, type ItemInfo, type ItemRef, type PinInfo, type Vec2 } from '@webos/sym-editor';
import { mcuPinList } from '../../packages/sym-editor/sample';
import { POINT_EDITABLE, movePoint, pointHandles } from '../../packages/sch-tools/point-edit';
import { attachedPinMoves, normalizeRect } from '../../packages/sym-editor/point-edit';
import { GLOBAL_SYM_LIB_TABLE, KICAD_PATH_VARS, SYMBOL_INDEX_PATH, SList, USER_SYM_LIB_TABLE, libUriToPath, parseSymbolIndex, translateT, type SymbolIndexLib } from '@webos/eda-core';
import { LibraryPanel, type PanelLib } from '../shared/libpanel';
import { mergeSymLibTables, type TableLib } from './libtables';
import type { FpTreeItem } from '../shared/libtree';
import { MessagePanel, autoPanDelta, canDragItem, dragZoomFactor, motionPans, mousePrefsStore, traceCrosshair, trackCtrlKey, wheelAction, type CrosshairMode, type MousePrefsStore, SYM_FILTER_LAYOUT, SelectionFilter, clarifySelection, ActionManager, ContextMenu, Dock, KiDialog, RadioCtrl, KICAD10_HOTKEYS, MenuBar, PropertyGrid, SYMEDIT_MENUS, SYMEDIT_MENU_ACTIONS, SYMEDIT_SCOPES, SYM_TOOLBAR_DEFAULTS, SYMEDIT_TREE_ACTIONS, SYMEDIT_TREE_MENUS, Toolbar, actionLabel, implementHotkeyDialogs, effectiveToolbar, toolbarPrefsStore, toolbarsPageSpec, drawGrid, formStore, formPageSpec, gridPrefsStore, gridsPageSpec, overrideFor, incrementLabel, colorThemeStore, symbolColorsPageSpec, schPalette, symbolTheme, type ColorThemeStore, SYM_DISPLAY_SPEC, SYM_EDITING_SPEC, type FormStore, type FormValues, type GridPrefsStore, type GridStyle, type OverrideKey, type ToolbarName, type ToolbarPrefsStore, kicadLengthFormat, onReadOnlyVolume, symbolEditorTitle, symeditIncludes, type PropGroup } from '@webos/kicad-ui';
import { itemTitle, symSelectionProps } from './props';
import { editItemDialog, symbolPropertiesDialog, type SymDialogContext } from './dialogs';
import { Drafter, PIN_COLUMNS, TOOL_ACTIONS, buildScene, cellPatch, filterKeyOf, hitCandidates, fitView, filterRows, graphicOps, hitTest, itemsInRect, nextPinNumber, pan, pinOps, pinRows, sameRef, sceneBBox, sideFor, snap, sortRows, toScreen, toWorld, visibleItems, zoomAt, type DrawOp, type PinColumn, type Tool, type View } from './model';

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
let guard: SaveGuard;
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
const drafter = new Drafter();
let cursor: Vec2 = { x: 0, y: 0 };
const MAX_TABLE_ROWS = 600;
/** 庫表中的庫（D14-16）：全域庫表（使用者的，沒有時用官方範本）＋專案庫表，專案的同名項目優先、停用的不列。 */
const tableLibs = new Map<string, TableLib>();
/** 官方庫的符號索引（kicad-libs 部署時產生），以庫檔路徑為鍵：沒載入的官方庫用它列出符號，不必解析整個庫檔。 */
const symIndex = new Map<string, SymbolIndexLib['symbols']>();
/** 庫樹的內容有變（編輯、載入、關閉）時加一；Libraries 面板只在它改變時重建。 */
let treeRev = 0;

const drawStyle = { width: 0, textSize: 1.27, fill: 'none' as 'none' | 'outline' | 'background' };

// ---- 版面 ----

const btn = (label: string, title: string, onclick: () => void, cls = ''): HTMLButtonElement => h('button', { type: 'button', title, class: cls, onclick }, label);
const banner = h('div', { class: 'banner error', hidden: true });
const canvas = h('canvas', { class: 'canvas', tabindex: '0', 'aria-label': '符號畫布' });
const unitSel = h('select', { class: 'kui-tb-control', 'aria-label': 'Unit', title: 'Unit' });
const styleSel = h('select', { class: 'kui-tb-control', 'aria-label': 'Body Style', title: 'Body Style' });
const gridSel = h('select', { 'aria-label': '格點', title: '格點' });
/** Preferences › Grids 的格點清單、快速格點與覆寫（kicad.sym.grids）。 */
let gridList: number[] = [2.54, 1.27, 0.635, 0.254];
const fastGrid = { a: 1, b: 2, active: 1 as 1 | 2 };
let gridOverrideOn = false;
let gridPrefs: GridPrefsStore;
let colorStore: ColorThemeStore;
let symDisplay: FormStore;
let symEditing: FormStore;
let dispPrefs: FormValues = {};
let editPrefs: FormValues = {};
/** 最後放下的腳位，Repeat Last Item（Insert）以它為樣板。 */
let lastPin: (PinInfo & { unit: number; bodyStyle: number }) | null = null;
const statusL = h('span', { class: 'grow' });
/** 狀態列欄位（KiCad 的順序）：Z、X Y、dx dy dist、grid。 */
const statusFields = [0, 1, 2, 3].map(() => h('span', { class: 'muted kui-status-field' }));
const messagePanel = new MessagePanel();
/** Space：相對座標歸零的位置。 */
let relOrigin: Vec2 = { x: 0, y: 0 };
const statusUnits = h('span', { class: 'muted' });
const bottom = h('div', { class: 'bottom' });
let libTree: LibraryPanel;

let actions: ActionManager;
let menubar: MenuBar | undefined;
let dock: Dock;
let selFilter: SelectionFilter;
const selectable = (list: ItemInfo[]): ItemInfo[] => list.filter((i) => selFilter.allows(filterKeyOf(i)));
// 預設單位與 KiCad 10 的符號編輯器相同（mils）
const display = { grid: true, units: 'mils' as 'mm' | 'mils' | 'in', hiddenFields: false, electricalTypes: true, crosshair: 'small' as CrosshairMode };
/** KiCad 的 Properties 面板（props.ts）。 */
const propGrid = new PropertyGrid(kicadLengthFormat(() => display.units));

function build(): void {
  libTree = new LibraryPanel({
    libs: panelLibs,
    load: async (name) => void (await libByName(name)),
    pinned: () => NO_PINS,
    onOpen: (lib, name) => void openTreeSymbol(lib, name),
    onContextMenu: (ev, node) => void libByName(node.lib).then((l) => l && openTreeMenu(ev, l, node.kind === 'fp' ? node.label : null), showError),
    // WebOS 以整個庫記錄修改：`*` 只標在庫名後面
    current: () => (curLib && curSym ? { key: `${curLib.name}:${curSym}`, lib: curLib.name, dirty: false } : undefined),
    modified: (lib) => !!open.get(lib)?.ed.dirty,
    drop: (src, dst, move) =>
      void (async () => {
        const a = await libByName(src.lib);
        const b = await libByName(dst);
        if (a && b) dropSymbol(a.name, src.name, b.name, move);
      })().catch(showError),
  });
  selFilter = new SelectionFilter({ layout: SYM_FILTER_LAYOUT, storageKey: 'webos.symbol-editor.selfilter', unsupported: ['other'] });
  dock = new Dock('webos.symbol-editor.dock', [
    { id: 'libtree', title: 'Libraries', el: libTree.el, side: 'left' },
    { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left' },
    { id: 'selfilter', title: 'Selection Filter', el: selFilter.el, side: 'left', fixed: true },
  ]);
  dock.onChange(() => {
    actions.notify();
    requestAnimationFrame(resize);
  });
  menubar = new MenuBar(SYMEDIT_MENUS, actions, SYMEDIT_MENU_ACTIONS);
  const tp = toolbarStore.get();
  tbTop = new Toolbar(effectiveToolbar(tp, 'Top main', SYM_TOOLBAR_DEFAULTS), actions, 'horizontal', topControls);
  tbLeft = new Toolbar(effectiveToolbar(tp, 'Left', SYM_TOOLBAR_DEFAULTS), actions, 'vertical');
  tbRight = new Toolbar(effectiveToolbar(tp, 'Right', SYM_TOOLBAR_DEFAULTS), actions, 'vertical');
  const top = tbTop;
  const leftTb = tbLeft;
  const rightTb = tbRight;
  app.append(
    menubar.el,
    top.el,
    banner,
    h('div', { class: 'kui-workspace' }, dock.left, leftTb.el, h('div', { class: 'canvas-wrap' }, canvas), rightTb.el, dock.right),
    messagePanel.el,
    h('div', { class: 'statusbar' }, statusL, ...statusFields, h('label', { class: 'inline muted' }, 'Grid ', gridSel), statusUnits),
  );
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
  gridSel.addEventListener('change', () => setGrid(Number(gridSel.value)));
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
    treeRev++;
    refresh();
    return r;
  } catch (e) {
    showError(e);
    treeRev++;
    refresh();
    return undefined;
  }
}

/**
 * 復原／重做。畫圖形畫到一半時，KiCad 10.0.8 的行為（rec-symundo*.sh 實測）：沒有東西可復原時什麼也不做、畫到一半的圖形照舊；
 * 有的話先放棄畫到一半的圖形（工具仍在）再復原上一個提交（D12A-65）。
 */
function undo(): void {
  const e = ed();
  if (!e || !e.canUndo) return;
  drafter.cancel();
  selection = [];
  run(() => e.undo());
}

function redo(): void {
  const e = ed();
  if (!e || !e.canRedo) return;
  drafter.cancel();
  selection = [];
  run(() => e.redo());
}

// ---- 檔案 ----

const decode = (b: ArrayBuffer): string => new TextDecoder('utf-8').decode(b);

function addLib(name: string, path: string | null, ed: SymbolEditor, mtime: string, fresh: boolean): OpenLib {
  // 名稱不可與其他開啟的庫或庫表中別的庫重複（Libraries 面板以庫名為鍵）
  const taken = (n: string): boolean => open.has(n) || (tableLibs.has(n) && tableLibs.get(n)!.path !== path);
  let n = name;
  for (let i = 2; taken(n); i++) n = `${name}_${i}`;
  treeRev++;
  const l: OpenLib = { name: n, path, ed, mtime, fresh };
  libs.adopt(n, ed);
  open.set(n, l);
  return l;
}

// ---- 檔案：WebOS 的 VFS；在 WebOS 外開啟（開發預覽）時是記憶體中的檔案 ----

interface Files extends FileDialogFs {
  stat(path: string): Promise<FileDialogEntry>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<FileDialogEntry>;
}

const vfsFiles = (): Files => ({
  list: (d) => fsApi.list(d),
  volumes: () => fsApi.volumes(),
  mkdir: (p) => fsApi.mkdir(p),
  stat: (p) => fsApi.stat(p),
  read: async (p) => decode(await fsApi.read(p)),
  write: (p, t) => fsApi.write(p, t, true),
});

/** 開發預覽用：記憶體中的 user 磁碟區。 */
function memoryFiles(): Files {
  const data = new Map<string, { text: string; mtime: string }>();
  const dirs = new Set<string>(['user:/']);
  const entry = (path: string): FileDialogEntry => {
    const f = data.get(path);
    return { name: baseName(path), path, size: f ? new TextEncoder().encode(f.text).length : 0, mod_time: f?.mtime ?? new Date().toISOString(), is_dir: !f };
  };
  const missing = (p: string) => Object.assign(new Error(`not found: ${p}`), { status: 404 });
  return {
    list: async (d) => {
      if (!dirs.has(d)) throw missing(d);
      return [...[...dirs].filter((x) => x !== d && parentOf(x) === d), ...[...data.keys()].filter((x) => parentOf(x) === d)].map(entry);
    },
    volumes: async () => [{ name: 'user', writable: true }],
    mkdir: async (p) => {
      if (!dirs.has(parentOf(p))) throw missing(parentOf(p));
      dirs.add(p);
      return entry(p);
    },
    stat: async (p) => {
      if (!data.has(p) && !dirs.has(p)) throw missing(p);
      return entry(p);
    },
    read: async (p) => {
      const f = data.get(p);
      if (!f) throw missing(p);
      return f.text;
    },
    write: async (p, text) => {
      if (!dirs.has(parentOf(p))) throw missing(parentOf(p));
      data.set(p, { text, mtime: new Date().toISOString() });
      return entry(p);
    },
  };
}

const files: Files = webos.embedded ? vfsFiles() : memoryFiles();
/** 專案資料夾（開啟的庫檔所在資料夾有 .kicad_pro 時）：「專案庫表」是其中的 sym-lib-table。 */
let projectDir: string | null = null;

const SYM_FILTER: FileFilter = { label: 'KiCad symbol library files (*.kicad_sym)', patterns: ['*.kicad_sym'] };
/** WebOS：Add Library 也能開庫表，列出其中的庫（KiCad 在 Manage Symbol Libraries 中處理）。 */
const TABLE_FILTER: FileFilter = { label: 'Symbol library tables (sym-lib-table)', patterns: ['sym-lib-table'] };

const startDir = (): string => (curLib?.path ? parentOf(curLib.path) : projectDir ?? 'user:/');
const placesFor = (): { label: string; path: string }[] => (projectDir ? [{ label: baseName(projectDir), path: projectDir }] : []);

/**
 * New Library／Add Library 下方的「加到全域／專案庫表」。全域庫表是唯讀的 KiCad 官方庫（kicad:/template/sym-lib-table），
 * 停用；沒有專案時兩個都停用（WebOS 只開啟庫，不登錄）。
 */
function tableChoice(labels: readonly [string, string]): { el: HTMLElement; project: () => boolean } {
  const host = new KiDialog({ title: '' });
  const r = new RadioCtrl(host, [{ value: 'global', label: labels[0] }, { value: 'project', label: labels[1] }], projectDir ? 'project' : 'global');
  r.option(0).querySelector('input')!.disabled = true;
  r.option(0).title = '全域庫表是唯讀的 KiCad 官方庫（尚未支援）';
  if (!projectDir) {
    r.disabled = true;
    r.el.title = '沒有開啟專案：只開啟庫，不登錄到庫表';
  }
  return { el: r.el, project: () => !!projectDir && r.value === 'project' };
}

/** 把庫登錄到專案的 sym-lib-table（`${KIPRJMOD}` 相對路徑；同名項目更新）。 */
async function addToProjectTable(name: string, libPath: string): Promise<void> {
  if (!projectDir) return;
  const tablePath = joinPath(projectDir, 'sym-lib-table');
  const text = await files.read(tablePath).catch(() => null);
  const t = text === null ? newSymLibTable() : readSymLibTable(text);
  const rel = libPath.startsWith(`${projectDir}/`) ? `\${KIPRJMOD}/${libPath.slice(projectDir.length + 1)}` : libPath;
  registerLibrary(t, name, rel);
  await files.write(tablePath, t.serialize());
  tableLibs.set(name, { name, descr: '', path: libPath, source: 'project' });
  treeRev++;
}

/** 開啟庫檔並選第一個符號（File → Add Library、啟動參數 path）。 */
async function openFile(path: string): Promise<OpenLib> {
  const l = await loadLib(path);
  selectSymbol(l, l.ed.names()[0] ?? '');
  return l;
}

const loadingLibs = new Map<string, Promise<OpenLib>>();
const tableEntryFor = (path: string): TableLib | undefined => [...tableLibs.values()].find((t) => t.path === path);

/** 載入庫檔（已開啟就直接回傳）；庫表中的庫用庫表的暱稱，其他用檔名。 */
function loadLib(path: string): Promise<OpenLib> {
  const known = [...open.values()].find((l) => l.path === path);
  if (known) return Promise.resolve(known);
  let p = loadingLibs.get(path);
  if (!p) {
    p = (async () => {
      const st = await files.stat(path);
      const text = await files.read(path);
      const l = addLib(tableEntryFor(path)?.name ?? libraryNameFromFile(path), path, SymbolEditor.parse(text), st.mod_time, false);
      if (webos.embedded) await guard.watcher.track(path);
      return l;
    })().finally(() => loadingLibs.delete(path));
    loadingLibs.set(path, p);
  }
  return p;
}

/** Libraries 面板的庫名 → 開啟的庫（庫表中還沒載入的先載入）。 */
async function libByName(name: string): Promise<OpenLib | undefined> {
  const t = tableLibs.get(name);
  return t ? loadLib(t.path) : open.get(name);
}

/** 在 Libraries 面板雙擊（或 Enter）符號：載入所在的庫並開啟該符號（KiCad 的 LIB_TREE）。 */
async function openTreeSymbol(lib: string, name: string): Promise<void> {
  try {
    const l = await libByName(lib);
    if (!l) return;
    if (!l.ed.has(name)) return showError(`「${lib}」中沒有符號「${name}」`);
    selectSymbol(l, name);
    canvas.focus();
  } catch (e) {
    showError(`無法開啟「${lib}」：${errorText(e)}`);
  }
}

/**
 * 開啟時列出的預設庫（KiCad 的符號編輯器一開啟就列出全域與專案庫表中的庫）：全域庫表用使用者的
 * `~/.config/kicad/10.0/sym-lib-table`，沒有時用 KiCad 官方範本；專案庫表的同名項目優先，停用的項目不列。
 * 官方庫的符號清單來自部署時的索引，點開符號時才載入整個庫檔。
 */
async function loadLibTables(): Promise<void> {
  const read = (path: string) => files.read(path).then((t) => readSymLibTable(t).entries(), () => null);
  const global = (await read(USER_SYM_LIB_TABLE)) ?? (await read(GLOBAL_SYM_LIB_TABLE)) ?? [];
  const project = projectDir ? ((await read(joinPath(projectDir, 'sym-lib-table'))) ?? []) : [];
  tableLibs.clear();
  for (const t of mergeSymLibTables(project, global, projectDir)) tableLibs.set(t.name, t);
  symIndex.clear();
  const idx = await files.read(SYMBOL_INDEX_PATH).then(parseSymbolIndex, () => []);
  for (const l of idx) symIndex.set(`${KICAD_PATH_VARS.KICAD10_SYMBOL_DIR}/${l.name}.kicad_sym`, l.symbols);
  treeRev++;
}

/** File → New Library（KiCad：存檔對話框 New Symbol Library，按 Save 立即建立空的庫檔）。 */
async function newLibrary(): Promise<void> {
  const choice = tableChoice(['Add new library to global library table', 'Add new library to project library table']);
  const path = await fileDialog({ title: 'New Symbol Library', mode: 'save', fs: files, dir: startDir(), name: 'New_Library.kicad_sym', filters: [SYM_FILTER], places: placesFor(), extra: choice.el });
  canvas.focus();
  if (!path) return;
  try {
    const ed = SymbolEditor.create();
    const fi = await files.write(path, ed.serialize());
    ed.markSaved();
    const l = addLib(libraryNameFromFile(path), path, ed, fi.mod_time, false);
    if (webos.embedded) await guard.watcher.track(path);
    if (choice.project()) await addToProjectTable(l.name, path);
    message = `已建立 ${baseName(path)}`;
    selectSymbol(l, '');
  } catch (e) {
    showError(`無法建立「${path}」：${errorText(e)}`);
  }
}

/** 自動儲存：只寫有路徑、可寫且沒有被別人改過的庫；不開任何對話框。 */
async function autoSave(): Promise<void> {
  const skipped: string[] = [];
  for (const l of [...open.values()]) {
    if (!l.ed.dirty || !l.path || (writableVolumes && onReadOnlyVolume(l.path, writableVolumes))) continue;
    const st = await files.stat(l.path).catch(() => null);
    if (st && l.mtime && st.mod_time !== l.mtime) skipped.push(baseName(l.path));
    else await writeLib(l, l.path, true);
  }
  if (skipped.length) showError(`未自動儲存：${skipped.join('、')} 已被其他程式修改`);
}

async function externalChange(paths: string[]): Promise<void> {
  for (const l of [...open.values()]) {
    if (!l.path || !paths.includes(l.path)) continue;
    const warn = l.ed.dirty ? '重新載入會放棄尚未儲存的變更。' : '';
    if (await confirmDialog('檔案已被其他程式修改', `「${baseName(l.path)}」已在磁碟上變更，要重新載入嗎？${warn}`, '重新載入', l.ed.dirty)) await reloadLib(l);
  }
  canvas.focus();
}

async function saveLib(l: OpenLib | null): Promise<void> {
  if (!l) return;
  if (!l.path) return saveLibAs(l);
  try {
    const st = await files.stat(l.path).catch(() => null);
    if (st && l.mtime && st.mod_time !== l.mtime && !(await confirmDialog('檔案已被修改', `「${baseName(l.path)}」在開啟後已被修改。要用目前的內容覆寫嗎？`, '覆寫', true))) return;
    await writeLib(l, l.path);
  } catch (e) {
    showError(`儲存失敗：${errorText(e)}`);
  }
}

async function writeLib(l: OpenLib, path: string, auto = false): Promise<void> {
  await guard.own(async () => {
    const fi = await files.write(path, l.ed.serialize());
    l.path = path;
    l.mtime = fi.mod_time;
    l.fresh = false;
    l.ed.markSaved();
    if (webos.embedded) await guard.watcher.track(path);
  });
  message = `${auto ? '已自動儲存' : '已儲存'} ${baseName(path)}`;
  refresh();
  if (projectDir && path.startsWith(joinPath(projectDir, ''))) await backupCurrentProject(projectDir);
}

async function backupCurrentProject(dir: string): Promise<void> {
  const pro = (await files.list(dir).catch(() => [])).find((e) => !e.is_dir && e.name.endsWith('.kicad_pro'));
  if (pro) await guard.backup(dir, pro.name.replace(/\.kicad_pro$/, ''));
}

/** File → Add Library（KiCad：開檔對話框 Add Symbol Library）。 */
async function addLibrary(): Promise<void> {
  const choice = tableChoice(['Add new library to global library table', 'Add new library to project library table']);
  const path = await fileDialog({ title: 'Add Symbol Library', mode: 'open', fs: files, dir: startDir(), filters: [SYM_FILTER, TABLE_FILTER], places: placesFor(), extra: choice.el });
  canvas.focus();
  if (!path) return;
  try {
    if (/sym-lib-table$/.test(path)) return await openLibTable(path);
    const l = await openFile(path);
    if (choice.project()) await addToProjectTable(l.name, path);
  } catch (e) {
    showError(`無法開啟「${path}」：${errorText(e)}`);
  }
}

/** 讀庫表，把項目列在庫樹（點擊才載入）；`${KIPRJMOD}` 解為庫表所在資料夾。 */
async function openLibTable(path: string): Promise<void> {
  const t = readSymLibTable(await files.read(path));
  const dir = parentOf(path);
  for (const e of t.entries()) {
    const p = libUriToPath(e.uri, dir) ?? expandLibUri(e.uri, { KIPRJMOD: dir });
    if (!e.disabled && !tableLibs.has(e.name)) tableLibs.set(e.name, { name: e.name, descr: e.descr, path: p, source: 'project' });
  }
  treeRev++;
  message = `庫表 ${baseName(path)}：${t.entries().length} 個庫`;
  renderTree();
  refreshStatus();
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
  libTree.reveal(l.name, name || undefined);
  fit();
}

const NO_PINS: ReadonlySet<string> = new Set();
/** 開啟的庫的符號清單（含說明、關鍵字、衍生），在庫樹重建時才重算。 */
const itemCache = new WeakMap<SymbolEditor, { rev: number; items: FpTreeItem[] }>();

function openItems(l: OpenLib): FpTreeItem[] {
  const c = itemCache.get(l.ed);
  if (c && c.rev === treeRev) return c.items;
  const e = l.ed;
  const items = e.names().map((n) => ({ name: n, desc: e.field(n, 'Description')?.value ?? '', tags: e.field(n, 'ki_keywords')?.value ?? '', derived: !!e.parentOf(n) }));
  itemCache.set(e, { rev: treeRev, items });
  return items;
}

/** Libraries 面板的庫：庫表中的庫（已開啟的列出實際內容，官方庫用索引，其餘點開才載入），再加上不在庫表中的開啟的庫。 */
function panelLibs(): PanelLib[] {
  const out: PanelLib[] = [];
  const listed = new Set<OpenLib>();
  for (const t of tableLibs.values()) {
    const l = [...open.values()].find((x) => x.path === t.path);
    if (l) listed.add(l);
    const idx = symIndex.get(t.path);
    out.push({ name: l?.name ?? t.name, desc: t.descr, items: l ? openItems(l) : idx?.map((x) => ({ name: x.n, desc: x.d ?? '', tags: x.k ?? '', derived: !!x.e })) });
  }
  for (const l of open.values()) if (!listed.has(l)) out.push({ name: l.name, desc: l.path ?? '', items: openItems(l) });
  return out;
}

let shownRev = -1;
/** 庫樹的內容有變才重建（虛擬捲動，官方庫兩萬多個符號），否則只重畫目前符號與修改標記。 */
function renderTree(): void {
  const rev = treeRev * 2 + (curLib?.ed.dirty ? 1 : 0);
  if (rev !== shownRev) {
    shownRev = rev;
    libTree.refresh();
  } else libTree.repaint();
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
  const f = fitView(sceneBBox(shown()), view.w, view.h);
  // KiCad 10.0.8 的 Zoom to Fit 在符號四周留白（以 demo 的 7805 截圖量得約 1.4 倍）
  view = { ...f, scale: f.scale / 1.4 };
  draw();
}

/** 畫布色盤：預設照 KiCad Default；依 Preferences › Colors 的主題（applySymTheme）改寫。 */
const COLORS = { bg: '#f5f4ef', grid: '#b8b6ad', axis: '#1a1a1a', field: '#840084', reference: '#006464', value: '#006464', hidden: '#5ec2c2', pinType: '#4040ff', body: '#840000', fill: '#ffffc2', pin: '#840000', pinName: '#006464', pinNum: '#a90000', text: '#222222', sel: '#2563eb', conn: '#d97706', preview: '#2563eb' };

function applySymTheme(): void {
  const p = schPalette(symbolTheme(colorStore.get()));
  Object.assign(COLORS, { bg: p.background, grid: p.grid, axis: p.gridAxes, field: p.field, reference: p.reference, value: p.value, hidden: p.hidden, body: p.body, fill: p.bodyFill, pin: p.pin, pinName: p.pinName, pinNum: p.pinNumber, text: p.body, sel: p.selection });
  draw();
}

function drawOps(c: CanvasRenderingContext2D, ops: DrawOp[], opts: { color?: string; selectedOnly?: boolean; dim?: boolean } = {}, v: View = view): void {
  const isSel = (r?: ItemRef): boolean => !!r && selection.some((s) => sameRef(s, r));
  for (const op of ops) {
    const sel = isSel(op.ref);
    if (opts.selectedOnly && !sel) continue;
    const color = opts.color ?? (op.op === 'text' ? (op.role === 'pin-name' ? COLORS.pinName : op.role === 'pin-number' ? COLORS.pinNum : COLORS.text) : op.op === 'path' && op.role === 'pin' ? COLORS.pin : COLORS.body);
    if (op.op === 'text') {
      const p = toScreen(v, op.at);
      c.save();
      c.translate(p.x, p.y);
      if (op.rot === 90) c.rotate(-Math.PI / 2);
      c.fillStyle = color;
      c.textAlign = op.align;
      c.textBaseline = 'middle';
      c.font = `${Math.max(6, op.size * v.scale * 0.8)}px sans-serif`;
      if (sel && !opts.color) {
        c.strokeStyle = COLORS.sel;
        c.lineJoin = 'round';
        c.lineWidth = 6;
        c.strokeText(op.text, 0, 0);
      }
      c.fillText(op.text, 0, 0);
      c.restore();
      continue;
    }
    c.beginPath();
    if (op.op === 'circle') {
      const p = toScreen(v, op.c);
      c.arc(p.x, p.y, Math.max(0.5, op.r * v.scale), 0, Math.PI * 2);
    } else {
      op.pts.forEach((pt, i) => {
        const s = toScreen(v, pt);
        if (i === 0) c.moveTo(s.x, s.y);
        else c.lineTo(s.x, s.y);
      });
      if (op.closed) c.closePath();
    }
    if (sel && !opts.color) {
      // 選取：Selection highlight 色的外暈，物件維持自己的顏色
      c.lineWidth = Math.max(1, op.width * v.scale) + 6;
      c.strokeStyle = COLORS.sel;
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.setLineDash([]);
      c.stroke();
    }
    if (op.fill !== 'none' && !opts.selectedOnly) {
      c.fillStyle = op.fill === 'background' ? COLORS.fill : color;
      c.fill();
    }
    c.lineWidth = Math.max(1, op.width * v.scale);
    c.strokeStyle = color;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.setLineDash(op.dash.map((d) => d * v.scale * 0.5));
    c.stroke();
    c.setLineDash([]);
  }
}

/** 目前工具使用的吸附格點（Display Options › Snap to grid；覆寫開啟時依工具取 Grid Overrides）；0＝不吸附。 */
function snapStep(): number {
  const mode = dispPrefs.snapMode;
  if (mode === 'never' || (mode === 'shown' && !display.grid)) return 0;
  if (gridOverrideOn) {
    const o = gridPrefs.get();
    const kind: OverrideKey = drafter.tool === 'pin' || drafter.tool === 'select' ? 'connected' : drafter.tool === 'text' ? 'text' : 'graphics';
    return overrideFor(o, kind) ?? grid;
  }
  return grid;
}

const gridLabelIn = (mm: number): string => fmtLen(mm) + (display.units === 'mils' ? ' mil' : ` ${display.units}`);
function fillGridSel(): void {
  gridSel.replaceChildren(...gridList.map((g) => h('option', { value: String(g), selected: Math.abs(g - grid) < 1e-9 }, gridLabelIn(g))));
}
function setGrid(mm: number): void {
  grid = mm;
  fillGridSel();
  refreshStatus();
  draw();
}

/** 把 Grids 頁的設定套到畫面（開啟時與偏好設定按 OK 後）。 */
function applyGridPrefs(): void {
  const p = gridPrefs.get();
  gridList = [...p.grids];
  fastGrid.a = p.fast1;
  fastGrid.b = p.fast2;
  if (!gridList.some((g) => Math.abs(g - grid) < 1e-9)) grid = gridList[p.fast1]!;
  fillGridSel();
}

/** 把 Display Options 與 Editing Options 的值套到畫面狀態。 */
function applySymPrefs(): void {
  dispPrefs = symDisplay.get();
  editPrefs = symEditing.get();
  showHiddenPins = dispPrefs.hiddenPins === true;
  display.hiddenFields = dispPrefs.hiddenFields === true;
  display.electricalTypes = dispPrefs.electricalType === true;
  display.crosshair = dispPrefs.cursor as CrosshairMode;
  drawStyle.width = Number(editPrefs.lineWidth ?? 0) * 0.0254;
  drawStyle.textSize = Number(editPrefs.textSize ?? 50) * 0.0254;
  actions?.notify();
  refresh();
}

function persistDisplay(patch: FormValues): void {
  symDisplay.set({ ...symDisplay.get(), ...patch });
  dispPrefs = symDisplay.get();
}

function draw(): void {
  const c = ctx();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = COLORS.bg;
  c.fillRect(0, 0, view.w, view.h);
  // 格點（樣式、粗細與最小間距見 Preferences › Display Options）
  if (display.grid) {
    const a = toWorld(view, { x: 0, y: view.h });
    const b = toWorld(view, { x: view.w, y: 0 });
    drawGrid(c, { style: (dispPrefs.gridStyle as GridStyle) ?? 'dots', thickness: Number(dispPrefs.gridThickness ?? 1), minSpacing: Number(dispPrefs.minGridSpacing ?? 10), color: COLORS.grid }, { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) }, grid, view.scale, (x, y) => {
      const s2 = toScreen(view, { x, y });
      return [s2.x, s2.y];
    });
  }
  const o = toScreen(view, { x: 0, y: 0 });
  c.strokeStyle = COLORS.axis;
  c.lineWidth = 1;
  c.beginPath();
  const ax = Math.round(o.x) + 0.5;
  const ay = Math.round(o.y) + 0.5;
  c.moveTo(0, ay);
  c.lineTo(view.w, ay);
  c.moveTo(ax, 0);
  c.lineTo(ax, view.h);
  c.stroke();

  const e = ed();
  if (e && sym()) {
    const p = e.props(curSym);
    const list = shown();
    const ops = buildScene(list, { nameOffset: p.pinNamesOffset, hidePinNames: p.pinNamesHidden, hidePinNumbers: p.pinNumbersHidden, showHiddenPins });
    drawOps(c, ops);
    // 腳位連線端
    c.strokeStyle = COLORS.pin;
    c.lineWidth = 1;
    for (const i of list) {
      if (i.kind !== 'pin') continue;
      const s = toScreen(view, i.pin.at);
      c.beginPath();
      c.arc(s.x, s.y, Math.max(2, 0.381 * view.scale), 0, Math.PI * 2);
      c.stroke();
    }
    if (display.electricalTypes) drawPinTypes(c, list);
    drawFieldsPreview(c, e);
    drawPointHandles(c);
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
    const crossing = marquee.b.x < marquee.a.x;
    c.strokeStyle = crossing ? '#2e9b3f' : '#4c8dff';
    c.fillStyle = crossing ? 'rgba(46,155,63,0.12)' : 'rgba(76,141,255,0.12)';
    if (crossing) c.setLineDash([4, 3]);
    c.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    c.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    c.setLineDash([]);
  }
  // 游標（KiCad 的 GAL 游標，與原理圖相同）：吸附後的位置畫 80 px 的十字，rgb(15,15,15)；選取工具中以一半的不透明度
  if (lastMouse && (drafter.tool !== 'select' || dispPrefs.alwaysCursor !== false)) {
    const s = toScreen(view, cursor);
    const x = Math.round(s.x) + 0.5;
    const y = Math.round(s.y) + 0.5;
    c.strokeStyle = drafter.tool === 'select' ? 'rgba(15, 15, 15, 0.5)' : 'rgb(15, 15, 15)';
    c.lineWidth = 1;
    c.beginPath();
    traceCrosshair(c, display.crosshair, x, y, view.w, view.h);
    c.stroke();
  }
}

const graphicOpsOf = (g: GraphicSpec): DrawOp[] => graphicOps(g);

/** View → Show Pin Electrical Types：在腳位的連接端外側標出電氣類型（文字同 KiCad）。 */
const PIN_TYPE_TEXT: Record<string, string> = {
  input: 'Input', output: 'Output', bidirectional: 'Bidirectional', tri_state: 'Tri-state', passive: 'Passive', free: 'Free',
  unspecified: 'Unspecified', power_in: 'Power input', power_out: 'Power output', open_collector: 'Open collector',
  open_emitter: 'Open emitter', no_connect: 'Unconnected',
};
function drawPinTypes(c: CanvasRenderingContext2D, list: ItemInfo[]): void {
  c.fillStyle = COLORS.pinType;
  c.font = `${Math.max(7, 1.016 * view.scale)}px sans-serif`;
  c.textBaseline = 'middle';
  const gap = Math.max(4, 0.6 * view.scale);
  for (const i of list) {
    if (i.kind !== 'pin') continue;
    const s = toScreen(view, i.pin.at);
    const a = ((i.pin.angle % 360) + 360) % 360;
    // 腳位朝向是從連接端指向本體；類型標在連接端的另一側，垂直腳位的文字轉 90°
    c.save();
    c.translate(s.x, s.y);
    if (a === 90 || a === 270) c.rotate(-Math.PI / 2);
    const after = a === 180 || a === 270;
    c.textAlign = after ? 'left' : 'right';
    c.fillText(PIN_TYPE_TEXT[i.pin.type] ?? i.pin.type, after ? gap : -gap, 0);
    c.restore();
  }
}

/** 欄位文字（Reference／Value）的位置示意。 */
function drawFieldsPreview(c: CanvasRenderingContext2D, e: SymbolEditor): void {
  for (const f of e.fields(curSym)) {
    if ((f.hidden && !display.hiddenFields) || f.value === '') continue;
    const s = toScreen(view, f.at);
    c.fillStyle = f.hidden ? COLORS.hidden : f.name === 'Reference' ? COLORS.reference : f.name === 'Value' ? COLORS.value : COLORS.field;
    c.font = `${Math.max(6, f.size * view.scale * 0.8)}px sans-serif`;
    c.textBaseline = 'middle';
    c.textAlign = f.justify.includes('right') ? 'right' : f.justify.includes('left') ? 'left' : 'center';
    c.fillText(f.value, s.x, s.y);
  }
}

// ---- 畫布互動 ----

let mousePrefs: MousePrefsStore;
let toolbarStore: ToolbarPrefsStore;
let tbTop: Toolbar;
let tbLeft: Toolbar;
let tbRight: Toolbar;
const topControls: Record<string, () => HTMLElement | null> = { 'control.UnitSelector': () => unitSel, 'control.BodyStyleSelector': () => styleSel };

/** Preferences › Toolbars 按 OK 後：依新的內容重建三條工具列。 */
function applyToolbars(): void {
  const p = toolbarStore.get();
  const swap = (old: Toolbar, name: ToolbarName, orient: 'horizontal' | 'vertical', controls?: Record<string, () => HTMLElement | null>): Toolbar => {
    const t = new Toolbar(effectiveToolbar(p, name, SYM_TOOLBAR_DEFAULTS), actions, orient, controls);
    old.el.replaceWith(t.el);
    old.dispose();
    return t;
  };
  tbTop = swap(tbTop, 'Top main', 'horizontal', topControls);
  tbLeft = swap(tbLeft, 'Left', 'vertical');
  tbRight = swap(tbRight, 'Right', 'vertical');
  requestAnimationFrame(resize);
}
let dragButton: { action: 'pan' | 'zoom' | 'none'; anchor: Vec2 } = { action: 'pan', anchor: { x: 0, y: 0 } };
let lastPointer: { x: number; y: number } | null = null;
let lastWheel = 0;
const ctrlKey = trackCtrlKey(window);
let marquee: { a: Vec2; b: Vec2 } | null = null;
let drag: { start: Vec2; last: Vec2; moved: boolean } | null = null;

/**
 * 點編輯器（選取單一圖形時的把手）：拖曳中直接改節點預覽，放開時還原再用一個復原步驟套用。
 * 拖矩形的邊且 Editing Options 的 Keep pins attached when dragging edges 開著時，貼在該邊上的腳位一起移動（KiCad 10.0.8 實測，D12A-64）。
 */
let pointDrag: { info: ItemInfo; id: number; orig: SList; pins: { info: ItemInfo; orig: SList }[]; to: Vec2; moved: boolean } | null = null;

function pointEditItem(): ItemInfo | undefined {
  if (drafter.tool !== 'select' || drag || marquee || !sym()) return undefined;
  const sel = shown().filter((i) => selection.some((s) => sameRef(s, i.ref)));
  const only = sel.length === 1 && selection.length === 1 ? sel[0] : undefined;
  return only && only.kind === 'graphic' && POINT_EDITABLE.has(only.node.head) ? only : undefined;
}

function drawPointHandles(c: CanvasRenderingContext2D): void {
  const info = pointEditItem();
  if (!info) return;
  // KiCad：角與一般頂點是黑色方塊、邊的中點是黑色圓點（約 8 px）；背景是深色時改畫白色
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(COLORS.bg);
  const dark = m ? (0.299 * parseInt(m[1]!, 16) + 0.587 * parseInt(m[2]!, 16) + 0.114 * parseInt(m[3]!, 16)) < 110 : false;
  c.fillStyle = dark ? '#ffffff' : '#000000';
  for (const h of pointHandles(info.node)) {
    const s = toScreen(view, h.at);
    c.beginPath();
    if (h.kind === 'edge' || h.kind === 'radius') c.arc(s.x, s.y, 4, 0, Math.PI * 2);
    else c.rect(s.x - 4, s.y - 4, 8, 8);
    c.fill();
  }
}

/** 按在把手上就開始拖曳；回傳是否接手。 */
function startPointDrag(world: Vec2): boolean {
  const info = pointEditItem();
  if (!info) return false;
  const tol = 7 / view.scale;
  const hit = pointHandles(info.node).find((h) => Math.hypot(h.at.x - world.x, h.at.y - world.y) <= tol);
  if (!hit) return false;
  // 目前單元畫面上的腳位（矩形常放在共用的 unit 0，腳位在 unit 1、2…）
  const pins = shown().filter((i) => i.kind === 'pin');
  pointDrag = { info, id: hit.id, orig: info.node.clone(), pins: pins.map((p) => ({ info: p, orig: p.node.clone() })), to: hit.at, moved: false };
  return true;
}

/** 拖到 `to` 時圖形與跟著移動的腳位要做的修改（`rect` 是還沒動過的矩形）。 */
function pointEdits(d: NonNullable<typeof pointDrag>, rect: SList): { fn: (n: SList) => void; moves: { ref: ItemRef; dx: number; dy: number }[] } {
  const keep = editPrefs.keepPinsAttached !== false && d.info.node.head === 'rectangle';
  const geoms = d.pins.map((p) => (p.info.kind === 'pin' ? { at: p.info.pin.at, angle: p.info.pin.angle, length: p.info.pin.length } : { at: { x: NaN, y: NaN }, angle: 0, length: 0 }));
  const moves = keep ? attachedPinMoves(rect, d.id, d.to, geoms).map((m) => ({ ref: d.pins[m.index]!.info.ref, dx: m.dx, dy: m.dy })) : [];
  return {
    fn: (n) => {
      movePoint(n, d.id, d.to);
      if (n.head === 'rectangle') normalizeRect(n);
    },
    moves,
  };
}

function restoreNode(node: SList, orig: SList): void {
  node.items.splice(0, node.items.length, ...orig.clone().items);
}

function dragPoint(world: Vec2): void {
  const d = pointDrag;
  if (!d || (world.x === d.to.x && world.y === d.to.y)) return;
  d.to = world;
  d.moved = true;
  // 每次從原狀態重算（弧的模式不是單純移動座標，累積套用會漂移）
  restoreNode(d.info.node, d.orig);
  for (const p of d.pins) restoreNode(p.info.node, p.orig);
  const { fn, moves } = pointEdits(d, d.orig);
  fn(d.info.node);
  for (const m of moves) {
    const p = d.pins.find((q) => q.info.ref === m.ref)!;
    transformSymItem(p.info.node, translateT(m.dx, m.dy));
  }
}

function endPointDrag(cancel = false): void {
  const d = pointDrag;
  pointDrag = null;
  if (!d || !d.moved) return;
  restoreNode(d.info.node, d.orig);
  for (const p of d.pins) restoreNode(p.info.node, p.orig);
  if (!cancel) {
    const { fn, moves } = pointEdits(d, d.info.node);
    run(() => ed()!.editPoint(d.info.ref, fn, moves));
  }
  refresh();
}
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
    const action = wheelAction(mousePrefs.get(), ev, ctrlKey(), ev.timeStamp - lastWheel);
    lastWheel = ev.timeStamp;
    view = 'zoom' in action ? zoomAt(view, { x: ev.clientX - r.left, y: ev.clientY - r.top }, action.zoom) : pan(view, action.pan.x, action.pan.y);
    draw();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (ev) => {
    canvas.focus();
    // 放置腳位、文字時會在這裡開對話框：擋掉 mousedown 的預設動作，焦點才不會被拉回畫布
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    if (ev.button === 1 || ev.button === 2 || (ev.altKey && drafter.tool !== 'select')) {
      if (ev.button === 2 && drafter.active) return void finishDrawing();
      panning = { x: ev.clientX, y: ev.clientY };
      const rc = canvas.getBoundingClientRect();
      dragButton = { action: ev.button === 1 ? mousePrefs.get().middleDrag : ev.button === 2 ? mousePrefs.get().rightDrag : 'pan', anchor: { x: ev.clientX - rc.left, y: ev.clientY - rc.top } };
      return;
    }
    if (ev.button !== 0 || !sym()) return;
    const p = snap(worldOf(ev), snapStep());
    if (drafter.tool === 'select') {
      if (!ev.shiftKey && startPointDrag(worldOf(ev))) return;
      const found = hitCandidates(selectable(shown()), worldOf(ev), 6 / view.scale);
      const hit = found[0]?.item;
      const tied = ev.altKey ? found : found.filter((c) => c.score - found[0]!.score < 1e-6);
      if (tied.length > 1) {
        const at = { x: ev.clientX, y: ev.clientY };
        const add = ev.shiftKey;
        window.addEventListener('pointerup', () => void clarifySelection(at.x, at.y, tied.map((c) => itemTitle(c.item))).then((n) => {
          if (n === undefined) return;
          const ref = tied[n]!.item.ref;
          selection = add ? [...selection.filter((s) => !sameRef(s, ref)), ref] : [ref];
          refreshSelection();
          draw();
        }), { once: true });
        return;
      }
      if (hit) {
        const was = selection.some((s) => sameRef(s, hit.ref));
        if (!was) selection = ev.shiftKey ? [...selection, hit.ref] : [hit.ref];
        else if (ev.shiftKey) selection = selection.filter((s) => !sameRef(s, hit.ref));
        if (canDragItem(mousePrefs.get(), was)) drag = { start: p, last: p, moved: false };
        else if (!ev.shiftKey) marquee = { a: worldOf(ev), b: worldOf(ev) };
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
      if (dragButton.action === 'pan') view = pan(view, ev.clientX - panning.x, ev.clientY - panning.y);
      else if (dragButton.action === 'zoom') view = zoomAt(view, dragButton.anchor, dragZoomFactor(ev.clientY - panning.y));
      panning = { x: ev.clientX, y: ev.clientY };
      return draw();
    }
    if (motionPans(mousePrefs.get(), ev) && lastPointer) view = pan(view, ev.clientX - lastPointer.x, ev.clientY - lastPointer.y);
    lastPointer = { x: ev.clientX, y: ev.clientY };
    if (drag) {
      const r = canvas.getBoundingClientRect();
      const d = autoPanDelta(mousePrefs.get(), { x: ev.clientX - r.left, y: ev.clientY - r.top }, { w: r.width, h: r.height });
      if (d.x || d.y) view = pan(view, d.x, d.y);
    }
    cursor = snap(worldOf(ev), snapStep());
    const rc = canvas.getBoundingClientRect();
    lastMouse = { x: ev.clientX - rc.left, y: ev.clientY - rc.top };
    if (pointDrag) {
      dragPoint(cursor);
      refreshStatus();
      return draw();
    }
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
    if (pointDrag) return endPointDrag();
    if (drag) {
      if (drag.moved) ed()!.history.commit();
      drag = null;
      refresh();
    }
    if (marquee) {
      const end = worldOf(ev);
      // 沒有拖出範圍（只是點一下）時保留按下時的選取
      if (Math.hypot(end.x - marquee.a.x, end.y - marquee.a.y) * view.scale > 3) selection = itemsInRect(selectable(shown()), marquee.a, end).map((i) => i.ref);
      marquee = null;
      refreshSelection();
    }
  });
  canvas.addEventListener('dblclick', (ev) => {
    if (drafter.tool === 'polyline' || drafter.tool === 'polygon') return finishDrawing();
    if (drafter.tool !== 'select' || !sym()) return;
    const hit = hitTest(selectable(shown()), worldOf(ev), 6 / view.scale);
    selection = hit ? [hit.ref] : [];
    refreshSelection();
    editSelection();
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
  const where = { unit: unit, bodyStyle };
  if (g.kind === 'text') {
    const spec = g;
    // KiCad：Text Properties 以空白的文字開啟；OK 且有文字才放置
    return placeAndEdit('Place Text', () => e.addGraphic(curSym, spec, where), (i) => (i.node.argText(0) ?? '').trim() !== '');
  }
  const r = run(() => e.addGraphic(curSym, g, where));
  if (r) selection = [r];
  refresh();
}

function placePin(p: Vec2): void {
  const e = ed();
  if (!e) return;
  const body = sceneBBox(shown().filter((i) => i.kind === 'graphic' && i.graphic.kind === 'rectangle'));
  const angle = pinAngleOverride ?? SIDE_ANGLE[sideFor(p, body)];
  // KiCad 10 的新腳位：名稱、編號空白，Input、Line、100 mils，Pin Properties 開啟（place-pin.txt）
  void placeAndEdit('Place Pin', () => e.addPin(curSym, { number: '', name: '', type: 'input', at: p, angle, length: Number(editPrefs.pinLength ?? 100) * 0.0254, nameSize: Number(editPrefs.pinNameSize ?? 50) * 0.0254, numberSize: Number(editPrefs.pinNumberSize ?? 50) * 0.0254 }, { unit, bodyStyle }), (i) => {
    if (i.kind === 'pin') lastPin = { ...i.pin, unit, bodyStyle };
    return true;
  });
}

/** KiCad：放下物件後開它的屬性對話框；OK 才算放置（一個復原步驟），Cancel 收回。 */
async function placeAndEdit(title: string, add: () => ItemRef, keep: (i: ItemInfo) => boolean = () => true): Promise<void> {
  const e = ed();
  if (!e || !sym()) return;
  e.history.begin(title);
  let ok = false;
  try {
    const r = add();
    selection = [];
    refresh();
    const i = items().find((x) => sameRef(x.ref, r));
    if (i) ok = (await editItemDialog(i, dialogCtx())) && keep(i);
  } catch (err) {
    showError(err);
  }
  if (ok) e.history.commit();
  else e.history.rollback();
  refresh();
  canvas.focus();
}

function setTool(t: Tool): void {
  drafter.setTool(t);
  pinAngleOverride = null;
  canvas.classList.toggle('crosshair', t !== 'select');
  actions.notify();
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
    pages: {
      'Symbol Editor/Display Options': formPageSpec(symDisplay, SYM_DISPLAY_SPEC),
      'Symbol Editor/Grids': gridsPageSpec(gridPrefs),
      'Symbol Editor/Editing Options': formPageSpec(symEditing, SYM_EDITING_SPEC),
      'Symbol Editor/Colors': symbolColorsPageSpec(colorStore),
      'Symbol Editor/Toolbars': toolbarsPageSpec(toolbarStore, SYM_TOOLBAR_DEFAULTS),
    },
    onClose: () => {
      applyGridPrefs();
      applySymPrefs();
      applySymTheme();
      applyToolbars();
      canvas.focus();
    },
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
    if (pointDrag) endPointDrag(true);
    else if (drafter.active) drafter.cancel();
    else if (drafter.tool !== 'select') return setTool('select');
    else selection = [];
    refresh();
  });
  a('common.Interactive.finish', finishDrawing);
  a('common.Control.cursorDblClick', finishDrawing);
  // 格點：Alt+1／Alt+2 快速切換、Grid Override 與格點清單（Preferences › Grids）
  const fastTo = (k: 1 | 2): void => {
    fastGrid.active = k;
    const g = gridList[k === 1 ? fastGrid.a : fastGrid.b];
    if (g !== undefined) setGrid(g);
  };
  const stepGrid = (d: number): void => {
    const i = gridList.findIndex((g) => Math.abs(g - grid) < 1e-9);
    const g = gridList[Math.min(gridList.length - 1, Math.max(0, (i < 0 ? 0 : i) + d))];
    if (g !== undefined) setGrid(g);
  };
  a('common.Control.gridFast1', () => fastTo(1));
  a('common.Control.gridFast2', () => fastTo(2));
  a('common.Control.gridFastCycle', () => fastTo(fastGrid.active === 1 ? 2 : 1));
  a('common.Control.gridNext', () => stepGrid(1));
  a('common.Control.gridPrev', () => stepGrid(-1));
  a('common.Control.toggleGridOverrides', () => {
    gridOverrideOn = !gridOverrideOn;
    refreshStatus();
  }, undefined, () => gridOverrideOn);
  // Insert：以最後放下的腳位為樣板，沿垂直於腳位的方向偏移 Pitch of repeated pins，編號與名稱依 Label increment 遞增
  a('eeschema.InteractiveEdit.repeatDrawItem', () => {
    const e = ed();
    const p = lastPin;
    if (!e || !p || !sym()) return;
    const step = Number(editPrefs.pinPitch ?? 100) * 0.0254;
    const horizontal = p.angle === 0 || p.angle === 180;
    const at = horizontal ? { x: p.at.x, y: p.at.y - step } : { x: p.at.x + step, y: p.at.y };
    const inc = Number(editPrefs.labelIncrement ?? 1);
    const next = { ...p, at, number: incrementLabel(p.number, inc), name: incrementLabel(p.name, inc) };
    const r = run(() => e.addPin(curSym, { number: next.number, name: next.name, type: next.type, style: next.style, at, angle: next.angle, length: next.length, nameSize: next.nameSize, numberSize: next.numberSize, hidden: next.hidden }, { unit: next.unit, bodyStyle: next.bodyStyle }));
    if (r) {
      lastPin = { ...next, unit: next.unit, bodyStyle: next.bodyStyle };
      selection = [r];
      refresh();
    }
  }, hasSym);
  a('common.Control.cursorClick', () => {
    if (drafter.tool === 'select' || !sym()) return;
    if (drafter.tool === 'pin') return placePin(cursor);
    const g = drafter.click(cursor, drawStyle);
    if (g) void commitGraphic(g);
    else draw();
  });

  // File
  a('common.Control.newLibrary', () => void newLibrary());
  a('common.Control.addLibrary', () => void addLibrary());
  a('eeschema.SymbolLibraryControl.newSymbol', () => void newSymbol(curLib!), hasLib);
  a('common.Control.save', () => void saveLib(curLib), hasLib);
  a('common.Control.saveAll', () => void saveAll(), () => [...open.values()].some((l) => l.ed.dirty || !l.path));
  a('eeschema.SymbolLibraryControl.saveLibraryAs', () => void saveLibAs(curLib!), hasLib);
  a('common.Control.revert', () => void revertLib(curLib!), () => !!curLib?.path && curLib.ed.dirty);
  a('eeschema.SymbolLibraryControl.exportSymbolView', exportPng, hasSym);
  a('eeschema.InteractiveEdit.symbolProperties', () => void editSymbolProperties(), hasSym);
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
  // 剪貼簿：KiCad 10 的格式（可與桌面版 KiCad 的符號編輯器互相複製貼上）；瀏覽器不讓讀寫系統剪貼簿時退回上次複製的內容
  let clipboardText = '';
  const copySelection = (cut: boolean, native?: ClipboardEvent): void => {
    const e = ed();
    if (!e || !selection.length) return;
    const refs = selection;
    clipboardText = e.copyText(refs);
    native?.clipboardData?.setData('text/plain', clipboardText);
    native?.preventDefault();
    const what = cut ? '剪下' : '複製';
    message = `已${what} ${refs.length} 個項目`;
    if (!native) {
      void writeClipboardText(clipboardText).then((ok) => {
        if (ok) return;
        message = `已${what} ${refs.length} 個項目（瀏覽器不讓寫入系統剪貼簿，只能貼回這裡）`;
        refreshStatus();
      });
    }
    if (cut) {
      selection = [];
      run(() => e.removeItems(refs));
    } else refreshStatus();
  };
  const pasteSelection = async (given?: string): Promise<void> => {
    const e = ed();
    if (!e || !sym()) return;
    const text = given || (await readClipboardText()) || clipboardText;
    if (!text.trim()) {
      message = '剪貼簿是空的';
      return refreshStatus();
    }
    // 外框中心放在游標上，位移取整到目前的格點；貼上的項目保持選取，可立刻拖曳、旋轉或翻轉
    const refs = run(() => e.pasteText(curSym, text, { unit, bodyStyle }, cursor, snapStep()));
    if (!refs) return;
    selection = refs;
    message = `已貼上 ${refs.length} 個項目`;
    refresh();
  };
  // 鍵盤的 Ctrl+C／X／V 走瀏覽器的 copy／cut／paste 事件：不需要授權、區網 http 也能用，才會和瀏覽器外的剪貼簿互通
  const blockedByUi = (t: EventTarget | null): boolean => isTextInput(t) || !!document.querySelector('dialog:modal');
  document.addEventListener('copy', (ev) => void (!blockedByUi(ev.target) && hasSel() && copySelection(false, ev)));
  document.addEventListener('cut', (ev) => void (!blockedByUi(ev.target) && hasSel() && copySelection(true, ev)));
  document.addEventListener('paste', (ev) => {
    if (blockedByUi(ev.target) || !hasSym()) return;
    ev.preventDefault();
    void pasteSelection(ev.clipboardData?.getData('text/plain') ?? '');
  });
  a('common.Interactive.copy', () => copySelection(false), hasSel);
  a('common.Interactive.cut', () => copySelection(true), hasSel);
  a('common.Interactive.paste', () => void pasteSelection(), hasSym);
  a('common.Interactive.selectAll', () => {
    selection = selectable(shown()).map((i) => i.ref);
    refreshSelection();
  }, hasSym);
  a('common.Interactive.unselectAll', () => {
    selection = [];
    refreshSelection();
  }, hasSel);
  a('eeschema.InteractiveEdit.pinTable', () => openToolDialog('pins'), hasSym);
  a('eeschema.InteractiveEdit.properties', editSelection, hasSym);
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
  actions.implement('eeschema.SymbolLibraryControl.showHiddenPins', toggle(() => showHiddenPins, (v) => { showHiddenPins = v; persistDisplay({ hiddenPins: v }); }));
  actions.implement('eeschema.SymbolLibraryControl.showHiddenFields', toggle(() => display.hiddenFields, (v) => { display.hiddenFields = v; persistDisplay({ hiddenFields: v }); }));
  actions.implement('eeschema.SymbolLibraryControl.showElectricalTypes', toggle(() => display.electricalTypes, (v) => { display.electricalTypes = v; persistDisplay({ electricalType: v }); }));
  actions.implement('common.Control.toggleGrid', toggle(() => display.grid, (v) => (display.grid = v)));
  const units = { 'common.Control.metricUnits': 'mm', 'common.Control.mils': 'mils', 'common.Control.imperialUnits': 'in' } as const;
  const cross = { 'common.Control.cursorSmallCrosshairs': 'small', 'common.Control.cursorFullCrosshairs': 'full', 'common.Control.cursor45Crosshairs': '45' } as const;
  for (const [id, m] of Object.entries(cross)) a(id, () => {
    display.crosshair = m;
    persistDisplay({ cursor: m });
    actions.notify();
    draw();
  }, undefined, () => display.crosshair === m);
  a('common.Control.resetLocalCoords', () => {
    relOrigin = { ...cursor };
    refreshStatus();
  });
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
  fillGridSel();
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

/** File → Save Library As（KiCad：存檔對話框 Save Library '<名稱>' As...，下方四個庫表選項）。 */
async function saveLibAs(l: OpenLib): Promise<void> {
  const host = new KiDialog({ title: '' });
  const inTable = tableLibs.has(l.name);
  const r = new RadioCtrl(
    host,
    [
      { value: 'none', label: 'Do not update library tables' },
      { value: 'update', label: 'Update existing library table entry' },
      { value: 'global', label: 'Add new global library table entry' },
      { value: 'project', label: 'Add new project library table entry' },
    ],
    'none',
  );
  const off = (i: number, why: string) => {
    r.option(i).querySelector('input')!.disabled = true;
    r.option(i).title = why;
  };
  if (!inTable || !projectDir) off(1, '這個庫不在專案庫表中');
  off(2, '全域庫表是唯讀的 KiCad 官方庫（尚未支援）');
  if (!projectDir) off(3, '沒有開啟專案');
  const path = await fileDialog({ title: `Save Library '${l.name}' As...`, mode: 'save', fs: files, dir: l.path ? parentOf(l.path) : startDir(), name: `${l.name}.kicad_sym`, filters: [SYM_FILTER], places: placesFor(), extra: r.el });
  canvas.focus();
  if (!path) return;
  try {
    await writeLib(l, path);
    if (r.value === 'update' || r.value === 'project') await addToProjectTable(l.name, path);
  } catch (e) {
    showError(`儲存失敗：${errorText(e)}`);
  }
}

async function revertLib(l: OpenLib): Promise<void> {
  if (!l.path || !(await confirmDialog('Revert', `放棄「${l.name}」未儲存的修改，重新讀取檔案？`, '重新讀取', true))) return;
  await reloadLib(l);
}

async function reloadLib(l: OpenLib): Promise<void> {
  if (!l.path) return;
  try {
    const st = await files.stat(l.path);
    const fresh = SymbolEditor.parse(await files.read(l.path));
    l.ed = fresh;
    l.mtime = st.mod_time;
    treeRev++;
    if (webos.embedded) await guard.watcher.track(l.path);
    drafter.cancel();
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

const select = (options: readonly string[], value: string, onchange: (v: string) => void): HTMLSelectElement => {
  const s = h('select', {}, ...options.map((o) => h('option', { value: o, selected: o === value }, o)));
  s.addEventListener('change', () => onchange(s.value));
  return s;
};

/** Properties 面板：沒有選取時是符號本身，選取時是選取的項目。修改經過 run（錯誤顯示在上方、重畫）。 */
function renderProps(): void {
  const e = ed();
  if (!e) return propGrid.show('No objects selected', []);
  const sel = items().filter((i) => selection.some((s) => sameRef(s, i.ref)));
  const { title, groups } = symSelectionProps(sel, { e, name: sym(), changed: () => undefined });
  const guarded: PropGroup[] = groups.map((g) => ({ ...g, rows: g.rows.map((r) => (r.set ? { ...r, set: (v) => void run(() => r.set!(v)) } : r)) }));
  propGrid.show(title, guarded);
}

// ---- KiCad 對話框（dialogs.ts）----

function dialogCtx(): SymDialogContext {
  return {
    e: ed()!,
    name: curSym,
    unit,
    bodyStyle,
    units: () => display.units,
    changed: () => refresh(),
    pinPreview: drawPinPreview,
    renamed: (to) => {
      curSym = to;
    },
  };
}

/** E（Edit → Properties）：沒有選取時是 Library Symbol Properties，選一個時是它的對話框；選多個時顯示 Properties 面板。 */
function editSelection(): void {
  if (selection.length === 0) return void editSymbolProperties();
  if (selection.length > 1) return dock.show('properties', true);
  const i = items().find((x) => sameRef(x.ref, selection[0]!));
  if (i) void guardDialog(() => editItemDialog(i, dialogCtx()));
}

function editSymbolProperties(): Promise<void> {
  return guardDialog(() => symbolPropertiesDialog(dialogCtx()));
}

/** 對話框套用時的錯誤（例如衍生符號不能改圖形）顯示在上方。 */
async function guardDialog(open: () => Promise<boolean>): Promise<void> {
  if (!ed() || !sym()) return;
  try {
    banner.hidden = true;
    await open();
  } catch (err) {
    showError(err);
  }
  refresh();
  canvas.focus();
}

/** Pin Properties 的預覽：腳位（含名稱、編號）縮放到預覽區中央。 */
function drawPinPreview(cv: HTMLCanvasElement, pin: PinInfo): void {
  const w = 292;
  const hgt = 286;
  const r = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * r)) {
    cv.width = Math.round(w * r);
    cv.height = Math.round(hgt * r);
  }
  const c = cv.getContext('2d');
  if (!c) return;
  c.setTransform(r, 0, 0, r, 0, 0);
  c.fillStyle = COLORS.bg;
  c.fillRect(0, 0, w, hgt);
  const p = ed()?.props(curSym);
  const ops = pinOps(pin, p?.pinNamesOffset ?? 0.508, false, false);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const op of ops) {
    if (op.op === 'text') {
      xs.push(op.at.x - op.text.length * op.size * 0.3, op.at.x + op.text.length * op.size * 0.3);
      ys.push(op.at.y - op.size, op.at.y + op.size);
    } else if (op.op === 'circle') {
      xs.push(op.c.x - op.r, op.c.x + op.r);
      ys.push(op.c.y - op.r, op.c.y + op.r);
    } else for (const q of op.pts) (xs.push(q.x), ys.push(q.y));
  }
  const v = fitView({ minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }, w, hgt, 24);
  drawOps(c, ops, {}, v);
  const s = toScreen(v, pin.at);
  c.fillStyle = COLORS.conn;
  c.fillRect(s.x - 2.5, s.y - 2.5, 5, 5);
}

// ---- 函式庫樹的右鍵選單（KiCad 10：tree-symbol.md、tree-library.md）----

let treeMenu: ContextMenu | null = null;
/** Cut／Copy 的符號（Paste Symbol 貼到右鍵的庫）。 */
let symClipboard: { lib: string; name: string; cut: boolean } | null = null;

function openTreeMenu(ev: MouseEvent, l: OpenLib, name: string | null): void {
  ev.preventDefault();
  if (!treeMenu) {
    treeMenu = new ContextMenu(actions, SYMEDIT_TREE_ACTIONS);
    treeMenu.onClose(() => canvas.focus());
  }
  const e = l.ed;
  const onSym = name !== null && e.has(name);
  const go = (fn: () => void | Promise<void>) => ({ run: () => void fn() });
  const dyn: Record<string, { run(): void; enabled?: boolean }> = {
    'New Symbol': go(() => newSymbol(l)),
    Save: go(() => saveLib(l)),
    'Save Library As': go(() => saveLibAs(l)),
    Revert: { ...go(() => revertLib(l)), enabled: !!l.path && e.dirty },
    'Paste Symbol': { ...go(() => pasteSymbol(l)), enabled: !!symClipboard && open.has(symClipboard.lib) },
  };
  if (onSym) {
    const n = name!;
    Object.assign(dyn, {
      'Derive from Existing Symbol': go(() => symbolAction('derive', l, n)),
      Cut: go(() => void (symClipboard = { lib: l.name, name: n, cut: true })),
      Copy: go(() => void (symClipboard = { lib: l.name, name: n, cut: false })),
      'Duplicate Symbol': go(() => symbolAction('copy', l, n)),
      'Delete Symbol': go(() => symbolAction('delete', l, n)),
      'Rename Symbol': go(() => symbolAction('rename', l, n)),
      'Symbol Properties': go(() => {
        if (l !== curLib || n !== curSym) selectSymbol(l, n);
        return editSymbolProperties();
      }),
    });
  }
  let menu = onSym ? SYMEDIT_TREE_MENUS.symbol : SYMEDIT_TREE_MENUS.library;
  if (onSym && e.parentOf(name!)) {
    // 衍生符號多一個 Flatten Symbol（KiCad 只對衍生符號顯示；錄製用的符號不是衍生的，位置放在 Derive 之後）
    const k = menu.findIndex((x) => x.type === 'item' && x.label.startsWith('Derive from Existing Symbol'));
    menu = [...menu.slice(0, k + 1), { type: 'item', label: 'Flatten Symbol', key: '', checkable: false }, ...menu.slice(k + 1)];
    const n = name!;
    dyn['Flatten Symbol'] = go(() => void run(() => e.flattenSymbol(n)));
  }
  treeMenu.open(menu, ev.clientX, ev.clientY, dyn);
}

function pasteSymbol(dst: OpenLib): void {
  const c = symClipboard;
  if (!c) return;
  const src = open.get(c.lib);
  if (!src || !src.ed.has(c.name)) return void showError(`剪貼簿中的符號「${c.name}」已不存在`);
  if (c.lib === dst.name) {
    if (c.cut) return;
    // 同一個庫：與 KiCad 相同，貼上的複本換一個不重複的名稱
    let k = 1;
    while (dst.ed.has(`${c.name}_${k}`)) k++;
    const to = `${c.name}_${k}`;
    run(() => {
      dst.ed.copySymbol(c.name, to);
      selectSymbol(dst, to);
    });
    return;
  }
  dropSymbol(c.lib, c.name, dst.name, c.cut);
  if (c.cut) symClipboard = null;
}

async function symbolAction(kind: 'copy' | 'rename' | 'derive' | 'delete', l: OpenLib, from: string): Promise<void> {
  const e = l.ed;
  if (!e.has(from)) return;
  const validate = (v: string): string | null => validSymbolName(v) ?? (e.has(v) ? '已有同名的符號' : null);
  if (kind === 'delete') {
    const kids = e.derivedFrom(from);
    const msg = kids.length ? `「${from}」有衍生符號（${kids.join('、')}）。要連同展開成獨立符號後刪除嗎？` : `確定刪除「${from}」？（可復原）`;
    if (!(await confirmDialog('Delete Symbol', msg, '刪除', true))) return;
    run(() => {
      e.deleteSymbol(from, { derived: 'flatten' });
      if (l === curLib && from === curSym) {
        curSym = e.names()[0] ?? '';
        selection = [];
      }
    });
    return;
  }
  const label = { copy: 'Duplicate Symbol', rename: 'Rename Symbol', derive: 'Derive from Existing Symbol' }[kind];
  const v = await promptDialog(label, '新名稱', kind === 'rename' ? from : `${from}_2`, { validate: (x) => (kind === 'rename' && x === from ? null : validate(x)) });
  if (!v || (kind === 'rename' && v === from)) return;
  run(() => {
    const to = kind === 'copy' ? e.copySymbol(from, v) : kind === 'derive' ? e.deriveSymbol(from, v) : (e.renameSymbol(from, v), v);
    if (kind === 'rename' && !(l === curLib && from === curSym)) return;
    curLib = l;
    curSym = to;
    selection = [];
  });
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

/** 訊息面板：目前符號的 Name、Type、Description、Keywords、Datasheet（KiCad 的符號編輯器）。 */
function renderMessagePanel(): void {
  const e = ed();
  const name = sym();
  if (!e || !name) return messagePanel.set([]);
  const field = (f: string) => e.field(name, f)?.value ?? '';
  messagePanel.set([
    ['Name', name],
    ['Type', e.props(name).power === 'none' ? 'Symbol' : 'Power Symbol'],
    ['Description', field('Description')],
    ['Keywords', field('ki_keywords')],
    ['Datasheet', field('Datasheet')],
  ]);
}

function refreshStatus(): void {
  const pins = items().filter((i) => i.kind === 'pin').length;
  const toolId = TOOL_ACTIONS.find(([t]) => t === drafter.tool)?.[1];
  const tool = drafter.tool !== 'select' && toolId ? `${actionLabel(toolId)}${drafter.tool === 'pin' && pinAngleOverride !== null ? `（朝向 ${pinAngleOverride}°）` : ''}　` : '';
  statusL.textContent = `${curSym ? `${curSym}　` : ''}Unit ${unit}／Body ${bodyStyle}　${pins} pins　${selection.length ? `選取 ${selection.length}　` : ''}${tool}${message}`;
  const dx = cursor.x - relOrigin.x;
  const dy = cursor.y - relOrigin.y;
  const values = [`Z ${(view.scale / 4).toFixed(2)}`, `X ${fmtLen(cursor.x)}  Y ${fmtLen(cursor.y)}`, `dx ${fmtLen(dx)}  dy ${fmtLen(dy)}  dist ${fmtLen(Math.hypot(dx, dy))}`, `grid ${fmtLen(grid)}`];
  statusFields.forEach((el, i) => (el.textContent = values[i]!));
}

function refreshSelection(): void {
  refreshStatus();
  renderProps();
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
  renderProps();
  renderBottom();
  renderMessagePanel();
  refreshStatus();
  draw();
}

// ---- 啟動 ----

async function boot(): Promise<void> {
  const settings = await openUserSettings(webos);
  guard = new SaveGuard({
    webos,
    settings,
    isDirty: () => [...open.values()].some((l) => l.ed.dirty && !!l.path),
    idle: () => !drafter.active && !drag && !marquee && !panning,
    autoSave,
    externalChange,
    message: (t, error) => (error ? showError(t) : void ((message = t), refresh())),
  });
  mousePrefs = mousePrefsStore(settings);
  toolbarStore = toolbarPrefsStore(settings, 'kicad.sym.toolbars', SYM_TOOLBAR_DEFAULTS);
  gridPrefs = gridPrefsStore(settings, 'kicad.sym.grids');
  gridPrefs.current = () => grid;
  symDisplay = formStore(settings, 'kicad.sym.display', SYM_DISPLAY_SPEC);
  symEditing = formStore(settings, 'kicad.sym.editing', SYM_EDITING_SPEC);
  colorStore = colorThemeStore(settings);
  setupActions(settings);
  build();
  applyGridPrefs();
  applySymPrefs();
  applySymTheme();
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
    // 開發預覽，?sample=1：記憶體中的專案 user:/demo（demo.kicad_pro＋144 腳 MCU 範例庫）
    if (q.get('sample') === '1') {
      const ed = SymbolEditor.create();
      ed.createSymbolFromPinList('SAMPLE_MCU_144', mcuPinList().text, { reference: 'U', footprint: 'Package_QFP:LQFP-144_20x20mm_P0.5mm' });
      await files.mkdir('user:/demo');
      await files.write('user:/demo/demo.kicad_pro', '{}\n');
      await files.write('user:/demo/sample.kicad_sym', ed.serialize());
      args = { path: 'user:/demo/sample.kicad_sym' };
    }
  }
  // 專案資料夾：參數 project，或開啟的庫檔所在資料夾有 .kicad_pro
  const base = args.project ?? (args.path ? parentOf(args.path) : '');
  if (base) projectDir = args.project ?? (await files.list(base).then((es) => (es.some((e) => !e.is_dir && e.name.endsWith('.kicad_pro')) ? base : null)).catch(() => null));
  await loadLibTables();
  if (args.path) {
    try {
      await openFile(args.path);
    } catch (e) {
      showError(`無法開啟「${args.path}」：${errorText(e)}`);
    }
  }
  // 沒有任何庫可列（WebOS 外的開發預覽、沒有部署官方庫）時才建一個空的新庫；有庫表時與 KiCad 相同，開啟後沒有載入符號
  if (open.size === 0 && tableLibs.size === 0) {
    const l = addLib('新符號庫', null, SymbolEditor.create(), '', true);
    selectSymbol(l, '');
  }
  refresh();
  fit();
  guard.start();
}

void boot();
