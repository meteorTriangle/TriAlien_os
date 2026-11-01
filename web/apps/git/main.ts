// Git App：圖形化 Git（commit graph、檢視任意 commit／標籤、工作目錄、衝突解決、遠端與自動同步）。
import './style.css';
import { jobsApi } from '../../src/api';
import { clear, h } from '../../src/dom';
import { WebOS } from '../../src/sdk/client';
import { showMenu } from '../../src/ui';
import { confirmDialog } from '../shared/dialog';
import { onUnavailable, postJson } from './client';
import { Ctx } from './ctx';
import { Events } from './events';
import { Jobs } from './jobs';
import { OP_TEXT, REV_KIND_TEXT, VIEWS, groupStatus, jobText, repoName, type View } from './model';
import * as ops from './ops';
import { BranchesView } from './views/branches';
import { ChangesView } from './views/changes';
import { FilesView } from './views/files';
import { GraphView, perf } from './views/graph';
import { pickFolder, pickRev } from './views/picker';
import { SearchView } from './views/search';
import { SettingsView } from './views/settings';
import { SyncStore, SyncView } from './views/sync';
import { Toasts, btn, copyText, formDialog } from './widgets';

interface Page {
  el: HTMLElement;
  show(): void;
  hide(): void;
}

const TAB_TEXT: Record<View, string> = { graph: '歷史', changes: '變更', files: '檔案', branches: '分支', search: '搜尋', sync: '同步', settings: '設定' };
const NO_REPO_OK: View[] = ['sync', 'settings'];

const webos = new WebOS();
const events = new Events(webos);
const jobs = new Jobs(events);
const toasts = new Toasts();
const ctx = new Ctx(webos, events, jobs, toasts);
const syncStore = new SyncStore(ctx);

const root = document.getElementById('app')!;
const repoBtn = h('button', { type: 'button', class: 'repo-btn', 'aria-haspopup': 'menu' });
const revBtn = h('button', { type: 'button', class: 'rev-btn', title: '檢視特定的分支、標籤或 commit（唯讀）' });
const branchInfo = h('span', { class: 'branch-info muted' });
const waitBanner = h('div', { class: 'banner wait', hidden: true, role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Git 服務啟動中，請稍候…');
const banners = h('div', { class: 'banners' });
const jobsBox = h('div', { class: 'jobs-box', 'aria-live': 'polite' });
const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Git 功能' });
const content = h('div', { class: 'content' });
const gate = h('div', { class: 'gate', hidden: true });
const tabBtns = new Map<View, HTMLButtonElement>();
const pages = new Map<View, Page>();
let activePage: View | null = null;
let graphView: GraphView | null = null;

function makePage(view: View): Page {
  switch (view) {
    case 'graph':
      graphView = new GraphView(ctx);
      return graphView;
    case 'changes':
      return new ChangesView(ctx);
    case 'files':
      return new FilesView(ctx);
    case 'branches':
      return new BranchesView(ctx);
    case 'search':
      return new SearchView(ctx);
    case 'sync':
      return new SyncView(ctx, syncStore);
    case 'settings':
      return new SettingsView(ctx);
  }
}

function pageFor(view: View): Page {
  let p = pages.get(view);
  if (!p) {
    p = makePage(view);
    p.el.classList.add('page');
    p.el.hidden = true;
    p.el.setAttribute('role', 'tabpanel');
    p.el.setAttribute('aria-label', TAB_TEXT[view]);
    content.append(p.el);
    pages.set(view, p);
  }
  return p;
}

// ---- 頂端列 ----

function repoMenu(ev: MouseEvent) {
  const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  showMenu(r.left, r.bottom, [
    ...ctx.recent.slice(0, 10).map((p) => ({ label: `${p === ctx.repo ? '✓ ' : ''}${repoName(p)}　${p}`, action: () => ctx.navigate({ repo: p, rev: undefined, view: 'graph' }) })),
    ...(ctx.recent.length ? [{ label: '', separator: true }] : []),
    { label: '開啟資料夾…', action: () => void openFolder() },
    { label: '複製遠端 repo（clone）…', action: () => void ops.cloneDialog(ctx) },
  ]);
}

async function openFolder() {
  const dir = await pickFolder(ctx.repo ? ctx.repo.slice(0, ctx.repo.lastIndexOf('/')) || undefined : undefined);
  if (dir) ctx.navigate({ repo: dir.length > 3 ? dir.replace(/\/+$/, '') : dir, rev: undefined, view: 'graph' });
}

async function chooseRev() {
  const rev = await pickRev(ctx, { title: '檢視 commit 或標籤（唯讀）' });
  if (!rev) return;
  if (rev === 'HEAD') ctx.backToHead();
  else ctx.navigate({ rev, sha: undefined, path: undefined, base: undefined });
}

function topbar(): HTMLElement {
  repoBtn.addEventListener('click', repoMenu);
  revBtn.addEventListener('click', () => void chooseRev());
  const copyLink = () => void copyText(ctx.shareUrl()).then((ok) => toasts.show(ok ? '已複製可分享的連結（含 repo、版本與路徑）' : '複製失敗', ok ? 'ok' : 'error'));
  return h(
    'div',
    { class: 'toolbar topbar' },
    repoBtn,
    revBtn,
    branchInfo,
    h('span', { class: 'grow' }),
    btn('擷取', () => void ops.fetchRemote(ctx), { title: 'git fetch' }),
    btn('拉取', () => void ops.pull(ctx), { title: 'git pull' }),
    btn('推送', () => void ops.push(ctx), { title: 'git push' }),
    h('span', { class: 'sep' }),
    btn('複製連結', copyLink, { title: '複製目前畫面的網址' }),
    btn('⟳', () => void ctx.loadRepo(), { cls: 'icon', title: '重新載入' }),
  );
}

// ---- 橫幅 ----

async function opAction(action: 'continue' | 'abort' | 'skip', op: string) {
  if (action === 'abort' && !(await confirmDialog('中止', `確定要中止進行中的${OP_TEXT[op] ?? op}？已經解決的衝突會被丟棄。`, '中止', true))) return;
  await ctx.mutate(action, { op }, { ok: action === 'continue' ? '已繼續' : action === 'skip' ? '已跳過' : '已中止' });
}

function renderBanners() {
  clear(banners);
  const st = ctx.status;
  const info = ctx.revInfo;
  if (ctx.st.rev && ctx.repo) {
    const kind = info ? REV_KIND_TEXT[info.kind] : '';
    const sha = info ? `（${info.sha.slice(0, 8)}）` : '';
    const isLocalBranch = info?.kind === 'branch' && !!ctx.refs?.branches.some((b) => b.name === ctx.st.rev);
    const doCheckout = () => {
      if (!info) return;
      void ops.checkout(ctx, isLocalBranch ? { ref: info.rev } : info.kind === 'tag' ? { tag: info.rev } : { sha: info.sha });
    };
    banners.append(
      h(
        'div',
        { class: 'banner view-banner', role: 'status' },
        h('span', { class: 'grow' }, `🔍 檢視${kind ? ` ${kind}` : ''} `, h('strong', {}, ctx.st.rev), ` ${sha}— 這不是工作目錄，所有內容唯讀。`),
        btn(isLocalBranch ? '切換到此分支' : '檢出（detached HEAD）', doCheckout, { title: '把工作目錄切換到這個版本' }),
        btn('回到 HEAD', () => ctx.backToHead(), { kind: 'primary' }),
      ),
    );
  }
  if (st?.state && !ctx.readonly) {
    const conflicts = groupStatus(st.files).conflicted.length;
    const op = st.state;
    banners.append(
      h(
        'div',
        { class: 'banner op-banner', role: 'status' },
        h('span', { class: 'grow' }, `${OP_TEXT[op] ?? op}進行中${conflicts ? `：還有 ${conflicts} 個檔案有衝突` : '：衝突已解決，可以繼續'}`),
        conflicts ? btn('解決衝突', () => ctx.navigate({ view: 'changes' })) : null,
        btn('繼續', () => void opAction('continue', op), { kind: 'primary', disabled: conflicts > 0 }),
        op !== 'merge' ? btn('跳過', () => void opAction('skip', op)) : null,
        btn('中止', () => void opAction('abort', op), { cls: 'danger-text' }),
      ),
    );
  }
  if (st?.detached && !ctx.readonly) {
    banners.append(h('div', { class: 'banner' }, h('span', { class: 'grow' }, `目前是 detached HEAD（${st.head.slice(0, 8)}）；在這裡做的 commit 不屬於任何分支，建議先建立分支。`), btn('建立分支…', () => void ops.createBranch(ctx))));
  }
}

function renderJobs() {
  clear(jobsBox);
  for (const j of jobs.active.values()) {
    const u = j.update;
    const bar = u.state === 'running' && u.progress > 0 ? h('progress', { max: 100, value: Math.round(u.progress * 100), 'aria-label': `${j.label}進度` }) : h('progress', { 'aria-label': `${j.label}進度` });
    jobsBox.append(h('div', { class: 'job' }, h('strong', {}, j.label), bar, h('span', { class: 'muted small' }, jobText(u)), btn('取消', () => void jobsApi.cancel(j.id).catch(() => undefined), { cls: 'small' })));
  }
}

// ---- 導覽列 ----

function buildTabs() {
  for (const v of VIEWS) {
    const b = h('button', { type: 'button', role: 'tab', class: 'tab', id: `tab-${v}`, 'aria-selected': 'false', tabindex: '-1' }, TAB_TEXT[v]);
    b.addEventListener('click', () => ctx.navigate({ view: v }));
    tabBtns.set(v, b);
    tabs.append(b);
  }
  tabs.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
    const visible = VIEWS.filter((v) => !tabBtns.get(v)?.hidden);
    const i = visible.indexOf(ctx.view);
    const n = visible[(i + (ev.key === 'ArrowRight' ? 1 : -1) + visible.length) % visible.length];
    ev.preventDefault();
    ctx.navigate({ view: n });
    tabBtns.get(n)?.focus();
  });
}

function updateTabs() {
  const changed = ctx.status ? ctx.status.files.length : 0;
  for (const v of VIEWS) {
    const b = tabBtns.get(v);
    if (!b) continue;
    const sel = v === effectiveView();
    b.setAttribute('aria-selected', String(sel));
    b.tabIndex = sel ? 0 : -1;
    b.classList.toggle('active', sel);
    b.hidden = v === 'changes' && ctx.readonly;
    let label = TAB_TEXT[v];
    if (v === 'changes' && changed) label += `（${changed}）`;
    if (v === 'sync' && syncStore.newCount) label += ` ●${syncStore.newCount}`;
    if (b.textContent !== label) b.textContent = label;
    b.title = v === 'sync' && syncStore.newCount ? `${syncStore.newCount} 個同步有新的 commit` : '';
  }
}

const effectiveView = (): View => (ctx.view === 'changes' && ctx.readonly ? 'graph' : ctx.view);

// ---- 內容閘門：沒有 repo／不安全／不是 repo ----

async function quarantine() {
  const u = ctx.unsafe ?? {};
  const msg = `這會把下列設定從這個 repo 的設定檔移除：\n\n${u.file ?? '(設定檔)'}\n${u.key ?? ''} = ${u.value ?? ''}\n\n只會移除這些設定，不會刪除任何檔案或 commit。移除後 git 就不會再執行 repo 指定的程式。`;
  if (!(await confirmDialog('隔離危險設定', msg, '隔離', true))) return;
  try {
    const r = await postJson<{ removed?: unknown[] }>('quarantine', { repo: ctx.repo });
    const n = Array.isArray(r?.removed) ? r.removed.length : 0;
    toasts.show(n ? `已隔離 ${n} 項危險設定` : '已隔離危險設定', 'ok');
    await ctx.loadRepo();
  } catch (e) {
    ctx.handleError(e);
  }
}

async function initRepo() {
  const v = await formDialog({ title: '初始化 Git repo', fields: [{ name: 'branch', label: '初始分支名稱', value: 'main', required: true }], submit: '初始化' });
  if (!v) return;
  const r = await ctx.call(() => postJson('init', { repo: ctx.repo, branch: String(v.branch).trim() }), { refresh: false, ok: '已初始化' });
  if (r !== undefined) await ctx.loadRepo();
}

function recentList(): HTMLElement | null {
  if (!ctx.recent.length) return null;
  const items = ctx.recent.map((p) =>
    h('li', {}, h('button', { type: 'button', class: 'tree-row', onclick: () => ctx.navigate({ repo: p, view: 'graph' }) }, h('span', { class: 'ti' }, '🌿'), h('span', { class: 'path strong' }, repoName(p)), h('span', { class: 'muted' }, p))),
  );
  return h('div', {}, h('h3', {}, '最近開啟'), h('ul', { class: 'rlist', role: 'list' }, ...items));
}

function gateContent(): HTMLElement | null {
  if (NO_REPO_OK.includes(ctx.view)) return null;
  if (!ctx.repo) {
    return h(
      'div',
      { class: 'welcome' },
      h('h2', {}, '開啟一個 Git repo'),
      h('p', { class: 'muted' }, '選擇含有 .git 的資料夾，或從遠端複製一份。也可以用網址開啟：?repo=user:/projects/blink&rev=v1.0&view=files&path=README.md'),
      h('div', { class: 'row' }, btn('開啟資料夾…', () => void openFolder(), { kind: 'primary' }), btn('複製遠端 repo…', () => void ops.cloneDialog(ctx)), btn('管理自動同步', () => ctx.navigate({ view: 'sync' }))),
      recentList(),
    );
  }
  if (ctx.unsafe) {
    const u = ctx.unsafe;
    return h(
      'div',
      { class: 'welcome unsafe', role: 'alert' },
      h('h2', {}, '⚠ 這個 repo 含有危險的設定，已拒絕執行'),
      h('p', {}, '有些 git 設定可以讓 git 執行 repo 內指定的程式（例如 core.fsmonitor、core.sshCommand、hooks 路徑、filter 驅動）。為了安全，Git 服務不會對含有這類設定的 repo 執行任何指令。'),
      h('dl', { class: 'kv' }, h('dt', {}, '檔案'), h('dd', {}, u.file ?? '—'), h('dt', {}, '設定'), h('dd', { class: 'mono' }, u.key ?? '—'), h('dt', {}, '值'), h('dd', { class: 'mono' }, u.value ?? '—'), h('dt', {}, '原因'), h('dd', {}, u.reason ?? '—')),
      h('p', { class: 'muted' }, '如果這個 repo 的來源不可信，請不要隔離，直接刪除它。確認來源可信、只是設定有問題時，可以隔離（移除）這些設定。'),
      h('div', { class: 'row' }, btn('隔離危險設定', () => void quarantine(), { kind: 'danger' }), btn('重試', () => void ctx.loadRepo())),
    );
  }
  if (ctx.notRepo) {
    return h(
      'div',
      { class: 'welcome' },
      h('h2', {}, '這個資料夾還不是 Git repo'),
      h('p', { class: 'muted' }, ctx.repo),
      h('div', { class: 'row' }, btn('初始化為 Git repo', () => void initRepo(), { kind: 'primary' }), btn('開啟其他資料夾…', () => void openFolder()), btn('複製遠端 repo…', () => void ops.cloneDialog(ctx))),
    );
  }
  return null;
}

// ---- 版面更新 ----

function renderChrome() {
  repoBtn.textContent = ctx.repo ? `🌿 ${repoName(ctx.repo)} ▾` : '🌿 開啟 repo ▾';
  repoBtn.title = ctx.repo || '切換或開啟 repo';
  revBtn.textContent = ctx.st.rev ? `🔍 ${ctx.st.rev}` : 'HEAD';
  revBtn.classList.toggle('viewing', !!ctx.st.rev);
  revBtn.disabled = !ctx.repo;
  const st = ctx.status;
  branchInfo.textContent = st && ctx.repo ? `${st.detached ? 'detached' : `⎇ ${st.branch}`}${st.upstream ? `　↔ ${st.upstream}` : ''}${st.ahead ? `　↑${st.ahead}` : ''}${st.behind ? `　↓${st.behind}` : ''}` : '';
  renderBanners();
  renderJobs();
  updateTabs();
  const view = effectiveView();
  const g = gateContent();
  clear(gate);
  gate.hidden = !g;
  if (g) gate.append(g);
  if (activePage !== view) {
    if (activePage) {
      const old = pages.get(activePage);
      old?.hide();
      if (old) old.el.hidden = true;
    }
    activePage = view;
    const p = pageFor(view);
    p.el.hidden = !!g;
    p.show();
  } else {
    const p = pageFor(view);
    p.el.hidden = !!g;
  }
}

function boot() {
  buildTabs();
  root.append(topbar(), waitBanner, banners, jobsBox, tabs, gate, content, toasts.el);
  onUnavailable((w) => (waitBanner.hidden = !w));
  jobs.onChange = renderJobs;
  syncStore.subscribe(updateTabs);
  ctx.onState(renderChrome);
  ctx.onRepo(renderChrome);
  addEventListener('popstate', () => ctx.restore());
  document.title = 'Git';
  renderChrome();
  events.start();
  void ctx.loadRepo();
  syncStore.start();
  if (new URLSearchParams(location.search).get('debug') === '1') {
    (window as unknown as Record<string, unknown>).__gitDebug = { perf, scrollGraph: (i: number) => graphView?.scrollToRow(i) };
  }
}

async function start() {
  let args: Record<string, string> = {};
  if (webos.embedded) args = await webos.args().catch(() => ({}) as Record<string, string>);
  ctx.initFromLocation(location.search, args);
  boot();
}

void start();
