// 工作目錄：狀態清單（已暫存／未暫存／未追蹤／衝突）、stage／unstage／discard、行級暫存、提交與 stash、.gitignore。
import { fsApi } from '../../../src/api';
import { clear, h } from '../../../src/dom';
import { confirmDialog } from '../../shared/dialog';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import { addedFileDiff } from '../diff';
import { groupStatus, shortSha, statusCharText } from '../model';
import type { CommitDetail, StatusFile } from '../types';
import { btn, emptyNote, formDialog } from '../widgets';
import { ConflictView } from './conflict';
import { DiffPane } from './diffpane';

type Group = 'staged' | 'unstaged' | 'untracked' | 'conflicted';
const MAX_PREVIEW = 512 * 1024;

interface Selected {
  path: string;
  group: Group;
}

export class ChangesView {
  readonly el: HTMLElement;
  private listBox = h('div', { class: 'changes-list', role: 'region', 'aria-label': '變更的檔案' });
  private right = h('div', { class: 'changes-right' });
  private note = h('div', { class: 'banner', hidden: true });
  private pane: DiffPane;
  private conflict: ConflictView;
  private msg = h('textarea', { class: 'commit-msg', rows: 3, placeholder: '提交訊息（Ctrl+Enter 提交）', 'aria-label': '提交訊息', spellcheck: 'false' });
  private amend = h('input', { type: 'checkbox', id: 'cm-amend' });
  private signoff = h('input', { type: 'checkbox', id: 'cm-sign' });
  private commitBtn = h('button', { type: 'button', class: 'primary' }, '提交');
  private ident = h('div', { class: 'muted small' });
  private stashBox = h('details', { class: 'stash-box' });
  private sel: Selected | null = null;
  private active = false;
  private seq = 0;

  constructor(private ctx: Ctx) {
    this.pane = new DiffPane(ctx, { onPatch: (patch, reverse) => this.stagePatch(patch, reverse) });
    this.conflict = new ConflictView(ctx);
    this.conflict.onCancel = () => this.closeConflict();
    this.conflict.onDone = () => {
      this.closeConflict();
      this.sel = null;
      this.render();
      const left = this.ctx.status?.files.filter((f) => f.conflicted).length ?? 0;
      if (left === 0 && this.ctx.status?.state) this.ctx.toasts.show('所有衝突都已解決，可以繼續操作了', 'ok');
    };
    this.right.append(this.note, this.pane.el);
    const commit = h(
      'div',
      { class: 'commit-box' },
      this.msg,
      h('div', { class: 'row' }, h('label', { class: 'inline-check', for: 'cm-amend' }, this.amend, '修改上一個 commit（amend）'), h('label', { class: 'inline-check', for: 'cm-sign' }, this.signoff, 'Signed-off-by')),
      this.ident,
      h('div', { class: 'row' }, this.commitBtn, btn('編輯 .gitignore', () => void this.editIgnore())),
    );
    this.el = h('div', { class: 'changes-view' }, h('div', { class: 'changes-left' }, this.listBox, this.stashBox, commit), this.right);
    this.commitBtn.addEventListener('click', () => void this.commit());
    this.msg.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        void this.commit();
      }
    });
    this.amend.addEventListener('change', () => void this.onAmend());
    ctx.onRepo(() => this.active && this.render());
  }

  show() {
    this.active = true;
    void this.loadIdentity();
    this.render();
  }

  hide() {
    this.active = false;
  }

  private async loadIdentity() {
    if (this.ctx.identity) return;
    try {
      this.ctx.identity = await getJson<{ name: string; email: string }>('identity');
    } catch {
      return;
    }
    this.renderIdent();
  }

  private renderIdent() {
    const id = this.ctx.identity;
    this.ident.textContent = id && (id.name || id.email) ? `作者：${id.name} <${id.email}>` : '作者身分尚未設定（會使用預設值），可到「設定」填寫';
  }

  // ---- 清單 ----

  private render() {
    const st = this.ctx.status;
    this.renderIdent();
    clear(this.listBox);
    if (!st) {
      this.listBox.append(emptyNote(this.ctx.loading ? '載入中…' : '沒有可顯示的狀態'));
      this.updateCommitState();
      return;
    }
    const g = groupStatus(st.files);
    if (st.files.length === 0) this.listBox.append(emptyNote('工作目錄是乾淨的'));
    this.group('conflicted', '衝突（需要解決）', g.conflicted, []);
    this.group('staged', '已暫存', g.staged, [btn('全部取消暫存', () => void this.unstage(g.staged.map((f) => f.path)), { cls: 'small' })]);
    this.group('unstaged', '未暫存', g.unstaged, [btn('全部暫存', () => void this.stage(g.unstaged.map((f) => f.path)), { cls: 'small' })]);
    this.group('untracked', '未追蹤', g.untracked, [btn('全部加入', () => void this.stage(g.untracked.map((f) => f.path)), { cls: 'small' })]);
    this.renderStash();
    this.updateCommitState();
    if (this.conflict.el.isConnected) return;
    // 選取的檔案若仍存在，更新差異；否則選第一個
    const all: Selected[] = [
      ...g.conflicted.map((f) => ({ path: f.path, group: 'conflicted' as Group })),
      ...g.staged.map((f) => ({ path: f.path, group: 'staged' as Group })),
      ...g.unstaged.map((f) => ({ path: f.path, group: 'unstaged' as Group })),
      ...g.untracked.map((f) => ({ path: f.path, group: 'untracked' as Group })),
    ];
    const keep = this.sel ? all.find((s) => s.path === this.sel?.path && s.group === this.sel?.group) : undefined;
    this.sel = keep ?? all[0] ?? null;
    this.markSelection();
    void this.showDiff();
  }

  private markSelection() {
    for (const li of this.listBox.querySelectorAll('li.crow')) {
      const b = li.querySelector('button.crow-main');
      const on = b?.getAttribute('data-key') === (this.sel ? `${this.sel.group}:${this.sel.path}` : '');
      li.classList.toggle('active-row', on);
      if (on) b?.setAttribute('aria-current', 'true');
      else b?.removeAttribute('aria-current');
    }
  }

  private group(kind: Group, title: string, files: StatusFile[], actions: HTMLElement[]) {
    if (!files.length) return;
    const ro = this.ctx.readonly;
    const box = h('div', { class: `cgroup g-${kind}` });
    box.append(h('div', { class: 'cg-h' }, h('strong', {}, `${title}（${files.length}）`), h('span', { class: 'grow' }), ...(ro ? [] : actions)));
    const ul = h('ul', { role: 'list' });
    for (const f of files) {
      const ch = kind === 'staged' ? f.index : kind === 'untracked' ? '?' : kind === 'conflicted' ? 'U' : f.worktree;
      const row = h(
        'li',
        { class: 'crow' },
        h(
          'button',
          { type: 'button', class: 'crow-main', 'data-nav': '', 'data-key': `${kind}:${f.path}`, onclick: () => this.pick({ path: f.path, group: kind }) },
          h('span', { class: `sc sc-${ch}`, title: statusCharText(ch) }, ch),
          h('span', { class: 'path', title: f.path }, f.orig_path ? `${f.orig_path} → ${f.path}` : f.path),
        ),
      );
      if (!ro) {
        if (kind === 'staged') row.append(btn('−', () => void this.unstage([f.path]), { cls: 'icon', title: '取消暫存' }));
        else if (kind === 'unstaged') row.append(btn('＋', () => void this.stage([f.path]), { cls: 'icon', title: '暫存' }), btn('↶', () => void this.discard([f.path]), { cls: 'icon danger-text', title: '捨棄變更' }));
        else if (kind === 'untracked') row.append(btn('＋', () => void this.stage([f.path]), { cls: 'icon', title: '加入（暫存）' }), btn('🗑', () => void this.discard([f.path], true), { cls: 'icon danger-text', title: '刪除未追蹤檔案' }));
        else row.append(btn('解決…', () => void this.openConflict(f.path), { cls: 'small' }));
      }
      ul.append(row);
    }
    box.append(ul);
    this.listBox.append(box);
  }

  private pick(s: Selected) {
    this.sel = s;
    this.markSelection();
    void this.showDiff();
  }

  private async showDiff() {
    const seq = ++this.seq;
    const s = this.sel;
    if (this.conflict.el.isConnected) return;
    this.note.hidden = true;
    if (!s) {
      this.pane.setStage(undefined);
      this.pane.setFiles([]);
      return;
    }
    this.pane.setStage(this.ctx.readonly || s.group === 'conflicted' ? undefined : s.group === 'staged' ? 'unstage' : 'stage');
    if (s.group === 'conflicted') {
      this.pane.setFiles([]);
      clear(this.note);
      this.note.hidden = false;
      this.note.append(h('span', { class: 'grow' }, `「${s.path}」有衝突，需要先解決。`), btn('開啟衝突解決器', () => void this.openConflict(s.path), { kind: 'primary' }));
      return;
    }
    if (s.group === 'untracked') {
      try {
        const bytes = new Uint8Array(await fsApi.read(`${this.ctx.repo}/${s.path}`));
        if (seq !== this.seq) return;
        if (bytes.length > MAX_PREVIEW || bytes.subarray(0, 8000).includes(0)) {
          this.pane.setFiles([{ path: s.path, status: 'added', binary: true, additions: 0, deletions: 0, hunks: [] }]);
        } else this.pane.setFiles([addedFileDiff(s.path, new TextDecoder().decode(bytes))]);
      } catch {
        if (seq === this.seq) this.pane.setFiles([]);
      }
      return;
    }
    await this.pane.load({ mode: s.group === 'staged' ? 'staged' : 'worktree', path: s.path });
  }

  // ---- 操作 ----

  private async stage(paths: string[]) {
    await this.ctx.mutate('stage', { paths });
  }

  private async unstage(paths: string[]) {
    await this.ctx.mutate('unstage', { paths });
  }

  private async discard(paths: string[], untracked = false) {
    const n = paths.length;
    const what = n === 1 ? `「${paths[0]}」` : `${n} 個檔案`;
    const msg = untracked ? `${what}是未追蹤的檔案，會被永久刪除，無法復原。` : `${what}的未暫存變更會被永久捨棄，無法復原。`;
    if (!(await confirmDialog(untracked ? '刪除未追蹤檔案' : '捨棄變更', msg, untracked ? '刪除' : '捨棄', true))) return;
    await this.ctx.mutate('discard', { paths, confirm: true }, { ok: untracked ? '已刪除未追蹤檔案' : '已捨棄變更' });
  }

  private async stagePatch(patch: string, reverse: boolean) {
    await this.ctx.mutate('stage-patch', { patch, reverse: reverse || undefined }, { ok: reverse ? '已取消暫存所選內容' : '已暫存所選內容' });
  }

  // ---- 提交 ----

  private updateCommitState() {
    const st = this.ctx.status;
    const g = st ? groupStatus(st.files) : null;
    const staged = g?.staged.length ?? 0;
    const conflicts = g?.conflicted.length ?? 0;
    const amend = this.amend.checked;
    this.commitBtn.disabled = this.ctx.readonly || (!amend && staged === 0 && !st?.state) || conflicts > 0;
    this.commitBtn.title = conflicts ? '還有未解決的衝突' : staged === 0 && !amend ? '沒有已暫存的變更' : '';
    this.commitBtn.textContent = st?.state === 'merge' ? '完成合併提交' : amend ? '修改 commit' : '提交';
  }

  private async onAmend() {
    this.updateCommitState();
    if (this.amend.checked && !this.msg.value.trim()) {
      try {
        const c = await getJson<CommitDetail>('commit', { repo: this.ctx.repo, rev: 'HEAD' });
        if (!this.msg.value.trim()) this.msg.value = c.message.trimEnd();
      } catch {
        // 沒有 commit 時忽略
      }
    }
  }

  private async commit() {
    const message = this.msg.value.trim();
    if (!message && !this.amend.checked) {
      this.ctx.toasts.show('請輸入提交訊息', 'error');
      this.msg.focus();
      return;
    }
    if (this.commitBtn.disabled) return;
    const r = await this.ctx.mutate('commit', { message, amend: this.amend.checked || undefined, sign_off: this.signoff.checked || undefined }, { ok: this.amend.checked ? '已修改 commit' : '已提交' });
    if (r !== undefined) {
      this.msg.value = '';
      this.amend.checked = false;
      this.updateCommitState();
    }
  }

  // ---- stash ----

  private renderStash() {
    const stashes = this.ctx.refs?.stashes ?? [];
    const ro = this.ctx.readonly;
    const open = this.stashBox.open;
    clear(this.stashBox);
    this.stashBox.open = open;
    this.stashBox.append(h('summary', {}, `Stash（${stashes.length}）`), btn('Stash 目前變更…', () => void this.stashPush(), { disabled: ro, cls: 'small' }));
    const ul = h('ul', { role: 'list' });
    for (const s of stashes) {
      ul.append(
        h(
          'li',
          { class: 'stash-row' },
          h('span', { class: 'path', title: s.message }, `stash@{${s.index}} ${s.message}`),
          btn('Pop', () => void this.stashDo('pop', s.index), { cls: 'small', disabled: ro, title: '套用並刪除' }),
          btn('套用', () => void this.stashDo('apply', s.index), { cls: 'small', disabled: ro }),
          btn('刪除', () => void this.stashDo('drop', s.index), { cls: 'small', disabled: ro }),
        ),
      );
    }
    this.stashBox.append(stashes.length ? ul : h('div', { class: 'muted small' }, '沒有 stash'));
  }

  private async stashPush() {
    const v = await formDialog({
      title: 'Stash 目前變更',
      fields: [
        { name: 'message', label: '說明（選填）' },
        { name: 'untracked', label: '包含未追蹤的檔案', type: 'checkbox', value: false },
      ],
      submit: 'Stash',
    });
    if (!v) return;
    await this.ctx.mutate('stash', { action: 'push', message: String(v.message).trim() || undefined, include_untracked: v.untracked === true || undefined }, { ok: '已 stash' });
  }

  private async stashDo(action: 'pop' | 'apply' | 'drop', index: number) {
    if (action === 'drop' && !(await confirmDialog('刪除 stash', `stash@{${index}} 會被永久刪除。`, '刪除', true))) return;
    await this.ctx.mutate('stash', { action, index }, { ok: action === 'drop' ? '已刪除 stash' : '已套用 stash' });
  }

  // ---- 衝突與 .gitignore ----

  private async openConflict(path: string) {
    if (!this.conflict.el.isConnected) this.right.append(this.conflict.el);
    this.pane.el.hidden = true;
    this.note.hidden = true;
    await this.conflict.open(path);
  }

  private closeConflict() {
    this.conflict.el.remove();
    this.pane.el.hidden = false;
    void this.ctx.refresh();
  }

  private async editIgnore() {
    let content = '';
    try {
      content = (await getJson<{ path: string; content: string }>('gitignore', { repo: this.ctx.repo })).content;
    } catch (e) {
      if ((e as { code?: string }).code !== 'not_found') {
        this.ctx.handleError(e);
        return;
      }
    }
    const v = await formDialog({
      title: '編輯 .gitignore',
      description: `每行一個規則；# 開頭是註解。（目前 HEAD：${shortSha(this.ctx.status?.head ?? '')}）`,
      fields: [{ name: 'content', label: '.gitignore 內容', type: 'textarea', value: content, rows: 14 }],
      submit: '儲存',
    });
    if (!v) return;
    await this.ctx.mutate('gitignore', { content: String(v.content) }, { ok: '已儲存 .gitignore' });
  }
}
