import { SList, atomText } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { getFontSize, getJustify, isHidden, readPts } from '../model/base';

export interface Stroke {
  width: number;
  /** default / solid / dash / dot / dash_dot / dash_dot_dot */
  type: string;
  color?: [number, number, number, number];
}

export type FillType = 'none' | 'outline' | 'background' | 'color';

export interface TextStyle {
  w: number;
  h: number;
  bold: boolean;
  italic: boolean;
  justify: string[];
  hidden: boolean;
  mirror: boolean;
  /** 筆畫粗細（`(font (thickness …))`）；沒寫是 undefined。 */
  thickness?: number;
}

export const pt = (n: SList | undefined, name: string): Vec2 => {
  const c = n?.child(name);
  return { x: c?.argNum(0) ?? 0, y: c?.argNum(1) ?? 0 };
};

export function readStroke(n: SList): Stroke {
  const s = n.child('stroke');
  const col = s?.child('color');
  const color = col ? ([col.argNum(0), col.argNum(1), col.argNum(2), col.argNum(3)] as [number, number, number, number]) : undefined;
  if (s) return { width: s.num('width', 0), type: s.text('type') ?? 'default', color };
  // 舊格式：直接 (width w)
  return { width: n.num('width', 0), type: 'default' };
}

export function readFill(n: SList): FillType {
  const f = n.child('fill');
  if (!f) return 'none';
  const t = f.text('type');
  if (t === 'outline' || t === 'background' || t === 'color' || t === 'none') return t;
  // 舊格式 (fill yes) / (fill none)；PCB 圖形 (fill solid)
  const a = atomText(f.arg(0));
  return a === 'yes' || a === 'solid' ? 'outline' : 'none';
}

export function readTextStyle(effects: SList | undefined): TextStyle {
  const { w, h } = getFontSize(effects);
  const font = effects?.child('font');
  const j = getJustify(effects);
  return {
    w,
    h,
    bold: font?.flag('bold') ?? false,
    italic: font?.flag('italic') ?? false,
    justify: j.filter((x) => x !== 'mirror'),
    hidden: effects ? isHidden(effects) : false,
    mirror: j.includes('mirror'),
    thickness: font?.child('thickness')?.argNum(0),
  };
}

export const ptsOf = (n: SList): Vec2[] => readPts(n.child('pts'));
