// 檔案管理員的純邏輯（排序、選取、剪貼簿、貼上規劃），不碰 DOM，便於測試。
import type { FileInfo } from '../../src/api';
import { baseName, joinPath, parentOf, uniqueName } from '../../src/lib/paths';

export type SortKey = 'name' | 'size' | 'mtime';
export interface Sort {
  key: SortKey;
  desc: boolean;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** 資料夾一律在前；同值時以名稱排序。 */
export function sortEntries(list: readonly FileInfo[], sort: Sort): FileInfo[] {
  return [...list].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    let c = 0;
    if (sort.key === 'size') c = a.size - b.size;
    else if (sort.key === 'mtime') c = (Date.parse(a.mod_time) || 0) - (Date.parse(b.mod_time) || 0);
    if (c === 0) c = collator.compare(a.name, b.name);
    return sort.desc ? -c : c;
  });
}

export function filterHidden(list: readonly FileInfo[], showHidden: boolean): FileInfo[] {
  return showHidden ? [...list] : list.filter((f) => !f.name.startsWith('.'));
}

/** 清單的選取狀態（Ctrl 切換、Shift 範圍、方向鍵移動）。order 是目前畫面上的順序。 */
export class Selection {
  readonly selected = new Set<string>();
  anchor: string | null = null;
  focus: string | null = null;

  click(order: readonly string[], path: string, mods: { ctrl?: boolean; shift?: boolean } = {}) {
    if (mods.shift && this.anchor !== null && order.includes(this.anchor)) {
      const a = order.indexOf(this.anchor);
      const b = order.indexOf(path);
      if (!mods.ctrl) this.selected.clear();
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.selected.add(order[i]);
    } else if (mods.ctrl) {
      if (this.selected.has(path)) this.selected.delete(path);
      else this.selected.add(path);
      this.anchor = path;
    } else {
      this.selected.clear();
      this.selected.add(path);
      this.anchor = path;
    }
    this.focus = path;
  }

  /** 方向鍵：delta = ±1。回傳新的焦點路徑。 */
  move(order: readonly string[], delta: number, extend = false): string | null {
    if (order.length === 0) return null;
    const i = this.focus !== null ? order.indexOf(this.focus) : -1;
    const j = i < 0 ? (delta > 0 ? 0 : order.length - 1) : Math.max(0, Math.min(order.length - 1, i + delta));
    this.click(order, order[j], { shift: extend });
    return order[j];
  }

  selectAll(order: readonly string[]) {
    for (const p of order) this.selected.add(p);
  }

  clear() {
    this.selected.clear();
    this.anchor = null;
    this.focus = null;
  }

  /** 重新載入後移除已不存在的項目。 */
  retain(order: readonly string[]) {
    const keep = new Set(order);
    for (const p of this.selected) if (!keep.has(p)) this.selected.delete(p);
    if (this.anchor !== null && !keep.has(this.anchor)) this.anchor = null;
    if (this.focus !== null && !keep.has(this.focus)) this.focus = null;
  }

  /** 依畫面順序回傳選取的路徑。 */
  ordered(order: readonly string[]): string[] {
    return order.filter((p) => this.selected.has(p));
  }
}

// ---- 剪貼簿（sessionStorage，依使用者分開；同一分頁中的所有檔案管理員共用） ----

export interface Clip {
  op: 'copy' | 'cut';
  paths: string[];
}

export const clipKey = (userId: string) => `webos.files.clip.${userId}`;

/** 驗證從 storage 讀回的資料。 */
export function parseClip(raw: unknown): Clip | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.op !== 'copy' && r.op !== 'cut') return null;
  if (!Array.isArray(r.paths) || r.paths.length === 0 || r.paths.length > 10000) return null;
  if (!r.paths.every((p) => typeof p === 'string' && p.length > 0 && p.length <= 4096)) return null;
  return { op: r.op, paths: r.paths as string[] };
}

/** a 是否等於 b 或位於 b 之下。 */
export function isWithin(a: string, b: string): boolean {
  return a === b || a.startsWith(b.endsWith('/') ? b : `${b}/`);
}

export interface TransferStep {
  src: string;
  dst: string;
}

/**
 * 規劃把 srcs 複製／移動到 destDir。名稱衝突時自動改名（「保留兩者」），絕不覆寫；
 * 移動到原本的目錄、或把資料夾放進自己裡面的項目會被略過。
 */
export function planTransfer(srcs: readonly string[], destDir: string, existing: Iterable<string>, op: 'copy' | 'move'): { steps: TransferStep[]; skipped: string[] } {
  const names = new Set(existing);
  const steps: TransferStep[] = [];
  const skipped: string[] = [];
  for (const src of srcs) {
    if (op === 'move' && parentOf(src) === destDir) {
      skipped.push(src);
      continue;
    }
    if (isWithin(destDir, src)) {
      skipped.push(src);
      continue;
    }
    const name = uniqueName(baseName(src), names);
    names.add(name);
    steps.push({ src, dst: joinPath(destDir, name) });
  }
  return { steps, skipped };
}
