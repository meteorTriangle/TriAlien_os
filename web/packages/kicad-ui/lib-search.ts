// 函式庫樹的搜尋與排序（符號選擇器與封裝編輯器的函式庫樹共用，KiCad 的 EDA_COMBINED_MATCHER 與 StrNumCmp）。
// 行為照 KiCad 10.0.8 的錄製（kicad10/dialogs/chooser/）。

/** KiCad 的 StrNumCmp：不分大小寫、數字依數值；相同時用位元組順序決定。 */
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const nameCompare = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

export const searchTerms = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);

/** 可以被搜尋的項目：庫名、名稱、說明、關鍵字（封裝的 `tags`）。 */
export interface Searchable {
  lib: string;
  name: string;
  desc: string;
  keywords: string;
}

/**
 * 符合程度（0 = 不符合）：每個詞都要出現在「庫:名稱」、說明或關鍵字中（KiCad 的 EDA_COMBINED_MATCHER）。
 * 名稱完全相同 > 名稱開頭相同 > 名稱包含全部的詞 > 關鍵字整字相同 > 其他。
 */
export function matchScore(s: Searchable, terms: readonly string[]): number {
  if (terms.length === 0) return 1;
  const name = s.name.toLowerCase();
  const id = `${s.lib}:${s.name}`.toLowerCase();
  const text = `${id} ${s.desc} ${s.keywords}`.toLowerCase();
  if (!terms.every((t) => text.includes(t))) return 0;
  const whole = terms.join(' ');
  if (name === whole || id === whole) return 100;
  if (name.startsWith(whole)) return 80;
  if (terms.every((t) => name.includes(t))) return 60;
  const keys = new Set(s.keywords.toLowerCase().split(/\s+/));
  if (terms.every((t) => keys.has(t))) return 40;
  return 20;
}

export interface TreeLike<N> {
  key: string;
  children: N[];
}

/** 展開狀態下看得到的列（虛擬捲動用）。 */
export function flattenTree<N extends TreeLike<N>>(roots: readonly N[], expanded: ReadonlySet<string>): { node: N; depth: number }[] {
  const out: { node: N; depth: number }[] = [];
  const walk = (nodes: readonly N[], depth: number): void => {
    for (const n of nodes) {
      out.push({ node: n, depth });
      if (n.children.length > 0 && expanded.has(n.key)) walk(n.children, depth + 1);
    }
  };
  walk(roots, 0);
  return out;
}
