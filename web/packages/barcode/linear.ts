// 一維條碼：Code 128（ISO/IEC 15417）與 Code 39（ISO/IEC 16388）。依標準的字元表自行實作；
// 輸出是模組序列（true = 條），兩端不留靜區——與 KiCad 10.0.8 的 kicad-cli 輸出相同（D15-10）。

/** Code 128 的 107 個符號：條、空交替的寬度（單位模組），停止符 7 個元素。 */
const C128 = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START = { A: 103, B: 104, C: 105 } as const;
const SWITCH = { A: 101, B: 100, C: 99 } as const;
type Set128 = 'A' | 'B' | 'C';

const inA = (c: number): boolean => c >= 0 && c <= 95;
const inB = (c: number): boolean => c >= 32 && c <= 127;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const valueA = (c: number): number => (c < 32 ? c + 64 : c - 32);

function widths(pattern: string): boolean[] {
  const out: boolean[] = [];
  [...pattern].forEach((w, i) => {
    for (let k = 0; k < Number(w); k++) out.push(i % 2 === 0);
  });
  return out;
}

/**
 * Code 128 的符號值（含起始、檢查、停止）。集合的選法：符號數最少；同數時起始集合與切換點依 KiCad 的輸出
 * （同數時偏好 C、B、A：`1234567`＝Start C 12 34 56、Code B 7；`TEST 01` 的 01 換到 C）。
 * 只處理 ASCII 0–127；Shift 與 FNC 沒有用到。
 */
export function code128Values(text: string): number[] | null {
  const cs = [...text].map((c) => c.codePointAt(0)!);
  if (cs.some((c) => c > 127)) return null;
  const n = cs.length;
  // dp[i][s]：從第 i 個字開始、目前在集合 s 時，還需要的最少符號數（含切換）
  const sets: Set128[] = ['A', 'B', 'C'];
  const INF = 1e9;
  const dp: number[][] = Array.from({ length: n + 1 }, () => [INF, INF, INF]);
  const next: [number, number][][] = Array.from({ length: n + 1 }, () => [
    [-1, -1],
    [-1, -1],
    [-1, -1],
  ]);
  dp[n] = [0, 0, 0];
  for (let i = n - 1; i >= 0; i--) {
    for (let s = 0; s < 3; s++) {
      for (const t of [2, 1, 0]) {
        // 同數時偏好 C、B、A（`TEST 01` 的 01 換到 C；`1234567` 的 7 用 B 不用 A）
        const set = sets[t]!;
        let adv: number;
        if (set === 'C') {
          if (!(i + 1 < n && isDigit(cs[i]!) && isDigit(cs[i + 1]!))) continue;
          adv = 2;
        } else {
          if (!(set === 'A' ? inA(cs[i]!) : inB(cs[i]!))) continue;
          adv = 1;
        }
        const c = dp[i + adv]![t]! + 1 + (s === t ? 0 : 1);
        if (c < dp[i]![s]!) {
          dp[i]![s] = c;
          next[i]![s] = [t, adv];
        }
      }
    }
  }
  // 起始集合：不計切換費用（起始符本身決定集合）
  let start = -1;
  let best = INF;
  for (const t of [2, 1, 0]) {
    // 先試 C，再 B、A：同數時的偏好
    const set = sets[t]!;
    let adv = 0;
    if (n === 0) {
      if (set !== 'B') continue;
    } else if (set === 'C') {
      if (!(n >= 2 && isDigit(cs[0]!) && isDigit(cs[1]!))) continue;
      adv = 2;
    } else if (!(set === 'A' ? inA(cs[0]!) : inB(cs[0]!))) continue;
    else adv = 1;
    const c = n === 0 ? 0 : dp[adv]![t]! + 1;
    if (c < best) {
      best = c;
      start = t;
    }
  }
  if (start < 0) return null;
  const vals: number[] = [START[sets[start]!]];
  let s = start;
  let i = 0;
  const emit = (set: Set128, at: number): number => {
    if (set === 'C') {
      vals.push(Number(String.fromCharCode(cs[at]!, cs[at + 1]!)));
      return 2;
    }
    vals.push(set === 'A' ? valueA(cs[at]!) : cs[at]! - 32);
    return 1;
  };
  if (n > 0) i += emit(sets[start]!, 0);
  while (i < n) {
    const [t, adv] = next[i]![s]!;
    if (t !== s) vals.push(SWITCH[sets[t]!]);
    emit(sets[t]!, i);
    i += adv;
    s = t;
  }
  let sum = vals[0]!;
  for (let k = 1; k < vals.length; k++) sum += k * vals[k]!;
  vals.push(sum % 103, 106);
  return vals;
}

export function encodeCode128(text: string): boolean[] | null {
  const v = code128Values(text);
  return v ? v.flatMap((x) => widths(C128[x]!)) : null;
}

/** Code 39 的標準字元表（9 個元素：條、空、條…；1 = 寬）。 */
export const CODE39: Record<string, string> = {
  '0': '000110100', '1': '100100001', '2': '001100001', '3': '101100000', '4': '000110001',
  '5': '100110000', '6': '001110000', '7': '000100101', '8': '100100100', '9': '001100100',
  A: '100001001', B: '001001001', C: '101001000', D: '000011001', E: '100011000',
  F: '001011000', G: '000001101', H: '100001100', I: '001001100', J: '000011100',
  K: '100000011', L: '001000011', M: '101000010', N: '000010011', O: '100010010',
  P: '001010010', Q: '000000111', R: '100000110', S: '001000110', T: '000010110',
  U: '110000001', V: '011000001', W: '111000000', X: '010010001', Y: '110010000',
  Z: '011010000', '-': '010000101', '.': '110000100', ' ': '011000100', '*': '010010100',
  $: '010101000', '/': '010100010', '+': '010001010', '%': '000101010',
};

/** Code 39：首尾加 `*`，窄 1 寬 2，字元間 1 格窄空，沒有檢查碼（KiCad 的輸出）。有表外字元時回傳 null。 */
export function encodeCode39(text: string): boolean[] | null {
  const chars = [...`*${text}*`];
  if (chars.slice(1, -1).some((c) => c === '*' || !(c in CODE39))) return null;
  const out: boolean[] = [];
  chars.forEach((c, k) => {
    if (k) out.push(false);
    [...CODE39[c]!].forEach((w, i) => {
      for (let j = 0; j < (w === '1' ? 2 : 1); j++) out.push(i % 2 === 0);
    });
  });
  return out;
}
