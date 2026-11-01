// App 的共用狀態與操作：網址狀態、repo 狀態、錯誤處理、背景任務。各個畫面透過 Ctx 取得資料與觸發操作。
import type { WebOS } from '../../src/sdk/client';
import { GitError, deleteReq, getJson, postJson } from './client';
import type { Events } from './events';
import type { Jobs } from './jobs';
import { buildQuery, describeError, loadRecent, loadRecentRevs, parseUrlState, revKind, saveRecent, saveRecentRevs, touchRecent, type RevKind, type UrlState, type View } from './model';
import type { JobUpdate, Refs, Resolved, Status, UnsafeDetail } from './types';
import type { Toasts } from './widgets';

export interface RevInfo {
  rev: string;
  kind: RevKind;
  sha: string;
  /** 完整 ref 名稱（refs/tags/v1.0 等），沒有時為 undefined。 */
  ref?: string;
}

export interface CallOptions {
  ok?: string;
  /** 成功後重新載入狀態（預設 true）。 */
  refresh?: boolean;
  /** 失敗時不要顯示 toast（由呼叫端自行處理）。 */
  quiet?: boolean;
}

type Listener = () => void;
type Patch = { [K in keyof UrlState]?: UrlState[K] | undefined };

export class Ctx {
  st: UrlState = {};
  status: Status | null = null;
  refs: Refs | null = null;
  revInfo: RevInfo | null = null;
  identity: { name: string; email: string } | null = null;
  unsafe: UnsafeDetail | null = null;
  notRepo = false;
  loading = false;
  recent: string[];
  private stateL = new Set<Listener>();
  private repoL = new Set<Listener>();
  private loadSeq = 0;

  constructor(
    readonly webos: WebOS,
    readonly events: Events,
    readonly jobs: Jobs,
    readonly toasts: Toasts,
    private storage: Storage = localStorage,
  ) {
    this.recent = loadRecent(storage);
  }

  get repo(): string {
    return this.st.repo ?? '';
  }

  /** 檢視特定 rev（標籤、分支、commit）時是唯讀的。 */
  get readonly(): boolean {
    return !!this.st.rev;
  }

  get view(): View {
    return this.st.view ?? 'graph';
  }

  /** 目前瀏覽使用的 rev（沒有指定時是 HEAD）。 */
  get browseRev(): string {
    return this.st.rev ?? 'HEAD';
  }

  onState(fn: Listener): () => void {
    this.stateL.add(fn);
    return () => this.stateL.delete(fn);
  }

  onRepo(fn: Listener): () => void {
    this.repoL.add(fn);
    return () => this.repoL.delete(fn);
  }

  private fire(set: Set<Listener>) {
    for (const fn of [...set]) fn();
  }

  // ---- 導覽 ----

  initFromLocation(search = location.search, args: Record<string, string> = {}) {
    const fromUrl = parseUrlState(search);
    this.st = Object.keys(fromUrl).length ? fromUrl : parseUrlState(args);
    this.touchRecentRepo(this.st.repo);
  }

  /** 更新網址狀態；值為 undefined 的欄位會被移除。repo／rev 改變時重新載入 repo。 */
  navigate(patch: Patch, o: { push?: boolean } = {}) {
    const prev = this.st;
    const next: UrlState = { ...prev };
    for (const [k, v] of Object.entries(patch) as [keyof UrlState, string | undefined][]) {
      if (v === undefined || v === '') delete next[k];
      else (next as Record<string, string>)[k] = v;
    }
    if (patch.repo !== undefined && patch.repo !== prev.repo && !('rev' in patch)) delete next.rev;
    const reloads = next.repo !== prev.repo || next.rev !== prev.rev;
    if (reloads) {
      if (!('path' in patch)) delete next.path;
      if (!('sha' in patch)) delete next.sha;
      if (!('base' in patch) && next.repo !== prev.repo) delete next.base;
    }
    this.st = next;
    const url = `${location.pathname}${buildQuery(next)}`;
    try {
      if (o.push || reloads) history.pushState(null, '', url);
      else history.replaceState(null, '', url);
    } catch {
      // sandbox 的 iframe 可能不允許
    }
    if (next.repo !== prev.repo) this.touchRecentRepo(next.repo);
    this.fire(this.stateL);
    if (reloads) void this.loadRepo();
  }

  /** 瀏覽器上一頁／下一頁。 */
  restore() {
    const prev = this.st;
    this.st = parseUrlState(location.search);
    this.fire(this.stateL);
    if (prev.repo !== this.st.repo || prev.rev !== this.st.rev) void this.loadRepo();
  }

  /** 回到工作目錄（HEAD）。 */
  backToHead() {
    this.navigate({ rev: undefined, base: undefined });
  }

  shareUrl(): string {
    return `${location.origin}${location.pathname}${buildQuery(this.st)}`;
  }

  private touchRecentRepo(repo: string | undefined) {
    if (!repo) return;
    this.recent = touchRecent(this.recent, repo);
    saveRecent(this.storage, this.recent);
  }

  recentRevs(): string[] {
    return this.repo ? loadRecentRevs(this.storage, this.repo) : [];
  }

  rememberRev(rev: string) {
    if (!this.repo) return;
    saveRecentRevs(this.storage, this.repo, touchRecent(this.recentRevs(), rev, 8));
  }

  // ---- 載入 repo 狀態 ----

  async loadRepo() {
    const seq = ++this.loadSeq;
    this.unsafe = null;
    this.notRepo = false;
    this.status = null;
    this.refs = null;
    this.revInfo = null;
    if (!this.st.repo) {
      this.fire(this.repoL);
      return;
    }
    this.loading = true;
    this.fire(this.repoL);
    const repo = this.st.repo;
    try {
      const [refs, status] = await Promise.all([getJson<Refs>('refs', { repo }), getJson<Status>('status', { repo })]);
      if (seq !== this.loadSeq) return;
      this.refs = refs;
      this.status = status;
      if (this.st.rev) {
        const rev = this.st.rev;
        const r = await getJson<Resolved>('resolve', { repo, rev });
        if (seq !== this.loadSeq) return;
        this.revInfo = { rev, kind: revKind(rev, r, refs), sha: r.sha, ref: r.ref };
        this.rememberRev(rev);
      }
    } catch (e) {
      if (seq !== this.loadSeq) return;
      this.handleError(e);
    } finally {
      if (seq === this.loadSeq) {
        this.loading = false;
        this.updateTitle();
        this.fire(this.repoL);
      }
    }
  }

  /** 只重新讀取 status 與 refs（操作完成後）。 */
  async refresh() {
    const repo = this.st.repo;
    if (!repo) return;
    const seq = this.loadSeq;
    try {
      const [refs, status] = await Promise.all([getJson<Refs>('refs', { repo }), getJson<Status>('status', { repo })]);
      if (seq !== this.loadSeq || repo !== this.st.repo) return;
      this.refs = refs;
      this.status = status;
      this.unsafe = null;
      this.notRepo = false;
    } catch (e) {
      this.handleError(e);
    }
    this.fire(this.repoL);
  }

  private updateTitle() {
    if (!this.webos.embedded) return;
    const name = this.repo ? this.repo.replace(/\/+$/, '').split('/').pop() : '';
    const title = name ? `Git — ${name}${this.st.rev ? ` @ ${this.st.rev}` : ''}` : 'Git';
    void this.webos.setTitle(title).catch(() => undefined);
  }

  // ---- 錯誤與操作 ----

  errorText(e: unknown): string {
    if (e instanceof GitError) {
      const v = describeError(e.code, e.message, e.detail);
      return v.message === v.title ? v.title : `${v.title}：${v.message}`;
    }
    return e instanceof Error ? e.message : String(e);
  }

  /** 統一的錯誤處理：unsafe_repo／not_a_repo 切換成對應面板；conflict 提示前往解決；其餘用 toast。 */
  handleError(e: unknown, quiet = false) {
    if (e instanceof GitError) {
      if (e.code === 'unsafe_repo') {
        this.unsafe = describeError(e.code, e.message, e.detail).unsafe ?? {};
        this.fire(this.repoL);
        return;
      }
      if (e.code === 'not_a_repo') {
        this.notRepo = true;
        this.fire(this.repoL);
        return;
      }
      if (e.code === 'conflict') {
        const files = describeError(e.code, e.message, e.detail).files ?? [];
        this.toasts.show(`操作造成合併衝突${files.length ? `（${files.length} 個檔案）` : ''}`, 'error', { label: '前往解決', run: () => this.navigate({ view: 'changes', rev: undefined }) });
        void this.refresh();
        return;
      }
    }
    if (!quiet) this.toasts.show(this.errorText(e), 'error');
  }

  /** 執行一個會改變 repo 的操作；成功後重新整理並顯示訊息，失敗時統一處理。 */
  async call<T>(fn: () => Promise<T>, o: CallOptions = {}): Promise<T | undefined> {
    try {
      const r = await fn();
      if (o.ok) this.toasts.show(o.ok, 'ok');
      if (o.refresh !== false) await this.refresh();
      return r;
    } catch (e) {
      this.handleError(e, o.quiet);
      return undefined;
    }
  }

  /** POST /api/git/<endpoint>，本文自動帶 repo。 */
  mutate<T = unknown>(endpoint: string, body: Record<string, unknown> = {}, o: CallOptions = {}): Promise<T | undefined> {
    return this.call(() => postJson<T>(endpoint, { repo: this.repo, ...body }), o);
  }

  remove<T = unknown>(endpoint: string, o: CallOptions = {}): Promise<T | undefined> {
    return this.call(() => deleteReq<T>(endpoint), { refresh: false, ...o });
  }

  /** 啟動背景任務並等它結束；完成時顯示結果並重新整理。 */
  async startJob(endpoint: string, body: Record<string, unknown>, label: string): Promise<JobUpdate | undefined> {
    let id: string;
    try {
      const r = await postJson<{ job_id: string }>(endpoint, body);
      id = r.job_id;
    } catch (e) {
      this.handleError(e);
      return undefined;
    }
    const done = await this.jobs.track(id, label);
    if (done.state === 'succeeded') this.toasts.show(`${label}完成`, 'ok');
    else if (done.state === 'canceled') this.toasts.show(`${label}已取消`, 'info');
    else this.toasts.show(`${label}失敗：${done.error ?? done.message ?? ''}`, 'error');
    await this.refresh();
    return done;
  }
}
