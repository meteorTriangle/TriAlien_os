// App 端的 SDK（在 iframe 內使用）。所有功能都透過 postMessage 請殼層代為執行。
import type { FileInfo, JobInfo, VolumeInfo } from '../api';
import { PROTO, isEvent, isProgress, isResponse, type HandlersResult, type Method, type Topic, type WindowState } from './protocol';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (loaded: number, total: number) => void };

export interface CallOptions {
  transfer?: Transferable[];
  onProgress?: (loaded: number, total: number) => void;
  /** 中止時請殼層取消請求（目前只有 fs.upload 支援）；Promise 會以錯誤結束。 */
  signal?: AbortSignal;
}

export interface UploadOptions {
  overwrite?: boolean;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

export interface SessionInfo {
  user_id: string;
  groups: string[];
  is_admin: boolean;
}

export class WebOS {
  private seq = 0;
  private pending = new Map<number, Pending>();
  private handlers = new Map<Topic, Set<(data: unknown) => void>>();
  private readonly origin: string;
  private readonly parent: Window | null;

  constructor(win: Window = window) {
    this.origin = win.location.origin;
    this.parent = win.parent !== win ? win.parent : null;
    win.addEventListener('message', (ev: MessageEvent) => {
      if (ev.origin !== this.origin || ev.source !== this.parent) return;
      const m = ev.data;
      if (isEvent(m)) {
        for (const fn of this.handlers.get(m.event) ?? []) fn(m.data);
      } else if (isProgress(m)) {
        this.pending.get(m.id)?.onProgress?.(m.progress.loaded, m.progress.total);
      } else if (isResponse(m)) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (typeof m.error === 'string') p.reject(new Error(m.error));
        else p.resolve(m.result);
      }
    });
    // 點擊 App 內容時讓殼層把這個視窗移到最上層。
    win.addEventListener('pointerdown', () => void this.call('window.focus').catch(() => undefined), true);
  }

  /** 是否在 WebOS 殼層中執行。 */
  get embedded(): boolean {
    return this.parent !== null;
  }

  call<T = unknown>(method: Method, params: Record<string, unknown> = {}, opts: CallOptions = {}): Promise<T> {
    if (!this.parent) return Promise.reject(new Error('not running inside WebOS'));
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress: opts.onProgress });
      opts.signal?.addEventListener('abort', () => void this.call('cancel', { id }).catch(() => undefined), { once: true });
      this.parent!.postMessage({ proto: PROTO, id, method, params }, this.origin, opts.transfer ?? []);
    });
  }

  /** 訂閱事件（fs／job／sys）；回傳取消訂閱的函式。 */
  on(topic: Topic, fn: (data: unknown) => void): () => void {
    const set = this.handlers.get(topic) ?? new Set();
    set.add(fn);
    this.handlers.set(topic, set);
    void this.syncSubscriptions();
    return () => {
      set.delete(fn);
      void this.syncSubscriptions();
    };
  }

  private syncSubscriptions() {
    const topics = [...this.handlers].filter(([, s]) => s.size > 0).map(([t]) => t);
    return this.call('events.subscribe', { topics }).catch(() => undefined);
  }

  me = () => this.call<SessionInfo>('session.me');
  args = () => this.call<Record<string, string>>('app.args');
  openFile = (path: string) => this.call<null>('app.open', { path });
  launch = (appId: string, args: Record<string, string> = {}) => this.call<null>('app.launch', { appId, args });
  /** 檔案的候選開啟方式與目前的預設。 */
  handlersFor = (path: string) => this.call<HandlersResult>('app.handlers', { path });
  openWith = (path: string, key: string) => this.call<null>('app.openWith', { path, key });
  /** 設定（或以 null 清除）這個檔案副檔名的預設開啟方式。 */
  setDefaultApp = (path: string, key: string | null) => this.call<null>('app.setDefault', { path, key });
  setTitle = (title: string) => this.call<null>('window.setTitle', { title });
  close = () => this.call<null>('window.close');
  /** EDA 全螢幕＋Keyboard Lock（要在使用者操作的事件中呼叫）；狀態改變時也會送出 'window' 事件。 */
  fullscreen = (on: boolean) => this.call<WindowState>('window.fullscreen', { on });
  notify = (title: string, body = '') => this.call<null>('notify', { title, body });

  /** 背景任務；進度與結果用 on('job') 接收。 */
  jobs = {
    submit: (type: string, params: object) => this.call<JobInfo>('jobs.submit', { type, params }),
    cancel: (id: string) => this.call<JobInfo>('jobs.cancel', { id }),
  };

  fs = {
    list: (path: string) => this.call<FileInfo[]>('fs.list', { path }),
    stat: (path: string) => this.call<FileInfo>('fs.stat', { path }),
    search: (path: string, query: string) => this.call<FileInfo[]>('fs.search', { path, query }),
    mkdir: (path: string) => this.call<FileInfo>('fs.mkdir', { path }),
    move: (src: string, dst: string) => this.call<FileInfo>('fs.move', { src, dst }),
    copy: (src: string, dst: string) => this.call<FileInfo>('fs.copy', { src, dst }),
    delete: (path: string) => this.call<null>('fs.delete', { path }),
    volumes: () => this.call<VolumeInfo[]>('fs.volumes'),
    /** inline=true：媒體檔以正確類型回應，可用於 <img>/<video>/<audio>。 */
    downloadUrl: (path: string, inline = false) => this.call<string>('fs.downloadUrl', { path, inline }),
    read: (path: string) => this.call<{ data: ArrayBuffer }>('fs.read', { path }).then((r) => r.data),
    readText: (path: string) => this.fs.read(path).then((b) => new TextDecoder().decode(b)),
    write: (path: string, data: ArrayBuffer | string, overwrite = false) =>
      this.call<FileInfo>('fs.write', { path, data, overwrite }, { transfer: data instanceof ArrayBuffer ? [data] : [] }),
    /** 上傳 Blob／File（不會整個讀入記憶體），可回報進度與取消。 */
    upload: (path: string, data: Blob, opts: UploadOptions = {}) =>
      this.call<FileInfo>('fs.upload', { path, data, overwrite: opts.overwrite === true }, { onProgress: opts.onProgress, signal: opts.signal }),
  };
}
