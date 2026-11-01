// 分支、標籤、遠端：建立／刪除／改名／切換、merge／rebase、遠端管理、子模組（唯讀）。
import { clear, h } from '../../../src/dom';
import { showMenu, type MenuItem } from '../../../src/ui';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import { formatTime, shortSha } from '../model';
import * as ops from '../ops';
import type { Remote } from '../types';
import { btn, emptyNote } from '../widgets';

interface Submodule {
  path: string;
  url: string;
  sha: string;
  state: string;
}

const SUB_STATE: Record<string, string> = { ok: '正常', uninitialized: '未初始化', modified: '已修改', unsafe_url: '網址不安全（已封鎖）' };

export class BranchesView {
  readonly el = h('div', { class: 'branches-view' });
  private active = false;
  private remotes: Remote[] = [];
  private subs: Submodule[] = [];
  private seq = 0;

  constructor(private ctx: Ctx) {
    ctx.onRepo(() => this.active && void this.load());
  }

  show() {
    this.active = true;
    void this.load();
  }

  hide() {
    this.active = false;
  }

  private async load() {
    const seq = ++this.seq;
    if (this.ctx.repo && !this.ctx.unsafe && !this.ctx.notRepo && !this.ctx.loading) {
      const [remotes, subs] = await Promise.all([
        ops.loadRemotes(this.ctx),
        getJson<{ submodules: Submodule[] }>('submodules', { repo: this.ctx.repo }).then(
          (r) => r.submodules ?? [],
          () => [] as Submodule[],
        ),
      ]);
      if (seq !== this.seq) return;
      this.remotes = remotes;
      this.subs = subs;
    }
    this.render();
  }

  private menu(ev: MouseEvent, items: MenuItem[]) {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    showMenu(r.left, r.bottom, items);
  }

  private render() {
    const ctx = this.ctx;
    clear(this.el);
    const refs = ctx.refs;
    if (!ctx.repo || !refs) {
      this.el.append(emptyNote(ctx.loading ? '載入中…' : '請先開啟一個 repo'));
      return;
    }
    const ro = ctx.readonly;
    const cur = ctx.status?.branch;
    this.el.append(
      h(
        'div',
        { class: 'toolbar' },
        btn('建立分支…', () => void ops.createBranch(ctx), { disabled: ro }),
        btn('建立標籤…', () => void ops.createTag(ctx), { disabled: ro }),
        btn('新增遠端…', () => void ops.addRemote(ctx), { disabled: ro }),
        h('span', { class: 'sep' }),
        btn('擷取', () => void ops.fetchRemote(ctx), { disabled: ro }),
        btn('拉取…', () => void ops.pull(ctx), { disabled: ro }),
        btn('推送…', () => void ops.push(ctx), { disabled: ro }),
        ro ? h('span', { class: 'muted' }, '檢視模式為唯讀：回到 HEAD 才能修改') : null,
      ),
    );

    const bl = h('ul', { role: 'list', class: 'rlist' });
    for (const b of refs.branches) {
      const isCur = b.current || b.name === cur;
      const more = (ev: MouseEvent) =>
        this.menu(ev, [
          { label: '合併到目前分支…', action: () => void ops.merge(ctx, b.name), disabled: ro || isCur },
          { label: '把目前分支 rebase 到此', action: () => void ops.rebase(ctx, b.name), disabled: ro || isCur },
          { label: '重新命名…', action: () => void ops.renameBranch(ctx, b.name), disabled: ro },
          { label: '刪除…', action: () => void ops.deleteBranch(ctx, b.name), disabled: ro || isCur },
          { label: '', separator: true },
          { label: '與 HEAD 比較', action: () => ctx.navigate({ view: 'graph', base: 'HEAD', sha: b.sha }) },
        ]);
      bl.append(
        h(
          'li',
          { class: `rrow${isCur ? ' cur' : ''}` },
          h('span', { class: 'rmark' }, isCur ? '●' : ''),
          h('span', { class: 'path strong' }, b.name),
          h('span', { class: 'muted' }, b.upstream ? `${b.upstream}${b.ahead ? ` ↑${b.ahead}` : ''}${b.behind ? ` ↓${b.behind}` : ''}` : ''),
          h('span', { class: 'rsub' }, `${shortSha(b.sha, 7)} ${b.subject ?? ''}`),
          h('span', { class: 'muted' }, b.time ? formatTime(b.time) : ''),
          btn('檢視', () => ctx.navigate({ rev: b.name, view: 'files' }), { cls: 'small' }),
          btn('切換', () => void ops.checkout(ctx, { ref: b.name }), { cls: 'small', disabled: ro || isCur }),
          btn('⋯', more, { cls: 'small', title: '更多' }),
        ),
      );
    }
    this.section('本機分支', refs.branches.length, bl);

    const rl = h('ul', { role: 'list', class: 'rlist' });
    for (const b of refs.remote_branches) {
      const short = b.name.includes('/') ? b.name.slice(b.name.indexOf('/') + 1) : b.name;
      rl.append(
        h(
          'li',
          { class: 'rrow' },
          h('span', { class: 'rmark' }),
          h('span', { class: 'path' }, b.name),
          h('span', { class: 'rsub' }, shortSha(b.sha, 7)),
          btn('檢視', () => ctx.navigate({ rev: b.name, view: 'files' }), { cls: 'small' }),
          btn('建立本機分支並切換', () => void ops.checkout(ctx, { create: { name: short, start: b.name } }), { cls: 'small', disabled: ro || refs.branches.some((x) => x.name === short) }),
          btn('合併…', () => void ops.merge(ctx, b.name), { cls: 'small', disabled: ro }),
        ),
      );
    }
    this.section('遠端分支', refs.remote_branches.length, rl);

    const tl = h('ul', { role: 'list', class: 'rlist' });
    for (const t of [...refs.tags].reverse()) {
      const more = (ev: MouseEvent) =>
        this.menu(ev, [
          { label: '檢出（detached HEAD）', action: () => void ops.checkout(ctx, { tag: t.name }), disabled: ro },
          { label: '在此建立分支…', action: () => void ops.createBranch(ctx, t.name), disabled: ro },
          { label: '刪除標籤…', action: () => void ops.deleteTag(ctx, t.name), disabled: ro },
        ]);
      tl.append(
        h(
          'li',
          { class: 'rrow' },
          h('span', { class: 'rmark' }, t.annotated ? '🏷' : ''),
          h('span', { class: 'path strong' }, t.name),
          h('span', { class: 'rsub' }, `${shortSha(t.target ?? t.sha, 7)} ${t.message ?? ''}`),
          h('span', { class: 'muted' }, t.time ? formatTime(t.time) : ''),
          btn('檢視', () => ctx.navigate({ rev: t.name, view: 'files' }), { cls: 'small', title: '以唯讀模式瀏覽這個標籤的內容' }),
          btn('歷史', () => ctx.navigate({ rev: t.name, view: 'graph' }), { cls: 'small' }),
          btn('⋯', more, { cls: 'small', title: '更多' }),
        ),
      );
    }
    this.section('標籤', refs.tags.length, tl);

    const ml = h('ul', { role: 'list', class: 'rlist' });
    for (const r of this.remotes) {
      ml.append(
        h(
          'li',
          { class: 'rrow' },
          h('span', { class: 'rmark' }),
          h('span', { class: 'path strong' }, r.name),
          h('span', { class: 'rsub' }, r.url),
          btn('設定網址…', () => void ops.setRemoteUrl(ctx, r), { cls: 'small', disabled: ro }),
          btn('移除…', () => void ops.removeRemote(ctx, r), { cls: 'small', disabled: ro }),
        ),
      );
    }
    this.section('遠端', this.remotes.length, ml);

    if (this.subs.length) {
      const sl = h('ul', { role: 'list', class: 'rlist' });
      for (const s of this.subs) {
        sl.append(h('li', { class: 'rrow' }, h('span', { class: 'rmark' }, '📦'), h('span', { class: 'path strong' }, s.path), h('span', { class: 'rsub' }, s.url), h('span', { class: 'muted' }, `${shortSha(s.sha, 7)}　${SUB_STATE[s.state] ?? s.state}`)));
      }
      this.section('子模組（唯讀）', this.subs.length, sl);
    }
  }

  private section(title: string, n: number, body: HTMLElement) {
    this.el.append(h('section', { class: 'bsec' }, h('h3', {}, `${title}（${n}）`), n ? body : emptyNote('沒有項目')));
  }
}
