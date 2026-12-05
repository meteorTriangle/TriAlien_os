import { SList, extractSymbol, isHidden, readSymbolInstance, symbolItems, type SchematicDoc } from '@webos/eda-core';
import { instanceRef, type Design, type SheetInst } from './design';
import type { SchEditor } from './ops';

/** `pin`（接腳名稱與編號）只在 `SearchOptions.pins` 開啟時搜尋，不能取代。 */
export type SearchField = 'reference' | 'value' | 'footprint' | 'datasheet' | 'field' | 'text' | 'label' | 'sheet' | 'pin';

export const ALL_FIELDS: readonly SearchField[] = ['reference', 'value', 'footprint', 'datasheet', 'field', 'text', 'label', 'sheet'];

export interface SearchOptions {
  query: string;
  regex?: boolean;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  /** 搜尋範圍；省略＝全部。 */
  fields?: readonly SearchField[];
  /** KiCad「Include hidden fields」；省略＝包含。 */
  includeHidden?: boolean;
  /** KiCad「Search pin names and numbers」。 */
  pins?: boolean;
  /** 只搜尋這個圖紙實例（Search the current sheet only）。 */
  sheetIndex?: number;
  /** 只搜尋這些物件（Search the current selection only）。 */
  only?: ReadonlySet<SList>;
}

export interface SearchHit {
  kind: SearchField;
  /** 欄位名稱（kind 為 `field` 時是自訂欄位名稱，`sheet` 時是 Sheetname／Sheetfile）。 */
  fieldName?: string;
  sheet: SheetInst;
  node: SList;
  /** 被搜尋的完整文字。 */
  text: string;
  /** 第一個符合的範圍。 */
  start: number;
  end: number;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function makeRegex(o: SearchOptions): RegExp | undefined {
  if (o.query === '') return undefined;
  let src = o.regex ? o.query : escapeRe(o.query);
  if (o.wholeWord) src = `(?<![\\w])(?:${src})(?![\\w])`;
  try {
    return new RegExp(src, o.caseSensitive ? 'g' : 'gi');
  } catch {
    return undefined;
  }
}

/** 搜尋整個階層（同一個圖紙檔被重複使用時，文字類只列一次，參考編號依實例各列一次）。 */
export function searchDesign(design: Design, o: SearchOptions): SearchHit[] {
  const re = makeRegex(o);
  if (!re) return [];
  const want = new Set(o.fields ?? ALL_FIELDS);
  const hits: SearchHit[] = [];
  const test = (kind: SearchField, sheet: SheetInst, node: SList, text: string, fieldName?: string): void => {
    if (o.only && !o.only.has(node)) return;
    re.lastIndex = 0;
    const m = re.exec(text);
    if (m && m[0] !== '') hits.push({ kind, fieldName, sheet, node, text, start: m.index, end: m.index + m[0].length });
  };
  const seen = new Set<SchematicDoc>();
  for (const inst of design.sheets) {
    const firstTime = !seen.has(inst.doc);
    seen.add(inst.doc);
    if (o.sheetIndex !== undefined && inst.index !== o.sheetIndex) continue;
    for (const node of inst.doc.symbolNodes()) {
      const s = readSymbolInstance(node);
      const hidden = new Set(o.includeHidden === false ? node.children('property').filter(isHidden).map((p) => p.argText(0)) : []);
      const { ref, unit } = instanceRef(s, inst);
      if (want.has('reference') && !hidden.has('Reference')) test('reference', inst, node, ref);
      if (o.pins) {
        const lib = inst.doc.libSymbolNode(s.libName ?? s.libId) ?? inst.doc.libSymbolNode(s.libId);
        if (lib) for (const p of symbolItems(extractSymbol(lib), unit, s.bodyStyle).pins) for (const t of [p.name, p.number]) if (t && t !== '~') test('pin', inst, node, t, p.number);
      }
      if (!firstTime && o.sheetIndex === undefined) continue;
      for (const [name, value] of s.properties) {
        if (name === 'Reference' || hidden.has(name)) continue;
        const kind: SearchField = name === 'Value' ? 'value' : name === 'Footprint' ? 'footprint' : name === 'Datasheet' ? 'datasheet' : 'field';
        if (want.has(kind)) test(kind, inst, node, value, kind === 'field' ? name : name);
      }
    }
    if (!firstTime && o.sheetIndex === undefined) continue;
    if (want.has('text')) {
      for (const head of ['text', 'text_box'] as const) for (const t of inst.doc.children(head)) test('text', inst, t, t.argText(0) ?? '');
    }
    if (want.has('label')) {
      for (const head of ['label', 'global_label', 'hierarchical_label'] as const) for (const t of inst.doc.children(head)) test('label', inst, t, t.argText(0) ?? '');
      for (const sh of inst.doc.sheets()) for (const p of sh.pins) test('label', inst, p.node, p.name);
    }
    if (want.has('sheet')) {
      for (const sh of inst.doc.sheets()) {
        for (const prop of sh.node.children('property')) {
          const name = prop.argText(0) ?? '';
          if (name === 'Sheetname' || name === 'Sheet name' || name === 'Sheetfile' || name === 'Sheet file') test('sheet', inst, sh.node, prop.argText(1) ?? '', name);
        }
      }
    }
  }
  return hits;
}

/** 對文字套用取代（整串文字內所有符合處）。`$1` 等群組參照只在 `regex` 模式有效。 */
export function replaceText(text: string, o: SearchOptions, replacement: string): string {
  const re = makeRegex(o);
  if (!re) return text;
  return o.regex ? text.replace(re, replacement) : text.replace(re, () => replacement);
}

/** 套用取代；回傳實際修改的欄位數。每個文件各自一個復原步驟。 */
export function replaceHits(hits: readonly SearchHit[], o: SearchOptions, replacement: string, editorFor: (doc: SchematicDoc) => SchEditor): number {
  let n = 0;
  const byDoc = new Map<SchematicDoc, SearchHit[]>();
  for (const h of hits) {
    let a = byDoc.get(h.sheet.doc);
    if (!a) byDoc.set(h.sheet.doc, (a = []));
    a.push(h);
  }
  for (const [doc, list] of byDoc) {
    const ed = editorFor(doc);
    ed.tx('replace', () => {
      for (const h of list) {
        if (h.kind === 'pin') continue;
        const next = replaceText(h.text, o, replacement);
        if (next === h.text) continue;
        n++;
        ed.ed.edit('replace', h.node, () => {
          switch (h.kind) {
            case 'reference': {
              const paths = h.node.child('instances')?.children('project').flatMap((p) => p.children('path')) ?? [];
              const mine = paths.find((p) => p.argText(0) === h.sheet.instancePath);
              if (mine) mine.set('reference', [next], []);
              if (!mine || paths[0] === mine) {
                const prop = h.node.children('property').find((p) => p.argText(0) === 'Reference');
                if (prop) prop.items[2] = next;
              }
              break;
            }
            case 'text':
            case 'label':
              h.node.items[1] = next;
              break;
            default: {
              const prop = h.node.children('property').find((p) => p.argText(0) === (h.fieldName ?? ''));
              if (prop) prop.items[2] = next;
            }
          }
        });
      }
    });
  }
  return n;
}
