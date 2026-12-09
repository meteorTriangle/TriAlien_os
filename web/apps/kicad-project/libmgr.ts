// 專案管理器的 Preferences › Manage Symbol／Footprint／Design Block Libraries… 與 Configure Paths…。
// 庫表檔案格式與位置照 KiCad 10：全域表在 ~/.config/kicad/10.0/，專案表在專案資料夾；路徑變數存在 kicad_common.json 的 environment.vars。
import { LibTable, type LibEntry, type LibTableKind } from '@webos/eda-core';
import { KiDialog, TableGrid, fileDialog, kdLabel as label, openLibTables, type FileDialogFs } from '@webos/kicad-ui';

export interface MgrFs extends FileDialogFs {
  readText(path: string): Promise<string>;
  write(path: string, content: string, overwrite: boolean): Promise<unknown>;
}

const CONFIG_DIR = 'user:/.config/kicad/10.0';
export const COMMON_JSON = `${CONFIG_DIR}/kicad_common.json`;

/** KiCad 內建的路徑變數（唯讀目錄由部署時下載的官方函式庫提供）。 */
export const BUILTIN_PATH_VARS: Readonly<Record<string, string>> = {
  KICAD10_SYMBOL_DIR: 'kicad:/symbols',
  KICAD10_FOOTPRINT_DIR: 'kicad:/footprints',
  KICAD10_3DMODEL_DIR: 'kicad:/3dmodels',
  KICAD10_TEMPLATE_DIR: 'kicad:/template',
  KICAD10_DESIGN_BLOCK_DIR: 'kicad:/blocks',
};

interface Kind {
  kind: LibTableKind;
  file: string;
  title: string;
  ext: string;
  filter: string;
  formats: readonly string[];
  vars: readonly string[];
}

export const LIB_KINDS: Readonly<Record<'sym' | 'fp' | 'dblock', Kind>> = {
  sym: { kind: 'sym', file: 'sym-lib-table', title: 'Symbol Libraries', ext: '.kicad_sym', filter: 'KiCad symbol library files (*.kicad_sym)', formats: ['KiCad', 'Legacy', 'Table'], vars: ['KICAD10_SYMBOL_DIR'] },
  fp: { kind: 'fp', file: 'fp-lib-table', title: 'Footprint Libraries', ext: '.pretty', filter: 'KiCad footprint library folders (*.pretty)', formats: ['KiCad', 'Legacy', 'Table'], vars: ['KICAD10_FOOTPRINT_DIR', 'KICAD10_3DMODEL_DIR'] },
  dblock: { kind: 'dblock', file: 'design-block-lib-table', title: 'Design Block Libraries', ext: '.kicad_blocks', filter: 'KiCad design block library folders (*.kicad_blocks)', formats: ['KiCad', 'Table'], vars: ['KICAD10_3DMODEL_DIR', 'KICAD10_DESIGN_BLOCK_DIR'] },
};

async function mkdirs(fs: MgrFs, path: string): Promise<void> {
  const m = /^([a-z]+:\/)(.*)$/.exec(path);
  if (!m) return;
  let cur = m[1]!;
  for (const part of m[2]!.split('/').filter(Boolean)) {
    cur += (cur.endsWith('/') ? '' : '/') + part;
    await fs.mkdir(cur).catch(() => undefined);
  }
}

const read = async (fs: MgrFs, path: string): Promise<LibTable | null> => fs.readText(path).then((t) => LibTable.parse(t), () => null);

/** 開啟指定種類的庫表管理對話框並在 OK 時寫回。回傳是否有變更。 */
export async function manageLibTables(fs: MgrFs, which: 'sym' | 'fp' | 'dblock', projectDir: string | null, vars: Readonly<Record<string, string>>): Promise<boolean> {
  const k = LIB_KINDS[which];
  const userPath = `${CONFIG_DIR}/${k.file}`;
  const templatePath = `kicad:/template/${k.file}`;
  const globalTable = (await read(fs, userPath)) ?? (await read(fs, templatePath)) ?? LibTable.create(k.kind);
  const projectPath = projectDir ? `${projectDir.replace(/\/+$/, '')}/${k.file}` : null;
  const projectTable = projectPath ? ((await read(fs, projectPath)) ?? LibTable.create(k.kind)) : null;
  const tabs = [{ title: 'Global Libraries', entries: globalTable.entries(), reset: async (): Promise<readonly LibEntry[] | null> => (await read(fs, templatePath))?.entries() ?? [] }];
  if (projectTable) tabs.push({ title: 'Project Specific Libraries', entries: projectTable.entries(), reset: undefined as never });
  const res = await openLibTables({
    title: k.title,
    tabs,
    formats: k.formats,
    substitutions: [...k.vars.map((n): [string, string] => [n, vars[n] ?? '']), ...(projectDir ? [['KIPRJMOD', projectDir.replace(/\/+$/, '')] as [string, string]] : [])],
    pickLibrary: () => fileDialog({ title: 'Select Library', mode: 'open', fs, dir: projectDir ?? 'user:/', filters: [{ label: k.filter, patterns: [`*${k.ext}`] }, { label: 'All Files (*)', patterns: ['*'] }], places: [{ label: 'Home', path: 'user:/' }, { label: 'KiCad', path: 'kicad:/' }] }),
  });
  if (!res) return false;
  globalTable.setEntries(res[0]!);
  if (res[0]!.length || (await read(fs, userPath))) {
    await mkdirs(fs, CONFIG_DIR);
    await fs.write(userPath, globalTable.serialize(), true);
  }
  if (projectTable && projectPath) {
    projectTable.setEntries(res[1]!);
    if (res[1]!.length || (await read(fs, projectPath))) await fs.write(projectPath, projectTable.serialize(), true);
  }
  return true;
}

/** kicad_common.json 的 environment.vars（使用者自訂路徑變數）。 */
export async function readUserPathVars(fs: MgrFs): Promise<Record<string, string>> {
  try {
    const j = JSON.parse(await fs.readText(COMMON_JSON)) as { environment?: { vars?: Record<string, string> | null } };
    return { ...(j.environment?.vars ?? {}) };
  } catch {
    return {};
  }
}

/** Preferences › Configure Paths…：Name／Path 兩欄；內建變數（KICAD10_*）可覆寫、自訂變數可增刪。OK 時寫回 kicad_common.json。 */
export async function configurePaths(fs: MgrFs): Promise<boolean> {
  const user = await readUserPathVars(fs);
  const rows: string[][] = Object.entries(BUILTIN_PATH_VARS).map(([n, v]) => [n, user[n] ?? v]);
  for (const [n, v] of Object.entries(user)) if (!(n in BUILTIN_PATH_VARS)) rows.push([n, v]);
  const d = new KiDialog({
    title: 'Configure Paths',
    className: 'kd-libtable',
    onOk: () => {
      const names = grid.rows.map((r) => (r[0] ?? '').trim());
      const bad = names.find((n, i) => n === '' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) || names.indexOf(n) !== i);
      if (bad !== undefined) {
        err.textContent = bad === '' ? 'A path variable has no name.' : `Invalid or duplicate variable name "${bad}".`;
        err.hidden = false;
        return false;
      }
      return true;
    },
  });
  const grid = new TableGrid(d, [
    { title: 'Name', width: '220px', kind: 'text' },
    { title: 'Path', width: '1fr', kind: 'text' },
  ], rows, { buttons: ['add', 'delete'], newRow: () => ['', ''] });
  const err = document.createElement('div');
  err.className = 'kd-lt-error';
  err.hidden = true;
  d.body.append(grid.el, err, label('Environment variables prefixed with KICAD10_ default to the bundled library locations.'));
  if (!(await d.show())) return false;
  const vars: Record<string, string> = {};
  for (const [n, v] of grid.rows) if (n !== undefined && (!(n in BUILTIN_PATH_VARS) || v !== BUILTIN_PATH_VARS[n])) vars[n.trim()] = v ?? '';
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(await fs.readText(COMMON_JSON)) as Record<string, unknown>;
  } catch {
    // 沒有就新建
  }
  json.environment = { ...(json.environment as object | undefined), vars: Object.keys(vars).length ? vars : null };
  await mkdirs(fs, CONFIG_DIR);
  await fs.write(COMMON_JSON, `${JSON.stringify(json, null, 2)}\n`, true);
  return true;
}
