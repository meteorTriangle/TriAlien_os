// Git App 的狀態與純函式：網址狀態、最近開啟、狀態分組、錯誤文字、時間與同步的顯示文字。
import type { Refs, Resolved, StatusFile, SyncInfo, SyncState, UnsafeDetail } from './types';

// ---- 網址狀態（可分享） ----

export const VIEWS = ['graph', 'changes', 'files', 'branches', 'search', 'sync', 'settings'] as const;
export type View = (typeof VIEWS)[number];

export interface UrlState {
  repo?: string;
  /** 檢視的 rev（分支、標籤或 SHA）；沒有表示工作目錄（HEAD）。 */
  rev?: string;
  view?: View;
  path?: string;
  /** 比較的基準 rev（與 rev 比較）。 */
  base?: string;
  /** 在 graph 選取的 commit。 */
  sha?: string;
}

const VPATH_RE = /^[A-Za-z0-9_.-]+:\/[^\0]*$/;
const REV_RE = /^[^\0\s:?*[\\-][^\0\s:?*[\\]{0,199}$/;
const MAX_PATH = 4096;

export const isVfsPath = (s: string) => s.length <= MAX_PATH && VPATH_RE.test(s) && !s.split('/').includes('..');

/** 從 location.search（或殼層傳來的 args）取出狀態；不合法的值一律忽略。 */
export function parseUrlState(input: string | URLSearchParams | Record<string, string>): UrlState {
  const q = typeof input === 'string' ? new URLSearchParams(input) : input instanceof URLSearchParams ? input : new URLSearchParams(input);
  const out: UrlState = {};
  const repo = q.get('repo');
  if (repo && isVfsPath(repo)) out.repo = repo.length > 3 && repo.endsWith('/') ? repo.slice(0, -1) : repo;
  const rev = q.get('rev');
  if (rev && REV_RE.test(rev)) out.rev = rev;
  const base = q.get('base');
  if (base && REV_RE.test(base)) out.base = base;
  const sha = q.get('sha');
  if (sha && /^[0-9a-f]{4,64}$/i.test(sha)) out.sha = sha.toLowerCase();
  const view = q.get('view');
  if (view && (VIEWS as readonly string[]).includes(view)) out.view = view as View;
  const path = q.get('path');
  if (path && path.length <= MAX_PATH && !path.includes('\0') && !path.split('/').includes('..')) out.path = path.replace(/^\/+/, '');
  return out;
}

export function buildQuery(s: UrlState): string {
  const q = new URLSearchParams();
  if (s.repo) q.set('repo', s.repo);
  if (s.rev) q.set('rev', s.rev);
  if (s.base) q.set('base', s.base);
  if (s.sha) q.set('sha', s.sha);
  if (s.view && s.view !== 'graph') q.set('view', s.view);
  if (s.path) q.set('path', s.path);
  const str = q.toString();
  return str ? `?${str}` : '';
}

// ---- 最近開啟的 repo ----

export const RECENT_KEY = 'webos.git.recent.v1';
export const MAX_RECENT = 12;

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function loadRecent(storage: KV, key = RECENT_KEY): string[] {
  try {
    const v = JSON.parse(storage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && isVfsPath(x)).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function touchRecent(list: readonly string[], item: string, max = MAX_RECENT): string[] {
  return [item, ...list.filter((x) => x !== item)].slice(0, max);
}

export function saveRecent(storage: KV, list: readonly string[], key = RECENT_KEY) {
  try {
    storage.setItem(key, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    // 儲存空間不可用時忽略
  }
}

export const repoName = (repo: string) => repo.replace(/\/+$/, '').split('/').pop() || repo;

// ---- 狀態分組 ----

export interface StatusGroups {
  staged: StatusFile[];
  unstaged: StatusFile[];
  untracked: StatusFile[];
  conflicted: StatusFile[];
}

const NONE = new Set(['.', ' ', '']);

export function groupStatus(files: readonly StatusFile[]): StatusGroups {
  const g: StatusGroups = { staged: [], unstaged: [], untracked: [], conflicted: [] };
  for (const f of files) {
    if (f.conflicted || f.index === 'U' || f.worktree === 'U') {
      g.conflicted.push(f);
      continue;
    }
    if (f.index === '?' || f.worktree === '?') {
      g.untracked.push(f);
      continue;
    }
    if (!NONE.has(f.index)) g.staged.push(f);
    if (!NONE.has(f.worktree)) g.unstaged.push(f);
  }
  return g;
}

const CHAR_TEXT: Record<string, string> = { M: '修改', A: '新增', D: '刪除', R: '改名', C: '複製', T: '類型變更', '?': '未追蹤', U: '衝突' };
export const statusCharText = (c: string) => CHAR_TEXT[c] ?? c;

export const OP_TEXT: Record<string, string> = { merge: '合併', rebase: '重定基底', 'cherry-pick': 'Cherry-pick', revert: '還原' };

// ---- ref 與 rev ----

export const shortSha = (sha: string, n = 8) => sha.slice(0, n);

export type RevKind = 'tag' | 'branch' | 'commit';

/** 以 /api/git/resolve 的結果判斷使用者輸入的 rev 是標籤、分支還是 commit。 */
export function revKind(rev: string, r: Resolved | undefined, refs: Refs | undefined): RevKind {
  if (r?.ref?.startsWith('refs/tags/') || r?.type === 'tag') return 'tag';
  if (r?.ref?.startsWith('refs/heads/') || r?.ref?.startsWith('refs/remotes/')) return 'branch';
  if (refs?.tags.some((t) => t.name === rev)) return 'tag';
  if (refs?.branches.some((b) => b.name === rev) || refs?.remote_branches.some((b) => b.name === rev)) return 'branch';
  return 'commit';
}

export const REV_KIND_TEXT: Record<RevKind, string> = { tag: '標籤', branch: '分支', commit: 'commit' };

export const MAX_RECENT_REVS = 8;
const revKey = (repo: string) => `webos.git.revs.v1:${repo}`;

export function loadRecentRevs(storage: KV, repo: string): string[] {
  try {
    const v = JSON.parse(storage.getItem(revKey(repo)) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && REV_RE.test(x)).slice(0, MAX_RECENT_REVS) : [];
  } catch {
    return [];
  }
}

export function saveRecentRevs(storage: KV, repo: string, list: readonly string[]) {
  try {
    storage.setItem(revKey(repo), JSON.stringify(list.slice(0, MAX_RECENT_REVS)));
  } catch {
    // 忽略
  }
}

// ---- 錯誤 ----

export interface ErrorView {
  title: string;
  message: string;
  /** unsafe_repo：要顯示隔離按鈕。 */
  unsafe?: UnsafeDetail;
  files?: string[];
  retryable?: boolean;
}

const CODE_TEXT: Record<string, string> = {
  bad_request: '請求內容有誤',
  forbidden: '權限不足',
  not_found: '找不到',
  not_a_repo: '這個資料夾不是 Git repo',
  unsafe_repo: 'repo 含有危險的設定，已拒絕執行',
  conflict: '操作造成合併衝突',
  dirty: '工作目錄有會被覆寫的未提交變更',
  too_large: '內容太大',
  git_failed: 'git 執行失敗',
  timeout: '操作逾時',
  unavailable: 'Git 服務啟動中',
};

export function describeError(code: string, message: string, detail?: Record<string, unknown>): ErrorView {
  const title = CODE_TEXT[code] ?? '發生錯誤';
  const v: ErrorView = { title, message: message || title };
  if (code === 'unsafe_repo' && detail) v.unsafe = { file: str(detail.file), key: str(detail.key), value: str(detail.value), reason: str(detail.reason) };
  if (code === 'unsafe_repo' && !detail) v.unsafe = {};
  if (code === 'conflict' && Array.isArray(detail?.files)) v.files = (detail.files as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 50);
  if (code === 'git_failed' && typeof detail?.stderr === 'string') v.message = `${message ? `${message}\n` : ''}${detail.stderr.slice(0, 1500)}`;
  if (code === 'unavailable' || code === 'timeout') v.retryable = true;
  return v;
}

const str = (x: unknown) => (typeof x === 'string' ? x : undefined);

// ---- 時間與大小 ----

export function formatTime(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function relativeTime(iso: string | undefined, now = Date.now()): string {
  if (!iso) return '尚未';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.round((now - t) / 1000);
  if (s < 5) return '剛剛';
  if (s < 60) return `${s} 秒前`;
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return formatTime(iso).slice(0, 10);
}

export const splitMessage = (m: string): { title: string; body: string } => {
  const i = m.indexOf('\n');
  return i < 0 ? { title: m, body: '' } : { title: m.slice(0, i), body: m.slice(i + 1).replace(/^\n+/, '') };
};

// ---- 同步 ----

export const SYNC_STATE_TEXT: Record<SyncState, string> = { cloning: '複製中', idle: '閒置', syncing: '同步中', error: '錯誤', diverged: '已分歧' };

export function syncStateText(s: Pick<SyncInfo, 'state' | 'paused'>): string {
  return s.paused ? `已暫停（${SYNC_STATE_TEXT[s.state] ?? s.state}）` : (SYNC_STATE_TEXT[s.state] ?? s.state);
}

export const webhookUrl = (origin: string, id: string) => `${origin}/api/git/webhook/${encodeURIComponent(id)}`;

export const WEBHOOK_HINT =
  'GitHub：Settings → Webhooks → Add webhook，Payload URL 填上方網址，Content type 選 application/json，Secret 填上方密鑰。\n' +
  'Gitea：Settings → Webhooks → Gitea，目標網址與密鑰同上。\n' +
  'GitLab：Settings → Webhooks，URL 填上方網址，Secret token 填密鑰。\n' +
  '對外暴露需要反向代理（見 docs/DEPLOY.md）。';

/** 兩個 sync 狀態之間是否出現「新的 commit」。 */
export function hasNewCommits(u: { new_commits?: number; old_head?: string; new_head?: string }): boolean {
  return (u.new_commits ?? 0) > 0 || (!!u.new_head && !!u.old_head && u.new_head !== u.old_head);
}

export function newCommitsText(name: string, u: { new_commits?: number }): string {
  return u.new_commits ? `「${name}」有 ${u.new_commits} 個新 commit` : `「${name}」已更新`;
}

/** 開啟同步的 repo 時要用的狀態：唯讀檢視最新的 head（沒有 head 時看 HEAD），並顯示所有 ref。 */
export function syncViewState(s: Pick<SyncInfo, 'dest' | 'head' | 'branch'>): UrlState {
  return { repo: s.dest, rev: s.head || s.branch || undefined, view: 'graph' };
}

// ---- 工作 ----

export function jobText(j: { state: string; progress: number; message?: string; error?: string }): string {
  const pct = `${Math.round(Math.min(Math.max(j.progress, 0), 1) * 100)}%`;
  switch (j.state) {
    case 'queued':
      return '排隊中…';
    case 'running':
      return `${pct}　${j.message ?? ''}`.trim();
    case 'succeeded':
      return '完成';
    case 'canceled':
      return '已取消';
    default:
      return j.error ?? '失敗';
  }
}

export const isJobDone = (state: string) => state === 'succeeded' || state === 'failed' || state === 'canceled';

/** 從 URL 取出主機名稱（憑證比對與顯示用）；無法解析時回傳空字串。 */
export function hostOfUrl(url: string): string {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]+@)?([^/:]+)/i.exec(url.trim());
  return m && /^[A-Za-z0-9.-]+$/.test(m[1]) ? m[1].toLowerCase() : '';
}

export const isSha = (s: string) => /^[0-9a-f]{7,64}$/i.test(s);

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif']);

export type FileKind = 'image' | 'pdf' | 'text';

/** 依副檔名判斷檔案怎麼顯示：圖片、PDF（只提供下載），其他先當文字（讀入後再偵測二進位）。 */
export function fileKindOf(path: string): FileKind {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (IMAGE_EXT.has(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  return 'text';
}

/** 麵包屑：repo 根目錄與路徑中的每一層（path 為 repo 內的相對路徑）。 */
export function pathCrumbs(path: string): { label: string; path: string }[] {
  const out = [{ label: '/', path: '' }];
  let cur = '';
  for (const seg of path.split('/').filter(Boolean)) {
    cur = cur ? `${cur}/${seg}` : seg;
    out.push({ label: seg, path: cur });
  }
  return out;
}

export const parentPath = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
