// 把 WindowManager 的狀態畫成 DOM 視窗，並處理拖曳、縮放與按鈕。
import { h } from '../dom';
import type { WMEvent, WinState, WindowManager } from './model';

/** App 需要先啟動後端服務時，殼層用它更新「啟動中」畫面。 */
export interface StartupUI {
  status(text: string): void;
  /** 顯示錯誤與「重試」按鈕。 */
  error(message: string, retry: () => void): void;
  /** 服務就緒：載入 App 的 iframe。 */
  ready(): void;
}

export interface ViewHooks {
  /** 視窗內容的網址；回傳 null 表示 App 不存在（視窗會顯示錯誤訊息）。 */
  urlFor(win: WinState): string | null;
  iconFor(win: WinState): string;
  /** 回傳 true 表示由殼層先處理服務啟動（之後呼叫 ui.ready() 才載入 iframe）。 */
  startup?(win: WinState, ui: StartupUI): boolean;
  onFrame(winId: string, iframe: HTMLIFrameElement): void;
  onRemove(winId: string): void;
  onContextMenu(winId: string, x: number, y: number): void;
  /** 標題列是否顯示「EDA 全螢幕」按鈕（宣告 keyboardLock 的 App）。 */
  fullscreenable?(win: WinState): boolean;
  /** 按了「EDA 全螢幕」按鈕（在點擊事件中呼叫，可直接 requestFullscreen）。 */
  onFullscreen?(winId: string): void;
}

interface Parts {
  root: HTMLDivElement;
  title: HTMLSpanElement;
  maxBtn: HTMLButtonElement;
}

type Edge = 'e' | 's' | 'se';

export class WindowView {
  private els = new Map<string, Parts>();

  constructor(
    private wm: WindowManager,
    private layer: HTMLElement,
    private hooks: ViewHooks,
  ) {
    wm.on((e) => this.onEvent(e));
  }

  /** 視窗的根元素（全螢幕用）。 */
  rootOf(winId: string): HTMLDivElement | undefined {
    return this.els.get(winId)?.root;
  }

  /** 視窗的 App iframe（尚未載入時 undefined）。 */
  frameOf(winId: string): HTMLIFrameElement | undefined {
    return this.els.get(winId)?.root.querySelector<HTMLIFrameElement>('.win-body > iframe') ?? undefined;
  }

  /** 視窗 id 對應的 iframe（供焦點偵測）。 */
  winIdOf(el: Element | null): string | undefined {
    return (el?.closest('.win') as HTMLElement | null)?.dataset.id;
  }

  private onEvent(e: WMEvent) {
    switch (e.type) {
      case 'open':
        this.create(e.win);
        break;
      case 'change':
        this.update(e.win);
        break;
      case 'close': {
        const root = this.els.get(e.id)?.root;
        // 關掉的是有鍵盤焦點的視窗（例如 App 自己以 Ctrl+W 關閉）：焦點交給下一個視窗，否則留在桌面，避免鍵盤失去焦點
        const hadFocus = !!root && root.contains(document.activeElement);
        root?.remove();
        this.els.delete(e.id);
        this.hooks.onRemove(e.id);
        if (hadFocus) queueMicrotask(() => this.restoreFocus());
        break;
      }
      case 'focus':
        for (const [id, p] of this.els) p.root.classList.toggle('focused', id === e.id);
        break;
    }
  }

  private restoreFocus() {
    const next = this.wm.focused();
    const frame = next ? this.frameOf(next) : undefined;
    if (frame) frame.focus();
    else window.focus();
  }

  private create(win: WinState) {
    const id = win.id;
    const btn = (label: string, title: string, fn: () => void, cls = '') =>
      h('button', { class: `win-btn ${cls}`, type: 'button', title, 'aria-label': title, onclick: (ev: MouseEvent) => (ev.stopPropagation(), fn()) }, label);
    const title = h('span', { class: 'win-title' }, win.title);
    const maxBtn = btn('□', '最大化', () => this.wm.toggleMaximize(id));
    const titlebar = h(
      'div',
      { class: 'win-titlebar' },
      h('span', { class: 'win-icon' }, this.hooks.iconFor(win)),
      title,
      h(
        'div',
        { class: 'win-buttons' },
        this.hooks.fullscreenable?.(win) ? btn('⛶', 'EDA 全螢幕（鎖定鍵盤：Ctrl+W、Ctrl+N 等鍵交給 App；按住 Esc 離開）', () => this.hooks.onFullscreen?.(id), 'fullscreen') : null,
        btn('–', '最小化', () => this.wm.minimize(id)),
        maxBtn,
        btn('×', '關閉', () => this.wm.close(id), 'close'),
      ),
    );
    const url = this.hooks.urlFor(win);
    const body = h('div', { class: 'win-body' });
    let frame: HTMLIFrameElement | null = null;
    const mount = () => {
      if (frame || !url || !this.els.has(id)) return;
      frame = h('iframe', { src: url, title: win.title, allow: 'clipboard-read; clipboard-write; fullscreen' });
      body.querySelector('.win-startup')?.remove();
      body.append(frame);
      this.hooks.onFrame(id, frame);
    };
    let startupUI: StartupUI | null = null;
    if (url && this.hooks.startup) {
      const text = h('div', { class: 'win-startup-text', role: 'status' }, '準備啟動服務…');
      const retry = h('button', { class: 'win-startup-retry', type: 'button', hidden: true }, '重試');
      const box = h('div', { class: 'win-startup' }, h('div', { class: 'win-startup-spinner', 'aria-hidden': 'true' }), text, retry);
      startupUI = {
        status: (t) => {
          text.textContent = t;
          text.classList.remove('error');
          retry.hidden = true;
        },
        error: (m, again) => {
          text.textContent = m;
          text.classList.add('error');
          box.classList.add('failed');
          retry.hidden = false;
          retry.onclick = () => {
            box.classList.remove('failed');
            retry.hidden = true;
            again();
          };
        },
        ready: mount,
      };
      if (this.hooks.startup(win, startupUI)) body.append(box);
      else startupUI = null;
    }
    if (!url) body.append(h('div', { class: 'win-error' }, `找不到 App：${win.appId}`));
    const root = h('div', { class: 'win', 'data-id': id, role: 'dialog', 'aria-label': win.title }, titlebar, body);
    for (const edge of ['e', 's', 'se'] as Edge[]) {
      const handle = h('div', { class: `win-resize win-resize-${edge}` });
      this.dragOn(handle, id, edge);
      root.append(handle);
    }
    this.dragOn(titlebar, id, 'move');
    titlebar.addEventListener('dblclick', (ev) => {
      if ((ev.target as Element).closest('.win-buttons')) return;
      this.wm.toggleMaximize(id);
    });
    titlebar.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      this.hooks.onContextMenu(id, ev.clientX, ev.clientY);
    });
    root.addEventListener('pointerdown', () => this.wm.focus(id), true);
    this.layer.append(root);
    this.els.set(id, { root, title, maxBtn });
    this.update(win);
    if (url && !startupUI) mount();
  }

  private update(win: WinState) {
    const p = this.els.get(win.id);
    if (!p) return;
    const r = this.wm.displayRect(win.id)!;
    const s = p.root.style;
    s.left = `${r.x}px`;
    s.top = `${r.y}px`;
    s.width = `${r.w}px`;
    s.height = `${r.h}px`;
    s.zIndex = String(win.z);
    p.root.classList.toggle('minimized', win.minimized);
    p.root.classList.toggle('maximized', win.maximized);
    p.title.textContent = win.title;
    p.root.setAttribute('aria-label', win.title);
    p.maxBtn.textContent = win.maximized ? '❐' : '□';
    p.maxBtn.title = win.maximized ? '還原' : '最大化';
  }

  /** 以 pointer capture 實作拖曳（移動或縮放）；拖曳期間停用 iframe 的指標事件，避免事件被 iframe 吃掉。 */
  private dragOn(el: HTMLElement, id: string, mode: 'move' | Edge) {
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || (ev.target as Element).closest('.win-buttons')) return;
      const win = this.wm.get(id);
      if (!win || win.maximized) return;
      ev.preventDefault();
      const start = { x: ev.clientX, y: ev.clientY, r: { ...win.rect } };
      el.setPointerCapture(ev.pointerId);
      this.layer.classList.add('dragging');
      const move = (e: PointerEvent) => {
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (mode === 'move') this.wm.move(id, start.r.x + dx, start.r.y + dy);
        else this.wm.resize(id, start.r.w + (mode !== 's' ? dx : 0), start.r.h + (mode !== 'e' ? dy : 0));
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        this.layer.classList.remove('dragging');
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }
}
