import { describe, expect, it } from 'vitest';
import { GitError, fetchFile, getJson, looksBinary, onUnavailable, postJson, queryString, timing } from './client';
import { GraphStore, PALETTE, colorOf, dotPosition, edgeSegments, hitRow, laneX, maxLaneOf, visibleRange } from './graph';
import {
  buildQuery,
  describeError,
  groupStatus,
  hasNewCommits,
  hostOfUrl,
  jobText,
  loadRecent,
  parseUrlState,
  relativeTime,
  revKind,
  saveRecent,
  splitMessage,
  syncViewState,
  touchRecent,
  webhookUrl,
  type KV,
} from './model';
import type { GraphRow, StatusFile } from './types';

const row = (sha: string, lane: number, edges: GraphRow['edges'] = []): GraphRow => ({ sha, parents: [], author: { name: 'a' }, time: '2026-01-01T00:00:00Z', subject: sha, refs: [], lane, edges });
const G = { rowH: 20, laneW: 14, x0: 4 };

describe('graph 繪製模型', () => {
  it('欄位 x 座標與線段：直線與換欄的曲線', () => {
    expect(laneX(0, G)).toBe(11);
    expect(laneX(2, G)).toBe(39);
    const segs = edgeSegments(row('a', 0, [{ from: 0, to: 0, color: 1 }, { from: 0, to: 1, color: 2 }, { from: 2, to: 2, color: 0 }]), 100, G);
    expect(segs).toEqual([
      { x1: 11, y1: 110, x2: 11, y2: 130, color: 1, curve: false },
      { x1: 11, y1: 110, x2: 25, y2: 130, color: 2, curve: true },
      { x1: 39, y1: 110, x2: 39, y2: 130, color: 0, curve: false },
    ]);
  });
  it('圓點位置與顏色', () => {
    expect(dotPosition(row('a', 1, [{ from: 0, to: 0, color: 3 }, { from: 1, to: 1, color: 5 }]), 40, G)).toEqual({ x: 25, y: 50, color: 5 });
    expect(dotPosition(row('a', 2), 0, G).color).toBe(2);
    expect(colorOf(PALETTE.length + 1)).toBe(PALETTE[1]);
    expect(colorOf(-1)).toBe(PALETTE[PALETTE.length - 1]);
  });
  it('可見範圍與點擊對應', () => {
    expect(visibleRange(0, 100, 20, 1000, 2)).toEqual({ first: 0, last: 7 });
    expect(visibleRange(2000, 100, 20, 1000, 2)).toEqual({ first: 98, last: 107 });
    expect(visibleRange(19990, 100, 20, 1000, 2).last).toBe(1000);
    expect(visibleRange(0, 100, 20, 0)).toEqual({ first: 0, last: 0 });
    expect(hitRow(45, 20, 10)).toBe(2);
    expect(hitRow(-1, 20, 10)).toBe(-1);
    expect(hitRow(200, 20, 10)).toBe(-1);
  });
  it('maxLaneOf', () => {
    expect(maxLaneOf([row('a', 0, [{ from: 0, to: 3, color: 0 }]), row('b', 2)])).toBe(3);
  });
});

describe('GraphStore 分頁', () => {
  const mk = (total: number | undefined, size = 10) => {
    const calls: [number, number][] = [];
    const store = new GraphStore(
      async (skip, limit) => {
        calls.push([skip, limit]);
        const n = Math.min(limit, Math.max(0, (total ?? 35) - skip));
        return { total, rows: Array.from({ length: n }, (_, i) => row(`c${skip + i}`, (skip + i) % 3)) };
      },
      size,
    );
    return { store, calls };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('總數未知：以佔位列觸發載入，最後一頁不滿時得知總數', async () => {
    const { store, calls } = mk(undefined);
    expect(store.total).toBe(10);
    store.ensure(0, 5);
    await flush();
    expect(store.rowAt(3)?.sha).toBe('c3');
    expect(store.total).toBe(20);
    store.ensure(15, 25);
    await flush();
    store.ensure(25, 35);
    await flush();
    store.ensure(30, 40);
    await flush();
    expect(store.exact).toBe(true);
    expect(store.total).toBe(35);
    expect(calls.map((c) => c[0])).toEqual([0, 10, 20, 30]);
  });
  it('總數已知：可跳到遠處載入，不重複請求', async () => {
    const { store, calls } = mk(10000, 200);
    store.ensure(0, 10);
    await flush();
    expect(store.total).toBe(10000);
    store.ensure(5000, 5030);
    store.ensure(5000, 5030);
    await flush();
    expect(store.rowAt(5001)?.sha).toBe('c5001');
    expect(store.rowAt(100)?.sha).toBe('c100');
    expect(store.rowAt(1000)).toBeUndefined();
    expect(calls.map((c) => c[0])).toEqual([0, 5000]);
    expect(store.indexOf('c5001')).toBe(5001);
    expect(store.loaded).toBe(400);
  });
  it('reset 後舊請求的結果被丟棄；失敗不會無限重試', async () => {
    let fail = true;
    let resolveSlow: (() => void) | undefined;
    const store = new GraphStore((skip) => {
      if (fail) return Promise.reject(new Error('boom'));
      return new Promise((r) => (resolveSlow = () => r({ rows: [row(`s${skip}`, 0)] })));
    }, 10);
    store.ensure(0, 5);
    await flush();
    expect(store.error).toBe('boom');
    store.ensure(0, 5);
    await flush();
    fail = false;
    store.retry();
    store.ensure(0, 5);
    store.reset();
    resolveSlow?.();
    await flush();
    expect(store.rowAt(0)).toBeUndefined();
  });
  it('同時請求數有上限', async () => {
    const { store, calls } = mk(1000, 10);
    store.ensure(0, 200);
    expect(calls.length).toBe(3);
  });
});

describe('model：網址狀態', () => {
  it('解析與還原', () => {
    const s = parseUrlState('?repo=user:/projects/blink&rev=v1.0&view=files&path=src/a.c&base=v0.9&sha=ABCDEF1');
    expect(s).toEqual({ repo: 'user:/projects/blink', rev: 'v1.0', view: 'files', path: 'src/a.c', base: 'v0.9', sha: 'abcdef1' });
    expect(parseUrlState(buildQuery(s))).toEqual(s);
    expect(buildQuery({ repo: 'user:/a', view: 'graph' })).toBe('?repo=user%3A%2Fa');
    expect(buildQuery({})).toBe('');
  });
  it('拒絕不合法的值', () => {
    expect(parseUrlState('?repo=/etc/passwd&rev=-x&view=evil&path=../../x&sha=zz')).toEqual({});
    expect(parseUrlState('?repo=user:/a/../b')).toEqual({});
    expect(parseUrlState({ repo: 'user:/p/', rev: 'main' })).toEqual({ repo: 'user:/p', rev: 'main' });
  });
  it('rev 可以是 HEAD~2、v1.0^{commit}', () => {
    expect(parseUrlState({ rev: 'HEAD~2' }).rev).toBe('HEAD~2');
    expect(parseUrlState({ rev: 'v1.0^{commit}' }).rev).toBe('v1.0^{commit}');
    expect(parseUrlState({ rev: 'a b' }).rev).toBeUndefined();
  });
});

describe('model：最近開啟與狀態分組', () => {
  it('touchRecent 去重、置頂、限制數量', () => {
    expect(touchRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(touchRecent(['a', 'b'], 'x', 2)).toEqual(['x', 'a']);
  });
  it('localStorage 讀寫與壞資料', () => {
    const data = new Map<string, string>();
    const kv: KV = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
    expect(loadRecent(kv)).toEqual([]);
    saveRecent(kv, ['user:/a', 'user:/b']);
    expect(loadRecent(kv)).toEqual(['user:/a', 'user:/b']);
    data.set('webos.git.recent.v1', '{bad');
    expect(loadRecent(kv)).toEqual([]);
    data.set('webos.git.recent.v1', JSON.stringify(['user:/ok', 5, '/etc']));
    expect(loadRecent(kv)).toEqual(['user:/ok']);
  });
  it('groupStatus：已暫存／未暫存／未追蹤／衝突', () => {
    const f = (path: string, index: string, worktree: string, conflicted = false): StatusFile => ({ path, index, worktree, conflicted });
    const g = groupStatus([f('a', 'M', '.'), f('b', '.', 'M'), f('c', 'M', 'M'), f('d', '?', '?'), f('e', 'U', 'U', true), f('f', 'A', '.')]);
    expect(g.staged.map((x) => x.path)).toEqual(['a', 'c', 'f']);
    expect(g.unstaged.map((x) => x.path)).toEqual(['b', 'c']);
    expect(g.untracked.map((x) => x.path)).toEqual(['d']);
    expect(g.conflicted.map((x) => x.path)).toEqual(['e']);
  });
  it('revKind', () => {
    expect(revKind('v1', { sha: 'x', type: 'tag' }, undefined)).toBe('tag');
    expect(revKind('main', { sha: 'x', type: 'commit', ref: 'refs/heads/main' }, undefined)).toBe('branch');
    expect(revKind('abc', { sha: 'x', type: 'commit' }, undefined)).toBe('commit');
  });
});

describe('model：錯誤與同步文字', () => {
  it('unsafe_repo 帶出 file／key／value／reason', () => {
    const v = describeError('unsafe_repo', 'x', { file: '.git/config', key: 'core.fsmonitor', value: '/tmp/x', reason: 'executes a program' });
    expect(v.unsafe).toEqual({ file: '.git/config', key: 'core.fsmonitor', value: '/tmp/x', reason: 'executes a program' });
  });
  it('conflict 帶出檔案；git_failed 帶 stderr；unavailable 可重試', () => {
    expect(describeError('conflict', '', { files: ['a', 'b'] }).files).toEqual(['a', 'b']);
    expect(describeError('git_failed', 'bad', { stderr: 'fatal: x' }).message).toContain('fatal: x');
    expect(describeError('unavailable', '').retryable).toBe(true);
    expect(describeError('zzz', '').title).toBe('發生錯誤');
  });
  it('其他顯示文字', () => {
    expect(splitMessage('a\n\nb\nc')).toEqual({ title: 'a', body: 'b\nc' });
    expect(relativeTime('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:05:00Z'))).toBe('5 分鐘前');
    expect(relativeTime(undefined)).toBe('尚未');
    expect(webhookUrl('https://x.y', 'a/b')).toBe('https://x.y/api/git/webhook/a%2Fb');
    expect(hasNewCommits({ new_commits: 2 })).toBe(true);
    expect(hasNewCommits({ old_head: 'a', new_head: 'a' })).toBe(false);
    expect(syncViewState({ dest: 'user:/r', head: 'abc123' })).toEqual({ repo: 'user:/r', rev: 'abc123', view: 'graph' });
    expect(jobText({ state: 'running', progress: 0.456, message: '接收物件' })).toBe('46%　接收物件');
    expect(hostOfUrl('https://user@github.com/a/b.git')).toBe('github.com');
    expect(hostOfUrl('git@github.com:a/b.git')).toBe('github.com');
  });
});

describe('client', () => {
  const realFetch = globalThis.fetch;
  const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  const restore = () => {
    globalThis.fetch = realFetch;
  };

  it('queryString 略過空值，布林轉 1', () => {
    expect(queryString({ a: 'x y', b: undefined, c: true, d: false, e: 0, f: '' })).toBe('?a=x+y&c=1&e=0');
  });
  it('錯誤格式轉成 GitError（含 detail）', async () => {
    globalThis.fetch = (async () => respond(409, { error: 'unsafe_repo', message: 'no', detail: { key: 'core.sshCommand' } })) as typeof fetch;
    try {
      await getJson('status', { repo: 'user:/x' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(GitError);
      expect((e as GitError).code).toBe('unsafe_repo');
      expect((e as GitError).detail?.key).toBe('core.sshCommand');
    } finally {
      restore();
    }
  });
  it('非 JSON 的 503 視為 unavailable 並重試；通知 UI', async () => {
    let n = 0;
    const seen: boolean[] = [];
    onUnavailable((w) => seen.push(w));
    const oldSleep = timing.sleep;
    timing.sleep = async () => {};
    globalThis.fetch = (async () => (++n < 3 ? respond(503, 'service starting') : respond(200, { ok: 1 }))) as typeof fetch;
    try {
      expect(await getJson('status', { repo: 'r' })).toEqual({ ok: 1 });
      expect(n).toBe(3);
      expect(seen).toEqual([true, false]);
    } finally {
      timing.sleep = oldSleep;
      restore();
      onUnavailable(() => {});
    }
  });
  it('重試次數用盡後丟出 unavailable', async () => {
    const old = { ...timing };
    timing.sleep = async () => {};
    timing.retries = 2;
    globalThis.fetch = (async () => respond(503, { error: 'unavailable', message: 'x' })) as typeof fetch;
    try {
      await expect(getJson('status')).rejects.toMatchObject({ code: 'unavailable' });
    } finally {
      Object.assign(timing, old);
      restore();
    }
  });
  it('POST 帶 CSRF 標頭與 JSON；GET 不帶', async () => {
    const calls: RequestInit[] = [];
    globalThis.fetch = (async (_u: string, init: RequestInit) => {
      calls.push(init);
      return respond(200, {});
    }) as typeof fetch;
    try {
      await postJson('stage', { repo: 'r', paths: ['a'] });
      await getJson('status', { repo: 'r' });
      expect((calls[0].headers as Record<string, string>)['X-Requested-With']).toBe('webos');
      expect(calls[0].body).toBe('{"repo":"r","paths":["a"]}');
      expect((calls[1].headers as Record<string, string>)['X-Requested-With']).toBeUndefined();
    } finally {
      restore();
    }
  });
  it('fetchFile：二進位偵測與 blob sha 標頭', async () => {
    globalThis.fetch = (async () => new Response(new Uint8Array([1, 0, 2]), { headers: { 'X-Git-Blob-Sha': 'abc', 'Content-Type': 'application/octet-stream' } })) as typeof fetch;
    try {
      const f = await fetchFile('r', 'v1', 'x.bin');
      expect(f.binary).toBe(true);
      expect(f.blobSha).toBe('abc');
      expect(looksBinary(new TextEncoder().encode('hello 中文'))).toBe(false);
    } finally {
      restore();
    }
  });
});

describe('graphParams', () => {
  it('依篩選與搜尋組出查詢', async () => {
    const { graphParams } = await import('./graph');
    expect(graphParams('r', { filter: 'all', text: '', kind: 'grep' })).toEqual({ repo: 'r', all: true });
    expect(graphParams('r', { filter: 'head', text: ' fix ', kind: 'author' })).toEqual({ repo: 'r', author: 'fix' });
    expect(graphParams('r', { filter: 'rev', rev: 'v1.0', text: 'x', kind: 'pickaxe', path: 'a.c' })).toEqual({ repo: 'r', rev: 'v1.0', pickaxe: 'x', path: 'a.c' });
    expect(graphParams('r', { filter: 'branch:dev', text: '', kind: 'grep' })).toEqual({ repo: 'r', rev: 'dev' });
  });
});
