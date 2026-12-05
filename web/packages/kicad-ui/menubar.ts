// KiCad 式選單列：選單樹來自 kicad10/*.md，項目以「路徑 → 動作名稱」對照到 ActionManager。
// 尚未實作的項目照樣顯示但停用（KICAD10_PARITY §2.2），讓位置記憶與 KiCad 一致。
import type { ActionManager } from './actions';
import { normLabel, type MenuEntry } from './menu-data';
import { MenuPopups, el, type DynamicItem } from './popup';

export { UNSUPPORTED_TITLE } from './popup';

type Sub = Extract<MenuEntry, { type: 'menu' }>;

export interface MenuBarOptions {
  dynamic?(path: string): DynamicItem | undefined;
  submenu?(path: string): MenuEntry[] | undefined;
}

export class MenuBar {
  readonly el: HTMLElement;
  private tops: HTMLButtonElement[] = [];
  private popups: MenuPopups;
  private openTop = -1;
  private offDoc: (() => void) | null = null;

  /**
   * @param menus 選單樹
   * @param actions 動作管理
   * @param map 正規化路徑（例如 'File/Save As'）→ KiCad 動作名稱
   */
  constructor(
    private menus: MenuEntry[],
    actions: ActionManager,
    private map: Readonly<Record<string, string>>,
    opts?: MenuBarOptions,
  ) {
    this.popups = new MenuPopups(actions, map, {
      close: () => this.close(),
      dynamic: opts?.dynamic,
      submenu: opts?.submenu,
    });
    this.el = el('div', 'kui-menubar');
    this.el.setAttribute('role', 'menubar');
    menus.forEach((m, i) => {
      if (m.type !== 'menu') return;
      const b = el('button', 'kui-menubar-item', m.label);
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.setAttribute('aria-haspopup', 'true');
      b.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        if (this.openTop === i) this.close();
        else this.openMenu(i);
      });
      b.addEventListener('pointerenter', () => {
        if (this.openTop >= 0 && this.openTop !== i) this.openMenu(i);
      });
      this.tops.push(b);
      this.el.append(b);
    });
  }

  get isOpen(): boolean {
    return this.openTop >= 0;
  }

  /** 該路徑對應的動作名稱（沒有對照時 undefined）。 */
  actionFor(path: string): string | undefined {
    return this.map[path];
  }

  close(): void {
    this.popups.closeFrom(0);
    this.tops.forEach((t) => t.classList.remove('open'));
    this.openTop = -1;
    this.offDoc?.();
    this.offDoc = null;
  }

  dispose(): void {
    this.close();
    this.el.remove();
  }

  private openMenu(i: number): void {
    this.close();
    const m = this.menus.filter((x): x is Sub => x.type === 'menu')[i];
    if (!m) return;
    this.openTop = i;
    const b = this.tops[i];
    b.classList.add('open');
    const r = b.getBoundingClientRect();
    this.popups.open(m.items, normLabel(m.label), r.left, r.bottom, b);
    const onDown = (ev: PointerEvent) => {
      const t = ev.target as Node;
      if (!this.el.contains(t) && !this.popups.contains(t)) this.close();
    };
    const onKey = (ev: KeyboardEvent) => {
      // 選單開啟時鍵盤只操作選單（與 KiCad 相同）
      ev.stopPropagation();
      const r = this.popups.key(ev);
      if (r === 'next') this.openMenu((this.openTop + 1) % this.tops.length);
      else if (r === 'prev') this.openMenu((this.openTop - 1 + this.tops.length) % this.tops.length);
      else if (r === 'close') this.close();
    };
    const onBlur = () => this.close();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    this.offDoc = () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }
}
