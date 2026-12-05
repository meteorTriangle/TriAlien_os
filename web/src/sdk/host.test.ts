import { describe, expect, it, vi } from 'vitest';
import { ApiError, type FileInfo, type fsApi } from '../api';
import { MAX_READ_BYTES, dispatch, errorMessage, type HostDeps } from './host';
import { PROTO, isEvent, isProgress, isRequest, isResponse, type Method, type Topic } from './protocol';

const file = (size: number, is_dir = false): FileInfo => ({ name: 'a', path: 'user:/a', size, mod_time: '', is_dir });

function deps() {
  const fs = {
    list: vi.fn(async () => [file(1)]),
    stat: vi.fn(async (p: string) => (p.endsWith('big') ? file(MAX_READ_BYTES + 1) : p.endsWith('dir') ? file(0, true) : file(3))),
    search: vi.fn(async () => []),
    mkdir: vi.fn(async () => file(0, true)),
    move: vi.fn(async () => file(1)),
    copy: vi.fn(async () => file(1)),
    delete: vi.fn(async () => undefined),
    downloadUrl: vi.fn((p: string) => `/dl?${p}`),
    read: vi.fn(async () => new ArrayBuffer(3)),
    write: vi.fn(async () => file(3)),
    upload: vi.fn(async () => file(3)),
    volumes: vi.fn(async () => [{ name: 'user', writable: true, trash: true }]),
  };
  const d: HostDeps = {
    me: () => ({ user_id: 'alice', groups: ['users'], is_admin: false, expires_at: 'x' }),
    fs: fs as unknown as typeof fsApi,
    args: vi.fn(() => ({ path: 'user:/a' })),
    openFile: vi.fn(),
    launch: vi.fn(),
    handlers: vi.fn(() => ({ handlers: [{ key: 'editor', appId: 'editor', title: 'Editor', role: 'edit' as const }], default: 'editor', custom: false })),
    openWith: vi.fn(),
    setDefault: vi.fn(),
    setTitle: vi.fn(),
    closeWindow: vi.fn(),
    focusWindow: vi.fn(),
    setFullscreen: vi.fn(async (_id: string, on: boolean) => ({ fullscreen: on, keyboardLocked: on })),
    notify: vi.fn(),
    jobs: { submit: vi.fn(async () => ({ id: 'j1' })), get: vi.fn(), cancel: vi.fn(async () => ({ id: 'j1' })) } as unknown as HostDeps['jobs'],
  };
  const topics: Topic[][] = [];
  const cancel = vi.fn();
  const progress = vi.fn();
  const ac = new AbortController();
  const ctx = { winId: 'w1', subscribe: (t: Topic[]) => topics.push(t), cancel, progress, signal: ac.signal };
  const call = (method: Method, params: Record<string, unknown> = {}) => dispatch(d, ctx, { proto: PROTO, id: 1, method, params });
  return { d, fs, call, topics, cancel, progress, signal: ac.signal };
}

describe('protocol guards', () => {
  it('accepts only well-formed requests', () => {
    expect(isRequest({ proto: PROTO, id: 1, method: 'fs.list', params: {} })).toBe(true);
    for (const bad of [
      null,
      'x',
      { proto: 'other', id: 1, method: 'fs.list', params: {} },
      { proto: PROTO, id: -1, method: 'fs.list', params: {} },
      { proto: PROTO, id: 1.5, method: 'fs.list', params: {} },
      { proto: PROTO, id: 1, method: 'eval', params: {} },
      { proto: PROTO, id: 1, method: 'constructor', params: {} },
      { proto: PROTO, id: 1, method: 'fs.list', params: [] },
      { proto: PROTO, id: 1, method: 'fs.list' },
    ]) {
      expect(isRequest(bad)).toBe(false);
    }
    expect(isResponse({ proto: PROTO, id: 1, result: 1 })).toBe(true);
    expect(isResponse({ proto: PROTO, id: 1, method: 'fs.list', params: {} })).toBe(false);
    expect(isEvent({ proto: PROTO, event: 'fs', data: {} })).toBe(true);
    expect(isEvent({ proto: PROTO, event: 'secret', data: {} })).toBe(false);
    expect(isProgress({ proto: PROTO, id: 1, progress: { loaded: 1, total: 2 } })).toBe(true);
    expect(isProgress({ proto: PROTO, id: 1, progress: { loaded: '1', total: 2 } })).toBe(false);
    expect(isProgress({ proto: PROTO, id: 1, result: 1 })).toBe(false);
  });
});

describe('dispatch', () => {
  it('session.me exposes only identity fields', async () => {
    const { call } = deps();
    expect((await call('session.me')).result).toEqual({ user_id: 'alice', groups: ['users'], is_admin: false });
  });

  it('validates string parameters', async () => {
    const { call, fs } = deps();
    await expect(call('fs.list', {})).rejects.toThrow('invalid parameter: path');
    await expect(call('fs.list', { path: 5 })).rejects.toThrow('invalid parameter');
    await expect(call('fs.list', { path: '' })).rejects.toThrow('invalid parameter');
    await expect(call('fs.list', { path: 'x'.repeat(5000) })).rejects.toThrow('invalid parameter');
    await expect(call('fs.move', { src: 'user:/a' })).rejects.toThrow('invalid parameter: dst');
    expect(fs.list).not.toHaveBeenCalled();
    expect((await call('fs.list', { path: 'user:/' })).result).toHaveLength(1);
  });

  it('fs.read refuses directories and huge files, and transfers the buffer', async () => {
    const { call, fs } = deps();
    await expect(call('fs.read', { path: 'user:/dir' })).rejects.toThrow('is a directory');
    await expect(call('fs.read', { path: 'user:/big' })).rejects.toThrow('too large');
    expect(fs.read).not.toHaveBeenCalled();
    const r = await call('fs.read', { path: 'user:/a' });
    expect((r.result as { data: ArrayBuffer }).data.byteLength).toBe(3);
    expect(r.transfer).toHaveLength(1);
  });

  it('fs.write accepts only ArrayBuffer or string and strict overwrite flag', async () => {
    const { call, fs } = deps();
    await expect(call('fs.write', { path: 'user:/a', data: { evil: 1 } })).rejects.toThrow('invalid parameter: data');
    await call('fs.write', { path: 'user:/a', data: 'hi', overwrite: 'yes' });
    expect(fs.write).toHaveBeenLastCalledWith('user:/a', 'hi', false);
    await call('fs.write', { path: 'user:/a', data: new ArrayBuffer(1), overwrite: true });
    expect(fs.write).toHaveBeenLastCalledWith('user:/a', expect.any(ArrayBuffer), true);
  });

  it('window and app methods act on the calling window only', async () => {
    const { call, d } = deps();
    await call('window.setTitle', { title: 'T' });
    expect(d.setTitle).toHaveBeenCalledWith('w1', 'T');
    await call('window.close');
    expect(d.closeWindow).toHaveBeenCalledWith('w1');
    await call('window.focus');
    expect(d.focusWindow).toHaveBeenCalledWith('w1');
    expect((await call('window.fullscreen', { on: true })).result).toEqual({ fullscreen: true, keyboardLocked: true });
    expect(d.setFullscreen).toHaveBeenCalledWith('w1', true);
    await expect(call('window.fullscreen', { on: 'yes' })).rejects.toThrow('invalid parameter: on');
    expect((await call('app.args')).result).toEqual({ path: 'user:/a' });
    await call('app.launch', { appId: 'about', args: { a: 'b', n: 1, __proto__: 'x' } });
    expect(d.launch).toHaveBeenCalledWith('about', { a: 'b' });
    await call('app.open', { path: 'user:/a.txt' });
    expect(d.openFile).toHaveBeenCalledWith('user:/a.txt');
    expect((await call('app.handlers', { path: 'user:/a.txt' })).result).toMatchObject({ default: 'editor' });
    expect(d.handlers).toHaveBeenCalledWith('user:/a.txt');
    await call('app.openWith', { path: 'user:/a.txt', key: 'editor' });
    expect(d.openWith).toHaveBeenCalledWith('user:/a.txt', 'editor');
    await call('app.setDefault', { path: 'user:/a.txt', key: 'viewer' });
    expect(d.setDefault).toHaveBeenLastCalledWith('user:/a.txt', 'viewer');
    await call('app.setDefault', { path: 'user:/a.txt', key: null });
    expect(d.setDefault).toHaveBeenLastCalledWith('user:/a.txt', null);
    await expect(call('app.setDefault', { path: 'user:/a.txt' })).rejects.toThrow('invalid parameter: key');
    await expect(call('app.openWith', { path: 'user:/a.txt', key: 'x'.repeat(200) })).rejects.toThrow('invalid parameter: key');
    await call('notify', { title: 'Hi', body: 5 });
    expect(d.notify).toHaveBeenCalledWith('Hi', '');
    expect((await call('fs.downloadUrl', { path: 'user:/a' })).result).toBe('/dl?user:/a');
    await call('fs.downloadUrl', { path: 'user:/a', inline: 'true' });
    expect(d.fs.downloadUrl).toHaveBeenLastCalledWith('user:/a', false);
    await call('fs.downloadUrl', { path: 'user:/a', inline: true });
    expect(d.fs.downloadUrl).toHaveBeenLastCalledWith('user:/a', true);
  });

  it('jobs.submit and jobs.cancel validate their parameters', async () => {
    const { call, d } = deps();
    expect((await call('jobs.submit', { type: 'eda.export', params: { input: 'user:/a.kicad_pcb', kind: 'pdf' } })).result).toEqual({ id: 'j1' });
    expect(d.jobs.submit).toHaveBeenCalledWith('eda.export', { input: 'user:/a.kicad_pcb', kind: 'pdf' });
    for (const params of [undefined, null, 'x', [1]]) {
      await expect(call('jobs.submit', { type: 'a.b', params })).rejects.toThrow('invalid parameter: params');
    }
    await expect(call('jobs.submit', { params: {} })).rejects.toThrow('invalid parameter: type');
    await call('jobs.cancel', { id: 'j1' });
    expect(d.jobs.cancel).toHaveBeenCalledWith('j1');
    await expect(call('jobs.cancel', { id: 5 })).rejects.toThrow('invalid parameter: id');
  });

  it('fs.upload requires a Blob and passes progress/abort from the context', async () => {
    const { call, fs, progress, signal } = deps();
    await expect(call('fs.upload', { path: 'user:/a', data: 'text' })).rejects.toThrow('invalid parameter: data');
    await expect(call('fs.upload', { path: 'user:/a', data: new ArrayBuffer(1) })).rejects.toThrow('invalid parameter: data');
    await expect(call('fs.upload', { data: new Blob(['x']) })).rejects.toThrow('invalid parameter: path');
    expect(fs.upload).not.toHaveBeenCalled();
    await call('fs.upload', { path: 'user:/a', data: new Blob(['x']), overwrite: 1 });
    expect(fs.upload).toHaveBeenLastCalledWith('user:/a', expect.any(Blob), { overwrite: false, onProgress: progress, signal });
    await call('fs.upload', { path: 'user:/a', data: new Blob(['x']), overwrite: true });
    expect(fs.upload).toHaveBeenLastCalledWith('user:/a', expect.any(Blob), expect.objectContaining({ overwrite: true }));
  });

  it('cancel validates the id and only uses the context cancel', async () => {
    const { call, cancel } = deps();
    await expect(call('cancel', { id: '1' })).rejects.toThrow('invalid parameter: id');
    await expect(call('cancel', { id: 1.5 })).rejects.toThrow('invalid parameter: id');
    await expect(call('cancel', {})).rejects.toThrow('invalid parameter: id');
    await call('cancel', { id: 7 });
    expect(cancel).toHaveBeenCalledWith(7);
  });

  it('fs.volumes', async () => {
    const { call } = deps();
    expect((await call('fs.volumes')).result).toEqual([{ name: 'user', writable: true, trash: true }]);
  });

  it('events.subscribe keeps only known topics', async () => {
    const { call, topics } = deps();
    expect((await call('events.subscribe', { topics: ['fs', 'secret', 'sys', 1] })).result).toEqual(['fs', 'sys']);
    await call('events.subscribe', { topics: 'fs' });
    expect(topics).toEqual([['fs', 'sys'], []]);
  });

  it('error messages are passed through for API errors', () => {
    expect(errorMessage(new ApiError(403, 'permission denied'))).toBe('permission denied');
    expect(errorMessage(new Error('x'.repeat(500)))).toHaveLength(200);
    expect(errorMessage('weird')).toBe('error');
  });
});
