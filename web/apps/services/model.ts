// 服務管理員（R7）的資料與規則：不依賴 DOM，方便測試。

/** GET /api/services（admin）每個服務的欄位。 */
export interface Service {
  id: string;
  display_name: string;
  state: string;
  used_by_apps: string[];
  last_start_ms?: number;
  start_mode?: string;
  pid?: number;
  memory_mb?: number;
  memory_mb_estimate?: number;
  cpu_percent?: number;
  leases?: number;
  restarts?: number;
  last_error?: string;
  idle_stop_in_seconds?: number;
  idle_timeout?: string;
  depends_on?: string[];
}

export interface ServiceList {
  services: Service[];
  memory_budget_mb?: number;
  memory_in_use_mb?: number;
}

export const START_MODES = [
  { value: 'always', label: '常駐' },
  { value: 'on_demand', label: '需要時啟動' },
  { value: 'manual', label: '手動' },
] as const;

/** 系統運作必需的服務：停止或改為非常駐前要特別警告。 */
export const CORE_SERVICES = new Set(['fs-service', 'job-service']);

export function stateLabel(state: string): { text: string; tone: 'ok' | 'busy' | 'idle' | 'bad' | 'off' } {
  switch (state) {
    case 'ready':
      return { text: '執行中', tone: 'ok' };
    case 'idle':
      return { text: '閒置', tone: 'idle' };
    case 'starting':
      return { text: '啟動中', tone: 'busy' };
    case 'stopping':
      return { text: '停止中', tone: 'busy' };
    case 'failed':
      return { text: '失敗', tone: 'bad' };
    case 'stopped':
      return { text: '已停止', tone: 'off' };
    default:
      return { text: state || '未知', tone: 'off' };
  }
}

export function modeLabel(mode: string | undefined): string {
  return START_MODES.find((m) => m.value === mode)?.label ?? mode ?? '—';
}

export function isRunning(s: Pick<Service, 'state'>): boolean {
  return s.state === 'ready' || s.state === 'idle' || s.state === 'starting';
}

/** 依目前狀態可用的動作。 */
export function actionsFor(s: Pick<Service, 'state'>): { start: boolean; stop: boolean; restart: boolean } {
  const running = isRunning(s);
  const transient = s.state === 'starting' || s.state === 'stopping';
  return { start: !running && s.state !== 'stopping', stop: running && !transient, restart: running && !transient };
}

/** 記憶體欄：「實測 / 預估」；沒有行程時只顯示預估。 */
export function memoryText(s: Pick<Service, 'memory_mb' | 'memory_mb_estimate' | 'pid'>): string {
  const est = s.memory_mb_estimate ? `${s.memory_mb_estimate} MB` : '—';
  if (!s.pid || !s.memory_mb) return `預估 ${est}`;
  return `${s.memory_mb.toFixed(1)} MB / 預估 ${est}`;
}

/** 閒置逾時與倒數：「5m0s」或「5m0s（42 秒後停止）」。 */
export function idleText(s: Pick<Service, 'start_mode' | 'idle_timeout' | 'idle_stop_in_seconds' | 'state'>): string {
  if (s.start_mode !== 'on_demand') return '—';
  const t = s.idle_timeout || '—';
  if (s.state === 'idle' && s.idle_stop_in_seconds && s.idle_stop_in_seconds > 0) return `${t}（${s.idle_stop_in_seconds} 秒後停止）`;
  return t;
}

/** 記憶體預算使用率（0–100）；沒有上限時回傳 null。 */
export function budgetPercent(l: Pick<ServiceList, 'memory_budget_mb' | 'memory_in_use_mb'>): number | null {
  if (!l.memory_budget_mb || l.memory_budget_mb <= 0) return null;
  return Math.max(0, Math.min(100, ((l.memory_in_use_mb ?? 0) / l.memory_budget_mb) * 100));
}

/** 伺服器只對 admin 回傳記憶體預算；沒有這個欄位表示目前使用者不是 admin。 */
export function isAdminView(l: ServiceList): boolean {
  return typeof l.memory_budget_mb === 'number';
}

/** 驗證閒置逾時（Go duration：例如 90s、5m、1h30m），範圍 1 秒～24 小時。回傳錯誤訊息或 null。 */
export function validateIdle(v: string): string | null {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v.trim());
  if (!v.trim() || !m || (!m[1] && !m[2] && !m[3])) return '格式例如 90s、5m、1h30m';
  const sec = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  if (sec < 1 || sec > 86400) return '範圍是 1 秒到 24 小時';
  return null;
}

/** 依名稱排序：常駐的在前。 */
export function sortServices(list: Service[]): Service[] {
  const rank = (s: Service) => (s.start_mode === 'always' ? 0 : s.start_mode === 'on_demand' ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}

/** 停止或改設定前的警告文字；不需要警告時回傳 null。 */
export function stopWarning(s: Pick<Service, 'id' | 'display_name' | 'leases'>): string {
  const parts = [`確定要停止「${s.display_name}」？`];
  if (CORE_SERVICES.has(s.id)) parts.push('這是系統運作必需的服務，停止後檔案或背景任務會無法使用，直到再次啟動。');
  if (s.leases && s.leases > 0) parts.push(`目前有 ${s.leases} 個使用中的租約（開啟中的 App、任務或連線），它們會中斷。`);
  return parts.join('\n');
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** 服務管理員使用的 REST 端點（Gateway：/api/services*，管理端點僅 admin）。 */
export class ServicesApi {
  constructor(private fetchFn: Fetch = (u, i) => fetch(u, i)) {}

  private async call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (method !== 'GET') headers['X-Requested-With'] = 'webos';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const resp = await this.fetchFn(url, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await resp.text();
    if (!resp.ok) {
      let msg = text.slice(0, 300) || resp.statusText;
      try {
        const j = JSON.parse(text) as { error?: string; message?: string };
        msg = j.message || j.error || msg;
      } catch {
        // 非 JSON
      }
      throw new ApiError(resp.status, msg);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  list(): Promise<ServiceList> {
    return this.call('GET', '/api/services');
  }
  control(id: string, action: 'start' | 'stop' | 'restart'): Promise<Service> {
    return this.call('POST', `/api/services/${encodeURIComponent(id)}/${action}`, {});
  }
  setPolicy(id: string, p: { start_mode?: string; idle_timeout?: string }): Promise<Service> {
    return this.call('PUT', `/api/services/${encodeURIComponent(id)}/policy`, p);
  }
  async logs(id: string, lines = 300): Promise<string[]> {
    const r = await this.call<{ lines: string[] }>('GET', `/api/services/${encodeURIComponent(id)}/logs?lines=${lines}`);
    return r.lines ?? [];
  }
}
