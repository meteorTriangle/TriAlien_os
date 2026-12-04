// KiCad 式選單列：選單樹來自 kicad10/*.md，項目以「路徑 → 動作名稱」對照到 ActionManager。
// 尚未實作的項目照樣顯示但停用（KICAD10_PARITY §2.2），讓位置記憶與 KiCad 一致。
import type { ActionManager } from './actions';
import { normLabel, type MenuEntry } from './menu-data';

export const UNSUPPORTED_TITLE = '尚未支援';

type Item = Extract<MenuEntry, { type: 'item' }>;
type Sub = Extract<MenuEntry, { type: 'menu' }>;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

interface OpenLevel {
  box: HTMLElement;
  owner: HTMLElement;
  rows: HTMLElement[];
}

export class MenuBar {
  readonly el: HTMLElement;
  private tops: HTMLButtonElement[] = [];
  private levels: OpenLevel[] = [];
  private openTop = -1;
  private offDoc: (() => void) | null = null;

  /**
   * @param menus 選單樹
   * @param actions 動作管理
   * @param map 正規化路徑（例如 'File/Save As'）→ KiCad 動作名稱
   */
  constructor(
    private menus: MenuEntry[],
    private actions: ActionManager,
    private map: Readonly<Record<string, string>>,
  ) {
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
    for (const l of this.levels) l.box.remove();
    this.levels = [];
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
    this.openLevel(m, normLabel(m.label), r.left, r.bottom, b);
    const onDown = (ev: PointerEvent) => {
      const t = ev.target as Node;
      if (!this.el.contains(t) && !this.levels.some((l) => l.box.contains(t))) this.close();
    };
    const onKey = (ev: KeyboardEvent) => this.onKey(ev);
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

  private openLevel(menu: Sub, path: string, x: number, y: number, owner: HTMLElement): void {
    const box = el('div', 'kui-menu');
    box.setAttribute('role', 'menu');
    const rows: HTMLElement[] = [];
    const depth = this.levels.length;
    for (const e of menu.items) {
      if (e.type === 'separator') {
        box.append(el('div', 'kui-menu-sep'));
        continue;
      }
      const row = e.type === 'menu' ? this.subRow(e, `${path}/${normLabel(e.label)}`, depth) : this.itemRow(e, `${path}/${normLabel(e.label)}`);
      rows.push(row);
      box.append(row);
    }
    document.body.append(box);
    // 放在視窗內
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    box.style.left = `${Math.max(0, Math.min(x, window.innerWidth - w))}px`;
    box.style.top = `${Math.max(0, Math.min(y, window.innerHeight - h))}px`;
    this.levels.push({ box, owner, rows });
  }

  private itemRow(e: Item, path: string): HTMLElement {
    const id = this.map[path];
    const enabled = !!id && this.actions.enabled(id);
    const row = el('div', 'kui-menu-row');
    row.setAttribute('role', e.checkable ? 'menuitemcheckbox' : 'menuitem');
    row.tabIndex = -1;
    row.dataset.path = path;
    const checked = !!id && e.checkable && this.actions.checked(id);
    if (e.checkable) row.setAttribute('aria-checked', String(checked));
    row.append(el('span', 'kui-menu-check', checked ? '✓' : ''), el('span', 'kui-menu-label', e.label), el('span', 'kui-menu-key', (id && this.actions.keyText(id)) || e.key), el('span', 'kui-menu-arrow'));
    if (!enabled) {
      row.classList.add('disabled');
      row.setAttribute('aria-disabled', 'true');
      if (!id || !this.actions.implemented(id)) row.title = UNSUPPORTED_TITLE;
    }
    row.addEventListener('pointerenter', () => {
      this.closeFrom(this.levelOf(row) + 1);
      row.focus();
    });
    row.addEventListener('click', () => this.activate(row));
    return row;
  }

  private subRow(e: Sub, path: string, depth: number): HTMLElement {
    const row = el('div', 'kui-menu-row has-sub');
    row.setAttribute('role', 'menuitem');
    row.setAttribute('aria-haspopup', 'true');
    row.tabIndex = -1;
    row.dataset.path = path;
    row.append(el('span', 'kui-menu-check'), el('span', 'kui-menu-label', e.label), el('span', 'kui-menu-key'), el('span', 'kui-menu-arrow', '▸'));
    const open = () => {
      if (this.levels[depth + 1]?.owner === row) return;
      this.closeFrom(depth + 1);
      const r = row.getBoundingClientRect();
      this.openLevel(e, path, r.right, r.top, row);
    };
    row.addEventListener('pointerenter', () => {
      row.focus();
      open();
    });
    row.addEventListener('click', open);
    (row as HTMLElement & { openSub?: () => void }).openSub = open;
    return row;
  }

  private levelOf(row: HTMLElement): number {
    return this.levels.findIndex((l) => l.box.contains(row));
  }

  private closeFrom(depth: number): void {
    for (const l of this.levels.splice(depth)) l.box.remove();
  }

  private activate(row: HTMLElement): void {
    if (row.classList.contains('has-sub')) return (row as HTMLElement & { openSub?: () => void }).openSub?.();
    if (row.classList.contains('disabled')) return;
    const id = this.map[row.dataset.path ?? ''];
    this.close();
    if (id) this.actions.run(id);
  }

  private onKey(ev: KeyboardEvent): void {
    // 選單開啟時鍵盤只操作選單（與 KiCad 相同）
    ev.stopPropagation();
    const depth = this.levels.length - 1;
    const level = this.levels[depth];
    if (!level) return;
    const cur = level.rows.indexOf(document.activeElement as HTMLElement);
    const move = (d: number) => {
      const n = level.rows.length;
      for (let k = 1; k <= n; k++) {
        const r = level.rows[(cur + d * k + n * 2) % n];
        if (!r.classList.contains('disabled') || r.classList.contains('has-sub')) return r.focus();
      }
    };
    switch (ev.key) {
      case 'ArrowDown':
        move(1);
        break;
      case 'ArrowUp':
        move(cur < 0 ? 0 : -1);
        break;
      case 'ArrowRight': {
        const r = level.rows[cur];
        if (r?.classList.contains('has-sub')) {
          this.activate(r);
          this.levels[depth + 1]?.rows[0]?.focus();
        } else this.openMenu((this.openTop + 1) % this.tops.length);
        break;
      }
      case 'ArrowLeft':
        if (depth > 0) {
          this.closeFrom(depth);
          (this.levels[depth - 1].owner as HTMLElement).focus();
        } else this.openMenu((this.openTop - 1 + this.tops.length) % this.tops.length);
        break;
      case 'Enter':
      case ' ':
        if (cur >= 0) this.activate(level.rows[cur]);
        break;
      case 'Escape':
        if (depth > 0) this.closeFrom(depth);
        else this.close();
        break;
      default:
        return;
    }
    ev.preventDefault();
  }
}
