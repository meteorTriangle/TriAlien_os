import { describe, expect, it } from 'vitest';
import { ApiError, type ServiceInfo } from './api';
import { HEARTBEAT_MS, LEASE_TTL_SECONDS, ServiceLeases, startErrorText, stateText, type LeaseApi } from './services';

const svc = (id: string, state: ServiceInfo['state'] = 'ready'): ServiceInfo => ({ id, display_name: `服務 ${id}`, state, used_by_apps: ['x'] });

class FakeApi implements LeaseApi {
  calls: string[] = [];
  acquireErr: Error | null = null;
  heartbeatErr: Error | null = null;
  gate: Promise<void> | null = null;
  async acquire(id: string, lease: string, ttl: number) {
    this.calls.push(`acquire:${id}:${lease}:${ttl}`);
    if (this.gate) await this.gate;
    if (this.acquireErr) throw this.acquireErr;
    return svc(id);
  }
  async heartbeat(id: string, lease: string) {
    this.calls.push(`heartbeat:${id}:${lease}`);
    if (this.heartbeatErr) throw this.heartbeatErr;
  }
  async release(id: string, lease: string) {
    this.calls.push(`release:${id}:${lease}`);
  }
  releaseOnUnload(id: string, lease: string) {
    this.calls.push(`unload:${id}:${lease}`);
  }
  of(prefix: string) {
    return this.calls.filter((c) => c.startsWith(prefix));
  }
}

function make() {
  const api = new FakeApi();
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const leases = new ServiceLeases({
    api,
    session: 'tab 1',
    setInterval: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearInterval: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  return { api, leases, timers };
}

describe('ServiceLeases', () => {
  it('acquires every service, reports status and starts one heartbeat timer', async () => {
    const { api, leases, timers } = make();
    const status: string[] = [];
    await leases.open('w1', ['eda-service', 'other'], (t) => status.push(t));
    expect(api.of('acquire')).toHaveLength(2);
    expect(api.of('acquire:eda-service')[0]).toMatch(new RegExp(`:${LEASE_TTL_SECONDS}$`));
    expect(status.at(-1)).toContain('已就緒');
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(HEARTBEAT_MS);
    expect(leases.active).toBe(1);
  });

  it('builds lease ids the server accepts (<= 64 chars, safe charset) and unique per attempt', async () => {
    const { api, leases } = make();
    await leases.open('win:with/odd chars', ['eda-service']);
    leases.close('win:with/odd chars');
    await leases.open('win:with/odd chars', ['eda-service']);
    const ids = api.of('acquire').map((c) => c.split(':')[2]!);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
    expect(new Set(ids).size).toBe(2);
  });

  it('releases the leases and stops the timer when the window closes', async () => {
    const { api, leases, timers } = make();
    await leases.open('w1', ['a', 'b']);
    leases.close('w1');
    expect(api.of('release')).toHaveLength(2);
    expect(timers[0]!.cleared).toBe(true);
    expect(leases.active).toBe(0);
    leases.close('w1'); // 重複關閉無害
    expect(api.of('release')).toHaveLength(2);
  });

  it('keeps the timer while another window still holds leases', async () => {
    const { leases, timers } = make();
    await leases.open('w1', ['a']);
    await leases.open('w2', ['a']);
    leases.close('w1');
    expect(timers[0]!.cleared).toBe(false);
    leases.close('w2');
    expect(timers[0]!.cleared).toBe(true);
  });

  it('turns a failed start into a readable error and releases what it already acquired', async () => {
    const { api, leases } = make();
    let n = 0;
    const orig = api.acquire.bind(api);
    api.acquire = async (id, lease, ttl) => {
      if (++n === 2) throw new ApiError(429, '記憶體不足，請關閉其他 App');
      return orig(id, lease, ttl);
    };
    await expect(leases.open('w1', ['a', 'b'])).rejects.toThrow('記憶體不足，請關閉其他 App');
    expect(api.of('release:a')).toHaveLength(1);
    expect(leases.active).toBe(0);
  });

  it('can retry after a failure', async () => {
    const { api, leases } = make();
    api.acquireErr = new ApiError(503, '服務目前無法使用，請稍後再試');
    await expect(leases.open('w1', ['a'])).rejects.toThrow('服務目前無法使用');
    api.acquireErr = null;
    await leases.open('w1', ['a']);
    expect(leases.active).toBe(1);
  });

  it('releases a lease that completes after the window was closed during startup', async () => {
    const { api, leases } = make();
    let open!: () => void;
    api.gate = new Promise<void>((r) => (open = r));
    const p = leases.open('w1', ['a']);
    leases.close('w1'); // 啟動中關閉視窗
    open();
    await expect(p).rejects.toThrow('closed');
    expect(api.of('release:a').length).toBeGreaterThanOrEqual(1);
    expect(leases.active).toBe(0);
  });

  it('heartbeats every lease, and re-acquires a lost one (404)', async () => {
    const { api, leases } = make();
    await leases.open('w1', ['a']);
    await leases.beat();
    expect(api.of('heartbeat:a')).toHaveLength(1);
    api.heartbeatErr = new ApiError(404, 'lease not found');
    const before = api.of('acquire').length;
    await leases.beat();
    expect(api.of('acquire')).toHaveLength(before + 1);
    // 其他錯誤不重新 acquire。
    api.heartbeatErr = new ApiError(0, 'network error');
    await leases.beat();
    expect(api.of('acquire')).toHaveLength(before + 1);
  });

  it('does not heartbeat a service that is still starting', async () => {
    const { api, leases } = make();
    let open!: () => void;
    api.gate = new Promise<void>((r) => (open = r));
    const p = leases.open('w1', ['a']);
    await leases.beat();
    expect(api.of('heartbeat')).toHaveLength(0);
    open();
    await p;
  });

  it('releases with keepalive when the page unloads', async () => {
    const { api, leases } = make();
    await leases.open('w1', ['a']);
    leases.closeAllOnUnload();
    expect(api.of('unload:a')).toHaveLength(1);
    expect(api.of('release')).toHaveLength(0);
    expect(leases.active).toBe(0);
  });

  it('updates the status text of windows waiting for a service', async () => {
    const { api, leases } = make();
    let open!: () => void;
    api.gate = new Promise<void>((r) => (open = r));
    const status: string[] = [];
    const p = leases.open('w1', ['a'], (t) => status.push(t));
    leases.onServiceState(svc('a', 'starting'));
    leases.onServiceState(svc('other', 'starting')); // 別的服務：忽略
    expect(status.at(-1)).toBe('正在啟動「服務 a」…');
    open();
    await p;
    leases.onServiceState(svc('a', 'starting')); // 已就緒後不再更新
    expect(status.at(-1)).toContain('已就緒');
  });
});

describe('texts', () => {
  it('describes every state', () => {
    for (const s of ['stopped', 'starting', 'ready', 'idle', 'stopping', 'failed'] as const) expect(stateText(svc('x', s))).toContain('服務 x');
  });
  it('maps errors to messages', () => {
    expect(startErrorText(new ApiError(0, 'network error'))).toContain('無法連線');
    expect(startErrorText(new ApiError(404, 'x'))).toContain('找不到');
    expect(startErrorText(new ApiError(429, '記憶體不足，請關閉其他 App'))).toBe('記憶體不足，請關閉其他 App');
    expect(startErrorText(new Error('boom'))).toBe('boom');
    expect(startErrorText('weird')).toBe('服務無法啟動');
  });
});
