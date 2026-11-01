// 「關於 WebOS」：示範 App SDK（身分、檔案、事件、開新視窗、通知、視窗標題）。
import './style.css';
import { h } from '../../src/dom';
import { WebOS } from '../../src/sdk/client';

const webos = new WebOS();
const root = document.getElementById('app')!;

function row(label: string, value: Node | string) {
  return h('tr', {}, h('th', {}, label), h('td', {}, value));
}

async function main() {
  if (!webos.embedded) {
    root.append(h('p', {}, '這個 App 需要在 WebOS 桌面中開啟。'));
    return;
  }
  const me = await webos.me();
  const args = await webos.args();
  const cpu = h('span', {}, '—');
  const mem = h('span', {}, '—');
  const files = h('span', {}, '…');
  const log = h('ul', { class: 'log' });

  root.append(
    h('h1', {}, '🛸 TigoWebOS'),
    h('p', { class: 'muted' }, '網頁作業系統'),
    h(
      'table',
      {},
      row('使用者', me.user_id),
      row('群組', me.groups.join(', ') || '—'),
      row('管理員', me.is_admin ? '是' : '否'),
      row('CPU', cpu),
      row('記憶體', mem),
      row('user:/ 項目數', files),
      args.path ? row('開啟的檔案', args.path) : '',
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'button', onclick: () => void webos.launch('about') }, '開新視窗'),
      h('button', { type: 'button', onclick: () => void webos.notify('來自 App 的通知', `${me.user_id} 按下了按鈕`) }, '發送通知'),
      h('button', { type: 'button', onclick: () => void webos.setTitle(`關於 WebOS — ${new Date().toLocaleTimeString()}`) }, '更新標題'),
      h('button', { type: 'button', onclick: () => void webos.close() }, '關閉'),
    ),
    h('h2', {}, '即時檔案事件'),
    log,
  );

  webos.fs
    .list('user:/')
    .then((l) => (files.textContent = String(l.length)))
    .catch((e: Error) => (files.textContent = e.message));

  webos.on('sys', (d) => {
    const s = d as { cpu_percent: number; memory: { used_bytes: number; total_bytes: number } };
    cpu.textContent = `${s.cpu_percent.toFixed(1)}%`;
    mem.textContent = `${(s.memory.used_bytes / 2 ** 30).toFixed(2)} / ${(s.memory.total_bytes / 2 ** 30).toFixed(2)} GiB`;
  });
  webos.on('fs', (d) => {
    const ev = d as { type: string; path: string; user_id: string };
    log.prepend(h('li', {}, `${new Date().toLocaleTimeString()}  ${ev.type}  ${ev.path}  (${ev.user_id})`));
    while (log.childElementCount > 10) log.lastElementChild?.remove();
  });
}

main().catch((e: Error) => root.append(h('p', { class: 'error' }, e.message)));
