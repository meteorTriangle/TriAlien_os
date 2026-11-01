// 自行撰寫的 GLB（glTF 2.0 二進位）寫入器與結構驗證器；不依賴任何套件。
import { DEFAULT_MATERIAL, type Model3D, type SceneNode } from './mesh';

const MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;

const MAX_NODE_DEPTH = 256;
const MAX_GLB_BYTES = 0xffff_ffff;

export interface GlbWriteOptions {
  /** 寫入 asset.generator。 */
  generator?: string;
  /** 合併進 asset.extras.webos（例如來源種類、轉換器版本）。 */
  extras?: Record<string, unknown>;
}

const pad4 = (n: number) => (n + 3) & ~3;

/** 把 Model3D 寫成 GLB。輸入資料不合法（索引越界、非有限座標、長度不符）時丟出 RangeError。 */
export function writeGlb(model: Model3D, opts: GlbWriteOptions = {}): Uint8Array {
  const bufferViews: Array<{ buffer: 0; byteOffset: number; byteLength: number; target: number }> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const meshesJson: Array<Record<string, unknown>> = [];
  const materialsJson: Array<Record<string, unknown>> = [];
  const materialIndex = new Map<string, number>();
  const chunks: Array<{ offset: number; src: Uint8Array }> = [];
  let binLength = 0;

  const addView = (src: Uint8Array, target: number): number => {
    bufferViews.push({ buffer: 0, byteOffset: binLength, byteLength: src.byteLength, target });
    chunks.push({ offset: binLength, src });
    binLength += pad4(src.byteLength);
    return bufferViews.length - 1;
  };

  model.meshes.forEach((m, mi) => {
    const where = `mesh ${mi} (${m.name})`;
    const { positions: pos, indices } = m;
    if (pos.length === 0 || pos.length % 3 !== 0) throw new RangeError(`${where}: positions length must be a non-zero multiple of 3`);
    if (indices.length === 0 || indices.length % 3 !== 0) throw new RangeError(`${where}: indices length must be a non-zero multiple of 3`);
    const vcount = pos.length / 3;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = pos[i + k]!;
        if (!Number.isFinite(v)) throw new RangeError(`${where}: non-finite position`);
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
    }
    let imax = 0;
    for (let i = 0; i < indices.length; i++) if (indices[i]! > imax) imax = indices[i]!;
    if (imax >= vcount) throw new RangeError(`${where}: index ${imax} out of range (${vcount} vertices)`);
    if (m.normals && m.normals.length !== pos.length) throw new RangeError(`${where}: normals length mismatch`);

    const attributes: Record<string, number> = {};
    accessors.push({ bufferView: addView(bytesOf(pos), ARRAY_BUFFER), componentType: FLOAT, count: vcount, type: 'VEC3', min, max });
    attributes.POSITION = accessors.length - 1;
    if (m.normals) {
      accessors.push({ bufferView: addView(bytesOf(m.normals), ARRAY_BUFFER), componentType: FLOAT, count: vcount, type: 'VEC3' });
      attributes.NORMAL = accessors.length - 1;
    }
    const short = imax < 65536;
    accessors.push({ bufferView: addView(short ? bytesOf(Uint16Array.from(indices)) : bytesOf(indices), ELEMENT_ARRAY_BUFFER), componentType: short ? UNSIGNED_SHORT : UNSIGNED_INT, count: indices.length, type: 'SCALAR' });
    const indicesAcc = accessors.length - 1;

    const mat = m.material ?? DEFAULT_MATERIAL;
    const bc = mat.baseColor;
    if (bc.length !== 4 || bc.some((v) => !Number.isFinite(v))) throw new RangeError(`${where}: invalid baseColor`);
    const key = `${bc.join(',')}|${mat.metallic ?? 0}|${mat.roughness ?? 0.6}|${mat.name ?? ''}`;
    let mIdx = materialIndex.get(key);
    if (mIdx === undefined) {
      const mj: Record<string, unknown> = {
        pbrMetallicRoughness: { baseColorFactor: bc.map((v) => Math.min(1, Math.max(0, v))), metallicFactor: mat.metallic ?? 0, roughnessFactor: mat.roughness ?? 0.6 },
        doubleSided: true,
      };
      if (mat.name) mj.name = mat.name;
      if (bc[3] < 1) mj.alphaMode = 'BLEND';
      materialsJson.push(mj);
      mIdx = materialsJson.length - 1;
      materialIndex.set(key, mIdx);
    }
    meshesJson.push({ name: m.name, primitives: [{ attributes, indices: indicesAcc, material: mIdx, mode: 4 }] });
  });

  const nodes: Array<Record<string, unknown>> = [];
  const addNode = (n: SceneNode, depth: number): number => {
    if (depth > MAX_NODE_DEPTH) throw new RangeError('scene graph too deep');
    const j: Record<string, unknown> = { name: n.name };
    const id = nodes.push(j) - 1;
    if (n.matrix) {
      if (n.matrix.length !== 16 || n.matrix.some((v) => !Number.isFinite(v))) throw new RangeError(`node ${n.name}: invalid matrix`);
      if (!isIdentity(n.matrix)) j.matrix = n.matrix;
    }
    const kids: number[] = [];
    if (n.meshes?.length) {
      for (const mi of n.meshes) if (!Number.isInteger(mi) || mi < 0 || mi >= model.meshes.length) throw new RangeError(`node ${n.name}: bad mesh index ${mi}`);
      // glTF 一個節點只能有一個 mesh；多個時用子節點承載。
      j.mesh = n.meshes[0];
      for (const mi of n.meshes.slice(1)) kids.push(nodes.push({ name: `${n.name}#${mi}`, mesh: mi }) - 1);
    }
    for (const c of n.children ?? []) kids.push(addNode(c, depth + 1));
    if (kids.length) j.children = kids;
    return id;
  };
  addNode(model.root, 0);

  const json: Record<string, unknown> = {
    asset: { version: '2.0', generator: opts.generator ?? 'webos-model3d', extras: { webos: { units: 'mm', upAxis: 'Z', ...opts.extras } } },
    scene: 0,
    scenes: [{ name: model.name ?? 'scene', nodes: [0] }],
    nodes,
  };
  if (meshesJson.length) {
    json.meshes = meshesJson;
    json.materials = materialsJson;
    json.accessors = accessors;
    json.bufferViews = bufferViews;
    json.buffers = [{ byteLength: binLength }];
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(jsonBytes.length);
  const total = 12 + 8 + jsonLen + (binLength ? 8 + binLength : 0);
  if (total > MAX_GLB_BYTES) throw new RangeError('GLB exceeds 4 GiB');

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonLen);
  if (binLength) {
    const binStart = 20 + jsonLen + 8;
    dv.setUint32(20 + jsonLen, binLength, true);
    dv.setUint32(24 + jsonLen, CHUNK_BIN, true);
    for (const c of chunks) out.set(c.src, binStart + c.offset);
  }
  return out;
}

function bytesOf(a: ArrayBufferView): Uint8Array {
  return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
}

function isIdentity(m: number[]): boolean {
  for (let i = 0; i < 16; i++) if (m[i] !== (i % 5 === 0 ? 1 : 0)) return false;
  return true;
}

export interface GlbInfo {
  json: Record<string, any>;
  /** BIN chunk 的內容（沒有時為空）。 */
  bin: Uint8Array;
}

/** 剖析 GLB 的容器結構；格式錯誤時丟出 Error。不檢查 glTF 語意（見 `validateGlb`）。 */
export function parseGlbContainer(bytes: Uint8Array): GlbInfo {
  if (bytes.byteLength < 20) throw new Error('GLB too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('bad GLB magic');
  if (dv.getUint32(4, true) !== 2) throw new Error('unsupported GLB version');
  if (dv.getUint32(8, true) !== bytes.byteLength) throw new Error('GLB length field does not match the byte length');
  let off = 12;
  let json: Record<string, any> | undefined;
  let bin: Uint8Array = new Uint8Array(0);
  let first = true;
  while (off < bytes.byteLength) {
    if (off + 8 > bytes.byteLength) throw new Error('truncated chunk header');
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    off += 8;
    if (len % 4 !== 0) throw new Error('chunk length is not 4-byte aligned');
    if (off + len > bytes.byteLength) throw new Error('chunk exceeds file');
    if (first && type !== CHUNK_JSON) throw new Error('first chunk must be JSON');
    if (type === CHUNK_JSON && !json) json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(off, off + len)));
    else if (type === CHUNK_BIN && bin.length === 0) bin = bytes.subarray(off, off + len);
    first = false;
    off += len;
  }
  if (!json) throw new Error('missing JSON chunk');
  return { json, bin };
}

/** 快速檢查：只驗證 GLB 檔頭與長度（用於快取命中時確認內容沒有被截斷）。 */
export function looksLikeGlb(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 20) return false;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return dv.getUint32(0, true) === MAGIC && dv.getUint32(4, true) === 2 && dv.getUint32(8, true) === bytes.byteLength;
}

const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMPONENT_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/** 結構驗證：容器、對齊、bufferView／accessor 邊界、索引值範圍、位置 min/max、節點／mesh／材質參照與環。回傳問題清單（空代表通過）。 */
export function validateGlb(bytes: Uint8Array): string[] {
  const errors: string[] = [];
  let info: GlbInfo;
  try {
    info = parseGlbContainer(bytes);
  } catch (e) {
    return [e instanceof Error ? e.message : String(e)];
  }
  const { json, bin } = info;
  if (json.asset?.version !== '2.0') errors.push('asset.version must be 2.0');
  const buffers: any[] = json.buffers ?? [];
  const views: any[] = json.bufferViews ?? [];
  const accessors: any[] = json.accessors ?? [];
  const meshes: any[] = json.meshes ?? [];
  const materials: any[] = json.materials ?? [];
  const nodes: any[] = json.nodes ?? [];

  if (buffers.length > 1) errors.push('only one buffer is supported');
  if (buffers[0] && (buffers[0].byteLength > bin.byteLength || buffers[0].byteLength < bin.byteLength - 3)) errors.push(`buffer.byteLength ${buffers[0].byteLength} does not match BIN chunk ${bin.byteLength}`);
  if ((accessors.length || views.length) && !buffers[0]) errors.push('accessors without a buffer');

  views.forEach((v, i) => {
    const off = v.byteOffset ?? 0;
    if (off % 4 !== 0) errors.push(`bufferView ${i}: byteOffset ${off} not 4-byte aligned`);
    if (!(v.byteLength > 0) || off + v.byteLength > bin.byteLength) errors.push(`bufferView ${i}: range ${off}+${v.byteLength} exceeds buffer ${bin.byteLength}`);
  });
  accessors.forEach((a, i) => {
    const comps = TYPE_COMPONENTS[a.type];
    const csize = COMPONENT_SIZE[a.componentType];
    const v = views[a.bufferView];
    if (!comps || !csize) return void errors.push(`accessor ${i}: bad type/componentType`);
    if (!v) return void errors.push(`accessor ${i}: bufferView ${a.bufferView} missing`);
    const aoff = a.byteOffset ?? 0;
    if (aoff % csize !== 0) errors.push(`accessor ${i}: byteOffset not aligned to component size`);
    if (!(a.count > 0)) errors.push(`accessor ${i}: count must be > 0`);
    const stride = v.byteStride ?? comps * csize;
    if (aoff + stride * (a.count - 1) + comps * csize > v.byteLength) errors.push(`accessor ${i}: exceeds bufferView ${a.bufferView}`);
  });
  // 之後要讀資料內容，邊界有問題就不再往下。
  const layoutOk = errors.length === 0;

  meshes.forEach((m, mi) => {
    (m.primitives ?? []).forEach((p: any, pi: number) => {
      const where = `mesh ${mi} primitive ${pi}`;
      const pos = accessors[p.attributes?.POSITION];
      if (!pos) return void errors.push(`${where}: no POSITION accessor`);
      if (pos.componentType !== 5126 || pos.type !== 'VEC3') errors.push(`${where}: POSITION must be float VEC3`);
      if (!Array.isArray(pos.min) || !Array.isArray(pos.max)) errors.push(`${where}: POSITION needs min/max`);
      else if (layoutOk && !minMaxMatches(pos, views[pos.bufferView], bin)) errors.push(`${where}: POSITION min/max do not match data`);
      for (const [name, idx] of Object.entries<number>(p.attributes)) if (accessors[idx]?.count !== pos.count) errors.push(`${where}: attribute ${name} count differs from POSITION`);
      if (p.indices !== undefined) {
        const ia = accessors[p.indices];
        if (!ia || ia.type !== 'SCALAR' || (ia.componentType !== 5123 && ia.componentType !== 5125)) errors.push(`${where}: bad indices accessor`);
        else {
          if (ia.count % 3 !== 0) errors.push(`${where}: index count not a multiple of 3`);
          if (layoutOk && maxIndex(ia, views[ia.bufferView], bin) >= pos.count) errors.push(`${where}: index out of range`);
        }
      }
      if (p.material !== undefined && !materials[p.material]) errors.push(`${where}: material ${p.material} missing`);
    });
  });

  const state = new Array<number>(nodes.length).fill(0);
  const visit = (i: number): void => {
    if (state[i] === 1) return void errors.push(`node ${i}: cycle`);
    if (state[i] === 2) return;
    state[i] = 1;
    const n = nodes[i];
    if (n.mesh !== undefined && !meshes[n.mesh]) errors.push(`node ${i}: mesh ${n.mesh} missing`);
    for (const c of n.children ?? []) {
      if (!nodes[c]) errors.push(`node ${i}: child ${c} missing`);
      else visit(c);
    }
    state[i] = 2;
  };
  for (let i = 0; i < nodes.length; i++) visit(i);
  for (const s of json.scenes ?? []) for (const n of s.nodes ?? []) if (!nodes[n]) errors.push(`scene references missing node ${n}`);
  return errors;
}

function accessorView(acc: any, view: any, bin: Uint8Array, size: number): DataView {
  const start = bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return new DataView(bin.buffer, start, acc.count * size);
}

function maxIndex(acc: any, view: any, bin: Uint8Array): number {
  const wide = acc.componentType === 5125;
  const d = accessorView(acc, view, bin, wide ? 4 : 2);
  let max = -1;
  for (let i = 0; i < acc.count; i++) {
    const v = wide ? d.getUint32(i * 4, true) : d.getUint16(i * 2, true);
    if (v > max) max = v;
  }
  return max;
}

function minMaxMatches(acc: any, view: any, bin: Uint8Array): boolean {
  const d = accessorView(acc, view, bin, 12);
  const mn = [Infinity, Infinity, Infinity];
  const mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < acc.count * 3; i++) {
    const v = d.getFloat32(i * 4, true);
    const k = i % 3;
    if (v < mn[k]!) mn[k] = v;
    if (v > mx[k]!) mx[k] = v;
  }
  return mn.every((v, k) => v === acc.min[k]) && mx.every((v, k) => v === acc.max[k]);
}
