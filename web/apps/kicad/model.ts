// KiCad 檢視器的純邏輯：專案檔案探索、匯出種類、任務結果解析（不依賴 DOM，可單元測試）。
import type { FileInfo, JobInfo } from '../../src/api';
import { baseName, fileUrl, joinPath, parentOf } from '../../src/lib/paths';
import { SchematicDoc } from '@webos/eda-core';

export type DocType = 'sch' | 'pcb' | 'pro';

export type ExportKind = 'gerber' | 'pdf' | 'svg' | 'bom' | 'netlist' | 'drc' | 'erc' | 'all';

/** 與 eda-service 的匯出種類一致（internal/eda/export.go）。 */
export const KIND_LABELS: Record<DocType, { kind: ExportKind; label: string }[]> = {
  sch: [
    { kind: 'all', label: '全部' },
    { kind: 'pdf', label: 'PDF' },
    { kind: 'svg', label: 'SVG' },
    { kind: 'bom', label: 'BOM（CSV）' },
    { kind: 'netlist', label: '網表' },
    { kind: 'erc', label: 'ERC 檢查' },
  ],
  pcb: [
    { kind: 'all', label: '全部' },
    { kind: 'gerber', label: 'Gerber＋鑽孔（zip）' },
    { kind: 'pdf', label: 'PDF' },
    { kind: 'svg', label: 'SVG' },
    { kind: 'drc', label: 'DRC 檢查' },
  ],
  pro: [],
};

const EXT: Record<string, DocType> = { '.kicad_sch': 'sch', '.kicad_pcb': 'pcb', '.kicad_pro': 'pro' };

function splitName(name: string): { stem: string; ext: string } {
  const i = name.lastIndexOf('.');
  return i <= 0 ? { stem: name, ext: '' } : { stem: name.slice(0, i), ext: name.slice(i).toLowerCase() };
}

export function docType(path: string): DocType | null {
  return EXT[splitName(baseName(path)).ext] ?? null;
}

/** 同一個專案（同資料夾、同主檔名）的 KiCad 檔案。 */
export interface Project {
  dir: string;
  stem: string;
  sch?: string;
  pcb?: string;
  pro?: string;
  schematics?: string[];
  missingSheets?: string[];
}

/** 依資料夾內容找出與 path 同名的原理圖／電路板／專案檔。 */
export function findProject(path: string, siblings: FileInfo[]): Project {
  const dir = parentOf(path);
  const { stem } = splitName(baseName(path));
  const p: Project = { dir, stem };
  for (const f of siblings) {
    if (f.is_dir) continue;
    const { stem: s, ext } = splitName(f.name);
    const t = EXT[ext];
    if (t && s === stem) p[t] = joinPath(dir, f.name);
  }
  // 開啟的檔案本身一定算數（目錄列表可能比開啟的瞬間舊）。
  const t = docType(path);
  if (t) p[t] ??= path;
  return p;
}

/** 要交給 KiCanvas 載入的檔案（檔名，相對於專案資料夾）：開啟專案檔時載入整個專案。 */
export function viewSources(path: string, project: Project): string[] {
  const t = docType(path);
  const names = t === 'pro' ? [project.pro, ...(project.schematics ?? (project.sch ? [project.sch] : [])), project.pcb] : t === 'sch' ? project.schematics ?? [path] : [path];
  const dirPrefix = `${project.dir}/`;
  return names
    .filter((n): n is string => !!n)
    .map((n) => (n.startsWith(dirPrefix) ? n.slice(dirPrefix.length) : baseName(n)))
    .filter((n, i, all) => all.indexOf(n) === i);
}

function relativeSheetPath(dir: string, sheetFile: string): string | null {
  const segments = sheetFile.split('/');
  if (segments.some((s) => s === '' && sheetFile !== s) || segments.some((s) => s === '..' || s === '.' || s.includes('\\'))) return null;
  if (sheetFile.startsWith('/') || !sheetFile.toLowerCase().endsWith('.kicad_sch')) return null;
  return joinPath(dir, sheetFile);
}

export interface HierarchyDiscovery {
  schematics: string[];
  missing: string[];
}

/**
 * 從根圖遞迴載入 Sheetfile 指定的原理圖。每個檔案只讀取一次，並保留
 * KiCad 文件中的順序，讓 KiCanvas 可以建立真正的階層頁面。
 */
export async function discoverHierarchy(rootPath: string, readText: (path: string) => Promise<string>): Promise<HierarchyDiscovery> {
  const dir = parentOf(rootPath);
  const schematics: string[] = [];
  const missing: string[] = [];
  const visited = new Set<string>();
  const queue = [rootPath];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (visited.has(file)) continue;
    visited.add(file);
    let text: string;
    try {
      text = await readText(file);
    } catch {
      missing.push(file);
      continue;
    }
    let doc: SchematicDoc;
    try {
      doc = SchematicDoc.parse(text);
    } catch (error) {
      throw new Error(`無法解析 ${baseName(file)}：${error instanceof Error ? error.message : String(error)}`);
    }
    schematics.push(file);
    for (const sheet of doc.sheets()) {
      const child = relativeSheetPath(dir, sheet.file);
      if (!child) {
        missing.push(`${file} → ${sheet.file || '(空白 Sheetfile)'}`);
        continue;
      }
      if (!visited.has(child)) queue.push(child);
    }
  }
  return { schematics, missing: [...new Set(missing)] };
}

/** 可以匯出的檔案（原理圖與電路板）。 */
export function exportTargets(project: Project): { path: string; type: 'sch' | 'pcb' }[] {
  const out: { path: string; type: 'sch' | 'pcb' }[] = [];
  if (project.sch) out.push({ path: project.sch, type: 'sch' });
  if (project.pcb) out.push({ path: project.pcb, type: 'pcb' });
  return out;
}

/** 預設的輸出資料夾（與 eda-service 的預設相同：<輸入所在目錄>/<檔名>-export）。 */
export function defaultOutputDir(path: string): string {
  const name = baseName(path);
  return joinPath(parentOf(path), `${splitName(name).stem}-export`);
}

/** KiCanvas 的檔名解析：把檔名（可能含子資料夾，例如子圖頁）對應到專案資料夾內檔案的網址。 */
export function resolverFor(dir: string): (name: string) => URL {
  return (name: string) => {
    // 子圖頁的路徑由 .kicad_sch 內容決定（不可信）：拒絕絕對路徑與上層目錄。
    const safe = name.split('/').filter((s) => s !== '' && s !== '.');
    if (safe.length === 0 || safe.some((s) => s === '..' || s.includes('\\'))) throw new Error(`invalid file name: ${name}`);
    const url = fileUrl(joinPath(dir, safe.join('/')));
    if (!url) throw new Error(`invalid file name: ${name}`);
    return new URL(url, globalThis.location?.href ?? 'http://localhost/');
  };
}

export interface ExportOutput {
  path: string;
  size: number;
}

export interface ExportResult {
  outputs: ExportOutput[];
  /** DRC／ERC 的違規數；沒有執行檢查時為 -1。 */
  violations: number;
}

/** 解析 eda.export 任務的結果；格式不符時回傳 null。 */
export function parseExportResult(result: unknown): ExportResult | null {
  if (typeof result !== 'object' || result === null) return null;
  const r = result as { outputs?: unknown; violations?: unknown };
  if (!Array.isArray(r.outputs)) return null;
  const outputs: ExportOutput[] = [];
  for (const o of r.outputs) {
    if (typeof o !== 'object' || o === null) return null;
    const { path, size } = o as { path?: unknown; size?: unknown };
    if (typeof path !== 'string' || typeof size !== 'number') return null;
    outputs.push({ path, size });
  }
  return { outputs, violations: typeof r.violations === 'number' ? r.violations : -1 };
}

/** 任務目前狀態的說明文字。 */
export function jobText(j: Pick<JobInfo, 'state' | 'progress' | 'message' | 'error'>): string {
  switch (j.state) {
    case 'queued':
      return '排隊中…';
    case 'running':
      return `${Math.round(Math.min(Math.max(j.progress, 0), 1) * 100)}%　${j.message ?? ''}`.trim();
    case 'succeeded':
      return '匯出完成';
    case 'canceled':
      return '已取消';
    case 'failed':
      return `匯出失敗：${j.error || '未知錯誤'}`;
  }
}

/** 檢查結果（DRC／ERC）的說明文字；沒有執行檢查時回傳空字串。 */
export function violationsText(r: ExportResult): string {
  if (r.violations < 0) return '';
  return r.violations === 0 ? '檢查通過：沒有違規' : `檢查發現 ${r.violations} 項違規（詳見報告檔）`;
}
