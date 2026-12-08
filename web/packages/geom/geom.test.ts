import { beforeAll, describe, expect, it } from 'vitest';
import { Geom, area, boundsOf, createGeom, difference, intersect, isPositive, loadClipper, offset, pathsArea, pointInPolygon, resetGeomCache, setClipperLoader, union, xor, type Path } from './index';

const square = (x: number, y: number, s: number): Path => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

describe('pure geometry', () => {
  it('area is signed (CCW positive) and handles degenerate input', () => {
    expect(area(square(0, 0, 10))).toBe(100);
    expect(area([...square(0, 0, 10)].reverse())).toBe(-100);
    expect(area([])).toBe(0);
    expect(area([{ x: 1, y: 1 }])).toBe(0);
    expect(isPositive(square(0, 0, 1))).toBe(true);
    expect(isPositive([...square(0, 0, 1)].reverse())).toBe(false);
  });

  it('pathsArea sums outer paths and subtracts oppositely wound holes', () => {
    expect(pathsArea([square(0, 0, 10), [...square(2, 2, 2)].reverse()])).toBe(96);
    expect(pathsArea([])).toBe(0);
  });

  it('pointInPolygon: inside / outside / on edge / on vertex / concave', () => {
    const sq = square(0, 0, 10);
    expect(pointInPolygon({ x: 5, y: 5 }, sq)).toBe('inside');
    expect(pointInPolygon({ x: 11, y: 5 }, sq)).toBe('outside');
    expect(pointInPolygon({ x: 10, y: 5 }, sq)).toBe('on');
    expect(pointInPolygon({ x: 0, y: 0 }, sq)).toBe('on');
    expect(pointInPolygon({ x: 10.001, y: 5 }, sq, 0.01)).toBe('on');
    const u: Path = [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }, { x: 6, y: 9 }, { x: 6, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 9 }, { x: 0, y: 9 }];
    expect(pointInPolygon({ x: 4.5, y: 6 }, u)).toBe('outside');
    expect(pointInPolygon({ x: 1, y: 6 }, u)).toBe('inside');
    expect(pointInPolygon({ x: 1, y: 1 }, [])).toBe('outside');
  });

  it('boundsOf', () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([[], square(1, 2, 3), [{ x: -5, y: 9 }]])).toEqual({ minX: -5, minY: 2, maxX: 4, maxY: 9 });
  });
});

describe('Clipper2 (real WASM)', () => {
  let g: Geom;
  beforeAll(async () => {
    g = await createGeom({ precision: 3 });
  });

  it('union of two overlapping squares', () => {
    const r = g.union([square(0, 0, 10)], [square(5, 5, 10)]);
    expect(r).toHaveLength(1);
    expect(Math.abs(pathsArea(r))).toBeCloseTo(175, 6);
    expect(g.area(r)).toBeCloseTo(pathsArea(r), 6); // WASM 與純 JS 的面積一致
  });

  it('intersect, difference and xor', () => {
    const a = [square(0, 0, 10)];
    const b = [square(5, 5, 10)];
    expect(Math.abs(pathsArea(g.intersect(a, b)))).toBeCloseTo(25, 6);
    expect(Math.abs(pathsArea(g.difference(a, b)))).toBeCloseTo(75, 6);
    expect(Math.abs(pathsArea(g.xor(a, b)))).toBeCloseTo(150, 6);
    expect(g.intersect(a, [square(50, 50, 1)])).toEqual([]);
  });

  it('booleanTree pairs each outer with its own holes and lists islands inside holes as outers', () => {
    // 20×20 外框挖掉兩個 6×6 洞，其中一個洞裡有 2×2 的島；另一塊不相連的 4×4
    const tree = g.booleanTree('difference', [square(0, 0, 20), square(30, 0, 4)], [square(2, 2, 6), square(12, 12, 6)]);
    const withIsland = g.booleanTree('union', tree.flatMap((t) => [t.outer, ...t.holes]), [square(14, 14, 2)], 'nonzero');
    expect(tree).toHaveLength(2);
    const big = tree.find((t) => Math.abs(area(t.outer)) > 100)!;
    expect(Math.abs(area(big.outer))).toBeCloseTo(400, 6);
    expect(big.holes).toHaveLength(2);
    expect(big.holes.map((h) => Math.abs(area(h)))).toEqual([36, 36].map((v) => expect.closeTo(v, 6)));
    // 外框與洞的方向相反
    for (const h of big.holes) expect(isPositive(h)).toBe(!isPositive(big.outer));
    expect(withIsland).toHaveLength(3);
    const island = withIsland.find((t) => Math.abs(area(t.outer)) < 5)!;
    expect(Math.abs(area(island.outer))).toBeCloseTo(4, 6);
    expect(island.holes).toEqual([]);
    expect(g.booleanTree('intersect', [square(0, 0, 1)], [square(5, 5, 1)])).toEqual([]);
  });

  it('fill rules: even-odd makes the overlap a hole', () => {
    const r = g.union([square(0, 0, 10), square(5, 5, 10)], [], 'evenodd');
    expect(r.length).toBeGreaterThan(1);
    expect(Math.abs(pathsArea(r))).toBeCloseTo(150, 6); // 兩個方形共 175，扣掉重疊的 25
  });

  it('offset inflates and deflates polygons', () => {
    const grown = g.offset([square(0, 0, 10)], 1, { joinType: 'miter' });
    expect(pathsArea(grown)).toBeCloseTo(144, 6);
    const shrunk = g.offset([square(0, 0, 10)], -1, { joinType: 'miter' });
    expect(pathsArea(shrunk)).toBeCloseTo(64, 6);
    expect(g.offset([square(0, 0, 10)], -6)).toEqual([]);
    const round = g.offset([square(0, 0, 10)], 1, { joinType: 'round' });
    expect(pathsArea(round)).toBeGreaterThan(100 + 40);
    expect(pathsArea(round)).toBeLessThan(144);
  });

  it('offset of an open path produces an outline of its width', () => {
    const line: Path = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    const butt = g.offset([line], 1, { endType: 'butt', joinType: 'miter' });
    expect(Math.abs(pathsArea(butt))).toBeCloseTo(20, 6);
    const sq = g.offset([line], 1, { endType: 'square', joinType: 'miter' });
    expect(Math.abs(pathsArea(sq))).toBeCloseTo(24, 6);
    const rnd = g.offset([line], 1, { endType: 'round' });
    expect(Math.abs(pathsArea(rnd))).toBeGreaterThan(20 + 3);
  });

  it('pointInPolygon via WASM agrees with the pure version', () => {
    const sq = square(0, 0, 10);
    for (const p of [{ x: 5, y: 5 }, { x: 20, y: 5 }, { x: 10, y: 5 }]) expect(g.pointInPolygon(p, sq)).toBe(pointInPolygon(p, sq));
  });

  it('scales to integers with the configured precision', async () => {
    const g0 = await createGeom({ precision: 0 });
    const r = g0.union([square(0, 0, 10.4)], []);
    expect(pathsArea(r)).toBe(100); // 取整到整數
    const g3 = await createGeom({ precision: 3 });
    expect(pathsArea(g3.union([square(0, 0, 10.4)], []))).toBeCloseTo(108.16, 6);
  });

  it('rejects invalid input', async () => {
    expect(() => g.union([[{ x: NaN, y: 0 }]])).toThrow(RangeError);
    expect(() => g.union([[{ x: 1e20, y: 0 }]])).toThrow(RangeError);
    expect(() => g.union([], [[{ x: 1e20, y: 0 }]])).toThrow(RangeError);
    expect(() => g.offset([square(0, 0, 1)], Infinity)).toThrow(RangeError);
    expect(() => g.pointInPolygon({ x: NaN, y: 0 }, square(0, 0, 1))).toThrow(RangeError);
    expect(() => new Geom(g['m'], { precision: 9 })).toThrow(RangeError);
    expect(() => new Geom(g['m'], { precision: 1.5 })).toThrow(RangeError);
  });

  it('handles degenerate input without crashing', () => {
    expect(g.union([], [])).toEqual([]);
    expect(g.union([[{ x: 0, y: 0 }]], [])).toEqual([]);
    expect(g.area([])).toBe(0);
  });

  it('top-level async API lazily loads and shares the module', async () => {
    const a = [square(0, 0, 10)];
    const b = [square(5, 5, 10)];
    expect(Math.abs(pathsArea(await union(a, b)))).toBeCloseTo(175, 3);
    expect(Math.abs(pathsArea(await intersect(a, b)))).toBeCloseTo(25, 3);
    expect(Math.abs(pathsArea(await difference(a, b)))).toBeCloseTo(75, 3);
    expect(Math.abs(pathsArea(await xor(a, b)))).toBeCloseTo(150, 3);
    expect(pathsArea(await offset(a, 1, { joinType: 'miter' }))).toBeCloseTo(144, 3);
    expect(await createGeom()).toBe(await createGeom());
  });
});

describe('loader', () => {
  it('caches the module, retries after a failure, and can be replaced', async () => {
    const real = await loadClipper();
    let calls = 0;
    setClipperLoader(async () => {
      calls++;
      if (calls === 1) throw new Error('network');
      return real;
    });
    resetGeomCache();
    await expect(createGeom()).rejects.toThrow('network');
    const g = await createGeom();
    expect(g).toBeInstanceOf(Geom);
    await createGeom();
    expect(calls).toBe(2);
    setClipperLoader(null);
    resetGeomCache();
  });
});
