// KiCad 10.0.8 的視窗標題（PARITY §2.1；D12A-33）。格式取自 KiCad 10.0.8 實際執行時的標題（scripts/kicad10-ui/titles.sh → kicad10/titles.tsv）：
//   專案管理器  complex_hierarchy — KiCad 10.0         （目錄不可寫：complex_hierarchy [Read Only] — KiCad 10.0）
//   原理圖      complex_hierarchy — Schematic Editor    （根圖紙：路徑與檔名相同，不加 [...]）
//               *ampli_ht [complex_hierarchy/ampli_ht_horizontal] — Schematic Editor
//   符號編輯器  [no symbol loaded] — Symbol Editor
//               *complex_hierarchy:7805 — Symbol Editor

export const TITLE_SEP = ' — ';

const stem = (file: string): string => {
  const name = file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf(':')) + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
};

/**
 * KiCad 的 `SCH_SHEET_PATH::PathHumanReadable( false, true )`：根圖紙檔名（不含副檔名）＋各層圖紙名稱，以 `/` 分隔、去掉結尾的 `/`。
 * `namePath` 是 sch-tools 的寫法（根＝`/`，子圖＝`/a/b/`）。
 */
export function sheetPathHumanReadable(rootFile: string, namePath: string): string {
  return `${stem(rootFile)}${namePath}`.replace(/\/+$/, '');
}

export interface SchematicTitle {
  /** 目前圖紙的檔案（路徑或檔名）。 */
  file: string;
  /** 根圖紙的檔案。 */
  rootFile: string;
  /** 目前圖紙的名稱路徑（sch-tools：根＝`/`）。 */
  namePath: string;
  /** 整份原理圖（任何一張圖紙）有未存的修改。 */
  modified: boolean;
  readOnly?: boolean;
  /** 目前圖紙還沒有寫成檔案（新建的子圖）。 */
  unsaved?: boolean;
}

export function schematicTitle(t: SchematicTitle): string {
  const name = stem(t.file);
  const path = sheetPathHumanReadable(t.rootFile, t.namePath);
  // KiCad 以不含 * 的檔名比較：根圖紙的路徑就是檔名，不重複顯示
  let s = (t.modified ? '*' : '') + name;
  if (path !== name) s += ` [${path}]`;
  if (t.readOnly) s += ' [Read Only]';
  if (t.unsaved) s += ' [Unsaved]';
  return `${s}${TITLE_SEP}Schematic Editor`;
}

export interface SymbolEditorTitle {
  /** 函式庫暱稱；沒有開啟符號時省略。 */
  lib?: string;
  symbol?: string;
  modified?: boolean;
  readOnlyLib?: boolean;
}

export function symbolEditorTitle(t: SymbolEditorTitle): string {
  if (!t.lib || !t.symbol) return `[no symbol loaded]${TITLE_SEP}Symbol Editor`;
  let s = `${t.modified ? '*' : ''}${t.lib}:${t.symbol}`;
  if (t.readOnlyLib) s += ' [Read Only Library]';
  return `${s}${TITLE_SEP}Symbol Editor`;
}

export interface ProjectManagerTitle {
  /** `.kicad_pro` 的路徑或名稱；沒有開啟專案時省略。 */
  project?: string;
  readOnly?: boolean;
}

export function projectManagerTitle(t: ProjectManagerTitle): string {
  const s = t.project ? `${stem(t.project)}${t.readOnly ? ' [Read Only]' : ''}` : '[no project loaded]';
  return `${s}${TITLE_SEP}KiCad 10.0`;
}

/** WebOS 路徑（`<volume>:/...`）是否位於唯讀的磁碟；`writable` 是可寫的 volume 名稱。 */
export function onReadOnlyVolume(path: string, writable: ReadonlySet<string>): boolean {
  const i = path.indexOf(':/');
  return i > 0 && !writable.has(path.slice(0, i));
}
