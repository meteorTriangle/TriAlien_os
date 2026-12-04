// KiCad 式工具列：內容來自 kicad10/toolbars/*.json（KiCad 的預設工具列），按鈕執行 ActionManager 的動作。
// 未實作的工具照樣顯示但停用（KICAD10_PARITY §2.2）。群組（TB_GROUP）與 KiCad 相同：顯示最後使用的項目，右下角的小三角形展開群組。
import type { ActionManager } from './actions';
import { iconElement } from './icons';
import { actionLabel } from './labels';
import { UNSUPPORTED_TITLE } from './menubar';
import type { ToolbarItem } from './toolbar-data';

export type ToolbarOrientation = 'horizontal' | 'vertical';

interface Btn {
  id: string;
  el: HTMLButtonElement;
}

interface Group {
  el: HTMLButtonElement;
  items: string[];
  current: string;
  name: string;
}

export class Toolbar {
  readonly el: HTMLElement;
  private buttons: Btn[] = [];
  private groups: Group[] = [];
  private flyout: HTMLElement | null = null;
  private offFlyout: (() => void) | null = null;
  private off: () => void;

  constructor(
    items: ToolbarItem[],
    private actions: ActionManager,
    orientation: ToolbarOrientation,
    /** CONTROL 項目（例如變體選擇器）的產生器；回傳 null 則不顯示。 */
    controls: Readonly<Record<string, () => HTMLElement | null>> = {},
  ) {
    this.el = document.createElement('div');
    this.el.className = `kui-toolbar ${orientation}`;
    this.el.setAttribute('role', 'toolbar');
    this.el.setAttribute('aria-orientation', orientation);
    for (const it of items) {
      if (it.type === 'SEPARATOR') this.el.append(Object.assign(document.createElement('span'), { className: 'kui-tb-sep' }));
      else if (it.type === 'SPACER') this.el.append(Object.assign(document.createElement('span'), { className: 'kui-tb-spacer' }));
      else if (it.type === 'TOOL') this.el.append(this.button(it.name));
      else if (it.type === 'TB_GROUP') this.el.append(this.group(it.group_name, it.group_items.map((g) => g.name)));
      else {
        const c = controls[it.name]?.();
        if (c) this.el.append(c);
      }
    }
    this.off = actions.onChange(() => this.update());
    this.update();
  }

  /** 依動作狀態更新啟用與勾選（也在 ActionManager 通知時自動呼叫）。 */
  update(): void {
    for (const b of this.buttons) this.paint(b.el, b.id);
    for (const g of this.groups) {
      // 群組顯示：若群組內有被勾選的項目（例如目前的單位），顯示它
      const on = g.items.find((id) => this.actions.checked(id));
      if (on && on !== g.current) this.setGroupCurrent(g, on);
      this.paint(g.el, g.current);
    }
  }

  dispose(): void {
    this.closeFlyout();
    this.off();
    this.el.remove();
  }

  private paint(el: HTMLButtonElement, id: string): void {
    const implemented = this.actions.implemented(id);
    const enabled = implemented && this.actions.enabled(id);
    el.disabled = !enabled;
    el.classList.toggle('checked', implemented && this.actions.checked(id));
    el.setAttribute('aria-pressed', String(implemented && this.actions.checked(id)));
    const key = this.actions.keyText(id);
    el.title = `${actionLabel(id)}${key ? ` (${key})` : ''}${implemented ? '' : `\n${UNSUPPORTED_TITLE}`}`;
  }

  private button(id: string): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'kui-tb-btn';
    el.dataset.action = id;
    el.append(iconElement(id, actionLabel(id)));
    el.addEventListener('click', () => this.actions.run(id));
    this.buttons.push({ id, el });
    return el;
  }

  private group(name: string, items: string[]): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'kui-tb-btn kui-tb-group';
    el.setAttribute('aria-haspopup', 'true');
    const g: Group = { el, items, current: items[0], name };
    this.groups.push(g);
    this.setGroupCurrent(g, items[0]);
    const corner = document.createElement('span');
    corner.className = 'kui-tb-corner';
    el.append(corner);
    el.addEventListener('click', (ev) => {
      // 點右下角（或按住 Alt）展開群組，否則執行目前顯示的項目
      const r = el.getBoundingClientRect();
      if (ev.altKey || (ev.clientX > r.right - 9 && ev.clientY > r.bottom - 9)) this.openFlyout(g);
      else this.actions.run(g.current);
    });
    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      this.openFlyout(g);
    });
    return el;
  }

  private setGroupCurrent(g: Group, id: string): void {
    g.current = id;
    g.el.dataset.action = id;
    g.el.querySelector('svg')?.remove();
    g.el.prepend(iconElement(id, actionLabel(id)));
  }

  private openFlyout(g: Group): void {
    this.closeFlyout();
    const box = document.createElement('div');
    box.className = 'kui-tb-flyout';
    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', g.name);
    for (const id of g.items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kui-tb-btn';
      b.dataset.action = id;
      b.append(iconElement(id, actionLabel(id)));
      this.paint(b, id);
      b.addEventListener('click', () => {
        this.setGroupCurrent(g, id);
        this.closeFlyout();
        this.actions.run(id);
        this.update();
      });
      box.append(b);
    }
    document.body.append(box);
    const r = g.el.getBoundingClientRect();
    const vertical = this.el.classList.contains('vertical');
    const x = vertical ? r.right + 2 : r.left;
    const y = vertical ? r.top : r.bottom + 2;
    box.style.left = `${Math.min(x, window.innerWidth - box.offsetWidth)}px`;
    box.style.top = `${Math.min(y, window.innerHeight - box.offsetHeight)}px`;
    this.flyout = box;
    const onDown = (ev: PointerEvent) => {
      if (!box.contains(ev.target as Node) && ev.target !== g.el) this.closeFlyout();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        this.closeFlyout();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    this.offFlyout = () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }

  private closeFlyout(): void {
    this.flyout?.remove();
    this.flyout = null;
    this.offFlyout?.();
    this.offFlyout = null;
  }
}
