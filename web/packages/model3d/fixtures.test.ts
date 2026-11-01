import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateGlb, writeGlb } from './glb';
import { boxSolid, writeStep } from './stepgen';
import { env } from './testing';

const dir = new URL('./fixtures/', import.meta.url);
const update = env('UPDATE_FIXTURES') === '1';

const boxStep = () => writeStep([boxSolid('body', 0, 0, 0, 4, 2, 1, [0.1, 0.1, 0.1]), boxSolid('pin', 4, 0.5, 0, 1, 1, 0.3, [0.8, 0.7, 0.3])], 'box');
const triGlb = () =>
  writeGlb({
    name: 'tri',
    meshes: [{ name: 'tri', positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1), indices: Uint32Array.of(0, 1, 2), material: { name: 'red', baseColor: [1, 0, 0, 1], metallic: 0, roughness: 0.6 } }],
    root: { name: 'root', meshes: [0] },
  });

describe('committed fixtures', () => {
  // UPDATE_FIXTURES=1 npx vitest run packages/model3d/fixtures.test.ts 會重新產生。
  if (update) {
    writeFileSync(new URL('box.step', dir), boxStep());
    writeFileSync(new URL('tiny.glb', dir), triGlb());
  }

  it('box.step matches the generator and is small', () => {
    const txt = readFileSync(new URL('box.step', dir), 'utf8');
    expect(txt).toBe(boxStep());
    expect(txt.length).toBeLessThan(20_000);
  });

  it('tiny.glb matches the writer and is valid', () => {
    const bytes = new Uint8Array(readFileSync(new URL('tiny.glb', dir)));
    expect(Array.from(bytes)).toEqual(Array.from(triGlb()));
    expect(validateGlb(bytes)).toEqual([]);
    expect(bytes.length).toBeLessThan(2000);
  });
});
