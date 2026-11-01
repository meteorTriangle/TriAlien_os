// 子符號（`Name_<unit>_<bodyStyle>`）命名與列舉。
import { SList } from '@webos/eda-core';
import type { Placement } from './types';

export interface Sub {
  node: SList;
  unit: number;
  bodyStyle: number;
}

export const subName = (symbol: string, p: Placement): string => `${symbol}_${p.unit}_${p.bodyStyle}`;

export function parseSubName(symbol: string, sub: string): Placement | undefined {
  if (!sub.startsWith(symbol + '_')) return undefined;
  const m = /^(\d+)_(\d+)$/.exec(sub.slice(symbol.length + 1));
  return m ? { unit: Number(m[1]), bodyStyle: Number(m[2]) } : undefined;
}

export function subsOf(symNode: SList): Sub[] {
  const name = symNode.argText(0) ?? '';
  const out: Sub[] = [];
  for (const n of symNode.children('symbol')) {
    const p = parseSubName(name, n.argText(0) ?? '');
    if (p) out.push({ node: n, ...p });
  }
  return out;
}

export const cmpPlacement = (a: Placement, b: Placement): number => a.unit - b.unit || a.bodyStyle - b.bodyStyle;
