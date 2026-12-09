// 設計區塊庫（15-H3b D15-28；原理圖 13B D15-32）：全域庫表 `~/.config/kicad/10.0/design-block-lib-table` 與專案的
// `design-block-lib-table` 合在一起；庫是 `<名稱>.kicad_blocks` 資料夾，區塊是裡面的 `<名稱>.kicad_block` 資料夾，
// 放 `<名稱>.kicad_pcb`（PCB）、`<名稱>.kicad_sch`（原理圖）與 `<名稱>.json`（rec-pcb41、rec-sdb1 的檔案）。
// KiCad 預設的全域庫表只有一個 Table 類型的項目指向安裝目錄的範本庫表（rec-pcb41 dbtable-default）；Table 項目在這裡展開一層。
// .json：`{\n"description": "…",\n"keywords": "…",\n"fields": {…}\n}`，結尾沒有換行（rec-pcb41）。
import { LibTable, libUriToPath, type LibEntry } from './libtable';

export const DBLOCK_LIB_EXT = '.kicad_blocks';
export const DBLOCK_EXT = '.kicad_block';
export const DBLOCK_TABLE = 'design-block-lib-table';
export const DBLOCK_PCB_EXT = '.kicad_pcb';
export const DBLOCK_SCH_EXT = '.kicad_sch';
export type DbContentExt = typeof DBLOCK_PCB_EXT | typeof DBLOCK_SCH_EXT;
export const DBLOCK_CONTENT_EXTS: readonly DbContentExt[] = [DBLOCK_PCB_EXT, DBLOCK_SCH_EXT];

export interface BlockMeta {
  description: string;
  keywords: string;
  /** Default Fields（名稱、值），順序照對話框。 */
  fields: [string, string][];
}

const jstr = (s: string): string => JSON.stringify(s);

/** 區塊的 .json（rec-pcb41：沒有欄位時 `"fields": {}`；有欄位時的格式見 rec-pcb42 bprops）。 */
export function blockJson(m: BlockMeta): string {
  const fields = m.fields.length ? `{\n${m.fields.map(([k, v]) => `${jstr(k)}: ${jstr(v)}`).join(',\n')}\n}` : '{}';
  return `{\n"description": ${jstr(m.description)},\n"keywords": ${jstr(m.keywords)},\n"fields": ${fields}\n}`;
}

export function parseBlockJson(text: string): BlockMeta {
  try {
    const j = JSON.parse(text) as { description?: unknown; keywords?: unknown; fields?: unknown };
    const fields = j.fields && typeof j.fields === 'object' ? Object.entries(j.fields as Record<string, unknown>).map(([k, v]): [string, string] => [k, String(v ?? '')]) : [];
    return { description: String(j.description ?? ''), keywords: String(j.keywords ?? ''), fields };
  } catch {
    return { description: '', keywords: '', fields: [] };
  }
}

export interface DbFs {
  list(dir: string): Promise<{ name: string; is_dir: boolean }[]>;
  readText(path: string): Promise<string>;
  write(path: string, data: string, overwrite: boolean): Promise<unknown>;
  mkdir(path: string): Promise<unknown>;
  delete(path: string): Promise<unknown>;
}

export const USER_DBLOCK_TABLE = `user:/.config/kicad/10.0/${DBLOCK_TABLE}`;

export type DbScope = 'global' | 'project';

export interface DbLibInfo {
  name: string;
  descr: string;
  uri: string;
  /** `.kicad_blocks` 資料夾的 VFS 路徑；解不出來時為 undefined。 */
  path: string | undefined;
  scope: DbScope;
  writable: boolean;
}

export interface DbItem extends BlockMeta {
  name: string;
}

const join = (dir: string, name: string): string => `${dir.replace(/\/+$/, '')}/${name}`;
const nameCmp = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);

export class DesignBlockLibraries {
  private infos: DbLibInfo[] = [];
  private cache = new Map<string, DbItem[]>();
  private userTable: LibTable | undefined;
  private projectTable: LibTable | undefined;

  constructor(
    readonly fs: DbFs,
    readonly o: { projectDir?: string; userTable?: string } = {},
  ) {}

  get userTablePath(): string {
    return this.o.userTable ?? USER_DBLOCK_TABLE;
  }

  get projectTablePath(): string | undefined {
    return this.o.projectDir ? join(this.o.projectDir, DBLOCK_TABLE) : undefined;
  }

  private async readTable(path: string | undefined): Promise<LibTable | undefined> {
    if (!path) return undefined;
    try {
      return LibTable.parse(await this.fs.readText(path));
    } catch {
      return undefined;
    }
  }

  async load(): Promise<void> {
    this.userTable = await this.readTable(this.userTablePath);
    this.projectTable = await this.readTable(this.projectTablePath);
    const map = new Map<string, DbLibInfo>();
    const add = async (t: LibTable | undefined, scope: DbScope, base: string, depth = 0): Promise<void> => {
      for (const e of t?.entries() ?? []) {
        if (e.disabled || e.hidden) continue;
        const path = libUriToPath(e.uri, base);
        if (e.type === 'Table') {
          if (depth < 2) await add(await this.readTable(path), scope, base, depth + 1);
          continue;
        }
        map.set(e.name, { name: e.name, descr: e.descr ?? '', uri: e.uri, path, scope, writable: !!path && !path.startsWith('kicad:/') });
      }
    };
    await add(this.userTable, 'global', this.o.projectDir ?? 'user:/');
    await add(this.projectTable, 'project', this.o.projectDir ?? 'user:/');
    this.infos = [...map.values()].sort((a, b) => nameCmp(a.name, b.name));
    this.cache.clear();
  }

  libraries(): readonly DbLibInfo[] {
    return this.infos;
  }

  info(name: string): DbLibInfo | undefined {
    return this.infos.find((l) => l.name === name);
  }

  cached(lib: string): DbItem[] | undefined {
    return this.cache.get(lib);
  }

  /** 庫裡的區塊（名稱排序），每個讀一次 .json 取說明、關鍵字與欄位。 */
  async items(lib: string, force = false): Promise<DbItem[]> {
    const hit = this.cache.get(lib);
    if (hit && !force) return hit;
    const p = this.info(lib)?.path;
    let out: DbItem[] = [];
    if (p) {
      const dirs = (await this.fs.list(p).catch(() => [])).filter((e) => e.is_dir && e.name.endsWith(DBLOCK_EXT));
      out = await Promise.all(
        dirs.map(async (d) => {
          const name = d.name.slice(0, -DBLOCK_EXT.length);
          const meta = parseBlockJson(await this.fs.readText(join(join(p, d.name), `${name}.json`)).catch(() => ''));
          return { name, ...meta };
        }),
      );
      out.sort((a, b) => nameCmp(a.name, b.name));
    }
    this.cache.set(lib, out);
    return out;
  }

  blockDir(lib: string, name: string): string | undefined {
    const p = this.info(lib)?.path;
    return p ? join(p, `${name}${DBLOCK_EXT}`) : undefined;
  }

  async exists(lib: string, name: string): Promise<boolean> {
    return (await this.items(lib)).some((b) => b.name === name);
  }

  /** 區塊的內容檔（PCB 是 .kicad_pcb、原理圖是 .kicad_sch）；沒有時丟錯。 */
  async read(lib: string, name: string, ext: DbContentExt): Promise<string> {
    const d = this.blockDir(lib, name);
    if (!d) throw new Error(`Design block library '${lib}' not found.`);
    return this.fs.readText(join(d, `${name}${ext}`));
  }

  /** 區塊的板子（.kicad_pcb）；沒有時丟錯。 */
  readBoard(lib: string, name: string): Promise<string> {
    return this.read(lib, name, DBLOCK_PCB_EXT);
  }

  /** 寫入區塊：資料夾、內容檔（`board` 為 undefined 時不動）與 .json。 */
  async save(lib: string, name: string, board: string | undefined, meta: BlockMeta, ext: DbContentExt = DBLOCK_PCB_EXT): Promise<void> {
    const d = this.blockDir(lib, name);
    if (!d) throw new Error(`Design block library '${lib}' not found.`);
    // 已有的資料夾不再建（伺服器對已存在的資料夾回 409）
    const libPath = this.info(lib)!.path!;
    const entries = await this.fs.list(libPath).catch(() => undefined);
    if (!entries) await this.fs.mkdir(libPath).catch(() => undefined);
    if (!entries?.some((e) => e.is_dir && e.name === `${name}${DBLOCK_EXT}`)) await this.fs.mkdir(d).catch(() => undefined);
    if (board !== undefined) await this.fs.write(join(d, `${name}${ext}`), board, true);
    await this.fs.write(join(d, `${name}.json`), blockJson(meta), true);
    this.cache.delete(lib);
  }

  /** Properties… 改了名稱：板子與原理圖搬到新名稱的資料夾，舊的刪掉（推定：KiCad 改名的檔案結果沒有錄到）。 */
  async rename(lib: string, from: string, to: string, meta: BlockMeta): Promise<void> {
    const files = await Promise.all(DBLOCK_CONTENT_EXTS.map(async (ext) => [ext, await this.read(lib, from, ext).catch(() => undefined)] as const));
    await this.save(lib, to, undefined, meta);
    for (const [ext, text] of files) if (text !== undefined) await this.save(lib, to, text, meta, ext);
    await this.remove(lib, from);
  }

  async remove(lib: string, name: string): Promise<void> {
    const d = this.blockDir(lib, name);
    if (d) await this.fs.delete(d);
    this.cache.delete(lib);
  }

  /** `.kicad_blocks` 資料夾名稱 → 庫暱稱。 */
  static nickFor(path: string): string {
    const base = path.replace(/\/+$/, '').split('/').pop() ?? '';
    return base.endsWith(DBLOCK_LIB_EXT) ? base.slice(0, -DBLOCK_LIB_EXT.length) : base;
  }

  /** New Library…：建立空的 `.kicad_blocks` 資料夾並登錄到全域或專案庫表；名稱已被使用時丟錯。 */
  async createLibrary(path: string, scope: DbScope): Promise<string> {
    const dir = path.endsWith(DBLOCK_LIB_EXT) ? path : `${path}${DBLOCK_LIB_EXT}`;
    const name = DesignBlockLibraries.nickFor(dir);
    if (!name) throw new Error('empty library name');
    if (this.info(name)) throw new Error(`Library '${name}' already exists.`);
    await this.fs.mkdir(dir);
    let uri = dir;
    const pd = this.o.projectDir?.replace(/\/+$/, '');
    let table: LibTable;
    let tablePath: string;
    if (scope === 'project') {
      if (!pd || !this.projectTablePath) throw new Error('no project');
      if (dir.startsWith(`${pd}/`)) uri = `\${KIPRJMOD}/${dir.slice(pd.length + 1)}`;
      table = this.projectTable ??= LibTable.create('dblock');
      tablePath = this.projectTablePath;
    } else {
      table = this.userTable ??= LibTable.create('dblock');
      tablePath = this.userTablePath;
    }
    table.add({ name, type: 'KiCad', uri, options: '', descr: '' } as Partial<LibEntry>);
    await this.fs.write(tablePath, table.serialize(), true);
    await this.load();
    return name;
  }
}
