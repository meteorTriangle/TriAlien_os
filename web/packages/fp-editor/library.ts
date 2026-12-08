// 封裝庫（`.pretty` 資料夾）與 `fp-lib-table`（D14-8，14-C）：列出、讀、寫、刪除、複製、改名封裝；庫表讀寫。
// 檔案系統用最小的介面（`FpLibFs`），WebOS 的 `webos.fs` 剛好符合；測試用記憶體實作。
import { FORMAT, FootprintDoc, LibTable, SList, fpProperty, insertAfter, list, newUuid, setHeader, sym, type LibEntry } from '@webos/eda-core';
import { sortPadChildren } from './padprops';
import { footprintSaveText } from './saveorder';

/** 封裝頂層設定的順序（KiCad 10 的 PCB_IO_KICAD_SEXPR::format(FOOTPRINT)）。 */
export const FP_TOP_ORDER = ['version', 'generator', 'generator_version', 'layer', 'uuid', 'at', 'descr', 'tags', 'property', 'component_classes', 'path', 'sheetname', 'sheetfile', 'solder_mask_margin', 'solder_paste_margin', 'solder_paste_margin_ratio', 'clearance', 'zone_connect', 'attr', 'private_layers', 'net_tie_pad_groups', 'duplicate_pad_numbers_are_jumpers', 'jumper_pad_groups'] as const;

export const FP_EXT = '.kicad_mod';
export const PRETTY_EXT = '.pretty';

export interface FpDirEntry {
  name: string;
  is_dir: boolean;
}

export interface FpLibFs {
  list(dir: string): Promise<FpDirEntry[]>;
  readText(path: string): Promise<string>;
  write(path: string, data: string, overwrite: boolean): Promise<unknown>;
  mkdir(path: string): Promise<unknown>;
  delete(path: string): Promise<unknown>;
}

export const joinPath = (dir: string, name: string): string => `${dir.replace(/\/+$/, '')}/${name}`;

/** `.pretty` 資料夾路徑 → 庫暱稱（去掉 `.pretty`）。 */
export function libraryNameFromPretty(path: string): string {
  const base = path.replace(/\/+$/, '').slice(path.replace(/\/+$/, '').lastIndexOf('/') + 1);
  return base.replace(/\.pretty$/i, '');
}

/**
 * 封裝名稱 → 檔名。KiCad 10.0.8 錄製：名稱 `abc*d?` 存成 `abc_d_.kicad_mod`（檔名不能有的字元換成 `_`，
 * 封裝內的名稱與標題仍是 `abc*d?`；樹裡列的是檔名）。
 */
export const footprintFile = (name: string): string => `${name.replace(/[\\/:"<>|*?]/g, '_')}${FP_EXT}`;

/** 一個封裝庫：資料夾裡每個 `.kicad_mod` 一個封裝，檔名（去掉副檔名）就是封裝名稱。 */
export class FpLibrary {
  constructor(
    readonly nick: string,
    readonly path: string,
    readonly fs: FpLibFs,
    /** 官方庫（`kicad:/…`）是唯讀的。 */
    readonly writable = true,
  ) {}

  /** 封裝名稱，依名稱排序（不分大小寫、數字依數值，和 KiCad 的樹相同）。 */
  async names(): Promise<string[]> {
    const ents = await this.fs.list(this.path);
    return ents
      .filter((e) => !e.is_dir && e.name.endsWith(FP_EXT))
      .map((e) => e.name.slice(0, -FP_EXT.length))
      .sort(nameCompare);
  }

  async has(name: string): Promise<boolean> {
    return (await this.names()).includes(name);
  }

  async readText(name: string): Promise<string> {
    return this.fs.readText(joinPath(this.path, footprintFile(name)));
  }

  async read(name: string): Promise<FootprintDoc> {
    return FootprintDoc.parse(await this.readText(name));
  }

  private requireWritable(): void {
    if (!this.writable) throw new Error(`library "${this.nick}" is read-only`);
  }

  /** 寫入封裝（檔名取封裝名稱）。`overwrite` 為 false 且已存在時丟錯。 */
  async write(doc: FootprintDoc, overwrite = true): Promise<void> {
    this.requireWritable();
    await this.fs.write(joinPath(this.path, footprintFile(doc.name)), footprintSaveText(doc), overwrite);
  }

  async delete(name: string): Promise<void> {
    this.requireWritable();
    await this.fs.delete(joinPath(this.path, footprintFile(name)));
  }
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
/** KiCad 的 StrNumCmp：不分大小寫、數字依數值；相同時用位元組順序決定。 */
export const nameCompare = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

// ───────────── 庫表 ─────────────

/** 讀 `fp-lib-table`；不是封裝庫表丟錯。 */
export function readFpLibTable(text: string): LibTable {
  const t = LibTable.parse(text);
  if (t.kind !== 'fp') throw new Error('not an fp-lib-table');
  return t;
}

export const newFpLibTable = (entries: Partial<LibEntry>[] = []): LibTable => LibTable.create('fp', entries);

/** 加入（或更新 URI 的）庫表項目，回傳是否為新增。 */
export function registerFpLibrary(table: LibTable, name: string, uri: string, descr = ''): boolean {
  if (table.find(name)) {
    table.update(name, { uri, descr });
    return false;
  }
  table.add({ name, uri, descr, type: 'KiCad' });
  return true;
}

// ───────────── 官方庫索引 ─────────────

/** 部署時產生的封裝索引（`internal/kicadlib`）：不用讀 1.5 萬個檔案就能列出與搜尋官方封裝。 */
export const FOOTPRINT_INDEX_PATH = 'kicad:/.webos/footprints-index.json';

export interface FpIndexEntry {
  name: string;
  /** 說明（`descr`）。 */
  desc: string;
  /** 標籤（`tags`）。 */
  tags: string;
}

export interface FpIndexLibrary {
  name: string;
  footprints: FpIndexEntry[];
}

/** 解析 `footprints-index.json`（format 1）；格式不對回傳空陣列。 */
export function parseFootprintIndex(text: string): FpIndexLibrary[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const o = raw as { format?: unknown; libraries?: unknown };
  if (o?.format !== 1 || !Array.isArray(o.libraries)) return [];
  const out: FpIndexLibrary[] = [];
  for (const l of o.libraries as Array<{ name?: unknown; footprints?: unknown }>) {
    if (typeof l?.name !== 'string' || !Array.isArray(l.footprints)) continue;
    out.push({
      name: l.name,
      footprints: (l.footprints as Array<{ n?: unknown; d?: unknown; k?: unknown }>)
        .filter((f) => typeof f?.n === 'string')
        .map((f) => ({ name: f.n as string, desc: typeof f.d === 'string' ? f.d : '', tags: typeof f.k === 'string' ? f.k : '' })),
    });
  }
  return out;
}

// ───────────── 載入與儲存時的正規化 ─────────────

/** 帶 `(uuid)` 的節點種類，與 KiCad 10.0.8 重新儲存官方封裝時補上的位置（逐項取自錄製檔 `fixtures/footprint-resaved.kicad_mod`）。 */
const UUID_AFTER: Readonly<Record<string, readonly string[]>> = {
  property: ['at', 'unlocked', 'layer', 'hide'],
  fp_line: ['layer'],
  fp_rect: ['layer'],
  fp_circle: ['layer'],
  fp_arc: ['layer'],
  fp_poly: ['layer'],
  fp_curve: ['layer'],
  fp_text: ['layer'],
};

/**
 * KiCad 載入舊檔時替沒有 uuid 的物件配新的 uuid、補上必備的 Datasheet 與 Description 欄位（緊接在 Value 之後，
 * 隱藏、字高 1.27），之後存檔就寫出來。官方庫的檔案是 kicad-footprint-generator 產生的，沒有這些。回傳是否有變動。
 */
export function normalizeLoaded(doc: FootprintDoc, uuid: () => string = newUuid): boolean {
  const root = doc.root;
  let changed = false;
  const need = (n: SList, after: readonly string[]): void => {
    if (n.child('uuid')) return;
    insertAfter(n, list('uuid', uuid()), [...after]);
    changed = true;
  };
  // 必備欄位：Reference、Value、Datasheet、Description（缺的從 Value 之後補，順序同 KiCad）
  const have = new Set(root.children('property').map((p) => p.argText(0)));
  const mandatory = ['Datasheet', 'Description'].filter((k) => !have.has(k));
  if (mandatory.length > 0) {
    const props = root.children('property');
    const idx = root.items.indexOf(props.find((p) => p.argText(0) === 'Value') ?? props[props.length - 1] ?? root.items[1]!);
    const nodes = mandatory.map((k) => {
      const n = fpProperty(k, '', { x: 0, y: 0 }, 'F.Fab', { hide: true, uuid: false });
      // 預設字型沒有厚度：`(effects (font (size 1.27 1.27)))`
      const font = n.child('effects')?.child('font');
      if (font) {
        font.set('size', [1.27, 1.27], []);
        const th = font.child('thickness');
        if (th) font.items.splice(font.items.indexOf(th), 1);
      }
      return n;
    });
    root.items.splice(idx + 1, 0, ...nodes);
    changed = true;
  }
  // KiCad 10 存檔一定寫 (duplicate_pad_numbers_are_jumpers no)，PTH 焊盤一定寫 (remove_unused_layers …)（rec-fpshape.sh 實測）
  if (!root.child('duplicate_pad_numbers_are_jumpers')) {
    const k = FP_TOP_ORDER.indexOf('duplicate_pad_numbers_are_jumpers');
    root.set('duplicate_pad_numbers_are_jumpers', [sym('no')], [...FP_TOP_ORDER.slice(0, k)]);
    changed = true;
  }
  for (const n of root.items) {
    if (!(n instanceof SList)) continue;
    if (n.head === 'pad' && n.argText(1) === 'thru_hole' && !n.child('remove_unused_layers')) {
      n.push(list('remove_unused_layers', sym('no')));
      sortPadChildren(n);
      changed = true;
    }
    if (n.head === 'pad') need(n, []); // 焊盤的 uuid 在最後
    else if (UUID_AFTER[n.head]) need(n, UUID_AFTER[n.head]!);
  }
  return changed;
}

/** 存檔時寫上 KiCad 10.0.8 的標頭（版本、產生器 `pcbnew`、`generator_version`）。 */
export function stampHeader(doc: FootprintDoc): void {
  setHeader(doc.root, FORMAT.mod.version, FORMAT.mod.generator, FORMAT.generatorVersion);
}
