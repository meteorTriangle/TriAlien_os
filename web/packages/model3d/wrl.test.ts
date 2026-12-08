import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { validateGlb, writeGlb } from './glb';
import { transformPoint } from './math';
import type { SceneNode } from './mesh';
import { env } from './testing';
import { WrlError, parseWrl, triangulate } from './wrl';

const fixture = readFileSync(new URL('./fixtures/tiny.wrl', import.meta.url), 'utf8');
const HEAD = '#VRML V2.0 utf8\n';
const tri = (extra = '') => `${HEAD}Shape { ${extra} geometry IndexedFaceSet { coordIndex [0,1,2,-1] coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } } }`;

describe('parseWrl', () => {
  it('parses the fixture: shapes, DEF/USE materials, units, transform', () => {
    const { model, warnings } = parseWrl(fixture);
    expect(warnings).toEqual([]);
    expect(model.meshes.map((m) => m.name)).toEqual(['body', 'PIN_0']);
    expect(model.meshes[0]!.material.name).toBe('BODY');
    expect(model.meshes[1]!.material.name).toBe('PIN');
    const body = model.meshes[0]!;
    // 1 單位 = 2.54 mm；四邊形 ×6 面 → 12 三角形
    expect(Math.max(...body.positions)).toBeCloseTo(2.54, 5);
    expect(body.indices.length / 3).toBe(12);
    // diffuse 0.1 的 sRGB → 線性約 0.0100
    expect(body.material.baseColor[0]).toBeCloseTo(0.01, 3);
    expect(body.material.baseColor[3]).toBe(1);
    const group = model.root.children!;
    const transform = group.find((n) => n.matrix);
    expect(transform!.matrix![14]).toBeCloseTo(0.1 * 2.54, 6);
    expect(transform!.children![0]!.name).toBe('body');
  });

  it('produces unit normals where smoothed, none where flat, and a valid GLB', () => {
    const { model } = parseWrl(fixture);
    let smooth = 0;
    for (const m of model.meshes) {
      if (!m.normals) continue;
      smooth++;
      expect(m.normals.length).toBe(m.positions.length);
      for (let i = 0; i < m.normals.length; i += 3) expect(Math.hypot(m.normals[i]!, m.normals[i + 1]!, m.normals[i + 2]!)).toBeCloseTo(1, 4);
    }
    expect(smooth).toBeGreaterThan(0);
    expect(validateGlb(writeGlb(model))).toEqual([]);
    // 平面著色（沒有 creaseAngle）：沒有法線的 GLB 也合法
    expect(parseWrl(tri()).model.meshes[0]!.normals).toBeUndefined();
    expect(validateGlb(writeGlb(parseWrl(tri()).model))).toEqual([]);
  });

  it('creaseAngle smooths shared vertices below the angle only', () => {
    const cube = (crease: number) =>
      parseWrl(`${HEAD}Shape { geometry IndexedFaceSet { creaseAngle ${crease} coordIndex [0,1,2,3,-1, 4,7,6,5,-1, 0,4,5,1,-1, 1,5,6,2,-1, 2,6,7,3,-1, 3,7,4,0,-1]
      coord Coordinate { point [0 0 0, 1 0 0, 1 1 0, 0 1 0, 0 0 1, 1 0 1, 1 1 1, 0 1 1] } } }`).model.meshes[0]!;
    // creaseAngle 0：平面著色，頂點共用、不寫法線（glTF 沒有 NORMAL 時用平面法線）
    expect(cube(0).positions.length / 3).toBe(8);
    expect(cube(0).normals).toBeUndefined();
    expect(cube(0).indices.length / 3).toBe(12);
    expect(cube(2).positions.length / 3).toBe(8); // 90° < 2 rad：全部平滑，共用頂點
    expect(cube(1).positions.length / 3).toBe(24); // 90° > 1 rad：保持銳邊
  });

  it('ccw FALSE flips the winding', () => {
    const a = parseWrl(tri()).model.meshes[0]!;
    const b = parseWrl(tri().replace('geometry IndexedFaceSet {', 'geometry IndexedFaceSet { ccw FALSE')).model.meshes[0]!;
    expect(Array.from(a.indices)).toEqual([0, 1, 2]);
    expect(Array.from(b.indices)).toEqual([0, 2, 1]);
    // 有法線時（creaseAngle > 0）法線也跟著反向
    const sa = parseWrl(tri().replace('geometry IndexedFaceSet {', 'geometry IndexedFaceSet { creaseAngle 0.5')).model.meshes[0]!;
    const sb = parseWrl(tri().replace('geometry IndexedFaceSet {', 'geometry IndexedFaceSet { creaseAngle 0.5 ccw FALSE')).model.meshes[0]!;
    expect(sa.normals![2]).toBeCloseTo(1);
    expect(sb.normals![2]).toBeCloseTo(-1);
  });

  it('uses explicit normals when given', () => {
    const m = parseWrl(`${HEAD}Shape { geometry IndexedFaceSet { coordIndex [0,1,2,-1] coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } normal Normal { vector [0 0 2, 0 0 2, 0 0 2] } } }`).model.meshes[0]!;
    expect(Array.from(m.normals!.slice(0, 3))).toEqual([0, 0, 1]);
  });

  it('applies Transform: translation, rotation, scale, center', () => {
    const { model } = parseWrl(`${HEAD}Transform { translation 1 0 0 rotation 0 0 1 1.5707963267948966 scale 2 2 2 children [ Shape { geometry IndexedFaceSet { coordIndex [0,1,2,-1] coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } } } ] }`, { unitScale: 1 });
    const m = model.root.children![0]!.matrix!;
    const p = transformPoint(m, [1, 0, 0]);
    expect(p[0]).toBeCloseTo(1);
    expect(p[1]).toBeCloseTo(2);
    const c = parseWrl(`${HEAD}Transform { center 1 0 0 rotation 0 0 1 3.141592653589793 children [ Shape { geometry IndexedFaceSet { coordIndex [0,1,2,-1] coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } } } ] }`, { unitScale: 1 });
    expect(transformPoint(c.model.root.children![0]!.matrix!, [0, 0, 0])[0]).toBeCloseTo(2);
  });

  it('transparency becomes alpha; default material when none', () => {
    const t = parseWrl(tri('appearance Appearance { material Material { diffuseColor 1 0 0 transparency 0.25 } }')).model.meshes[0]!;
    expect(t.material.baseColor[3]).toBeCloseTo(0.75);
    expect(t.material.baseColor.slice(0, 3)).toEqual([1, 0, 0]);
    expect(parseWrl(tri()).model.meshes[0]!.material.name).toBe('default');
  });

  it('skips invalid faces and unsupported nodes instead of failing', () => {
    const r = parseWrl(`${HEAD}Group { children [ Inline { url "x.wrl" } Shape { geometry Sphere { radius 1 } } Shape { geometry IndexedFaceSet { coordIndex [0,1,99,-1, 0,1,2,-1, 5,-1] coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } } } ] }`);
    expect(r.model.meshes).toHaveLength(1);
    expect(r.model.meshes[0]!.indices.length).toBe(3);
    expect(r.warnings.join()).toMatch(/Inline/);
  });

  it('ignores PROTO, ROUTE, Script, comments and commas', () => {
    const r = parseWrl(`${HEAD}# c\nPROTO Foo [ field SFFloat x 1 ] { Shape { } }\nDEF T TimeSensor { cycleInterval 1 }\nROUTE T.fraction_changed TO X.set_fraction\n${tri().slice(HEAD.length)}`);
    expect(r.model.meshes).toHaveLength(1);
  });

  it('Switch only shows the chosen child', () => {
    const r = parseWrl(`${HEAD}Switch { whichChoice 1 choice [ ${tri().slice(HEAD.length)} , ${tri().slice(HEAD.length)} ] }`);
    expect(r.model.root.children).toHaveLength(1);
  });

  it('accepts a UTF-8 BOM and Uint8Array input', () => {
    expect(parseWrl(new TextEncoder().encode(`\uFEFF${tri()}`)).model.meshes).toHaveLength(1);
  });

  it('rejects non-VRML2 input and bad options', () => {
    expect(() => parseWrl('#VRML V1.0 ascii\nSeparator {}')).toThrow(WrlError);
    expect(() => parseWrl('hello')).toThrow(WrlError);
    expect(() => parseWrl(fixture, { unitScale: 0 })).toThrow(WrlError);
  });
});

describe('triangulate', () => {
  const area = (P: number[], f: number[], tris: number[]) => {
    let a = 0;
    for (let k = 0; k < tris.length; k += 3) {
      const [i, j, l] = [f[tris[k]!]! * 3, f[tris[k + 1]!]! * 3, f[tris[k + 2]!]! * 3];
      a += Math.abs((P[j]! - P[i]!) * (P[l + 1]! - P[i + 1]!) - (P[l]! - P[i]!) * (P[j + 1]! - P[i + 1]!)) / 2;
    }
    return a;
  };
  it('handles a concave L-shaped polygon with the right area', () => {
    const pts = [0, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0, 1, 2, 0, 0, 2, 0];
    const f = [0, 1, 2, 3, 4, 5];
    const t = triangulate(pts, f, [0, 0, 1]);
    expect(t.length).toBe(12);
    expect(area(pts, f, t)).toBeCloseTo(3);
  });
  it('handles clockwise-in-projection polygons (normal pointing -z)', () => {
    const pts = [0, 0, 0, 0, 2, 0, 1, 2, 0, 1, 1, 0, 2, 1, 0, 2, 0, 0];
    const f = [0, 1, 2, 3, 4, 5];
    expect(area(pts, f, triangulate(pts, f, [0, 0, -1]))).toBeCloseTo(3);
  });
  it('falls back to a fan for degenerate polygons and never loops forever', () => {
    const pts = new Array(12 * 3).fill(0);
    const f = Array.from({ length: 12 }, (_, i) => i);
    expect(triangulate(pts, f, [0, 0, 1])).toHaveLength(30);
  });
});

describe('robustness against untrusted input', () => {
  it('enforces size, depth, node and triangle limits', () => {
    expect(() => parseWrl(fixture, { limits: { maxBytes: 10 } })).toThrow(/larger/);
    const deep = HEAD + 'Group { children [ '.repeat(500) + ' ] }'.repeat(500);
    expect(() => parseWrl(deep)).toThrow(WrlError);
    const many = HEAD + 'Group {}\n'.repeat(1000);
    expect(() => parseWrl(many, { limits: { maxNodes: 100 } })).toThrow(/too many nodes/);
    const pts = Array.from({ length: 30 }, (_, i) => `${i} 0 0, ${i} 1 0, ${i + 1} 0 0`).join(',');
    const idx = Array.from({ length: 30 }, (_, i) => `${i * 3},${i * 3 + 1},${i * 3 + 2},-1`).join(',');
    expect(() => parseWrl(`${HEAD}Shape { geometry IndexedFaceSet { coordIndex [${idx}] coord Coordinate { point [${pts}] } } }`, { limits: { maxTriangles: 10 } })).toThrow(/too many triangles/);
  });

  it('a DEF/USE expansion bomb is cut off quickly', () => {
    let s = `${HEAD}DEF G0 Group { children [ ${tri().slice(HEAD.length)} ] }\n`;
    for (let i = 1; i <= 40; i++) s += `DEF G${i} Group { children [ USE G${i - 1}, USE G${i - 1} ] }\n`;
    const t0 = performance.now();
    expect(() => parseWrl(s)).toThrow(WrlError);
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  it('fuzz: mutated inputs either parse or throw WrlError, without hanging', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const chars = '{}[]",#-.0123456789 \nDEFUSEShapeGroup';
    const t0 = performance.now();
    for (let n = 0; n < 600; n++) {
      let s = fixture;
      const edits = 1 + Math.floor(rnd() * 8);
      for (let e = 0; e < edits; e++) {
        const at = Math.floor(rnd() * s.length);
        const kind = Math.floor(rnd() * 4);
        if (kind === 0) s = s.slice(0, at) + s.slice(at + 1 + Math.floor(rnd() * 20));
        else if (kind === 1) s = s.slice(0, at) + chars[Math.floor(rnd() * chars.length)] + s.slice(at);
        else if (kind === 2) s = s.slice(0, at);
        else s = s.slice(0, at) + s.slice(Math.floor(rnd() * s.length));
      }
      try {
        const r = parseWrl(s);
        expect(validateGlb(writeGlb(r.model))).toEqual([]);
      } catch (e) {
        expect(e).toBeInstanceOf(WrlError);
      }
    }
    expect(performance.now() - t0).toBeLessThan(20_000);
  });

  it('fuzz: random bytes and pathological tokens', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const cases = [
      '', '#VRML V2.0', `${HEAD}Shape`, `${HEAD}Shape {`, `${HEAD}Shape { geometry`, `${HEAD}[`, `${HEAD}]`, `${HEAD}}`, `${HEAD}"abc`,
      `${HEAD}Shape { geometry IndexedFaceSet { coordIndex [1e999] } }`, `${HEAD}Shape { geometry IndexedFaceSet { coord Coordinate { point [0 0 NaN] } } }`,
      `${HEAD}DEF`, `${HEAD}USE`, `${HEAD}DEF A`, `${HEAD}ROUTE a`, `${HEAD}PROTO X [ {`, `${HEAD}${'['.repeat(100_000)}`, `${HEAD}${'{'.repeat(100_000)}`,
      `${HEAD}Shape { geometry IndexedFaceSet { coordIndex [${'0,'.repeat(100_000)}] coord Coordinate { point [0 0 0] } } }`,
    ];
    for (let i = 0; i < 200; i++) cases.push(HEAD + Array.from({ length: 1 + Math.floor(rnd() * 60) }, () => String.fromCharCode(Math.floor(rnd() * 128))).join(''));
    for (const c of cases) {
      try {
        parseWrl(c);
      } catch (e) {
        expect(e).toBeInstanceOf(WrlError);
      }
    }
  });
});

const corpus = env('WEBOS_3D_CORPUS') ?? `${homedir()}/kicad-corpus/3d`;
describe.skipIf(!existsSync(corpus))('real KiCad .wrl files (local corpus, optional)', () => {
  const files = existsSync(corpus) ? readdirSync(corpus).filter((f) => f.endsWith('.wrl')) : [];
  it.each(files)('%s parses to a valid GLB', (f) => {
    const r = parseWrl(new Uint8Array(readFileSync(`${corpus}/${f}`)));
    expect(r.model.meshes.length).toBeGreaterThan(0);
    const count = (n: SceneNode): number => (n.meshes?.length ?? 0) + (n.children ?? []).reduce((a, c) => a + count(c), 0);
    expect(count(r.model.root)).toBeGreaterThan(0);
    expect(validateGlb(writeGlb(r.model))).toEqual([]);
  });
});
