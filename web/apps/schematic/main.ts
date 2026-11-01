// 原理圖編輯器：畫面（Canvas）、工具列、階層導覽、屬性面板、ERC 面板與各種對話框。邏輯在 model.ts（有 Node 測試）。
import './style.css';
import type { SList, Vec2 } from '@webos/eda-core';
import {
  ALL_FIELDS,
  XProbeSchematic,
  applyAnnotation,
  bomToCsv,
  buildBom,
  buildScene,
  exportNetlist,
  exportPdf,
  findReferenceProblems,
  isXProbeMessage,
  planAnnotation,
  postXProbe,
  replaceHits,
  sceneToSvg,
  searchDesign,
  sheetPinStatus,
  syncSheetPins,
  type Prim,
  type Scene,
  type SearchField,
} from '@webos/sch-tools';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { alertDialog, confirmDialog, promptDialog } from '../shared/dialog';
import {
  Interaction,
  ProjectState,
  Viewport,
  boxSelect,
  describeProps,
  hitTest,
  loadProject,
  nodeBounds,
  stemOf,
  type FileIO,
  type ToolId,
} from './model';
import { demoDocument } from './demo';
import { checkbox, field, openModal, select } from './ui';

const webos = new WebOS();
const app = document.getElementById('app')!;

let state: ProjectState;
let io: FileIO;
let it: Interaction;
let scene: Scene | undefined;
let loadedMtime = '';

const view = new Viewport();
const canvas = h('canvas', { class: 'sch-canvas', tabindex: 0 });
const ctx = canvas.getContext('2d')!;
const statusCursor = h('span', { class: 'muted' }, '');
const statusMsg = h('span', { class: 'grow' }, '');
const hierBox = h('div', { class: 'sch-hier' });
const paramsBox = h('div', { class: 'sch-params' });
const propsBox = h('div', { class: 'sch-props' });
const ercBox = h('div', { class: 'sch-erc' });
const rightTabs = h('div', { class: 'sch-tabs' });
const toolButtons = new Map<ToolId, HTMLButtonElement>();
let tab: 'props' | 'erc' = 'props';
let ercItems: ReturnType<ProjectState['runErc']>['items'] = [];
let ercMarks: { sheet: number; pos: Vec2 }[] = [];
let probeHighlight: SList[] = [];

const TOOLS: [ToolId, string, string][] = [
  ['select', '選取', 'Esc'],
  ['wire', '導線', 'W'],
  ['bus', '匯流排', 'B'],
  ['busentry', '匯流排入口', ''],
  ['label', '區域標籤', 'L'],
  ['global', '全域標籤', 'G'],
  ['hier', '階層標籤', 'H'],
  ['directive', 'Netclass 旗標', ''],
  ['power', '電源符號', 'P'],
  ['noconnect', '不連接標記', 'Q'],
  ['junction', '接點', 'J'],
  ['text', '文字', 'T'],
  ['sheet', '階層圖紙', ''],
  ['symbol', '放置符號', 'A'],
];

function setMessage(text: string, error = false): void {
  statusMsg.textContent = text;
  statusMsg.classList.toggle('error', error);
}

// ───────────── 繪圖 ─────────────

const SEL = '#ff7a00';
const PROBE = '#d000d0';

function resize(): void {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  draw();
}

function rebuildScene(): void {
  const inst = state.current;
  scene = buildScene(inst.doc, { instancePath: inst.instancePath });
}

function strokeOf(p: Prim, hl: string | undefined): string {
  return hl ?? (p.t === 'text' ? p.color : p.stroke);
}

function drawPrim(p: Prim, hl?: string, off?: Vec2): void {
  const s = view.scale;
  const ox = off?.x ?? 0;
  const oy = off?.y ?? 0;
  const P = (q: Vec2): [number, number] => {
    const v = view.toScreen({ x: q.x + ox, y: q.y + oy });
    return [v.x, v.y];
  };
  if (p.t === 'poly') {
    if (p.pts.length < 2) return;
    ctx.beginPath();
    p.pts.forEach((q, i) => {
      const [x, y] = P(q);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    if (p.closed) ctx.closePath();
    if (p.fill !== 'none' && !hl) {
      ctx.fillStyle = p.fill;
      ctx.fill();
    }
    ctx.strokeStyle = strokeOf(p, hl);
    ctx.lineWidth = Math.max(1, p.width * s * (hl ? 1.8 : 1));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  } else if (p.t === 'circle') {
    const [x, y] = P(p.c);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, p.r * s), 0, Math.PI * 2);
    if (p.fill !== 'none' && !hl) {
      ctx.fillStyle = p.fill;
      ctx.fill();
    }
    ctx.strokeStyle = strokeOf(p, hl);
    ctx.lineWidth = Math.max(1, p.width * s);
    if (p.width > 0 || p.fill === 'none') ctx.stroke();
  } else {
    const px = p.size * s;
    if (px < 3) return;
    const [x, y] = P(p.at);
    ctx.save();
    ctx.translate(x, y);
    if (p.angle !== 0) ctx.rotate((-p.angle * Math.PI) / 180);
    ctx.font = `${p.italic ? 'italic ' : ''}${p.bold ? 'bold ' : ''}${px}px Helvetica, Arial, sans-serif`;
    ctx.textAlign = p.h === 'left' ? 'left' : p.h === 'right' ? 'right' : 'center';
    ctx.textBaseline = p.v === 'top' ? 'top' : p.v === 'center' ? 'middle' : 'alphabetic';
    ctx.fillStyle = hl ?? p.color;
    ctx.fillText(p.text, 0, 0);
    ctx.restore();
  }
}

function draw(): void {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = canvas.width / dpr;
  const hgt = canvas.height / dpr;
  ctx.fillStyle = '#f5f4ef';
  ctx.fillRect(0, 0, w, hgt);
  if (!scene) return;
  // 格點（放大到看得到時）
  if (view.scale > 6) {
    const g = 2.54;
    ctx.fillStyle = '#c9c7bd';
    const x0 = Math.floor(view.x / g) * g;
    const y0 = Math.floor(view.y / g) * g;
    for (let x = x0; x < view.x + w / view.scale; x += g) for (let y = y0; y < view.y + hgt / view.scale; y += g) {
      const v = view.toScreen({ x, y });
      ctx.fillRect(v.x, v.y, 1, 1);
    }
  }
  const sel = new Set(it.selection.items());
  const probe = new Set(probeHighlight);
  const [pw, ph] = scene.paper;
  const a = view.toScreen({ x: 0, y: 0 });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(a.x, a.y, pw * view.scale, ph * view.scale);
  const drag = it.dragOffset;
  for (const p of scene.prims) {
    const hl = p.src && sel.has(p.src) ? SEL : p.src && probe.has(p.src) ? PROBE : undefined;
    drawPrim(p, hl, hl === SEL ? drag : undefined);
  }
  // ERC 標記
  ctx.lineWidth = 2;
  for (const m of ercMarks) {
    if (m.sheet !== state.currentIndex) continue;
    const v = view.toScreen(m.pos);
    ctx.strokeStyle = '#d13438';
    ctx.beginPath();
    ctx.arc(v.x, v.y, 10, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 工具預覽
  ctx.strokeStyle = it.tool === 'bus' ? '#000084' : '#009600';
  ctx.lineWidth = Math.max(1, 0.1524 * view.scale);
  if (it.path.length > 0) {
    ctx.beginPath();
    const pts = [...it.path, it.cursor];
    pts.forEach((q, i) => {
      const v = view.toScreen(i > 0 && (pts[i - 1]!.x !== q.x && pts[i - 1]!.y !== q.y) ? { x: q.x, y: pts[i - 1]!.y } : q);
      if (i === 0) ctx.moveTo(v.x, v.y);
      else ctx.lineTo(v.x, v.y);
      if (i > 0 && pts[i - 1]!.x !== q.x && pts[i - 1]!.y !== q.y) {
        const e = view.toScreen(q);
        ctx.lineTo(e.x, e.y);
      }
    });
    ctx.stroke();
  }
  if (it.tool !== 'select') {
    const c = view.toScreen(it.cursor);
    ctx.strokeStyle = '#4c8dff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(c.x - 8, c.y);
    ctx.lineTo(c.x + 8, c.y);
    ctx.moveTo(c.x, c.y - 8);
    ctx.lineTo(c.x, c.y + 8);
    ctx.stroke();
  }
  if (rubber) {
    const r = rubber;
    ctx.strokeStyle = '#4c8dff';
    ctx.fillStyle = 'rgba(76,141,255,0.12)';
    ctx.lineWidth = 1;
    ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  }
}

// ───────────── 狀態變更後的重畫 ─────────────

function refresh(): void {
  rebuildScene();
  renderHier();
  renderProps();
  updateTitle();
  draw();
}

function updateTitle(): void {
  void webos.setTitle(`原理圖 — ${baseName(state.rootPath)}${state.dirty ? ' •' : ''}`).catch(() => undefined);
}

// ───────────── 階層導覽 ─────────────

function renderHier(): void {
  clear(hierBox);
  hierBox.append(h('div', { class: 'sch-title' }, '階層'));
  state.design.sheets.forEach((s, i) => {
    const row = h('div', { class: `sch-hier-row${i === state.currentIndex ? ' cur' : ''}`, tabindex: 0, title: `${s.file}（頁 ${s.page}）` }, `${'　'.repeat(s.depth)}${s.depth === 0 ? '📄' : '📑'} ${s.depth === 0 ? baseName(state.rootPath) : (s.namePath.split('/').filter(Boolean).pop() ?? '')}`);
    const go = (): void => gotoSheet(i);
    row.addEventListener('click', go);
    row.addEventListener('keydown', (e) => (e.key === 'Enter' ? go() : undefined));
    hierBox.append(row);
  });
  if (state.dirty) hierBox.append(h('div', { class: 'muted sch-small' }, `未儲存：${state.dirtyDocs().length} 個檔案`));
}

function gotoSheet(i: number, fit = true): void {
  if (i === state.currentIndex && scene) return;
  state.currentIndex = i;
  it.cancel();
  it.selection.clear();
  rebuildScene();
  if (fit) fitView();
  refresh();
}

function fitView(): void {
  const r = canvas.getBoundingClientRect();
  const b = scene?.bounds;
  if (b) view.fit(b, r.width, r.height);
  else view.fit({ minX: 0, minY: 0, maxX: scene?.paper[0] ?? 297, maxY: scene?.paper[1] ?? 210 }, r.width, r.height);
  draw();
}

function jumpTo(sheetIndex: number, node: SList | undefined, pos?: Vec2): void {
  gotoSheet(sheetIndex, false);
  if (node) it.selection.select(node);
  const r = canvas.getBoundingClientRect();
  const b = node && scene ? nodeBounds(scene, node) : undefined;
  if (b) {
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    view.scale = Math.max(view.scale, 6);
    view.x = cx - r.width / 2 / view.scale;
    view.y = cy - r.height / 2 / view.scale;
  } else if (pos) {
    view.x = pos.x - r.width / 2 / view.scale;
    view.y = pos.y - r.height / 2 / view.scale;
  }
  refresh();
}

// ───────────── 工具參數與屬性面板 ─────────────

function renderParams(): void {
  clear(paramsBox);
  const prm = it.params;
  paramsBox.append(h('div', { class: 'sch-title' }, '工具參數'));
  const needText = ['label', 'global', 'hier', 'directive', 'text'].includes(it.tool);
  if (needText) {
    const t = h('input', { type: 'text', value: prm.text, spellcheck: 'false' });
    t.addEventListener('input', () => (prm.text = t.value));
    paramsBox.append(field(it.tool === 'text' ? '文字' : it.tool === 'directive' ? 'Netclass' : '標籤名稱', t));
  }
  if (it.tool === 'global' || it.tool === 'hier') paramsBox.append(field('形狀', select([['input', '輸入'], ['output', '輸出'], ['bidirectional', '雙向'], ['tri_state', '三態'], ['passive', '被動']], prm.shape, (v) => (prm.shape = v as typeof prm.shape))));
  if (it.tool === 'power') paramsBox.append(field('電源', select(['GND', 'VCC', '+5V', '+3V3', '+12V', 'VDD', 'PWR_FLAG'].map((v) => [v, v] as [string, string]), prm.powerName, (v) => (prm.powerName = v))));
  if (it.tool === 'sheet') {
    const n = h('input', { type: 'text', value: prm.sheetName });
    n.addEventListener('input', () => (prm.sheetName = n.value));
    const f = h('input', { type: 'text', value: prm.sheetFile });
    f.addEventListener('input', () => (prm.sheetFile = f.value));
    paramsBox.append(field('名稱', n), field('檔名', f), h('div', { class: 'muted sch-small' }, '點兩個對角位置建立圖紙；檔案不存在時會建立空白子圖。'));
  }
  if (it.tool === 'symbol') paramsBox.append(h('div', { class: 'muted sch-small' }, prm.symbol ? `符號：${prm.symbol.libId}（點擊放置）` : '尚未選擇符號'), h('button', { type: 'button', onclick: () => void pickSymbol() }, '選擇符號…'));
  if (it.tool === 'wire' || it.tool === 'bus') paramsBox.append(h('div', { class: 'muted sch-small' }, '點擊加入折點（自動補直角），雙擊或 Enter 結束，Esc 取消。T 字連接自動補接點。'));
  if (it.tool === 'select') paramsBox.append(h('div', { class: 'muted sch-small' }, '點選／框選；拖曳移動（符號會拉伸接上的導線）；R 旋轉、X／Y 鏡射、Del 刪除。'));
}

function renderProps(): void {
  clear(propsBox);
  const items = it.selection.items();
  if (items.length === 0) {
    propsBox.append(h('div', { class: 'muted sch-pad' }, '沒有選取物件'));
    return;
  }
  if (items.length > 1) {
    propsBox.append(h('div', { class: 'muted sch-pad' }, `已選取 ${items.length} 個物件`));
    return;
  }
  const node = items[0]!;
  const info = describeProps(node);
  propsBox.append(h('div', { class: 'sch-title' }, info.title));
  for (const r of info.rows) {
    const input = h('input', { type: 'text', value: r.value, spellcheck: 'false' });
    if (!r.editable) input.disabled = true;
    else
      input.addEventListener('change', () => {
        it.setField(node, r.name, input.value);
      });
    propsBox.append(field(r.name, input));
  }
  if (node.head === 'symbol') {
    const unit = node.num('unit', 1);
    const libName = node.text('lib_id') ?? '';
    const def = state.current.doc.libSymbolNode(node.text('lib_name') ?? libName);
    const units = def ? Math.max(1, ...def.children('symbol').map((s) => Number(/_(\d+)_\d+$/.exec(s.argText(0) ?? '')?.[1] ?? 1))) : 1;
    if (units > 1) {
      propsBox.append(field('單元', select(Array.from({ length: units }, (_, i) => [String(i + 1), String.fromCharCode(65 + i)] as [string, string]), String(unit), (v) => {
        state.editorFor().setUnit(node, Number(v));
        it.notify();
      })));
    }
  }
  if (node.head === 'sheet') {
    const idx = state.design.sheets.findIndex((s) => s.sheetNode === node);
    const child = idx >= 0 ? state.design.sheets[idx]! : undefined;
    if (child) {
      const st = sheetPinStatus(node, child.doc);
      propsBox.append(h('div', { class: 'muted sch-small' }, `腳位與階層標籤：缺腳位 ${st.missingPins.length}、缺標籤 ${st.missingLabels.length}、形狀不符 ${st.shapeMismatch.length}`));
      propsBox.append(
        h('button', { type: 'button', onclick: () => gotoSheet(idx) }, '進入圖紙'),
        h('button', {
          type: 'button',
          onclick: () => {
            syncSheetPins(state.editorFor(state.current), node, state.editorFor(child), { addPins: true, addLabels: true, fixShapes: true });
            it.notify();
          },
        }, '同步腳位'),
      );
    }
  }
}

// ───────────── 符號選擇 ─────────────

async function pickSymbol(): Promise<void> {
  const libs = await state.loadSymbolLibraries(io);
  const entries: { libId: string; lib?: string; name: string }[] = [];
  for (const id of state.embeddedSymbols()) entries.push({ libId: id, name: id });
  for (const [nick, lib] of libs) for (const n of lib.names()) entries.push({ libId: `${nick}:${n}`, lib: nick, name: `${nick}:${n}` });
  const q = h('input', { type: 'search', placeholder: '搜尋符號…' });
  const list = h('div', { class: 'sch-list' });
  const addLib = h('button', { type: 'button' }, '加入符號庫檔（.kicad_sym）…');
  const draw2 = (): void => {
    clear(list);
    const f = q.value.toLowerCase();
    for (const e of entries.filter((x) => x.name.toLowerCase().includes(f)).slice(0, 300)) {
      const row = h('div', { class: 'sch-list-row', tabindex: 0 }, e.name);
      const choose = (): void => {
        const lib = e.lib ? libs.get(e.lib) : undefined;
        const libSymbol = lib?.resolve(e.libId.slice(e.libId.indexOf(':') + 1));
        it.params.symbol = { libId: e.libId, libSymbol };
        it.setTool('symbol');
        close();
        syncToolUi();
      };
      row.addEventListener('click', choose);
      row.addEventListener('keydown', (ev) => (ev.key === 'Enter' ? choose() : undefined));
      list.append(row);
    }
    if (!list.firstChild) list.append(h('div', { class: 'muted sch-pad' }, '沒有符合的符號（庫來自專案 sym-lib-table 的 ${KIPRJMOD} 項目，或手動加入）'));
  };
  q.addEventListener('input', draw2);
  addLib.addEventListener('click', () => {
    void (async () => {
      const p = await promptDialog('加入符號庫', '符號庫檔案的路徑（例如 user:/proj/my.kicad_sym）', '');
      if (!p) return;
      try {
        const nick = await state.addSymbolLibraryFile(io, p);
        const lib = (await state.loadSymbolLibraries(io)).get(nick)!;
        for (const n of lib.names()) entries.push({ libId: `${nick}:${n}`, lib: nick, name: `${nick}:${n}` });
        draw2();
      } catch (e) {
        await alertDialog('無法載入符號庫', errorText(e));
      }
    })();
  });
  draw2();
  const close = openModal('選擇符號', h('div', { class: 'sch-col' }, q, list, addLib), [{ label: '取消' }], { wide: true });
  q.focus();
}

// ───────────── ERC ─────────────

function runErcPanel(): void {
  const res = state.runErc();
  ercItems = res.items;
  ercMarks = res.items.flatMap((i) => i.violation.items.slice(0, 1).map((x) => ({ sheet: x.sheet?.index ?? 0, pos: x.pos })));
  tab = 'erc';
  renderRight();
  draw();
}

function renderErc(): void {
  clear(ercBox);
  const errors = ercItems.filter((i) => i.violation.severity === 'error').length;
  ercBox.append(
    h('div', { class: 'sch-title' }, 'ERC'),
    h('div', { class: 'sch-row' }, h('button', { type: 'button', class: 'primary', onclick: runErcPanel }, '執行 ERC'), h('span', { class: 'muted' }, ercItems.length ? `${errors} 個錯誤、${ercItems.length - errors} 個警告` : '尚未執行')),
  );
  const list = h('div', { class: 'sch-list' });
  const types = new Map<string, number>();
  for (const i of ercItems) types.set(i.violation.type, (types.get(i.violation.type) ?? 0) + 1);
  if (types.size > 0) ercBox.append(h('div', { class: 'muted sch-small' }, [...types].map(([t, n]) => `${t}:${n}`).join('  ')));
  ercItems.slice(0, 500).forEach((e) => {
    const v = e.violation;
    const row = h('div', { class: `sch-list-row sch-erc-${v.severity}`, tabindex: 0, title: v.items.map((x) => x.description).join('\n') }, h('div', {}, e.label), h('div', { class: 'muted sch-small' }, `${v.type} · ${v.sheet.namePath}`));
    const go = (): void => {
      const target = v.items[0];
      jumpTo(target?.sheet?.index ?? v.sheet.index, target?.node, target?.pos);
      if (v.items.length > 1) it.selection.replace(v.items.map((x) => x.node).filter((n): n is SList => !!n && state.design.sheets[target?.sheet?.index ?? 0]?.doc === state.current.doc));
      draw();
    };
    row.addEventListener('click', go);
    row.addEventListener('keydown', (ev) => (ev.key === 'Enter' ? go() : undefined));
    list.append(row);
  });
  ercBox.append(list);
}

function renderRight(): void {
  clear(rightTabs);
  for (const [id, label] of [['props', '屬性'], ['erc', 'ERC']] as const) {
    rightTabs.append(h('button', { type: 'button', class: tab === id ? 'sch-tab active' : 'sch-tab', onclick: () => { tab = id; renderRight(); } }, label));
  }
  propsBox.hidden = tab !== 'props';
  ercBox.hidden = tab !== 'erc';
  if (tab === 'erc') renderErc();
  else renderProps();
}

// ───────────── 註記、BOM／匯出、搜尋 ─────────────

function annotateDialog(): void {
  const scope = select([['all', '整個階層'], ['sheet', '目前圖紙']], 'all');
  const mode = select([['incremental', '只編號尚未編號的'], ['reset', '全部重新編號']], 'incremental');
  const order = select([['x-then-y', '先 X 再 Y'], ['y-then-x', '先 Y 再 X']], 'x-then-y');
  const start = h('input', { type: 'text', value: '1' });
  const sheetStart = select([['none', '不分圖紙'], ['x100', '每張圖紙從 頁碼×100 開始'], ['x1000', '每張圖紙從 頁碼×1000 開始']], 'none');
  const out = h('div', { class: 'muted' });
  const options = (): Parameters<typeof planAnnotation>[1] => ({ scope: scope.value as 'all' | 'sheet', sheet: state.current, mode: mode.value as 'incremental' | 'reset', order: order.value as 'x-then-y', startNumber: Math.max(1, Number(start.value) || 1), sheetStart: sheetStart.value as 'none' });
  const preview = (): void => {
    const ch = planAnnotation(state.design, options());
    const p = findReferenceProblems(state.design);
    out.textContent = `將變更 ${ch.length} 個參考編號；目前重複 ${p.duplicates.length} 組、未編號 ${p.unannotated.length} 個。${ch.slice(0, 8).map((c) => `${c.from}→${c.to}`).join('  ')}`;
  };
  for (const el of [scope, mode, order, sheetStart]) el.addEventListener('change', preview);
  start.addEventListener('input', preview);
  preview();
  openModal('註記（編號）', h('div', { class: 'sch-col' }, field('範圍', scope), field('模式', mode), field('排序', order), field('起始號碼', start), field('圖紙編號', sheetStart), out), [
    { label: '取消' },
    {
      label: '套用',
      kind: 'primary',
      onClick: () => {
        const ch = planAnnotation(state.design, options());
        applyAnnotation(ch, state.editorOfDoc);
        it.notify();
        setMessage(`已註記 ${ch.length} 個符號`);
      },
    },
  ]);
}

async function writeOut(name: string, data: string | Uint8Array): Promise<void> {
  const path = `${state.dir}${state.dir.endsWith('/') ? '' : '/'}${name}`;
  if (typeof data === 'string') await io.writeText(path, data);
  else await (io as FileIO & { writeBytes?: (p: string, d: Uint8Array) => Promise<void> }).writeBytes?.(path, data);
  setMessage(`已寫出 ${path}`);
}

function exportDialog(): void {
  const grouped = checkbox('依 Value＋Footprint 分組', true);
  const fields = h('input', { type: 'text', value: 'Reference,Value,Footprint,QUANTITY,DNP' });
  const dnp = checkbox('排除 DNP', false);
  const pre = h('pre', { class: 'sch-pre' });
  const bom = (): ReturnType<typeof buildBom> =>
    buildBom(state.design, { groupBy: grouped.input.checked ? ['Value', 'Footprint'] : [], fields: fields.value.split(',').map((s) => s.trim()).filter(Boolean), labels: undefined, excludeDnp: dnp.input.checked });
  const refresh2 = (): void => {
    const b = bom();
    pre.textContent = bomToCsv(b).split('\n').slice(0, 40).join('\n') + (b.rows.length > 39 ? `\n… 共 ${b.rows.length} 列` : '');
  };
  grouped.input.addEventListener('change', refresh2);
  dnp.input.addEventListener('change', refresh2);
  fields.addEventListener('input', refresh2);
  refresh2();
  const stem = stemOf(state.rootPath);
  const run = (fn: () => Promise<void>): (() => false) => () => {
    void fn().catch((e) => setMessage(errorText(e), true));
    return false;
  };
  openModal(
    '匯出',
    h('div', { class: 'sch-col' }, h('div', { class: 'sch-title' }, 'BOM'), grouped.el, dnp.el, field('欄位（逗號分隔）', fields), pre, h('div', { class: 'muted sch-small' }, '輸出檔案寫入專案資料夾。')),
    [
      { label: '儲存 BOM（CSV）', onClick: run(() => writeOut(`${stem}-bom.csv`, bomToCsv(bom()))) },
      { label: '網表（.net）', onClick: run(() => writeOut(`${stem}.net`, exportNetlist(state.design))) },
      { label: '目前圖紙 SVG', onClick: run(() => writeOut(`${stem}-${(state.current.namePath.split('/').filter(Boolean).pop() ?? 'root')}.svg`, sceneToSvg(buildScene(state.current.doc, { instancePath: state.current.instancePath })))) },
      { label: 'PDF（全部圖紙）', onClick: run(() => writeOut(`${stem}.pdf`, exportPdf(state.design))) },
      { label: '關閉' },
    ],
    { wide: true },
  );
}

function searchDialog(): void {
  const q = h('input', { type: 'search', placeholder: '搜尋…' });
  const rep = h('input', { type: 'text', placeholder: '取代為…' });
  const rx = checkbox('正規表示式', false);
  const cs = checkbox('區分大小寫', false);
  const ww = checkbox('整字比對', false);
  const kinds = ALL_FIELDS.map((f) => ({ f, cb: checkbox({ reference: '參考編號', value: '值', footprint: '封裝', datasheet: 'Datasheet', field: '其他欄位', text: '文字', label: '標籤', sheet: '圖紙' }[f], true) }));
  const list = h('div', { class: 'sch-list' });
  let hits = searchDesign(state.design, { query: '' });
  const opts = (): Parameters<typeof searchDesign>[1] => ({ query: q.value, regex: rx.input.checked, caseSensitive: cs.input.checked, wholeWord: ww.input.checked, fields: kinds.filter((k) => k.cb.input.checked).map((k) => k.f as SearchField) });
  const run = (): void => {
    hits = searchDesign(state.design, opts());
    clear(list);
    hits.slice(0, 500).forEach((hit) => {
      const row = h('div', { class: 'sch-list-row', tabindex: 0 }, h('div', {}, hit.text.slice(0, 80)), h('div', { class: 'muted sch-small' }, `${hit.kind}${hit.fieldName ? `/${hit.fieldName}` : ''} · ${hit.sheet.namePath}`));
      const go = (): void => jumpTo(hit.sheet.index, hit.node.head === 'pin' ? undefined : hit.node);
      row.addEventListener('click', go);
      list.append(row);
    });
    if (hits.length === 0) list.append(h('div', { class: 'muted sch-pad' }, q.value ? '沒有符合的項目' : '輸入搜尋字串'));
    count.textContent = `${hits.length} 筆`;
  };
  const count = h('span', { class: 'muted' }, '');
  for (const el of [q]) el.addEventListener('input', run);
  for (const c of [rx, cs, ww, ...kinds.map((k) => k.cb)]) c.input.addEventListener('change', run);
  openModal(
    '搜尋與取代',
    h('div', { class: 'sch-col' }, q, h('div', { class: 'sch-row sch-wrap' }, rx.el, cs.el, ww.el), h('div', { class: 'sch-row sch-wrap' }, ...kinds.map((k) => k.cb.el)), count, list, rep),
    [
      {
        label: '全部取代',
        kind: 'danger',
        onClick: async () => {
          if (hits.length === 0) return false;
          if (!(await confirmDialog('全部取代', `將取代 ${hits.length} 筆符合項目（可用 Ctrl+Z 復原各檔案的變更）。`, '取代', true))) return false;
          const n = replaceHits(hits, opts(), rep.value, state.editorOfDoc);
          it.notify();
          setMessage(`已取代 ${n} 處`);
          run();
          return false;
        },
      },
      { label: '關閉' },
    ],
    { wide: true },
  );
  q.focus();
}

// ───────────── 儲存 ─────────────

async function save(): Promise<void> {
  try {
    if (!state.dirty) return setMessage('沒有未儲存的變更');
    if (webos.embedded && loadedMtime) {
      const st = await webos.fs.stat(state.rootPath).catch(() => undefined);
      if (st && st.mod_time !== loadedMtime && !(await confirmDialog('檔案已被其他程式修改', '磁碟上的檔案在載入後變更過，仍要覆蓋嗎？', '覆蓋', true))) return;
    }
    const written = await state.save(io);
    if (webos.embedded) loadedMtime = (await webos.fs.stat(state.rootPath).catch(() => undefined))?.mod_time ?? loadedMtime;
    setMessage(`已儲存 ${written.length} 個檔案`);
    refresh();
  } catch (e) {
    setMessage(`儲存失敗：${errorText(e)}`, true);
  }
}

// ───────────── 輸入事件 ─────────────

let rubber: { x0: number; y0: number; x1: number; y1: number } | null = null;
let panning: { x: number; y: number } | null = null;
let spaceDown = false;

const evPos = (e: MouseEvent | WheelEvent): Vec2 => {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};

function syncToolUi(): void {
  for (const [id, b] of toolButtons) b.classList.toggle('active', id === it.tool);
  renderParams();
  draw();
}

function setTool(t: ToolId): void {
  it.setTool(t);
  syncToolUi();
  if (t === 'symbol' && !it.params.symbol) void pickSymbol();
}

function wireCanvas(): void {
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.zoomAt(evPos(e), e.deltaY < 0 ? 1.15 : 1 / 1.15);
    draw();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    const p = evPos(e);
    if (e.button === 1 || e.button === 2 || spaceDown) {
      panning = p;
      return;
    }
    if (e.button !== 0 || !scene) return;
    const w = view.toWorld(p);
    if (it.tool === 'select') {
      const hit = hitTest(scene, w, 4 / view.scale);
      it.down(w, hit, { shift: e.shiftKey });
      if (!hit && !e.shiftKey) rubber = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      renderProps();
    } else if (e.detail >= 2) it.finish();
    else it.click(w);
    afterInput();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = evPos(e);
    const w = view.toWorld(p);
    statusCursor.textContent = `${w.x.toFixed(2)}, ${w.y.toFixed(2)} mm`;
    if (panning) {
      view.pan(p.x - panning.x, p.y - panning.y);
      panning = p;
      return draw();
    }
    if (rubber) {
      rubber.x1 = p.x;
      rubber.y1 = p.y;
      return draw();
    }
    it.move(w);
    draw();
  });
  canvas.addEventListener('pointerup', (e) => {
    canvas.releasePointerCapture(e.pointerId);
    panning = null;
    if (rubber && scene) {
      const a = view.toWorld({ x: Math.min(rubber.x0, rubber.x1), y: Math.min(rubber.y0, rubber.y1) });
      const b = view.toWorld({ x: Math.max(rubber.x0, rubber.x1), y: Math.max(rubber.y0, rubber.y1) });
      if (Math.abs(rubber.x1 - rubber.x0) > 3 || Math.abs(rubber.y1 - rubber.y0) > 3) it.selection.replace(boxSelect(scene, { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y }));
      rubber = null;
      renderProps();
      return draw();
    }
    it.up();
    afterInput();
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ') spaceDown = false;
  });
  window.addEventListener('keydown', (e) => {
    const tgt = e.target as HTMLElement;
    const typing = tgt instanceof HTMLInputElement || tgt instanceof HTMLSelectElement || tgt instanceof HTMLTextAreaElement;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void save();
      return;
    }
    if (typing || document.querySelector('dialog[open]')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) it.redo();
      else it.undo();
      return refresh();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      it.redo();
      return refresh();
    }
    if (e.key === ' ') spaceDown = true;
    const k = e.key.toLowerCase();
    const map: Record<string, ToolId> = { w: 'wire', b: 'bus', l: 'label', g: 'global', h: 'hier', p: 'power', q: 'noconnect', t: 'text', a: 'symbol', j: 'junction' };
    if (e.key === 'Escape') {
      it.cancel();
      setTool('select');
    } else if (e.key === 'Enter') it.finish();
    else if (e.key === 'Delete' || e.key === 'Backspace') it.deleteSelection();
    else if (k === 'r') it.rotateSelection();
    else if (k === 'x') it.mirrorSelection('x');
    else if (k === 'y') it.mirrorSelection('y');
    else if (k === 'f') fitView();
    else if (map[k] && !e.ctrlKey && !e.metaKey) setTool(map[k]!);
    else return;
    e.preventDefault();
    afterInput();
  });
}

function afterInput(): void {
  // 文件有變更時 Interaction 會呼叫 refresh；這裡處理沒有變更的情況（選取、畫線中）並通知跨探測
  draw();
  if (webos.embedded && it.selection.size > 0) postXProbe(window.parent, probe.selected(it.selection.items()), location.origin);
}

// ───────────── 跨探測 ─────────────

let probe: XProbeSchematic;

function setupProbe(): void {
  probe = new XProbeSchematic(() => ({ design: state.design, graph: state.getGraph() }), {
    select(resolved, o) {
      const nodes = resolved.flatMap((r) => r.nodes);
      const first = resolved.find((r) => r.sheet && r.nodes.length > 0);
      if (!first) return setMessage('跨探測：找不到對應的物件', true);
      if (o.mode === 'replace') probeHighlight = [];
      probeHighlight.push(...nodes);
      jumpTo(first.sheet!.index, o.zoom ? first.nodes[0] : undefined);
    },
    clear() {
      probeHighlight = [];
      draw();
    },
  });
  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.origin !== location.origin || ev.source !== window.parent || !isXProbeMessage(ev.data)) return;
    probe.handle(ev.data);
  });
  if (webos.embedded) postXProbe(window.parent, probe.hello(), location.origin);
}

// ───────────── 起動 ─────────────

function buildUi(): void {
  const btn = (label: string, title: string, fn: () => void, cls = ''): HTMLButtonElement => h('button', { type: 'button', title, class: cls, onclick: fn }, label);
  const toolbar = h('div', { class: 'toolbar sch-toolbar' }, h('span', { class: 'sch-name' }, baseName(state.rootPath)), btn('儲存', 'Ctrl+S', () => void save(), 'primary'), btn('↶', '復原 Ctrl+Z', () => { it.undo(); refresh(); }, 'icon'), btn('↷', '重做 Ctrl+Y', () => { it.redo(); refresh(); }, 'icon'), h('span', { class: 'sep' }));
  for (const [id, label, key] of TOOLS) {
    const b = h('button', { type: 'button', title: `${label}${key ? `（${key}）` : ''}`, class: 'sch-tool', onclick: () => setTool(id) }, label);
    toolButtons.set(id, b);
    toolbar.append(b);
  }
  toolbar.append(
    h('span', { class: 'sep' }),
    btn('⟳', '旋轉 R', () => { it.rotateSelection(); afterInput(); }, 'icon'),
    btn('⇋', '左右鏡射 Y', () => { it.mirrorSelection('y'); afterInput(); }, 'icon'),
    btn('⇅', '上下鏡射 X', () => { it.mirrorSelection('x'); afterInput(); }, 'icon'),
    btn('🗑', '刪除 Del', () => { it.deleteSelection(); afterInput(); }, 'icon'),
    h('span', { class: 'sep' }),
    btn('ERC', '電氣規則檢查', runErcPanel),
    btn('註記', '編號參考編號', annotateDialog),
    btn('匯出', 'BOM／網表／SVG／PDF', exportDialog),
    btn('搜尋', '搜尋與取代', searchDialog),
    btn('接點', '依規則補齊／清除接點', () => {
      const r = state.editorFor().updateJunctions();
      it.notify();
      setMessage(`接點：新增 ${r.added}、刪除 ${r.removed}`);
    }),
    h('span', { class: 'grow' }),
    btn('符合視窗', 'F', fitView),
  );
  const left = h('div', { class: 'sch-side' }, hierBox, paramsBox);
  const right = h('div', { class: 'sch-side right' }, rightTabs, propsBox, ercBox);
  app.append(toolbar, h('div', { class: 'sch-main' }, left, h('div', { class: 'sch-stage' }, canvas), right), h('div', { class: 'statusbar' }, statusMsg, statusCursor));
}

function makeIo(): FileIO & { writeBytes(p: string, d: Uint8Array): Promise<void> } {
  return {
    readText: (p) => webos.fs.readText(p),
    writeText: async (p, t) => void (await webos.fs.write(p, t, true)),
    async writeBytes(p, d) {
      const ab = d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer;
      await webos.fs.write(p, ab, true);
    },
    list: async (dir) => (await webos.fs.list(dir)).map((f) => f.name),
  };
}

/** 沒有在 WebOS 殼層中執行（獨立開啟頁面）時的示範：記憶體內的範例原理圖，儲存會以下載方式取得檔案。 */
async function demoProject(): Promise<ProjectState> {
  const files = new Map<string, string>([['demo:/demo/demo.kicad_sch', demoDocument().serialize()]]);
  io = {
    readText: async (p) => {
      const t = files.get(p);
      if (t === undefined) throw new Error('not found');
      return t;
    },
    writeText: async (p, t) => {
      files.set(p, t);
      const a = h('a', { href: URL.createObjectURL(new Blob([t], { type: 'text/plain' })), download: baseName(p) });
      document.body.append(a);
      a.click();
      a.remove();
    },
    list: async () => [],
  };
  return loadProject(io, 'demo:/demo/demo.kicad_sch');
}

async function main(): Promise<void> {
  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  const path = args.path ?? '';
  try {
    if (webos.embedded && path.endsWith('.kicad_sch')) {
      io = makeIo();
      loadedMtime = (await webos.fs.stat(path).catch(() => undefined))?.mod_time ?? '';
      state = await loadProject(io, path);
    } else if (!webos.embedded) state = await demoProject();
    else {
      app.append(h('div', { class: 'empty' }, '請在檔案管理員中雙擊 .kicad_sch 檔案，並選擇「原理圖編輯器」。'));
      return;
    }
  } catch (e) {
    app.append(h('div', { class: 'empty error' }, `無法開啟：${errorText(e)}`));
    return;
  }
  it = new Interaction(state, refresh);
  buildUi();
  wireCanvas();
  setupProbe();
  new ResizeObserver(resize).observe(canvas);
  rebuildScene();
  renderRight();
  renderHier();
  syncToolUi();
  requestAnimationFrame(() => {
    resize();
    fitView();
    refresh();
  });
  void state.loadSymbolLibraries(io).catch(() => undefined);
  setMessage(webos.embedded ? '' : '示範模式（不在 WebOS 殼層中）：儲存會下載檔案');
  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) e.preventDefault();
  });
}

void main();
