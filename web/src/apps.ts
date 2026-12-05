// 內建 App 清單、App manifest v2（fileHandlers）與檔案關聯（依 /api/registry 動態建立）。
import { TEXT_EXTS, extOf, mimeOf } from './lib/filetypes';
import { APP_ID_RE } from './wm/model';

export { extOf };

/** 開啟方式的角色：open＝一般開啟、edit＝編輯、preview＝預覽／檢視。 */
export type HandlerRole = 'open' | 'edit' | 'preview';

/** App 可處理的檔案。ext 與 mime 至少要有一個（兩者皆有時符合任一即可）。 */
export interface FileHandler {
  /** 副檔名（小寫、含點），例如 '.md'。 */
  ext?: string;
  /** MIME 類型；支援 'image/*' 這種萬用字元。 */
  mime?: string;
  role: HandlerRole;
  /** 數字越大越優先；內建 App 為 100，服務動作為 50。 */
  priority: number;
}

export interface AppDef {
  id: string;
  title: string;
  icon: string;
  url: string; // 以 iframe 載入的頁面（同源）
  fileHandlers: FileHandler[];
  /** 需要的後端服務（service-manager 的服務 id）：開啟視窗時取得租約並等到 ready，關閉時釋放。 */
  services?: string[];
  adminOnly?: boolean; // 只有管理員看得到（伺服器端仍會檢查權限）
  /** 不在桌面圖示與開始選單列出（由其他 App 或檔案關聯開啟，例如 KiCad 專案管理員底下的各編輯器）。 */
  hidden?: boolean;
  /** EDA App：標題列提供「EDA 全螢幕」（全螢幕＋Keyboard Lock，PARITY §3.3）。 */
  keyboardLock?: boolean;
}

const BUILTIN_PRIORITY = 100;
const SERVICE_PRIORITY = 50;

const byExt = (exts: string[], role: HandlerRole, priority: number): FileHandler[] => exts.map((ext) => ({ ext, role, priority }));

/**
 * 內建 App。新增 App 時在這裡加一筆（頁面也要加到 vite.config.ts 的 APP_PAGES）。
 * 沒有要處理的檔案類型就給空陣列。
 */
export const BUILTIN_APPS: AppDef[] = [
  { id: 'files', title: '檔案管理員', icon: '📁', url: '/apps/files/', fileHandlers: [] },
  { id: 'editor', title: '文字編輯器', icon: '📝', url: '/apps/editor/', fileHandlers: byExt(TEXT_EXTS, 'edit', BUILTIN_PRIORITY) },
  {
    id: 'viewer',
    title: '媒體檢視器',
    icon: '🖼️',
    url: '/apps/viewer/',
    fileHandlers: [
      { mime: 'image/*', role: 'preview', priority: BUILTIN_PRIORITY },
      { mime: 'video/*', role: 'preview', priority: BUILTIN_PRIORITY },
      { mime: 'audio/*', role: 'preview', priority: BUILTIN_PRIORITY },
    ],
  },
  {
    id: 'pdf',
    title: 'PDF 檢視器',
    icon: '📕',
    url: '/apps/pdf/',
    fileHandlers: [
      { ext: '.pdf', role: 'preview', priority: BUILTIN_PRIORITY },
      { mime: 'application/pdf', role: 'preview', priority: BUILTIN_PRIORITY },
    ],
  },
  { id: 'monitor', title: '系統監控', icon: '📊', url: '/apps/monitor/', fileHandlers: [] },
  { id: 'terminal', title: '終端機', icon: '🖥️', url: '/apps/terminal/', fileHandlers: [], adminOnly: true, services: ['term-service'] },
  {
    id: 'kicad',
    title: 'KiCad',
    icon: '🔌',
    url: '/apps/kicad-project/',
    fileHandlers: byExt(['.kicad_pro'], 'open', BUILTIN_PRIORITY),
    services: ['eda-service'],
    keyboardLock: true,
  },
  { id: 'schematic', title: '原理圖編輯器', icon: '🔧', url: '/apps/schematic/', fileHandlers: byExt(['.kicad_sch'], 'open', BUILTIN_PRIORITY), hidden: true, keyboardLock: true },
  { id: 'pcb-editor', title: 'PCB 編輯器', icon: '🟩', url: '/apps/pcb-editor/', fileHandlers: byExt(['.kicad_pcb'], 'open', BUILTIN_PRIORITY), hidden: true, keyboardLock: true },
  { id: 'footprint-editor', title: '封裝編輯器', icon: '👣', url: '/apps/footprint-editor/', fileHandlers: byExt(['.kicad_mod'], 'open', BUILTIN_PRIORITY), hidden: true, keyboardLock: true },
  // 逐步淘汰：電路板／原理圖／專案降為「預覽」。
  {
    id: 'kicad-viewer',
    title: 'KiCad 檢視器',
    icon: '👁️',
    url: '/apps/kicad/',
    fileHandlers: byExt(['.kicad_pcb', '.kicad_sch', '.kicad_pro'], 'preview', BUILTIN_PRIORITY),
    services: ['eda-service'],
    hidden: true,
  },
  { id: 'gl-demo', title: '繪圖示範', icon: '🎨', url: '/apps/gl-demo/', fileHandlers: [] },
  { id: 'symbol-editor', title: '符號編輯器', icon: '🔣', url: '/apps/symbol-editor/', fileHandlers: byExt(['.kicad_sym'], 'open', BUILTIN_PRIORITY), hidden: true, keyboardLock: true },
  { id: 'git', title: 'Git', icon: '🌿', url: '/apps/git/', fileHandlers: [], services: ['git-service'] },
  { id: 'services', title: '服務管理員', icon: '⚙️', url: '/apps/services/', fileHandlers: [], adminOnly: true },
  { id: 'about', title: '關於 WebOS', icon: 'ℹ️', url: '/apps/about/', fileHandlers: [] },
];

/** 使用者可以使用的內建 App。 */
export function appsFor(isAdmin: boolean): AppDef[] {
  return BUILTIN_APPS.filter((a) => isAdmin || !a.adminOnly);
}

export interface RegistryAction {
  id: string;
  title: string;
  extensions?: string[];
}

export interface RegistryService {
  name: string;
  version: string;
  extensions: string[];
  actions: RegistryAction[];
}

/** 檔案的開啟方式：內建 App，或已註冊服務的動作（服務的網頁介面位於 /apps/<服務名稱>/）。 */
export interface Handler {
  appId: string;
  title: string;
  service?: string;
  action?: string;
  role: HandlerRole;
  priority: number;
}

/** 服務對應的 App 定義（服務提供的網頁介面）。 */
export function serviceApp(s: RegistryService): AppDef | null {
  const id = `svc-${s.name}`;
  if (!APP_ID_RE.test(id)) return null;
  return { id, title: s.name, icon: '🧩', url: `/apps/${encodeURIComponent(s.name)}/`, fileHandlers: byExt(s.extensions ?? [], 'open', SERVICE_PRIORITY) };
}

const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$/;

/** FileHandler 是否符合副檔名（小寫、含點）或 MIME；格式不正確的規則一律不符合。 */
export function matchesHandler(fh: FileHandler, ext: string, mime = ''): boolean {
  if (fh.ext !== undefined && ext !== '' && fh.ext.startsWith('.') && fh.ext.toLowerCase() === ext) return true;
  const want = fh.mime?.toLowerCase();
  const have = mime.toLowerCase();
  if (!want || !have || !MIME_RE.test(want)) return false;
  return want.endsWith('/*') ? have.startsWith(want.slice(0, -1)) : want === have;
}

interface Entry {
  match: FileHandler;
  handler: Handler;
}

/** 檔案關聯表：每筆是「符合規則 → 開啟方式」，查詢時依符合的規則取得候選。 */
export interface Associations {
  entries: Entry[];
}

const ROLE_ORDER: Record<HandlerRole, number> = { open: 0, edit: 1, preview: 2 };

/** 建立關聯表；內建 App 先於服務動作（依服務名稱排序），同一個 App／動作只保留優先序最高的規則。 */
export function buildAssociations(apps: AppDef[], services: RegistryService[]): Associations {
  const entries: Entry[] = [];
  for (const a of apps) {
    for (const fh of a.fileHandlers) entries.push({ match: fh, handler: { appId: a.id, title: a.title, role: fh.role, priority: fh.priority } });
  }
  for (const s of [...services].sort((a, b) => a.name.localeCompare(b.name))) {
    const app = serviceApp(s);
    if (!app) continue;
    for (const act of s.actions ?? []) {
      for (const e of act.extensions?.length ? act.extensions : (s.extensions ?? [])) {
        const handler: Handler = { appId: app.id, title: `${act.title}（${s.name}）`, service: s.name, action: act.id, role: 'open', priority: SERVICE_PRIORITY };
        entries.push({ match: { ext: e, role: 'open', priority: SERVICE_PRIORITY }, handler });
      }
    }
  }
  return { entries };
}

/** 檔案的候選開啟方式，依優先序（大到小）、角色（open、edit、preview）、登錄順序排序。mime 省略時由副檔名推測。 */
export function handlersFor(path: string, assoc: Associations, mime?: string): Handler[] {
  const ext = extOf(path);
  const type = mime ?? mimeOf(path);
  const out: Handler[] = [];
  for (const { match, handler } of assoc.entries) {
    if (!matchesHandler(match, ext, type)) continue;
    const dup = out.findIndex((h) => h.appId === handler.appId && h.action === handler.action);
    if (dup < 0) out.push(handler);
    else if (handler.priority > out[dup].priority) out[dup] = handler;
  }
  return out.map((h, i) => ({ h, i })).sort((a, b) => b.h.priority - a.h.priority || ROLE_ORDER[a.h.role] - ROLE_ORDER[b.h.role] || a.i - b.i).map((x) => x.h);
}

/** 開啟方式的識別字串：`appId` 或 `appId:action`（App id 不含冒號）。 */
export function handlerKey(h: Pick<Handler, 'appId' | 'action'>): string {
  return h.action ? `${h.appId}:${h.action}` : h.appId;
}

/** 預設開啟方式：使用者選的（若仍是候選之一）優先，否則取優先序最高者。 */
export function pickHandler(candidates: Handler[], preferredKey?: string): Handler | undefined {
  return (preferredKey ? candidates.find((h) => handlerKey(h) === preferredKey) : undefined) ?? candidates[0];
}

/** 副檔名的預設 App：回傳候選中的預設開啟方式（沒有候選時為 undefined）。 */
export function defaultApp(assoc: Associations, ext: string, preferredKey?: string): Handler | undefined {
  return pickHandler(handlersFor(`x${ext}`, assoc), preferredKey);
}
