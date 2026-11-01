import { describe, expect, it } from 'vitest';
import { View2D, boundsContain, boundsIntersect, boundsUnion, distToSegment, segmentIntersectsRect } from './view';

describe('View2D', () => {
  it('worldToScreen / screenToWorld are inverses', () => {
    const v = new View2D({ width: 800, height: 600, cx: 10, cy: -5, zoom: 2.5 });
    for (const [x, y] of [[0, 0], [10, -5], [123.4, 99.9], [-1e4, 1e4]]) {
      const s = v.worldToScreen(x, y);
      const w = v.screenToWorld(s.x, s.y);
      expect(w.x).toBeCloseTo(x, 6);
      expect(w.y).toBeCloseTo(y, 6);
    }
    expect(v.worldToScreen(10, -5)).toEqual({ x: 400, y: 300 });
    expect(v.worldToScreen(11, -5).x).toBe(402.5);
  });

  it('panBy moves content with the pointer', () => {
    const v = new View2D({ width: 100, height: 100, zoom: 2 });
    const before = v.worldToScreen(5, 5);
    v.panBy(30, -10);
    const after = v.worldToScreen(5, 5);
    expect(after.x - before.x).toBeCloseTo(30);
    expect(after.y - before.y).toBeCloseTo(-10);
  });

  it('zoomAt keeps the world point under the cursor fixed', () => {
    const v = new View2D({ width: 640, height: 480, cx: 3, cy: 4, zoom: 1 });
    const w = v.screenToWorld(100, 50);
    v.zoomAt(100, 50, 4);
    expect(v.zoom).toBe(4);
    const s = v.worldToScreen(w.x, w.y);
    expect(s.x).toBeCloseTo(100, 6);
    expect(s.y).toBeCloseTo(50, 6);
  });

  it('clamps the zoom range', () => {
    const v = new View2D({ minZoom: 0.5, maxZoom: 8, zoom: 100 });
    expect(v.zoom).toBe(8);
    v.zoomAt(0, 0, 1e-9);
    expect(v.zoom).toBe(0.5);
    v.zoomAt(0, 0, 1e9);
    expect(v.zoom).toBe(8);
  });

  it('fitBounds centers and fits with padding', () => {
    const v = new View2D({ width: 1000, height: 500 });
    v.fitBounds({ minX: 0, minY: 0, maxX: 100, maxY: 100 }, 50);
    expect(v.cx).toBe(50);
    expect(v.cy).toBe(50);
    expect(v.zoom).toBeCloseTo(4); // 高度 500 − 2×50 = 400 → 4 px/unit
    const vb = v.visibleBounds();
    expect(boundsContain(vb, { minX: 0, minY: 0, maxX: 100, maxY: 100 })).toBe(true);
    const flat = new View2D({ width: 100, height: 100, zoom: 3 });
    flat.fitBounds({ minX: 5, minY: 5, maxX: 5, maxY: 5 });
    expect(flat.zoom).toBe(3); // 零大小：只置中
    expect(flat.cx).toBe(5);
  });

  it('resize clamps to at least 1px', () => {
    const v = new View2D();
    v.resize(0, -5);
    expect([v.width, v.height]).toEqual([1, 1]);
  });

  it('uniforms and matrix map the view corners to clip space', () => {
    const v = new View2D({ width: 800, height: 400, cx: 100, cy: 50, zoom: 2 });
    const u = v.uniforms();
    const clip = (x: number, y: number) => [(x - u.center[0]) * u.scale[0], (y - u.center[1]) * u.scale[1]];
    expect(clip(100, 50)).toEqual([0, -0]);
    const vb = v.visibleBounds();
    expect(clip(vb.minX, vb.minY)).toEqual([-1, 1]); // 左上角（y 向下）
    expect(clip(vb.maxX, vb.maxY)).toEqual([1, -1]);
    expect(u.screen).toEqual([800, 400, 2]);
    const m = v.matrix();
    expect(m).toHaveLength(9);
    const mx = (x: number, y: number) => [m[0] * x + m[3] * y + m[6], m[1] * x + m[4] * y + m[7]];
    expect(mx(vb.minX, vb.minY)[0]).toBeCloseTo(-1, 6);
    expect(mx(vb.minX, vb.minY)[1]).toBeCloseTo(1, 6);
    expect(mx(vb.maxX, vb.maxY)[0]).toBeCloseTo(1, 6);
    expect(mx(vb.maxX, vb.maxY)[1]).toBeCloseTo(-1, 6);
  });

  it('pxToWorld and clone', () => {
    const v = new View2D({ zoom: 4 });
    expect(v.pxToWorld(8)).toBe(2);
    const c = v.clone();
    c.zoom = 1;
    expect(v.zoom).toBe(4);
  });
});

describe('bounds helpers', () => {
  const a = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  it('union / intersect / contain', () => {
    expect(boundsUnion(null, null)).toBeNull();
    expect(boundsUnion(a, null)).toEqual(a);
    expect(boundsUnion(null, a)).toEqual(a);
    expect(boundsUnion(a, { minX: -5, minY: 3, maxX: 4, maxY: 20 })).toEqual({ minX: -5, minY: 0, maxX: 10, maxY: 20 });
    expect(boundsIntersect(a, { minX: 10, minY: 10, maxX: 11, maxY: 11 })).toBe(true);
    expect(boundsIntersect(a, { minX: 11, minY: 0, maxX: 12, maxY: 1 })).toBe(false);
    expect(boundsContain(a, { minX: 1, minY: 1, maxX: 2, maxY: 2 })).toBe(true);
    expect(boundsContain(a, { minX: 1, minY: 1, maxX: 12, maxY: 2 })).toBe(false);
  });

  it('distToSegment', () => {
    expect(distToSegment(5, 5, 0, 0, 10, 0)).toBe(5);
    expect(distToSegment(-3, 4, 0, 0, 10, 0)).toBe(5); // 端點外
    expect(distToSegment(3, 4, 0, 0, 0, 0)).toBe(5); // 退化成點
    expect(distToSegment(5, 0, 0, 0, 10, 0)).toBe(0);
  });

  it('segmentIntersectsRect', () => {
    const r = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    expect(segmentIntersectsRect(-5, 5, 15, 5, r)).toBe(true); // 穿過
    expect(segmentIntersectsRect(2, 2, 3, 3, r)).toBe(true); // 完全在內
    expect(segmentIntersectsRect(-5, -5, -1, 20, r)).toBe(false);
    expect(segmentIntersectsRect(-5, 5, -1, 5, r)).toBe(false);
    expect(segmentIntersectsRect(11, 0, 11, 10, r)).toBe(false); // 平行於邊且在外
    expect(segmentIntersectsRect(10, 0, 10, 10, r)).toBe(true); // 在邊上
    expect(segmentIntersectsRect(-5, 15, 15, -5, r)).toBe(true); // 對角線擦過
    expect(segmentIntersectsRect(-5, 11, 15, 16, r)).toBe(false);
  });
});
