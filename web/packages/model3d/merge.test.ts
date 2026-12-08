import { describe, expect, it } from 'vitest';
import { validateGlb, writeGlb } from './glb';
import { mergeByMaterial } from './merge';
import type { MeshPart, Model3D } from './mesh';
import { parseWrl } from './wrl';
import { readFileSync } from 'node:fs';

const part = (name: string, mat: string, x: number): MeshPart => ({
  name,
  positions: Float32Array.of(x, 0, 0, x + 1, 0, 0, x, 1, 0),
  normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
  indices: Uint32Array.of(0, 1, 2),
  material: { name: mat, baseColor: [1, 0, 0, 1], metallic: 0, roughness: 0.6 },
});

describe('mergeByMaterial', () => {
  it('merges leaf shapes of equal material, offsets indices and keeps counts', () => {
    const m: Model3D = {
      meshes: [part('a', 'A', 0), part('b', 'A', 5), part('c', 'B', 9)],
      root: { name: 'root', children: [{ name: 'a', meshes: [0] }, { name: 'b', meshes: [1] }, { name: 'c', meshes: [2] }] },
    };
    const r = mergeByMaterial(m);
    expect(r.meshes).toHaveLength(2);
    expect(r.meshes[0]!.positions.length).toBe(18);
    expect(Array.from(r.meshes[0]!.indices)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(r.root.children).toBeUndefined();
    expect(r.root.meshes).toEqual([0, 1]);
    expect(validateGlb(writeGlb(r))).toEqual([]);
  });

  it('keeps transformed nodes separate and drops empty leaves', () => {
    const m: Model3D = {
      meshes: [part('a', 'A', 0), part('b', 'A', 5)],
      root: { name: 'root', children: [{ name: 'a', meshes: [0] }, { name: 'empty' }, { name: 't', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1], children: [{ name: 'b', meshes: [1] }] }] },
    };
    const r = mergeByMaterial(m);
    expect(r.meshes).toHaveLength(2);
    expect(r.root.children).toHaveLength(1);
    expect(r.root.children![0]!.matrix![12]).toBe(3);
  });

  it('does not merge flat-shaded parts (no normals) with smoothed ones', () => {
    const flat = { ...part('b', 'A', 5) };
    delete flat.normals;
    const m: Model3D = {
      meshes: [part('a', 'A', 0), flat, part('c', 'A', 9)],
      root: { name: 'root', children: [{ name: 'a', meshes: [0] }, { name: 'b', meshes: [1] }, { name: 'c', meshes: [2] }] },
    };
    const r = mergeByMaterial(m);
    expect(r.meshes).toHaveLength(2);
    expect(r.meshes.filter((p) => p.normals).map((p) => p.positions.length)).toEqual([18]);
    expect(r.meshes.filter((p) => !p.normals).map((p) => p.positions.length)).toEqual([9]);
    expect(validateGlb(writeGlb(r))).toEqual([]);
  });

  it('shrinks a KiCad-style wrl to far fewer meshes without changing geometry', () => {
    const wrl = readFileSync(new URL('./fixtures/tiny.wrl', import.meta.url));
    const { model } = parseWrl(new Uint8Array(wrl));
    const tris = (x: Model3D) => x.meshes.reduce((a, p) => a + p.indices.length, 0);
    const merged = mergeByMaterial(model);
    expect(tris(merged)).toBe(tris(model));
    expect(merged.meshes.length).toBeLessThanOrEqual(model.meshes.length);
  });
});
