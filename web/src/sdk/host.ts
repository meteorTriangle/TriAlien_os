// 殼層端的 SDK：接收 App（iframe）的請求，代為呼叫 API。只接受同源、且來自已開啟視窗的 iframe 的訊息。
import { ApiError, fsApi, jobsApi, type Me } from '../api';
import { PROTO, TOPICS, isRequest, str, type HandlersResult, type Request, type Response, type Topic, type WindowState } from './protocol';

/** fs.read 一次讀入記憶體的上限；更大的檔案請用 fs.downloadUrl。 */
export const MAX_READ_BYTES = 64 << 20;

export interface HostDeps {
  me(): Me;
  fs: typeof fsApi;
  args(winId: string): Record<string, string>;
  openFile(path: string): void;
  launch(appId: string, args: Record<string, string>): void;
  handlers(path: string): HandlersResult;
  openWith(path: string, key: string): void;
  setDefault(path: string, key: string | null): void;
  setTitle(winId: string, title: string): void;
  closeWindow(winId: string): void;
  focusWindow(winId: string): void;
  /** EDA 全螢幕（只限宣告 keyboardLock 的 App；其他 App 丟出錯誤）。 */
  setFullscreen(winId: string, on: boolean): Promise<WindowState>;
  notify(title: string, body: string): void;
  jobs: typeof jobsApi;
}

export interface Ctx {
  winId: string;
  subscribe(topics: Topic[]): void;
  /** 回報進行中請求的進度（上傳）。 */
  progress?(loaded: number, total: number): void;
  /** 請求被 App 取消時觸發。 */
  signal?: AbortSignal;
  /** 取消同一個 App 的另一個進行中請求。 */
  cancel?(id: number): void;
}

export interface Result {
  result: unknown;
  transfer?: Transferable[];
}

function strArgs(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof v !== 'object' || v === null) return out;
  for (const [k, val] of Object.entries(v).slice(0, 16)) {
    if (typeof val === 'string' && k !== '__proto__' && k.length <= 64 && val.length <= 4096) out[k] = val;
  }
  return out;
}

/** 執行一個 SDK 請求。參數一律重新驗證（App 視為不可信）。 */
export async function dispatch(deps: HostDeps, ctx: Ctx, req: Request): Promise<Result> {
  const p = req.params;
  switch (req.method) {
    case 'session.me': {
      const me = deps.me();
      return { result: { user_id: me.user_id, groups: [...me.groups], is_admin: me.is_admin } };
    }
    case 'app.args':
      return { result: deps.args(ctx.winId) };
    case 'app.open':
      deps.openFile(str(p, 'path'));
      return { result: null };
    case 'app.launch':
      deps.launch(str(p, 'appId', 64), strArgs(p.args));
      return { result: null };
    case 'app.handlers':
      return { result: deps.handlers(str(p, 'path')) };
    case 'app.openWith':
      deps.openWith(str(p, 'path'), str(p, 'key', 128));
      return { result: null };
    case 'app.setDefault':
      deps.setDefault(str(p, 'path'), p.key === null ? null : str(p, 'key', 128));
      return { result: null };
    case 'window.setTitle':
      deps.setTitle(ctx.winId, str(p, 'title', 200));
      return { result: null };
    case 'window.close':
      deps.closeWindow(ctx.winId);
      return { result: null };
    case 'window.focus':
      deps.focusWindow(ctx.winId);
      return { result: null };
    case 'window.fullscreen':
      if (typeof p.on !== 'boolean') throw new Error('invalid parameter: on');
      return { result: await deps.setFullscreen(ctx.winId, p.on) };
    case 'notify':
      deps.notify(str(p, 'title', 200), typeof p.body === 'string' ? p.body.slice(0, 1000) : '');
      return { result: null };
    case 'events.subscribe': {
      const topics = Array.isArray(p.topics) ? p.topics.filter((t): t is Topic => (TOPICS as readonly unknown[]).includes(t)) : [];
      ctx.subscribe(topics);
      return { result: topics };
    }
    case 'fs.list':
      return { result: await deps.fs.list(str(p, 'path')) };
    case 'fs.stat':
      return { result: await deps.fs.stat(str(p, 'path')) };
    case 'fs.search':
      return { result: await deps.fs.search(str(p, 'path'), str(p, 'query', 256)) };
    case 'fs.mkdir':
      return { result: await deps.fs.mkdir(str(p, 'path')) };
    case 'fs.move':
      return { result: await deps.fs.move(str(p, 'src'), str(p, 'dst')) };
    case 'fs.copy':
      return { result: await deps.fs.copy(str(p, 'src'), str(p, 'dst')) };
    case 'fs.delete':
      await deps.fs.delete(str(p, 'path'));
      return { result: null };
    case 'fs.downloadUrl':
      return { result: deps.fs.downloadUrl(str(p, 'path'), p.inline === true) };
    case 'fs.volumes':
      return { result: await deps.fs.volumes() };
    case 'fs.read': {
      const path = str(p, 'path');
      const info = await deps.fs.stat(path);
      if (info.is_dir) throw new Error('is a directory');
      if (info.size > MAX_READ_BYTES) throw new Error('file too large; use fs.downloadUrl');
      const data = await deps.fs.read(path);
      return { result: { data }, transfer: [data] };
    }
    case 'fs.write': {
      const path = str(p, 'path');
      const data = p.data;
      if (!(data instanceof ArrayBuffer) && typeof data !== 'string') throw new Error('invalid parameter: data');
      return { result: await deps.fs.write(path, data, p.overwrite === true) };
    }
    case 'fs.upload': {
      const path = str(p, 'path');
      const data = p.data;
      if (!(data instanceof Blob)) throw new Error('invalid parameter: data');
      return { result: await deps.fs.upload(path, data, { overwrite: p.overwrite === true, onProgress: ctx.progress, signal: ctx.signal }) };
    }
    case 'jobs.submit': {
      const type = str(p, 'type');
      if (typeof p.params !== 'object' || p.params === null || Array.isArray(p.params)) throw new Error('invalid parameter: params');
      return { result: await deps.jobs.submit(type, p.params) };
    }
    case 'jobs.cancel':
      return { result: await deps.jobs.cancel(str(p, 'id')) };
    case 'cancel': {
      if (!Number.isSafeInteger(p.id)) throw new Error('invalid parameter: id');
      ctx.cancel?.(p.id as number);
      return { result: null };
    }
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message.startsWith('invalid parameter')) return e.message;
  if (e instanceof Error) return e.message.slice(0, 200);
  return 'error';
}

interface Frame {
  winId: string;
  topics: Set<Topic>;
  inflight: Map<number, AbortController>;
}

/** 把 dispatch 接到 window 'message' 事件。 */
export class SdkHost {
  private frames = new Map<MessageEventSource, Frame>();

  constructor(
    private deps: HostDeps,
    private origin = location.origin,
  ) {
    window.addEventListener('message', this.onMessage);
  }

  attach(winId: string, iframe: HTMLIFrameElement) {
    if (iframe.contentWindow) this.frames.set(iframe.contentWindow, { winId, topics: new Set(), inflight: new Map() });
  }

  detach(winId: string) {
    for (const [src, f] of this.frames) {
      if (f.winId !== winId) continue;
      for (const ac of f.inflight.values()) ac.abort(); // 關閉視窗時中止上傳
      this.frames.delete(src);
    }
  }

  /** 把事件推送給指定視窗的 App（該 App 有訂閱該主題時）。 */
  sendTo(winId: string, topic: Topic, data: unknown) {
    for (const [src, f] of this.frames) {
      if (f.winId === winId && f.topics.has(topic)) (src as Window).postMessage({ proto: PROTO, event: topic, data }, this.origin);
    }
  }

  /** 把事件推送給有訂閱該主題的 App。 */
  broadcast(topic: Topic, data: unknown) {
    for (const [src, f] of this.frames) {
      if (f.topics.has(topic)) (src as Window).postMessage({ proto: PROTO, event: topic, data }, this.origin);
    }
  }

  private onMessage = async (ev: MessageEvent) => {
    if (ev.origin !== this.origin || !ev.source) return;
    const frame = this.frames.get(ev.source);
    if (!frame || !isRequest(ev.data)) return;
    const req = ev.data;
    const src = ev.source as Window;
    const alive = () => this.frames.get(src) === frame;
    const ac = new AbortController();
    frame.inflight.get(req.id)?.abort();
    frame.inflight.set(req.id, ac);
    const ctx: Ctx = {
      winId: frame.winId,
      subscribe: (t) => (frame.topics = new Set(t)),
      progress: (loaded, total) => {
        if (alive()) src.postMessage({ proto: PROTO, id: req.id, progress: { loaded, total } }, this.origin);
      },
      signal: ac.signal,
      cancel: (id) => frame.inflight.get(id)?.abort(),
    };
    let resp: Response;
    let transfer: Transferable[] = [];
    try {
      const r = await dispatch(this.deps, ctx, req);
      resp = { proto: PROTO, id: req.id, result: r.result };
      transfer = r.transfer ?? [];
    } catch (e) {
      resp = { proto: PROTO, id: req.id, error: errorMessage(e) };
    } finally {
      if (frame.inflight.get(req.id) === ac) frame.inflight.delete(req.id);
    }
    if (alive()) src.postMessage(resp, this.origin, transfer);
  };
}
