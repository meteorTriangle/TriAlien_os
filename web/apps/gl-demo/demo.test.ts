import { describe, expect, it } from 'vitest';
import { countAllPairs, countRange, segmentsIntersect } from './compute';
import { DemoModel, SegmentIndex, SegmentStore, rng } from './model';
import { runStress } from './stress';
import { createGeom, pathsArea, type Geom } from '@webos/geom';
import { buildGeomDemo, flat, groupRings } from './geomdemo';
import { triangulate } from '@webos/gl2d';
import { beforeAll } from 'vitest';

describe('SegmentStore', () => {
  it('generates reproducible, grid-aligned segments', () => {
    const a = SegmentStore.generate(1000, 5);
    const b = SegmentStore.generate(1000, 5);
    expect(a.checksum()).toBe(b.checksum());
    expect(SegmentStore.generate(1000, 6).checksum()).not.toBe(a.checksum());
    for (let i = 0; i < 1000; i++) expect(a.x0[i] * 8).toBe(Math.round(a.x0[i] * 8));
    expect(new Set(a.group)).toEqual(new Set([0, 1, 2]));
  });

  it('setAlive keeps liveCount in sync; checksum ignores dead segments', () => {
    const s = SegmentStore.generate(100, 1);
    const full = s.checksum();
    s.setAlive(3, false);
    s.setAlive(3, false);
    expect(s.liveCount).toBe(99);
    expect(s.checksum()).not.toBe(full);
    s.setAlive(3, true);
    expect(s.liveCount).toBe(100);
    expect(s.checksum()).toBe(full);
  });

  it('liveCoords packs live segments only (with an optional limit)', () => {
    const s = SegmentStore.generate(10, 1);
    s.setAlive(0, false);
    const c = s.liveCoords();
    expect(c.length).toBe(9 * 4);
    expect(c[0]).toBe(s.x0[1]);
    expect(s.liveCoords(4).length).toBe(16);
  });

  it('rng is deterministic and in [0, 1)', () => {
    const a = rng(1);
    const b = rng(1);
    for (let i = 0; i < 100; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('SegmentIndex (R-tree) vs brute force', () => {
  it('box queries return exactly the segments that intersect the rectangle', () => {
    const store = SegmentStore.generate(5000, 2);
    const index = new SegmentIndex(store);
    const r = rng(3);
    for (let q = 0; q < 50; q++) {
      const x = r() * 9000;
      const y = r() * 5000;
      const rect = { minX: x, minY: y, maxX: x + r() * 800, maxY: y + r() * 800 };
      const want: number[] = [];
      for (let i = 0; i < store.n; i++) {
        // 暴力法：取樣線段上的點不夠精確，所以直接用 Liang–Barsky 之外的獨立實作：與 4 條邊相交或端點在內
        const inside = (px: number, py: number) => px >= rect.minX && px <= rect.maxX && py >= rect.minY && py <= rect.maxY;
        const e = [
          [rect.minX, rect.minY, rect.maxX, rect.minY],
          [rect.maxX, rect.minY, rect.maxX, rect.maxY],
          [rect.maxX, rect.maxY, rect.minX, rect.maxY],
          [rect.minX, rect.maxY, rect.minX, rect.minY],
        ];
        if (inside(store.x0[i], store.y0[i]) || inside(store.x1[i], store.y1[i]) || e.some(([a, b, c, d]) => segmentsIntersect(store.x0[i], store.y0[i], store.x1[i], store.y1[i], a, b, c, d))) want.push(i);
      }
      expect(index.boxQuery(rect).sort((a, b) => a - b)).toEqual(want);
    }
  });

  it('pick returns the nearest segment within the tolerance', () => {
    const store = SegmentStore.generate(2000, 4);
    const index = new SegmentIndex(store);
    const id = 123;
    const mx = (store.x0[id] + store.x1[id]) / 2;
    const my = (store.y0[id] + store.y1[id]) / 2;
    expect(index.pick(mx, my, 0.5)).toBe(id);
    expect(index.pick(-1000, -1000, 5)).toBe(-1);
  });

  it('remove/insert keep the index consistent', () => {
    const store = SegmentStore.generate(500, 5);
    const index = new SegmentIndex(store);
    const all = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 };
    expect(index.boxQuery(all)).toHaveLength(500);
    index.remove([1, 2, 3]);
    expect(index.tree.size).toBe(497);
    index.insert([1, 2, 3]);
    expect(index.boxQuery(all)).toHaveLength(500);
  });
});

describe('DemoModel commands', () => {
  it('delete and move are undoable and keep the index in sync', () => {
    const m = new DemoModel(2000, 1);
    const all = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 };
    const c0 = m.store.checksum();
    m.selectBox({ minX: 0, minY: 0, maxX: 1500, maxY: 1000 });
    const picked = m.selection.size;
    expect(picked).toBeGreaterThan(0);
    expect(m.deleteSelected()).toBe(true);
    expect(m.store.liveCount).toBe(2000 - picked);
    expect(m.selection.size).toBe(0);
    expect(m.index.boxQuery(all)).toHaveLength(2000 - picked);
    m.history.undo();
    expect(m.store.checksum()).toBe(c0);
    expect(m.selection.size).toBe(picked); // 復原後選取回來
    expect(m.index.boxQuery(all)).toHaveLength(2000);
    m.history.redo();
    expect(m.store.liveCount).toBe(2000 - picked);
  });

  it('moving updates the R-tree so box queries find the new location', () => {
    const m = new DemoModel(300, 2);
    const id = 5;
    m.selection.select(id);
    const before = m.store.box(id);
    m.moveSelected(5000, 0);
    const probe = { minX: before.minX + 5000 - 1, minY: before.minY - 1, maxX: before.maxX + 5000 + 1, maxY: before.maxY + 1 };
    expect(m.index.boxQuery(probe)).toContain(id);
    m.history.undo();
    expect(m.index.boxQuery(probe)).not.toContain(id);
    expect(m.store.box(id)).toEqual(before);
  });

  it('consecutive moves of the same selection coalesce into one undo step', () => {
    const m = new DemoModel(100, 3);
    m.selection.replace([1, 2, 3]);
    const c0 = m.store.checksum();
    for (let i = 0; i < 50; i++) m.moveSelected(1, 2);
    expect(m.history.undoDepth).toBe(1);
    m.history.undo();
    expect(m.store.checksum()).toBe(c0);
    m.history.redo();
    expect(m.store.box(1).minX).toBeCloseTo(SegmentStore.generate(100, 3).box(1).minX + 50, 6);
    m.selection.replace([1, 2]);
    m.moveSelected(1, 1);
    expect(m.history.undoDepth).toBe(2); // 不同的選取不合併
  });

  it('selection helpers: selectAt, toggle, additive box, selectAll, reset', () => {
    const m = new DemoModel(1000, 6);
    const id = 10;
    const mx = (m.store.x0[id] + m.store.x1[id]) / 2;
    const my = (m.store.y0[id] + m.store.y1[id]) / 2;
    expect(m.selectAt(mx, my, 0.5)).toBe(id);
    expect(m.selection.items()).toEqual([id]);
    expect(m.selectAt(mx, my, 0.5, true)).toBe(id);
    expect(m.selection.size).toBe(0);
    expect(m.selectAt(-500, -500, 1)).toBe(-1);
    m.selectBox({ minX: 0, minY: 0, maxX: 800, maxY: 800 });
    const n1 = m.selection.size;
    m.selectBox({ minX: 4000, minY: 0, maxX: 4800, maxY: 800 }, true);
    expect(m.selection.size).toBeGreaterThan(n1);
    m.selectAll();
    expect(m.selection.size).toBe(1000);
    expect(m.deleteIds([])).toBe(false);
    expect(m.deleteSelected()).toBe(true);
    expect(m.deleteSelected()).toBe(false);
    expect(m.moveSelected(1, 1)).toBe(false);
    let changes = 0;
    m.onChange(() => changes++);
    m.reset(50, 1);
    expect(changes).toBe(1);
    expect(m.store.n).toBe(50);
    expect(m.history.canUndo).toBe(false);
  });
});

describe('stress: 1000 operations, 1000 undo, 1000 redo', () => {
  it('restores the exact state at every step', () => {
    const m = new DemoModel(3000, 9);
    const r = runStress(m, 1000);
    expect(r.message).toContain('一致');
    expect(r.ok).toBe(true);
    expect(r.steps).toBeGreaterThanOrEqual(900);
    expect(m.history.undoDepth).toBeGreaterThanOrEqual(900);
  });

  it('works on top of existing history', () => {
    const m = new DemoModel(500, 10);
    m.selection.replace([1, 2]);
    m.moveSelected(3, 3);
    const r = runStress(m, 200, 11);
    expect(r.ok).toBe(true);
    expect(m.history.undoDepth).toBeGreaterThan(1);
  });
});

describe('compute', () => {
  it('segmentsIntersect handles crossing, touching, collinear and disjoint cases', () => {
    expect(segmentsIntersect(0, 0, 10, 10, 0, 10, 10, 0)).toBe(true);
    expect(segmentsIntersect(0, 0, 10, 0, 10, 0, 10, 10)).toBe(true); // 端點接觸
    expect(segmentsIntersect(0, 0, 10, 0, 5, 0, 15, 0)).toBe(true); // 共線重疊
    expect(segmentsIntersect(0, 0, 10, 0, 11, 0, 15, 0)).toBe(false); // 共線不重疊
    expect(segmentsIntersect(0, 0, 10, 0, 0, 1, 10, 1)).toBe(false); // 平行
    expect(segmentsIntersect(0, 0, 4, 4, 5, 0, 5, 10)).toBe(false);
  });

  it('countRange / countAllPairs agree with a naive count', () => {
    const coords = SegmentStore.generate(400, 12, { w: 300, h: 300 }).liveCoords();
    let want = 0;
    const n = coords.length / 4;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (segmentsIntersect(coords[4 * i], coords[4 * i + 1], coords[4 * i + 2], coords[4 * i + 3], coords[4 * j], coords[4 * j + 1], coords[4 * j + 2], coords[4 * j + 3])) want++;
    expect(want).toBeGreaterThan(0);
    expect(countRange(coords, 0, n)).toEqual({ pairs: want, checked: (n * (n - 1)) / 2 });
    return countAllPairs(coords, { sliceMs: 1 }).then((r) => {
      expect(r.pairs).toBe(want);
      expect(r.checked).toBe((n * (n - 1)) / 2);
    });
  });

  it('countAllPairs reports increasing progress and stops when aborted', async () => {
    const coords = SegmentStore.generate(3000, 13, { w: 1000, h: 1000 }).liveCoords();
    const seen: number[] = [];
    await countAllPairs(coords, { sliceMs: 1, onBatch: (f) => void seen.push(f) });
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.at(-1)).toBe(1);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    const ac = new AbortController();
    let batches = 0;
    await expect(
      countAllPairs(coords, {
        sliceMs: 1,
        signal: ac.signal,
        onBatch: () => {
          if (++batches === 2) ac.abort();
        },
      }),
    ).rejects.toThrow();
    expect(batches).toBe(2);
  });
});

describe('geom demo (real Clipper2 WASM)', () => {
  let g: Geom;
  beforeAll(async () => {
    g = await createGeom({ precision: 3 });
  });

  it('union area = A + B − A∩B, offsets grow/shrink the union', () => {
    const d = buildGeomDemo(g, 0, 0, 100);
    expect(d.unionArea).toBeGreaterThan(0);
    expect(d.intersectionArea).toBeGreaterThan(0);
    expect(d.unionArea).toBeCloseTo(Math.abs(g.area(d.a)) + Math.abs(g.area(d.b)) - d.intersectionArea, 3);
    expect(Math.abs(pathsArea(d.grown))).toBeGreaterThan(d.unionArea);
    expect(Math.abs(pathsArea(d.shrunk))).toBeLessThan(d.unionArea);
    expect(d.stroke.length).toBeGreaterThan(0);
  });

  it('groupRings assigns holes to their outer ring and the pieces triangulate to the right area', () => {
    const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
    const ring = g.difference([sq(0, 0, 100)], [sq(30, 30, 40)]);
    const polys = groupRings(ring);
    expect(polys).toHaveLength(1);
    expect(polys[0].holes).toHaveLength(1);
    const t = triangulate(flat(polys[0].outer), polys[0].holes.map(flat));
    let a = 0;
    for (let k = 0; k < t.indices.length; k += 3) {
      const [i, j, l] = [t.indices[k], t.indices[k + 1], t.indices[k + 2]];
      a += Math.abs((t.vertices[2 * j] - t.vertices[2 * i]) * (t.vertices[2 * l + 1] - t.vertices[2 * i + 1]) - (t.vertices[2 * l] - t.vertices[2 * i]) * (t.vertices[2 * j + 1] - t.vertices[2 * i + 1])) / 2;
    }
    expect(a).toBeCloseTo(100 * 100 - 40 * 40, 3);
    expect(groupRings([])).toEqual([]);
    expect(groupRings([[{ x: 0, y: 0 }]])).toEqual([]);
  });
});
