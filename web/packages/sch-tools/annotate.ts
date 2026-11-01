import { extractSymbol, readSymbolInstance, type SList, type SchematicDoc, type SymbolShape } from '@webos/eda-core';
import { instanceRef, type Design, type SheetInst } from './design';
import type { SchEditor } from './ops';

export interface AnnotateOptions {
  /** 'all'：整個階層；'sheet'：只編號 `sheet` 指定的那一張。 */
  scope?: 'all' | 'sheet';
  sheet?: SheetInst;
  /** 'incremental'（預設）：只編號還沒有編號的（`R?`）；'reset'：重新編號全部（鎖定的除外）。 */
  mode?: 'incremental' | 'reset';
  /** 排序：先 X 再 Y（KiCad 預設）或先 Y 再 X。 */
  order?: 'x-then-y' | 'y-then-x';
  startNumber?: number;
  /** 每張圖紙從 頁碼×N 開始編號（'x100'、'x1000'），預設不分。 */
  sheetStart?: 'none' | 'x100' | 'x1000';
  /** 完全不動的參考編號（鎖定）。 */
  locked?: ReadonlySet<string>;
}

export interface AnnotationChange {
  node: SList;
  sheet: SheetInst;
  from: string;
  to: string;
  unit: number;
}

interface Entry {
  node: SList;
  inst: SheetInst;
  ref: string;
  prefix: string;
  num: number | undefined;
  unit: number;
  libId: string;
  value: string;
  shape?: SymbolShape;
  x: number;
  y: number;
}

/** `R12` → { prefix: 'R', num: 12 }；`R?`、`R`、`?` → num 為 undefined。 */
export function splitReference(ref: string): { prefix: string; num: number | undefined } {
  const m = /^(.*?)(\d+)$/.exec(ref);
  // 電源符號／旗標（`#PWR01`、`#FLG034`）的編號前面固定多一個 0
  if (m) return { prefix: m[1]!, num: ref.startsWith('#') && m[2]!.startsWith('0') && m[2]!.length > 1 ? Number(m[2]!.slice(1)) : Number(m[2]) };
  return { prefix: ref.replace(/\?+$/, ''), num: undefined };
}

function collect(design: Design): Entry[] {
  const out: Entry[] = [];
  for (const inst of design.sheets) {
    for (const node of inst.doc.symbolNodes()) {
      const s = readSymbolInstance(node);
      const { ref, unit } = instanceRef(s, inst);
      const def = inst.doc.libSymbolNode(s.libName ?? s.libId) ?? inst.doc.libSymbolNode(s.libId);
      const shape = def ? extractSymbol(def) : undefined;
      let { prefix, num } = splitReference(ref);
      if (prefix === '') prefix = shape?.properties.get('Reference') ?? 'U';
      out.push({ node, inst, ref, prefix, num, unit, libId: s.libId, value: s.properties.get('Value') ?? '', shape, x: s.at.x, y: s.at.y });
    }
  }
  return out;
}

/** 計算註記變更（不修改文件）。 */
export function planAnnotation(design: Design, opts: AnnotateOptions = {}): AnnotationChange[] {
  const all = collect(design);
  const scope = opts.scope === 'sheet' && opts.sheet ? all.filter((e) => e.inst === opts.sheet) : all;
  const locked = opts.locked ?? new Set<string>();
  const reset = opts.mode === 'reset';
  const todo = scope.filter((e) => (reset ? !locked.has(e.ref) : e.num === undefined));
  const todoSet = new Set(todo);

  // 已佔用的編號與多單元群組（不在待編號清單內的一律保留）
  const used = new Map<string, Set<number>>();
  const groups = new Map<string, { libId: string; value: string; units: Set<number>; max: number }>();
  const claim = (e: Entry, num: number, unit: number): void => {
    let u = used.get(e.prefix);
    if (!u) used.set(e.prefix, (u = new Set()));
    u.add(num);
    const k = `${e.prefix}|${num}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { libId: e.libId, value: e.value, units: new Set(), max: e.shape?.unitCount ?? 1 }));
    g.units.add(unit);
  };
  for (const e of all) if (!todoSet.has(e) && e.num !== undefined) claim(e, e.num, e.unit);

  const sheetOrder = new Map(design.sheets.map((s, i) => [s, i]));
  const byX = (opts.order ?? 'x-then-y') === 'x-then-y';
  const sorted = [...todo].sort((a, b) => sheetOrder.get(a.inst)! - sheetOrder.get(b.inst)! || (byX ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x));

  const start = opts.startNumber ?? 1;
  const mult = opts.sheetStart === 'x100' ? 100 : opts.sheetStart === 'x1000' ? 1000 : 0;
  const changes: AnnotationChange[] = [];
  for (const e of sorted) {
    const base = Math.max(start, mult > 0 ? (Number(e.inst.page) || 1) * mult : start);
    const multi = (e.shape?.unitCount ?? 1) > 1;
    let num: number | undefined;
    if (multi) {
      // 先補滿同型號、同值且還缺這個單元的群組
      const cand = [...groups]
        .filter(([k, g]) => k.startsWith(`${e.prefix}|`) && g.libId === e.libId && g.value === e.value && !g.units.has(e.unit) && g.units.size < g.max)
        .map(([k]) => Number(k.slice(e.prefix.length + 1)))
        .sort((a, b) => a - b)[0];
      num = cand;
    }
    if (num === undefined) {
      let n = base;
      const u = used.get(e.prefix);
      while (u?.has(n)) n++;
      num = n;
    }
    claim(e, num, e.unit);
    const to = e.prefix.startsWith('#') ? `${e.prefix}0${num}` : `${e.prefix}${num}`;
    if (to !== e.ref) changes.push({ node: e.node, sheet: e.inst, from: e.ref, to, unit: e.unit });
  }
  return changes;
}

/** 套用註記變更；`editorFor` 回傳該文件的 `SchEditor`（每個文件各自有復原歷史）。 */
export function applyAnnotation(changes: readonly AnnotationChange[], editorFor: (doc: SchematicDoc) => SchEditor): void {
  const byDoc = new Map<SchematicDoc, AnnotationChange[]>();
  for (const c of changes) {
    let a = byDoc.get(c.sheet.doc);
    if (!a) byDoc.set(c.sheet.doc, (a = []));
    a.push(c);
  }
  for (const [doc, list] of byDoc) {
    const ed = editorFor(doc);
    ed.tx('annotate', () => {
      for (const c of list) {
        ed.ed.edit('annotate', c.node, () => {
          const paths = c.node.child('instances')?.children('project').flatMap((p) => p.children('path')) ?? [];
          const mine = paths.find((p) => p.argText(0) === c.sheet.instancePath);
          if (mine) mine.set('reference', [c.to], []);
          // 第一個實例（或沒有 instances）同步 Reference 欄位，維持與 KiCad 相同
          if (!mine || paths[0] === mine) {
            const prop = c.node.children('property').find((p) => p.argText(0) === 'Reference');
            if (prop) prop.items[2] = c.to;
          }
        });
      }
    });
  }
}

export interface ReferenceProblems {
  /** 同一個參考編號、同一個單元出現多次。 */
  duplicates: { ref: string; unit: number; nodes: SList[] }[];
  unannotated: SList[];
  /** 同一個參考編號卻使用不同的庫符號。 */
  libMismatch: { ref: string; libIds: string[] }[];
}

/** 檢查整個階層的參考編號：重複、未註記、同編號不同型號。 */
export function findReferenceProblems(design: Design): ReferenceProblems {
  const bySlot = new Map<string, Entry[]>();
  const byRef = new Map<string, Entry[]>();
  const unannotated: SList[] = [];
  for (const e of collect(design)) {
    if (e.num === undefined) {
      unannotated.push(e.node);
      continue;
    }
    const slot = `${e.ref}|${(e.shape?.unitCount ?? 1) > 1 ? e.unit : 0}`;
    for (const [m, k] of [[bySlot, slot], [byRef, e.ref]] as const) {
      let a = m.get(k);
      if (!a) m.set(k, (a = []));
      a.push(e);
    }
  }
  const duplicates = [...bySlot.values()].filter((l) => l.length > 1).map((l) => ({ ref: l[0]!.ref, unit: l[0]!.unit, nodes: l.map((e) => e.node) }));
  const libMismatch = [...byRef.entries()]
    .filter(([, l]) => new Set(l.map((e) => e.libId)).size > 1)
    .map(([ref, l]) => ({ ref, libIds: [...new Set(l.map((e) => e.libId))] }));
  return { duplicates, unannotated, libMismatch };
}
