// EDA 全螢幕＋Keyboard Lock（PARITY §3.3 第 1 項；D12A-34）。
// 一般視窗模式下瀏覽器不讓網頁攔截 Ctrl+W、Ctrl+N 等鍵；把 App 的視窗全螢幕後由頂層視窗呼叫 navigator.keyboard.lock()
// （Chromium），這些鍵就會照一般按鍵送到目前有焦點的 iframe。Firefox／Safari 沒有 Keyboard Lock：只有全螢幕，保留鍵仍由替代鍵處理。
import type { WindowState } from './sdk/protocol';

/** navigator.keyboard（Keyboard Lock API）中用到的部分。 */
export interface KeyboardLockApi {
  lock(keyCodes?: string[]): Promise<void>;
  unlock(): void;
}

/** document 中用到的部分（方便測試）。 */
export interface FullscreenDoc {
  readonly fullscreenElement: Element | null;
  exitFullscreen(): Promise<void>;
  addEventListener(type: 'fullscreenchange', fn: () => void): void;
  removeEventListener(type: 'fullscreenchange', fn: () => void): void;
}

export interface EdaFullscreenDeps {
  doc: FullscreenDoc;
  keyboard?: KeyboardLockApi;
  /** 視窗的全螢幕狀態改變（進入、離開、鎖定失敗）。 */
  onChange(winId: string, state: WindowState): void;
}

export class EdaFullscreen {
  private winId: string | null = null;
  private el: Element | null = null;
  private locked = false;
  private readonly onFsChange = () => this.sync();

  constructor(private deps: EdaFullscreenDeps) {
    deps.doc.addEventListener('fullscreenchange', this.onFsChange);
  }

  dispose(): void {
    this.deps.doc.removeEventListener('fullscreenchange', this.onFsChange);
  }

  /** 目前全螢幕的視窗。 */
  active(): string | null {
    return this.winId;
  }

  state(winId: string): WindowState {
    const on = this.winId === winId;
    return { fullscreen: on, keyboardLocked: on && this.locked };
  }

  /**
   * 把視窗的元素全螢幕並鎖定鍵盤。要在使用者操作（點擊、按鍵）的事件中呼叫，否則瀏覽器會拒絕全螢幕（丟出錯誤）。
   * 鎖定失敗（Firefox 沒有 API、或瀏覽器拒絕）時仍維持全螢幕，keyboardLocked＝false。
   */
  async enter(winId: string, el: Element & { requestFullscreen(opts?: FullscreenOptions): Promise<void> }): Promise<WindowState> {
    if (this.winId === winId && this.deps.doc.fullscreenElement === el) return this.state(winId);
    if (this.winId && this.winId !== winId) await this.exit();
    await el.requestFullscreen({ navigationUI: 'hide' });
    this.winId = winId;
    this.el = el;
    this.locked = false;
    if (this.deps.keyboard) {
      try {
        await this.deps.keyboard.lock();
        // 鎖定是非同步的：完成前若已離開全螢幕，就不算鎖定
        this.locked = this.winId === winId;
      } catch {
        this.locked = false;
      }
    }
    if (this.winId === winId) this.deps.onChange(winId, this.state(winId));
    return this.state(winId);
  }

  /** 離開全螢幕（沒有全螢幕時不做事）。 */
  async exit(): Promise<void> {
    if (!this.winId) return;
    const was = this.release();
    if (this.deps.doc.fullscreenElement) await this.deps.doc.exitFullscreen().catch(() => undefined);
    if (was) this.deps.onChange(was, { fullscreen: false, keyboardLocked: false });
  }

  /** 視窗要關閉：若它在全螢幕中，先離開。 */
  closing(winId: string): void {
    if (this.winId === winId) void this.exit();
  }

  /** 使用者以 Esc（鎖定時要按住）或瀏覽器介面離開全螢幕。 */
  private sync(): void {
    if (!this.winId || this.deps.doc.fullscreenElement === this.el) return;
    const was = this.release();
    if (was) this.deps.onChange(was, { fullscreen: false, keyboardLocked: false });
  }

  private release(): string | null {
    const was = this.winId;
    if (this.locked) this.deps.keyboard?.unlock();
    this.winId = null;
    this.el = null;
    this.locked = false;
    return was;
  }
}

/** 目前瀏覽器的 Keyboard Lock API（沒有時 undefined）。 */
export function keyboardLockApi(nav: Navigator = navigator): KeyboardLockApi | undefined {
  const k = (nav as Navigator & { keyboard?: Partial<KeyboardLockApi> }).keyboard;
  return k && typeof k.lock === 'function' && typeof k.unlock === 'function' ? (k as KeyboardLockApi) : undefined;
}
