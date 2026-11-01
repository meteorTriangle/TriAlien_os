// 虛擬路徑（<volume>:/<path>）的字串工具。只用於顯示與組合路徑；安全檢查一律由伺服器端的 VFS 執行。

export interface VPath {
  volume: string;
  path: string; // 以 / 開頭
}

export function splitPath(p: string): VPath | null {
  const i = p.indexOf(':/');
  if (i <= 0) return null;
  return { volume: p.slice(0, i), path: p.slice(i + 1) };
}

export function isRoot(p: string): boolean {
  return splitPath(p)?.path === '/';
}

/** 上一層目錄；根目錄的上一層是自己。 */
export function parentOf(p: string): string {
  const s = splitPath(p);
  if (!s || s.path === '/') return p;
  const t = s.path.replace(/\/+$/, '');
  const j = t.lastIndexOf('/');
  return `${s.volume}:${j <= 0 ? '/' : t.slice(0, j)}`;
}

/** 最後一段名稱；根目錄回傳 volume 名稱。 */
export function baseName(p: string): string {
  const s = splitPath(p);
  if (!s) return p;
  const t = s.path.replace(/\/+$/, '');
  return t === '' ? s.volume : t.slice(t.lastIndexOf('/') + 1);
}

/**
 * 檔案的路徑式網址（/api/fs/files/<volume>/<path...>）：最後一段是檔名，
 * 讓只依 URL 檔名判斷類型的元件（例如 KiCanvas）可以直接使用。路徑無效時回傳 null。
 */
export function fileUrl(p: string): string | null {
  const s = splitPath(p);
  if (!s) return null;
  const rest = s.path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return rest === '' ? null : `/api/fs/files/${encodeURIComponent(s.volume)}/${rest}`;
}

export function joinPath(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`;
}

/** 麵包屑：volume 根目錄與每一層目錄。 */
export function breadcrumbs(p: string): { label: string; path: string }[] {
  const s = splitPath(p);
  if (!s) return [];
  const out = [{ label: s.volume, path: `${s.volume}:/` }];
  let cur = `${s.volume}:`;
  for (const seg of s.path.split('/').filter(Boolean)) {
    cur += `/${seg}`;
    out.push({ label: seg, path: cur });
  }
  return out;
}

const encoder = new TextEncoder();

/** 檢查使用者輸入的名稱，回傳錯誤訊息；合法時回傳 null。伺服器仍會再次驗證。 */
export function nameError(name: string): string | null {
  if (name.trim() === '') return '名稱不能是空白';
  if (name === '.' || name === '..') return '名稱不能是 . 或 ..';
  if (/[/\\]/.test(name)) return '名稱不能包含 / 或 \\';
  if (/[\x00-\x1f\x7f]/.test(name)) return '名稱不能包含控制字元';
  if (encoder.encode(name).length > 255) return '名稱太長';
  return null;
}

/** 回傳不與 existing 衝突的名稱：a.txt → a (2).txt → a (3).txt。 */
export function uniqueName(name: string, existing: Set<string>): string {
  if (!existing.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 2; ; i++) {
    const n = `${stem} (${i})${ext}`;
    if (!existing.has(n)) return n;
  }
}

export const TRASH_DIR = '.trash';

export function trashPath(volume: string): string {
  return `${volume}:/${TRASH_DIR}`;
}

/** 是否是回收桶中「最上層」的項目（可還原的項目）。 */
export function isTrashItem(p: string): boolean {
  const s = splitPath(p);
  return !!s && s.path.startsWith(`/${TRASH_DIR}/`) && s.path.indexOf('/', TRASH_DIR.length + 2) === -1;
}

export function isInTrash(p: string): boolean {
  const s = splitPath(p);
  return !!s && (s.path === `/${TRASH_DIR}` || s.path.startsWith(`/${TRASH_DIR}/`));
}

/** 解析回收桶項目名稱（VFS 格式 `<原名>.<YYYYMMDDTHHMMSS>-<8 位 hex>`），取回原名與刪除時間。 */
export function parseTrashName(name: string): { name: string; deletedAt: Date } | null {
  const m = /^(.+)\.(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-[0-9a-f]{8}$/.exec(name);
  if (!m) return null;
  const [, orig, y, mo, d, h, mi, s] = m;
  return { name: orig, deletedAt: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)) };
}
