// commit graph：canvas 繪製的虛擬捲動清單（只畫可見的列），lane／edges 來自伺服器。
import { clear, h } from '../../../src/dom';
import { showMenu, type MenuItem } from '../../../src/ui';
import { getJson } from '../client';
import type { Ctx } from '../ctx';
import { GraphStore, colorOf, dotPosition, edgeSegments, graphParams, hitRow, visibleRange, type Geometry, type GraphQuery } from '../graph';
import { formatTime, shortSha } from '../model';
import * as ops from '../ops';
import type { GraphPage, GraphRow } from '../types';
import { btn, copyText } from '../widgets';
import { CommitPanel } from './commit';

const ROW_H = 24;
const LANE_W = 14;
const X0 = 6;
const DOT_R = 4.5;
const COL_SHA = 70;
const COL_AUTHOR = 120;
const COL_DATE = 118;
const FONT = '13px system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
const FONT_BOLD = '600 12px system-ui, -apple-system, "Segoe UI", "Noto Sans TC", sans-serif';
const FONT_MONO = '12px ui-monospace, "DejaVu Sans Mono", monospace';

const REF_COLORS: Record<string, [string, string]> = {
  head: ['#2f9e5f', '#ffffff'],
  branch: ['#3b6fd8', '#ffffff'],
  remote: ['#8a93a8', '#ffffff'],
  tag: ['#c9a100', '#1d2330'],
};

/** 繪製的效能統計（供 ?debug=1 的量測使用）。 */
export const perf = { frames: 0, totalMs: 0, maxMs: 0, lastMs: 0 };

const geom = (): Geometry => ({ rowH: ROW_H, laneW: LANE_W, x0: X0 });

export class GraphView {
  readonly el: HTMLElement;
  private store: GraphStore;
  private panel: CommitPanel;
  private scroller = h('div', { class: 'gscroll', tabindex: '0', role: 'listbox', 'aria-label': 'commit 歷史（方向鍵移動、Enter 查看）' });
  private sizer = h('div', { class: 'gsizer' });
  private canvas = h('canvas', { class: 'gcanvas', 'aria-hidden': 'true' });
  private live = h('div', { class: 'offscreen', role: 'option', id: 'gsel', 'aria-selected': 'true' });
  private count = h('span', { class: 'muted' });
  private errBox = h('div', { class: 'banner error', hidden: true });
  private searchInput = h('input', { type: 'search', placeholder: '搜尋：訊息、作者或內容異動', 'aria-label': '搜尋 commit' });
  private kindSel = h('select', { 'aria-label': '搜尋類型' }, h('option', { value: 'grep' }, '訊息'), h('option', { value: 'author' }, '作者'), h('option', { value: 'pickaxe' }, '內容異動（pickaxe）'));
  private filterSel = h('select', { 'aria-label': '顯示的分支' });
  private c2d: CanvasRenderingContext2D;
  private q: GraphQuery = { filter: 'all', text: '', kind: 'grep' };
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private selSha = '';
  private measureCache = new Map<string, number>();
  private active = false;
  private dirtyReload = true;
  private keyTimer: ReturnType<typeof setTimeout> | undefined;
  private lastDetail = '';
  private lastCompare = '';

  constructor(private ctx: Ctx) {
    this.c2d = this.canvas.getContext('2d') as CanvasRenderingContext2D;
    this.store = new GraphStore((skip, limit) => this.fetchPage(skip, limit));
    this.store.onChange = () => this.requestDraw();
    this.panel = new CommitPanel(ctx);
    this.panel.clear();

    const wrap = h('div', { class: 'gwrap' }, this.canvas, this.scroller, this.live);
    this.scroller.append(this.sizer);
    const form = h(
      'form',
      { class: 'toolbar', role: 'search', onsubmit: (ev: Event) => (ev.preventDefault(), this.applySearch()) },
      this.filterSel,
      this.searchInput,
      this.kindSel,
      h('button', { type: 'submit' }, '搜尋'),
      btn('清除', () => ((this.searchInput.value = ''), this.applySearch()), { cls: 'small' }),
      this.count,
    );
    this.filterSel.addEventListener('change', () => {
      this.q.filter = this.filterSel.value;
      this.reload();
    });
    const left = h('div', { class: 'graph-left' }, form, this.errBox, wrap);
    this.el = h('div', { class: 'graph-view' }, left, this.panel.el);

    this.scroller.addEventListener('scroll', () => this.requestDraw(), { passive: true });
    this.scroller.addEventListener('click', (ev) => this.onClick(ev));
    this.scroller.addEventListener('contextmenu', (ev) => this.onContext(ev));
    this.scroller.addEventListener('keydown', (ev) => this.onKey(ev));
    new ResizeObserver(() => this.resize()).observe(wrap);
    ctx.onState(() => this.onState());
    ctx.onRepo(() => {
      this.fillFilter();
      this.markReload();
    });
  }

  // ---- 資料 ----

  private fetchPage(skip: number, limit: number): Promise<GraphPage> {
    return getJson<GraphPage>('graph', { ...graphParams(this.ctx.repo, this.q), skip, limit });
  }

  private fillFilter() {
    const cur = this.q.filter;
    clear(this.filterSel);
    const opts: [string, string][] = [['all', '所有分支與標籤']];
    if (this.ctx.st.rev) opts.push(['rev', `從 ${this.ctx.st.rev} 往前`]);
    else opts.push(['head', '目前 HEAD']);
    for (const b of this.ctx.refs?.branches ?? []) opts.push([`branch:${b.name}`, `分支 ${b.name}`]);
    for (const [v, l] of opts) this.filterSel.append(h('option', { value: v }, l));
    this.filterSel.value = opts.some(([v]) => v === cur) ? cur : 'all';
    this.q.filter = this.filterSel.value;
  }

  private applySearch() {
    this.q.text = this.searchInput.value;
    this.q.kind = this.kindSel.value as GraphQuery['kind'];
    this.reload();
  }

  private markReload() {
    this.dirtyReload = true;
    if (this.active) this.reload();
  }

  private reload() {
    this.dirtyReload = false;
    this.q.rev = this.ctx.st.rev;
    this.errBox.hidden = true;
    this.store.reset();
    this.scroller.scrollTop = 0;
    this.sizer.style.height = `${this.store.total * ROW_H}px`;
    if (!this.ctx.repo || this.ctx.unsafe || this.ctx.notRepo || this.ctx.loading) {
      this.count.textContent = '';
      this.draw();
      return;
    }
    this.store.ensure(0, 60);
    this.draw();
    this.syncSelection(true);
  }

  // ---- 顯示 ----

  show() {
    this.active = true;
    if (this.dirtyReload) this.reload();
    else this.resize();
    this.onState();
  }

  hide() {
    this.active = false;
  }

  private onState() {
    if (!this.active) return;
    this.syncSelection(false);
  }

  /** 依網址狀態更新選取與右側詳細資料。 */
  private syncSelection(scroll: boolean) {
    const st = this.ctx.st;
    this.selSha = st.sha ?? this.ctx.revInfo?.sha ?? '';
    if (st.base) {
      const target = st.sha ?? st.rev ?? 'HEAD';
      const key = `${st.base}..${target}`;
      if (key !== this.lastCompare) {
        this.lastCompare = key;
        this.lastDetail = '';
        void this.panel.showCompare(st.base, target);
      }
    } else if (this.selSha) {
      this.lastCompare = '';
      if (this.selSha !== this.lastDetail) {
        this.lastDetail = this.selSha;
        void this.panel.showCommit(this.selSha);
      }
    } else if (this.lastDetail || this.lastCompare) {
      this.lastDetail = '';
      this.lastCompare = '';
      this.panel.clear();
    }
    if (scroll && this.selSha) this.reveal(this.selSha);
    this.requestDraw();
  }

  private resize() {
    const r = this.scroller.getBoundingClientRect();
    this.w = Math.max(1, Math.floor(r.width));
    this.h = Math.max(1, Math.floor(r.height));
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.requestDraw();
  }

  private requestDraw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  // ---- 繪製 ----

  private textW(text: string, font: string): number {
    const k = `${font}|${text}`;
    let w = this.measureCache.get(k);
    if (w === undefined) {
      if (this.measureCache.size > 5000) this.measureCache.clear();
      this.c2d.font = font;
      w = this.c2d.measureText(text).width;
      this.measureCache.set(k, w);
    }
    return w;
  }

  private fit(text: string, maxW: number, font: string): string {
    if (maxW <= 8) return '';
    if (this.textW(text, font) <= maxW) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.textW(`${text.slice(0, mid)}…`, font) <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return `${text.slice(0, lo)}…`;
  }

  draw() {
    const t0 = performance.now();
    const c = this.c2d;
    const g = geom();
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    const total = this.store.total;
    const want = `${total * ROW_H}px`;
    if (this.sizer.style.height !== want) this.sizer.style.height = want;
    this.count.textContent = this.ctx.repo ? (this.store.exact ? `${this.store.total} 個 commit` : `已載入 ${this.store.loaded}+`) : '';
    if (this.store.error && this.errBox.hidden) {
      this.errBox.hidden = false;
      this.errBox.textContent = `載入歷史失敗：${this.store.error}`;
      this.errBox.append(btn('重試', () => ((this.errBox.hidden = true), this.store.retry(), this.store.ensure(0, 60))));
    }
    const scrollTop = this.scroller.scrollTop;
    const { first, last } = visibleRange(scrollTop, this.h, ROW_H, total);
    this.store.ensure(first, last);
    const lanesW = Math.min(260, Math.max(36, (this.store.maxLane + 1) * LANE_W + 12));
    const subjX = lanesW + 6;
    const shaX = this.w - COL_SHA - 8;
    const authX = shaX - COL_AUTHOR - 8;
    const dateX = authX - COL_DATE - 8;
    const subjW = Math.max(60, dateX - subjX - 8);

    c.textBaseline = 'middle';
    for (let i = first; i < last; i++) {
      const top = i * ROW_H - scrollTop;
      const row = this.store.rowAt(i);
      if (!row) {
        c.fillStyle = '#eef1f6';
        c.fillRect(subjX, top + 8, Math.min(subjW, 120 + (i % 7) * 20), 8);
        continue;
      }
      if (row.sha === this.selSha) {
        c.fillStyle = '#d4e2ff';
        c.fillRect(0, top, this.w, ROW_H);
      } else if (i % 2) {
        c.fillStyle = '#f8f9fc';
        c.fillRect(0, top, this.w, ROW_H);
      }
      c.lineWidth = 2;
      c.lineCap = 'round';
      for (const s of edgeSegments(row, top, g)) {
        c.strokeStyle = colorOf(s.color);
        c.beginPath();
        c.moveTo(s.x1, s.y1);
        if (s.curve) c.bezierCurveTo(s.x1, (s.y1 + s.y2) / 2, s.x2, (s.y1 + s.y2) / 2, s.x2, s.y2);
        else c.lineTo(s.x2, s.y2);
        c.stroke();
      }
      const dot = dotPosition(row, top, g);
      c.fillStyle = colorOf(dot.color);
      c.beginPath();
      c.arc(dot.x, dot.y, DOT_R, 0, Math.PI * 2);
      c.fill();
      if (row.parents.length > 1) {
        c.fillStyle = '#fff';
        c.beginPath();
        c.arc(dot.x, dot.y, 1.8, 0, Math.PI * 2);
        c.fill();
      }
      const cy = top + ROW_H / 2 + 0.5;
      let x = subjX;
      for (const r of row.refs.slice(0, 6)) {
        const label = this.fit(r.name, 150, FONT_BOLD);
        const w = this.textW(label, FONT_BOLD) + 10;
        if (x + w > subjX + subjW - 30) break;
        const [bg, fg] = REF_COLORS[r.type] ?? REF_COLORS.branch;
        c.fillStyle = bg;
        c.beginPath();
        c.roundRect(x, cy - 9.5, w, 18, 4);
        c.fill();
        c.fillStyle = fg;
        c.font = FONT_BOLD;
        c.fillText(label, x + 5, cy);
        x += w + 4;
      }
      c.font = FONT;
      c.fillStyle = '#1d2330';
      c.fillText(this.fit(row.subject, subjX + subjW - x, FONT), x, cy);
      c.fillStyle = '#6b7385';
      c.fillText(this.fit(formatTime(row.time), COL_DATE, FONT), dateX, cy);
      c.fillText(this.fit(row.author.name, COL_AUTHOR, FONT), authX, cy);
      c.font = FONT_MONO;
      c.fillText(shortSha(row.sha, 8), shaX, cy);
    }
    const selIdx = this.selSha ? this.store.indexOf(this.selSha) : -1;
    const selRow = selIdx >= 0 ? this.store.rowAt(selIdx) : undefined;
    const desc = selRow ? `${shortSha(selRow.sha)} ${selRow.subject}，${selRow.author.name}，${formatTime(selRow.time)}` : '';
    if (this.live.textContent !== desc) this.live.textContent = desc;
    if (desc) this.scroller.setAttribute('aria-activedescendant', 'gsel');
    else this.scroller.removeAttribute('aria-activedescendant');

    const ms = performance.now() - t0;
    perf.frames++;
    perf.totalMs += ms;
    perf.lastMs = ms;
    if (ms > perf.maxMs) perf.maxMs = ms;
  }

  // ---- 互動 ----

  private rowFromEvent(ev: MouseEvent): { row: GraphRow; idx: number } | null {
    const r = this.scroller.getBoundingClientRect();
    const idx = hitRow(ev.clientY - r.top + this.scroller.scrollTop, ROW_H, this.store.total);
    const row = idx >= 0 ? this.store.rowAt(idx) : undefined;
    return row ? { row, idx } : null;
  }

  private onClick(ev: MouseEvent) {
    const hit = this.rowFromEvent(ev);
    if (!hit) return;
    if (ev.ctrlKey || ev.metaKey) {
      // Ctrl／⌘＋點擊：與目前選取的 commit 比較
      if (this.selSha && hit.row.sha !== this.selSha) this.ctx.navigate({ base: this.selSha, sha: hit.row.sha });
      return;
    }
    this.ctx.navigate({ sha: hit.row.sha, base: undefined });
  }

  private onContext(ev: MouseEvent) {
    const hit = this.rowFromEvent(ev);
    if (!hit) return;
    ev.preventDefault();
    const { row } = hit;
    if (row.sha !== this.selSha) this.ctx.navigate({ sha: row.sha, base: undefined });
    const ctx = this.ctx;
    const ro = ctx.readonly;
    const items: MenuItem[] = [
      { label: '檢視此 commit 的檔案（唯讀）', action: () => ctx.navigate({ rev: row.sha, view: 'files' }) },
      { label: '與 HEAD 比較', action: () => ctx.navigate({ sha: row.sha, base: 'HEAD' }) },
      { label: '複製 SHA', action: () => void copyText(row.sha) },
      { label: '', separator: true },
      { label: '在此建立分支…', action: () => void ops.createBranch(ctx, row.sha), disabled: ro },
      { label: '在此建立標籤…', action: () => void ops.createTag(ctx, row.sha), disabled: ro },
      { label: '檢出此 commit（detached）', action: () => void ops.checkout(ctx, { sha: row.sha }), disabled: ro },
      { label: 'Cherry-pick', action: () => void ops.cherryPick(ctx, [row.sha]), disabled: ro },
      { label: 'Revert', action: () => void ops.revert(ctx, row.sha), disabled: ro },
      { label: '重設目前分支到此…', action: () => void ops.reset(ctx, row.sha), disabled: ro },
    ];
    showMenu(ev.clientX, ev.clientY, items);
  }

  private ensureVisible(idx: number) {
    const top = idx * ROW_H;
    const s = this.scroller;
    if (top < s.scrollTop) s.scrollTop = top;
    else if (top + ROW_H > s.scrollTop + this.h) s.scrollTop = top + ROW_H - this.h;
  }

  private onKey(ev: KeyboardEvent) {
    const cur = this.selSha ? this.store.indexOf(this.selSha) : -1;
    const page = Math.max(1, Math.floor(this.h / ROW_H) - 1);
    const total = this.store.loaded > 0 ? this.store.total : 0;
    let next = cur;
    if (ev.key === 'ArrowDown') next = cur + 1;
    else if (ev.key === 'ArrowUp') next = cur < 0 ? 0 : cur - 1;
    else if (ev.key === 'PageDown') next = cur + page;
    else if (ev.key === 'PageUp') next = cur - page;
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = total - 1;
    else if (ev.key === 'Enter') {
      (this.panel.el.querySelector('button, [tabindex]') as HTMLElement | null)?.focus();
      return;
    } else return;
    ev.preventDefault();
    next = Math.max(0, Math.min(total - 1, next));
    this.ensureVisible(next);
    this.store.ensure(next, next + 1);
    const row = this.store.rowAt(next);
    if (!row) return;
    // 連續按鍵時延後載入右側詳細資料
    this.selSha = row.sha;
    this.requestDraw();
    clearTimeout(this.keyTimer);
    this.keyTimer = setTimeout(() => this.ctx.navigate({ sha: row.sha, base: undefined }), 120);
  }

  /** 把 sha 捲到可見範圍（已載入時）。 */
  reveal(sha: string) {
    const i = this.store.indexOf(sha);
    if (i >= 0) this.ensureVisible(i);
  }

  /** 量測用：直接捲到第 i 列。 */
  scrollToRow(i: number) {
    this.scroller.scrollTop = i * ROW_H;
  }
}
