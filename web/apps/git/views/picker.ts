// 選擇器：ref／commit 選擇（分支、標籤、最近、輸入 SHA 並驗證）與資料夾選擇。
import { fsApi } from '../../../src/api';
import { clear, h } from '../../../src/dom';
import { breadcrumbs, joinPath, parentOf } from '../../../src/lib/paths';
import { errorText } from '../../../src/lib/errors';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import { shortSha } from '../model';
import type { Resolved } from '../types';
import { btn, emptyNote } from '../widgets';

let seq = 0;

function modal(title: string, body: HTMLElement[], onCancel: () => void): { dlg: HTMLDialogElement; close: () => void } {
  const id = `pk${++seq}`;
  const form = h('form', { 'aria-labelledby': `${id}-t`, onsubmit: (ev: Event) => ev.preventDefault() }, h('h2', { id: `${id}-t` }, title), ...body);
  const dlg = h('dialog', { class: 'dlg wide picker' }, form);
  const prev = document.activeElement as HTMLElement | null;
  dlg.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    onCancel();
  });
  document.body.append(dlg);
  dlg.showModal();
  return {
    dlg,
    close: () => {
      dlg.close();
      dlg.remove();
      prev?.focus?.();
    },
  };
}

interface Item {
  value: string;
  label: string;
  group: string;
  hint?: string;
}

export interface PickRevOptions {
  title?: string;
  /** 不含 HEAD 之類的特殊項目。 */
  noHead?: boolean;
}

/** 選擇分支、標籤、最近使用的 rev，或輸入任意 SHA／rev（會呼叫 /api/git/resolve 驗證）。 */
export function pickRev(ctx: Ctx, o: PickRevOptions = {}): Promise<string | null> {
  return new Promise((resolve) => {
    const refs = ctx.refs;
    const items: Item[] = [];
    if (!o.noHead) items.push({ value: 'HEAD', label: 'HEAD', group: '目前' });
    for (const r of ctx.recentRevs()) items.push({ value: r, label: r, group: '最近' });
    for (const b of refs?.branches ?? []) items.push({ value: b.name, label: b.name, group: '分支', hint: `${shortSha(b.sha, 7)}${b.current ? '　目前' : ''}` });
    for (const b of refs?.remote_branches ?? []) items.push({ value: b.name, label: b.name, group: '遠端分支', hint: shortSha(b.sha, 7) });
    for (const t of refs?.tags ?? []) items.push({ value: t.name, label: t.name, group: '標籤', hint: t.annotated ? '附註' : '' });

    const input = h('input', { type: 'text', placeholder: '輸入名稱篩選，或貼上 commit SHA／HEAD~2 之類的 rev', 'aria-label': '篩選或輸入 rev', autocomplete: 'off', spellcheck: 'false' });
    const list = h('div', { class: 'pick-list', role: 'listbox', 'aria-label': '版本清單' });
    const err = h('div', { class: 'dlg-error', role: 'alert' });
    const status = h('div', { class: 'hint' });
    let done = false;
    let close: () => void = () => {};
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      close();
      resolve(v);
    };

    const choose = async (rev: string) => {
      err.textContent = '';
      status.textContent = '驗證中…';
      try {
        const r = await getJson<Resolved>('resolve', { repo: ctx.repo, rev });
        void r;
        finish(rev);
      } catch (e) {
        status.textContent = '';
        err.textContent = `找不到「${rev}」：${ctx.errorText(e)}`;
        input.focus();
      }
    };

    const render = () => {
      clear(list);
      const q = input.value.trim().toLowerCase();
      const shown = items.filter((i) => !q || i.label.toLowerCase().includes(q));
      let group = '';
      let n = 0;
      for (const it of shown.slice(0, 300)) {
        if (it.group !== group) {
          group = it.group;
          list.append(h('div', { class: 'pick-group' }, group));
        }
        list.append(
          h(
            'button',
            { type: 'button', role: 'option', class: 'pick-item', 'data-nav': '', onclick: () => void choose(it.value) },
            h('span', { class: 'pick-name' }, it.label),
            h('span', { class: 'muted' }, it.hint ?? ''),
          ),
        );
        n++;
      }
      const typed = input.value.trim();
      if (typed && !shown.some((i) => i.value === typed)) {
        list.append(h('div', { class: 'pick-group' }, '輸入的 rev'), h('button', { type: 'button', role: 'option', class: 'pick-item', 'data-nav': '', onclick: () => void choose(typed) }, h('span', { class: 'pick-name' }, `檢視「${typed}」`)));
      } else if (n === 0) list.append(emptyNote('沒有符合的項目'));
    };
    input.addEventListener('input', () => {
      err.textContent = '';
      render();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const first = list.querySelector<HTMLElement>('button.pick-item');
        first?.click();
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        list.querySelector<HTMLElement>('button.pick-item')?.focus();
      }
    });
    list.addEventListener('keydown', (ev) => {
      const els = [...list.querySelectorAll<HTMLElement>('button.pick-item')];
      const i = els.indexOf(document.activeElement as HTMLElement);
      if (ev.key === 'ArrowDown') (ev.preventDefault(), els[Math.min(els.length - 1, i + 1)]?.focus());
      else if (ev.key === 'ArrowUp') (ev.preventDefault(), i <= 0 ? input.focus() : els[i - 1].focus());
    });
    render();
    const m = modal(o.title ?? '檢視 commit 或標籤', [input, list, status, err, h('div', { class: 'dlg-buttons' }, btn('取消', () => finish(null)))], () => finish(null));
    close = m.close;
    input.focus();
  });
}

/** 資料夾選擇：從磁碟區開始逐層瀏覽。 */
export function pickFolder(start?: string): Promise<string | null> {
  return new Promise((resolve) => {
    let cwd = start ?? '';
    const crumbs = h('div', { class: 'crumbs', role: 'navigation', 'aria-label': '路徑' });
    const list = h('div', { class: 'pick-list', role: 'listbox', 'aria-label': '資料夾' });
    const note = h('div', { class: 'hint' });
    const err = h('div', { class: 'dlg-error', role: 'alert' });
    let done = false;
    let close: () => void = () => {};
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      close();
      resolve(v);
    };
    const openBtn = btn('開啟此資料夾', () => cwd && finish(cwd), { kind: 'primary', disabled: true });
    const go = async (path: string) => {
      err.textContent = '';
      try {
        clear(list);
        if (path === '') {
          cwd = '';
          const vols = await fsApi.volumes();
          for (const v of vols.filter((x) => !x.trash)) list.append(item(`📁 ${v.name}`, () => void go(`${v.name}:/`)));
          clear(crumbs);
          crumbs.append('磁碟區');
          note.textContent = '';
          openBtn.disabled = true;
          return;
        }
        const entries = await fsApi.list(path);
        cwd = path;
        clear(crumbs);
        crumbs.append(btn('磁碟區', () => void go(''), { cls: 'small' }));
        for (const c of breadcrumbs(path)) crumbs.append(' / ', btn(c.label, () => void go(c.path), { cls: 'small' }));
        if (path.endsWith(':/') === false) list.append(item('⬆ 上一層', () => void go(parentOf(path))));
        for (const e of entries.filter((x) => x.is_dir && x.name !== '.git').sort((a, b) => a.name.localeCompare(b.name))) {
          list.append(item(`📁 ${e.name}`, () => void go(joinPath(path, e.name))));
        }
        if (!entries.some((x) => x.is_dir)) list.append(emptyNote('沒有子資料夾'));
        const isRepo = entries.some((x) => x.name === '.git');
        note.textContent = isRepo ? '🌿 這個資料夾是 Git repo' : '這個資料夾看起來不是 Git repo（仍可開啟並初始化）';
        openBtn.disabled = false;
      } catch (e) {
        err.textContent = errorText(e);
      }
    };
    const item = (label: string, onclick: () => void) => h('button', { type: 'button', role: 'option', class: 'pick-item', 'data-nav': '', ondblclick: onclick, onclick }, h('span', { class: 'pick-name' }, label));
    list.addEventListener('keydown', (ev) => {
      const els = [...list.querySelectorAll<HTMLElement>('button.pick-item')];
      const i = els.indexOf(document.activeElement as HTMLElement);
      if (ev.key === 'ArrowDown') (ev.preventDefault(), els[Math.min(els.length - 1, i + 1)]?.focus());
      else if (ev.key === 'ArrowUp') (ev.preventDefault(), els[Math.max(0, i - 1)]?.focus());
    });
    const m = modal('選擇資料夾', [crumbs, list, note, err, h('div', { class: 'dlg-buttons' }, btn('取消', () => finish(null)), openBtn)], () => finish(null));
    close = m.close;
    void go(cwd).then(() => (list.querySelector('button') as HTMLElement | null)?.focus());
  });
}
