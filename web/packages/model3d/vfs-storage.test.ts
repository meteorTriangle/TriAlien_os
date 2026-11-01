import { describe, expect, it } from 'vitest';
import { GlbCache } from './cache';
import type { Converter } from './converter';
import { writeGlb } from './glb';
import { createVfsCacheStorage, type VfsLike } from './vfs-storage';

function fakeFs() {
  const files = new Map<string, ArrayBuffer>();
  const dirs: string[] = [];
  const fs: VfsLike = {
    read: async (p) => {
      const f = files.get(p);
      if (!f) throw new Error('ENOENT');
      return f;
    },
    write: async (p, data) => void files.set(p, data),
    delete: async (p) => {
      if (!files.delete(p)) throw new Error('ENOENT');
    },
    mkdir: async (p) => {
      if (dirs.includes(p)) throw new Error('exists');
      dirs.push(p);
    },
  };
  return { fs, files, dirs };
}

describe('createVfsCacheStorage', () => {
  it('stores under the directory, creates it once, copies the data and treats errors as misses', async () => {
    const { fs, files, dirs } = fakeFs();
    const s = createVfsCacheStorage(fs, '/vol/.webos-cache/models/');
    expect(await s.get('k.glb')).toBeUndefined();
    const data = Uint8Array.of(1, 2, 3, 4);
    await s.put('k.glb', data);
    await s.put('j.glb', data);
    expect(dirs).toEqual(['/vol', '/vol/.webos-cache', '/vol/.webos-cache/models']);
    expect([...files.keys()]).toEqual(['/vol/.webos-cache/models/k.glb', '/vol/.webos-cache/models/j.glb']);
    expect(files.get('/vol/.webos-cache/models/k.glb')).not.toBe(data.buffer);
    expect(Array.from((await s.get('k.glb'))!)).toEqual([1, 2, 3, 4]);
    await s.delete('k.glb');
    await s.delete('k.glb');
    expect(await s.get('k.glb')).toBeUndefined();
  });

  it('works as the storage of a GlbCache', async () => {
    const { fs } = fakeFs();
    const glb = writeGlb({ meshes: [], root: { name: 'r' } });
    let calls = 0;
    const conv: Converter = {
      convert: async () => (calls++, { glb: glb.slice(), kind: 'wrl', stats: { meshes: 0, vertices: 0, triangles: 0, nodes: 1, materials: 0 }, timings: { loadMs: 0, parseMs: 0, buildMs: 0, encodeMs: 0, totalMs: 0 }, warnings: [] }),
    };
    const cache = new GlbCache({ storage: createVfsCacheStorage(fs, '/v/.webos-cache'), converter: conv });
    const src = new TextEncoder().encode('x');
    expect((await cache.getOrConvert(src, 'wrl')).hit).toBe(false);
    expect((await cache.getOrConvert(src, 'wrl')).hit).toBe(true);
    expect(calls).toBe(1);
  });
});
