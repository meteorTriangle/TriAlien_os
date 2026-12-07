// KiCad 的 Selection Filter 面板：勾選哪些類型的物件可以被選取；旁邊是「釐清選取」(Clarify Selection) 選單。
export type FilterKey = 'symbols' | 'pins' | 'wires' | 'labels' | 'graphics' | 'images' | 'text' | 'ruleAreas' | 'other' | 'locked' | 'footprints' | 'tracks' | 'vias' | 'pads' | 'zones' | 'dimensions' | 'points';

const LABELS: Record<FilterKey, string> = {
  symbols: 'Symbols', pins: 'Pins', wires: 'Wires', labels: 'Labels', graphics: 'Graphics', images: 'Images', text: 'Text', ruleAreas: 'Rule Areas', other: 'Other items',
  locked: 'Locked items', footprints: 'Footprints', tracks: 'Tracks', vias: 'Vias', pads: 'Pads', zones: 'Zones', dimensions: 'Dimensions', points: 'Points',
};

/** 兩欄、由左至右由上至下的排列，與 KiCad 10.0.8 相同（`null` 是空格）。 */
export const SCH_FILTER_LAYOUT: readonly (FilterKey | 'all' | null)[] = ['all', 'ruleAreas', 'symbols', 'pins', 'wires', 'labels', 'graphics', 'images', 'text', 'other'];
/** 電路板與封裝編輯器（KiCad 10.0.8 實測：兩欄，Locked items 在 All items 右邊，Points 在最後一列左邊）。 */
export const FP_FILTER_LAYOUT: readonly (FilterKey | 'all' | null)[] = ['all', 'locked', 'footprints', 'text', 'tracks', 'vias', 'pads', 'graphics', 'zones', 'ruleAreas', 'dimensions', 'other', 'points', null];
export const SYM_FILTER_LAYOUT: readonly (FilterKey | 'all' | null)[] = ['all', null, 'pins', 'text', 'graphics', 'other'];

/**
 * 勾選狀態（不含畫面）。讀回的儲存值不可信，只接受已知鍵。
 * `locked`（鎖定的物件）預設不勾，而且不算在「All items」裡（KiCad 10.0.8 實測：All items 打勾、Locked items 沒勾是預設）；
 * 儲存格式是「沒勾的鍵」陣列，`locked` 勾了才寫 `+locked`。
 */
export class FilterState {
  private off = new Set<FilterKey>();
  readonly keys: readonly FilterKey[];

  constructor(layout: readonly (FilterKey | 'all' | null)[], saved: string | null = null) {
    this.keys = layout.filter((k): k is FilterKey => k !== null && k !== 'all');
    let v: unknown;
    try {
      v = JSON.parse(saved ?? 'null');
    } catch {
      v = null;
    }
    if (Array.isArray(v)) for (const k of v) if (this.keys.includes(k as FilterKey)) this.off.add(k as FilterKey);
    if (this.keys.includes('locked') && !(Array.isArray(v) && v.includes('+locked'))) this.off.add('locked');
  }

  allows(k: FilterKey): boolean {
    return !this.off.has(k);
  }

  /** 除了 `locked` 以外都勾著。 */
  get all(): boolean {
    return this.keys.every((k) => k === 'locked' || !this.off.has(k));
  }

  set(k: FilterKey | 'all', on: boolean): void {
    for (const key of k === 'all' ? this.keys.filter((x) => x !== 'locked') : [k]) {
      if (on) this.off.delete(key);
      else this.off.add(key);
    }
  }

  serialize(): string {
    const out: string[] = [...this.off].filter((k) => k !== 'locked');
    if (this.keys.includes('locked') && !this.off.has('locked')) out.push('+locked');
    return JSON.stringify(out);
  }
}

export interface SelectionFilterOptions {
  layout: readonly (FilterKey | 'all' | null)[];
  storageKey: string;
  /** 編輯器還不能單獨選取的類型：顯示但停用。 */
  unsupported?: readonly FilterKey[];
  onChange?(): void;
}

export class SelectionFilter {
  readonly el: HTMLElement;
  readonly state: FilterState;
  private boxes = new Map<FilterKey | 'all', HTMLInputElement>();

  constructor(opts: SelectionFilterOptions) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(opts.storageKey);
    } catch {
      // 讀不到時全部勾選
    }
    this.state = new FilterState(opts.layout, saved);
    this.el = document.createElement('div');
    this.el.className = 'kui-selfilter';
    for (const k of opts.layout) {
      if (k === null) {
        this.el.append(document.createElement('span'));
        continue;
      }
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset.filter = k;
      if (k !== 'all' && opts.unsupported?.includes(k)) {
        box.disabled = true;
        label.title = '尚未支援';
      }
      box.addEventListener('change', () => {
        this.state.set(k, box.checked);
        this.sync();
        try {
          localStorage.setItem(opts.storageKey, this.state.serialize());
        } catch {
          // 無法儲存：只在這次有效
        }
        opts.onChange?.();
      });
      this.boxes.set(k, box);
      label.append(box, k === 'all' ? 'All items' : LABELS[k]);
      this.el.append(label);
    }
    this.sync();
  }

  allows(k: FilterKey): boolean {
    return this.state.allows(k);
  }

  private sync(): void {
    for (const [k, box] of this.boxes) box.checked = k === 'all' ? this.state.all : this.state.allows(k);
  }
}

/** 游標下有多個物件時的選單；回傳選中的索引，Esc 或點外面回傳 undefined。 */
export function clarifySelection(x: number, y: number, labels: readonly string[]): Promise<number | undefined> {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'kui-menu kui-clarify';
    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', 'Clarify Selection');
    const done = (v: number | undefined): void => {
      box.remove();
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', key, true);
      resolve(v);
    };
    const title = document.createElement('div');
    title.className = 'kui-menu-title';
    title.textContent = 'Clarify Selection';
    box.append(title);
    const rows = labels.map((text, i) => {
      const row = document.createElement('div');
      row.className = 'kui-menu-row';
      row.setAttribute('role', 'menuitem');
      row.tabIndex = -1;
      row.textContent = `${i + 1}  ${text}`;
      row.addEventListener('pointerenter', () => row.focus());
      row.addEventListener('click', () => done(i));
      box.append(row);
      return row;
    });
    const outside = (e: Event): void => {
      if (!box.contains(e.target as Node)) done(undefined);
    };
    const key = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      const cur = rows.indexOf(document.activeElement as HTMLDivElement);
      if (e.key === 'Escape') done(undefined);
      else if (e.key === 'ArrowDown') rows[(cur + 1) % rows.length]?.focus();
      else if (e.key === 'ArrowUp') rows[(cur <= 0 ? rows.length : cur) - 1]?.focus();
      else if (e.key === 'Enter' && cur >= 0) done(cur);
      else if (/^[1-9]$/.test(e.key) && Number(e.key) <= rows.length) done(Number(e.key) - 1);
    };
    document.body.append(box);
    box.style.left = `${Math.max(0, Math.min(x, window.innerWidth - box.offsetWidth))}px`;
    box.style.top = `${Math.max(0, Math.min(y, window.innerHeight - box.offsetHeight))}px`;
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    rows[0]?.focus();
  });
}
