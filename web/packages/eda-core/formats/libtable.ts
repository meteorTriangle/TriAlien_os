import { parse } from '../sexpr/parse';
import { serializeInline } from '../sexpr/serialize';
import { ParseError, SList, atomBool, list, type Node } from '../sexpr/types';
import { FORMAT } from '../model/base';

export type LibTableKind = 'sym' | 'fp' | 'dblock';

export interface LibEntry {
  name: string;
  /** `KiCad`（目錄／.kicad_sym）、`Legacy` 等。 */
  type: string;
  /** 可含 `${KIPRJMOD}`、`${KICAD10_SYMBOL_DIR}` 等變數。 */
  uri: string;
  options: string;
  descr: string;
  disabled: boolean;
  hidden: boolean;
}

export interface LibTableStyle {
  indent: string;
  /** `(lib (name "a")(type "KiCad")…)` 子清單間的分隔：KiCad 自己寫 `''`，安裝腳本產生的模板用 `' '`。 */
  sep: string;
  noEol: boolean;
}

const TAGS = { sym: 'sym_lib_table', fp: 'fp_lib_table', dblock: 'design_block_lib_table' } as const;

/** `sym-lib-table`／`fp-lib-table`。樹為唯一資料來源，未知欄位原樣保留。 */
export class LibTable {
  constructor(
    readonly kind: LibTableKind,
    readonly root: SList,
    public style: LibTableStyle = { indent: '  ', sep: '', noEol: false },
  ) {}

  static create(kind: LibTableKind, entries: Partial<LibEntry>[] = []): LibTable {
    const t = new LibTable(kind, list(TAGS[kind], list('version', FORMAT.libTable.version)));
    for (const e of entries) t.add(e);
    return t;
  }

  static parse(text: string): LibTable {
    const root = parse(text);
    const kind = (Object.entries(TAGS).find(([, h]) => h === root.head)?.[0] ?? '') as LibTableKind | '';
    if (kind === '') throw new ParseError(`not a library table (head "${root.head}")`, 1, 1, 0);
    const lines = text.split('\n');
    const lib = lines.find((l) => l.includes('(lib '));
    const indent = lib ? /^[ \t]*/.exec(lib)![0] : '  ';
    const style: LibTableStyle = { indent: indent === '' ? '  ' : indent, sep: lib?.includes(') (') ? ' ' : '', noEol: !text.endsWith('\n') };
    return new LibTable(kind, root, style);
  }

  get version(): number {
    return this.root.num('version', 0);
  }

  nodes(): SList[] {
    return this.root.children('lib');
  }

  private static read(n: SList): LibEntry {
    return {
      name: n.text('name') ?? '',
      type: n.text('type') ?? 'KiCad',
      uri: n.text('uri') ?? '',
      options: n.text('options') ?? '',
      descr: n.text('descr') ?? '',
      disabled: n.has('disabled') && (n.child('disabled')?.length === 1 || atomBool(n.child('disabled')?.arg(0)) !== false),
      hidden: n.has('hidden') && (n.child('hidden')?.length === 1 || atomBool(n.child('hidden')?.arg(0)) !== false),
    };
  }

  entries(): LibEntry[] {
    return this.nodes().map(LibTable.read);
  }

  find(name: string): LibEntry | undefined {
    const n = this.nodes().find((x) => x.text('name') === name);
    return n ? LibTable.read(n) : undefined;
  }

  /** 新增項目（同名則丟錯）。回傳新節點。 */
  add(e: Partial<LibEntry> & { name?: string }): SList {
    const name = e.name ?? '';
    if (name === '') throw new Error('library name is required');
    if (this.nodes().some((x) => x.text('name') === name)) throw new Error(`library "${name}" already exists`);
    const n = list('lib', list('name', name), list('type', e.type ?? 'KiCad'), list('uri', e.uri ?? ''), list('options', e.options ?? ''), list('descr', e.descr ?? ''));
    if (e.disabled) n.push(list('disabled'));
    if (e.hidden) n.push(list('hidden'));
    this.root.push(n);
    return n;
  }

  /** 更新既有項目欄位（保留其他欄位與順序）。 */
  update(name: string, patch: Partial<LibEntry>): boolean {
    const n = this.nodes().find((x) => x.text('name') === name);
    if (!n) return false;
    for (const k of ['name', 'type', 'uri', 'options', 'descr'] as const) {
      const v = patch[k];
      if (v !== undefined) n.set(k, [v], k === 'name' ? [] : ['name', 'type', 'uri', 'options'].slice(0, ['name', 'type', 'uri', 'options', 'descr'].indexOf(k)));
    }
    for (const k of ['disabled', 'hidden'] as const) {
      const v = patch[k];
      if (v === undefined) continue;
      if (v && !n.child(k)) n.push(list(k));
      if (!v) n.removeChild(k);
    }
    return true;
  }

  /**
   * 以 `entries` 取代全部項目（含順序）。同名的項目沿用原節點（未知欄位保留）並更新欄位；沒有的新增；不在清單的移除。
   * 暱稱重複或空白時丟錯，表不變。
   */
  setEntries(entries: readonly LibEntry[]): void {
    const seen = new Set<string>();
    for (const e of entries) {
      if (e.name === '') throw new Error('library name is required');
      if (seen.has(e.name)) throw new Error(`library "${e.name}" already exists`);
      seen.add(e.name);
    }
    const old = new Map(this.nodes().map((n) => [n.text('name') ?? '', n]));
    const keep = this.root.items.filter((x) => !(x instanceof SList && x.head === 'lib'));
    this.root.items.splice(0, this.root.items.length, ...keep);
    for (const e of entries) {
      const n = old.get(e.name);
      if (n) {
        this.root.push(n);
        this.update(e.name, e);
      } else this.add(e);
    }
  }

  remove(name: string): boolean {
    const n = this.nodes().find((x) => x.text('name') === name);
    return n ? this.root.remove(n) : false;
  }

  serialize(): string {
    const { indent, sep } = this.style;
    let out = '(' + this.root.head;
    for (const it of this.root.items.slice(1)) {
      out += '\n' + indent;
      out += it instanceof SList && it.head === 'lib' ? '(lib ' + it.items.slice(1).map((c: Node) => serializeInline(c)).join(sep || '') + ')' : serializeInline(it);
    }
    out += '\n)';
    return this.style.noEol ? out : out + '\n';
  }
}

export const parseLibTable = (text: string): LibTable => LibTable.parse(text);

/** 展開庫表 URI 裡的 `${VAR}`；找不到的變數保留原樣。 */
export function expandLibUri(uri: string, vars: Readonly<Record<string, string>>): string {
  return uri.replace(/\$\{([A-Za-z0-9_]+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k]! : m));
}

/** kicad-libs 在部署時把官方函式庫下載到唯讀的 kicad volume，配置與 KiCad 的 /usr/share/kicad 相同。 */
export const KICAD_PATH_VARS: Readonly<Record<string, string>> = {
  KICAD10_SYMBOL_DIR: 'kicad:/symbols',
  KICAD10_FOOTPRINT_DIR: 'kicad:/footprints',
  KICAD10_3DMODEL_DIR: 'kicad:/3dmodels',
  KICAD10_TEMPLATE_DIR: 'kicad:/template',
  KICAD10_DESIGN_BLOCK_DIR: 'kicad:/blocks',
};

/**
 * 庫表的 URI → VFS 路徑：`${KIPRJMOD}` 是專案目錄、`${KICAD10_*}` 是官方庫，並處理 `.`／`..`。
 * 其他變數、本機絕對路徑或超出磁碟根目錄時回傳 undefined。
 */
export function libUriToPath(uri: string, projectDir: string): string | undefined {
  const vars: Record<string, string> = { ...KICAD_PATH_VARS, KIPRJMOD: projectDir.replace(/\/+$/, '') };
  const expanded = uri.replace(/\$\{([A-Za-z0-9_]+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k]! : m));
  const m = /^([a-z][a-z0-9_-]*):(\/.*)$/.exec(expanded);
  if (!m || expanded.includes('${')) return undefined;
  const segs: string[] = [];
  for (const seg of m[2]!.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (segs.length === 0) return undefined;
      segs.pop();
    } else segs.push(seg);
  }
  return `${m[1]}:/${segs.join('/')}`;
}

// ───────────── 符號庫表與索引（原理圖與符號編輯器共用） ─────────────

/** 全域庫表（KiCad 第一次執行時從 template 複製的那份；目前所有使用者共用、唯讀）。 */
export const GLOBAL_SYM_LIB_TABLE = 'kicad:/template/sym-lib-table';
/** 使用者自己的全域庫表（對應 KiCad 的 ~/.config/kicad/10.0/sym-lib-table）；存在時取代官方範本。 */
export const USER_SYM_LIB_TABLE = 'user:/.config/kicad/10.0/sym-lib-table';
/** kicad-libs 產生的符號索引（不必下載整個庫就能列出與搜尋）。 */
export const SYMBOL_INDEX_PATH = 'kicad:/.webos/symbols-index.json';

/** 符號索引中的一個庫：`n` 名稱、`d` 說明、`k` 關鍵字、`u` 單元數、`p` 電源符號、`e` 衍生來源（format 2）。 */
export interface SymbolIndexLib {
  name: string;
  symbols: { n: string; d?: string; k?: string; u?: number; p?: boolean; e?: string }[];
}

/** 解析 symbols-index.json（format 1、2；2 多了衍生來源 `e`）；格式不對回傳空陣列。 */
export function parseSymbolIndex(text: string): SymbolIndexLib[] {
  const j = JSON.parse(text) as { format?: unknown; libraries?: unknown };
  if ((j.format !== 1 && j.format !== 2) || !Array.isArray(j.libraries)) return [];
  const out: SymbolIndexLib[] = [];
  for (const l of j.libraries as { name?: unknown; symbols?: unknown }[]) {
    if (typeof l?.name !== 'string' || !Array.isArray(l.symbols)) continue;
    out.push({ name: l.name, symbols: (l.symbols as SymbolIndexLib['symbols']).filter((x) => typeof x?.n === 'string') });
  }
  return out;
}
