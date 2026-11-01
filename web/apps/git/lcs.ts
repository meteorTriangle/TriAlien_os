// Myers 差異演算法（O(ND)）。用於三方合併與字詞層級差異；輸入很大時退化為只比對共同的開頭與結尾。

export interface Match {
  a: number;
  b: number;
}

const DEFAULT_MAX_D = 2500;

/** 回傳兩個序列的最長共同子序列的索引配對（遞增）。差異量超過 maxD 時只回傳共同前綴／後綴。 */
export function diffMatches<T>(a: readonly T[], b: readonly T[], eq: (x: T, y: T) => boolean = (x, y) => x === y, maxD = DEFAULT_MAX_D): Match[] {
  const n = a.length;
  const m = b.length;
  let pre = 0;
  while (pre < n && pre < m && eq(a[pre], b[pre])) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && eq(a[n - 1 - suf], b[m - 1 - suf])) suf++;
  const out: Match[] = [];
  for (let i = 0; i < pre; i++) out.push({ a: i, b: i });
  const core = myers(a.slice(pre, n - suf), b.slice(pre, m - suf), eq, maxD);
  for (const c of core) out.push({ a: c.a + pre, b: c.b + pre });
  for (let i = suf; i > 0; i--) out.push({ a: n - i, b: m - i });
  return out;
}

function myers<T>(a: readonly T[], b: readonly T[], eq: (x: T, y: T) => boolean, maxD: number): Match[] {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return [];
  const max = Math.min(n + m, maxD);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: { lo: number; arr: Int32Array }[] = [];
  let found = -1;
  for (let d = 0; d <= max; d++) {
    trace.push({ lo: -d - 1, arr: v.slice(off - d - 1, off + d + 2) });
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) x = v[off + k + 1];
      else x = v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && eq(a[x], b[y])) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) return [];
  const rev: Match[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const { lo, arr } = trace[d];
    const at = (k: number) => arr[k - lo];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      rev.push({ a: x - 1, b: y - 1 });
      x--;
      y--;
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    rev.push({ a: x - 1, b: y - 1 });
    x--;
    y--;
  }
  return rev.reverse();
}
