// App 與後端服務的租約（lease）：開啟需要服務的 App → acquire 並等到 ready；定期心跳；關閉視窗 → release。
import { ApiError, type ServiceInfo } from './api';

export const LEASE_TTL_SECONDS = 30;
export const HEARTBEAT_MS = 10_000;

export interface LeaseApi {
  acquire(id: string, leaseId: string, ttlSeconds: number): Promise<ServiceInfo>;
  heartbeat(id: string, leaseId: string): Promise<void>;
  release(id: string, leaseId: string): Promise<void>;
  releaseOnUnload(id: string, leaseId: string): void;
}

export interface LeaseOptions {
  api: LeaseApi;
  /** 這個頁面（分頁）的唯一代號，避免同一使用者多個分頁的租約互相覆蓋。 */
  session: string;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
}

interface Holder {
  /** service id → lease id（已取得者）。 */
  leases: Map<string, string>;
  /** 正在等待啟動的服務。 */
  waiting: Set<string>;
  closed: boolean;
  onStatus?: (text: string) => void;
}

/** 服務狀態對使用者的說明文字。 */
export function stateText(s: Pick<ServiceInfo, 'display_name' | 'state'>): string {
  const name = `「${s.display_name}」`;
  switch (s.state) {
    case 'starting':
      return `正在啟動${name}…`;
    case 'ready':
    case 'idle':
      return `${name}已就緒`;
    case 'stopping':
      return `${name}正在停止，稍後會自動重新啟動…`;
    case 'failed':
      return `${name}啟動失敗`;
    default:
      return `準備啟動${name}…`;
  }
}

/** 把 acquire 的錯誤轉成可以直接顯示的訊息。 */
export function startErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return '無法連線到伺服器，請檢查網路後重試';
    if (e.status === 404) return '找不到所需的服務';
    return e.message || `服務無法啟動（HTTP ${e.status}）`;
  }
  return e instanceof Error ? e.message : '服務無法啟動';
}

export class ServiceLeases {
  private holders = new Map<string, Holder>();
  private timer: unknown = null;
  private seq = 0;
  private readonly setIv: (fn: () => void, ms: number) => unknown;
  private readonly clearIv: (h: unknown) => void;

  constructor(private o: LeaseOptions) {
    this.setIv = o.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.clearIv = o.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
  }

  private leaseId(winId: string, service: string): string {
    const clean = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_');
    return `${clean(this.o.session)}.${clean(winId)}.${clean(service)}.${++this.seq}`.slice(0, 64);
  }

  /**
   * 為視窗取得所有需要的服務並等到 ready。失敗時已取得的租約會釋放，並以可顯示的訊息拒絕。
   * 視窗在啟動中被關閉時，之後取得的租約會立即釋放，Promise 以 'closed' 拒絕。
   */
  async open(winId: string, services: string[], onStatus?: (text: string) => void): Promise<void> {
    this.close(winId);
    const holder: Holder = { leases: new Map(), waiting: new Set(), closed: false, onStatus };
    this.holders.set(winId, holder);
    try {
      for (const svc of services) {
        const leaseId = this.leaseId(winId, svc);
        holder.waiting.add(svc);
        holder.leases.set(svc, leaseId);
        this.ensureTimer();
        onStatus?.(`準備啟動服務…`);
        try {
          const info = await this.o.api.acquire(svc, leaseId, LEASE_TTL_SECONDS);
          onStatus?.(stateText(info));
        } catch (e) {
          holder.leases.delete(svc);
          throw e;
        } finally {
          holder.waiting.delete(svc);
        }
        if (holder.closed) {
          this.releaseAll(holder);
          throw new Error('closed');
        }
      }
    } catch (e) {
      if (this.holders.get(winId) === holder) this.holders.delete(winId);
      this.releaseAll(holder);
      this.stopTimerIfIdle();
      if (e instanceof Error && e.message === 'closed') throw e;
      throw new Error(startErrorText(e));
    }
  }

  /** 視窗關閉：釋放它的所有租約。 */
  close(winId: string) {
    const holder = this.holders.get(winId);
    if (!holder) return;
    holder.closed = true;
    this.holders.delete(winId);
    this.releaseAll(holder);
    this.stopTimerIfIdle();
  }

  /** 頁面卸載：以 keepalive 請求釋放全部租約。 */
  closeAllOnUnload() {
    for (const holder of this.holders.values()) {
      holder.closed = true;
      for (const [svc, lease] of holder.leases) this.o.api.releaseOnUnload(svc, lease);
      holder.leases.clear();
    }
    this.holders.clear();
    this.stopTimerIfIdle();
  }

  /** 後端的服務狀態事件：更新正在等待該服務的視窗的說明文字。 */
  onServiceState(s: ServiceInfo) {
    for (const h of this.holders.values()) if (h.waiting.has(s.id)) h.onStatus?.(stateText(s));
  }

  /** 持有租約的視窗數（供測試）。 */
  get active(): number {
    return this.holders.size;
  }

  private releaseAll(holder: Holder) {
    for (const [svc, lease] of holder.leases) void this.o.api.release(svc, lease).catch(() => undefined);
    holder.leases.clear();
  }

  private ensureTimer() {
    if (this.timer === null) this.timer = this.setIv(() => void this.beat(), HEARTBEAT_MS);
  }

  private stopTimerIfIdle() {
    if (this.timer !== null && this.holders.size === 0) {
      this.clearIv(this.timer);
      this.timer = null;
    }
  }

  /** 心跳：租約遺失（404，例如 service-manager 重啟）時重新取得；其他錯誤等下一次再試。 */
  async beat() {
    for (const holder of [...this.holders.values()]) {
      for (const [svc, lease] of [...holder.leases]) {
        if (holder.waiting.has(svc)) continue;
        try {
          await this.o.api.heartbeat(svc, lease);
        } catch (e) {
          if (e instanceof ApiError && e.status === 404 && !holder.closed) {
            await this.o.api.acquire(svc, lease, LEASE_TTL_SECONDS).catch(() => undefined);
          }
        }
      }
    }
  }
}
