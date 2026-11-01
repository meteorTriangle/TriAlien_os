// 媒體檢視器：圖片（縮放）、影片與音樂（瀏覽器原生播放，影片以 HTTP Range 串流）。
import './style.css';
import type { FileInfo } from '../../src/api';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { mediaKind, type MediaKind } from '../../src/lib/filetypes';
import { formatBytes } from '../../src/lib/format';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';

const webos = new WebOS();
const app = document.getElementById('app')!;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

let list: FileInfo[] = []; // 同資料夾中同類型的檔案
let index = -1;
let path = '';
let kind: MediaKind | null = null;
let zoom: number | 'fit' = 'fit';
let img: HTMLImageElement | null = null;
let media: HTMLMediaElement | null = null;

const btn = (label: string, title: string, onclick: () => void) => h('button', { type: 'button', title, 'aria-label': title, onclick }, label);
const bPrev = btn('‹', '上一個（←）', () => void step(-1));
const bNext = btn('›', '下一個（→）', () => void step(1));
const nameEl = h('span', { class: 'name' });
const counter = h('span', { class: 'muted' });
const bFit = btn('符合視窗', '符合視窗（0）', () => setZoom('fit'));
const bActual = btn('100%', '實際大小（1）', () => setZoom(1));
const bOut = btn('－', '縮小（-）', () => zoomBy(1 / 1.25));
const bIn = btn('＋', '放大（+）', () => zoomBy(1.25));
const zoomLabel = h('span', { class: 'muted zoom' });
const zoomTools = h('span', { class: 'tools' }, bFit, bActual, bOut, zoomLabel, bIn);
const stage = h('div', { class: 'stage', tabindex: '0' });
const status = h('span', { class: 'grow' });
const autoNext = h('input', { type: 'checkbox', checked: true });
const autoLabel = h('label', { class: 'toggle' }, autoNext, '自動播放下一首');

function build() {
  app.append(
    h(
      'div',
      { class: 'toolbar' },
      bPrev,
      bNext,
      nameEl,
      counter,
      h('span', { class: 'grow' }),
      zoomTools,
      h('span', { class: 'sep' }),
      btn('⤓', '下載', () => void download()),
      btn('📁', '開啟所在的資料夾', () => void webos.launch('files', { path: parentOf(path) })),
    ),
    stage,
    h('div', { class: 'statusbar' }, status, autoLabel),
  );
  addEventListener('keydown', onKey);
  stage.addEventListener(
    'wheel',
    (ev) => {
      if (kind !== 'image' || !(ev.ctrlKey || ev.metaKey)) return;
      ev.preventDefault();
      zoomBy(ev.deltaY < 0 ? 1.1 : 1 / 1.1);
    },
    { passive: false },
  );
  stage.addEventListener('dblclick', () => {
    if (kind === 'image') setZoom(zoom === 'fit' ? 1 : 'fit');
  });
  addEventListener('resize', applyZoom);
}

function onKey(ev: KeyboardEvent) {
  const t = ev.target as HTMLElement;
  if (t instanceof HTMLMediaElement || t instanceof HTMLInputElement) return; // 播放器自己的快捷鍵
  switch (ev.key) {
    case 'ArrowLeft':
    case 'PageUp':
      void step(-1);
      break;
    case 'ArrowRight':
    case 'PageDown':
      void step(1);
      break;
    case 'Home':
      void show(0);
      break;
    case 'End':
      void show(list.length - 1);
      break;
    case ' ':
      if (!media) return;
      if (media.paused) void media.play();
      else media.pause();
      break;
    case '0':
      setZoom('fit');
      break;
    case '1':
      setZoom(1);
      break;
    case '+':
    case '=':
      zoomBy(1.25);
      break;
    case '-':
      zoomBy(1 / 1.25);
      break;
    default:
      return;
  }
  ev.preventDefault();
}

// ---- 縮放 ----

function setZoom(z: number | 'fit') {
  zoom = z;
  applyZoom();
}

function currentScale(): number {
  if (!img || !img.naturalWidth) return 1;
  if (zoom !== 'fit') return zoom;
  return Math.min(1, stage.clientWidth / img.naturalWidth, stage.clientHeight / img.naturalHeight);
}

function zoomBy(f: number) {
  if (kind !== 'image') return;
  setZoom(Math.max(0.05, Math.min(16, currentScale() * f)));
}

function applyZoom() {
  if (!img) return;
  const s = currentScale();
  stage.classList.toggle('fit', zoom === 'fit');
  if (zoom === 'fit') {
    img.style.width = '';
    img.style.height = '';
  } else {
    img.style.width = `${Math.round(img.naturalWidth * s)}px`;
    img.style.height = `${Math.round(img.naturalHeight * s)}px`;
  }
  zoomLabel.textContent = img.naturalWidth ? `${Math.round(s * 100)}%` : '';
}

// ---- 顯示 ----

function showError(msg: string) {
  clear(stage);
  stage.append(
    h(
      'div',
      { class: 'msg' },
      h('div', {}, msg),
      path ? h('button', { type: 'button', onclick: () => void download() }, '下載檔案') : null,
    ),
  );
}

async function show(i: number) {
  if (i < 0 || i >= list.length) return;
  index = i;
  await render(list[i].path, list[i]);
}

async function step(d: number) {
  if (list.length > 1) await show((index + d + list.length) % list.length);
}

async function render(p: string, fi?: FileInfo) {
  path = p;
  kind = mediaKind(p);
  media?.pause();
  media = null;
  img = null;
  clear(stage);
  stage.classList.remove('fit');
  nameEl.textContent = baseName(p);
  nameEl.title = p;
  counter.textContent = list.length > 1 && index >= 0 ? `${index + 1} / ${list.length}` : '';
  bPrev.disabled = bNext.disabled = list.length < 2;
  zoomTools.hidden = kind !== 'image';
  autoLabel.hidden = kind !== 'audio';
  status.textContent = fi ? formatBytes(fi.size) : '';
  void webos.setTitle(`${baseName(p)} — 媒體檢視器`).catch(() => undefined);
  if (!kind) {
    showError('這個檔案類型無法預覽。');
    return;
  }
  let url: string;
  try {
    url = await webos.fs.downloadUrl(p, true);
  } catch (e) {
    showError(errorText(e));
    return;
  }
  if (p !== path) return; // 已切換到其他檔案
  const fail = () => showError(kind === 'image' ? '無法顯示這張圖片（格式不支援或檔案已損毀）。' : '瀏覽器無法播放這個檔案（格式或編碼不支援）。');
  if (kind === 'image') {
    const el = h('img', { alt: baseName(p), draggable: 'false' });
    img = el;
    el.addEventListener('load', () => {
      if (img !== el) return;
      status.textContent = `${el.naturalWidth} × ${el.naturalHeight}` + (fi ? `　${formatBytes(fi.size)}` : '');
      applyZoom();
    });
    el.addEventListener('error', fail);
    el.src = url;
    stage.append(el);
    zoom = 'fit';
    applyZoom();
  } else {
    const el = kind === 'video' ? h('video', { controls: true, autoplay: true, preload: 'metadata' }) : h('audio', { controls: true, autoplay: true, preload: 'metadata' });
    media = el;
    el.addEventListener('error', () => {
      if (media === el) fail();
    });
    el.addEventListener('ended', () => {
      if (media === el && kind === 'audio' && autoNext.checked && index >= 0 && index < list.length - 1) void show(index + 1);
    });
    el.src = url;
    if (kind === 'audio') stage.append(h('div', { class: 'audio' }, h('div', { class: 'cover', 'aria-hidden': 'true' }, '🎵'), h('div', { class: 'title' }, baseName(p)), el));
    else stage.append(el);
    el.focus();
  }
}

async function download() {
  if (!path) return;
  const a = h('a', { href: await webos.fs.downloadUrl(path), download: baseName(path), hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
}

/** 列出同資料夾中同類型的檔案，用於上一個／下一個。 */
async function loadSiblings(p: string) {
  const k = mediaKind(p);
  try {
    const entries = await webos.fs.list(parentOf(p));
    list = entries.filter((f) => !f.is_dir && mediaKind(f.name) === k && !f.name.startsWith('.')).sort((a, b) => collator.compare(a.name, b.name));
  } catch {
    list = [];
  }
  index = list.findIndex((f) => f.path === p);
  if (index < 0) list = [];
  return list[index];
}

async function boot() {
  if (!webos.embedded) {
    app.append(h('div', { class: 'empty' }, '請從 WebOS 桌面開啟媒體檢視器。'));
    return;
  }
  build();
  let args: Record<string, string> = {};
  try {
    args = await webos.args();
  } catch {
    // 忽略
  }
  if (!args.path) {
    bPrev.disabled = bNext.disabled = true;
    zoomTools.hidden = true;
    autoLabel.hidden = true;
    stage.append(h('div', { class: 'msg' }, '請從檔案管理員開啟圖片、影片或音樂。'));
    return;
  }
  const fi = await loadSiblings(args.path);
  await render(args.path, fi);
  stage.focus();
}

void boot();
