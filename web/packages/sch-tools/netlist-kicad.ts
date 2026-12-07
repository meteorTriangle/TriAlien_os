// KiCad 10.0.8 `kicad-cli sch export netlist` 的 KiCad 格式：S-expression（`kicadsexpr`）與 XML（`kicadxml`）。
// 兩者在 KiCad 內共用同一棵節點樹（XNODE）：屬性在 XML 是屬性、在 S-expression 是 `(名稱 "值")` 子節點，
// 文字內容在 S-expression 接在屬性後面。這裡同樣先建節點樹，再各自序列化。
// 與 kicad-cli 的比對見 `netlist-formats.oracle.test.ts`（12 個官方示範專案逐字比對，檔頭日期與來源路徑除外）。
import { extractSymbol, list, readSymbolInstance, serialize, unescapeLabel, type Node, type SList, type SchSymbolInstance } from '@webos/eda-core';
import type { SchConnectivity } from '@webos/eda-core';
import type { Design, SheetInst } from './design';
import { instanceRef } from './design';
import { designConnectivity } from './design-connectivity';
import { effectivePages, compareNatural, type NetlistFormatOptions } from './netlist-formats';

export interface KicadNetlistOptions extends NetlistFormatOptions {
  /** 專案的 `sym-lib-table`（`libraries` 區段；沒有就是空的）。 */
  symLibTable?: { name: string; uri: string }[];
}

interface XNode {
  name: string;
  attrs?: [string, string][];
  /** 文字內容。`undefined` 與空字串在 XML 都寫成自閉合，在 S-expression 空字串寫成 `""`。 */
  text?: string;
  kids?: XNode[];
}

const node = (name: string, attrs: [string, string][] = [], kids: XNode[] = [], text?: string): XNode => ({ name, attrs, kids, text });
const leaf = (name: string, text: string): XNode => ({ name, text });
/** `~` 代表沒有（資料手冊欄位）。 */
const noTilde = (s: string): string => (s === '~' ? '' : s);

// ───────────── 節點樹 → S-expression ─────────────

function toList(n: XNode): SList {
  const args: Node[] = [];
  for (const [k, v] of n.attrs ?? []) args.push(list(k, v));
  // tstamps 在 S-expression 是一串字串（各單元一個），在 XML 是以空白分隔的一段文字
  if (n.name === 'tstamps' && n.text !== undefined) args.push(...n.text.split(' '));
  else if (n.text !== undefined && n.text !== '') args.push(n.text);
  for (const k of n.kids ?? []) args.push(toList(k));
  return list(n.name, ...args);
}

// ───────────── 節點樹 → XML ─────────────

const xmlText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** 屬性值：另外跳脫引號與換行、tab（`&#xA;`）。 */
const xmlAttr = (s: string): string => xmlText(s).replace(/"/g, '&quot;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;').replace(/\t/g, '&#x9;');

function toXml(n: XNode, depth: number, out: string[]): void {
  const pad = '  '.repeat(depth);
  const attrs = (n.attrs ?? []).map(([k, v]) => ` ${k}="${xmlAttr(v)}"`).join('');
  const kids = n.kids ?? [];
  if (kids.length === 0) {
    if (n.text === undefined || n.text === '') out.push(`${pad}<${n.name}${attrs}/>`);
    else out.push(`${pad}<${n.name}${attrs}>${xmlText(n.text)}</${n.name}>`);
    return;
  }
  out.push(`${pad}<${n.name}${attrs}>`);
  for (const k of kids) toXml(k, depth + 1, out);
  out.push(`${pad}</${n.name}>`);
}


/**
 * libstdc++ 的 `std::sort`（introsort＋插入排序）。KiCad 的單元腳位用它依位置排序，位置相同的腳位（堆疊腳位）
 * 的先後順序取決於演算法本身，所以要照樣實作才能與 kicad-cli 一致。
 */
export function stdSort<T>(items: readonly T[], less: (a: T, b: T) => boolean): T[] {
  const a = items.slice();
  const swap = (i: number, j: number): void => {
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  };
  const unguardedLinearInsert = (last: number): void => {
    const val = a[last]!;
    let l = last;
    while (less(val, a[l - 1]!)) {
      a[l] = a[l - 1]!;
      l--;
    }
    a[l] = val;
  };
  const insertionSort = (first: number, last: number): void => {
    for (let i = first + 1; i < last; i++) {
      if (less(a[i]!, a[first]!)) {
        const val = a[i]!;
        for (let k = i; k > first; k--) a[k] = a[k - 1]!;
        a[first] = val;
      } else unguardedLinearInsert(i);
    }
  };
  const moveMedianToFirst = (result: number, x: number, y: number, z: number): void => {
    if (less(a[x]!, a[y]!)) {
      if (less(a[y]!, a[z]!)) swap(result, y);
      else if (less(a[x]!, a[z]!)) swap(result, z);
      else swap(result, x);
    } else if (less(a[x]!, a[z]!)) swap(result, x);
    else if (less(a[y]!, a[z]!)) swap(result, z);
    else swap(result, y);
  };
  const partition = (first0: number, last0: number, pivot: number): number => {
    let first = first0;
    let last = last0;
    for (;;) {
      while (less(a[first]!, a[pivot]!)) first++;
      last--;
      while (less(a[pivot]!, a[last]!)) last--;
      if (!(first < last)) return first;
      swap(first, last);
      first++;
    }
  };
  const THRESHOLD = 16;
  const introsortLoop = (first: number, last0: number, depth0: number): void => {
    let last = last0;
    let depth = depth0;
    while (last - first > THRESHOLD) {
      if (depth === 0) {
        // 堆積排序後備（深度用完）；穩定結果不重要，直接排序這一段
        const seg = a.slice(first, last).sort((x, y) => (less(x, y) ? -1 : less(y, x) ? 1 : 0));
        for (let k = 0; k < seg.length; k++) a[first + k] = seg[k]!;
        return;
      }
      depth--;
      const mid = first + ((last - first) >> 1);
      moveMedianToFirst(first, first + 1, mid, last - 1);
      const cut = partition(first + 1, last, first);
      introsortLoop(cut, last, depth);
      last = cut;
    }
  };
  if (a.length > 1) {
    introsortLoop(0, a.length, 2 * Math.floor(Math.log2(a.length)));
    if (a.length > THRESHOLD) {
      insertionSort(0, THRESHOLD);
      for (let i = THRESHOLD; i < a.length; i++) unguardedLinearInsert(i);
    } else insertionSort(0, a.length);
  }
  return a;
}

// ───────────── 資料 ─────────────

const byteCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

interface PlacedComp {
  sheet: SheetInst;
  sym: SchSymbolInstance;
  ref: string;
  unit: number;
}

/** 名稱「跳脫」（`{slash}` 等）還原後的腳位名稱；`~` 代表沒有名稱。 */
const shownPinName = (name: string): string => (name === '~' ? '' : name);

function titleBlock(sheet: SheetInst): XNode {
  const tb = sheet.doc.root.child('title_block');
  const text = (k: string): string => tb?.text(k) ?? '';
  const comments: XNode[] = [];
  for (let i = 1; i <= 9; i++) {
    const c = tb?.children('comment').find((x) => x.num('', 0) === i || Number(x.argText(0)) === i);
    comments.push(node('comment', [['number', String(i)], ['value', c?.argText(1) ?? '']]));
  }
  return node('title_block', [], [leaf('title', text('title')), leaf('company', text('company')), leaf('rev', text('rev')), leaf('date', text('date')), leaf('source', sheet.file.replace(/^.*[\\/]/, '')), ...comments]);
}

/** 圖紙路徑（元件的 `sheetpath`）：`/` 或 `/<圖紙 uuid>/…/`。 */
const sheetTstamps = (instancePath: string): string => {
  const parts = instancePath.split('/').filter(Boolean).slice(1);
  return parts.length === 0 ? '/' : `/${parts.join('/')}/`;
};

export interface KicadNetlist {
  root: XNode;
}

export function buildKicadNetlist(design: Design, opts: KicadNetlistOptions = {}, format: 'sexpr' | 'xml' = 'xml'): XNode {
  const pageOf = effectivePages(design);
  const sheets = design.sheets.slice().sort((a, b) => compareNatural(pageOf.get(a.instancePath) ?? '', pageOf.get(b.instancePath) ?? '') || a.index - b.index);
  const full = designConnectivity(design, { includeOffBoard: true });

  // 設計標頭
  const header = node('design', [], [
    leaf('source', opts.source ?? design.rootFile),
    leaf('date', opts.date ?? new Date().toISOString().slice(0, 19)),
    leaf('tool', 'Eeschema 10.0.8'),
    ...sheets.map((s) => node('sheet', [['number', pageOf.get(s.instancePath) ?? ''], ['name', s.namePath], ['tstamps', sheetTstamps(s.instancePath)]], [titleBlock(s)])),
  ]);

  // 元件：圖紙依頁碼，同一張圖紙內依參考編號（自然排序、不分大小寫）；多單元符號只列一次
  const comps: XNode[] = [];
  const libparts = new Map<string, { lib: string; part: string; node: SList; sheet: SheetInst }>();
  const usedLibs = new Set<string>();
  const offBoardRefs = new Set<string>();
  for (const sheet of sheets) {
    const placed: PlacedComp[] = [];
    for (const n of sheet.doc.symbolNodes()) {
      const sym = readSymbolInstance(n);
      const { ref, unit } = instanceRef(sym, sheet);
      if (ref.startsWith('#')) continue;
      // S-expression 版（KiCad 的「給電路板用」格式）不列「不輸出到電路板」的符號，網路裡也沒有它們的腳位（但 libparts 仍包含它們的零件）；XML 版全部列出（kicad-cli 實測）
      if (format === 'sexpr' && !sym.onBoard) offBoardRefs.add(ref);
      placed.push({ sheet, sym, ref, unit });
    }
    const byRef = new Map<string, PlacedComp[]>();
    for (const p of placed) (byRef.get(p.ref) ?? byRef.set(p.ref, []).get(p.ref)!).push(p);
    const refs = [...byRef.keys()].sort((a, b) => compareNatural(a, b, true) || byteCompare(a, b));
    for (const ref of refs) {
      // 同一個參考編號的多個單元：uuid 最小的是主符號（欄位取自它），其餘依檔案順序，tstamps 先列其餘、最後才是主符號
      const inFile = byRef.get(ref)!;
      let primary = inFile[0]!;
      const extras: PlacedComp[] = [];
      for (const p of inFile.slice(1)) {
        if (byteCompare(primary.sym.uuid ?? '', p.sym.uuid ?? '') > 0) {
          extras.push(primary);
          primary = p;
        } else extras.push(p);
      }
      const units = inFile.slice().sort((a, b) => a.unit - b.unit);
      const comp = componentNode(primary, units, [...extras, primary], sheet, full, libparts, usedLibs); // 元件不列也要登記它的 libpart
      if (!offBoardRefs.has(ref)) comps.push(comp);
    }
  }

  // libparts：依（庫、名稱）位元組排序
  const parts = [...libparts.values()].sort((a, b) => byteCompare(a.lib, b.lib) || byteCompare(a.part, b.part)).map((p) => libpartNode(p.lib, p.part, p.node));

  // libraries：用到的庫在專案 sym-lib-table 裡的項目
  const libs = (opts.symLibTable ?? []).filter((e) => usedLibs.has(e.name)).sort((a, b) => byteCompare(a.name, b.name));
  const libraries = node('libraries', [], libs.map((e) => node('library', [['logical', e.name]], [leaf('uri', e.uri)])));

  // S-expression 版在 components 後面多了空的 groups 與 variants
  const extra = format === 'sexpr' ? [node('groups'), node('variants')] : [];
  return node('export', [['version', 'E']], [header, node('components', [], comps), ...extra, node('libparts', [], parts), libraries, netsNode(full, design, format === 'xml', offBoardRefs)]);
}

function componentNode(primary: PlacedComp, units: PlacedComp[], stampOrder: PlacedComp[], sheet: SheetInst, full: SchConnectivity, libparts: Map<string, { lib: string; part: string; node: SList; sheet: SheetInst }>, usedLibs: Set<string>): XNode {
  const { sym, ref } = primary;
  // 必要欄位的名稱不分大小寫（`DESCRIPTION` 就是 Description）
  const rawProps = sym.node.children('property').map((p): [string, string] => [p.argText(0) ?? '', p.argText(1) ?? '']);
  const MANDATORY = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'];
  const canonical = (k: string): string | undefined => MANDATORY.find((m) => m.toLowerCase() === k.toLowerCase());
  const mandatoryValue = new Map<string, string>();
  for (const [k, v] of rawProps) {
    const c = canonical(k);
    if (c !== undefined) mandatoryValue.set(c, v); // 後面的覆蓋前面的（`DESCRIPTION` 蓋掉空的 `Description`）
  }
  const get = (k: string): string => (k === 'Datasheet' ? noTilde(mandatoryValue.get(k) ?? '') : k === 'Description' ? (mandatoryValue.get(k) ?? '').trim() : (mandatoryValue.get(k) ?? ''));
  // 符號有 `lib_name`（庫裡的名稱與放置時不同）時，KiCad 用它當零件名稱，庫別名是空的
  const libId = sym.libId;
  const colon = libId.indexOf(':');
  const lib = sym.libName !== undefined ? '' : colon < 0 ? '' : libId.slice(0, colon);
  const part = sym.libName !== undefined ? sym.libName : colon < 0 ? libId : libId.slice(colon + 1);
  usedLibs.add(lib);
  const libNode = sheet.doc.libSymbolNode(sym.libName ?? libId) ?? sheet.doc.libSymbolNode(libId);
  const libProps = libNode ? new Map(libNode.children('property').map((p) => [p.argText(0) ?? '', p.argText(1) ?? ''])) : new Map<string, string>();
  const key = `${lib}\u0000${part}`;
  if (libNode && !libparts.has(key)) libparts.set(key, { lib, part, node: libNode, sheet });

  const custom: [string, string][] = rawProps.filter(([k]) => canonical(k) === undefined);
  const kids: XNode[] = [leaf('value', get('Value'))];
  if (get('Footprint') !== '') kids.push(leaf('footprint', get('Footprint')));
  if (get('Datasheet') !== '') kids.push(leaf('datasheet', get('Datasheet')));
  if (get('Description') !== '') kids.push(leaf('description', get('Description')));
  kids.push(node('fields', [], [...custom.map(([k, v]) => ({ name: 'field', attrs: [['name', k]] as [string, string][], text: v })), ...(['Footprint', 'Datasheet', 'Description'] as const).map((k) => ({ name: 'field', attrs: [['name', k]] as [string, string][], text: get(k) }))]));
  kids.push(node('libsource', [['lib', lib], ['part', part], ['description', libProps.get('Description') ?? '']]));
  for (const [k, v] of custom) kids.push(node('property', [['name', k], ['value', v]]));
  kids.push(node('property', [['name', 'Sheetname'], ['value', sheetName(sheet)]]));
  kids.push(node('property', [['name', 'Sheetfile'], ['value', sheet.file.replace(/^.*[\\/]/, '')]]));
  // 圖紙自己的其他欄位（父圖裡 `(sheet …)` 的使用者欄位）
  for (const p of sheet.sheetNode?.children('property') ?? []) {
    const k = p.argText(0) ?? '';
    if (k !== 'Sheetname' && k !== 'Sheetfile') kids.push(node('property', [['name', k], ['value', p.argText(1) ?? '']]));
  }
  if (!sym.inBom) kids.push(node('property', [['name', 'exclude_from_bom']]));
  if (!sym.onBoard) kids.push(node('property', [['name', 'exclude_from_board']]));
  if (sym.dnp) kids.push(node('property', [['name', 'dnp']]));
  const kw = libProps.get('ki_keywords');
  if (kw !== undefined && kw !== '') kids.push(node('property', [['name', 'ki_keywords'], ['value', kw]]));
  const fp = libProps.get('ki_fp_filters');
  if (fp !== undefined && fp !== '') kids.push(node('property', [['name', 'ki_fp_filters'], ['value', fp]]));
  kids.push(node('sheetpath', [['names', sheet.namePath], ['tstamps', sheetTstamps(sheet.instancePath)]]));
  kids.push(leaf('tstamps', stampOrder.map((u) => u.sym.uuid ?? '').join(' ')));
  // 單元：名稱 A、B…；腳位依符號庫內的順序（含各單元共用的腳位）
  const shape = libNode ? extractSymbol(libNode) : undefined;
  void full;
  const unitNodes = units.map((u) => {
    // 腳位依位置排序：x 由小到大，同一個 x 由上到下（符號庫座標 y 向上，所以 y 由大到小）
    const nm = (v: number): number => Math.round(v * 1e6);
    const pins = stdSort(shape ? shape.pins.filter((p) => (p.unit === 0 || p.unit === u.unit) && (p.bodyStyle === 0 || p.bodyStyle === (u.sym.bodyStyle || 1))) : [], (a, b) => nm(a.at.x) < nm(b.at.x) || (nm(a.at.x) === nm(b.at.x) && nm(a.at.y) > nm(b.at.y)));
    return node('unit', [['name', unitLetter(u.unit)]], [node('pins', [], pins.map((p) => node('pin', [['num', p.number]])))]);
  });
  kids.push(node('units', [], unitNodes));
  return node('comp', [['ref', ref]], kids);
}

function unitLetter(unit: number): string {
  let n = unit;
  let s = '';
  while (n > 0) {
    n--;
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  }
  return s;
}

/** `Sheetname` 屬性：根圖是專案名稱，子圖是圖紙名稱。 */
function sheetName(sheet: SheetInst): string {
  if (sheet.depth === 0) return sheet.file.replace(/^.*[\\/]/, '').replace(/\.kicad_sch$/, '');
  return sheet.namePath.split('/').filter(Boolean).pop() ?? '';
}

function libpartNode(lib: string, part: string, libNode: SList): XNode {
  const shape = extractSymbol(libNode);
  const props = shape.properties;
  const get = (k: string): string => (k === 'Datasheet' ? noTilde(props.get(k) ?? '') : (props.get(k) ?? ''));
  const kids: XNode[] = [];
  if (get('Description') !== '') kids.push(leaf('description', get('Description')));
  if (get('Datasheet') !== '') kids.push(leaf('docs', get('Datasheet')));
  const filters = get('ki_fp_filters').split(/\s+/).filter(Boolean);
  if (filters.length > 0) kids.push(node('footprints', [], filters.map((f) => leaf('fp', f))));
  const mandatory = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'];
  const extra: [string, string][] = libNode.children('property').map((p): [string, string] => [p.argText(0) ?? '', p.argText(1) ?? '']).filter(([k]) => !mandatory.includes(k) && !k.startsWith('ki_'));
  kids.push(node('fields', [], [...mandatory.map((k) => ({ name: 'field', attrs: [['name', k]] as [string, string][], text: get(k) })), ...extra.map(([k, v]) => ({ name: 'field', attrs: [['name', k]] as [string, string][], text: v }))]));
  // 腳位：依腳號、去重
  const seen = new Set<string>();
  const pins = shape.pins
    .filter((p) => (seen.has(p.number) ? false : (seen.add(p.number), true)))
    .sort((a, b) => compareNatural(a.number, b.number));
  if (pins.length > 0) kids.push(node('pins', [], pins.map((p) => node('pin', [['num', p.number], ['name', shownPinName(p.name)], ['type', p.type]]))));
  return node('libpart', [['lib', lib], ['part', part]], kids);
}

/** XML 版的網路名稱還原跳脫（`{slash}` → `/`）並以還原後的名稱排序；S-expression 版保留跳脫。 */
function netsNode(full: SchConnectivity, design: Design, unescape: boolean, skipRefs: ReadonlySet<string>): XNode {
  const rules = netClassRules(design);
  const rename = (name: string): string => (unescape ? unescapeLabel(name) : name);
  type Entry = { name: string; pins: SchConnectivity['nets'][number]['pins'] };
  const entries: Entry[] = full.nets
    .filter((n) => n.name !== '')
    .map((n) => ({ name: rename(n.name), pins: n.pins.filter((p) => !skipRefs.has(p.ref)).sort((a, b) => byteCompare(a.ref, b.ref) || byteCompare(a.number, b.number)) }));
  // 只有標籤、沒有元件腳位的網路不輸出，但仍佔一個網路編號
  for (const name of full.pinlessNets) entries.push({ name: rename(name), pins: [] });
  entries.sort((a, b) => compareNatural(a.name, b.name));
  const out: XNode[] = [];
  entries.forEach((n, i) => {
    if (n.pins.length === 0) return;
    out.push(
      node('net', [['code', String(i + 1)], ['name', n.name], ['class', netClassOf(n.name, rules)]],
        n.pins.map((p) => {
          const fn = shownPinName(p.name);
          const attrs: [string, string][] = [['ref', p.ref], ['pin', p.number]];
          if (fn !== '') attrs.push(['pinfunction', `${fn}_${p.number}`.replace(/ /g, '_')]);
          attrs.push(['pintype', p.noConnect ? `${p.type}+no_connect` : p.type]);
          return node('node', attrs);
        }),
      ),
    );
  });
  return node('nets', [], out);
}

interface NetClassRules {
  patterns: { netclass: string; pattern: string }[];
  /** 類別名稱 → 優先權（數字小的優先；Default 最大）。 */
  priority: Map<string, number>;
  /** 網路名稱 → 類別（`netclass_assignments`）。 */
  assignments: Map<string, string>;
}

function netClassRules(design: Design): NetClassRules {
  const out: NetClassRules = { patterns: [], priority: new Map(), assignments: new Map() };
  const pats = design.project?.get('net_settings', 'netclass_patterns');
  if (Array.isArray(pats)) {
    for (const p of pats) {
      if (!(p instanceof Map)) continue;
      const netclass = p.get('netclass');
      const pattern = p.get('pattern');
      if (typeof netclass === 'string' && typeof pattern === 'string') out.patterns.push({ netclass, pattern });
    }
  }
  const classes = design.project?.get('net_settings', 'classes');
  if (Array.isArray(classes)) {
    for (const c of classes) {
      if (!(c instanceof Map)) continue;
      const name = c.get('name');
      const priority = c.get('priority');
      if (typeof name === 'string') out.priority.set(name, typeof priority === 'number' ? priority : Number.MAX_SAFE_INTEGER);
    }
  }
  const asg = design.project?.get('net_settings', 'netclass_assignments');
  if (asg instanceof Map) for (const [k, v] of asg) if (typeof v === 'string') out.assignments.set(k, v);
  return out;
}

/** 樣式比對（KiCad 的 `EDA_COMBINED_MATCHER`）：萬用字元（`*`、`?`，整個名稱）或正規表示式（整個名稱）。 */
function patternMatches(pattern: string, name: string): boolean {
  const wild = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  if (wild.test(name)) return true;
  try {
    return new RegExp(`^(?:${pattern})$`).test(name);
  } catch {
    return false;
  }
}

/** 網路所屬的類別：先看明確指定，再看樣式（同時符合多個時優先權數字最小的、同優先權取先列出的），都沒有就是 Default。 */
function netClassOf(name: string, rules: NetClassRules): string {
  const direct = rules.assignments.get(name);
  if (direct !== undefined) return direct;
  let best: { netclass: string; priority: number } | undefined;
  for (const p of rules.patterns) {
    if (!patternMatches(p.pattern, name)) continue;
    const priority = rules.priority.get(p.netclass) ?? Number.MAX_SAFE_INTEGER;
    if (!best || priority < best.priority) best = { netclass: p.netclass, priority };
  }
  return best?.netclass ?? 'Default';
}

export function kicadSexprNetlist(design: Design, opts: KicadNetlistOptions = {}): string {
  return serialize(toList(buildKicadNetlist(design, opts, 'sexpr')));
}

export function kicadXmlNetlist(design: Design, opts: KicadNetlistOptions = {}): string {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>'];
  toXml(buildKicadNetlist(design, opts, 'xml'), 0, out);
  return out.join('\n') + '\n';
}
