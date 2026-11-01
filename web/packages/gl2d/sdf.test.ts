import { describe, expect, it } from 'vitest';
import { ASCII, buildAtlas, layoutText, planAtlas, type GlyphSource } from './text';
import { alphaToSdf, edt2d } from './sdf';

describe('edt2d', () => {
  it('computes exact squared distances to the nearest zero', () => {
    const w = 9;
    const h = 7;
    const grid = new Float64Array(w * h).fill(1e20);
    grid[3 * w + 4] = 0; // 唯一的零在 (4, 3)
    edt2d(grid, w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(grid[y * w + x]).toBeCloseTo((x - 4) ** 2 + (y - 3) ** 2, 6);
  });

  it('matches brute force with several seeds', () => {
    const w = 16;
    const h = 12;
    const seeds = [[1, 1], [14, 2], [7, 10], [0, 11]];
    const grid = new Float64Array(w * h).fill(1e20);
    for (const [x, y] of seeds) grid[y * w + x] = 0;
    edt2d(grid, w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(grid[y * w + x]).toBeCloseTo(Math.min(...seeds.map(([sx, sy]) => (x - sx) ** 2 + (y - sy) ** 2)), 6);
  });
});

describe('alphaToSdf', () => {
  const w = 40;
  const h = 40;
  const box = new Uint8Array(w * h);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) box[y * w + x] = 255;
  const sdf = alphaToSdf(box, w, h, 8);

  it('is > 128 inside, < 128 outside, and ~128 on the edge', () => {
    expect(sdf[20 * w + 20]).toBeGreaterThan(200);
    expect(sdf[2 * w + 2]).toBe(0);
    expect(sdf[20 * w + 9]).toBeLessThan(128);
    expect(sdf[20 * w + 10]).toBeGreaterThanOrEqual(128);
    expect(sdf[20 * w + 10]).toBeLessThan(150);
  });

  it('is monotonic across the edge and saturates beyond the spread', () => {
    let prev = -1;
    for (let x = 0; x < 20; x++) {
      expect(sdf[20 * w + x]).toBeGreaterThanOrEqual(prev);
      prev = sdf[20 * w + x];
    }
    expect(sdf[20 * w + 0]).toBe(0);
    expect(sdf[20 * w + 20]).toBe(255);
  });

  it('handles empty and full inputs', () => {
    expect([...alphaToSdf(new Uint8Array(4), 2, 2, 4)].every((v) => v === 0)).toBe(true);
    expect([...alphaToSdf(new Uint8Array(4).fill(255), 2, 2, 4)].every((v) => v === 255)).toBe(true);
  });

  it('uses partial alpha to place the edge at sub-pixel accuracy', () => {
    const half = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 20; x < w; x++) half[y * w + x] = x === 20 ? 128 : 255;
    const s = alphaToSdf(half, w, h, 8);
    // 邊緣在 x≈20.5：x=19 比 x=20 的值小，且 x=20 約略等於 128
    expect(s[10 * w + 19]).toBeLessThan(s[10 * w + 20]);
    expect(Math.abs(s[10 * w + 20] - 128)).toBeLessThan(10);
  });
});

/** 假的字型來源：每個字元畫成一個實心方塊，寬度依字元而異。 */
const fakeSource: GlyphSource = {
  measure: (ch) => (ch === 'i' ? 10 : ch === ' ' ? 12 : 24),
  draw(ch, cell) {
    const a = new Uint8Array(cell.w * cell.h);
    if (ch === ' ') return a;
    const bw = ch === 'i' ? 6 : 20;
    for (let y = cell.baseline - 20; y < cell.baseline; y++) for (let x = cell.padding; x < cell.padding + bw; x++) a[y * cell.w + x] = 255;
    return a;
  },
};

describe('glyph atlas', () => {
  it('planAtlas lays cells out in a grid within the width limit', () => {
    expect(planAtlas(10, 32, 40, 128)).toEqual({ cols: 4, width: 128, height: 120 });
    expect(planAtlas(0, 32, 40, 128).height).toBe(40);
    expect(planAtlas(3, 200, 40, 128).cols).toBe(1);
  });

  it('buildAtlas covers ASCII with consistent metrics and UVs', () => {
    const atlas = buildAtlas(fakeSource, { fontPx: 32, spread: 4, maxWidth: 512 });
    expect(atlas.glyphs.size).toBe(ASCII.length);
    expect(atlas.data.length).toBe(atlas.width * atlas.height);
    const a = atlas.glyphs.get('A')!;
    expect(a.advance).toBeCloseTo(24 / 32);
    expect(a.u1).toBeGreaterThan(a.u0);
    expect(a.u1).toBeLessThanOrEqual(1);
    expect(a.v1).toBeLessThanOrEqual(1);
    // 方塊內的字元中心在 SDF 中是「內部」
    const cx = Math.floor(((a.u0 + a.u1) / 2) * atlas.width);
    const baselineRow = Math.floor(a.v0 * atlas.height) + Math.round(-a.oy * 32);
    expect(atlas.data[(baselineRow - 8) * atlas.width + cx - 4]).toBeGreaterThan(128);
    // 空白是空的
    const sp = atlas.glyphs.get(' ')!;
    const sx = Math.floor(((sp.u0 + sp.u1) / 2) * atlas.width);
    const sy = Math.floor(((sp.v0 + sp.v1) / 2) * atlas.height);
    expect(atlas.data[sy * atlas.width + sx]).toBeLessThan(128);
  });

  it('de-duplicates characters', () => {
    expect(buildAtlas(fakeSource, { chars: 'aabbc', fontPx: 16, spread: 2 }).glyphs.size).toBe(3);
  });
});

describe('layoutText', () => {
  const atlas = buildAtlas(fakeSource, { chars: 'Ai? ', fontPx: 32, spread: 4 });

  it('advances glyph by glyph and skips quads for spaces', () => {
    const t = layoutText(atlas, 'A i');
    expect(t.glyphs).toHaveLength(2);
    expect(t.width).toBeCloseTo((24 + 12 + 10) / 32);
    expect(t.glyphs[1].ox - t.glyphs[0].ox).toBeCloseTo((24 + 12) / 32);
  });

  it('aligns center/right and breaks lines', () => {
    const left = layoutText(atlas, 'AA');
    const right = layoutText(atlas, 'AA', 'right');
    const center = layoutText(atlas, 'AA', 'center');
    expect(right.glyphs[0].ox - left.glyphs[0].ox).toBeCloseTo(-left.width);
    expect(center.glyphs[0].ox - left.glyphs[0].ox).toBeCloseTo(-left.width / 2);
    const two = layoutText(atlas, 'A\ni');
    expect(two.glyphs[1].oy - two.glyphs[0].oy).toBeCloseTo(atlas.lineHeight);
    expect(two.height).toBeCloseTo(2 * atlas.lineHeight);
  });

  it('falls back to "?" for unknown characters, and to a blank advance without it', () => {
    expect(layoutText(atlas, 'Ω').glyphs).toHaveLength(1);
    const noQ = buildAtlas(fakeSource, { chars: 'A', fontPx: 32, spread: 4 });
    const t = layoutText(noQ, 'AΩA');
    expect(t.glyphs).toHaveLength(2);
    expect(t.width).toBeCloseTo(2 * (24 / 32) + 0.5);
    expect(layoutText(noQ, '').glyphs).toEqual([]);
  });
});
