// 背景工作的運算：計算線段兩兩相交的對數（O(n²)，故意做得很重，用來示範 Worker 的進度與取消）。

/** 兩線段是否相交（含端點接觸與共線重疊）。 */
export function segmentsIntersect(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => {
    const v = (qx - px) * (ry - py) - (qy - py) * (rx - px);
    return v > 0 ? 1 : v < 0 ? -1 : 0;
  };
  const o1 = o(ax, ay, bx, by, cx, cy);
  const o2 = o(ax, ay, bx, by, dx, dy);
  const o3 = o(cx, cy, dx, dy, ax, ay);
  const o4 = o(cx, cy, dx, dy, bx, by);
  if (o1 !== o2 && o3 !== o4) return true;
  const on = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.min(px, qx) <= rx && rx <= Math.max(px, qx) && Math.min(py, qy) <= ry && ry <= Math.max(py, qy);
  return (o1 === 0 && on(ax, ay, bx, by, cx, cy)) || (o2 === 0 && on(ax, ay, bx, by, dx, dy)) || (o3 === 0 && on(cx, cy, dx, dy, ax, ay)) || (o4 === 0 && on(cx, cy, dx, dy, bx, by));
}

/**
 * 計算第 [from, to) 條線段與「編號比它大的所有線段」的相交對數。
 * coords 為 x0,y0,x1,y1 交錯的陣列。回傳相交對數與檢查過的對數。
 */
export function countRange(coords: Float64Array, from: number, to: number): { pairs: number; checked: number } {
  const n = coords.length / 4;
  let pairs = 0;
  let checked = 0;
  for (let i = from; i < to; i++) {
    const ax = coords[4 * i];
    const ay = coords[4 * i + 1];
    const bx = coords[4 * i + 2];
    const by = coords[4 * i + 3];
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const minY = Math.min(ay, by);
    const maxY = Math.max(ay, by);
    for (let j = i + 1; j < n; j++) {
      const cx = coords[4 * j];
      const cy = coords[4 * j + 1];
      const dx = coords[4 * j + 2];
      const dy = coords[4 * j + 3];
      checked++;
      if (Math.max(cx, dx) < minX || Math.min(cx, dx) > maxX || Math.max(cy, dy) < minY || Math.min(cy, dy) > maxY) continue;
      if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) pairs++;
    }
  }
  return { pairs, checked };
}

export interface CountOptions {
  /** 每處理一批後呼叫（回報進度 0–1）；回傳的 Promise 讓出執行緒，使取消訊息有機會被處理。 */
  onBatch?: (fraction: number) => Promise<void> | void;
  /** 每批大約的工作時間（毫秒）；預設 20。 */
  sliceMs?: number;
  signal?: AbortSignal;
}

/** 分批計算全部線段；每批約 sliceMs 毫秒，批與批之間讓出執行緒並回報進度，被取消時丟出 AbortError。 */
export async function countAllPairs(coords: Float64Array, opts: CountOptions = {}): Promise<{ pairs: number; checked: number }> {
  const n = coords.length / 4;
  const sliceMs = opts.sliceMs ?? 20;
  let pairs = 0;
  let checked = 0;
  let i = 0;
  let chunk = 8;
  while (i < n) {
    opts.signal?.throwIfAborted();
    const t0 = performance.now();
    const end = Math.min(n, i + chunk);
    const r = countRange(coords, i, end);
    pairs += r.pairs;
    checked += r.checked;
    i = end;
    const dt = performance.now() - t0;
    // 依實測速度調整批量，讓每批接近 sliceMs
    chunk = Math.max(1, Math.round(chunk * Math.min(4, Math.max(0.25, sliceMs / Math.max(dt, 0.1)))));
    await opts.onBatch?.(i / n);
  }
  return { pairs, checked };
}
