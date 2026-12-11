// KiCad 對話框框架（DIALOG_SHIM 的對應）：外框、按鈕列、版面元件與控制項。版面與行為照 KiCad 10.0.8 的錄製
// （AT-SPI＋截圖，scripts/kicad10-ui/dialogs/，D12A-41）：
// - 按鈕列在右下：[其他按鈕…] [Cancel] [OK]，OK 是預設按鈕（Enter）、Esc 取消；左側可放「Library link: …」之類的資訊。
// - 開啟時焦點在第一個文字欄位並選取其內容。
// - 數值欄位旁邊有單位文字；離開欄位時計算算式（unit-expr.ts）；多選時值不同顯示「-- leave unchanged --」。
// - 【v10】對話框內 Ctrl+Z／Ctrl+Y（Ctrl+Shift+Z）復原與重做（dialog-undo.ts）。
// - 分組是有標題的框（wxStaticBoxSizer）；表格（Fields）下方有 + ↑ ↓ 🗑 按鈕。
import { el } from './popup';
import { DialogUndo } from './dialog-undo';
import type { CoordTransform, LengthUnits } from './property-grid';
import { evalExpr, fmtEvaluated, fmtLength, MM_PER, UNIT_LABEL } from './unit-expr';

export const LEAVE_UNCHANGED = '-- leave unchanged --';

export interface DialogButton {
  label: string;
  onClick(d: KiDialog): void;
}

export interface KiDialogOptions {
  title: string;
  /** 長度欄位的單位（預設 mm）。 */
  units?: () => LengthUnits;
  /** OK 按鈕的文字；false 不顯示。 */
  ok?: string | false;
  /** Cancel 按鈕的文字；false 不顯示。 */
  cancel?: string | false;
  /** Cancel 左邊的按鈕（KiCad 的 Default 等）。 */
  extraButtons?: DialogButton[];
  /** 按鈕列左側的內容（Library link、Hierarchical path、Simulation Model... 按鈕）。 */
  footer?: (HTMLElement | string)[];
  /** 預設 true；false 時是非強制回應的視窗。 */
  modal?: boolean;
  className?: string;
  /** 按 OK 時呼叫；回傳 false 不關閉。 */
  onOk?(): boolean | void;
  onCancel?(): void;
}

let dialogCount = 0;

export class KiDialog {
  readonly el: HTMLDialogElement;
  readonly body: HTMLElement;
  readonly undo = new DialogUndo();
  readonly units: () => LengthUnits;
  /** 開啟時拿焦點的元素（預設：第一個文字欄位）。 */
  initialFocus: HTMLElement | null = null;
  /** 開啟時選取焦點欄位的內容（預設）；false 時游標放在開頭（Track and Via Dimensions，rec-pcb62 qdlg）。 */
  selectInitial = true;
  private commits: (() => void)[] = [];
  private popups: (() => boolean)[] = [];
  private resolve: ((ok: boolean) => void) | null = null;
  private closed = false;
  private okBtn: HTMLButtonElement | null = null;

  constructor(private opts: KiDialogOptions) {
    this.units = opts.units ?? (() => 'mm');
    const dlg = el('dialog', `kd-dialog ${opts.className ?? ''}`.trim());
    dlg.setAttribute('aria-labelledby', `kd-title-${++dialogCount}`);
    const title = el('div', 'kd-titlebar');
    const titleText = el('span', 'kd-title', opts.title);
    titleText.id = `kd-title-${dialogCount}`;
    const x = el('button', 'kd-close', '×');
    x.type = 'button';
    x.title = 'Close';
    x.tabIndex = -1;
    x.addEventListener('click', () => this.cancel());
    title.append(titleText, x);
    this.dragBy(title);
    this.body = el('div', 'kd-body');
    const bar = el('div', 'kd-buttons');
    const left = el('div', 'kd-footer');
    for (const f of opts.footer ?? []) left.append(f);
    bar.append(left);
    for (const b of opts.extraButtons ?? []) bar.append(this.button(b.label, () => b.onClick(this)));
    if (opts.cancel !== false) bar.append(this.button(opts.cancel ?? 'Cancel', () => this.cancel()));
    if (opts.ok !== false) {
      this.okBtn = this.button(opts.ok ?? 'OK', () => this.ok(), 'kd-default');
      bar.append(this.okBtn);
    }
    dlg.append(title, this.body, bar);
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      if (!this.closePopup()) this.cancel();
    });
    dlg.addEventListener('keydown', (ev) => this.key(ev));
    this.el = dlg;
  }

  /** 開啟；按 OK 時 resolve(true)，取消或關閉時 false。 */
  show(): Promise<boolean> {
    document.body.append(this.el);
    if (this.opts.modal === false) this.el.show();
    else this.el.showModal();
    const f = this.initialFocus ?? this.body.querySelector<HTMLElement>('input[type=text]:not(:disabled), textarea:not(:disabled)');
    const focus = (): void => {
      if (f) {
        f.focus();
        if (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement) {
          if (this.selectInitial) f.select();
          else f.setSelectionRange(0, 0);
        }
      } else this.okBtn?.focus();
    };
    focus();
    // 在畫布的 pointerdown 裡開窗時，瀏覽器隨後處理 mousedown 的預設動作會把焦點移到 body；
    // 這裡在事件結束後再確認一次，讓游標像 KiCad 一樣停在第一個欄位。
    setTimeout(() => {
      if (this.el.open && !this.el.contains(document.activeElement)) focus();
    }, 0);
    return new Promise((r) => (this.resolve = r));
  }

  /** 控制項在 OK 或復原前要先完成的編輯（數值欄位正在輸入中的算式）。 */
  onCommit(fn: () => void): void {
    this.commits.push(fn);
  }

  /** 開著的彈出元件（下拉清單、顏色選擇）：Esc 先關它；回傳 true 表示關掉了。 */
  addPopup(close: () => boolean): void {
    this.popups.push(close);
  }

  commitAll(): void {
    for (const c of this.commits) c();
  }

  ok(): void {
    if (this.closed) return;
    this.commitAll();
    if (this.opts.onOk?.() === false) return;
    this.finish(true);
  }

  cancel(): void {
    if (this.closed) return;
    this.opts.onCancel?.();
    this.finish(false);
  }

  private finish(ok: boolean): void {
    this.closed = true;
    if (this.el.open) this.el.close();
    this.el.remove();
    this.resolve?.(ok);
  }

  private closePopup(): boolean {
    return this.popups.some((p) => p());
  }

  private key(ev: KeyboardEvent): void {
    // 對話框中的按鍵不交給編輯器的快捷鍵
    ev.stopPropagation();
    if (ev.isComposing) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const k = ev.key.toLowerCase();
    if (mod && !ev.altKey && ((k === 'z' && ev.shiftKey) || (k === 'y' && !ev.shiftKey))) {
      ev.preventDefault();
      this.commitAll();
      this.undo.redo();
      return;
    }
    if (mod && !ev.altKey && !ev.shiftKey && k === 'z') {
      ev.preventDefault();
      this.commitAll();
      this.undo.undo();
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (!this.closePopup()) this.cancel();
      return;
    }
    if (ev.key === 'Enter' && !mod && !ev.altKey && !ev.shiftKey) {
      const t = ev.target as HTMLElement;
      if (t instanceof HTMLTextAreaElement || t instanceof HTMLButtonElement || t instanceof HTMLSelectElement || t.closest('.kd-popup')) return;
      ev.preventDefault();
      // 表格裡的格子：KiCad 的 wxGrid 按 Enter 是確認這一格、移到下一列，不會按下 OK（rec-pcb20 predefined／textvars／hatch）
      const grid = t instanceof HTMLInputElement ? t.closest('[role="grid"]') : null;
      if (grid) {
        gridEnter(grid, t as HTMLInputElement);
        return;
      }
      this.ok();
    }
  }

  private button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
    const b = el('button', `kd-btn ${cls}`.trim(), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  /** 拖曳標題列移動對話框（KiCad 的對話框是可以移動的視窗）。 */
  private dragBy(handle: HTMLElement): void {
    handle.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || (ev.target as HTMLElement).closest('button')) return;
      ev.preventDefault();
      const r = this.el.getBoundingClientRect();
      const dx = ev.clientX - r.left;
      const dy = ev.clientY - r.top;
      handle.setPointerCapture(ev.pointerId);
      const move = (e: PointerEvent) => {
        const x = Math.max(0, Math.min(window.innerWidth - 40, e.clientX - dx));
        const y = Math.max(0, Math.min(window.innerHeight - 24, e.clientY - dy));
        this.el.style.margin = '0';
        this.el.style.left = `${x}px`;
        this.el.style.top = `${y}px`;
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  }
}

/** 表格格子裡按 Enter：移到同一欄的下一格（依畫面位置找，各種表格都適用）；沒有下一格時只確認這一格。 */
function gridEnter(grid: Element, t: HTMLInputElement): void {
  const r = t.getBoundingClientRect();
  let best: HTMLInputElement | null = null;
  let bestTop = Infinity;
  for (const e of grid.querySelectorAll<HTMLInputElement>('input')) {
    if (e === t || e.type === 'checkbox' || e.disabled) continue;
    const q = e.getBoundingClientRect();
    if (Math.abs(q.left - r.left) < 3 && q.top > r.top + 1 && q.top < bestTop) {
      best = e;
      bestTop = q.top;
    }
  }
  // 先離開這一格（觸發 change），再到下一格
  t.blur();
  if (best) {
    best.focus();
    best.select();
  } else t.focus();
}

// ── 版面 ──────────────────────────────────────────────────────────────

type Child = HTMLElement | string | null | undefined | false;

function append(parent: HTMLElement, children: Child[]): HTMLElement {
  for (const c of children) if (c) parent.append(c);
  return parent;
}

/** 有標題的框（wxStaticBoxSizer）。 */
export function staticBox(title: string, ...children: Child[]): HTMLElement {
  const box = el('fieldset', 'kd-box');
  box.append(el('legend', '', title));
  return append(box, children);
}

/** 欄位格（wxFlexGridSizer）：`cols` 是 CSS grid-template-columns，例如 'auto 1fr auto'。 */
export function formGrid(cols: string, ...children: Child[]): HTMLElement {
  const g = el('div', 'kd-grid');
  g.style.gridTemplateColumns = cols;
  return append(g, children);
}

export function hbox(...children: Child[]): HTMLElement {
  return append(el('div', 'kd-hbox'), children);
}

/** KiCad 對話框 Formatting 列：字型、粗斜體、對齊等切換鈕緊密排列（按鈕 26px、無間距，分隔線 10px）。 */
export function toolRow(...children: Child[]): HTMLElement {
  return append(el('div', 'kd-hbox kd-toolrow'), children);
}

export function vbox(...children: Child[]): HTMLElement {
  return append(el('div', 'kd-vbox'), children);
}

export function spacer(): HTMLElement {
  return el('div', 'kd-spacer');
}

/** 欄位名稱（「Width:」）。`disabled` 時灰字。 */
export function label(text: string, disabled = false): HTMLElement {
  const l = el('span', disabled ? 'kd-label disabled' : 'kd-label', text);
  return l;
}

/** 說明文字（KiCad 以斜體小字顯示，例如「Set width to 0 to use …」）。 */
export function hint(text: string): HTMLElement {
  return el('div', 'kd-hint', text);
}

/** 超連結樣式的按鈕（Syntax help）。 */
export function linkButton(text: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'kd-link', text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

export function button(text: string, onClick: () => void, disabledTitle?: string): HTMLButtonElement {
  const b = el('button', 'kd-btn', text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  if (disabledTitle !== undefined) {
    b.disabled = true;
    b.title = disabledTitle;
  }
  return b;
}

/** 分頁（wxNotebook）。`disabled` 的分頁顯示但不能切換（尚未支援）。`initial`／`onSelect`：KiCad 有些對話框會記住上次的分頁。 */
export function notebook(pages: { title: string; el: HTMLElement; disabledTitle?: string }[], opts: { initial?: number; onSelect?: (i: number) => void } = {}): HTMLElement {
  const nb = el('div', 'kd-notebook');
  const tabs = el('div', 'kd-tabs');
  tabs.setAttribute('role', 'tablist');
  const holder = el('div', 'kd-pages');
  const btns: HTMLButtonElement[] = [];
  const select = (i: number) => {
    pages.forEach((p, j) => {
      p.el.hidden = i !== j;
      btns[j]!.classList.toggle('selected', i === j);
      btns[j]!.setAttribute('aria-selected', String(i === j));
    });
  };
  pages.forEach((p, i) => {
    const b = el('button', 'kd-tab', p.title);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    if (p.disabledTitle !== undefined) {
      b.disabled = true;
      b.title = p.disabledTitle;
    }
    b.addEventListener('click', () => {
      select(i);
      opts.onSelect?.(i);
    });
    btns.push(b);
    tabs.append(b);
    p.el.classList.add('kd-page');
    holder.append(p.el);
  });
  const first = opts.initial ?? 0;
  select(first >= 0 && first < pages.length && pages[first]!.disabledTitle === undefined ? first : 0);
  nb.append(tabs, holder);
  return nb;
}

// ── 控制項 ────────────────────────────────────────────────────────────

/** 文字欄位；多行時是 textarea。`null` 表示多選時值不同（顯示 -- leave unchanged --，沒改時 value 為 null）。 */
export class TextCtrl {
  readonly el: HTMLInputElement | HTMLTextAreaElement;
  private last: string;
  private readonly orig: string;

  constructor(d: KiDialog, value: string | null, opts: { multiline?: boolean; cls?: string; mono?: boolean } = {}) {
    const e = opts.multiline ? el('textarea', 'kd-text multiline') : el('input', 'kd-text');
    if (e instanceof HTMLInputElement) e.type = 'text';
    e.spellcheck = false;
    if (opts.cls) e.classList.add(opts.cls);
    if (opts.mono) e.classList.add('mono');
    this.orig = value ?? LEAVE_UNCHANGED;
    e.value = this.orig;
    this.last = e.value;
    e.addEventListener('input', () => {
      d.undo.change(this.last, e.value, (v) => this.setText(v));
      this.last = e.value;
    });
    this.el = e;
  }

  private setText(v: string): void {
    this.el.value = v;
    this.last = v;
  }

  /** 目前的文字；多選且沒有修改時 null。 */
  get value(): string | null {
    return this.el.value === LEAVE_UNCHANGED && this.orig === LEAVE_UNCHANGED ? null : this.el.value;
  }

  get changed(): boolean {
    return this.el.value !== this.orig;
  }

  set disabled(v: boolean) {
    this.el.disabled = v;
  }
}

/** 數值欄位（KiCad 的 UNIT_BINDER）：欄位＋單位文字。長度以 mm 存取。 */
export class UnitCtrl {
  readonly el: HTMLInputElement;
  readonly unitEl: HTMLElement;
  readonly labelEl: HTMLElement | null;
  private committed: string;
  private readonly origText: string;

  /**
   * @param value 長度（mm）；`kind: 'number'` 時是一般數值。null：多選時值不同。
   */
  constructor(
    private d: KiDialog,
    private readonly origValue: number | null,
    private opts: {
      kind?: 'length' | 'number' | 'angle';
      label?: string;
      unitText?: string;
      blank?: boolean;
      /** 絕對座標（Position X、Start Point 的 Y…）：顯示成使用者座標（Origins & Axes），讀回時換回檔案座標（rec-pcb50）。 */
      coord?: { axis: 'x' | 'y'; t: CoordTransform };
    } = {},
  ) {
    const e = el('input', 'kd-text kd-unit');
    e.type = 'text';
    e.spellcheck = false;
    // blank：null 顯示成空白欄位（KiCad 的「留空＝沿用上層設定」，例如 Clearance Overrides）
    this.origText = origValue === null ? (opts.blank ? '' : LEAVE_UNCHANGED) : this.format(this.toUser(origValue));
    e.value = this.origText;
    this.committed = e.value;
    e.addEventListener('blur', () => this.commit());
    e.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') this.commit();
    });
    d.onCommit(() => this.commit());
    this.el = e;
    this.unitEl = el('span', 'kd-units', this.kind === 'length' ? UNIT_LABEL[d.units()] : opts.unitText ?? (this.kind === 'angle' ? 'deg' : ''));
    this.labelEl = opts.label ? label(opts.label) : null;
  }

  private get kind(): 'length' | 'number' | 'angle' {
    return this.opts.kind ?? 'length';
  }

  private toUser(v: number): number {
    const c = this.opts.coord;
    return c ? c.t.toUser(c.axis, v) : v;
  }

  private format(v: number): string {
    return this.kind === 'length' ? fmtLength(v, this.d.units()) : fmtEvaluated(v);
  }

  /** 計算欄位中的算式（離開欄位、Enter、OK、復原前）；可以計算時改成結果。 */
  commit(): void {
    const t = this.el.value;
    if (t === this.committed) return;
    let shown = t;
    if (t !== LEAVE_UNCHANGED && t.trim() !== '') {
      const v = evalExpr(t, this.d.units(), this.kind === 'length');
      if (v !== null) shown = fmtEvaluated(v);
    }
    this.el.value = shown;
    this.d.undo.change(this.committed, shown, (v) => {
      this.el.value = v;
      this.committed = v;
      for (const f of this.listeners) f();
    });
    this.committed = shown;
    for (const f of this.listeners) f();
  }

  private listeners: (() => void)[] = [];

  /** 欄位的值確定改變時（離開欄位、Enter、復原）通知。 */
  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  /** 值（長度為 mm）；沒有修改時回傳原值（不受顯示位數影響）；多選沒修改或無法計算時 null。 */
  get value(): number | null {
    const t = this.el.value;
    if (t === this.origText) return this.origValue;
    if (t === LEAVE_UNCHANGED || t.trim() === '') return null;
    const v = evalExpr(t, this.d.units(), this.kind === 'length');
    if (v === null) return null;
    const out = this.kind === 'length' ? v * MM_PER[this.d.units()] : v;
    const c = this.opts.coord;
    return c ? c.t.fromUser(c.axis, out) : out;
  }

  get changed(): boolean {
    return this.el.value !== this.origText;
  }

  set disabled(v: boolean) {
    this.el.disabled = v;
    this.unitEl.classList.toggle('disabled', v);
    this.labelEl?.classList.toggle('disabled', v);
  }

  /** 由程式設定（例如 Default 按鈕）；記錄成一步復原。 */
  setValue(v: number): void {
    const t = this.format(this.toUser(v));
    this.el.value = t;
    this.d.undo.change(this.committed, t, (x) => {
      this.el.value = x;
      this.committed = x;
    });
    this.committed = t;
  }
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

/** 下拉選單（wxChoice）。`icon` 時在選單左側畫出目前項目的圖示（例如線型）。null：多選時值不同。 */
export class ChoiceCtrl<T extends string> {
  readonly el: HTMLElement;
  readonly select: HTMLSelectElement;
  private last: string;

  constructor(d: KiDialog, options: readonly (ChoiceOption<T> | T)[], value: T | null, opts: { icon?: (v: T) => SVGElement | null } = {}) {
    const s = el('select', 'kd-choice');
    if (value === null) {
      const o = el('option', '', LEAVE_UNCHANGED);
      o.value = '';
      s.append(o);
    }
    for (const op of options) {
      const { value: v, label: l } = typeof op === 'string' ? { value: op, label: op } : op;
      const o = el('option', '', l);
      o.value = v;
      s.append(o);
    }
    s.value = value ?? '';
    this.last = s.value;
    const wrap = el('span', 'kd-choice-wrap');
    const icon = opts.icon;
    const paint = () => {
      wrap.querySelector('svg')?.remove();
      const g = icon && s.value ? icon(s.value as T) : null;
      if (g) wrap.prepend(g);
      wrap.classList.toggle('with-icon', !!g);
    };
    s.addEventListener('change', () => {
      d.undo.change(this.last, s.value, (v) => {
        s.value = v;
        this.last = v;
        paint();
        // 復原／重做也通知（Board Setup 的疊層模型要跟著改）
        for (const fn of this.undoListeners) fn(this.value);
      });
      this.last = s.value;
      paint();
    });
    wrap.append(s);
    paint();
    this.select = s;
    this.el = wrap;
  }

  get value(): T | null {
    return this.select.value === '' ? null : (this.select.value as T);
  }

  set disabled(v: boolean) {
    this.select.disabled = v;
  }

  /** 由程式設定（Default 按鈕）；記錄成一步復原。 */
  setValue(v: T): void {
    if (this.select.value === v) return;
    this.select.value = v;
    this.select.dispatchEvent(new Event('change'));
  }

  private undoListeners: ((v: T | null) => void)[] = [];

  /** 值改變時通知（例如 Fill 決定 Fill color 能不能用）；對話框內的復原／重做也會通知。 */
  onChange(fn: (v: T | null) => void): void {
    this.select.addEventListener('change', () => fn(this.value));
    this.undoListeners.push(fn);
  }
}

/** 可輸入的下拉框（wxComboBox）：文字欄位＋右側的 ▾ 列出選項（標籤的歷史、字型）。 */
export class ComboCtrl {
  readonly el: HTMLElement;
  readonly input: TextCtrl;
  private list: HTMLElement | null = null;

  constructor(
    d: KiDialog,
    value: string | null,
    private choices: () => readonly string[],
  ) {
    this.input = new TextCtrl(d, value);
    const btn = el('button', 'kd-combo-btn');
    btn.type = 'button';
    btn.tabIndex = -1;
    btn.setAttribute('aria-label', 'Show choices');
    btn.append(chevron());
    btn.addEventListener('click', () => (this.list ? this.closeList() : this.openList()));
    this.el = el('span', 'kd-combo');
    this.el.append(this.input.el, btn);
    d.addPopup(() => this.closeList());
  }

  private openList(): void {
    const items = this.choices();
    if (items.length === 0) return;
    const list = el('div', 'kd-popup kd-combo-list');
    list.setAttribute('role', 'listbox');
    for (const c of items) {
      const row = el('div', 'kd-combo-item', c);
      row.setAttribute('role', 'option');
      row.addEventListener('mousedown', (ev) => ev.preventDefault());
      row.addEventListener('click', () => {
        const before = this.input.el.value;
        this.input.el.value = c;
        this.input.el.dispatchEvent(new Event('input'));
        if (before !== c) this.input.el.select();
        this.closeList();
        this.input.el.focus();
      });
      list.append(row);
    }
    this.el.append(list);
    this.list = list;
    const outside = (ev: PointerEvent) => {
      if (!this.el.contains(ev.target as Node)) this.closeList();
    };
    document.addEventListener('pointerdown', outside, true);
    this.offOutside = () => document.removeEventListener('pointerdown', outside, true);
  }

  private offOutside: (() => void) | null = null;

  private closeList(): boolean {
    if (!this.list) return false;
    this.list.remove();
    this.list = null;
    this.offOutside?.();
    this.offOutside = null;
    return true;
  }

  get value(): string | null {
    return this.input.value;
  }

  set disabled(v: boolean) {
    this.input.el.disabled = v;
    (this.el.querySelector('.kd-combo-btn') as HTMLButtonElement).disabled = v;
  }
}

/** 勾選框。null：多選時值不同（三態，沒有點過時 value 為 null）。 */
export class CheckCtrl {
  readonly el: HTMLLabelElement;
  readonly input: HTMLInputElement;
  private touched = false;
  private last: boolean | null;

  constructor(d: KiDialog, text: string, value: boolean | null) {
    const c = el('input', 'kd-check');
    c.type = 'checkbox';
    c.checked = value === true;
    c.indeterminate = value === null;
    this.last = value;
    c.addEventListener('change', () => {
      this.touched = true;
      const before = this.last;
      // wx 的三態勾選框：在「不確定」時點一下變成「不勾」（瀏覽器會變成勾；rec-pcb24 nospan）
      if (before === null) c.checked = false;
      d.undo.change(before, c.checked as boolean | null, (v) => {
        c.checked = v === true;
        c.indeterminate = v === null;
        this.touched = v !== null;
        this.last = v;
        for (const fn of this.undoListeners) fn(c.checked);
      });
      this.last = c.checked;
    });
    this.input = c;
    this.el = el('label', 'kd-checkbox');
    this.el.append(c, document.createTextNode(text));
  }

  get value(): boolean | null {
    if (this.input.indeterminate && !this.touched) return null;
    return this.input.checked;
  }

  private undoListeners: ((v: boolean) => void)[] = [];

  /** 勾選改變時通知；對話框內的復原／重做也會通知。 */
  onChange(fn: (v: boolean) => void): void {
    this.input.addEventListener('change', () => fn(this.input.checked));
    this.undoListeners.push(fn);
  }

  set disabled(v: boolean) {
    this.input.disabled = v;
    this.el.classList.toggle('disabled', v);
  }
}

/** 一組單選鈕（KiCad 的 Shape 框）。 */
export class RadioCtrl<T extends string> {
  readonly el: HTMLElement;
  private inputs: HTMLInputElement[] = [];
  private last: T | null;
  private static seq = 0;

  constructor(d: KiDialog, options: readonly ChoiceOption<T>[], value: T | null) {
    const name = `kd-radio-${++RadioCtrl.seq}`;
    this.el = el('div', 'kd-radios');
    this.last = value;
    const set = (v: T | null) => {
      for (const i of this.inputs) i.checked = i.value === v;
      this.last = v;
      for (const fn of this.listeners) fn(v);
    };
    for (const o of options) {
      const r = el('input', 'kd-radio');
      r.type = 'radio';
      r.name = name;
      r.value = o.value;
      r.checked = o.value === value;
      r.addEventListener('change', () => {
        if (!r.checked) return;
        d.undo.change(this.last, o.value as T | null, set);
        this.last = o.value;
      });
      const l = el('label', 'kd-checkbox');
      l.append(r, document.createTextNode(o.label));
      this.el.append(l);
      this.inputs.push(r);
    }
  }

  get value(): T | null {
    return (this.inputs.find((i) => i.checked)?.value as T | undefined) ?? null;
  }

  /** 第 i 個選項的標籤（在後面加上其他控制項，例如 Fill with: 的色塊）。 */
  option(i: number): HTMLElement {
    return this.inputs[i]!.parentElement!;
  }

  /** 使用者或復原改變選項時。 */
  onChange(fn: (v: T | null) => void): void {
    for (const i of this.inputs) i.addEventListener('change', () => i.checked && fn(this.value));
    this.listeners.push(fn);
  }

  private listeners: ((v: T | null) => void)[] = [];

  set disabled(v: boolean) {
    for (const i of this.inputs) i.disabled = v;
    this.el.classList.toggle('disabled', v);
  }
}

/** 顏色色塊（KiCad 的 COLOR_SWATCH，48×21；透明＝預設時畫棋盤格）。點一下開顏色選擇。值是 `#rrggbbaa`，'' 表示預設。 */
export class ColorCtrl {
  readonly el: HTMLButtonElement;
  private val: string | null;
  private pop: HTMLElement | null = null;

  constructor(
    private d: KiDialog,
    value: string | null,
  ) {
    this.val = value;
    const b = el('button', 'kd-swatch');
    b.type = 'button';
    b.setAttribute('aria-label', 'Color');
    b.addEventListener('click', () => (this.pop ? this.close() : this.open()));
    this.el = b;
    this.paint();
    d.addPopup(() => this.close());
  }

  get value(): string | null {
    return this.val;
  }

  set disabled(v: boolean) {
    this.el.disabled = v;
  }

  /** 由程式設定（Default 按鈕）；記錄成一步復原。 */
  setValue(v: string): void {
    const before = this.val;
    this.set(v);
    this.d.undo.change(before, v, (x) => this.set(x));
  }

  private set(v: string | null): void {
    this.val = v;
    this.paint();
  }

  private paint(): void {
    const v = this.val;
    const solid = v && !/00$/i.test(v);
    this.el.classList.toggle('transparent', !solid);
    this.el.classList.toggle('mixed', v === null);
    this.el.style.setProperty('--kd-color', solid ? v!.slice(0, 7) : 'transparent');
    this.el.style.setProperty('--kd-alpha', solid && v!.length === 9 ? String(parseInt(v!.slice(7, 9), 16) / 255) : '1');
    this.el.title = v === null ? LEAVE_UNCHANGED : v || 'Default';
  }

  /** 簡化的顏色選擇：色票＋不透明度＋清除（KiCad 開的是完整的 Color Picker 對話框）。 */
  private open(): void {
    const before = this.val;
    const pop = el('div', 'kd-popup kd-color-pop');
    const pick = el('input', 'kd-color-input');
    pick.type = 'color';
    const cur = this.val && !/00$/i.test(this.val) ? this.val : '#000000ff';
    pick.value = cur.slice(0, 7);
    const alpha = el('input', 'kd-color-alpha');
    alpha.type = 'range';
    alpha.min = '0';
    alpha.max = '100';
    alpha.value = String(Math.round((cur.length === 9 ? parseInt(cur.slice(7, 9), 16) / 255 : 1) * 100));
    const apply = () => {
      const a = Math.round((Number(alpha.value) / 100) * 255);
      this.set(`${pick.value}${a.toString(16).padStart(2, '0')}`);
    };
    pick.addEventListener('input', apply);
    alpha.addEventListener('input', apply);
    const clear = el('button', 'kd-btn', 'Clear');
    clear.type = 'button';
    clear.addEventListener('click', () => {
      this.set('');
      this.close();
    });
    const done = el('button', 'kd-btn kd-default', 'OK');
    done.type = 'button';
    done.addEventListener('click', () => this.close());
    pop.append(formGrid('auto 1fr', label('Color:'), pick, label('Opacity:'), alpha), hbox(clear, spacer(), done));
    this.el.after(pop);
    this.pop = pop;
    this.popBefore = before;
    pick.focus();
  }

  private popBefore: string | null = null;

  private close(): boolean {
    if (!this.pop) return false;
    this.pop.remove();
    this.pop = null;
    this.d.undo.change(this.popBefore, this.val, (v) => this.set(v));
    return true;
  }
}

/** 圖示切換按鈕（KiCad 的 BITMAP_BUTTON：粗體、斜體、對齊）。`group` 內的按鈕互斥。 */
export class ToggleCtrl<T extends string> {
  readonly el: HTMLElement;
  private btns = new Map<T, HTMLButtonElement>();
  private cur: Set<T>;

  /**
   * @param exclusive true：一組中只能選一個（對齊）；false：各自切換（粗體、斜體）。
   */
  constructor(
    d: KiDialog,
    items: readonly { value: T; icon: SVGElement | string; title: string }[],
    selected: readonly T[],
    private exclusive: boolean,
  ) {
    this.el = el('span', 'kd-toggles');
    this.cur = new Set(selected);
    const apply = (s: Set<T>) => {
      this.cur = new Set(s);
      for (const [v, b] of this.btns) {
        b.classList.toggle('on', this.cur.has(v));
        b.setAttribute('aria-pressed', String(this.cur.has(v)));
      }
    };
    for (const it of items) {
      const b = el('button', 'kd-toggle');
      b.type = 'button';
      b.title = it.title;
      b.setAttribute('aria-label', it.title);
      if (typeof it.icon === 'string') b.textContent = it.icon;
      else b.append(it.icon);
      b.addEventListener('click', () => {
        const before = new Set(this.cur);
        const next = new Set(this.cur);
        if (this.exclusive) {
          next.clear();
          next.add(it.value);
        } else if (next.has(it.value)) next.delete(it.value);
        else next.add(it.value);
        apply(next);
        const key = (s: Set<T>) => [...s].sort().join('|');
        if (key(before) !== key(next)) d.undo.record({ undo: () => apply(before), redo: () => apply(next) });
      });
      this.btns.set(it.value, b);
      this.el.append(b);
    }
    apply(this.cur);
  }

  has(v: T): boolean {
    return this.cur.has(v);
  }

  /** 互斥組目前選的值（沒有時 null）。 */
  get value(): T | null {
    return [...this.cur][0] ?? null;
  }
}

/** 工具列樣式的分隔線（按鈕群組之間）。 */
export function toggleSeparator(): HTMLElement {
  return el('span', 'kd-tsep');
}

/** 整數欄位加上 − ＋ 按鈕（GTK 的 wxSpinCtrl，例如 Number of units）。 */
export class SpinCtrl {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  private last: number;
  private listeners: ((v: number) => void)[] = [];

  constructor(
    d: KiDialog,
    value: number,
    private readonly min: number,
    private readonly max: number,
  ) {
    const i = el('input', 'kd-text kd-spin-text');
    i.type = 'text';
    i.inputMode = 'numeric';
    i.value = String(value);
    this.last = value;
    this.input = i;
    const setV = (v: number) => {
      i.value = String(v);
      this.last = v;
      for (const fn of this.listeners) fn(v);
    };
    const commit = (v: number) => {
      const nv = Math.max(this.min, Math.min(this.max, Math.round(v)));
      if (!Number.isFinite(nv)) return setV(this.last);
      d.undo.change(this.last, nv, setV);
      setV(nv);
    };
    i.addEventListener('change', () => commit(Number(i.value)));
    const mk = (text: string, title: string, delta: number) => {
      const b = el('button', 'kd-spin-btn', text);
      b.type = 'button';
      b.title = title;
      b.tabIndex = -1;
      b.addEventListener('click', () => commit(this.last + delta));
      return b;
    };
    this.minus = mk('−', 'Decrement', -1);
    this.plus = mk('+', 'Increment', 1);
    this.el = el('span', 'kd-spin');
    this.el.append(i, this.minus, this.plus);
    this.onChange((v) => {
      this.minus.disabled = v <= this.min;
      this.plus.disabled = v >= this.max;
    });
    this.minus.disabled = value <= min;
    this.plus.disabled = value >= max;
  }

  private minus: HTMLButtonElement;
  private plus: HTMLButtonElement;

  get value(): number {
    return this.last;
  }

  onChange(fn: (v: number) => void): void {
    this.listeners.push(fn);
  }

  set disabled(v: boolean) {
    this.input.disabled = v;
    this.minus.disabled = v || this.last <= this.min;
    this.plus.disabled = v || this.last >= this.max;
  }
}

/** 可收合的區塊（wxCollapsiblePane，例如 Pin Properties 的 Alternate pin function definitions）。 */
export function collapsible(title: string, content: HTMLElement, open = false): HTMLElement {
  const box = el('div', 'kd-collapse');
  const head = el('button', 'kd-collapse-head');
  head.type = 'button';
  const arrow = el('span', 'kd-collapse-arrow', '›');
  head.append(arrow, document.createTextNode(title));
  const set = (o: boolean) => {
    content.hidden = !o;
    box.classList.toggle('open', o);
    head.setAttribute('aria-expanded', String(o));
  };
  head.addEventListener('click', () => set(content.hidden !== false));
  set(open);
  box.append(head, content);
  return box;
}

export interface GridColumn {
  title: string;
  /** CSS grid 欄寬，例如 '1fr'、'160px'。 */
  width: string;
  /** text：可編輯；choice：下拉；fixed：唯讀（例如單元代號）；hidden：不顯示（跟著列走的資料）。 */
  kind?: 'text' | 'choice' | 'fixed' | 'check' | 'hidden';
  choices?: readonly string[];
}

export type GridButton = 'add' | 'browse' | 'edit' | 'up' | 'down' | 'sort' | 'delete';

const GRID_ICONS: Record<GridButton, [string, string]> = {
  add: ['Add', 'M12 5v14M5 12h14'],
  browse: ['Browse', 'M3 6h6l2 2h10v11H3z'],
  edit: ['Edit', 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4'],
  up: ['Move up', 'M12 19V5M6 11l6-6 6 6'],
  down: ['Move down', 'M12 5v14M6 13l6 6 6-6'],
  sort: ['Sort by size', 'M4 6h9M4 11h7M4 16h5M17 5v13M14 15l3 3 3-3'],
  delete: ['Delete', 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10v6M14 10v6'],
};

/** 一般的表格（wxGrid）：每格是文字或下拉，下方 + ✎ ↑ ↓ 🗑；新增、刪除、移動與每格的修改都可以在對話框內復原。 */
export class TableGrid {
  readonly el: HTMLElement;
  private data: string[][];
  private sel = -1;
  private table: HTMLElement;
  private btns = new Map<GridButton, HTMLButtonElement>();
  private off = false;

  constructor(
    private d: KiDialog,
    private cols: readonly GridColumn[],
    rows: readonly (readonly string[])[],
    private opts: {
      buttons?: readonly GridButton[];
      newRow?: (rows: readonly (readonly string[])[]) => string[];
      header?: boolean;
      cls?: string;
      /** 這一列可不可以刪（KiCad 的必要欄位不能刪）；不行時回傳說明，由呼叫端顯示。 */
      canDelete?: (row: number) => boolean;
      /** 唯讀的格（列、欄），例如必要欄位的名稱。 */
      fixedCell?: (row: number, col: number) => boolean;
      /** 資料夾按鈕（'browse'）：呼叫端開檔案對話框，再用 addRow 加入。 */
      onBrowse?: () => void;
      /** 選取列改變（-1 表示沒有選取）。 */
      onSelect?: (row: number) => void;
      /** 任何內容改變之後（含對話框內的復原）。 */
      onChange?: () => void;
      /** 按鈕列右側額外的元素（例如 Configure Paths…）。 */
      barExtra?: HTMLElement;
      /** 新列插入的位置（預設：最後）。 */
      insertAt?: (rows: readonly (readonly string[])[]) => number;
      /** 這一列可不可以移到 `to`（例如 Net Classes 的 Default 固定在最後）。 */
      canMove?: (from: number, to: number) => boolean;
      /** 'sort' 按鈕的比較（預設：第一欄的數值由小到大）。 */
      compare?: (a: readonly string[], b: readonly string[]) => number;
    } = {},
  ) {
    this.data = rows.map((r) => [...r]);
    this.el = el('div', 'kd-fields');
    if (opts.cls) this.el.classList.add(...opts.cls.split(/\s+/).filter(Boolean));
    this.table = el('div', 'kd-fgrid kd-tgrid');
    this.table.setAttribute('role', 'grid');
    this.el.append(this.table);
    const buttons = opts.buttons ?? [];
    if (buttons.length) {
      const bar = el('div', 'kd-fbar');
      for (const k of buttons) {
        const [title, icon] = GRID_ICONS[k];
        const b = el('button', 'kd-ibtn');
        b.type = 'button';
        b.title = title;
        b.setAttribute('aria-label', title);
        b.append(svgPath(icon));
        b.addEventListener('click', () => this.command(k));
        if (k === 'delete') bar.append(el('span', 'kd-fbar-gap'));
        bar.append(b);
        this.btns.set(k, b);
      }
      if (opts.barExtra) bar.append(el('span', 'kd-fbar-fill'), opts.barExtra);
      this.el.append(bar);
    }
    this.render();
  }

  get rows(): string[][] {
    return this.data.map((r) => [...r]);
  }

  get rowCount(): number {
    return this.data.length;
  }

  /** 目前選取的列（-1 表示沒有）。 */
  get selected(): number {
    return this.sel < this.data.length ? this.sel : -1;
  }

  /** 加一列並選取（可復原）。 */
  addRow(row: readonly string[]): void {
    this.edit(() => {
      this.data.push([...row]);
      this.sel = this.data.length - 1;
    });
  }

  /** 改一格（可復原；值相同時不動）。 */
  setCell(row: number, col: number, value: string): void {
    const r = this.data[row];
    if (!r || r[col] === value) return;
    this.edit(() => (r[col] = value));
  }

  /** 換掉全部的列（例如單元數改變時的單元名稱表），算一個復原步驟。 */
  setRows(rows: readonly (readonly string[])[]): void {
    this.edit(() => {
      this.data = rows.map((r) => [...r]);
      this.sel = Math.min(this.sel, this.data.length - 1);
    });
  }

  set disabled(v: boolean) {
    this.off = v;
    this.el.classList.toggle('disabled', v);
    this.render();
  }

  private edit(fn: () => void, rerender = true): void {
    const before = this.rows;
    const selBefore = this.sel;
    fn();
    const after = this.rows;
    const selAfter = this.sel;
    const restore = (rows: string[][], sel: number) => {
      this.data = rows.map((r) => [...r]);
      this.sel = sel;
      this.render();
      this.opts.onChange?.();
      this.opts.onSelect?.(this.selected);
    };
    this.d.undo.record({ undo: () => restore(before, selBefore), redo: () => restore(after, selAfter) });
    if (rerender) this.render();
    this.opts.onChange?.();
    if (selAfter !== selBefore || rerender) this.opts.onSelect?.(this.selected);
  }

  private command(k: GridButton): void {
    const i = this.sel;
    if (k === 'browse') this.opts.onBrowse?.();
    else if (k === 'add') {
      this.edit(() => {
        const at = Math.max(0, Math.min(this.data.length, this.opts.insertAt?.(this.data) ?? this.data.length));
        this.data.splice(at, 0, this.opts.newRow?.(this.data) ?? this.cols.map(() => ''));
        this.sel = at;
      });
      this.focusRow(this.sel);
    } else if (k === 'edit') this.focusRow(i);
    else if (k === 'sort') {
      const cmp = this.opts.compare ?? ((a, b) => (parseFloat(a[0] ?? '') || 0) - (parseFloat(b[0] ?? '') || 0));
      this.edit(() => {
        const cur = this.data[this.sel];
        this.data.sort(cmp);
        this.sel = cur ? this.data.indexOf(cur) : -1;
      });
    }
    else if (k === 'delete' && this.data[i]) {
      if (this.opts.canDelete && !this.opts.canDelete(i)) return;
      this.edit(() => {
        this.data.splice(i, 1);
        this.sel = Math.min(i, this.data.length - 1);
      });
    } else if ((k === 'up' || k === 'down') && this.data[i]) {
      const j = i + (k === 'up' ? -1 : 1);
      if (!this.data[j] || (this.opts.canMove && !this.opts.canMove(i, j))) return;
      this.edit(() => {
        [this.data[i], this.data[j]] = [this.data[j]!, this.data[i]!];
        this.sel = j;
      });
    }
  }

  private focusRow(i: number): void {
    this.table.querySelectorAll('.kd-frow:not(.kd-fhead)')[i]?.querySelector<HTMLElement>('input:not([readonly]), select')?.focus();
  }

  private select(i: number): void {
    const changed = i !== this.sel;
    this.sel = i;
    this.table.querySelectorAll('.kd-frow:not(.kd-fhead)').forEach((r, j) => r.classList.toggle('selected', j === i));
    this.syncButtons();
    if (changed) this.opts.onSelect?.(i);
  }

  private syncButtons(): void {
    const has = !this.off && this.sel >= 0 && this.sel < this.data.length;
    for (const [k, b] of this.btns) {
      b.disabled = this.off || (k === 'add' || k === 'browse' || k === 'sort' ? false : !has) || (k === 'up' && this.sel <= 0) || (k === 'down' && this.sel >= this.data.length - 1);
    }
  }

  /** 重畫（例如選項欄的清單改了）；不算編輯。 */
  refresh(): void {
    this.render();
  }

  private render(): void {
    const tmpl = this.cols
      .filter((c) => c.kind !== 'hidden')
      .map((c) => c.width)
      .join(' ');
    this.table.replaceChildren();
    if (this.opts.header !== false) {
      const head = el('div', 'kd-frow kd-fhead');
      head.style.gridTemplateColumns = tmpl;
      for (const c of this.cols) if (c.kind !== 'hidden') head.append(el('span', 'kd-fcell', c.title));
      this.table.append(head);
    }
    this.data.forEach((r, i) => {
      const row = el('div', 'kd-frow');
      row.style.gridTemplateColumns = tmpl;
      row.setAttribute('role', 'row');
      row.addEventListener('focusin', () => this.select(i));
      row.addEventListener('pointerdown', () => this.select(i));
      this.cols.forEach((c, k) => {
        const v = r[k] ?? '';
        if (c.kind === 'hidden') return;
        if (c.kind === 'check') {
          const cb = el('input', 'kd-fcell kd-fcheck');
          cb.type = 'checkbox';
          cb.checked = v === 'true';
          cb.disabled = this.off;
          cb.addEventListener('change', () => this.edit(() => (r[k] = cb.checked ? 'true' : ''), false));
          row.append(cb);
          return;
        }
        if (c.kind === 'choice') {
          const s = el('select', 'kd-fcell kd-fselect');
          for (const a of c.choices ?? []) {
            const o = el('option', '', a);
            o.value = a;
            s.append(o);
          }
          s.value = v;
          s.disabled = this.off;
          s.addEventListener('change', () => this.edit(() => (r[k] = s.value), false));
          row.append(s);
          return;
        }
        const t = el('input', 'kd-fcell');
        t.type = 'text';
        t.spellcheck = false;
        t.value = v;
        const fixed = c.kind === 'fixed' || (this.opts.fixedCell?.(i, k) ?? false);
        t.readOnly = fixed || this.off;
        if (fixed) {
          t.tabIndex = -1;
          t.classList.add('kd-ffixed');
        }
        t.addEventListener('change', () => {
          const nv = t.value;
          this.edit(() => (r[k] = nv), false);
        });
        row.append(t);
      });
      if (i === this.sel) row.classList.add('selected');
      this.table.append(row);
    });
    this.syncButtons();
  }
}

// ── 欄位表（Fields） ─────────────────────────────────────────────────

export type HAlign = 'Left' | 'Center' | 'Right';
export type VAlign = 'Top' | 'Center' | 'Bottom';

export interface FieldRow {
  name: string;
  value: string;
  show: boolean;
  showName: boolean;
  hAlign: HAlign;
  vAlign: VAlign;
  italic: boolean;
  bold: boolean;
  /** 必要欄位（Reference、Value…）：名稱不能改、不能刪除。 */
  mandatory?: boolean;
  /** 整列唯讀（灰字，例如全域標籤的 Sheet References）。 */
  readOnly?: boolean;
  /** 呼叫端用來對應原本欄位的資料。 */
  key?: unknown;
}

const H_ALIGNS: HAlign[] = ['Left', 'Center', 'Right'];
const V_ALIGNS: VAlign[] = ['Top', 'Center', 'Bottom'];

/** KiCad 的欄位表（FIELDS_GRID_TABLE）：Name、Value、Show、Show Name、H Align、V Align、Italic、Bold；下方 + ↑ ↓ 🗑。 */
export class FieldsGrid {
  readonly el: HTMLElement;
  private rowsData: FieldRow[];
  private table: HTMLElement;
  private sel = -1;
  private delBtn: HTMLButtonElement;
  private upBtn: HTMLButtonElement;
  private downBtn: HTMLButtonElement;

  constructor(
    private d: KiDialog,
    rows: FieldRow[],
    private opts: { newName?: (existing: readonly string[]) => string; valueMono?: boolean; newAlign?: { h: HAlign; v: VAlign } } = {},
  ) {
    this.rowsData = rows.map((r) => ({ ...r }));
    this.el = el('div', 'kd-fields');
    this.table = el('div', 'kd-fgrid');
    this.table.setAttribute('role', 'grid');
    const bar = el('div', 'kd-fbar');
    const mk = (title: string, icon: SVGElement, fn: () => void) => {
      const b = el('button', 'kd-ibtn');
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.append(icon);
      b.addEventListener('click', fn);
      return b;
    };
    this.upBtn = mk('Move up', svgPath('M12 19V5M6 11l6-6 6 6'), () => this.move(-1));
    this.downBtn = mk('Move down', svgPath('M12 5v14M6 13l6 6 6-6'), () => this.move(1));
    this.delBtn = mk('Delete field', svgPath('M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10v6M14 10v6'), () => this.remove());
    bar.append(mk('Add field', svgPath('M12 5v14M5 12h14'), () => this.add()), this.upBtn, this.downBtn, el('span', 'kd-fbar-gap'), this.delBtn);
    this.el.append(this.table, bar);
    this.render();
  }

  get rows(): FieldRow[] {
    return this.rowsData.map((r) => ({ ...r }));
  }

  private snapshot(): FieldRow[] {
    return this.rowsData.map((r) => ({ ...r }));
  }

  private restore(rows: FieldRow[], sel: number): void {
    this.rowsData = rows.map((r) => ({ ...r }));
    this.sel = sel;
    this.render();
  }

  private edit(fn: () => void, rerender = true): void {
    const before = this.snapshot();
    const selBefore = this.sel;
    fn();
    const after = this.snapshot();
    const selAfter = this.sel;
    this.d.undo.record({ undo: () => this.restore(before, selBefore), redo: () => this.restore(after, selAfter) });
    if (rerender) this.render();
  }

  private add(): void {
    this.edit(() => {
      const names = this.rowsData.map((r) => r.name);
      const name = this.opts.newName?.(names) ?? nextFieldName(names);
      this.rowsData.push({ name, value: '', show: false, showName: false, hAlign: this.opts.newAlign?.h ?? 'Left', vAlign: this.opts.newAlign?.v ?? 'Center', italic: false, bold: false });
      this.sel = this.rowsData.length - 1;
    });
    this.table.querySelectorAll<HTMLInputElement>('.kd-fvalue')[this.sel]?.focus();
  }

  private remove(): void {
    const r = this.rowsData[this.sel];
    if (!r || r.mandatory || r.readOnly) return;
    this.edit(() => {
      this.rowsData.splice(this.sel, 1);
      this.sel = Math.min(this.sel, this.rowsData.length - 1);
    });
  }

  private move(dir: number): void {
    const i = this.sel;
    const j = i + dir;
    const a = this.rowsData[i];
    const b = this.rowsData[j];
    if (!a || !b || a.mandatory || b.mandatory) return;
    this.edit(() => {
      this.rowsData[i] = b;
      this.rowsData[j] = a;
      this.sel = j;
    });
  }

  private select(i: number): void {
    this.sel = i;
    this.table.querySelectorAll('.kd-frow:not(.kd-fhead)').forEach((r, j) => r.classList.toggle('selected', j === i));
    this.syncButtons();
  }

  private syncButtons(): void {
    const r = this.rowsData[this.sel];
    this.delBtn.disabled = !r || !!r.mandatory || !!r.readOnly;
    this.upBtn.disabled = !r || r.mandatory === true || this.sel === 0 || !!this.rowsData[this.sel - 1]?.mandatory;
    this.downBtn.disabled = !r || r.mandatory === true || this.sel >= this.rowsData.length - 1;
  }

  private render(): void {
    const head = el('div', 'kd-frow kd-fhead');
    for (const h of ['Name', 'Value', 'Show', 'Show Name', 'H Align', 'V Align', 'Italic', 'Bold']) head.append(el('span', 'kd-fcell', h));
    this.table.replaceChildren(head);
    this.rowsData.forEach((r, i) => {
      const row = el('div', 'kd-frow');
      row.setAttribute('role', 'row');
      if (r.readOnly) row.classList.add('readonly');
      row.addEventListener('focusin', () => this.select(i));
      row.addEventListener('pointerdown', () => this.select(i));
      const text = (v: string, cls: string, ro: boolean, set: (v: string) => void) => {
        const c = el('input', `kd-fcell ${cls}`);
        c.type = 'text';
        c.spellcheck = false;
        c.value = v;
        c.readOnly = ro;
        if (ro) c.tabIndex = -1;
        c.addEventListener('change', () => {
          const nv = c.value;
          this.edit(() => set(nv), false);
        });
        return c;
      };
      const check = (v: boolean, set: (v: boolean) => void) => {
        const c = el('input', 'kd-fcheck');
        c.type = 'checkbox';
        c.checked = v;
        c.disabled = !!r.readOnly;
        c.addEventListener('change', () => this.edit(() => set(c.checked), false));
        const cell = el('span', 'kd-fcell kd-fcenter');
        cell.append(c);
        return cell;
      };
      const pick = <T extends string>(v: T, all: readonly T[], set: (v: T) => void) => {
        const s = el('select', 'kd-fcell kd-fselect');
        for (const a of all) {
          const o = el('option', '', a);
          o.value = a;
          s.append(o);
        }
        s.value = v;
        s.disabled = !!r.readOnly;
        s.addEventListener('change', () => this.edit(() => set(s.value as T), false));
        return s;
      };
      row.append(
        text(r.name, 'kd-fname', !!r.mandatory || !!r.readOnly, (v) => (r.name = v)),
        text(r.value, this.opts.valueMono ? 'kd-fvalue mono' : 'kd-fvalue', !!r.readOnly, (v) => (r.value = v)),
        check(r.show, (v) => (r.show = v)),
        check(r.showName, (v) => (r.showName = v)),
        pick(r.hAlign, H_ALIGNS, (v) => (r.hAlign = v)),
        pick(r.vAlign, V_ALIGNS, (v) => (r.vAlign = v)),
        check(r.italic, (v) => (r.italic = v)),
        check(r.bold, (v) => (r.bold = v)),
      );
      if (i === this.sel) row.classList.add('selected');
      this.table.append(row);
    });
    this.syncButtons();
  }
}

/** 新欄位的名稱（KiCad 實測：Field＋目前的欄位數，例如已有 5 個欄位時是 Field5；已被用掉就往後找）。 */
export function nextFieldName(existing: readonly string[]): string {
  for (let i = existing.length; ; i++) if (!existing.includes(`Field${i}`)) return `Field${i}`;
}

// ── 圖示 ─────────────────────────────────────────────────────────────

const SVG = 'http://www.w3.org/2000/svg';

export function svgPath(d: string, size = 16): SVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', d);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  s.append(p);
  return s;
}

function chevron(): SVGElement {
  return svgPath('M6 9l6 6 6-6', 14);
}

/** 線型的預覽（Style 選單左側）：KiCad 的線型名稱 → SVG 線段。 */
export function lineStyleIcon(style: string): SVGElement | null {
  const dash: Record<string, string> = { Solid: '', Dashed: '6 3', Dotted: '1.5 3', 'Dash-Dot': '6 3 1.5 3', 'Dash-Dot-Dot': '6 3 1.5 3 1.5 3' };
  if (!(style in dash)) return null;
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 60 8');
  s.setAttribute('width', '60');
  s.setAttribute('height', '8');
  s.setAttribute('aria-hidden', 'true');
  const l = document.createElementNS(SVG, 'line');
  l.setAttribute('x1', '1');
  l.setAttribute('y1', '4');
  l.setAttribute('x2', '59');
  l.setAttribute('y2', '4');
  l.setAttribute('stroke', 'currentColor');
  l.setAttribute('stroke-width', '3');
  if (dash[style]) l.setAttribute('stroke-dasharray', dash[style]!);
  s.append(l);
  return s;
}

/** 文字格式按鈕的圖示：粗體、斜體、水平與垂直對齊、方向。 */
export const TEXT_ICONS = {
  bold: () => textIcon('B', 'bold'),
  italic: () => textIcon('I', 'italic'),
  alignLeft: () => svgPath('M4 6h16M4 10h10M4 14h16M4 18h10'),
  alignCenter: () => svgPath('M4 6h16M7 10h10M4 14h16M7 18h10'),
  alignRight: () => svgPath('M4 6h16M10 10h10M4 14h16M10 18h10'),
  valignTop: () => svgPath('M5 5h14M9 9h6M9 13h6'),
  valignCenter: () => svgPath('M9 7h6M5 12h14M9 17h6'),
  valignBottom: () => svgPath('M9 11h6M9 15h6M5 19h14'),
  horizontal: () => svgPath('M7 5v14M7 5h10M12 5v14'),
  vertical: () => svgPath('M5 7h14M19 7v10M5 12h14'),
  spinRight: () => svgPath('M3 12h4M7 8h8l4 4-4 4H7z'),
  spinLeft: () => svgPath('M21 12h-4M17 8H9l-4 4 4 4h8z'),
  spinUp: () => svgPath('M12 21v-4M8 17V9l4-4 4 4v8z'),
  spinDown: () => svgPath('M12 3v4M8 7v8l4 4 4-4V7z'),
};

function textIcon(ch: string, style: 'bold' | 'italic'): SVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('width', '16');
  s.setAttribute('height', '16');
  s.setAttribute('aria-hidden', 'true');
  const t = document.createElementNS(SVG, 'text');
  t.setAttribute('x', '8');
  t.setAttribute('y', '13');
  t.setAttribute('text-anchor', 'middle');
  t.setAttribute('font-size', '14');
  t.setAttribute('fill', 'currentColor');
  if (style === 'bold') t.setAttribute('font-weight', '700');
  else t.setAttribute('font-style', 'italic');
  t.textContent = ch;
  s.append(t);
  return s;
}
