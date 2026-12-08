// `.kicad_dru` 自訂規則的解析（15-F）：語法依 KiCad 手冊的 Custom Design Rules。
import { atomText, parse, type SList } from '@webos/eda-core';

export interface DruConstraint {
  type: string;
  min?: number;
  opt?: number;
  max?: number;
  /** disallow 的物件種類（track、via、pad…）。 */
  disallow?: string[];
}

export interface DruRule {
  name: string;
  /** outer／inner／層名；沒有就是全部層。 */
  layer?: string;
  condition: string;
  constraints: DruConstraint[];
  severity?: string;
  /** 在檔案中的順序（後面的優先）。 */
  index: number;
}

/** 長度值：`0.1mm`、`4mil`、`0.01in`、沒有單位是 mm；角度 `45deg` 取數字。 */
export function druValue(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const m = /^\s*(-?[0-9]*\.?[0-9]+(?:e-?[0-9]+)?)\s*(mm|mil|mils|in|um|nm|deg|ps|fs)?\s*$/i.exec(s);
  if (!m) return undefined;
  const v = Number(m[1]);
  switch ((m[2] ?? 'mm').toLowerCase()) {
    case 'mil':
    case 'mils':
      return v * 0.0254;
    case 'in':
      return v * 25.4;
    case 'um':
      return v / 1000;
    case 'nm':
      return v / 1e6;
    default:
      return v;
  }
}

/** 解析規則檔；`#` 開頭的行是註解。 */
export function parseDru(text: string): DruRule[] {
  const body = text
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  let root: SList;
  try {
    root = parse(`(dru ${body})`);
  } catch {
    return [];
  }
  const out: DruRule[] = [];
  for (const r of root.children('rule')) {
    const constraints: DruConstraint[] = [];
    for (const c of r.children('constraint')) {
      const k: DruConstraint = { type: atomText(c.arg(0) as never) ?? '' };
      const v = (h: string): number | undefined => druValue(c.child(h)?.argText(0) ?? (c.child(h)?.arg(0) !== undefined ? String(atomText(c.child(h)!.arg(0) as never)) : undefined));
      k.min = v('min');
      k.opt = v('opt');
      k.max = v('max');
      if (k.type === 'disallow') k.disallow = c.atoms().slice(1).map((a) => atomText(a as never) ?? '');
      constraints.push(k);
    }
    out.push({ name: r.argText(0) ?? '', layer: r.text('layer'), condition: r.text('condition') ?? '', constraints, severity: r.text('severity'), index: out.length });
  }
  return out;
}
