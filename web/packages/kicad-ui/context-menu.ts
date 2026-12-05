// KiCad 式右鍵（情境）選單：在游標處彈出，內容由 App 依選取物件決定（見 sch-context.ts）。
import type { ActionManager } from './actions';
import type { MenuEntry } from './menu-data';
import { MenuPopups, type DynamicItem } from './popup';

export class ContextMenu {
  private popups: MenuPopups;
  private dyn: Readonly<Record<string, DynamicItem>> = {};
  private off: (() => void) | null = null;
  private closeListeners = new Set<() => void>();

  /**
   * @param map 正規化路徑（例如 'Transform Selection/Rotate Clockwise'）→ KiCad 動作名稱
   * @param parent 放選單的元素（modal 對話框中的選單要放進對話框）
   */
  constructor(actions: ActionManager, map: Readonly<Record<string, string>>, parent?: () => HTMLElement) {
    this.popups = new MenuPopups(actions, map, { close: () => this.close(), dynamic: (p) => this.dyn[p], parent });
  }

  get isOpen(): boolean {
    return this.off !== null;
  }

  /**
   * 在 (x, y)（視窗座標）打開選單。
   * @param dynamic 路徑 → 隨狀態產生的項目（優先於動作對照）
   */
  open(items: MenuEntry[], x: number, y: number, dynamic: Readonly<Record<string, DynamicItem>> = {}): void {
    this.close();
    if (items.length === 0) return;
    this.dyn = dynamic;
    const box = this.popups.open(items, '', x, y, null);
    box.focus();
    // 與 GTK 相同：在選單外按一下只關閉選單，不會同時作用在底下的畫布
    const onDown = (ev: PointerEvent) => {
      if (this.popups.contains(ev.target as Node)) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.close();
    };
    const onKey = (ev: KeyboardEvent) => {
      // 選單開啟時鍵盤只操作選單
      ev.stopPropagation();
      if (this.popups.key(ev) === 'close') this.close();
    };
    const onBlur = () => this.close();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    this.off = () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }

  close(): void {
    if (!this.off) return;
    this.popups.closeFrom(0);
    this.off();
    this.off = null;
    this.dyn = {};
    for (const fn of [...this.closeListeners]) fn();
  }

  /** 選單關閉時通知（App 據此把焦點還給畫布）。 */
  onClose(fn: () => void): () => void {
    this.closeListeners.add(fn);
    return () => this.closeListeners.delete(fn);
  }
}
