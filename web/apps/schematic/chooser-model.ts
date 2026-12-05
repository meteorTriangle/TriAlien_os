// Choose Symbol／Choose Power Symbol（KiCad 的 DIALOG_SYMBOL_CHOOSER，D12A-46）的資料：函式庫樹、搜尋與排序、最近使用。
// 版面與行為照 KiCad 10.0.8 的錄製（kicad10/dialogs/chooser/）。DOM 在 chooser.ts。
import type { SList } from '@webos/eda-core';

/** 樹中的一個符號。 */
export interface ChooserSymbol {
  lib: string;
  name: string;
  desc: string;
  keywords: string;
  /** 單元數（1 = 單一單元）。 */
  units: number;
  power: boolean;
  /** 衍生符號的父符號（KiCad 以斜體顯示）。 */
  extends?: string;
}

export interface ChooserLib {
  name: string;
  desc: string;
  symbols: ChooserSymbol[];
}

export type SortMode = 'best' | 'alpha';

export interface TreeNode {
  kind: 'special' | 'lib' | 'sym' | 'unit';
  /** 唯一的鍵：`@recent`、`lib`、`@recent/lib:name`、`…#2`。 */
  key: string;
  label: string;
  desc: string;
  italic?: boolean;
  children: TreeNode[];
  sym?: ChooserSymbol;
  unit?: number;
  score: number;
}

export const RECENT_LABEL = '-- Recently Used --';
export const PLACED_LABEL = '-- Already Placed --';
/** KiCad 的符號歷史只留最近幾個（錄製沒有確認數量，取 10）。 */
export const HISTORY_MAX = 10;

export const libIdOf = (s: Pick<ChooserSymbol, 'lib' | 'name'>): string => `${s.lib}:${s.name}`;

/** KiCad 的單元字母（LIB_SYMBOL::LetterSubReference）：A…Z、AA…AZ、BA…。 */
export function unitLetter(unit: number): string {
  let n = unit;
  let s = '';
  do {
    n -= 1;
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return s;
}

export const unitLabel = (unit: number): string => `Unit ${unitLetter(unit)}`;

/** KiCad 的 StrNumCmp：不分大小寫、數字依數值。 */
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const nameCompare = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

export const searchTerms = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * 符合程度（0 = 不符合）：每個詞都要出現在「庫:名稱」、說明或關鍵字中（KiCad 的 EDA_COMBINED_MATCHER）。
 * 名稱完全相同 > 名稱開頭相同 > 名稱包含全部的詞 > 關鍵字整字相同 > 其他。
 */
export function matchScore(s: ChooserSymbol, terms: readonly string[]): number {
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

function symNode(s: ChooserSymbol, parent: string, score: number): TreeNode {
  const key = `${parent}/${libIdOf(s)}`;
  const children = s.units > 1 ? Array.from({ length: s.units }, (_, i): TreeNode => ({ kind: 'unit', key: `${key}#${i + 1}`, label: unitLabel(i + 1), desc: '', children: [], sym: s, unit: i + 1, score })) : [];
  return { kind: 'sym', key, label: s.name, desc: s.desc, italic: !!s.extends, children, sym: s, score };
}

function sortNodes(nodes: TreeNode[], sort: SortMode, searching: boolean): TreeNode[] {
  return nodes.sort((a, b) => (sort === 'best' && searching ? b.score - a.score : 0) || nameCompare(a.label, b.label));
}

/**
 * 函式庫樹：最上面是 Recently Used 與 Already Placed（沒有搜尋時一定顯示，空的不能展開），接著是各函式庫。
 * 搜尋時只留符合的符號與有符合符號的庫；Best Match 時符號依符合程度排序、庫依最佳的子項排序。
 */
export function buildTree(libs: readonly ChooserLib[], recent: readonly ChooserSymbol[], placed: readonly ChooserSymbol[], query: string, sort: SortMode): TreeNode[] {
  const terms = searchTerms(query);
  const searching = terms.length > 0;
  const special = (key: string, label: string, list: readonly ChooserSymbol[], keepOrder: boolean): TreeNode | null => {
    const kids = list.map((s) => symNode(s, key, matchScore(s, terms))).filter((n) => n.score > 0);
    if (searching && kids.length === 0) return null;
    return { kind: 'special', key, label, desc: '', children: keepOrder ? kids : sortNodes(kids, sort, searching), score: Math.max(0, ...kids.map((k) => k.score)) };
  };
  const out: TreeNode[] = [];
  const r = special('@recent', RECENT_LABEL, recent, true);
  if (r) out.push(r);
  const p = special('@placed', PLACED_LABEL, placed, false);
  if (p) out.push(p);
  const libNodes: TreeNode[] = [];
  for (const l of libs) {
    const kids = l.symbols.map((s) => symNode(s, l.name, matchScore(s, terms))).filter((n) => n.score > 0);
    if (kids.length === 0) continue;
    libNodes.push({ kind: 'lib', key: l.name, label: l.name, desc: l.desc, children: sortNodes(kids, sort, searching), score: Math.max(...kids.map((k) => k.score)) });
  }
  return [...out, ...sortNodes(libNodes, sort, searching)];
}

/** 搜尋時預先選取的項目：分數最高的第一個符號（KiCad 選最符合的那一個）。 */
export function bestMatch(roots: readonly TreeNode[]): TreeNode | undefined {
  let best: TreeNode | undefined;
  for (const r of roots) for (const c of r.children) if (c.kind === 'sym' && (!best || c.score > best.score)) best = c;
  return best;
}

export interface FlatRow {
  node: TreeNode;
  depth: number;
}

/** 展開狀態下看得到的列（虛擬捲動用）。 */
export function flatten(roots: readonly TreeNode[], expanded: ReadonlySet<string>): FlatRow[] {
  const out: FlatRow[] = [];
  const walk = (nodes: readonly TreeNode[], depth: number): void => {
    for (const n of nodes) {
      out.push({ node: n, depth });
      if (n.children.length > 0 && expanded.has(n.key)) walk(n.children, depth + 1);
    }
  };
  walk(roots, 0);
  return out;
}

/** 符號庫中一個符號的樹資料（專案庫等已載入的庫；官方庫用索引）。 */
export function symbolInfo(lib: string, node: SList, units = countUnits(node)): ChooserSymbol {
  const prop = (k: string): string => node.children('property').find((p) => p.argText(0) === k)?.argText(1) ?? '';
  return {
    lib,
    name: node.argText(0) ?? '',
    desc: prop('Description') || prop('ki_description'),
    keywords: prop('ki_keywords'),
    units: Math.max(1, units),
    power: !!node.child('power'),
    extends: node.text('extends'),
  };
}

/** 單元數：子符號 `NAME_U_B` 中最大的 U。 */
export function countUnits(node: SList): number {
  let max = 1;
  for (const s of node.children('symbol')) {
    const m = /_(\d+)_\d+$/.exec(s.argText(0) ?? '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

// ───────────── 最近使用（KiCad 在同一次執行中保留；WebOS 存在 localStorage） ─────────────

export interface HistoryEntry {
  libId: string;
  unit?: number;
}

export function pushHistory(list: readonly HistoryEntry[], e: HistoryEntry): HistoryEntry[] {
  return [e, ...list.filter((x) => x.libId !== e.libId)].slice(0, HISTORY_MAX);
}

export function parseHistory(text: string | null): HistoryEntry[] {
  try {
    const v = JSON.parse(text ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is HistoryEntry => typeof (x as HistoryEntry)?.libId === 'string').slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

// ───────────── 詳細資訊（KiCad 的 GenerateAliasInfo） ─────────────

export interface DetailField {
  name: string;
  value: string;
  link?: boolean;
}

/** 詳細資訊下方的欄位表：Value 與 ki_ 開頭的內部屬性不列；Reference 是「前綴?」，多單元再加單元字母。 */
export function detailFields(libSymbol: SList, unit = 1): DetailField[] {
  const units = countUnits(libSymbol);
  const out: DetailField[] = [];
  for (const p of libSymbol.children('property')) {
    const name = p.argText(0) ?? '';
    const value = p.argText(1) ?? '';
    if (name === 'Value' || name.startsWith('ki_')) continue;
    if (name === 'Reference') out.push({ name, value: `${value}?${units > 1 ? unitLetter(unit) : ''}` });
    else out.push({ name, value, link: name === 'Datasheet' && /^(https?:\/\/|www\.)/i.test(value) });
  }
  return out;
}
