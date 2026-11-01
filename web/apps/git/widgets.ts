// Git App 共用的 UI 小工具。所有文字都以 textContent／text node 插入，絕不把 repo 的內容當成 HTML 解析（內容不可信）。
import { clear, h } from '../../src/dom';
import type { RefLabel } from './types';

export type Kind = 'primary' | 'danger' | '';

export function btn(label: string, onclick: (ev: MouseEvent) => void, o: { kind?: Kind; title?: string; disabled?: boolean; cls?: string } = {}): HTMLButtonElement {
  const cls = [o.kind ?? '', o.cls ?? ''].filter(Boolean).join(' ');
  return h('button', { type: 'button', class: cls || undefined, title: o.title, disabled: o.disabled, onclick }, label);
}

/** 文字過長時截斷（避免單行超長撐爆 DOM）。 */
export function clip(s: string, max = 5000): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export function copyText(text: string): Promise<boolean> {
  const fallback = () => {
    const ta = h('textarea', { 'aria-hidden': 'true', tabindex: '-1' });
    ta.value = text;
    ta.className = 'offscreen';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  };
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => fallback());
  return Promise.resolve(fallback());
}

// ---- Toast ----

export class Toasts {
  readonly el = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });

  show(message: string, kind: 'info' | 'ok' | 'error' = 'info', action?: { label: string; run: () => void }) {
    while (this.el.childElementCount >= 4) this.el.firstElementChild?.remove();
    const t = h('div', { class: `toast ${kind}` }, h('span', { class: 'toast-text' }, clip(message, 600)));
    if (action) {
      t.append(
        btn(action.label, () => {
          t.remove();
          action.run();
        }),
      );
    }
    t.append(btn('✕', () => t.remove(), { cls: 'icon', title: '關閉' }));
    this.el.append(t);
    setTimeout(() => t.remove(), kind === 'error' ? 10000 : 6000);
  }
}

// ---- 對話框 ----

export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'password' | 'textarea' | 'select' | 'checkbox' | 'number';
  value?: string | boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
  required?: boolean;
  hint?: string;
  min?: number;
  rows?: number;
  autocomplete?: string;
}

export type FormValues = Record<string, string | boolean>;

export interface FormOptions {
  title: string;
  description?: string;
  fields: Field[];
  submit?: string;
  danger?: boolean;
  /** 回傳錯誤訊息則不關閉對話框。 */
  validate?: (v: FormValues) => string | null;
  extra?: Node;
}

let dialogSeq = 0;

function openDialog(dlg: HTMLDialogElement, focus: () => void): () => void {
  const prev = document.activeElement as HTMLElement | null;
  document.body.append(dlg);
  dlg.showModal();
  focus();
  return () => {
    dlg.close();
    dlg.remove();
    prev?.focus?.();
  };
}

export function formDialog(o: FormOptions): Promise<FormValues | null> {
  return new Promise((resolve) => {
    const id = `dlg${++dialogSeq}`;
    const err = h('div', { class: 'dlg-error', role: 'alert' });
    const inputs = new Map<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>();
    const form = h('form', { 'aria-labelledby': `${id}-t` }, h('h2', { id: `${id}-t` }, o.title));
    if (o.description) form.append(h('p', {}, o.description));
    for (const f of o.fields) {
      const fid = `${id}-${f.name}`;
      let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (f.type === 'textarea') {
        input = h('textarea', { id: fid, rows: f.rows ?? 4, spellcheck: 'false', placeholder: f.placeholder });
        input.value = typeof f.value === 'string' ? f.value : '';
      } else if (f.type === 'select') {
        input = h('select', { id: fid }, ...(f.options ?? []).map((op) => h('option', { value: op.value }, op.label)));
        input.value = typeof f.value === 'string' ? f.value : (f.options?.[0]?.value ?? '');
      } else if (f.type === 'checkbox') {
        input = h('input', { id: fid, type: 'checkbox' });
        (input as HTMLInputElement).checked = f.value === true;
      } else {
        input = h('input', { id: fid, type: f.type ?? 'text', placeholder: f.placeholder, autocomplete: f.autocomplete ?? 'off', spellcheck: 'false', min: f.min });
        input.value = typeof f.value === 'string' ? f.value : '';
      }
      if (f.required) input.setAttribute('required', '');
      inputs.set(f.name, input);
      const label = h('label', { for: fid }, f.label);
      const row =
        f.type === 'checkbox'
          ? h('div', { class: 'dlg-field check' }, input, label)
          : h('div', { class: 'dlg-field' }, label, input);
      if (f.hint) row.append(h('div', { class: 'hint' }, f.hint));
      form.append(row);
    }
    if (o.extra) form.append(o.extra);
    form.append(err);
    const dlg = h('dialog', { class: 'dlg wide' }, form);
    let close: () => void = () => {};
    let done = false;
    const finish = (v: FormValues | null) => {
      if (done) return;
      done = true;
      close();
      resolve(v);
    };
    const values = (): FormValues => {
      const out: FormValues = {};
      for (const [k, el] of inputs) out[k] = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
      return out;
    };
    form.append(
      h(
        'div',
        { class: 'dlg-buttons' },
        btn('取消', () => finish(null)),
        h('button', { type: 'submit', class: o.danger ? 'danger' : 'primary' }, o.submit ?? '確定'),
      ),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const v = values();
      for (const f of o.fields) {
        if (f.required && f.type !== 'checkbox' && String(v[f.name]).trim() === '') {
          err.textContent = `請填寫「${f.label}」`;
          inputs.get(f.name)?.focus();
          return;
        }
      }
      const e = o.validate?.(v) ?? null;
      if (e) {
        err.textContent = e;
        return;
      }
      finish(v);
    });
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      finish(null);
    });
    close = openDialog(dlg, () => {
      const first = o.fields.length ? inputs.get(o.fields[0].name) : null;
      (first ?? (dlg.querySelector('button.primary, button.danger') as HTMLElement | null))?.focus();
    });
  });
}

export interface InfoItem {
  label: string;
  value: string;
  /** 密鑰：只顯示這一次。 */
  secret?: boolean;
  multiline?: boolean;
}

/** 顯示（並可複製）一次性的資訊，例如 webhook 密鑰、SSH 公鑰。 */
export function infoDialog(title: string, items: InfoItem[], note?: string, notes: string[] = []): Promise<void> {
  return new Promise((resolve) => {
    const id = `dlg${++dialogSeq}`;
    const form = h('form', { 'aria-labelledby': `${id}-t` }, h('h2', { id: `${id}-t` }, title));
    if (note) form.append(h('p', { class: 'warn-note' }, note));
    for (const it of items) {
      const field = it.multiline ? h('textarea', { readonly: true, rows: 4, spellcheck: 'false', 'aria-label': it.label }) : h('input', { type: 'text', readonly: true, 'aria-label': it.label });
      field.value = it.value;
      field.addEventListener('focus', () => field.select());
      const copy = btn('複製', () => void copyText(it.value).then((ok) => (copy.textContent = ok ? '已複製' : '複製失敗')));
      form.append(h('div', { class: 'dlg-field' }, h('label', {}, it.label + (it.secret ? '（只顯示這一次）' : '')), h('div', { class: 'copy-row' }, field, copy)));
    }
    for (const n of notes) form.append(h('p', { class: 'hint pre' }, n));
    form.append(h('div', { class: 'dlg-buttons' }, h('button', { type: 'submit', class: 'primary' }, '關閉')));
    const dlg = h('dialog', { class: 'dlg wide' }, form);
    let close: () => void = () => {};
    const finish = () => {
      close();
      resolve();
    };
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      finish();
    });
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      finish();
    });
    close = openDialog(dlg, () => (dlg.querySelector('input, textarea') as HTMLElement | null)?.focus());
  });
}

/** 需要輸入確認文字（例如 hard reset）。 */
export async function typeToConfirm(title: string, description: string, word: string): Promise<boolean> {
  const v = await formDialog({
    title,
    description,
    danger: true,
    submit: '確認執行',
    fields: [{ name: 'word', label: `請輸入 ${word} 以確認`, required: true }],
    validate: (x) => (String(x.word).trim() === word ? null : `輸入的內容不是 ${word}`),
  });
  return v !== null;
}

// ---- 鍵盤操作的清單 ----

/** 讓容器內的 [data-nav] 元素可以用上下鍵、Home、End 移動焦點（roving）。 */
export function listNav(container: HTMLElement, selector = '[data-nav]') {
  container.addEventListener('keydown', (ev) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(ev.key)) return;
    const items = [...container.querySelectorAll<HTMLElement>(selector)].filter((x) => !x.hasAttribute('disabled'));
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    let n = i;
    if (ev.key === 'ArrowDown') n = Math.min(items.length - 1, i + 1);
    else if (ev.key === 'ArrowUp') n = Math.max(0, i < 0 ? 0 : i - 1);
    else if (ev.key === 'Home') n = 0;
    else n = items.length - 1;
    ev.preventDefault();
    items[n].focus();
  });
}

export function emptyNote(text: string): HTMLElement {
  return h('div', { class: 'empty small' }, text);
}

export function spinner(text = '載入中…'): HTMLElement {
  return h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), text);
}

export function setBusy(el: HTMLElement, busy: boolean) {
  el.setAttribute('aria-busy', busy ? 'true' : 'false');
  el.classList.toggle('busy', busy);
}

export function replace(el: HTMLElement, ...nodes: (Node | null | undefined | false)[]) {
  clear(el);
  for (const n of nodes) if (n) el.append(n);
}

export function refChips(refs: readonly RefLabel[]): HTMLElement {
  return h('span', { class: 'chips' }, ...refs.map((r) => h('span', { class: `chip ref-${r.type}`, title: r.type }, r.name)));
}
