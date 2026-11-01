import { extractSymbol, readSymbolInstance, type SList } from '@webos/eda-core';
import { instanceRef, type Design } from './design';

/** BOM 的一個元件（每個參考編號一筆；多單元符號只算一次）。 */
export interface BomComponent {
  ref: string;
  /** 欄位（Reference、Value、Footprint、Datasheet、Description 與自訂欄位）。 */
  fields: Map<string, string>;
  libId: string;
  sheetPath: string;
  dnp: boolean;
  inBom: boolean;
  onBoard: boolean;
  excludeFromSim: boolean;
  node: SList;
}

/** KiCad 的自然排序（`R2` < `R10`）。 */
export function naturalCompare(a: string, b: string): number {
  const ra = a.match(/\d+|\D+/g) ?? [];
  const rb = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
    const x = ra[i]!;
    const y = rb[i]!;
    if (/^\d/.test(x) && /^\d/.test(y)) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
    } else if (x !== y) {
      // 不分大小寫（轉大寫後比較：`Solarpower1` 在 `SW1` 之前、`LEDA` 在 `LED_` 之前，與 kicad-cli 相同）
      const lx = x.toUpperCase();
      const ly = y.toUpperCase();
      if (lx !== ly) return lx < ly ? -1 : 1;
      return x < y ? -1 : 1;
    }
  }
  return ra.length - rb.length;
}

/** 蒐集整個階層的元件：略過電源符號與虛擬符號（`#` 開頭）、`in_bom no`。 */
export function collectComponents(design: Design, opts: { includeNotInBom?: boolean } = {}): BomComponent[] {
  const byRef = new Map<string, BomComponent>();
  for (const inst of design.sheets) {
    for (const node of inst.doc.symbolNodes()) {
      const s = readSymbolInstance(node);
      const { ref } = instanceRef(s, inst);
      const def = inst.doc.libSymbolNode(s.libName ?? s.libId) ?? inst.doc.libSymbolNode(s.libId);
      const shape = def ? extractSymbol(def) : undefined;
      if (ref.startsWith('#') || (shape && shape.power !== 'none')) continue;
      if (!s.inBom && !opts.includeNotInBom) continue;
      if (byRef.has(ref)) continue;
      const fields = new Map(s.properties);
      fields.set('Reference', ref);
      byRef.set(ref, { ref, fields, libId: s.libId, sheetPath: inst.namePath, dnp: s.dnp, inBom: s.inBom, onBoard: s.onBoard, excludeFromSim: s.excludeFromSim, node });
    }
  }
  return [...byRef.values()];
}

export interface BomOptions {
  /** 輸出欄位（預設 kicad-cli 的 `Reference,Value,Footprint,QUANTITY,DNP`）。可用 `QUANTITY`、`ITEM_NUMBER`、`DNP`、`EXCLUDE_FROM_BOM`、`EXCLUDE_FROM_BOARD`、`EXCLUDE_FROM_SIM` 與任何欄位名稱。 */
  fields?: string[];
  /** 欄位標題（預設 `Refs,Value,Footprint,Qty,DNP`）。 */
  labels?: string[];
  /** 欄位值都相同的元件歸成一列；空陣列＝不分組（每個參考編號一列）。 */
  groupBy?: string[];
  sortField?: string;
  sortAsc?: boolean;
  excludeDnp?: boolean;
  /** 參考編號之間的分隔字元（預設 `,`）。 */
  refDelimiter?: string;
  /** 連續編號的範圍符號（預設 `-`；空字串＝不合併範圍）。 */
  refRangeDelimiter?: string;
  includeNotInBom?: boolean;
}

export interface BomRow {
  refs: string[];
  /** 依 `fields` 順序的欄位值（Reference 欄是合併後的字串）。 */
  cells: string[];
  quantity: number;
  components: BomComponent[];
}

export interface Bom {
  fields: string[];
  labels: string[];
  rows: BomRow[];
}

const DEFAULT_FIELDS = ['Reference', 'Value', 'Footprint', 'QUANTITY', 'DNP'];
const DEFAULT_LABELS = ['Refs', 'Value', 'Footprint', 'Qty', 'DNP'];

/** 把排序後的參考編號合成字串，連續 3 個以上的同前綴編號合成 `R1-R3`。 */
export function formatRefs(refs: string[], delimiter = ',', rangeDelimiter = '-'): string {
  if (rangeDelimiter === '') return refs.join(delimiter);
  const parsed = refs.map((r) => {
    const m = /^(.*?)(\d+)$/.exec(r);
    return { r, prefix: m ? m[1]! : r, n: m ? Number(m[2]) : NaN };
  });
  const out: string[] = [];
  for (let i = 0; i < parsed.length; ) {
    let j = i;
    while (j + 1 < parsed.length && !Number.isNaN(parsed[j]!.n) && parsed[j + 1]!.prefix === parsed[i]!.prefix && parsed[j + 1]!.n === parsed[j]!.n + 1) j++;
    if (j - i >= 2) out.push(`${parsed[i]!.r}${rangeDelimiter}${parsed[j]!.r}`);
    else for (let k = i; k <= j; k++) out.push(parsed[k]!.r);
    i = j + 1;
  }
  return out.join(delimiter);
}

const SI: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, R: 1 };

/** 元件值的數值（`4.7k`＝4700、`100nF`＝1e-7、`4k7`＝4700；單位字母忽略）；不是數值回傳 undefined。 */
export function componentValue(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  const m = /^([+-]?\d*\.?\d+)\s*([pnuµμmkKMGR]?)(\d*)/.exec(t);
  if (!m) return undefined;
  const mult = m[2] ? SI[m[2]]! : 1;
  const base = m[3] && m[2] ? Number(`${m[1]}.${m[3]}`) : Number(m[1]);
  return base * mult;
}

/** 值欄位的排序：兩邊都是數值時比數值，否則自然排序（與 kicad-cli 以數值排序元件值一致）。 */
export function compareValues(a: string, b: string): number {
  const x = componentValue(a);
  const y = componentValue(b);
  if (x !== undefined && y !== undefined && x !== y) return x - y;
  if (x !== undefined && y === undefined) return -1;
  if (x === undefined && y !== undefined) return 1;
  return naturalCompare(a, b);
}

function fieldValue(c: BomComponent, name: string): string {
  switch (name) {
    case 'DNP':
      return c.dnp ? 'DNP' : '';
    case 'EXCLUDE_FROM_BOM':
      return c.inBom ? '' : 'Excluded from BOM';
    case 'EXCLUDE_FROM_BOARD':
      return c.onBoard ? '' : 'Excluded from board';
    case 'EXCLUDE_FROM_SIM':
      return c.excludeFromSim ? 'Excluded from simulation' : '';
    default: {
      const v = c.fields.get(name) ?? '';
      // `~` 是 KiCad 的「空」標記
      return v === '~' ? '' : v;
    }
  }
}

/** 建立 BOM（與 `kicad-cli sch export bom` 同樣的欄位、分組與排序規則）。 */
export function buildBom(design: Design, opts: BomOptions = {}): Bom {
  const fields = (opts.fields ?? DEFAULT_FIELDS).map((f) => f.replace(/^\$\{(.*)\}$/, '$1'));
  const labels = opts.labels ?? (opts.fields ? fields : DEFAULT_LABELS);
  const groupBy = opts.groupBy ?? [];
  const comps = collectComponents(design, { includeNotInBom: opts.includeNotInBom }).filter((c) => !(opts.excludeDnp && c.dnp));
  const groups = new Map<string, BomComponent[]>();
  for (const c of comps) {
    const k = groupBy.length === 0 ? `ref:${c.ref}` : groupBy.map((f) => fieldValue(c, f)).join('\u0001');
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(c);
  }
  const rows: BomRow[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => naturalCompare(a.ref, b.ref));
    const first = g[0]!;
    const refs = g.map((c) => c.ref);
    const cells = fields.map((f) => {
      if (f === 'Reference') return formatRefs(refs, opts.refDelimiter ?? ',', opts.refRangeDelimiter ?? '-');
      if (f === 'QUANTITY') return String(g.length);
      if (f === 'ITEM_NUMBER') return '';
      // 群組的 DNP／排除旗標：只要有一個成員有就標示
      if (f === 'DNP' || f.startsWith('EXCLUDE_FROM_')) return g.map((c) => fieldValue(c, f)).find((v) => v !== '') ?? '';
      // 沒有用來分組的欄位：成員的值不同時以逗號列出所有不同的值（排序後）
      if (!groupBy.includes(f) && g.length > 1) return [...new Set(g.map((c) => fieldValue(c, f)))].filter((v) => v !== '').sort().join(',');
      return fieldValue(first, f);
    });
    rows.push({ refs, cells, quantity: g.length, components: g });
  }
  const sortField = opts.sortField ?? 'Reference';
  const si = fields.indexOf(sortField);
  const keyOf = (r: BomRow): string => (sortField === 'Reference' ? r.refs[0]! : si >= 0 ? r.cells[si]! : fieldValue(r.components[0]!, sortField));
  rows.sort((a, b) => (opts.sortAsc === false ? -1 : 1) * (sortField === 'Value' ? compareValues(keyOf(a), keyOf(b)) : naturalCompare(keyOf(a), keyOf(b))));
  const ii = fields.indexOf('ITEM_NUMBER');
  if (ii >= 0) rows.forEach((r, i) => (r.cells[ii] = String(i + 1)));
  return { fields, labels, rows };
}

export interface CsvOptions {
  fieldDelimiter?: string;
  stringDelimiter?: string;
  /** 保留標題列（預設 true）。 */
  header?: boolean;
}

/** BOM → CSV（欄位值一律用 `stringDelimiter` 包住，與 kicad-cli 相同）。 */
export function bomToCsv(bom: Bom, o: CsvOptions = {}): string {
  const d = o.fieldDelimiter ?? ',';
  const q = o.stringDelimiter ?? '"';
  const esc = (s: string): string => (q === '' ? s : `${q}${s.split(q).join(q + q)}${q}`);
  const clean = (s: string): string => s.replace(/[\t\r\n]+/g, ' ');
  const lines: string[] = [];
  if (o.header !== false) lines.push(bom.labels.map((l) => esc(l)).join(d));
  for (const r of bom.rows) lines.push(r.cells.map((c) => esc(clean(c))).join(d));
  return lines.join('\n') + '\n';
}
