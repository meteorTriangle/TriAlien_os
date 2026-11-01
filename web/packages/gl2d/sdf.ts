// 由點陣 alpha 計算有號距離場（SDF）。純邏輯，供執行時建立字型圖集使用。
const INF = 1e20;

/** 一維平方距離轉換（Felzenszwalb & Huttenlocher）。 */
function edt1d(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number) {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1, k = 0, s = 0; q < n; q++) {
    const q2 = q * q;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    d[q] = f[r] + (q - r) * (q - r);
  }
}

/** 二維平方距離轉換；就地修改 grid（w×h，列優先）。 */
export function edt2d(grid: Float64Array, w: number, h: number): void {
  const m = Math.max(w, h);
  const f = new Float64Array(m);
  const d = new Float64Array(m);
  const v = new Int32Array(m);
  const z = new Float64Array(m + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, d, v, z, w);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
}

/**
 * alpha（0–255，w×h）→ SDF（0–255）：輪廓在 128，往內變大、往外變小；
 * 距離超過 spread 像素時飽和。抗鋸齒的邊緣像素以 alpha 估計次像素位置。
 */
export function alphaToSdf(alpha: ArrayLike<number>, w: number, h: number, spread: number): Uint8Array {
  const outer = new Float64Array(w * h);
  const inner = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i] / 255;
    if (a >= 1) {
      outer[i] = 0;
      inner[i] = INF;
    } else if (a <= 0) {
      outer[i] = INF;
      inner[i] = 0;
    } else {
      const d = 0.5 - a;
      outer[i] = d > 0 ? d * d : 0;
      inner[i] = d < 0 ? d * d : 0;
    }
  }
  edt2d(outer, w, h);
  edt2d(inner, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const dist = Math.sqrt(outer[i]) - Math.sqrt(inner[i]); // 外為正
    out[i] = Math.max(0, Math.min(255, Math.round(255 * (0.5 - dist / (2 * spread)))));
  }
  return out;
}
