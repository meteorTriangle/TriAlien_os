import { SList, atomText } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { bboxAdd, bboxEmpty, bboxIsEmpty, type BBox } from '../geom/bbox';
import { arcBBox } from '../geom/arc';
import { IDENTITY, applyT, compose, rotateT, scaleT, translateT, type Transform } from '../geom/transform';
import { getAt, isHidden, readProperties } from '../model/base';
import { pt, ptsOf, readFill, readStroke, readTextStyle, type FillType, type Stroke, type TextStyle } from './common';

interface GBase {
  /** 0 = 所有單元共用。 */
  unit: number;
  /** 0 = 所有 body style 共用；1 = 一般；2 = De Morgan。 */
  bodyStyle: number;
  stroke: Stroke;
  fill: FillType;
}
export type SymGraphic =
  | (GBase & { kind: 'polyline'; pts: Vec2[] })
  | (GBase & { kind: 'rect'; start: Vec2; end: Vec2 })
  | (GBase & { kind: 'circle'; center: Vec2; radius: number })
  | (GBase & { kind: 'arc'; start: Vec2; mid: Vec2; end: Vec2 })
  | (GBase & { kind: 'bezier'; pts: Vec2[] })
  | (GBase & { kind: 'text'; text: string; at: Vec2; angle: number; style: TextStyle })
  | (GBase & { kind: 'textbox'; text: string; start: Vec2; end: Vec2; angle: number; style: TextStyle });

export type PinType = string;

export interface SymPin {
  number: string;
  name: string;
  /** input / output / bidirectional / tri_state / passive / free / unspecified / power_in / power_out / open_collector / open_emitter / no_connect */
  type: PinType;
  /** line / inverted / clock / inverted_clock / input_low / clock_low / output_low / edge_clock_high / non_logic */
  shape: string;
  /** 連線端（符號座標，y 向上）。 */
  at: Vec2;
  /** 腳朝符號本體延伸的方向（度，0 = +x）。 */
  angle: number;
  length: number;
  hidden: boolean;
  unit: number;
  bodyStyle: number;
  alternates: { name: string; type: string; shape: string }[];
  node: SList;
}

export interface SymbolShape {
  name: string;
  extends?: string;
  power: 'none' | 'local' | 'global';
  unitCount: number;
  bodyStyleCount: number;
  pinNamesOffset: number;
  pinNamesHidden: boolean;
  pinNumbersHidden: boolean;
  /** 單元名稱（`unit_name`）：unit → 名稱。 */
  unitNames: Map<number, string>;
  properties: Map<string, string>;
  graphics: SymGraphic[];
  pins: SymPin[];
}

const SUB_RE = /_(\d+)_(\d+)$/;

function readGraphic(n: SList, unit: number, bodyStyle: number): SymGraphic | undefined {
  const g = { unit, bodyStyle, stroke: readStroke(n), fill: readFill(n) };
  switch (n.head) {
    case 'polyline':
      return { ...g, kind: 'polyline', pts: ptsOf(n) };
    case 'rectangle':
      return { ...g, kind: 'rect', start: pt(n, 'start'), end: pt(n, 'end') };
    case 'circle':
      return { ...g, kind: 'circle', center: pt(n, 'center'), radius: n.num('radius', 0) };
    case 'arc':
      return { ...g, kind: 'arc', start: pt(n, 'start'), mid: pt(n, 'mid'), end: pt(n, 'end') };
    case 'bezier':
      return { ...g, kind: 'bezier', pts: ptsOf(n) };
    case 'text':
      // 符號庫中的文字角度以 0.1° 為單位（KiCad 沿用舊格式）
      return { ...g, kind: 'text', text: n.argText(0) ?? '', at: pt(n, 'at'), angle: getAt(n).angle / 10, style: readTextStyle(n.child('effects')) };
    case 'text_box':
      return { ...g, kind: 'textbox', text: n.argText(0) ?? '', start: pt(n, 'at'), end: { x: 0, y: 0 }, angle: getAt(n).angle, style: readTextStyle(n.child('effects')) };
    default:
      return undefined;
  }
}

function readPin(n: SList, unit: number, bodyStyle: number): SymPin {
  const at = getAt(n);
  const nameNode = n.child('name');
  const numNode = n.child('number');
  return {
    number: numNode?.argText(0) ?? '',
    name: nameNode?.argText(0) ?? '',
    type: atomText(n.arg(0)) ?? 'unspecified',
    shape: atomText(n.arg(1)) ?? 'line',
    at: { x: at.x, y: at.y },
    angle: at.angle,
    length: n.num('length', 0),
    hidden: isHidden(n) || n.flag('hide'),
    unit,
    bodyStyle,
    alternates: n.children('alternate').map((a) => ({ name: a.argText(0) ?? '', type: atomText(a.arg(1)) ?? 'unspecified', shape: atomText(a.arg(2)) ?? 'line' })),
    node: n,
  };
}

/** 解析一個 `(symbol …)`（符號庫或原理圖 `lib_symbols` 內）。`extends` 不展開，見 `SymbolLibDoc.resolve`。 */
export function extractSymbol(sym: SList): SymbolShape {
  const name = sym.argText(0) ?? '';
  const powerNode = sym.child('power');
  const pwr = powerNode ? (atomText(powerNode.arg(0)) === 'local' ? 'local' : 'global') : 'none';
  const shape: SymbolShape = {
    name,
    extends: sym.text('extends'),
    power: pwr,
    unitCount: 1,
    bodyStyleCount: 1,
    pinNamesOffset: sym.child('pin_names')?.num('offset', 0.508) ?? 0.508,
    pinNamesHidden: sym.child('pin_names')?.flag('hide') ?? false,
    pinNumbersHidden: sym.child('pin_numbers')?.flag('hide') ?? false,
    unitNames: new Map(),
    properties: readProperties(sym),
    graphics: [],
    pins: [],
  };
  const collect = (parent: SList, unit: number, style: number): void => {
    for (const c of parent.lists()) {
      if (c.head === 'pin') shape.pins.push(readPin(c, unit, style));
      else {
        const g = readGraphic(c, unit, style);
        if (g) shape.graphics.push(g);
      }
    }
  };
  collect(sym, 0, 0); // KiCad 以前的格式可能直接把圖形放在最上層
  for (const sub of sym.children('symbol')) {
    const m = SUB_RE.exec(sub.argText(0) ?? '');
    if (!m) continue;
    const unit = Number(m[1]);
    const style = Number(m[2]);
    if (unit > shape.unitCount) shape.unitCount = unit;
    if (style > shape.bodyStyleCount) shape.bodyStyleCount = style;
    const un = sub.text('unit_name');
    if (un !== undefined) shape.unitNames.set(unit, un);
    collect(sub, unit, style);
  }
  return shape;
}

const matches = (u: number, s: number, unit: number, body: number): boolean => (u === 0 || unit === 0 || u === unit) && (s === 0 || body === 0 || s === body);

/** 取出特定 unit / body style 要顯示的圖形與腳位（共用的 unit 0／style 0 一併包含）。`unit`/`bodyStyle` 傳 0 表示全部。 */
export function symbolItems(shape: SymbolShape, unit = 1, bodyStyle = 1): { graphics: SymGraphic[]; pins: SymPin[] } {
  return {
    graphics: shape.graphics.filter((g) => matches(g.unit, g.bodyStyle, unit, bodyStyle)),
    pins: shape.pins.filter((p) => matches(p.unit, p.bodyStyle, unit, bodyStyle)),
  };
}

/**
 * 符號座標 → 原理圖座標。符號庫座標 y 向上，原理圖 y 向下，所以先翻 y，再旋轉 `angle` 度（逆時針為正），
 * 再鏡射（`mirror x` 上下、`mirror y` 左右，在旋轉之後），最後平移到 `at`。
 */
export function symbolTransform(at: Vec2, angle = 0, mirror?: 'x' | 'y' | 'xy' | string): Transform {
  // KiCad 先旋轉再鏡射（以 kicad-cli 實測確認：rot90 + mirror x 與 mirror x + rot90 的結果不同）
  let t: Transform = compose(rotateT(angle), scaleT(1, -1));
  if (mirror === 'x' || mirror === 'xy') t = compose(scaleT(1, -1), t);
  if (mirror === 'y' || mirror === 'xy') t = compose(scaleT(-1, 1), t);
  return compose(translateT(at.x, at.y), t);
}

/** 腳位在原理圖上的連線點。 */
export const pinPosition = (pin: SymPin, t: Transform): Vec2 => applyT(t, pin.at);

/** 腳位朝外（導線接入）方向的單位向量（原理圖座標）。 */
export function pinOutward(pin: SymPin, t: Transform): Vec2 {
  const o = applyT({ ...t, e: 0, f: 0 }, { x: Math.cos((pin.angle * Math.PI) / 180), y: -Math.sin((pin.angle * Math.PI) / 180) });
  // 腳從連線點朝本體延伸，導線方向相反
  return { x: -o.x, y: -o.y };
}

/** 圖形（符號座標）的外框，含腳位。 */
export function symbolBBox(shape: SymbolShape, unit = 1, bodyStyle = 1): BBox {
  const b = bboxEmpty();
  const { graphics, pins } = symbolItems(shape, unit, bodyStyle);
  for (const g of graphics) {
    switch (g.kind) {
      case 'polyline':
      case 'bezier':
        g.pts.forEach((p) => bboxAdd(b, p));
        break;
      case 'rect':
      case 'textbox':
        bboxAdd(b, g.start);
        bboxAdd(b, g.end);
        break;
      case 'circle':
        bboxAdd(b, { x: g.center.x - g.radius, y: g.center.y - g.radius });
        bboxAdd(b, { x: g.center.x + g.radius, y: g.center.y + g.radius });
        break;
      case 'arc': {
        const a = arcBBox({ start: g.start, mid: g.mid, end: g.end });
        bboxAdd(b, { x: a.minX, y: a.minY });
        bboxAdd(b, { x: a.maxX, y: a.maxY });
        break;
      }
      case 'text':
        bboxAdd(b, g.at);
        break;
    }
  }
  for (const p of pins) {
    bboxAdd(b, p.at);
    const r = (p.angle * Math.PI) / 180;
    bboxAdd(b, { x: p.at.x + Math.cos(r) * p.length, y: p.at.y + Math.sin(r) * p.length });
  }
  return bboxIsEmpty(b) ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : b;
}

export { IDENTITY };
