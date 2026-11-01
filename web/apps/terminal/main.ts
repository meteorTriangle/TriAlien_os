// 終端機 App：直接連線 /ws/term（二進位 frame = 終端機 I/O，文字 frame = JSON 控制訊息）。僅限管理員。
import './style.css';
import { h } from '../../src/dom';
import { WebOS } from '../../src/sdk/client';
import { showMenu } from '../../src/ui';
import { confirmDialog } from '../shared/dialog';
import { keySeq, pasteSeq } from './keys';
import { renderLine } from './render';
import { VT, type Line } from './vt';

const SCROLLBACK = 1000;

const webos = new WebOS();
const app = document.getElementById('app')!;

const term = h('div', { class: 'term', 'aria-label': '終端機' });
const sb = h('div', { class: 'sb' });
const screen = h('div', { class: 'screen' });
const input = h('textarea', { class: 'kbd', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': '終端機輸入' });
const probe = h('span', { class: 'probe', 'aria-hidden': 'true' }, 'WWWWWWWWWW');
term.append(sb, screen, input, probe);

let ws: WebSocket | null = null;
let connected = false;
let waitingReconnect = false;
const decoder = new TextDecoder();
const encoder = new TextEncoder();
let pendingScroll: Line[] = [];
let rowEls: HTMLDivElement[] = [];
let lastCursor = { x: -1, y: -1 };
let focused = false;

const vt = new VT(80, 24, {
  onScrollOff: (l) => {
    pendingScroll.push(l);
    if (pendingScroll.length > SCROLLBACK) pendingScroll = pendingScroll.slice(-SCROLLBACK);
  },
  onReply: (d) => send(d),
  onTitle: (t) => void webos.setTitle(t ? `終端機 — ${t}` : '終端機').catch(() => undefined),
  onBell: () => {
    term.classList.add('bell');
    setTimeout(() => term.classList.remove('bell'), 150);
  },
  onClearScrollback: () => {
    sb.replaceChildren();
    pendingScroll = [];
  },
});

// ---- 繪製 ----

let frame = 0;
function scheduleRender() {
  if (!frame) frame = requestAnimationFrame(render);
}

function atBottom() {
  return term.scrollTop + term.clientHeight >= term.scrollHeight - 4;
}

function render() {
  frame = 0;
  const stick = atBottom();
  if (pendingScroll.length) {
    const frag = document.createDocumentFragment();
    for (const l of pendingScroll) {
      const d = h('div', { class: 'row' });
      renderLine(d, l);
      frag.append(d);
    }
    pendingScroll = [];
    sb.append(frag);
    while (sb.childElementCount > SCROLLBACK) sb.firstElementChild!.remove();
  }
  if (rowEls.length !== vt.rows) {
    rowEls = Array.from({ length: vt.rows }, () => h('div', { class: 'row' }));
    screen.replaceChildren(...rowEls);
  }
  const dirty = vt.takeDirty();
  const cur = { x: vt.cursorVisible ? vt.x : -1, y: vt.y };
  if (dirty) {
    dirty.add(cur.y);
    if (lastCursor.y >= 0) dirty.add(lastCursor.y);
  }
  const lines = vt.lines;
  for (let y = 0; y < vt.rows; y++) {
    if (dirty && !dirty.has(y)) continue;
    renderLine(rowEls[y], lines[y], y === cur.y ? cur.x : -1, focused ? 'cur' : 'cur blur');
  }
  lastCursor = cur;
  // 把輸入框移到游標位置，讓輸入法候選視窗出現在正確的地方
  input.style.left = `${vt.x * cell.w}px`;
  input.style.top = `${screen.offsetTop + vt.y * cell.h}px`;
  if (stick) term.scrollTop = term.scrollHeight;
}

// ---- 尺寸 ----

const cell = { w: 8, h: 17 };

function measure() {
  const r = probe.getBoundingClientRect();
  if (r.width > 0) cell.w = r.width / 10;
  if (r.height > 0) cell.h = r.height;
}

function fit(): { cols: number; rows: number } {
  measure();
  const style = getComputedStyle(term);
  const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  const w = term.clientWidth - padX;
  const hgt = term.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  return { cols: Math.max(10, Math.floor(w / cell.w)), rows: Math.max(4, Math.floor(hgt / cell.h)) };
}

let resizeTimer: ReturnType<typeof setTimeout> | undefined;
function onResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const { cols, rows } = fit();
    if (cols === vt.cols && rows === vt.rows) return;
    vt.resize(cols, rows);
    screen.style.height = `${rows * cell.h}px`;
    scheduleRender();
    if (connected) ws?.send(JSON.stringify({ type: 'resize', cols, rows }));
  }, 80);
}

// ---- 連線 ----

function send(data: string) {
  if (!connected || !ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(encoder.encode(data));
}

function notice(msg: string) {
  vt.write(`\r\n\x1b[0;2m[${msg}]\x1b[0m\r\n`);
  scheduleRender();
}

const CLOSE_REASONS: Record<number, string> = {
  4001: '登入已過期，請重新登入',
  1008: '權限不足：只有管理員可以使用終端機',
  1013: '終端機工作階段太多，請先關閉其他終端機',
  1011: '終端機服務暫時無法使用',
  1001: '伺服器正在關閉',
};

function connect() {
  waitingReconnect = false;
  const { cols, rows } = fit();
  vt.resize(cols, rows);
  screen.style.height = `${rows * cell.h}px`;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const sock = new WebSocket(`${proto}//${location.host}/ws/term?cols=${cols}&rows=${rows}`);
  sock.binaryType = 'arraybuffer';
  ws = sock;
  let exited = false;
  sock.onopen = () => {
    connected = true;
    // 連線期間視窗大小可能已改變
    const f = fit();
    if (f.cols !== vt.cols || f.rows !== vt.rows) onResize();
  };
  sock.onmessage = (ev) => {
    if (ev.data instanceof ArrayBuffer) {
      vt.write(decoder.decode(ev.data, { stream: true }));
      scheduleRender();
      return;
    }
    try {
      const m = JSON.parse(String(ev.data)) as { type?: string; code?: number; reason?: string };
      if (m.type === 'exit') {
        exited = true;
        notice(m.reason === 'idle_timeout' ? '閒置太久，工作階段已結束' : `程序已結束（代碼 ${Number(m.code) || 0}）`);
      }
    } catch {
      // 忽略無法解析的控制訊息
    }
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    connected = false;
    ws = null;
    vt.write(decoder.decode());
    if (!exited) notice(CLOSE_REASONS[ev.code] ?? '連線已中斷');
    if (ev.code === 4001 || ev.code === 1008) return;
    notice('按 Enter 重新連線');
    waitingReconnect = true;
  };
}

function reconnect() {
  vt.reset();
  sb.replaceChildren();
  pendingScroll = [];
  term.scrollTop = 0;
  scheduleRender();
  connect();
}

// ---- 輸入 ----

async function paste(text: string) {
  if (!text || !connected) return;
  // 沒有 bracketed paste 時，多行貼上會直接執行每一行：先確認
  if (!vt.bracketedPaste && /[\r\n]/.test(text.replace(/[\r\n]+$/, ''))) {
    const lines = text.split(/\r\n|\r|\n/).length;
    const ok = await confirmDialog('貼上多行文字', `要貼上的內容有 ${lines} 行，每一行都可能會被立即執行。確定要貼上嗎？`, '貼上', true);
    input.focus();
    if (!ok) return;
  }
  send(pasteSeq(text, vt.bracketedPaste));
}

async function pasteFromClipboard() {
  try {
    await paste(await navigator.clipboard.readText());
  } catch {
    notice('無法讀取剪貼簿：請使用 Ctrl+V 或瀏覽器的貼上功能');
  }
}

function copySelection() {
  const text = (getSelection()?.toString() ?? '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n');
  if (text) void navigator.clipboard?.writeText(text).catch(() => undefined);
  return !!text;
}

function onKey(ev: KeyboardEvent) {
  if (ev.isComposing || ev.keyCode === 229) return;
  const ctrl = ev.ctrlKey || ev.metaKey;
  if (ctrl && ev.shiftKey && (ev.key === 'C' || ev.key === 'c')) {
    ev.preventDefault();
    copySelection();
    return;
  }
  if (ctrl && ev.shiftKey && (ev.key === 'V' || ev.key === 'v')) {
    ev.preventDefault();
    void pasteFromClipboard();
    return;
  }
  if (ev.shiftKey && (ev.key === 'PageUp' || ev.key === 'PageDown')) {
    ev.preventDefault();
    term.scrollTop += (ev.key === 'PageUp' ? -1 : 1) * (term.clientHeight - cell.h);
    return;
  }
  if (waitingReconnect) {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      reconnect();
    }
    return;
  }
  const seq = keySeq({ key: ev.key, ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey, meta: ev.metaKey }, vt.appCursor);
  if (seq !== null) {
    ev.preventDefault();
    send(seq);
    term.scrollTop = term.scrollHeight;
  }
}

function flushInput() {
  const v = input.value;
  input.value = '';
  if (v && !waitingReconnect) {
    send(v.replace(/\r\n?|\n/g, '\r'));
    term.scrollTop = term.scrollHeight;
  }
}

function setFocus(on: boolean) {
  focused = on;
  const y = vt.y;
  if (rowEls[y]) renderLine(rowEls[y], vt.lines[y], vt.cursorVisible ? vt.x : -1, on ? 'cur' : 'cur blur');
}

function build() {
  app.append(term);
  input.addEventListener('keydown', onKey);
  input.addEventListener('input', (ev) => {
    if (!(ev as InputEvent).isComposing) flushInput();
  });
  input.addEventListener('compositionend', () => flushInput());
  input.addEventListener('paste', (ev) => {
    ev.preventDefault();
    void paste(ev.clipboardData?.getData('text/plain') ?? '');
  });
  input.addEventListener('focus', () => setFocus(true));
  input.addEventListener('blur', () => setFocus(false));
  term.addEventListener('mouseup', () => {
    // 沒有選取文字時才把焦點交給輸入框（保留選取以便複製）
    if (getSelection()?.isCollapsed !== false) input.focus({ preventScroll: true });
  });
  term.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const hasSel = getSelection()?.isCollapsed === false;
    showMenu(ev.clientX, ev.clientY, [
      { label: '複製（Ctrl+Shift+C）', action: () => void copySelection(), disabled: !hasSel },
      { label: '貼上（Ctrl+Shift+V）', action: () => void pasteFromClipboard(), disabled: !connected },
      { label: '', separator: true },
      { label: '清除捲動緩衝', action: () => (sb.replaceChildren(), (pendingScroll = [])) },
      { label: '重新連線', action: () => reconnect() },
    ]);
  });
  new ResizeObserver(onResize).observe(term);
}

async function boot() {
  if (!webos.embedded) {
    app.append(h('div', { class: 'empty' }, '請從 WebOS 桌面開啟終端機。'));
    return;
  }
  try {
    const me = await webos.me();
    if (!me.is_admin) {
      app.append(h('div', { class: 'empty' }, '只有管理員可以使用終端機。'));
      return;
    }
  } catch {
    // 讓伺服器決定（會以 1008 關閉）
  }
  build();
  void webos.setTitle('終端機').catch(() => undefined);
  connect();
  input.focus({ preventScroll: true });
}

void boot();
