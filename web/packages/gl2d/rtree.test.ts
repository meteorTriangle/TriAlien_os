import { describe, expect, it } from 'vitest';
import { RTree, type RItem } from './rtree';
import type { Bounds } from './view';

/** 可重現的亂數。 */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomItems(n: number, seed: number): RItem<number>[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const x = r() * 1000;
    const y = r() * 1000;
    const w = r() * 20;
    const h = r() * 20;
    return { minX: x, minY: y, maxX: x + w, maxY: y + h, data: i };
  });
}

const inter = (a: Bounds, b: Bounds) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
const ids = (xs: RItem<number>[]) => xs.map((x) => x.data).sort((a, b) => a - b);

/** 檢查結構不變式：外框正確包住子項、所有葉節點同深度。 */
function validate<T>(tree: RTree<T>): number {
  const root = (tree as unknown as { root: { children: unknown[]; leaf: boolean; minX: number; minY: number; maxX: number; maxY: number } }).root;
  let leafDepth = -1;
  let n = 0;
  const walk = (node: typeof root, depth: number) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of node.children as (typeof root)[]) {
      minX = Math.min(minX, c.minX); minY = Math.min(minY, c.minY); maxX = Math.max(maxX, c.maxX); maxY = Math.max(maxY, c.maxY);
      if (!node.leaf) walk(c, depth + 1);
    }
    if (node.children.length) expect([node.minX, node.minY, node.maxX, node.maxY]).toEqual([minX, minY, maxX, maxY]);
    if (node.leaf) {
      n += node.children.length;
      if (leafDepth < 0) leafDepth = depth;
      expect(depth).toBe(leafDepth);
    }
  };
  walk(root, 0);
  return n;
}

describe('RTree', () => {
  it('handles the empty tree', () => {
    const t = new RTree<number>();
    expect(t.size).toBe(0);
    expect(t.bounds()).toBeNull();
    expect(t.searchRect({ minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 })).toEqual([]);
    expect(t.searchPoint(0, 0)).toEqual([]);
    expect(t.all()).toEqual([]);
    t.bulkLoad([]);
    expect(t.size).toBe(0);
    expect(t.remove({ minX: 0, minY: 0, maxX: 1, maxY: 1, data: 1 })).toBe(false);
  });

  it('bulkLoad (STR) agrees with brute force on rectangle queries', () => {
    const items = randomItems(5000, 1);
    const t = new RTree<number>();
    t.bulkLoad(items);
    expect(t.size).toBe(5000);
    expect(validate(t)).toBe(5000);
    const r = rng(2);
    for (let q = 0; q < 200; q++) {
      const x = r() * 1000;
      const y = r() * 1000;
      const w = r() * 200;
      const h = r() * 200;
      const rect = { minX: x, minY: y, maxX: x + w, maxY: y + h };
      expect(ids(t.searchRect(rect))).toEqual(ids(items.filter((it) => inter(it, rect))));
    }
  });

  it('works for every small size around the node capacity', () => {
    for (let n = 1; n <= 40; n++) {
      const items = randomItems(n, n);
      const t = new RTree<number>(4);
      t.bulkLoad(items);
      expect(validate(t)).toBe(n);
      expect(ids(t.all())).toEqual(ids(items));
    }
  });

  it('insert one by one agrees with brute force', () => {
    const items = randomItems(3000, 3);
    const t = new RTree<number>();
    for (const it of items) t.insert(it);
    expect(t.size).toBe(3000);
    expect(validate(t)).toBe(3000);
    const r = rng(4);
    for (let q = 0; q < 100; q++) {
      const x = r() * 1000;
      const y = r() * 1000;
      const rect = { minX: x, minY: y, maxX: x + r() * 150, maxY: y + r() * 150 };
      expect(ids(t.searchRect(rect))).toEqual(ids(items.filter((it) => inter(it, rect))));
    }
  });

  it('insert into a bulk-loaded tree and remove keep the results correct', () => {
    const items = randomItems(2000, 5);
    const t = new RTree<number>(6);
    t.bulkLoad(items.slice(0, 1000));
    for (const it of items.slice(1000)) t.insert(it);
    let live = items.slice();
    const r = rng(6);
    // 隨機移除一半
    const order = items.map((_, i) => i).sort(() => r() - 0.5);
    for (const i of order.slice(0, 1000)) {
      expect(t.remove(items[i])).toBe(true);
      live = live.filter((x) => x !== items[i]);
    }
    expect(t.size).toBe(1000);
    expect(validate(t)).toBe(1000);
    for (let q = 0; q < 100; q++) {
      const x = r() * 1000;
      const y = r() * 1000;
      const rect = { minX: x, minY: y, maxX: x + r() * 200, maxY: y + r() * 200 };
      expect(ids(t.searchRect(rect))).toEqual(ids(live.filter((it) => inter(it, rect))));
    }
    // 已移除的項目再移除會失敗
    expect(t.remove(items[order[0]])).toBe(false);
    // 全部移除後回到空樹，還能再使用
    for (const it of live) expect(t.remove(it)).toBe(true);
    expect(t.size).toBe(0);
    expect(t.bounds()).toBeNull();
    t.insert(items[0]);
    expect(t.size).toBe(1);
    expect(ids(t.all())).toEqual([items[0].data]);
  });

  it('remove supports a custom equality (by id)', () => {
    const items = randomItems(100, 7);
    const t = new RTree<number>();
    t.bulkLoad(items);
    const probe = { ...items[42] };
    expect(t.remove(probe)).toBe(false);
    expect(t.remove(probe, (a, b) => a.data === b.data)).toBe(true);
    expect(t.size).toBe(99);
  });

  it('point queries with tolerance and filter', () => {
    const t = new RTree<string>();
    t.bulkLoad([
      { minX: 0, minY: 0, maxX: 10, maxY: 10, data: 'a' },
      { minX: 20, minY: 20, maxX: 30, maxY: 30, data: 'b' },
      { minX: 10.5, minY: 0, maxX: 11, maxY: 10, data: 'c' },
    ]);
    expect(t.searchPoint(5, 5).map((i) => i.data)).toEqual(['a']);
    expect(t.searchPoint(15, 15)).toEqual([]);
    expect(t.searchPoint(10.2, 5)).toEqual([]);
    expect(t.searchPoint(10.2, 5, 0.5).map((i) => i.data).sort()).toEqual(['a', 'c']);
    expect(t.searchPoint(10.2, 5, 0.5, (i) => i.data === 'c').map((i) => i.data)).toEqual(['c']);
  });

  it('point queries agree with brute force', () => {
    const items = randomItems(2000, 8);
    const t = new RTree<number>();
    t.bulkLoad(items);
    const r = rng(9);
    for (let q = 0; q < 200; q++) {
      const x = r() * 1000;
      const y = r() * 1000;
      const tol = r() * 5;
      const want = items.filter((it) => x + tol >= it.minX && x - tol <= it.maxX && y + tol >= it.minY && y - tol <= it.maxY);
      expect(ids(t.searchPoint(x, y, tol))).toEqual(ids(want));
    }
  });

  it('searchContained only returns fully contained items; bounds() covers everything', () => {
    const t = new RTree<number>();
    t.bulkLoad([
      { minX: 1, minY: 1, maxX: 2, maxY: 2, data: 1 },
      { minX: 5, minY: 5, maxX: 15, maxY: 15, data: 2 },
    ]);
    expect(t.searchContained({ minX: 0, minY: 0, maxX: 10, maxY: 10 }).map((i) => i.data)).toEqual([1]);
    expect(t.searchRect({ minX: 0, minY: 0, maxX: 10, maxY: 10 })).toHaveLength(2);
    expect(t.bounds()).toEqual({ minX: 1, minY: 1, maxX: 15, maxY: 15 });
  });

  it('handles many identical and degenerate (point) boxes', () => {
    const t = new RTree<number>(4);
    const items: RItem<number>[] = Array.from({ length: 200 }, (_, i) => ({ minX: 5, minY: 5, maxX: 5, maxY: 5, data: i }));
    for (const it of items) t.insert(it);
    expect(validate(t)).toBe(200);
    expect(t.searchPoint(5, 5)).toHaveLength(200);
    for (const it of items.slice(0, 150)) expect(t.remove(it)).toBe(true);
    expect(t.searchPoint(5, 5)).toHaveLength(50);
    expect(validate(t)).toBe(50);
  });

  it('clear() empties the tree', () => {
    const t = new RTree<number>();
    t.bulkLoad(randomItems(50, 10));
    t.clear();
    expect(t.size).toBe(0);
    expect(t.all()).toEqual([]);
  });

  it('bulk-loads 100k items quickly', () => {
    const items = randomItems(100_000, 11);
    const t = new RTree<number>();
    const t0 = performance.now();
    t.bulkLoad(items);
    const ms = performance.now() - t0;
    expect(t.size).toBe(100_000);
    expect(ms).toBeLessThan(3000);
    expect(t.searchRect({ minX: 100, minY: 100, maxX: 110, maxY: 110 }).length).toBeGreaterThanOrEqual(0);
  });
});
