import { describe, expect, it } from 'vitest';
import { ArcBatch, CircleBatch, LINE_STRIDE, LineBatch, TEXT_STRIDE, TextBatch, TriBatch, packColor, parseColor, unpackColor } from './batch';
import { Scene } from './scene';
import { buildAtlas, type GlyphSource } from './text';

describe('colors', () => {
  it('packColor / unpackColor round-trip and clamp', () => {
    const c = packColor(1, 0.5, 0, 0.25);
    const [r, g, b, a] = unpackColor(c);
    expect(r).toBe(1);
    expect(g).toBeCloseTo(0.5, 2);
    expect(b).toBe(0);
    expect(a).toBeCloseTo(0.25, 2);
    expect(packColor(2, -1, 0.5)).toBe(packColor(1, 0, 0.5, 1));
  });

  it('is stored as R,G,B,A bytes in memory order', () => {
    const u = new Uint32Array([packColor(1, 0, 0, 1)]);
    expect([...new Uint8Array(u.buffer)]).toEqual([255, 0, 0, 255]);
  });

  it('parseColor accepts #rgb, #rrggbb, #rrggbbaa and rejects junk', () => {
    expect(parseColor('#f00')).toBe(packColor(1, 0, 0, 1));
    expect(parseColor('#00ff00')).toBe(packColor(0, 1, 0, 1));
    expect(parseColor('#0000ff80')).toBe(packColor(0, 0, 1, 128 / 255));
    expect(() => parseColor('red')).toThrow('invalid color');
    expect(() => parseColor('#12')).toThrow();
  });
});

describe('LineBatch', () => {
  it('stores interleaved float data with the packed color in the same buffer', () => {
    const b = new LineBatch();
    const col = packColor(0.2, 0.4, 0.6, 0.8);
    expect(b.add(1, 2, 3, 4, 0.5, col)).toBe(0);
    expect(b.add(5, 6, 7, 8, 1, col)).toBe(1);
    expect(b.count).toBe(2);
    expect(b.data).toBeInstanceOf(Float32Array);
    expect(b.data.length).toBe(2 * LINE_STRIDE);
    expect([...b.data.subarray(0, 5)]).toEqual([1, 2, 3, 4, 0.5]);
    expect(new Uint32Array(b.data.buffer, b.data.byteOffset, b.data.length)[5]).toBe(col);
    expect(b.get(1)).toEqual({ x0: 5, y0: 6, x1: 7, y1: 8, width: 1, color: col });
  });

  it('grows geometrically and keeps data intact (100k segments)', () => {
    const b = new LineBatch({}, 4);
    const N = 100_000;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) b.add(i, i + 1, i + 2, i + 3, 1, i);
    const ms = performance.now() - t0;
    expect(b.count).toBe(N);
    expect(b.data.length).toBe(N * LINE_STRIDE);
    expect(b.get(77_777)).toMatchObject({ x0: 77_777, y1: 77_780, color: 77_777 });
    expect(ms).toBeLessThan(2000);
  });

  it('bumps version on every mutation (so the renderer re-uploads)', () => {
    const b = new LineBatch();
    const v0 = b.version;
    const i = b.add(0, 0, 1, 1, 1, 0);
    expect(b.version).toBeGreaterThan(v0);
    const v1 = b.version;
    b.set(i, 0, 0, 2, 2, 1, 0);
    expect(b.version).toBeGreaterThan(v1);
    const v2 = b.version;
    b.clear();
    expect(b.version).toBeGreaterThan(v2);
    expect(b.count).toBe(0);
    expect(b.data.length).toBe(0);
  });

  it('set/get validate the index', () => {
    const b = new LineBatch();
    expect(() => b.get(0)).toThrow(RangeError);
    expect(() => b.set(0, 0, 0, 0, 0, 1, 0)).toThrow(RangeError);
  });

  it('options: widthUnit and cap default to world/round', () => {
    expect([new LineBatch().widthUnit, new LineBatch().cap]).toEqual(['world', 'round']);
    const s = new LineBatch({ widthUnit: 'screen', cap: 'flat' });
    expect([s.widthUnit, s.cap]).toEqual(['screen', 'flat']);
  });

  it('bounds include half the world-unit width but not the screen-unit width', () => {
    const w = new LineBatch();
    expect(w.bounds()).toBeNull();
    w.add(0, 0, 10, 0, 2, 0);
    expect(w.bounds()).toEqual({ minX: -1, minY: -1, maxX: 11, maxY: 1 });
    const s = new LineBatch({ widthUnit: 'screen' });
    s.add(0, 0, 10, 5, 4, 0);
    expect(s.bounds()).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 5 });
  });

  it('addPolyline connects consecutive points, optionally closing', () => {
    const b = new LineBatch();
    b.addPolyline([0, 0, 1, 0, 1, 1], 1, 0);
    expect(b.count).toBe(2);
    b.clear();
    b.addPolyline([0, 0, 1, 0, 1, 1], 1, 0, true);
    expect(b.count).toBe(3);
    expect(b.get(2)).toMatchObject({ x0: 1, y0: 1, x1: 0, y1: 0 });
    b.clear();
    b.addPolyline([0, 0], 1, 0);
    expect(b.count).toBe(0);
  });

  it('reserve() preserves data', () => {
    const b = new LineBatch({}, 2);
    b.add(1, 1, 2, 2, 1, 9);
    b.reserve(1000);
    expect(b.capacity).toBeGreaterThanOrEqual(1000);
    expect(b.get(0)).toMatchObject({ x0: 1, color: 9 });
    b.reserve(10);
  });
});

describe('CircleBatch / ArcBatch', () => {
  it('stores circles and rings and computes bounds', () => {
    const c = new CircleBatch();
    c.add(5, 5, 2, 7);
    c.add(0, 0, 3, 7, 1);
    expect(c.data.length).toBe(10);
    expect([...c.data.subarray(5, 9)]).toEqual([0, 0, 3, 1]);
    expect(c.bounds()).toEqual({ minX: -3, minY: -3, maxX: 7, maxY: 7 });
  });

  it('stores arcs', () => {
    const a = new ArcBatch({ cap: 'flat' });
    a.add(1, 2, 3, 0.5, 1.5, 0.2, 9);
    expect([...a.data.subarray(0, 6)].map((v) => +v.toFixed(3))).toEqual([1, 2, 3, 0.5, 1.5, 0.2]);
    expect(a.cap).toBe('flat');
    const ab = a.bounds()!;
    expect(ab.minX).toBeCloseTo(1 - 3.1, 5);
    expect(ab.maxY).toBeCloseTo(2 + 3.1, 5);
    expect(new ArcBatch().bounds()).toBeNull();
  });
});

describe('TriBatch', () => {
  it('triangulates a polygon and offsets the indices of later polygons', () => {
    const t = new TriBatch();
    expect(t.addPolygon([0, 0, 10, 0, 10, 10, 0, 10], 1)).toBe(2);
    expect(t.addPolygon([20, 0, 30, 0, 30, 10, 20, 10], 2)).toBe(2);
    expect(t.vertexCount).toBe(8);
    expect(t.indexData).toBeInstanceOf(Uint32Array);
    expect(t.indexData.length).toBe(12);
    expect(Math.min(...t.indexData.subarray(0, 6))).toBe(0);
    expect(Math.min(...t.indexData.subarray(6))).toBe(4);
    expect(Math.max(...t.indexData)).toBe(7);
    expect(t.vertexData.length).toBe(8 * 3);
    expect(t.bounds()).toEqual({ minX: 0, minY: 0, maxX: 30, maxY: 10 });
  });

  it('ignores degenerate polygons, supports holes and raw triangles, and clears', () => {
    const t = new TriBatch();
    expect(t.addPolygon([0, 0, 1, 1], 1)).toBe(0);
    expect(t.vertexCount).toBe(0);
    expect(t.addPolygon([0, 0, 10, 0, 10, 10, 0, 10], 1, [[3, 3, 7, 3, 7, 7, 3, 7]])).toBe(8);
    const v = t.version;
    t.addTriangles([0, 0, 1, 0, 0, 1], [0, 1, 2], 5);
    expect(t.version).toBeGreaterThan(v);
    expect(t.indexData.length).toBe(8 * 3 + 3);
    for (let i = 0; i < 2000; i++) t.addTriangles([0, 0, 1, 0, 0, 1], [0, 1, 2], 5); // 索引緩衝區成長
    expect(t.indexData.length).toBe(8 * 3 + 3 + 2000 * 3);
    t.clear();
    expect(t.indexCount).toBe(0);
    expect(t.vertexCount).toBe(0);
    expect(t.bounds()).toBeNull();
  });
});

const src: GlyphSource = { measure: () => 20, draw: (_c, cell) => new Uint8Array(cell.w * cell.h) };

describe('TextBatch', () => {
  const atlas = buildAtlas(src, { chars: 'ab ', fontPx: 20, spread: 2 });

  it('creates one instance per visible glyph with atlas UVs', () => {
    const t = new TextBatch(atlas);
    expect(t.addText('a b', 10, 20, 7, { size: 4 })).toBe(2);
    expect(t.count).toBe(2);
    const d = t.data;
    expect(d.length).toBe(2 * TEXT_STRIDE);
    expect([d[0], d[1]]).toEqual([10, 20]);
    const g = atlas.glyphs.get('a')!;
    expect(d[6]).toBeCloseTo(g.u0);
    expect(d[9]).toBeCloseTo(g.v1);
    expect(d[10]).toBe(4);
    expect(t.bounds()).not.toBeNull();
    expect(t.bounds()!.minX).toBeLessThan(10);
  });

  it('screen-sized text bounds are just the anchors', () => {
    const t = new TextBatch(atlas, 'screen');
    t.addText('a', 3, 4, 0, { size: 12 });
    expect(t.bounds()).toEqual({ minX: 3, minY: 4, maxX: 3, maxY: 4 });
    expect(t.sizeUnit).toBe('screen');
  });
});

describe('Scene', () => {
  it('creates layers on demand and orders them', () => {
    const s = new Scene();
    const a = s.layer('a');
    const b = s.layer('b', { order: -1, alpha: 0.5 });
    expect(s.layer('a')).toBe(a);
    expect(s.ordered().map((l) => l.id)).toEqual(['b', 'a']);
    expect(b.alpha).toBe(0.5);
    expect(s.has('b')).toBe(true);
    expect(s.remove('b')).toBe(true);
    expect(s.remove('b')).toBe(false);
    expect(s.ordered().map((l) => l.id)).toEqual(['a']);
  });

  it('clamps layer alpha and aggregates bounds (visible layers only by default)', () => {
    const s = new Scene();
    expect(s.bounds()).toBeNull();
    const a = s.layer('a', { alpha: 5 });
    expect(a.alpha).toBe(1);
    a.addLines().add(0, 0, 10, 10, 0, 0);
    const b = s.layer('b', { visible: false });
    b.addCircles().add(100, 100, 5, 0);
    expect(s.bounds()).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
    expect(s.bounds(false)).toEqual({ minX: 0, minY: 0, maxX: 105, maxY: 105 });
    a.clear();
    expect(a.bounds()).toBeNull();
  });

  it('layers collect all batch kinds', () => {
    const l = new Scene().layer('x');
    l.addArcs().add(0, 0, 1, 0, 1, 0.1, 0);
    l.addPolygons().addPolygon([0, 0, 1, 0, 0, 1], 0);
    l.addText(buildAtlas(src, { chars: 'a', fontPx: 8, spread: 1 })).addText('a', 0, 0, 0, { size: 1 });
    expect([l.arcs.length, l.polygons.length, l.texts.length]).toEqual([1, 1, 1]);
    expect(l.bounds()).not.toBeNull();
  });
});
