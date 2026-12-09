import type { ParseOptions } from '../sexpr/parse';
import { SList, atomText, list, sym, type Node } from '../sexpr/types';
import { newUuid } from '../uuid';
import { round6 } from '../units';
import type { Vec2 } from '../geom/vec';
import { applyT } from '../geom/transform';
import { extractSymbol, symbolItems, symbolTransform, type SymbolShape } from '../extract/symbol';
import { FORMAT, effectsNode, getAt, makePts, readProperties, setHeader, strokeNode, yesNo } from './base';
import { EdaDocument, parseRoot } from './document';

// 群組在符號之後、圖紙之前（rec-sdb1 place：…symbol、group；sheet：wire、group、sheet）
export const SCH_ITEM_ORDER = [
  'junction', 'no_connect', 'bus_entry', 'wire', 'bus', 'polyline', 'arc', 'circle', 'rectangle', 'bezier', 'rule_area', 'image',
  'text', 'text_box', 'table', 'label', 'global_label', 'hierarchical_label', 'directive_label', 'netclass_flag', 'symbol', 'group', 'sheet',
] as const;
const SCH_TAIL = ['sheet_instances', 'symbol_instances', 'embedded_fonts', 'embedded_files'];

export type LabelShape = 'input' | 'output' | 'bidirectional' | 'tri_state' | 'passive';

export interface SchSymbolInstance {
  node: SList;
  libId: string;
  /** `lib_name`（符號被改名／分岔時，`lib_symbols` 內實際使用的名稱）。 */
  libName?: string;
  at: Vec2;
  angle: number;
  mirror?: 'x' | 'y';
  unit: number;
  bodyStyle: number;
  properties: Map<string, string>;
  uuid?: string;
  dnp: boolean;
  inBom: boolean;
  onBoard: boolean;
  excludeFromSim: boolean;
  /** 每個 instances/project/path 的 `(reference …)`、`(unit …)`。 */
  instances: { project: string; path: string; reference: string; unit: number }[];
  pins: { number: string; uuid?: string; alternate?: string }[];
}

export interface SchSheet {
  node: SList;
  at: Vec2;
  size: Vec2;
  uuid?: string;
  name: string;
  file: string;
  pins: { name: string; type: string; at: Vec2; angle: number; node: SList }[];
  instances: { project: string; path: string; page: string }[];
}

export function readSymbolInstance(n: SList): SchSymbolInstance {
  const at = getAt(n);
  const mir = n.child('mirror');
  const mirrorTxt = mir ? atomText(mir.arg(0)) : undefined;
  const instances: SchSymbolInstance['instances'] = [];
  for (const pr of n.child('instances')?.children('project') ?? []) {
    for (const p of pr.children('path')) {
      instances.push({ project: pr.argText(0) ?? '', path: p.argText(0) ?? '', reference: p.text('reference') ?? '', unit: p.num('unit', 1) });
    }
  }
  return {
    node: n,
    libId: n.text('lib_id') ?? '',
    libName: n.text('lib_name'),
    at: { x: at.x, y: at.y },
    angle: at.angle,
    mirror: mirrorTxt === 'x' || mirrorTxt === 'y' ? mirrorTxt : undefined,
    unit: n.num('unit', 1),
    bodyStyle: n.child('body_style') ? n.num('body_style', 1) : n.num('convert', 1),
    properties: readProperties(n),
    uuid: n.text('uuid'),
    dnp: n.flag('dnp'),
    inBom: n.flag('in_bom', true),
    onBoard: n.flag('on_board', true),
    excludeFromSim: n.flag('exclude_from_sim'),
    instances,
    pins: n.children('pin').map((p) => ({ number: p.argText(0) ?? '', uuid: p.text('uuid'), alternate: p.text('alternate') })),
  };
}

export function readSheet(n: SList): SchSheet {
  const props = readProperties(n);
  const at = getAt(n);
  const size = n.child('size');
  const instances: SchSheet['instances'] = [];
  for (const pr of n.child('instances')?.children('project') ?? []) {
    for (const p of pr.children('path')) instances.push({ project: pr.argText(0) ?? '', path: p.argText(0) ?? '', page: p.text('page') ?? '' });
  }
  return {
    node: n,
    at: { x: at.x, y: at.y },
    size: { x: size?.argNum(0) ?? 0, y: size?.argNum(1) ?? 0 },
    uuid: n.text('uuid'),
    name: props.get('Sheetname') ?? props.get('Sheet name') ?? '',
    file: props.get('Sheetfile') ?? props.get('Sheet file') ?? '',
    pins: n.children('pin').map((p) => {
      const a = getAt(p);
      return { name: p.argText(0) ?? '', type: atomText(p.arg(1)) ?? 'input', at: { x: a.x, y: a.y }, angle: a.angle, node: p };
    }),
    instances,
  };
}

export interface AddSymbolOptions {
  /** `Library:Name`。 */
  libId: string;
  /** 符號定義（來自符號庫的 `(symbol …)`）；原理圖尚未包含此符號時用它加入 `lib_symbols`。 */
  libSymbol?: SList;
  at: Vec2;
  angle?: number;
  mirror?: 'x' | 'y';
  unit?: number;
  bodyStyle?: number;
  reference?: string;
  value?: string;
  footprint?: string;
  datasheet?: string;
  description?: string;
  uuid?: string;
  /** instances 的專案名稱與頁面路徑（預設：專案 `projectName`、根圖 `/<uuid>`）。 */
  project?: string;
  path?: string;
}

export interface CreateSchematicOptions {
  uuid?: string;
  paper?: string;
  title?: string;
  date?: string;
  rev?: string;
  company?: string;
  comments?: string[];
}

export class SchematicDoc extends EdaDocument {
  constructor(root: SList) {
    super('sch', root);
  }

  static parse(text: string, opts?: ParseOptions): SchematicDoc {
    return new SchematicDoc(parseRoot(text, 'sch', opts));
  }

  /** 建立空白原理圖（鎖定版本）。 */
  static create(o: CreateSchematicOptions = {}): SchematicDoc {
    const root = list('kicad_sch');
    setHeader(root, FORMAT.sch.version, FORMAT.sch.generator, FORMAT.generatorVersion);
    root.push(list('uuid', o.uuid ?? newUuid()), list('paper', o.paper ?? 'A4'));
    if (o.title || o.date || o.rev || o.company || o.comments) {
      const tb = list('title_block');
      if (o.title !== undefined) tb.push(list('title', o.title));
      if (o.date !== undefined) tb.push(list('date', o.date));
      if (o.rev !== undefined) tb.push(list('rev', o.rev));
      if (o.company !== undefined) tb.push(list('company', o.company));
      (o.comments ?? []).forEach((c, i) => tb.push(list('comment', i + 1, c)));
      root.push(tb);
    }
    root.push(list('lib_symbols'), list('sheet_instances', list('path', '/', list('page', '1'))), list('embedded_fonts', sym('no')));
    return new SchematicDoc(root);
  }

  get uuid(): string {
    return this.root.text('uuid') ?? '';
  }

  get paper(): string {
    return this.root.text('paper') ?? 'A4';
  }

  libSymbolNodes(): SList[] {
    return this.root.child('lib_symbols')?.children('symbol') ?? [];
  }

  /** `lib_symbols` 內名稱（`Lib:Name`）對應的節點。 */
  libSymbolNode(name: string): SList | undefined {
    return this.libSymbolNodes().find((s) => s.argText(0) === name);
  }

  libSymbol(name: string): SymbolShape | undefined {
    const n = this.libSymbolNode(name);
    return n ? extractSymbol(n) : undefined;
  }

  wires(): SList[] {
    return this.children('wire');
  }
  buses(): SList[] {
    return this.children('bus');
  }
  junctions(): SList[] {
    return this.children('junction');
  }
  noConnects(): SList[] {
    return this.children('no_connect');
  }
  busEntries(): SList[] {
    return this.children('bus_entry');
  }
  labels(): SList[] {
    return this.children('label');
  }
  globalLabels(): SList[] {
    return this.children('global_label');
  }
  hierLabels(): SList[] {
    return this.children('hierarchical_label');
  }
  symbolNodes(): SList[] {
    return this.children('symbol');
  }
  symbols(): SchSymbolInstance[] {
    return this.symbolNodes().map(readSymbolInstance);
  }
  sheetNodes(): SList[] {
    return this.children('sheet');
  }
  sheets(): SchSheet[] {
    return this.sheetNodes().map(readSheet);
  }

  /** `(bus_alias "NAME" (members …))` → NAME → 成員。 */
  busAliases(): Map<string, string[]> {
    const m = new Map<string, string[]>();
    for (const a of this.children('bus_alias')) m.set(a.argText(0) ?? '', (a.child('members')?.atoms() ?? []).map((x) => atomText(x as never) ?? ''));
    return m;
  }

  private insert(node: SList): SList {
    this.insertTop(node, SCH_ITEM_ORDER, SCH_TAIL);
    return node;
  }

  private line(head: 'wire' | 'bus', a: Vec2, b: Vec2, uuid?: string): SList {
    return this.insert(list(head, makePts([a, b]), strokeNode(0, head === 'bus' ? 'default' : 'default'), list('uuid', uuid ?? newUuid())));
  }

  addWire(a: Vec2, b: Vec2, uuid?: string): SList {
    return this.line('wire', a, b, uuid);
  }

  addBus(a: Vec2, b: Vec2, uuid?: string): SList {
    return this.line('bus', a, b, uuid);
  }

  addJunction(at: Vec2, diameter = 0, uuid?: string): SList {
    return this.insert(list('junction', list('at', round6(at.x), round6(at.y)), list('diameter', diameter), list('color', 0, 0, 0, 0), list('uuid', uuid ?? newUuid())));
  }

  addNoConnect(at: Vec2, uuid?: string): SList {
    return this.insert(list('no_connect', list('at', round6(at.x), round6(at.y)), list('uuid', uuid ?? newUuid())));
  }

  addBusEntry(at: Vec2, size: Vec2 = { x: 2.54, y: 2.54 }, uuid?: string): SList {
    return this.insert(list('bus_entry', list('at', round6(at.x), round6(at.y)), list('size', size.x, size.y), strokeNode(0), list('uuid', uuid ?? newUuid())));
  }

  private labelNode(head: string, text: string, at: Vec2, angle: number, shape?: LabelShape, uuid?: string): SList {
    const right = angle === 180 || angle === 270;
    const n = list(head, text);
    if (shape) n.push(list('shape', sym(shape)));
    n.push(list('at', round6(at.x), round6(at.y), angle), effectsNode({ justify: [right ? 'right' : 'left', 'bottom'] }), list('uuid', uuid ?? newUuid()));
    return n;
  }

  addLabel(text: string, at: Vec2, angle = 0, uuid?: string): SList {
    return this.insert(this.labelNode('label', text, at, angle, undefined, uuid));
  }

  addGlobalLabel(text: string, shape: LabelShape, at: Vec2, angle = 0, uuid?: string): SList {
    const n = this.labelNode('global_label', text, at, angle, shape, uuid);
    n.push(list('property', 'Intersheetrefs', '${INTERSHEET_REFS}', list('at', round6(at.x), round6(at.y), 0), effectsNode({ justify: ['left'], hide: true })));
    return this.insert(n);
  }

  addHierLabel(text: string, shape: LabelShape, at: Vec2, angle = 0, uuid?: string): SList {
    return this.insert(this.labelNode('hierarchical_label', text, at, angle, shape, uuid));
  }

  addText(text: string, at: Vec2, angle = 0, uuid?: string): SList {
    return this.insert(list('text', text, list('exclude_from_sim', yesNo(false)), list('at', round6(at.x), round6(at.y), angle), effectsNode({ justify: ['left', 'bottom'] }), list('uuid', uuid ?? newUuid())));
  }

  /** 加入 `lib_symbols`（已存在同名則回傳既有節點）。符號以 `Lib:Name` 命名，單元子符號維持原名。 */
  addLibSymbol(libId: string, def: SList): SList {
    const ex = this.libSymbolNode(libId);
    if (ex) return ex;
    const c = def.clone();
    c.items[1] = libId;
    let ls = this.root.child('lib_symbols');
    if (!ls) {
      ls = list('lib_symbols');
      const header = new Set(['version', 'generator', 'generator_version', 'uuid', 'paper', 'title_block']);
      const items = this.root.items;
      let at = 1;
      while (at < items.length && items[at] instanceof SList && header.has((items[at] as SList).head)) at++;
      items.splice(at, 0, ls);
    }
    ls.push(c);
    return c;
  }

  /** 放置符號：視需要加入 `lib_symbols`，並建立 Reference／Value／Footprint 等欄位、各腳位 uuid 與 instances。 */
  addSymbol(o: AddSymbolOptions): SList {
    const angle = o.angle ?? 0;
    const unit = o.unit ?? 1;
    const body = o.bodyStyle ?? 1;
    const def = o.libSymbol ? this.addLibSymbol(o.libId, o.libSymbol) : this.libSymbolNode(o.libId);
    const shape = def ? extractSymbol(def) : undefined;
    const t = symbolTransform(o.at, angle, o.mirror);
    const ref = o.reference ?? (shape?.properties.get('Reference') ?? 'U').replace(/\?$/, '') + '?';
    const props: [string, string, boolean][] = [
      ['Reference', ref, false],
      ['Value', o.value ?? shape?.properties.get('Value') ?? '', false],
      ['Footprint', o.footprint ?? shape?.properties.get('Footprint') ?? '', true],
      ['Datasheet', o.datasheet ?? shape?.properties.get('Datasheet') ?? '', true],
      ['Description', o.description ?? shape?.properties.get('Description') ?? '', true],
    ];
    const isPower = shape?.power !== undefined && shape.power !== 'none';
    const id = o.uuid ?? newUuid();
    const n = list('symbol', list('lib_id', o.libId), list('at', round6(o.at.x), round6(o.at.y), angle));
    if (o.mirror) n.push(list('mirror', sym(o.mirror)));
    n.push(list('unit', unit), list('body_style', body), list('exclude_from_sim', yesNo(false)), list('in_bom', yesNo(!isPower)), list('on_board', yesNo(true)), list('in_pos_files', yesNo(!isPower)), list('dnp', yesNo(false)), list('uuid', id));
    const libProps = def ? def.children('property') : [];
    for (const [name, value, hide] of props) {
      const lp = libProps.find((p) => p.argText(0) === name);
      const la = lp ? getAt(lp) : { x: 0, y: 0, angle: 0 };
      const pos = lp ? applyT(t, { x: la.x, y: la.y }) : { x: o.at.x, y: o.at.y };
      const hidden = hide || (lp?.child('effects') ? (lp.child('effects')!.flag('hide') || lp.flag('hide')) : false) || (isPower && name === 'Reference');
      const sizeNode = lp?.child('effects')?.child('font')?.child('size');
      const eff = effectsNode({ size: sizeNode ? [sizeNode.argNum(0), sizeNode.argNum(1)] : 1.27, hide: false, justify: lp ? undefined : undefined });
      const pr = list('property', name, value, list('at', round6(pos.x), round6(pos.y), (la.angle + angle) % 180));
      if (hidden) pr.push(list('hide', yesNo(true)));
      pr.push(list('show_name', yesNo(false)), list('do_not_autoplace', yesNo(false)), eff);
      n.push(pr);
    }
    if (shape) {
      const seen = new Set<string>();
      for (const p of symbolItems(shape, unit, body).pins) {
        if (seen.has(p.number)) continue;
        seen.add(p.number);
        n.push(list('pin', p.number, list('uuid', newUuid())));
      }
    }
    const root = this.uuid;
    n.push(list('instances', list('project', o.project ?? '', list('path', o.path ?? `/${root}`, list('reference', ref), list('unit', unit)))));
    return this.insert(n);
  }

  addSheet(o: { at: Vec2; size: Vec2; name: string; file: string; uuid?: string; project?: string; path?: string; page?: string; border?: [number, number, number, number]; background?: [number, number, number, number] }): SList {
    const id = o.uuid ?? newUuid();
    const mk = (k: string, v: string, y: number, just: string): SList =>
      list('property', k, v, list('at', round6(o.at.x), round6(y), 0), list('show_name', yesNo(false)), list('do_not_autoplace', yesNo(false)), effectsNode({ justify: ['left', just] }));
    const n = list(
      'sheet',
      list('at', round6(o.at.x), round6(o.at.y)),
      list('size', o.size.x, o.size.y),
      list('exclude_from_sim', yesNo(false)),
      list('in_bom', yesNo(true)),
      list('on_board', yesNo(true)),
      list('dnp', yesNo(false)),
      // KiCad 10.0.8 自動擺放的欄位：Sheetname 在上緣上方 0.7116、Sheetfile 在下緣下方 0.5846（1.27 字高；rec-sdb1 sheet，
      // 範例專案 49 張圖紙相同）
      list('fields_autoplaced', yesNo(true)),
      strokeNode(0.1524, 'solid', o.border),
      list('fill', list('color', ...(o.background ?? [0, 0, 0, 0]))),
      list('uuid', id),
      mk('Sheetname', o.name, o.at.y - 0.7116, 'bottom'),
      mk('Sheetfile', o.file, o.at.y + o.size.y + 0.5846, 'top'),
      list('instances', list('project', o.project ?? '', list('path', o.path ?? `/${this.uuid}`, list('page', o.page ?? '2')))),
    );
    return this.insert(n);
  }

  /** 在既有 sheet 上加入階層腳位。 */
  addSheetPin(sheet: SList, name: string, type: LabelShape, at: Vec2, angle: number, uuid?: string): SList {
    const pin = list('pin', name, sym(type), list('at', round6(at.x), round6(at.y), angle), list('uuid', uuid ?? newUuid()), effectsNode({ justify: [angle === 0 ? 'right' : 'left'] }));
    const items = sheet.items;
    let at2 = -1;
    for (let i = items.length - 1; i >= 1; i--) {
      const it = items[i];
      if (it instanceof SList && (it.head === 'pin' || it.head === 'property')) {
        at2 = i + 1;
        break;
      }
    }
    items.splice(at2 < 0 ? items.length : at2, 0, pin);
    return pin;
  }

  /** 設定符號欄位值（Reference 同時更新 instances 內的 reference）。 */
  setSymbolProperty(symbolNode: SList, name: string, value: string): void {
    const p = symbolNode.children('property').find((x) => x.argText(0) === name);
    if (p) p.items[2] = value;
    else symbolNode.push(list('property', name, value, list('at', 0, 0, 0), list('hide', yesNo(true)), effectsNode()));
    if (name === 'Reference') for (const pa of symbolNode.child('instances')?.children('project').flatMap((x) => x.children('path')) ?? []) pa.set('reference', [value], []);
  }
}

export type SchNode = Node;
