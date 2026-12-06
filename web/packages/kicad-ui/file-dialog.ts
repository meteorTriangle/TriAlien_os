// VFS 檔案對話框（PARITY §6：取代原生檔案對話框）：KiCad 10.0.8 在 Linux 用 GTK 的檔案選擇器，版面照錄製
// （scripts/kicad10-ui/dialogs/rec-file.sh → kicad10/dialogs/file/，D12A-45）：
//   存檔時上方 Name:（預選主檔名，不含副檔名）；左側位置清單；路徑列（< 段落… >，存檔時右邊 Create Folder）；
//   檔案表格 Name／Size／Type／Modified（資料夾在前）；下方左邊是 App 的附加選項，右邊是檔案類型；Cancel、Open／Save。
//   開檔時 Ctrl+L（或在清單上直接打字）把路徑列換成位置欄，Esc 先關位置欄。存檔選到已存在的檔案時跳出 GTK 的覆寫確認。
// 位置清單：GTK 的 Home 對應 WebOS 的 user 磁碟區，App 提供的書籤（專案資料夾）其次，其他磁碟區列在後面
// （GTK 的 Desktop、Other Locations 在 WebOS 沒有對應）。檔案操作經由注入的 `FileDialogFs`。
// Recent（最近在檔案對話框選過的檔案，存在 localStorage）、Trash（各磁碟區 `.trash` 的頂層項目，只能看不能開）與搜尋（Ctrl+F，
// 目前資料夾往下找名稱）的欄位照 GTK 的錄製（scripts/kicad10-ui/dialogs/rec-filegtk.sh，D12A-67）：Recent 是 Name／Location／Size／Type／Accessed，搜尋是 Name／Location／Size／Type／Modified。
import { KiDialog } from './dialog';

export interface FileDialogEntry {
  name: string;
  path: string;
  size: number;
  mod_time: string;
  is_dir: boolean;
}

export interface FileDialogFs {
  list(dir: string): Promise<FileDialogEntry[]>;
  volumes(): Promise<{ name: string; writable: boolean }[]>;
  mkdir(path: string): Promise<unknown>;
}

/** 檔案類型：`label` 照 KiCad（例如 `KiCad symbol library files (*.kicad_sym)`），`patterns` 是檔名的萬用字元。 */
export interface FileFilter {
  label: string;
  patterns: readonly string[];
}

export interface FileDialogOptions {
  title: string;
  mode: 'open' | 'save';
  fs: FileDialogFs;
  /** 開啟時的資料夾（VFS 路徑，例如 `user:/proj`）。 */
  dir: string;
  /** 存檔：預設檔名。 */
  name?: string;
  filters: readonly FileFilter[];
  filter?: number;
  /** 位置清單的書籤（例如專案資料夾）。 */
  places?: readonly { label: string; path: string }[];
  /** 下方左側的附加選項（KiCad 的 Create a new project…、Add new library to … table）。 */
  extra?: HTMLElement;
  /** 存檔時檔名沒有副檔名，補上目前檔案類型的第一個副檔名（wxWidgets 的行為）；預設 true。 */
  addExtension?: boolean;
  className?: string;
}

// ───────────── 純函式（測試在 file-dialog.test.ts） ─────────────

/** GTK 的 g_format_size：十進位 SI，`213 bytes`、`5.4 kB`、`1.4 MB`。 */
export function formatSize(n: number): string {
  if (n < 1000) return n === 1 ? '1 byte' : `${n} bytes`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let v = n / 1000;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** GTK 檔案選擇器的 Modified 欄：今天 `13:34`、昨天 `Yesterday`、一週內星期、今年 `30 Oct`、更早 `30 Oct 2023`。 */
export function formatModified(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (diff === 0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) return DAYS[d.getDay()]!;
  if (d.getFullYear() === now.getFullYear()) return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** 萬用字元（`*`、`?`），不分大小寫（GTK 的檔案類型比對）。 */
export function globMatch(name: string, pattern: string): boolean {
  const rx = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return rx.test(name);
}

export const matchesFilter = (name: string, f: FileFilter | undefined): boolean => !f || f.patterns.some((p) => globMatch(name, p));

/** 存檔的檔名沒有符合目前類型時補上第一個副檔名（`*.kicad_sym` → `.kicad_sym`）；類型是 `*` 或沒有副檔名的樣式時不改。 */
export function withExtension(name: string, f: FileFilter | undefined): string {
  if (!f || matchesFilter(name, f)) return name;
  const ext = f.patterns.map((p) => /^\*(\.[^*?]+)$/.exec(p)?.[1]).find((x) => x);
  return ext ? `${name}${ext}` : name;
}

/** 檔名的主檔名部分（存檔時 Name 欄預選這一段）：最後一個 `.` 之前。 */
export const stemLength = (name: string): number => (name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length);

/** VFS 路徑 → 磁碟區與資料夾段落：`user:/a/b` → `{ volume: 'user', parts: ['a', 'b'] }`。 */
export function splitVfs(path: string): { volume: string; parts: string[] } {
  const i = path.indexOf(':/');
  if (i < 0) return { volume: '', parts: path.split('/').filter(Boolean) };
  return { volume: path.slice(0, i), parts: path.slice(i + 2).split('/').filter(Boolean) };
}

export const joinVfs = (volume: string, parts: readonly string[]): string => `${volume}:/${parts.join('/')}`;

/** 相對於 `dir` 解析輸入的路徑：`user:/x` 原樣、`/x` 從磁碟區根目錄、`..`、`.`。 */
export function resolveVfs(dir: string, input: string): string {
  if (/^[a-z0-9_-]+:\//i.test(input)) {
    const s = splitVfs(input);
    return joinVfs(s.volume, normParts(s.parts));
  }
  const base = splitVfs(dir);
  const parts = input.startsWith('/') ? [] : [...base.parts];
  for (const p of input.split('/')) parts.push(p);
  return joinVfs(base.volume, normParts(parts));
}

function normParts(parts: readonly string[]): string[] {
  const out: string[] = [];
  for (const p of parts) {
    if (p === '' || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out;
}

/** GTK 的 Type 欄（內容類型的描述）：KiCad 檔與其他文字檔是 `Text`。 */
export function typeOf(e: Pick<FileDialogEntry, 'name' | 'is_dir'>): string {
  if (e.is_dir) return '';
  const n = e.name.toLowerCase();
  if (/\.(png|jpe?g|gif|bmp|webp|svg)$/.test(n)) return 'Image';
  if (/\.pdf$/.test(n)) return 'Document';
  if (/\.(zip|gz|tgz|xz|7z)$/.test(n)) return 'Archive';
  if (/^(sym|fp|design-block)-lib-table$/.test(n) || /\.(kicad_\w+|sch|lib|dcm|net|txt|md|csv|json|xml|cir|spice|wbk|kicad_wks|pro|step|stp|wrl|gbr|drl)$/.test(n)) return 'Text';
  return '';
}

/** 排序：資料夾在前，名稱不分大小寫（GTK 預設）。 */
export function sortEntries(list: readonly FileDialogEntry[], key: 'name' | 'size' | 'modified' = 'name', dir: 1 | -1 = 1): FileDialogEntry[] {
  const cmpName = (a: FileDialogEntry, b: FileDialogEntry) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  return [...list].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    const c = key === 'size' ? a.size - b.size : key === 'modified' ? Date.parse(a.mod_time) - Date.parse(b.mod_time) : cmpName(a, b);
    return (c || cmpName(a, b)) * dir;
  });
}

// ───────────── Recent（最近使用） ─────────────

export interface RecentItem {
  path: string;
  /** 最後一次選到的時間（ms）。 */
  at: number;
}

export const RECENT_KEY = 'webos.kicad.recent';
export const RECENT_MAX = 50;

/** 把 `path` 放到最前面（已有就更新時間），最多 `max` 筆。 */
export function pushRecent(list: readonly RecentItem[], path: string, at: number, max = RECENT_MAX): RecentItem[] {
  return [{ path, at }, ...list.filter((r) => r.path !== path)].slice(0, max);
}

export function loadRecent(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): RecentItem[] {
  try {
    const v: unknown = JSON.parse(storage?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((r): r is RecentItem => typeof r === 'object' && r !== null && typeof (r as RecentItem).path === 'string' && typeof (r as RecentItem).at === 'number').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function recordRecent(path: string, at = Date.now(), storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  try {
    storage?.setItem(RECENT_KEY, JSON.stringify(pushRecent(loadRecent(storage), path, at)));
  } catch {
    /* 儲存空間滿了或被禁用：略過 */
  }
}

/** 回收桶項目名稱 `<原名>.<YYYYMMDDTHHMMSS>-<8 位 hex>` → 原名與刪除時間（與檔案 App 相同的格式）；不是這個格式時 null。 */
export function parseTrashName(name: string): { name: string; deletedAt: Date } | null {
  const m = /^(.+)\.(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-[0-9a-f]{8}$/.exec(name);
  if (!m) return null;
  const [, orig, y, mo, d, h, mi, sec] = m;
  return { name: orig!, deletedAt: new Date(Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +sec!)) };
}

/** 搜尋：名稱含 `query`（不分大小寫）；不顯示隱藏檔。 */
export const matchesSearch = (name: string, query: string): boolean => !name.startsWith('.') && name.toLowerCase().includes(query.trim().toLowerCase());

/** 表格的一列：檔案資料加上 Location 欄（Recent、搜尋時用）。 */
export interface FileRow extends FileDialogEntry {
  location?: string;
}

type View = 'folder' | 'recent' | 'trash' | 'search';
type ColKey = 'name' | 'location' | 'size' | 'type' | 'modified';

/** 各檢視的欄位（GTK 錄製：Recent 的時間欄叫 Accessed，搜尋與一般資料夾叫 Modified）。 */
export function columnsFor(view: View): { key: ColKey; title: string }[] {
  const name = { key: 'name' as const, title: 'Name' };
  const loc = { key: 'location' as const, title: 'Location' };
  const size = { key: 'size' as const, title: 'Size' };
  const type = { key: 'type' as const, title: 'Type' };
  const when = (title: string) => ({ key: 'modified' as const, title });
  switch (view) {
    case 'recent':
      return [name, loc, size, type, when('Accessed')];
    case 'search':
      return [name, loc, size, type, when('Modified')];
    case 'trash':
      return [name, size, type, when('Deleted')];
    default:
      return [name, size, type, when('Modified')];
  }
}

// ───────────── 對話框 ─────────────

/** 位置清單裡 Recent、Trash 的虛擬路徑（不是真的 VFS 路徑）。 */
const RECENT_PLACE = 'recent:';
const TRASH_PLACE = 'trash:';
const SVG = 'http://www.w3.org/2000/svg';
function icon(d: string): SVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('width', '16');
  s.setAttribute('height', '16');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', d);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.3');
  p.setAttribute('stroke-linejoin', 'round');
  s.append(p);
  return s;
}
const ICONS = {
  home: () => icon('M2 8l6-5.5L14 8M4 7v6.5h3V10h2v3.5h3V7'),
  folder: () => icon('M1.5 4.5v8.5h13V5.5H7.5L6 3.5H1.5z'),
  disk: () => icon('M2 4.5h12v7H2zM4.5 9.5h1'),
  file: () => icon('M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3'),
  newFolder: () => icon('M1.5 4.5v8.5h13V5.5H7.5L6 3.5H1.5zM8 7.5v4M6 9.5h4'),
  recent: () => icon('M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 4.5V8l2.5 1.5'),
  trash: () => icon('M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v5M9.5 6.5v5'),
  search: () => icon('M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.3 10.3L14 14'),
  clear: () => icon('M4.5 4.5l7 7M11.5 4.5l-7 7'),
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** GTK 的覆寫確認（alert 'Question'）。 */
export async function confirmReplace(name: string, folder: string): Promise<boolean> {
  const d = new KiDialog({ title: '', ok: 'Replace', className: 'kd-replace-dlg' });
  d.body.append(el('div', 'kd-replace-q', `A file named “${name}” already exists.  Do you want to replace it?`), el('div', 'kd-replace-info', `The file already exists in “${folder}”.  Replacing it will overwrite its contents.`));
  return d.show();
}

/** 開啟對話框；回傳選定的 VFS 路徑，取消時 null。 */
export function fileDialog(o: FileDialogOptions): Promise<string | null> {
  const save = o.mode === 'save';
  let result: string | null = null;
  const d = new KiDialog({
    title: o.title,
    ok: save ? 'Save' : 'Open',
    className: `kd-file-dlg ${o.className ?? ''}`.trim(),
    onOk: () => {
      if (result !== null) return true;
      void accept();
      return false;
    },
  });
  let dir = o.dir;
  /** 路徑列顯示到這裡（往上層時保留下層的按鈕，GTK 的行為）。 */
  let tail = o.dir;
  let entries: FileRow[] = [];
  let shown: FileRow[] = [];
  let view: View = 'folder';
  /** 搜尋：關鍵字與進行中的序號（打字太快時丟掉過時的結果）。 */
  let searchSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let selected = -1;
  let sortKey: 'name' | 'size' | 'modified' = 'name';
  let sortDir: 1 | -1 = 1;
  let filterIdx = Math.min(o.filter ?? 0, Math.max(0, o.filters.length - 1));
  let volumes: { name: string; writable: boolean }[] = [];
  let loadSeq = 0;

  // 上方：Name（存檔）
  const nameInput = el('input', 'kd-text kd-file-name');
  nameInput.type = 'text';
  nameInput.spellcheck = false;
  nameInput.value = o.name ?? '';
  // 路徑列與位置欄（開檔 Ctrl+L）
  const pathBar = el('div', 'kd-pathbar');
  const location = el('input', 'kd-text kd-file-location');
  location.type = 'text';
  location.spellcheck = false;
  location.hidden = true;
  location.setAttribute('aria-label', 'Location');
  const newFolderBtn = el('button', 'kd-ibtn kd-file-newfolder');
  newFolderBtn.type = 'button';
  newFolderBtn.title = 'Create Folder';
  newFolderBtn.append(ICONS.newFolder());
  newFolderBtn.hidden = !save;
  const folderPop = el('div', 'kd-popup kd-file-folderpop');
  folderPop.hidden = true;
  const folderName = el('input', 'kd-text');
  folderName.type = 'text';
  const folderCreate = el('button', 'kd-btn', 'Create');
  folderCreate.type = 'button';
  folderPop.append(el('div', 'kd-label', 'Folder Name'), folderName, folderCreate);
  // 搜尋（Ctrl+F）：放大鏡＋輸入欄＋清除，取代路徑列（GTK 的搜尋列）
  const searchBox = el('div', 'kd-file-searchbox');
  searchBox.hidden = true;
  const searchInput = el('input', 'kd-text kd-file-search');
  searchInput.type = 'text';
  searchInput.spellcheck = false;
  searchInput.setAttribute('aria-label', 'Search');
  const searchClear = el('button', 'kd-ibtn kd-file-searchclear');
  searchClear.type = 'button';
  searchClear.title = 'Clear';
  searchClear.append(ICONS.clear());
  const searchIcon = el('span', 'kd-file-searchicon');
  searchIcon.append(ICONS.search());
  searchBox.append(searchIcon, searchInput, searchClear);
  const header = el('div', 'kd-file-header');
  header.append(pathBar, location, searchBox, newFolderBtn, folderPop);
  // 位置清單
  const places = el('div', 'kd-file-places');
  places.setAttribute('role', 'listbox');
  places.setAttribute('aria-label', 'Places');
  // 檔案表格
  const table = el('div', 'kd-file-table');
  table.setAttribute('role', 'grid');
  table.setAttribute('aria-label', 'Files');
  table.tabIndex = 0;
  const head = el('div', 'kd-file-row kd-file-head');
  let headCells: HTMLButtonElement[] = [];
  let cols = columnsFor('folder');
  /** 依目前的檢視重建表頭（Recent 與搜尋多一欄 Location）。 */
  function buildHead(): void {
    cols = columnsFor(view);
    table.dataset.cols = String(cols.length);
    head.replaceChildren();
    headCells = cols.map((c) => {
      const b = el('button', 'kd-file-hcell', c.title);
      b.type = 'button';
      b.tabIndex = -1;
      if (c.key !== 'type' && c.key !== 'location') {
        b.addEventListener('click', () => {
          const k = c.key as typeof sortKey;
          if (sortKey === k) sortDir = sortDir === 1 ? -1 : 1;
          else {
            sortKey = k;
            sortDir = 1;
          }
          render();
        });
      }
      head.append(b);
      return b;
    });
  }
  const rows = el('div', 'kd-file-rows');
  table.append(head, rows);
  buildHead();
  const status = el('div', 'kd-file-status');
  // 下方：附加選項、檔案類型
  const filterSel = el('select', 'kd-choice kd-file-filter');
  o.filters.forEach((f, i) => {
    const op = el('option', '', f.label);
    op.value = String(i);
    filterSel.append(op);
  });
  filterSel.value = String(filterIdx);
  filterSel.setAttribute('aria-label', 'File type');
  filterSel.addEventListener('change', () => {
    filterIdx = Number(filterSel.value);
    // 存檔：換類型時把檔名的副檔名換成新類型的（GTK＋wxWidgets 的行為）
    if (save) {
      const f = o.filters[filterIdx];
      const ext = f?.patterns.map((p) => /^\*(\.[^*?]+)$/.exec(p)?.[1]).find((x) => x);
      if (ext && nameInput.value && !matchesFilter(nameInput.value, f)) nameInput.value = nameInput.value.slice(0, stemLength(nameInput.value)) + ext;
    }
    render();
  });
  const bottom = el('div', 'kd-file-bottom');
  const extraBox = el('div', 'kd-file-extra');
  if (o.extra) extraBox.append(o.extra);
  bottom.append(extraBox, filterSel);

  const right = el('div', 'kd-file-main');
  right.append(header, table);
  const split = el('div', 'kd-file-split');
  split.append(places, right);
  if (save) {
    const top = el('div', 'kd-file-top');
    const l = el('label', 'kd-label', 'Name:');
    top.append(l, nameInput);
    d.body.append(top);
  }
  d.body.append(split, bottom, status);
  d.initialFocus = save ? nameInput : table;

  const okBtn = () => d.el.querySelector<HTMLButtonElement>('.kd-buttons .kd-default');
  const syncOk = () => {
    const b = okBtn();
    if (!b) return;
    b.disabled = save ? nameInput.value.trim() === '' : !location.hidden ? location.value.trim() === '' : selected < 0 || view === 'trash';
  };

  function setStatus(text: string): void {
    status.textContent = text;
    status.hidden = text === '';
  }

  // ── 位置清單 ──
  function renderPlaces(): void {
    places.replaceChildren();
    const add = (label: string, path: string, ic: SVGElement, title = path) => {
      const r = el('div', 'kd-file-place');
      r.setAttribute('role', 'option');
      r.title = title;
      r.dataset.path = path;
      r.append(ic, el('span', '', label));
      r.addEventListener('click', () => void go(path));
      places.append(r);
    };
    // GTK 的順序：Recent、Home、（Desktop）、Trash、App 的書籤
    // 存檔時沒有 Recent／Trash：存的位置是目前資料夾（選到最近的檔案也不知道要存在哪）
    if (!save) add('Recent', RECENT_PLACE, ICONS.recent(), '最近在檔案對話框選過的檔案');
    const home = volumes.find((v) => v.name === 'user');
    if (home) add('Home', 'user:/', ICONS.home());
    if (!save) add('Trash', TRASH_PLACE, ICONS.trash(), '各磁碟區的回收桶');
    for (const p of o.places ?? []) add(p.label, p.path, ICONS.folder());
    const others = volumes.filter((v) => v !== home);
    if (others.length) places.append(el('div', 'kd-file-place-sep'));
    for (const v of others) add(v.name, `${v.name}:/`, ICONS.disk(), v.writable ? `${v.name}:/` : `${v.name}:/（唯讀）`);
    markPlace();
  }
  function markPlace(): void {
    for (const r of places.querySelectorAll<HTMLElement>('.kd-file-place')) {
      const p = r.dataset.path;
      r.classList.toggle('selected', view === 'recent' ? p === RECENT_PLACE : view === 'trash' ? p === TRASH_PLACE : p === dir || p === `${dir}/`);
    }
  }

  // ── 路徑列 ──
  function renderPathBar(): void {
    pathBar.replaceChildren();
    const t = splitVfs(tail);
    const cur = splitVfs(dir);
    const up = el('button', 'kd-path-arrow', '‹');
    up.type = 'button';
    up.title = 'Up Path';
    up.tabIndex = -1;
    const down = el('button', 'kd-path-arrow', '›');
    down.type = 'button';
    down.title = 'Down Path';
    down.tabIndex = -1;
    up.disabled = cur.parts.length === 0;
    down.disabled = cur.parts.length >= t.parts.length;
    up.addEventListener('click', () => void go(joinVfs(cur.volume, cur.parts.slice(0, -1))));
    down.addEventListener('click', () => void go(joinVfs(cur.volume, t.parts.slice(0, cur.parts.length + 1))));
    pathBar.append(up);
    const seg = (label: string | SVGElement, parts: string[], title: string) => {
      const b = el('button', 'kd-path-seg');
      b.type = 'button';
      b.tabIndex = -1;
      b.title = title;
      if (typeof label === 'string') b.textContent = label;
      else b.append(label);
      const on = parts.length === cur.parts.length;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.addEventListener('click', () => void go(joinVfs(t.volume, parts)));
      pathBar.append(b);
    };
    const rootIcon = ICONS.disk();
    const root = el('span', 'kd-path-root');
    root.append(rootIcon, document.createTextNode(t.volume));
    const rb = el('button', 'kd-path-seg');
    rb.type = 'button';
    rb.tabIndex = -1;
    rb.title = `${t.volume}:/`;
    rb.append(root);
    rb.classList.toggle('on', cur.parts.length === 0);
    rb.addEventListener('click', () => void go(`${t.volume}:/`));
    pathBar.append(rb);
    t.parts.forEach((p, i) => seg(p, t.parts.slice(0, i + 1), joinVfs(t.volume, t.parts.slice(0, i + 1))));
    pathBar.append(down);
  }

  // ── 檔案表格 ──
  function render(): void {
    headCells.forEach((b, i) => {
      const k = cols[i]!.key;
      b.dataset.sort = k === sortKey ? (sortDir === 1 ? 'asc' : 'desc') : '';
    });
    const f = o.filters[filterIdx];
    const prev = shown[selected]?.path;
    // 搜尋與回收桶不套用檔案類型（GTK 的搜尋結果會列出所有符合名稱的檔案）
    const visible = entries.filter((e) => (view === 'search' || view === 'trash' ? true : view === 'recent' ? matchesFilter(e.name, f) : !e.name.startsWith('.') && (e.is_dir || matchesFilter(e.name, f))));
    shown = sortEntries(visible, sortKey, sortDir) as FileRow[];
    selected = prev ? shown.findIndex((e) => e.path === prev) : -1;
    rows.replaceChildren();
    shown.forEach((e, i) => {
      const r = el('div', 'kd-file-row');
      r.setAttribute('role', 'row');
      r.dataset.index = String(i);
      const n = el('span', 'kd-file-cell kd-file-cname');
      n.append(e.is_dir ? ICONS.folder() : ICONS.file(), el('span', '', e.name));
      r.append(n);
      for (const c of cols.slice(1)) {
        r.append(c.key === 'location' ? el('span', 'kd-file-cell', e.location ?? '') : c.key === 'size' ? el('span', 'kd-file-cell kd-file-csize', e.is_dir ? '' : formatSize(e.size)) : c.key === 'type' ? el('span', 'kd-file-cell', typeOf(e)) : el('span', 'kd-file-cell', formatModified(e.mod_time)));
      }
      r.addEventListener('click', () => select(i));
      r.addEventListener('dblclick', () => void activate(i));
      rows.append(r);
    });
    if (shown.length === 0 && view !== 'folder') {
      const empty = el('div', 'kd-file-empty', view === 'recent' ? '沒有最近使用的檔案' : view === 'trash' ? '回收桶是空的' : searchInput.value.trim() ? '找不到符合的檔案' : '輸入要搜尋的名稱');
      rows.append(empty);
    }
    paintSelection();
  }
  function paintSelection(): void {
    for (const r of rows.children) r.classList.toggle('selected', Number((r as HTMLElement).dataset.index) === selected);
    rows.children[selected]?.scrollIntoView({ block: 'nearest' });
    syncOk();
  }
  function select(i: number): void {
    selected = i;
    const e = shown[i];
    if (save && e && !e.is_dir) nameInput.value = e.name;
    paintSelection();
  }
  async function activate(i: number): Promise<void> {
    const e = shown[i];
    if (!e) return;
    if (e.is_dir) {
      leaveSearch();
      return go(e.path);
    }
    if (view === 'trash') return;
    if (save) nameInput.value = e.name;
    else selected = i;
    await accept();
  }

  /** 切換檢視：重建表頭、顯示／隱藏路徑列與搜尋列、預設排序（Recent 照最近使用、其餘照名稱）。 */
  function setView(v: View): void {
    const changed = v !== view;
    view = v;
    const folderLike = v === 'folder';
    pathBar.hidden = !folderLike || !location.hidden;
    searchBox.hidden = v !== 'search';
    newFolderBtn.hidden = !save || !folderLike;
    filterSel.disabled = v === 'search';
    if (v !== 'folder') folderPop.hidden = true;
    if (changed) {
      sortKey = v === 'recent' || v === 'trash' ? 'modified' : 'name';
      sortDir = v === 'recent' || v === 'trash' ? -1 : 1;
    }
    buildHead();
    markPlace();
  }

  async function go(path: string): Promise<void> {
    if (path === RECENT_PLACE) return showRecent();
    if (path === TRASH_PLACE) return showTrash();
    const seq = ++loadSeq;
    const p = resolveVfs(dir, path);
    try {
      const list = await o.fs.list(p);
      if (seq !== loadSeq) return;
      if (view !== 'folder') setView('folder');
      entries = list;
      // 路徑列：新位置在原本顯示的路徑之內時保留下層的按鈕
      const t = splitVfs(tail);
      const n = splitVfs(p);
      const inside = t.volume === n.volume && n.parts.length <= t.parts.length && n.parts.every((x, i) => t.parts[i] === x);
      if (!inside) tail = p;
      dir = p;
      selected = -1;
      setStatus('');
      renderPathBar();
      render();
      markPlace();
      if (!save && shown.length > 0 && location.hidden) select(0);
    } catch (err) {
      if (seq !== loadSeq) return;
      setStatus(`無法開啟「${p}」：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ── Recent、Trash、搜尋 ──
  async function showRecent(): Promise<void> {
    const seq = ++loadSeq;
    leaveSearch();
    const list = loadRecent();
    const byDir = new Map<string, FileDialogEntry[] | null>();
    const out: FileRow[] = [];
    for (const r of list) {
      const t = splitVfs(r.path);
      const parent = joinVfs(t.volume, t.parts.slice(0, -1));
      if (!byDir.has(parent)) byDir.set(parent, await o.fs.list(parent).catch(() => null));
      const hit = byDir.get(parent)?.find((e) => e.name === t.parts.at(-1) && !e.is_dir);
      if (hit) out.push({ ...hit, mod_time: new Date(r.at).toISOString(), location: parent });
    }
    if (seq !== loadSeq) return;
    entries = out;
    selected = -1;
    setStatus('');
    setView('recent');
    render();
  }
  async function showTrash(): Promise<void> {
    const seq = ++loadSeq;
    leaveSearch();
    const out: FileRow[] = [];
    for (const v of volumes) {
      const list = await o.fs.list(`${v.name}:/.trash`).catch(() => [] as FileDialogEntry[]);
      for (const e of list) {
        const t = parseTrashName(e.name);
        out.push({ ...e, name: t?.name ?? e.name, mod_time: t?.deletedAt.toISOString() ?? e.mod_time });
      }
    }
    if (seq !== loadSeq) return;
    entries = out;
    selected = -1;
    setStatus('回收桶裡的項目不能直接開啟，請先在「檔案」App 還原');
    setView('trash');
    render();
  }
  /** 搜尋目前資料夾往下的名稱（最多 5 層、400 筆）；Location 欄是相對於搜尋起點的資料夾。 */
  async function runSearch(): Promise<void> {
    if (view !== 'search') return;
    const q = searchInput.value.trim();
    const seq = ++searchSeq;
    if (!q) {
      entries = [];
      return render();
    }
    const out: FileRow[] = [];
    const queue: { path: string; rel: string; depth: number }[] = [{ path: dir, rel: '', depth: 0 }];
    let listed = 0;
    while (queue.length && out.length < 400 && listed < 200) {
      const cur = queue.shift()!;
      listed++;
      const list = await o.fs.list(cur.path).catch(() => [] as FileDialogEntry[]);
      if (seq !== searchSeq || view !== 'search') return;
      for (const e of list) {
        if (e.name.startsWith('.')) continue;
        if (matchesSearch(e.name, q)) out.push({ ...e, location: cur.rel });
        if (e.is_dir && cur.depth < 5) queue.push({ path: e.path, rel: cur.rel ? `${cur.rel}/${e.name}` : e.name, depth: cur.depth + 1 });
      }
    }
    if (seq !== searchSeq || view !== 'search') return;
    entries = out;
    selected = -1;
    render();
    if (!save && shown.length > 0) select(0);
  }
  function enterSearch(): void {
    if (save || view === 'recent' || view === 'trash') return;
    if (view === 'search') return searchInput.focus();
    hideLocation();
    setView('search');
    searchInput.value = '';
    entries = [];
    selected = -1;
    setStatus('');
    render();
    searchInput.focus();
  }
  /** 離開搜尋回到 `dir` 的內容。 */
  function leaveSearch(): void {
    if (view !== 'search') return;
    clearTimeout(searchTimer);
    searchSeq++;
    searchInput.value = '';
  }
  function exitSearch(): void {
    leaveSearch();
    void go(dir);
    table.focus();
  }
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void runSearch(), 250);
  });
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (shown.length) select(Math.max(0, Math.min(shown.length - 1, selected + (ev.key === 'ArrowDown' ? 1 : -1))));
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      if (selected >= 0) void activate(selected);
    }
  });
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    void runSearch();
    searchInput.focus();
  });

  // ── 位置欄（開檔：Ctrl+L 或直接打字） ──
  function showLocation(text = ''): void {
    location.hidden = false;
    pathBar.hidden = true;
    location.value = text;
    location.focus();
    location.setSelectionRange(text.length, text.length);
    syncOk();
  }
  function hideLocation(): boolean {
    if (location.hidden) return false;
    location.hidden = true;
    pathBar.hidden = false;
    table.focus();
    syncOk();
    return true;
  }
  d.addPopup(() => {
    if (!folderPop.hidden) {
      folderPop.hidden = true;
      return true;
    }
    if (view === 'search') {
      exitSearch();
      return true;
    }
    return hideLocation();
  });
  location.addEventListener('input', syncOk);
  location.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      void accept();
    }
  });
  nameInput.addEventListener('input', () => {
    selected = -1;
    paintSelection();
  });

  // ── 鍵盤：表格 ──
  table.addEventListener('keydown', (ev) => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (shown.length === 0) return;
      const n = selected < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, selected + (ev.key === 'ArrowDown' ? 1 : -1)));
      select(n);
    } else if (ev.key === 'Home' || ev.key === 'End') {
      ev.preventDefault();
      if (shown.length) select(ev.key === 'Home' ? 0 : shown.length - 1);
    } else if (ev.key === 'Enter' && !mod) {
      ev.preventDefault();
      ev.stopPropagation();
      if (selected >= 0) void activate(selected);
    } else if (ev.key === 'Backspace' || (ev.altKey && ev.key === 'ArrowUp')) {
      ev.preventDefault();
      const c = splitVfs(dir);
      if (c.parts.length) void go(joinVfs(c.volume, c.parts.slice(0, -1)));
    } else if (!save && !mod && !ev.altKey && ev.key.length === 1 && ev.key !== ' ') {
      // GTK：在清單上打字開啟位置欄
      ev.preventDefault();
      showLocation(ev.key);
    }
  });
  d.el.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'f') {
      ev.preventDefault();
      ev.stopPropagation();
      enterSearch();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'l') {
      ev.preventDefault();
      if (save) {
        nameInput.focus();
        nameInput.select();
      } else showLocation(location.hidden ? '' : location.value);
    }
  }, true);

  // ── 新資料夾（存檔） ──
  newFolderBtn.addEventListener('click', () => {
    folderPop.hidden = !folderPop.hidden;
    if (!folderPop.hidden) {
      folderName.value = '';
      folderName.focus();
    }
  });
  const createFolder = async () => {
    const n = folderName.value.trim();
    if (!n || n.includes('/')) return;
    const p = resolveVfs(dir, n);
    try {
      await o.fs.mkdir(p);
      folderPop.hidden = true;
      await go(p);
      nameInput.focus();
    } catch (err) {
      setStatus(`無法建立資料夾：${err instanceof Error ? err.message : String(err)}`);
    }
  };
  folderCreate.addEventListener('click', () => void createFolder());
  folderName.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      void createFolder();
    }
  });

  // ── 確定 ──
  async function accept(): Promise<void> {
    if (!save && location.hidden) {
      const e = shown[selected];
      if (!e || view === 'trash') return;
      if (e.is_dir) {
        leaveSearch();
        return go(e.path);
      }
      return finish(e.path);
    }
    const raw = (save ? nameInput.value : location.value).trim();
    if (!raw) return;
    const target = resolveVfs(dir, raw);
    const t = splitVfs(target);
    const parent = joinVfs(t.volume, t.parts.slice(0, -1));
    let siblings: FileDialogEntry[];
    try {
      siblings = parent === dir ? entries : await o.fs.list(parent);
    } catch (err) {
      return setStatus(`無法開啟「${parent}」：${err instanceof Error ? err.message : String(err)}`);
    }
    const base = t.parts.at(-1) ?? '';
    const hit = siblings.find((e) => e.name === base);
    // 輸入的是資料夾：進入（GTK 的行為）
    if (hit?.is_dir || t.parts.length === 0) {
      if (save) nameInput.value = '';
      else hideLocation();
      return go(target);
    }
    if (!save) {
      if (!hit) return setStatus(`找不到「${raw}」`);
      return finish(target);
    }
    const name = o.addExtension === false ? base : withExtension(base, o.filters[filterIdx]);
    const path = joinVfs(t.volume, [...t.parts.slice(0, -1), name]);
    const exists = siblings.find((e) => e.name === name && !e.is_dir);
    if (exists) {
      const folder = t.parts.at(-2) ?? t.volume;
      if (!(await confirmReplace(name, folder))) return;
    }
    return finish(path);
  }
  function finish(path: string): void {
    result = path;
    recordRecent(path);
    d.ok();
  }

  const shownDialog = d.show();
  // 存檔：預選主檔名（不含副檔名）
  if (save) nameInput.setSelectionRange(0, stemLength(nameInput.value));
  syncOk();
  void o.fs
    .volumes()
    .then((v) => {
      volumes = v;
      renderPlaces();
    })
    .catch(() => renderPlaces());
  renderPathBar();
  void go(o.dir);
  return shownDialog.then((ok) => (ok ? result : null));
}
