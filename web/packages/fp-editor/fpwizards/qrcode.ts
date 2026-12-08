// QR Code 編碼（ISO/IEC 18004）：位元組模式、L/M/Q/H、版本 1–40、八種遮罩。供 2D Barcode QRCode 精靈使用。
// 依標準規格自行實作；遮罩的挑選方式由 KiCad 10.0.8 精靈的輸出比對而來（見 lostPoints）。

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

// ── GF(256)，原始多項式 0x11D ──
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

function rsRemainder(data: number[], degree: number): number[] {
  const g = rsGenerator(degree);
  const r = new Array<number>(degree).fill(0);
  for (const b of data) {
    const f = b ^ r.shift()!;
    r.push(0);
    for (let i = 0; i < degree; i++) r[i] = r[i]! ^ mul(g[i + 1]!, f);
  }
  return r;
}

/** 位元組模式的資料位元。 */
function byteSegment(bytes: Uint8Array, ver: number): number[] {
  const bits: number[] = [];
  const put = (v: number, n: number): void => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, ver < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  return bits;
}

export function fitsVersion(bytes: Uint8Array, ver: number, ec: EcLevel): boolean {
  return 4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= dataCodewords(ver, ec) * 8;
}

/** 資料與錯誤更正碼字（已交錯）。 */
function codewords(bytes: Uint8Array, ver: number, ec: EcLevel): number[] {
  const cap = dataCodewords(ver, ec);
  const bits = byteSegment(bytes, ver);
  for (let i = 0; i < 4 && bits.length < cap * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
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
  for (let i = 0; i <= shortLen; i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ecc; i++) for (const b of eccs) out.push(b[i]!);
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

function bch(value: number, poly: number, bits: number): number {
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

/**
 * 遮罩的失分。KiCad 10.0.8 的 QR 精靈不是用標準 7.8.3 的規則挑遮罩（用標準規則時 13 種輸出有 10 種不同）；
 * 由輸出比對出來、13 種都相符的規則：
 * - 每格的 8 個鄰格（3×3）中同色數 s > 5 時加 3 + (s − 5)；
 * - 每個同色的 2×2 加 3；
 * - 列或欄上每個 1011101 加 40（不看兩側是否留白）；
 * - 深色比例：|100·深色/總數 − 50| / 5 × 10（不取整）；
 * 評分時格式與版本資訊留白（全淺色），失分相同時取編號小的遮罩。
 */
export function lostPoints(m: boolean[][]): number {
  const n = m.length;
  let lost = 0;
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const v = m[r]![c];
      let same = 0;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && cc >= 0 && rr < n && cc < n && m[rr]![cc] === v) same++;
        }
      if (same > 5) lost += 3 + same - 5;
    }
  for (let r = 0; r + 1 < n; r++)
    for (let c = 0; c + 1 < n; c++) {
      const v = m[r]![c];
      if (m[r]![c + 1] === v && m[r + 1]![c] === v && m[r + 1]![c + 1] === v) lost += 3;
    }
  const pat = [true, false, true, true, true, false, true];
  for (let r = 0; r < n; r++) for (let c = 0; c + 6 < n; c++) if (pat.every((p, k) => m[r]![c + k] === p)) lost += 40;
  for (let c = 0; c < n; c++) for (let r = 0; r + 6 < n; r++) if (pat.every((p, k) => m[r + k]![c] === p)) lost += 40;
  let dark = 0;
  for (const row of m) for (const v of row) if (v) dark++;
  return lost + (Math.abs((100 * dark) / n / n - 50) / 5) * 10;
}

function build(ver: number, ec: EcLevel, cw: number[], mask: number, info: boolean): Builder {
  const b = new Builder(ver);
  b.functionPatterns();
  b.data(cw, mask);
  if (info) {
    b.format(mask, ec);
    b.version();
  }
  return b;
}

function pickMask(ver: number, ec: EcLevel, cw: number[]): number {
  let best = 0;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const s = lostPoints(build(ver, ec, cw, m, false).dark);
    if (s < bestScore) {
      bestScore = s;
      best = m;
    }
  }
  return best;
}

/** 編碼。version = 0 時取放得下的最小版本；放不下時回傳 null。mask 未指定時依 lostPoints 挑。 */
export function encodeQr(bytes: Uint8Array, ec: EcLevel, version = 0, mask?: number): QrMatrix | null {
  let ver = version;
  if (ver === 0) {
    for (ver = 1; ver <= 40 && !fitsVersion(bytes, ver, ec); ver++);
    if (ver > 40) return null;
  } else if (ver < 1 || ver > 40 || !fitsVersion(bytes, ver, ec)) return null;
  const cw = codewords(bytes, ver, ec);
  const m = mask ?? pickMask(ver, ec, cw);
  const b = build(ver, ec, cw, m, true);
  return { version: ver, ec, mask: m, size: b.size, dark: b.dark };
}
