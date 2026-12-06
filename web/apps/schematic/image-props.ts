// 點陣圖的屬性（KiCad 的 Properties 面板「Bitmap」與 Image Properties 對話框，錄製於 scripts/kicad10-ui/dialogs/rec-imageprops*.sh，D12A-68）。
// 不依賴 DOM；面板（props.ts）與對話框（dialogs.ts）共用。
import { SList, getAt, type Vec2 } from '@webos/eda-core';
import { imageInfo, type ImageInfo, type SchEditor } from '@webos/sch-tools';

export function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/[^A-Za-z0-9+/=]/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 縮放欄位的文字 → 數值；不是數字時 0（KiCad：輸入 `abc` 與 `0` 得到同一個「太小」錯誤）。 */
export function parseScale(text: string): number {
  const v = Number(text.trim().replace(',', '.'));
  return Number.isFinite(v) ? v : 0;
}

export interface ScaleCheck {
  kind: 'ok' | 'error' | 'confirm';
  message: string;
}

/**
 * 縮放檢查（Image Properties 對話框，KiCad 10.0.8 實測）：
 * - 負數：`Scale must be a positive number.`
 * - 0 或不是數字、縮放後最小邊（像素數無條件捨去再換算）小於 50 mils（1.27 mm）：`too small` 錯誤，訊息列出該邊的 mm（2 位）與 mil（1 位）
 *   （實測：scale 0.7 → 14 px＝46.7 mil 錯誤；0.75 → 15 px＝50 mil、0.8 → 16 px 通過）
 * - 寬度超過 20 in（508 mm）：確認框 `very large`，列出寬度的 mm（1 位）與 in（2 位）（實測：scale 200 → 20 in 通過；210 → 21 in 要確認）
 */
export function checkScale(info: ImageInfo | undefined, scale: number): ScaleCheck {
  if (scale < 0) return { kind: 'error', message: 'Scale must be a positive number.' };
  if (!info) return { kind: 'ok', message: '' };
  const edge = (px: number): number => (Math.trunc(px * scale) * 25.4) / info.ppi;
  const small = Math.min(edge(info.px.w), edge(info.px.h));
  if (small < MIN_SIZE_MM - 1e-9) return { kind: 'error', message: `This scale results in an image which is too small (${small.toFixed(2)} mm or ${(small / 0.0254).toFixed(1)} mil).` };
  const wide = Math.max(edge(info.px.w), edge(info.px.h));
  if (wide > MAX_WIDTH_MM + 1e-9) return { kind: 'confirm', message: `This scale results in an image which is very large (${wide.toFixed(1)} mm or ${(wide / 25.4).toFixed(2)} in). Are you sure?` };
  return { kind: 'ok', message: '' };
}

/** 縮放後最小邊的下限（mm）。 */
export const MIN_SIZE_MM = 1.27;
/** 超過這個寬度（mm）要確認。 */
export const MAX_WIDTH_MM = 508;

/** 縮放後最小邊太小時的訊息（對話框用；面板不檢查）。 */
export function scaleProblem(info: ImageInfo, scale: number): string | null {
  const c = checkScale(info, scale);
  return c.kind === 'error' ? c.message : null;
}

// ───────────── Transform Offset ─────────────
// KiCad 的 REFERENCE_IMAGE 有一個只存在於記憶體的「變換偏移」：顯示的位置（也是檔案的 `at`）＝基準位置＋偏移，
// 縮放時偏移跟著乘上縮放比例；檔案不存偏移，重新載入後歸零（實測：偏移 100 mils 後縮放到 0.5，位置 -2800 → -2750、偏移 50 mils）。
// 這裡以 WeakMap 記錄；記錄的位置與目前的 `at` 不同（復原、重做、被別的操作移動）時視為歸零。

const offsets = new WeakMap<SList, { at: Vec2; x: number; y: number }>();

export function transformOffset(node: SList): Vec2 {
  const o = offsets.get(node);
  const at = getAt(node);
  return o && Math.abs(o.at.x - at.x) < 1e-9 && Math.abs(o.at.y - at.y) < 1e-9 ? { x: o.x, y: o.y } : { x: 0, y: 0 };
}

const remember = (node: SList, off: Vec2): void => void offsets.set(node, { at: getAt(node), ...off });

/** 設定偏移（mm）：顯示的位置跟著移動同樣的量。 */
export function setTransformOffset(ed: SchEditor, node: SList, axis: 'x' | 'y', value: number): void {
  const off = transformOffset(node);
  const delta = value - off[axis];
  if (delta === 0) return;
  const at = getAt(node);
  ed.setImage(node, { at: { x: at.x + (axis === 'x' ? delta : 0), y: at.y + (axis === 'y' ? delta : 0) } });
  remember(node, { ...off, [axis]: value });
}

/**
 * 設定縮放：以中心為準，偏移跟著縮放，位置跟著偏移的變化移動。不合法的縮放回傳錯誤訊息且不改動。
 * 屬性面板不做對話框的大小檢查（實測：面板接受 Scale 0.5，對話框說太小），只要求是正數。
 */
export function setScale(ed: SchEditor, node: SList, scale: number, strict = false): string | null {
  const info = imageInfo(node);
  if (!info) return null;
  if (!(scale > 0)) return 'Scale must be a positive number.';
  const bad = strict ? scaleProblem(info, scale) : null;
  if (bad) return bad;
  const off = transformOffset(node);
  const k = scale / info.scale;
  const next = { x: off.x * k, y: off.y * k };
  const at = getAt(node);
  ed.setImage(node, { scale, at: { x: at.x + next.x - off.x, y: at.y + next.y - off.y } });
  remember(node, next);
  return null;
}

/** 面板的 Width／Height：換算成縮放（寬高比不變）。 */
export function setImageSize(ed: SchEditor, node: SList, axis: 'w' | 'h', mm: number): string | null {
  const info = imageInfo(node);
  if (!info) return null;
  const base = (info.px[axis] * 25.4) / info.ppi;
  return setScale(ed, node, base > 0 ? mm / base : 0);
}
