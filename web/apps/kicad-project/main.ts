// KiCad 專案管理員：以 .kicad_pro 開啟整個專案（選單列、工具列、左側專案樹、右側啟動各編輯器、下方製造輸出），
// 對應 KiCad 的主視窗。桌面上的「KiCad」只有這一個入口，原理圖／符號編輯器由這裡（或檔案關聯）開啟。
import '@webos/kicad-ui/style.css';
import './style.css';
import type { FileInfo, JobInfo } from '../../src/api';
import { fsApi } from '../../src/api';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { formatBytes } from '../../src/lib/format';
import { baseName, joinPath, parentOf } from '../../src/lib/paths';
import {
  ActionManager,
  ChoiceCtrl,
  KICAD10_HOTKEYS,
  KICAD_MENUS,
  KICAD_MENU_ACTIONS,
  KICAD_SCOPES,
  KICAD_TOOLBAR,
  KiDialog,
  MenuBar,
  KICAD_RECENT_KEY,
  TextCtrl,
  Toolbar,
  commonPrefsStore,
  fileDialog,
  formGrid,
  implementHotkeyDialogs,
  kdLabel,
  kicadIncludes,
  onReadOnlyVolume,
  projectManagerTitle,
  type DynamicItem,
  type FileDialogFs,
  type FileFilter,
  type MenuEntry,
} from '@webos/kicad-ui';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';
import { KIND_LABELS, defaultOutputDir, discoverHierarchy, jobText, parseExportResult, violationsText, type ExportKind } from '../kicad/model';
import { KIND_ICON, RECENT_MAX, classify, openerFor, parseRecent, projectTools, projectTree, pushRecent, resolveProject, stemOf, type KiProject, type TreeItem } from './model';
import { defaultPrl, parsePrl, serializePrl, type KicadPrl } from './prl';
import { PROJECT_TEMPLATES, generateProjectFiles } from './templates';
import { createZip, extractZip } from '@webos/kicad-ui';
import { BUILTIN_PATH_VARS, LIB_KINDS, configurePaths, manageLibTables, readUserPathVars } from './libmgr';

const RECENT_KEY = KICAD_RECENT_KEY;
const PRO_FILTER: FileFilter = { label: 'KiCad Project Files (*.kicad_pro)', patterns: ['*.kicad_pro'] };
const ZIP_FILTER: FileFilter = { label: 'ZIP Archives (*.zip)', patterns: ['*.zip'] };

const webos = new WebOS();
const app = document.getElementById('app')!;

let project: KiProject | null = null;
let prl: KicadPrl | null = null;
let files: FileInfo[] = [];
let missing: string[] = [];
let hierarchy: string[] = [];
let jobId: string | null = null;
let edaReady: boolean | null = null;
let selected = '';
let fileClip: { mode: 'cut' | 'copy'; path: string } | null = null;
let dialogOpen = false;
let actions!: ActionManager;
let menuBar!: MenuBar;
let toolbar!: Toolbar;

const status = h('span', { class: 'grow' });
const treeEl = h('ul', { class: 'tree', role: 'tree', 'aria-label': '專案檔案' });
const toolsEl = h('div', { class: 'tools' });
const targetSel = h('select', { 'aria-label': '輸出的檔案' });
const kindSel = h('select', { 'aria-label': '輸出種類' });
const exportBtn = h('button', { class: 'primary', type: 'button', onclick: () => void startExport() }, '產生');
const cancelBtn = h('button', { type: 'button', hidden: true, onclick: () => void cancelExport() }, '取消');
const progress = h('progress', { max: 100, value: 0, hidden: true });
const result = h('div', { class: 'result', hidden: true });
const bodyHost = h('div', { class: 'pm-host' });

function setStatus(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle('error', error);
}

/** Preferences › Common 的 File history size。 */
let recentMax = RECENT_MAX;

function loadRecent(): string[] {
  try {
    return parseRecent(localStorage.getItem(RECENT_KEY), recentMax);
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

function dialogFs(): FileDialogFs {
  return webos.fs;
}

function prlPathFor(p: KiProject): string {
  return joinPath(p.dir, `${p.name}.kicad_prl`);
}

async function loadPrl(p: KiProject): Promise<void> {
  const path = prlPathFor(p);
  try {
    const raw = await webos.fs.readText(path);
    prl = parsePrl(raw, baseName(path));
  } catch {
    prl = defaultPrl(baseName(path));
  }
}

async function savePrl(): Promise<void> {
  if (!project || !prl) return;
  const path = prlPathFor(project);
  try {
    const writable = await webos.fs
      .volumes()
      .then((vs) => new Set(vs.filter((v) => v.writable).map((v) => v.name)))
      .catch(() => null);
    if (writable && onReadOnlyVolume(project.dir, writable)) return;
    await webos.fs.write(path, serializePrl(prl), true);
  } catch {
    // 唯讀磁碟或無權限時靜默略過
  }
}

function dynamicMenu(path: string): DynamicItem | undefined {
  if (path.startsWith('File/Open Recent/')) {
    const label = path.slice('File/Open Recent/'.length);
    if (label === '(Empty)') return { run: () => undefined, enabled: false };
    const target = loadRecent().find((p) => `${stemOf(p)} (${p})` === label);
    if (target) return { run: () => void openProjectPath(target), enabled: true };
    return { run: () => undefined, enabled: false };
  }
  switch (path) {
    case 'File/Open Demo Project':
      return { run: () => void openDemoProject(), enabled: true };
    case 'File/Close Project':
      return { run: () => void closeProject(), enabled: !!project };
    case 'File/Archive Project':
      return { run: () => void archiveProject(), enabled: !!project };
    case 'File/Unarchive Project':
      return { run: () => void unarchiveProject(), enabled: true };
    case 'Tools/Schematic Editor':
      return {
        run: () => {
          if (project?.sch) void webos.launch('schematic', { path: project.sch }).catch((e) => setStatus(errorText(e), true));
        },
        enabled: !!project?.sch,
      };
    case 'Tools/PCB Editor':
      return {
        run: () => {
          void webos.launch('pcb-editor', project?.pcb ? { path: project.pcb } : {}).catch((e) => setStatus(errorText(e), true));
        },
        enabled: true,
      };
    case 'Tools/Edit Local File':
      return { run: () => void editLocalFile(), enabled: true };
    default:
      return undefined;
  }
}

function dynamicSubmenu(path: string): MenuEntry[] | undefined {
  if (path !== 'File/Open Recent') return undefined;
  const recent = loadRecent();
  if (recent.length === 0) return [{ type: 'item', label: '(Empty)', key: '', checkable: false }];
  return recent.map((p) => ({ type: 'item', label: `${stemOf(p)} (${p})`, key: '', checkable: false }));
}

function registerActions(): void {
  const a = (id: string, run: () => void, enabled?: () => boolean) => void actions.implement(id, { run, enabled });
  a('common.Control.new', () => void newProjectDialog());
  a('common.Control.open', () => void openProjectDialog());
  a('common.Control.saveAs', () => void saveProjectAs(), () => !!project);
  a('common.Control.quit', () => void webos.close());

  a('common.Interactive.cut', () => {
    if (!selected || selected === project?.pro) return;
    fileClip = { mode: 'cut', path: selected };
    setStatus(`已剪下 ${baseName(selected)}`);
  }, () => !!project && !!selected && selected !== project.pro);
  a('common.Interactive.copy', () => {
    if (!selected || selected === project?.pro) return;
    fileClip = { mode: 'copy', path: selected };
    setStatus(`已複製 ${baseName(selected)}`);
  }, () => !!project && !!selected && selected !== project.pro);
  a('common.Interactive.paste', () => void pasteFile(), () => !!project && !!fileClip);

  a('common.Control.zoomRedraw', () => void refreshFiles(), () => !!project);
  a('common.Control.openWithTextEditor', () => {
    if (selected) void webos.launch('editor', { path: selected }).catch((e) => setStatus(errorText(e), true));
  }, () => !!selected);
  a('common.Control.openDirectory', () => {
    if (project) void webos.launch('files', { path: project.dir }).catch((e) => setStatus(errorText(e), true));
  }, () => !!project);

  a('common.Control.showSymbolEditor', () => {
    const sym = files.find((f) => !f.is_dir && f.name.toLowerCase().endsWith('.kicad_sym'));
    void webos.launch('symbol-editor', sym ? { path: sym.path } : {}).catch((e) => setStatus(errorText(e), true));
  });
  a('common.Control.showFootprintEditor', () => {
    void webos.launch('footprint-editor', {}).catch((e) => setStatus(errorText(e), true));
  });

  a('common.SuiteControl.about', () => void showAbout());

  const lib = (which: 'sym' | 'fp' | 'dblock') => () => void manageLibraries(which);
  a('common.SuiteControl.showSymbolLibTable', lib('sym'));
  a('common.SuiteControl.showFootprintLibTable', lib('fp'));
  a('common.SuiteControl.showDesignBLockLibTable', lib('dblock'));
  a('common.SuiteControl.configurePaths', () => void runDialog(async () => {
    if (await configurePaths(webos.fs)) setStatus('已更新路徑變數');
  }));
  const web = (id: string, url: string) => a(id, () => void window.open(url, '_blank', 'noopener'));
  web('common.SuiteControl.help', 'https://docs.kicad.org/10.0/en/kicad/kicad.html');
  web('common.SuiteControl.gettingStarted', 'https://docs.kicad.org/10.0/en/getting_started_in_kicad/getting_started_in_kicad.html');
  web('common.SuiteControl.getInvolved', 'https://www.kicad.org/contribute/');
  web('common.SuiteControl.donate', 'https://www.kicad.org/donate/');
  web('common.SuiteControl.reportBug', 'https://gitlab.com/kicad/code/kicad/-/issues/new');
}

async function runDialog(fn: () => Promise<void>): Promise<void> {
  dialogOpen = true;
  try {
    await fn();
  } catch (e) {
    setStatus(errorText(e), true);
  } finally {
    dialogOpen = false;
  }
}

async function manageLibraries(which: 'sym' | 'fp' | 'dblock'): Promise<void> {
  await runDialog(async () => {
    const vars = { ...BUILTIN_PATH_VARS, ...(await readUserPathVars(webos.fs)) };
    if (await manageLibTables(webos.fs, which, project?.dir ?? null, vars)) setStatus(`${LIB_KINDS[which].title} 已更新`);
  });
}

async function editLocalFile(): Promise<void> {
  await runDialog(async () => {
    const path = await fileDialog({
      title: 'Edit Local File',
      mode: 'open',
      fs: dialogFs(),
      dir: project?.dir ?? 'user:/',
      filters: [{ label: 'All Files (*)', patterns: ['*'] }],
      places: [{ label: 'Home', path: 'user:/' }, { label: 'KiCad', path: 'kicad:/' }],
    });
    if (path) await openItem({ path, kind: classify(baseName(path), false), isDir: false });
  });
}

async function showAbout(): Promise<void> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title: 'About KiCad (WebOS)', ok: 'OK', cancel: false });
    d.body.append(
      h('p', {}, 'TriAlien_os WebOS EDA — KiCad 10.0.8 相容專案管理器'),
      h('p', { class: 'muted' }, '原生瀏覽器實作，支援 .kicad_pro / .kicad_sch / .kicad_sym / .kicad_prl 與 kicad-cli 製造輸出。'),
    );
    await d.show();
  } finally {
    dialogOpen = false;
  }
}

async function pasteFile(): Promise<void> {
  if (!project || !fileClip) return;
  const src = fileClip.path;
  let dstName = baseName(src);
  const existing = new Set(files.map((f) => f.name));
  if (existing.has(dstName)) {
    const dot = dstName.lastIndexOf('.');
    const stem = dot > 0 ? dstName.slice(0, dot) : dstName;
    const ext = dot > 0 ? dstName.slice(dot) : '';
    dstName = `${stem}_copy${ext}`;
  }
  const dst = joinPath(project.dir, dstName);
  try {
    if (fileClip.mode === 'cut') {
      await webos.fs.move(src, dst);
      fileClip = null;
    } else {
      await webos.fs.copy(src, dst);
    }
    setStatus(`已貼上 ${dstName}`);
    await refreshFiles();
  } catch (e) {
    setStatus(`貼上失敗：${errorText(e)}`, true);
  }
}

async function newProjectDialog(): Promise<void> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title: 'New Project', ok: 'Create', cancel: 'Cancel' });
    const nameCtrl = new TextCtrl(d, 'new_project');
    const tplCtrl = new ChoiceCtrl(
      d,
      PROJECT_TEMPLATES.map((t) => ({ value: t.id, label: t.name })),
      PROJECT_TEMPLATES[0].id,
    );
    const dirCtrl = new TextCtrl(d, project ? parentOf(project.dir) : 'user:/');
    const browseBtn = h('button', {
      type: 'button',
      onclick: async () => {
        const picked = await fileDialog({ title: '選擇專案父資料夾', mode: 'save', fs: dialogFs(), dir: dirCtrl.value ?? 'user:/', name: 'project', filters: [{ label: 'All Files (*)', patterns: ['*'] }], addExtension: false, places: [{ label: 'Home', path: 'user:/' }] });
        if (picked) dirCtrl.el.value = parentOf(picked);
      },
    }, '瀏覽…');
    const dirRow = h('div', {}, dirCtrl.el, browseBtn);
    dirRow.style.display = 'flex';
    dirRow.style.gap = '6px';
    dirRow.style.alignItems = 'center';
    d.body.append(formGrid(
      'auto 1fr',
      kdLabel('Project name:'), nameCtrl.el,
      kdLabel('Template:'), tplCtrl.el,
      kdLabel('Parent folder:'), dirRow,
    ));
    const ok = await d.show();
    if (!ok) return;
    const name = (nameCtrl.value ?? '').trim().replace(/[/\\:*?"<>|]/g, '_');
    const tplId = tplCtrl.value ?? PROJECT_TEMPLATES[0].id;
    const folder = (dirCtrl.value ?? '').trim() || 'user:/';
    if (!name) return;
    const projDir = joinPath(folder, name);
    await webos.fs.mkdir(projDir);
    const generated = generateProjectFiles(name, tplId);
    for (const [fname, content] of Object.entries(generated)) {
      await webos.fs.write(joinPath(projDir, fname), content, true);
    }
    await openProjectPath(joinPath(projDir, `${name}.kicad_pro`));
  } catch (e) {
    setStatus(`建立專案失敗：${errorText(e)}`, true);
  } finally {
    dialogOpen = false;
  }
}

async function openProjectDialog(): Promise<void> {
  dialogOpen = true;
  try {
    const path = await fileDialog({
      title: 'Open Project',
      mode: 'open',
      fs: dialogFs(),
      dir: project ? parentOf(project.dir) : 'user:/',
      filters: [PRO_FILTER],
      places: [{ label: 'Home', path: 'user:/' }, { label: 'KiCad', path: 'kicad:/' }],
    });
    if (path) await openProjectPath(path);
  } finally {
    dialogOpen = false;
  }
}

async function openDemoProject(): Promise<void> {
  dialogOpen = true;
  try {
    const path = await fileDialog({
      title: 'Open Demo Project',
      mode: 'open',
      fs: dialogFs(),
      dir: 'kicad:/demos',
      filters: [PRO_FILTER],
      places: [{ label: 'Demos', path: 'kicad:/demos' }, { label: 'KiCad', path: 'kicad:/' }, { label: 'Home', path: 'user:/' }],
    });
    if (path) await openProjectPath(path);
  } finally {
    dialogOpen = false;
  }
}

async function saveProjectAs(): Promise<void> {
  if (!project) return;
  dialogOpen = true;
  try {
    const dstPro = await fileDialog({
      title: 'Save Project As',
      mode: 'save',
      fs: dialogFs(),
      dir: parentOf(project.dir),
      name: `${project.name}_copy.kicad_pro`,
      filters: [PRO_FILTER],
      places: [{ label: 'Home', path: 'user:/' }],
    });
    if (!dstPro) return;
    const newDir = parentOf(dstPro);
    const newName = stemOf(dstPro);
    await webos.fs.mkdir(newDir).catch(() => undefined);
    for (const f of files) {
      if (f.is_dir) continue;
      const dot = f.name.lastIndexOf('.');
      const stem = dot > 0 ? f.name.slice(0, dot) : f.name;
      const ext = dot > 0 ? f.name.slice(dot) : '';
      const targetName = stem === project.name ? `${newName}${ext}` : f.name;
      await webos.fs.copy(f.path, joinPath(newDir, targetName));
    }
    await openProjectPath(joinPath(newDir, `${newName}.kicad_pro`));
    setStatus(`已另存專案至 ${newDir}`);
  } catch (e) {
    setStatus(`另存專案失敗：${errorText(e)}`, true);
  } finally {
    dialogOpen = false;
  }
}

async function archiveProject(): Promise<void> {
  if (!project) return;
  dialogOpen = true;
  try {
    const dstZip = await fileDialog({
      title: 'Archive Project',
      mode: 'save',
      fs: dialogFs(),
      dir: parentOf(project.dir),
      name: `${project.name}.zip`,
      filters: [ZIP_FILTER],
      places: [{ label: 'Home', path: 'user:/' }],
    });
    if (!dstZip) return;
    setStatus('正在封存專案…');
    const entries: { name: string; data: Uint8Array }[] = [];
    for (const f of files) {
      if (f.is_dir) continue;
      const buf = await webos.fs.read(f.path);
      entries.push({ name: `${project.name}/${f.name}`, data: new Uint8Array(buf) });
    }
    const zipBytes = await createZip(entries);
    await webos.fs.write(dstZip, zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength) as ArrayBuffer, true);
    setStatus(`已封存 ${entries.length} 個檔案至 ${baseName(dstZip)}`);
  } catch (e) {
    setStatus(`封存失敗：${errorText(e)}`, true);
  } finally {
    dialogOpen = false;
  }
}

async function unarchiveProject(): Promise<void> {
  dialogOpen = true;
  try {
    const srcZip = await fileDialog({
      title: 'Unarchive Project',
      mode: 'open',
      fs: dialogFs(),
      dir: project ? parentOf(project.dir) : 'user:/',
      filters: [ZIP_FILTER],
      places: [{ label: 'Home', path: 'user:/' }],
    });
    if (!srcZip) return;
    const dstFolder = await fileDialog({
      title: '選擇解壓縮目標資料夾',
      mode: 'save',
      fs: dialogFs(),
      dir: parentOf(srcZip),
      name: stemOf(srcZip),
      filters: [{ label: 'All Files (*)', patterns: ['*'] }],
      addExtension: false,
      places: [{ label: 'Home', path: 'user:/' }],
    });
    if (!dstFolder) return;
    const baseDir = parentOf(dstFolder);
    const targetDir = joinPath(baseDir, stemOf(dstFolder));
    await webos.fs.mkdir(targetDir).catch(() => undefined);
    const entries = await extractZip(new Uint8Array(await webos.fs.read(srcZip)));
    let proPath = '';
    for (const e of entries) {
      const rel = e.name;
      const parts = rel.split('/');
      if (parts.length > 1) await webos.fs.mkdir(joinPath(targetDir, parts.slice(0, -1).join('/'))).catch(() => undefined);
      const outPath = joinPath(targetDir, rel);
      await webos.fs.write(outPath, e.data.buffer.slice(e.data.byteOffset, e.data.byteOffset + e.data.byteLength) as ArrayBuffer, true);
      if (!proPath && rel.toLowerCase().endsWith('.kicad_pro')) proPath = outPath;
    }
    setStatus(`已解壓縮 ${entries.length} 個檔案`);
    if (proPath) await openProjectPath(proPath);
  } catch (e) {
    setStatus(`解壓縮失敗：${errorText(e)}`, true);
  } finally {
    dialogOpen = false;
  }
}

async function closeProject(): Promise<void> {
  await savePrl();
  project = null;
  prl = null;
  files = [];
  hierarchy = [];
  missing = [];
  selected = '';
  clear(bodyHost);
  showWelcome();
  actions.notify();
  void webos.setTitle('KiCad 10').catch(() => undefined);
  setStatus('已關閉專案');
}

async function openProjectPath(path: string): Promise<void> {
  await savePrl();
  clear(bodyHost);
  await loadProject(path);
  actions.notify();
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
          actions.notify();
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
    const enabled = !!t.appId;
    toolsEl.append(
      h(
        'button',
        {
          type: 'button',
          class: 'tool',
          disabled: !enabled,
          title: t.note ?? t.label,
          onclick: () => {
            if (t.appId) void webos.launch(t.appId, t.path ? { path: t.path } : {}).catch((e) => setStatus(errorText(e), true));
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
    bodyHost.append(h('div', { class: 'empty error' }, `無法讀取專案資料夾：${errorText(e)}`));
    return;
  }
  project = resolveProject(path, files);
  hierarchy = [];
  missing = [];
  if (project.sch) {
    try {
      const r = await discoverHierarchy(project.sch, (p) => webos.fs.readText(p));
      hierarchy = r.schematics;
      missing = r.missing;
    } catch (e) {
      setStatus(errorText(e), true);
    }
  }
  await loadPrl(project);
  if (project.pro) saveRecent(pushRecent(loadRecent(), project.pro, recentMax));
  const writable = await webos.fs
    .volumes()
    .then((vs) => new Set(vs.filter((v) => v.writable).map((v) => v.name)))
    .catch(() => null);
  void webos.setTitle(projectManagerTitle({ project: project.pro ?? project.name, readOnly: !!writable && onReadOnlyVolume(project.dir, writable) })).catch(() => undefined);
  buildUI();
  void checkEda();
}

function buildUI(): void {
  if (!project) return;
  clear(targetSel);
  const targets = exportTargets();
  for (const t of targets) targetSel.append(h('option', { value: t.path }, baseName(t.path)));
  targetSel.onchange = fillKinds;
  fillKinds();
  renderTree();
  renderTools();
  bodyHost.append(
    h(
      'div',
      { class: 'pm-info' },
      h('span', { class: 'name' }, `📦 ${project.name}`),
      h('span', { class: 'muted path' }, project.dir),
      missing.length ? h('span', { class: 'warn-chip', title: missing.join('\n') }, `缺少 ${missing.length} 個子圖`) : null,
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
  );
  setBusy(false);
}

function showWelcome(): void {
  const recent = loadRecent();
  bodyHost.append(
    h(
      'div',
      { class: 'welcome' },
      h('h1', {}, 'KiCad'),
      h('p', { class: 'muted' }, '使用上方選單 File → Open Project / New Project，或在檔案管理員中雙擊 .kicad_pro 開啟專案。'),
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
                    { type: 'button', class: 'recent-item', title: p, onclick: () => void openProjectPath(p) },
                    h('span', {}, `📦 ${stemOf(p)}`),
                    h('span', { class: 'muted' }, p),
                  ),
                ),
              ),
            ),
          )
        : null,
      h('button', { type: 'button', onclick: () => void openProjectDialog() }, '開啟專案…'),
    ),
  );
}

async function main(): Promise<void> {
  const settings = await openUserSettings(webos);
  const common = commonPrefsStore(settings);
  recentMax = Number(common.get().fileHistory);
  settings.on((c) => {
    if (c.key === 'kicad.save') recentMax = Number(common.get().fileHistory);
  });
  actions = new ActionManager({
    hotkeys: KICAD10_HOTKEYS,
    scopes: KICAD_SCOPES,
    include: kicadIncludes,
    settings,
    blocked: () => dialogOpen,
    onUnsupported: (id) => setStatus(`${id}：尚未支援`),
  });
  menuBar = new MenuBar(KICAD_MENUS, actions, KICAD_MENU_ACTIONS, {
    dynamic: dynamicMenu,
    submenu: dynamicSubmenu,
  });
  toolbar = new Toolbar(KICAD_TOOLBAR, actions, 'horizontal');
  registerActions();
  implementHotkeyDialogs(actions, {
    editor: 'Schematic Editor',
    settings,
    menus: KICAD_MENUS,
    menuActions: KICAD_MENU_ACTIONS,
    notify: (t) => setStatus(t),
  });
  actions.attach(window);
  app.append(menuBar.el, toolbar.el, bodyHost, h('div', { class: 'statusbar' }, status));
  webos.on('job', (data) => onJob(data as JobInfo));
  webos.on('fs', () => void refreshFiles());

  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  const path = args.path ?? '';
  if (!/\.kicad_(pro|sch|pcb)$/i.test(path)) {
    showWelcome();
    actions.notify();
    return;
  }
  await loadProject(path);
  actions.notify();
}

main().catch((e: unknown) => {
  clear(app);
  app.append(h('div', { class: 'empty error' }, `無法開啟專案：${errorText(e)}`));
});
