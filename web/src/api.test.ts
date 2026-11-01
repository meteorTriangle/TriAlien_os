import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, fsApi, setUnauthorizedHandler } from './api';

function stubFetch(status: number, body: string, headers: Record<string, string> = {}) {
  const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(status === 204 ? null : body, { status, headers }));
  vi.stubGlobal('fetch', f);
  return f;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(() => {});
});

describe('api', () => {
  it('GET sends no CSRF header; POST sends it with JSON body', async () => {
    let f = stubFetch(200, '{"a":1}');
    expect(await api('GET', '/api/x')).toEqual({ a: 1 });
    expect((f.mock.calls[0][1].headers as Record<string, string>)['X-Requested-With']).toBeUndefined();
    f = stubFetch(200, '{}');
    await api('POST', '/api/y', { k: 'v' });
    const init = f.mock.calls[0][1];
    expect(init.headers).toMatchObject({ 'X-Requested-With': 'webos', 'Content-Type': 'application/json' });
    expect(init.body).toBe('{"k":"v"}');
    expect(init.credentials).toBe('same-origin');
  });

  it('maps errors, Retry-After and 401', async () => {
    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);
    stubFetch(429, '{"error":"too many attempts"}', { 'Retry-After': '7' });
    const err = await api('POST', '/api/auth/login', {}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, message: 'too many attempts', retryAfter: 7 });
    expect(onUnauth).not.toHaveBeenCalled();
    stubFetch(401, 'not json');
    await expect(api('GET', '/api/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(onUnauth).toHaveBeenCalledOnce();
  });

  it('handles 204', async () => {
    stubFetch(204, '');
    expect(await api('POST', '/api/auth/logout')).toBeUndefined();
  });

  it('fsApi encodes paths and uploads raw bodies', async () => {
    let f = stubFetch(200, '{"entries":[]}');
    await fsApi.list('user:/a b/&x=1');
    expect(f.mock.calls[0][0]).toBe('/api/fs/list?path=user%3A%2Fa%20b%2F%26x%3D1');
    f = stubFetch(201, '{"name":"a"}');
    await fsApi.write('user:/a.txt', 'hello', true);
    expect(f.mock.calls[0][0]).toBe('/api/fs/upload?path=user%3A%2Fa.txt&overwrite=1');
    expect(f.mock.calls[0][1].body).toBe('hello');
    expect(f.mock.calls[0][1].headers).toMatchObject({ 'Content-Type': 'application/octet-stream', 'X-Requested-With': 'webos' });
    expect(fsApi.downloadUrl('user:/x y')).toBe('/api/fs/download?path=user%3A%2Fx%20y');
    expect(fsApi.downloadUrl('user:/a.mp4', true)).toBe('/api/fs/download?path=user%3A%2Fa.mp4&inline=1');
  });

  it('fsApi.volumes', async () => {
    const f = stubFetch(200, '{"volumes":[{"name":"user","writable":true,"trash":true}]}');
    expect(await fsApi.volumes()).toEqual([{ name: 'user', writable: true, trash: true }]);
    expect(f.mock.calls[0][0]).toBe('/api/fs/volumes');
  });
});

class FakeXHR {
  static last: FakeXHR;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown;
  status = 0;
  statusText = '';
  responseText = '';
  aborted = false;
  upload: { onprogress?: (e: { loaded: number; total: number; lengthComputable: boolean }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  constructor() {
    FakeXHR.last = this;
  }
  open(m: string, u: string) {
    this.method = m;
    this.url = u;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  getResponseHeader() {
    return null;
  }
  send(b: unknown) {
    this.body = b;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  respond(status: number, text: string) {
    this.status = status;
    this.responseText = text;
    this.onload?.();
  }
}

describe('fsApi.upload', () => {
  it('streams the blob with CSRF header and reports progress', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const prog = vi.fn();
    const blob = new Blob(['hello']);
    const p = fsApi.upload('user:/a b.txt', blob, { overwrite: true, onProgress: prog });
    const x = FakeXHR.last;
    expect([x.method, x.url]).toEqual(['POST', '/api/fs/upload?path=user%3A%2Fa%20b.txt&overwrite=1']);
    expect(x.headers).toMatchObject({ 'X-Requested-With': 'webos', 'Content-Type': 'application/octet-stream' });
    expect(x.body).toBe(blob);
    x.upload.onprogress?.({ loaded: 2, total: 5, lengthComputable: true });
    expect(prog).toHaveBeenCalledWith(2, 5);
    x.respond(201, '{"name":"a b.txt"}');
    expect(await p).toEqual({ name: 'a b.txt' });
  });

  it('maps errors, conflicts and cancellation', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    let p = fsApi.upload('user:/a', new Blob(['x']));
    expect(FakeXHR.last.url).not.toContain('overwrite');
    FakeXHR.last.respond(409, '{"error":"file already exists"}');
    await expect(p).rejects.toMatchObject({ status: 409, message: 'file already exists' });

    p = fsApi.upload('user:/a', new Blob(['x']));
    FakeXHR.last.respond(200, 'not json');
    await expect(p).rejects.toMatchObject({ message: 'invalid response' });

    const ac = new AbortController();
    p = fsApi.upload('user:/a', new Blob(['x']), { signal: ac.signal });
    ac.abort();
    expect(FakeXHR.last.aborted).toBe(true);
    await expect(p).rejects.toMatchObject({ message: 'canceled' });

    await expect(fsApi.upload('user:/a', new Blob(['x']), { signal: ac.signal })).rejects.toMatchObject({ message: 'canceled' });

    p = fsApi.upload('user:/a', new Blob(['x']));
    FakeXHR.last.onerror?.();
    await expect(p).rejects.toMatchObject({ message: 'network error' });
  });
});
