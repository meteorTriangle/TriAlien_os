// 指定 repo 的自動同步：列表與即時狀態、新增、暫停／繼續、立即同步、刪除、歷史，以及新 commit 通知。
import { clear, h } from '../../../src/dom';
import { confirmDialog } from '../../shared/dialog';
import { GitError, deleteReq, getJson, postJson } from '../client';
import type { Ctx } from '../ctx';
import { WEBHOOK_HINT, formatTime, hasNewCommits, newCommitsText, relativeTime, shortSha, syncStateText, syncViewState, webhookUrl } from '../model';
import { credentialOptions, loadCredentials } from '../ops';
import type { SyncEvent, SyncInfo, SyncUpdate } from '../types';
import { btn, emptyNote, formDialog, infoDialog, spinner } from '../widgets';
import { pickFolder } from './picker';

const SEEN_KEY = 'webos.git.sync.seen.v1';

/** 同步清單的共用狀態（不依賴 DOM）：畫面、導覽列的徽章與通知共用。 */
export class SyncStore {
  syncs: SyncInfo[] = [];
  loaded = false;
  error: string | null = null;
  private listeners = new Set<() => void>();
  private seen: Record<string, string> = {};
  private reloadTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private ctx: Ctx,
    private storage: Storage = localStorage,
  ) {
    try {
      const v = JSON.parse(storage.getItem(SEEN_KEY) ?? '{}') as unknown;
      if (typeof v === 'object' && v !== null) this.seen = Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Record<string, string>;
    } catch {
      this.seen = {};
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of [...this.listeners]) fn();
  }

  start() {
    this.ctx.events.on('git.sync', (u) => this.apply(u));
    void this.load();
  }

  async load() {
    try {
      const r = await getJson<{ syncs: SyncInfo[] }>('sync');
      this.syncs = r.syncs ?? [];
      this.error = null;
      // 第一次看到的同步不算「新」
      let changed = false;
      for (const s of this.syncs) {
        if (s.head && this.seen[s.id] === undefined) {
          this.seen[s.id] = s.head;
          changed = true;
        }
      }
      if (changed) this.saveSeen();
    } catch (e) {
      this.error = e instanceof GitError ? this.ctx.errorText(e) : String(e);
    }
    this.loaded = true;
    this.emit();
  }

  private saveSeen() {
    try {
      this.storage.setItem(SEEN_KEY, JSON.stringify(this.seen));
    } catch {
      // 忽略
    }
  }

  isNew(s: SyncInfo): boolean {
    return !!s.head && this.seen[s.id] !== undefined && this.seen[s.id] !== s.head;
  }

  get newCount(): number {
    return this.syncs.filter((s) => this.isNew(s)).length;
  }

  markSeen(s: SyncInfo) {
    if (s.head) {
      this.seen[s.id] = s.head;
      this.saveSeen();
      this.emit();
    }
  }

  /** 處理 WebSocket 的 git.sync 事件。 */
  apply(u: SyncUpdate) {
    const s = this.syncs.find((x) => x.id === u.id);
    if (s) {
      s.state = u.state;
      if (u.new_head) s.head = u.new_head;
      if (u.error) s.last_error = u.error;
      else if (u.state !== 'error') delete s.last_error;
      s.last_checked = new Date().toISOString();
      if (hasNewCommits(u)) s.last_synced = s.last_checked;
    }
    if (hasNewCommits(u)) {
      const target = s;
      this.ctx.toasts.show(newCommitsText(u.name || target?.name || u.id, u), 'ok', target ? { label: '查看', run: () => this.open(target) } : undefined);
      if (this.ctx.webos.embedded && !document.hasFocus()) void this.ctx.webos.notify('Git 同步', newCommitsText(u.name, u)).catch(() => undefined);
    } else if (u.state === 'error' && u.error) {
      this.ctx.toasts.show(`同步「${u.name}」發生錯誤：${u.error}`, 'error');
    }
    this.emit();
    // 狀態穩定後重新讀取，取得 ahead／behind／時間等欄位
    clearTimeout(this.reloadTimer);
    if (!s || u.state !== 'syncing') this.reloadTimer = setTimeout(() => void this.load(), 400);
  }

  /** 在「檢視」模式開啟同步的 repo，停在最新的 head，可瀏覽新的 commit 與標籤。 */
  open(s: SyncInfo) {
    this.markSeen(s);
    this.ctx.navigate(syncViewState(s));
  }
}

const STATE_CLASS: Record<string, string> = { idle: 'ok', syncing: 'busy', cloning: 'busy', error: 'bad', diverged: 'warn' };

export class SyncView {
  readonly el = h('div', { class: 'sync-view' });
  private active = false;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private ctx: Ctx,
    private store: SyncStore,
  ) {
    store.subscribe(() => this.active && this.render());
  }

  show() {
    this.active = true;
    this.render();
    void this.store.load();
    this.timer = setInterval(() => (document.hidden ? undefined : void this.store.load()), 15000);
  }

  hide() {
    this.active = false;
    clearInterval(this.timer);
  }

  render() {
    const st = this.store;
    clear(this.el);
    this.el.append(h('div', { class: 'toolbar' }, btn('＋ 新增同步…', () => void this.add(), { kind: 'primary' }), btn('重新整理', () => void st.load()), h('span', { class: 'muted' }, '追蹤遠端 repo，有新 commit 時自動同步到本機（不會做破壞性操作）。')));
    if (!st.loaded) {
      this.el.append(spinner());
      return;
    }
    if (st.error) this.el.append(h('div', { class: 'banner error' }, `無法讀取同步清單：${st.error}`));
    if (!st.syncs.length && !st.error) this.el.append(emptyNote('還沒有同步項目。按「新增同步」開始追蹤一個遠端 repo。'));
    const list = h('ul', { role: 'list', class: 'sync-list' });
    for (const s of st.syncs) list.append(this.row(s));
    this.el.append(list);
  }

  private row(s: SyncInfo): HTMLElement {
    const st = this.store;
    const isNew = st.isNew(s);
    const busy = s.state === 'cloning' || s.state === 'syncing';
    const behind = s.behind ?? 0;
    const ahead = s.ahead ?? 0;
    return h(
      'li',
      { class: `sync-row st-${s.state}${isNew ? ' has-new' : ''}` },
      h(
        'div',
        { class: 'sr-main' },
        h(
          'div',
          { class: 'sr-title' },
          h('strong', {}, s.name),
          h('span', { class: `pill ${STATE_CLASS[s.state] ?? ''}`, role: 'status' }, syncStateText(s)),
          isNew ? h('span', { class: 'pill new', title: '有尚未查看的新 commit' }, '● 新 commit') : null,
          s.webhook ? h('span', { class: 'pill', title: '已啟用 webhook' }, 'webhook') : null,
        ),
        h('div', { class: 'muted small path' }, s.url),
        h('div', { class: 'muted small' }, `→ ${s.dest}　${s.mode === 'mirror' ? '鏡像（bare）' : '追蹤'}${s.branch ? `　分支 ${s.branch}` : ''}　每 ${s.interval_seconds} 秒${s.auto_pull ? '　自動拉取' : ''}`),
        h(
          'div',
          { class: 'small' },
          `最後檢查：${relativeTime(s.last_checked)}　最後同步：${relativeTime(s.last_synced)}`,
          s.head ? `　head ${shortSha(s.head, 8)}` : '',
          ahead || behind ? `　↑${ahead} ↓${behind}` : '',
          s.state === 'diverged' ? '　（本機與遠端已分歧，請手動處理）' : '',
        ),
        s.last_error ? h('div', { class: 'error small' }, s.last_error) : null,
        busy ? h('progress', { 'aria-label': '同步中' }) : null,
      ),
      h(
        'div',
        { class: 'sr-actions' },
        btn('開啟', () => st.open(s), { kind: 'primary', title: '以唯讀模式瀏覽最新的 commit 與標籤', disabled: s.state === 'cloning' }),
        btn('立即同步', () => void this.now(s), { disabled: busy || !!s.paused }),
        btn(s.paused ? '繼續' : '暫停', () => void this.patch(s, { paused: !s.paused })),
        btn('歷史', () => void this.history(s)),
        btn('編輯…', () => void this.edit(s)),
        btn('刪除…', () => void this.remove(s), { cls: 'danger-text' }),
      ),
    );
  }

  // ---- 操作 ----

  private async patch(s: SyncInfo, body: Record<string, unknown>) {
    try {
      await postJson(`sync/${encodeURIComponent(s.id)}`, body, 'PATCH');
      await this.store.load();
    } catch (e) {
      this.ctx.handleError(e);
    }
  }

  private async now(s: SyncInfo) {
    try {
      await postJson(`sync/${encodeURIComponent(s.id)}/now`);
      this.ctx.toasts.show(`已要求立即同步「${s.name}」`, 'info');
      s.state = 'syncing';
      this.render();
    } catch (e) {
      this.ctx.handleError(e);
    }
  }

  private async add() {
    const creds = await loadCredentials();
    const v = await formDialog({
      title: '新增同步',
      description: '建立後會立刻在背景複製（clone）一份到本機。',
      fields: [
        { name: 'name', label: '名稱', required: true },
        { name: 'url', label: '遠端網址（https、ssh、user@host:path，或本機 bare repo）', required: true, placeholder: 'https://github.com/owner/repo.git' },
        { name: 'dest', label: '本機目的地（虛擬路徑，必須不存在）', value: 'user:/repos/', required: true },
        { name: 'mode', label: '模式', type: 'select', value: 'track', options: [{ value: 'track', label: '追蹤（一般 repo，fetch；可自動快轉）' }, { value: 'mirror', label: '鏡像（bare，fetch --prune 所有分支與標籤）' }] },
        { name: 'branch', label: '分支（選填，空白為遠端預設分支）' },
        { name: 'interval', label: '檢查間隔（秒，最小 30）', type: 'number', value: '300', min: 30 },
        { name: 'credential', label: '憑證', type: 'select', options: credentialOptions(creds) },
        { name: 'auto_pull', label: '自動拉取（工作目錄乾淨且可快轉時更新目前分支；僅追蹤模式）', type: 'checkbox', value: false },
        { name: 'webhook', label: '啟用 webhook（遠端有新 commit 時主動通知，不必等輪詢）', type: 'checkbox', value: false },
      ],
      submit: '建立並開始複製',
      validate: (x) => {
        if (!/^[A-Za-z0-9_.-]+:\/.+/.test(String(x.dest).trim())) return '目的地要是虛擬路徑，例如 user:/repos/blink';
        const n = Number(x.interval);
        return Number.isFinite(n) && n >= 30 ? null : '檢查間隔最小 30 秒';
      },
      extra: btn('選擇上層資料夾…', () => void this.fillDest(), { cls: 'small' }),
    });
    if (!v) return;
    try {
      const r = await postJson<Partial<SyncInfo> & { webhook_secret?: string; id?: string }>('sync', {
        name: String(v.name).trim(),
        url: String(v.url).trim(),
        dest: String(v.dest).trim().replace(/\/+$/, ''),
        mode: v.mode,
        branch: String(v.branch).trim() || undefined,
        interval_seconds: Number(v.interval),
        credential_id: v.credential || undefined,
        auto_pull: v.auto_pull === true ? true : undefined,
        webhook: v.webhook === true ? true : undefined,
      });
      this.ctx.toasts.show(`已建立同步「${String(v.name).trim()}」，開始複製`, 'ok');
      await this.store.load();
      if (r?.webhook_secret) {
        const id = r.id ?? this.store.syncs.find((s) => s.name === String(v.name).trim())?.id ?? '';
        await infoDialog(
          'Webhook 設定',
          [
            { label: 'Webhook 網址', value: webhookUrl(location.origin, id) },
            { label: 'Secret', value: r.webhook_secret, secret: true },
          ],
          '密鑰只會顯示這一次，關閉後無法再查看；遺失時請刪除後重新建立。',
          [WEBHOOK_HINT],
        );
      }
    } catch (e) {
      this.ctx.handleError(e);
    }
  }

  /** 把對話框的目的地欄位換成選到的資料夾＋名稱。 */
  private async fillDest() {
    const dir = await pickFolder();
    if (!dir) return;
    const dest = document.querySelector<HTMLInputElement>('dialog input[id$="-dest"]');
    const name = document.querySelector<HTMLInputElement>('dialog input[id$="-name"]');
    if (dest) dest.value = `${dir.replace(/\/+$/, '')}/${(name?.value ?? '').trim() || 'repo'}`;
  }

  private async edit(s: SyncInfo) {
    const creds = await loadCredentials();
    const v = await formDialog({
      title: `編輯同步「${s.name}」`,
      fields: [
        { name: 'name', label: '名稱', value: s.name, required: true },
        { name: 'branch', label: '分支', value: s.branch ?? '' },
        { name: 'interval', label: '檢查間隔（秒，最小 30）', type: 'number', value: String(s.interval_seconds), min: 30 },
        { name: 'credential', label: '憑證', type: 'select', value: s.credential_id ?? '', options: credentialOptions(creds, s.url) },
        { name: 'auto_pull', label: '自動拉取', type: 'checkbox', value: !!s.auto_pull },
      ],
      validate: (x) => (Number(x.interval) >= 30 ? null : '檢查間隔最小 30 秒'),
    });
    if (!v) return;
    await this.patch(s, { name: String(v.name).trim(), branch: String(v.branch).trim() || undefined, interval_seconds: Number(v.interval), credential_id: v.credential || undefined, auto_pull: v.auto_pull === true });
  }

  private async remove(s: SyncInfo) {
    const v = await formDialog({
      title: `刪除同步「${s.name}」`,
      description: '預設只刪除同步設定，本機資料夾與其中的內容會保留。',
      danger: true,
      submit: '刪除',
      fields: [{ name: 'files', label: `同時刪除本機資料夾 ${s.dest}（無法復原）`, type: 'checkbox', value: false }],
    });
    if (!v) return;
    if (v.files === true && !(await confirmDialog('刪除本機檔案', `${s.dest} 底下的所有檔案會被永久刪除。`, '刪除檔案', true))) return;
    try {
      await deleteReq(`sync/${encodeURIComponent(s.id)}${v.files === true ? '?delete_files=1' : ''}`);
      this.ctx.toasts.show('已刪除同步', 'ok');
      await this.store.load();
    } catch (e) {
      this.ctx.handleError(e);
    }
  }

  private async history(s: SyncInfo) {
    const body = h('div', { class: 'hist-box' }, spinner());
    const dlg = h('dialog', { class: 'dlg wide' }, h('form', { method: 'dialog', 'aria-label': `${s.name} 的同步歷史` }, h('h2', {}, `同步歷史：${s.name}`), body, h('div', { class: 'dlg-buttons' }, h('button', { type: 'submit', class: 'primary' }, '關閉'))));
    const prev = document.activeElement as HTMLElement | null;
    document.body.append(dlg);
    dlg.addEventListener('close', () => {
      dlg.remove();
      prev?.focus?.();
    });
    dlg.showModal();
    try {
      const r = await getJson<{ events: SyncEvent[] }>(`sync/${encodeURIComponent(s.id)}/history`);
      clear(body);
      const evs = r.events ?? [];
      if (!evs.length) body.append(emptyNote('還沒有同步紀錄'));
      else {
        const table = h('table', { class: 'hist-table' }, h('thead', {}, h('tr', {}, ...['時間', '觸發', 'head 變化', '新 commit', '結果', '訊息'].map((t) => h('th', {}, t)))));
        const tb = h('tbody');
        const TRIG: Record<string, string> = { poll: '輪詢', webhook: 'Webhook', manual: '手動' };
        const RES: Record<string, string> = { updated: '已更新', up_to_date: '已是最新', diverged: '已分歧', error: '錯誤' };
        for (const e of evs) {
          tb.append(
            h(
              'tr',
              { class: `res-${e.result}` },
              h('td', {}, formatTime(e.time)),
              h('td', {}, TRIG[e.trigger] ?? e.trigger),
              h('td', { class: 'mono' }, e.old_head || e.new_head ? `${shortSha(e.old_head ?? '', 7)} → ${shortSha(e.new_head ?? '', 7)}` : ''),
              h('td', {}, e.new_commits ? String(e.new_commits) : ''),
              h('td', {}, RES[e.result] ?? e.result),
              h('td', {}, e.message ?? ''),
            ),
          );
        }
        table.append(tb);
        body.append(table);
      }
    } catch (e) {
      clear(body);
      body.append(h('div', { class: 'empty error' }, this.ctx.errorText(e)));
    }
  }
}
