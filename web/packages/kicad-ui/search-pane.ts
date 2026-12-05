// KiCad 的搜尋面板（View → Panels → Search，Ctrl+G）：停在畫布下方；篩選框、分頁、可按欄位排序的表格。
import { el } from './popup';

export interface PaneRow {
  cells: readonly string[];
}

export interface PaneTab {
  id: string;
  title: string;
  columns: readonly string[];
}

/** KiCad 搜尋框的比對：不分大小寫的子字串，`*`、`?` 為萬用字元。 */
export function paneMatcher(query: string): (cells: readonly string[]) => boolean {
  const q = query.trim();
  if (!q) return () => true;
  const re = new RegExp(q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.'), 'i');
  return (cells) => cells.some((c) => re.test(c));
}

export function sortPaneRows<T extends PaneRow>(rows: readonly T[], column: number, dir: 1 | -1): T[] {
  return [...rows].sort((a, b) => dir * (a.cells[column] ?? '').localeCompare(b.cells[column] ?? '', undefined, { numeric: true }));
}

export interface SearchPaneOptions<T extends PaneRow> {
  tabs: readonly PaneTab[];
  rows(tab: string): T[];
  /** 單擊：跳到並選取。 */
  select(row: T): void;
  /** 雙擊：開屬性。 */
  activate?(row: T): void;
  close(): void;
}

const MAX_ROWS = 2000;

export class SearchPane<T extends PaneRow> {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  private tab: string;
  private sort?: { column: number; dir: 1 | -1 };
  private selected?: string;
  private tabBar = el('div', 'kui-search-tabs');
  private table = el('div', 'kui-search-table');

  constructor(private o: SearchPaneOptions<T>) {
    this.tab = o.tabs[0]!.id;
    this.el = el('div', 'kui-search-pane');
    this.el.dataset.panel = 'search';
    const grip = el('div', 'kui-search-grip');
    const title = el('div', 'kui-search-title');
    const close = el('button', 'kui-search-close', '×');
    close.title = 'Close';
    close.addEventListener('click', () => o.close());
    title.append(el('span', '', 'Search'), close);
    this.input = el('input', 'kui-search-input') as HTMLInputElement;
    this.input.type = 'search';
    this.input.placeholder = 'Search';
    this.input.addEventListener('input', () => this.refresh());
    this.input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') o.close();
    });
    this.el.append(grip, title, this.input, this.tabBar, this.table);
    grip.addEventListener('pointerdown', (ev) => {
      const y = ev.clientY;
      const height = this.el.getBoundingClientRect().height;
      const move = (m: PointerEvent) => (this.el.style.height = `${Math.max(110, Math.min(600, height + y - m.clientY))}px`);
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      ev.preventDefault();
    });
  }

  refresh(): void {
    this.tabBar.replaceChildren(
      ...this.o.tabs.map((t) => {
        const b = el('button', `kui-search-tab${t.id === this.tab ? ' selected' : ''}`, t.title);
        b.dataset.tab = t.id;
        b.addEventListener('click', () => {
          this.tab = t.id;
          this.sort = undefined;
          this.refresh();
        });
        return b;
      }),
    );
    const spec = this.o.tabs.find((t) => t.id === this.tab)!;
    const match = paneMatcher(this.input.value);
    let rows = this.o.rows(this.tab).filter((r) => match(r.cells));
    if (this.sort) rows = sortPaneRows(rows, this.sort.column, this.sort.dir);
    const table = el('table', '');
    const head = el('tr', '');
    spec.columns.forEach((c, i) => {
      const th = el('th', '', this.sort?.column === i ? `${c} ${this.sort.dir > 0 ? '▲' : '▼'}` : c);
      th.addEventListener('click', () => {
        this.sort = { column: i, dir: this.sort?.column === i && this.sort.dir > 0 ? -1 : 1 };
        this.refresh();
      });
      head.append(th);
    });
    table.append(head);
    for (const row of rows.slice(0, MAX_ROWS)) {
      const key = row.cells.join('\u0000');
      const tr = el('tr', key === this.selected ? 'selected' : '');
      tr.append(...spec.columns.map((_, i) => el('td', '', row.cells[i] ?? '')));
      tr.addEventListener('click', () => {
        this.selected = key;
        for (const r of table.querySelectorAll('tr.selected')) r.classList.remove('selected');
        tr.classList.add('selected');
        this.o.select(row);
      });
      tr.addEventListener('dblclick', () => this.o.activate?.(row));
      table.append(tr);
    }
    this.table.replaceChildren(table);
    if (rows.length > MAX_ROWS) this.table.append(el('div', 'kui-search-more', `只列出前 ${MAX_ROWS} 筆（共 ${rows.length} 筆）`));
  }
}
