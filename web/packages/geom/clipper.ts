// Clipper2（WASM）的型別化包裝。WASM 在第一次使用時才載入。
// 座標在內部乘以 10^precision 取整，使用 Clipper2 的 64 位元整數 API（wasm 版的 *D API 縮放不精確，見 DECISIONS）。
import type { MainModule, Path64, Paths64 } from 'clipper2-wasm/dist/clipper2z.js';
import type { Path, Point, PointInPolygon } from './pure';

export type FillRule = 'evenodd' | 'nonzero' | 'positive' | 'negative';
export type JoinType = 'square' | 'round' | 'miter';
export type EndType = 'polygon' | 'joined' | 'butt' | 'square' | 'round';

export interface GeomOptions {
  /** 小數位數：座標在內部乘以 10^precision 取整後交給 Clipper2（Clipper2 以整數運算）。預設 4，範圍 0–8。 */
  precision?: number;
}

export interface OffsetOptions {
  joinType?: JoinType;
  endType?: EndType;
  /** 斜接（miter）的長度上限，單位為 |delta| 的倍數；預設 2。 */
  miterLimit?: number;
  /** 圓弧的容許誤差（世界單位）；0 表示由 Clipper2 決定。 */
  arcTolerance?: number;
}

export type ClipperModule = MainModule;
export type ClipperLoader = () => Promise<ClipperModule>;

/** 預設載入器：Node 讓套件自己找 .wasm；瀏覽器用 Vite 的 `?url` 取得打包後的資產網址。 */
const defaultLoader: ClipperLoader = async () => {
  const { default: factory } = await import('clipper2-wasm/dist/es/clipper2z.js');
  const isNode = (globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node;
  if (isNode) return factory();
  const { default: url } = await import('clipper2-wasm/dist/es/clipper2z.wasm?url');
  return factory({ locateFile: (path) => (path.endsWith('.wasm') ? url : path) });
};

let loader: ClipperLoader = defaultLoader;
let shared: Promise<ClipperModule> | null = null;

/** 換掉 WASM 載入方式（測試、或自行託管 .wasm 時使用）；會清除已快取的模組。 */
export function setClipperLoader(fn: ClipperLoader | null): void {
  loader = fn ?? defaultLoader;
  shared = null;
}

/** 載入（並快取）Clipper2 模組；失敗時不快取，下次會重試。 */
export function loadClipper(): Promise<ClipperModule> {
  shared ??= loader().catch((e) => {
    shared = null;
    throw e;
  });
  return shared;
}

const FILL: Record<FillRule, keyof ClipperModule['FillRule']> = { evenodd: 'EvenOdd', nonzero: 'NonZero', positive: 'Positive', negative: 'Negative' };
const JOIN: Record<JoinType, keyof ClipperModule['JoinType']> = { square: 'Square', round: 'Round', miter: 'Miter' };
const END: Record<EndType, keyof ClipperModule['EndType']> = { polygon: 'Polygon', joined: 'Joined', butt: 'Butt', square: 'Square', round: 'Round' };

// 取整後的座標必須能被 JS 的 number 精確表示。
const MAX_INT = 2 ** 52;

export class Geom {
  readonly precision: number;
  private readonly scale: number;

  constructor(
    private m: ClipperModule,
    opts: GeomOptions = {},
  ) {
    const precision = opts.precision ?? 4;
    if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new RangeError('precision must be an integer in 0..8');
    this.precision = precision;
    this.scale = 10 ** precision;
  }

  union(subject: Path[], clip: Path[] = [], fillRule: FillRule = 'nonzero'): Path[] {
    return this.boolean('Union64', subject, clip, fillRule);
  }

  intersect(subject: Path[], clip: Path[], fillRule: FillRule = 'nonzero'): Path[] {
    return this.boolean('Intersect64', subject, clip, fillRule);
  }

  difference(subject: Path[], clip: Path[], fillRule: FillRule = 'nonzero'): Path[] {
    return this.boolean('Difference64', subject, clip, fillRule);
  }

  xor(subject: Path[], clip: Path[], fillRule: FillRule = 'nonzero'): Path[] {
    return this.boolean('Xor64', subject, clip, fillRule);
  }

  /**
   * 位移（正值膨脹、負值收縮）。封閉多邊形用 endType 'polygon'；開放折線用 'butt'／'square'／'round'（成為有寬度的輪廓，delta 為半寬）。
   */
  offset(paths: Path[], delta: number, opts: OffsetOptions = {}): Path[] {
    if (!Number.isFinite(delta) || !Number.isFinite(opts.arcTolerance ?? 0)) throw new RangeError('delta and arcTolerance must be finite');
    const m = this.m;
    const input = this.toPaths(paths);
    let out: Paths64 | undefined;
    try {
      out = m.InflatePaths64(input, delta * this.scale, m.JoinType[JOIN[opts.joinType ?? 'round']], m.EndType[END[opts.endType ?? 'polygon']], opts.miterLimit ?? 2, (opts.arcTolerance ?? 0) * this.scale);
      return this.fromPaths(out);
    } finally {
      input.delete();
      out?.delete();
    }
  }

  /**
   * 布林運算的多邊形樹（Clipper2 的 PolyTree）：每個外框與其直屬的洞；洞裡的島另列為外框（順序依樹的前序）。
   * 覆銅填充要知道哪些洞屬於哪個外框（孤島判斷、把洞接到外框寫成 KiCad 的 filled_polygon）。
   */
  booleanTree(op: 'union' | 'intersect' | 'difference' | 'xor', subject: Path[], clip: Path[] = [], fillRule: FillRule = 'nonzero'): { outer: Path; holes: Path[] }[] {
    const m = this.m;
    const s = this.toPaths(subject);
    const c = this.toPaths(clip);
    const tree = new m.PolyPath64();
    const CT = { union: 'Union', intersect: 'Intersection', difference: 'Difference', xor: 'Xor' } as const;
    try {
      m.BooleanOpOut64(m.ClipType[CT[op]], m.FillRule[FILL[fillRule]], s, c, tree);
      const out: { outer: Path; holes: Path[] }[] = [];
      const walkOuter = (node: ReturnType<typeof tree.child>): void => {
        const holes: Path[] = [];
        const entry = { outer: this.pathOut(node.polygon()), holes };
        out.push(entry);
        for (let i = 0, n = node.count(); i < n; i++) {
          const hole = node.child(i);
          holes.push(this.pathOut(hole.polygon()));
          for (let k = 0, nk = hole.count(); k < nk; k++) walkOuter(hole.child(k));
        }
      };
      for (let i = 0, n = tree.count(); i < n; i++) walkOuter(tree.child(i));
      return out;
    } finally {
      s.delete();
      c.delete();
      tree.delete();
    }
  }

  /** 以 Clipper2 計算有號面積（逆時針為正；與純 JS 的 `pathsArea` 一致）。 */
  area(paths: Path[]): number {
    const input = this.toPaths(paths);
    try {
      return this.m.AreaPaths64(input) / (this.scale * this.scale);
    } finally {
      input.delete();
    }
  }

  /** 以 Clipper2 判斷點與多邊形的關係。 */
  pointInPolygon(pt: Point, poly: Path): PointInPolygon {
    const m = this.m;
    const p = new m.Point64(this.int(pt.x), this.int(pt.y), 0n);
    const path = this.toPath(poly);
    try {
      const r = m.PointInPolygon64(p, path).value;
      return r === 1 ? 'inside' : r === 0 ? 'on' : 'outside';
    } finally {
      p.delete();
      path.delete();
    }
  }

  private boolean(op: 'Union64' | 'Intersect64' | 'Difference64' | 'Xor64', subject: Path[], clip: Path[], fillRule: FillRule): Path[] {
    const m = this.m;
    const s = this.toPaths(subject);
    let c: Paths64 | undefined;
    let out: Paths64 | undefined;
    try {
      c = this.toPaths(clip);
      out = m[op](s, c, m.FillRule[FILL[fillRule]]);
      return this.fromPaths(out);
    } finally {
      s.delete();
      c?.delete();
      out?.delete();
    }
  }

  private int(v: number): bigint {
    const n = Math.round(v * this.scale);
    if (!Number.isFinite(n) || Math.abs(n) > MAX_INT) throw new RangeError(`coordinate out of range for precision ${this.precision}: ${v}`);
    return BigInt(n);
  }

  private toPath(path: Path): Path64 {
    const flat = new BigInt64Array(path.length * 2);
    for (let i = 0; i < path.length; i++) {
      flat[2 * i] = this.int(path[i].x);
      flat[2 * i + 1] = this.int(path[i].y);
    }
    return this.m.MakePath64(Array.from(flat));
  }

  private toPaths(paths: Path[]): Paths64 {
    const out = new this.m.Paths64();
    try {
      for (const p of paths) {
        const path = this.toPath(p);
        out.push_back(path);
        path.delete();
      }
    } catch (e) {
      out.delete();
      throw e;
    }
    return out;
  }

  /** 取出一條 Path64 後釋放它。 */
  private pathOut(p: Path64): Path {
    const v = p.view();
    const path: Path = [];
    for (let k = 0; k + 2 < v.length; k += 3) path.push({ x: Number(v[k]) / this.scale, y: Number(v[k + 1]) / this.scale });
    p.delete();
    return path;
  }

  private fromPaths(paths: Paths64): Path[] {
    const out: Path[] = [];
    for (let i = 0, n = paths.size(); i < n; i++) {
      const p = paths.get(i);
      const v = p.view(); // 每個點 3 個數：x、y、z
      const path: Path = [];
      for (let k = 0; k + 2 < v.length; k += 3) path.push({ x: Number(v[k]) / this.scale, y: Number(v[k + 1]) / this.scale });
      p.delete();
      out.push(path);
    }
    return out;
  }
}

const defaults = new Map<number, Promise<Geom>>();

/** 載入 WASM 並建立 Geom（同一個 precision 共用一個實例）。 */
export function createGeom(opts: GeomOptions = {}): Promise<Geom> {
  const precision = opts.precision ?? 4;
  let g = defaults.get(precision);
  if (!g) {
    g = loadClipper().then((m) => new Geom(m, { precision }));
    g.catch(() => defaults.delete(precision));
    defaults.set(precision, g);
  }
  return g;
}

/** 清除 createGeom 的快取（配合 setClipperLoader）。 */
export function resetGeomCache(): void {
  defaults.clear();
  shared = null;
}

export const union = async (subject: Path[], clip: Path[] = [], fillRule: FillRule = 'nonzero', opts?: GeomOptions) => (await createGeom(opts)).union(subject, clip, fillRule);
export const intersect = async (subject: Path[], clip: Path[], fillRule: FillRule = 'nonzero', opts?: GeomOptions) => (await createGeom(opts)).intersect(subject, clip, fillRule);
export const difference = async (subject: Path[], clip: Path[], fillRule: FillRule = 'nonzero', opts?: GeomOptions) => (await createGeom(opts)).difference(subject, clip, fillRule);
export const xor = async (subject: Path[], clip: Path[], fillRule: FillRule = 'nonzero', opts?: GeomOptions) => (await createGeom(opts)).xor(subject, clip, fillRule);
export const offset = async (paths: Path[], delta: number, opts: OffsetOptions & GeomOptions = {}) => (await createGeom(opts)).offset(paths, delta, opts);
