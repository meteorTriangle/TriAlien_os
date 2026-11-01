// PDF 檢視器：pdf.js（Apache-2.0）。連續捲動、只繪製可見頁面、縮放／旋轉、文字選取、搜尋、大綱與縮圖。
// 純前端；檔案經 /api/fs/files/<volume>/<path>（Range 串流）讀取，PDF 內的 JavaScript 不會執行。
import './style.css';
import 'pdfjs-dist/web/pdf_viewer.css';
import { fsApi } from '../../src/api';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { formatBytes } from '../../src/lib/format';
import { baseName, fileUrl, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { confirmDialog } from '../shared/dialog';
import { PASSWORD_INCORRECT, openDocument, openErrorText, type Opened, type PDFDocument } from './engine';
import { PageView, type LinkTarget } from './page';
import {
  CSS_UNITS,
  buildPageText,
  clampZoom,
  currentPage,
  findMatches,
  keepRange,
  layoutPages,
  locateOffset,
  looksLikePdf,
  normalizeRotation,
  pageSize,
  parsePageInput,
  resolveZoom,
  safeExternalUrl,
  shortUrl,
  stepMatch,
  stepZoom,
  visibleRange,
  type Layout,
  type PageMatch,
  type Size,
  type ZoomMode,
} from './model';

const webos = new WebOS();
const app = document.getElementById('app')!;

const KEEP_MARGIN_PAGES = 2; // 可見範圍前後多保留幾頁的畫布
const PRELOAD_PX = 600; // 視窗上下多預先繪製的像素
const MAX_PARALLEL = 2;

interface PageInfo {
  view: [number, number, number, number];
  rotate: number;
}

// ---- 狀態 ----
let path = '';
let opened: Opened | null = null;
let doc: PDFDocument;
let infos: PageInfo[] = [];
let views: PageView[] = [];
let layout: Layout = layoutPages([]);
let zoomMode: ZoomMode = 'fit-width';
let zoom = 1;
let extraRotation = 0;
let curPage = 0;
let rendering = 0;
let thumbObserver: IntersectionObserver | null = null;
let searchToken = 0;
let matches: PageMatch[] = [];
let curMatch = -1;
const pageStrings = new Map<number, string[]>();

// ---- 介面元素 ----
const btn = (label: string, title: string, onclick: () => void, cls = '') =>
  h('button', { type: 'button', class: cls, title, 'aria-label': title, onclick }, label);

const sidebarBtn = btn('☰', '側欄（F4）', () => toggleSidebar());
const pageInput = h('input', { type: 'text', class: 'page-input', 'aria-label': '頁碼', inputmode: 'numeric', size: 4 });
const pageCount = h('span', { class: 'muted' }, '/ –');
const zoomSelect = h(
  'select',
  { 'aria-label': '縮放' },
  h('option', { value: 'fit-width' }, '符合寬度'),
  h('option', { value: 'fit-page' }, '符合頁面'),
  ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((z) => h('option', { value: String(z) }, `${Math.round(z * 100)}%`)),
  h('option', { value: 'custom', hidden: true }, ''),
);
const searchInput = h('input', { type: 'search', class: 'search-input', placeholder: '搜尋（Ctrl+F）', 'aria-label': '搜尋文字' });
const searchInfo = h('span', { class: 'muted search-info' });
const scroller = h('div', { class: 'scroller', tabindex: '0' });
const pagesEl = h('div', { class: 'pages' });
const sidebar = h('aside', { class: 'sidebar', hidden: true });
const thumbsEl = h('div', { class: 'thumbs' });
const outlineEl = h('div', { class: 'outline', hidden: true });
const tabThumbs = btn('縮圖', '縮圖', () => setTab('thumbs'), 'tab active');
const tabOutline = btn('大綱', '大綱（書籤）', () => setTab('outline'), 'tab');
const status = h('span', { class: 'grow' });
const overlay = h('div', { class: 'overlay', hidden: true });

function setStatus(text: string, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function showOverlay(...children: (Node | string)[]) {
  clear(overlay);
  overlay.append(h('div', { class: 'overlay-box' }, ...children));
  overlay.hidden = false;
}

function hideOverlay() {
  overlay.hidden = true;
  clear(overlay);
}

// ---- 版面 ----
function baseSize(i: number): Size {
  const inf = infos[i]!;
  return pageSize(inf.view, inf.rotate, extraRotation);
}

function relayout() {
  const scale = zoom * CSS_UNITS;
  const heights = infos.map((_, i) => Math.floor(baseSize(i).h * scale));
  layout = layoutPages(heights);
  views.forEach((v, i) => v.setSize(Math.floor(baseSize(i).w * scale), heights[i]!));
}

function containerSize(): Size {
  return { w: scroller.clientWidth, h: scroller.clientHeight };
}

function applyZoomMode(anchor = true) {
  if (!infos.length) return;
  const ref = baseSize(Math.min(curPage, infos.length - 1));
  const z = resolveZoom(zoomMode, containerSize(), ref);
  setZoom(z, anchor);
}

/** 以目前頁面的相對位置為錨點重新排版，縮放後停在同一個位置。 */
function setZoom(z: number, anchor = true) {
  z = clampZoom(z);
  const page = currentPage(layout, scroller.scrollTop, scroller.clientHeight);
  const frac = layout.heights[page] ? (scroller.scrollTop - layout.tops[page]!) / layout.heights[page]! : 0;
  zoom = z;
  relayout();
  if (anchor && layout.tops[page] !== undefined) scroller.scrollTop = layout.tops[page]! + frac * layout.heights[page]!;
  syncZoomSelect();
  updateVisible();
}

function syncZoomSelect() {
  if (typeof zoomMode === 'string') {
    zoomSelect.value = zoomMode;
    return;
  }
  const preset = [...zoomSelect.options].find((o) => o.value !== 'custom' && Math.abs(Number(o.value) - zoom) < 0.005);
  const custom = zoomSelect.querySelector('option[value=custom]') as HTMLOptionElement;
  if (preset) zoomSelect.value = preset.value;
  else {
    custom.textContent = `${Math.round(zoom * 100)}%`;
    custom.hidden = false;
    zoomSelect.value = 'custom';
  }
}

function setZoomMode(mode: ZoomMode) {
  zoomMode = mode;
  applyZoomMode();
}

function rotate(dir: 1 | -1) {
  const page = currentPage(layout, scroller.scrollTop, scroller.clientHeight);
  extraRotation = normalizeRotation(extraRotation + dir * 90);
  relayout();
  if (typeof zoomMode === 'string') applyZoomMode(false);
  scroller.scrollTop = layout.tops[page] ?? 0;
  updateVisible();
}

// ---- 繪製排程 ----
const queue: PageView[] = [];
let scrollRaf = 0;

function updateVisible() {
  if (!views.length) return;
  const top = scroller.scrollTop;
  const h = scroller.clientHeight;
  const visible = visibleRange(layout, top - PRELOAD_PX, h + PRELOAD_PX * 2);
  const keep = keepRange(visibleRange(layout, top, h), KEEP_MARGIN_PAGES, views.length);
  for (const v of views) {
    const inKeep = keep !== null && v.index >= keep[0] && v.index <= keep[1];
    if (!inKeep && (v.state !== 'empty' || v.hasCanvas)) v.release();
  }
  queue.length = 0;
  if (visible) {
    const stale = views.slice(visible[0], visible[1] + 1).filter((v) => v.state === 'empty' || v.state === 'done');
    stale.sort((a, b) => Math.abs(a.index - curPage) - Math.abs(b.index - curPage));
    queue.push(...stale);
  }
  curPage = currentPage(layout, top, h);
  updatePageUI();
  pump();
}

function pump() {
  while (rendering < MAX_PARALLEL && queue.length) {
    const v = queue.shift()!;
    if (v.state === 'rendering') continue;
    rendering++;
    void v.render().finally(() => {
      rendering--;
      pump();
    });
  }
}

function onScroll() {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    updateVisible();
  });
}

function updatePageUI() {
  if (document.activeElement !== pageInput) pageInput.value = String(curPage + 1);
  pageCount.textContent = `/ ${views.length}`;
  prevBtn.disabled = curPage <= 0;
  nextBtn.disabled = curPage >= views.length - 1;
  for (const t of thumbs) t.el.classList.toggle('current', t.index === curPage);
}

function goToPage(i: number, yPt?: number) {
  if (!views.length) return;
  i = Math.min(views.length - 1, Math.max(0, i));
  let y = layout.tops[i]!;
  if (yPt !== undefined && extraRotation === 0 && infos[i]!.rotate === 0) {
    const inf = infos[i]!;
    y += Math.max(0, (inf.view[3] - yPt) * zoom * CSS_UNITS);
  }
  scroller.scrollTop = y - (yPt === undefined ? 0 : 8);
  updateVisible();
}

// ---- 連結 ----
async function resolveDest(dest: string | unknown[]): Promise<{ page: number; y?: number } | null> {
  const arr = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const ref = arr[0];
  let page: number;
  if (typeof ref === 'number') page = ref;
  else if (ref && typeof ref === 'object') page = await doc.getPageIndex(ref as Parameters<PDFDocument['getPageIndex']>[0]);
  else return null;
  const kind = (arr[1] as { name?: string } | null)?.name;
  const y = kind === 'XYZ' && typeof arr[3] === 'number' ? (arr[3] as number) : kind === 'FitH' && typeof arr[2] === 'number' ? (arr[2] as number) : undefined;
  return { page, y };
}

async function followLink(t: LinkTarget) {
  if (t.dest) {
    const r = await resolveDest(t.dest).catch(() => null);
    if (r) goToPage(r.page, r.y);
    else setStatus('找不到連結的目的地', true);
    return;
  }
  const url = t.url ? safeExternalUrl(t.url) : null;
  if (!url) {
    setStatus('已阻擋不安全的連結', true);
    return;
  }
  if (await confirmDialog('開啟外部連結', `這個 PDF 想開啟：\n${shortUrl(url)}`, '開啟')) window.open(url, '_blank', 'noopener,noreferrer');
}

// ---- 搜尋 ----
async function pageStringsOf(i: number): Promise<string[]> {
  let s = pageStrings.get(i);
  if (s) return s;
  const page = await views[i]!.load();
  const tc = await page.getTextContent();
  s = (tc.items as { str?: string }[]).filter((it): it is { str: string } => typeof it.str === 'string').map((it) => it.str);
  pageStrings.set(i, s);
  return s;
}

async function runSearch(query: string) {
  const token = ++searchToken;
  matches = [];
  curMatch = -1;
  applyHighlights();
  if (query.trim() === '') {
    searchInfo.textContent = '';
    return;
  }
  searchInfo.textContent = '搜尋中…';
  const start = curPage;
  const order = [...views.keys()].map((_, k) => (start + k) % views.length); // 從目前頁開始，環繞
  const found: PageMatch[] = [];
  for (let n = 0; n < order.length; n++) {
    if (token !== searchToken) return;
    const i = order[n]!;
    const text = buildPageText(await pageStringsOf(i)).text;
    for (const m of findMatches(text, query)) found.push({ ...m, page: i });
    if (n % 5 === 4 || n === order.length - 1) {
      if (token !== searchToken) return;
      // 依頁碼排序，目前頁之後的第一個命中優先。
      matches = [...found].sort((a, b) => a.page - b.page || a.start - b.start);
      searchInfo.textContent = n === order.length - 1 ? '' : `搜尋中… ${n + 1}/${order.length}`;
      if (curMatch < 0 && matches.length) {
        const first = matches.findIndex((m) => m.page >= start);
        selectMatch(first < 0 ? 0 : first);
      } else updateSearchInfo();
    }
    if (n % 10 === 9) await new Promise((r) => setTimeout(r));
  }
  if (token === searchToken) {
    updateSearchInfo();
    if (!matches.length) searchInfo.textContent = '找不到';
  }
}

function updateSearchInfo() {
  if (matches.length) searchInfo.textContent = `${curMatch + 1} / ${matches.length}`;
}

function selectMatch(i: number) {
  curMatch = i;
  const m = matches[i];
  if (!m) return;
  updateSearchInfo();
  const view = views[m.page]!;
  const visible = visibleRange(layout, scroller.scrollTop, scroller.clientHeight);
  if (!visible || m.page < visible[0] || m.page > visible[1]) goToPage(m.page);
  void view.render().then(() => {
    applyHighlights();
    scrollMatchIntoView();
  });
  applyHighlights();
}

function stepSearch(dir: 1 | -1) {
  const next = stepMatch(curMatch, matches.length, dir);
  if (next >= 0) selectMatch(next);
}

/** 某頁已繪製的文字層中，這一頁所有命中的 Range（含目前命中的序號）。 */
function rangesOnPage(v: PageView, query: string): { ranges: Range[]; ordinalRanges: Map<number, Range> } {
  const out = { ranges: [] as Range[], ordinalRanges: new Map<number, Range>() };
  const layer = v.textLayer;
  if (!layer) return out;
  const pt = buildPageText(layer.textContentItemsStr);
  findMatches(pt.text, query).forEach((m, ord) => {
    const a = locateOffset(pt.starts, m.start);
    const b = locateOffset(pt.starts, m.end, true);
    const na = layer.textDivs[a.item]?.firstChild;
    const nb = layer.textDivs[b.item]?.firstChild;
    if (!na || !nb) return;
    const r = new Range();
    try {
      r.setStart(na, Math.min(a.offset, na.textContent?.length ?? 0));
      r.setEnd(nb, Math.min(b.offset, nb.textContent?.length ?? 0));
    } catch {
      return;
    }
    out.ranges.push(r);
    out.ordinalRanges.set(ord, r);
  });
  return out;
}

let currentRange: Range | null = null;

function applyHighlights() {
  const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!hl || !HighlightCtor) return;
  hl.delete('pdf-find');
  hl.delete('pdf-find-current');
  currentRange = null;
  const q = searchInput.value;
  if (q.trim() === '' || !matches.length) return;
  const all: Range[] = [];
  const cur = matches[curMatch];
  for (const v of views) {
    if (v.state !== 'done') continue;
    const { ranges, ordinalRanges } = rangesOnPage(v, q);
    all.push(...ranges);
    if (cur && cur.page === v.index) {
      const ord = matches.filter((m) => m.page === v.index).findIndex((m) => m.start === cur.start);
      currentRange = ordinalRanges.get(ord) ?? null;
    }
  }
  if (all.length) hl.set('pdf-find', new HighlightCtor(...all));
  if (currentRange) hl.set('pdf-find-current', new HighlightCtor(currentRange));
}

function scrollMatchIntoView() {
  const node = currentRange?.startContainer.parentElement;
  node?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

// ---- 側欄：縮圖與大綱 ----
const thumbs: { index: number; el: HTMLElement; canvas: HTMLCanvasElement | null }[] = [];
const THUMB_W = 120;

function buildThumbs() {
  thumbObserver?.disconnect();
  clear(thumbsEl);
  thumbs.length = 0;
  thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const t = thumbs[Number((e.target as HTMLElement).dataset.i)];
        if (!t) continue;
        if (e.isIntersecting) void drawThumb(t);
        else if (t.canvas) {
          t.canvas.remove();
          t.canvas = null;
        }
      }
    },
    { root: sidebar, rootMargin: '300px 0px' },
  );
  infos.forEach((inf, i) => {
    const s = pageSize(inf.view, inf.rotate, 0);
    const box = h('button', { type: 'button', class: 'thumb', 'data-i': String(i), title: `第 ${i + 1} 頁`, onclick: () => goToPage(i) }, h('span', { class: 'thumb-num' }, String(i + 1)));
    box.style.height = `${Math.round((THUMB_W * s.h) / s.w) + 24}px`;
    thumbsEl.append(box);
    thumbs.push({ index: i, el: box, canvas: null });
    thumbObserver!.observe(box);
  });
}

async function drawThumb(t: { index: number; el: HTMLElement; canvas: HTMLCanvasElement | null }) {
  if (t.canvas) return;
  const page = await views[t.index]!.load();
  const base = page.getViewport({ scale: 1 });
  const scale = THUMB_W / base.width;
  const vp = page.getViewport({ scale });
  const canvas = h('canvas', {});
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  t.canvas = canvas;
  try {
    await page.render({ canvas, viewport: vp, background: 'rgb(255,255,255)' }).promise;
    if (t.canvas === canvas) t.el.prepend(canvas);
  } catch {
    // 取消或失敗：留空
  }
}

type OutlineNode = { title: string; dest: string | unknown[] | null; url: string | null; unsafeUrl?: string; items: OutlineNode[]; bold?: boolean; italic?: boolean };

function outlineList(nodes: OutlineNode[], depth = 0): HTMLElement {
  const ul = h('ul', { class: 'outline-list' });
  for (const n of nodes) {
    const label = h('button', { type: 'button', class: 'outline-item', title: n.title, onclick: () => void followLink({ dest: n.dest ?? undefined, url: n.url ?? n.unsafeUrl }) }, n.title || '（無標題）');
    if (n.bold) label.classList.add('bold');
    if (n.italic) label.classList.add('italic');
    const li = h('li', {});
    if (n.items?.length) {
      const d = h('details', { open: depth < 1 }, h('summary', {}, label), outlineList(n.items, depth + 1));
      li.append(d);
    } else li.append(label);
    ul.append(li);
  }
  return ul;
}

async function buildOutline() {
  clear(outlineEl);
  const outline = (await doc.getOutline().catch(() => null)) as OutlineNode[] | null;
  if (!outline?.length) {
    outlineEl.append(h('div', { class: 'empty small' }, '這份 PDF 沒有大綱'));
    return;
  }
  outlineEl.append(outlineList(outline));
}

function setTab(tab: 'thumbs' | 'outline') {
  thumbsEl.hidden = tab !== 'thumbs';
  outlineEl.hidden = tab !== 'outline';
  tabThumbs.classList.toggle('active', tab === 'thumbs');
  tabOutline.classList.toggle('active', tab === 'outline');
}

function toggleSidebar(force?: boolean) {
  const show = force ?? !!sidebar.hidden;
  sidebar.hidden = !show;
  sidebarBtn.classList.toggle('active', show);
  // 版面寬度改變：符合寬度／頁面時重算。
  requestAnimationFrame(() => typeof zoomMode === 'string' && applyZoomMode());
}

// ---- 載入 ----
const prevBtn = btn('‹', '上一頁（←／PageUp）', () => goToPage(curPage - 1));
const nextBtn = btn('›', '下一頁（→／PageDown）', () => goToPage(curPage + 1));

function askPassword(reason: number): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'password', 'aria-label': '密碼', autocomplete: 'off' });
    const err = h('div', { class: 'error small' }, reason === PASSWORD_INCORRECT ? '密碼不正確，請再試一次' : '');
    const submit = () => {
      if (input.value === '') return;
      hideOverlay();
      showOverlay(h('div', {}, '驗證密碼…'));
      resolve(input.value);
    };
    input.addEventListener('keydown', (ev) => ev.key === 'Enter' && submit());
    showOverlay(
      h('h3', {}, '這份 PDF 受密碼保護'),
      err,
      input,
      h('div', { class: 'overlay-actions' }, btn('取消', '取消', () => (hideOverlay(), resolve(null))), btn('開啟', '開啟', submit, 'primary')),
    );
    input.focus();
  });
}

async function load() {
  const url = fileUrl(path);
  if (!url) throw new Error('無效的檔案路徑');
  setStatus('載入中…');
  // 先讀開頭確認真的是 PDF（也能分辨沒有權限或不存在）。
  const probe = await fetch(url, { headers: { Range: 'bytes=0-1023' }, credentials: 'same-origin' });
  if (!probe.ok) throw Object.assign(new Error(probe.statusText), { name: 'ResponseException', status: probe.status });
  if (!looksLikePdf(new Uint8Array(await probe.arrayBuffer()))) throw Object.assign(new Error('not a pdf'), { name: 'InvalidPDFException' });

  opened = await openDocument({ url, askPassword, onProgress: (l, t) => t > 0 && setStatus(`載入中… ${Math.round((l / t) * 100)}%`) });
  hideOverlay();
  doc = opened.doc;

  const host = {
    doc,
    zoom: () => zoom,
    rotation: () => extraRotation,
    onLink: (t: LinkTarget) => void followLink(t),
    onTextLayer: () => applyHighlights(),
  };
  // 先取第一頁決定預設尺寸，其餘頁面在背景掃描實際尺寸。
  const first = await doc.getPage(1);
  infos = Array.from({ length: doc.numPages }, () => ({ view: first.view as PageInfo['view'], rotate: first.rotate }));
  views = infos.map((_, i) => new PageView(i, host));
  clear(pagesEl);
  pagesEl.append(...views.map((v) => v.el));
  buildThumbs();
  void buildOutline();
  applyZoomMode(false);
  updateVisible();
  void scanSizes(host);
  const info = (await doc.getMetadata().catch(() => null)) as { info?: { Title?: string } } | null;
  const title = info?.info?.Title?.trim();
  void webos.setTitle(`PDF — ${title || baseName(path)}`).catch(() => undefined);
  const size = await fsApi.stat(path).then((s) => formatBytes(s.size)).catch(() => '');
  setStatus(`${baseName(path)}　${doc.numPages} 頁${size ? `　${size}` : ''}`);
  scroller.focus();
}

/** 背景讀取每一頁的實際尺寸（頁面大小可能不同）；變動時以目前頁面為錨點，避免畫面跳動。 */
async function scanSizes(host: { doc: PDFDocument }) {
  let changed = false;
  for (let i = 1; i < infos.length; i++) {
    if (host.doc !== doc) return;
    const p = await doc.getPage(i + 1);
    const inf = infos[i]!;
    const next = p.view as PageInfo['view'];
    if (inf.rotate !== p.rotate || inf.view.some((v, k) => v !== next[k])) {
      infos[i] = { view: next, rotate: p.rotate };
      changed = true;
    }
    p.cleanup();
    if (i % 20 === 0) {
      if (changed) reflowKeepingPosition();
      changed = false;
      await new Promise((r) => setTimeout(r));
    }
  }
  if (changed) reflowKeepingPosition();
}

function reflowKeepingPosition() {
  const page = currentPage(layout, scroller.scrollTop, scroller.clientHeight);
  const frac = layout.heights[page] ? (scroller.scrollTop - layout.tops[page]!) / layout.heights[page]! : 0;
  relayout();
  scroller.scrollTop = layout.tops[page]! + frac * layout.heights[page]!;
  updateVisible();
}

// ---- 下載與鍵盤 ----
function download() {
  const a = h('a', { href: fsApi.downloadUrl(path), download: baseName(path) });
  document.body.append(a);
  a.click();
  a.remove();
}

function onKey(ev: KeyboardEvent) {
  const inField = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement;
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && ev.key.toLowerCase() === 'f') {
    ev.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }
  if (mod && (ev.key === '+' || ev.key === '=')) return (ev.preventDefault(), zoomBy(1));
  if (mod && ev.key === '-') return (ev.preventDefault(), zoomBy(-1));
  if (mod && ev.key === '0') return (ev.preventDefault(), setZoomMode('fit-width'));
  if (ev.key === 'F4') return (ev.preventDefault(), toggleSidebar());
  if (ev.key === 'Escape' && document.activeElement === searchInput) {
    searchInput.value = '';
    void runSearch('');
    scroller.focus();
    return;
  }
  if (inField) return;
  switch (ev.key) {
    case 'Home':
      ev.preventDefault();
      return goToPage(0);
    case 'End':
      ev.preventDefault();
      return goToPage(views.length - 1);
    case 'ArrowRight':
      return goToPage(curPage + 1);
    case 'ArrowLeft':
      return goToPage(curPage - 1);
    case 'r':
      return rotate(ev.shiftKey ? -1 : 1);
    case 'F3':
      ev.preventDefault();
      return stepSearch(ev.shiftKey ? -1 : 1);
  }
}

function zoomBy(dir: 1 | -1) {
  zoomMode = stepZoom(zoom, dir);
  applyZoomMode();
}

// ---- 組裝 ----
function build() {
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (matches.length && ev.shiftKey) stepSearch(-1);
      else if (matches.length && searchInput.dataset.ran === searchInput.value) stepSearch(1);
      else (searchInput.dataset.ran = searchInput.value, void runSearch(searchInput.value));
    }
  });
  searchInput.addEventListener('input', () => {
    if (searchInput.value === '') void runSearch('');
  });
  pageInput.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    const n = parsePageInput(pageInput.value, views.length);
    if (n) goToPage(n - 1);
    pageInput.value = String(curPage + 1);
    scroller.focus();
  });
  pageInput.addEventListener('blur', () => (pageInput.value = String(curPage + 1)));
  zoomSelect.addEventListener('change', () => {
    const v = zoomSelect.value;
    if (v === 'fit-width' || v === 'fit-page') setZoomMode(v);
    else if (v !== 'custom') setZoomMode(Number(v));
  });
  scroller.append(pagesEl);
  scroller.addEventListener('scroll', onScroll, { passive: true });
  scroller.addEventListener(
    'wheel',
    (ev) => {
      if (!(ev.ctrlKey || ev.metaKey)) return;
      ev.preventDefault();
      zoomMode = clampZoom(zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1));
      applyZoomMode();
    },
    { passive: false },
  );
  new ResizeObserver(() => typeof zoomMode === 'string' && applyZoomMode()).observe(scroller);
  addEventListener('keydown', onKey);

  sidebar.append(h('div', { class: 'tabs' }, tabThumbs, tabOutline), thumbsEl, outlineEl);
  app.append(
    h(
      'div',
      { class: 'toolbar' },
      sidebarBtn,
      prevBtn,
      pageInput,
      pageCount,
      nextBtn,
      h('span', { class: 'sep' }),
      btn('－', '縮小（Ctrl+-）', () => zoomBy(-1)),
      zoomSelect,
      btn('＋', '放大（Ctrl++）', () => zoomBy(1)),
      btn('⟳', '旋轉（R）', () => rotate(1)),
      h('span', { class: 'grow' }),
      searchInput,
      btn('↑', '上一個符合（Shift+Enter）', () => stepSearch(-1)),
      btn('↓', '下一個符合（Enter）', () => stepSearch(1)),
      searchInfo,
      h('span', { class: 'sep' }),
      btn('⤓', '下載', download),
      btn('📁', '開啟所在的資料夾', () => void webos.launch('files', { path: parentOf(path) })),
    ),
    h('div', { class: 'body' }, sidebar, scroller, overlay),
    h('div', { class: 'statusbar' }, status),
  );
}

async function main() {
  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  path = args.path ?? '';
  build();
  if (!path) {
    scroller.append(h('div', { class: 'empty' }, '請在檔案管理員中雙擊 .pdf 檔案開啟。'));
    return;
  }
  void webos.setTitle(`PDF — ${baseName(path)}`).catch(() => undefined);
  try {
    await load();
  } catch (e) {
    const msg = e instanceof Error && e.name !== 'Error' ? openErrorText(e) : errorText(e);
    showOverlay(h('div', { class: 'error' }, msg), btn('重試', '重試', () => (hideOverlay(), void main2())));
    setStatus(msg, true);
  }
}

function main2() {
  views = [];
  infos = [];
  clear(pagesEl);
  void opened?.destroy();
  return load().catch((e) => {
    const msg = e instanceof Error && e.name !== 'Error' ? openErrorText(e) : errorText(e);
    showOverlay(h('div', { class: 'error' }, msg), btn('重試', '重試', () => (hideOverlay(), void main2())));
    setStatus(msg, true);
  });
}

addEventListener('pagehide', () => void opened?.destroy());
void main();
