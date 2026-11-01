// 把圖元整理成可一次上傳到 GPU 的緩衝區（交錯排列的 Float32Array；顏色以 RGBA8 打包成 uint32 放在同一塊記憶體）。
// 純邏輯：不依賴 WebGL，可在 Node 測試。
import { triangulate } from './tessellate';
import { layoutText, type GlyphAtlas, type TextAlign } from './text';
import type { Bounds } from './view';

/** 0–1 的 RGBA → 打包的 uint32（記憶體順序 R,G,B,A；小端序下數值為 0xAABBGGRR）。 */
export function packColor(r: number, g: number, b: number, a = 1): number {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return ((c(a) << 24) | (c(b) << 16) | (c(g) << 8) | c(r)) >>> 0;
}

export function unpackColor(c: number): [number, number, number, number] {
  return [(c & 255) / 255, ((c >>> 8) & 255) / 255, ((c >>> 16) & 255) / 255, (c >>> 24) / 255];
}

/** 解析 '#rgb'、'#rrggbb'、'#rrggbbaa'；格式錯誤時丟出錯誤。 */
export function parseColor(css: string): number {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(css.trim());
  if (!m) throw new Error(`invalid color: ${css}`);
  let h = m[1];
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return packColor(n(0), n(2), n(4), h.length === 8 ? n(6) : 1);
}

export type WidthUnit = 'world' | 'screen';
export type CapStyle = 'round' | 'flat';

export interface StrokeOptions {
  /** 線寬單位：世界座標（隨縮放）或螢幕像素（固定粗細）；預設 world。 */
  widthUnit?: WidthUnit;
  /** 端點：round 或 flat；預設 round。 */
  cap?: CapStyle;
}

/** 可成長的交錯實例緩衝區。 */
export class InstanceBatch {
  count = 0;
  /** 每次內容改變就遞增；渲染器用它判斷是否需要重新上傳。 */
  version = 0;
  protected f32: Float32Array;
  protected u32: Uint32Array;

  constructor(
    readonly stride: number,
    capacity = 256,
  ) {
    const buf = new ArrayBuffer(Math.max(1, capacity) * stride * 4);
    this.f32 = new Float32Array(buf);
    this.u32 = new Uint32Array(buf);
  }

  get capacity(): number {
    return this.f32.length / this.stride;
  }

  /** 目前有效資料（只讀視圖，下次新增可能使其失效）。 */
  get data(): Float32Array {
    return this.f32.subarray(0, this.count * this.stride);
  }

  /** 保留一個新實例並回傳其在緩衝區中的起始位置。 */
  protected alloc(): number {
    if (this.count === this.capacity) {
      const buf = new ArrayBuffer(this.f32.byteLength * 2);
      const nf = new Float32Array(buf);
      nf.set(this.f32);
      this.f32 = nf;
      this.u32 = new Uint32Array(buf);
    }
    this.version++;
    return this.count++ * this.stride;
  }

  clear(): void {
    this.count = 0;
    this.version++;
  }

  /** 預先配置容量，避免大量新增時反覆成長。 */
  reserve(n: number): void {
    if (n <= this.capacity) return;
    let cap = this.capacity;
    while (cap < n) cap *= 2;
    const buf = new ArrayBuffer(cap * this.stride * 4);
    const nf = new Float32Array(buf);
    nf.set(this.data);
    this.f32 = nf;
    this.u32 = new Uint32Array(buf);
  }

  bounds(): Bounds | null {
    return null;
  }
}

function grow(b: Bounds | null, x: number, y: number, m = 0): Bounds {
  if (!b) return { minX: x - m, minY: y - m, maxX: x + m, maxY: y + m };
  if (x - m < b.minX) b.minX = x - m;
  if (y - m < b.minY) b.minY = y - m;
  if (x + m > b.maxX) b.maxX = x + m;
  if (y + m > b.maxY) b.maxY = y + m;
  return b;
}

export const LINE_STRIDE = 6; // x0, y0, x1, y1, width, color

/** 線段：每條一個實例，整批只需一次 instanced draw。 */
export class LineBatch extends InstanceBatch {
  readonly widthUnit: WidthUnit;
  readonly cap: CapStyle;

  constructor(opts: StrokeOptions = {}, capacity?: number) {
    super(LINE_STRIDE, capacity);
    this.widthUnit = opts.widthUnit ?? 'world';
    this.cap = opts.cap ?? 'round';
  }

  /** 新增線段；回傳索引。color 為 packColor() 的結果。 */
  add(x0: number, y0: number, x1: number, y1: number, width: number, color: number): number {
    const o = this.alloc();
    this.f32[o] = x0;
    this.f32[o + 1] = y0;
    this.f32[o + 2] = x1;
    this.f32[o + 3] = y1;
    this.f32[o + 4] = width;
    this.u32[o + 5] = color;
    return this.count - 1;
  }

  /** 折線：相鄰點連成線段（pts 為 x0, y0, x1, y1, …）。 */
  addPolyline(pts: ArrayLike<number>, width: number, color: number, closed = false): void {
    const n = pts.length / 2;
    for (let i = 0; i + 1 < n; i++) this.add(pts[2 * i], pts[2 * i + 1], pts[2 * i + 2], pts[2 * i + 3], width, color);
    if (closed && n > 2) this.add(pts[2 * n - 2], pts[2 * n - 1], pts[0], pts[1], width, color);
  }

  get(i: number): { x0: number; y0: number; x1: number; y1: number; width: number; color: number } {
    if (i < 0 || i >= this.count) throw new RangeError('index out of range');
    const o = i * LINE_STRIDE;
    return { x0: this.f32[o], y0: this.f32[o + 1], x1: this.f32[o + 2], y1: this.f32[o + 3], width: this.f32[o + 4], color: this.u32[o + 5] };
  }

  set(i: number, x0: number, y0: number, x1: number, y1: number, width: number, color: number): void {
    if (i < 0 || i >= this.count) throw new RangeError('index out of range');
    const o = i * LINE_STRIDE;
    this.f32[o] = x0;
    this.f32[o + 1] = y0;
    this.f32[o + 2] = x1;
    this.f32[o + 3] = y1;
    this.f32[o + 4] = width;
    this.u32[o + 5] = color;
    this.version++;
  }

  override bounds(): Bounds | null {
    let b: Bounds | null = null;
    for (let i = 0; i < this.count; i++) {
      const o = i * LINE_STRIDE;
      const m = this.widthUnit === 'world' ? this.f32[o + 4] / 2 : 0;
      b = grow(grow(b, this.f32[o], this.f32[o + 1], m), this.f32[o + 2], this.f32[o + 3], m);
    }
    return b;
  }
}

export const CIRCLE_STRIDE = 5; // cx, cy, rOuter, rInner, color

/** 圓與圓環：rInner = 0 為實心圓。 */
export class CircleBatch extends InstanceBatch {
  constructor(capacity?: number) {
    super(CIRCLE_STRIDE, capacity);
  }

  add(cx: number, cy: number, r: number, color: number, rInner = 0): number {
    const o = this.alloc();
    this.f32[o] = cx;
    this.f32[o + 1] = cy;
    this.f32[o + 2] = r;
    this.f32[o + 3] = rInner;
    this.u32[o + 4] = color;
    return this.count - 1;
  }

  override bounds(): Bounds | null {
    let b: Bounds | null = null;
    for (let i = 0; i < this.count; i++) {
      const o = i * CIRCLE_STRIDE;
      b = grow(grow(b, this.f32[o] - this.f32[o + 2], this.f32[o + 1] - this.f32[o + 2]), this.f32[o] + this.f32[o + 2], this.f32[o + 1] + this.f32[o + 2]);
    }
    return b;
  }
}

export const ARC_STRIDE = 7; // cx, cy, r, a0, sweep, width, color

/** 圓弧（描邊）：a0 為起始角、sweep 為掃過的角度（弧度；y 向下的畫面上順時針為正）。 */
export class ArcBatch extends InstanceBatch {
  readonly widthUnit: WidthUnit;
  readonly cap: CapStyle;

  constructor(opts: StrokeOptions = {}, capacity?: number) {
    super(ARC_STRIDE, capacity);
    this.widthUnit = opts.widthUnit ?? 'world';
    this.cap = opts.cap ?? 'round';
  }

  add(cx: number, cy: number, r: number, a0: number, sweep: number, width: number, color: number): number {
    const o = this.alloc();
    this.f32[o] = cx;
    this.f32[o + 1] = cy;
    this.f32[o + 2] = r;
    this.f32[o + 3] = a0;
    this.f32[o + 4] = sweep;
    this.f32[o + 5] = width;
    this.u32[o + 6] = color;
    return this.count - 1;
  }

  override bounds(): Bounds | null {
    let b: Bounds | null = null;
    for (let i = 0; i < this.count; i++) {
      const o = i * ARC_STRIDE;
      const m = this.f32[o + 2] + (this.widthUnit === 'world' ? this.f32[o + 5] / 2 : 0);
      b = grow(grow(b, this.f32[o] - m, this.f32[o + 1] - m), this.f32[o] + m, this.f32[o + 1] + m);
    }
    return b;
  }
}

export const TRI_STRIDE = 3; // x, y, color

/** 填色多邊形：頂點緩衝區＋索引緩衝區（非實例化）。 */
export class TriBatch {
  version = 0;
  private verts = new InstanceBatchView(TRI_STRIDE);
  private idx = new Uint32Array(768);
  indexCount = 0;

  get vertexCount(): number {
    return this.verts.count;
  }

  get vertexData(): Float32Array {
    return this.verts.data;
  }

  get indexData(): Uint32Array {
    return this.idx.subarray(0, this.indexCount);
  }

  /** 以耳切法三角化後加入。outer／holes 為平面座標的環；回傳加入的三角形數。 */
  addPolygon(outer: ArrayLike<number>, color: number, holes: ArrayLike<number>[] = []): number {
    const t = triangulate(outer, holes);
    if (t.indices.length === 0) return 0;
    const base = this.verts.count;
    for (let i = 0; i < t.vertices.length; i += 2) this.verts.push(t.vertices[i], t.vertices[i + 1], color);
    this.pushIndices(t.indices, base);
    this.version++;
    return t.indices.length / 3;
  }

  /** 直接加入三角形（xy 為每 2 個數一個頂點、indices 每 3 個一組）。 */
  addTriangles(xy: ArrayLike<number>, indices: ArrayLike<number>, color: number): void {
    const base = this.verts.count;
    for (let i = 0; i < xy.length; i += 2) this.verts.push(xy[i], xy[i + 1], color);
    this.pushIndices(indices, base);
    this.version++;
  }

  clear(): void {
    this.verts.clear();
    this.indexCount = 0;
    this.version++;
  }

  bounds(): Bounds | null {
    let b: Bounds | null = null;
    const d = this.verts.data;
    for (let i = 0; i < d.length; i += TRI_STRIDE) b = grow(b, d[i], d[i + 1]);
    return b;
  }

  private pushIndices(src: ArrayLike<number>, base: number) {
    if (this.indexCount + src.length > this.idx.length) {
      const next = new Uint32Array(Math.max(this.idx.length * 2, this.indexCount + src.length));
      next.set(this.idx.subarray(0, this.indexCount));
      this.idx = next;
    }
    for (let i = 0; i < src.length; i++) this.idx[this.indexCount++] = base + src[i];
  }
}

/** TriBatch 內部用的頂點緩衝區（顏色打包在第 3 個欄位）。 */
class InstanceBatchView extends InstanceBatch {
  push(x: number, y: number, color: number) {
    const o = this.alloc();
    this.f32[o] = x;
    this.f32[o + 1] = y;
    this.u32[o + 2] = color;
  }
}

export const TEXT_STRIDE = 12; // ax, ay, ox, oy, gw, gh, u0, v0, u1, v1, size, color

export interface TextOptions {
  align?: TextAlign;
  /** 文字大小（單位見 sizeUnit）。 */
  size: number;
}

/** 文字：每個字元一個實例（帶有圖集 UV 的方塊）。 */
export class TextBatch extends InstanceBatch {
  readonly sizeUnit: WidthUnit;

  constructor(
    readonly atlas: GlyphAtlas,
    sizeUnit: WidthUnit = 'world',
    capacity?: number,
  ) {
    super(TEXT_STRIDE, capacity);
    this.sizeUnit = sizeUnit;
  }

  /** 在 (x, y)（基線）加入文字；回傳加入的字元數。 */
  addText(text: string, x: number, y: number, color: number, opts: TextOptions): number {
    const layout = layoutText(this.atlas, text, opts.align);
    for (const g of layout.glyphs) {
      const o = this.alloc();
      this.f32[o] = x;
      this.f32[o + 1] = y;
      this.f32[o + 2] = g.ox;
      this.f32[o + 3] = g.oy;
      this.f32[o + 4] = g.w;
      this.f32[o + 5] = g.h;
      this.f32[o + 6] = g.u0;
      this.f32[o + 7] = g.v0;
      this.f32[o + 8] = g.u1;
      this.f32[o + 9] = g.v1;
      this.f32[o + 10] = opts.size;
      this.u32[o + 11] = color;
    }
    return layout.glyphs.length;
  }

  override bounds(): Bounds | null {
    if (this.sizeUnit === 'screen') {
      let b: Bounds | null = null;
      for (let i = 0; i < this.count; i++) b = grow(b, this.f32[i * TEXT_STRIDE], this.f32[i * TEXT_STRIDE + 1]);
      return b;
    }
    let b: Bounds | null = null;
    for (let i = 0; i < this.count; i++) {
      const o = i * TEXT_STRIDE;
      const s = this.f32[o + 10];
      const x0 = this.f32[o] + this.f32[o + 2] * s;
      const y0 = this.f32[o + 1] + this.f32[o + 3] * s;
      b = grow(grow(b, x0, y0), x0 + this.f32[o + 4] * s, y0 + this.f32[o + 5] * s);
    }
    return b;
  }
}
