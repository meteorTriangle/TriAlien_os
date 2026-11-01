// 視窗管理的純資料模型（不碰 DOM），負責位置、大小、焦點、Z-order、最大化／最小化與版面序列化。

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Viewport {
  w: number;
  h: number;
}

export interface WinState {
  id: string;
  appId: string;
  title: string;
  rect: Rect; // 一般（非最大化）狀態的位置與大小
  minimized: boolean;
  maximized: boolean;
  z: number;
  args: Record<string, string>;
}

/** 序列化後的版面中一個視窗的資料（依 Z-order 由下到上排列）。 */
export interface LayoutEntry {
  appId: string;
  title: string;
  rect: Rect;
  minimized: boolean;
  maximized: boolean;
  focused: boolean;
  args: Record<string, string>;
}

export interface Layout {
  version: 1;
  windows: LayoutEntry[];
}

export type WMEvent =
  | { type: 'open'; win: WinState }
  | { type: 'close'; id: string }
  | { type: 'change'; win: WinState }
  | { type: 'focus'; id: string | null };

export const MIN_W = 240;
export const MIN_H = 160;
export const TITLE_H = 32;
/** 標題列至少要保留在畫面內的寬度，確保視窗永遠拖得回來。 */
export const GRIP = 64;
export const MAX_WINDOWS = 50;
const CASCADE = 32;
const MAX_TITLE = 200;
const MAX_ARGS = 16;
const MAX_ARG_LEN = 4096;
export const APP_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export class WindowManager {
  private wins = new Map<string, WinState>();
  private zTop = 0;
  private seq = 0;
  private focusedId: string | null = null;
  private listeners = new Set<(e: WMEvent) => void>();

  constructor(private viewport: Viewport) {}

  on(fn: (e: WMEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: WMEvent) {
    for (const fn of this.listeners) fn(e);
  }

  get(id: string): WinState | undefined {
    return this.wins.get(id);
  }

  /** 依 Z-order 由下到上回傳所有視窗。 */
  list(): WinState[] {
    return [...this.wins.values()].sort((a, b) => a.z - b.z);
  }

  focused(): string | null {
    return this.focusedId;
  }

  /** 視窗實際顯示的矩形（最大化時填滿可用區域）。 */
  displayRect(id: string): Rect | undefined {
    const w = this.wins.get(id);
    if (!w) return undefined;
    return w.maximized ? { x: 0, y: 0, w: this.viewport.w, h: this.viewport.h } : { ...w.rect };
  }

  /** 把矩形限制在可用區域內：大小有下限與上限，標題列一定可以抓得到。 */
  clampRect(r: Rect): Rect {
    const vp = this.viewport;
    const w = clamp(Math.round(r.w), Math.min(MIN_W, vp.w), vp.w);
    const h = clamp(Math.round(r.h), Math.min(MIN_H, vp.h), vp.h);
    const x = clamp(Math.round(r.x), GRIP - w, vp.w - GRIP);
    const y = clamp(Math.round(r.y), 0, vp.h - TITLE_H);
    return { x, y, w, h };
  }

  private defaultRect(): Rect {
    const vp = this.viewport;
    const w = Math.min(800, Math.round(vp.w * 0.7));
    const h = Math.min(560, Math.round(vp.h * 0.7));
    const n = this.wins.size % 8;
    return { x: Math.round((vp.w - w) / 4) + n * CASCADE, y: 24 + n * CASCADE, w, h };
  }

  open(appId: string, title: string, opts: { rect?: Partial<Rect>; args?: Record<string, string>; maximized?: boolean; minimized?: boolean } = {}): WinState {
    if (!APP_ID_RE.test(appId)) throw new Error(`invalid app id: ${appId}`);
    if (this.wins.size >= MAX_WINDOWS) throw new Error('too many windows');
    const rect = this.clampRect({ ...this.defaultRect(), ...opts.rect });
    const win: WinState = {
      id: `w${++this.seq}`,
      appId,
      title: title.slice(0, MAX_TITLE),
      rect,
      minimized: false,
      maximized: !!opts.maximized,
      z: ++this.zTop,
      args: { ...opts.args },
    };
    this.wins.set(win.id, win);
    this.emit({ type: 'open', win: { ...win } });
    if (opts.minimized) {
      win.minimized = true;
      this.emit({ type: 'change', win: { ...win } });
    } else {
      this.setFocus(win.id);
    }
    return { ...win };
  }

  close(id: string) {
    if (!this.wins.delete(id)) return;
    this.emit({ type: 'close', id });
    if (this.focusedId === id) this.focusTop();
  }

  private setFocus(id: string | null) {
    if (this.focusedId === id) return;
    this.focusedId = id;
    this.emit({ type: 'focus', id });
  }

  /** 把最上層的非最小化視窗設為焦點；沒有則清除焦點。 */
  private focusTop() {
    const top = this.list().filter((w) => !w.minimized).pop();
    this.setFocus(top ? top.id : null);
  }

  focus(id: string) {
    const w = this.wins.get(id);
    if (!w) return;
    const changed = w.minimized || w.z !== this.zTop;
    w.minimized = false;
    if (w.z !== this.zTop) w.z = ++this.zTop;
    if (changed) this.emit({ type: 'change', win: { ...w } });
    this.setFocus(id);
  }

  move(id: string, x: number, y: number) {
    const w = this.wins.get(id);
    if (!w || w.maximized) return;
    w.rect = this.clampRect({ ...w.rect, x, y });
    this.emit({ type: 'change', win: { ...w } });
  }

  resize(id: string, width: number, height: number) {
    const w = this.wins.get(id);
    if (!w || w.maximized) return;
    w.rect = this.clampRect({ ...w.rect, w: width, h: height });
    this.emit({ type: 'change', win: { ...w } });
  }

  setTitle(id: string, title: string) {
    const w = this.wins.get(id);
    if (!w) return;
    w.title = title.slice(0, MAX_TITLE);
    this.emit({ type: 'change', win: { ...w } });
  }

  toggleMaximize(id: string) {
    const w = this.wins.get(id);
    if (!w) return;
    w.maximized = !w.maximized;
    this.emit({ type: 'change', win: { ...w } });
    this.focus(id);
  }

  minimize(id: string) {
    const w = this.wins.get(id);
    if (!w || w.minimized) return;
    w.minimized = true;
    this.emit({ type: 'change', win: { ...w } });
    if (this.focusedId === id) this.focusTop();
  }

  /** 工作列按鈕的行為：已是焦點則最小化，否則還原並設為焦點。 */
  toggleFromTaskbar(id: string) {
    if (this.focusedId === id) this.minimize(id);
    else this.focus(id);
  }

  /** 可用區域改變（瀏覽器縮放）時，重新限制所有視窗。 */
  setViewport(vp: Viewport) {
    this.viewport = { w: Math.max(1, vp.w), h: Math.max(1, vp.h) };
    for (const w of this.wins.values()) {
      w.rect = this.clampRect(w.rect);
      this.emit({ type: 'change', win: { ...w } });
    }
  }

  /** 重新以階梯方式排列所有視窗。 */
  cascade() {
    this.list().forEach((w, i) => {
      w.maximized = false;
      w.minimized = false;
      w.rect = this.clampRect({ ...w.rect, x: 24 + (i % 8) * CASCADE, y: 24 + (i % 8) * CASCADE });
      this.emit({ type: 'change', win: { ...w } });
    });
  }

  serialize(): Layout {
    return {
      version: 1,
      windows: this.list().map((w) => ({
        appId: w.appId,
        title: w.title,
        rect: { ...w.rect },
        minimized: w.minimized,
        maximized: w.maximized,
        focused: w.id === this.focusedId,
        args: { ...w.args },
      })),
    };
  }

  /** 依序重新開啟版面中的視窗（只開啟 isKnownApp 回報為 true 的 App），回傳開啟的數量。 */
  restore(entries: LayoutEntry[], isKnownApp: (appId: string) => boolean): number {
    let focusId: string | null = null;
    let n = 0;
    for (const e of entries) {
      if (!isKnownApp(e.appId) || this.wins.size >= MAX_WINDOWS) continue;
      const w = this.open(e.appId, e.title, { rect: e.rect, args: e.args, maximized: e.maximized, minimized: e.minimized });
      if (e.focused && !e.minimized) focusId = w.id;
      n++;
    }
    if (focusId) this.focus(focusId);
    return n;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6;

/**
 * 驗證並解析儲存的版面（來源是 localStorage，視為不可信）。
 * 不合法的項目會被略過，整體格式錯誤時回傳空陣列。
 */
export function parseLayout(raw: unknown): LayoutEntry[] {
  if (!isObj(raw) || raw.version !== 1 || !Array.isArray(raw.windows)) return [];
  const out: LayoutEntry[] = [];
  for (const w of raw.windows.slice(0, MAX_WINDOWS)) {
    if (!isObj(w) || typeof w.appId !== 'string' || !APP_ID_RE.test(w.appId)) continue;
    const r = w.rect;
    if (!isObj(r) || !isNum(r.x) || !isNum(r.y) || !isNum(r.w) || !isNum(r.h)) continue;
    const args: Record<string, string> = {};
    if (isObj(w.args)) {
      for (const [k, v] of Object.entries(w.args).slice(0, MAX_ARGS)) {
        if (typeof v === 'string' && k !== '__proto__' && k.length <= 64 && v.length <= MAX_ARG_LEN) args[k] = v;
      }
    }
    out.push({
      appId: w.appId,
      title: typeof w.title === 'string' ? w.title.slice(0, MAX_TITLE) : w.appId,
      rect: { x: r.x, y: r.y, w: r.w, h: r.h },
      minimized: w.minimized === true,
      maximized: w.maximized === true,
      focused: w.focused === true,
      args,
    });
  }
  return out;
}
