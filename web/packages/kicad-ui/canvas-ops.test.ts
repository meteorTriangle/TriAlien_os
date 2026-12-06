import { describe, expect, it } from 'vitest';
import { CoordState, MeasureTool, boxInPolygon, cycleArcEditMode, hitVertexHandle, isCrossingBox, pointInPolygon, polygonHandles } from './canvas-ops';

describe('canvas-ops', () => {
  const presets = [
    { label: '100 mil', mm: 2.54 },
    { label: '50 mil', mm: 1.27 },
    { label: '25 mil', mm: 0.635 },
  ];

  it('CoordState handles fast grids, grid origin, relative origin and polar formatting', () => {
    const cs = new CoordState(presets);
    expect(cs.gridMm).toBe(1.27);
    expect(cs.gridFast2()).toBe(0.635);
    expect(cs.gridFastCycle()).toBe(1.27);
    cs.setGridOrigin({ x: 0.1, y: 0.2 });
    const snapped = cs.snapPoint({ x: 1.38, y: 1.48 });
    expect(snapped.x).toBeCloseTo(1.37, 6);
    expect(snapped.y).toBeCloseTo(1.47, 6);

    cs.resetLocalCoords({ x: 10, y: 20 });
    const c = cs.formatCoords({ x: 13, y: 16 }, 'mm');
    expect(c.rel).toContain('dx 3');
    expect(c.rel).toContain('dist 5');
    cs.polar = true;
    const p = cs.formatCoords({ x: 13, y: 16 }, 'mm');
    expect(p.rel).toContain('r 5 mm');
    expect(p.rel).toContain('θ 53.13°');
  });

  it('handles crossing vs enclosed box and lasso polygon selection', () => {
    expect(isCrossingBox({ x: 10, y: 10 }, { x: 20, y: 20 })).toBe(false);
    expect(isCrossingBox({ x: 20, y: 10 }, { x: 10, y: 20 })).toBe(true);
    const tri = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 10, y: 20 }];
    expect(pointInPolygon({ x: 10, y: 5 }, tri)).toBe(true);
    expect(pointInPolygon({ x: 0, y: 20 }, tri)).toBe(false);
    expect(boxInPolygon({ minX: 8, minY: 2, maxX: 12, maxY: 6 }, tri, false)).toBe(true);
    expect(boxInPolygon({ minX: 15, minY: 2, maxX: 25, maxY: 6 }, tri, false)).toBe(false);
    expect(boxInPolygon({ minX: 15, minY: 2, maxX: 25, maxY: 6 }, tri, true)).toBe(true);
  });

  it('MeasureTool computes distance, dx, dy and angle', () => {
    const m = new MeasureTool();
    m.begin();
    m.click({ x: 0, y: 0 });
    m.move({ x: 3, y: -4 });
    const res = m.metrics('mm');
    expect(res?.dist).toBeCloseTo(5, 6);
    expect(res?.angleDeg).toBeCloseTo(53.13, 2);
  });

  it('PointEditor handles and arc edit mode cycling', () => {
    expect(cycleArcEditMode('keep-center')).toBe('keep-endpoint');
    expect(cycleArcEditMode('keep-endpoint')).toBe('keep-radius');
    expect(cycleArcEditMode('keep-radius')).toBe('keep-center');
    const handles = polygonHandles([{ x: 0, y: 0 }, { x: 10, y: 0 }], false);
    expect(handles.length).toBe(3); // 2 vertices + 1 midpoint
    expect(hitVertexHandle(handles, { x: 5.1, y: 0.1 }, 0.5)?.kind).toBe('midpoint');
  });
});

describe('status bar fields', () => {
  it('matches the KiCad status bar in mils', () => {
    const cs = new CoordState([{ label: '50 mil', mm: 1.27 }]);
    expect(cs.formatCoords({ x: 111.76, y: 109.22 }, 'mils')).toEqual({ abs: 'X 4400  Y 4300', rel: 'dx 4400  dy 4300  dist 6152', grid: 'grid 50' });
  });
});
