import { describe, expect, it } from 'vitest';
import { circleRing, flattenArc, ringArea, triangulate } from './tessellate';

const sq = (x: number, y: number, s: number) => [x, y, x + s, y, x + s, y + s, x, y + s];

function triArea(t: { vertices: number[]; indices: number[] }, k: number) {
  const [a, b, c] = [t.indices[3 * k], t.indices[3 * k + 1], t.indices[3 * k + 2]];
  const v = t.vertices;
  return ((v[2 * b] - v[2 * a]) * (v[2 * c + 1] - v[2 * a + 1]) - (v[2 * c] - v[2 * a]) * (v[2 * b + 1] - v[2 * a + 1])) / 2;
}

function totalArea(t: { vertices: number[]; indices: number[] }) {
  let s = 0;
  for (let k = 0; k < t.indices.length / 3; k++) s += Math.abs(triArea(t, k));
  return s;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 2 ** 32);
}

describe('ringArea', () => {
  it('is signed', () => {
    expect(ringArea(sq(0, 0, 2))).toBe(4);
    expect(ringArea([0, 0, 0, 2, 2, 2, 2, 0])).toBe(-4);
    expect(ringArea([])).toBe(0);
  });
});

describe('triangulate', () => {
  it('square → 2 triangles covering the area', () => {
    const t = triangulate(sq(0, 0, 10));
    expect(t.indices).toHaveLength(6);
    expect(totalArea(t)).toBeCloseTo(100);
  });

  it('is independent of the winding direction and ignores a repeated closing point', () => {
    const cw = [0, 0, 0, 10, 10, 10, 10, 0];
    expect(totalArea(triangulate(cw))).toBeCloseTo(100);
    expect(totalArea(triangulate([...sq(0, 0, 10), 0, 0]))).toBeCloseTo(100);
  });

  it('concave polygons (L and U shapes, arrow)', () => {
    const L = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10];
    expect(totalArea(triangulate(L))).toBeCloseTo(64);
    expect(triangulate(L).indices).toHaveLength(12);
    const U = [0, 0, 9, 0, 9, 9, 6, 9, 6, 3, 3, 3, 3, 9, 0, 9];
    expect(totalArea(triangulate(U))).toBeCloseTo(81 - 18);
    const arrow = [0, 0, 5, 3, 10, 0, 5, 10];
    expect(totalArea(triangulate(arrow))).toBeCloseTo(Math.abs(ringArea(arrow)));
  });

  it('every triangle has positive area with consistent winding', () => {
    const t = triangulate([0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10]);
    for (let k = 0; k < t.indices.length / 3; k++) expect(triArea(t, k)).toBeGreaterThan(0);
  });

  it('collinear vertices do not break the result', () => {
    const t = triangulate([0, 0, 5, 0, 10, 0, 10, 10, 0, 10]);
    expect(totalArea(t)).toBeCloseTo(100);
  });

  it('random star-shaped polygons: triangle areas sum to the polygon area', () => {
    const r = rng(42);
    for (let trial = 0; trial < 100; trial++) {
      const n = 3 + Math.floor(r() * 60);
      const angles = Array.from({ length: n }, (_, i) => ((i + r() * 0.4) * Math.PI * 2) / n); // 相鄰角度差 < π：星形多邊形，必為簡單多邊形
      const ring: number[] = [];
      for (const a of angles) {
        const rad = 1 + r() * 9;
        ring.push(rad * Math.cos(a), rad * Math.sin(a));
      }
      const t = triangulate(ring);
      expect(totalArea(t), `trial ${trial}`).toBeCloseTo(Math.abs(ringArea(ring)), 6);
    }
  });

  it('a polygon with one hole', () => {
    const t = triangulate(sq(0, 0, 10), [sq(3, 3, 4)]);
    expect(totalArea(t)).toBeCloseTo(100 - 16);
    expect(t.vertices).toHaveLength(16);
    // 孔內不可能有三角形的重心
    for (let k = 0; k < t.indices.length / 3; k++) {
      const [a, b, c] = [t.indices[3 * k], t.indices[3 * k + 1], t.indices[3 * k + 2]];
      const gx = (t.vertices[2 * a] + t.vertices[2 * b] + t.vertices[2 * c]) / 3;
      const gy = (t.vertices[2 * a + 1] + t.vertices[2 * b + 1] + t.vertices[2 * c + 1]) / 3;
      expect(gx > 3 && gx < 7 && gy > 3 && gy < 7).toBe(false);
    }
  });

  it('multiple holes, with either winding', () => {
    const t = triangulate(sq(0, 0, 20), [sq(2, 2, 4), [10, 10, 10, 14, 14, 14, 14, 10], sq(2, 12, 3)]);
    expect(totalArea(t)).toBeCloseTo(400 - 16 - 16 - 9);
  });

  it('a ring with a hole (annulus approximation)', () => {
    const outer = circleRing(0, 0, 10, 0.05);
    const hole = circleRing(0, 0, 5, 0.05);
    const t = triangulate(outer, [hole]);
    expect(totalArea(t)).toBeCloseTo(Math.abs(ringArea(outer)) - Math.abs(ringArea(hole)), 4);
  });

  it('degenerate input yields no triangles', () => {
    expect(triangulate([]).indices).toEqual([]);
    expect(triangulate([0, 0, 1, 1]).indices).toEqual([]);
    expect(triangulate([0, 0, 1, 1, 2, 2]).indices).toEqual([]);
    expect(triangulate([0, 0, 0, 0, 0, 0]).indices).toEqual([]);
  });

  it('a hole outside the outer ring is skipped instead of throwing', () => {
    const t = triangulate(sq(0, 0, 10), [sq(50, 50, 2)]);
    expect(totalArea(t)).toBeCloseTo(100);
  });
});

describe('arcs and circles', () => {
  it('flattenArc starts and ends on the arc and respects the tolerance', () => {
    const p = flattenArc(1, 2, 10, 0, Math.PI / 2, 0.05);
    expect(p[0]).toBeCloseTo(11);
    expect(p[1]).toBeCloseTo(2);
    expect(p[p.length - 2]).toBeCloseTo(1, 6);
    expect(p[p.length - 1]).toBeCloseTo(12);
    // 弦高誤差：相鄰兩點中點到圓心的距離不小於 r − tol
    for (let i = 0; i + 3 < p.length; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2 - 1;
      const my = (p[i + 1] + p[i + 3]) / 2 - 2;
      expect(10 - Math.hypot(mx, my)).toBeLessThanOrEqual(0.05 + 1e-9);
    }
  });

  it('negative sweep goes the other way; tiny radius still works', () => {
    const p = flattenArc(0, 0, 1, 0, -Math.PI / 2, 0.01);
    expect(p[p.length - 1]).toBeCloseTo(-1);
    expect(flattenArc(0, 0, 0.001, 0, Math.PI, 0.1).length).toBeGreaterThanOrEqual(4);
    expect(flattenArc(0, 0, 5, 0, 0).length).toBe(4);
  });

  it('circleRing has no duplicated end point and approximates πr²', () => {
    const ring = circleRing(0, 0, 10, 0.01);
    expect(Math.abs(ringArea(ring))).toBeGreaterThan(Math.PI * 100 * 0.99);
    expect(Math.abs(ringArea(ring))).toBeLessThan(Math.PI * 100);
    expect(ring.slice(0, 2)).not.toEqual(ring.slice(-2));
  });
});
