import { describe, expect, it } from 'vitest';
import {
  ApiError,
  ServicesApi,
  actionsFor,
  budgetPercent,
  idleText,
  isAdminView,
  memoryText,
  sortServices,
  stateLabel,
  stopWarning,
  validateIdle,
  type Service,
} from './model';

const svc = (p: Partial<Service>): Service => ({ id: 'x', display_name: 'X', state: 'stopped', used_by_apps: [], ...p });

describe('服務管理員規則', () => {
  it('依狀態決定可用的動作', () => {
    expect(actionsFor({ state: 'stopped' })).toEqual({ start: true, stop: false, restart: false });
    expect(actionsFor({ state: 'failed' })).toEqual({ start: true, stop: false, restart: false });
    expect(actionsFor({ state: 'ready' })).toEqual({ start: false, stop: true, restart: true });
    expect(actionsFor({ state: 'idle' })).toEqual({ start: false, stop: true, restart: true });
    expect(actionsFor({ state: 'starting' })).toEqual({ start: false, stop: false, restart: false });
    expect(actionsFor({ state: 'stopping' })).toEqual({ start: false, stop: false, restart: false });
  });

  it('狀態文字', () => {
    expect(stateLabel('ready')).toEqual({ text: '執行中', tone: 'ok' });
    expect(stateLabel('failed').tone).toBe('bad');
    expect(stateLabel('weird').text).toBe('weird');
  });

  it('記憶體與閒置欄位', () => {
    expect(memoryText({ memory_mb_estimate: 16 })).toBe('預估 16 MB');
    expect(memoryText({ pid: 9, memory_mb: 12.34, memory_mb_estimate: 16 })).toBe('12.3 MB / 預估 16 MB');
    expect(idleText({ start_mode: 'always', idle_timeout: '5m0s', state: 'ready' })).toBe('—');
    expect(idleText({ start_mode: 'on_demand', idle_timeout: '5m0s', state: 'ready' })).toBe('5m0s');
    expect(idleText({ start_mode: 'on_demand', idle_timeout: '5m0s', state: 'idle', idle_stop_in_seconds: 42 })).toBe('5m0s（42 秒後停止）');
  });

  it('記憶體預算使用率', () => {
    expect(budgetPercent({ memory_budget_mb: 0, memory_in_use_mb: 100 })).toBeNull();
    expect(budgetPercent({ memory_budget_mb: 200, memory_in_use_mb: 50 })).toBe(25);
    expect(budgetPercent({ memory_budget_mb: 100, memory_in_use_mb: 300 })).toBe(100);
  });

  it('從回應判斷是否為 admin', () => {
    expect(isAdminView({ services: [], memory_budget_mb: 0, memory_in_use_mb: 0 })).toBe(true);
    expect(isAdminView({ services: [] })).toBe(false);
  });

  it('驗證閒置逾時', () => {
    for (const ok of ['90s', '5m', '1h30m', '24h', '1s']) expect(validateIdle(ok)).toBeNull();
    for (const bad of ['', 'abc', '5', '-1s', '0s', '25h', '5 m']) expect(validateIdle(bad)).not.toBeNull();
  });

  it('常駐服務排在前面，同類依 id 排序', () => {
    const out = sortServices([
      svc({ id: 'term-service', start_mode: 'on_demand' }),
      svc({ id: 'job-service', start_mode: 'always' }),
      svc({ id: 'x', start_mode: 'manual' }),
      svc({ id: 'fs-service', start_mode: 'always' }),
    ]);
    expect(out.map((s) => s.id)).toEqual(['fs-service', 'job-service', 'term-service', 'x']);
  });

  it('停止必需服務或有租約的服務時警告', () => {
    expect(stopWarning(svc({ id: 'eda-service', display_name: 'EDA' }))).toBe('確定要停止「EDA」？');
    const w = stopWarning(svc({ id: 'fs-service', display_name: '檔案', leases: 2 }));
    expect(w).toContain('系統運作必需');
    expect(w).toContain('2 個使用中的租約');
  });
});

describe('ServicesApi', () => {
  it('送出正確的方法、路徑與防 CSRF 標頭', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const api = new ServicesApi(async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(url.endsWith('/logs?lines=300') ? { lines: ['a'] } : { id: 'fs-service' }), { status: 200 });
    });
    await api.control('fs-service', 'restart');
    await api.setPolicy('term-service', { start_mode: 'manual' });
    expect(await api.logs('a/b')).toEqual(['a']);
    expect(calls[0].url).toBe('/api/services/fs-service/restart');
    expect(calls[0].init?.method).toBe('POST');
    expect((calls[0].init?.headers as Record<string, string>)['X-Requested-With']).toBe('webos');
    expect(calls[1].init?.method).toBe('PUT');
    expect(calls[1].init?.body).toBe('{"start_mode":"manual"}');
    expect(calls[2].url).toBe('/api/services/a%2Fb/logs?lines=300');
    expect((calls[2].init?.headers as Record<string, string>)['X-Requested-With']).toBeUndefined();
  });

  it('錯誤轉成 ApiError（使用 Gateway 的 error 欄位）', async () => {
    const api = new ServicesApi(async () => new Response(JSON.stringify({ error: 'start_mode must be always, on_demand or manual' }), { status: 400 }));
    const err = await api.setPolicy('x', { start_mode: 'bad' }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.message).toBe('start_mode must be always, on_demand or manual');
  });
});
