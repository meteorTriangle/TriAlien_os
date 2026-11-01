// 全域搜尋：commit 訊息、作者、內容異動（pickaxe）、檔案內容（git grep）。
import { clear, h } from '../../../src/dom';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import { formatTime, shortSha } from '../model';
import type { SearchResult } from '../types';
import { clip, emptyNote, listNav, spinner } from '../widgets';

type Kind = 'message' | 'author' | 'pickaxe' | 'content';

export class SearchView {
  readonly el = h('div', { class: 'search-view' });
  private input = h('input', { type: 'search', placeholder: '輸入要搜尋的文字', 'aria-label': '搜尋內容', id: 'sq' });
  private kind = h('select', { 'aria-label': '搜尋類型' }, h('option', { value: 'message' }, 'commit 訊息'), h('option', { value: 'author' }, '作者'), h('option', { value: 'pickaxe' }, '內容異動（pickaxe，git log -S）'), h('option', { value: 'content' }, '檔案內容（git grep）'));
  private results = h('div', { class: 'search-results', role: 'list', 'aria-live': 'polite' });
  private seq = 0;

  constructor(private ctx: Ctx) {
    const form = h('form', { class: 'toolbar', role: 'search', onsubmit: (ev: Event) => (ev.preventDefault(), void this.run()) }, this.input, this.kind, h('button', { type: 'submit', class: 'primary' }, '搜尋'));
    listNav(this.results);
    this.el.append(form, this.results);
  }

  show() {
    this.input.focus();
  }

  hide() {}

  private async run() {
    const q = this.input.value.trim();
    const ctx = this.ctx;
    if (!q || !ctx.repo) return;
    const seq = ++this.seq;
    clear(this.results);
    this.results.append(spinner('搜尋中…'));
    try {
      const r = await getJson<{ results: SearchResult[] }>('search', { repo: ctx.repo, q, type: this.kind.value as Kind, rev: ctx.st.rev, limit: 200 });
      if (seq !== this.seq) return;
      clear(this.results);
      const list = r.results ?? [];
      if (!list.length) this.results.append(emptyNote('沒有符合的結果'));
      this.results.append(h('div', { class: 'muted small' }, `${list.length} 筆結果${list.length >= 200 ? '（只顯示前 200 筆）' : ''}`));
      for (const x of list) this.results.append(this.item(x));
    } catch (e) {
      if (seq !== this.seq) return;
      clear(this.results);
      this.results.append(h('div', { class: 'empty error' }, ctx.errorText(e)));
      ctx.handleError(e, true);
    }
  }

  private item(x: SearchResult): HTMLElement {
    const ctx = this.ctx;
    const go = () => {
      if (x.path && this.kind.value === 'content') ctx.navigate({ view: 'files', path: x.path });
      else ctx.navigate({ view: 'graph', sha: x.sha, base: undefined });
    };
    return h(
      'button',
      { type: 'button', class: 'sr-item', role: 'listitem', 'data-nav': '', onclick: go },
      h('div', { class: 'sr-line' }, h('span', { class: 'mono' }, shortSha(x.sha, 8)), h('span', { class: 'path' }, x.path ? `${x.path}${x.line ? `:${x.line}` : ''}` : x.subject), h('span', { class: 'muted' }, `${x.author}　${formatTime(x.time)}`)),
      x.text ? h('div', { class: 'sr-text' }, clip(x.text, 300)) : x.path ? h('div', { class: 'muted small' }, x.subject) : null,
    );
  }
}
