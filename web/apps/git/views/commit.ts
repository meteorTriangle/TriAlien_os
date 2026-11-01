// commit 詳細資料：訊息、檔案清單與差異；也用於兩個 rev 之間的比較。
import { clear, h } from '../../../src/dom';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import { KIND_TEXT, changeKind } from '../diff';
import { formatTime, shortSha, splitMessage } from '../model';
import * as ops from '../ops';
import type { CommitDetail } from '../types';
import { btn, copyText, refChips, spinner } from '../widgets';
import { DiffPane } from './diffpane';
import { pickRev } from './picker';

export class CommitPanel {
  readonly el = h('div', { class: 'commit-panel' });
  private info = h('div', { class: 'cp-info' });
  private pane: DiffPane;
  private seq = 0;

  constructor(private ctx: Ctx) {
    this.pane = new DiffPane(ctx);
    this.el.append(this.info, this.pane.el);
  }

  clear(text = '選一個 commit 查看詳細資料') {
    this.seq++;
    clear(this.info);
    this.info.append(h('div', { class: 'empty small' }, text));
    this.pane.setFiles([]);
  }

  async showCommit(sha: string, focusPath?: string) {
    const seq = ++this.seq;
    clear(this.info);
    this.info.append(spinner());
    try {
      const c = await getJson<CommitDetail>('commit', { repo: this.ctx.repo, rev: sha });
      if (seq !== this.seq) return;
      this.renderInfo(c);
      await this.pane.load({ mode: 'commit', rev: c.sha });
      if (focusPath) this.pane.focusFile(focusPath);
    } catch (e) {
      if (seq !== this.seq) return;
      clear(this.info);
      this.info.append(h('div', { class: 'empty error' }, this.ctx.errorText(e)));
      this.ctx.handleError(e, true);
    }
  }

  async showCompare(base: string, target: string) {
    const seq = ++this.seq;
    clear(this.info);
    this.info.append(
      h(
        'div',
        { class: 'cp-head' },
        h('strong', {}, `比較 ${base} → ${target}`),
        btn('✕ 結束比較', () => this.ctx.navigate({ base: undefined })),
      ),
    );
    if (seq !== this.seq) return;
    await this.pane.load({ mode: 'range', base, rev: target });
  }

  private renderInfo(c: CommitDetail) {
    const ctx = this.ctx;
    const { title, body } = splitMessage(c.message.replace(/\r\n/g, '\n').trimEnd());
    clear(this.info);
    const parents = h(
      'span',
      {},
      ...c.parents.flatMap((p, i) => [i ? '、' : '', h('a', { href: '#', class: 'sha-link', onclick: (ev: Event) => (ev.preventDefault(), ctx.navigate({ sha: p })) }, shortSha(p))]),
    );
    const actions = h(
      'div',
      { class: 'cp-actions' },
      btn('檢視此 commit（唯讀）', () => ctx.navigate({ rev: c.sha, view: 'files' }), { title: '以唯讀模式瀏覽這個 commit 的檔案' }),
      btn('與…比較', () => void this.pickBase(c.sha)),
      btn('與 HEAD 比較', () => ctx.navigate({ sha: c.sha, base: 'HEAD' })),
      btn('複製 SHA', () => void copyText(c.sha).then((ok) => ctx.toasts.show(ok ? '已複製 SHA' : '複製失敗', ok ? 'ok' : 'error'))),
    );
    if (!ctx.readonly) {
      actions.append(
        btn('建立分支…', () => void ops.createBranch(ctx, c.sha)),
        btn('建立標籤…', () => void ops.createTag(ctx, c.sha)),
        btn('Cherry-pick', () => void ops.cherryPick(ctx, [c.sha])),
        btn('Revert', () => void ops.revert(ctx, c.sha)),
        btn('重設到此…', () => void ops.reset(ctx, c.sha)),
      );
    }
    this.info.append(
      h('h3', { class: 'cp-title' }, title),
      ...(body ? [h('pre', { class: 'cp-body' }, body)] : []),
      h(
        'div',
        { class: 'cp-meta' },
        h('span', { class: 'mono' }, c.sha),
        h('span', {}, `作者：${c.author.name}${c.author.email ? ` <${c.author.email}>` : ''}　${formatTime(c.author.time)}`),
        c.committer.name !== c.author.name ? h('span', {}, `提交者：${c.committer.name}　${formatTime(c.committer.time)}`) : null,
        c.parents.length ? h('span', {}, '父：', parents) : null,
        c.refs.length ? refChips(c.refs) : null,
        h('span', { class: 'muted' }, `${c.stats.files} 個檔案　+${c.stats.additions} −${c.stats.deletions}`),
      ),
      actions,
      h(
        'ul',
        { class: 'cp-files', role: 'list', 'aria-label': '變更的檔案' },
        ...c.files.slice(0, 500).map((f) =>
          h(
            'li',
            {},
            h(
              'button',
              { type: 'button', class: 'file-row', onclick: () => this.pane.focusFile(f.path) },
              h('span', { class: `badge k-${changeKind(f.status)}` }, KIND_TEXT[changeKind(f.status)] || f.status),
              h('span', { class: 'path' }, f.old_path && f.old_path !== f.path ? `${f.old_path} → ${f.path}` : f.path),
              h('span', { class: 'stat' }, f.binary ? '二進位' : `+${f.additions} −${f.deletions}`),
            ),
          ),
        ),
        c.files.length > 500 ? h('li', { class: 'muted' }, `還有 ${c.files.length - 500} 個檔案未列出`) : null,
      ),
    );
  }

  private async pickBase(sha: string) {
    const rev = await pickRev(this.ctx, { title: `選擇要與 ${shortSha(sha)} 比較的版本` });
    if (rev) this.ctx.navigate({ sha, base: rev });
  }
}
