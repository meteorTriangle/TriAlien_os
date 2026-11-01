import { describe, expect, it } from 'vitest';
import {
  CSS_UNITS,
  MAX_CANVAS_PIXELS,
  buildPageText,
  clampZoom,
  currentPage,
  findMatches,
  keepRange,
  layoutPages,
  locateOffset,
  looksLikePdf,
  normalizeRotation,
  outputScale,
  pageSize,
  parsePageInput,
  resolveZoom,
  safeExternalUrl,
  shortUrl,
  stepMatch,
  stepZoom,
  visibleRange,
} from './model';

describe('rotation and page size', () => {
  it('normalizes rotation', () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(361)).toBe(0);
  });
  it('swaps width and height for quarter turns (page rotation plus extra)', () => {
    const view = [0, 0, 200, 100] as const;
    expect(pageSize(view, 0, 0)).toEqual({ w: 200, h: 100 });
    expect(pageSize(view, 90, 0)).toEqual({ w: 100, h: 200 });
    expect(pageSize(view, 0, 90)).toEqual({ w: 100, h: 200 });
    expect(pageSize(view, 90, 90)).toEqual({ w: 200, h: 100 });
    expect(pageSize([10, 20, 110, 220], 0, 0)).toEqual({ w: 100, h: 200 });
  });
});

describe('zoom', () => {
  it('clamps', () => {
    expect(clampZoom(0.01)).toBe(0.1);
    expect(clampZoom(99)).toBe(5);
    expect(clampZoom(1.5)).toBe(1.5);
  });
  it('fits the width or the whole page', () => {
    const page = { w: 612, h: 792 };
    const box = { w: 1000, h: 600 };
    const fw = resolveZoom('fit-width', box, page);
    expect(fw).toBeCloseTo((1000 - 32) / (612 * CSS_UNITS), 6);
    const fp = resolveZoom('fit-page', box, page);
    expect(fp).toBeCloseTo((600 - 32) / (792 * CSS_UNITS), 6);
    expect(fp).toBeLessThan(fw);
    expect(resolveZoom(2, box, page)).toBe(2);
    expect(resolveZoom('fit-width', { w: 0, h: 0 }, page)).toBeGreaterThan(0);
  });
  it('steps through preset zoom levels in both directions', () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.9, 1)).toBe(1);
    expect(stepZoom(0.9, -1)).toBe(0.75);
    expect(stepZoom(5, 1)).toBe(5);
    expect(stepZoom(0.1, -1)).toBe(0.1);
    expect(stepZoom(1.0000001, -1)).toBe(0.75);
  });
});

describe('layout', () => {
  const layout = layoutPages([100, 200, 100], 10, 20);
  it('stacks pages with gaps and padding', () => {
    expect(layout.tops).toEqual([20, 130, 340]);
    expect(layout.total).toBe(20 + 100 + 10 + 200 + 10 + 100 + 20);
    expect(layoutPages([], 10, 20)).toEqual({ tops: [], heights: [], total: 40 });
  });
  it('finds the pages that intersect the viewport', () => {
    expect(visibleRange(layout, 0, 50)).toEqual([0, 0]);
    expect(visibleRange(layout, 0, 200)).toEqual([0, 1]);
    expect(visibleRange(layout, 110, 20)).toEqual([0, 0]);
    expect(visibleRange(layout, 120, 10)).toEqual([1, 1]); // 完全落在間隙：取下一頁
    expect(visibleRange(layout, 100, 400)).toEqual([0, 2]);
    expect(visibleRange(layout, 330, 500)).toEqual([2, 2]);
    expect(visibleRange(layout, 9999, 100)).toEqual([2, 2]);
    expect(visibleRange(layoutPages([]), 0, 100)).toBeNull();
  });
  it('reports the current page one third into the viewport', () => {
    expect(currentPage(layout, 0, 300)).toBe(0);
    expect(currentPage(layout, 60, 300)).toBe(1); // probe = 160，在第 2 頁
    expect(currentPage(layout, 9999, 300)).toBe(2);
    expect(currentPage(layoutPages([]), 0, 100)).toBe(0);
  });
  it('agrees with a brute-force scan for random layouts', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let t = 0; t < 200; t++) {
      const hs = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => 50 + Math.floor(rnd() * 400));
      const l = layoutPages(hs);
      const top = Math.floor(rnd() * (l.total + 200)) - 100;
      const h = 50 + Math.floor(rnd() * 800);
      const brute = hs.map((_, i) => i).filter((i) => l.tops[i]! < top + h && l.tops[i]! + l.heights[i]! > top);
      const r = visibleRange(l, top, h)!;
      if (brute.length) {
        expect(r[0]).toBe(brute[0]);
        expect(r[1]).toBe(brute.at(-1));
      }
    }
  });
  it('widens the kept range and clamps it', () => {
    expect(keepRange([5, 7], 2, 100)).toEqual([3, 9]);
    expect(keepRange([0, 1], 3, 4)).toEqual([0, 3]);
    expect(keepRange(null, 3, 4)).toBeNull();
  });
});

describe('outputScale', () => {
  it('uses the device pixel ratio when the canvas is small', () => {
    expect(outputScale(800, 1000, 2)).toBe(2);
    expect(outputScale(800, 1000, 0.5)).toBe(1);
  });
  it('lowers the resolution to respect the pixel budget', () => {
    const s = outputScale(5000, 7000, 2);
    expect(s).toBeLessThan(2);
    expect(5000 * 7000 * s * s).toBeLessThanOrEqual(MAX_CANVAS_PIXELS + 1);
    expect(outputScale(100000, 100000, 1)).toBeGreaterThanOrEqual(0.25);
    expect(outputScale(0, 0, 2)).toBe(2);
  });
});

describe('parsePageInput', () => {
  it('accepts positive integers and clamps to the page count', () => {
    expect(parsePageInput('5', 10)).toBe(5);
    expect(parsePageInput(' 3 ', 10)).toBe(3);
    expect(parsePageInput('99', 10)).toBe(10);
    expect(parsePageInput('0', 10)).toBe(1);
  });
  it('rejects everything else', () => {
    for (const bad of ['', 'abc', '-1', '1.5', '1e3', '99999999', '1 2']) expect(parsePageInput(bad, 10)).toBeNull();
    expect(parsePageInput('1', 0)).toBeNull();
  });
});

describe('search', () => {
  it('finds all non-overlapping matches, case-insensitively by default', () => {
    expect(findMatches('Hello hello HELLO', 'hello')).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 11 },
      { start: 12, end: 17 },
    ]);
    expect(findMatches('Hello hello', 'hello', true)).toEqual([{ start: 6, end: 11 }]);
    expect(findMatches('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
    expect(findMatches('abc', '')).toEqual([]);
    expect(findMatches('abc', 'x')).toEqual([]);
  });
  it('keeps indices aligned with the original text even when lower-casing changes length', () => {
    const text = 'İstanbul ISTANBUL';
    const m = findMatches(text, 'stanbul');
    expect(m.map((x) => text.slice(x.start, x.end))).toEqual(['stanbul', 'STANBUL']);
  });
  it('handles CJK text', () => {
    expect(findMatches('電路板與電路圖', '電路')).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 6 },
    ]);
  });
  it('maps match offsets back to text items', () => {
    const pt = buildPageText(['Hel', 'lo ', 'world']);
    expect(pt.text).toBe('Hello world');
    expect(pt.starts).toEqual([0, 3, 6]);
    expect(locateOffset(pt.starts, 0)).toEqual({ item: 0, offset: 0 });
    expect(locateOffset(pt.starts, 4)).toEqual({ item: 1, offset: 1 });
    expect(locateOffset(pt.starts, 6)).toEqual({ item: 2, offset: 0 });
    // 終點落在項目邊界：取前一項目的尾端。
    expect(locateOffset(pt.starts, 3, true)).toEqual({ item: 0, offset: 3 });
    expect(locateOffset(pt.starts, 11, true)).toEqual({ item: 2, offset: 5 });
    expect(locateOffset([], 0)).toEqual({ item: 0, offset: 0 });
  });
  it('steps through matches with wrap-around', () => {
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(-1, 3, -1)).toBe(2);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});

describe('links', () => {
  it('opens only http, https and mailto', () => {
    expect(safeExternalUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(safeExternalUrl('http://example.com')).toBe('http://example.com/');
    expect(safeExternalUrl('mailto:a@b.c')).toBe('mailto:a@b.c');
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://x', 'blob:http://x/1', 'vbscript:x', '//evil.com', '/relative', 'not a url', '']) {
      expect(safeExternalUrl(bad)).toBeNull();
    }
  });
  it('shortens long URLs', () => {
    expect(shortUrl('https://a.b')).toBe('https://a.b');
    const long = `https://example.com/${'x'.repeat(200)}`;
    expect(shortUrl(long, 30)).toHaveLength(30);
    expect(shortUrl(long, 30).endsWith('…')).toBe(true);
  });
});

describe('looksLikePdf', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  it('requires the %PDF- marker near the start', () => {
    expect(looksLikePdf(bytes('%PDF-1.7\n...'))).toBe(true);
    expect(looksLikePdf(bytes(`junk\n%PDF-1.4`))).toBe(true);
    expect(looksLikePdf(bytes('<html>not a pdf</html>'))).toBe(false);
    expect(looksLikePdf(bytes(`${' '.repeat(2000)}%PDF-1.4`))).toBe(false);
    expect(looksLikePdf(new Uint8Array())).toBe(false);
  });
});
