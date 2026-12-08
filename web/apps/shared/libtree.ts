// 封裝編輯器與符號編輯器左側的函式庫樹（D14-8、D14-16）：函式庫 → 封裝（或符號）；搜尋與排序用符號選擇器同一套規則（`lib-search.ts`，KiCad 的
// EDA_COMBINED_MATCHER）：每個詞都要出現在「庫:名稱」、說明或標籤中。KiCad 10.0.8 錄製：輸入 `demo` 時，名稱沒有 demo 的
// 封裝因為庫名或說明（網址裡的 diodemodule）含有 demo 也會列出。
import { flattenTree, matchScore, nameCompare, searchTerms } from '@webos/kicad-ui/lib-search';

export interface FpTreeItem {
  name: string;
  desc: string;
  tags: string;
  /** 衍生符號（`extends`）：樹中以斜體顯示，同 Choose Symbol。 */
  derived?: boolean;
}

export interface FpTreeLib {
  name: string;
  desc: string;
  items: readonly FpTreeItem[];
}

export type SortMode = 'best' | 'alpha';

export interface FpNode {
  kind: 'lib' | 'fp';
  /** 唯一的鍵：庫名或 `庫:封裝`。 */
  key: string;
  label: string;
  desc: string;
  lib: string;
  children: FpNode[];
  score: number;
  pinned: boolean;
  derived?: boolean;
}

export const fpKey = (lib: string, name: string): string => `${lib}:${name}`;

function sortNodes(nodes: FpNode[], sort: SortMode, searching: boolean): FpNode[] {
  return nodes.sort((a, b) => (sort === 'best' && searching ? b.score - a.score : 0) || nameCompare(a.label, b.label));
}

/**
 * 函式庫樹：釘選的庫排在最前面（Pin Library），其餘依排序；搜尋時只留符合的封裝與有符合封裝的庫，
 * Best Match 時封裝依符合程度排序、庫依最佳的子項排序。沒有搜尋時空的庫照樣列出（可以展開、貼上、新增）。
 */
export function buildFpTree(libs: readonly FpTreeLib[], pinned: ReadonlySet<string>, query: string, sort: SortMode): FpNode[] {
  const terms = searchTerms(query);
  const searching = terms.length > 0;
  const nodes: FpNode[] = [];
  for (const l of libs) {
    const kids = l.items
      .map((f): FpNode => ({ kind: 'fp', key: fpKey(l.name, f.name), label: f.name, desc: f.desc, lib: l.name, children: [], score: matchScore({ lib: l.name, name: f.name, desc: f.desc, keywords: f.tags }, terms), pinned: false, derived: f.derived }))
      .filter((n) => n.score > 0);
    if (searching && kids.length === 0) continue;
    nodes.push({ kind: 'lib', key: l.name, label: l.name, desc: l.desc, lib: l.name, children: sortNodes(kids, sort, searching), score: Math.max(0, ...kids.map((k) => k.score)), pinned: pinned.has(l.name) });
  }
  sortNodes(nodes, sort, searching);
  // 釘選的庫在最前面，其餘保持排序後的相對順序
  return [...nodes.filter((n) => n.pinned), ...nodes.filter((n) => !n.pinned)];
}

export interface FlatRow {
  node: FpNode;
  depth: number;
}

export const flatten = (roots: readonly FpNode[], expanded: ReadonlySet<string>): FlatRow[] => flattenTree(roots, expanded);

/** 搜尋時預先展開有符合封裝的庫（KiCad 搜尋後結果是展開的）。 */
export function expandedForSearch(roots: readonly FpNode[]): Set<string> {
  return new Set(roots.filter((r) => r.children.length > 0).map((r) => r.key));
}
