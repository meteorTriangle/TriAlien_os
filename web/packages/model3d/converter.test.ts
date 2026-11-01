import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createFakeWorkerFactory } from '../worker/testing';
import { withTransfer } from '../worker';
import { GlbCache, MemoryCacheStorage } from './cache';
import { convertToGlb, type ConvertProgress } from './convert-core';
import { ModelConverter } from './converter';
import { validateGlb } from './glb';
import { nodeOcctLoader } from './testing';

const boxStep = new Uint8Array(readFileSync(new URL('./fixtures/box.step', import.meta.url)));
const wrl = new Uint8Array(readFileSync(new URL('./fixtures/tiny.wrl', import.meta.url)));

const workerFactory = () =>
  createFakeWorkerFactory({
    handlers: {
      async convert(payload, ctx) {
        const r = await convertToGlb(payload.bytes, payload.kind, payload.options ?? {}, { stepLoader: nodeOcctLoader, signal: ctx.signal, progress: (p) => ctx.progress(p) });
        return withTransfer(r, [r.glb.buffer]);
      },
      slow(_payload, ctx) {
        return new Promise((_resolve, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
      },
    },
  });

describe('ModelConverter (pool, progress, cancel, cleanup)', () => {
  it('converts STEP and WRL through the pool, reports progress, copies the source by default', async () => {
    const factory = workerFactory();
    const conv = new ModelConverter({ factory });
    const progress: ConvertProgress[] = [];
    const r = await conv.convert(boxStep, 'step', { onProgress: (p) => progress.push(p) });
    expect(validateGlb(r.glb)).toEqual([]);
    expect(r.kind).toBe('step');
    expect(progress.map((p) => p.stage)).toContain('building');
    expect(boxStep.byteLength).toBeGreaterThan(0);
    const w = await conv.convert(wrl, 'wrl');
    expect(validateGlb(w.glb)).toEqual([]);
    expect(w.stats.meshes).toBe(2);
    conv.dispose();
    expect(factory.live()).toBe(0);
  });

  it('transferSource detaches the caller buffer', async () => {
    const conv = new ModelConverter({ factory: workerFactory() });
    const copy = wrl.slice();
    await conv.convert(copy, 'wrl', { transferSource: true });
    expect(copy.byteLength).toBe(0);
    conv.dispose();
  });

  it('propagates conversion errors', async () => {
    const conv = new ModelConverter({ factory: workerFactory() });
    await expect(conv.convert(new TextEncoder().encode('nope'), 'wrl')).rejects.toThrow(/VRML/);
    await expect(conv.convert(new TextEncoder().encode('nope'), 'step')).rejects.toThrow(/STEP/);
    // 失敗後 Worker 仍可使用
    await expect(conv.convert(wrl, 'wrl')).resolves.toBeDefined();
    conv.dispose();
  });

  it('is lazy: no worker until the first conversion; dispose terminates everything and rejects later calls', async () => {
    const factory = workerFactory();
    const conv = new ModelConverter({ factory });
    expect(factory.created).toHaveLength(0);
    expect(conv.stats.workers).toBe(0);
    await conv.convert(wrl, 'wrl');
    expect(factory.live()).toBe(1);
    conv.dispose();
    expect(factory.live()).toBe(0);
    expect(() => conv.convert(wrl, 'wrl')).toThrow(/disposed/);
  });

  it('cancels a queued and a running conversion; the stuck worker is replaced (no leak)', async () => {
    const factory = createFakeWorkerFactory({
      handlers: {
        convert: () => new Promise(() => {}), // 不理會 signal：模擬 STEP 同步讀取中，Worker 無法回應取消
      },
    });
    const conv = new ModelConverter({ factory, cancelTimeoutMs: 20 });
    const a = new AbortController();
    const b = new AbortController();
    const running = conv.convert(wrl, 'wrl', { signal: a.signal });
    const queued = conv.convert(wrl, 'wrl', { signal: b.signal });
    await new Promise((r) => setTimeout(r, 10));
    expect(conv.stats.queued).toBe(1);
    b.abort();
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    a.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((r) => setTimeout(r, 60));
    expect(factory.live()).toBe(0);
    expect(conv.stats).toMatchObject({ workers: 0, queued: 0, pending: 0 });
    conv.dispose();
  });

  it('GlbCache + ModelConverter: second request is a hit and does not touch the pool', async () => {
    const factory = workerFactory();
    const conv = new ModelConverter({ factory });
    const cache = new GlbCache({ storage: new MemoryCacheStorage(), converter: conv });
    const a = await cache.getOrConvert(boxStep, 'step');
    expect(a.hit).toBe(false);
    conv.dispose();
    const b = await cache.getOrConvert(boxStep, 'step');
    expect(b.hit).toBe(true);
    expect(Array.from(b.glb)).toEqual(Array.from(a.glb));
  });
});
