// Zstandard 解壓（依 RFC 8878 規格自行實作）：KiCad 9 起把內嵌檔案（3D 模型、字型、資料表）用 zstd 壓縮後以 base64
// 存在 `(embedded_files (file … (data |…|)))`。瀏覽器的 DecompressionStream 不支援 zstd（Chromium 147 實測只有
// gzip／deflate／deflate-raw），所以自己解。
// 範圍：多個 frame、skippable frame、Raw／RLE／Compressed block、Huffman 文字（單流與四流、沿用前一個樹）、
// 序列的預設／RLE／FSE／沿用表、重複 offset。不支援字典（Dictionary_ID 不是 0 時丟錯；KiCad 不用字典），
// 不驗證 Content_Checksum（XXH64）。資料損壞時丟 ZstdError，不會無限迴圈或寫出界。

export class ZstdError extends Error {
  constructor(message: string) {
    super(`zstd: ${message}`);
  }
}

const FRAME_MAGIC = 0xfd2fb528;
/** 解壓後的大小上限（防止惡意資料讓記憶體爆掉）。 */
const MAX_OUTPUT = 1 << 30;

/** 輸出緩衝（依需要加倍）。 */
class Output {
  buf: Uint8Array;
  len = 0;
  constructor(cap: number) {
    this.buf = new Uint8Array(Math.max(cap, 1024));
  }
  ensure(n: number): void {
    const need = this.len + n;
    if (need > MAX_OUTPUT) throw new ZstdError('output too large');
    if (need <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < need) cap *= 2;
    const b = new Uint8Array(Math.min(cap, MAX_OUTPUT));
    b.set(this.buf.subarray(0, this.len));
    this.buf = b;
  }
  append(src: Uint8Array): void {
    this.ensure(src.length);
    this.buf.set(src, this.len);
    this.len += src.length;
  }
  fill(byte: number, n: number): void {
    this.ensure(n);
    this.buf.fill(byte, this.len, this.len + n);
    this.len += n;
  }
  /** 從目前位置往回 `offset` 位元組複製 `n` 個（可以重疊）。 */
  match(offset: number, n: number): void {
    if (offset <= 0 || offset > this.len) throw new ZstdError('offset out of range');
    this.ensure(n);
    const b = this.buf;
    let from = this.len - offset;
    let to = this.len;
    if (offset >= n) b.copyWithin(to, from, from + n);
    else for (const end = to + n; to < end; ) b[to++] = b[from++]!;
    this.len += n;
  }
}

/** 由後往前讀的位元流（Huffman 與 FSE 的資料）：最後一個位元組最高的 1 是結束記號。讀到開頭之前的位元都是 0。 */
class BackBits {
  /** 還沒讀的位元數（可以變成負數＝讀過頭）。 */
  pos: number;
  constructor(
    private src: Uint8Array,
    private start: number,
    end: number,
  ) {
    if (end <= start || end > src.length) throw new ZstdError('bad bitstream size');
    const last = src[end - 1]!;
    if (last === 0) throw new ZstdError('bitstream end mark missing');
    this.pos = (end - 1 - start) * 8 + (31 - Math.clz32(last));
  }
  read(n: number): number {
    if (n === 0) return 0;
    this.pos -= n;
    return this.bits(this.pos, n);
  }
  peek(n: number): number {
    return this.bits(this.pos - n, n);
  }
  skip(n: number): void {
    this.pos -= n;
  }
  /** 第 at 位元起 n 個位元（第 0 位元＝第一個位元組的最低位）；n ≤ 31。 */
  private bits(at: number, n: number): number {
    let shift = 0;
    if (at < 0) {
      shift = -at;
      n -= shift;
      if (n <= 0) return 0;
      at = 0;
    }
    let v = 0;
    let got = 0;
    while (got < n) {
      const off = at & 7;
      const take = Math.min(8 - off, n - got);
      v += ((this.src[this.start + (at >> 3)]! >> off) & ((1 << take) - 1)) * 2 ** got;
      got += take;
      at += take;
    }
    return v * 2 ** shift;
  }
}

/** FSE 解碼表：每個狀態的符號、要讀的位元數、下一個狀態的基準。 */
interface Fse {
  log: number;
  sym: Uint8Array;
  nb: Uint8Array;
  base: Int32Array;
}

/** 由正規化機率建表（RFC 8878 §4.1.1）。機率 -1 表示「小於 1」，放在表的最後面。 */
function buildFse(norm: readonly number[], log: number): Fse {
  const size = 1 << log;
  const sym = new Uint8Array(size);
  const nb = new Uint8Array(size);
  const base = new Int32Array(size);
  const next = new Int32Array(norm.length);
  let high = size - 1;
  for (let s = 0; s < norm.length; s++) {
    if (norm[s] === -1) {
      if (high < 0) throw new ZstdError('bad FSE distribution');
      sym[high--] = s;
      next[s] = 1;
    } else next[s] = norm[s]!;
  }
  const step = (size >> 1) + (size >> 3) + 3;
  const mask = size - 1;
  let p = 0;
  for (let s = 0; s < norm.length; s++) {
    for (let i = 0; i < norm[s]!; i++) {
      sym[p] = s;
      do p = (p + step) & mask;
      while (p > high);
    }
  }
  if (p !== 0) throw new ZstdError('bad FSE distribution');
  for (let i = 0; i < size; i++) {
    const s = sym[i]!;
    const ns = next[s]++;
    if (ns <= 0) throw new ZstdError('bad FSE distribution');
    const b = log - (31 - Math.clz32(ns));
    nb[i] = b;
    base[i] = (ns << b) - size;
  }
  return { log, sym, nb, base };
}

/** 只有一個符號的表（RLE 模式）。 */
const rleFse = (s: number): Fse => ({ log: 0, sym: Uint8Array.of(s), nb: Uint8Array.of(0), base: Int32Array.of(0) });

/** 讀 FSE 表的描述（由前往後的位元流，RFC 8878 §4.1.1）；回傳表與用掉的位元組數。 */
function readFse(src: Uint8Array, start: number, end: number, maxLog: number, maxSym: number): { fse: Fse; bytes: number } {
  let bit = start * 8;
  const limit = end * 8;
  const peek = (n: number): number => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const at = bit + i;
      if (at < limit && (src[at >> 3]! >> (at & 7)) & 1) v += 2 ** i;
    }
    return v;
  };
  const read = (n: number): number => {
    const v = peek(n);
    bit += n;
    return v;
  };
  const log = read(4) + 5;
  if (log > maxLog) throw new ZstdError('FSE accuracy too large');
  let remaining = (1 << log) + 1;
  let threshold = 1 << log;
  let nbBits = log + 1;
  const norm: number[] = [];
  let prev0 = false;
  while (remaining > 1) {
    if (bit > limit) throw new ZstdError('FSE table truncated');
    if (prev0) {
      let n0 = norm.length;
      while (peek(16) === 0xffff) {
        n0 += 24;
        bit += 16;
      }
      while (peek(2) === 3) {
        n0 += 3;
        bit += 2;
      }
      n0 += read(2);
      if (n0 > maxSym + 1) throw new ZstdError('FSE symbol out of range');
      while (norm.length < n0) norm.push(0);
    }
    if (norm.length > maxSym) throw new ZstdError('FSE symbol out of range');
    const max = 2 * threshold - 1 - remaining;
    let count: number;
    const low = peek(nbBits - 1);
    if (low < max) {
      count = low;
      bit += nbBits - 1;
    } else {
      count = peek(nbBits);
      if (count >= threshold) count -= max;
      bit += nbBits;
    }
    count--;
    remaining -= count < 0 ? -count : count;
    norm.push(count);
    prev0 = count === 0;
    while (remaining < threshold) {
      nbBits--;
      threshold >>= 1;
    }
  }
  if (remaining !== 1 || bit > limit) throw new ZstdError('bad FSE table');
  return { fse: buildFse(norm, log), bytes: Math.ceil(bit / 8) - start };
}

/** Huffman 解碼表：用 maxBits 位元查表得到符號與實際長度。 */
interface Huf {
  maxBits: number;
  sym: Uint8Array;
  nb: Uint8Array;
}

/** 讀 Huffman 樹的描述（RFC 8878 §4.2.1）；回傳表與用掉的位元組數。 */
function readHuffman(src: Uint8Array, p: number, end: number): { huf: Huf; bytes: number } {
  const hb = src[p]!;
  const w: number[] = [];
  let bytes: number;
  if (hb < 128) {
    // 權重以 FSE 壓縮：hb 是壓縮後的大小；兩個狀態交錯解碼直到位元流讀完
    const s = p + 1;
    const e = s + hb;
    if (e > end) throw new ZstdError('Huffman weights truncated');
    const { fse, bytes: tb } = readFse(src, s, e, 6, 255);
    const br = new BackBits(src, s + tb, e);
    let s1 = br.read(fse.log);
    let s2 = br.read(fse.log);
    for (;;) {
      if (w.length > 254) throw new ZstdError('too many Huffman weights');
      w.push(fse.sym[s1]!);
      s1 = fse.base[s1]! + br.read(fse.nb[s1]!);
      if (br.pos < 0) {
        w.push(fse.sym[s2]!);
        break;
      }
      w.push(fse.sym[s2]!);
      s2 = fse.base[s2]! + br.read(fse.nb[s2]!);
      if (br.pos < 0) {
        w.push(fse.sym[s1]!);
        break;
      }
    }
    if (w.length > 255) throw new ZstdError('too many Huffman weights');
    bytes = 1 + hb;
  } else {
    const n = hb - 127;
    bytes = 1 + Math.ceil(n / 2);
    if (p + bytes > end) throw new ZstdError('Huffman weights truncated');
    for (let i = 0; i < n; i++) {
      const b = src[p + 1 + (i >> 1)]!;
      w.push(i & 1 ? b & 15 : b >> 4);
    }
  }
  // 最後一個符號的權重不寫出：補到 2 的次方
  let total = 0;
  for (const x of w) {
    if (x > 11) throw new ZstdError('bad Huffman weight');
    if (x > 0) total += 1 << (x - 1);
  }
  if (total === 0) throw new ZstdError('empty Huffman tree');
  const maxBits = 32 - Math.clz32(total);
  if (maxBits > 11) throw new ZstdError('Huffman code too long');
  const rest = (1 << maxBits) - total;
  if (rest & (rest - 1)) throw new ZstdError('bad Huffman weights');
  w.push(32 - Math.clz32(rest));
  const size = 1 << maxBits;
  const sym = new Uint8Array(size);
  const nb = new Uint8Array(size);
  let at = 0;
  for (let weight = 1; weight <= maxBits; weight++) {
    for (let s = 0; s < w.length; s++) {
      if (w[s] !== weight) continue;
      const n = 1 << (weight - 1);
      sym.fill(s, at, at + n);
      nb.fill(maxBits + 1 - weight, at, at + n);
      at += n;
    }
  }
  if (at !== size) throw new ZstdError('bad Huffman weights');
  return { huf: { maxBits, sym, nb }, bytes };
}

function huffmanStream(src: Uint8Array, start: number, end: number, huf: Huf, out: Uint8Array, o: number, n: number): void {
  const br = new BackBits(src, start, end);
  const { maxBits, sym, nb } = huf;
  for (let i = 0; i < n; i++) {
    const v = br.peek(maxBits);
    out[o + i] = sym[v]!;
    br.skip(nb[v]!);
  }
  if (br.pos !== 0) throw new ZstdError('Huffman stream size mismatch');
}

// 序列的長度碼（RFC 8878 §3.1.1.3.2.1.1）：基準值與額外位元數
const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539,
];
const ML_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];

// 預設分佈（RFC 8878 §3.1.1.3.2.2）
const LL_DEFAULT = buildFse([4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1], 6);
const ML_DEFAULT = buildFse([1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1], 6);
const OF_DEFAULT = buildFse([1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1], 5);

/** 同一個 frame 內跨 block 沿用的狀態。 */
interface FrameState {
  huf: Huf | null;
  ll: Fse | null;
  of: Fse | null;
  ml: Fse | null;
  rep: [number, number, number];
}

function readLiterals(src: Uint8Array, p: number, end: number, st: FrameState): { lits: Uint8Array; next: number } {
  const b0 = src[p]!;
  const type = b0 & 3;
  const sf = (b0 >> 2) & 3;
  if (type === 0 || type === 1) {
    let size: number;
    let hl: number;
    if ((sf & 1) === 0) {
      size = b0 >> 3;
      hl = 1;
    } else if (sf === 1) {
      size = (b0 >> 4) + (src[p + 1]! << 4);
      hl = 2;
    } else {
      size = (b0 >> 4) + (src[p + 1]! << 4) + (src[p + 2]! << 12);
      hl = 3;
    }
    const q = p + hl;
    if (type === 0) {
      if (q + size > end) throw new ZstdError('literals truncated');
      return { lits: src.subarray(q, q + size), next: q + size };
    }
    if (q + 1 > end) throw new ZstdError('literals truncated');
    return { lits: new Uint8Array(size).fill(src[q]!), next: q + 1 };
  }
  let regen: number;
  let comp: number;
  let hl: number;
  if (sf <= 1) {
    hl = 3;
    const v = b0 | (src[p + 1]! << 8) | (src[p + 2]! << 16);
    regen = (v >> 4) & 0x3ff;
    comp = (v >> 14) & 0x3ff;
  } else if (sf === 2) {
    hl = 4;
    const v = (b0 | (src[p + 1]! << 8) | (src[p + 2]! << 16) | (src[p + 3]! << 24)) >>> 0;
    regen = (v >>> 4) & 0x3fff;
    comp = (v >>> 18) & 0x3fff;
  } else {
    hl = 5;
    const v = b0 + src[p + 1]! * 2 ** 8 + src[p + 2]! * 2 ** 16 + src[p + 3]! * 2 ** 24 + src[p + 4]! * 2 ** 32;
    regen = Math.floor(v / 16) % 2 ** 18;
    comp = Math.floor(v / 2 ** 22) % 2 ** 18;
  }
  let q = p + hl;
  const e = q + comp;
  if (e > end) throw new ZstdError('literals truncated');
  if (type === 2) {
    const h = readHuffman(src, q, e);
    st.huf = h.huf;
    q += h.bytes;
  } else if (!st.huf) throw new ZstdError('treeless literals without a previous tree');
  const huf = st.huf!;
  const lits = new Uint8Array(regen);
  if (sf === 0) huffmanStream(src, q, e, huf, lits, 0, regen);
  else {
    if (q + 6 > e) throw new ZstdError('literals jump table truncated');
    const s1 = src[q]! | (src[q + 1]! << 8);
    const s2 = src[q + 2]! | (src[q + 3]! << 8);
    const s3 = src[q + 4]! | (src[q + 5]! << 8);
    q += 6;
    const per = Math.floor((regen + 3) / 4);
    if (q + s1 + s2 + s3 > e || 3 * per > regen) throw new ZstdError('bad literals streams');
    huffmanStream(src, q, q + s1, huf, lits, 0, per);
    huffmanStream(src, q + s1, q + s1 + s2, huf, lits, per, per);
    huffmanStream(src, q + s1 + s2, q + s1 + s2 + s3, huf, lits, 2 * per, per);
    huffmanStream(src, q + s1 + s2 + s3, e, huf, lits, 3 * per, regen - 3 * per);
  }
  return { lits, next: e };
}

function seqTable(mode: number, src: Uint8Array, p: number, end: number, def: Fse, prev: Fse | null, maxLog: number, maxSym: number): { fse: Fse; bytes: number } {
  if (mode === 0) return { fse: def, bytes: 0 };
  if (mode === 1) {
    if (p >= end || src[p]! > maxSym) throw new ZstdError('bad RLE symbol');
    return { fse: rleFse(src[p]!), bytes: 1 };
  }
  if (mode === 2) return readFse(src, p, end, maxLog, maxSym);
  if (!prev) throw new ZstdError('repeat table without a previous table');
  return { fse: prev, bytes: 0 };
}

function compressedBlock(src: Uint8Array, p: number, end: number, st: FrameState, out: Output): void {
  const { lits, next } = readLiterals(src, p, end, st);
  let q = next;
  if (q >= end) throw new ZstdError('sequences section missing');
  let nSeq = src[q++]!;
  if (nSeq === 0) {
    out.append(lits);
    return;
  }
  if (nSeq >= 128) {
    if (nSeq < 255) nSeq = ((nSeq - 128) << 8) + src[q++]!;
    else {
      nSeq = src[q]! + (src[q + 1]! << 8) + 0x7f00;
      q += 2;
    }
  }
  const modes = src[q++]!;
  if (modes & 3) throw new ZstdError('reserved bits set');
  const ll = seqTable(modes >> 6, src, q, end, LL_DEFAULT, st.ll, 9, 35);
  q += ll.bytes;
  const of = seqTable((modes >> 4) & 3, src, q, end, OF_DEFAULT, st.of, 8, 31);
  q += of.bytes;
  const ml = seqTable((modes >> 2) & 3, src, q, end, ML_DEFAULT, st.ml, 9, 52);
  q += ml.bytes;
  st.ll = ll.fse;
  st.of = of.fse;
  st.ml = ml.fse;
  const L = ll.fse;
  const O = of.fse;
  const M = ml.fse;
  const br = new BackBits(src, q, end);
  let sL = br.read(L.log);
  let sO = br.read(O.log);
  let sM = br.read(M.log);
  const rep = st.rep;
  let lp = 0;
  for (let i = 0; i < nSeq; i++) {
    const oc = O.sym[sO]!;
    const lc = L.sym[sL]!;
    const mc = M.sym[sM]!;
    if (oc > 31 || lc > 35 || mc > 52) throw new ZstdError('bad sequence code');
    const ov = 2 ** oc + br.read(oc);
    const mlen = ML_BASE[mc]! + br.read(ML_BITS[mc]!);
    const llen = LL_BASE[lc]! + br.read(LL_BITS[lc]!);
    let offset: number;
    if (ov > 3) {
      offset = ov - 3;
      rep[2] = rep[1];
      rep[1] = rep[0];
      rep[0] = offset;
    } else {
      // 重複 offset：文字長度為 0 時索引往後移一個，第 4 個是「最近的 offset − 1」
      const k = llen === 0 ? ov + 1 : ov;
      if (k === 1) offset = rep[0];
      else if (k === 2) {
        offset = rep[1];
        rep[1] = rep[0];
        rep[0] = offset;
      } else {
        offset = k === 3 ? rep[2] : rep[0] - 1;
        rep[2] = rep[1];
        rep[1] = rep[0];
        rep[0] = offset;
      }
    }
    if (i < nSeq - 1) {
      sL = L.base[sL]! + br.read(L.nb[sL]!);
      sM = M.base[sM]! + br.read(M.nb[sM]!);
      sO = O.base[sO]! + br.read(O.nb[sO]!);
    }
    if (lp + llen > lits.length) throw new ZstdError('literal length out of range');
    out.append(lits.subarray(lp, lp + llen));
    lp += llen;
    out.match(offset, mlen);
  }
  if (br.pos !== 0) throw new ZstdError('sequence stream size mismatch');
  out.append(lits.subarray(lp));
}

const u32 = (src: Uint8Array, p: number): number => (src[p]! | (src[p + 1]! << 8) | (src[p + 2]! << 16) | (src[p + 3]! << 24)) >>> 0;

/** 資料是否以 zstd frame 開頭。 */
export function isZstd(src: Uint8Array): boolean {
  return src.length >= 4 && u32(src, 0) === FRAME_MAGIC;
}

/** 解壓一或多個連續的 zstd frame（中間可以有 skippable frame）。 */
export function zstdDecompress(src: Uint8Array): Uint8Array {
  const out = new Output(src.length * 4);
  let p = 0;
  if (src.length < 4) throw new ZstdError('input too short');
  while (p < src.length) {
    if (p + 4 > src.length) throw new ZstdError('truncated frame');
    const magic = u32(src, p);
    p += 4;
    if ((magic & 0xfffffff0) >>> 0 === 0x184d2a50) {
      if (p + 4 > src.length) throw new ZstdError('truncated skippable frame');
      p += 4 + u32(src, p);
      continue;
    }
    if (magic !== FRAME_MAGIC) throw new ZstdError('not a zstd frame');
    const fhd = src[p++]!;
    if (fhd & 8) throw new ZstdError('reserved bit set');
    const fcsFlag = fhd >> 6;
    const single = (fhd >> 5) & 1;
    const hasChecksum = (fhd >> 2) & 1;
    if (!single) p++; // Window_Descriptor：整段都留在記憶體，不需要視窗大小
    const dictBytes = [0, 1, 2, 4][fhd & 3]!;
    let dict = 0;
    for (let i = 0; i < dictBytes; i++) dict += src[p + i]! * 2 ** (8 * i);
    p += dictBytes;
    if (dict !== 0) throw new ZstdError('dictionaries are not supported');
    const fcsBytes = fcsFlag === 0 ? single : [0, 2, 4, 8][fcsFlag]!;
    let fcs = 0;
    for (let i = 0; i < fcsBytes; i++) fcs += src[p + i]! * 2 ** (8 * i);
    if (fcsBytes === 2) fcs += 256;
    p += fcsBytes;
    if (fcsBytes && fcs > MAX_OUTPUT) throw new ZstdError('output too large');
    if (fcsBytes) out.ensure(fcs);
    const st: FrameState = { huf: null, ll: null, of: null, ml: null, rep: [1, 4, 8] };
    for (;;) {
      if (p + 3 > src.length) throw new ZstdError('truncated block header');
      const h = src[p]! | (src[p + 1]! << 8) | (src[p + 2]! << 16);
      p += 3;
      const last = h & 1;
      const type = (h >> 1) & 3;
      const size = h >>> 3;
      if (type === 0) {
        if (p + size > src.length) throw new ZstdError('truncated raw block');
        out.append(src.subarray(p, p + size));
        p += size;
      } else if (type === 1) {
        if (p >= src.length) throw new ZstdError('truncated RLE block');
        out.fill(src[p]!, size);
        p += 1;
      } else if (type === 2) {
        if (p + size > src.length) throw new ZstdError('truncated compressed block');
        compressedBlock(src, p, p + size, st, out);
        p += size;
      } else throw new ZstdError('reserved block type');
      if (last) break;
    }
    if (hasChecksum) p += 4;
  }
  return out.buf.slice(0, out.len);
}
