// 系統監控：訂閱 sys 事件，顯示 CPU、記憶體、負載、磁碟、溫度與網路流量。
import './style.css';
import { clear, h } from '../../src/dom';
import { formatBytes, formatDuration, formatRate } from '../../src/lib/format';
import { WebOS } from '../../src/sdk/client';

interface Snapshot {
  time: string;
  cpu_percent: number;
  cpu_cores?: number[];
  load_avg?: number[];
  uptime_seconds: number;
  memory: { total_bytes: number; available_bytes: number; used_bytes: number; swap_total_bytes: number; swap_used_bytes: number };
  disks?: { name: string; total_bytes: number; free_bytes: number; used_bytes: number }[];
  temperatures?: { name: string; celsius: number }[];
  net?: { name: string; rx_bytes: number; tx_bytes: number; rx_bytes_per_sec: number; tx_bytes_per_sec: number }[];
}

const HISTORY = 90;
const COLORS = { cpu: '#3b6fd8', mem: '#8e44ad', rx: '#2f9e5f', tx: '#e67e22' };

const webos = new WebOS();
const app = document.getElementById('app')!;

const cpuHist: number[] = [];
const memHist: number[] = [];
const netHist = new Map<string, { rx: number[]; tx: number[]; canvas: HTMLCanvasElement }>();

const push = (arr: number[], v: number) => {
  arr.push(Number.isFinite(v) ? v : 0);
  if (arr.length > HISTORY) arr.shift();
};
const pct = (used: number, total: number) => (total > 0 ? Math.max(0, Math.min(100, (used / total) * 100)) : 0);

function bar(p: number, title = ''): HTMLElement {
  const fill = h('div', { class: 'fill' });
  fill.style.width = `${p.toFixed(1)}%`;
  if (p >= 90) fill.classList.add('hot');
  else if (p >= 75) fill.classList.add('warm');
  return h('div', { class: 'bar', title, role: 'meter', 'aria-valuenow': Math.round(p), 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill);
}

/** 在 canvas 上畫折線圖；max 為 Y 軸上限。 */
function spark(canvas: HTMLCanvasElement, series: { data: number[]; color: string }[], max: number) {
  const dpr = devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const hgt = canvas.clientHeight;
  if (!w || !hgt) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, hgt);
  ctx.strokeStyle = '#e6e9ef';
  ctx.lineWidth = 1;
  for (const f of [0.25, 0.5, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(0, Math.round(hgt * f) + 0.5);
    ctx.lineTo(w, Math.round(hgt * f) + 0.5);
    ctx.stroke();
  }
  const stepX = w / (HISTORY - 1);
  for (const s of series) {
    if (s.data.length < 2) continue;
    const x0 = w - (s.data.length - 1) * stepX;
    const y = (v: number) => hgt - Math.min(1, v / (max || 1)) * (hgt - 2) - 1;
    ctx.beginPath();
    s.data.forEach((v, i) => (i === 0 ? ctx.moveTo(x0, y(v)) : ctx.lineTo(x0 + i * stepX, y(v))));
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineTo(w, hgt);
    ctx.lineTo(x0, hgt);
    ctx.closePath();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = s.color;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

// ---- 版面 ----

const card = (title: string, ...body: (Node | null)[]) => h('section', { class: 'card' }, h('h2', {}, title), ...body);

const cpuValue = h('div', { class: 'big' });
const cpuCanvas = h('canvas', { class: 'spark', 'aria-hidden': 'true' });
const coresBox = h('div', { class: 'cores' });
const memValue = h('div', { class: 'big' });
const memCanvas = h('canvas', { class: 'spark', 'aria-hidden': 'true' });
const memDetail = h('div', { class: 'rows' });
const sysBox = h('div', { class: 'rows' });
const diskBox = h('div', { class: 'rows' });
const netBox = h('div', { class: 'rows' });
const tempBox = h('div', { class: 'rows' });
const tempCard = card('溫度', tempBox);
const updated = h('span', { class: 'grow' });
const waiting = h('div', { class: 'empty' }, '等待資料…');
const grid = h(
  'div',
  { class: 'grid' },
  card('CPU', cpuValue, cpuCanvas, coresBox),
  card('記憶體', memValue, memCanvas, memDetail),
  card('系統', sysBox),
  card('磁碟', diskBox),
  card('網路', netBox),
  tempCard,
);

const row = (label: string, value: string, extra: Node | null = null) => h('div', { class: 'row' }, h('div', { class: 'row-head' }, h('span', { class: 'label' }, label), h('span', { class: 'value' }, value)), extra);

function update(s: Snapshot) {
  if (typeof s !== 'object' || s === null || typeof s.memory !== 'object') return;
  waiting.hidden = true;
  grid.hidden = false;
  push(cpuHist, s.cpu_percent);
  const m = s.memory;
  const memP = pct(m.used_bytes, m.total_bytes);
  push(memHist, memP);
  for (const n of s.net ?? []) {
    let e = netHist.get(n.name);
    if (!e) {
      e = { rx: [], tx: [], canvas: h('canvas', { class: 'spark small', 'aria-hidden': 'true' }) };
      netHist.set(n.name, e);
    }
    push(e.rx, n.rx_bytes_per_sec);
    push(e.tx, n.tx_bytes_per_sec);
  }
  render(s);
}

function render(s: Snapshot) {
  cpuValue.textContent = `${s.cpu_percent.toFixed(1)}%`;
  clear(coresBox);
  (s.cpu_cores ?? []).forEach((c, i) => coresBox.append(h('div', { class: 'core', title: `核心 ${i}：${c.toFixed(0)}%` }, h('span', { class: 'muted' }, String(i)), bar(c))));

  const m = s.memory;
  memValue.textContent = `${pct(m.used_bytes, m.total_bytes).toFixed(1)}%`;
  clear(memDetail);
  memDetail.append(row('已使用', `${formatBytes(m.used_bytes)} / ${formatBytes(m.total_bytes)}`), row('可用', formatBytes(m.available_bytes)));
  if (m.swap_total_bytes > 0) memDetail.append(row('Swap', `${formatBytes(m.swap_used_bytes)} / ${formatBytes(m.swap_total_bytes)}`, bar(pct(m.swap_used_bytes, m.swap_total_bytes))));

  clear(sysBox);
  const la = s.load_avg ?? [];
  sysBox.append(
    row('負載（1／5／15 分）', la.length ? la.map((v) => v.toFixed(2)).join('　') : '—'),
    row('開機時間', formatDuration(s.uptime_seconds)),
    row('CPU 核心數', String(s.cpu_cores?.length ?? '—')),
  );

  clear(diskBox);
  for (const d of s.disks ?? []) {
    const p = pct(d.used_bytes, d.total_bytes);
    diskBox.append(row(d.name, `${formatBytes(d.used_bytes)} / ${formatBytes(d.total_bytes)}（剩 ${formatBytes(d.free_bytes)}）`, bar(p, `${p.toFixed(1)}%`)));
  }
  if (!s.disks?.length) diskBox.append(h('div', { class: 'muted' }, '沒有資料'));

  clear(netBox);
  for (const n of s.net ?? []) {
    const e = netHist.get(n.name)!;
    netBox.append(
      row(n.name, `↓ ${formatRate(n.rx_bytes_per_sec)}　↑ ${formatRate(n.tx_bytes_per_sec)}`, e.canvas),
      h('div', { class: 'muted small' }, `累計 ↓ ${formatBytes(n.rx_bytes)}　↑ ${formatBytes(n.tx_bytes)}`),
    );
  }
  if (!s.net?.length) netBox.append(h('div', { class: 'muted' }, '沒有資料'));

  clear(tempBox);
  for (const t of s.temperatures ?? []) {
    const v = h('span', { class: 'value' }, `${t.celsius.toFixed(1)} °C`);
    if (t.celsius >= 80) v.classList.add('error');
    tempBox.append(h('div', { class: 'row-head' }, h('span', { class: 'label' }, t.name), v));
  }
  tempCard.hidden = !s.temperatures?.length;

  updated.textContent = `更新時間：${new Date(s.time).toLocaleTimeString()}`;
  draw();
}

function draw() {
  spark(cpuCanvas, [{ data: cpuHist, color: COLORS.cpu }], 100);
  spark(memCanvas, [{ data: memHist, color: COLORS.mem }], 100);
  for (const e of netHist.values()) {
    if (!e.canvas.isConnected) continue;
    const max = Math.max(1024, ...e.rx, ...e.tx);
    spark(e.canvas, [{ data: e.rx, color: COLORS.rx }, { data: e.tx, color: COLORS.tx }], max * 1.1);
  }
}

function boot() {
  if (!webos.embedded) {
    app.append(h('div', { class: 'empty' }, '請從 WebOS 桌面開啟系統監控。'));
    return;
  }
  grid.hidden = true;
  app.append(h('div', { class: 'scroll' }, waiting, grid), h('div', { class: 'statusbar' }, updated, h('span', { class: 'legend' }, h('i', { class: 'dot rx' }), '下載', h('i', { class: 'dot tx' }), '上傳')));
  webos.on('sys', (d) => update(d as Snapshot));
  new ResizeObserver(() => draw()).observe(grid);
  void webos.setTitle('系統監控').catch(() => undefined);
}

boot();
