import { describe, expect, it } from 'vitest';
import { buildMeander, delayPsToLengthMm, lengthToDelayPs, routeCorner, routeDiffPair, routeWithMode } from './router';

describe('pcb-core Phase 16 interactive router & time-domain tuner', () => {
  it('computes 45/90 corners, diff pairs, and walkaround/shove modes', () => {
    const c45 = routeCorner({ x: 0, y: 0 }, { x: 10, y: 4 }, '45', true);
    expect(c45.points).toHaveLength(3);
    expect(c45.points[1]).toEqual({ x: 6, y: 0 });

    const dp = routeDiffPair({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.2, 0.2);
    expect(dp.p[0]!.y).toBeCloseTo(0.2, 6);
    expect(dp.n[0]!.y).toBeCloseTo(-0.2, 6);

    const obs = [{ at: { x: 5, y: 0 }, radiusMm: 1.0 }];
    expect(routeWithMode({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.2, 0.2, obs, 'highlight').collision).toBe(true);
    expect(routeWithMode({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.2, 0.2, obs, 'shove').shovedIndices).toEqual([0]);
    const wk = routeWithMode({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.2, 0.2, obs, 'walkaround');
    expect(wk.points).toHaveLength(3);
    expect(Math.abs(wk.points[1]!.y)).toBeGreaterThan(1.2);
  });

  it('tunes track length and time-domain propagation delay', () => {
    const delay = lengthToDelayPs(16, 160);
    expect(delay).toBeCloseTo(100, 6);
    expect(delayPsToLengthMm(100, 160)).toBeCloseTo(16, 6);

    const m = buildMeander({ x: 0, y: 0 }, { x: 20, y: 0 }, 24, 1.5, 1.0);
    expect(m.actualLengthMm).toBeGreaterThan(20);
    expect(m.points.length).toBeGreaterThan(4);
  });
});
