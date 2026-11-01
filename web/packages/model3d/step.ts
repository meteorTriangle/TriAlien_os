// occt-import-js（OpenCascade WASM）的結果 → Model3D。STEP 為 mm，不做單位或軸向轉換。
import { DEFAULT_MATERIAL, type Material3D, type MeshPart, type Model3D, type SceneNode } from './mesh';

export interface OcctMesh {
  name?: string;
  color?: number[] | null;
  attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } };
  index: { array: ArrayLike<number> };
  brep_faces?: Array<{ first: number; last: number; color?: number[] | null }>;
}
export interface OcctNode {
  name?: string;
  meshes?: number[];
  children?: OcctNode[];
}
export interface OcctResult {
  success: boolean;
  root?: OcctNode;
  meshes?: OcctMesh[];
}
export interface OcctParams {
  linearUnit?: string;
  linearDeflectionType?: 'bounding_box_ratio' | 'absolute_value';
  linearDeflection?: number;
  angularDeflection?: number;
}
export interface OcctModule {
  ReadStepFile(content: Uint8Array, params: OcctParams | null): OcctResult;
}
export type OcctLoader = () => Promise<OcctModule>;

/** 三角化品質：draft 較粗（快、檔小）、normal 為 occt-import-js 預設、fine 較細。 */
export type StepQuality = 'draft' | 'normal' | 'fine';

export interface StepOptions {
  quality?: StepQuality;
}

export const STEP_QUALITY_PARAMS: Record<StepQuality, OcctParams | null> = {
  draft: { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.005, angularDeflection: 0.9 },
  normal: null,
  fine: { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0002, angularDeflection: 0.3 },
};

/** 一個轉換器版本字串：occt-import-js 版本或我們的後處理改變時要遞增，快取鍵會包含它。 */
export const STEP_CONVERTER_VERSION = 'step-1/occt-import-js@0.0.23';

const MAX_PARTS = 200_000;

export class StepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StepError';
  }
}

const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const hex = (c: number) => Math.round(Math.min(1, Math.max(0, toSrgb(c))) * 255).toString(16).padStart(2, '0');

function materialFor(color: number[] | null | undefined, cache: Map<string, Material3D>): Material3D {
  if (!color || color.length < 3 || color.slice(0, 3).some((v) => !Number.isFinite(v))) return DEFAULT_MATERIAL;
  const key = `${color[0]},${color[1]},${color[2]}`;
  let m = cache.get(key);
  if (!m) {
    // occt-import-js 回傳線性 RGB，可直接當 glTF baseColorFactor。
    m = { name: `#${hex(color[0]!)}${hex(color[1]!)}${hex(color[2]!)}`, baseColor: [color[0]!, color[1]!, color[2]!, 1], metallic: 0, roughness: 0.6 };
    cache.set(key, m);
  }
  return m;
}

/** 依面的顏色把一個 occt mesh 拆成多個 MeshPart（同色的面合併）。 */
export function splitOcctMesh(m: OcctMesh, fallbackName: string, materials: Map<string, Material3D>, signal?: AbortSignal): MeshPart[] {
  const pos = m.attributes.position.array;
  const nor = m.attributes.normal?.array;
  const idx = m.index.array;
  const vcount = Math.floor(pos.length / 3);
  const tcount = Math.floor(idx.length / 3);
  if (vcount === 0 || tcount === 0) return [];
  const name = m.name || fallbackName;

  const groupOf = new Int32Array(tcount).fill(-1);
  const mats: Material3D[] = [];
  const matIndex = new Map<Material3D, number>();
  const groupFor = (c: number[] | null | undefined): number => {
    const mat = materialFor(c ?? m.color, materials);
    let g = matIndex.get(mat);
    if (g === undefined) {
      g = mats.push(mat) - 1;
      matIndex.set(mat, g);
    }
    return g;
  };
  for (const f of m.brep_faces ?? []) {
    const g = groupFor(f.color);
    const last = Math.min(f.last, tcount - 1);
    for (let t = Math.max(0, f.first); t <= last; t++) groupOf[t] = g;
  }
  let uncovered = false;
  for (let t = 0; t < tcount; t++) {
    if (groupOf[t] === -1) {
      uncovered = true;
      break;
    }
  }
  if (uncovered) {
    const g = groupFor(null);
    for (let t = 0; t < tcount; t++) if (groupOf[t] === -1) groupOf[t] = g;
  }

  const parts: MeshPart[] = [];
  const remap = new Int32Array(vcount).fill(-1);
  const starts = new Int32Array(mats.length + 1);
  for (let t = 0; t < tcount; t++) starts[groupOf[t]! + 1]!++;
  for (let g = 0; g < mats.length; g++) starts[g + 1]! += starts[g]!;
  const order = new Int32Array(tcount);
  const fillAt = starts.slice(0, mats.length);
  for (let t = 0; t < tcount; t++) order[fillAt[groupOf[t]!]!++] = t;

  for (let g = 0; g < mats.length; g++) {
    signal?.throwIfAborted();
    const from = starts[g]!;
    const count = starts[g + 1]! - from;
    if (count === 0) continue;
    const touched: number[] = [];
    const outIdx = new Uint32Array(count * 3);
    for (let o = 0; o < count; o++) {
      const t = order[from + o]!;
      for (let k = 0; k < 3; k++) {
        const v = idx[t * 3 + k]!;
        if (!(v >= 0 && v < vcount)) throw new StepError(`mesh ${name}: index ${v} out of range`);
        if (remap[v] === -1) {
          remap[v] = touched.length;
          touched.push(v);
        }
        outIdx[o * 3 + k] = remap[v]!;
      }
    }
    const p = new Float32Array(touched.length * 3);
    const n = nor && nor.length >= pos.length ? new Float32Array(touched.length * 3) : undefined;
    touched.forEach((v, i) => {
      p[i * 3] = pos[v * 3]!;
      p[i * 3 + 1] = pos[v * 3 + 1]!;
      p[i * 3 + 2] = pos[v * 3 + 2]!;
      if (n && nor) {
        n[i * 3] = nor[v * 3]!;
        n[i * 3 + 1] = nor[v * 3 + 1]!;
        n[i * 3 + 2] = nor[v * 3 + 2]!;
      }
      remap[v] = -1;
    });
    parts.push({ name: mats.length === 1 ? name : `${name}_${g}`, positions: p, normals: n, indices: outIdx, material: mats[g]! });
  }
  return parts;
}

export const STEP_MEMORY_HINT =
  'OpenCascade produced no geometry. For large or complex files this usually means the WASM memory limit (2 GiB) was exhausted; try a smaller or simplified STEP (split the assembly).';

export function occtToModel(res: OcctResult, signal?: AbortSignal, warnings?: string[]): Model3D {
  if (!res.success || !res.root || !res.meshes) throw new StepError('STEP import failed (invalid or unsupported file)');
  const meshes: MeshPart[] = [];
  const partsOf: number[][] = [];
  const materials = new Map<string, Material3D>();
  res.meshes.forEach((m, i) => {
    signal?.throwIfAborted();
    const parts = splitOcctMesh(m, `mesh${i}`, materials, signal);
    if (meshes.length + parts.length > MAX_PARTS) throw new StepError('too many mesh parts');
    partsOf.push(parts.map((p) => meshes.push(p) - 1));
  });
  // occt-import-js 的 WASM 記憶體上限是 2 GiB；耗盡時 OpenCascade 不會報錯，而是回傳沒有三角形的 mesh。
  if (res.meshes.length > 0 && meshes.length === 0) throw new StepError(STEP_MEMORY_HINT);
  const empty = res.meshes.filter((m) => m.index.array.length === 0).length;
  if (empty > 0) warnings?.push(`${empty} of ${res.meshes.length} STEP shapes produced no triangles (unsupported geometry or out of memory)`);
  const convert = (n: OcctNode, depth: number): SceneNode => {
    if (depth > 512) throw new StepError('assembly hierarchy too deep');
    const out: SceneNode = { name: n.name || 'node' };
    const ms = (n.meshes ?? []).flatMap((i) => partsOf[i] ?? []);
    if (ms.length) out.meshes = ms;
    if (n.children?.length) out.children = n.children.map((c) => convert(c, depth + 1));
    return out;
  };
  const root = convert(res.root, 0);
  // 沒有被節點引用的 mesh 也要保留（理論上不會發生）。
  const used = new Set<number>();
  const mark = (n: SceneNode) => {
    n.meshes?.forEach((i) => used.add(i));
    n.children?.forEach(mark);
  };
  mark(root);
  const orphans = meshes.map((_, i) => i).filter((i) => !used.has(i));
  if (orphans.length) root.meshes = [...(root.meshes ?? []), ...orphans];
  return { name: 'step', meshes, root };
}

/** 讀 STEP（同步、不可中斷；在 Worker 內執行，取消靠終止 Worker）。 */
export async function convertStepToModel(bytes: Uint8Array, loader: OcctLoader, opts: StepOptions = {}, signal?: AbortSignal, warnings?: string[]): Promise<Model3D> {
  signal?.throwIfAborted();
  const occt = await loader();
  signal?.throwIfAborted();
  const res = occt.ReadStepFile(bytes, STEP_QUALITY_PARAMS[opts.quality ?? 'normal']);
  signal?.throwIfAborted();
  return occtToModel(res, signal, warnings);
}
