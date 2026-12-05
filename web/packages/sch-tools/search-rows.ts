// 原理圖搜尋面板（Ctrl+G）各分頁的資料列。分頁與欄位照 KiCad 10.0.8（kicad10/dialogs/find/）。
import { extractSymbol, readSymbolInstance, type SList, type SchematicDoc, type Vec2 } from '@webos/eda-core';
import { instanceRef, type Design, type SheetInst } from './design';
import { parseGroups } from './groups';

export type SearchTab = 'symbols' | 'power' | 'text' | 'labels' | 'groups';

export interface SearchRow {
  sheet: SheetInst;
  node: SList;
  /** 位置欄以外的儲存格（依分頁欄位順序），不含 Page／X／Y。 */
  cells: string[];
  page: string;
  at?: Vec2;
}

export const SEARCH_TABS: readonly { id: SearchTab; title: string; columns: readonly string[] }[] = [
  { id: 'symbols', title: 'Symbols', columns: ['Reference', 'Value', 'Footprint'] },
  { id: 'power', title: 'Power', columns: ['Reference', 'Value'] },
  { id: 'text', title: 'Text', columns: ['Type', 'Text'] },
  { id: 'labels', title: 'Labels', columns: ['Type', 'Name'] },
  { id: 'groups', title: 'Groups', columns: ['Name'] },
];

const position = (n: SList): Vec2 | undefined => {
  const at = n.child('at') ?? n.child('start');
  return at ? { x: at.argNum(0), y: at.argNum(1) } : undefined;
};

const LABEL_TYPES = [
  ['label', 'Local'],
  ['global_label', 'Global'],
  ['hierarchical_label', 'Hierarchical'],
  ['directive_label', 'Directive'],
  ['netclass_flag', 'Directive'],
] as const;

export function searchRows(design: Design, tab: SearchTab): SearchRow[] {
  const rows: SearchRow[] = [];
  const power = new Map<string, boolean>();
  const isPower = (doc: SchematicDoc, libName: string, libId: string): boolean => {
    const lib = doc.libSymbolNode(libName) ?? doc.libSymbolNode(libId);
    if (!lib) return false;
    let v = power.get(libId);
    if (v === undefined) power.set(libId, (v = extractSymbol(lib).power !== 'none'));
    return v;
  };
  for (const sheet of design.sheets) {
    const add = (node: SList, ...cells: string[]): void => void rows.push({ sheet, node, cells, page: sheet.page, at: position(node) });
    const doc = sheet.doc;
    if (tab === 'symbols' || tab === 'power') {
      for (const node of doc.symbolNodes()) {
        const s = readSymbolInstance(node);
        const p = isPower(doc, s.libName ?? s.libId, s.libId);
        if (p !== (tab === 'power')) continue;
        const ref = instanceRef(s, sheet).ref;
        const value = s.properties.get('Value') ?? '';
        if (p) add(node, ref, value);
        else add(node, ref, value, s.properties.get('Footprint') ?? '');
      }
    } else if (tab === 'text') {
      for (const [head, type] of [['text', 'Text'], ['text_box', 'Text Box']] as const) for (const t of doc.children(head)) add(t, type, t.argText(0) ?? '');
    } else if (tab === 'labels') {
      for (const [head, type] of LABEL_TYPES) for (const t of doc.children(head)) add(t, type, t.argText(0) ?? '');
    } else {
      for (const g of parseGroups(doc.root)) {
        const node = doc.children('group').find((n) => n.text('id') === g.id);
        if (node) add(node, g.name);
      }
    }
  }
  if (tab === 'symbols' || tab === 'power') rows.sort((a, b) => a.cells[0]!.localeCompare(b.cells[0]!, undefined, { numeric: true }));
  return rows;
}
