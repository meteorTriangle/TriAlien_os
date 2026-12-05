// 對話框與小元件（DOM）。對話框內容用 CSS class 排版（CSP 不允許 inline style）。
import { h } from '../../src/dom';

export interface DialogButton {
  label: string;
  kind?: 'primary' | 'danger';
  /** 回傳 false 時不關閉對話框。 */
  onClick?: () => boolean | void | Promise<boolean | void>;
}

/** 自訂內容的對話框；回傳關閉函式。Esc 關閉。 */
export function openModal(title: string, body: HTMLElement, buttons: DialogButton[] = [{ label: '關閉' }], opts: { wide?: boolean; onClose?: () => void } = {}): () => void {
  const bar = h('div', { class: 'dlg-buttons' });
  const dlg = h('dialog', { class: opts.wide ? 'dlg sch-wide' : 'dlg' }, h('div', { class: 'sch-dlg-body' }, h('h2', {}, title), body, bar));
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    dlg.close();
    dlg.remove();
    opts.onClose?.();
  };
  for (const b of buttons) {
    const el = h('button', { type: 'button', class: b.kind ?? '' }, b.label);
    el.addEventListener('click', () => {
      void Promise.resolve(b.onClick?.()).then((r) => {
        if (r !== false) close();
      });
    });
    bar.append(el);
  }
  dlg.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    close();
  });
  document.body.append(dlg);
  dlg.showModal();
  return close;
}

export const field = (label: string, input: HTMLElement): HTMLElement => h('label', { class: 'sch-field' }, h('span', {}, label), input);

export function select(options: [string, string][], value: string, onchange?: (v: string) => void): HTMLSelectElement {
  const s = h('select', {}, ...options.map(([v, l]) => h('option', { value: v }, l)));
  s.value = value;
  if (onchange) s.addEventListener('change', () => onchange(s.value));
  return s;
}

export function checkbox(label: string, checked: boolean, onchange?: (v: boolean) => void): { el: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { type: 'checkbox' });
  input.checked = checked;
  if (onchange) input.addEventListener('change', () => onchange(input.checked));
  return { el: h('label', { class: 'sch-check' }, input, h('span', {}, label)), input };
}

/** 簡單的資料表（欄位標題＋列）。 */
export function table(headers: string[], rows: string[][], onRow?: (i: number) => void): HTMLElement {
  const t = h('table', { class: 'sch-table' }, h('thead', {}, h('tr', {}, ...headers.map((x) => h('th', {}, x)))));
  const body = h('tbody', {});
  rows.forEach((r, i) => {
    const tr = h('tr', {}, ...r.map((c) => h('td', {}, c)));
    if (onRow) {
      tr.classList.add('click');
      tr.addEventListener('click', () => onRow(i));
    }
    body.append(tr);
  });
  t.append(body);
  return t;
}
