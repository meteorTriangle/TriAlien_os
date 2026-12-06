// KiCad 的 Preferences → Mouse and Touchpad（欄位、選項、預設值照 KiCad 10.0.8：kicad10/dialogs/preferences/）
// 與依設定解讀滾輪／觸控板／滑鼠按鍵的純函式。
import type { Settings } from '@webos/settings';

export type LeftDrag = 'select' | 'selected' | 'any';
export type ButtonDrag = 'pan' | 'zoom' | 'none';
export type ModKey = 'none' | 'ctrl' | 'shift' | 'alt';

export interface MousePrefs {
  autoPan: boolean;
  autoPanSpeed: number;
  zoomAccel: boolean;
  zoomSpeedAuto: boolean;
  zoomSpeed: number;
  leftDrag: LeftDrag;
  middleDrag: ButtonDrag;
  rightDrag: ButtonDrag;
  motionPanKey: ModKey;
  scrollZoom: ModKey;
  scrollPanV: ModKey;
  scrollPanH: ModKey;
  reverseZoom: boolean;
  reversePanH: boolean;
  horizontalPan: boolean;
}

export const MOUSE_DEFAULTS: MousePrefs = {
  autoPan: false,
  autoPanSpeed: 5,
  zoomAccel: false,
  zoomSpeedAuto: true,
  zoomSpeed: 1,
  leftDrag: 'selected',
  middleDrag: 'pan',
  rightDrag: 'pan',
  motionPanKey: 'none',
  scrollZoom: 'none',
  scrollPanV: 'shift',
  scrollPanH: 'ctrl',
  reverseZoom: false,
  reversePanH: false,
  horizontalPan: true,
};

/** 「Reset to Trackpad Defaults」：雙指上下左右平移，Ctrl（或雙指縮放手勢）縮放。 */
export const TRACKPAD_SCROLL: Pick<MousePrefs, 'scrollZoom' | 'scrollPanV' | 'scrollPanH' | 'horizontalPan'> = { scrollZoom: 'ctrl', scrollPanV: 'none', scrollPanH: 'shift', horizontalPan: true };

const CHOICES: { [K in keyof MousePrefs]?: readonly string[] } = {
  leftDrag: ['select', 'selected', 'any'],
  middleDrag: ['pan', 'zoom', 'none'],
  rightDrag: ['pan', 'zoom', 'none'],
  motionPanKey: ['none', 'alt', 'ctrl', 'shift'],
  scrollZoom: ['none', 'ctrl', 'shift', 'alt'],
  scrollPanV: ['none', 'ctrl', 'shift', 'alt'],
  scrollPanH: ['none', 'ctrl', 'shift', 'alt'],
};

export function normalizeMousePrefs(v: unknown): MousePrefs {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...MOUSE_DEFAULTS };
  for (const [k, def] of Object.entries(MOUSE_DEFAULTS) as [keyof MousePrefs, unknown][]) {
    const x = o[k];
    if (typeof x !== typeof def) continue;
    if (typeof x === 'number') out[k] = Number.isFinite(x) ? Math.min(10, Math.max(1, Math.round(x))) : def;
    else if (typeof x === 'string') out[k] = CHOICES[k]?.includes(x) ? x : def;
    else out[k] = x;
  }
  return out as unknown as MousePrefs;
}

export interface MousePrefsStore {
  get(): MousePrefs;
  set(v: MousePrefs): void;
}

const stores = new WeakMap<Settings, MousePrefsStore>();
const isRaw = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function mousePrefsStore(settings: Settings): MousePrefsStore {
  let store = stores.get(settings);
  if (!store) {
    const key = settings.define('kicad.mouse', { default: {} as Record<string, unknown>, validate: isRaw });
    store = { get: () => normalizeMousePrefs(settings.get(key)), set: (v) => settings.set(key, { ...normalizeMousePrefs(v) }) };
    stores.set(settings, store);
  }
  return store;
}

export interface WheelInput {
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** 0＝像素、1＝行、2＝頁。 */
  deltaMode?: number;
}

/** 追蹤鍵盤上的 Ctrl 是否按著；視窗失焦時視為放開。 */
export function trackCtrlKey(target: Pick<Window, 'addEventListener'>): () => boolean {
  let down = false;
  const update = (e: Event) => {
    const k = e as KeyboardEvent;
    if (k.key === 'Control') down = k.type === 'keydown';
  };
  target.addEventListener('keydown', update, true);
  target.addEventListener('keyup', update, true);
  target.addEventListener('blur', () => (down = false));
  return () => down;
}

export type WheelAction = { zoom: number } | { pan: { x: number; y: number } };

const PX_PER_LINE = 20;
const PINCH_SENSITIVITY = 0.01;

/**
 * 一次滾輪事件要做什麼。`ctrlDown` 是鍵盤上的 Ctrl 是否真的按著：瀏覽器把觸控板的雙指縮放送成
 * `ctrlKey` 的滾輪事件，沒有按鍵時一律當縮放。`pan` 的值直接給 view.pan（內容移動的像素）。
 * `elapsedMs` 是距上次滾輪事件的時間（縮放加速用）。
 */
export function wheelAction(p: MousePrefs, e: WheelInput, ctrlDown: boolean, elapsedMs = Infinity): WheelAction {
  const unit = e.deltaMode === 1 ? PX_PER_LINE : e.deltaMode === 2 ? 400 : 1;
  const dx = e.deltaX * unit;
  const dy = e.deltaY * unit;
  const reverse = p.reverseZoom ? -1 : 1;
  if (e.ctrlKey && !ctrlDown) return { zoom: Math.exp(-dy * PINCH_SENSITIVITY * reverse) };
  const mod: ModKey = e.ctrlKey ? 'ctrl' : e.shiftKey ? 'shift' : e.altKey ? 'alt' : 'none';
  const panX = (v: number): WheelAction => ({ pan: { x: p.reversePanH ? v : -v, y: 0 } });
  // 瀏覽器在 Shift＋滾輪時可能把位移放在 deltaX
  const wheel = dy !== 0 ? dy : dx;
  if (p.horizontalPan && Math.abs(dx) > Math.abs(dy) && !(mod === 'shift' && dy === 0)) return panX(dx);
  if (mod === p.scrollPanH && mod !== p.scrollZoom) return panX(wheel);
  if (mod === p.scrollPanV && mod !== p.scrollZoom) return { pan: { x: 0, y: -wheel } };
  if (wheel === 0) return { zoom: 1 };
  let step = p.zoomSpeedAuto ? 1.15 : 1 + 0.04 * p.zoomSpeed;
  if (p.zoomAccel && elapsedMs < 80) step = 1 + (step - 1) * 2;
  return { zoom: wheel * reverse < 0 ? step : 1 / step };
}

/** 中鍵／右鍵拖曳設定為 Zoom 時：往上拖放大。 */
export const dragZoomFactor = (dyPixels: number): number => Math.exp(-dyPixels * 0.01);

/**
 * 左鍵按在物件上時能不能直接拖它走：'selected'（KiCad 預設）只有已選取的物件可以，否則拖曳是框選。
 */
export const canDragItem = (p: MousePrefs, alreadySelected: boolean): boolean => p.leftDrag === 'any' || (p.leftDrag === 'selected' && alreadySelected);

export const motionPans = (p: MousePrefs, e: { ctrlKey: boolean; shiftKey: boolean; altKey: boolean; buttons: number }): boolean =>
  e.buttons === 0 && ((p.motionPanKey === 'ctrl' && e.ctrlKey) || (p.motionPanKey === 'shift' && e.shiftKey) || (p.motionPanKey === 'alt' && e.altKey));

/** 移動物件時游標靠近畫布邊緣要自動平移的量（像素；內容移動方向）。 */
export function autoPanDelta(p: MousePrefs, pos: { x: number; y: number }, size: { w: number; h: number }, margin = 30): { x: number; y: number } {
  if (!p.autoPan) return { x: 0, y: 0 };
  const step = p.autoPanSpeed * 2;
  const axis = (v: number, max: number): number => (v < margin ? step : v > max - margin ? -step : 0);
  return { x: axis(pos.x, size.w), y: axis(pos.y, size.h) };
}

export type CrosshairMode = 'small' | 'full' | '45';

/** KiCad 的游標：小十字（80 px）、全視窗十字、全視窗 45°。呼叫端設定顏色與線寬後 stroke()。 */
export function traceCrosshair(ctx: Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo'>, mode: CrosshairMode, x: number, y: number, w: number, h: number): void {
  if (mode === 'full') {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  } else if (mode === '45') {
    const d = Math.max(w, h);
    ctx.moveTo(x - d, y - d);
    ctx.lineTo(x + d, y + d);
    ctx.moveTo(x - d, y + d);
    ctx.lineTo(x + d, y - d);
  } else {
    ctx.moveTo(x - 40, y);
    ctx.lineTo(x + 40, y);
    ctx.moveTo(x, y - 40);
    ctx.lineTo(x, y + 40);
  }
}
