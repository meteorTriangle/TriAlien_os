// 符號庫編輯引擎：所有修改都經 eda-core 的 `EdaEditor`（@webos/cmd 的 History），因此全部可復原。純 TypeScript，無 DOM 依賴。
//
// 重要不變式（復原機制所需）：每個編輯命令的快照目標一律是「頂層 (symbol …) 節點」，
// 不會單獨對子符號或庫根節點做快照；復原只還原該節點的內容，節點物件本身維持不變。
import { History } from '@webos/cmd';
import {
  EdaEditor,
  SList,
  SymbolLibDoc,
  atomText,
  buildSymbol,
  effectsNode,
  getAt,
  getFontSize,
  getJustify,
  isHidden,
  list,
  makePts,
  mirrorHorizontalAbout,
  mirrorVerticalAbout,
  readPts,
  round6,
  sym,
  translateT,
  yesNo,
  type Node,
  type SymbolSpec,
} from '@webos/eda-core';
import { layoutPins, type LayoutOptions, type LayoutResult } from './layout';
import { parsePinList, type ParsedPinList, type PinListOptions, type PinRow } from './pinlist';
import { lintSymbol } from './lint';
import { rotationT, transformSymItem } from './xform';
import { itemsCentre, parseSymClipboard, symClipboardText, type ClipGroup } from './clipboard';
import { cmpPlacement, parseSubName, subName, subsOf, type Sub } from './subsym';
import {
  MANDATORY_FIELDS,
  PIN_STYLES,
  PIN_TYPES,
  SIDE_ANGLE,
  STROKE_TYPES,
  type FieldInfo,
  type FieldPatch,
  type GraphicPatch,
  type GraphicSpec,
  type ItemRef,
  type LintIssue,
  type PinAlternate,
  type PinElectricalType,
  type PinGraphicStyle,
  type PinPatch,
  type Placement,
  type PowerKind,
  type Side,
  type StrokeSpec,
  type SymFillKind,
  type SymbolFlags,
  type Vec2,
} from './types';

const HEADER_ORDER = ['extends', 'power', 'body_styles', 'pin_numbers', 'pin_names', 'exclude_from_sim', 'in_bom', 'on_board', 'in_pos_files', 'duplicate_pin_numbers_are_jumpers'];
const DEFAULT_PIN_NAME_OFFSET = 0.508;
const GRAPHIC_HEADS = new Set(['polyline', 'rectangle', 'circle', 'arc', 'bezier', 'text']);

export interface PinInfo {
  number: string;
  name: string;
  type: PinElectricalType;
  style: PinGraphicStyle;
  at: Vec2;
  angle: number;
  length: number;
  hidden: boolean;
  alternates: PinAlternate[];
  nameSize: number;
  numberSize: number;
  /** 腳在符號的哪一側（angle 為 0／90／180／270 時）。 */
  side: Side | undefined;
}

export type ItemInfo = { ref: ItemRef; node: SList } & (
  | { kind: 'pin'; pin: PinInfo }
  | { kind: 'graphic'; graphic: GraphicSpec }
  | { kind: 'textbox'; text: string; at: Vec2; size: Vec2 }
);

export interface SymbolProps {
  power: PowerKind;
  derivedFrom?: string;
  inBom: boolean;
  onBoard: boolean;
  inPosFiles: boolean;
  excludeFromSim: boolean;
  duplicatePinNumbersAreJumpers: boolean;
  pinNamesOffset: number;
  pinNamesHidden: boolean;
  pinNumbersHidden: boolean;
  /** `(body_styles demorgan)` → 'demorgan'；自訂名稱清單 → 名稱陣列；沒有 → 'single'。 */
  bodyStyles: 'single' | 'demorgan' | string[];
}

export interface ImportOptions extends LayoutOptions, PinListOptions {
  /** replace（預設）：清掉既有的腳位與本體矩形後重建；append-units：新增單元接在既有單元後面。 */
  mode?: 'replace' | 'append-units';
  /** 腳位中含 `/` 的名稱（如 `PA0/WKUP`）拆成主名稱＋替代功能。 */
  splitSlash?: boolean;
}

export interface ImportReport {
  symbol: string;
  units: number;
  pins: number;
  warnings: string[];
  columns: ParsedPinList['columns'];
  header: boolean;
}

export interface NewSymbolOptions extends ImportOptions {
  reference?: string;
  value?: string;
  footprint?: string;
  datasheet?: string;
  description?: string;
  keywords?: string;
  fpFilters?: string[];
  power?: 'global' | 'local';
  fields?: Record<string, string>;
}

const pt2 = (head: string, p: Vec2): SList => list(head, round6(p.x), round6(p.y));
const finite = (n: number, what: string): number => {
  if (!Number.isFinite(n)) throw new Error(`${what} must be a finite number`);
  return n;
};
const readPt = (n: SList, head: string): Vec2 => {
  const c = n.child(head);
  return { x: c ? c.argNum(0) : 0, y: c ? c.argNum(1) : 0 };
};

function readStroke(n: SList | undefined): StrokeSpec {
  if (!n) return {};
  const out: StrokeSpec = { width: n.num('width', 0), type: (n.text('type') ?? 'default') as StrokeSpec['type'] };
  const c = n.child('color');
  if (c) out.color = [c.argNum(0), c.argNum(1), c.argNum(2), c.argNum(3)];
  return out;
}

function strokeNodeOf(s: StrokeSpec | undefined): SList {
  const type = s?.type ?? 'default';
  if (!(STROKE_TYPES as readonly string[]).includes(type)) throw new Error(`invalid stroke type "${type}"`);
  const n = list('stroke', list('width', round6(finite(s?.width ?? 0.254, 'stroke width'))), list('type', sym(type)));
  if (s?.color) n.push(list('color', ...s.color));
  return n;
}

const FILLS: readonly SymFillKind[] = ['none', 'outline', 'background'];
function fillNodeOf(f: SymFillKind): SList {
  if (!FILLS.includes(f)) throw new Error(`invalid fill "${f}"`);
  return list('fill', list('type', sym(f)));
}

export function buildGraphicNode(spec: GraphicSpec): SList {
  const stroke = strokeNodeOf(spec.stroke);
  const fill = (d: SymFillKind): SList => fillNodeOf(spec.fill ?? d);
  switch (spec.kind) {
    case 'line':
      return list('polyline', makePts([spec.from, spec.to]), stroke, fill('none'));
    case 'polyline':
      if (spec.points.length < 2) throw new Error('polyline needs at least 2 points');
      return list('polyline', makePts(spec.points), stroke, fill('none'));
    case 'rectangle':
      return list('rectangle', pt2('start', spec.start), pt2('end', spec.end), stroke, fill('background'));
    case 'circle':
      if (!(spec.radius > 0)) throw new Error('circle radius must be positive');
      return list('circle', pt2('center', spec.center), list('radius', round6(spec.radius)), stroke, fill('none'));
    case 'arc':
      return list('arc', pt2('start', spec.start), pt2('mid', spec.mid), pt2('end', spec.end), stroke, fill('none'));
    case 'bezier':
      if (spec.points.length !== 4) throw new Error('bezier needs exactly 4 points');
      return list('bezier', makePts(spec.points), stroke, fill('none'));
    case 'text': {
      const eff = effectsNode({ size: spec.size ?? 1.27, bold: spec.bold, italic: spec.italic, justify: spec.justify, hide: spec.hidden });
      return list('text', spec.text, list('at', round6(spec.at.x), round6(spec.at.y), (spec.angle ?? 0) * 10), eff); // 符號庫文字角度以 0.1° 為單位
    }
  }
}

export function decodeGraphic(n: SList): GraphicSpec | undefined {
  const stroke = readStroke(n.child('stroke'));
  const fill = n.child('fill')?.text('type') as SymFillKind | undefined;
  const common = { stroke, fill: fill ?? 'none' };
  switch (n.head) {
    case 'polyline':
      return { kind: 'polyline', points: readPts(n.child('pts')), ...common };
    case 'rectangle':
      return { kind: 'rectangle', start: readPt(n, 'start'), end: readPt(n, 'end'), ...common };
    case 'circle':
      return { kind: 'circle', center: readPt(n, 'center'), radius: n.num('radius', 0), ...common };
    case 'arc':
      return { kind: 'arc', start: readPt(n, 'start'), mid: readPt(n, 'mid'), end: readPt(n, 'end'), ...common };
    case 'bezier':
      return { kind: 'bezier', points: readPts(n.child('pts')) as [Vec2, Vec2, Vec2, Vec2], ...common };
    case 'text': {
      const eff = n.child('effects');
      const at = getAt(n);
      return { kind: 'text', text: n.argText(0) ?? '', at: { x: at.x, y: at.y }, angle: at.angle / 10, size: getFontSize(eff).h, justify: getJustify(eff), hidden: isHidden(n), ...common };
    }
    default:
      return undefined;
  }
}

function sideOfAngle(a: number): Side | undefined {
  const k = ((Math.round(a) % 360) + 360) % 360;
  return (Object.keys(SIDE_ANGLE) as Side[]).find((s) => SIDE_ANGLE[s] === k);
}

export function decodePin(n: SList): PinInfo {
  const at = getAt(n);
  return {
    number: n.child('number')?.argText(0) ?? '',
    name: n.child('name')?.argText(0) ?? '',
    type: (atomText(n.arg(0)) ?? 'unspecified') as PinElectricalType,
    style: (atomText(n.arg(1)) ?? 'line') as PinGraphicStyle,
    at: { x: at.x, y: at.y },
    angle: at.angle,
    length: n.num('length', 0),
    hidden: n.flag('hide') || isHidden(n),
    alternates: n.children('alternate').map((a) => ({ name: a.argText(0) ?? '', type: (atomText(a.arg(1)) ?? 'unspecified') as PinElectricalType, style: (atomText(a.arg(2)) ?? 'line') as PinGraphicStyle })),
    nameSize: getFontSize(n.child('name')?.child('effects')).h,
    numberSize: getFontSize(n.child('number')?.child('effects')).h,
    side: sideOfAngle(at.angle),
  };
}

function setFontSize(effects: SList, size: number): void {
  let font = effects.child('font');
  if (!font) {
    font = list('font');
    effects.items.splice(1, 0, font);
  }
  font.set('size', [round6(size), round6(size)]);
}

function textChild(pin: SList, head: 'name' | 'number', value: string, size: number | undefined, after: string[]): void {
  const c = pin.child(head);
  if (c) {
    c.items[1] = value;
    if (size !== undefined) {
      const eff = c.child('effects') ?? (c.push(effectsNode()), c.child('effects')!);
      setFontSize(eff, size);
    }
    return;
  }
  const n = list(head, value, effectsNode({ size: size ?? 1.27 }));
  const items = pin.items;
  let at = -1;
  for (let i = items.length - 1; i >= 1; i--) {
    const it = items[i];
    if (it instanceof SList && after.includes(it.head)) {
      at = i;
      break;
    }
  }
  items.splice(at >= 0 ? at + 1 : items.length, 0, n);
}

export function writePinPatch(pin: SList, p: PinPatch): void {
  if (p.type !== undefined) {
    if (!(PIN_TYPES as readonly string[]).includes(p.type)) throw new Error(`invalid pin type "${p.type}"`);
    pin.items[1] = sym(p.type);
  }
  if (p.style !== undefined) {
    if (!(PIN_STYLES as readonly string[]).includes(p.style)) throw new Error(`invalid pin style "${p.style}"`);
    pin.items[2] = sym(p.style);
  }
  if (p.at !== undefined || p.angle !== undefined) {
    const cur = getAt(pin);
    const x = p.at?.x ?? cur.x;
    const y = p.at?.y ?? cur.y;
    pin.set('at', [round6(finite(x, 'x')), round6(finite(y, 'y')), round6(p.angle ?? cur.angle)], []);
  }
  if (p.length !== undefined) {
    if (!(p.length >= 0)) throw new Error('pin length must be >= 0');
    pin.set('length', [round6(p.length)], ['at']);
  }
  if (p.hidden !== undefined) {
    if (p.hidden) pin.set('hide', [yesNo(true)], ['at', 'length']);
    else {
      pin.removeChild('hide');
      const flag = sym('hide');
      for (let i = pin.items.length - 1; i >= 1; i--) if (pin.items[i] === flag) pin.items.splice(i, 1);
    }
  }
  if (p.name !== undefined || p.nameSize !== undefined) textChild(pin, 'name', p.name ?? pin.child('name')?.argText(0) ?? '', p.nameSize, ['at', 'length', 'hide']);
  if (p.number !== undefined || p.numberSize !== undefined) textChild(pin, 'number', p.number ?? pin.child('number')?.argText(0) ?? '', p.numberSize, ['name', 'at', 'length', 'hide']);
  if (p.alternates !== undefined) {
    for (const a of pin.children('alternate')) pin.remove(a);
    for (const a of p.alternates) {
      if (!(PIN_TYPES as readonly string[]).includes(a.type)) throw new Error(`invalid alternate type "${a.type}"`);
      pin.push(list('alternate', a.name, sym(a.type), sym(a.style ?? 'line')));
    }
  }
}

/** 這個修改套用後腳位是否完全不變（用來避免產生空的復原步驟）。 */
function isNoopPinPatch(info: PinInfo, p: PinPatch & { unit?: number }, unit: number): boolean {
  const same = <T>(a: T | undefined, b: T): boolean => a === undefined || a === b;
  return (
    same(p.number, info.number) &&
    same(p.name, info.name) &&
    same(p.type, info.type) &&
    same(p.style, info.style) &&
    same(p.length, info.length) &&
    same(p.hidden, info.hidden) &&
    same(p.angle, info.angle) &&
    same(p.nameSize, info.nameSize) &&
    same(p.numberSize, info.numberSize) &&
    same(p.unit, unit) &&
    (p.at === undefined || (p.at.x === info.at.x && p.at.y === info.at.y)) &&
    (p.alternates === undefined || (p.alternates.length === info.alternates.length && p.alternates.every((a, i) => a.name === info.alternates[i]!.name && a.type === info.alternates[i]!.type && (a.style ?? 'line') === info.alternates[i]!.style)))
  );
}

export function buildPinNode(number: string, name: string, p: PinPatch): SList {
  const n = list('pin', sym('unspecified'), sym('line'), list('at', 0, 0, 0), list('length', 2.54), list('name', name, effectsNode({ size: p.nameSize ?? 1.27 })), list('number', number, effectsNode({ size: p.numberSize ?? 1.27 })));
  writePinPatch(n, { ...p, name: undefined, number: undefined, nameSize: undefined, numberSize: undefined });
  return n;
}

function applyGraphicPatch(n: SList, p: GraphicPatch): void {
  const setPts = (pts: Vec2[]): void => {
    const i = n.items.findIndex((x) => x instanceof SList && x.head === 'pts');
    if (i < 0) throw new Error('graphic has no points');
    n.items[i] = makePts(pts);
  };
  switch (n.head) {
    case 'polyline':
    case 'bezier':
      if (p.points) {
        if (n.head === 'bezier' && p.points.length !== 4) throw new Error('bezier needs exactly 4 points');
        if (p.points.length < 2) throw new Error('need at least 2 points');
        setPts(p.points);
      }
      break;
    case 'rectangle':
      if (p.start) n.set('start', [round6(p.start.x), round6(p.start.y)]);
      if (p.end) n.set('end', [round6(p.end.x), round6(p.end.y)], ['start']);
      break;
    case 'circle':
      if (p.center) n.set('center', [round6(p.center.x), round6(p.center.y)]);
      if (p.radius !== undefined) {
        if (!(p.radius > 0)) throw new Error('circle radius must be positive');
        n.set('radius', [round6(p.radius)], ['center']);
      }
      break;
    case 'arc':
      if (p.start) n.set('start', [round6(p.start.x), round6(p.start.y)]);
      if (p.mid) n.set('mid', [round6(p.mid.x), round6(p.mid.y)], ['start']);
      if (p.end) n.set('end', [round6(p.end.x), round6(p.end.y)], ['start', 'mid']);
      break;
    case 'text': {
      if (p.text !== undefined) n.items[1] = p.text;
      if (p.at || p.angle !== undefined) {
        const cur = getAt(n);
        n.set('at', [round6(p.at?.x ?? cur.x), round6(p.at?.y ?? cur.y), round6(p.angle ?? cur.angle)]);
      }
      if (p.size !== undefined) {
        const eff = n.child('effects') ?? (n.push(effectsNode()), n.child('effects')!);
        setFontSize(eff, p.size);
      }
      break;
    }
    default:
      throw new Error(`cannot edit "${n.head}"`);
  }
  if (p.stroke && n.head !== 'text') {
    const cur = readStroke(n.child('stroke'));
    const merged = strokeNodeOf({ ...cur, ...p.stroke });
    const i = n.items.findIndex((x) => x instanceof SList && x.head === 'stroke');
    if (i >= 0) n.items[i] = merged;
    else n.items.push(merged);
  }
  if (p.fill !== undefined && n.head !== 'text') {
    const f = fillNodeOf(p.fill);
    const i = n.items.findIndex((x) => x instanceof SList && x.head === 'fill');
    if (i >= 0) n.items[i] = f;
    else n.items.push(f);
  }
}

/** 把標頭欄位（extends、power、in_bom…）放到 KiCad 的固定順序位置；已存在則就地覆寫。 */
function setHeaderNode(symNode: SList, node: SList): void {
  const existing = symNode.child(node.head);
  if (existing) {
    existing.items.splice(0, existing.items.length, ...node.items);
    return;
  }
  const rank = HEADER_ORDER.indexOf(node.head);
  let at = 2;
  symNode.items.forEach((it, i) => {
    if (i >= 2 && it instanceof SList) {
      const r = HEADER_ORDER.indexOf(it.head);
      if (r >= 0 && r < rank) at = i + 1;
    }
  });
  symNode.items.splice(at, 0, node);
}

function makeField(name: string, value: string, o: { at?: Vec2; angle?: number; hidden?: boolean; size?: number; justify?: string[]; showName?: boolean } = {}): SList {
  const p = list('property', name, value, list('at', round6(o.at?.x ?? 0), round6(o.at?.y ?? 0), o.angle ?? 0), list('show_name', yesNo(!!o.showName)), list('do_not_autoplace', yesNo(false)));
  if (o.hidden ?? true) p.push(list('hide', yesNo(true)));
  p.push(effectsNode({ size: o.size ?? 1.27, justify: o.justify }));
  return p;
}

function decodeField(p: SList): FieldInfo {
  const at = getAt(p);
  const eff = p.child('effects');
  return { name: p.argText(0) ?? '', value: p.argText(1) ?? '', hidden: isHidden(p), at: { x: at.x, y: at.y }, angle: at.angle, size: getFontSize(eff).h, justify: getJustify(eff), showName: p.flag('show_name') };
}

function sortedIndex(root: SList, name: string): number {
  const items = root.items;
  for (let i = 1; i < items.length; i++) {
    const it = items[i];
    if (it instanceof SList && it.head === 'symbol' && (it.argText(0) ?? '') > name) return i;
  }
  return items.length;
}

export function validSymbolName(name: string): string | null {
  if (name === '') return '名稱不可為空';
  if (name !== name.trim()) return '名稱前後不可有空白';
  if (/[:\u0000-\u001f]/.test(name)) return '名稱不可含冒號或控制字元';
  return null;
}

/** 重新命名符號節點與其子符號（就地）。 */
export function renameInPlace(n: SList, from: string, to: string): void {
  n.items[1] = to;
  for (const sub of n.children('symbol')) {
    const sn = sub.argText(0) ?? '';
    if (sn.startsWith(from + '_')) sub.items[1] = to + sn.slice(from.length);
  }
  const v = n.children('property').find((p) => p.argText(0) === 'Value');
  if (v && v.argText(1) === from) v.items[2] = to;
}

export class SymbolEditor {
  readonly ed: EdaEditor;

  constructor(
    readonly doc: SymbolLibDoc,
    history?: History,
  ) {
    this.ed = new EdaEditor(doc, history);
  }

  static parse(text: string): SymbolEditor {
    return new SymbolEditor(SymbolLibDoc.parse(text));
  }

  static create(): SymbolEditor {
    return new SymbolEditor(SymbolLibDoc.create());
  }

  get history(): History {
    return this.ed.history;
  }
  get canUndo(): boolean {
    return this.history.canUndo;
  }
  get canRedo(): boolean {
    return this.history.canRedo;
  }
  get dirty(): boolean {
    return this.history.dirty;
  }
  undo(): boolean {
    return this.ed.undo();
  }
  redo(): boolean {
    return this.ed.redo();
  }
  /** 儲存後呼叫，讓 `dirty` 歸零。 */
  markSaved(): void {
    this.history.markSaved();
  }
  serialize(): string {
    return this.doc.serialize();
  }

  // ---- 查詢 ----

  names(): string[] {
    return this.doc.names();
  }
  has(name: string): boolean {
    return this.doc.symbolNode(name) !== undefined;
  }
  node(name: string): SList {
    const n = this.doc.symbolNode(name);
    if (!n) throw new Error(`symbol "${name}" not found`);
    return n;
  }
  parentOf(name: string): string | undefined {
    return this.node(name).text('extends');
  }
  isDerived(name: string): boolean {
    return this.parentOf(name) !== undefined;
  }
  /** 擁有圖形與腳位的符號（沿 extends 往上找到根）。 */
  ownerOf(name: string): string {
    const seen = new Set<string>();
    let cur = name;
    for (;;) {
      if (seen.has(cur)) throw new Error(`circular extends at "${cur}"`);
      seen.add(cur);
      const p = this.node(cur).text('extends');
      if (p === undefined) return cur;
      cur = p;
    }
  }
  derivedFrom(parent: string): string[] {
    return this.doc.symbolNodes().filter((s) => s.text('extends') === parent).map((s) => s.argText(0) ?? '');
  }
  subs(name: string): Sub[] {
    return subsOf(this.node(this.ownerOf(name))).sort(cmpPlacement);
  }
  /** 單元編號（≥1，已排序；unit 0 是共用的不列入）。 */
  units(name: string): number[] {
    const set = new Set<number>();
    for (const s of this.subs(name)) if (s.unit > 0) set.add(s.unit);
    return [...set].sort((a, b) => a - b);
  }
  unitCount(name: string): number {
    return Math.max(1, ...this.units(name));
  }
  bodyStyleCount(name: string): number {
    return Math.max(1, ...this.subs(name).map((s) => s.bodyStyle));
  }
  unitName(name: string, unit: number): string | undefined {
    for (const s of this.subs(name)) if (s.unit === unit) {
      const n = s.node.text('unit_name');
      if (n !== undefined) return n;
    }
    return undefined;
  }
  props(name: string): SymbolProps {
    const n = this.node(name);
    const pn = n.child('pin_names');
    const bs = n.child('body_styles');
    const power = n.child('power');
    return {
      power: power ? (atomText(power.arg(0)) === 'local' ? 'local' : 'global') : 'none',
      derivedFrom: n.text('extends'),
      inBom: n.flag('in_bom', true),
      onBoard: n.flag('on_board', true),
      inPosFiles: n.flag('in_pos_files', true),
      excludeFromSim: n.flag('exclude_from_sim', false),
      duplicatePinNumbersAreJumpers: n.flag('duplicate_pin_numbers_are_jumpers', false),
      pinNamesOffset: pn?.num('offset', DEFAULT_PIN_NAME_OFFSET) ?? DEFAULT_PIN_NAME_OFFSET,
      pinNamesHidden: pn?.flag('hide') ?? false,
      pinNumbersHidden: n.child('pin_numbers')?.flag('hide') ?? false,
      bodyStyles: !bs ? 'single' : bs.atoms().length === 1 && atomText(bs.arg(0) as Node) === 'demorgan' ? 'demorgan' : bs.atoms().map((a) => atomText(a as Node) ?? ''),
    };
  }

  /** 全部項目（圖形、腳位、文字框）；`derived` 符號回傳其父符號擁有的項目（唯讀）。 */
  items(name: string): ItemInfo[] {
    const owner = this.ownerOf(name);
    const out: ItemInfo[] = [];
    for (const s of this.subs(owner)) {
      s.node.items.forEach((it, index) => {
        if (index === 0 || !(it instanceof SList)) return;
        const ref: ItemRef = { symbol: owner, unit: s.unit, bodyStyle: s.bodyStyle, index };
        if (it.head === 'pin') out.push({ ref, node: it, kind: 'pin', pin: decodePin(it) });
        else if (GRAPHIC_HEADS.has(it.head)) {
          const g = decodeGraphic(it);
          if (g) out.push({ ref, node: it, kind: 'graphic', graphic: g });
        } else if (it.head === 'text_box') {
          const at = getAt(it);
          out.push({ ref, node: it, kind: 'textbox', text: it.argText(0) ?? '', at: { x: at.x, y: at.y }, size: readPt(it, 'size') });
        }
      });
    }
    return out;
  }

  pins(name: string): (ItemInfo & { kind: 'pin' })[] {
    return this.items(name).filter((i): i is ItemInfo & { kind: 'pin' } => i.kind === 'pin');
  }

  resolveRef(ref: ItemRef): SList {
    const owner = this.node(ref.symbol);
    const sub = owner.children('symbol').find((s) => s.argText(0) === subName(ref.symbol, ref));
    const n = sub?.items[ref.index];
    if (!(n instanceof SList)) throw new Error(`item not found (${ref.symbol} unit ${ref.unit} style ${ref.bodyStyle} #${ref.index})`);
    return n;
  }

  /** 欄位（含衍生符號從父符號繼承的）。 */
  fields(name: string): FieldInfo[] {
    const n = this.doc.resolve(name);
    return n ? n.children('property').map(decodeField) : [];
  }
  field(name: string, fieldName: string): FieldInfo | undefined {
    return this.fields(name).find((f) => f.name === fieldName);
  }

  lint(name?: string, opts?: { grid?: number }): LintIssue[] {
    return (name === undefined ? this.names() : [name]).flatMap((n) => lintSymbol(this.doc, n, opts));
  }

  // ---- 編輯核心 ----

  /** 對一組頂層符號節點做可復原的修改；`fn` 丟錯時內容還原、不進歷史。 */
  private mutate<T>(label: string, nodes: SList | SList[], fn: () => T): T {
    const targets = Array.isArray(nodes) ? nodes : [nodes];
    const before = targets.map((t) => t.clone().items);
    let result!: T;
    try {
      this.ed.edit(label, targets, () => {
        result = fn();
      });
    } catch (e) {
      targets.forEach((t, i) => t.items.splice(0, t.items.length, ...before[i]!));
      throw e;
    }
    return result;
  }

  private own(name: string): SList {
    const n = this.node(name);
    const p = n.text('extends');
    if (p !== undefined) throw new Error(`"${name}" 是衍生符號（extends "${p}"）：請編輯父符號，或先「展開成獨立符號」`);
    return n;
  }

  private ensureSub(symNode: SList, p: Placement): SList {
    const name = symNode.argText(0) ?? '';
    const sn = subName(name, p);
    const existing = symNode.children('symbol').find((s) => s.argText(0) === sn);
    if (existing) return existing;
    const node = list('symbol', sn);
    this.insertSub(symNode, node, p);
    return node;
  }

  private insertSub(symNode: SList, node: SList, p: Placement): void {
    const name = symNode.argText(0) ?? '';
    const items = symNode.items;
    let at = -1;
    let lastSub = -1;
    for (let i = 2; i < items.length; i++) {
      const it = items[i];
      if (!(it instanceof SList) || it.head !== 'symbol') continue;
      lastSub = i;
      const q = parseSubName(name, it.argText(0) ?? '');
      if (q && at < 0 && cmpPlacement(q, p) > 0) at = i;
    }
    if (at < 0) {
      if (lastSub >= 0) at = lastSub + 1;
      else {
        const lastProp = items.map((x, i) => (x instanceof SList && x.head === 'property' ? i : -1)).reduce((m, i) => Math.max(m, i), -1);
        const emb = items.findIndex((x) => x instanceof SList && x.head === 'embedded_fonts');
        at = lastProp >= 0 ? lastProp + 1 : emb >= 0 ? emb : items.length;
      }
    }
    items.splice(at, 0, node);
  }

  private refOf(symNode: SList, sub: SList, node: SList, p: Placement): ItemRef {
    return { symbol: symNode.argText(0) ?? '', unit: p.unit, bodyStyle: p.bodyStyle, index: sub.items.indexOf(node) };
  }

  // ---- 符號層級 ----

  /** 新增符號（依 KiCad 的名稱排序位置插入）。回傳符號名稱。 */
  addSymbol(spec: SymbolSpec): string {
    const err = validSymbolName(spec.name);
    if (err) throw new Error(err);
    if (this.has(spec.name)) throw new Error(`symbol "${spec.name}" already exists`);
    if (spec.extends && !this.has(spec.extends)) throw new Error(`parent symbol "${spec.extends}" not found`);
    this.ed.insert(buildSymbol(spec), this.doc.root, sortedIndex(this.doc.root, spec.name), `add symbol ${spec.name}`);
    return spec.name;
  }

  /** 插入現成的 `(symbol …)` 節點（跨庫複製／移動用）；名稱已存在則丟錯。 */
  insertSymbolNode(node: SList): string {
    const name = node.argText(0) ?? '';
    const err = validSymbolName(name);
    if (err) throw new Error(err);
    if (this.has(name)) throw new Error(`symbol "${name}" already exists`);
    const parent = node.text('extends');
    if (parent !== undefined && !this.has(parent)) throw new Error(`parent symbol "${parent}" not found`);
    this.ed.insert(node, this.doc.root, sortedIndex(this.doc.root, name), `add symbol ${name}`);
    return name;
  }

  deleteSymbol(name: string, opts: { derived?: 'refuse' | 'flatten' | 'delete' } = {}): void {
    const n = this.node(name);
    const kids = this.derivedFrom(name);
    const mode = opts.derived ?? 'refuse';
    if (kids.length > 0 && mode === 'refuse') throw new Error(`"${name}" 有衍生符號（${kids.join(', ')}）`);
    this.history.transaction(`delete symbol ${name}`, () => {
      if (mode === 'flatten') for (const k of kids) this.flattenSymbol(k);
      if (mode === 'delete') for (const k of kids) this.deleteSymbol(k, { derived: 'delete' });
      this.ed.remove(n, this.doc.root, `delete symbol ${name}`);
    });
  }

  /** 更名：同步子符號名稱、其他符號的 `extends`；Value 欄位原本等於舊名時一併改。 */
  renameSymbol(from: string, to: string): void {
    if (from === to) return;
    const err = validSymbolName(to);
    if (err) throw new Error(err);
    if (this.has(to)) throw new Error(`symbol "${to}" already exists`);
    const n = this.node(from);
    const kids = this.derivedFrom(from).map((k) => this.node(k));
    this.mutate(`rename ${from}`, [n, ...kids], () => {
      renameInPlace(n, from, to);
      for (const k of kids) k.child('extends')!.items[1] = to;
    });
  }

  /** 複製符號（深拷貝，插在排序位置）。回傳新節點名稱。 */
  copySymbol(from: string, to: string): string {
    const src = this.node(from);
    const err = validSymbolName(to);
    if (err) throw new Error(err);
    if (this.has(to)) throw new Error(`symbol "${to}" already exists`);
    const c = src.clone();
    renameInPlace(c, from, to);
    return this.insertSymbolNode(c);
  }

  /** 匯出為獨立符號節點（展開 extends，深拷貝）；供跨庫複製使用。 */
  exportSymbol(name: string): SList {
    const r = this.doc.resolve(name);
    if (!r) throw new Error(`symbol "${name}" not found`);
    const c = r.clone();
    return c;
  }

  /** 建立衍生符號：只含 extends 與（父符號的）欄位，圖形與腳位繼承自父符號。 */
  deriveSymbol(parent: string, name: string): string {
    const err = validSymbolName(name);
    if (err) throw new Error(err);
    if (this.has(name)) throw new Error(`symbol "${name}" already exists`);
    const root = this.doc.resolve(parent)!;
    if (!root) throw new Error(`symbol "${parent}" not found`);
    const n = list('symbol', name, list('extends', parent));
    for (const p of root.children('property')) {
      const c = p.clone();
      if (c.argText(0) === 'Value') c.items[2] = name;
      n.push(c);
    }
    n.push(list('embedded_fonts', yesNo(false)));
    return this.insertSymbolNode(n);
  }

  /** 把衍生符號展開成獨立符號（複製父符號的圖形與腳位進來，移除 extends）。 */
  flattenSymbol(name: string): void {
    const n = this.node(name);
    if (n.text('extends') === undefined) return;
    const flat = this.doc.resolve(name)!;
    this.mutate(`flatten ${name}`, n, () => {
      n.items.splice(0, n.items.length, ...flat.items);
    });
  }

  // ---- 標頭／旗標／欄位 ----

  setPower(name: string, kind: PowerKind): void {
    const n = this.node(name);
    if (this.props(name).power === kind) return;
    this.mutate('set power', n, () => {
      if (kind === 'none') n.removeChild('power');
      else setHeaderNode(n, list('power', sym(kind)));
    });
  }

  setFlags(name: string, f: SymbolFlags): void {
    const n = this.node(name);
    const cur = this.props(name);
    const map: [keyof SymbolFlags, string, boolean][] = [
      ['excludeFromSim', 'exclude_from_sim', cur.excludeFromSim],
      ['inBom', 'in_bom', cur.inBom],
      ['onBoard', 'on_board', cur.onBoard],
      ['inPosFiles', 'in_pos_files', cur.inPosFiles],
      ['duplicatePinNumbersAreJumpers', 'duplicate_pin_numbers_are_jumpers', cur.duplicatePinNumbersAreJumpers],
    ];
    const changes = map.filter(([k, , old]) => f[k] !== undefined && f[k] !== old);
    if (changes.length === 0) return;
    this.mutate('set flags', n, () => {
      for (const [k, head] of changes) setHeaderNode(n, list(head, yesNo(f[k]!)));
    });
  }

  setPinNames(name: string, patch: { offset?: number; hidden?: boolean }): void {
    const n = this.node(name);
    const cur = this.props(name);
    const offset = patch.offset ?? cur.pinNamesOffset;
    const hidden = patch.hidden ?? cur.pinNamesHidden;
    if (offset === cur.pinNamesOffset && hidden === cur.pinNamesHidden) return;
    this.mutate('set pin names', n, () => {
      if (offset === DEFAULT_PIN_NAME_OFFSET && !hidden) {
        n.removeChild('pin_names');
        return;
      }
      const node = list('pin_names');
      if (offset !== DEFAULT_PIN_NAME_OFFSET) node.push(list('offset', round6(offset)));
      if (hidden) node.push(list('hide', yesNo(true)));
      setHeaderNode(n, node);
    });
  }

  setPinNumbersHidden(name: string, hidden: boolean): void {
    const n = this.node(name);
    if (this.props(name).pinNumbersHidden === hidden) return;
    this.mutate('set pin numbers', n, () => {
      if (!hidden) n.removeChild('pin_numbers');
      else setHeaderNode(n, list('pin_numbers', list('hide', yesNo(true))));
    });
  }

  /** 設定欄位值；欄位不存在時建立（預設隱藏）。衍生符號建立的是覆寫用的自有欄位。 */
  setField(name: string, field: string, value: string, patch: FieldPatch = {}): void {
    const n = this.node(name);
    const own = n.children('property').find((p) => p.argText(0) === field);
    if (own && own.argText(1) === value && Object.keys(patch).length === 0) return;
    this.mutate(`set ${field}`, n, () => {
      let p = own;
      if (!p) {
        p = makeField(field, value, { hidden: patch.hidden ?? !(field === 'Reference' || field === 'Value'), at: patch.at, angle: patch.angle, size: patch.size, justify: patch.justify, showName: patch.showName });
        const items = n.items;
        const lastProp = items.map((x, i) => (x instanceof SList && x.head === 'property' ? i : -1)).reduce((m, i) => Math.max(m, i), -1);
        if (lastProp >= 0) items.splice(lastProp + 1, 0, p);
        else {
          const firstSub = items.findIndex((x, i) => i >= 2 && x instanceof SList && x.head === 'symbol');
          const emb = items.findIndex((x) => x instanceof SList && x.head === 'embedded_fonts');
          items.splice(firstSub >= 0 ? firstSub : emb >= 0 ? emb : items.length, 0, p);
        }
      } else {
        p.items[2] = value;
        this.writeFieldPatch(p, patch);
      }
    });
  }

  /** 只改欄位的顯示屬性（位置、隱藏、字型大小、對齊）。 */
  patchField(name: string, field: string, patch: FieldPatch): void {
    const n = this.node(name);
    const p = n.children('property').find((x) => x.argText(0) === field);
    if (!p) {
      const inherited = this.field(name, field);
      if (!inherited) throw new Error(`field "${field}" not found`);
      this.setField(name, field, patch.value ?? inherited.value, { hidden: inherited.hidden, at: inherited.at, angle: inherited.angle, size: inherited.size, justify: inherited.justify, ...patch });
      return;
    }
    this.mutate(`edit ${field}`, n, () => {
      if (patch.value !== undefined) p.items[2] = patch.value;
      this.writeFieldPatch(p, patch);
    });
  }

  private writeFieldPatch(p: SList, patch: FieldPatch): void {
    if (patch.at || patch.angle !== undefined) {
      const cur = getAt(p);
      p.set('at', [round6(patch.at?.x ?? cur.x), round6(patch.at?.y ?? cur.y), round6(patch.angle ?? cur.angle)]);
    }
    if (patch.showName !== undefined) p.set('show_name', [yesNo(patch.showName)], ['at']);
    if (patch.hidden !== undefined) {
      if (patch.hidden) p.set('hide', [yesNo(true)], ['at', 'show_name', 'do_not_autoplace']);
      else p.removeChild('hide');
    }
    if (patch.size !== undefined || patch.justify !== undefined) {
      const eff = p.child('effects') ?? (p.push(effectsNode()), p.child('effects')!);
      if (patch.size !== undefined) setFontSize(eff, patch.size);
      if (patch.justify !== undefined) {
        if (patch.justify.length === 0) eff.removeChild('justify');
        else eff.set('justify', patch.justify.map((j) => sym(j)), ['font']);
      }
    }
  }

  removeField(name: string, field: string): void {
    if ((MANDATORY_FIELDS as readonly string[]).includes(field)) throw new Error(`"${field}" 是必備欄位，不能刪除`);
    const n = this.node(name);
    const p = n.children('property').find((x) => x.argText(0) === field);
    if (!p) return;
    this.mutate(`remove ${field}`, n, () => void n.remove(p));
  }

  renameField(name: string, field: string, to: string): void {
    if ((MANDATORY_FIELDS as readonly string[]).includes(field)) throw new Error(`"${field}" 是必備欄位，不能更名`);
    if (to === '' || to !== to.trim()) throw new Error('欄位名稱不可為空，前後不可有空白');
    const n = this.node(name);
    if (n.children('property').some((x) => x.argText(0) === to)) throw new Error(`field "${to}" already exists`);
    const p = n.children('property').find((x) => x.argText(0) === field);
    if (!p) throw new Error(`field "${field}" not found`);
    this.mutate(`rename ${field}`, n, () => void (p.items[1] = to));
  }

  setKeywords(name: string, keywords: string): void {
    this.setField(name, 'ki_keywords', keywords);
  }
  setDescription(name: string, text: string): void {
    this.setField(name, 'Description', text);
  }
  /** 封裝過濾條件（`ki_fp_filters`，以空白分隔）。 */
  setFootprintFilters(name: string, filters: string[]): void {
    this.setField(name, 'ki_fp_filters', filters.join(' '));
  }
  footprintFilters(name: string): string[] {
    return (this.field(name, 'ki_fp_filters')?.value ?? '').split(/\s+/).filter((x) => x !== '');
  }

  // ---- 單元與 body style ----

  /** 新增單元，回傳新單元編號。`copyFrom` 複製該單元的圖形（`pins` 為 true 時含腳位）。 */
  addUnit(name: string, opts: { copyFrom?: number; pins?: boolean; unitName?: string } = {}): number {
    const n = this.own(name);
    const unit = this.unitCount(name) + 1;
    const styles = [...new Set(this.subs(name).filter((s) => s.unit > 0).map((s) => s.bodyStyle))];
    const useStyles = styles.length > 0 ? styles : [1];
    this.mutate('add unit', n, () => {
      for (const st of useStyles) {
        const src = opts.copyFrom !== undefined ? subsOf(n).find((s) => s.unit === opts.copyFrom && s.bodyStyle === st) : undefined;
        const sub = this.ensureSub(n, { unit, bodyStyle: st });
        if (src) {
          for (const it of src.node.items.slice(2)) {
            if (!(it instanceof SList) || it.head === 'unit_name') continue;
            if (it.head === 'pin' && !opts.pins) continue;
            sub.push(it.clone());
          }
        }
      }
      if (opts.unitName) this.writeUnitName(n, unit, opts.unitName);
    });
    return unit;
  }

  /** 刪除單元並把後面的單元編號往前補。 */
  removeUnit(name: string, unit: number): void {
    const n = this.own(name);
    if (unit < 1 || !this.units(name).includes(unit)) throw new Error(`unit ${unit} not found`);
    if (this.units(name).length <= 1) throw new Error('不能刪除唯一的單元');
    const base = n.argText(0) ?? '';
    this.mutate('remove unit', n, () => {
      for (const s of subsOf(n)) {
        if (s.unit === unit) n.remove(s.node);
        else if (s.unit > unit) s.node.items[1] = subName(base, { unit: s.unit - 1, bodyStyle: s.bodyStyle });
      }
    });
  }

  private writeUnitName(n: SList, unit: number, unitName: string | undefined): void {
    const subs = subsOf(n).filter((s) => s.unit === unit).sort(cmpPlacement);
    for (const s of subs) s.node.removeChild('unit_name');
    if (unitName !== undefined && unitName !== '' && subs[0]) subs[0].node.items.splice(2, 0, list('unit_name', unitName));
  }

  setUnitName(name: string, unit: number, unitName: string | undefined): void {
    const n = this.own(name);
    if (this.unitName(name, unit) === (unitName === '' ? undefined : unitName)) return;
    if (!this.units(name).includes(unit)) throw new Error(`unit ${unit} not found`);
    this.mutate('set unit name', n, () => this.writeUnitName(n, unit, unitName));
  }

  /** 切換單一／De Morgan body style。啟用時 `copy`（預設 true）把 body style 1 的內容複製成 2。 */
  setBodyStyles(name: string, mode: 'single' | 'demorgan', opts: { copy?: boolean } = {}): void {
    const n = this.own(name);
    const cur = this.props(name).bodyStyles;
    if ((mode === 'single' && cur === 'single' && this.bodyStyleCount(name) === 1) || (mode === 'demorgan' && cur === 'demorgan')) return;
    const base = n.argText(0) ?? '';
    this.mutate('set body styles', n, () => {
      if (mode === 'single') {
        n.removeChild('body_styles');
        for (const s of subsOf(n)) if (s.bodyStyle >= 2) n.remove(s.node);
        return;
      }
      setHeaderNode(n, list('body_styles', sym('demorgan')));
      if (opts.copy === false) return;
      for (const s of subsOf(n).filter((x) => x.bodyStyle === 1)) {
        if (subsOf(n).some((o) => o.unit === s.unit && o.bodyStyle === 2)) continue;
        const c = s.node.clone();
        c.items[1] = subName(base, { unit: s.unit, bodyStyle: 2 });
        c.removeChild('unit_name');
        this.insertSub(n, c, { unit: s.unit, bodyStyle: 2 });
      }
    });
  }

  // ---- 圖形 ----

  /** 新增圖形，回傳其參照。 */
  addGraphic(name: string, spec: GraphicSpec, where: Placement = { unit: 1, bodyStyle: 1 }): ItemRef {
    const n = this.own(name);
    const node = buildGraphicNode(spec);
    return this.mutate(`add ${spec.kind}`, n, () => {
      const sub = this.ensureSub(n, where);
      const firstPin = sub.items.findIndex((x, i) => i >= 2 && x instanceof SList && x.head === 'pin');
      sub.items.splice(firstPin >= 0 ? firstPin : sub.items.length, 0, node);
      return this.refOf(n, sub, node, where);
    });
  }

  /** 對單一項目（圖形、腳位、文字框）做任意的可復原修改（Properties 面板用）。 */
  editItem(ref: ItemRef, label: string, fn: (node: SList) => void): void {
    const n = this.own(ref.symbol);
    const node = this.resolveRef(ref);
    this.mutate(label, n, () => fn(node));
  }

  /** 對符號本身的節點（欄位等）做任意的可復原修改（Library Symbol Properties 的欄位表用）。衍生符號也可以（自有欄位）。 */
  editSymbol(name: string, label: string, fn: (node: SList) => void): void {
    const n = this.node(name);
    this.mutate(label, n, () => fn(n));
  }

  /**
   * 點編輯器的一次拖曳（一個復原步驟）：`fn` 改圖形節點，`pinMoves` 是跟著矩形的邊移動的腳位（位移 mm）。
   */
  editPoint(ref: ItemRef, fn: (node: SList) => void, pinMoves: { ref: ItemRef; dx: number; dy: number }[] = []): void {
    const n = this.own(ref.symbol);
    const node = this.resolveRef(ref);
    const pins = pinMoves.map((m) => ({ node: this.resolveRef(m.ref), dx: m.dx, dy: m.dy }));
    this.mutate('edit point', n, () => {
      fn(node);
      for (const m of pins) transformSymItem(m.node, translateT(m.dx, m.dy));
    });
  }

  updateGraphic(ref: ItemRef, patch: GraphicPatch): void {
    const n = this.own(ref.symbol);
    const node = this.resolveRef(ref);
    this.mutate(`edit ${node.head}`, n, () => applyGraphicPatch(node, patch));
  }

  // ---- 腳位 ----

  addPin(name: string, spec: { number: string; name: string } & PinPatch, where: Placement = { unit: 1, bodyStyle: 1 }): ItemRef {
    const n = this.own(name);
    const node = buildPinNode(spec.number, spec.name, { type: 'passive', at: { x: 0, y: 0 }, ...spec });
    return this.mutate('add pin', n, () => {
      const sub = this.ensureSub(n, where);
      sub.items.push(node);
      return this.refOf(n, sub, node, where);
    });
  }

  updatePin(ref: ItemRef, patch: PinPatch): void {
    const n = this.own(ref.symbol);
    const node = this.resolveRef(ref);
    if (node.head !== 'pin') throw new Error('not a pin');
    if (isNoopPinPatch(decodePin(node), patch, ref.unit)) return;
    this.mutate('edit pin', n, () => writePinPatch(node, patch));
  }

  /** 批次修改腳位（腳位表的批次編輯）：同一個復原步驟。`unit` 把腳位搬到另一個單元（保留 body style）。 */
  editPins(name: string, edits: { ref: ItemRef; patch: PinPatch & { unit?: number } }[]): void {
    if (edits.length === 0) return;
    const n = this.own(name);
    const all = edits.map((e) => ({ node: this.resolveRef(e.ref), ref: e.ref, patch: e.patch }));
    for (const x of all) if (x.node.head !== 'pin') throw new Error('not a pin');
    const nodes = all.filter((x) => !isNoopPinPatch(decodePin(x.node), x.patch, x.ref.unit));
    if (nodes.length === 0) return;
    this.mutate('edit pins', n, () => {
      for (const { node, ref, patch } of nodes) {
        const { unit, ...rest } = patch;
        writePinPatch(node, rest);
        if (unit !== undefined && unit !== ref.unit) {
          if (!Number.isInteger(unit) || unit < 0) throw new Error('invalid unit');
          const from = n.children('symbol').find((s) => s.argText(0) === subName(ref.symbol, ref))!;
          from.remove(node);
          this.ensureSub(n, { unit, bodyStyle: ref.bodyStyle }).push(node);
        }
      }
    });
  }

  /** 以尋找／取代修改腳位名稱（可用正規表示式）。回傳修改的腳數。 */
  renamePins(name: string, refs: ItemRef[], opts: { find: string; replace: string; regex?: boolean }): number {
    const re = opts.regex ? new RegExp(opts.find, 'g') : undefined;
    const edits: { ref: ItemRef; patch: PinPatch }[] = [];
    for (const ref of refs) {
      const cur = decodePin(this.resolveRef(ref)).name;
      const next = re ? cur.replace(re, opts.replace) : cur.split(opts.find).join(opts.replace);
      if (next !== cur) edits.push({ ref, patch: { name: next } });
    }
    this.editPins(name, edits);
    return edits.length;
  }

  /** 依序重新編號：`prefix` + (start + i*step) + `suffix`。 */
  renumberPins(name: string, refs: ItemRef[], opts: { start?: number; step?: number; prefix?: string; suffix?: string } = {}): void {
    const { start = 1, step = 1, prefix = '', suffix = '' } = opts;
    this.editPins(name, refs.map((ref, i) => ({ ref, patch: { number: `${prefix}${start + i * step}${suffix}` } })));
  }

  // ---- 通用項目操作 ----

  private nodesOf(refs: ItemRef[]): { owner: SList; nodes: SList[] } {
    if (refs.length === 0) throw new Error('no items');
    const symbol = refs[0]!.symbol;
    if (refs.some((r) => r.symbol !== symbol)) throw new Error('items belong to different symbols');
    return { owner: this.own(symbol), nodes: refs.map((r) => this.resolveRef(r)) };
  }

  removeItems(refs: ItemRef[]): void {
    if (refs.length === 0) return;
    const { owner, nodes } = this.nodesOf(refs);
    this.mutate('delete items', owner, () => {
      for (const sub of owner.children('symbol')) for (const nd of nodes) sub.remove(nd);
    });
  }

  moveItems(refs: ItemRef[], dx: number, dy: number): void {
    if (refs.length === 0 || (dx === 0 && dy === 0)) return;
    finite(dx, 'dx');
    finite(dy, 'dy');
    const { owner, nodes } = this.nodesOf(refs);
    this.mutate('move', owner, () => nodes.forEach((nd) => transformSymItem(nd, translateT(dx, dy))));
  }

  /** 繞 `center` 旋轉（度，畫面逆時針為正）；腳位的朝向一併旋轉。 */
  rotateItems(refs: ItemRef[], deg: number, center: Vec2): void {
    if (refs.length === 0) return;
    const { owner, nodes } = this.nodesOf(refs);
    const t = rotationT(deg, center);
    this.mutate('rotate', owner, () => nodes.forEach((nd) => transformSymItem(nd, t)));
  }

  /** 鏡射：`horizontal` 左右（x → 2c − x），否則上下。 */
  mirrorItems(refs: ItemRef[], axis: 'horizontal' | 'vertical', c = 0): void {
    if (refs.length === 0) return;
    const { owner, nodes } = this.nodesOf(refs);
    const t = axis === 'horizontal' ? mirrorHorizontalAbout(c) : mirrorVerticalAbout(c);
    this.mutate('mirror', owner, () => nodes.forEach((nd) => transformSymItem(nd, t)));
  }

  /** 剪貼簿文字（KiCad 格式，見 clipboard.ts）：選取項目依單元／樣式分組。 */
  copyText(refs: ItemRef[]): string {
    const { owner, nodes } = this.nodesOf(refs);
    const groups = new Map<string, ClipGroup>();
    refs.forEach((r, i) => {
      const key = `${r.unit}_${r.bodyStyle}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { unit: r.unit, bodyStyle: r.bodyStyle, nodes: [] }));
      g.nodes.push(nodes[i]!);
    });
    return symClipboardText(owner.argText(0) ?? '', [...groups.values()]);
  }

  /**
   * 貼上剪貼簿文字：項目放進 `where` 的單元／樣式，外框中心對準 `at`（沒給時保持原座標；給 `step` 時位移取整到格點）。一個復原步驟；
   * 回傳新項目的參照。內容不是 KiCad 符號或沒有圖形與腳位時丟出錯誤。
   */
  pasteText(name: string, text: string, where: Placement, at?: Vec2, step?: number): ItemRef[] {
    const items = parseSymClipboard(text);
    const owner = this.own(name);
    const c = at ? itemsCentre(items) : null;
    // step：位移取整到格點的倍數，原本在格點上的項目貼上後仍在格點上
    const fit = (d: number): number => (step && step > 0 ? Math.round(d / step) * step : d);
    const dx = at && c ? fit(at.x - c.x) : 0;
    const dy = at && c ? fit(at.y - c.y) : 0;
    return this.mutate('paste', owner, () => {
      const sub = this.ensureSub(owner, where);
      return items.map((c1) => {
        if (dx !== 0 || dy !== 0) transformSymItem(c1, translateT(dx, dy));
        if (c1.head === 'pin') sub.items.push(c1);
        else {
          const firstPin = sub.items.findIndex((x, i) => i >= 2 && x instanceof SList && x.head === 'pin');
          sub.items.splice(firstPin >= 0 ? firstPin : sub.items.length, 0, c1);
        }
        return this.refOf(owner, sub, c1, where);
      });
    });
  }

  /** 複製項目到另一個單元／body style（可加位移）。腳位也會複製（編號相同，記得改）。回傳新參照。 */
  copyItems(refs: ItemRef[], where: Placement, offset: Vec2 = { x: 0, y: 0 }): ItemRef[] {
    const { owner, nodes } = this.nodesOf(refs);
    return this.mutate('copy items', owner, () => {
      const sub = this.ensureSub(owner, where);
      return nodes.map((nd) => {
        const c = nd.clone();
        if (offset.x !== 0 || offset.y !== 0) transformSymItem(c, translateT(offset.x, offset.y));
        if (c.head === 'pin') sub.items.push(c);
        else {
          const firstPin = sub.items.findIndex((x, i) => i >= 2 && x instanceof SList && x.head === 'pin');
          sub.items.splice(firstPin >= 0 ? firstPin : sub.items.length, 0, c);
        }
        return this.refOf(owner, sub, c, where);
      });
    });
  }

  /** 把項目搬到另一個單元／body style。回傳新參照。 */
  moveItemsTo(refs: ItemRef[], where: Placement): ItemRef[] {
    const { owner, nodes } = this.nodesOf(refs);
    return this.mutate('move to unit', owner, () => {
      for (const sub of owner.children('symbol')) for (const nd of nodes) sub.remove(nd);
      const sub = this.ensureSub(owner, where);
      return nodes.map((nd) => {
        if (nd.head === 'pin') sub.items.push(nd);
        else {
          const firstPin = sub.items.findIndex((x, i) => i >= 2 && x instanceof SList && x.head === 'pin');
          sub.items.splice(firstPin >= 0 ? firstPin : sub.items.length, 0, nd);
        }
        return this.refOf(owner, sub, nd, where);
      });
    });
  }

  // ---- 腳位表匯入與大型符號產生 ----

  /** 讀取腳位表文字並轉成列（套用 `splitSlash`）。 */
  parsePins(text: string, opts: ImportOptions = {}): ParsedPinList {
    const parsed = parsePinList(text, opts);
    if (opts.splitSlash) {
      for (const r of parsed.rows) {
        const parts = r.name.split('/').map((p) => p.trim()).filter((p) => p !== '');
        if (parts.length > 1 && !/^~?\{/.test(r.name)) {
          r.name = parts[0]!;
          r.alternates = [...parts.slice(1), ...(r.alternates ?? [])];
        }
      }
    }
    return parsed;
  }

  private buildUnits(rows: PinRow[], opts: ImportOptions, unitBase: number): { layout: LayoutResult; subs: { unit: number; graphics: SList[]; pins: SList[]; name?: string }[] } {
    const layout = layoutPins(rows, opts);
    const subs = layout.units.map((u) => {
      const unit = u.unit + unitBase;
      const rect = buildGraphicNode({ kind: 'rectangle', start: u.rect.start, end: u.rect.end, stroke: { width: opts.bodyStroke ?? 0.254 }, fill: opts.bodyFill ?? 'background' });
      const pins = u.pins.map((p) => buildPinNode(p.number, p.name, { type: p.type, style: p.style, at: p.at, angle: p.angle, length: p.length, hidden: p.hidden, alternates: p.alternates, nameSize: p.nameSize, numberSize: p.numberSize }));
      return { unit, graphics: [rect], pins, name: u.name };
    });
    return { layout, subs };
  }

  /**
   * 由貼上的腳位表建立新符號（例如 144 腳 MCU）。腳位自動配置在各邊與各單元，間距對齊格點，本體矩形自動算大小。
   * 整個建立是一個復原步驟。
   */
  createSymbolFromPinList(name: string, text: string, opts: NewSymbolOptions = {}): ImportReport {
    const parsed = this.parsePins(text, opts);
    const { layout, subs } = this.buildUnits(parsed.rows, opts, 0);
    const spec: SymbolSpec = {
      name,
      reference: opts.reference ?? 'U',
      value: opts.value ?? name,
      footprint: opts.footprint,
      datasheet: opts.datasheet,
      description: opts.description,
      keywords: opts.keywords,
      power: opts.power,
      fields: opts.fields,
      pinNamesOffset: opts.pinNamesOffset !== undefined && opts.pinNamesOffset !== DEFAULT_PIN_NAME_OFFSET ? opts.pinNamesOffset : undefined,
      units: subs.map((s) => ({ unit: s.unit, bodyStyle: 1, graphics: s.graphics, pins: s.pins, name: s.name })),
    };
    const node = buildSymbol(spec);
    this.placeFields(node, layout);
    if (opts.fpFilters && opts.fpFilters.length > 0) node.items.splice(this.lastPropertyIndex(node) + 1, 0, makeField('ki_fp_filters', opts.fpFilters.join(' ')));
    this.moveUnitNames(node);
    this.insertSymbolNode(node);
    return { symbol: name, units: subs.length, pins: parsed.rows.length, warnings: [...parsed.warnings, ...layout.warnings], columns: parsed.columns, header: parsed.header };
  }

  /** 對既有符號匯入腳位表（取代腳位與本體矩形，或追加單元）。一個復原步驟。 */
  importPinList(name: string, text: string, opts: ImportOptions = {}): ImportReport {
    const n = this.own(name);
    const parsed = this.parsePins(text, opts);
    const mode = opts.mode ?? 'replace';
    const unitBase = mode === 'append-units' ? this.unitCount(name) : 0;
    const { layout, subs } = this.buildUnits(parsed.rows, opts, unitBase);
    this.mutate('import pin list', n, () => {
      if (mode === 'replace') {
        for (const s of subsOf(n)) {
          for (const it of s.node.items.slice(2)) if (it instanceof SList && (it.head === 'pin' || it.head === 'rectangle')) s.node.remove(it);
        }
        for (const s of subsOf(n)) if (s.unit > 0 && s.node.items.length <= 2 && !subs.some((x) => x.unit === s.unit)) n.remove(s.node);
      }
      for (const u of subs) {
        const sub = this.ensureSub(n, { unit: u.unit, bodyStyle: 1 });
        const firstPin = sub.items.findIndex((x, i) => i >= 2 && x instanceof SList && x.head === 'pin');
        sub.items.splice(firstPin >= 0 ? firstPin : sub.items.length, 0, ...u.graphics);
        sub.push(...u.pins);
        if (u.name) this.writeUnitName(n, u.unit, u.name);
      }
      if (mode === 'replace') this.placeFields(n, layout);
    });
    return { symbol: name, units: subs.length, pins: parsed.rows.length, warnings: [...parsed.warnings, ...layout.warnings], columns: parsed.columns, header: parsed.header };
  }

  private lastPropertyIndex(n: SList): number {
    return n.items.map((x, i) => (x instanceof SList && x.head === 'property' ? i : -1)).reduce((m, i) => Math.max(m, i), 1);
  }

  private placeFields(n: SList, layout: LayoutResult): void {
    const set = (field: string, at: Vec2): void => {
      const p = n.children('property').find((x) => x.argText(0) === field);
      if (p) this.writeFieldPatch(p, { at, angle: 0, justify: ['left'] });
    };
    set('Reference', layout.referenceAt);
    set('Value', layout.valueAt);
  }

  /** buildSymbol 的 `unit_name` 要放在子符號最前面（KiCad 的順序）。 */
  private moveUnitNames(n: SList): void {
    for (const sub of n.children('symbol')) {
      const u = sub.child('unit_name');
      if (u && sub.items.indexOf(u) !== 2) {
        sub.remove(u);
        sub.items.splice(2, 0, u);
      }
    }
  }
}
