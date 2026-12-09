// 選單列與右鍵選單共用的彈出選單：多層子選單、勾選、快捷鍵顯示、鍵盤操作。
// 項目以「路徑 → 動作名稱」對照到 ActionManager；隨狀態產生的項目（例如符號的單元、縮放倍率）用 DynamicItem。
import type { ActionManager } from './actions';
import { normLabel, type MenuEntry } from './menu-data';

export const UNSUPPORTED_TITLE = '尚未支援';

/** 不對應 KiCad 動作名稱、由 App 依目前狀態提供的項目（KiCad 的 Symbol Unit、Zoom、Grid 等子選單）。 */
export interface DynamicItem {
  run(): void;
  enabled?: boolean;
  checked?: boolean;
}

type Item = Extract<MenuEntry, { type: 'item' }>;
type Sub = Extract<MenuEntry, { type: 'menu' }>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** 子項目的路徑（根的路徑是空字串）。 */
export const childPath = (path: string, label: string): string => (path ? `${path}/${normLabel(label)}` : normLabel(label));

interface OpenLevel {
  box: HTMLElement;
  owner: HTMLElement | null;
  rows: HTMLElement[];
}

export interface PopupHost {
  /** 關閉整個選單（選了項目、按 Esc 等）。 */
  close(): void;
  /** 選了一個項目（在 close 與執行之前通知）。 */
  chose?(path: string): void;
  /** 該路徑的動態項目（沒有時用動作對照）。 */
  dynamic?(path: string): DynamicItem | undefined;
  /** 動態子選單項目（例如 Open Recent）；回傳 undefined 時使用靜態定義。 */
  submenu?(path: string): MenuEntry[] | undefined;
  /** 放選單的元素（預設 document.body；在 modal 對話框中要放進對話框，否則會被頂層的對話框蓋住）。 */
  parent?(): HTMLElement;
}

export class MenuPopups {
  private levels: OpenLevel[] = [];

  constructor(
    private actions: ActionManager,
    private map: Readonly<Record<string, string>>,
    private host: PopupHost,
  ) {}

  get depth(): number {
    return this.levels.length;
  }

  contains(node: Node): boolean {
    return this.levels.some((l) => l.box.contains(node));
  }

  /** 打開一層選單，左上角在 (x, y)；放不下時往左／上移（子選單改開在上層的左邊）。 */
  open(items: MenuEntry[], path: string, x: number, y: number, owner: HTMLElement | null): HTMLElement {
    const box = el('div', 'kui-menu');
    box.setAttribute('role', 'menu');
    box.tabIndex = -1;
    box.addEventListener('contextmenu', (ev) => ev.preventDefault());
    const rows: HTMLElement[] = [];
    const depth = this.levels.length;
    for (const e of items) {
      if (e.type === 'separator') {
        box.append(el('div', 'kui-menu-sep'));
        continue;
      }
      const p = childPath(path, e.label);
      const row = e.type === 'menu' ? this.subRow(e, p, depth) : this.itemRow(e, p);
      rows.push(row);
      box.append(row);
    }
    (this.host.parent?.() ?? document.body).append(box);
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    let left = x;
    if (left + w > window.innerWidth && owner) left = owner.getBoundingClientRect().left - w;
    box.style.left = `${Math.max(0, Math.min(left, window.innerWidth - w))}px`;
    box.style.top = `${Math.max(0, Math.min(y, window.innerHeight - h))}px`;
    this.levels.push({ box, owner, rows });
    return box;
  }

  closeFrom(depth: number): void {
    for (const l of this.levels.splice(depth)) l.box.remove();
  }

  /**
   * 鍵盤操作；回傳 'prev'／'next' 表示在第一層按了 ←／→（選單列據此切換到相鄰的選單），
   * 'close' 表示在第一層按了 Esc。
   */
  key(ev: KeyboardEvent): 'prev' | 'next' | 'close' | undefined {
    const depth = this.levels.length - 1;
    const level = this.levels[depth];
    if (!level) return undefined;
    const cur = level.rows.indexOf(document.activeElement as HTMLElement);
    const move = (d: number) => {
      const n = level.rows.length;
      for (let k = 1; k <= n; k++) {
        const r = level.rows[(cur + d * k + n * 2) % n];
        if (!r.classList.contains('disabled') || r.classList.contains('has-sub')) return r.focus();
      }
    };
    let out: 'prev' | 'next' | 'close' | undefined;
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
        } else out = 'next';
        break;
      }
      case 'ArrowLeft':
        if (depth > 0) {
          this.closeFrom(depth);
          this.levels[depth - 1]?.rows.find((r) => r === level.owner)?.focus();
        } else out = 'prev';
        break;
      case 'Enter':
      case ' ':
        if (cur >= 0) this.activate(level.rows[cur]);
        break;
      case 'Escape':
        if (depth > 0) this.closeFrom(depth);
        else out = 'close';
        break;
      default:
        return undefined;
    }
    ev.preventDefault();
    return out;
  }

  private itemRow(e: Item, path: string): HTMLElement {
    const dyn = this.host.dynamic?.(path);
    const id = dyn ? undefined : this.map[path];
    const enabled = dyn ? dyn.enabled ?? true : !!id && this.actions.enabled(id);
    const row = el('div', 'kui-menu-row');
    row.setAttribute('role', e.checkable ? 'menuitemcheckbox' : 'menuitem');
    row.tabIndex = -1;
    row.dataset.path = path;
    const checked = e.checkable && (dyn ? !!dyn.checked : !!id && this.actions.checked(id));
    if (e.checkable) row.setAttribute('aria-checked', String(checked));
    row.append(el('span', 'kui-menu-check', checked ? '✓' : ''), el('span', 'kui-menu-label', e.label), el('span', 'kui-menu-key', (id && this.actions.keyText(id)) || e.key), el('span', 'kui-menu-arrow'));
    if (!enabled) {
      row.classList.add('disabled');
      row.setAttribute('aria-disabled', 'true');
      if (!dyn && (!id || !this.actions.implemented(id))) row.title = UNSUPPORTED_TITLE;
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
      const items = this.host.submenu?.(path) ?? e.items;
      this.open(items.length > 0 ? items : [{ type: 'item', label: '(Empty)', key: '', checkable: false }], path, r.right, r.top, row);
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

  private activate(row: HTMLElement): void {
    if (row.classList.contains('has-sub')) return (row as HTMLElement & { openSub?: () => void }).openSub?.();
    if (row.classList.contains('disabled')) return;
    const path = row.dataset.path ?? '';
    const dyn = this.host.dynamic?.(path);
    const id = this.map[path];
    this.host.chose?.(path);
    this.host.close();
    if (dyn) dyn.run();
    else if (id) this.actions.run(id);
  }
}
