/**
 * DNP（Do Not Populate）標記的純函式：變暗的顏色與 X 標記的幾何。
 * 規格取自 KiCad 10.0.8 的錄製（`scripts/kicad10-ui/dialogs/rec-dnp*.sh`）：
 *   - 標記為物件外框的兩條對角線，線寬 18 mil（圓頭），顏色用 Colors › DNP markers（預設帶 0.851 透明度）。
 *   - 符號的線、填色、腳位與欄位都變暗：先轉成 HSL 明度的灰，再與背景各取一半。
 *   - 符號的 X 以「本體外框」（含線寬一半）為底，有腳位時依腳位超出本體的距離放大；圖紙以圖紙框放大固定距離。
 */
import type { Vec2 } from '@webos/eda-core';

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** X 標記的線寬：18 mil。 */
export const DNP_STROKE_MM = 0.4572;
/** 腳位外框比腳位線多出的距離：10 mil（錄製實測）。 */
export const DNP_PIN_PAD_MM = 0.254;
/** 圖紙的 X 相對圖紙框的外擴（水平 28 mil、垂直 57 mil，錄製實測）。 */
export const DNP_SHEET_MARGIN_MM = { x: 0.711, y: 1.448 };

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** 解析 `#rgb`、`#rrggbb`、`rgb(…)`、`rgba(…)`；其他（含 `none`）回傳 undefined。 */
export function parseCssColor(css: string): Rgba | undefined {
  const s = css.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) {
    const h = m[1]!;
    return { r: parseInt(h[0]! + h[0]!, 16), g: parseInt(h[1]! + h[1]!, 16), b: parseInt(h[2]! + h[2]!, 16), a: 1 };
  }
  m = /^#([0-9a-f]{6})$/.exec(s);
  if (m) {
    const h = m[1]!;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(s);
  if (m) return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
  return undefined;
}

const hex2 = (n: number): string => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');

export function formatCssColor(c: Rgba): string {
  return c.a >= 1 ? `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}` : `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Number(c.a.toFixed(3))})`;
}

/** DNP 物件的顏色：HSL 明度的灰（去飽和）與背景各取一半；透明度沿用原色。`none` 與無法解析的顏色原樣回傳。 */
export function dimDnpColor(css: string, background: string): string {
  const c = parseCssColor(css);
  const bg = parseCssColor(background);
  if (!c || !bg) return css;
  const grey = (Math.max(c.r, c.g, c.b) + Math.min(c.r, c.g, c.b)) / 2;
  // KiCad 轉成整數時是無條件捨去（(66+245)/2 = 155.5 → 155）
  return formatCssColor({ r: Math.floor((grey + bg.r) / 2), g: Math.floor((grey + bg.g) / 2), b: Math.floor((grey + bg.b) / 2), a: c.a });
}

/**
 * 符號的 X 外框：`body` 為本體外框（不含腳位與欄位），`withPins` 為連腳位一起的外框。
 * 兩者的差（取各軸兩側較大者）決定放大量：`mx = max(0.6·dx, 0.3·dy)`、`my = max(0.6·dy, 0.3·mx)`，
 * 每邊各放大 `mx`、`my`（沒有腳位超出本體時不放大）。
 */
export function dnpSymbolBox(body: Box, withPins: Box): Box {
  const dx = Math.max(body.minX - withPins.minX, withPins.maxX - body.maxX, 0);
  const dy = Math.max(body.minY - withPins.minY, withPins.maxY - body.maxY, 0);
  const mx = Math.max(dx * 0.6, dy * 0.3);
  const my = Math.max(dy * 0.6, mx * 0.3);
  return { minX: body.minX - mx, minY: body.minY - my, maxX: body.maxX + mx, maxY: body.maxY + my };
}

/** 圖紙的 X 外框：圖紙框各邊外擴固定距離。 */
export function dnpSheetBox(at: Vec2, size: Vec2): Box {
  return { minX: at.x - DNP_SHEET_MARGIN_MM.x, minY: at.y - DNP_SHEET_MARGIN_MM.y, maxX: at.x + size.x + DNP_SHEET_MARGIN_MM.x, maxY: at.y + size.y + DNP_SHEET_MARGIN_MM.y };
}

/** X 的兩條線（外框對角）。 */
export function dnpCross(b: Box): [[Vec2, Vec2], [Vec2, Vec2]] {
  return [
    [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.maxY }],
    [{ x: b.minX, y: b.maxY }, { x: b.maxX, y: b.minY }],
  ];
}

export const boxOfPoints = (pts: readonly Vec2[], pad = 0): Box | undefined => {
  if (pts.length === 0) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
};

export const unionBox = (a: Box | undefined, b: Box | undefined): Box | undefined =>
  !a ? b : !b ? a : { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
