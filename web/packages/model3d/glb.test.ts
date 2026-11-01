import { describe, expect, it } from 'vitest';
import { looksLikeGlb, parseGlbContainer, validateGlb, writeGlb } from './glb';
import type { MeshPart, Model3D } from './mesh';

const quad = (name: string, color: [number, number, number, number] = [1, 0, 0, 1]): MeshPart => ({
  name,
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
  normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
  indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
  material: { name: `m-${name}`, baseColor: color, metallic: 0, roughness: 0.5 },
});

const simple = (): Model3D => ({ name: 'm', meshes: [quad('a'), quad('b', [0, 1, 0, 0.5])], root: { name: 'root', children: [{ name: 'na', meshes: [0] }, { name: 'nb', meshes: [1], matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] }] } });

describe('writeGlb', () => {
  it('writes a valid, aligned GLB with names, materials and extras', () => {
    const bytes = writeGlb(simple(), { extras: { source: 'test' } });
    expect(bytes.length % 4).toBe(0);
    expect(validateGlb(bytes)).toEqual([]);
    const { json, bin } = parseGlbContainer(bytes);
    expect(bin.length % 4).toBe(0);
    expect(json.asset.version).toBe('2.0');
    expect(json.asset.extras.webos).toMatchObject({ units: 'mm', upAxis: 'Z', source: 'test' });
    expect(json.meshes.map((m: { name: string }) => m.name)).toEqual(['a', 'b']);
    expect(json.nodes.map((n: { name: string }) => n.name)).toEqual(['root', 'na', 'nb']);
    expect(json.nodes[2].matrix[12]).toBe(5);
    expect(json.materials).toHaveLength(2);
    expect(json.materials[1].alphaMode).toBe('BLEND');
    expect(json.materials[0].pbrMetallicRoughness.baseColorFactor).toEqual([1, 0, 0, 1]);
    expect(json.accessors[0]).toMatchObject({ componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] });
    expect(looksLikeGlb(bytes)).toBe(true);
  });

  it('uses 16-bit indices when possible and 32-bit otherwise, keeping 4-byte alignment for odd sizes', () => {
    const small = writeGlb({ meshes: [quad('a')], root: { name: 'r', meshes: [0] } });
    const idx = parseGlbContainer(small).json.accessors.at(-1);
    expect(idx.componentType).toBe(5123);
    expect(validateGlb(small)).toEqual([]);

    const n = 70_000;
    const positions = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) positions[i * 3] = i;
    const big: MeshPart = { name: 'big', positions, indices: Uint32Array.of(0, 1, n - 1), material: quad('x').material };
    const g = writeGlb({ meshes: [big], root: { name: 'r', meshes: [0] } });
    expect(parseGlbContainer(g).json.accessors.at(-1).componentType).toBe(5125);
    expect(validateGlb(g)).toEqual([]);
  });

  it('deduplicates identical materials', () => {
    const a = quad('a');
    const b = quad('b');
    b.material = { ...a.material };
    const { json } = parseGlbContainer(writeGlb({ meshes: [a, b], root: { name: 'r', meshes: [0, 1] } }));
    expect(json.materials).toHaveLength(1);
  });

  it('puts several meshes of one node into child nodes', () => {
    const bytes = writeGlb({ meshes: [quad('a'), quad('b')], root: { name: 'r', meshes: [0, 1] } });
    const { json } = parseGlbContainer(bytes);
    expect(json.nodes[0].mesh).toBe(0);
    expect(json.nodes[json.nodes[0].children[0]].mesh).toBe(1);
    expect(validateGlb(bytes)).toEqual([]);
  });

  it('writes a model without meshes', () => {
    const bytes = writeGlb({ meshes: [], root: { name: 'empty' } });
    expect(validateGlb(bytes)).toEqual([]);
  });

  it('rejects invalid input', () => {
    const bad = (m: MeshPart) => () => writeGlb({ meshes: [m], root: { name: 'r', meshes: [0] } });
    expect(bad({ ...quad('a'), indices: Uint32Array.of(0, 1, 9) })).toThrow(RangeError);
    expect(bad({ ...quad('a'), positions: Float32Array.of(0, 0, NaN, 1, 0, 0, 1, 1, 0, 0, 1, 0) })).toThrow(RangeError);
    expect(bad({ ...quad('a'), positions: Float32Array.of(0, 0) })).toThrow(RangeError);
    expect(bad({ ...quad('a'), normals: new Float32Array(3) })).toThrow(RangeError);
    expect(bad({ ...quad('a'), indices: Uint32Array.of(0, 1) })).toThrow(RangeError);
    expect(() => writeGlb({ meshes: [quad('a')], root: { name: 'r', meshes: [3] } })).toThrow(RangeError);
    expect(() => writeGlb({ meshes: [quad('a')], root: { name: 'r', matrix: [1, 2, 3] } })).toThrow(RangeError);
    let deep: Model3D['root'] = { name: 'leaf' };
    for (let i = 0; i < 400; i++) deep = { name: `n${i}`, children: [deep] };
    expect(() => writeGlb({ meshes: [], root: deep })).toThrow(/too deep/);
  });
});

describe('validateGlb', () => {
  const good = () => writeGlb(simple());
  const mutateJson = (fn: (j: any) => void): Uint8Array => {
    const bytes = good();
    const { json } = parseGlbContainer(bytes);
    fn(json);
    const text = new TextEncoder().encode(JSON.stringify(json));
    const jl = (text.length + 3) & ~3;
    const dv0 = new DataView(bytes.buffer);
    const oldJl = dv0.getUint32(12, true);
    const rest = bytes.subarray(20 + oldJl);
    const out = new Uint8Array(20 + jl + rest.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, out.length, true);
    dv.setUint32(12, jl, true);
    dv.setUint32(16, 0x4e4f534a, true);
    out.set(text, 20);
    out.fill(0x20, 20 + text.length, 20 + jl);
    out.set(rest, 20 + jl);
    return out;
  };

  it('accepts a good file', () => expect(validateGlb(good())).toEqual([]));

  it('detects container damage', () => {
    const g = good();
    expect(validateGlb(g.subarray(0, 10))[0]).toMatch(/short/);
    expect(validateGlb(g.subarray(0, g.length - 4))[0]).toMatch(/length/);
    const m = g.slice();
    m[0] = 0;
    expect(validateGlb(m)[0]).toMatch(/magic/);
    const v = g.slice();
    v[4] = 1;
    expect(validateGlb(v)[0]).toMatch(/version/);
  });

  it('detects semantic damage', () => {
    expect(validateGlb(mutateJson((j) => (j.accessors[0].count = 100000))).join()).toMatch(/exceeds/);
    expect(validateGlb(mutateJson((j) => (j.bufferViews[1].byteOffset = 3))).join()).toMatch(/aligned/);
    expect(validateGlb(mutateJson((j) => (j.accessors[0].max = [9, 9, 9]))).join()).toMatch(/min\/max/);
    expect(validateGlb(mutateJson((j) => (j.meshes[0].primitives[0].material = 7))).join()).toMatch(/material/);
    expect(validateGlb(mutateJson((j) => (j.nodes[1].children = [0]))).join()).toMatch(/cycle/);
    expect(validateGlb(mutateJson((j) => (j.nodes[1].mesh = 9))).join()).toMatch(/mesh 9/);
    expect(validateGlb(mutateJson((j) => (j.buffers[0].byteLength += 100))).join()).toMatch(/byteLength/);
  });

  it('detects out-of-range indices in the data', () => {
    const bytes = good();
    const { json } = parseGlbContainer(bytes);
    const idxView = json.bufferViews[json.accessors[json.meshes[0].primitives[0].indices].bufferView];
    const binStart = 20 + new DataView(bytes.buffer).getUint32(12, true) + 8;
    new DataView(bytes.buffer).setUint16(binStart + idxView.byteOffset, 999, true);
    expect(validateGlb(bytes).join()).toMatch(/index out of range/);
  });
});
