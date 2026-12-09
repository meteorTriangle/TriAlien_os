// Libraries 面板（D14-8，14-C；符號編輯器共用，D14-16）：搜尋列＋齒輪選單＋函式庫樹（虛擬捲動）。
// 資料由外面提供（`libs()` 回傳目前的庫，`load()` 載入某個庫的項目）；樹的模型與搜尋在 `libtree.ts`。
// KiCad 10.0.8 錄製：搜尋時有符合封裝的庫自動展開、選最符合的封裝；雙擊或 Enter 開啟封裝、雙擊庫列展開收合；
// 目前開啟的封裝所在列用粗體。
import './libpanel.css';
import { clear, h } from '../../src/dom';
import { buildFpTree, expandedForSearch, flatten, type FlatRow, type FpNode, type FpTreeItem, type FpTreeLib, type SortMode } from './libtree';

const ROW_H = 25;
const INDENT = 38;

/** 面板要的庫資訊；`items` 為 undefined 表示還沒載入（只顯示庫列）。 */
export interface PanelLib {
  name: string;
  desc: string;
  items?: readonly FpTreeItem[];
}

export interface LibPanelOptions {
  libs: () => readonly PanelLib[];
  /** 展開（或搜尋用到）一個還沒載入的庫時呼叫；全部載入完成後面板自己重畫。 */
  load: (name: string) => Promise<void>;
  pinned: () => ReadonlySet<string>;
  onOpen: (lib: string, name: string) => void;
  onContextMenu: (ev: MouseEvent, node: FpNode) => void;
  /** 目前開啟的封裝：所在的庫用粗體；有未儲存的變更時封裝名稱後面加 ` *`（KiCad 10.0.8 截圖）。 */
  current: () => { key: string; lib: string; dirty: boolean } | undefined;
  /** 符號編輯器：庫有未儲存的修改時庫名後面加 ` *`（WebOS 以庫為單位記錄修改）。 */
  modified?: (lib: string) => boolean;
  /** 符號編輯器（WebOS）：把項目拖到另一個庫的列上；按著 Shift 是移動，否則複製。 */
  drop?: (src: { lib: string; name: string }, dstLib: string, move: boolean) => void;
  /** 選取的列改變（點選、鍵盤、搜尋自動選最符合的）；設計區塊面板用來顯示說明與預覽。 */
  onSelect?: (node: FpNode | undefined) => void;
  /** 固定在第一列的庫（設計區塊的 `-- Recently Used --`，釘選的庫排在它後面）；它沒有項目時不畫展開箭頭。 */
  topLib?: string;
}

const DRAG_TYPE = 'application/x-webos-libitem';

function magnifier(): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'klib-mag');
  const c = document.createElementNS(NS, 'circle');
  for (const [k, v] of Object.entries({ cx: '6.5', cy: '6.5', r: '4.5' })) c.setAttribute(k, v);
  const l = document.createElementNS(NS, 'line');
  for (const [k, v] of Object.entries({ x1: '10', y1: '10', x2: '14.5', y2: '14.5' })) l.setAttribute(k, v);
  for (const e of [c, l]) {
    e.setAttribute('fill', 'none');
    e.setAttribute('stroke', 'currentColor');
    e.setAttribute('stroke-width', '2');
    svg.append(e);
  }
  return svg;
}

export class LibraryPanel {
  readonly el: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly clearBtn: HTMLElement;
  private readonly spacer: HTMLElement;
  private readonly viewport: HTMLElement;
  private sort: SortMode = 'best';
  private roots: FpNode[] = [];
  private rows: FlatRow[] = [];
  private expanded = new Set<string>();
  private selected: string | undefined;
  private menu: HTMLElement | null = null;
  private loading = new Set<string>();
  private notified: string | undefined;

  constructor(private readonly o: LibPanelOptions) {
    this.search = h('input', { type: 'text', class: 'klib-search', 'aria-label': 'Search', spellcheck: false }) as HTMLInputElement;
    this.clearBtn = h('button', { type: 'button', class: 'klib-clear', title: 'Clear', tabindex: -1, hidden: true }, '✕');
    const gear = h('button', { type: 'button', class: 'klib-gear', title: 'Settings', tabindex: -1 }, '⚙');
    this.spacer = h('div', { class: 'klib-spacer' });
    this.viewport = h('div', { class: 'klib-viewport', tabindex: 0 }, this.spacer);
    this.el = h(
      'div',
      { class: 'klib-panel' },
      h('div', { class: 'klib-searchrow' }, h('div', { class: 'klib-searchbox' }, magnifier(), this.search, this.clearBtn), gear),
      h('div', { class: 'klib-tree' }, h('div', { class: 'klib-head' }, 'Item'), this.viewport),
    );
    this.viewport.addEventListener('scroll', () => this.paint());
    new ResizeObserver(() => this.paint()).observe(this.viewport);
    this.search.addEventListener('input', () => this.rebuild());
    this.search.addEventListener('keydown', (ev) => void this.keys(ev, true));
    this.viewport.addEventListener('keydown', (ev) => void this.keys(ev, false));
    this.clearBtn.addEventListener('click', () => {
      this.search.value = '';
      this.rebuild();
      this.search.focus();
    });
    gear.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (this.closeMenu()) return;
      this.openMenu(gear);
    });
    document.addEventListener('mousedown', (ev) => {
      if (this.menu && !this.menu.contains(ev.target as Node)) this.closeMenu();
    });
    this.rebuild();
  }

  // ── 狀態 ──
  get query(): string {
    return this.search.value;
  }

  focusSearch(): void {
    this.search.focus();
    this.search.select();
  }

  /** 目前選取的列（`庫` 或 `庫:封裝`）。 */
  get selection(): string | undefined {
    return this.selected;
  }

  /** 庫表、庫內容或釘選狀態改變後呼叫。 */
  refresh(): void {
    this.rebuild(true);
  }

  /** 選取並捲到指定的列；必要時展開該庫。 */
  reveal(lib: string, name?: string): void {
    this.expanded.add(lib);
    this.selected = name === undefined ? lib : `${lib}:${name}`;
    this.reflow();
    const i = this.rows.findIndex((r) => r.node.key === this.selected);
    if (i >= 0) this.scrollToRow(i);
    this.paint();
  }

  // ── 樹 ──
  private treeLibs(): FpTreeLib[] {
    return this.o.libs().map((l) => ({ name: l.name, desc: l.desc, items: l.items ?? [] }));
  }

  private rebuild(keep = false): void {
    const q = this.search.value;
    this.clearBtn.hidden = q === '';
    // 搜尋要看到每個庫的封裝：把還沒載入的庫都載入（官方庫有索引，一次讀完）
    if (q.trim()) this.loadMissing(this.o.libs().filter((l) => !l.items).map((l) => l.name));
    this.roots = buildFpTree(this.treeLibs(), this.o.pinned(), q, this.sort);
    const top = this.o.topLib === undefined ? -1 : this.roots.findIndex((r) => r.key === this.o.topLib);
    if (top > 0) this.roots.unshift(...this.roots.splice(top, 1));
    if (q.trim()) {
      this.expanded = expandedForSearch(this.roots);
      this.reflow();
      const best = this.roots.find((r) => r.children.length > 0)?.children[0];
      this.selected = keep && this.rows.some((r) => r.node.key === this.selected) ? this.selected : best?.key;
    } else {
      if (!keep) this.expanded = new Set();
      this.reflow();
      if (this.selected && !this.rows.some((r) => r.node.key === this.selected)) this.selected = undefined;
    }
    this.paint();
    if (this.selected) {
      const i = this.rows.findIndex((r) => r.node.key === this.selected);
      if (i >= 0) this.scrollToRow(i);
    }
  }

  /** 一次載入還沒載入的庫，全部完成才重畫一次（搜尋時官方的 155 個庫都要用到）。 */
  private loadMissing(names: string[]): void {
    const todo = names.filter((n) => !this.loading.has(n));
    if (todo.length === 0) return;
    for (const n of todo) this.loading.add(n);
    void Promise.all(todo.map((n) => this.o.load(n).catch(() => undefined))).then(() => {
      for (const n of todo) this.loading.delete(n);
      this.rebuild(true);
    });
  }

  private reflow(): void {
    this.rows = flatten(this.roots, this.expanded);
  }

  private scrollToRow(i: number): void {
    const y = i * ROW_H;
    const v = this.viewport;
    if (y < v.scrollTop) v.scrollTop = y;
    else if (y + ROW_H > v.scrollTop + v.clientHeight) v.scrollTop = y + ROW_H - v.clientHeight;
  }

  private paint(): void {
    const v = this.viewport;
    const first = Math.max(0, Math.floor(v.scrollTop / ROW_H) - 2);
    const last = Math.min(this.rows.length, Math.ceil((v.scrollTop + v.clientHeight) / ROW_H) + 2);
    this.spacer.style.height = `${this.rows.length * ROW_H}px`;
    clear(this.spacer);
    const current = this.o.current();
    for (let i = first; i < last; i++) {
      const { node, depth } = this.rows[i]!;
      const open = this.expanded.has(node.key);
      const bare = node.kind === 'lib' && node.key === this.o.topLib && node.children.length === 0;
      const exp = h('span', { class: 'klib-exp' }, node.kind === 'lib' && !bare ? (open ? '⌄' : '›') : '');
      exp.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (node.kind === 'lib') this.toggle(node);
      });
      const isCur = node.kind === 'fp' && node.key === current?.key;
      const mark = (isCur && current?.dirty) || (node.kind === 'lib' && this.o.modified?.(node.key)) ? ' *' : '';
      const label = h('span', { class: `klib-label${node.kind === 'lib' && node.key === current?.lib ? ' current' : ''}${node.pinned ? ' pinned' : ''}${node.derived ? ' derived' : ''}`, title: node.desc }, `${node.label}${mark}`);
      const item = h('span', { class: 'klib-item' }, exp, node.pinned ? h('span', { class: 'klib-star', title: 'Pinned' }, '☆') : null, label);
      item.style.paddingLeft = `${depth * INDENT}px`;
      const row = h('div', { class: `klib-row${node.key === this.selected ? ' selected' : ''}`, role: 'treeitem', 'data-key': node.key }, item);
      row.style.top = `${i * ROW_H}px`;
      row.addEventListener('click', () => this.select(node.key));
      row.addEventListener('dblclick', () => this.activate(node));
      row.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        this.select(node.key);
        this.o.onContextMenu(ev, node);
      });
      if (this.o.drop) this.dragAndDrop(row, node);
      this.spacer.append(row);
    }
    if (this.selected !== this.notified) {
      this.notified = this.selected;
      this.o.onSelect?.(this.selectedNode());
    }
  }

  /** 庫與項目重畫（目前項目、修改標記），不重建樹。 */
  repaint(): void {
    this.paint();
  }

  private dragAndDrop(row: HTMLElement, node: FpNode): void {
    if (node.kind === 'fp') {
      row.draggable = true;
      row.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData(DRAG_TYPE, `${node.lib}\t${node.label}`);
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copyMove';
      });
      return;
    }
    row.addEventListener('dragover', (ev) => {
      if (ev.dataTransfer?.types.includes(DRAG_TYPE)) ev.preventDefault();
    });
    row.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const [lib, name] = (ev.dataTransfer?.getData(DRAG_TYPE) ?? '').split('\t');
      if (lib && name) this.o.drop!({ lib, name }, node.key, ev.shiftKey);
    });
  }

  private select(key: string | undefined): void {
    this.selected = key;
    this.paint();
  }

  private nodeAt(key: string | undefined): FpNode | undefined {
    return key === undefined ? undefined : this.rows.find((r) => r.node.key === key)?.node;
  }

  /** 目前選取列的節點（庫或封裝）。 */
  selectedNode(): FpNode | undefined {
    return this.nodeAt(this.selected);
  }

  private toggle(n: FpNode): void {
    if (this.expanded.has(n.key)) this.expanded.delete(n.key);
    else {
      this.expanded.add(n.key);
      const l = this.o.libs().find((x) => x.name === n.key);
      if (l && !l.items) this.loadMissing([l.name]);
    }
    this.reflow();
    this.paint();
  }

  private activate(n: FpNode): void {
    if (n.kind === 'lib') this.toggle(n);
    else this.o.onOpen(n.lib, n.label);
  }

  private keys(ev: KeyboardEvent, fromSearch: boolean): boolean {
    const i = this.selected ? this.rows.findIndex((r) => r.node.key === this.selected) : -1;
    const go = (j: number): void => {
      if (this.rows.length === 0) return;
      const k = Math.max(0, Math.min(this.rows.length - 1, j));
      this.select(this.rows[k]!.node.key);
      this.scrollToRow(k);
      this.paint();
    };
    const page = Math.max(1, Math.floor(this.viewport.clientHeight / ROW_H) - 1);
    const n = this.nodeAt(this.selected);
    if (ev.key === 'ArrowDown') go(i < 0 ? 0 : i + 1);
    else if (ev.key === 'ArrowUp') go(i < 0 ? 0 : i - 1);
    else if (ev.key === 'PageDown') go(i + page);
    else if (ev.key === 'PageUp') go(i - page);
    else if (ev.key === 'Enter' && n) this.activate(n);
    else if (ev.key === 'ArrowRight' && n?.kind === 'lib' && !fromSearch && !this.expanded.has(n.key)) this.toggle(n);
    else if (ev.key === 'ArrowRight' && n?.kind === 'lib' && fromSearch && !this.expanded.has(n.key)) this.toggle(n);
    else if (ev.key === 'ArrowLeft' && n && !fromSearch) {
      if (this.expanded.has(n.key)) this.toggle(n);
      else for (let k = i - 1; k >= 0; k--) if (this.rows[k]!.depth < this.rows[i]!.depth) return go(k), ev.preventDefault(), true;
    } else return false;
    ev.preventDefault();
    return true;
  }

  // ── 齒輪選單 ──
  private closeMenu(): boolean {
    if (!this.menu) return false;
    this.menu.remove();
    this.menu = null;
    return true;
  }

  private openMenu(anchor: HTMLElement): void {
    const item = (label: string, run: () => void, check?: boolean): HTMLElement => {
      const b = h('button', { type: 'button', class: 'klib-menuitem' }, h('span', { class: 'klib-check' }, check === undefined ? '' : check ? '☑' : '☐'), label);
      b.addEventListener('click', () => {
        this.closeMenu();
        run();
      });
      return b;
    };
    this.menu = h(
      'div',
      { class: 'klib-menu' },
      item('Sort by Best Match', () => ((this.sort = 'best'), this.rebuild(true)), this.sort === 'best'),
      item('Sort Alphabetically', () => ((this.sort = 'alpha'), this.rebuild(true)), this.sort === 'alpha'),
      h('hr', {}),
      item('Expand All', () => ((this.expanded = new Set(this.roots.map((r) => r.key))), this.reflow(), this.paint())),
      item('Collapse All', () => ((this.expanded = new Set()), this.reflow(), this.paint())),
    );
    anchor.parentElement!.append(this.menu);
  }
}
