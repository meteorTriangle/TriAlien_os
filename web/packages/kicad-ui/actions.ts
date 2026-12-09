// KiCad 動作：以 KiCad 10.0.8 的動作名稱登錄全部預設快捷鍵（kicad10/default.hotkeys），App 只為已實作的動作接上處理函式。
import { BROWSER_RESERVED, Shortcuts, formatCombo, type KeyEventLike, type Settings } from '@webos/settings';

export interface ActionImpl {
  run(): void;
  /** 目前是否可執行（選單項目的啟用狀態）；預設可執行。 */
  enabled?(): boolean;
  /** 勾選項目的狀態。 */
  checked?(): boolean;
}

/** 解析 KiCad `user.hotkeys`：每行「動作名稱 TAB 主要鍵 TAB 第二鍵」。 */
export function parseHotkeys(text: string): { id: string; key: string; key2: string }[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const [id, key = '', key2 = ''] = l.split('\t');
      return { id, key, key2 };
    });
}

/**
 * 不在 user.hotkeys 裡、KiCad 固定使用的鍵（D12A-2）：Esc 取消、Ctrl+Q 結束、Ctrl+W 關閉（後兩者是 wx 的標準選單快捷鍵）。
 * 不可自訂；Ctrl+Q／Ctrl+W 是瀏覽器保留鍵，鍵盤未鎖定時另有替代鍵。
 * `common.Control.close` 不是 KiCad 的動作名稱（KiCad 的 Close 是 wxID_CLOSE 選單項目），是 WebOS 為它取的名稱，不會寫進 user.hotkeys。
 */
export const FIXED_KEYS: Readonly<Record<string, string>> = {
  'common.Interactive.cancel': 'Esc',
  'common.Control.quit': 'Ctrl+Q',
  'common.Control.close': 'Ctrl+W',
};

/**
 * 每次分派動作（快捷鍵或選單）時在 window 上送出的事件，detail 為 {@link ActionEventDetail}。
 * App 不依賴它；給瀏覽器端的驗收測試觀察「按鍵確實觸發了哪個 KiCad 動作」（PARITY §3.4）。
 */
export const ACTION_EVENT = 'kicad-action';

export interface ActionEventDetail {
  id: string;
  via: 'key' | 'menu';
  /** 有實作且啟用、已執行。 */
  ran: boolean;
}

export interface ActionManagerOptions {
  /** KiCad user.hotkeys 文字（kicad10/default.hotkeys）。 */
  hotkeys: string;
  /** 要登錄的動作名稱前綴（第一段），例如 ['eeschema', 'common']；依序為範圍優先序（前者優先）。 */
  scopes: string[];
  /**
   * 只登錄符合的動作（KiCad 每個編輯器只登錄自己的工具：例如符號編輯器與原理圖同屬 `eeschema` 範圍，
   * 但沒有 W＝畫導線）。沒有指定時登錄範圍內的全部動作。
   */
  include?(id: string): boolean;
  settings?: Settings;
  /** 按下了尚未實作的動作的快捷鍵（或點了選單），供 App 顯示提示。 */
  onUnsupported?(id: string): void;
  /** 回傳 true 時暫停所有快捷鍵（例如對話框開啟中）。 */
  blocked?(): boolean;
  /** Ctrl+C／X／V 不處理，交給瀏覽器送出 copy／cut／paste 事件（系統剪貼簿不需要授權就能讀寫）。 */
  nativeClipboard?: boolean;
}

export class ActionManager {
  readonly shortcuts: Shortcuts;
  private impls = new Map<string, ActionImpl>();
  private listeners = new Set<() => void>();
  /** 正在執行的動作是怎麼觸發的（快捷鍵＝`key`，選單與工具列＝`menu`）；繪圖工具靠它分辨「從游標開始」與「等第一次點擊」。 */
  via: ActionEventDetail['via'] = 'menu';

  constructor(private opts: ActionManagerOptions) {
    this.shortcuts = new Shortcuts({ ctrlIsMod: true, reserved: BROWSER_RESERVED, settings: opts.settings, settingKey: 'kicad.hotkeys' });
    const wanted = (id: string) => opts.scopes.includes(id.split('.')[0]) && (!opts.include || opts.include(id));
    for (const { id, key, key2 } of parseHotkeys(opts.hotkeys)) {
      if (!wanted(id)) continue;
      this.shortcuts.register({ id, combo: key, combo2: key2, scope: id.split('.')[0], fixed: FIXED_KEYS[id], handler: () => this.dispatch(id) });
    }
    for (const [id, fixed] of Object.entries(FIXED_KEYS))
      if (wanted(id) && !this.shortcuts.def(id)) this.shortcuts.register({ id, combo: '', fixed, exported: false, scope: id.split('.')[0], handler: () => this.dispatch(id) });
    this.shortcuts.setScopes(opts.scopes);
    // 快捷鍵改變（使用者自訂、鍵盤鎖定）時，選單與工具列的提示也要更新
    this.shortcuts.onChange(() => this.emit());
  }

  /** EDA 全螢幕＋Keyboard Lock 的狀態（殼層的 'window' 事件）：鎖定時瀏覽器保留鍵直接分派，不再顯示替代鍵。 */
  setKeyboardLocked(locked: boolean): void {
    this.shortcuts.setKeyboardLocked(locked);
  }

  /** 接上動作的實作；回傳解除的函式。未登錄的 id（例如沒有快捷鍵資料的動作）也可以實作，只是沒有快捷鍵。 */
  implement(id: string, impl: ActionImpl | (() => void)): () => void {
    this.impls.set(id, typeof impl === 'function' ? { run: impl } : impl);
    this.emit();
    return () => {
      this.impls.delete(id);
      this.emit();
    };
  }

  implemented(id: string): boolean {
    return this.impls.has(id);
  }

  enabled(id: string): boolean {
    const a = this.impls.get(id);
    return !!a && (a.enabled?.() ?? true);
  }

  checked(id: string): boolean {
    return this.impls.get(id)?.checked?.() ?? false;
  }

  /** 執行動作（選單或程式呼叫）；未實作時通知 onUnsupported，停用時不做事。回傳是否執行。 */
  run(id: string): boolean {
    return this.exec(id, 'menu');
  }

  /** 選單上顯示的快捷鍵：主要鍵，加上第二鍵或瀏覽器保留鍵的替代鍵（以「 / 」分隔）。 */
  keyText(id: string): string {
    if (!this.shortcuts.def(id) && FIXED_KEYS[id]) return formatCombo(FIXED_KEYS[id], this.shortcuts.platform, true);
    return this.shortcuts.displayAll(id).join(' / ');
  }

  /** 分派 keydown；回傳是否已處理。 */
  handleKeydown(ev: KeyEventLike): boolean {
    if (this.opts.blocked?.()) return false;
    if (this.opts.nativeClipboard && (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ['c', 'x', 'v'].includes(ev.key.toLowerCase())) return false;
    // 焦點在按鈕／連結上時，Tab／Enter／Space 保留給鍵盤操作（KiCad 的 Tab＝下一個網路項目、Return＝點擊、Space＝相對原點）
    const tag = ((ev.target as { tagName?: string } | null)?.tagName ?? '').toUpperCase();
    if ((tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') && (ev.key === 'Tab' || ev.key === 'Enter' || ev.key === ' ')) return false;
    if (ev.key === 'Escape' && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.isComposing) {
      if (this.exec('common.Interactive.cancel', 'key')) {
        ev.preventDefault();
        return true;
      }
      return false;
    }
    return this.shortcuts.handleKeydown(ev);
  }

  attach(target: Window | HTMLElement): () => void {
    const fn = (ev: Event) => void this.handleKeydown(ev as KeyboardEvent);
    target.addEventListener('keydown', fn);
    return () => target.removeEventListener('keydown', fn);
  }

  /** 動作狀態可能改變（執行過動作、實作變更）時通知；選單與工具列據此更新。 */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 外部狀態改變（例如選取改變）時呼叫，讓選單與工具列更新啟用狀態。 */
  notify(): void {
    this.emit();
  }

  private dispatch(id: string): void | false {
    if (this.opts.blocked?.()) return false;
    // 同一個鍵還有別的動作可以執行時讓給它（KiCad 的工具各管自己的鍵：/ 在畫弧時是弧的姿態、佈線時是走線姿態；
    // Backspace 在畫多邊形時刪最後一點、佈線時退一段）
    const a = this.impls.get(id);
    if ((!a || (a.enabled && !a.enabled())) && this.otherEnabledFor(id)) return false;
    // 與 KiCad 相同：快捷鍵屬於這個編輯器，即使尚未實作或停用也吃掉按鍵（避免觸發瀏覽器的預設行為，例如 Ctrl+F）
    this.exec(id, 'key');
  }

  /** 和 id 綁同一個鍵、已實作而且可以執行的另一個動作。 */
  private otherEnabledFor(id: string): boolean {
    const keys = [this.shortcuts.binding(id, 0), this.shortcuts.binding(id, 1)].filter((k): k is string => !!k);
    if (!keys.length) return false;
    for (const [other, impl] of this.impls) {
      if (other === id || !this.shortcuts.def(other) || (impl.enabled && !impl.enabled())) continue;
      if ([this.shortcuts.binding(other, 0), this.shortcuts.binding(other, 1)].some((k) => !!k && keys.includes(k))) return true;
    }
    return false;
  }

  private exec(id: string, via: ActionEventDetail['via']): boolean {
    const a = this.impls.get(id);
    let ran = false;
    if (!a) this.opts.onUnsupported?.(id);
    else if (!a.enabled || a.enabled()) {
      this.via = via;
      a.run();
      this.emit();
      ran = true;
    }
    if (typeof globalThis.dispatchEvent === 'function') globalThis.dispatchEvent(new CustomEvent<ActionEventDetail>(ACTION_EVENT, { detail: { id, via, ran } }));
    return ran;
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
