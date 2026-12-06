// File → Save As 的子圖處理（KiCad 10.0.8 的三個選項，錄製於 scripts/kicad10-ui/dialogs/rec-saveas.sh，決策 D12A-67）：
//   all      Copy all subsheets            — 所有子圖都複製到新資料夾；專案外的子圖攤平成檔名，Sheetfile 改成該檔名
//   internal Copy internal subsheets only  — 只複製專案資料夾內的子圖（相對路徑不變）；專案外的子圖不複製，Sheetfile 仍指向原檔
//   none     Do not copy subsheets         — 不複製任何子圖；Sheetfile 改成從新資料夾回到原檔的相對路徑（例如 `../proj/local_sub.kicad_sch`）
// 這裡只做路徑與計畫（純函式），寫檔在 main.ts。
import { SchematicDoc } from '@webos/eda-core';

export type SubsheetCopy = 'all' | 'internal' | 'none';

const VOLUME = /^([A-Za-z0-9_-]+):(\/.*)?$/;

const split = (p: string): { volume: string; segs: string[] } | null => {
  const m = VOLUME.exec(p);
  return m ? { volume: m[1]!, segs: (m[2] ?? '/').split('/').filter(Boolean) } : null;
};

/**
 * 以資料夾 `dir`（VFS 路徑）解析 Sheetfile 的相對路徑，處理 `.`／`..`。不能超出磁碟區根目錄；
 * 含磁碟區的路徑（`user:/…`）直接正規化；以 `/` 開頭的原生絕對路徑無法對應 VFS，回傳 null。
 */
export function resolveRel(dir: string, rel: string): string | null {
  const own = split(rel);
  if (own) return normalise(own.volume, own.segs);
  if (rel.startsWith('/') || rel.includes('\\')) return null;
  const base = split(dir);
  if (!base) return null;
  return normalise(base.volume, [...base.segs, ...rel.split('/')]);
}

function normalise(volume: string, segs: string[]): string | null {
  const out: string[] = [];
  for (const s of segs) {
    if (s === '' || s === '.') continue;
    if (s === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(s);
  }
  return `${volume}:/${out.join('/')}`;
}

/** `path` 是否在資料夾 `dir` 之內（含子資料夾）。 */
export function isInside(dir: string, path: string): boolean {
  const d = split(dir);
  const p = split(path);
  if (!d || !p || d.volume !== p.volume) return false;
  return p.segs.length > d.segs.length && d.segs.every((s, i) => p.segs[i] === s);
}

/** 從資料夾 `fromDir` 走到檔案 `toPath` 的相對路徑；不同磁碟區時回傳含磁碟區的完整路徑。 */
export function relativePath(fromDir: string, toPath: string): string {
  const f = split(fromDir);
  const t = split(toPath);
  if (!f || !t || f.volume !== t.volume) return toPath;
  let i = 0;
  while (i < f.segs.length && i < t.segs.length - 1 && f.segs[i] === t.segs[i]) i++;
  return [...f.segs.slice(i).map(() => '..'), ...t.segs.slice(i)].join('/');
}

export interface SubsheetFile {
  /** Sheetfile 屬性值（相對於根圖資料夾）。 */
  file: string;
  /** 解析後的目前路徑。 */
  path: string;
}

export interface SaveAsPlan {
  /** 要寫出的子圖：原 Sheetfile、新的 Sheetfile（相對於新資料夾）與寫入路徑。 */
  copies: { from: string; file: string; to: string }[];
  /** 舊 Sheetfile → 新 Sheetfile（只列有變的）。 */
  renames: Map<string, string>;
}

/**
 * 另存計畫。`rootDir` 是原根圖所在資料夾，`newDir` 是新根圖所在資料夾。
 * `all` 時專案外的子圖放到新資料夾，檔名相同時加上 `_1`、`_2`…避免覆蓋（KiCad 的做法沒有錄到，這是保守處理）。
 */
export function planSaveAs(rootDir: string, newDir: string, files: SubsheetFile[], mode: SubsheetCopy): SaveAsPlan {
  const copies: SaveAsPlan['copies'] = [];
  const renames = new Map<string, string>();
  const base = newDir.endsWith('/') ? newDir : `${newDir}/`;
  const used = new Set<string>(files.filter((f) => isInside(rootDir, f.path)).map((f) => f.file));
  for (const f of files) {
    const internal = isInside(rootDir, f.path);
    let next: string;
    if (mode === 'none') next = relativePath(newDir, f.path);
    else if (internal) next = f.file;
    else if (mode === 'internal') next = relativePath(newDir, f.path);
    else next = uniqueName(f.path.slice(f.path.lastIndexOf('/') + 1), used);
    if (mode === 'all' || (mode === 'internal' && internal)) copies.push({ from: f.file, file: next, to: base + next });
    if (next !== f.file) renames.set(f.file, next);
  }
  return { copies, renames };
}

function uniqueName(name: string, used: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let out = name;
  for (let n = 1; used.has(out); n++) out = `${stem}_${n}${ext}`;
  used.add(out);
  return out;
}

/** 依 `renames` 改寫圖紙符號的 Sheetfile；沒有需要改的就直接輸出原文件（不經過複製）。 */
export function serializeWithSheetFiles(doc: SchematicDoc, renames: Map<string, string>): string {
  if (renames.size === 0 || !doc.sheets().some((s) => renames.has(s.file))) return doc.serialize();
  const copy = SchematicDoc.parse(doc.serialize());
  for (const node of copy.sheetNodes()) {
    const p = node.children('property').find((x) => x.argText(0) === 'Sheetfile' || x.argText(0) === 'Sheet file');
    const next = p ? renames.get(p.argText(1) ?? '') : undefined;
    if (p && next !== undefined) p.items[2] = next;
  }
  return copy.serialize();
}
