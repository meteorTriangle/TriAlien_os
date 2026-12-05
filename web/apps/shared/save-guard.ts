// 編輯器共用的自動儲存、專案備份與外部改動提示（D12A-49）。只在 WebOS 殼層中啟用（示範模式的「儲存」是下載檔案）。
import { AutoSaver, FileWatcher, backupProject, saveSettingsStore, type BackupFs } from '@webos/kicad-ui';
import type { Settings } from '@webos/settings';
import type { WebOS } from '../../src/sdk/client';

const POLL_MS = 5000;

export function vfsBackupFs(fs: WebOS['fs']): BackupFs {
  return {
    list: (d) => fs.list(d),
    read: async (p) => new Uint8Array(await fs.read(p)),
    write: async (p, d) => void (await fs.write(p, d.slice().buffer as ArrayBuffer, true)),
    mkdir: async (p) => void (await fs.mkdir(p)),
    remove: async (p) => void (await fs.delete(p)),
  };
}

export interface SaveGuardOptions {
  webos: WebOS;
  settings: Settings;
  isDirty(): boolean;
  /** 沒有進行中的工具或拖曳（開著的對話框由這裡檢查）。 */
  idle(): boolean;
  autoSave(): Promise<void>;
  /** 開啟中的檔案被別人改過：提示重新載入。回傳時視為已告知使用者。 */
  externalChange(paths: string[]): Promise<void>;
  message(text: string, error?: boolean): void;
}

export class SaveGuard {
  readonly watcher: FileWatcher;
  private readonly store;
  private readonly saver: AutoSaver;
  private announced = new Map<string, string>();
  private checking = false;
  private writing = 0;
  /** 每次自己寫檔就加一；檢查期間變動過的結果要丟掉。 */
  private epoch = 0;

  constructor(private o: SaveGuardOptions) {
    this.watcher = new FileWatcher((p) => o.webos.fs.stat(p));
    this.store = saveSettingsStore(o.settings);
    this.saver = new AutoSaver({
      settings: () => this.store.get(),
      isDirty: () => o.isDirty(),
      canSave: () => o.idle() && !document.querySelector('dialog[open]'),
      save: () => o.autoSave(),
    });
  }

  start(): void {
    if (!this.o.webos.embedded) return;
    setInterval(() => void this.poll(), POLL_MS);
    this.o.webos.on('fs', () => void this.check());
  }

  private async poll(): Promise<void> {
    await this.check();
    await this.saver.tick().catch((e: unknown) => this.o.message(`自動儲存失敗：${e instanceof Error ? e.message : String(e)}`, true));
  }

  /** 自己寫檔（含寫完後更新基準）期間不做外部改動檢查，否則寫入事件會被當成別人的改動。 */
  async own<T>(write: () => Promise<T>): Promise<T> {
    this.writing++;
    this.epoch++;
    try {
      return await write();
    } finally {
      this.writing--;
    }
  }

  /** 找出還沒告知過的外部改動。 */
  async check(): Promise<void> {
    if (this.checking || this.writing || document.querySelector('dialog[open]')) return;
    const epoch = this.epoch;
    this.checking = true;
    try {
      const fresh: string[] = [];
      for (const p of await this.watcher.changed()) {
        if (epoch !== this.epoch) return;
        const st = await this.o.webos.fs.stat(p).catch(() => undefined);
        const key = st ? `${st.mod_time}/${st.size}` : '';
        if (key && this.announced.get(p) !== key) {
          this.announced.set(p, key);
          fresh.push(p);
        }
      }
      if (fresh.length && epoch === this.epoch) await this.o.externalChange(fresh);
    } finally {
      this.checking = false;
    }
  }

  /** 儲存之後備份專案；備份失敗不影響已完成的儲存。 */
  async backup(dir: string, projectName: string): Promise<void> {
    if (!this.o.webos.embedded) return;
    try {
      await backupProject(vfsBackupFs(this.o.webos.fs), dir, projectName, this.store.get());
    } catch (e) {
      this.o.message(`已儲存，但專案備份失敗：${e instanceof Error ? e.message : String(e)}`, true);
    }
  }
}
