import { describe, expect, it, vi } from 'vitest';
import type { Ctx } from './ctx';
import type { Events } from './events';
import { Jobs } from './jobs';
import type { JobUpdate, SyncInfo, SyncUpdate } from './types';
import { SyncStore } from './views/sync';

function fakeEvents() {
  const ls: Record<string, ((d: never) => void)[]> = {};
  const ev = { on: (t: string, fn: (d: never) => void) => ((ls[t] ??= []).push(fn), () => undefined) } as unknown as Events;
  return { ev, emit: (t: string, d: unknown) => ls[t]?.forEach((f) => f(d as never)) };
}

describe('Jobs：背景任務追蹤', () => {
  it('依 job 事件更新進度，完成時 resolve', async () => {
    const { ev, emit } = fakeEvents();
    const jobs = new Jobs(ev, async () => ({ id: 'j1', state: 'running', progress: 0 }), 10_000);
    const changes: number[] = [];
    jobs.onChange = () => changes.push(jobs.active.size);
    const p = jobs.track('j1', '擷取');
    emit('job', { id: 'j1', state: 'running', progress: 0.5, message: '接收物件' } satisfies JobUpdate);
    expect(jobs.active.get('j1')?.update.progress).toBe(0.5);
    emit('job', { id: 'other', state: 'succeeded', progress: 1 });
    expect(jobs.active.size).toBe(1);
    emit('job', { id: 'j1', state: 'succeeded', progress: 1, result: { head: 'abc' } });
    const done = await p;
    expect(done.state).toBe('succeeded');
    expect(jobs.active.size).toBe(0);
    expect(changes.at(-1)).toBe(0);
    jobs.stop();
  });

  it('事件遺失時以輪詢備援', async () => {
    const { ev } = fakeEvents();
    let n = 0;
    const jobs = new Jobs(ev, async (id) => ({ id, state: ++n < 3 ? 'running' : 'failed', progress: 0.2, error: 'boom' }), 5);
    const done = await jobs.track('j2', 'push');
    expect(done.state).toBe('failed');
    expect(done.error).toBe('boom');
    jobs.stop();
  });
});

function fakeStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
}

const sync = (over: Partial<SyncInfo> = {}): SyncInfo => ({ id: 's1', name: 'up', url: 'https://x/y.git', dest: 'user:/synced/up', mode: 'track', interval_seconds: 300, state: 'idle', head: 'aaa111', ...over });

describe('SyncStore：git.sync 事件與新 commit 指示', () => {
  const setup = (list: SyncInfo[]) => {
    const { ev, emit } = fakeEvents();
    const toasts: [string, string, unknown][] = [];
    const navigate = vi.fn();
    const ctx = {
      events: ev,
      toasts: { show: (m: string, k: string, a: unknown) => toasts.push([m, k, a]) },
      webos: { embedded: false, notify: () => Promise.resolve(null) },
      errorText: (e: unknown) => String(e),
      navigate,
    } as unknown as Ctx;
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ syncs: list })));
    vi.stubGlobal('document', { hasFocus: () => true });
    const store = new SyncStore(ctx, fakeStorage());
    return { store, emit, toasts, navigate };
  };

  it('第一次載入不算「新」；head 變動且有 new_commits 時顯示 toast 與徽章', async () => {
    const { store, emit, toasts } = setup([sync()]);
    store.start();
    await store.load();
    expect(store.newCount).toBe(0);
    const u: SyncUpdate = { id: 's1', name: 'up', state: 'idle', old_head: 'aaa111', new_head: 'bbb222', new_commits: 3 };
    emit('git.sync', u);
    expect(toasts.length).toBe(1);
    expect(toasts[0][0]).toContain('3 個新 commit');
    expect(store.syncs[0].head).toBe('bbb222');
    expect(store.newCount).toBe(1);
    expect(store.isNew(store.syncs[0])).toBe(true);
  });

  it('只有狀態變化沒有新 commit：不彈 new-commit toast；錯誤狀態彈錯誤 toast', async () => {
    const { store, emit, toasts } = setup([sync()]);
    store.start();
    await store.load();
    emit('git.sync', { id: 's1', name: 'up', state: 'syncing' });
    expect(toasts.length).toBe(0);
    emit('git.sync', { id: 's1', name: 'up', state: 'error', error: 'auth failed' });
    expect(toasts[0][1]).toBe('error');
    expect(store.syncs[0].last_error).toBe('auth failed');
  });

  it('open：標記已看過並以唯讀檢視最新 head 開啟', async () => {
    const { store, emit, navigate } = setup([sync()]);
    store.start();
    await store.load();
    emit('git.sync', { id: 's1', name: 'up', state: 'idle', old_head: 'aaa111', new_head: 'bbb222', new_commits: 1 });
    store.open(store.syncs[0]);
    expect(navigate).toHaveBeenCalledWith({ repo: 'user:/synced/up', rev: 'bbb222', view: 'graph' });
    expect(store.newCount).toBe(0);
  });
});
