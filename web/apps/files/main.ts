// 檔案管理員：列表、上傳（含拖放資料夾）、重新命名、移動、複製、刪除、回收桶、右鍵選單。
import './style.css';
import type { FileInfo, VolumeInfo } from '../../src/api';
import { clear, h } from '../../src/dom';
import { errorText, isCanceled, isConflict } from '../../src/lib/errors';
import { extOf, fileIcon } from '../../src/lib/filetypes';
import { formatBytes, formatDate } from '../../src/lib/format';
import { baseName, breadcrumbs, isInTrash, isRoot, isTrashItem, joinPath, nameError, parentOf, parseTrashName, splitPath, trashPath, uniqueName } from '../../src/lib/paths';
import { WebOS, type SessionInfo } from '../../src/sdk/client';
import { showMenu, type MenuItem } from '../../src/ui';
import { alertDialog, choose, confirmDialog, promptDialog } from '../shared/dialog';
import { menuLabel, openWithItems } from './openwith';
import { Selection, clipKey, filterHidden, isWithin, parseClip, planTransfer, sortEntries, type Clip, type Sort, type SortKey } from './model';

interface FsEvent {
  type: string;
  path: string;
  old_path?: string;
}

interface UploadItem {
  rel: string; // 相對於目的資料夾的路徑（以 / 分隔）
  file?: File; // 沒有 file 表示資料夾
}

const DRAG_MIME = 'application/x-webos-paths';

const webos = new WebOS();
const app = document.getElementById('app')!;

let me: SessionInfo = { user_id: '', groups: [], is_admin: false };
let volumes: VolumeInfo[] = [];
let cwd = '';
let entries: FileInfo[] = [];
let results: FileInfo[] | null = null; // 搜尋結果
let shown: FileInfo[] = [];
let byPath = new Map<string, FileInfo>();
let sort: Sort = { key: 'name', desc: false };
let showHidden = false;
let loadSeq = 0;
const sel = new Selection();
const back: string[] = [];
const fwd: string[] = [];
const rows = new Map<string, HTMLTableRowElement>();

// ---- 版面 ----

const iconBtn = (label: string, title: string, onclick: () => void) => h('button', { type: 'button', class: 'icon', title, 'aria-label': title, onclick }, label);
const textBtn = (label: string, onclick: () => void) => h('button', { type: 'button', onclick }, label);

const bBack = iconBtn('←', '上一頁（Alt+←）', () => void goBack());
const bFwd = iconBtn('→', '下一頁（Alt+→）', () => void goForward());
const bUp = iconBtn('↑', '上一層（Backspace）', () => void goUp());
const bRefresh = iconBtn('⟳', '重新整理（F5）', () => void refresh());
const crumbs = h('nav', { class: 'crumbs', 'aria-label': '路徑' });
const searchBox = h('input', { type: 'search', class: 'search', placeholder: '搜尋此資料夾…', 'aria-label': '搜尋' });

const bNewDir = textBtn('＋ 資料夾', () => void newFolder());
const bNewFile = textBtn('＋ 文字檔', () => void newFile());
const bUpload = textBtn('⤒ 上傳', () => fileInput.click());
const bCut = iconBtn('✂', '剪下（Ctrl+X）', () => setClip('cut'));
const bCopy = iconBtn('⧉', '複製（Ctrl+C）', () => setClip('copy'));
const bPaste = iconBtn('📋', '貼上（Ctrl+V）', () => void paste(cwd));
const bRename = iconBtn('✎', '重新命名（F2）', () => {
  const [f] = selectedFiles();
  if (f) void rename(f);
});
const bDelete = iconBtn('🗑', '刪除（Delete）', () => void remove(selectedFiles()));
const bDownload = iconBtn('⤓', '下載', () => void download(selectedFiles()));
const hiddenToggle = h('input', { type: 'checkbox' });
const fileInput = h('input', { type: 'file', multiple: true, hidden: true });

const trashBar = h('div', { class: 'banner' });
const errorBar = h('div', { class: 'banner error', role: 'alert' });
const side = h('aside', { class: 'side', 'aria-label': '磁碟區' });
const thead = h('thead');
const tbody = h('tbody');
const listWrap = h('div', { class: 'listwrap', tabindex: '0' }, h('table', { class: 'list' }, thead, tbody));
const emptyMsg = h('div', { class: 'empty list-empty' });
const statusText = h('span', { class: 'grow' });
const activity = h('span');
const upText = h('span', { class: 'up-text' });
const upBar = h('progress', { max: '1', value: '0' });
const upBox = h('span', { class: 'upload' }, upText, upBar, h('button', { type: 'button', class: 'icon', title: '取消上傳', onclick: () => cancelUploads() }, '✕'));

function build() {
  hiddenToggle.addEventListener('change', () => {
    showHidden = hiddenToggle.checked;
    render();
  });
  const sep = () => h('span', { class: 'sep' });
  app.append(
    h('div', { class: 'toolbar' }, bBack, bFwd, bUp, bRefresh, crumbs, searchBox),
    h('div', { class: 'toolbar' }, bNewDir, bNewFile, bUpload, sep(), bCut, bCopy, bPaste, sep(), bRename, bDelete, bDownload, h('span', { class: 'grow' }), h('label', { class: 'toggle' }, hiddenToggle, '顯示隱藏檔')),
    trashBar,
    errorBar,
    h('div', { class: 'main' }, side, h('div', { class: 'listarea' }, listWrap, emptyMsg)),
    h('div', { class: 'statusbar' }, statusText, activity, upBox),
    fileInput,
  );
  trashBar.hidden = true;
  errorBar.hidden = true;
  upBox.hidden = true;

  fileInput.addEventListener('change', () => {
    const files = [...(fileInput.files ?? [])];
    fileInput.value = '';
    enqueue(cwd, files.map((f) => ({ rel: f.name, file: f })));
  });
  searchBox.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') void search(searchBox.value);
    if (ev.key === 'Escape' && results) {
      searchBox.value = '';
      void search('');
    }
  });
  searchBox.addEventListener('input', () => {
    if (searchBox.value === '' && results) void search('');
  });

  tbody.addEventListener('click', (ev) => {
    const f = fileAt(ev.target);
    if (!f) return;
    sel.click(order(), f.path, { ctrl: ev.ctrlKey || ev.metaKey, shift: ev.shiftKey });
    paint();
  });
  tbody.addEventListener('dblclick', (ev) => {
    const f = fileAt(ev.target);
    if (f) void open(f);
  });
  listWrap.addEventListener('click', (ev) => {
    if (!(ev.target as Element).closest('tr[data-path]') && !(ev.target as Element).closest('thead')) {
      sel.clear();
      paint();
    }
  });
  listWrap.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const f = fileAt(ev.target);
    if (f) {
      if (!sel.selected.has(f.path)) sel.click(order(), f.path);
      paint();
      itemMenu(ev.clientX, ev.clientY);
    } else {
      sel.clear();
      paint();
      bgMenu(ev.clientX, ev.clientY);
    }
  });
  tbody.addEventListener('dragstart', (ev) => {
    const f = fileAt(ev.target);
    if (!f || !ev.dataTransfer) return;
    if (!sel.selected.has(f.path)) {
      sel.click(order(), f.path);
      paint();
    }
    ev.dataTransfer.setData(DRAG_MIME, JSON.stringify(selectedPaths()));
    ev.dataTransfer.effectAllowed = 'copyMove';
  });
  listWrap.addEventListener('keydown', onListKey);
  addEventListener('keydown', (ev) => {
    if (ev.altKey && ev.key === 'ArrowLeft') void goBack();
    else if (ev.altKey && ev.key === 'ArrowRight') void goForward();
    else if (ev.key === 'F5') void refresh();
    else return;
    ev.preventDefault();
  });
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('dragleave', (ev) => {
    if (!ev.relatedTarget) setDropTarget(null);
  });
  document.addEventListener('dragend', () => setDropTarget(null));
  document.addEventListener('drop', onDrop);
}

// ---- 資料 ----

const order = () => shown.map((f) => f.path);
const selectedPaths = () => sel.ordered(order());
const selectedFiles = () => selectedPaths().map((p) => byPath.get(p)!);
const volumeOf = (p: string) => volumes.find((v) => v.name === splitPath(p)?.volume);
const writable = (p: string) => (volumeOf(p)?.writable ?? true) && !isInTrash(p);
const inTrashRoot = () => cwd !== '' && splitPath(cwd)?.path === '/.trash';
const displayName = (f: FileInfo) => (isTrashItem(f.path) ? parseTrashName(f.name)?.name : null) ?? f.name;

function fileAt(target: EventTarget | null): FileInfo | undefined {
  const tr = target instanceof Element ? target.closest('tr[data-path]') : null;
  return tr ? byPath.get((tr as HTMLElement).dataset.path!) : undefined;
}

function defaultDir(): string {
  const v = volumes.find((x) => x.name === 'user') ?? volumes[0];
  return `${v?.name ?? 'user'}:/`;
}

async function navigate(path: string, push = true): Promise<boolean> {
  const token = ++loadSeq;
  let list: FileInfo[];
  try {
    list = await webos.fs.list(path);
  } catch (e) {
    if (token === loadSeq) showError(errorText(e));
    return false;
  }
  if (token !== loadSeq) return false;
  if (push && cwd && cwd !== path) {
    back.push(cwd);
    fwd.length = 0;
  }
  cwd = path;
  entries = list;
  results = null;
  searchBox.value = '';
  sel.clear();
  hideError();
  render();
  listWrap.scrollTop = 0;
  void webos.setTitle(`檔案管理員 — ${cwd}`).catch(() => undefined);
  return true;
}

async function reload() {
  const token = ++loadSeq;
  const dir = cwd;
  try {
    const list = await webos.fs.list(dir);
    if (token !== loadSeq) return;
    entries = list;
    render();
  } catch (e) {
    if (token !== loadSeq) return;
    // 目前的資料夾被刪除或移走：回到上一層
    if (/not found$/.test(e instanceof Error ? e.message : '') && !isRoot(dir)) await navigate(parentOf(dir), false);
    else showError(errorText(e));
  }
}

async function search(q: string) {
  q = q.trim();
  if (!q) {
    results = null;
    sel.clear();
    await reload();
    return;
  }
  const token = ++loadSeq;
  try {
    const r = await webos.fs.search(cwd, q);
    if (token !== loadSeq) return;
    results = r;
    sel.clear();
    render();
  } catch (e) {
    if (token === loadSeq) showError(errorText(e));
  }
}

const refresh = () => (results ? search(searchBox.value) : reload());

let reloadTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleRefresh() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => void refresh(), 250);
}

function onFsEvent(ev: FsEvent) {
  if (!cwd || typeof ev?.path !== 'string') return;
  if (results) return; // 搜尋結果不自動更新（避免清單跳動），按重新整理即可
  const touched = [ev.path, ev.old_path].filter((p): p is string => typeof p === 'string');
  const vol = splitPath(cwd)?.volume;
  if (
    touched.some((p) => parentOf(p) === cwd || isWithin(cwd, p)) ||
    // 刪除到回收桶：事件路徑是原本的位置
    (inTrashRoot() && ev.type === 'delete' && splitPath(ev.path)?.volume === vol)
  ) {
    scheduleRefresh();
  }
}

async function goBack() {
  const p = back.pop();
  if (p === undefined) return;
  fwd.push(cwd);
  await navigate(p, false);
}

async function goForward() {
  const p = fwd.pop();
  if (p === undefined) return;
  back.push(cwd);
  await navigate(p, false);
}

async function goUp() {
  if (results) {
    searchBox.value = '';
    await search('');
    return;
  }
  if (!isRoot(cwd)) await navigate(parentOf(cwd));
}

function selectOnly(path: string) {
  if (!byPath.has(path)) return;
  sel.click(order(), path);
  paint();
  rows.get(path)?.scrollIntoView({ block: 'nearest' });
}

// ---- 繪製 ----

function render() {
  shown = sortEntries(results ?? filterHidden(entries, showHidden), sort);
  byPath = new Map(shown.map((f) => [f.path, f]));
  sel.retain(order());
  renderHead();
  rows.clear();
  clear(tbody);
  const clip = getClip();
  const cut = new Set(clip?.op === 'cut' ? clip.paths : []);
  for (const f of shown) {
    const trash = isTrashItem(f.path) ? parseTrashName(f.name) : null;
    const tr = h(
      'tr',
      { 'data-path': f.path, draggable: 'true', class: cut.has(f.path) ? 'cut' : '' },
      h(
        'td',
        { class: 'c-name', title: f.name },
        h('span', { class: 'ficon', 'aria-hidden': 'true' }, fileIcon(f.name, f.is_dir)),
        h('span', { class: 'fname' }, trash?.name ?? f.name),
        f.is_symlink ? h('span', { class: 'muted', title: '符號連結' }, ' ↪') : null,
      ),
      results ? h('td', { class: 'c-loc muted', title: parentOf(f.path) }, parentOf(f.path)) : null,
      h('td', { class: 'c-time' }, formatDate(trash ? trash.deletedAt : f.mod_time)),
      h('td', { class: 'c-size' }, f.is_dir ? '' : formatBytes(f.size)),
    );
    if (f.is_dir && writable(f.path)) tr.dataset.drop = f.path;
    rows.set(f.path, tr);
    tbody.append(tr);
  }
  emptyMsg.hidden = shown.length > 0;
  emptyMsg.textContent = results ? '找不到符合的項目' : inTrashRoot() ? '回收桶是空的' : '這個資料夾是空的';
  if (!results && writable(cwd)) listWrap.dataset.drop = cwd;
  else delete listWrap.dataset.drop;

  trashBar.hidden = !inTrashRoot();
  if (inTrashRoot()) {
    clear(trashBar);
    trashBar.append(
      h('span', { class: 'grow' }, '回收桶：還原的項目會放回磁碟區的根目錄。'),
      h('button', { type: 'button', class: 'danger', disabled: entries.length === 0, onclick: () => void emptyTrash() }, '清空回收桶'),
    );
  }
  renderCrumbs();
  renderSide();
  paint();
}

function renderHead() {
  clear(thead);
  const col = (key: SortKey | null, label: string, cls: string) => {
    const mark = key && sort.key === key ? (sort.desc ? ' ▼' : ' ▲') : '';
    const th = h('th', { class: cls, scope: 'col' }, label + mark);
    if (key) {
      th.classList.add('sortable');
      th.addEventListener('click', () => {
        sort = { key, desc: sort.key === key ? !sort.desc : false };
        render();
      });
    }
    return th;
  };
  thead.append(
    h('tr', {}, col('name', '名稱', 'c-name'), results ? col(null, '位置', 'c-loc') : null, col('mtime', inTrashRoot() ? '刪除時間' : '修改時間', 'c-time'), col('size', '大小', 'c-size')),
  );
}

function renderCrumbs() {
  clear(crumbs);
  const list = breadcrumbs(cwd);
  list.forEach((c, i) => {
    if (i > 0) crumbs.append(h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '›'));
    const label = i === 0 ? `${c.label}:` : c.path.endsWith('/.trash') ? '回收桶' : c.label;
    const b = h('button', { type: 'button', class: 'crumb', onclick: () => void navigate(c.path) }, label);
    if (writable(c.path) && c.path !== cwd) b.dataset.drop = c.path;
    crumbs.append(b);
  });
  if (results) crumbs.append(h('span', { class: 'crumb-sep' }, '›'), h('span', { class: 'crumb muted' }, `搜尋「${searchBox.value.trim()}」`));
}

function renderSide() {
  clear(side);
  const item = (icon: string, label: string, path: string, active: boolean, drop: boolean) => {
    const b = h('button', { type: 'button', class: `side-item${active ? ' active' : ''}`, title: path, onclick: () => void navigate(path) }, h('span', { 'aria-hidden': 'true' }, icon), ` ${label}`);
    if (drop) b.dataset.drop = path;
    return b;
  };
  const curVol = splitPath(cwd)?.volume;
  side.append(h('div', { class: 'side-title' }, '磁碟區'));
  for (const v of volumes) {
    // kicad：部署時下載的 KiCad 官方函式庫（唯讀）
    const icon = v.name === 'user' ? '🏠' : v.name === 'shared' ? '👥' : v.name === 'kicad' ? '📚' : '💽';
    side.append(item(icon, v.writable ? v.name : `${v.name}（唯讀）`, `${v.name}:/`, curVol === v.name && !isInTrash(cwd), v.writable));
  }
  const trashVols = volumes.filter((v) => v.trash);
  if (trashVols.length) {
    side.append(h('div', { class: 'side-title' }, '回收桶'));
    for (const v of trashVols) side.append(item('🗑️', v.name, trashPath(v.name), curVol === v.name && isInTrash(cwd), false));
  }
}

function paint() {
  for (const [p, tr] of rows) {
    tr.classList.toggle('sel', sel.selected.has(p));
    tr.classList.toggle('focus', sel.focus === p);
  }
  const files = selectedFiles();
  const n = files.length;
  const size = files.reduce((s, f) => s + (f.is_dir ? 0 : f.size), 0);
  statusText.textContent = `${shown.length} 個項目` + (n ? `，已選取 ${n} 個（${formatBytes(size)}）` : '');
  const canWrite = !results && writable(cwd);
  const selWritable = n > 0 && files.every((f) => (volumeOf(f.path)?.writable ?? true));
  bBack.disabled = back.length === 0;
  bFwd.disabled = fwd.length === 0;
  bUp.disabled = !results && isRoot(cwd);
  bNewDir.disabled = bNewFile.disabled = bUpload.disabled = !canWrite;
  bPaste.disabled = !canWrite || !getClip();
  bCut.disabled = !selWritable;
  bCopy.disabled = n === 0;
  bRename.disabled = n !== 1 || !selWritable || isTrashItem(files[0].path);
  bDelete.disabled = !selWritable;
  bDownload.disabled = n === 0 || files.some((f) => f.is_dir);
}

let errorTimer: ReturnType<typeof setTimeout> | undefined;
function showError(msg: string) {
  clear(errorBar);
  errorBar.append(h('span', { class: 'grow' }, msg), h('button', { type: 'button', class: 'icon', title: '關閉', onclick: hideError }, '✕'));
  errorBar.hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(hideError, 10000);
}

function hideError() {
  errorBar.hidden = true;
}

// ---- 選單 ----

function itemMenu(x: number, y: number) {
  const files = selectedFiles();
  if (!files.length) return;
  const one = files.length === 1 ? files[0] : null;
  const canWrite = files.every((f) => (volumeOf(f.path)?.writable ?? true));
  const sep: MenuItem = { label: '', separator: true };
  const props: MenuItem = { label: '內容', action: () => void properties(one!), disabled: !one };
  if (files.some((f) => isTrashItem(f.path))) {
    showMenu(x, y, [
      { label: '還原', action: () => void restore(files), disabled: !files.every((f) => isTrashItem(f.path)) },
      sep,
      { label: '永久刪除', action: () => void remove(files) },
      sep,
      props,
    ]);
    return;
  }
  const items: MenuItem[] = [];
  if (one) items.push({ label: '開啟', action: () => void open(one) });
  if (one && !one.is_dir) {
    items.push({ label: '開啟方式 ▸', action: () => void openWithMenu(x, y, one) });
    items.push({ label: '設為預設應用程式 ▸', action: () => void defaultAppMenu(x, y, one), disabled: !extOf(one.path) });
  }
  if (one && results) items.push({ label: '開啟所在的資料夾', action: () => void showInFolder(one.path) });
  items.push({ label: '下載', action: () => void download(files), disabled: files.some((f) => f.is_dir) });
  items.push(sep, { label: '剪下', action: () => setClip('cut'), disabled: !canWrite }, { label: '複製', action: () => setClip('copy') });
  if (one?.is_dir) items.push({ label: '貼上到此資料夾', action: () => void paste(one.path), disabled: !getClip() || !writable(one.path) });
  items.push(sep, { label: '重新命名', action: () => void rename(one!), disabled: !one || !canWrite }, { label: '刪除', action: () => void remove(files), disabled: !canWrite });
  items.push(sep, props);
  if (one?.is_dir) {
    // 含 .git 的資料夾：加上「在 Git 開啟」（先確認 .git 存在，再顯示選單）
    const dir = one;
    void webos.fs
      .stat(joinPath(dir.path, '.git'))
      .then(
        () => items.splice(1, 0, { label: '在 Git 開啟', action: () => void webos.launch('git', { repo: dir.path }).catch((e) => showError(errorText(e))) }),
        () => undefined,
      )
      .then(() => showMenu(x, y, items));
    return;
  }
  showMenu(x, y, items);
}

function bgMenu(x: number, y: number) {
  if (inTrashRoot()) {
    showMenu(x, y, [
      { label: '清空回收桶', action: () => void emptyTrash(), disabled: entries.length === 0 },
      { label: '重新整理', action: () => void refresh() },
    ]);
    return;
  }
  const canWrite = !results && writable(cwd);
  showMenu(x, y, [
    { label: '新增資料夾', action: () => void newFolder(), disabled: !canWrite },
    { label: '新增文字檔', action: () => void newFile(), disabled: !canWrite },
    { label: '上傳檔案…', action: () => fileInput.click(), disabled: !canWrite },
    { label: '', separator: true },
    { label: '貼上', action: () => void paste(cwd), disabled: !canWrite || !getClip() },
    { label: '全選', action: () => (sel.selectAll(order()), paint()), disabled: shown.length === 0 },
    { label: '', separator: true },
    { label: showHidden ? '不顯示隱藏檔' : '顯示隱藏檔', action: () => ((hiddenToggle.checked = !showHidden), (showHidden = !showHidden), render()) },
    { label: '重新整理', action: () => void refresh() },
  ]);
}

function onListKey(ev: KeyboardEvent) {
  const ctrl = ev.ctrlKey || ev.metaKey;
  const files = selectedFiles();
  const canWrite = files.length > 0 && files.every((f) => (volumeOf(f.path)?.writable ?? true));
  switch (ev.key) {
    case 'ArrowDown':
    case 'ArrowUp': {
      if (ev.altKey) {
        if (ev.key === 'ArrowUp') void goUp();
        break;
      }
      const p = sel.move(order(), ev.key === 'ArrowDown' ? 1 : -1, ev.shiftKey);
      paint();
      if (p) rows.get(p)?.scrollIntoView({ block: 'nearest' });
      break;
    }
    case 'Home':
    case 'End': {
      const o = order();
      if (o.length) selectOnly(o[ev.key === 'Home' ? 0 : o.length - 1]);
      break;
    }
    case 'Enter':
      if (files.length === 1) void open(files[0]);
      break;
    case 'Delete':
      if (canWrite) void remove(files);
      break;
    case 'F2':
      if (files.length === 1 && canWrite && !isTrashItem(files[0].path)) void rename(files[0]);
      break;
    case 'Backspace':
      void goUp();
      break;
    case 'a':
    case 'A':
      if (!ctrl) return;
      sel.selectAll(order());
      paint();
      break;
    case 'c':
    case 'C':
      if (!ctrl) return;
      setClip('copy');
      break;
    case 'x':
    case 'X':
      if (!ctrl) return;
      if (canWrite) setClip('cut');
      break;
    case 'v':
    case 'V':
      if (!ctrl) return;
      if (!results && writable(cwd)) void paste(cwd);
      break;
    default:
      return;
  }
  ev.preventDefault();
}

// ---- 動作 ----

async function open(f: FileInfo) {
  if (f.is_dir) {
    await navigate(f.path);
    return;
  }
  try {
    await webos.openFile(f.path);
  } catch {
    const c = await choose('開啟檔案', `沒有預設可以開啟「${f.name}」的應用程式。`, [
      { label: '取消', value: '' },
      { label: '下載', value: 'download' },
      { label: '以文字編輯器開啟', value: 'editor', kind: 'primary' },
    ]);
    if (c === 'editor') void webos.launch('editor', { path: f.path });
    else if (c === 'download') void download([f]);
  }
}

/** 「開啟方式」子選單：列出候選的 App，目前的預設打 ✓。 */
async function openWithMenu(x: number, y: number, f: FileInfo) {
  try {
    const items = openWithItems(await webos.handlersFor(f.path));
    showMenu(
      x,
      y,
      items.map((i) => ({
        label: menuLabel(i),
        action: () => void (i.fallback ? webos.launch(i.appId, { path: f.path }) : webos.openWith(f.path, i.key)).catch((e) => showError(errorText(e))),
      })),
    );
  } catch (e) {
    showError(errorText(e));
  }
}

/** 「設為預設」子選單：選擇之後，同副檔名的檔案雙擊時都用它開啟。 */
async function defaultAppMenu(x: number, y: number, f: FileInfo) {
  try {
    const info = await webos.handlersFor(f.path);
    const ext = extOf(f.path);
    const items: MenuItem[] = openWithItems(info)
      .filter((i) => !i.fallback)
      .map((i) => ({ label: menuLabel(i), action: () => void setDefaultApp(f, i.key) }));
    if (!items.length) items.push({ label: '沒有可選的應用程式', disabled: true });
    if (info.custom) items.push({ label: '', separator: true }, { label: `清除「${ext}」的預設設定`, action: () => void setDefaultApp(f, null) });
    showMenu(x, y, items);
  } catch (e) {
    showError(errorText(e));
  }
}

async function setDefaultApp(f: FileInfo, key: string | null) {
  try {
    await webos.setDefaultApp(f.path, key);
  } catch (e) {
    showError(errorText(e));
  }
}

async function showInFolder(path: string) {
  if (await navigate(parentOf(path))) selectOnly(path);
}

async function download(files: FileInfo[]) {
  for (const f of files) {
    if (f.is_dir) continue;
    try {
      const url = await webos.fs.downloadUrl(f.path);
      const a = h('a', { href: url, download: f.name, hidden: true });
      document.body.append(a);
      a.click();
      a.remove();
    } catch (e) {
      showError(errorText(e));
    }
  }
}

async function properties(f: FileInfo) {
  const trash = isTrashItem(f.path) ? parseTrashName(f.name) : null;
  const lines = [
    `名稱：${trash?.name ?? f.name}`,
    `類型：${f.is_dir ? '資料夾' : '檔案'}${f.is_symlink ? '（符號連結）' : ''}`,
    `位置：${parentOf(f.path)}`,
    f.is_dir ? '' : `大小：${formatBytes(f.size)}（${f.size.toLocaleString()} 位元組）`,
    `修改時間：${formatDate(f.mod_time)}`,
    trash ? `刪除時間：${formatDate(trash.deletedAt)}` : '',
  ].filter(Boolean);
  await alertDialog('內容', lines.join('\n'));
}

function siblingNames(dir: string): Set<string> {
  return new Set(dir === cwd && !results ? entries.map((e) => e.name) : []);
}

async function newFolder() {
  const names = siblingNames(cwd);
  const name = await promptDialog('新增資料夾', '資料夾名稱：', uniqueName('新資料夾', names), {
    okLabel: '建立',
    validate: (v) => nameError(v) ?? (names.has(v) ? '已有相同名稱的項目' : null),
  });
  if (name === null) return;
  const path = joinPath(cwd, name);
  try {
    await webos.fs.mkdir(path);
  } catch (e) {
    showError(errorText(e));
    return;
  }
  await reload();
  selectOnly(path);
}

async function newFile() {
  const names = siblingNames(cwd);
  const name = await promptDialog('新增文字檔', '檔案名稱：', uniqueName('新文字文件.txt', names), {
    okLabel: '建立',
    selectStem: true,
    validate: (v) => nameError(v) ?? (names.has(v) ? '已有相同名稱的項目' : null),
  });
  if (name === null) return;
  const path = joinPath(cwd, name);
  try {
    await webos.fs.write(path, '', false);
  } catch (e) {
    showError(errorText(e));
    return;
  }
  await reload();
  selectOnly(path);
  void webos.launch('editor', { path });
}

async function rename(f: FileInfo) {
  const dir = parentOf(f.path);
  const names = siblingNames(dir);
  const name = await promptDialog('重新命名', '新名稱：', f.name, {
    okLabel: '重新命名',
    selectStem: !f.is_dir,
    validate: (v) => nameError(v) ?? (v !== f.name && names.has(v) ? '已有相同名稱的項目' : null),
  });
  if (name === null || name === f.name) return;
  const dst = joinPath(dir, name);
  try {
    await webos.fs.move(f.path, dst);
  } catch (e) {
    showError(errorText(e));
    return;
  }
  await refresh();
  selectOnly(dst);
}

/** 依序執行多個步驟；失敗的項目最後一起回報。 */
async function batch(label: string, steps: { name: string; run: () => Promise<unknown> }[]) {
  const errs: string[] = [];
  for (let i = 0; i < steps.length; i++) {
    if (steps.length > 1) activity.textContent = `${label}中… ${i + 1}/${steps.length}`;
    try {
      await steps[i].run();
    } catch (e) {
      const t = errorText(e);
      errs.push(t.startsWith('「') ? t : `「${steps[i].name}」${t}`);
    }
  }
  activity.textContent = '';
  await refresh();
  if (errs.length) await alertDialog(`${label}失敗`, errs.slice(0, 10).join('\n') + (errs.length > 10 ? `\n…還有 ${errs.length - 10} 項` : ''));
}

async function remove(files: FileInfo[]) {
  if (!files.length) return;
  const permanent = files.some((f) => isInTrash(f.path)) || !volumeOf(files[0].path)?.trash;
  const what = files.length === 1 ? `「${displayName(files[0])}」` : `這 ${files.length} 個項目`;
  const ok = await confirmDialog(
    permanent ? '永久刪除' : '移到回收桶',
    permanent ? `確定要永久刪除${what}嗎？此動作無法復原。` : `確定要把${what}移到回收桶嗎？`,
    permanent ? '永久刪除' : '刪除',
    true,
  );
  if (!ok) return;
  await batch('刪除', files.map((f) => ({ name: displayName(f), run: () => webos.fs.delete(f.path) })));
}

async function emptyTrash() {
  if (!inTrashRoot() || entries.length === 0) return;
  const ok = await confirmDialog('清空回收桶', `確定要永久刪除回收桶中的 ${entries.length} 個項目嗎？此動作無法復原。`, '清空', true);
  if (!ok) return;
  await batch('清空回收桶', entries.map((f) => ({ name: displayName(f), run: () => webos.fs.delete(f.path) })));
}

/** 還原 = 從回收桶移回磁碟區根目錄（VFS 不記錄原始位置）；名稱衝突時自動改名。 */
async function restore(files: FileInfo[]) {
  const steps: { name: string; run: () => Promise<unknown> }[] = [];
  const taken = new Map<string, Set<string>>();
  for (const f of files) {
    const vol = splitPath(f.path)?.volume;
    if (!vol) continue;
    const root = `${vol}:/`;
    let names = taken.get(root);
    if (!names) {
      try {
        names = new Set((await webos.fs.list(root)).map((e) => e.name));
      } catch (e) {
        showError(errorText(e));
        return;
      }
      taken.set(root, names);
    }
    const name = uniqueName(displayName(f), names);
    names.add(name);
    steps.push({ name, run: () => webos.fs.move(f.path, joinPath(root, name)) });
  }
  await batch('還原', steps);
}

// ---- 剪貼簿 ----

function getClip(): Clip | null {
  try {
    return parseClip(JSON.parse(sessionStorage.getItem(clipKey(me.user_id)) ?? 'null'));
  } catch {
    return null;
  }
}

function setClip(op: Clip['op']) {
  const paths = selectedPaths();
  if (!paths.length) return;
  try {
    sessionStorage.setItem(clipKey(me.user_id), JSON.stringify({ op, paths }));
  } catch {
    showError('無法使用剪貼簿（瀏覽器儲存空間已停用）');
    return;
  }
  render();
}

async function paste(dest: string) {
  const clip = getClip();
  if (!clip) return;
  await transfer(clip.paths, dest, clip.op === 'cut' ? 'move' : 'copy');
  if (clip.op === 'cut') {
    sessionStorage.removeItem(clipKey(me.user_id));
    render();
  }
}

async function transfer(srcs: string[], dest: string, op: 'copy' | 'move') {
  let existing: string[];
  try {
    existing = dest === cwd && !results ? entries.map((e) => e.name) : (await webos.fs.list(dest)).map((e) => e.name);
  } catch (e) {
    showError(errorText(e));
    return;
  }
  const { steps, skipped } = planTransfer(srcs, dest, existing, op);
  if (skipped.some((s) => isWithin(dest, s))) showError('無法把資料夾放進它自己裡面');
  if (!steps.length) return;
  await batch(op === 'copy' ? '複製' : '移動', steps.map((s) => ({ name: baseName(s.src), run: () => (op === 'copy' ? webos.fs.copy(s.src, s.dst) : webos.fs.move(s.src, s.dst)) })));
}

// ---- 拖放 ----

let dropEl: HTMLElement | null = null;
function setDropTarget(el: HTMLElement | null) {
  if (dropEl === el) return;
  dropEl?.classList.remove('drop');
  dropEl = el;
  dropEl?.classList.add('drop');
}

function dropTargetOf(ev: DragEvent): HTMLElement | null {
  return ev.target instanceof Element ? (ev.target.closest('[data-drop]') as HTMLElement | null) : null;
}

function onDragOver(ev: DragEvent) {
  const dt = ev.dataTransfer;
  if (!dt) return;
  const internal = dt.types.includes(DRAG_MIME);
  const external = dt.types.includes('Files');
  if (!internal && !external) return;
  // 一律取消預設動作，避免瀏覽器在拖放到其他地方時直接開啟檔案。
  ev.preventDefault();
  const el = dropTargetOf(ev);
  if (!el) {
    dt.dropEffect = 'none';
    setDropTarget(null);
    return;
  }
  dt.dropEffect = internal ? (ev.ctrlKey ? 'copy' : 'move') : 'copy';
  setDropTarget(el);
}

function onDrop(ev: DragEvent) {
  const dt = ev.dataTransfer;
  const el = dropTargetOf(ev);
  setDropTarget(null);
  if (!dt) return;
  ev.preventDefault();
  const dest = el?.dataset.drop;
  if (!dest) return;
  if (dt.types.includes(DRAG_MIME)) {
    let paths: string[] | undefined;
    try {
      paths = parseClip({ op: 'copy', paths: JSON.parse(dt.getData(DRAG_MIME)) })?.paths;
    } catch {
      paths = undefined;
    }
    if (paths) void transfer(paths, dest, ev.ctrlKey ? 'copy' : 'move');
  } else if (dt.types.includes('Files')) {
    void dropItems(dt).then(
      (items) => enqueue(dest, items),
      (e) => showError(errorText(e)),
    );
  }
}

/** 讀出拖放的檔案與資料夾（遞迴）。webkitGetAsEntry 必須在 drop 事件中同步呼叫。 */
function dropItems(dt: DataTransfer): Promise<UploadItem[]> {
  const ents = [...dt.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.() ?? null);
  const files = [...dt.files];
  if (ents.length === 0 || ents.some((e) => e === null)) return Promise.resolve(files.map((f) => ({ rel: f.name, file: f })));
  return (async () => {
    const out: UploadItem[] = [];
    for (const e of ents as FileSystemEntry[]) await walk(e, '', out);
    return out;
  })();
}

async function walk(entry: FileSystemEntry, prefix: string, out: UploadItem[]) {
  const rel = prefix + entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ rel, file });
  } else if (entry.isDirectory) {
    out.push({ rel });
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (batch.length === 0) break;
      for (const c of batch) await walk(c, `${rel}/`, out);
    }
  }
}

// ---- 上傳佇列 ----

const queue: { dest: string; item: UploadItem }[] = [];
let upRunning = false;
let upDone = 0;
let upTotal = 0;
let upPolicy: 'ask' | 'overwrite' | 'skip' = 'ask';
let upCanceled = false;
let upAbort: AbortController | null = null;

function enqueue(dest: string, items: UploadItem[]) {
  if (!items.length) return;
  for (const item of items) queue.push({ dest, item });
  upTotal += items.length;
  void pump();
}

function cancelUploads() {
  upCanceled = true;
  queue.length = 0;
  upAbort?.abort();
}

function showProgress(name: string, loaded: number, total: number) {
  upBox.hidden = false;
  upText.textContent = `上傳 ${Math.min(upDone + 1, upTotal)}/${upTotal}：${name}`;
  upBar.value = total > 0 ? loaded / total : 0;
  upBar.title = `${formatBytes(loaded)} / ${formatBytes(total)}`;
}

async function pump() {
  if (upRunning) return;
  upRunning = true;
  upPolicy = 'ask';
  upCanceled = false;
  const errs: string[] = [];
  while (queue.length && !upCanceled) {
    const { dest, item } = queue.shift()!;
    const path = joinPath(dest, item.rel);
    showProgress(item.rel, 0, item.file?.size ?? 0);
    try {
      if (item.file) await uploadOne(path, item.file);
      else await mkdirIfMissing(path);
    } catch (e) {
      if (isCanceled(e)) break;
      const t = errorText(e);
      errs.push(t.startsWith('「') ? t : `「${item.rel}」${t}`);
    }
    upDone++;
  }
  const done = upDone;
  queue.length = 0;
  upRunning = false;
  upDone = upTotal = 0;
  upBox.hidden = true;
  scheduleRefresh();
  if (upCanceled) showError(`上傳已取消（已完成 ${done} 項）`);
  if (errs.length) await alertDialog('部分檔案上傳失敗', errs.slice(0, 10).join('\n') + (errs.length > 10 ? `\n…還有 ${errs.length - 10} 項` : ''));
}

async function mkdirIfMissing(path: string) {
  try {
    await webos.fs.mkdir(path);
  } catch (e) {
    if (!isConflict(e)) throw e;
  }
}

async function uploadOne(path: string, file: File, overwrite = false): Promise<void> {
  const ac = new AbortController();
  upAbort = ac;
  try {
    await webos.fs.upload(path, file, { overwrite, signal: ac.signal, onProgress: (l, t) => showProgress(baseName(path), l, t) });
    return;
  } catch (e) {
    if (overwrite || !isConflict(e)) throw e;
  } finally {
    if (upAbort === ac) upAbort = null;
  }
  // 目標已存在：詢問使用者
  let choice: string | null = upPolicy;
  if (choice === 'ask') {
    const more = queue.length > 0;
    choice = await choose('檔案已存在', `「${path}」已經存在，要怎麼處理？`, [
      { label: '取消上傳', value: '' },
      { label: '略過', value: 'skip' },
      ...(more ? [{ label: '全部略過', value: 'skip-all' }] : []),
      { label: '保留兩者', value: 'rename', kind: 'primary' as const },
      { label: '覆寫', value: 'overwrite', kind: 'danger' as const },
      ...(more ? [{ label: '全部覆寫', value: 'overwrite-all', kind: 'danger' as const }] : []),
    ]);
  }
  if (choice === null || upCanceled) throw new Error('canceled');
  if (choice === 'skip-all') upPolicy = choice = 'skip';
  if (choice === 'overwrite-all') upPolicy = choice = 'overwrite';
  if (choice === 'skip') return;
  if (choice === 'overwrite') return uploadOne(path, file, true);
  const dir = parentOf(path);
  const names = new Set((await webos.fs.list(dir)).map((e) => e.name));
  return uploadOne(joinPath(dir, uniqueName(baseName(path), names)), file);
}

// ---- 啟動 ----

async function boot() {
  if (!webos.embedded) {
    app.append(h('div', { class: 'empty' }, '請從 WebOS 桌面開啟檔案管理員。'));
    return;
  }
  build();
  let args: Record<string, string> = {};
  try {
    [me, volumes, args] = await Promise.all([webos.me(), webos.fs.volumes(), webos.args()]);
  } catch (e) {
    showError(errorText(e));
  }
  webos.on('fs', (d) => onFsEvent(d as FsEvent));
  addEventListener('storage', (ev) => {
    if (ev.key === clipKey(me.user_id)) paint();
  });
  const start = args.path || defaultDir();
  if (!(await navigate(start, false)) && !(await navigate(parentOf(start), false))) await navigate(defaultDir(), false);
  listWrap.focus();
}

void boot();
