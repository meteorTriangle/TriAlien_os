import { type SList, list, sym } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { round6 } from '../units';
import { newUuid } from '../uuid';
import { effectsNode, makePts, strokeNode, yesNo } from './base';

/** 封裝（`fp_`）與板（`gr_`）共用的圖形建構器；節點欄位順序與 KiCad 10 相同。 */
export type GraphicPrefix = 'fp_' | 'gr_';

export interface GraphicStyle {
  layer: string;
  width?: number;
  /** solid / dash / dot / dash_dot / dash_dot_dot / default */
  lineType?: string;
  filled?: boolean;
  /** 不指定 uuid 時自動產生；傳 `false` 不寫入（.kicad_mod 內的圖形慣例不帶 uuid）。 */
  uuid?: string | false;
}

const p2 = (head: string, p: Vec2): SList => list(head, round6(p.x), round6(p.y));

function finish(n: SList, s: GraphicStyle): SList {
  n.push(list('layer', s.layer));
  if (s.uuid !== false) n.push(list('uuid', s.uuid ?? newUuid()));
  return n;
}

const strokeOf = (s: GraphicStyle): SList => strokeNode(s.width ?? 0.1, s.lineType ?? 'solid');
const fillOf = (s: GraphicStyle): SList => list('fill', sym(s.filled ? 'yes' : 'no'));

export const gLine = (pre: GraphicPrefix, a: Vec2, b: Vec2, s: GraphicStyle): SList => finish(list(pre + 'line', p2('start', a), p2('end', b), strokeOf(s)), s);
export const gRect = (pre: GraphicPrefix, a: Vec2, b: Vec2, s: GraphicStyle): SList => finish(list(pre + 'rect', p2('start', a), p2('end', b), strokeOf(s), fillOf(s)), s);
export const gCircle = (pre: GraphicPrefix, c: Vec2, edge: Vec2, s: GraphicStyle): SList => finish(list(pre + 'circle', p2('center', c), p2('end', edge), strokeOf(s), fillOf(s)), s);
export const gArc = (pre: GraphicPrefix, a: Vec2, mid: Vec2, b: Vec2, s: GraphicStyle): SList => finish(list(pre + 'arc', p2('start', a), p2('mid', mid), p2('end', b), strokeOf(s)), s);
export const gPoly = (pre: GraphicPrefix, pts: readonly Vec2[], s: GraphicStyle): SList => finish(list(pre + 'poly', makePts(pts), strokeOf(s), fillOf(s)), s);

export interface TextSpec {
  text: string;
  at: Vec2;
  angle?: number;
  layer: string;
  size?: number;
  thickness?: number;
  justify?: string[];
  mirror?: boolean;
  uuid?: string | false;
}

/** 封裝文字 `(fp_text user "x" …)`。 */
export function fpText(t: TextSpec, kind: 'user' | 'reference' | 'value' = 'user'): SList {
  const n = list('fp_text', sym(kind), t.text, list('at', round6(t.at.x), round6(t.at.y), t.angle ?? 0), list('layer', t.layer));
  if (t.uuid !== false) n.push(list('uuid', t.uuid ?? newUuid()));
  n.push(effectsNode({ size: t.size ?? 1, thickness: t.thickness ?? 0.15, justify: [...(t.justify ?? []), ...(t.mirror ? ['mirror'] : [])] }));
  return n;
}

/** 板上文字 `(gr_text "x" …)`。 */
export function grText(t: TextSpec): SList {
  const n = list('gr_text', t.text, list('at', round6(t.at.x), round6(t.at.y), t.angle ?? 0), list('layer', t.layer));
  if (t.uuid !== false) n.push(list('uuid', t.uuid ?? newUuid()));
  n.push(effectsNode({ size: t.size ?? 1, thickness: t.thickness ?? 0.15, justify: [...(t.justify ?? []), ...(t.mirror ? ['mirror'] : [])] }));
  return n;
}

/** 封裝／板的 `(property "名稱" "值" (at) (layer) [(hide yes)] (effects))`。 */
export function fpProperty(name: string, value: string, at: Vec2, layer: string, opts: { hide?: boolean; size?: number; uuid?: string | false } = {}): SList {
  const n = list('property', name, value, list('at', round6(at.x), round6(at.y), 0), list('layer', layer));
  if (opts.hide) n.push(list('hide', yesNo(true)));
  if (opts.uuid !== undefined && opts.uuid !== false) n.push(list('uuid', opts.uuid));
  n.push(effectsNode({ size: opts.size ?? 1, thickness: opts.size === undefined ? 0.15 : opts.size * 0.15 }));
  return n;
}

