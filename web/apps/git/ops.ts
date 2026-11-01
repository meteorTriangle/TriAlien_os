// 會改變 repo 的操作與其確認對話框（graph 的右鍵選單與分支畫面共用）。
import { confirmDialog } from '../shared/dialog';
import { GitError, getJson, postJson } from './client';
import type { Ctx } from './ctx';
import { hostOfUrl, shortSha } from './model';
import type { Credential, Remote } from './types';
import { formDialog, typeToConfirm } from './widgets';

const BAD_CHARS = /[\s~^:?*[\\]/;

export function validRefName(name: string): string | null {
  if (!name) return '請輸入名稱';
  if (BAD_CHARS.test(name) || name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.includes('..') || name.includes('@{') || name.endsWith('.lock')) {
    return '名稱不合法（不可含空白、~ ^ : ? * [ \\、..，且不可以 - 開頭）';
  }
  return null;
}

export async function createBranch(ctx: Ctx, start?: string, defaultName = '') {
  const v = await formDialog({
    title: '建立分支',
    fields: [
      { name: 'name', label: '分支名稱', value: defaultName, required: true },
      { name: 'start', label: '起點（分支、標籤或 commit）', value: start ?? 'HEAD' },
      { name: 'checkout', label: '建立後切換過去', type: 'checkbox', value: true },
    ],
    submit: '建立',
    validate: (x) => validRefName(String(x.name).trim()),
  });
  if (!v) return;
  const name = String(v.name).trim();
  await ctx.mutate('branch/create', { name, start: String(v.start).trim() || undefined, checkout: v.checkout === true }, { ok: `已建立分支 ${name}` });
}

export async function createTag(ctx: Ctx, rev?: string) {
  const v = await formDialog({
    title: '建立標籤',
    description: '填寫說明會建立附註標籤（annotated）；留空則是輕量標籤。',
    fields: [
      { name: 'name', label: '標籤名稱', required: true },
      { name: 'rev', label: '位置（commit 或 ref）', value: rev ?? 'HEAD' },
      { name: 'message', label: '說明（選填）', type: 'textarea', rows: 3 },
    ],
    submit: '建立',
    validate: (x) => validRefName(String(x.name).trim()),
  });
  if (!v) return;
  const name = String(v.name).trim();
  const message = String(v.message).trim();
  await ctx.mutate('tag/create', { name, rev: String(v.rev).trim() || undefined, message: message || undefined }, { ok: `已建立標籤 ${name}` });
}

export async function deleteTag(ctx: Ctx, name: string) {
  if (!(await confirmDialog('刪除標籤', `確定要刪除標籤「${name}」？（遠端的標籤不受影響）`, '刪除', true))) return;
  await ctx.mutate('tag/delete', { name }, { ok: `已刪除標籤 ${name}` });
  if (ctx.st.rev === name) ctx.backToHead();
}

export async function deleteBranch(ctx: Ctx, name: string) {
  if (!(await confirmDialog('刪除分支', `確定要刪除分支「${name}」？`, '刪除', true))) return;
  const r = await ctx.mutate('branch/delete', { name }, { ok: `已刪除分支 ${name}`, quiet: true });
  if (r !== undefined) return;
  // 還沒合併的分支需要 force
  if (await confirmDialog('無法刪除', `「${name}」可能含有尚未合併的 commit，強制刪除後這些 commit 可能遺失。仍要刪除？`, '強制刪除', true)) {
    await ctx.mutate('branch/delete', { name, force: true }, { ok: `已刪除分支 ${name}` });
  }
}

export async function renameBranch(ctx: Ctx, old: string) {
  const v = await formDialog({ title: '重新命名分支', fields: [{ name: 'name', label: '新名稱', value: old, required: true }], validate: (x) => validRefName(String(x.name).trim()) });
  if (!v) return;
  await ctx.mutate('branch/rename', { old, new: String(v.name).trim() }, { ok: '已重新命名' });
}

export interface CheckoutTarget {
  ref?: string;
  sha?: string;
  tag?: string;
  /** 以 start 建立新的本機分支 name 並切換。 */
  create?: { name: string; start: string };
}

/** 切換分支、檢出標籤／commit（detached）。有會被覆寫的變更時詢問是否強制。 */
export async function checkout(ctx: Ctx, t: CheckoutTarget): Promise<boolean> {
  const label = t.create?.name ?? t.ref ?? t.tag ?? shortSha(t.sha ?? '');
  const ok = t.tag || t.sha ? `已檢出 ${label}（detached HEAD）` : `已切換到 ${label}`;
  // 以遠端分支建立本機分支：合約的 checkout 沒有 start 參數，改用 branch/create{checkout:true}
  const attempt = (force: boolean) =>
    t.create
      ? postJson('branch/create', { repo: ctx.repo, name: t.create.name, start: t.create.start, checkout: true })
      : postJson('checkout', { repo: ctx.repo, ref: t.ref, sha: t.sha, tag: t.tag, force: force || undefined });
  try {
    await attempt(false);
  } catch (e) {
    if (!(e instanceof GitError && e.code === 'dirty')) {
      ctx.handleError(e);
      return false;
    }
    if (!(await confirmDialog('有未提交的變更', `${ctx.errorText(e)}\n\n強制切換會丟棄會被覆寫的變更，無法復原。`, '強制切換', true))) return false;
    try {
      await attempt(true);
    } catch (e2) {
      ctx.handleError(e2);
      return false;
    }
  }
  ctx.toasts.show(ok, 'ok');
  ctx.backToHead();
  await ctx.refresh();
  return true;
}

export async function merge(ctx: Ctx, rev: string) {
  const v = await formDialog({
    title: `合併 ${rev} 到目前分支`,
    fields: [
      {
        name: 'mode',
        label: '合併方式',
        type: 'select',
        value: 'ff',
        options: [
          { value: 'ff', label: '可快轉就快轉（ff）' },
          { value: 'no-ff', label: '一律建立合併 commit（no-ff）' },
          { value: 'ff-only', label: '只允許快轉（ff-only）' },
        ],
      },
      { name: 'message', label: '合併訊息（選填）', type: 'textarea', rows: 2 },
    ],
    submit: '合併',
  });
  if (!v) return;
  await ctx.mutate('merge', { rev, mode: v.mode, message: String(v.message).trim() || undefined }, { ok: `已合併 ${rev}` });
}

export async function rebase(ctx: Ctx, onto: string) {
  if (!(await confirmDialog('Rebase', `把目前分支的 commit 重新接到「${onto}」之後（會改寫這些 commit）。\n只支援非互動式；發生衝突時可以繼續、跳過或中止。`, 'Rebase', true))) return;
  await ctx.mutate('rebase', { onto }, { ok: `已 rebase 到 ${onto}` });
}

export async function cherryPick(ctx: Ctx, revs: string[]) {
  if (!(await confirmDialog('Cherry-pick', `把 ${revs.map((r) => shortSha(r)).join('、')} 套用到目前分支？`, '套用'))) return;
  await ctx.mutate('cherry-pick', { revs }, { ok: '已 cherry-pick' });
}

export async function revert(ctx: Ctx, rev: string) {
  if (!(await confirmDialog('還原 commit', `建立一個新 commit 來還原 ${shortSha(rev)} 的變更？`, '還原'))) return;
  await ctx.mutate('revert', { rev }, { ok: '已還原' });
}

export async function reset(ctx: Ctx, rev: string) {
  const v = await formDialog({
    title: `重設目前分支到 ${shortSha(rev)}`,
    description: 'soft：只移動分支；mixed：同時重設暫存區（保留工作目錄）；hard：連工作目錄一起丟棄，未提交的變更會永久消失。',
    fields: [
      {
        name: 'mode',
        label: '模式',
        type: 'select',
        value: 'mixed',
        options: [
          { value: 'soft', label: 'soft' },
          { value: 'mixed', label: 'mixed' },
          { value: 'hard', label: 'hard（危險）' },
        ],
      },
    ],
    submit: '重設',
  });
  if (!v) return;
  if (v.mode === 'hard' && !(await typeToConfirm('Hard reset', '這會丟棄所有未提交的變更，且無法復原。', 'RESET'))) return;
  await ctx.mutate('reset', { rev, mode: v.mode, confirm: v.mode === 'hard' ? true : undefined }, { ok: `已重設（${String(v.mode)}）` });
}

// ---- 遠端 ----

export async function loadCredentials(): Promise<Credential[]> {
  try {
    return (await getJson<{ credentials: Credential[] }>('credentials')).credentials ?? [];
  } catch {
    return [];
  }
}

export function credentialOptions(creds: Credential[], url = ''): { value: string; label: string }[] {
  const host = hostOfUrl(url);
  return [
    { value: '', label: '自動（依主機比對）' },
    ...creds.map((c) => ({ value: c.id, label: `${c.label}（${c.kind === 'ssh-key' ? 'SSH' : (c.host ?? 'token')}）${host && c.host === host ? ' ✓' : ''}` })),
  ];
}

export async function loadRemotes(ctx: Ctx): Promise<Remote[]> {
  try {
    return (await getJson<{ remotes: Remote[] }>('remotes', { repo: ctx.repo })).remotes ?? [];
  } catch (e) {
    if (e instanceof GitError) ctx.handleError(e);
    return [];
  }
}

const NO_REMOTE = '這個 repo 還沒有遠端，請先到「分支」新增';

export async function fetchRemote(ctx: Ctx) {
  const remotes = await loadRemotes(ctx);
  if (!remotes.length) {
    ctx.toasts.show(NO_REMOTE, 'error');
    return;
  }
  await ctx.startJob('fetch', { repo: ctx.repo, prune: true, tags: true }, '擷取（fetch）');
}

export async function pull(ctx: Ctx) {
  const remotes = await loadRemotes(ctx);
  if (!remotes.length) {
    ctx.toasts.show(NO_REMOTE, 'error');
    return;
  }
  const creds = await loadCredentials();
  const v = await formDialog({
    title: '拉取（pull）',
    fields: [
      { name: 'remote', label: '遠端', type: 'select', value: remotes[0].name, options: remotes.map((r) => ({ value: r.name, label: r.name })) },
      {
        name: 'mode',
        label: '整合方式',
        type: 'select',
        value: 'ff-only',
        options: [
          { value: 'ff-only', label: '只允許快轉（ff-only，最安全）' },
          { value: 'merge', label: '合併（merge）' },
          { value: 'rebase', label: 'Rebase' },
        ],
      },
      { name: 'credential', label: '憑證', type: 'select', options: credentialOptions(creds, remotes[0].url) },
    ],
    submit: '拉取',
  });
  if (!v) return;
  await ctx.startJob('pull', { repo: ctx.repo, remote: v.remote, mode: v.mode, credential_id: v.credential || undefined }, '拉取（pull）');
}

export async function push(ctx: Ctx) {
  const remotes = await loadRemotes(ctx);
  if (!remotes.length) {
    ctx.toasts.show(NO_REMOTE, 'error');
    return;
  }
  const creds = await loadCredentials();
  const st = ctx.status;
  const v = await formDialog({
    title: '推送（push）',
    description: st && !st.detached ? `分支：${st.branch}${st.upstream ? `　上游：${st.upstream}` : '（尚未設定上游）'}` : undefined,
    fields: [
      { name: 'remote', label: '遠端', type: 'select', value: remotes[0].name, options: remotes.map((r) => ({ value: r.name, label: r.name })) },
      { name: 'set_upstream', label: '設定為上游（-u）', type: 'checkbox', value: !st?.upstream },
      { name: 'tags', label: '一併推送標籤', type: 'checkbox', value: false },
      { name: 'force', label: '強制推送（--force-with-lease，遠端被別人更新過時會拒絕）', type: 'checkbox', value: false },
      { name: 'credential', label: '憑證', type: 'select', options: credentialOptions(creds, remotes[0].url) },
    ],
    submit: '推送',
  });
  if (!v) return;
  if (v.force === true && !(await confirmDialog('強制推送', '強制推送會改寫遠端的歷史，別人可能因此遺失 commit。', '強制推送', true))) return;
  await ctx.startJob(
    'push',
    {
      repo: ctx.repo,
      remote: v.remote,
      branch: st && !st.detached ? st.branch : undefined,
      set_upstream: v.set_upstream === true || undefined,
      tags: v.tags === true || undefined,
      force_with_lease: v.force === true || undefined,
      credential_id: v.credential || undefined,
    },
    '推送（push）',
  );
}

export async function cloneDialog(ctx: Ctx) {
  const creds = await loadCredentials();
  const base = ctx.repo ? ctx.repo.slice(0, ctx.repo.lastIndexOf('/')) : '';
  const v = await formDialog({
    title: '複製遠端 repo（clone）',
    description: '目的地資料夾必須不存在，其上層資料夾需要寫入權限。',
    fields: [
      { name: 'url', label: '網址（https、ssh、user@host:path，或本機 bare repo 例如 user:/repos/x.git）', required: true, placeholder: 'https://github.com/owner/repo.git' },
      { name: 'dest', label: '目的地（虛擬路徑）', value: base ? `${base}/` : 'user:/', required: true },
      { name: 'kind', label: '分支或標籤', type: 'select', value: 'branch', options: [{ value: 'branch', label: '分支' }, { value: 'tag', label: '標籤' }] },
      { name: 'ref', label: '名稱（選填，空白表示預設分支）' },
      { name: 'depth', label: '淺層複製深度（選填，空白表示完整歷史）', type: 'number', min: 1 },
      { name: 'credential', label: '憑證', type: 'select', options: credentialOptions(creds) },
    ],
    submit: '開始複製',
    validate: (x) => (/^[A-Za-z0-9_.-]+:\/.+/.test(String(x.dest).trim()) ? null : '目的地要是虛擬路徑，例如 user:/projects/repo'),
  });
  if (!v) return;
  const dest = String(v.dest).trim().replace(/\/+$/, '');
  const ref = String(v.ref).trim();
  const depth = Number(v.depth) > 0 ? Number(v.depth) : undefined;
  const done = await ctx.startJob(
    'clone',
    { url: String(v.url).trim(), dest, branch: ref && v.kind === 'branch' ? ref : undefined, tag: ref && v.kind === 'tag' ? ref : undefined, depth, credential_id: v.credential || undefined },
    '複製（clone）',
  );
  if (done?.state === 'succeeded') {
    const res = done.result as { repo?: string } | undefined;
    ctx.navigate({ repo: res?.repo ?? dest, rev: undefined, view: 'graph' });
  }
}

export async function addRemote(ctx: Ctx) {
  const v = await formDialog({
    title: '新增遠端',
    fields: [
      { name: 'name', label: '名稱', value: 'origin', required: true },
      { name: 'url', label: '網址', required: true },
    ],
    validate: (x) => validRefName(String(x.name).trim()),
  });
  if (!v) return;
  await ctx.mutate('remote/add', { name: String(v.name).trim(), url: String(v.url).trim() }, { ok: '已新增遠端' });
}

export async function setRemoteUrl(ctx: Ctx, r: Remote) {
  const v = await formDialog({ title: `設定「${r.name}」的網址`, fields: [{ name: 'url', label: '網址', value: r.url, required: true }] });
  if (!v) return;
  await ctx.mutate('remote/set-url', { name: r.name, url: String(v.url).trim() }, { ok: '已更新網址' });
}

export async function removeRemote(ctx: Ctx, r: Remote) {
  if (!(await confirmDialog('移除遠端', `確定要移除遠端「${r.name}」？（不會刪除遠端上的任何東西）`, '移除', true))) return;
  await ctx.mutate('remote/remove', { name: r.name }, { ok: '已移除遠端' });
}
