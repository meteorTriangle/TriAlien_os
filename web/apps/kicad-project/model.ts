// KiCad 專案管理員的純邏輯：專案檔案分類、樹狀清單、啟動哪個編輯器、最近開啟的專案（不依賴 DOM）。
import type { FileInfo } from '../../src/api';
import { baseName, joinPath, parentOf } from '../../src/lib/paths';

export type FileKind = 'pro' | 'sch' | 'pcb' | 'sym' | 'fplib' | 'mod' | 'libtable' | 'wks' | 'jobset' | 'dir' | 'other';

const BY_EXT: Record<string, FileKind> = {
  '.kicad_pro': 'pro',
  '.kicad_sch': 'sch',
  '.kicad_pcb': 'pcb',
  '.kicad_sym': 'sym',
  '.kicad_mod': 'mod',
  '.kicad_wks': 'wks',
  '.kicad_jobset': 'jobset',
};

export const KIND_ICON: Record<FileKind, string> = {
  pro: '📦',
  sch: '📄',
  pcb: '🟩',
  sym: '🔣',
  fplib: '👣',
  mod: '👣',
  libtable: '📚',
  wks: '📐',
  jobset: '🗂️',
  dir: '📁',
  other: '·',
};

function splitName(name: string): { stem: string; ext: string } {
  const i = name.lastIndexOf('.');
  return i <= 0 ? { stem: name, ext: '' } : { stem: name.slice(0, i), ext: name.slice(i).toLowerCase() };
}

export const stemOf = (path: string): string => splitName(baseName(path)).stem;

export function classify(name: string, isDir: boolean): FileKind {
  if (isDir) return name.toLowerCase().endsWith('.pretty') ? 'fplib' : 'dir';
  if (name === 'sym-lib-table' || name === 'fp-lib-table') return 'libtable';
  return BY_EXT[splitName(name).ext] ?? 'other';
}

/** 一個 KiCad 專案：資料夾與主檔名相同的 .kicad_pro／.kicad_sch／.kicad_pcb。 */
export interface KiProject {
  dir: string;
  name: string;
  pro?: string;
  sch?: string;
  pcb?: string;
}

/** 由任一專案檔（.kicad_pro／.kicad_sch／.kicad_pcb）的路徑與同資料夾的檔案清單找出專案。 */
export function resolveProject(path: string, siblings: FileInfo[]): KiProject {
  const dir = parentOf(path);
  const name = stemOf(path);
  const p: KiProject = { dir, name };
  for (const f of siblings) {
    if (f.is_dir) continue;
    const { stem, ext } = splitName(f.name);
    if (stem !== name) continue;
    if (ext === '.kicad_pro') p.pro = joinPath(dir, f.name);
    else if (ext === '.kicad_sch') p.sch = joinPath(dir, f.name);
    else if (ext === '.kicad_pcb') p.pcb = joinPath(dir, f.name);
  }
  const k = classify(baseName(path), false);
  if (k === 'pro') p.pro ??= path;
  if (k === 'sch') p.sch ??= path;
  if (k === 'pcb') p.pcb ??= path;
  return p;
}

export interface TreeItem {
  path: string;
  name: string;
  kind: FileKind;
  depth: number;
  isDir: boolean;
  /** 原理圖階層：子圖紙的顯示名稱（例如「/RP2040/」）。 */
  note?: string;
}

/**
 * 專案樹（KiCad 專案管理員左側）：專案檔在最上層，其下依序是原理圖（根圖與階層中的子圖，依階層順序）、
 * 電路板、其餘 KiCad 檔案、資料夾、其他檔案。`hierarchy` 是根圖展開後的檔案順序（含根圖）。
 */
export function projectTree(project: KiProject, files: FileInfo[], hierarchy: string[] = []): TreeItem[] {
  const out: TreeItem[] = [];
  const rootName = project.pro ? baseName(project.pro) : `${project.name}.kicad_pro`;
  out.push({ path: project.pro ?? joinPath(project.dir, rootName), name: rootName, kind: 'pro', depth: 0, isDir: false });
  const seen = new Set<string>(project.pro ? [project.pro] : []);
  const add = (f: FileInfo, depth = 1): void => {
    if (seen.has(f.path)) return;
    seen.add(f.path);
    out.push({ path: f.path, name: f.name, kind: classify(f.name, f.is_dir), depth, isDir: f.is_dir });
  };
  const byPath = new Map(files.map((f) => [f.path, f] as const));
  const schOrder = hierarchy.length > 0 ? hierarchy : project.sch ? [project.sch] : [];
  for (const s of schOrder) {
    const f = byPath.get(s) ?? { name: baseName(s), path: s, size: 0, mod_time: '', is_dir: false };
    add(f, s === project.sch ? 1 : 2);
  }
  if (project.pcb) add(byPath.get(project.pcb) ?? { name: baseName(project.pcb), path: project.pcb, size: 0, mod_time: '', is_dir: false });
  const rank = (f: FileInfo): number => {
    const k = classify(f.name, f.is_dir);
    return k === 'sch' ? 0 : k === 'pcb' ? 1 : k === 'sym' || k === 'fplib' || k === 'libtable' ? 2 : k === 'other' ? 5 : k === 'dir' ? 4 : 3;
  };
  const rest = files.filter((f) => !seen.has(f.path) && !f.name.startsWith('.') && !isBackup(f.name));
  rest.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  for (const f of rest) add(f);
  return out;
}

/** KiCad 的自動備份與鎖定檔（不列在專案樹）。 */
export function isBackup(name: string): boolean {
  return name.endsWith('-backups') || name.endsWith('.lck') || name.startsWith('~') || name.startsWith('_autosave-') || name === 'fp-info-cache' || name.endsWith('.kicad_prl');
}

/** 開啟檔案用的 App：KiCad 的檔案交給對應的編輯器，其他交給系統預設。 */
export function openerFor(kind: FileKind): string | undefined {
  switch (kind) {
    case 'sch':
      return 'schematic';
    case 'sym':
      return 'symbol-editor';
    case 'pcb':
      return 'pcb-editor';
    case 'mod':
      return 'footprint-editor';
    default:
      return undefined;
  }
}

export interface Tool {
  id: string;
  label: string;
  icon: string;
  /** 啟動的 App 與檔案；沒有時為停用。 */
  appId?: string;
  path?: string;
  /** 停用或特殊說明。 */
  note?: string;
}

/** 專案管理員右側的工具（KiCad 10 的順序）。 */
export function projectTools(project: KiProject, files: FileInfo[]): Tool[] {
  const sym = files.find((f) => !f.is_dir && classify(f.name, false) === 'sym');
  return [
    project.sch ? { id: 'sch', label: '原理圖編輯器', icon: '📄', appId: 'schematic', path: project.sch } : { id: 'sch', label: '原理圖編輯器', icon: '📄', note: '專案沒有原理圖' },
    { id: 'sym', label: '符號編輯器', icon: '🔣', appId: 'symbol-editor', path: sym?.path },
    project.pcb
      ? { id: 'pcb', label: 'PCB 編輯器', icon: '🟩', appId: 'pcb-editor', path: project.pcb }
      : { id: 'pcb', label: 'PCB 編輯器', icon: '🟩', appId: 'pcb-editor' },
    { id: 'fp', label: '封裝編輯器', icon: '👣', appId: 'footprint-editor' },
    { id: 'gerber', label: 'Gerber 檢視器', icon: '🧾', note: '尚未提供' },
  ];
}

/** File history size 的預設值（Preferences › Common，KiCad 10.0.8 預設 9）。 */
export const RECENT_MAX = 9;

/** 最近開啟的專案：放到最前面、去除重複、最多 `max` 筆。 */
export function pushRecent(list: readonly string[], path: string, max = RECENT_MAX): string[] {
  return [path, ...list.filter((p) => p !== path)].slice(0, max);
}

/** 讀回的最近清單（不可信）：只留字串路徑。 */
export function parseRecent(raw: string | null, max = RECENT_MAX): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.endsWith('.kicad_pro')).slice(0, max) : [];
  } catch {
    return [];
  }
}
