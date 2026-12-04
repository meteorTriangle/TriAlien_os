// 服務管理員（R7，僅 admin）：服務列表、狀態、記憶體／CPU、日誌；手動啟動／停止／重新啟動；
// 切換啟動方式與閒置逾時（service-manager 會保存，重啟後仍有效）；記憶體預算使用量。
import './style.css';
import { alertDialog, confirmDialog, promptDialog } from '../shared/dialog';
import { clear, h } from '../../src/dom';
import {
  ApiError,
  CORE_SERVICES,
  START_MODES,
  ServicesApi,
  actionsFor,
  budgetPercent,
  isAdminView,
  idleText,
  memoryText,
  sortServices,
  stateLabel,
  stopWarning,
  validateIdle,
  type Service,
  type ServiceList,
} from './model';

const POLL_MS = 2000;
const api = new ServicesApi();
const app = document.getElementById('app')!;

let selected: string | null = null;
let busy = new Set<string>(); // 正在執行動作的服務
let last: ServiceList | null = null;
let timer: number | undefined;
let stopped = false;

const budgetText = h('span', { class: 'budget-text' });
const budgetFill = h('div', { class: 'fill' });
const budgetBar = h('div', { class: 'bar', role: 'meter', 'aria-label': '記憶體預算' }, budgetFill);
const status = h('span', {}, '載入中…');
const tbody = h('tbody');
const logTitle = h('span', { class: 'log-title' }, '日誌');
const logPre = h('pre', { class: 'logs', tabindex: 0 }, '選擇一個服務以檢視日誌。');
const logRefresh = h('button', { type: 'button', disabled: true, onclick: () => void loadLogs() }, '重新整理');

app.append(
  h('div', { class: 'toolbar' },
    h('strong', {}, '服務管理員'),
    h('span', { class: 'grow' }),
    h('span', { class: 'budget' }, '記憶體預算', budgetBar, budgetText),
    h('button', { type: 'button', onclick: () => void refresh() }, '重新整理'),
  ),
  h('div', { class: 'split' },
    h('div', { class: 'scroll' },
      h('table', { class: 'svc' },
        h('thead', {},
          h('tr', {},
            h('th', {}, '服務'), h('th', {}, '狀態'), h('th', {}, '啟動方式'), h('th', {}, '閒置逾時'),
            h('th', { class: 'num' }, '記憶體'), h('th', { class: 'num' }, 'CPU'), h('th', { class: 'num' }, '租約'),
            h('th', { class: 'num' }, '重啟'), h('th', {}, '操作'),
          ),
        ),
        tbody,
      ),
    ),
    h('section', { class: 'logpane' },
      h('div', { class: 'toolbar' }, logTitle, h('span', { class: 'grow' }), logRefresh),
      logPre,
    ),
  ),
  h('div', { class: 'statusbar' }, status),
);

function errText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return '只有管理員可以使用服務管理員';
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

async function act(s: Service, fn: () => Promise<unknown>) {
  busy.add(s.id);
  render();
  try {
    await fn();
  } catch (e) {
    await alertDialog('操作失敗', `${s.display_name}：${errText(e)}`);
  } finally {
    busy.delete(s.id);
    await refresh();
  }
}

async function onStop(s: Service) {
  if (!(await confirmDialog('停止服務', stopWarning(s), '停止', true))) return;
  await act(s, () => api.control(s.id, 'stop'));
}

async function onRestart(s: Service) {
  const warn = CORE_SERVICES.has(s.id) ? '\n重新啟動期間檔案或背景任務會短暫無法使用。' : '';
  if (!(await confirmDialog('重新啟動服務', `確定要重新啟動「${s.display_name}」？${warn}`, '重新啟動'))) return;
  await act(s, () => api.control(s.id, 'restart'));
}

async function onMode(s: Service, sel: HTMLSelectElement) {
  const mode = sel.value;
  if (mode === s.start_mode) return;
  if (CORE_SERVICES.has(s.id) && mode !== 'always') {
    const ok = await confirmDialog('變更啟動方式', `「${s.display_name}」是系統運作必需的服務，建議維持「常駐」。仍要變更嗎？`, '變更', true);
    if (!ok) {
      sel.value = s.start_mode ?? '';
      return;
    }
  }
  await act(s, () => api.setPolicy(s.id, { start_mode: mode }));
}

async function onIdle(s: Service) {
  const v = await promptDialog('閒置逾時', `「${s.display_name}」沒有任何使用者後，經過多久自動停止（例如 90s、5m、1h）。`, s.idle_timeout ?? '', {
    validate: validateIdle,
  });
  if (v === null || v.trim() === s.idle_timeout) return;
  await act(s, () => api.setPolicy(s.id, { idle_timeout: v.trim() }));
}

function select(id: string) {
  selected = id;
  render();
  void loadLogs();
}

async function loadLogs() {
  const id = selected;
  if (!id) return;
  const s = last?.services.find((x) => x.id === id);
  logTitle.textContent = `日誌：${s?.display_name ?? id}`;
  logRefresh.disabled = false;
  try {
    const lines = await api.logs(id);
    if (selected !== id) return;
    logPre.textContent = lines.length ? lines.join('\n') : '（沒有輸出）';
    logPre.scrollTop = logPre.scrollHeight;
  } catch (e) {
    if (selected === id) logPre.textContent = `無法讀取日誌：${errText(e)}`;
  }
}

function row(s: Service): HTMLTableRowElement {
  const st = stateLabel(s.state);
  const a = actionsFor(s);
  const isBusy = busy.has(s.id);
  const mode = h('select', { 'aria-label': `${s.display_name} 的啟動方式`, disabled: isBusy, onchange: () => void onMode(s, mode) },
    ...START_MODES.map((m) => h('option', { value: m.value, selected: m.value === s.start_mode }, m.label)),
  );
  const idleBtn = h('button', { type: 'button', class: 'link', disabled: isBusy || s.start_mode !== 'on_demand', title: '變更閒置逾時', onclick: () => void onIdle(s) }, idleText(s));
  const tr = h('tr', { class: s.id === selected ? 'sel' : '', onclick: (ev: MouseEvent) => {
    if ((ev.target as HTMLElement).closest('button, select')) return;
    select(s.id);
  } },
    h('td', {},
      h('div', { class: 'name' }, s.display_name),
      h('div', { class: 'id' }, s.id, s.pid ? ` · PID ${s.pid}` : '', s.depends_on?.length ? ` · 依賴 ${s.depends_on.join('、')}` : ''),
      s.last_error && s.state === 'failed' ? h('div', { class: 'err' }, s.last_error) : null,
    ),
    h('td', {}, h('span', { class: `badge ${st.tone}` }, st.text)),
    h('td', {}, mode),
    h('td', {}, idleBtn),
    h('td', { class: 'num' }, memoryText(s)),
    h('td', { class: 'num' }, s.pid && s.cpu_percent !== undefined ? `${s.cpu_percent.toFixed(1)}%` : '—'),
    h('td', { class: 'num' }, String(s.leases ?? 0)),
    h('td', { class: 'num' }, String(s.restarts ?? 0)),
    h('td', {},
      h('div', { class: 'ops' },
        h('button', { type: 'button', disabled: isBusy || !a.start, onclick: () => void act(s, () => api.control(s.id, 'start')) }, '啟動'),
        h('button', { type: 'button', disabled: isBusy || !a.stop, onclick: () => void onStop(s) }, '停止'),
        h('button', { type: 'button', disabled: isBusy || !a.restart, onclick: () => void onRestart(s) }, '重新啟動'),
        h('button', { type: 'button', onclick: () => select(s.id) }, '日誌'),
      ),
    ),
  );
  return tr;
}

function render() {
  if (!last) return;
  // 下拉選單開啟中時不重繪，避免選單被關閉
  if (document.activeElement instanceof HTMLSelectElement && tbody.contains(document.activeElement)) return;
  clear(tbody);
  for (const s of sortServices(last.services)) tbody.append(row(s));
  const p = budgetPercent(last);
  const used = (last.memory_in_use_mb ?? 0).toFixed(0);
  if (p === null) {
    budgetFill.style.width = '0%';
    budgetText.textContent = `${used} MB（不限制）`;
  } else {
    budgetFill.style.width = `${p.toFixed(1)}%`;
    budgetFill.classList.toggle('hot', p >= 90);
    budgetFill.classList.toggle('warm', p >= 75 && p < 90);
    budgetText.textContent = `${used} / ${last.memory_budget_mb} MB`;
  }
  const running = last.services.filter((s) => s.pid).length;
  status.textContent = `${last.services.length} 個服務，${running} 個執行中 · 每 ${POLL_MS / 1000} 秒更新`;
}

async function refresh() {
  try {
    const l = await api.list();
    if (!isAdminView(l)) {
      // 一般使用者（直接開啟網址）：伺服器只給有限的欄位，所有管理端點也會回 403。
      window.clearTimeout(timer);
      clear(app);
      app.append(h('div', { class: 'denied' }, '只有管理員可以使用服務管理員。'));
      stopped = true;
      return;
    }
    last = l;
    render();
  } catch (e) {
    status.textContent = `無法取得服務列表：${errText(e)}`;
  }
}

function schedule() {
  window.clearTimeout(timer);
  if (document.hidden || stopped) return;
  timer = window.setTimeout(async () => {
    await refresh();
    schedule();
  }, POLL_MS);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void refresh();
  schedule();
});

void refresh().then(schedule);
