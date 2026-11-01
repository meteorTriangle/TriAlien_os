// 右鍵選單與通知。
import { h } from './dom';

export interface MenuItem {
  label: string;
  action?: () => void;
  disabled?: boolean;
  separator?: boolean;
}

let openMenu: HTMLElement | null = null;

export function closeMenu() {
  openMenu?.remove();
  openMenu = null;
}

/** 在 (x, y) 顯示選單；點選外部、按 Esc 或視窗失焦時關閉。 */
export function showMenu(x: number, y: number, items: MenuItem[]) {
  closeMenu();
  const menu = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (it.separator) {
      menu.append(h('div', { class: 'menu-sep', role: 'separator' }));
      continue;
    }
    menu.append(
      h(
        'button',
        {
          class: 'menu-item',
          type: 'button',
          role: 'menuitem',
          disabled: it.disabled,
          onclick: () => {
            closeMenu();
            it.action?.();
          },
        },
        it.label,
      ),
    );
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(0, Math.min(x, innerWidth - r.width))}px`;
  menu.style.top = `${Math.max(0, Math.min(y, innerHeight - r.height))}px`;
  openMenu = menu;
  (menu.querySelector('button:not([disabled])') as HTMLButtonElement | null)?.focus();
}

addEventListener('pointerdown', (ev) => {
  if (openMenu && !openMenu.contains(ev.target as Node)) closeMenu();
});
addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closeMenu();
});
addEventListener('blur', closeMenu);

const MAX_TOASTS = 5;
const TOAST_MS = 6000;

export class Notifier {
  constructor(private box: HTMLElement) {}

  show(title: string, body = '', kind: 'info' | 'ok' | 'error' = 'info') {
    while (this.box.childElementCount >= MAX_TOASTS) this.box.firstElementChild?.remove();
    const t = h('div', { class: `toast toast-${kind}`, role: 'status' }, h('div', { class: 'toast-title' }, title), body ? h('div', { class: 'toast-body' }, body) : null);
    t.addEventListener('click', () => t.remove());
    this.box.append(t);
    setTimeout(() => t.remove(), TOAST_MS);
  }
}
