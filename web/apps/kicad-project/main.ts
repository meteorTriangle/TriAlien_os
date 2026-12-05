// KiCad 專案管理員：以 .kicad_pro 開啟整個專案（左側專案樹、右側啟動各編輯器、下方製造輸出），
// 對應 KiCad 的主視窗。桌面上的「KiCad」只有這一個入口，原理圖／符號編輯器由這裡（或檔案關聯）開啟。
import './style.css';
import type { FileInfo, JobInfo } from '../../src/api';
import { fsApi } from '../../src/api';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { formatBytes } from '../../src/lib/format';
import { baseName, parentOf } from '../../src/lib/paths';
import { onReadOnlyVolume, projectManagerTitle } from '@webos/kicad-ui';
import { WebOS } from '../../src/sdk/client';
import { KIND_LABELS, defaultOutputDir, discoverHierarchy, jobText, parseExportResult, violationsText, type ExportKind } from '../kicad/model';
import { KIND_ICON, openerFor, parseRecent, projectTools, projectTree, pushRecent, resolveProject, stemOf, type KiProject, type TreeItem } from './model';

const RECENT_KEY = 'kicad-project.recent';

const webos = new WebOS();
const app = document.getElementById('app')!;

let project: KiProject | null = null;
let files: FileInfo[] = [];
let missing: string[] = [];
let jobId: string | null = null;
let edaReady: boolean | null = null;
let selected = '';

const status = h('span', { class: 'grow' });
const treeEl = h('ul', { class: 'tree', role: 'tree', 'aria-label': '專案檔案' });
const toolsEl = h('div', { class: 'tools' });
const targetSel = h('select', { 'aria-label': '輸出的檔案' });
const kindSel = h('select', { 'aria-label': '輸出種類' });
const exportBtn = h('button', { class: 'primary', type: 'button', onclick: () => void startExport() }, '產生');
const cancelBtn = h('button', { type: 'button', hidden: true, onclick: () => void cancelExport() }, '取消');
const progress = h('progress', { max: 100, value: 0, hidden: true });
const result = h('div', { class: 'result', hidden: true });

function setStatus(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function loadRecent(): string[] {
  try {
    return parseRecent(localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}

function saveRecent(list: string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // 無法儲存（隱私模式等）：只是少了最近清單
  }
}

/** 以 KiCad 對應的編輯器開啟；不是 KiCad 檔案時交給系統預設。 */
async function openItem(item: Pick<TreeItem, 'path' | 'kind' | 'isDir'>): Promise<void> {
  try {
    if (item.isDir) return void (await webos.launch('files', { path: item.path }));
    if (item.kind === 'pro') return;
    const appId = openerFor(item.kind);
    await (appId ? webos.launch(appId, { path: item.path }) : webos.openFile(item.path));
  } catch (e) {
    setStatus(`無法開啟 ${baseName(item.path)}：${errorText(e)}`, true);
  }
}

function renderTree(): void {
  clear(treeEl);
  if (!project) return;
  for (const it of projectTree(project, files, hierarchy)) {
    const li = h(
      'li',
      {
        role: 'treeitem',
        tabindex: 0,
        class: it.path === selected ? 'sel' : '',
        title: it.path,
        onclick: () => {
          selected = it.path;
          for (const el of treeEl.querySelectorAll('.sel')) el.classList.remove('sel');
          li.classList.add('sel');
        },
        ondblclick: () => void openItem(it),
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Enter') void openItem(it);
        },
      },
      h('span', { class: 'icon' }, KIND_ICON[it.kind]),
      h('span', { class: 'label' }, it.name),
    );
    li.style.paddingLeft = `${8 + it.depth * 16}px`; // CSP 禁止 style 屬性，用 CSSOM
    treeEl.append(li);
  }
}

function renderTools(): void {
  clear(toolsEl);
  if (!project) return;
  for (const t of projectTools(project, files)) {
    const enabled = !!t.appId && !!t.path;
    toolsEl.append(
      h(
        'button',
        {
          type: 'button',
          class: 'tool',
          disabled: !enabled,
          title: t.note ?? t.label,
          onclick: () => {
            if (t.appId && t.path) void webos.launch(t.appId, { path: t.path }).catch((e) => setStatus(errorText(e), true));
          },
        },
        h('span', { class: 'tool-icon' }, t.icon),
        h('span', { class: 'tool-label' }, t.label),
        t.note ? h('span', { class: 'tool-note' }, t.note) : null,
      ),
    );
  }
}

// ---- 製造輸出（kicad-cli，經 eda-service 的背景任務） ----

function exportTargets(): { path: string; type: 'sch' | 'pcb' }[] {
  if (!project) return [];
  const out: { path: string; type: 'sch' | 'pcb' }[] = [];
  if (project.sch) out.push({ path: project.sch, type: 'sch' });
  if (project.pcb) out.push({ path: project.pcb, type: 'pcb' });
  return out;
}

function fillKinds(): void {
  const t = exportTargets().find((x) => x.path === targetSel.value)?.type;
  clear(kindSel);
  for (const k of t ? KIND_LABELS[t] : []) kindSel.append(h('option', { value: k.kind }, k.label));
  exportBtn.disabled = !t || edaReady === false || jobId !== null;
}

function setBusy(busy: boolean): void {
  exportBtn.disabled = busy || edaReady === false || exportTargets().length === 0;
  targetSel.disabled = kindSel.disabled = busy;
  cancelBtn.hidden = !busy;
  progress.hidden = !busy;
}

async function startExport(): Promise<void> {
  const t = exportTargets().find((x) => x.path === targetSel.value);
  if (!t) return;
  clear(result);
  result.hidden = true;
  setBusy(true);
  progress.removeAttribute('value');
  setStatus('提交輸出任務…');
  try {
    const job = await webos.jobs.submit('eda.export', { input: t.path, kind: kindSel.value as ExportKind });
    jobId = job.id;
    onJob(job);
  } catch (e) {
    jobId = null;
    setBusy(false);
    setStatus(`無法提交任務：${errorText(e)}`, true);
  }
}

async function cancelExport(): Promise<void> {
  if (!jobId) return;
  cancelBtn.disabled = true;
  try {
    await webos.jobs.cancel(jobId);
  } catch (e) {
    setStatus(`無法取消：${errorText(e)}`, true);
  } finally {
    cancelBtn.disabled = false;
  }
}

function onJob(j: JobInfo): void {
  if (j.id !== jobId || j.type !== 'eda.export') return;
  setStatus(jobText(j), j.state === 'failed');
  if (j.state === 'running') progress.value = Math.round(j.progress * 100);
  if (j.state !== 'succeeded' && j.state !== 'failed' && j.state !== 'canceled') return;
  jobId = null;
  setBusy(false);
  if (j.state === 'succeeded') showResult(j.result);
  void refreshFiles();
}

function showResult(raw: unknown): void {
  const r = parseExportResult(raw);
  clear(result);
  if (!r) return;
  const summary = violationsText(r);
  const dir = r.outputs[0] ? r.outputs[0].path.replace(/\/[^/]*$/, '') : defaultOutputDir(targetSel.value);
  result.append(
    h(
      'div',
      { class: 'result-head' },
      h('strong', {}, `${r.outputs.length} 個檔案`),
      summary ? h('span', { class: r.violations > 0 ? 'error' : 'ok' }, summary) : null,
      h('span', { class: 'grow' }),
      h('button', { type: 'button', onclick: () => void webos.launch('files', { path: dir }) }, '在檔案管理員中開啟'),
    ),
    h(
      'ul',
      {},
      ...r.outputs.map((o) =>
        h(
          'li',
          {},
          h('a', { href: fsApi.downloadUrl(o.path), download: baseName(o.path) }, baseName(o.path)),
          h('span', { class: 'muted' }, ` ${formatBytes(o.size)} `),
          o.path.toLowerCase().endsWith('.pdf') ? h('button', { type: 'button', class: 'link-btn', onclick: () => void webos.openFile(o.path) }, '預覽') : null,
        ),
      ),
    ),
  );
  result.hidden = false;
}

async function checkEda(): Promise<void> {
  try {
    const resp = await fetch('/api/eda/info', { credentials: 'same-origin' });
    if (!resp.ok) throw new Error(((await resp.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${resp.status}`);
    const info = (await resp.json()) as { kicad_cli_available: boolean; kicad_cli_version: string };
    edaReady = info.kicad_cli_available;
    if (!edaReady) setStatus('伺服器沒有安裝 kicad-cli，無法產生製造輸出', true);
  } catch (e) {
    edaReady = false;
    setStatus(`製造輸出服務無法使用：${errorText(e)}`, true);
  }
  fillKinds();
}

// ---- 專案載入 ----

let hierarchy: string[] = [];

async function refreshFiles(): Promise<void> {
  if (!project) return;
  try {
    files = await webos.fs.list(project.dir);
  } catch (e) {
    setStatus(`無法讀取專案資料夾：${errorText(e)}`, true);
    return;
  }
  project = resolveProject(project.pro ?? project.sch ?? project.pcb ?? project.dir, files);
  renderTree();
  renderTools();
}

async function loadProject(path: string): Promise<void> {
  try {
    files = await webos.fs.list(parentOf(path));
  } catch (e) {
    app.append(h('div', { class: 'empty error' }, `無法讀取專案資料夾：${errorText(e)}`));
    return;
  }
  project = resolveProject(path, files);
  if (project.sch) {
    try {
      const r = await discoverHierarchy(project.sch, (p) => webos.fs.readText(p));
      hierarchy = r.schematics;
      missing = r.missing;
    } catch (e) {
      setStatus(errorText(e), true);
    }
  }
  if (project.pro) saveRecent(pushRecent(loadRecent(), project.pro));
  const writable = await webos.fs
    .volumes()
    .then((vs) => new Set(vs.filter((v) => v.writable).map((v) => v.name)))
    .catch(() => null);
  void webos.setTitle(projectManagerTitle({ project: project.pro ?? project.name, readOnly: !!writable && onReadOnlyVolume(project.dir, writable) })).catch(() => undefined);
  buildUI();
  webos.on('job', (data) => onJob(data as JobInfo));
  webos.on('fs', () => void refreshFiles());
  void checkEda();
}

function buildUI(): void {
  if (!project) return;
  const targets = exportTargets();
  for (const t of targets) targetSel.append(h('option', { value: t.path }, baseName(t.path)));
  targetSel.addEventListener('change', fillKinds);
  fillKinds();
  renderTree();
  renderTools();
  app.append(
    h(
      'div',
      { class: 'toolbar' },
      h('span', { class: 'name' }, `📦 ${project.name}`),
      h('span', { class: 'muted path' }, project.dir),
      missing.length ? h('span', { class: 'warn-chip', title: missing.join('\n') }, `缺少 ${missing.length} 個子圖`) : null,
      h('span', { class: 'grow' }),
      h('button', { type: 'button', title: '重新整理', onclick: () => void refreshFiles() }, '↻'),
      h('button', { type: 'button', title: '開啟所在的資料夾', onclick: () => void webos.launch('files', { path: project!.dir }) }, '📁'),
    ),
    h(
      'div',
      { class: 'body' },
      h('aside', { class: 'side' }, h('div', { class: 'side-head' }, '專案檔案'), treeEl),
      h(
        'section',
        { class: 'main' },
        toolsEl,
        h(
          'div',
          { class: 'fab' },
          h('div', { class: 'fab-head' }, '製造輸出'),
          targets.length
            ? h('div', { class: 'fab-row' }, targetSel, kindSel, exportBtn, cancelBtn)
            : h('div', { class: 'muted' }, '專案沒有原理圖或電路板'),
          progress,
          result,
        ),
      ),
    ),
    h('div', { class: 'statusbar' }, status),
  );
  setBusy(false);
}

function showWelcome(): void {
  const recent = loadRecent();
  app.append(
    h(
      'div',
      { class: 'welcome' },
      h('h1', {}, 'KiCad'),
      h('p', { class: 'muted' }, '在檔案管理員中雙擊 .kicad_pro 開啟專案。'),
      recent.length
        ? h(
            'div',
            { class: 'recent' },
            h('div', { class: 'side-head' }, '最近開啟的專案'),
            h(
              'ul',
              {},
              ...recent.map((p) =>
                h(
                  'li',
                  {},
                  h(
                    'button',
                    { type: 'button', class: 'recent-item', title: p, onclick: () => void webos.launch('kicad', { path: p }).then(() => webos.close()).catch((e) => setStatus(errorText(e), true)) },
                    h('span', {}, `📦 ${stemOf(p)}`),
                    h('span', { class: 'muted' }, p),
                  ),
                ),
              ),
            ),
          )
        : null,
      h('button', { type: 'button', onclick: () => void webos.launch('files', {}) }, '開啟檔案管理員'),
    ),
    h('div', { class: 'statusbar' }, status),
  );
}

async function main(): Promise<void> {
  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  const path = args.path ?? '';
  if (!/\.kicad_(pro|sch|pcb)$/i.test(path)) return showWelcome();
  await loadProject(path);
}

main().catch((e: unknown) => {
  clear(app);
  app.append(h('div', { class: 'empty error' }, `無法開啟專案：${errorText(e)}`));
});
