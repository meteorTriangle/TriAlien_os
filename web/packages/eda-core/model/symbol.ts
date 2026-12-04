import type { ParseOptions } from '../sexpr/parse';
import { SList, atomText, list, sym } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { round6 } from '../units';
import { extractSymbol, type SymbolShape } from '../extract/symbol';
import { FORMAT, effectsNode, makePts, setHeader, strokeNode, yesNo } from './base';
import { EdaDocument, parseRoot } from './document';

export type SymFillKind = 'none' | 'outline' | 'background';
export type PinElectricalType = 'input' | 'output' | 'bidirectional' | 'tri_state' | 'passive' | 'free' | 'unspecified' | 'power_in' | 'power_out' | 'open_collector' | 'open_emitter' | 'no_connect';
export type PinGraphicStyle = 'line' | 'inverted' | 'clock' | 'inverted_clock' | 'input_low' | 'clock_low' | 'output_low' | 'edge_clock_high' | 'non_logic';

const pt2 = (head: string, p: Vec2): SList => list(head, round6(p.x), round6(p.y));
const fillNode = (f: SymFillKind): SList => list('fill', list('type', sym(f)));

export const symRect = (a: Vec2, b: Vec2, width = 0.254, fill: SymFillKind = 'background'): SList => list('rectangle', pt2('start', a), pt2('end', b), strokeNode(width), fillNode(fill));
export const symCircle = (center: Vec2, radius: number, width = 0.254, fill: SymFillKind = 'none'): SList => list('circle', pt2('center', center), list('radius', round6(radius)), strokeNode(width), fillNode(fill));
export const symArc = (start: Vec2, mid: Vec2, end: Vec2, width = 0.254, fill: SymFillKind = 'none'): SList => list('arc', pt2('start', start), pt2('mid', mid), pt2('end', end), strokeNode(width), fillNode(fill));
export const symPolyline = (pts: readonly Vec2[], width = 0.254, fill: SymFillKind = 'none'): SList => list('polyline', makePts(pts), strokeNode(width), fillNode(fill));
export const symText = (text: string, at: Vec2, angle = 0, size = 1.27): SList => list('text', text, list('at', round6(at.x), round6(at.y), angle * 10), effectsNode({ size })); // 符號庫文字角度以 0.1° 為單位

export interface PinSpec {
  number: string;
  name: string;
  type?: PinElectricalType;
  style?: PinGraphicStyle;
  at: Vec2;
  /** 朝符號本體的方向：0 → 腳在左側往右延伸。 */
  angle?: number;
  length?: number;
  hidden?: boolean;
  alternates?: { name: string; type: PinElectricalType; style?: PinGraphicStyle }[];
  nameSize?: number;
  numberSize?: number;
}

export function symPin(p: PinSpec): SList {
  const n = list('pin', sym(p.type ?? 'passive'), sym(p.style ?? 'line'), list('at', round6(p.at.x), round6(p.at.y), p.angle ?? 0), list('length', p.length ?? 2.54));
  if (p.hidden) n.push(list('hide', yesNo(true)));
  n.push(list('name', p.name, effectsNode({ size: p.nameSize ?? 1.27 })), list('number', p.number, effectsNode({ size: p.numberSize ?? 1.27 })));
  for (const a of p.alternates ?? []) n.push(list('alternate', a.name, sym(a.type), sym(a.style ?? 'line')));
  return n;
}

export interface UnitSpec {
  /** 單元編號（從 1）；0 = 所有單元共用。 */
  unit: number;
  /** body style：1 = 一般，2 = De Morgan，0 = 共用。 */
  bodyStyle?: number;
  graphics?: SList[];
  pins?: SList[];
  name?: string;
}

export interface SymbolSpec {
  name: string;
  reference?: string;
  value?: string;
  footprint?: string;
  datasheet?: string;
  description?: string;
  keywords?: string;
  power?: 'global' | 'local';
  pinNamesOffset?: number;
  hidePinNames?: boolean;
  hidePinNumbers?: boolean;
  inBom?: boolean;
  onBoard?: boolean;
  /** 衍生符號：指向父符號名稱。 */
  extends?: string;
  units?: UnitSpec[];
  /** 額外欄位（名稱 → 值）。 */
  fields?: Record<string, string>;
}

/** 建立 `(symbol …)` 節點（KiCad 10 欄位順序）。 */
export function buildSymbol(s: SymbolSpec): SList {
  const n = list('symbol', s.name);
  if (s.extends) n.push(list('extends', s.extends));
  if (s.power) n.push(list('power', sym(s.power)));
  if (s.hidePinNumbers) n.push(list('pin_numbers', list('hide', yesNo(true))));
  if (s.pinNamesOffset !== undefined || s.hidePinNames) {
    const pn = list('pin_names');
    if (s.pinNamesOffset !== undefined) pn.push(list('offset', s.pinNamesOffset));
    if (s.hidePinNames) pn.push(list('hide', yesNo(true)));
    n.push(pn);
  }
  n.push(list('exclude_from_sim', yesNo(false)), list('in_bom', yesNo(s.inBom ?? !s.power)), list('on_board', yesNo(s.onBoard ?? true)), list('in_pos_files', yesNo(!s.power)), list('duplicate_pin_numbers_are_jumpers', yesNo(false)));
  const prop = (k: string, v: string, y: number, hide: boolean): SList => {
    const p = list('property', k, v, list('at', 0, y, 0), list('show_name', yesNo(false)), list('do_not_autoplace', yesNo(false)));
    if (hide) p.push(list('hide', yesNo(true)));
    p.push(effectsNode());
    return p;
  };
  n.push(prop('Reference', s.reference ?? 'U', 2.54, !!s.power), prop('Value', s.value ?? s.name, -2.54, false), prop('Footprint', s.footprint ?? '', 0, true), prop('Datasheet', s.datasheet ?? '', 0, true), prop('Description', s.description ?? '', 0, true));
  if (s.keywords) n.push(prop('ki_keywords', s.keywords, 0, true));
  for (const [k, v] of Object.entries(s.fields ?? {})) {
    if (k === '__proto__') continue;
    n.push(prop(k, v, 0, true));
  }
  const base = s.name.includes(':') ? s.name.slice(s.name.indexOf(':') + 1) : s.name;
  for (const u of s.units ?? []) {
    const sub = list('symbol', `${base}_${u.unit}_${u.bodyStyle ?? 1}`);
    for (const g of u.graphics ?? []) sub.push(g);
    for (const p of u.pins ?? []) sub.push(p);
    if (u.name) sub.push(list('unit_name', u.name));
    n.push(sub);
  }
  n.push(list('embedded_fonts', yesNo(false)));
  return n;
}

export class SymbolLibDoc extends EdaDocument {
  constructor(root: SList) {
    super('sym', root);
  }

  static parse(text: string, opts?: ParseOptions): SymbolLibDoc {
    return new SymbolLibDoc(parseRoot(text, 'sym', opts));
  }

  static create(): SymbolLibDoc {
    const root = list('kicad_symbol_lib');
    setHeader(root, FORMAT.sym.version, FORMAT.sym.generator, FORMAT.generatorVersion);
    return new SymbolLibDoc(root);
  }

  symbolNodes(): SList[] {
    return this.children('symbol');
  }

  names(): string[] {
    return this.symbolNodes().map((s) => s.argText(0) ?? '');
  }

  symbolNode(name: string): SList | undefined {
    return this.symbolNodes().find((s) => s.argText(0) === name);
  }

  symbol(name: string): SymbolShape | undefined {
    const n = this.resolve(name);
    return n ? extractSymbol(n) : undefined;
  }

  /**
   * 取得展開 `extends` 的符號（深拷貝）：父符號的圖形、腳位、欄位繼承到子符號，子符號覆蓋同名欄位。
   * 沒有 extends 時回傳深拷貝。形成循環或找不到父符號則丟錯。
   */
  resolve(name: string): SList | undefined {
    const seen = new Set<string>();
    const chain: SList[] = [];
    let cur = this.symbolNode(name);
    if (!cur) return undefined;
    while (cur) {
      if (seen.has(cur.argText(0) ?? '')) throw new Error(`circular extends at "${cur.argText(0)}"`);
      seen.add(cur.argText(0) ?? '');
      chain.push(cur);
      const parent = cur.text('extends');
      if (parent === undefined) break;
      cur = this.symbolNode(parent);
      if (!cur) throw new Error(`parent symbol "${parent}" not found`);
    }
    const leaf = chain[0]!;
    if (chain.length === 1) return leaf.clone();
    const root = chain[chain.length - 1]!;
    const out = root.clone();
    out.items[1] = name;
    const baseName = root.argText(0) ?? '';
    for (const sub of out.children('symbol')) {
      const sn = sub.argText(0) ?? '';
      if (sn.startsWith(baseName + '_')) sub.items[1] = name + sn.slice(baseName.length);
    }
    for (let i = chain.length - 2; i >= 0; i--) {
      for (const p of chain[i]!.children('property')) {
        const k = p.argText(0);
        const ex = out.children('property').find((x) => x.argText(0) === k);
        if (ex) out.items[out.items.indexOf(ex)] = p.clone();
        else out.items.splice(out.items.findIndex((x) => x instanceof SList && x.head === 'symbol'), 0, p.clone());
      }
    }
    return out;
  }

  /** 新增符號（同名則丟錯）。 */
  addSymbol(node: SList): SList {
    const nm = node.argText(0) ?? '';
    if (this.symbolNode(nm)) throw new Error(`symbol "${nm}" already exists`);
    this.root.push(node);
    return node;
  }

  removeSymbol(name: string): boolean {
    const n = this.symbolNode(name);
    return n ? this.root.remove(n) : false;
  }

  /** 更名（並同步子符號名稱與其他符號的 `extends`）。 */
  renameSymbol(from: string, to: string): boolean {
    const n = this.symbolNode(from);
    if (!n) return false;
    if (this.symbolNode(to)) throw new Error(`symbol "${to}" already exists`);
    n.items[1] = to;
    for (const sub of n.children('symbol')) {
      const sn = sub.argText(0) ?? '';
      if (sn.startsWith(from + '_')) sub.items[1] = to + sn.slice(from.length);
    }
    for (const o of this.symbolNodes()) if (o.text('extends') === from) o.child('extends')!.items[1] = to;
    return true;
  }

  /** 複製符號並改名（深拷貝）。 */
  duplicateSymbol(from: string, to: string): SList {
    const n = this.symbolNode(from);
    if (!n) throw new Error(`symbol "${from}" not found`);
    const c = n.clone();
    c.items[1] = to;
    for (const sub of c.children('symbol')) {
      const sn = sub.argText(0) ?? '';
      if (sn.startsWith(from + '_')) sub.items[1] = to + sn.slice(from.length);
    }
    return this.addSymbol(c);
  }
}

export const isSymbolNode = (n: unknown): n is SList => n instanceof SList && n.head === 'symbol' && atomText(n.arg(0)) !== undefined;
