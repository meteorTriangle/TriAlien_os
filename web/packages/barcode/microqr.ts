// Micro QR（ISO/IEC 18004 的 M1–M4）：依標準自行實作。版本取「支援要求的錯誤更正等級、放得下」的最小者
// （M1 只有錯誤偵測，要求 L 時才用）；模式切分取位元數最少的組合；遮罩依標準的 SUM1／SUM2 評分取最高分。
// 規則由 KiCad 10.0.8 的 kicad-cli 輸出比對而來（D15-10）。
import { Bits, type EcLevel, rsRemainder, textBytes } from './qr';

interface MicroSpec {
  ver: number; // 1–4
  ec: EcLevel; // M1 記成 L
  symbol: number; // 格式資訊的符號編號
  total: number; // 總碼字數
  data: number; // 資料碼字數（M1、M3 的最後一個是 4 位元）
}

const SPECS: MicroSpec[] = [
  { ver: 1, ec: 'L', symbol: 0, total: 5, data: 3 },
  { ver: 2, ec: 'L', symbol: 1, total: 10, data: 5 },
  { ver: 2, ec: 'M', symbol: 2, total: 10, data: 4 },
  { ver: 3, ec: 'L', symbol: 3, total: 17, data: 11 },
  { ver: 3, ec: 'M', symbol: 4, total: 17, data: 9 },
  { ver: 4, ec: 'L', symbol: 5, total: 24, data: 16 },
  { ver: 4, ec: 'M', symbol: 6, total: 24, data: 14 },
  { ver: 4, ec: 'Q', symbol: 7, total: 24, data: 10 },
];

const halfLast = (ver: number): boolean => ver === 1 || ver === 3;
const dataBits = (s: MicroSpec): number => s.data * 8 - (halfLast(s.ver) ? 4 : 0);

type Mode = 'N' | 'A' | 'B';
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const COUNT_BITS: Record<Mode, number[]> = { N: [3, 4, 5, 6], A: [0, 3, 4, 5], B: [0, 0, 4, 5] };
const MODE_IND: Record<Mode, number> = { N: 0, A: 1, B: 2 };

interface Segment {
  mode: Mode;
  bytes: number[];
}

function allowed(mode: Mode, ver: number): boolean {
  return COUNT_BITS[mode][ver - 1]! > 0;
}

/** 位元數最少的模式切分（與 QR 相同的動態規劃，模式指示與字數的位元數依版本）。 */
function segments(bytes: number[], ver: number): Segment[] | null {
  const modes = (['N', 'A', 'B'] as Mode[]).filter((m) => allowed(m, ver));
  const can = (m: Mode, b: number): boolean => (m === 'B' ? true : m === 'A' ? ALNUM.includes(String.fromCharCode(b)) : b >= 48 && b <= 57);
  const head = (m: Mode): number => (ver - 1 + COUNT_BITS[m][ver - 1]!) * 6;
  const unit: Record<Mode, number> = { N: 20, A: 33, B: 48 };
  const n = bytes.length;
  if (!n) return [];
  const INF = Number.POSITIVE_INFINITY;
  const cost: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < n; i++) {
    cost.push(modes.map(() => INF));
    from.push(modes.map(() => -1));
    modes.forEach((m, k) => {
      if (!can(m, bytes[i]!)) return;
      if (i === 0) {
        cost[0]![k] = head(m) + unit[m];
        return;
      }
      modes.forEach((_, j) => {
        const prev = cost[i - 1]![j]!;
        if (prev === INF) return;
        const c = prev + unit[m] + (j === k ? 0 : head(m));
        if (c < cost[i]![k]!) {
          cost[i]![k] = c;
          from[i]![k] = j;
        }
      });
    });
  }
  let best = -1;
  modes.forEach((_, k) => {
    if (cost[n - 1]![k]! < INF && (best < 0 || cost[n - 1]![k]! < cost[n - 1]![best]!)) best = k;
  });
  if (best < 0) return null;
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

function writeSegments(segs: Segment[], ver: number): number[] | null {
  const b = new Bits();
  for (const s of segs) {
    const cb = COUNT_BITS[s.mode][ver - 1]!;
    if (s.bytes.length >= 1 << cb) return null;
    b.put(MODE_IND[s.mode], ver - 1);
    b.put(s.bytes.length, cb);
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

/** 資料位元 → 資料碼字與錯誤更正碼字（M1、M3 的最後一個資料碼字只有高 4 位元）。 */
function codewords(bits: number[], s: MicroSpec): { data: number[]; ecc: number[] } {
  const cap = dataBits(s);
  const b = bits.slice();
  const term = [3, 5, 7, 9][s.ver - 1]!;
  for (let i = 0; i < term && b.length < cap; i++) b.push(0);
  while (b.length % 8 && b.length < cap) b.push(0);
  const data: number[] = [];
  for (let i = 0; i < b.length; i += 8) data.push(b.slice(i, i + 8).reduce((a, x) => (a << 1) | x, 0) << Math.max(0, i + 8 - b.length));
  const full = halfLast(s.ver) ? s.data - 1 : s.data;
  for (let pad = 0xec; data.length < full; pad ^= 0xec ^ 0x11) data.push(pad);
  if (halfLast(s.ver) && data.length < s.data) data.push(0);
  return { data, ecc: rsRemainder(data, s.total - s.data) };
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r) => r % 2 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function bch15(v: number): number {
  let r = v << 10;
  for (let i = 14; i >= 10; i--) if (r & (1 << i)) r ^= 0x537 << (i - 10);
  return (v << 10) | r;
}

function build(s: MicroSpec, data: number[], ecc: number[], mask: number): boolean[][] {
  const n = s.ver * 2 + 9;
  const dark = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const fn = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const set = (r: number, c: number, v: boolean): void => {
    dark[r]![c] = v;
    fn[r]![c] = true;
  };
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++) {
      const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r, c, d !== 2 && d < 4);
    }
  for (let i = 8; i < n; i++) {
    set(0, i, i % 2 === 0);
    set(i, 0, i % 2 === 0);
  }
  // 格式資訊：位元 14 在 (8,1)…位元 7 在 (8,8)，位元 6 在 (7,8)…位元 0 在 (1,8)（由 KiCad 的輸出解出，24 個都合法）
  const f = bch15((s.symbol << 2) | mask) ^ 0x4445;
  for (let i = 0; i < 8; i++) set(8, i + 1, ((f >>> (14 - i)) & 1) === 1);
  for (let i = 8; i < 15; i++) set(15 - i, 8, ((f >>> (14 - i)) & 1) === 1);
  // 資料位元：M1、M3 的最後一個資料碼字只放 4 位元
  const bits: number[] = [];
  data.forEach((cw, k) => {
    const len = halfLast(s.ver) && k === data.length - 1 ? 4 : 8;
    for (let i = 7; i >= 8 - len; i--) bits.push((cw >>> i) & 1);
  });
  for (const cw of ecc) for (let i = 7; i >= 0; i--) bits.push((cw >>> i) & 1);
  const fm = MASKS[mask]!;
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    const upward = ((n - 1 - right) / 2) % 2 === 0;
    for (let v = 0; v < n; v++) {
      const r = upward ? n - 1 - v : v;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (fn[r]![c]) continue;
        const bit = k < bits.length ? bits[k] === 1 : false;
        k++;
        dark[r]![c] = bit !== fm(r, c);
      }
    }
  }
  return dark;
}

/** 標準的遮罩評分：右緣（不含時序）深色數 SUM1、下緣 SUM2，小的 ×16 加大的；分數高者勝。 */
function score(m: boolean[][]): number {
  const n = m.length;
  let s1 = 0;
  let s2 = 0;
  for (let i = 1; i < n; i++) {
    if (m[i]![n - 1]) s1++;
    if (m[n - 1]![i]) s2++;
  }
  return s1 <= s2 ? s1 * 16 + s2 : s2 * 16 + s1;
}

export interface MicroQrMatrix {
  version: number;
  ec: EcLevel;
  mask: number;
  size: number;
  dark: boolean[][];
}

/**
 * 切分只算一次：用「能表示所有字元（全是數字 M1、有英數 M2、有其他字元 M3）且有要求的錯誤更正等級（L M1、M M2、
 * Q M4）」的最小版本的成本，再依序找放得下的版本。這不一定最省：`HELLO123`（L）在 M3 全用英數是 50 位元，KiCad 用
 * M2 的成本切成 HELLO＋123（51 位元）；同一字串要求 Q 時用 M4 的成本，就不切。這個規則與 KiCad 的 78 個輸出全部相符。
 */
export function encodeMicroQr(text: string, ec: EcLevel): MicroQrMatrix | null {
  const bytes = textBytes(text);
  const minEc = SPECS.find((s) => s.ec === ec)?.ver;
  if (!minEc) return null;
  const need = bytes.reduce((v, b) => Math.max(v, b >= 48 && b <= 57 ? 1 : ALNUM.includes(String.fromCharCode(b)) ? 2 : 3), minEc);
  const segs = segments(bytes, need);
  if (!segs) return null;
  for (const s of SPECS) {
    // 版本的錯誤更正等級要與要求相同（M1 只有錯誤偵測，要求 L 時才用）
    if (s.ec !== ec || s.ver < need) continue;
    const bits = writeSegments(segs, s.ver);
    if (!bits || bits.length > dataBits(s)) continue;
    const { data, ecc } = codewords(bits, s);
    let best = 0;
    let bestScore = -1;
    let bestDark: boolean[][] = [];
    for (let m = 0; m < 4; m++) {
      const d = build(s, data, ecc, m);
      const sc = score(d);
      if (sc > bestScore) {
        bestScore = sc;
        best = m;
        bestDark = d;
      }
    }
    return { version: s.ver, ec: s.ec, mask: best, size: s.ver * 2 + 9, dark: bestDark };
  }
  return null;
}
