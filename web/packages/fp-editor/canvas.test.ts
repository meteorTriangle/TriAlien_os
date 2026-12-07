import { describe, expect, it } from 'vitest';
import { fitView, kicadZoom, scaleFromKicadZoom, screenToWorld, worldToScreen, zoomAt } from './canvas';

describe('footprint canvas view math', () => {
  it('converts between KiCad zoom and pixels per mm (zoom 10.14 → a 2.54 mm pitch is 91.3 px)', () => {
    expect(scaleFromKicadZoom(10.14) * 2.54).toBeCloseTo(91.3, 0);
    expect(kicadZoom(scaleFromKicadZoom(7.25))).toBeCloseTo(7.25, 9);
  });

  it('round-trips between world and screen and keeps the point under the cursor when zooming', () => {
    const v = { scale: 40, cx: 3, cy: -2 };
    const p = { x: 1.25, y: 4 };
    const s = worldToScreen(v, 800, 600, p);
    const back = screenToWorld(v, 800, 600, s);
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
    const at = { x: 123, y: 456 };
    const w0 = screenToWorld(v, 800, 600, at);
    const z = zoomAt(v, 800, 600, at, 1.5);
    const w1 = screenToWorld(z, 800, 600, at);
    expect(z.scale).toBeCloseTo(60, 9);
    expect(w1.x).toBeCloseTo(w0.x, 9);
    expect(w1.y).toBeCloseTo(w0.y, 9);
  });

  it('fits a box inside the canvas with a margin and centres it', () => {
    const v = fitView({ minX: 0, minY: 0, maxX: 10, maxY: 5 }, 800, 400, 0.1);
    expect(v.cx).toBe(5);
    expect(v.cy).toBe(2.5);
    expect(v.scale).toBeCloseTo(Math.min(800 / 12, 400 / 6), 9);
    expect(fitView(undefined, 800, 400).scale).toBeGreaterThan(0);
  });
});
