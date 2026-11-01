import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { convertToGlb } from './convert-core';
import { parseGlbContainer, validateGlb } from './glb';
import { boundsOfPositions } from './math';
import type { Model3D } from './mesh';
import { StepError, convertStepToModel, occtToModel, type OcctResult } from './step';
import { boxSolid, prismSolid, syntheticStep, writeStep } from './stepgen';
import { env, nodeOcctLoader } from './testing';

const enc = (s: string) => new TextEncoder().encode(s);
const boxStep = readFileSync(new URL('./fixtures/box.step', import.meta.url));

/** 以三角形有號體積計算封閉網格的體積。 */
function volume(model: Model3D): number {
  let v = 0;
  for (const m of model.meshes) {
    const p = m.positions;
    for (let t = 0; t < m.indices.length; t += 3) {
      const a = m.indices[t]! * 3, b = m.indices[t + 1]! * 3, c = m.indices[t + 2]! * 3;
      v += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6;
    }
  }
  return Math.abs(v);
}

describe('STEP → Model3D (real OpenCascade WASM)', () => {
  it('converts the box fixture: geometry, units (mm), colors and structure', async () => {
    const model = await convertStepToModel(new Uint8Array(boxStep), nodeOcctLoader);
    expect(model.meshes.length).toBe(2);
    const all = model.meshes.flatMap((m) => Array.from(m.positions));
    const b = boundsOfPositions(all)!;
    expect(b.min.map((v) => +v.toFixed(4))).toEqual([0, 0, 0]);
    expect(b.max.map((v) => +v.toFixed(4))).toEqual([5, 2, 1]);
    expect(volume(model)).toBeCloseTo(4 * 2 * 1 + 1 * 1 * 0.3, 4);
    // STEP 的 0.1 (sRGB) 經 occt 轉成線性 ≈ 0.0100，直接進 glTF
    const colors = model.meshes.map((m) => m.material.baseColor[0]);
    expect(colors.some((c) => Math.abs(c - 0.01) < 1e-3)).toBe(true);
    expect(model.meshes.every((m) => m.material.name!.startsWith('#'))).toBe(true);
    expect(model.root.children?.[0]?.name).toBe('box');
  });

  it('splits a mesh by face color and keeps a valid structure', () => {
    const res: OcctResult = {
      success: true,
      root: { name: 'root', meshes: [], children: [{ name: 'part', meshes: [0] }] },
      meshes: [
        {
          name: 'two-colors',
          attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0] } },
          index: { array: [0, 1, 2, 3, 4, 5] },
          brep_faces: [{ first: 0, last: 0, color: [1, 0, 0] }, { first: 1, last: 1, color: [0, 1, 0] }],
        },
      ],
    };
    const model = occtToModel(res);
    expect(model.meshes.map((m) => m.name)).toEqual(['two-colors_0', 'two-colors_1']);
    expect(model.meshes.map((m) => m.material.baseColor.slice(0, 3))).toEqual([[1, 0, 0], [0, 1, 0]]);
    expect(model.root.children![0]!.meshes).toEqual([0, 1]);
    expect(model.meshes[1]!.positions.length).toBe(9);
    expect(Array.from(model.meshes[1]!.indices)).toEqual([0, 1, 2]);
  });

  it('rejects bad results and out-of-range indices', () => {
    expect(() => occtToModel({ success: false })).toThrow(StepError);
    expect(() =>
      occtToModel({ success: true, root: { name: 'r', meshes: [0] }, meshes: [{ attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 7] } }] }),
    ).toThrow(/out of range/);
  });

  it('a result without any triangles is reported as a (probable) out-of-memory failure', () => {
    const res: OcctResult = { success: true, root: { name: 'r', meshes: [0] }, meshes: [{ attributes: { position: { array: [] } }, index: { array: [] } }] };
    expect(() => occtToModel(res)).toThrow(/2 GiB/);
    const warnings: string[] = [];
    const mixed: OcctResult = { success: true, root: { name: 'r', meshes: [0, 1] }, meshes: [res.meshes![0]!, { attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] } }] };
    expect(occtToModel(mixed, undefined, warnings).meshes).toHaveLength(1);
    expect(warnings[0]).toMatch(/1 of 2/);
  });

  it('garbage input fails with a clear error', async () => {
    await expect(convertStepToModel(enc('this is not a step file'), nodeOcctLoader)).rejects.toThrow(StepError);
  });

  it('honors an already-aborted signal', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(convertStepToModel(new Uint8Array(boxStep), nodeOcctLoader, {}, ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('STEP → GLB (≥3 different models, structurally validated)', () => {
  const models: Array<[string, Uint8Array, { meshes: number; triangles: number }]> = [
    ['box fixture (2 colors)', new Uint8Array(boxStep), { meshes: 2, triangles: 24 }],
    ['12-sided prisms (5 colors)', enc(writeStep([prismSolid('a', 0, 0, 0, 1, 2, 12, [1, 0, 0]), prismSolid('b', 4, 0, 0, 1, 1, 12, [0, 1, 0]), boxSolid('c', 8, 0, 0, 1, 1, 1, [0, 0, 1])], 'prisms')), { meshes: 3, triangles: 0 }],
    ['synthetic 60 prisms (~1.2 MB)', enc(syntheticStep(60, 16)), { meshes: 5, triangles: 0 }],
  ];
  it.each(models)('%s', async (_name, bytes, expected) => {
    const r = await convertToGlb(bytes, 'step', {}, { stepLoader: nodeOcctLoader });
    expect(validateGlb(r.glb)).toEqual([]);
    expect(r.stats.meshes).toBeGreaterThanOrEqual(expected.meshes);
    expect(r.stats.triangles).toBeGreaterThanOrEqual(expected.triangles);
    expect(r.timings.totalMs).toBeGreaterThan(0);
    const { json } = parseGlbContainer(r.glb);
    expect(json.meshes.length).toBe(r.stats.meshes);
    expect(json.asset.extras.webos.source).toBe('step');
  }, 60_000);

  it('reports progress stages in order', async () => {
    const stages: string[] = [];
    await convertToGlb(new Uint8Array(boxStep), 'step', {}, { stepLoader: nodeOcctLoader, progress: (p) => stages.push(p.stage) });
    expect(stages).toEqual(['loading', 'parsing', 'building', 'encoding', 'done']);
  });

  it('quality changes the triangle count', async () => {
    const bytes = enc(writeStep([prismSolid('a', 0, 0, 0, 1, 2, 12, [1, 0, 0])]));
    const a = await convertToGlb(bytes, 'step', { quality: 'draft' }, { stepLoader: nodeOcctLoader });
    const b = await convertToGlb(bytes, 'step', { quality: 'fine' }, { stepLoader: nodeOcctLoader });
    expect(validateGlb(a.glb)).toEqual([]);
    expect(validateGlb(b.glb)).toEqual([]);
    expect(b.stats.triangles).toBeGreaterThanOrEqual(a.stats.triangles);
  });
});

describe('WRL via convertToGlb', () => {
  it('converts and reports warnings', async () => {
    const wrl = readFileSync(new URL('./fixtures/tiny.wrl', import.meta.url));
    const r = await convertToGlb(new Uint8Array(wrl), 'wrl', {}, {});
    expect(validateGlb(r.glb)).toEqual([]);
    expect(r.stats.meshes).toBe(2);
  });
  it('fails for empty geometry and a missing STEP loader', async () => {
    await expect(convertToGlb(enc('#VRML V2.0 utf8\nGroup {}'), 'wrl', {}, {})).rejects.toThrow(/no mesh/);
    await expect(convertToGlb(enc('x'), 'step', {}, {})).rejects.toThrow(/loader/);
  });
});

const corpus = env('WEBOS_3D_CORPUS') ?? `${homedir()}/kicad-corpus/3d`;
describe.skipIf(!existsSync(corpus))('real KiCad .step files (local corpus, optional)', () => {
  const files = existsSync(corpus) ? readdirSync(corpus).filter((f) => f.endsWith('.step') && readFileSync(`${corpus}/${f}`).length < 3_000_000) : [];
  it.each(files)('%s', async (f) => {
    const r = await convertToGlb(new Uint8Array(readFileSync(`${corpus}/${f}`)), 'step', {}, { stepLoader: nodeOcctLoader });
    expect(validateGlb(r.glb)).toEqual([]);
    expect(r.stats.triangles).toBeGreaterThan(10);
  }, 60_000);
});
