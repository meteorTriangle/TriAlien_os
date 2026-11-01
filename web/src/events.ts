// /ws 事件串流：斷線自動以指數退避重連；Session 失效（4001）時通知上層回到登入畫面。
import type { Topic } from './sdk/protocol';

export interface WSLike {
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  close(code?: number, reason?: string): void;
}

export type WSFactory = (url: string) => WSLike;

export const CLOSE_AUTH_EXPIRED = 4001;
export const CLOSE_TRY_AGAIN = 1013;
const RETRY_MIN = 1000;
const RETRY_MAX = 30000;

export interface StreamOptions {
  url: string;
  onEvent: (topic: Topic | 'service', data: unknown) => void;
  onAuthExpired: () => void;
  onStatus?: (connected: boolean) => void;
  factory?: WSFactory;
  schedule?: (fn: () => void, ms: number) => unknown;
}

export class EventStream {
  private ws: WSLike | null = null;
  private stopped = false;
  private retry = RETRY_MIN;

  constructor(private o: StreamOptions) {}

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.ws?.close(1000, 'bye');
    this.ws = null;
  }

  /** 目前的重連延遲（毫秒），供測試。 */
  get retryDelay() {
    return this.retry;
  }

  private connect() {
    const factory = this.o.factory ?? ((u: string) => new WebSocket(u));
    const ws = factory(this.o.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = RETRY_MIN;
      this.o.onStatus?.(true);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let m: unknown;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (typeof m !== 'object' || m === null) return;
      const msg = m as Record<string, unknown>;
      switch (msg.type) {
        case 'fs':
          this.o.onEvent('fs', msg.event);
          break;
        case 'job':
          this.o.onEvent('job', msg.job);
          break;
        case 'sys':
          this.o.onEvent('sys', msg.sys);
          break;
        case 'service.state':
          this.o.onEvent('service', msg.service);
          break;
        case 'git.sync':
          // 合約（GIT_API.md §4）沒有規定承載欄位名稱：接受 sync／git_sync／data
          this.o.onEvent('git.sync', msg.sync ?? msg.git_sync ?? msg.data);
          break;
      }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.o.onStatus?.(false);
      if (this.stopped) return;
      if (ev.code === CLOSE_AUTH_EXPIRED) {
        this.stopped = true;
        this.o.onAuthExpired();
        return;
      }
      const delay = ev.code === CLOSE_TRY_AGAIN ? 0 : this.retry;
      this.retry = Math.min(this.retry * 2, RETRY_MAX);
      (this.o.schedule ?? setTimeout)(() => {
        if (!this.stopped) this.connect();
      }, delay);
    };
  }
}

/** 依目前頁面位址建立 /ws 的 URL（http → ws、https → wss）。 */
export function wsURL(loc: { protocol: string; host: string }, path = '/ws'): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}${path}`;
}
