// 文字／程式碼編輯器：textarea 疊在上色後的 <pre> 上（保留瀏覽器原生的游標、選取、輸入法與復原）。
import './style.css';
import { clear, h } from '../../src/dom';
import { errorText, isConflict } from '../../src/lib/errors';
import { formatBytes } from '../../src/lib/format';
import { baseName, nameError, parentOf, splitPath } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { choose, confirmDialog, promptDialog } from '../shared/dialog';
import { langFor, tokenize, type Lang } from './highlight';
import { decode, detectEOL, detectIndent, encode, findNext, indentLines, leadingWhitespace, lineCol, replaceAll, toLF, type EOL } from './text';

/** 可以編輯的檔案大小上限。 */
const MAX_EDIT_BYTES = 8 << 20;
/** 超過這個長度就不上色（每次輸入都會重新上色）。 */
const MAX_HIGHLIGHT = 64 * 1024;
const LINE_HEIGHT = 20; // 與 style.css 一致

const webos = new WebOS();
const app = document.getElementById('app')!;

let path = ''; // 空字串表示未命名
let defaultDir = 'user:/';
let mtime = '';
let saved = '';
let eol: EOL = '\n';
let bom = false;
let indent = '  ';
let lang: Lang | null = null;
let readonly = false;
let saving = false;
let externalChange = false;

// ---- 版面 ----

const btn = (label: string, title: string, onclick: () => void) => h('button', { type: 'button', title, onclick }, label);
const bSave = btn('儲存', '儲存（Ctrl+S）', () => void save());
const bSaveAs = btn('另存新檔…', '另存新檔（Ctrl+Shift+S）', () => void saveAs());
const bFind = btn('尋找／取代', '尋找（Ctrl+F）／取代（Ctrl+H）', () => openFind(false));
const info = h('span', { class: 'muted info' });
const banner = h('div', { class: 'banner' });
const gutter = h('pre', { class: 'gutter', 'aria-hidden': 'true' });
const hl = h('pre', { class: 'hl', 'aria-hidden': 'true' });
const ta = h('textarea', { class: 'input', wrap: 'off', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': '文字內容' });
const scroller = h('div', { class: 'scroller' }, h('div', { class: 'content' }, gutter, h('div', { class: 'code' }, hl, ta)));
const pos = h('span');
const meta = h('span');

const findInput = h('input', { type: 'text', placeholder: '尋找', 'aria-label': '尋找', spellcheck: 'false' });
const replInput = h('input', { type: 'text', placeholder: '取代為', 'aria-label': '取代為', spellcheck: 'false' });
const caseBox = h('input', { type: 'checkbox' });
const findMsg = h('span', { class: 'muted' });
const replRow = h('span', { class: 'repl' }, replInput, btn('取代', '取代目前的符合項目', () => replaceOne()), btn('全部取代', '全部取代', () => replaceEvery()));
const findBar = h(
  'div',
  { class: 'toolbar findbar' },
  findInput,
  btn('↑', '上一個（Shift+F3）', () => find(true)),
  btn('↓', '下一個（F3）', () => find(false)),
  h('label', { class: 'case' }, caseBox, 'Aa'),
  replRow,
  findMsg,
  h('span', { class: 'grow' }),
  h('button', { type: 'button', class: 'icon', title: '關閉（Esc）', onclick: () => closeFind() }, '✕'),
);

function build() {
  app.append(
    h('div', { class: 'toolbar' }, bSave, bSaveAs, h('span', { class: 'sep' }), bFind, h('span', { class: 'grow' }), info),
    banner,
    findBar,
    scroller,
    h('div', { class: 'statusbar' }, pos, h('span', { class: 'grow' }), meta),
  );
  banner.hidden = true;
  findBar.hidden = true;
  ta.addEventListener('input', onInput);
  ta.addEventListener('keydown', onKey);
  ta.addEventListener('select', updatePos);
  ta.addEventListener('click', updatePos);
  ta.addEventListener('keyup', updatePos);
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === ta) updatePos();
  });
  findInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      find(ev.shiftKey);
    }
  });
  replInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      replaceOne();
    }
  });
  addEventListener('keydown', onGlobalKey);
  scroller.addEventListener('mousedown', (ev) => {
    // 點在文字下方的空白處時把焦點交給 textarea
    if (ev.target === scroller) {
      ev.preventDefault();
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  });
}

// ---- 狀態與繪製 ----

const dirty = () => !readonly && ta.value !== saved;
const displayName = () => (path ? baseName(path) : '未命名');

let lastTitle = '';
function updateTitle() {
  const d = dirty();
  const t = `${d ? '● ' : ''}${displayName()} — 文字編輯器`;
  if (t !== lastTitle) {
    lastTitle = t;
    document.title = t;
    void webos.setTitle(t).catch(() => undefined);
  }
  bSave.disabled = readonly || (!d && path !== '');
  bSaveAs.disabled = readonly;
}

function updateMeta() {
  const indentLabel = indent === '\t' ? 'Tab' : `空格 ${indent.length}`;
  meta.textContent = [lang?.name ?? '純文字', 'UTF-8' + (bom ? '（BOM）' : ''), eol === '\r\n' ? 'CRLF' : 'LF', indentLabel, readonly ? '唯讀' : ''].filter(Boolean).join('　');
  info.textContent = path || '（未儲存）';
}

function updatePos() {
  const { line, col } = lineCol(ta.value, ta.selectionStart);
  const n = ta.selectionEnd - ta.selectionStart;
  pos.textContent = `第 ${line} 行，第 ${col} 欄` + (n ? `（已選取 ${n} 個字元）` : '');
}

let lineCount = 0;
function renderGutter() {
  let n = 1;
  for (let i = ta.value.indexOf('\n'); i >= 0; i = ta.value.indexOf('\n', i + 1)) n++;
  if (n === lineCount) return;
  lineCount = n;
  const parts: string[] = [];
  for (let i = 1; i <= n; i++) parts.push(String(i));
  gutter.textContent = parts.join('\n');
}

function renderHighlight() {
  const text = ta.value;
  clear(hl);
  if (lang && text.length <= MAX_HIGHLIGHT) {
    const frag = document.createDocumentFragment();
    for (const t of tokenize(text, lang)) {
      if (t.cls) frag.append(h('span', { class: `tk-${t.cls}` }, t.text));
      else frag.append(t.text);
    }
    hl.append(frag);
  } else {
    hl.textContent = text;
  }
  // 結尾換行後也要有一行的高度
  hl.append('\n ');
}

let frame = 0;
function scheduleRender() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    renderHighlight();
    renderGutter();
  });
}

function onInput() {
  scheduleRender();
  updateTitle();
  updatePos();
}

function setText(text: string, keepCaret = false) {
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  ta.value = text;
  if (keepCaret) ta.setSelectionRange(Math.min(s, text.length), Math.min(e, text.length));
  else ta.setSelectionRange(0, 0);
  lineCount = 0;
  renderHighlight();
  renderGutter();
  updateTitle();
  updatePos();
}

function showBanner(msg: string, kind: '' | 'error', ...actions: [string, () => void][]) {
  clear(banner);
  banner.className = `banner${kind ? ` ${kind}` : ''}`;
  banner.append(h('span', { class: 'grow' }, msg));
  for (const [label, fn] of actions) banner.append(h('button', { type: 'button', onclick: fn }, label));
  banner.hidden = false;
}

const hideBanner = () => (banner.hidden = true);

/** 讓 pos 位置的字元出現在可視範圍內（textarea 本身不捲動，捲動的是外層）。 */
function reveal(pos: number) {
  const { line, col } = lineCol(ta.value, pos);
  const y = (line - 1) * LINE_HEIGHT;
  if (y < scroller.scrollTop || y + LINE_HEIGHT * 2 > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = Math.max(0, y - scroller.clientHeight / 2);
  const cw = charWidth();
  const x = col * cw + gutter.offsetWidth;
  if (x < scroller.scrollLeft + gutter.offsetWidth + cw * 4 || x > scroller.scrollLeft + scroller.clientWidth - cw * 4) scroller.scrollLeft = Math.max(0, x - scroller.clientWidth / 2);
}

let cw = 0;
function charWidth() {
  if (!cw) {
    const probe = h('span', {}, 'MMMMMMMMMM');
    hl.append(probe);
    cw = probe.getBoundingClientRect().width / 10 || 8;
    probe.remove();
  }
  return cw;
}

// ---- 編輯 ----

/** 以 execCommand 插入文字，保留瀏覽器原生的復原（Ctrl+Z）。不支援時退回 setRangeText。 */
function insert(text: string, from = ta.selectionStart, to = ta.selectionEnd) {
  ta.setSelectionRange(from, to);
  if (!document.execCommand('insertText', false, text)) {
    ta.setRangeText(text, from, to, 'end');
    onInput();
  }
}

function onKey(ev: KeyboardEvent) {
  if (readonly || ev.isComposing) return;
  if (ev.key === 'Tab' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
    ev.preventDefault();
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const multi = value.slice(s, e).includes('\n');
    if (!multi && !ev.shiftKey) {
      insert(indent);
      return;
    }
    const edit = indentLines(value, s, e, indent, ev.shiftKey);
    if (edit.text === value.slice(edit.from, edit.to)) return;
    insert(edit.text, edit.from, edit.to);
    ta.setSelectionRange(edit.selStart, edit.selEnd);
    return;
  }
  if (ev.key === 'Enter' && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) {
    ev.preventDefault();
    insert('\n' + leadingWhitespace(ta.value, ta.selectionStart));
    reveal(ta.selectionStart);
  }
}

function onGlobalKey(ev: KeyboardEvent) {
  const ctrl = ev.ctrlKey || ev.metaKey;
  const k = ev.key.toLowerCase();
  if (ctrl && k === 's') {
    ev.preventDefault();
    void (ev.shiftKey ? saveAs() : save());
  } else if (ctrl && k === 'f') {
    ev.preventDefault();
    openFind(false);
  } else if (ctrl && k === 'h') {
    ev.preventDefault();
    openFind(true);
  } else if (ev.key === 'F3') {
    ev.preventDefault();
    find(ev.shiftKey);
  } else if (ev.key === 'Escape' && !findBar.hidden) {
    closeFind();
  }
}

// ---- 尋找／取代 ----

function openFind(withReplace: boolean) {
  findBar.hidden = false;
  replRow.hidden = readonly || !withReplace;
  const s = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  if (s && !s.includes('\n')) findInput.value = s;
  (withReplace && findInput.value ? replInput : findInput).focus();
  findInput.select();
}

function closeFind() {
  findBar.hidden = true;
  findMsg.textContent = '';
  ta.focus();
}

function find(backward: boolean): boolean {
  const q = findInput.value;
  if (!q) return false;
  const from = backward ? ta.selectionStart : ta.selectionEnd;
  const i = findNext(ta.value, q, from, { backward, caseSensitive: caseBox.checked });
  if (i < 0) {
    findMsg.textContent = '找不到';
    return false;
  }
  findMsg.textContent = '';
  ta.focus();
  ta.setSelectionRange(i, i + q.length);
  reveal(i);
  return true;
}

function selectionMatches(): boolean {
  const s = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  const q = findInput.value;
  return !!q && (caseBox.checked ? s === q : s.toLowerCase() === q.toLowerCase());
}

function replaceOne() {
  if (readonly) return;
  if (selectionMatches()) insert(replInput.value);
  find(false);
}

function replaceEvery() {
  if (readonly) return;
  const { text, count } = replaceAll(ta.value, findInput.value, replInput.value, caseBox.checked);
  if (count === 0) {
    findMsg.textContent = '找不到';
    return;
  }
  insert(text, 0, ta.value.length);
  ta.setSelectionRange(0, 0);
  findMsg.textContent = `已取代 ${count} 處`;
}

// ---- 檔案 ----

async function load(p: string): Promise<void> {
  const st = await webos.fs.stat(p);
  if (st.is_dir) throw new Error('is a directory');
  if (st.size > MAX_EDIT_BYTES) {
    readonly = true;
    path = p;
    setText('');
    showBanner(`檔案太大（${formatBytes(st.size)}），編輯器最多開啟 ${formatBytes(MAX_EDIT_BYTES)}。`, 'error', ['下載', () => void downloadCurrent()]);
    ta.readOnly = true;
    updateMeta();
    return;
  }
  const d = decode(await webos.fs.read(p));
  path = p;
  mtime = st.mod_time;
  bom = d.bom;
  eol = detectEOL(d.text);
  const text = toLF(d.text);
  indent = detectIndent(text, p);
  lang = langFor(p);
  readonly = d.binary || !(await isWritable(p));
  ta.readOnly = readonly;
  saved = text;
  externalChange = false;
  hideBanner();
  if (d.binary) showBanner('這個檔案不是 UTF-8 文字（或是二進位檔），以唯讀模式顯示。', '');
  else if (readonly) showBanner('這個磁碟區是唯讀的。', '');
  setText(text);
  updateMeta();
}

async function isWritable(p: string): Promise<boolean> {
  try {
    const vol = splitPath(p)?.volume;
    const v = (await webos.fs.volumes()).find((x) => x.name === vol);
    return v ? v.writable : true;
  } catch {
    return true;
  }
}

async function downloadCurrent() {
  if (!path) return;
  const a = h('a', { href: await webos.fs.downloadUrl(path), download: baseName(path), hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
}

async function write(target: string, overwrite: boolean) {
  const text = ta.value;
  const fi = await webos.fs.write(target, encode(text, eol, bom), overwrite);
  path = target;
  mtime = fi.mod_time;
  saved = text;
  externalChange = false;
  hideBanner();
  lang = langFor(target);
  updateTitle();
  updateMeta();
  scheduleRender();
}

async function save(): Promise<void> {
  if (readonly || saving) return;
  if (!path) return saveAs();
  saving = true;
  try {
    // 開啟後被其他人（或其他視窗）修改過：先確認
    let exists = true;
    try {
      const st = await webos.fs.stat(path);
      if (mtime && st.mod_time !== mtime) {
        const ok = await confirmDialog('檔案已被修改', `「${displayName()}」在開啟後已被修改。要用目前的內容覆寫嗎？`, '覆寫', true);
        if (!ok) return;
      }
    } catch (e) {
      if (!/not found$/.test(e instanceof Error ? e.message : '')) throw e;
      exists = false;
    }
    await write(path, exists);
  } catch (e) {
    showBanner(`儲存失敗：${errorText(e)}`, 'error');
  } finally {
    saving = false;
  }
}

async function saveAs(): Promise<void> {
  if (readonly || saving) return;
  const suggestion = path || `${defaultDir.endsWith('/') ? defaultDir : `${defaultDir}/`}未命名.txt`;
  const target = await promptDialog('另存新檔', '完整路徑（例如 user:/notes/a.txt）：', suggestion, {
    okLabel: '儲存',
    selectStem: true,
    validate: (v) => {
      const s = splitPath(v);
      if (!s || s.path === '/' || v.endsWith('/')) return '請輸入 磁碟區:/路徑/檔名';
      return nameError(baseName(v));
    },
  });
  if (target === null) return;
  saving = true;
  try {
    try {
      await write(target, false);
    } catch (e) {
      if (!isConflict(e)) throw e;
      const ok = await confirmDialog('檔案已存在', `「${target}」已經存在，要覆寫嗎？`, '覆寫', true);
      if (ok) await write(target, true);
    }
  } catch (e) {
    showBanner(`儲存失敗：${errorText(e)}`, 'error');
  } finally {
    saving = false;
  }
}

/** 其他程式修改或刪除了開啟中的檔案。 */
async function onFsEvent(ev: { type?: string; path?: string; old_path?: string }) {
  if (!path || saving) return;
  if (ev.type === 'move' && ev.old_path === path && typeof ev.path === 'string') {
    // 被改名或移動：跟著新位置
    path = ev.path;
    lastTitle = '';
    updateTitle();
    updateMeta();
    return;
  }
  if (ev.path !== path) return;
  if (ev.type === 'delete') {
    showBanner('這個檔案已被刪除；儲存會重新建立它。', '');
    mtime = '';
    return;
  }
  let st;
  try {
    st = await webos.fs.stat(path);
  } catch {
    return;
  }
  if (st.mod_time === mtime) return; // 自己剛存的
  if (!dirty()) {
    const keep = ta.selectionStart;
    try {
      await load(path);
      ta.setSelectionRange(Math.min(keep, ta.value.length), Math.min(keep, ta.value.length));
    } catch (e) {
      showBanner(errorText(e), 'error');
    }
    return;
  }
  if (externalChange) return;
  externalChange = true;
  showBanner('這個檔案已在其他地方被修改。', '', ['重新載入（放棄變更）', () => void reloadFromDisk()], ['保留我的版本', () => (hideBanner(), (mtime = st.mod_time))]);
}

async function reloadFromDisk() {
  if (dirty()) {
    const c = await choose('重新載入', '要放棄尚未儲存的變更嗎？', [
      { label: '取消', value: '' },
      { label: '放棄變更', value: 'ok', kind: 'danger' },
    ]);
    if (c !== 'ok') return;
  }
  try {
    await load(path);
  } catch (e) {
    showBanner(errorText(e), 'error');
  }
}

// ---- 啟動 ----

async function boot() {
  if (!webos.embedded) {
    app.append(h('div', { class: 'empty' }, '請從 WebOS 桌面開啟文字編輯器。'));
    return;
  }
  build();
  setText('');
  updateMeta();
  let args: Record<string, string> = {};
  try {
    args = await webos.args();
  } catch {
    // 沒有參數：開新檔
  }
  if (args.dir) defaultDir = args.dir;
  webos.on('fs', (d) => void onFsEvent(d as { type?: string; path?: string; old_path?: string }));
  if (args.path) {
    defaultDir = parentOf(args.path);
    try {
      await load(args.path);
    } catch (e) {
      path = '';
      showBanner(`無法開啟「${args.path}」：${errorText(e)}`, 'error');
      updateMeta();
    }
  } else {
    lang = null;
    indent = '  ';
  }
  updateTitle();
  ta.focus();
}

void boot();
