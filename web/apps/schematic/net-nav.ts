// View → Panels → Net Navigator：網路 → 圖紙 → 物件的樹，上方有過濾框與齒輪（Wildcard／Regex）。
// 版面、右鍵選單與點選行為照 KiCad 10.0.8 實測（kicad10/panels/net-navigator.md）；資料與過濾比對在 sch-tools/net-nav.ts。
import { h } from '../../src/dom';
import type { ContextMenu, DynamicItem } from '@webos/kicad-ui';
import { filterNavNets, type NavItem, type NavNet, type NetFilterMode } from '@webos/sch-tools';

export interface NetNavigatorOptions {
  /** 目前設計的網路樹（面板顯示時才會呼叫）。 */
  nets(): NavNet[];
  /** 點選物件：換到該圖紙並對準物件。 */
  jump(item: NavItem): void;
  /** 彈出選單（右鍵與齒輪共用一個實例）。 */
  menu: ContextMenu;
  /** 記住 Wildcard／Regex 的 localStorage 鍵。 */
  storageKey: string;
}

type Kind = 'root' | 'net' | 'sheet' | 'item';

interface Row {
  key: string;
  kind: Kind;
  level: number;
  text: string;
  expandable: boolean;
  item?: NavItem;
}

const ROOT_KEY = 'nets';

export class NetNavigator {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly clear: HTMLButtonElement;
  private readonly gear: HTMLButtonElement;
  private readonly tree: HTMLElement;
  private nets: NavNet[] = [];
  private filter = '';
  private mode: NetFilterMode;
  /** 使用者展開／收合過的節點（沒有記錄的用預設：網路展開、圖紙收合）。 */
  private overrides = new Map<string, boolean>();
  private selected = ROOT_KEY;
  private rows: Row[] = [];

  constructor(private opts: NetNavigatorOptions) {
    this.mode = localStorage.getItem(opts.storageKey) === 'regex' ? 'regex' : 'wildcard';
    this.input = h('input', { class: 'sch-nn-input', type: 'text', placeholder: 'Filter nets', 'aria-label': 'Filter nets' });
    this.clear = h('button', { type: 'button', class: 'sch-nn-clear', title: 'Clear', 'aria-label': 'Clear filter', hidden: true }, '✕');
    this.gear = h('button', { type: 'button', class: 'sch-nn-gear', title: 'Search options', 'aria-label': 'Search options' }, '⚙');
    this.tree = h('div', { class: 'sch-nn-tree', role: 'tree', tabindex: 0 });
    this.el = h('div', { class: 'sch-nn' }, h('div', { class: 'sch-nn-bar' }, h('div', { class: 'sch-nn-field' }, h('span', { class: 'sch-nn-glass', 'aria-hidden': 'true' }, '⌕'), this.input, this.clear), this.gear), this.tree);
    this.input.addEventListener('input', () => this.setFilter(this.input.value));
    this.clear.addEventListener('click', () => {
      this.input.value = '';
      this.setFilter('');
      this.input.focus();
    });
    this.gear.addEventListener('click', () => this.openGear());
    this.tree.addEventListener('keydown', (ev) => this.onKey(ev));
    this.tree.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const row = (ev.target as Element).closest<HTMLElement>('.sch-nn-row');
      if (row?.dataset.key) this.select(row.dataset.key);
      this.openTreeMenu(ev.clientX, ev.clientY);
    });
    this.render();
  }

  /** 重新讀取設計並重畫（選取與展開狀態保留）。 */
  refresh(): void {
    this.nets = this.opts.nets();
    this.render();
  }

  /** View 選單等：把過濾框設成這個網路的完整名稱，展開該網路（Find in Net Navigator）。 */
  findNet(name: string): void {
    this.input.value = name;
    this.setFilter(name);
    // 名稱含萬用字元時整個名稱要符合；Regex 模式下以名稱本身當正規表示式，特殊字元會被跳脫以免比不到
    if (this.mode === 'regex') {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      this.input.value = escaped;
      this.setFilter(escaped);
    }
  }

  get filterText(): string {
    return this.filter;
  }

  private setFilter(text: string): void {
    this.filter = text;
    this.clear.hidden = text === '';
    this.overrides.clear();
    this.render();
  }

  private setMode(mode: NetFilterMode): void {
    this.mode = mode;
    localStorage.setItem(this.opts.storageKey, mode);
    this.overrides.clear();
    this.render();
  }

  private openGear(): void {
    const r = this.gear.getBoundingClientRect();
    const dyn: Record<string, DynamicItem> = {
      'Wildcard Search': { run: () => this.setMode('wildcard'), checked: this.mode === 'wildcard' },
      'Regex Search': { run: () => this.setMode('regex'), checked: this.mode === 'regex' },
    };
    this.opts.menu.open(
      [
        { type: 'item', label: 'Wildcard Search', key: '', checkable: true },
        { type: 'item', label: 'Regex Search', key: '', checkable: true },
      ],
      r.left,
      r.bottom,
      dyn,
    );
  }

  private openTreeMenu(x: number, y: number): void {
    const dyn: Record<string, DynamicItem> = {
      'Expand All': { run: () => this.expandAll(true) },
      'Collapse All': { run: () => this.expandAll(false) },
      // KiCad 在沒有 PCB 時把這項灰掉；WebOS 沒有 Net Inspector
      'Find in Net Inspector': { run: () => undefined, enabled: false },
    };
    this.opts.menu.open(
      [
        { type: 'item', label: 'Expand All', key: '', checkable: false },
        { type: 'item', label: 'Collapse All', key: '', checkable: false },
        { type: 'item', label: 'Find in Net Inspector', key: '', checkable: false },
      ],
      x,
      y,
      dyn,
    );
  }

  /** Expand All 展開所有節點；Collapse All 收合所有網路（最上層的 Nets 維持展開，實測）。 */
  private expandAll(open: boolean): void {
    this.overrides.clear();
    for (const n of this.visible()) {
      this.overrides.set(this.netKey(n), open);
      for (const s of n.sheets) this.overrides.set(this.sheetKey(n, s.sheetIndex), open);
    }
    this.render();
  }

  private visible(): NavNet[] {
    return filterNavNets(this.nets, this.filter, this.mode);
  }

  private netKey = (n: NavNet): string => `net:${n.net}`;
  private sheetKey = (n: NavNet, sheet: number): string => `net:${n.net}/sheet:${sheet}`;

  private isOpen(key: string, kind: Kind): boolean {
    return this.overrides.get(key) ?? (kind === 'root' || kind === 'net');
  }

  private buildRows(): Row[] {
    const rows: Row[] = [{ key: ROOT_KEY, kind: 'root', level: 0, text: 'Nets', expandable: true }];
    if (!this.isOpen(ROOT_KEY, 'root')) return rows;
    for (const n of this.visible()) {
      const nk = this.netKey(n);
      rows.push({ key: nk, kind: 'net', level: 1, text: n.name, expandable: true });
      if (!this.isOpen(nk, 'net')) continue;
      for (const s of n.sheets) {
        const sk = this.sheetKey(n, s.sheetIndex);
        rows.push({ key: sk, kind: 'sheet', level: 2, text: s.path, expandable: true });
        if (!this.isOpen(sk, 'sheet')) continue;
        s.items.forEach((item, i) => rows.push({ key: `${sk}/item:${i}`, kind: 'item', level: 3, text: item.text, expandable: false, item }));
      }
    }
    return rows;
  }

  private render(): void {
    this.rows = this.buildRows();
    if (!this.rows.some((r) => r.key === this.selected)) this.selected = ROOT_KEY;
    const frag = document.createDocumentFragment();
    for (const row of this.rows) frag.append(this.rowEl(row));
    this.tree.replaceChildren(frag);
  }

  private rowEl(row: Row): HTMLElement {
    const open = row.expandable && this.isOpen(row.key, row.kind);
    const chev = h('span', { class: `sch-nn-chev${row.expandable ? (open ? ' open' : ' closed') : ''}`, 'aria-hidden': 'true' });
    const label = h('span', { class: 'sch-nn-label' }, row.text);
    const el = h('div', { class: `sch-nn-row lv${row.level}${row.key === this.selected ? ' selected' : ''}`, role: 'treeitem', 'data-key': row.key, title: row.kind === 'item' ? row.text : undefined }, chev, label);
    if (row.expandable) el.setAttribute('aria-expanded', String(open));
    chev.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.toggle(row);
    });
    el.addEventListener('click', () => this.activate(row));
    el.addEventListener('dblclick', () => (row.expandable ? this.toggle(row) : undefined));
    return el;
  }

  private toggle(row: Row): void {
    this.overrides.set(row.key, !this.isOpen(row.key, row.kind));
    this.selected = row.key;
    this.render();
  }

  private activate(row: Row): void {
    this.select(row.key);
    if (row.item) this.opts.jump(row.item);
  }

  private select(key: string): void {
    if (this.selected === key) return;
    this.selected = key;
    for (const el of this.tree.querySelectorAll('.sch-nn-row')) el.classList.toggle('selected', (el as HTMLElement).dataset.key === key);
  }

  private onKey(ev: KeyboardEvent): void {
    const i = this.rows.findIndex((r) => r.key === this.selected);
    const row = this.rows[i];
    if (!row) return;
    const go = (j: number): void => {
      const r = this.rows[Math.max(0, Math.min(this.rows.length - 1, j))];
      if (!r) return;
      this.activate(r);
      this.tree.querySelector(`.sch-nn-row[data-key="${CSS.escape(r.key)}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    switch (ev.key) {
      case 'ArrowDown':
        go(i + 1);
        break;
      case 'ArrowUp':
        go(i - 1);
        break;
      case 'ArrowRight':
        if (row.expandable && !this.isOpen(row.key, row.kind)) this.toggle(row);
        else go(i + 1);
        break;
      case 'ArrowLeft':
        if (row.expandable && this.isOpen(row.key, row.kind) && row.kind !== 'root') this.toggle(row);
        else {
          const parent = [...this.rows.slice(0, i)].reverse().find((r) => r.level < row.level);
          if (parent) go(this.rows.indexOf(parent));
        }
        break;
      case 'Enter':
      case ' ':
        if (row.item) this.opts.jump(row.item);
        else if (row.expandable) this.toggle(row);
        break;
      default:
        return;
    }
    ev.preventDefault();
  }
}
