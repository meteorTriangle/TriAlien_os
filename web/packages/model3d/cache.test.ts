import { describe, expect, it, vi } from 'vitest';
import { GlbCache, MemoryCacheStorage, sha256Hex, stableOptions, type CacheStorage } from './cache';
import type { ConvertResult } from './convert-core';
import type { Converter } from './converter';
import { writeGlb } from './glb';

const glb = writeGlb({ meshes: [], root: { name: 'r' } });
const result = (): ConvertResult => ({ glb: glb.slice(), kind: 'step', stats: { meshes: 0, vertices: 0, triangles: 0, nodes: 1, materials: 0 }, timings: { loadMs: 0, parseMs: 0, buildMs: 0, encodeMs: 0, totalMs: 0 }, warnings: [] });

function fakeConverter(delay = 0) {
  const calls: Array<{ kind: string; opts: unknown }> = [];
  const conv: Converter = {
    async convert(_bytes, kind, opts) {
      calls.push({ kind, opts: { quality: opts?.quality } });
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, delay);
        opts?.signal?.addEventListener('abort', () => (clearTimeout(t), reject(opts.signal!.reason)), { once: true });
      });
      opts?.onProgress?.({ stage: 'building', fraction: 0.5 });
      return result();
    },
  };
  return { conv, calls };
}

const src = (n: number) => new TextEncoder().encode(`source-${n}`);

describe('GlbCache', () => {
  it('converts on a miss, then serves hits without converting', async () => {
    const { conv, calls } = fakeConverter();
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    const a = await cache.getOrConvert(src(1), 'step');
    expect(a.hit).toBe(false);
    expect(a.converted).toBeDefined();
    const b = await cache.getOrConvert(src(1), 'step');
    expect(b.hit).toBe(true);
    expect(b.key).toBe(a.key);
    expect(Array.from(b.glb)).toEqual(Array.from(glb));
    expect(calls).toHaveLength(1);
    expect(b.totalMs).toBeLessThan(1000);
  });

  it('keys depend on content, kind, options and converter version, not on option order', async () => {
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: fakeConverter().conv });
    const k = (s: Uint8Array, kind: 'step' | 'wrl', o = {}) => cache.key(s, kind, o);
    expect(await k(src(1), 'step')).toMatch(/^[0-9a-f]{64}\.step\.[0-9a-f]{12}\.glb$/);
    expect(await k(src(1), 'step')).toBe(await k(src(1), 'step'));
    expect(await k(src(1), 'step')).not.toBe(await k(src(2), 'step'));
    expect(await k(src(1), 'step')).not.toBe(await k(src(1), 'wrl'));
    expect(await k(src(1), 'step')).not.toBe(await k(src(1), 'step', { quality: 'fine' }));
    expect(await k(src(1), 'step', { quality: undefined })).toBe(await k(src(1), 'step'));
    expect(stableOptions({ unitScale: 1, quality: 'fine' })).toBe(stableOptions({ quality: 'fine', unitScale: 1 }));
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('uses a supplied sourceHash instead of hashing the bytes', async () => {
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: fakeConverter().conv });
    expect(await cache.key(src(1), 'step', {}, 'a'.repeat(64))).toMatch(/^a{64}\./);
  });

  it('lookup finds an entry by source hash without the source bytes and never converts', async () => {
    const { conv, calls } = fakeConverter();
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    const h = await sha256Hex(src(7));
    expect(await cache.lookup(h, 'wrl')).toBeUndefined();
    await cache.getOrConvert(src(7), 'wrl');
    expect(Array.from((await cache.lookup(h, 'wrl'))!)).toEqual(Array.from(glb));
    expect(await cache.lookup(h, 'step')).toBeUndefined();
    expect(await cache.lookup(h, 'wrl', { unitScale: 1 })).toBeUndefined();
    expect(calls).toHaveLength(1);
    // 呼叫層的欄位不影響鍵
    expect(await cache.key(src(7), 'wrl', { transferSource: true, sourceHash: h } as never)).toBe(await cache.key(src(7), 'wrl'));
  });

  it('different options re-convert; invalidate forces a new conversion', async () => {
    const { conv, calls } = fakeConverter();
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    await cache.getOrConvert(src(1), 'step');
    await cache.getOrConvert(src(1), 'step', { quality: 'fine' });
    expect(calls).toHaveLength(2);
    await cache.invalidate(src(1), 'step');
    expect((await cache.getOrConvert(src(1), 'step')).hit).toBe(false);
    expect(calls).toHaveLength(3);
  });

  it('shares one conversion between concurrent identical requests and fans out progress', async () => {
    const { conv, calls } = fakeConverter(20);
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    const p1 = vi.fn();
    const p2 = vi.fn();
    const [a, b] = await Promise.all([cache.getOrConvert(src(1), 'step', { onProgress: p1 }), cache.getOrConvert(src(1), 'step', { onProgress: p2 })]);
    expect(calls).toHaveLength(1);
    expect(a.glb).toBe(b.glb);
    expect(p1).toHaveBeenCalled();
    expect(p2).toHaveBeenCalled();
  });

  it('aborts the shared conversion only when all callers cancelled', async () => {
    const { conv } = fakeConverter(200);
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    const a = new AbortController();
    const b = new AbortController();
    const pa = cache.getOrConvert(src(1), 'step', { signal: a.signal });
    const pb = cache.getOrConvert(src(1), 'step', { signal: b.signal });
    await new Promise((r) => setTimeout(r, 20));
    a.abort();
    await expect(pa).rejects.toMatchObject({ name: 'AbortError' });
    // b 仍在等待，轉換繼續
    await expect(pb).resolves.toMatchObject({ hit: false });

    const c = new AbortController();
    const pc = cache.getOrConvert(src(2), 'step', { signal: c.signal });
    await new Promise((r) => setTimeout(r, 20));
    c.abort();
    await expect(pc).rejects.toMatchObject({ name: 'AbortError' });
    // 之後可以重新轉換，不會卡在被取消的任務上
    await expect(cache.getOrConvert(src(2), 'step')).resolves.toMatchObject({ hit: false });
  });

  it('rejects immediately for an already-aborted signal', async () => {
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: fakeConverter().conv });
    const ac = new AbortController();
    ac.abort();
    await expect(cache.getOrConvert(src(1), 'step', { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not cache failures', async () => {
    let n = 0;
    const conv: Converter = { convert: async () => (++n === 1 ? Promise.reject(new Error('boom')) : result()) };
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    await expect(cache.getOrConvert(src(1), 'step')).rejects.toThrow('boom');
    expect((await cache.getOrConvert(src(1), 'step')).hit).toBe(false);
  });

  it('replaces corrupted entries', async () => {
    const storage = new MemoryCacheStorage();
    const { conv, calls } = fakeConverter();
    const cache = new GlbCache({ storage, converter: conv });
    const key = await cache.key(src(1), 'step');
    await storage.put(key, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]));
    const r = await cache.getOrConvert(src(1), 'step');
    expect(r.hit).toBe(false);
    expect(calls).toHaveLength(1);
    expect((await storage.get(key))!.length).toBe(glb.length);
  });

  it('storage failures are reported but never break conversion', async () => {
    const errors: unknown[] = [];
    const broken: CacheStorage = { get: () => Promise.reject(new Error('read')), put: () => Promise.reject(new Error('write')), delete: () => Promise.resolve() };
    const cache = new GlbCache({ storage: broken, converter: fakeConverter().conv, onError: (e) => errors.push(e) });
    const r = await cache.getOrConvert(src(1), 'step');
    expect(r.hit).toBe(false);
    expect(errors).toHaveLength(2);
  });

  it('a cache hit on a 100 MB source is fast (hashing included)', async () => {
    const big = new Uint8Array(100 * 1024 * 1024);
    for (let i = 0; i < big.length; i += 4096) big[i] = i & 255;
    const { conv, calls } = fakeConverter();
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    await cache.getOrConvert(big, 'step');
    const t0 = performance.now();
    const r = await cache.getOrConvert(big, 'step');
    const ms = performance.now() - t0;
    expect(r.hit).toBe(true);
    expect(calls).toHaveLength(1);
    expect(ms).toBeLessThan(1000);
  }, 30_000);
});

describe('MemoryCacheStorage', () => {
  it('evicts least-recently-used entries above maxBytes', async () => {
    const s = new MemoryCacheStorage(10);
    await s.put('a', new Uint8Array(4));
    await s.put('b', new Uint8Array(4));
    await s.get('a');
    await s.put('c', new Uint8Array(4));
    expect(s.keys()).toEqual(['a', 'c']);
    expect(s.totalBytes).toBe(8);
    await s.put('huge', new Uint8Array(100));
    expect(s.keys()).toEqual(['a', 'c']);
    await s.delete('a');
    expect(s.size).toBe(1);
  });
});
