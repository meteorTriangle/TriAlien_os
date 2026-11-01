// 檔案瀏覽：檢視任意 rev（分支、標籤、commit）的目錄樹與檔案（文字／圖片／下載）、blame、檔案歷史與版本比較。
import { clear, h } from '../../../src/dom';
import { formatBytes } from '../../../src/lib/format';
import { GitError, fetchFile, fileUrl, getJson } from '../client';
import type { Ctx } from '../ctx';
import { MAX_TEXT_BYTES, fileKindOf, formatTime, parentPath, pathCrumbs, shortSha } from '../model';
import type { Blame, GraphRow, Tree, TreeEntry } from '../types';
import { btn, clip, copyText, emptyNote, spinner } from '../widgets';
import { DiffPane } from './diffpane';
import { pickRev } from './picker';

const RENDER_CHUNK = 4000;
const ICON: Record<string, string> = { tree: '📁', blob: '📄', symlink: '🔗', submodule: '📦' };

type Mode = 'content' | 'blame' | 'history' | 'compare';

export class FilesView {
  readonly el: HTMLElement;
  private crumbs = h('nav', { class: 'crumbs', 'aria-label': '路徑' });
  private listBox = h('div', { class: 'tree-list', role: 'list', 'aria-label': '目錄內容' });
  private viewer = h('div', { class: 'file-viewer' });
  private active = false;
  private loadedKey = '';
  private mode: Mode = 'content';
  private seq = 0;
  private entryCache = new Map<string, Tree>();

  constructor(private ctx: Ctx) {
    const left = h('div', { class: 'tree-pane' }, this.crumbs, this.listBox);
    this.el = h('div', { class: 'files-view' }, left, this.viewer);
    ctx.onState(() => this.active && void this.open());
    ctx.onRepo(() => {
      this.entryCache.clear();
      this.loadedKey = '';
      if (this.active) void this.open();
    });
  }

  show() {
    this.active = true;
    void this.open();
  }

  hide() {
    this.active = false;
  }

  private key() {
    return `${this.ctx.repo}|${this.ctx.browseRev}|${this.ctx.st.path ?? ''}`;
  }

  private async tree(path: string): Promise<Tree> {
    const k = `${this.ctx.repo}|${this.ctx.browseRev}|${path}`;
    const hit = this.entryCache.get(k);
    if (hit) return hit;
    const t = await getJson<Tree>('tree', { repo: this.ctx.repo, rev: this.ctx.browseRev, path: path || undefined });
    this.entryCache.set(k, t);
    return t;
  }

  private async open() {
    const key = this.key();
    if (key === this.loadedKey) return;
    const ctx = this.ctx;
    const seq = ++this.seq;
    if (!ctx.repo || ctx.unsafe || ctx.notRepo || ctx.loading) {
      clear(this.listBox);
      clear(this.viewer);
      this.loadedKey = '';
      return;
    }
    this.loadedKey = key;
    const path = ctx.st.path ?? '';
    this.mode = 'content';
    clear(this.viewer);
    try {
      let dir = path;
      let file: TreeEntry | null = null;
      if (path) {
        const parent = await this.tree(parentPath(path));
        const name = path.slice(path.lastIndexOf('/') + 1);
        const e = parent.entries.find((x) => x.name === name);
        if (!e) throw new GitError(404, 'not_found', `「${path}」在 ${ctx.browseRev} 中不存在`);
        if (e.type !== 'tree') {
          file = e;
          dir = parentPath(path);
        }
      }
      const t = await this.tree(dir);
      if (seq !== this.seq) return;
      this.renderTree(dir, t, file?.name);
      if (file) await this.showFile(path, file, seq);
      else this.viewer.append(h('div', { class: 'empty' }, `${ctx.browseRev}：從左側選一個檔案查看內容`));
    } catch (e) {
      if (seq !== this.seq) return;
      this.loadedKey = '';
      clear(this.listBox);
      clear(this.viewer);
      this.viewer.append(h('div', { class: 'empty error' }, ctx.errorText(e)));
      ctx.handleError(e, true);
    }
  }

  private renderTree(dir: string, t: Tree, activeName?: string) {
    clear(this.crumbs);
    for (const [i, c] of pathCrumbs(dir).entries()) {
      if (i) this.crumbs.append(' / ');
      this.crumbs.append(btn(i === 0 ? this.ctx.browseRev : c.label, () => this.ctx.navigate({ path: c.path || undefined }), { cls: 'small' }));
    }
    clear(this.listBox);
    if (dir) this.listBox.append(this.row('⬆', '..', '', () => this.ctx.navigate({ path: parentPath(dir) || undefined }), false));
    const sorted = [...t.entries].sort((a, b) => Number(b.type === 'tree') - Number(a.type === 'tree') || a.name.localeCompare(b.name));
    for (const e of sorted) {
      const full = dir ? `${dir}/${e.name}` : e.name;
      const meta = e.type === 'blob' && e.size !== undefined ? formatBytes(e.size) : e.type === 'submodule' ? '子模組' : '';
      const go = () => (e.type === 'submodule' ? this.ctx.toasts.show('子模組只能唯讀查看，請開啟子模組自己的資料夾', 'info') : this.ctx.navigate({ path: full }));
      this.listBox.append(this.row(ICON[e.type] ?? '📄', e.name, meta, go, e.name === activeName));
    }
    if (!sorted.length) this.listBox.append(emptyNote('這個資料夾是空的'));
    (this.listBox.querySelector('[aria-current="true"]') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
  }

  private row(icon: string, name: string, meta: string, onclick: () => void, current: boolean): HTMLElement {
    return h(
      'button',
      { type: 'button', class: `tree-row${current ? ' cur' : ''}`, role: 'listitem', 'data-nav': '', 'aria-current': current ? 'true' : undefined, onclick },
      h('span', { class: 'ti' }, icon),
      h('span', { class: 'path' }, name),
      h('span', { class: 'muted' }, meta),
    );
  }

  // ---- 檔案 ----

  private downloadLink(path: string, label = '下載'): HTMLElement {
    return h('a', { class: 'btn-link', href: fileUrl(this.ctx.repo, this.ctx.browseRev, path, true), download: path.split('/').pop() ?? 'file' }, label);
  }

  private header(path: string, entry: TreeEntry, extra?: string): HTMLElement {
    const ctx = this.ctx;
    const tab = (m: Mode, label: string) => btn(label, () => this.switchMode(m, path, entry), { cls: this.mode === m ? 'active' : '' });
    return h(
      'div',
      { class: 'toolbar fv-head' },
      h('strong', { class: 'path', title: path }, path),
      h('span', { class: 'muted' }, `${entry.size !== undefined ? formatBytes(entry.size) : ''}${extra ? `　${extra}` : ''}　${shortSha(entry.sha, 8)}`),
      h('span', { class: 'grow' }),
      tab('content', '內容'),
      tab('blame', 'Blame'),
      tab('history', '歷史'),
      btn('與其他版本比較', () => void this.compare(path, entry)),
      this.downloadLink(path),
      btn('複製路徑', () => void copyText(path).then((ok) => ctx.toasts.show(ok ? '已複製路徑' : '複製失敗', ok ? 'ok' : 'error')), { cls: 'small' }),
      btn('複製連結', () => void copyText(ctx.shareUrl()).then((ok) => ctx.toasts.show(ok ? '已複製可分享的連結' : '複製失敗', ok ? 'ok' : 'error')), { cls: 'small' }),
    );
  }

  private switchMode(m: Mode, path: string, entry: TreeEntry) {
    this.mode = m;
    void this.showFile(path, entry, ++this.seq);
  }

  private async showFile(path: string, entry: TreeEntry, seq: number, force = false) {
    const ctx = this.ctx;
    clear(this.viewer);
    this.viewer.append(this.header(path, entry));
    const body = h('div', { class: 'fv-body' });
    this.viewer.append(body);
    if (entry.type === 'symlink') {
      body.append(emptyNote('符號連結'));
      return;
    }
    const kind = fileKindOf(path);
    const rev = ctx.browseRev;
    if (this.mode === 'history') return this.showHistory(path, body, seq);
    if (this.mode === 'blame') return this.showBlame(path, body, seq);
    if (kind === 'image') {
      body.append(h('div', { class: 'img-wrap' }, h('img', { src: fileUrl(ctx.repo, rev, path), alt: path })));
      return;
    }
    if (kind === 'pdf') {
      body.append(emptyNote('PDF 檔案不在這裡預覽。'), this.downloadLink(path, '下載 PDF'));
      return;
    }
    if (!force && (entry.size ?? 0) > MAX_TEXT_BYTES) {
      body.append(emptyNote(`檔案 ${formatBytes(entry.size ?? 0)}，超過顯示上限（${formatBytes(MAX_TEXT_BYTES)}）。`), btn('仍要顯示', () => void this.showFile(path, entry, seq, true)), this.downloadLink(path));
      return;
    }
    body.append(spinner());
    try {
      const f = await fetchFile(ctx.repo, rev, path);
      if (seq !== this.seq) return;
      clear(body);
      if (f.binary) {
        body.append(emptyNote(`二進位檔案（${formatBytes(f.size)}），無法顯示。`), this.downloadLink(path));
        return;
      }
      const text = new TextDecoder().decode(f.bytes);
      body.append(this.codeView(text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')));
    } catch (e) {
      if (seq !== this.seq) return;
      clear(body);
      if (e instanceof GitError && e.code === 'too_large') body.append(emptyNote('檔案超過伺服器的大小上限，請下載後查看。'), this.downloadLink(path));
      else body.append(h('div', { class: 'empty error' }, ctx.errorText(e)));
    }
  }

  private codeView(lines: string[]): HTMLElement {
    const box = h('div', { class: 'code', role: 'region', 'aria-label': '檔案內容', tabindex: '0' });
    let shown = 0;
    const more = () => {
      const end = Math.min(lines.length, shown + RENDER_CHUNK);
      const frag = document.createDocumentFragment();
      for (let i = shown; i < end; i++) frag.append(h('div', { class: 'cl' }, h('span', { class: 'cn' }, String(i + 1)), h('span', { class: 'ct' }, clip(lines[i], 4000))));
      box.querySelector('.more')?.remove();
      box.append(frag);
      shown = end;
      if (shown < lines.length) box.append(h('div', { class: 'more' }, btn(`顯示更多（剩 ${lines.length - shown} 行）`, more)));
    };
    more();
    return box;
  }

  private async showBlame(path: string, body: HTMLElement, seq: number) {
    body.append(spinner());
    try {
      const b = await getJson<Blame>('blame', { repo: this.ctx.repo, rev: this.ctx.browseRev, path });
      if (seq !== this.seq) return;
      clear(body);
      const box = h('div', { class: 'code blame', role: 'region', 'aria-label': 'Blame', tabindex: '0' });
      let prev = '';
      for (const l of b.lines.slice(0, 20000)) {
        const first = l.sha !== prev;
        prev = l.sha;
        const info = b.commits[l.sha];
        const sha = first
          ? h('button', { type: 'button', class: 'bsha', title: `${info?.subject ?? l.subject ?? ''}\n${l.author}　${formatTime(l.time)}`, onclick: () => this.ctx.navigate({ view: 'graph', sha: l.sha, base: undefined }) }, shortSha(l.sha, 7))
          : h('span', { class: 'bsha' });
        box.append(
          h('div', { class: `cl${first ? ' bstart' : ''}` }, sha, h('span', { class: 'bauthor' }, first ? l.author : ''), h('span', { class: 'bdate muted' }, first ? formatTime(l.time).slice(0, 10) : ''), h('span', { class: 'cn' }, String(l.n)), h('span', { class: 'ct' }, clip(l.text, 4000))),
        );
      }
      body.append(box);
    } catch (e) {
      if (seq !== this.seq) return;
      clear(body);
      body.append(h('div', { class: 'empty error' }, this.ctx.errorText(e)));
    }
  }

  private async showHistory(path: string, body: HTMLElement, seq: number) {
    body.append(spinner());
    try {
      const r = await getJson<{ rows: GraphRow[] }>('filelog', { repo: this.ctx.repo, path, rev: this.ctx.st.rev, limit: 100 });
      if (seq !== this.seq) return;
      clear(body);
      const pane = new DiffPane(this.ctx);
      const list = h('ul', { class: 'hist', role: 'list', 'aria-label': `${path} 的歷史` });
      for (const row of r.rows ?? []) {
        const li = h('li', { class: 'hist-row' });
        const pickRow = () => {
          for (const x of list.querySelectorAll('li')) x.classList.remove('active-row');
          li.classList.add('active-row');
          void pane.load({ mode: 'commit', rev: row.sha, path });
        };
        li.append(
          h('button', { type: 'button', class: 'hist-main', 'data-nav': '', onclick: pickRow }, h('span', { class: 'mono' }, shortSha(row.sha, 8)), h('span', { class: 'path' }, row.subject), h('span', { class: 'muted' }, `${row.author.name}　${formatTime(row.time)}`)),
          btn('檢視此版本', () => this.ctx.navigate({ rev: row.sha, path }), { cls: 'small' }),
        );
        list.append(li);
      }
      if (!r.rows?.length) list.append(emptyNote('沒有歷史紀錄'));
      body.append(list, pane.el);
    } catch (e) {
      if (seq !== this.seq) return;
      clear(body);
      body.append(h('div', { class: 'empty error' }, this.ctx.errorText(e)));
    }
  }

  private async compare(path: string, entry: TreeEntry) {
    const base = await pickRev(this.ctx, { title: `選擇要與 ${this.ctx.browseRev} 比較的版本` });
    if (!base) return;
    this.mode = 'compare';
    ++this.seq;
    clear(this.viewer);
    this.viewer.append(this.header(path, entry, `比較 ${base} → ${this.ctx.browseRev}`));
    const pane = new DiffPane(this.ctx);
    this.viewer.append(h('div', { class: 'fv-body' }, pane.el));
    await pane.load({ mode: 'range', base, rev: this.ctx.browseRev, path });
  }
}
