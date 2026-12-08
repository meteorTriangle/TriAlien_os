// VRML 2.0（VRML97，含 KiCad 的 .wrl）剖析器：支援 Shape／Appearance／Material／IndexedFaceSet／
// Transform／Group／DEF／USE。來源視為不可信：大小、巢狀深度、節點數與三角形數都有上限，格式錯誤一律丟出 WrlError。
import { DEFAULT_MATERIAL, type Material3D, type MeshPart, type Model3D, type SceneNode } from './mesh';
import { identity, multiply, rotationAxisAngle, scaleTranslation, scaling, translation, invertAffine } from './math';

export class WrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WrlError';
  }
}

export interface WrlLimits {
  /** 輸入位元組上限。預設 256 MiB。 */
  maxBytes: number;
  /** 節點巢狀深度。預設 128。 */
  maxDepth: number;
  /** 剖析出的節點總數。預設 2,000,000。 */
  maxNodes: number;
  /** 展開（含 USE 重複）後的節點數與輸出三角形數。預設 20,000,000 三角形。 */
  maxTriangles: number;
  /** 多邊形的最大頂點數；超過的面略過。預設 100,000。 */
  maxFaceVertices: number;
}

export const DEFAULT_WRL_LIMITS: WrlLimits = { maxBytes: 256 * 1024 * 1024, maxDepth: 128, maxNodes: 2_000_000, maxTriangles: 20_000_000, maxFaceVertices: 100_000 };

export interface WrlOptions {
  /** 一個 VRML 單位等於幾 mm。KiCad 的 .wrl 以 0.1 inch 為單位，預設 2.54。 */
  unitScale?: number;
  limits?: Partial<WrlLimits>;
}

export interface WrlResult {
  model: Model3D;
  warnings: string[];
}

interface WNode {
  type: string;
  def?: string;
  fields: Map<string, unknown>;
}

const isNode = (v: unknown): v is WNode => typeof v === 'object' && v !== null && !Array.isArray(v) && 'fields' in v;

const NUM_START = /[0-9+\-.]/;

class Reader {
  i = 0;
  nodes = 0;
  readonly defs = new Map<string, WNode>();
  readonly warnings: string[] = [];

  constructor(
    readonly s: string,
    readonly lim: WrlLimits,
  ) {}

  warn(msg: string) {
    if (this.warnings.length < 50) this.warnings.push(msg);
  }

  skipWs() {
    const s = this.s;
    let i = this.i;
    for (;;) {
      const c = s.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9 || c === 44 || c === 0xfeff) i++;
      else if (c === 35) {
        while (i < s.length && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) i++;
      } else break;
    }
    this.i = i;
  }

  eof(): boolean {
    this.skipWs();
    return this.i >= this.s.length;
  }

  /** 讀一個單字（識別字或數字），不含括號、引號與空白。 */
  word(): string {
    this.skipWs();
    const s = this.s;
    const start = this.i;
    let i = start;
    for (; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c <= 32 || c === 44 || c === 123 || c === 125 || c === 91 || c === 93 || c === 34 || c === 35) break;
    }
    if (i === start) throw new WrlError(`unexpected character '${s[start] ?? 'EOF'}' at ${start}`);
    this.i = i;
    return s.slice(start, i);
  }

  expect(ch: string) {
    this.skipWs();
    if (this.s[this.i] !== ch) throw new WrlError(`expected '${ch}' at ${this.i}`);
    this.i++;
  }

  string(): string {
    const s = this.s;
    let i = this.i + 1;
    let out = '';
    for (;;) {
      if (i >= s.length) throw new WrlError('unterminated string');
      const c = s[i]!;
      if (c === '"') break;
      if (c === '\\' && i + 1 < s.length) {
        out += s[i + 1];
        i += 2;
      } else {
        out += c;
        i++;
      }
    }
    this.i = i + 1;
    return out;
  }

  number(): number {
    const w = this.word();
    const v = Number(w);
    if (!Number.isFinite(v)) throw new WrlError(`bad number '${w.slice(0, 20)}'`);
    return v;
  }

  peekIsNumber(): boolean {
    this.skipWs();
    const c = this.s[this.i];
    return c !== undefined && NUM_START.test(c);
  }

  value(depth: number): unknown {
    this.skipWs();
    const c = this.s[this.i];
    if (c === undefined) throw new WrlError('unexpected end of input');
    if (c === '[') {
      this.i++;
      return this.list(depth);
    }
    if (c === '"') return this.string();
    if (NUM_START.test(c)) {
      const nums: number[] = [this.number()];
      while (this.peekIsNumber()) nums.push(this.number());
      return nums;
    }
    return this.nodeOrKeyword(depth);
  }

  list(depth: number): unknown[] {
    const out: unknown[] = [];
    for (;;) {
      this.skipWs();
      const c = this.s[this.i];
      if (c === undefined) throw new WrlError('unterminated list');
      if (c === ']') {
        this.i++;
        return out;
      }
      if (NUM_START.test(c)) {
        // 大量數字的快速路徑
        const s = this.s;
        let i = this.i;
        for (;;) {
          let j = i;
          while (j < s.length) {
            const cc = s.charCodeAt(j);
            if (cc <= 32 || cc === 44 || cc === 93 || cc === 91 || cc === 123 || cc === 125 || cc === 34 || cc === 35) break;
            j++;
          }
          const v = Number(s.slice(i, j));
          if (!Number.isFinite(v)) throw new WrlError(`bad number at ${i}`);
          out.push(v);
          if (out.length > 200_000_000) throw new WrlError('list too long');
          this.i = j;
          this.skipWs();
          i = this.i;
          const n = s.charCodeAt(i);
          if (!((n >= 48 && n <= 57) || n === 45 || n === 43 || n === 46)) break;
        }
      } else if (c === '"') out.push(this.string());
      else out.push(this.nodeOrKeyword(depth));
    }
  }

  nodeOrKeyword(depth: number): unknown {
    const w = this.word();
    if (w === 'TRUE') return true;
    if (w === 'FALSE') return false;
    if (w === 'NULL') return null;
    if (w === 'USE') {
      const name = this.word();
      const n = this.defs.get(name);
      if (!n) this.warn(`USE of undefined node '${name}'`);
      return n ?? null;
    }
    if (w === 'DEF') {
      const name = this.word();
      const n = this.node(this.word(), depth);
      n.def = name;
      this.defs.set(name, n);
      return n;
    }
    return this.node(w, depth);
  }

  node(type: string, depth: number): WNode {
    if (depth > this.lim.maxDepth) throw new WrlError('nesting too deep');
    if (++this.nodes > this.lim.maxNodes) throw new WrlError('too many nodes');
    this.expect('{');
    const node: WNode = { type, fields: new Map() };
    for (;;) {
      this.skipWs();
      const c = this.s[this.i];
      if (c === undefined) throw new WrlError(`unterminated ${type}`);
      if (c === '}') {
        this.i++;
        return node;
      }
      const name = this.word();
      if (name === 'ROUTE') {
        this.word();
        this.word();
        this.word();
        continue;
      }
      if (name === 'field' || name === 'exposedField' || name === 'eventIn' || name === 'eventOut') {
        // Script 節點的介面宣告：型別 名稱 [初值]
        this.word();
        this.word();
        if (name === 'field' || name === 'exposedField') this.value(depth + 1);
        continue;
      }
      const v = this.value(depth + 1);
      node.fields.set(name, v);
    }
  }

  skipBalanced(open: string, close: string) {
    this.expect(open);
    let level = 1;
    const s = this.s;
    while (level > 0) {
      if (this.i >= s.length) throw new WrlError('unbalanced brackets');
      const c = s[this.i]!;
      if (c === '"') {
        this.string();
        continue;
      }
      if (c === '#') {
        this.skipWs();
        continue;
      }
      if (c === open) level++;
      else if (c === close) level--;
      this.i++;
    }
  }

  /** 解析最上層：節點、ROUTE、PROTO、EXTERNPROTO。回傳最上層節點。 */
  parseTop(): WNode[] {
    const top: WNode[] = [];
    while (!this.eof()) {
      const w = this.word();
      if (w === 'ROUTE') {
        this.word();
        this.word();
        this.word();
      } else if (w === 'PROTO') {
        this.word();
        this.skipBalanced('[', ']');
        this.skipBalanced('{', '}');
        this.warn('PROTO definition ignored');
      } else if (w === 'EXTERNPROTO') {
        this.word();
        this.skipBalanced('[', ']');
        this.skipWs();
        this.value(0);
        this.warn('EXTERNPROTO ignored');
      } else if (w === 'DEF') {
        const name = this.word();
        const n = this.node(this.word(), 0);
        n.def = name;
        this.defs.set(name, n);
        top.push(n);
      } else if (w === 'USE') {
        const n = this.defs.get(this.word());
        if (n) top.push(n);
      } else top.push(this.node(w, 0));
    }
    return top;
  }
}

const num = (v: unknown, def: number): number => (Array.isArray(v) && typeof v[0] === 'number' ? v[0] : def);
const nums = (v: unknown, n: number, def: number[]): number[] => (Array.isArray(v) && v.length >= n && v.slice(0, n).every((x) => typeof x === 'number') ? (v.slice(0, n) as number[]) : def);

function srgbToLinear(c: number): number {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** 解析 VRML 2.0 文字。位元組以 UTF-8 解碼。 */
export function parseWrl(input: Uint8Array | string, opts: WrlOptions = {}): WrlResult {
  const lim: WrlLimits = { ...DEFAULT_WRL_LIMITS, ...opts.limits };
  const unit = opts.unitScale ?? 2.54;
  if (!(unit > 0) || !Number.isFinite(unit)) throw new WrlError('invalid unitScale');
  if (typeof input !== 'string' && input.byteLength > lim.maxBytes) throw new WrlError(`input larger than ${lim.maxBytes} bytes`);
  if (typeof input === 'string' && input.length > lim.maxBytes) throw new WrlError(`input larger than ${lim.maxBytes} characters`);
  const text = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const header = /^\uFEFF?#VRML V2\.0/.exec(text);
  if (!header) throw new WrlError('not a VRML 2.0 file (missing "#VRML V2.0" header)');

  const r = new Reader(text, lim);
  const top = r.parseTop();

  const meshes: MeshPart[] = [];
  const materialCache = new Map<WNode, Material3D>();
  const shapeCache = new Map<WNode, number | null>();
  let triangles = 0;
  let expanded = 0;
  let anon = 0;

  const materialOf = (appearance: unknown): Material3D => {
    if (!isNode(appearance)) return DEFAULT_MATERIAL;
    const m = appearance.fields.get('material');
    if (!isNode(m) || m.type !== 'Material') return DEFAULT_MATERIAL;
    const hit = materialCache.get(m);
    if (hit) return hit;
    const d = nums(m.fields.get('diffuseColor'), 3, [0.8, 0.8, 0.8]);
    // VRML 的顏色視為 sRGB，glTF 要線性值。
    const rgb = d.map(srgbToLinear);
    const alpha = 1 - Math.min(1, Math.max(0, num(m.fields.get('transparency'), 0)));
    const shininess = Math.min(1, Math.max(0, num(m.fields.get('shininess'), 0.2)));
    const mat: Material3D = { name: m.def, baseColor: [rgb[0]!, rgb[1]!, rgb[2]!, alpha], metallic: 0, roughness: 1 - shininess * 0.7 };
    materialCache.set(m, mat);
    return mat;
  };

  const shapeMesh = (shape: WNode): number | null => {
    if (shapeCache.has(shape)) return shapeCache.get(shape)!;
    let idx: number | null = null;
    const g = shape.fields.get('geometry');
    if (isNode(g) && g.type === 'IndexedFaceSet') {
      const budget = lim.maxTriangles - triangles;
      const built = buildFaceSet(g, unit, lim, budget, r);
      if (built) {
        triangles += built.indices.length / 3;
        if (triangles > lim.maxTriangles) throw new WrlError('too many triangles');
        const mat = materialOf(shape.fields.get('appearance'));
        const name = shape.def ?? `${mat.name ?? 'shape'}_${anon++}`;
        meshes.push({ name, positions: built.positions, ...(built.normals ? { normals: built.normals } : {}), indices: built.indices, material: mat });
        idx = meshes.length - 1;
      }
    } else if (isNode(g) && !['IndexedLineSet', 'PointSet'].includes(g.type)) r.warn(`unsupported geometry ${g.type}`);
    shapeCache.set(shape, idx);
    return idx;
  };

  const childrenOf = (n: WNode): unknown[] => {
    const c = n.fields.get('children');
    if (Array.isArray(c)) return c;
    return isNode(c) ? [c] : [];
  };

  const visit = (n: WNode, depth: number): SceneNode | null => {
    if (depth > lim.maxDepth) throw new WrlError('scene graph too deep');
    if (++expanded > lim.maxNodes) throw new WrlError('too many expanded nodes');
    switch (n.type) {
      case 'Shape': {
        const mi = shapeMesh(n);
        return mi === null ? null : { name: n.def ?? meshes[mi]!.name, meshes: [mi] };
      }
      case 'Group':
      case 'Transform':
      case 'Anchor':
      case 'Collision':
      case 'Billboard':
      case 'Switch':
      case 'LOD': {
        let kids = childrenOf(n);
        if (n.type === 'Switch') {
          const choice = num(n.fields.get('whichChoice'), -1);
          const ch = n.fields.get('choice');
          kids = Array.isArray(ch) && choice >= 0 && choice < ch.length ? [ch[choice]] : [];
        } else if (n.type === 'LOD') {
          const lv = n.fields.get('level');
          kids = Array.isArray(lv) && lv.length > 0 ? [lv[0]] : [];
        }
        const children: SceneNode[] = [];
        for (const k of kids) {
          if (isNode(k)) {
            const sn = visit(k, depth + 1);
            if (sn) children.push(sn);
          }
        }
        if (n.type !== 'Transform' && children.length === 0) return null;
        const out: SceneNode = { name: n.def ?? n.type, children };
        if (n.type === 'Transform') {
          const m = transformMatrix(n);
          if (m) out.matrix = scaleTranslation(m, unit);
        }
        return out;
      }
      case 'Inline':
        r.warn('Inline is not supported');
        return null;
      default:
        return null;
    }
  };

  const children: SceneNode[] = [];
  for (const n of top) {
    const sn = visit(n, 0);
    if (sn) children.push(sn);
  }
  return { model: { name: 'wrl', meshes, root: { name: 'root', children } }, warnings: r.warnings };
}

function transformMatrix(n: WNode): number[] | null {
  const t = nums(n.fields.get('translation'), 3, [0, 0, 0]);
  const rot = nums(n.fields.get('rotation'), 4, [0, 0, 1, 0]);
  const s = nums(n.fields.get('scale'), 3, [1, 1, 1]);
  const so = nums(n.fields.get('scaleOrientation'), 4, [0, 0, 1, 0]);
  const c = nums(n.fields.get('center'), 3, [0, 0, 0]);
  const R = rotationAxisAngle(rot.slice(0, 3), rot[3]!);
  const SR = rotationAxisAngle(so.slice(0, 3), so[3]!);
  const SRinv = invertAffine(SR) ?? identity();
  // T · C · R · SR · S · SR⁻¹ · C⁻¹
  const parts = [translation(t), translation(c), R, SR, scaling(s), SRinv, translation(c.map((v) => -v))];
  return parts.reduce((acc, m) => multiply(acc, m));
}

interface Built {
  positions: Float32Array;
  /** 沒有：全部平面法線（見 flatFaceSet）。 */
  normals?: Float32Array;
  indices: Uint32Array;
}

/**
 * 全部是平面法線（沒有 normal 節點、creaseAngle 0，VRML 的預設）：頂點共用、不寫法線。glTF 規定沒有 NORMAL 時
 * 用平面法線（three.js 的 GLTFLoader 會開 flatShading），畫面一樣；逐面複製頂點加法線的寫法在大網格上讓 GLB
 * 大四倍以上（每個點依相鄰面數複製，一點多是六份）。
 */
function flatFaceSet(P: Float64Array, faces: number[][], faceN: Float64Array, ccw: boolean, budget: number): Built | null {
  const remap = new Int32Array(P.length / 3).fill(-1);
  const pos: number[] = [];
  const idx: number[] = [];
  const id = (p: number): number => {
    let v = remap[p]!;
    if (v < 0) {
      v = remap[p] = pos.length / 3;
      pos.push(P[p * 3]!, P[p * 3 + 1]!, P[p * 3 + 2]!);
    }
    return v;
  };
  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi]!;
    const tri = triangulate(P, f, [faceN[fi * 3]!, faceN[fi * 3 + 1]!, faceN[fi * 3 + 2]!]);
    if (idx.length / 3 + tri.length / 3 > budget) throw new WrlError('too many triangles');
    for (let k = 0; k < tri.length; k += 3) {
      const a = id(f[tri[k]!]!), b = id(f[tri[k + 1]!]!), c = id(f[tri[k + 2]!]!);
      if (ccw) idx.push(a, b, c);
      else idx.push(a, c, b);
    }
  }
  if (idx.length === 0) return null;
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

function buildFaceSet(g: WNode, unit: number, lim: WrlLimits, budget: number, r: Reader): Built | null {
  const coordNode = g.fields.get('coord');
  const ci = g.fields.get('coordIndex');
  if (!isNode(coordNode) || !Array.isArray(ci)) return null;
  const pts = coordNode.fields.get('point');
  if (!Array.isArray(pts) || pts.length < 9) return null;
  const nPts = Math.floor(pts.length / 3);
  const ccw = g.fields.get('ccw') !== false;
  const crease = Math.max(0, num(g.fields.get('creaseAngle'), 0));
  const P = new Float64Array(nPts * 3);
  for (let i = 0; i < nPts * 3; i++) P[i] = (pts[i] as number) * unit;

  const normalNode = g.fields.get('normal');
  const userNormals = isNode(normalNode) && Array.isArray(normalNode.fields.get('vector')) ? (normalNode.fields.get('vector') as number[]) : null;
  const normalPerVertex = g.fields.get('normalPerVertex') !== false;
  const nIdx = g.fields.get('normalIndex');
  const normalIndex = Array.isArray(nIdx) && nIdx.length ? (nIdx as number[]) : null;

  // 切成面（以 -1 分隔）；略過有無效索引的面。faceStart／faceNum 記錄原始位置，供 normalIndex 對應。
  const faces: number[][] = [];
  const faceStart: number[] = [];
  const faceNum: number[] = [];
  let cur: number[] = [];
  let bad = false;
  let faceNo = 0;
  let start = 0;
  const flush = (end: number) => {
    if (cur.length >= 3 && !bad && cur.length <= lim.maxFaceVertices) {
      faces.push(cur);
      faceStart.push(start);
      faceNum.push(faceNo);
    } else if (cur.length > 0) r.warn(`face ${faceNo} skipped`);
    cur = [];
    bad = false;
    faceNo++;
    start = end + 1;
  };
  (ci as unknown[]).forEach((v, at) => {
    if (typeof v !== 'number') return;
    if (v < 0) flush(at);
    else {
      const k = Math.trunc(v);
      if (k >= nPts) bad = true;
      cur.push(k);
    }
  });
  flush(ci.length);
  if (faces.length === 0) return null;

  // 面法線（Newell）。
  const faceN = new Float64Array(faces.length * 3);
  faces.forEach((f, fi) => {
    let nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < f.length; k++) {
      const a = f[k]! * 3;
      const b = f[(k + 1) % f.length]! * 3;
      nx += (P[a + 1]! - P[b + 1]!) * (P[a + 2]! + P[b + 2]!);
      ny += (P[a + 2]! - P[b + 2]!) * (P[a]! + P[b]!);
      nz += (P[a]! - P[b]!) * (P[a + 1]! + P[b + 1]!);
    }
    const l = Math.hypot(nx, ny, nz);
    const sgn = ccw ? 1 : -1;
    if (l > 1e-20) {
      faceN[fi * 3] = (sgn * nx) / l;
      faceN[fi * 3 + 1] = (sgn * ny) / l;
      faceN[fi * 3 + 2] = (sgn * nz) / l;
    } else faceN[fi * 3 + 2] = 1;
  });

  if (!userNormals && crease === 0) return flatFaceSet(P, faces, faceN, ccw, budget);

  // 每個座標點相鄰的面（只在需要平滑時建立）。
  let adj: number[][] | null = null;
  if (!userNormals && crease > 0) {
    adj = Array.from({ length: nPts }, () => []);
    faces.forEach((f, fi) => {
      for (const p of f) {
        const a = adj![p]!;
        if (a[a.length - 1] !== fi) a.push(fi);
      }
    });
  }
  const cosCrease = Math.cos(Math.min(crease, Math.PI));

  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const perPoint = new Map<number, Array<[number, number, number, number]>>();
  const emit = (p: number, nx: number, ny: number, nz: number): number => {
    let list = perPoint.get(p);
    if (list) {
      for (const e of list) if (Math.abs(e[0] - nx) < 1e-4 && Math.abs(e[1] - ny) < 1e-4 && Math.abs(e[2] - nz) < 1e-4) return e[3];
    } else {
      list = [];
      perPoint.set(p, list);
    }
    const id = pos.length / 3;
    pos.push(P[p * 3]!, P[p * 3 + 1]!, P[p * 3 + 2]!);
    nor.push(nx, ny, nz);
    list.push([nx, ny, nz, id]);
    return id;
  };

  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi]!;
    const tri = triangulate(P, f, [faceN[fi * 3]!, faceN[fi * 3 + 1]!, faceN[fi * 3 + 2]!]);
    if (idx.length / 3 + tri.length / 3 > budget) throw new WrlError('too many triangles');
    const ids: number[] = [];
    for (let k = 0; k < f.length; k++) {
      let nx = faceN[fi * 3]!, ny = faceN[fi * 3 + 1]!, nz = faceN[fi * 3 + 2]!;
      if (userNormals) {
        const useIdx = normalPerVertex ? (normalIndex ? (normalIndex[faceStart[fi]! + k] ?? f[k]!) : f[k]!) : normalIndex ? (normalIndex[faceNum[fi]!] ?? faceNum[fi]!) : faceNum[fi]!;
        if (useIdx >= 0 && useIdx * 3 + 2 < userNormals.length) {
          const ux = userNormals[useIdx * 3]!, uy = userNormals[useIdx * 3 + 1]!, uz = userNormals[useIdx * 3 + 2]!;
          const l = Math.hypot(ux, uy, uz);
          if (l > 0) {
            const sgn = ccw ? 1 : -1;
            nx = (sgn * ux) / l;
            ny = (sgn * uy) / l;
            nz = (sgn * uz) / l;
          }
        }
      } else if (adj) {
        let sx = 0, sy = 0, sz = 0;
        for (const o of adj[f[k]!]!) {
          const dot = faceN[o * 3]! * nx + faceN[o * 3 + 1]! * ny + faceN[o * 3 + 2]! * nz;
          if (o === fi || dot >= cosCrease) {
            sx += faceN[o * 3]!;
            sy += faceN[o * 3 + 1]!;
            sz += faceN[o * 3 + 2]!;
          }
        }
        const l = Math.hypot(sx, sy, sz);
        if (l > 0) {
          nx = sx / l;
          ny = sy / l;
          nz = sz / l;
        }
      }
      ids.push(emit(f[k]!, nx, ny, nz));
    }
    for (let k = 0; k < tri.length; k += 3) {
      const a = ids[tri[k]!]!, b = ids[tri[k + 1]!]!, c = ids[tri[k + 2]!]!;
      if (ccw) idx.push(a, b, c);
      else idx.push(a, c, b);
    }
  }
  if (idx.length === 0) return null;
  return { positions: Float32Array.from(pos), normals: Float32Array.from(nor), indices: Uint32Array.from(idx) };
}

/** 多邊形三角化（回傳 f 的位置索引）。三角形與四邊形走快速路徑；其他用耳切法，失敗時退回扇形。 */
export function triangulate(P: ArrayLike<number>, f: number[], n: [number, number, number]): number[] {
  const m = f.length;
  if (m === 3) return [0, 1, 2];
  if (m === 4) {
    // 選短對角線，凹四邊形的錯誤較少
    const d = (a: number, b: number) => Math.hypot(P[f[a]! * 3]! - P[f[b]! * 3]!, P[f[a]! * 3 + 1]! - P[f[b]! * 3 + 1]!, P[f[a]! * 3 + 2]! - P[f[b]! * 3 + 2]!);
    return d(0, 2) <= d(1, 3) ? [0, 1, 2, 0, 2, 3] : [0, 1, 3, 1, 2, 3];
  }
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  const drop = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
  const u = drop === 0 ? 1 : 0;
  const v = drop === 2 ? 1 : 2;
  const flip = n[drop]! < 0 ? -1 : 1;
  const X = (k: number) => P[f[k]! * 3 + u]!;
  const Y = (k: number) => P[f[k]! * 3 + v]! * flip;
  const area2 = (a: number, b: number, c: number) => (X(b) - X(a)) * (Y(c) - Y(a)) - (X(c) - X(a)) * (Y(b) - Y(a));
  const rest = Array.from({ length: m }, (_, k) => k);
  const out: number[] = [];
  let guard = m * m + 10;
  let i = 0;
  while (rest.length > 3 && guard-- > 0) {
    const len = rest.length;
    const a = rest[(i + len - 1) % len]!, b = rest[i % len]!, c = rest[(i + 1) % len]!;
    let ear = area2(a, b, c) > 1e-12;
    if (ear) {
      for (const p of rest) {
        if (p === a || p === b || p === c) continue;
        const d1 = area2(a, b, p), d2 = area2(b, c, p), d3 = area2(c, a, p);
        if (d1 >= 0 && d2 >= 0 && d3 >= 0) {
          ear = false;
          break;
        }
      }
    }
    if (ear) {
      out.push(a, b, c);
      rest.splice(i % len, 1);
      i = i % rest.length;
    } else i = (i + 1) % len;
  }
  if (rest.length === 3 && out.length === (m - 3) * 3) out.push(rest[0]!, rest[1]!, rest[2]!);
  else {
    out.length = 0;
    for (let k = 1; k + 1 < m; k++) out.push(0, k, k + 1);
  }
  return out;
}
