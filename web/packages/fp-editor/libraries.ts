// 封裝編輯器看到的函式庫集合（D14-8，14-C）：全域庫表（KiCad 官方庫，唯讀）、使用者的全域庫表、專案的 `fp-lib-table`
// 合在一起；庫的封裝清單依需要載入（官方庫優先用部署時的索引，不用開 1.5 萬個檔案）。檔案系統用 `FpLibFs`，測試用記憶體實作。
import { LibTable, libUriToPath, type LibEntry } from '@webos/eda-core';
import { FOOTPRINT_INDEX_PATH, FpLibrary, FP_EXT, PRETTY_EXT, joinPath, nameCompare, newFpLibTable, parseFootprintIndex, readFpLibTable, registerFpLibrary, type FpIndexLibrary, type FpLibFs } from './library';

/** 官方庫的全域庫表（唯讀）與使用者全域庫表的位置。 */
export const GLOBAL_TABLE_PATH = 'kicad:/template/fp-lib-table';
export const USER_TABLE_PATH = 'user:/.config/kicad/10.0/fp-lib-table';
export const PROJECT_TABLE_NAME = 'fp-lib-table';

export type LibScope = 'global' | 'project';

export interface LibInfo {
  name: string;
  descr: string;
  /** 庫表裡的原始 URI。 */
  uri: string;
  /** `.pretty` 資料夾的 VFS 路徑；解不出來時為 undefined（庫存在但不能開）。 */
  path: string | undefined;
  scope: LibScope;
  /** 官方庫（`kicad:/…`）唯讀；也不能寫的專案庫同樣標為唯讀。 */
  writable: boolean;
  /** 庫表停用的項目（`(disabled)`）。 */
  disabled: boolean;
}

export interface LibItem {
  name: string;
  desc: string;
  tags: string;
}

export interface FpLibsOptions {
  /** 專案資料夾（有 `fp-lib-table` 的地方）；沒有專案就是 undefined。 */
  projectDir?: string;
  globalTable?: string;
  userTable?: string;
  indexPath?: string;
}

const isReadOnlyPath = (p: string): boolean => p.startsWith('kicad:/');

/** 從封裝檔文字取 `(descr "…")` 與 `(tags "…")`，不做完整解析（庫表有幾百個專案封裝也不卡）。 */
export function scanMeta(text: string): { desc: string; tags: string } {
  const field = (k: string): string => {
    const m = new RegExp(`^\\t\\(${k} "((?:[^"\\\\]|\\\\.)*)"\\)`, 'm').exec(text);
    return m ? m[1]!.replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n') : '';
  };
  return { desc: field('descr'), tags: field('tags') };
}

export class FpLibraries {
  private infos: LibInfo[] = [];
  private index = new Map<string, FpIndexLibrary>();
  private itemCache = new Map<string, LibItem[]>();
  private globalTable: LibTable | undefined;
  private projectTable: LibTable | undefined;
  private userTable: LibTable | undefined;

  constructor(
    readonly fs: FpLibFs,
    readonly o: FpLibsOptions = {},
  ) {}

  get projectDir(): string | undefined {
    return this.o.projectDir;
  }

  get userTablePath(): string {
    return this.o.userTable ?? USER_TABLE_PATH;
  }

  get projectTablePath(): string | undefined {
    return this.o.projectDir ? joinPath(this.o.projectDir, PROJECT_TABLE_NAME) : undefined;
  }

  /** 讀庫表與索引；缺檔的庫表視為空的。 */
  async load(): Promise<void> {
    const read = async (path: string | undefined): Promise<LibTable | undefined> => {
      if (!path) return undefined;
      try {
        return readFpLibTable(await this.fs.readText(path));
      } catch {
        return undefined;
      }
    };
    const global = (this.globalTable = await read(this.o.globalTable ?? GLOBAL_TABLE_PATH));
    this.userTable = await read(this.userTablePath);
    this.projectTable = await read(this.projectTablePath);
    const map = new Map<string, LibInfo>();
    const add = (t: LibTable | undefined, scope: LibScope, projectDir: string): void => {
      for (const e of t?.entries() ?? []) {
        const path = libUriToPath(e.uri, projectDir);
        map.set(e.name, { name: e.name, descr: e.descr ?? '', uri: e.uri, path, scope, writable: !!path && !isReadOnlyPath(path), disabled: e.disabled === true });
      }
    };
    add(global, 'global', this.o.projectDir ?? 'user:/');
    add(this.userTable, 'global', 'user:/');
    add(this.projectTable, 'project', this.o.projectDir ?? 'user:/');
    this.infos = [...map.values()].sort((a, b) => nameCompare(a.name, b.name));
    this.itemCache.clear();
    try {
      for (const l of parseFootprintIndex(await this.fs.readText(this.o.indexPath ?? FOOTPRINT_INDEX_PATH))) this.index.set(l.name, l);
    } catch {
      /* 沒有索引：官方庫改用資料夾列表（沒有說明與標籤） */
    }
  }

  libraries(): readonly LibInfo[] {
    return this.infos.filter((l) => !l.disabled);
  }

  info(name: string): LibInfo | undefined {
    return this.infos.find((l) => l.name === name);
  }

  /** 開啟的庫；庫表裡沒有或路徑解不出來時為 undefined。 */
  library(name: string): FpLibrary | undefined {
    const i = this.info(name);
    return i?.path ? new FpLibrary(i.name, i.path, this.fs, i.writable) : undefined;
  }

  /** 庫裡的封裝（含說明與標籤），名稱排序。官方庫有索引時直接用索引。 */
  async items(name: string, force = false): Promise<LibItem[]> {
    const cached = this.itemCache.get(name);
    if (cached && !force) return cached;
    const lib = this.library(name);
    let out: LibItem[] = [];
    if (lib) {
      const idx = this.index.get(name);
      if (idx && !lib.writable) out = idx.footprints.map((f) => ({ name: f.name, desc: f.desc, tags: f.tags })).sort((a, b) => nameCompare(a.name, b.name));
      else {
        const names = await lib.names().catch(() => []);
        out = await Promise.all(
          names.map(async (n) => {
            const m = scanMeta(await lib.readText(n).catch(() => ''));
            return { name: n, desc: m.desc, tags: m.tags };
          }),
        );
      }
    }
    this.itemCache.set(name, out);
    return out;
  }

  cached(name: string): LibItem[] | undefined {
    return this.itemCache.get(name);
  }

  invalidate(name: string): void {
    this.itemCache.delete(name);
  }

  // ── 新增庫 ──

  /** Manage Footprint Libraries 的項目：全域＝官方範本加使用者庫表（同名以使用者的為準）、專案＝專案庫表。 */
  tableEntries(scope: LibScope): LibEntry[] {
    if (scope === 'project') return this.projectTable?.entries().map((e) => ({ ...e })) ?? [];
    const by = new Map<string, LibEntry>();
    for (const e of this.globalTable?.entries() ?? []) by.set(e.name, { ...e });
    for (const e of this.userTable?.entries() ?? []) by.set(e.name, { ...e });
    return [...by.values()];
  }

  /**
   * 存回庫表。官方範本是唯讀的，所以使用者庫表只記與範本不同的項目（新增、修改），範本裡被刪掉的項目寫成停用；
   * 專案庫表整份寫回。沒有項目也沒有既有檔案時不建立檔案。
   */
  async saveTables(global: readonly LibEntry[], project?: readonly LibEntry[]): Promise<void> {
    const tmpl = new Map((this.globalTable?.entries() ?? []).map((e) => [e.name, e] as const));
    const keep: LibEntry[] = [];
    for (const e of global) {
      const t = tmpl.get(e.name);
      if (!t || JSON.stringify(t) !== JSON.stringify(e)) keep.push(e);
    }
    for (const [n, t] of tmpl) if (!global.some((e) => e.name === n)) keep.push({ ...t, disabled: true });
    if (keep.length > 0 || this.userTable) {
      this.userTable ??= newFpLibTable();
      this.userTable.setEntries(keep);
      await this.fs.write(this.userTablePath, this.userTable.serialize(), true);
    }
    const pp = this.projectTablePath;
    if (project && pp && (project.length > 0 || this.projectTable)) {
      this.projectTable ??= newFpLibTable();
      this.projectTable.setEntries(project);
      await this.fs.write(pp, this.projectTable.serialize(), true);
    }
    await this.load();
  }

  /** `.pretty` 資料夾名稱 → 庫暱稱。 */
  static nickFor(path: string): string {
    const base = path.replace(/\/+$/, '').split('/').pop() ?? '';
    return base.endsWith(PRETTY_EXT) ? base.slice(0, -PRETTY_EXT.length) : base;
  }

  /** 把庫登錄到全域（使用者）或專案庫表並寫回；專案裡的庫用 `${KIPRJMOD}` 相對路徑。 */
  async register(name: string, path: string, scope: LibScope, descr = ''): Promise<void> {
    const dir = this.o.projectDir;
    let uri = path;
    if (scope === 'project') {
      const tp = this.projectTablePath;
      if (!tp || !dir) throw new Error('no project');
      if (path.startsWith(`${dir}/`)) uri = `\${KIPRJMOD}/${path.slice(dir.length + 1)}`;
      this.projectTable ??= newFpLibTable();
      registerFpLibrary(this.projectTable, name, uri, descr);
      await this.fs.write(tp, this.projectTable.serialize(), true);
    } else {
      this.userTable ??= newFpLibTable();
      registerFpLibrary(this.userTable, name, uri, descr);
      await this.fs.write(this.userTablePath, this.userTable.serialize(), true);
    }
    await this.load();
  }

  /** New Library：建立空的 `.pretty` 資料夾並登錄。名稱已被庫表使用時丟錯。 */
  async createLibrary(path: string, scope: LibScope): Promise<string> {
    const name = FpLibraries.nickFor(path);
    if (!name) throw new Error('empty library name');
    if (this.info(name)) throw new Error(`A library named "${name}" already exists in the library table.`);
    await this.fs.mkdir(path);
    await this.register(name, path, scope);
    return name;
  }

  /** Add Library：把既有的 `.pretty` 資料夾登錄進庫表。 */
  async addLibrary(path: string, scope: LibScope): Promise<string> {
    const name = FpLibraries.nickFor(path);
    if (!name) throw new Error('empty library name');
    await this.register(name, path, scope);
    return name;
  }
}

export type { LibEntry };
export { FP_EXT };
