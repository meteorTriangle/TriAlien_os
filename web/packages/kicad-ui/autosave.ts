// 自動儲存、`<專案>-backups/` 備份與外部改動偵測（PARITY §2.6；PLAN 規則 11）。三者都只透過注入的檔案介面（VFS）。
import type { Settings } from '@webos/settings';
import { backupDirFor, backupFileName, selectPrunedBackups } from './backup';
import { createZip, type ZipEntry } from './zip';

export interface SaveSettings {
  /** 自動儲存間隔（秒）；0 關閉。 */
  autoSaveSec: number;
  backup: boolean;
  /** 兩次備份至少相隔（秒）。 */
  backupMinSec: number;
  backupMaxCount: number;
  backupMaxMB: number;
}

/** 備份的數量、總量與間隔預設值照 KiCad；自動儲存間隔是 WebOS 自己的（D12A-49）。 */
export const DEFAULT_SAVE_SETTINGS: SaveSettings = { autoSaveSec: 120, backup: true, backupMinSec: 300, backupMaxCount: 25, backupMaxMB: 100 };

const LIMITS: Record<Exclude<keyof SaveSettings, 'backup'>, [number, number]> = {
  autoSaveSec: [0, 3600],
  backupMinSec: [0, 86400],
  backupMaxCount: [1, 1000],
  backupMaxMB: [1, 10000],
};

export function normalizeSaveSettings(v: unknown): SaveSettings {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SAVE_SETTINGS };
  if (typeof o.backup === 'boolean') out.backup = o.backup;
  for (const [k, [lo, hi]] of Object.entries(LIMITS) as [keyof typeof LIMITS, [number, number]][]) {
    const n = o[k];
    if (typeof n === 'number' && Number.isFinite(n)) out[k] = Math.min(hi, Math.max(lo, Math.round(n)));
  }
  return out;
}

const isRaw = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface SaveSettingsStore {
  get(): SaveSettings;
  set(v: SaveSettings): void;
}

const stores = new WeakMap<Settings, SaveSettingsStore>();

/** 使用者設定中的儲存設定（原理圖與符號編輯器共用）。 */
export function saveSettingsStore(settings: Settings): SaveSettingsStore {
  // Settings.define 同一個鍵只能呼叫一次；自動儲存與偏好設定對話框共用
  let store = stores.get(settings);
  if (!store) {
    const key = settings.define('kicad.save', { default: {} as Record<string, unknown>, validate: isRaw });
    store = { get: () => normalizeSaveSettings(settings.get(key)), set: (v) => settings.set(key, { ...normalizeSaveSettings(v) }) };
    stores.set(settings, store);
  }
  return store;
}

// ───────────── 外部改動 ─────────────

export interface FileStamp {
  mod_time: string;
  size: number;
}

export type Stat = (path: string) => Promise<FileStamp | undefined>;

/** 記住開啟中檔案的修改時間與大小；`changed()` 回傳之後被別人改過（或刪除）的檔案。 */
export class FileWatcher {
  private stamps = new Map<string, string>();

  constructor(private stat: Stat) {}

  private async read(path: string): Promise<string> {
    const st = await this.stat(path).catch(() => undefined);
    return st ? `${st.mod_time}/${st.size}` : '';
  }

  /** 開始追蹤，或在自己寫入／重新載入後更新基準。 */
  async track(...paths: string[]): Promise<void> {
    for (const p of paths) this.stamps.set(p, await this.read(p));
  }

  get paths(): string[] {
    return [...this.stamps.keys()];
  }

  /** 讀不到（刪除或暫時的錯誤）不算改動：不能因此要求使用者重新載入。 */
  async changed(paths: readonly string[] = this.paths): Promise<string[]> {
    const out: string[] = [];
    for (const p of paths) {
      const before = this.stamps.get(p);
      if (before === undefined) continue;
      const now = await this.read(p);
      if (now !== '' && now !== before) out.push(p);
    }
    return out;
  }
}

// ───────────── 備份 ─────────────

export interface BackupFs {
  list(dir: string): Promise<{ name: string; path: string; size: number; is_dir: boolean }[]>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, data: Uint8Array): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** 備份收進 zip 的專案檔案（與 KiCad 相同：專案、原理圖、電路板、函式庫與庫表）。 */
const BACKUP_FILE = /(\.(kicad_pro|kicad_prl|kicad_sch|kicad_pcb|kicad_sym|kicad_mod|kicad_dru|kicad_wks)|^(sym|fp|design-block)-lib-table)$/;
const MAX_DEPTH = 4;
const MAX_FILES = 2000;

const join = (dir: string, name: string): string => (dir.endsWith('/') ? dir : dir + '/') + name;

export async function collectProjectFiles(fs: BackupFs, dir: string): Promise<ZipEntry[]> {
  const out: ZipEntry[] = [];
  // 專案直接放在磁碟區根目錄時只收根目錄的檔案，不掃整個磁碟區
  const maxDepth = /^[^/]*:\/?$/.test(dir) ? 0 : MAX_DEPTH;
  const walk = async (d: string, prefix: string, depth: number): Promise<void> => {
    for (const f of await fs.list(d)) {
      if (out.length >= MAX_FILES) return;
      if (f.is_dir) {
        if (depth < maxDepth && !f.name.endsWith('-backups') && !f.name.startsWith('.')) await walk(f.path, `${prefix}${f.name}/`, depth + 1);
      } else if (BACKUP_FILE.test(f.name)) out.push({ name: prefix + f.name, data: await fs.read(f.path) });
    }
  };
  await walk(dir, '', 0);
  return out;
}

/** 備份檔名中的時間（本地時間）；不是本專案的備份回傳 undefined。 */
export function backupTime(projectName: string, fileName: string): number | undefined {
  if (!fileName.startsWith(`${projectName}-`)) return undefined;
  const m = /^(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)\.zip$/.exec(fileName.slice(projectName.length + 1));
  return m ? new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!).getTime() : undefined;
}

/** 依設定備份專案並修剪舊檔。回傳寫出的路徑；關閉、間隔未到或沒有檔案時回傳 undefined。 */
export async function backupProject(fs: BackupFs, dir: string, projectName: string, settings: SaveSettings, now = new Date()): Promise<string | undefined> {
  if (!settings.backup) return undefined;
  const backupDir = join(dir, backupDirFor(projectName));
  const existing = async () => (await fs.list(backupDir).catch(() => [])).filter((f) => !f.is_dir && backupTime(projectName, f.name) !== undefined);
  const before = await existing();
  const newest = Math.max(-Infinity, ...before.map((f) => backupTime(projectName, f.name)!));
  if (now.getTime() - newest < settings.backupMinSec * 1000) return undefined;
  const files = await collectProjectFiles(fs, dir);
  if (!files.length) return undefined;
  await fs.mkdir(backupDir).catch(() => undefined); // 已存在
  const path = join(backupDir, backupFileName(projectName, now));
  await fs.write(path, await createZip(files));
  const all = await existing();
  // 剛寫出的這份一定保留（即使單獨就超過總量上限）
  const drop = new Set(selectPrunedBackups(all, settings.backupMaxCount, settings.backupMaxMB * 1048576));
  drop.delete(backupFileName(projectName, now));
  for (const f of all) if (drop.has(f.name)) await fs.remove(f.path);
  return path;
}

// ───────────── 排程 ─────────────

export interface AutoSaveHost {
  settings(): SaveSettings;
  isDirty(): boolean;
  /** 現在可以存（沒有進行中的工具、拖曳或開著的對話框）。 */
  canSave(): boolean;
  /** 自動儲存；遇到外部改動必須放棄而不是覆蓋。 */
  save(): Promise<void>;
}

/** 有未儲存變更持續超過設定的間隔就自動儲存。 */
export class AutoSaver {
  private since?: number;
  private busy = false;

  constructor(private host: AutoSaveHost) {}

  async tick(now = Date.now()): Promise<boolean> {
    const sec = this.host.settings().autoSaveSec;
    if (!this.host.isDirty() || sec <= 0) {
      this.since = undefined;
      return false;
    }
    this.since ??= now;
    if (this.busy || now - this.since < sec * 1000 || !this.host.canSave()) return false;
    this.busy = true;
    try {
      await this.host.save();
    } finally {
      this.busy = false;
      this.since = undefined;
    }
    return true;
  }
}
