import { describe, expect, it } from 'vitest';
import { parse } from '../sexpr/parse';
import { readPts } from '../model/base';
import { arcBBox } from './arc';
import { padBBox, type PadGeometry } from './pad';

const round = (v: number): number => Math.round(v * 1000) / 1000;

describe('pad geometry details measured against kicad-cli 10.0.8', () => {
  it('thickens custom pad primitives by their line width (filled and unfilled)', () => {
    const base: PadGeometry = { at: { x: 0, y: 0 }, rotation: 0, shape: 'custom', size: { x: 1.117157, y: 1.117157 }, anchor: 'circle' };
    // JST ZE 的 1 腳：多邊形 x −0.45…0.45、y −0.625…0.625，線寬 0.5，外框是 ±0.7 × ±0.875
    const filled = padBBox({ ...base, primitives: [{ kind: 'poly', pts: [{ x: -0.45, y: -0.625 }, { x: 0.196447, y: -0.625 }, { x: 0.45, y: -0.371447 }, { x: 0.45, y: 0.625 }, { x: -0.45, y: 0.625 }], width: 0.5, filled: true }] });
    expect([round(filled.minX), round(filled.minY), round(filled.maxX), round(filled.maxY)]).toEqual([-0.7, -0.875, 0.7, 0.875]);
    const open = padBBox({ ...base, size: { x: 0.01, y: 0.01 }, primitives: [{ kind: 'rect', start: { x: -1, y: -1 }, end: { x: 1, y: 1 }, width: 0.2, filled: false }] });
    expect([round(open.minX), round(open.maxX)]).toEqual([-1.1, 1.1]);
    const disc = padBBox({ ...base, size: { x: 0.01, y: 0.01 }, primitives: [{ kind: 'circle', center: { x: 0, y: 0 }, end: { x: 1, y: 0 }, width: 0.2, filled: true }] });
    expect(round(disc.maxX)).toBeCloseTo(1.1, 2);
  });

  it('samples arcs inside polygon point lists', () => {
    const out = readPts(parse('(pts (xy 0 0) (arc (start 1 0) (mid 1.7071 0.2929) (end 2 1)) (xy 2 2))'));
    expect(out[0]).toEqual({ x: 0, y: 0 });
    expect(out.length).toBeGreaterThan(4);
    expect(out[out.length - 1]).toEqual({ x: 2, y: 2 });
    expect(out.some((q) => Math.abs(q.x - 1.7071) < 0.02 && Math.abs(q.y - 0.2929) < 0.02)).toBe(true);
  });

  it('treats a three-point arc with equal start and end as a full circle', () => {
    const b = arcBBox({ start: { x: -2, y: 2.5 }, mid: { x: 7, y: 2.5 }, end: { x: -2, y: 2.5 } });
    expect([round(b.minX), round(b.minY), round(b.maxX), round(b.maxY)]).toEqual([-2, -2, 7, 7]);
  });
});
