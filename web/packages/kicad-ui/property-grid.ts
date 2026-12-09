// KiCad 的 Properties 面板（PROPERTIES_PANEL：上方一行標題＋wxPropertyGrid）。版面照 KiCad 10.0.8 的截圖：
// 標題是選取物件的種類（Symbol、Sheet…）、「No objects selected」或「N objects selected」；下面是可收合的分組（粗體），
// 每列左邊是名稱、右邊是值（中間的分隔線可拖曳）；勾選框直接切換，其他值點一下就地編輯，Enter／離開欄位套用、Esc 取消；
// 唯讀的值以灰字顯示；多選時值不同的欄位顯示 <...>。
import { el } from './popup';

export type PropType = 'text' | 'length' | 'int' | 'angle' | 'bool' | 'choice' | 'color';
export type PropValue = string | number | boolean;

export interface PropRow {
  name: string;
  type: PropType;
  /** 目前的值；多選且各物件的值不同時為 null（顯示 <...>）。length 以 mm 表示；color 是 `#rrggbbaa`，'' 表示預設（透明）。 */
  value: PropValue | null;
  readOnly?: boolean;
  /** choice 的選項。 */
  choices?: readonly string[];
  /**
   * 絕對座標（Position X、Start Y…）：顯示時經過 PropertyGridOptions.coord 換成使用者座標（顯示原點與 X／Y 方向，
   * KiCad 10.0.8 實測 rec-pcb50），輸入時換回檔案座標。value 與 set 一律是檔案座標（mm）。
   */
  coord?: 'x' | 'y';
  /** 值前面的色塊（KiCad 的 Layer 列顯示該層的顏色，rec-pcb10 pn-line）；回傳 undefined 不畫。 */
  swatch?: (value: string) => string | undefined;
  /** 修改值（readOnly 時不會呼叫）。length 傳 mm、angle 傳度、int 傳整數。 */
  set?(v: PropValue): void;
}

export interface PropGroup {
  name: string;
  rows: PropRow[];
}

export interface PropertyGridOptions {
  /** 長度的顯示（KiCad：依目前單位，例如 `3950 mils`）。 */
  formatLength(mm: number): string;
  /** 使用者輸入的長度 → mm（沒有單位時用目前單位）；無法解析時 null。 */
  parseLength(text: string): number | null;
  /** 絕對座標的換算（`coord` 列）：檔案座標 ↔ 使用者座標；沒有時不換算。 */
  coord?: CoordTransform;
  /** 沒有標 `coord` 的長度列由名稱判斷是不是絕對座標（PCB 與封裝編輯器用 COORD_ROW）。 */
  coordRow?: (name: string) => 'x' | 'y' | undefined;
}

/** KiCad 的絕對座標欄位名稱：Position／Start／End／Center／Mid… 的 X、Y（Size X、Hole Size X、Offset X 等不是）。 */
export const COORD_ROW = (name: string): 'x' | 'y' | undefined => {
  const m = /^(?:Position|Start|End|Center|Mid|Point|Control Point \d|Bezier Control \d) ([XY])$/.exec(name);
  return m ? (m[1] === 'X' ? 'x' : 'y') : undefined;
};

/** 檔案座標（mm）與畫面上顯示的使用者座標之間的換算（Origins & Axes）。 */
export interface CoordTransform {
  toUser(axis: 'x' | 'y', mm: number): number;
  fromUser(axis: 'x' | 'y', v: number): number;
}

/** 多選時把各物件的同名列合併成一列：名稱與型別都相同才保留，值不同的變成 null，修改套用到全部。 */
export function mergePropGroups(lists: PropGroup[][]): PropGroup[] {
  if (lists.length === 0) return [];
  if (lists.length === 1) return lists[0]!;
  const [first, ...rest] = lists;
  const out: PropGroup[] = [];
  for (const g of first!) {
    const rows: PropRow[] = [];
    for (const r of g.rows) {
      const others = rest.map((l) => l.find((x) => x.name === g.name)?.rows.find((x) => x.name === r.name && x.type === r.type));
      if (others.some((o) => !o)) continue;
      const all = [r, ...(others as PropRow[])];
      const same = all.every((o) => o.value === r.value);
      rows.push({
        name: r.name,
        type: r.type,
        value: same ? r.value : null,
        readOnly: all.some((o) => o.readOnly),
        choices: r.choices,
        ...(r.coord ? { coord: r.coord } : {}),
        set: (v) => {
          for (const o of all) o.set?.(v);
        },
      });
    }
    if (rows.length) out.push({ name: g.name, rows });
  }
  return out;
}

const MIXED = '<...>';

export class PropertyGrid {
  readonly el: HTMLElement;
  private head: HTMLElement;
  private body: HTMLElement;
  private collapsed = new Set<string>();
  /** 名稱欄占的比例（拖曳分隔線改變）。 */
  private split = 0.5;

  constructor(private opts: PropertyGridOptions) {
    this.el = el('div', 'kui-pg');
    this.head = el('div', 'kui-pg-head');
    this.body = el('div', 'kui-pg-body');
    this.body.setAttribute('role', 'treegrid');
    this.el.append(this.head, this.body);
    this.applySplit();
  }

  /** 顯示一組屬性；`title` 是上方那一行（物件種類或「No objects selected」）。 */
  show(title: string, groups: readonly PropGroup[]): void {
    this.head.textContent = title;
    const scroll = this.body.scrollTop;
    this.body.replaceChildren();
    for (const g of groups) {
      const open = !this.collapsed.has(g.name);
      const cat = el('div', 'kui-pg-cat');
      cat.setAttribute('role', 'row');
      cat.setAttribute('aria-expanded', String(open));
      cat.append(el('span', 'kui-pg-twisty', open ? '⌄' : '›'), el('span', 'kui-pg-cat-name', g.name));
      cat.addEventListener('click', () => {
        if (this.collapsed.has(g.name)) this.collapsed.delete(g.name);
        else this.collapsed.add(g.name);
        this.show(title, groups);
      });
      this.body.append(cat);
      if (!open) continue;
      for (const r of g.rows) this.body.append(this.row(r));
    }
    this.body.scrollTop = scroll;
  }

  private applySplit(): void {
    this.el.style.setProperty('--kui-pg-split', `${(this.split * 100).toFixed(2)}%`);
  }

  private row(r: PropRow): HTMLElement {
    const row = el('div', 'kui-pg-row');
    row.setAttribute('role', 'row');
    const name = el('div', 'kui-pg-name', r.name);
    name.title = r.name;
    const grip = el('div', 'kui-pg-grip');
    this.dragSplit(grip);
    const val = el('div', 'kui-pg-value');
    const editable = !r.readOnly && !!r.set;
    if (!editable) row.classList.add('readonly');
    if (r.type === 'bool') {
      const cb = el('input', 'kui-pg-check');
      cb.type = 'checkbox';
      cb.checked = r.value === true;
      cb.indeterminate = r.value === null;
      cb.disabled = !editable;
      cb.setAttribute('aria-label', r.name);
      cb.addEventListener('change', () => r.set?.(cb.checked));
      val.append(cb);
    } else if (r.type === 'color') {
      const sw = el('span', 'kui-pg-swatch');
      const c = typeof r.value === 'string' ? r.value : '';
      if (c && !/00$/i.test(c)) sw.style.setProperty('--kui-pg-color', c.length === 9 ? c.slice(0, 7) : c);
      else sw.classList.add('transparent');
      val.append(sw);
      if (editable) {
        const input = el('input', 'kui-pg-color-input');
        input.type = 'color';
        input.value = c && !/00$/i.test(c) ? c.slice(0, 7) : '#000000';
        input.setAttribute('aria-label', r.name);
        input.addEventListener('change', () => r.set?.(`${input.value}ff`));
        val.append(input);
      }
    } else {
      const c = r.value !== null ? r.swatch?.(String(r.value)) : undefined;
      if (c) {
        const sw = el('span', 'kui-pg-layer-swatch');
        sw.style.background = c;
        val.append(sw);
      }
      val.append(this.text(r));
      if (editable) {
        val.tabIndex = 0;
        val.addEventListener('click', () => this.edit(val, r));
        val.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === 'F2') {
            ev.preventDefault();
            this.edit(val, r);
          }
        });
      }
    }
    row.append(name, grip, val);
    return row;
  }

  /** 換算後的顯示值（座標列經過 coord，其他照原值）。 */
  private axis(r: PropRow): 'x' | 'y' | undefined {
    return r.type === 'length' ? (r.coord ?? this.opts.coordRow?.(r.name)) : undefined;
  }

  private shown(r: PropRow): number {
    const v = Number(r.value);
    const a = this.axis(r);
    return a && this.opts.coord ? this.opts.coord.toUser(a, v) : v;
  }

  private text(r: PropRow): string {
    if (r.value === null) return MIXED;
    if (r.type === 'length') return this.opts.formatLength(this.shown(r));
    if (r.type === 'angle') return `${fmtNum(Number(r.value))}°`;
    return String(r.value);
  }

  /** 就地編輯：文字類用輸入框，choice 用下拉選單。 */
  private edit(cell: HTMLElement, r: PropRow): void {
    if (cell.querySelector('input, select')) return;
    const before = [...cell.childNodes];
    let done = false;
    const finish = (apply: boolean, v?: PropValue) => {
      if (done) return;
      done = true;
      cell.replaceChildren(...before);
      if (apply && v !== undefined) r.set?.(v);
    };
    if (r.type === 'choice') {
      const s = el('select', 'kui-pg-editor');
      for (const c of r.choices ?? []) {
        const o = el('option', '', c);
        o.value = c;
        s.append(o);
      }
      if (r.value !== null) s.value = String(r.value);
      else s.selectedIndex = -1;
      s.addEventListener('change', () => finish(true, s.value));
      s.addEventListener('blur', () => finish(false));
      s.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') finish(false);
      });
      cell.replaceChildren(s);
      s.focus();
      return;
    }
    const input = el('input', 'kui-pg-editor');
    input.type = 'text';
    input.spellcheck = false;
    input.value = r.value === null ? '' : r.type === 'length' ? this.opts.formatLength(this.shown(r)) : r.type === 'angle' ? fmtNum(Number(r.value)) : String(r.value);
    const commit = () => {
      const t = input.value;
      if (r.type === 'text') return finish(t !== (r.value ?? ''), t);
      let v: number | null;
      if (r.type === 'length') {
        v = this.opts.parseLength(t);
        const a = this.axis(r);
        if (v !== null && a && this.opts.coord) v = this.opts.coord.fromUser(a, v);
      }
      else {
        const n = Number(t.replace(/°\s*$/, '').trim());
        v = t.trim() !== '' && Number.isFinite(n) ? (r.type === 'int' ? Math.round(n) : n) : null;
      }
      finish(v !== null && v !== r.value, v ?? undefined);
    };
    input.addEventListener('keydown', (ev) => {
      // 輸入中的鍵不交給編輯器的快捷鍵（Esc 也不是取消工具）
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        commit();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', commit);
    cell.replaceChildren(input);
    input.focus();
    input.select();
  }

  private dragSplit(grip: HTMLElement): void {
    grip.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      grip.setPointerCapture(ev.pointerId);
      const rect = this.body.getBoundingClientRect();
      const move = (e: PointerEvent) => {
        this.split = Math.min(0.85, Math.max(0.15, (e.clientX - rect.left) / Math.max(1, rect.width)));
        this.applySplit();
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
    });
  }
}

export type LengthUnits = 'mm' | 'mils' | 'in';

const UNIT_MM: Record<LengthUnits, number> = { mm: 1, mils: 0.0254, in: 25.4 };
const UNIT_TEXT: Record<LengthUnits, string> = { mm: 'mm', mils: 'mils', in: 'in' };
// mils 取 3 位：KiCad 10.0.8 的 Bitmap 面板顯示 66.665、133.335、50.083 mils（D12A-68）
const UNIT_DIGITS: Record<LengthUnits, number> = { mm: 4, mils: 3, in: 5 };

/**
 * KiCad 面板的長度格式：目前單位加單位文字（`3950 mils`、`100.33 mm`、`3.95 in`）；輸入可以帶單位
 * （mm、mil／mils／th、in／"），沒有單位時用目前單位。`digits` 改某個單位的小數位數：電路板與封裝編輯器的內部單位
 * 是 nm，mm 顯示到 6 位（rec-pcb10 pn-dim 的 Extension Line Overshoot 是 0.58642 mm）。
 */
export function kicadLengthFormat(units: () => LengthUnits, digits: Partial<Record<LengthUnits, number>> = {}): PropertyGridOptions {
  return {
    formatLength(mm) {
      const u = units();
      const f = 10 ** (digits[u] ?? UNIT_DIGITS[u]);
      return `${Math.round((mm / UNIT_MM[u]) * f) / f} ${UNIT_TEXT[u]}`;
    },
    parseLength(text) {
      const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(mm|mils?|th|in|")?\s*$/i.exec(text);
      if (!m) return null;
      const u = (m[2] ?? '').toLowerCase();
      const unit: LengthUnits = u === 'mm' ? 'mm' : u === 'in' || u === '"' ? 'in' : u ? 'mils' : units();
      return Number(m[1]) * UNIT_MM[unit];
    },
  };
}

/** 數值的顯示：最多 4 位小數、去掉多餘的 0。 */
export function fmtNum(n: number): string {
  return String(Math.round(n * 1e4) / 1e4);
}
