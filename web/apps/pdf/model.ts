// PDF 檢視器的純邏輯：縮放、版面、可見頁面、搜尋比對、連結安全檢查（不依賴 DOM 或 pdf.js，可單元測試）。

/** pdf.js 的 scale 1 是 72 dpi；瀏覽器的 CSS 像素是 96 dpi，「100%」對應 96/72。 */
export const CSS_UNITS = 96 / 72;

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 5;
export const PAGE_GAP = 12;
export const PAGE_PADDING = 16;
/** 單一畫布的像素上限（寬×高）；超過時降低解析度，避免記憶體暴增。 */
export const MAX_CANVAS_PIXELS = 16_777_216;

export type ZoomMode = 'fit-width' | 'fit-page' | number;

export interface Size {
  w: number;
  h: number;
}

/** 頁面的 view 矩形（[x1, y1, x2, y2]，單位 pt）與頁面本身的旋轉，套用額外旋轉後的寬高（pt）。 */
export function pageSize(view: readonly [number, number, number, number], pageRotate: number, extraRotate: number): Size {
  const w = Math.abs(view[2] - view[0]);
  const h = Math.abs(view[3] - view[1]);
  return normalizeRotation(pageRotate + extraRotate) % 180 === 0 ? { w, h } : { w: h, h: w };
}

/** 旋轉角度正規化為 0／90／180／270。 */
export function normalizeRotation(r: number): number {
  const m = Math.round(r / 90) * 90;
  return ((m % 360) + 360) % 360;
}

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/** 縮放模式對應的實際 scale（相對於 CSS_UNITS 之後的倍率，1＝100%）。 */
export function resolveZoom(mode: ZoomMode, container: Size, page: Size): number {
  if (typeof mode === 'number') return clampZoom(mode);
  const availW = Math.max(1, container.w - PAGE_PADDING * 2);
  const availH = Math.max(1, container.h - PAGE_PADDING * 2);
  const byWidth = availW / (page.w * CSS_UNITS);
  return clampZoom(mode === 'fit-width' ? byWidth : Math.min(byWidth, availH / (page.h * CSS_UNITS)));
}

const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5];

/** 放大或縮小一格；dir 為 +1 或 -1。 */
export function stepZoom(current: number, dir: 1 | -1): number {
  const eps = 1e-6;
  if (dir > 0) return ZOOM_STEPS.find((z) => z > current + eps) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((z) => z < current - eps) ?? MIN_ZOOM;
}

export interface Layout {
  /** 每頁頂端相對於內容區的位置。 */
  tops: number[];
  /** 每頁（含旋轉後）的顯示高度。 */
  heights: number[];
  total: number;
}

/** 由每頁的顯示高度計算垂直排列。 */
export function layoutPages(heights: readonly number[], gap = PAGE_GAP, padding = PAGE_PADDING): Layout {
  const tops: number[] = [];
  let y = padding;
  for (const h of heights) {
    tops.push(y);
    y += h + gap;
  }
  return { tops, heights: [...heights], total: heights.length ? y - gap + padding : padding * 2 };
}

/** 與捲動視窗 [top, top+height) 有交集的頁面範圍（含頭尾，0 起算）；沒有頁面時回傳 null。 */
export function visibleRange(layout: Layout, top: number, height: number): [number, number] | null {
  const n = layout.tops.length;
  if (n === 0) return null;
  const bottom = top + height;
  let first = lowerBound(layout, top);
  let last = first;
  while (last + 1 < n && layout.tops[last + 1]! < bottom) last++;
  first = Math.min(first, n - 1);
  return [first, last];
}

/** 最後一個頂端在 y 之上（含）的頁面中，底端仍在 y 之下者；若 y 落在間隙則取下一頁。 */
function lowerBound(layout: Layout, y: number): number {
  const n = layout.tops.length;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.tops[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  const bottom = layout.tops[lo]! + layout.heights[lo]!;
  return bottom <= y && lo + 1 < n ? lo + 1 : lo;
}

/** 目前頁碼（0 起算）：視窗上緣往下 1/3 處所在的頁面（落在間隙時取前一頁）。 */
export function currentPage(layout: Layout, scrollTop: number, viewHeight: number): number {
  const n = layout.tops.length;
  if (n === 0) return 0;
  const probe = scrollTop + viewHeight / 3;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.tops[mid]! <= probe) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** 需要保留畫布的頁面集合：可見範圍往前後各擴 margin 頁。 */
export function keepRange(range: [number, number] | null, margin: number, pageCount: number): [number, number] | null {
  if (!range) return null;
  return [Math.max(0, range[0] - margin), Math.min(pageCount - 1, range[1] + margin)];
}

/** 畫布輸出縮放：依 devicePixelRatio，並限制總像素數不超過 maxPixels。 */
export function outputScale(cssW: number, cssH: number, dpr: number, maxPixels = MAX_CANVAS_PIXELS): number {
  const want = Math.max(1, dpr);
  const area = cssW * cssH * want * want;
  if (area <= maxPixels || cssW <= 0 || cssH <= 0) return want;
  return Math.max(0.25, Math.sqrt(maxPixels / (cssW * cssH)));
}

/** 解析使用者輸入的頁碼（1 起算）；無效時回傳 null，超出範圍時夾在 [1, count]。 */
export function parsePageInput(text: string, count: number): number | null {
  const t = text.trim();
  if (!/^\d{1,7}$/.test(t) || count < 1) return null;
  return Math.min(count, Math.max(1, Number(t)));
}

// ---- 搜尋 ----

export interface Match {
  start: number;
  end: number;
}

/** 逐字元轉小寫，若長度改變（例如 İ）就保留原字元，確保索引與原字串一一對應。 */
function fold(s: string): string {
  let out = '';
  for (const ch of s) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

/** 在 text 中找出所有不重疊的 query（預設不分大小寫）；空查詢回傳空陣列。 */
export function findMatches(text: string, query: string, caseSensitive = false): Match[] {
  if (query === '') return [];
  const hay = caseSensitive ? text : fold(text);
  const needle = caseSensitive ? query : fold(query);
  const out: Match[] = [];
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) {
    out.push({ start: i, end: i + needle.length });
  }
  return out;
}

export interface PageText {
  text: string;
  /** starts[i] 是第 i 個文字項目在 text 中的起點。 */
  starts: number[];
}

/** 把文字項目串成一個字串（與文字層的項目一一對應）。 */
export function buildPageText(items: readonly string[]): PageText {
  const starts: number[] = [];
  let text = '';
  for (const s of items) {
    starts.push(text.length);
    text += s;
  }
  return { text, starts };
}

/** text 中的偏移量屬於哪個文字項目，以及在該項目內的偏移量。落在邊界時，終點偏好前一個項目的尾端。 */
export function locateOffset(starts: readonly number[], offset: number, isEnd = false): { item: number; offset: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  if (isEnd && lo > 0 && starts[lo] === offset) lo--;
  return { item: lo, offset: offset - (starts[lo] ?? 0) };
}

export interface PageMatch extends Match {
  page: number;
}

/** 目前命中序號往前或往後一個（循環）；沒有命中時回傳 -1。 */
export function stepMatch(current: number, total: number, dir: 1 | -1): number {
  if (total <= 0) return -1;
  if (current < 0) return dir > 0 ? 0 : total - 1;
  return (current + dir + total) % total;
}

// ---- 連結 ----

/** 外部連結只允許 http／https／mailto，其餘（javascript:、data:、file: …）一律不開啟。 */
export function safeExternalUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null;
}

/** 顯示用：把長網址縮短。 */
export function shortUrl(u: string, max = 80): string {
  return u.length <= max ? u : `${u.slice(0, max - 1)}…`;
}

// ---- 檔案 ----

/** PDF 開頭 1 KB 內必須有 %PDF- 標記。 */
export function looksLikePdf(head: Uint8Array): boolean {
  const s = new TextDecoder('latin1').decode(head.subarray(0, 1024));
  return s.includes('%PDF-');
}
