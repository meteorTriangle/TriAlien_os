// KiCad 檢視器：以 KiCanvas（MIT）檢視 .kicad_sch／.kicad_pcb／.kicad_pro，並以背景任務（eda-service 的 kicad-cli）匯出。
// KiCanvas 以 <kicanvas-embed> 載入；檔名解析交給 custom_resolver，只會讀取同一個專案資料夾內的檔案。
import './style.css';
import { fsApi, type JobInfo } from '../../src/api';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { formatBytes } from '../../src/lib/format';
import { baseName, joinPath, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import {
  KIND_LABELS,
  defaultOutputDir,
  discoverHierarchy,
  docType,
  exportTargets,
  findProject,
  jobText,
  parseExportResult,
  resolverFor,
  viewSources,
  violationsText,
  type ExportKind,
  type Project,
} from './model';

const KICANVAS_SRC = '/vendor/kicanvas/kicanvas.js';
const LOAD_TIMEOUT_MS = 20_000;

const webos = new WebOS();
const app = document.getElementById('app')!;

let path = '';
let project: Project;
let jobId: string | null = null;
let edaReady: boolean | null = null;

const stage = h('div', { class: 'stage' });
const status = h('span', { class: 'grow' });
const targetSel = h('select', { 'aria-label': '匯出的檔案' });
const kindSel = h('select', { 'aria-label': '匯出種類' });
const exportBtn = h('button', { class: 'primary', type: 'button', onclick: () => void startExport() }, '匯出');
const cancelBtn = h('button', { type: 'button', hidden: true, onclick: () => void cancelExport() }, '取消');
const progress = h('progress', { max: 100, value: 0, hidden: true });
const result = h('div', { class: 'result', hidden: true });

function setStatus(text: string, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function loadKiCanvas(): Promise<void> {
  if (customElements.get('kicanvas-embed')) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('載入 KiCanvas 逾時')), LOAD_TIMEOUT_MS);
    const script = h('script', { type: 'module', src: KICANVAS_SRC });
    script.addEventListener('error', () => (clearTimeout(timer), reject(new Error('無法載入 KiCanvas'))));
    customElements.whenDefined('kicanvas-embed').then(() => (clearTimeout(timer), resolve()));
    document.head.append(script);
  });
}

async function mountViewer() {
  clear(stage);
  stage.append(h('div', { class: 'empty' }, '載入檢視器…'));
  try {
    await loadKiCanvas();
  } catch (e) {
    clear(stage);
    stage.append(h('div', { class: 'empty error' }, errorText(e)), h('button', { type: 'button', onclick: () => void mountViewer() }, '重試'));
    return;
  }
  const embed = document.createElement('kicanvas-embed') as HTMLElement & { custom_resolver: unknown };
  embed.setAttribute('controls', 'full');
  embed.custom_resolver = resolverFor(project.dir);
  const sources = viewSources(path, project);
  if (sources.length === 1) {
    embed.setAttribute('src', sources[0]!);
  } else {
    for (const s of sources) {
      if (s.includes('/')) {
        const text = await webos.fs.readText(joinPath(project.dir, s));
        embed.append(h('kicanvas-source' as 'div', { name: s }, text));
      } else {
        embed.append(h('kicanvas-source' as 'div', { src: s }));
      }
    }
  }
  clear(stage);
  stage.append(embed);
}

function fillKinds() {
  const t = exportTargets(project).find((x) => x.path === targetSel.value)?.type;
  clear(kindSel);
  for (const k of t ? KIND_LABELS[t] : []) kindSel.append(h('option', { value: k.kind }, k.label));
  exportBtn.disabled = !t || edaReady === false;
}

function setBusy(busy: boolean) {
  exportBtn.disabled = busy || edaReady === false || exportTargets(project).length === 0;
  targetSel.disabled = kindSel.disabled = busy;
  cancelBtn.hidden = !busy;
  progress.hidden = !busy;
}

async function startExport() {
  const t = exportTargets(project).find((x) => x.path === targetSel.value);
  if (!t) return;
  clear(result);
  result.hidden = true;
  setBusy(true);
  progress.removeAttribute('value');
  setStatus('提交匯出任務…');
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

async function cancelExport() {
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

function onJob(j: JobInfo) {
  if (j.id !== jobId || j.type !== 'eda.export') return;
  setStatus(jobText(j), j.state === 'failed');
  if (j.state === 'running') progress.value = Math.round(j.progress * 100);
  if (j.state !== 'succeeded' && j.state !== 'failed' && j.state !== 'canceled') return;
  jobId = null;
  setBusy(false);
  if (j.state === 'succeeded') showResult(j.result);
}

function showResult(raw: unknown) {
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

async function checkEda() {
  try {
    const resp = await fetch('/api/eda/info', { credentials: 'same-origin' });
    if (!resp.ok) throw new Error((await resp.json().catch(() => ({})) as { error?: string }).error ?? `HTTP ${resp.status}`);
    const info = (await resp.json()) as { kicad_cli_available: boolean; kicad_cli_version: string };
    edaReady = info.kicad_cli_available;
    setStatus(edaReady ? `kicad-cli ${info.kicad_cli_version}` : '伺服器沒有安裝 kicad-cli，無法匯出（仍可檢視）', !edaReady);
  } catch (e) {
    edaReady = false;
    setStatus(`匯出服務無法使用：${errorText(e)}`, true);
  }
  fillKinds();
}

function buildUI() {
  const targets = exportTargets(project);
  for (const t of targets) targetSel.append(h('option', { value: t.path }, baseName(t.path)));
  targetSel.addEventListener('change', fillKinds);
  fillKinds();
  app.append(
    h(
      'div',
      { class: 'toolbar' },
      h('span', { class: 'name' }, baseName(path)),
      project.schematics && project.schematics.length > 1
        ? h('span', { class: 'hierarchy-summary', title: project.missingSheets?.join('\n') }, `${project.schematics.length} 張階層圖`)
        : null,
      project.missingSheets?.length ? h('span', { class: 'hierarchy-warning', title: project.missingSheets.join('\n') }, `缺少 ${project.missingSheets.length} 個子圖`) : null,
      h('span', { class: 'grow' }),
      targets.length ? h('span', { class: 'muted' }, '匯出：') : null,
      targets.length ? targetSel : null,
      targets.length ? kindSel : null,
      targets.length ? exportBtn : null,
      cancelBtn,
      h('button', { type: 'button', title: '開啟所在的資料夾', onclick: () => void webos.launch('files', { path: project.dir }) }, '📁'),
    ),
    progress,
    stage,
    result,
    h('div', { class: 'statusbar' }, status),
  );
  setBusy(false);
}

async function main() {
  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  path = args.path ?? '';
  if (!path || !docType(path)) {
    app.append(h('div', { class: 'empty' }, '請在檔案管理員中雙擊 .kicad_sch、.kicad_pcb 或 .kicad_pro 檔案開啟。'));
    return;
  }
  void webos.setTitle(`KiCad — ${baseName(path)}`).catch(() => undefined);
  const siblings = await webos.fs.list(parentOf(path)).catch(() => []);
  project = findProject(path, siblings);
  if (docType(path) === 'sch' || (docType(path) === 'pro' && project.sch)) {
    try {
      const hierarchy = await discoverHierarchy(project.sch ?? path, (p) => webos.fs.readText(p));
      project.schematics = hierarchy.schematics;
      project.missingSheets = hierarchy.missing;
    } catch (e) {
      app.append(h('div', { class: 'empty error' }, `無法載入階層式原理圖：${errorText(e)}`));
      return;
    }
  }
  buildUI();
  webos.on('job', (data) => onJob(data as JobInfo));
  void mountViewer();
  void checkEda();
}

void main();
