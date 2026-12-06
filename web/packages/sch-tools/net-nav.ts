// Net Navigator 的資料：網路 → 圖紙 → 物件（標籤、腳位）三層樹，與過濾字串的比對。
// 名稱、層次、物件文字與過濾行為照 KiCad 10.0.8 實測（scripts/kicad10-ui/dialogs/rec-netnav*.sh，kicad10/panels/net-navigator.md）。純函式，無 DOM 依賴。
import { readSheet, type SList, type Vec2 } from '@webos/eda-core';
import type { SchConnectivity } from '@webos/eda-core';
import type { Design } from './design';
import type { GItem, ItemKind, SchGraph } from './graph';
import { designConnectivity } from './exports';

/** 樹上第三層：一個標籤或腳位。 */
export interface NavItem {
  /** 顯示文字，例如 `Label 'NET_A' at (3150 mils, 3500 mils)`、`Symbol 'R1' pin '1'`。 */
  text: string;
  kind: ItemKind;
  sheetIndex: number;
  /** 點選時要跳到的節點（腳位是它所屬的符號節點）。 */
  node: SList;
  at: Vec2;
}

/** 第二層：網路在某張圖紙實例上的物件。 */
export interface NavSheet {
  /** `Root`、`Root/Sub`（KiCad 的寫法）。 */
  path: string;
  sheetIndex: number;
  items: NavItem[];
}

export interface NavNet {
  name: string;
  /** `SchGraph.nets` 的索引。 */
  net: number;
  sheets: NavSheet[];
}

/** 樹上列出的物件種類（導線、匯流排、接點等不列出）。 */
const LISTED: ReadonlySet<ItemKind> = new Set<ItemKind>(['pin', 'label', 'global', 'hier', 'directive', 'sheetpin']);

/** 圖紙實例的顯示路徑：根圖 `Root`，子圖 `Root/Sub`。 */
export const navSheetPath = (namePath: string): string => `Root${namePath === '/' ? '' : namePath.replace(/\/$/, '')}`;

/** 一個網路的名稱（同 Connection Name 與網表）：有標籤／電源名稱取最高優先權者，否則由腳位自動命名。沒有名稱也沒有腳位時回傳 undefined。 */
export function navNetName(graph: SchGraph, k: number, conn: () => SchConnectivity): string | undefined {
  const net = graph.nets[k];
  if (!net) return undefined;
  const driver = net.drivers[0];
  if (driver) return driver.name;
  const pin = net.pins.find((p) => !p.pin!.ref.startsWith('#')) ?? net.pins[0];
  if (!pin?.pin) return undefined;
  const { ref, number } = pin.pin;
  return conn().pinNet.get(`${ref}.${number}`) ?? `Net-(${ref}-Pad${number})`;
}

function describe(it: GItem, fmt: (mm: number) => string): string | undefined {
  const at = `at (${fmt(it.at.x)}, ${fmt(it.at.y)})`;
  switch (it.kind) {
    case 'label':
      return `Label '${it.text ?? ''}' ${at}`;
    case 'global':
      return `Global label '${it.text ?? ''}' ${at}`;
    case 'hier':
      return `Hierarchical label '${it.text ?? ''}' ${at}`;
    case 'directive':
      return `Netclass label '${it.text ?? ''}' ${at}`;
    case 'sheetpin': {
      const sheet = it.sheet.doc.sheetNodes().map(readSheet).find((s) => s.uuid === it.sheetUuid);
      return `Sheet '${sheet?.name ?? ''}' pin '${it.text ?? ''}'`;
    }
    case 'pin':
      return it.pin ? `Symbol '${it.pin.ref}' pin '${it.pin.number}'` : undefined;
    default:
      return undefined;
  }
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 建立整份設計的 Net Navigator 樹。KiCad 的網路順序沒有規律（實測既不是字母順序也不是穩定順序），這裡依名稱字母排序（不分大小寫）；
 * 圖紙依階層順序，物件依顯示文字排序（與 KiCad 實測相同）。
 */
export function buildNetNavigator(design: Design, graph: SchGraph, fmt: (mm: number) => string): NavNet[] {
  let conn: SchConnectivity | undefined;
  const connectivity = (): SchConnectivity => (conn ??= designConnectivity(design));
  const out: NavNet[] = [];
  graph.nets.forEach((net, k) => {
    const bySheet = new Map<number, NavItem[]>();
    for (const si of net.subs) {
      for (const it of graph.subs[si]?.items ?? []) {
        if (!LISTED.has(it.kind)) continue;
        const text = describe(it, fmt);
        if (text === undefined) continue;
        let list = bySheet.get(it.sheet.index);
        if (!list) bySheet.set(it.sheet.index, (list = []));
        list.push({ text, kind: it.kind, sheetIndex: it.sheet.index, node: it.node, at: it.at });
      }
    }
    if (bySheet.size === 0) return;
    const name = navNetName(graph, k, connectivity);
    if (name === undefined) return;
    const sheets = [...bySheet.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, items]) => ({ path: navSheetPath(design.sheets[index]?.namePath ?? '/'), sheetIndex: index, items: items.sort((a, b) => cmp(a.text, b.text)) }));
    out.push({ name, net: k, sheets });
  });
  return out.sort((a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.name, b.name));
}

export type NetFilterMode = 'wildcard' | 'regex';

const WILD = /[*?]/;

/**
 * 過濾字串是否符合網路名稱（只比對網路名稱，不比對圖紙與物件；不分大小寫）。
 * Wildcard 模式（實測）：字串含 `*` 或 `?` 時要符合整個名稱（本地網路名稱開頭有 `/`，所以 `NET*` 比不到 `/NET_A`、`/NET*` 可以）；
 * 不含萬用字元時是子字串比對。Regex 模式：正規表示式搜尋（子字串，`^`／`$` 可錨定）。
 * 正規表示式寫錯時沒有東西符合（KiCad 的行為未驗證）。
 */
export function matchNetFilter(name: string, filter: string, mode: NetFilterMode): boolean {
  if (filter === '') return true;
  try {
    if (mode === 'regex') return new RegExp(filter, 'i').test(name);
    if (!WILD.test(filter)) return name.toLowerCase().includes(filter.toLowerCase());
    const re = filter
      .split(/([*?])/)
      .map((p) => (p === '*' ? '.*' : p === '?' ? '.' : p.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
      .join('');
    return new RegExp(`^${re}$`, 'is').test(name);
  } catch {
    return false;
  }
}

export const filterNavNets = (nets: readonly NavNet[], filter: string, mode: NetFilterMode): NavNet[] => (filter === '' ? [...nets] : nets.filter((n) => matchNetFilter(n.name, filter, mode)));
