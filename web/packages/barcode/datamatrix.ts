// Data Matrix ECC 200（ISO/IEC 16022）：依標準自行實作。
// - 編碼：ASCII、C40、Text、X12、EDIFACT、Base256 之間取碼字最少的組合（最短路徑；各模式的成本與結尾規則見 encodeMinimal，
//   兩趟的選法見 encodeDataMatrix）；
// - 尺寸：24 種正方形與 6 種長方形，取容量放得下的最小者（容量相同時正方形在前）；
// - Reed–Solomon：GF(256)、原始多項式 0x12D、生成多項式的根 α^1…α^n；大符號分區塊交錯；
// - 擺放：標準 Annex F 的演算法，再切成資料區、加上 L 形尋找圖樣與時序邊。
// 尺寸與編碼的選法由 KiCad 10.0.8 的 kicad-cli 輸出比對而來（D15-10）。

// ── 符號尺寸 ──
interface DmSize {
  rows: number;
  cols: number;
  /** 資料區（不含尋找圖樣）的列數、欄數 */
  rr: number;
  rc: number;
  data: number;
  ecc: number;
  blocks: number;
}
const sq = (n: number, r: number, data: number, ecc: number, blocks = 1): DmSize => ({ rows: n, cols: n, rr: r, rc: r, data, ecc, blocks });
const SIZES: DmSize[] = [
  sq(10, 8, 3, 5),
  sq(12, 10, 5, 7),
  { rows: 8, cols: 18, rr: 6, rc: 16, data: 5, ecc: 7, blocks: 1 },
  sq(14, 12, 8, 10),
  { rows: 8, cols: 32, rr: 6, rc: 14, data: 10, ecc: 11, blocks: 1 },
  sq(16, 14, 12, 12),
  { rows: 12, cols: 26, rr: 10, rc: 24, data: 16, ecc: 14, blocks: 1 },
  sq(18, 16, 18, 14),
  sq(20, 18, 22, 18),
  { rows: 12, cols: 36, rr: 10, rc: 16, data: 22, ecc: 18, blocks: 1 },
  sq(22, 20, 30, 20),
  { rows: 16, cols: 36, rr: 14, rc: 16, data: 32, ecc: 24, blocks: 1 },
  sq(24, 22, 36, 24),
  sq(26, 24, 44, 28),
  { rows: 16, cols: 48, rr: 14, rc: 22, data: 49, ecc: 28, blocks: 1 },
  sq(32, 14, 62, 36),
  sq(36, 16, 86, 42),
  sq(40, 18, 114, 48),
  sq(44, 20, 144, 56),
  sq(48, 22, 174, 68),
  sq(52, 24, 204, 84, 2),
  sq(64, 14, 280, 112, 2),
  sq(72, 16, 368, 144, 4),
  sq(80, 18, 456, 192, 4),
  sq(88, 20, 576, 224, 4),
  sq(96, 22, 696, 272, 4),
  sq(104, 24, 816, 336, 6),
  sq(120, 18, 1050, 408, 6),
  sq(132, 20, 1304, 496, 8),
  sq(144, 22, 1558, 620, 10),
];
const CAPACITIES = SIZES.map((s) => s.data);
const minCapacity = (n: number): number => CAPACITIES.find((c) => c >= n) ?? CAPACITIES[CAPACITIES.length - 1]!;

// ── 字元集 ──
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isExt = (c: number): boolean => c >= 128;
const nativeC40 = (c: number): boolean => c === 32 || isDigit(c) || (c >= 65 && c <= 90);
const inX12 = (c: number): boolean => c === 13 || c === 42 || c === 62 || nativeC40(c);
const inEdf = (c: number): boolean => c >= 32 && c <= 94;

const enum Mode {
  ASCII,
  C40,
  TEXT,
  X12,
  EDF,
  B256,
}

/** C40／Text 的值：shift 組（0、1、2；3 = 基本組）與組內的值。 */
function c40Value(c: number, text: boolean): [number, number] {
  if (c === 32) return [3, 3];
  if (isDigit(c)) return [3, c - 48 + 4];
  if (!text && c >= 65 && c <= 90) return [3, c - 65 + 14];
  if (text && c >= 97 && c <= 122) return [3, c - 97 + 14];
  if (c <= 31) return [0, c];
  if (c >= 33 && c <= 47) return [1, c - 33];
  if (c >= 58 && c <= 64) return [1, c - 58 + 15];
  if (c >= 91 && c <= 95) return [1, c - 91 + 22];
  // shift 3：C40 是 ` a–z { | } ~ DEL，Text 是 ` A–Z { | } ~ DEL（各 0–31）
  if (text && c >= 65 && c <= 90) return [2, c - 64];
  return [2, c - 96];
}

/** 一個字在 C40／Text 裡的值序列（含 shift 與 Upper Shift）。 */
function c40Values(c: number, text: boolean): number[] {
  if (isExt(c)) {
    const [s, v] = c40Value(c - 128, text);
    return s === 3 ? [1, 30, v] : [1, 30, s, v];
  }
  const [s, v] = c40Value(c, text);
  return s === 3 ? [v] : [s, v];
}

/** 從 from 起湊滿整數個 C40 三元組（或在結尾剩兩個值）要用幾個字；回傳 [字數, 碼字數]，湊不到時字數 0。 */
function c40Chunk(input: number[], from: number, text: boolean): [number, number] {
  let thirds = 0;
  for (let i = from; i < input.length; i++) {
    thirds += c40Values(input[i]!, text).length;
    if (thirds % 3 === 0 || ((thirds - 2) % 3 === 0 && i + 1 === input.length)) return [i - from + 1, Math.ceil(thirds / 3) * 2];
  }
  return [0, 0];
}

interface Edge {
  mode: Mode;
  from: number;
  len: number;
  prev: Edge | null;
  total: number;
}

function lastAscii(input: number[], from: number): number {
  const n = input.length;
  if (n - from > 4 || from >= n) return 0;
  const d = (i: number): boolean => isDigit(input[i]!);
  const e = (i: number): boolean => isExt(input[i]!);
  if (n - from === 1) return e(from) ? 0 : 1;
  if (n - from === 2) {
    if (e(from) || e(from + 1)) return 0;
    return d(from) && d(from + 1) ? 1 : 2;
  }
  if (n - from === 3) {
    if (d(from) && d(from + 1) && !e(from + 2)) return 2;
    if (d(from + 1) && d(from + 2) && !e(from)) return 2;
    return 0;
  }
  return d(from) && d(from + 1) && d(from + 2) && d(from + 3) ? 2 : 0;
}

/**
 * 邊結束後所在的模式。aware（知道符號容量）時 C40 等在符號剛好填滿、或只剩一個 ASCII 字能放進最後一個碼字時視為回到 ASCII；
 * 不 aware 時 C40 等一律要在結尾解鎖（見 encodeDataMatrix 的兩趟）。
 */
let aware = true;
function endMode(input: number[], e: Edge): Mode {
  const remaining = (n: number): number => minCapacity(n) - n;
  if (e.mode === Mode.EDF) {
    if (e.len < 4) return Mode.ASCII;
    const la = lastAscii(input, e.from + e.len);
    if (la > 0 && remaining(e.total + la) <= 2 - la) return Mode.ASCII;
  }
  if (aware && (e.mode === Mode.C40 || e.mode === Mode.TEXT || e.mode === Mode.X12)) {
    if (e.from + e.len >= input.length && remaining(e.total) === 0) return Mode.ASCII;
    if (lastAscii(input, e.from + e.len) === 1 && remaining(e.total + 1) === 0) return Mode.ASCII;
  }
  return e.mode;
}

function b256Count(e: Edge): number {
  let k = 0;
  for (let c: Edge | null = e; c && c.mode === Mode.B256; c = c.prev) k++;
  return k;
}

function makeEdge(input: number[], mode: Mode, from: number, len: number, prev: Edge | null): Edge {
  const e: Edge = { mode, from, len, prev, total: prev ? prev.total : 0 };
  const pm = prev ? endMode(input, prev) : Mode.ASCII;
  const cxt = (m: Mode): boolean => m === Mode.C40 || m === Mode.TEXT || m === Mode.X12;
  switch (mode) {
    case Mode.ASCII:
      e.total += 1;
      if (isExt(input[from]!)) e.total += 1;
      if (cxt(pm)) e.total += 1;
      break;
    case Mode.B256:
      e.total += 1;
      if (pm !== Mode.B256) e.total += 1;
      else if (prev && b256Count(prev) === 250) e.total += 1;
      if (pm === Mode.ASCII) e.total += 1;
      else if (cxt(pm)) e.total += 2;
      break;
    case Mode.C40:
    case Mode.TEXT:
    case Mode.X12:
      e.total += mode === Mode.X12 ? 2 : c40Chunk(input, from, mode === Mode.TEXT)[1];
      if (pm === Mode.ASCII || pm === Mode.B256) e.total += 1;
      else if (pm !== mode && cxt(pm)) e.total += 2;
      break;
    case Mode.EDF:
      e.total += 3;
      if (pm === Mode.ASCII || pm === Mode.B256) e.total += 1;
      else if (cxt(pm)) e.total += 2;
      break;
  }
  return e;
}

/** 碼字最少的編碼（最短路徑）。capacityAware：結尾規則是否看符號容量（見 endMode）。 */
export function encodeMinimal(input: number[], capacityAware = true): number[] {
  aware = capacityAware;
  const n = input.length;
  const edges: (Edge | null)[][] = Array.from({ length: n + 1 }, () => [null, null, null, null, null, null]);
  const add = (e: Edge): void => {
    const v = e.from + e.len;
    const m = endMode(input, e);
    const cur = edges[v]![m];
    if (!cur || cur.total > e.total) edges[v]![m] = e;
  };
  const addEdges = (from: number, prev: Edge | null): void => {
    const ch = input[from]!;
    if (!prev || endMode(input, prev) !== Mode.EDF) {
      if (isDigit(ch) && from + 1 < n && isDigit(input[from + 1]!)) add(makeEdge(input, Mode.ASCII, from, 2, prev));
      else add(makeEdge(input, Mode.ASCII, from, 1, prev));
      for (const m of [Mode.C40, Mode.TEXT]) {
        const [len] = c40Chunk(input, from, m === Mode.TEXT);
        if (len > 0) add(makeEdge(input, m, from, len, prev));
      }
      if (from + 2 < n && inX12(ch) && inX12(input[from + 1]!) && inX12(input[from + 2]!)) add(makeEdge(input, Mode.X12, from, 3, prev));
      add(makeEdge(input, Mode.B256, from, 1, prev));
    }
    let i = 0;
    for (; i < 3; i++) {
      const p = from + i;
      if (p < n && inEdf(input[p]!)) add(makeEdge(input, Mode.EDF, from, i + 1, prev));
      else break;
    }
    if (i === 3 && from + 3 < n && inEdf(input[from + 3]!)) add(makeEdge(input, Mode.EDF, from, 4, prev));
  };
  if (n === 0) return [];
  addEdges(0, null);
  for (let i = 1; i < n; i++) for (let j = 0; j < 6; j++) if (edges[i]![j]) addEdges(i, edges[i]![j]!);
  let best: Edge | null = null;
  let bestSize = Infinity;
  for (let j = 0; j < 6; j++) {
    const e = edges[n]![j];
    if (!e) continue;
    const size = j >= 1 && j <= 3 ? e.total + 1 : e.total;
    if (size < bestSize) {
      bestSize = size;
      best = e;
    }
  }
  return emit(input, best!);
}

function c40Words(input: number[], e: Edge, text: boolean): number[] {
  const vals: number[] = [];
  for (let i = 0; i < e.len; i++) vals.push(...c40Values(input[e.from + i]!, text));
  if (vals.length % 3) vals.push(0);
  const out: number[] = [];
  for (let i = 0; i < vals.length; i += 3) {
    const v = 1600 * vals[i]! + 40 * vals[i + 1]! + vals[i + 2]! + 1;
    out.push(v >> 8, v & 0xff);
  }
  return out;
}

function x12Words(input: number[], e: Edge): number[] {
  const val = (c: number): number => (c === 13 ? 0 : c === 42 ? 1 : c === 62 ? 2 : c === 32 ? 3 : isDigit(c) ? c - 44 : c - 51);
  const v = 1600 * val(input[e.from]!) + 40 * val(input[e.from + 1]!) + val(input[e.from + 2]!) + 1;
  return [v >> 8, v & 0xff];
}

function edfBytes(input: number[], e: Edge): number[] {
  const end = Math.min(e.from + e.len - 1, input.length - 1);
  const v: number[] = [];
  for (let j = 0, pos = e.from; j < 4; j++, pos++) v.push(pos <= end ? input[pos]! & 0x3f : pos === end + 1 ? 0x1f : 0);
  const w = (v[0]! << 18) | (v[1]! << 12) | (v[2]! << 6) | v[3]!;
  return [(w >> 16) & 0xff, (w >> 8) & 0xff, w & 0xff];
}

function dataBytes(input: number[], e: Edge): number[] {
  const c = input[e.from]!;
  switch (e.mode) {
    case Mode.ASCII:
      if (isExt(c)) return [235, c - 127];
      if (e.len === 2) return [(c - 48) * 10 + input[e.from + 1]! - 48 + 130];
      return [c + 1];
    case Mode.B256:
      return [c];
    case Mode.C40:
      return c40Words(input, e, false);
    case Mode.TEXT:
      return c40Words(input, e, true);
    case Mode.X12:
      return x12Words(input, e);
    case Mode.EDF:
      return edfBytes(input, e);
  }
}

function latch(prev: Mode, mode: Mode): number[] {
  const to: Record<number, number> = { [Mode.B256]: 231, [Mode.C40]: 230, [Mode.TEXT]: 239, [Mode.X12]: 238, [Mode.EDF]: 240 };
  if (prev === Mode.ASCII || prev === Mode.B256) return to[mode] ? [to[mode]!] : [];
  if ((prev === Mode.C40 || prev === Mode.TEXT || prev === Mode.X12) && mode !== prev) return mode === Mode.ASCII ? [254] : [254, to[mode]!];
  return [];
}

/** 由最後一條邊往回組出碼字（Base256 段前補長度並做 255 狀態隨機化）。 */
function emit(input: number[], last: Edge): number[] {
  const out: number[] = [];
  const b256: { at: number; len: number }[] = [];
  if ((last.mode === Mode.C40 || last.mode === Mode.TEXT || last.mode === Mode.X12) && endMode(input, last) !== Mode.ASCII) out.unshift(254);
  let length = 0;
  for (let cur: Edge | null = last; cur; cur = cur.prev) {
    const d = dataBytes(input, cur);
    out.unshift(...d);
    length += d.length;
    const prevStart = cur.prev ? cur.prev.mode : Mode.ASCII;
    if (!cur.prev || prevStart !== cur.mode) {
      if (cur.mode === Mode.B256) {
        if (length <= 249) {
          out.unshift(length);
          length++;
        } else {
          out.unshift(Math.floor(length / 250) + 249, length % 250);
          length += 2;
        }
        b256.push({ at: out.length, len: length });
      }
      out.unshift(...latch(prevStart, cur.mode));
      length = 0;
    }
  }
  // Base256 段（含長度）的 255 狀態隨機化：位置是碼字在整個串流裡的 1 起算序號
  for (const { at, len } of b256) {
    const start = out.length - at;
    for (let i = start; i < start + len; i++) {
      const pos = i + 1;
      const r = (149 * pos) % 255 + 1;
      const v = out[i]! + r;
      out[i] = v <= 255 ? v : v - 256;
    }
  }
  return out;
}

// ── Reed–Solomon（GF(256)，0x12D） ──
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x12d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}
const mul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function rsEcc(data: number[], n: number): number[] {
  let g = [1];
  for (let i = 1; i <= n; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] = next[j]! ^ g[j]!;
      next[j + 1] = next[j + 1]! ^ mul(g[j]!, EXP[i]!);
    }
    g = next;
  }
  const r = new Array<number>(n).fill(0);
  for (const b of data) {
    const f = b ^ r.shift()!;
    r.push(0);
    for (let i = 0; i < n; i++) r[i] = r[i]! ^ mul(g[i + 1]!, f);
  }
  return r;
}

// ── 擺放（Annex F） ──
/** Annex F 的擺放表：每格是 碼字序號×10＋位元（1 = 最高位）；1 是右下角固定的深色。 */
export function placement(nrow: number, ncol: number): Int32Array {
  const a = new Int32Array(nrow * ncol);
  const module = (row: number, col: number, chr: number, bit: number): void => {
    if (row < 0) {
      row += nrow;
      col += 4 - ((nrow + 4) % 8);
    }
    if (col < 0) {
      col += ncol;
      row += 4 - ((ncol + 4) % 8);
    }
    a[row * ncol + col] = chr * 10 + bit;
  };
  const utah = (row: number, col: number, chr: number): void => {
    module(row - 2, col - 2, chr, 1);
    module(row - 2, col - 1, chr, 2);
    module(row - 1, col - 2, chr, 3);
    module(row - 1, col - 1, chr, 4);
    module(row - 1, col, chr, 5);
    module(row, col - 2, chr, 6);
    module(row, col - 1, chr, 7);
    module(row, col, chr, 8);
  };
  const corner = (chr: number, pts: [number, number][]): void => pts.forEach(([r, c], i) => module(r, c, chr, i + 1));
  let chr = 1;
  let row = 4;
  let col = 0;
  do {
    if (row === nrow && col === 0)
      corner(chr++, [
        [nrow - 1, 0],
        [nrow - 1, 1],
        [nrow - 1, 2],
        [0, ncol - 2],
        [0, ncol - 1],
        [1, ncol - 1],
        [2, ncol - 1],
        [3, ncol - 1],
      ]);
    if (row === nrow - 2 && col === 0 && ncol % 4)
      corner(chr++, [
        [nrow - 3, 0],
        [nrow - 2, 0],
        [nrow - 1, 0],
        [0, ncol - 4],
        [0, ncol - 3],
        [0, ncol - 2],
        [0, ncol - 1],
        [1, ncol - 1],
      ]);
    if (row === nrow - 2 && col === 0 && ncol % 8 === 4)
      corner(chr++, [
        [nrow - 3, 0],
        [nrow - 2, 0],
        [nrow - 1, 0],
        [0, ncol - 2],
        [0, ncol - 1],
        [1, ncol - 1],
        [2, ncol - 1],
        [3, ncol - 1],
      ]);
    if (row === nrow + 4 && col === 2 && !(ncol % 8))
      corner(chr++, [
        [nrow - 1, 0],
        [nrow - 1, ncol - 1],
        [0, ncol - 3],
        [0, ncol - 2],
        [0, ncol - 1],
        [1, ncol - 3],
        [1, ncol - 2],
        [1, ncol - 1],
      ]);
    do {
      if (row < nrow && col >= 0 && !a[row * ncol + col]) utah(row, col, chr++);
      row -= 2;
      col += 2;
    } while (row >= 0 && col < ncol);
    row += 1;
    col += 3;
    do {
      if (row >= 0 && col < ncol && !a[row * ncol + col]) utah(row, col, chr++);
      row += 2;
      col -= 2;
    } while (row < nrow && col >= 0);
    row += 3;
    col += 1;
  } while (row < nrow || col < ncol);
  if (!a[nrow * ncol - 1]) {
    a[nrow * ncol - 1] = 1;
    a[(nrow - 1) * ncol - 2] = 1;
  }
  return a;
}

export interface DmMatrix {
  rows: number;
  cols: number;
  dark: boolean[][];
}

/** 文字 → Data Matrix。輸入是 UTF-8 位元組（非 ASCII 的情況沒有與 KiCad 比對過）。 */
export function encodeDataMatrix(text: string): DmMatrix | null {
  const input = [...new TextEncoder().encode(text)];
  // 兩趟：先用不看容量的結尾規則（C40 等一律解鎖），若它需要的符號比看容量的版本大，改用後者。
  // 與 KiCad 的 62 個輸出相比：尺寸全部相同、內容 58 個相同；其餘 4 個碼字數相同，只差 KiCad 把 C40／Text 段
  // 湊不滿三個的 1–2 個字用 ASCII 放在段前、我們放在段後（ABC…Z、abc…z、20 個 A、hello world；D15-10）。
  const loose = encodeMinimal(input, false);
  const tight = encodeMinimal(input, true);
  const fit = (n: number): number => SIZES.findIndex((s) => s.data >= n);
  const cw = fit(loose.length) <= fit(tight.length) ? loose : tight;
  const size = SIZES.find((s) => s.data >= cw.length);
  if (!size) return null;
  const data = cw.slice();
  if (data.length < size.data) data.push(129);
  while (data.length < size.data) {
    const pos = data.length + 1;
    let v = 129 + ((149 * pos) % 253) + 1;
    if (v > 254) v -= 254;
    data.push(v);
  }
  // 區塊交錯：第 i 個區塊取 data[i]、data[i+nb]…
  const nb = size.blocks;
  const eccPer = size.ecc / nb;
  const all = data.slice();
  const ecc = new Array<number>(size.ecc).fill(0);
  for (let b = 0; b < nb; b++) {
    const blk: number[] = [];
    for (let i = b; i < data.length; i += nb) blk.push(data[i]!);
    const e = rsEcc(blk, eccPer);
    e.forEach((v, i) => {
      ecc[b + i * nb] = v;
    });
  }
  all.push(...ecc);
  // 資料區合成一張矩陣後擺放
  const hr = size.rows / (size.rr + 2);
  const hc = size.cols / (size.rc + 2);
  const nrow = size.rr * hr;
  const ncol = size.rc * hc;
  const a = placement(nrow, ncol);
  const bit = (v: number): boolean => {
    if (v === 1) return true;
    const chr = Math.floor(v / 10);
    const b = v % 10;
    return ((all[chr - 1]! >> (8 - b)) & 1) === 1;
  };
  const dark = Array.from({ length: size.rows }, () => new Array<boolean>(size.cols).fill(false));
  for (let r = 0; r < size.rows; r++)
    for (let c = 0; c < size.cols; c++) {
      const rr = r % (size.rr + 2);
      const cc = c % (size.rc + 2);
      if (rr === size.rr + 1) dark[r]![c] = true; // 下緣實線
      else if (cc === 0) dark[r]![c] = true; // 左緣實線
      else if (rr === 0) dark[r]![c] = c % 2 === 0; // 上緣時序
      else if (cc === size.rc + 1) dark[r]![c] = r % 2 === 1; // 右緣時序
      else {
        const mr = Math.floor(r / (size.rr + 2)) * size.rr + rr - 1;
        const mc = Math.floor(c / (size.rc + 2)) * size.rc + cc - 1;
        dark[r]![c] = bit(a[mr * ncol + mc]!);
      }
    }
  return { rows: size.rows, cols: size.cols, dark };
}
