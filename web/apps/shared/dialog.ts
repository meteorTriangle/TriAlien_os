// App 內的對話框（<dialog>），取代會阻塞且無法自訂的 prompt()／confirm()。
import { h } from '../../src/dom';

export interface Choice {
  label: string;
  value: string;
  kind?: 'primary' | 'danger';
}

interface Options {
  input?: { value: string; validate?: (v: string) => string | null; selectStem?: boolean };
}

function show(title: string, message: string, choices: Choice[], opts: Options = {}): Promise<string | null> {
  return new Promise((resolve) => {
    const err = h('div', { class: 'dlg-error', role: 'alert' });
    const input = opts.input ? h('input', { type: 'text', value: opts.input.value, spellcheck: 'false', autocomplete: 'off' }) : null;
    const buttons = h('div', { class: 'dlg-buttons' });
    const form = h('form', {}, h('h2', {}, title), message ? h('p', {}, message) : null, input, input ? err : null, buttons);
    const dlg = h('dialog', { class: 'dlg' }, form);
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    let submitValue = choices.find((c) => c.kind)?.value ?? choices[choices.length - 1]?.value ?? 'ok';
    for (const c of choices) {
      const b = h('button', { type: c.kind ? 'submit' : 'button', class: c.kind ?? '' }, c.label);
      b.addEventListener('click', (ev) => {
        if (c.kind) {
          submitValue = c.value;
          return; // 由 submit 處理（可驗證輸入）
        }
        ev.preventDefault();
        finish(c.value === '' ? null : c.value);
      });
      buttons.append(b);
    }
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (input) {
        const e = opts.input?.validate?.(input.value) ?? null;
        if (e) {
          err.textContent = e;
          input.focus();
          return;
        }
        finish(input.value);
        return;
      }
      finish(submitValue);
    });
    input?.addEventListener('input', () => (err.textContent = ''));
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      finish(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    if (input) {
      input.focus();
      const dot = input.value.lastIndexOf('.');
      input.setSelectionRange(0, opts.input?.selectStem && dot > 0 ? dot : input.value.length);
    } else {
      (buttons.querySelector('button.primary, button.danger') as HTMLButtonElement | null)?.focus();
    }
  });
}

/** 多個選項；按 Esc 或取消回傳 null。 */
export function choose(title: string, message: string, choices: Choice[]): Promise<string | null> {
  return show(title, message, choices);
}

export async function confirmDialog(title: string, message: string, okLabel = '確定', danger = false): Promise<boolean> {
  return (await show(title, message, [{ label: '取消', value: '' }, { label: okLabel, value: 'ok', kind: danger ? 'danger' : 'primary' }])) === 'ok';
}

export async function alertDialog(title: string, message: string): Promise<void> {
  await show(title, message, [{ label: '確定', value: 'ok', kind: 'primary' }]);
}

/** 輸入文字；validate 回傳錯誤訊息時不關閉。selectStem：預設只選取副檔名之前的部分（重新命名）。 */
export function promptDialog(
  title: string,
  message: string,
  value = '',
  opts: { validate?: (v: string) => string | null; selectStem?: boolean; okLabel?: string } = {},
): Promise<string | null> {
  return show(title, message, [{ label: '取消', value: '' }, { label: opts.okLabel ?? '確定', value: 'ok', kind: 'primary' }], {
    input: { value, validate: opts.validate, selectStem: opts.selectStem },
  });
}
