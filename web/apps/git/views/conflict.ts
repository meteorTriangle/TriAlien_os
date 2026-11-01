// 三方合併衝突解決器：ours／theirs／結果 三欄，逐一衝突選擇採用哪一邊，結果可手動編輯。
import { clear, h } from '../../../src/dom';
import { confirmDialog } from '../../shared/dialog';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import { conflictIndexes, hasConflictMarkers, merge3, renderText, unresolvedCount, type Choice, type Chunk, type Merge3 } from '../merge3';
import type { ConflictFile } from '../types';
import { btn, spinner } from '../widgets';

const CHOICES: [Choice, string][] = [
  ['ours', '採用 Ours'],
  ['theirs', '採用 Theirs'],
  ['both', '兩者（Ours 在前）'],
  ['both-rev', '兩者（Theirs 在前）'],
  ['base', '還原為共同祖先'],
];

export class ConflictView {
  readonly el = h('div', { class: 'conflict' });
  private path = '';
  private m: Merge3 | null = null;
  private choices = new Map<number, Choice>();
  private cur = -1;
  private custom = false;
  private oursPane = h('div', { class: 'cpane', tabindex: '0', role: 'region', 'aria-label': 'Ours（目前分支）' });
  private theirsPane = h('div', { class: 'cpane', tabindex: '0', role: 'region', 'aria-label': 'Theirs（要合併進來的）' });
  private result = h('textarea', { class: 'cresult', spellcheck: 'false', 'aria-label': '結果（可編輯）' });
  private status = h('span', { class: 'muted grow' });
  private nav = h('div', { class: 'toolbar cnav' });
  private syncing = false;
  onDone: (path: string) => void = () => {};
  onCancel: () => void = () => {};

  constructor(private ctx: Ctx) {
    this.result.addEventListener('input', () => {
      this.custom = true;
      this.updateStatus();
    });
    const panes = [this.oursPane, this.theirsPane, this.result];
    for (const p of panes) {
      p.addEventListener('scroll', () => {
        if (this.syncing) return;
        this.syncing = true;
        const ratio = p.scrollTop / Math.max(1, p.scrollHeight - p.clientHeight);
        for (const o of panes) if (o !== p) o.scrollTop = ratio * Math.max(0, o.scrollHeight - o.clientHeight);
        requestAnimationFrame(() => (this.syncing = false));
      });
    }
    this.el.append(
      this.nav,
      h(
        'div',
        { class: 'cgrid' },
        h('div', { class: 'ccol' }, h('div', { class: 'ctitle' }, 'Ours（目前）'), this.oursPane),
        h('div', { class: 'ccol' }, h('div', { class: 'ctitle' }, 'Theirs（對方）'), this.theirsPane),
        h('div', { class: 'ccol' }, h('div', { class: 'ctitle' }, '結果（可編輯）'), this.result),
      ),
      h('div', { class: 'toolbar' }, this.status, btn('取消', () => this.onCancel()), btn('標記為已解決並暫存', () => void this.resolve(), { kind: 'primary' })),
    );
  }

  async open(path: string) {
    this.path = path;
    clear(this.oursPane);
    clear(this.theirsPane);
    this.oursPane.append(spinner());
    this.result.value = '';
    try {
      const data = await getJson<ConflictFile>('conflict', { repo: this.ctx.repo, path });
      this.load(data);
    } catch (e) {
      clear(this.oursPane);
      this.oursPane.append(h('div', { class: 'empty error' }, this.ctx.errorText(e)));
      this.ctx.handleError(e, true);
    }
  }

  private load(d: ConflictFile) {
    this.m = merge3(d.base, d.ours, d.theirs);
    this.choices.clear();
    this.custom = false;
    const idx = conflictIndexes(this.m.chunks);
    this.cur = idx.length ? idx[0] : -1;
    this.renderAll();
    if (this.cur >= 0) this.focusChunk(this.cur);
  }

  private renderAll() {
    const m = this.m;
    if (!m) return;
    this.renderPanes(m.chunks);
    this.renderNav();
    this.result.value = renderText(m, this.choices);
    this.custom = false;
    this.updateStatus();
  }

  private renderPanes(chunks: readonly Chunk[]) {
    clear(this.oursPane);
    clear(this.theirsPane);
    chunks.forEach((c, i) => {
      const cls = c.kind === 'conflict' ? `conf${i === this.cur ? ' cur' : ''}${this.choices.has(i) ? ' done' : ''}` : c.kind === 'stable' ? 'same' : 'chg';
      const add = (pane: HTMLElement, lines: string[]) => {
        const box = h('div', { class: `cchunk ${cls}`, 'data-c': String(i) });
        if (c.kind === 'conflict') box.addEventListener('click', () => this.focusChunk(i));
        if (lines.length === 0) box.append(h('div', { class: 'cline gone' }, '（這一側沒有這段內容）'));
        for (const l of lines) box.append(h('div', { class: 'cline' }, l === '' ? ' ' : l));
        pane.append(box);
      };
      add(this.oursPane, c.ours);
      add(this.theirsPane, c.theirs);
    });
  }

  private renderNav() {
    const m = this.m;
    clear(this.nav);
    if (!m) return;
    const idx = conflictIndexes(m.chunks);
    if (!idx.length) {
      this.nav.append(h('span', { class: 'muted' }, '沒有需要手動處理的衝突區塊（內容已自動合併）。'));
      return;
    }
    const pos = idx.indexOf(this.cur);
    this.nav.append(
      btn('◀', () => this.focusChunk(idx[(pos - 1 + idx.length) % idx.length]), { title: '上一個衝突' }),
      h('span', { class: 'cpos' }, `衝突 ${pos + 1} / ${idx.length}`),
      btn('▶', () => this.focusChunk(idx[(pos + 1) % idx.length]), { title: '下一個衝突' }),
      h('span', { class: 'sep' }),
      ...CHOICES.map(([ch, label]) => btn(label, () => void this.choose(this.cur, ch), { cls: this.choices.get(this.cur) === ch ? 'active' : '' })),
      h('span', { class: 'sep' }),
      btn('全部 Ours', () => void this.chooseAll('ours')),
      btn('全部 Theirs', () => void this.chooseAll('theirs')),
    );
  }

  private focusChunk(i: number) {
    this.cur = i;
    if (!this.m) return;
    this.renderPanes(this.m.chunks);
    this.renderNav();
    for (const pane of [this.oursPane, this.theirsPane]) {
      const el = pane.querySelector<HTMLElement>(`[data-c="${i}"]`);
      if (el) pane.scrollTop = Math.max(0, el.offsetTop - pane.clientHeight / 3);
    }
  }

  private async confirmOverwrite(): Promise<boolean> {
    if (!this.custom) return true;
    return confirmDialog('覆蓋手動編輯？', '結果欄有你手動修改的內容，這個操作會重新產生結果並覆蓋它們。', '覆蓋', true);
  }

  private async choose(i: number, ch: Choice) {
    if (!this.m || i < 0 || !(await this.confirmOverwrite())) return;
    this.choices.set(i, ch);
    const next = conflictIndexes(this.m.chunks).find((x) => x > i && !this.choices.has(x));
    this.renderAll();
    this.focusChunk(next ?? i);
  }

  private async chooseAll(ch: Choice) {
    if (!this.m || !(await this.confirmOverwrite())) return;
    for (const i of conflictIndexes(this.m.chunks)) this.choices.set(i, ch);
    this.renderAll();
  }

  private updateStatus() {
    if (!this.m) return;
    const left = unresolvedCount(this.m.chunks, this.choices);
    this.status.textContent = this.custom ? '結果已手動編輯' : left ? `尚有 ${left} 個衝突未選擇（結果會含衝突標記）` : '所有衝突都已選擇';
    this.status.classList.toggle('error', left > 0 && !this.custom);
  }

  private async resolve() {
    if (!this.m) return;
    const content = this.result.value;
    if (hasConflictMarkers(content) && !(await confirmDialog('結果仍含有衝突標記', '結果中還有 <<<<<<<、=======、>>>>>>> 標記行。確定要標記為已解決嗎？', '仍要標記', true))) return;
    const r = await this.ctx.mutate('resolve', { path: this.path, content }, { ok: `已解決 ${this.path}` });
    if (r !== undefined) this.onDone(this.path);
  }
}
