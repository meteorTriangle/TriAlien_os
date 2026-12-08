// 封裝精靈（14-E，D14-13）的共用部分：參數頁、型別、檢查訊息、建構訊息與封裝產生器。
// 只依 KiCad 10.0.8 精靈的輸出（scripts/kicad10-ui/dialogs/fpwizard-oracle.py 在容器內跑出的 497 組參數）
// 重新寫成 TypeScript，沒有參考 KiCad 的精靈原始碼。訊息格式、參數預設值與檢查都由輸出比對而來。
import { SList, list, newUuid, sym } from '@webos/eda-core';

export type ParamType = 'mm' | 'integer' | 'bool' | 'string' | 'degrees';

export interface ParamDef {
  page: string;
  name: string;
  type: ParamType;
  /** 預設值的文字（KiCad 參數表顯示的樣子，例如 `1.27`、`5`、`1.0`）。 */
  value: string;
  hint?: string;
  /** 參數表的「Designator」（KiCad 的精靈圖例上的代號，例如 `e`、`X1`）。 */
  designator?: string;
}

/** Python 的 float（錯誤訊息裡的上下限依型別印成 `7.0` 或 `7`）。 */
export class PyFloat {
  constructor(readonly v: number) {}
}

export const pf = (v: number): PyFloat => new PyFloat(v);

/** Python repr：float 一律帶小數點（7.0）、極小／極大值用指數；int 照印。 */
export function pyRepr(n: number | PyFloat): string {
  if (!(n instanceof PyFloat)) return String(Math.trunc(n));
  const v = n.v;
  if (Number.isInteger(v) && Math.abs(v) < 1e16) return v.toFixed(1);
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-4 || a >= 1e16)) {
    const [m, e] = v.toExponential().split('e');
    const ex = Number(e);
    return `${m}e${ex < 0 ? '-' : '+'}${String(Math.abs(ex)).padStart(2, '0')}`;
  }
  return String(v);
}

/** Python 字串的 repr（單引號；字串含單引號而沒有雙引號時改用雙引號）。 */
export function pyStr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = '';
  for (const ch of s) {
    if (ch === '\\') out += '\\\\';
    else if (ch === q) out += '\\' + q;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\r') out += '\\r';
    else out += ch;
  }
  return q + out + q;
}

const key = (page: string, name: string): string => `${page}\u0000${name}`;

const TRUE_TEXT = new Set(['1', 'true', 'True', 'TRUE', 'yes', 'y', 't']);

/** 精靈的參數值（以文字保存）與檢查錯誤。 */
export class Params {
  private readonly vals = new Map<string, string>();
  readonly errors = new Map<string, string[]>();

  constructor(readonly defs: readonly ParamDef[]) {
    for (const d of defs) this.vals.set(key(d.page, d.name), d.value);
  }

  def(page: string, name: string): ParamDef {
    const d = this.defs.find((x) => x.page === page && x.name === name);
    if (!d) throw new Error(`no parameter ${page}/${name}`);
    return d;
  }

  raw(page: string, name: string): string {
    return this.vals.get(key(page, name)) ?? this.def(page, name).value;
  }

  set(page: string, name: string, value: string): void {
    this.def(page, name);
    this.vals.set(key(page, name), value.trim());
  }

  pages(): string[] {
    return [...new Set(this.defs.map((d) => d.page))];
  }

  num(page: string, name: string): number {
    const v = Number(this.raw(page, name));
    return Number.isFinite(v) ? v : 0;
  }

  /** mm 參數（mm）。 */
  mm(page: string, name: string): number {
    return this.num(page, name);
  }

  int(page: string, name: string): number {
    return Math.trunc(this.num(page, name));
  }

  bool(page: string, name: string): boolean {
    return TRUE_TEXT.has(this.raw(page, name));
  }

  str(page: string, name: string): string {
    return this.raw(page, name);
  }

  /** 型別檢查：數字型別要能轉成數字、integer 要是整數。 */
  checkTypes(): void {
    for (const d of this.defs) {
      const r = this.raw(d.page, d.name);
      if (d.type === 'mm' || d.type === 'degrees') {
        if (r === '' || !Number.isFinite(Number(r))) this.error(d.page, d.name, `value '${r}' is not a number`);
      } else if (d.type === 'integer') {
        if (r === '' || !Number.isInteger(Number(r))) this.error(d.page, d.name, `value '${r}' is not an integer`);
      }
    }
  }

  error(page: string, name: string, msg: string): void {
    const k = key(page, name);
    const list = this.errors.get(k) ?? [];
    list.push(msg);
    this.errors.set(k, list);
  }

  private say(page: string, name: string, text: string, info?: string): false {
    this.error(page, name, `value '${this.raw(page, name)}' ${text}${info ? ` (${info})` : ''}`);
    return false;
  }

  min(page: string, name: string, lo: number | PyFloat, info?: string): boolean {
    const v = this.num(page, name);
    const b = lo instanceof PyFloat ? lo.v : lo;
    return v < b ? this.say(page, name, `is below minimum (${pyRepr(lo)})`, info) : true;
  }

  max(page: string, name: string, hi: number | PyFloat, info?: string): boolean {
    const v = this.num(page, name);
    const b = hi instanceof PyFloat ? hi.v : hi;
    return v > b ? this.say(page, name, `is above maximum (${pyRepr(hi)})`, info) : true;
  }

  multiple(page: string, name: string, m: number, info?: string): boolean {
    const v = this.num(page, name);
    return m !== 0 && v % m !== 0 ? this.say(page, name, `is not a multiple of ${pyRepr(m)}`, info) : true;
  }

  hasErrors(): boolean {
    return this.errors.size > 0;
  }

  /** 一個參數的錯誤（沒有時空字串）；KiCad 的參數表在錯誤的格子上顯示。 */
  errorsOf(page: string, name: string): string[] {
    return this.errors.get(key(page, name)) ?? [];
  }

  /** 參數在訊息裡的寫法：mm 帶 `mm`、角度帶 `degrees`、布林 True／False、字串加引號。 */
  shown(d: ParamDef): string {
    const r = this.raw(d.page, d.name);
    switch (d.type) {
      case 'mm':
        return `${r}mm`;
      case 'degrees':
        return `${r}degrees`;
      case 'bool':
        return TRUE_TEXT.has(r) ? 'True' : 'False';
      case 'string':
        return pyStr(r);
      default:
        return r;
    }
  }
}

// ── 封裝產生器 ──

export type XY = [number, number];

/** 輸出用的 mm：四捨五入到 nm，-0 寫成 0。 */
export const r6 = (v: number): number => {
  const x = Math.round(v * 1e6) / 1e6;
  return x === 0 ? 0 : x;
};

/** mm → nm 整數（參數值是十進位小數，四捨五入即為精確值）。 */
export const toNm = (mm: number): number => Math.round(mm * 1e6);

/** Python round()：銀行家捨入（剛好一半時取偶數）。 */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (Math.abs(d - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

/** 以 nm 整數計算後捨入到格點（例如外框 0.01 mm）：回傳 mm。 */
export function roundToGrid(mm: number, grid: number): number {
  const n = Math.round(mm * 1e6 * 1e3) / 1e3; // 去掉 1e-9 級的浮點誤差
  const g = Math.round(grid * 1e6);
  return (roundHalfEven(n / g) * g) / 1e6;
}

export interface TextOpts {
  size?: [number, number];
  thickness?: number | null;
  hide?: boolean;
  justify?: string[];
}

export interface PadOpts {
  number: string;
  type: 'smd' | 'thru_hole' | 'np_thru_hole' | 'connect';
  shape: 'rect' | 'circle' | 'oval' | 'trapezoid' | 'roundrect' | 'custom';
  at: XY;
  angle?: number;
  size: XY;
  drill?: number;
  layers: string[];
  rectDelta?: XY;
  /** `(property pad_prop_heatsink)` 等 */
  property?: string;
  /** 自訂焊盤：`(options …)` 與 `(primitives …)` */
  options?: SList;
  primitives?: SList[];
  /** KiCad 在 SMD／通孔焊盤寫 thermal_bridge_angle 45（熱焊盤散熱片等例外不寫）。 */
  thermalAngle?: number | null;
}

const xy = (head: string, p: XY): SList => list(head, r6(p[0]), r6(p[1]));
const stroke = (w: number): SList => list('stroke', list('width', r6(w)), list('type', sym('default')));

export class FpBuilder {
  name = '';
  reference: { text: string; at: [number, number, number]; layer: string; size: [number, number]; thickness: number | null } = {
    text: 'REF**',
    at: [0, 0, 0],
    layer: 'F.SilkS',
    size: [1, 1],
    thickness: 0.15,
  };
  value: { text: string; at: [number, number, number]; layer: string; size: [number, number]; thickness: number | null } = {
    text: '',
    at: [0, 0, 0],
    layer: 'F.Fab',
    size: [1, 1],
    thickness: 0.15,
  };
  attr: string[] = [];
  descr: string | null = null;
  tags: string | null = null;
  readonly items: SList[] = [];

  constructor(private readonly uuid: () => string = newUuid) {}

  line(a: XY, b: XY, layer: string, width: number): void {
    this.items.push(list('fp_line', xy('start', a), xy('end', b), stroke(width), list('layer', layer), list('uuid', this.uuid())));
  }

  /** 折線：相鄰兩點一條線。 */
  polyline(pts: readonly XY[], layer: string, width: number): void {
    for (let i = 0; i + 1 < pts.length; i++) this.line(pts[i]!, pts[i + 1]!, layer, width);
  }

  rect(a: XY, b: XY, layer: string, width: number, fill: boolean): void {
    this.items.push(
      list('fp_rect', xy('start', a), xy('end', b), stroke(width), list('fill', sym(fill ? 'yes' : 'no')), list('layer', layer), list('uuid', this.uuid())),
    );
  }

  circle(c: XY, end: XY, layer: string, width: number, fill = false): void {
    this.items.push(
      list('fp_circle', xy('center', c), xy('end', end), stroke(width), list('fill', sym(fill ? 'yes' : 'no')), list('layer', layer), list('uuid', this.uuid())),
    );
  }

  arc(start: XY, mid: XY, end: XY, layer: string, width: number): void {
    this.items.push(list('fp_arc', xy('start', start), xy('mid', mid), xy('end', end), stroke(width), list('layer', layer), list('uuid', this.uuid())));
  }

  poly(pts: readonly XY[], layer: string, width: number, fill: boolean): void {
    this.items.push(
      list(
        'fp_poly',
        list('pts', ...pts.map((p) => xy('xy', p))),
        stroke(width),
        list('fill', sym(fill ? 'yes' : 'no')),
        list('layer', layer),
        list('uuid', this.uuid()),
      ),
    );
  }

  text(kind: 'user', text: string, at: [number, number, number], layer: string, o: TextOpts = {}): void {
    this.items.push(list('fp_text', sym(kind), text, list('at', r6(at[0]), r6(at[1]), r6(at[2])), list('layer', layer), list('uuid', this.uuid()), effects(o)));
  }

  pad(o: PadOpts): void {
    const at = o.angle ? list('at', r6(o.at[0]), r6(o.at[1]), r6(o.angle)) : xy('at', o.at);
    const n = list('pad', o.number, sym(o.type), sym(o.shape), at, xy('size', o.size));
    if (o.rectDelta) n.push(xy('rect_delta', o.rectDelta));
    if (o.drill !== undefined) n.push(list('drill', r6(o.drill)));
    if (o.property) n.push(list('property', sym(o.property)));
    n.push(list('layers', ...o.layers));
    if (o.type === 'thru_hole') n.push(list('remove_unused_layers', sym('no')));
    if (o.options) n.push(o.options);
    if (o.primitives) n.push(list('primitives', ...o.primitives));
    const ta = o.thermalAngle === undefined ? 45 : o.thermalAngle;
    if (ta !== null) n.push(list('thermal_bridge_angle', ta));
    n.push(list('uuid', this.uuid()));
    this.items.push(n);
  }

  private property(name: string, p: FpBuilder['reference'], hide: boolean): SList {
    const n = list('property', name, p.text, list('at', r6(p.at[0]), r6(p.at[1]), r6(p.at[2])), list('layer', p.layer));
    if (hide) n.push(list('hide', sym('yes')));
    n.push(list('uuid', this.uuid()), effects({ size: p.size, thickness: p.thickness }));
    return n;
  }

  /** 封裝的 S 式（KiCad 10 存檔的欄位順序；項目還沒依存檔順序排序）。 */
  build(): SList {
    const root = list('footprint', this.name, list('version', 20260206), list('generator', 'pcbnew'), list('generator_version', '10.0'), list('layer', 'F.Cu'));
    if (this.descr !== null) root.push(list('descr', this.descr));
    if (this.tags !== null) root.push(list('tags', this.tags));
    root.push(this.property('Reference', this.reference, false), this.property('Value', this.value, false));
    const blank = { text: '', at: [0, 0, 0] as [number, number, number], layer: 'F.Fab', size: [1.27, 1.27] as [number, number], thickness: null };
    root.push(this.property('Datasheet', blank, true), this.property('Description', blank, true));
    if (this.attr.length) root.push(list('attr', ...this.attr.map((a) => sym(a))));
    root.push(list('duplicate_pad_numbers_are_jumpers', sym('no')));
    root.push(...this.items);
    root.push(list('embedded_fonts', sym('no')));
    return root;
  }
}

function effects(o: TextOpts): SList {
  const size = o.size ?? [1, 1];
  const font = list('font', list('size', r6(size[0]), r6(size[1])));
  if (o.thickness !== undefined && o.thickness !== null) font.push(list('thickness', r6(o.thickness)));
  const e = list('effects', font);
  if (o.justify?.length) e.push(list('justify', ...o.justify.map((j) => sym(j))));
  return e;
}

/** 參數有錯時 KiCad 產生的空封裝（名稱、參考與值都是空字串）。 */
export function emptyFootprint(uuid: () => string = newUuid): SList {
  const b = new FpBuilder(uuid);
  b.reference = { text: '', at: [0, 0, 0], layer: 'F.SilkS', size: [1.27, 1.27], thickness: null };
  b.value = { text: '', at: [0, 0, 0], layer: 'F.Fab', size: [1.27, 1.27], thickness: null };
  return b.build();
}

// ── 精靈 ──

export interface FootprintWizard {
  name: string;
  description: string;
  params: readonly ParamDef[];
  /** 參數檢查（錯誤記在 p.errors）。 */
  check(p: Params): void;
  /** 封裝名稱（Value）。 */
  value(p: Params): string;
  build(p: Params, b: FpBuilder): void;
  /** build 之前要先完成的非同步準備（例如載入 WASM）；沒有時不用呼叫。 */
  prepare?(): Promise<void>;
}

export interface WizardResult {
  /** 封裝（有錯時是空封裝）。 */
  footprint: SList;
  messages: string;
  ok: boolean;
}

/** 依目前參數建封裝；訊息與 KiCad Footprint Wizard 左下的訊息窗相同。 */
export function runWizard(w: FootprintWizard, p: Params, uuid: () => string = newUuid): WizardResult {
  p.errors.clear();
  p.checkTypes();
  if (!p.hasErrors()) w.check(p);
  if (p.hasErrors()) {
    let msg = 'Cannot build footprint: Parameters have errors:\n';
    for (const d of p.defs) {
      const errs = p.errorsOf(d.page, d.name);
      if (!errs.length) continue;
      msg += `['${d.page}']['${d.name}']:\n`;
      for (const e of errs) msg += `\t${e}\n`;
    }
    return { footprint: emptyFootprint(uuid), messages: msg, ok: false };
  }
  const pages = p.pages();
  let msg = 'Building new KiCad FP Wizard footprint with the following parameters:\n';
  msg += `Footprint Wizard Name:        ${w.name}\n`;
  msg += `Footprint Wizard Description: ${w.description}\n`;
  msg += `Pages: ${pages.length}\n`;
  for (const pg of pages) {
    msg += `${pg}\n`;
    for (const d of p.defs) if (d.page === pg) msg += `\t${d.name}: ${p.shown(d)}\n`;
  }
  const b = new FpBuilder(uuid);
  b.name = w.value(p);
  b.value.text = b.name;
  w.build(p, b);
  return { footprint: b.build(), messages: msg, ok: true };
}
