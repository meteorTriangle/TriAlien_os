import type { ParseOptions } from '../sexpr/parse';
import { SList, list, sym } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { round6 } from '../units';
import { newUuid } from '../uuid';
import { extractFootprint, type FootprintShape } from '../extract/footprint';
import { FORMAT, insertAfter, setHeader, yesNo } from './base';
import { EdaDocument, parseRoot } from './document';
import { fpProperty, fpText, gArc, gCircle, gLine, gPoly, gRect, type GraphicStyle, type TextSpec } from './graphics';

export type PadKind = 'smd' | 'thru_hole' | 'np_thru_hole' | 'connect';
export type PadShapeName = 'circle' | 'rect' | 'oval' | 'roundrect' | 'trapezoid' | 'custom';

export interface PadSpec {
  number: string;
  type: PadKind;
  shape: PadShapeName;
  at: Vec2;
  /** 檔案角度（.kicad_pcb 內為絕對角度）。 */
  angle?: number;
  size: Vec2;
  /** 鑽孔：圓孔直徑或橢圓孔 `{x,y}`。 */
  drill?: number | { x: number; y: number };
  layers?: string[];
  roundrectRatio?: number;
  rectDelta?: Vec2;
  /** 自訂焊盤圖元（`gr_poly` 等節點，由 `gPoly('gr_', …)` 建立）。 */
  primitives?: SList[];
  anchor?: 'rect' | 'circle';
  net?: string;
  pinFunction?: string;
  pinType?: string;
  /** 例如 `{ x: 0.5, y: 0 }`：焊盤與阻焊／錫膏邊距。 */
  maskMargin?: number;
  pasteMargin?: number;
  uuid?: string | false;
}

export const defaultPadLayers = (type: PadKind): string[] => (type === 'smd' ? ['F.Cu', 'F.Mask', 'F.Paste'] : type === 'connect' ? ['F.Cu', 'F.Mask'] : ['*.Cu', '*.Mask']);

/** 建立 `(pad …)` 節點。 */
export function buildPad(p: PadSpec): SList {
  const at = list('at', round6(p.at.x), round6(p.at.y));
  if (p.angle) at.push(round6(p.angle));
  const n = list('pad', p.number, sym(p.type), sym(p.shape), at, list('size', round6(p.size.x), round6(p.size.y)));
  if (p.rectDelta) n.push(list('rect_delta', round6(p.rectDelta.x), round6(p.rectDelta.y)));
  if (p.drill !== undefined) n.push(typeof p.drill === 'number' ? list('drill', p.drill) : list('drill', sym('oval'), p.drill.x, p.drill.y));
  n.push(list('layers', ...(p.layers ?? defaultPadLayers(p.type))));
  if (p.type === 'thru_hole') n.push(list('remove_unused_layers', yesNo(false)));
  if (p.shape === 'roundrect') n.push(list('roundrect_rratio', p.roundrectRatio ?? 0.25));
  if (p.maskMargin !== undefined) n.push(list('solder_mask_margin', p.maskMargin));
  if (p.pasteMargin !== undefined) n.push(list('solder_paste_margin', p.pasteMargin));
  if (p.net !== undefined) n.push(list('net', p.net));
  if (p.pinFunction !== undefined) n.push(list('pinfunction', p.pinFunction));
  if (p.pinType !== undefined) n.push(list('pintype', p.pinType));
  if (p.shape === 'custom') {
    n.push(list('options', list('clearance', sym('outline')), list('anchor', sym(p.anchor ?? 'circle'))));
    n.push(list('primitives', ...(p.primitives ?? [])));
  }
  if (p.uuid !== false) n.push(list('uuid', p.uuid ?? newUuid()));
  return n;
}

export interface CreateFootprintOptions {
  name: string;
  layer?: 'F.Cu' | 'B.Cu';
  descr?: string;
  tags?: string;
  /** smd / through_hole / board_only / exclude_from_pos_files … */
  attr?: string[];
  reference?: string;
  value?: string;
}

export class FootprintDoc extends EdaDocument {
  constructor(root: SList) {
    super('mod', root);
  }

  static parse(text: string, opts?: ParseOptions): FootprintDoc {
    return new FootprintDoc(parseRoot(text, 'mod', opts));
  }

  static create(o: CreateFootprintOptions): FootprintDoc {
    const root = list('footprint', o.name);
    setHeader(root, FORMAT.mod.version, FORMAT.mod.generator, FORMAT.generatorVersion);
    root.push(list('layer', o.layer ?? 'F.Cu'));
    if (o.descr !== undefined) root.push(list('descr', o.descr));
    if (o.tags !== undefined) root.push(list('tags', o.tags));
    root.push(
      fpProperty('Reference', o.reference ?? 'REF**', { x: 0, y: -2 }, 'F.SilkS', { uuid: false }),
      fpProperty('Value', o.value ?? o.name, { x: 0, y: 2 }, 'F.Fab', { uuid: false }),
      fpProperty('Datasheet', '', { x: 0, y: 0 }, 'F.Fab', { hide: true, uuid: false }),
      fpProperty('Description', o.descr ?? '', { x: 0, y: 0 }, 'F.Fab', { hide: true, uuid: false }),
    );
    if (o.attr && o.attr.length > 0) root.push(list('attr', ...o.attr.map((a) => sym(a))));
    root.push(list('embedded_fonts', yesNo(false)));
    return new FootprintDoc(root);
  }

  get name(): string {
    return this.root.argText(0) ?? '';
  }

  set name(v: string) {
    this.root.items[1] = v;
  }

  shape(): FootprintShape {
    return extractFootprint(this.root);
  }

  padNodes(): SList[] {
    return this.children('pad');
  }

  /** 新增圖形／焊盤節點：放在 `embedded_fonts`／`model` 之前，同類之後。 */
  private put(node: SList): SList {
    this.insertTop(node, ['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve', 'fp_text', 'pad', 'zone'], ['embedded_fonts', 'model']);
    return node;
  }

  addPad(p: PadSpec): SList {
    return this.put(buildPad(p));
  }

  addLine(a: Vec2, b: Vec2, s: GraphicStyle): SList {
    return this.put(gLine('fp_', a, b, { uuid: false, ...s }));
  }

  addRect(a: Vec2, b: Vec2, s: GraphicStyle): SList {
    return this.put(gRect('fp_', a, b, { uuid: false, ...s }));
  }

  addCircle(c: Vec2, edge: Vec2, s: GraphicStyle): SList {
    return this.put(gCircle('fp_', c, edge, { uuid: false, ...s }));
  }

  addArc(a: Vec2, mid: Vec2, b: Vec2, s: GraphicStyle): SList {
    return this.put(gArc('fp_', a, mid, b, { uuid: false, ...s }));
  }

  addPoly(pts: readonly Vec2[], s: GraphicStyle): SList {
    return this.put(gPoly('fp_', pts, { uuid: false, ...s }));
  }

  addText(t: TextSpec): SList {
    return this.put(fpText({ uuid: false, ...t }));
  }

  /** 3D 模型參考。 */
  addModel(path: string, offset: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1], rotate: [number, number, number] = [0, 0, 0]): SList {
    const xyz = (k: string, v: number[]): SList => list(k, list('xyz', ...v));
    const m = list('model', path, xyz('offset', offset), xyz('scale', scale), xyz('rotate', rotate));
    this.root.push(m);
    return m;
  }

  setProperty(name: string, value: string): SList {
    const p = this.root.children('property').find((x) => x.argText(0) === name);
    if (p) {
      p.items[2] = value;
      return p;
    }
    const np = fpProperty(name, value, { x: 0, y: 0 }, 'F.Fab', { hide: true, uuid: false });
    insertAfter(this.root, np, ['property']);
    return np;
  }
}

