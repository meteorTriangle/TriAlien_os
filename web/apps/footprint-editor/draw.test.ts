import { describe, expect, it } from 'vitest';
import { DEFAULT_GRAPHIC_DEFAULTS, arcPoints3, layerClassOf, lineWidthFor, nextPadNumber, polyClosingBend, polyLeader, simplifyClosed, snap45, snapSweep45, stepSweep } from './draw';

describe('drawing helpers (KiCad 10.0.8 measurements)', () => {
  it('default line width per layer class', () => {
    const w = (l: string): number => lineWidthFor(l, DEFAULT_GRAPHIC_DEFAULTS);
    expect([w('F.SilkS'), w('B.SilkS'), w('F.Fab'), w('F.CrtYd'), w('Edge.Cuts'), w('F.Cu'), w('In1.Cu'), w('User.1'), w('F.Mask')]).toEqual([0.1, 0.1, 0.1, 0.05, 0.05, 0.2, 0.2, 0.1, 0.1]);
    expect(layerClassOf('B.CrtYd')).toBe('courtyard');
  });

  it('snap45: horizontal, vertical and diagonal (ratio 2.414)', () => {
    expect(snap45({ x: -3, y: 2 }, { x: 1, y: 3 })).toEqual({ x: 1, y: 2 });
    expect(snap45({ x: 0, y: 0 }, { x: 1, y: 5 })).toEqual({ x: 0, y: 5 });
    expect(snap45({ x: 0, y: 0 }, { x: 3, y: 2 })).toEqual({ x: 3, y: 3 });
    expect(snap45({ x: 0, y: 0 }, { x: -2, y: 3 })).toEqual({ x: -3, y: 3 });
    expect(snap45({ x: 0, y: 0 }, { x: 2.5, y: 1 })).toEqual({ x: 2.5, y: 0 });
  });

  it('polygon leader: the order with the smaller turn from the previous segment wins', () => {
    const P = (x: number, y: number) => ({ x, y });
    // 上一段向東：軸向段（垂直 3）在前，再斜線
    expect(polyLeader(P(-3, -2), P(3, -2), P(0, 3))).toEqual([P(3, 0), P(0, 3)]);
    // 上一段朝西南：水平 1 在前
    expect(polyLeader(P(3, 1), P(1, 3), P(-2, 1))).toEqual([P(0, 3), P(-2, 1)]);
    // 上一段朝西北：斜線繼續，再垂直
    expect(polyLeader(P(0, 3), P(-2, 1), P(-3, -1))).toEqual([P(-3, 0), P(-3, -1)]);
    // 沒有上一段：軸向在前
    expect(polyLeader(undefined, P(0, 0), P(5, 2))).toEqual([P(3, 0), P(5, 2)]);
    expect(polyLeader(undefined, P(0, 0), P(4, 0))).toEqual([P(4, 0)]);
    expect(polyLeader(undefined, P(0, 0), P(4, 4))).toEqual([P(4, 4)]);
  });

  it('closing segment bends like the leader, and collinear vertices vanish', () => {
    const P = (x: number, y: number) => ({ x, y });
    expect(polyClosingBend(P(3, 0), P(0, 3), P(-3, -2))).toEqual([P(-3, 0)]);
    expect(polyClosingBend(P(0, 1), P(0, 3), P(0, -2))).toEqual([]);
    // d-poly-45：頂點 (0,3),(-2,1),(-3,0) 與 (-3,0),(-3,-1),(-3,-2) 共線
    const pts = [P(-3, -2), P(3, -2), P(3, 1), P(1, 3), P(0, 3), P(-2, 1), P(-3, 0), P(-3, -1)];
    expect(simplifyClosed(pts)).toEqual([P(-3, -2), P(3, -2), P(3, 1), P(1, 3), P(0, 3), P(-3, 0)]);
  });

  it('arc tool: accumulated sweep and clockwise normalization', () => {
    const c = { x: 0, y: 0 };
    const s = { x: 3, y: 0 };
    const a0 = Math.atan2(0, 3);
    // d-arc2：游標從 (3,0) 一路到 (0,-3)：−90°，存檔時交換起訖
    const up = stepSweep(c, { x: 0, y: -3 }, a0, 0);
    expect(up.sweep).toBeCloseTo(-Math.PI / 2);
    expect(arcPoints3(c, s, up.sweep)).toEqual({ start: { x: 0, y: -3 }, mid: { x: 2.12132, y: -2.12132 }, end: { x: 3, y: 0 } });
    // d-arc3：直接跳到 (-3,0)（剛好 180°）走上方
    const half = stepSweep(c, { x: -3, y: 0 }, a0, 0);
    expect(half.sweep).toBeCloseTo(-Math.PI);
    expect(arcPoints3(c, s, half.sweep)).toEqual({ start: { x: -3, y: 0 }, mid: { x: 0, y: -3 }, end: { x: 3, y: 0 } });
    // 順著往下轉過 180° 再多一點：連續累計成 > 180°
    let st = { angle: a0, sweep: 0 };
    for (const p of [{ x: 0, y: 3 }, { x: -3, y: 0 }, { x: -2.1, y: -2.1 }]) st = stepSweep(c, p, st.angle, st.sweep);
    expect(st.sweep).toBeCloseTo((225 * Math.PI) / 180);
  });

  it('next pad number skips used numbers', () => {
    expect(nextPadNumber(undefined, new Set(['1', '3']))).toBe('2');
    expect(nextPadNumber('2', new Set(['1', '2', '3']))).toBe('4');
    expect(nextPadNumber('A1', new Set(['A1']))).toBe('A2');
  });

  it('arc sweep snaps to multiples of 45° (nearest; 0 means no arc)', () => {
    const deg = (d: number): number => snapSweep45((d * Math.PI) / 180) * (180 / Math.PI);
    expect([9.46, 18.43, 26.57, 33.69, 45, 63.43, 71.57, 79.38].map(deg).map((v) => Math.round(v))).toEqual([0, 0, 45, 45, 45, 45, 90, 90]);
    expect(Math.round(deg(-44))).toBe(-45);
    expect(Math.round(deg(-270))).toBe(-270);
    expect(snapSweep45(0)).toBe(0);
  });
});
