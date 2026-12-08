import { SList, atomText } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { vRotate } from '../geom/vec';
import { bboxAdd, bboxEmpty, bboxIsEmpty, bboxUnion, type BBox } from '../geom/bbox';
import { arcBBox, type Arc3 } from '../geom/arc';
import { padBBox, type PadGeometry, type PadPrimitive, type PadShape } from '../geom/pad';
import { applyT, compose, rotateT, translateT, type Transform } from '../geom/transform';
import { getAt, isHidden, uuidOf } from '../model/base';
import { pt, ptsOf, readFill, readStroke, readTextStyle, type FillType, type Stroke, type TextStyle } from './common';

interface GBase {
  layer: string;
  stroke: Stroke;
  fill: FillType;
  uuid?: string;
  /** 板上銅層圖形的 net（KiCad 7+ 的 `gr_*` 可帶 net，參與連通性）；封裝內圖形沒有。 */
  net?: string;
  node: SList;
}
/** 封裝／板上的圖形（座標：封裝內為封裝本地座標，板上 `gr_*` 為板座標）。 */
export type BoardGraphic =
  | (GBase & { kind: 'line'; start: Vec2; end: Vec2 })
  | (GBase & { kind: 'rect'; start: Vec2; end: Vec2 })
  | (GBase & { kind: 'circle'; center: Vec2; end: Vec2 })
  | (GBase & { kind: 'arc'; start: Vec2; mid: Vec2; end: Vec2 })
  | (GBase & { kind: 'poly'; pts: Vec2[] })
  | (GBase & { kind: 'bezier'; pts: Vec2[] })
  | (GBase & { kind: 'text'; text: string; at: Vec2; angle: number; style: TextStyle; mirrored: boolean; knockout: boolean });

export type PadType = 'thru_hole' | 'smd' | 'connect' | 'np_thru_hole' | string;

export interface Pad {
  number: string;
  type: PadType;
  shape: PadShape;
  /** 封裝本地座標（在 .kicad_pcb 內也是相對封裝原點、未旋轉的座標）。 */
  at: Vec2;
  /** 檔案中的角度：.kicad_mod 內是焊盤自己的角度；.kicad_pcb 內已含封裝旋轉。 */
  angle: number;
  size: Vec2;
  drill?: { oval: boolean; x: number; y: number; offset?: Vec2 };
  layers: string[];
  roundrectRatio?: number;
  rectDelta?: Vec2;
  anchor?: 'rect' | 'circle';
  primitives?: PadPrimitive[];
  /** 以名稱表示的 net（KiCad 10）；舊格式 `(net N "name")` 也會轉成名稱。 */
  net?: string;
  pinFunction?: string;
  pinType?: string;
  uuid?: string;
  node: SList;
}

export interface FootprintShape {
  name: string;
  layer: string;
  at: Vec2;
  angle: number;
  reference: string;
  value: string;
  descr: string;
  tags: string;
  attr: string[];
  properties: Map<string, string>;
  graphics: BoardGraphic[];
  pads: Pad[];
  models: { path: string; offset: [number, number, number]; scale: [number, number, number]; rotate: [number, number, number] }[];
  node: SList;
}

const copperish = (l: string): boolean => l === '*.Cu' || l.endsWith('.Cu');
export { copperish };

export function readNetName(n: SList, netTable?: Map<number, string>): string | undefined {
  const c = n.child('net');
  if (!c) return undefined;
  const a = c.arg(0);
  if (typeof a === 'number') return c.argText(1) ?? netTable?.get(a) ?? '';
  return atomText(a);
}

export function readGraphic(n: SList): BoardGraphic | undefined {
  // 銅層圖形開了防焊時 KiCad 10 寫 (layers "F.Cu" "F.Mask")：主層是第一個
  const base = { layer: n.text('layer') ?? n.child('layers')?.argText(0) ?? '', stroke: readStroke(n), fill: readFill(n), uuid: uuidOf(n), node: n };
  const h = n.head.replace(/^(fp_|gr_)/, '');
  switch (h) {
    case 'line':
      return { ...base, kind: 'line', start: pt(n, 'start'), end: pt(n, 'end') };
    case 'rect':
      return { ...base, kind: 'rect', start: pt(n, 'start'), end: pt(n, 'end') };
    case 'circle':
      return { ...base, kind: 'circle', center: pt(n, 'center'), end: pt(n, 'end') };
    case 'arc':
      return { ...base, kind: 'arc', start: pt(n, 'start'), mid: pt(n, 'mid'), end: pt(n, 'end') };
    case 'poly':
      return { ...base, kind: 'poly', pts: ptsOf(n) };
    case 'curve':
    case 'bezier':
      return { ...base, kind: 'bezier', pts: ptsOf(n) };
    case 'property':
    case 'text': {
      const at = getAt(n);
      const eff = n.child('effects');
      const style = readTextStyle(eff);
      // 封裝欄位（property）：文字是第二個參數；KiCad 10 的隱藏寫在 property 底下的 (hide yes)
      if (h === 'property' && (n.child('hide')?.argText(0) === 'yes' || n.flag('hide'))) style.hidden = true;
      const layer = n.child('layer');
      return {
        ...base,
        kind: 'text',
        // fp_text 有類型（reference/value/user），文字是第二個參數
        text: n.head === 'fp_text' || n.head === 'property' ? (n.argText(1) ?? '') : (n.argText(0) ?? ''),
        at: { x: at.x, y: at.y },
        angle: at.angle,
        style,
        mirrored: style.mirror,
        knockout: layer?.flag('knockout') ?? false,
      };
    }
    default:
      return undefined;
  }
}

const GRAPHIC_HEADS = new Set(['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve', 'fp_text']);

function readPadPrimitives(n: SList): PadPrimitive[] | undefined {
  const prim = n.child('primitives');
  if (!prim) return undefined;
  const out: PadPrimitive[] = [];
  for (const p of prim.lists()) {
    const width = p.child('width')?.argNum(0) ?? p.child('stroke')?.num('width', 0) ?? 0;
    const filled = readFill(p) !== 'none' || p.flag('fill');
    switch (p.head) {
      case 'gr_poly':
        out.push({ kind: 'poly', pts: ptsOf(p), width, filled });
        break;
      case 'gr_line':
        out.push({ kind: 'line', start: pt(p, 'start'), end: pt(p, 'end'), width });
        break;
      case 'gr_rect':
        out.push({ kind: 'rect', start: pt(p, 'start'), end: pt(p, 'end'), width, filled });
        break;
      case 'gr_circle':
        out.push({ kind: 'circle', center: pt(p, 'center'), end: pt(p, 'end'), width, filled });
        break;
      case 'gr_arc':
        out.push({ kind: 'arc', arc: { start: pt(p, 'start'), mid: pt(p, 'mid'), end: pt(p, 'end') } as Arc3, width });
        break;
    }
  }
  return out;
}

export function readPad(n: SList, netTable?: Map<number, string>): Pad {
  const at = getAt(n);
  const size = n.child('size');
  const drill = n.child('drill');
  let d: Pad['drill'];
  if (drill) {
    const oval = atomText(drill.arg(0)) === 'oval';
    const a = oval ? 1 : 0;
    const x = drill.argNum(a);
    const y = oval ? drill.argNum(a + 1) : x;
    const off = drill.child('offset');
    d = { oval, x, y, offset: off ? { x: off.argNum(0), y: off.argNum(1) } : undefined };
  }
  const rd = n.child('rect_delta');
  const opts = n.child('options');
  const anchor = opts?.text('anchor') ?? n.child('options')?.child('anchor')?.argText(0);
  return {
    number: n.argText(0) ?? '',
    type: atomText(n.arg(1)) ?? 'smd',
    shape: (atomText(n.arg(2)) ?? 'circle') as PadShape,
    at: { x: at.x, y: at.y },
    angle: at.angle,
    size: { x: size?.argNum(0) ?? 0, y: size?.argNum(1) ?? size?.argNum(0) ?? 0 },
    drill: d,
    layers: (n.child('layers')?.atoms() ?? []).map((a) => atomText(a as never) ?? ''),
    roundrectRatio: n.child('roundrect_rratio') ? n.num('roundrect_rratio', 0.25) : undefined,
    rectDelta: rd ? { x: rd.argNum(0), y: rd.argNum(1) } : undefined,
    anchor: anchor === 'rect' ? 'rect' : anchor === 'circle' ? 'circle' : undefined,
    primitives: readPadPrimitives(n),
    net: readNetName(n, netTable),
    pinFunction: n.text('pinfunction'),
    pinType: n.text('pintype'),
    uuid: uuidOf(n),
    node: n,
  };
}

/**
 * 焊盤的 `PadGeometry`。`origin`／`rotation` 為封裝在板上的位置與角度（.kicad_mod 內傳預設值即可）。
 * `(at …)` 是鑽孔中心；`(drill … (offset x y))` 其實是銅箔外形相對鑽孔的位移，並且跟著焊盤旋轉（`PAD::ShapePos`，
 * 以 kicad-cli 10.0.8 的 SVG 驗證：TO-92_HandSolder 的第 2 腳銅箔比 `at` 高出 2×0.4 mm）。
 */
export function padGeometry(p: Pad, origin: Vec2 = { x: 0, y: 0 }, fpAngle = 0, absoluteAngle = false): PadGeometry {
  const at = vRotate(p.at, fpAngle);
  const rotation = absoluteAngle ? p.angle : p.angle + fpAngle;
  const off = p.drill?.offset ? vRotate(p.drill.offset, rotation) : { x: 0, y: 0 };
  return {
    at: { x: origin.x + at.x + off.x, y: origin.y + at.y + off.y },
    rotation,
    shape: p.shape,
    size: p.size,
    roundrectRatio: p.roundrectRatio,
    rectDelta: p.rectDelta,
    anchor: p.anchor,
    primitives: p.primitives,
  };
}

export function extractFootprint(fp: SList, netTable?: Map<number, string>): FootprintShape {
  const at = getAt(fp);
  const props = new Map<string, string>();
  let reference = '';
  let value = '';
  const graphics: BoardGraphic[] = [];
  const pads: Pad[] = [];
  const models: FootprintShape['models'] = [];
  for (const c of fp.lists()) {
    const h = c.head;
    if (h === 'pad') pads.push(readPad(c, netTable));
    else if (h === 'property') {
      const k = c.argText(0);
      if (k !== undefined) {
        if (!props.has(k)) props.set(k, c.argText(1) ?? '');
        if (k === 'Reference') reference = c.argText(1) ?? '';
        if (k === 'Value') value = c.argText(1) ?? '';
      }
    } else if (h === 'fp_text') {
      const kind = atomText(c.arg(0));
      if (kind === 'reference') reference = c.argText(1) ?? '';
      else if (kind === 'value') value = c.argText(1) ?? '';
      const g = readGraphic(c);
      if (g && !(kind === 'reference' || kind === 'value') ) graphics.push(g);
    } else if (GRAPHIC_HEADS.has(h)) {
      const g = readGraphic(c);
      if (g) graphics.push(g);
    } else if (h === 'model') {
      const v3 = (name: string): [number, number, number] => {
        const x = c.child(name)?.child('xyz');
        return x ? [x.argNum(0), x.argNum(1), x.argNum(2)] : name === 'scale' ? [1, 1, 1] : [0, 0, 0];
      };
      models.push({ path: c.argText(0) ?? '', offset: c.child('offset') ? v3('offset') : v3('at'), scale: v3('scale'), rotate: v3('rotate') });
    }
  }
  return {
    name: fp.argText(0) ?? '',
    layer: fp.text('layer') ?? 'F.Cu',
    at: { x: at.x, y: at.y },
    angle: at.angle,
    reference,
    value,
    descr: fp.text('descr') ?? '',
    tags: fp.text('tags') ?? '',
    attr: (fp.child('attr')?.atoms() ?? []).map((a) => atomText(a as never) ?? ''),
    properties: props,
    graphics,
    pads,
    models,
    node: fp,
  };
}

/** 封裝本地座標 → 板座標（`flip` 為放在底層時的左右鏡射）。 */
export function footprintTransform(at: Vec2, angle: number, flipped = false): Transform {
  const t = compose(translateT(at.x, at.y), rotateT(angle));
  return flipped ? compose(t, { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 }) : t;
}

const gb = (b: BBox, p: Vec2): void => void bboxAdd(b, p);

/** 圖形外框（含線寬的一半）。 */
export function graphicBBox(g: BoardGraphic): BBox {
  const b = bboxEmpty();
  const hw = g.stroke.width / 2;
  switch (g.kind) {
    case 'line':
    case 'rect':
      gb(b, g.start);
      gb(b, g.end);
      break;
    case 'circle': {
      const r = Math.hypot(g.end.x - g.center.x, g.end.y - g.center.y);
      gb(b, { x: g.center.x - r, y: g.center.y - r });
      gb(b, { x: g.center.x + r, y: g.center.y + r });
      break;
    }
    case 'arc': {
      const a = arcBBox({ start: g.start, mid: g.mid, end: g.end });
      gb(b, { x: a.minX, y: a.minY });
      gb(b, { x: a.maxX, y: a.maxY });
      break;
    }
    case 'poly':
    case 'bezier':
      g.pts.forEach((p) => gb(b, p));
      break;
    case 'text':
      gb(b, g.at);
      break;
  }
  if (bboxIsEmpty(b)) return b;
  return { minX: b.minX - hw, minY: b.minY - hw, maxX: b.maxX + hw, maxY: b.maxY + hw };
}

/** 封裝本地座標下所有圖形與焊盤的外框。 */
export function footprintBBox(fp: FootprintShape, layerFilter?: (layer: string) => boolean): BBox {
  let b = bboxEmpty();
  for (const g of fp.graphics) {
    if (g.kind === 'text') continue;
    if (layerFilter && !layerFilter(g.layer)) continue;
    b = bboxUnion(b, graphicBBox(g));
  }
  for (const p of fp.pads) b = bboxUnion(b, padBBox(padGeometry(p)));
  return b;
}

export { applyT, isHidden };
