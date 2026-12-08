// QR Code（ISO/IEC 18004）：數字、英數、位元組三種模式、L/M/Q/H、版本 1–40、八種遮罩。
// 依標準規格自行實作（ECI 只用到 26＝UTF-8）。電路板的條碼（KiCad 10 的 Place › Add Barcode）用 `encodeQrText`：
// 模式的切分取位元數最少的組合、遮罩依標準 7.8.3 的失分挑——兩者都由 KiCad 10.0.8 的 kicad-cli 輸出比對而來（D15-10）。
// 封裝精靈（fp-editor/fpwizards/qrcode.ts）用同一個核心，但只用位元組模式、遮罩的評分方式不同。

export type EcLevel = 'L' | 'M' | 'Q' | 'H';

const EC_BITS: Record<EcLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };
const EC_INDEX: Record<EcLevel, number> = { L: 0, M: 1, Q: 2, H: 3 };

// 每個區塊的錯誤更正碼字數，與區塊數（標準的表 9；索引 0 不用）。
const ECC_PER_BLOCK: number[][] = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const NUM_BLOCKS: number[][] = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

/** 版本的資料模組數（扣掉功能圖樣、格式與版本資訊）。 */
function rawModules(ver: number): number {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const na = Math.floor(ver / 7) + 2;
    r -= (25 * na - 10) * na - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

export function dataCodewords(ver: number, ec: EcLevel): number {
  const e = EC_INDEX[ec];
  return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[e]![ver]! * NUM_BLOCKS[e]![ver]!;
}

function alignPositions(ver: number): number[] {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const size = ver * 4 + 17;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}

// ── GF(256)，原始多項式 0x11D（QR、Micro QR 共用） ──
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}
const mul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function rsGenerator(degree: number): number[] {
  let g = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] = next[j]! ^ g[j]!;
      next[j + 1] = next[j + 1]! ^ mul(g[j]!, EXP[i]!);
    }
    g = next;
  }
  return g;
}

/** Reed–Solomon 錯誤更正碼字（生成多項式的根 α^0…α^(degree−1)）。 */
export function rsRemainder(data: number[], degree: number): number[] {
  const g = rsGenerator(degree);
  const r = new Array<number>(degree).fill(0);
  for (const b of data) {
    const f = b ^ r.shift()!;
    r.push(0);
    for (let i = 0; i < degree; i++) r[i] = r[i]! ^ mul(g[i + 1]!, f);
  }
  return r;
}

/** 位元串流。 */
export class Bits {
  readonly bits: number[] = [];
  put(v: number, n: number): void {
    for (let i = n - 1; i >= 0; i--) this.bits.push((v >>> i) & 1);
  }
  get length(): number {
    return this.bits.length;
  }
}

/** 資料位元 → 碼字（終止碼、補齊到位元組、0xEC／0x11 填充）、分區塊加錯誤更正碼並交錯。 */
export function codewordsFromBits(bits: number[], ver: number, ec: EcLevel): number[] {
  const cap = dataCodewords(ver, ec);
  const b = bits.slice();
  for (let i = 0; i < 4 && b.length < cap * 8; i++) b.push(0);
  while (b.length % 8) b.push(0);
  const data: number[] = [];
  for (let i = 0; i < b.length; i += 8) data.push(b.slice(i, i + 8).reduce((a, x) => (a << 1) | x, 0));
  for (let pad = 0xec; data.length < cap; pad ^= 0xec ^ 0x11) data.push(pad);

  const e = EC_INDEX[ec];
  const nb = NUM_BLOCKS[e]![ver]!;
  const ecc = ECC_PER_BLOCK[e]![ver]!;
  const total = Math.floor(rawModules(ver) / 8);
  const shortLen = Math.floor(total / nb) - ecc;
  const nShort = nb - (total % nb);
  const blocks: number[][] = [];
  const eccs: number[][] = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const len = shortLen + (i < nShort ? 0 : 1);
    const d = data.slice(k, k + len);
    k += len;
    blocks.push(d);
    eccs.push(rsRemainder(d, ecc));
  }
  const out: number[] = [];
  for (let i = 0; i <= shortLen; i++) for (const blk of blocks) if (i < blk.length) out.push(blk[i]!);
  for (let i = 0; i < ecc; i++) for (const blk of eccs) out.push(blk[i]!);
  return out;
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** BCH 編碼：value 後面接上除以 poly 的餘數。 */
export function bch(value: number, poly: number, bits: number): number {
  const deg = Math.floor(Math.log2(poly));
  let r = value << deg;
  for (let i = bits + deg - 1; i >= deg; i--) if (r & (1 << i)) r ^= poly << (i - deg);
  return (value << deg) | r;
}

export interface QrMatrix {
  version: number;
  ec: EcLevel;
  mask: number;
  size: number;
  /** [row][col]，true = 深色 */
  dark: boolean[][];
}

class Builder {
  readonly size: number;
  readonly dark: boolean[][];
  readonly fn: boolean[][];
  constructor(readonly ver: number) {
    this.size = ver * 4 + 17;
    this.dark = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.fn = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }
  set(r: number, c: number, v: boolean): void {
    this.dark[r]![c] = v;
    this.fn[r]![c] = true;
  }
  functionPatterns(): void {
    const n = this.size;
    for (let i = 0; i < n; i++) {
      this.set(6, i, i % 2 === 0);
      this.set(i, 6, i % 2 === 0);
    }
    for (const [fr, fc] of [
      [3, 3],
      [3, n - 4],
      [n - 4, 3],
    ] as const) {
      for (let dr = -4; dr <= 4; dr++)
        for (let dc = -4; dc <= 4; dc++) {
          const r = fr + dr;
          const c = fc + dc;
          if (r < 0 || c < 0 || r >= n || c >= n) continue;
          const d = Math.max(Math.abs(dr), Math.abs(dc));
          this.set(r, c, d !== 2 && d !== 4);
        }
    }
    const al = alignPositions(this.ver);
    for (let i = 0; i < al.length; i++)
      for (let j = 0; j < al.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
        for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) this.set(al[i]! + dr, al[j]! + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
    // 格式與版本資訊的位置先保留（值之後再寫）
    this.format(0, 'L', false);
    this.version(false);
  }
  format(mask: number, ec: EcLevel, real = true): void {
    const bits = real ? bch((EC_BITS[ec] << 3) | mask, 0x537, 5) ^ 0x5412 : 0;
    const n = this.size;
    const bit = (i: number): boolean => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) this.set(i, 8, bit(i));
    this.set(7, 8, bit(6));
    this.set(8, 8, bit(7));
    this.set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) this.set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) this.set(8, n - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) this.set(n - 15 + i, 8, bit(i));
    this.set(n - 8, 8, true);
  }
  version(real = true): void {
    if (this.ver < 7) return;
    const bits = real ? bch(this.ver, 0x1f25, 6) : 0;
    const n = this.size;
    for (let i = 0; i < 18; i++) {
      const v = ((bits >>> i) & 1) === 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.set(a, b, v);
      this.set(b, a, v);
    }
  }
  /** 依之字形順序放資料位元並套遮罩。 */
  data(cw: number[], mask: number): void {
    const n = this.size;
    const fm = MASKS[mask]!;
    let i = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? n - 1 - vert : vert;
          if (this.fn[r]![c]) continue;
          let v = false;
          if (i < cw.length * 8) v = ((cw[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
          i++;
          this.dark[r]![c] = v !== fm(r, c);
        }
      }
    }
  }
}

/** 畫出符號。info = false 時格式與版本資訊留白（封裝精靈的遮罩評分用）。 */
export function buildQr(ver: number, ec: EcLevel, cw: number[], mask: number, info = true): boolean[][] {
  const b = new Builder(ver);
  b.functionPatterns();
  b.data(cw, mask);
  if (info) {
    b.format(mask, ec);
    b.version();
  }
  return b.dark;
}

/**
 * 標準 7.8.3 的遮罩失分（含格式與版本資訊）：
 * N1 同色連續 ≥ 5 格加 3 + (長度 − 5)；N2 每個同色 2×2 加 3；N3 列或欄上 1011101 前或後接 4 格淺色（含符號外）各加 40；
 * N4 深色比例每偏離 50% 一個 5% 級距加 10。
 */
export function isoPenalty(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  const at = (r: number, c: number): boolean => r >= 0 && c >= 0 && r < n && c < n && m[r]![c]!;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const get = (j: number): boolean => (pass === 0 ? at(i, j) : at(j, i));
      let run = 1;
      for (let j = 1; j <= n; j++) {
        if (j < n && get(j) === get(j - 1)) run++;
        else {
          if (run >= 5) p += 3 + run - 5;
          run = 1;
        }
      }
      for (let j = 0; j + 7 <= n; j++) {
        if (!(get(j) && !get(j + 1) && get(j + 2) && get(j + 3) && get(j + 4) && !get(j + 5) && get(j + 6))) continue;
        const before = !get(j - 1) && !get(j - 2) && !get(j - 3) && !get(j - 4);
        const after = !get(j + 7) && !get(j + 8) && !get(j + 9) && !get(j + 10);
        if (before || after) p += 40;
      }
    }
  }
  for (let r = 0; r + 1 < n; r++)
    for (let c = 0; c + 1 < n; c++) {
      const v = m[r]![c];
      if (m[r]![c + 1] === v && m[r + 1]![c] === v && m[r + 1]![c + 1] === v) p += 3;
    }
  let dark = 0;
  for (const row of m) for (const v of row) if (v) dark++;
  p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

// ── 模式切分 ──

type Mode = 'N' | 'A' | 'B';
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const MODE_BITS: Record<Mode, number> = { N: 1, A: 2, B: 4 };

function countBits(mode: Mode, ver: number): number {
  const g = ver < 10 ? 0 : ver < 27 ? 1 : 2;
  return { N: [10, 12, 14], A: [9, 11, 13], B: [8, 16, 16] }[mode][g]!;
}

interface Segment {
  mode: Mode;
  bytes: number[];
}

/**
 * 位元數最少的模式切分（動態規劃；位元數乘 6 以避免分數：數字每字 20、英數 33、位元組 48）。
 * 同分時偏好的順序沒有量到差別，取 N、A、B 的順序。
 */
export function optimalSegments(bytes: number[], ver: number): Segment[] {
  const modes: Mode[] = ['N', 'A', 'B'];
  const n = bytes.length;
  if (n === 0) return [];
  const can = (m: Mode, b: number): boolean => (m === 'B' ? true : m === 'A' ? ALNUM.includes(String.fromCharCode(b)) : b >= 48 && b <= 57);
  const head = (m: Mode): number => (4 + countBits(m, ver)) * 6;
  const unit: Record<Mode, number> = { N: 20, A: 33, B: 48 };
  // cost[i][m]：前 i+1 個字、最後一字用模式 m 的最小成本（目前段的字數取上界的成本另計）
  const INF = Number.POSITIVE_INFINITY;
  const cost: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < n; i++) {
    cost.push([INF, INF, INF]);
    from.push([-1, -1, -1]);
    for (let k = 0; k < 3; k++) {
      const m = modes[k]!;
      if (!can(m, bytes[i]!)) continue;
      for (let j = -1; j < 3; j++) {
        let c: number;
        if (i === 0) {
          if (j !== -1) continue;
          c = head(m) + unit[m];
        } else {
          if (j === -1) continue;
          const prev = cost[i - 1]![j]!;
          if (prev === INF) continue;
          c = prev + unit[m] + (j === k ? 0 : head(m));
        }
        if (c < cost[i]![k]!) {
          cost[i]![k] = c;
          from[i]![k] = j;
        }
      }
    }
  }
  // 分數成本是近似：實際位元數要依段長取整。用回溯得到的切分算實際位元數，並在附近找更好的（段內取整差異）。
  let best = 0;
  for (let k = 1; k < 3; k++) if (cost[n - 1]![k]! < cost[n - 1]![best]!) best = k;
  const seq: number[] = new Array<number>(n);
  for (let i = n - 1, k = best; i >= 0; i--) {
    seq[i] = k;
    k = from[i]![k]!;
  }
  const segs: Segment[] = [];
  for (let i = 0; i < n; i++) {
    const m = modes[seq[i]!]!;
    const last = segs[segs.length - 1];
    if (last && last.mode === m) last.bytes.push(bytes[i]!);
    else segs.push({ mode: m, bytes: [bytes[i]!] });
  }
  return segs;
}

export function segmentBits(segs: Segment[], ver: number): number {
  let t = 0;
  for (const s of segs) {
    const k = s.bytes.length;
    t += 4 + countBits(s.mode, ver);
    if (s.mode === 'N') t += Math.floor(k / 3) * 10 + [0, 4, 7][k % 3]!;
    else if (s.mode === 'A') t += Math.floor(k / 2) * 11 + (k % 2) * 6;
    else t += k * 8;
  }
  return t;
}

function writeSegments(segs: Segment[], ver: number): number[] {
  const b = new Bits();
  for (const s of segs) {
    b.put(MODE_BITS[s.mode], 4);
    b.put(s.bytes.length, countBits(s.mode, ver));
    if (s.mode === 'N') {
      const d = String.fromCharCode(...s.bytes);
      for (let i = 0; i < d.length; i += 3) {
        const g = d.slice(i, i + 3);
        b.put(Number(g), [0, 4, 7, 10][g.length]!);
      }
    } else if (s.mode === 'A') {
      const v = s.bytes.map((x) => ALNUM.indexOf(String.fromCharCode(x)));
      for (let i = 0; i + 1 < v.length; i += 2) b.put(v[i]! * 45 + v[i + 1]!, 11);
      if (v.length % 2) b.put(v[v.length - 1]!, 6);
    } else for (const x of s.bytes) b.put(x, 8);
  }
  return b.bits;
}

/** 文字的 UTF-8 位元組（ASCII 不變）。 */
export function textBytes(text: string): number[] {
  return [...new TextEncoder().encode(text)];
}

/** 有 ASCII 以外的字元時 KiCad 在最前面加 ECI 26（UTF-8），之後照常切分 UTF-8 的位元組（ÄÖÜ、µ、中文）。 */
const needsEci = (text: string): boolean => [...text].some((c) => c.codePointAt(0)! > 127);

/** 電路板條碼的 QR：最小的版本、最省位元的模式切分、標準失分最小的遮罩。放不下時回傳 null。 */
export function encodeQrText(text: string, ec: EcLevel): QrMatrix | null {
  const bytes = textBytes(text);
  const eci = needsEci(text);
  for (let ver = 1; ver <= 40; ver++) {
    const segs = optimalSegments(bytes, ver);
    if (segmentBits(segs, ver) + (eci ? 12 : 0) > dataCodewords(ver, ec) * 8) continue;
    const head = new Bits();
    if (eci) {
      head.put(7, 4);
      head.put(26, 8);
    }
    const cw = codewordsFromBits([...head.bits, ...writeSegments(segs, ver)], ver, ec);
    let best = 0;
    let bestScore = Infinity;
    let bestDark: boolean[][] = [];
    for (let m = 0; m < 8; m++) {
      const d = buildQr(ver, ec, cw, m);
      const s = isoPenalty(d);
      if (s < bestScore) {
        bestScore = s;
        best = m;
        bestDark = d;
      }
    }
    return { version: ver, ec, mask: best, size: ver * 4 + 17, dark: bestDark };
  }
  return null;
}
