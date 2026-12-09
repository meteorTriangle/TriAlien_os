import { describe, expect, it } from 'vitest';
import { COORD_ROW } from '@webos/kicad-ui';
import { fromUser, setUserCoords, toUser, userCoordTransform } from './user-coords';

// KiCad 10.0.8 rec-pcb50：pic_programmer 的 aux_axis_origin (62.23, 153.67)，X 向左、Y 向上時
// U1 (179.07, 109.22) 顯示 −116.84／44.45，過孔 (189.865, 110.49) 顯示 −127.635／43.18。
const AUX = { origin: { x: 62.23, y: 153.67 }, invertX: true, invertY: true };
const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;

describe('user coordinates (Origins & Axes)', () => {
  it('matches KiCad for the drill/place origin with inverted axes', () => {
    const t = userCoordTransform(() => AUX);
    expect([r6(t.toUser('x', 179.07)), r6(t.toUser('y', 109.22))]).toEqual([-116.84, 44.45]);
    expect([r6(t.toUser('x', 189.865)), r6(t.toUser('y', 110.49))]).toEqual([-127.635, 43.18]);
    expect(r6(t.fromUser('x', -100))).toBe(162.23);
    expect(r6(t.fromUser('y', 44.45))).toBe(109.22);
  });

  it('is the identity for the page origin with default axes', () => {
    const t = userCoordTransform(() => ({ origin: { x: 0, y: 0 }, invertX: false, invertY: false }));
    expect([t.toUser('x', 179.07), t.toUser('y', 109.22), t.fromUser('x', 5)]).toEqual([179.07, 109.22, 5]);
  });

  it('follows the editor-wide transform and falls back to identity', () => {
    setUserCoords(null);
    expect(toUser('x', 12)).toBe(12);
    setUserCoords(userCoordTransform(() => AUX));
    expect(r6(toUser('x', 179.07))).toBe(-116.84);
    expect(r6(fromUser('y', 43.18))).toBe(110.49);
    setUserCoords(null);
  });

  it('treats only absolute positions as coordinates', () => {
    expect(['Position X', 'Position Y', 'Start X', 'End Y', 'Center X', 'Mid Y', 'Control Point 1 X', 'Bezier Control 2 Y'].map(COORD_ROW))
      .toEqual(['x', 'y', 'x', 'y', 'x', 'y', 'x', 'y']);
    expect(['Width', 'Offset X', 'Radius', 'Size X', 'Pad To Die Length', 'Thickness'].map(COORD_ROW)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });
});
