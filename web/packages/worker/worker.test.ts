import { getEventListeners } from 'node:events';
import { describe, expect, it } from 'vitest';
import { WorkerPool, abortError, defineWorker, isAbortError, withTransfer, type TaskContext } from './index';
import { createFakeWorkerFactory } from './testing';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 可被取消的任務：每 5ms 檢查一次 signal。 */
async function cooperative(n: number, ctx: TaskContext) {
  for (let i = 0; i < n; i++) {
    ctx.signal.throwIfAborted();
    ctx.progress(i + 1);
    await sleep(5);
  }
  return n;
}

const handlers = {
  add: (p: { a: number; b: number }) => p.a + p.b,
  slow: (p: { ms: number }) => sleep(p.ms).then(() => p.ms),
  boom: () => {
    throw new TypeError('kaboom');
  },
  count: (p: { n: number }, ctx: TaskContext) => cooperative(p.n, ctx),
  hang: () => new Promise<never>(() => {}),
  bytes: (p: ArrayBuffer) => withTransfer({ len: p.byteLength, buf: p }, [p]),
};

function setup(size = 2, cancelTimeoutMs = 30) {
  const factory = createFakeWorkerFactory({ handlers });
  const pool = new WorkerPool({ size, factory, cancelTimeoutMs });
  return { factory, pool };
}

describe('WorkerPool', () => {
  it('runs tasks and returns results', async () => {
    const { pool, factory } = setup();
    await expect(pool.run('add', { a: 1, b: 2 })).resolves.toBe(3);
    expect(factory.created.length).toBe(1); // 需要時才建立
    pool.terminate();
  });

  it('limits concurrency to the pool size and queues the rest in order', async () => {
    const { pool, factory } = setup(2);
    const order: number[] = [];
    const ps = [30, 30, 5, 5].map((ms, i) => pool.run('slow', { ms }).then(() => order.push(i)));
    await sleep(0);
    expect(pool.stats).toMatchObject({ workers: 2, busy: 2, queued: 2, pending: 4 });
    await Promise.all(ps);
    expect(factory.created.length).toBe(2);
    expect(order.slice(2)).toEqual([2, 3]);
    expect(pool.stats).toEqual({ workers: 2, busy: 0, queued: 0, pending: 0 });
    pool.terminate();
  });

  it('reports progress', async () => {
    const { pool } = setup();
    const seen: unknown[] = [];
    await expect(pool.run('count', { n: 4 }, { onProgress: (v) => seen.push(v) })).resolves.toBe(4);
    expect(seen).toEqual([1, 2, 3, 4]);
    pool.terminate();
  });

  it('a throwing progress callback does not break the task', async () => {
    const { pool } = setup();
    await expect(
      pool.run('count', { n: 2 }, {
        onProgress: () => {
          throw new Error('cb');
        },
      }),
    ).resolves.toBe(2);
    pool.terminate();
  });

  it('transfers ArrayBuffers in both directions', async () => {
    const { pool } = setup();
    const buf = new ArrayBuffer(16);
    const r = await pool.run<{ len: number; buf: ArrayBuffer }>('bytes', buf, { transfer: [buf] });
    expect(buf.byteLength).toBe(0); // 已被轉移
    expect(r.len).toBe(16);
    expect(r.buf.byteLength).toBe(16);
    pool.terminate();
  });

  it('isolates handler errors to their own task', async () => {
    const { pool, factory } = setup(1);
    const results = await Promise.allSettled([pool.run('boom'), pool.run('add', { a: 2, b: 2 }), pool.run('nope')]);
    expect(results[0]).toMatchObject({ status: 'rejected', reason: { name: 'TypeError', message: 'kaboom' } });
    expect(results[1]).toMatchObject({ status: 'fulfilled', value: 4 });
    expect(results[2]).toMatchObject({ status: 'rejected' });
    expect(factory.created.length).toBe(1);
    pool.terminate();
  });

  it('a crashing worker rejects only its task and the pool respawns', async () => {
    const { pool, factory } = setup(1);
    const crashed = pool.run('slow', { ms: 50 });
    const next = pool.run('add', { a: 1, b: 1 });
    await sleep(5);
    factory.created[0].crash('segfault');
    await expect(crashed).rejects.toThrow(/crashed: segfault/);
    await expect(next).resolves.toBe(2);
    expect(factory.created.length).toBe(2);
    expect(factory.live()).toBe(1);
    pool.terminate();
    expect(factory.live()).toBe(0);
  });

  it('rejects a task whose payload cannot be cloned without hurting the worker', async () => {
    const { pool, factory } = setup(1);
    await expect(pool.run('add', { f: () => 1 })).rejects.toBeDefined();
    await expect(pool.run('add', { a: 1, b: 1 })).resolves.toBe(2);
    expect(factory.created.length).toBe(1);
    pool.terminate();
  });

  it('a failing factory rejects the task', async () => {
    const pool = new WorkerPool({
      size: 1,
      factory: () => {
        throw new Error('no worker');
      },
    });
    await expect(pool.run('x')).rejects.toThrow('no worker');
    expect(pool.stats).toEqual({ workers: 0, busy: 0, queued: 0, pending: 0 });
  });

  describe('cancellation', () => {
    it('rejects immediately when the signal is already aborted', async () => {
      const { pool, factory } = setup();
      await expect(pool.run('add', {}, { signal: AbortSignal.abort() })).rejects.toSatisfy(isAbortError);
      expect(factory.created.length).toBe(0);
      pool.terminate();
    });

    it('removes queued tasks without ever sending them to a worker', async () => {
      const { pool, factory } = setup(1);
      const first = pool.run('slow', { ms: 20 });
      const ac = new AbortController();
      const queued = pool.run('add', { a: 1, b: 1 }, { signal: ac.signal });
      expect(pool.stats.queued).toBe(1);
      ac.abort();
      await expect(queued).rejects.toSatisfy(isAbortError);
      expect(pool.stats.queued).toBe(0);
      await first;
      expect(factory.created[0].messages.filter((m) => (m as { type: string }).type === 'run').length).toBe(1);
      expect(getEventListeners(ac.signal, 'abort').length).toBe(0);
      pool.terminate();
    });

    it('cooperative cancel: the worker acks and is reused (no respawn)', async () => {
      const { pool, factory } = setup(1);
      const ac = new AbortController();
      const seen: unknown[] = [];
      const p = pool.run('count', { n: 1000 }, { signal: ac.signal, onProgress: (v) => seen.push(v) });
      await sleep(20);
      ac.abort();
      await expect(p).rejects.toSatisfy(isAbortError);
      const n = seen.length;
      expect(n).toBeGreaterThan(0);
      await expect(pool.run('add', { a: 3, b: 4 })).resolves.toBe(7);
      expect(seen.length).toBe(n); // 取消後不再回報進度
      expect(factory.created.length).toBe(1);
      expect(pool.stats).toEqual({ workers: 1, busy: 0, queued: 0, pending: 0 });
      expect(getEventListeners(ac.signal, 'abort').length).toBe(0);
      pool.terminate();
    });

    it('an unresponsive worker is terminated after the timeout and replaced', async () => {
      const { pool, factory } = setup(1, 20);
      const ac = new AbortController();
      const hung = pool.run('hang', undefined, { signal: ac.signal });
      await sleep(5);
      ac.abort();
      await expect(hung).rejects.toSatisfy(isAbortError);
      // 逾時前，Worker 仍被佔用，新任務排隊等待。
      const next = pool.run('add', { a: 1, b: 2 });
      expect(pool.stats.queued).toBe(1);
      await expect(next).resolves.toBe(3);
      expect(factory.created.length).toBe(2);
      expect(factory.created[0].terminated).toBe(true);
      expect(factory.live()).toBe(1);
      pool.terminate();
      expect(factory.live()).toBe(0);
    });

    it('a task finishing before the cancel timeout frees the worker without termination', async () => {
      const { pool, factory } = setup(1, 200);
      const ac = new AbortController();
      const p = pool.run('slow', { ms: 15 }, { signal: ac.signal });
      await sleep(3);
      ac.abort();
      await expect(p).rejects.toSatisfy(isAbortError);
      await expect(pool.run('add', { a: 1, b: 1 })).resolves.toBe(2);
      expect(factory.created.length).toBe(1);
      pool.terminate();
    });
  });

  describe('terminate', () => {
    it('rejects pending tasks, terminates workers and leaks nothing', async () => {
      const { pool, factory } = setup(2);
      const acs = [new AbortController(), new AbortController(), new AbortController()];
      const ps = acs.map((ac) => pool.run('hang', undefined, { signal: ac.signal }));
      const settled = ps.map((p) => p.catch((e: Error) => e.message));
      await sleep(5);
      expect(pool.stats).toMatchObject({ workers: 2, queued: 1, pending: 3 });
      pool.terminate();
      expect(await Promise.all(settled)).toEqual(Array(3).fill('worker pool terminated'));
      expect(pool.stats).toEqual({ workers: 0, busy: 0, queued: 0, pending: 0 });
      expect(factory.live()).toBe(0);
      expect(factory.listeners()).toBe(0);
      for (const ac of acs) expect(getEventListeners(ac.signal, 'abort').length).toBe(0);
      await expect(pool.run('add')).rejects.toThrow('terminated');
      expect(() => pool.terminate()).not.toThrow();
    });

    it('terminating while a cancel is pending clears the timer and the worker', async () => {
      const { pool, factory } = setup(1, 10_000);
      const ac = new AbortController();
      const p = pool.run('hang', undefined, { signal: ac.signal });
      await sleep(5);
      ac.abort();
      await expect(p).rejects.toSatisfy(isAbortError);
      pool.terminate(); // 若計時器沒清除，測試程序會被 10 秒的計時器拖住
      expect(factory.live()).toBe(0);
    });
  });

  it('many runs with cancellations leave no listeners, workers or pending jobs behind', async () => {
    const { pool, factory } = setup(3, 20);
    const ps: Promise<unknown>[] = [];
    const signals: AbortSignal[] = [];
    for (let i = 0; i < 60; i++) {
      const ac = new AbortController();
      signals.push(ac.signal);
      const task = i % 3 === 0 ? 'count' : i % 3 === 1 ? 'add' : 'hang';
      const p = pool.run(task, task === 'count' ? { n: 100 } : { a: i, b: 1 }, { signal: ac.signal }).catch(() => undefined);
      ps.push(p);
      if (task !== 'add') setTimeout(() => ac.abort(), 1 + (i % 7));
    }
    await Promise.all(ps);
    await sleep(60); // 讓逾時的 Worker 被汰換
    expect(pool.stats).toMatchObject({ busy: 0, queued: 0, pending: 0 });
    expect(factory.live()).toBeLessThanOrEqual(3);
    for (const s of signals) expect(getEventListeners(s, 'abort').length).toBe(0);
    pool.terminate();
    expect(factory.live()).toBe(0);
    expect(factory.listeners()).toBe(0);
  });

  it('validates the pool size', () => {
    expect(() => new WorkerPool({ size: 0, factory: () => createFakeWorkerFactory({ handlers: {} })() })).toThrow(RangeError);
  });
});

describe('defineWorker', () => {
  it('ignores malformed messages and tasks named after Object.prototype members', async () => {
    const sent: unknown[] = [];
    let onMessage: (ev: { data: unknown }) => void = () => {};
    defineWorker({ handlers: {}, scope: { addEventListener: (_t, fn) => (onMessage = fn), postMessage: (m) => void sent.push(m) } });
    onMessage({ data: 'hello' });
    onMessage({ data: { type: 'run', id: 1, task: 'toString' } });
    await sleep(0);
    expect(sent).toEqual([{ type: 'error', id: 1, name: 'Error', message: 'unknown task: toString' }]);
  });

  it('provides ctx.progress and ctx.signal and acks cancellation only after the handler settles', async () => {
    const sent: { type: string; id: number }[] = [];
    let onMessage: (ev: { data: unknown }) => void = () => {};
    let release!: () => void;
    defineWorker({
      handlers: {
        t: async (_p, ctx) => {
          ctx.progress(1);
          await new Promise<void>((r) => (release = r));
          ctx.progress(2); // 已取消：不送出
          return 'x';
        },
      },
      scope: { addEventListener: (_t, fn) => (onMessage = fn), postMessage: (m) => void sent.push(m as { type: string; id: number }) },
    });
    onMessage({ data: { type: 'run', id: 7, task: 't', payload: null } });
    await sleep(0);
    onMessage({ data: { type: 'cancel', id: 7 } });
    await sleep(0);
    expect(sent.map((m) => m.type)).toEqual(['progress']);
    release();
    await sleep(0);
    expect(sent.map((m) => m.type)).toEqual(['progress', 'cancelled']);
  });

  it('abortError / isAbortError', () => {
    expect(isAbortError(abortError())).toBe(true);
    expect(isAbortError(new Error('x'))).toBe(false);
    expect(isAbortError('x')).toBe(false);
  });
});
