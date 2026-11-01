// 差異檢視：inline／並排、字詞層級標示、折疊未變更區段、行與區塊選取（暫存）、鍵盤導覽。
import { clear, h } from '../../../src/dom';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import {
  KIND_TEXT,
  changeKind,
  diffTotals,
  fileLabel,
  foldContext,
  hiddenBefore,
  isChange,
  lineCount,
  lineKey,
  navTargets,
  pairMap,
  rangeKeys,
  sideRows,
  stepFile,
  stepHunk,
  wordDiff,
  type NavTarget,
  type Seg,
} from '../diff';
import { buildPatch, patchForHunk } from '../patch';
import type { DiffLine, DiffMode, DiffResult, FileDiff, Hunk } from '../types';
import { btn, clip, copyText, emptyNote, spinner } from '../widgets';

export interface DiffSource {
  mode: DiffMode;
  rev?: string;
  base?: string;
  path?: string;
}

export interface DiffPaneOptions {
  /** 開啟行／區塊選取與暫存（stage）或取消暫存（unstage）。 */
  stage?: 'stage' | 'unstage';
  onPatch?: (patch: string, reverse: boolean) => Promise<void>;
}

const LARGE_LINES = 3000;
const LAYOUT_KEY = 'webos.git.diff.layout';
const CONTEXTS = [3, 10, 25, 100000];

// ---- 純 DOM 的繪製函式（只用 h() 與 text node；repo 內容一律當文字） ----

/** 把文字與字詞差異的片段轉成 DOM 節點。 */
export function textNodes(text: string, segs?: Seg[]): (Node | string)[] {
  const t = clip(text);
  if (!segs) return [t];
  return segs.map((s) => (s.changed ? h('span', { class: 'w' }, s.text) : s.text));
}

export interface LineCtx {
  stageable: boolean;
  selected: ReadonlySet<string>;
  keyOf: (l: DiffLine) => string;
  words: (l: DiffLine) => Seg[] | undefined;
  onSelect: (key: string, shift: boolean) => void;
}

const sign = (l: DiffLine) => (l.t === 'add' ? '+' : l.t === 'del' ? '−' : l.t === 'meta' ? '\\' : ' ');

function selButton(l: DiffLine, c: LineCtx): HTMLElement | null {
  if (!c.stageable || !isChange(l)) return h('span', { class: 'sel' });
  const key = c.keyOf(l);
  const on = c.selected.has(key);
  return h('button', {
    type: 'button',
    class: `sel${on ? ' on' : ''}`,
    'aria-pressed': on ? 'true' : 'false',
    'aria-label': `選取${l.t === 'add' ? '新增' : '刪除'}行`,
    onclick: (ev: MouseEvent) => c.onSelect(key, ev.shiftKey),
  });
}

export function renderInlineLine(l: DiffLine, c: LineCtx): HTMLElement {
  const on = isChange(l) && c.selected.has(c.keyOf(l));
  return h(
    'div',
    { class: `dl ${l.t}${on ? ' picked' : ''}` },
    selButton(l, c),
    h('span', { class: 'ln' }, l.o === undefined ? '' : String(l.o)),
    h('span', { class: 'ln' }, l.n === undefined ? '' : String(l.n)),
    h('span', { class: 'sg' }, sign(l)),
    h('span', { class: 'tx' }, ...textNodes(l.t === 'meta' ? l.text : l.text, c.words(l))),
  );
}

function half(l: DiffLine | undefined, side: 'l' | 'r', c: LineCtx): HTMLElement {
  if (!l) return h('div', { class: `half ${side} empty` });
  const on = isChange(l) && c.selected.has(c.keyOf(l));
  return h(
    'div',
    { class: `half ${side} ${l.t}${on ? ' picked' : ''}` },
    selButton(l, c),
    h('span', { class: 'ln' }, (side === 'l' ? l.o : l.n) === undefined ? '' : String(side === 'l' ? l.o : l.n)),
    h('span', { class: 'tx' }, ...textNodes(l.text, c.words(l))),
  );
}

export function renderSideRows(lines: readonly DiffLine[], c: LineCtx): HTMLElement[] {
  return sideRows(lines).map((r) => {
    if (r.meta) return h('div', { class: 'sr meta' }, h('span', { class: 'tx' }, r.meta.text));
    return h('div', { class: 'sr' }, half(r.left, 'l', c), half(r.right, 'r', c));
  });
}

export function renderFileHeaderText(f: FileDiff): string {
  return fileLabel(f);
}

// ---- 元件 ----

export class DiffPane {
  readonly el: HTMLElement;
  private files: FileDiff[] = [];
  private truncated = false;
  private src: DiffSource | null = null;
  private layout: 'inline' | 'side';
  private ignoreWs = false;
  private context = 3;
  private sel = new Map<number, Set<string>>();
  private anchor: { file: number; hunk: number; line: number } | null = null;
  private cur: NavTarget | null = null;
  private seq = 0;
  private expanded = new Set<number>();
  private folded = new Set<string>();
  private collapsed = new Set<number>();
  private pending = false;
  private body = h('div', { class: 'diff-body', tabindex: '0', role: 'region', 'aria-label': '差異內容；n／p 下一個／上一個區塊，]／[ 下一個／上一個檔案' });
  private summary = h('span', { class: 'muted grow' });
  private notice = h('div', { class: 'banner', hidden: true });
  private layoutBtns: HTMLButtonElement[];

  constructor(
    private ctx: Ctx,
    private opts: DiffPaneOptions = {},
  ) {
    this.layout = (() => {
      try {
        return localStorage.getItem(LAYOUT_KEY) === 'side' ? 'side' : 'inline';
      } catch {
        return 'inline';
      }
    })();
    const inlineB = btn('Inline', () => this.setLayout('inline'));
    const sideB = btn('並排', () => this.setLayout('side'));
    this.layoutBtns = [inlineB, sideB];
    const ws = h('input', { type: 'checkbox', id: `ws${Math.random().toString(36).slice(2, 7)}` });
    ws.addEventListener('change', () => {
      this.ignoreWs = ws.checked;
      void this.reload();
    });
    const ctxSel = h('select', { 'aria-label': '上下文行數' }, ...CONTEXTS.map((n) => h('option', { value: String(n) }, n >= 100000 ? '完整檔案' : `${n} 行`)));
    ctxSel.addEventListener('change', () => {
      this.context = Number(ctxSel.value);
      void this.reload();
    });
    const toolbar = h(
      'div',
      { class: 'toolbar diff-toolbar' },
      inlineB,
      sideB,
      h('span', { class: 'sep' }),
      h('label', { class: 'inline-check', for: ws.id }, ws, '忽略空白'),
      h('label', { class: 'inline-check' }, '上下文', ctxSel),
      h('span', { class: 'sep' }),
      btn('▲ 區塊', () => this.stepHunk(-1), { title: '上一個區塊（p）' }),
      btn('▼ 區塊', () => this.stepHunk(1), { title: '下一個區塊（n）' }),
      btn('◀ 檔案', () => this.stepFile(-1), { title: '上一個檔案（[）' }),
      btn('檔案 ▶', () => this.stepFile(1), { title: '下一個檔案（]）' }),
      this.summary,
    );
    this.el = h('div', { class: 'diffpane' }, toolbar, this.notice, this.body);
    this.body.addEventListener('keydown', (ev) => this.onKey(ev));
    this.syncLayoutButtons();
  }

  // ---- 載入 ----

  /** 切換暫存／取消暫存模式（未指定表示唯讀）。 */
  setStage(mode: 'stage' | 'unstage' | undefined) {
    this.opts = { ...this.opts, stage: mode };
  }

  async load(src: DiffSource) {
    this.src = src;
    this.sel.clear();
    this.expanded.clear();
    this.folded.clear();
    this.collapsed.clear();
    this.cur = null;
    await this.reload();
  }

  private async reload() {
    const src = this.src;
    if (!src) return;
    const seq = ++this.seq;
    clear(this.body);
    this.body.append(spinner());
    try {
      const r = await getJson<DiffResult>('diff', {
        repo: this.ctx.repo,
        mode: src.mode,
        rev: src.rev,
        base: src.base,
        path: src.path,
        context: this.context,
        ignore_ws: this.ignoreWs,
      });
      if (seq !== this.seq) return;
      this.setFiles(r.files ?? [], !!r.truncated);
    } catch (e) {
      if (seq !== this.seq) return;
      clear(this.body);
      this.body.append(h('div', { class: 'empty error' }, this.ctx.errorText(e)));
      this.ctx.handleError(e, true);
    }
  }

  /** 直接給定差異（例如未追蹤檔案，沒有後端 diff 可用）。 */
  setFiles(files: FileDiff[], truncated = false) {
    this.files = files;
    this.truncated = truncated;
    this.seq++;
    this.render();
  }

  get fileCount(): number {
    return this.files.length;
  }

  focusFile(path: string) {
    const i = this.files.findIndex((f) => f.path === path);
    if (i < 0) return;
    this.collapsed.delete(i);
    this.cur = { file: i, hunk: this.files[i].hunks.length ? 0 : -1 };
    this.render();
    this.scrollToCurrent();
  }

  // ---- 繪製 ----

  private syncLayoutButtons() {
    this.layoutBtns[0].setAttribute('aria-pressed', String(this.layout === 'inline'));
    this.layoutBtns[1].setAttribute('aria-pressed', String(this.layout === 'side'));
  }

  private setLayout(l: 'inline' | 'side') {
    this.layout = l;
    try {
      localStorage.setItem(LAYOUT_KEY, l);
    } catch {
      // 忽略
    }
    this.syncLayoutButtons();
    this.render();
  }

  private render() {
    clear(this.body);
    const t = diffTotals(this.files);
    this.summary.textContent = this.files.length ? `${t.files} 個檔案　+${t.additions} −${t.deletions}` : '';
    this.notice.hidden = !this.truncated;
    this.notice.textContent = this.truncated ? '差異太大（超過 2 MiB），內容已截斷；請縮小範圍（選擇單一檔案）或調低上下文行數。' : '';
    if (this.files.length === 0) {
      this.body.append(emptyNote('沒有差異'));
      return;
    }
    this.files.forEach((f, fi) => this.body.append(this.renderFile(f, fi)));
    this.markCurrent();
  }

  private renderFile(f: FileDiff, fi: number): HTMLElement {
    const sec = h('section', { class: 'df', 'data-f': String(fi) });
    const kind = changeKind(f.status);
    const selected = this.sel.get(fi) ?? new Set<string>();
    const collapsed = this.collapsed.has(fi);
    const head = h(
      'header',
      { class: 'df-h' },
      h('button', { type: 'button', class: 'icon tog', 'aria-expanded': String(!collapsed), 'aria-label': collapsed ? '展開檔案' : '收合檔案', onclick: () => this.toggleFile(fi) }, collapsed ? '▸' : '▾'),
      h('span', { class: `badge k-${kind}` }, KIND_TEXT[kind] || f.status),
      h('span', { class: 'path', title: fileLabel(f) }, fileLabel(f)),
      h('span', { class: 'stat' }, f.binary ? '二進位' : `+${f.additions} −${f.deletions}`),
      btn('複製路徑', () => void copyText(f.path).then((ok) => this.ctx.toasts.show(ok ? '已複製路徑' : '複製失敗', ok ? 'ok' : 'error')), { cls: 'small' }),
    );
    if (this.opts.stage && !f.binary && f.hunks.length) {
      const rev = this.opts.stage === 'unstage';
      head.append(
        btn(selected.size ? `${rev ? '取消暫存' : '暫存'}所選 ${selected.size} 行` : '先選取行', () => void this.applySelection(fi), { kind: selected.size ? 'primary' : '', disabled: selected.size === 0, cls: 'small' }),
        btn(selected.size ? '清除選取' : '全選', () => this.toggleAll(fi), { cls: 'small' }),
      );
    }
    sec.append(head);
    if (collapsed) return sec;
    const body = h('div', { class: 'df-b' });
    sec.append(body);
    if (f.binary) {
      body.append(emptyNote('二進位檔案，無法顯示差異'));
      return sec;
    }
    if (f.hunks.length === 0) {
      body.append(emptyNote(kind === 'renamed' ? '只有改名，內容沒有變動' : '沒有內容變動（可能只有檔案權限變更）'));
      return sec;
    }
    if (lineCount(f) > LARGE_LINES && !this.expanded.has(fi)) {
      body.append(
        h('div', { class: 'empty small' }, `差異很大（${lineCount(f)} 行），預設不顯示。`),
        btn('仍要顯示', () => {
          this.expanded.add(fi);
          this.replaceFile(fi);
        }),
      );
      return sec;
    }
    f.hunks.forEach((hk, hi) => {
      const hidden = hiddenBefore(f, hi);
      if (hidden > 0) body.append(this.gapRow(hidden, hi === 0 ? '檔案開頭' : '區塊之間'));
      body.append(this.renderHunk(f, fi, hk, hi, selected));
    });
    return sec;
  }

  private gapRow(n: number, where: string): HTMLElement {
    return h('div', { class: 'gap' }, `⋯ ${where}略過 ${n} 行未變更`, this.context < 100000 ? btn('展開更多上下文', () => this.expandContext(), { cls: 'small' }) : null);
  }

  private expandContext() {
    this.context = this.context < 10 ? 10 : this.context < 25 ? 25 : 100000;
    const sel = this.el.querySelector<HTMLSelectElement>('select[aria-label="上下文行數"]');
    if (sel) sel.value = String(this.context);
    void this.reload();
  }

  private renderHunk(f: FileDiff, fi: number, hk: Hunk, hi: number, selected: ReadonlySet<string>): HTMLElement {
    const idx = new Map<DiffLine, number>();
    hk.lines.forEach((l, i) => idx.set(l, i));
    const pairs = pairMap(hk.lines);
    const cache = new Map<DiffLine, Seg[] | undefined>();
    const words = (l: DiffLine): Seg[] | undefined => {
      const other = pairs.get(l);
      if (!other) return undefined;
      const del = l.t === 'del' ? l : other;
      const add = l.t === 'add' ? l : other;
      if (!cache.has(del)) {
        const d = wordDiff(del.text, add.text);
        cache.set(del, d?.old);
        cache.set(add, d?.new);
      }
      return cache.get(l);
    };
    const lc: LineCtx = {
      stageable: !!this.opts.stage,
      selected,
      keyOf: (l) => lineKey(hi, idx.get(l) ?? 0),
      words,
      onSelect: (key, shift) => this.onSelect(fi, hi, key, shift),
    };
    const head = h('div', { class: 'hh' }, h('span', { class: 'hh-t' }, hk.header));
    const hasChange = hk.lines.some(isChange);
    if (this.opts.stage && hasChange) {
      const rev = this.opts.stage === 'unstage';
      head.append(btn(rev ? '取消暫存此區塊' : '暫存此區塊', () => void this.applyHunk(f, hi), { cls: 'small' }));
    }
    const box = h('div', { class: `hunk ${this.layout}`, 'data-f': String(fi), 'data-h': String(hi) }, head);
    const folds = foldContext(hk.lines, 3);
    const render = (indexes: number[]) => {
      const ls = indexes.map((i) => hk.lines[i]);
      return this.layout === 'inline' ? ls.map((l) => renderInlineLine(l, lc)) : renderSideRows(ls, lc);
    };
    let run: number[] = [];
    const flush = () => {
      if (run.length) box.append(...render(run));
      run = [];
    };
    for (const it of folds) {
      if (it.kind === 'line') {
        run.push(it.index);
        continue;
      }
      flush();
      const key = `${fi}:${hi}:${it.from}`;
      if (this.folded.has(key)) {
        box.append(...render(Array.from({ length: it.to - it.from }, (_, k) => it.from + k)));
      } else {
        box.append(
          h(
            'div',
            { class: 'gap' },
            `⋯ ${it.to - it.from} 行未變更`,
            btn('展開', () => {
              this.folded.add(key);
              this.replaceFile(fi);
            }, { cls: 'small' }),
          ),
        );
      }
    }
    flush();
    return box;
  }

  private replaceFile(fi: number) {
    const old = this.body.querySelector(`section.df[data-f="${fi}"]`);
    if (!old) return this.render();
    old.replaceWith(this.renderFile(this.files[fi], fi));
    this.markCurrent();
  }

  private toggleFile(fi: number) {
    if (this.collapsed.has(fi)) this.collapsed.delete(fi);
    else this.collapsed.add(fi);
    this.replaceFile(fi);
  }

  // ---- 選取與暫存 ----

  private onSelect(fi: number, hi: number, key: string, shift: boolean) {
    const set = this.sel.get(fi) ?? new Set<string>();
    const li = Number(key.split(':')[1]);
    if (shift && this.anchor && this.anchor.file === fi && this.anchor.hunk === hi) {
      for (const k of rangeKeys(this.files[fi].hunks[hi], hi, this.anchor.line, li)) set.add(k);
    } else if (set.has(key)) set.delete(key);
    else set.add(key);
    this.anchor = { file: fi, hunk: hi, line: li };
    this.sel.set(fi, set);
    this.replaceFile(fi);
  }

  private toggleAll(fi: number) {
    const set = this.sel.get(fi);
    if (set?.size) this.sel.delete(fi);
    else {
      const all = new Set<string>();
      this.files[fi].hunks.forEach((hk, hi) => hk.lines.forEach((l, li) => isChange(l) && all.add(lineKey(hi, li))));
      this.sel.set(fi, all);
    }
    this.replaceFile(fi);
  }

  private async send(patch: string | null) {
    if (!patch) {
      this.ctx.toasts.show('沒有可套用的內容', 'error');
      return;
    }
    if (this.pending || !this.opts.onPatch) return;
    this.pending = true;
    try {
      await this.opts.onPatch(patch, this.opts.stage === 'unstage');
    } finally {
      this.pending = false;
    }
  }

  private async applySelection(fi: number) {
    const f = this.files[fi];
    const set = this.sel.get(fi);
    if (!set?.size) return;
    await this.send(buildPatch(f, set, { reverse: this.opts.stage === 'unstage' }));
  }

  private async applyHunk(f: FileDiff, hi: number) {
    await this.send(patchForHunk(f, hi, this.opts.stage === 'unstage'));
  }

  // ---- 導覽 ----

  private onKey(ev: KeyboardEvent) {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const k = ev.key;
    if (k === 'n') this.stepHunk(1);
    else if (k === 'p') this.stepHunk(-1);
    else if (k === ']') this.stepFile(1);
    else if (k === '[') this.stepFile(-1);
    else if (k === 'i') this.setLayout(this.layout === 'inline' ? 'side' : 'inline');
    else return;
    ev.preventDefault();
  }

  private stepHunk(dir: 1 | -1) {
    const t = stepHunk(navTargets(this.files), this.cur, dir);
    if (!t) return;
    this.cur = t;
    this.scrollToCurrent();
  }

  private stepFile(dir: 1 | -1) {
    const i = stepFile(this.files.length, this.cur?.file ?? (dir === 1 ? -1 : 0), dir);
    if (i < 0) return;
    this.cur = { file: i, hunk: this.files[i].hunks.length ? 0 : -1 };
    this.scrollToCurrent();
  }

  private markCurrent() {
    for (const e of this.body.querySelectorAll('.cur')) e.classList.remove('cur');
    if (!this.cur) return;
    const sel = this.cur.hunk >= 0 ? `.hunk[data-f="${this.cur.file}"][data-h="${this.cur.hunk}"]` : `section.df[data-f="${this.cur.file}"]`;
    this.body.querySelector(sel)?.classList.add('cur');
  }

  private scrollToCurrent() {
    this.markCurrent();
    if (!this.cur) return;
    const sel = this.cur.hunk >= 0 ? `.hunk[data-f="${this.cur.file}"][data-h="${this.cur.hunk}"]` : `section.df[data-f="${this.cur.file}"]`;
    this.body.querySelector(sel)?.scrollIntoView({ block: 'nearest' });
  }
}
