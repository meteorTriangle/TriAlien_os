// 與 Gateway REST API 溝通。所有會改變狀態的請求都帶上 CSRF 標頭。

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};

/** 設定收到 401 時的處理（通常是回到登入畫面）。 */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

type Body = undefined | Blob | ArrayBuffer | Uint8Array<ArrayBuffer> | string | object;

const BLOB_BODY_MIN = 1 << 20;

async function request(method: string, path: string, body?: Body, raw = false): Promise<Response> {
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (method !== 'GET' && method !== 'HEAD') headers['X-Requested-With'] = 'webos';
  if (body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array || (raw && typeof body === 'string')) {
    // 大的二進位本文包成 Blob：ArrayBuffer 本文會被附著的 DevTools／CDP 用戶端整份以 postData 收到（100 MB 以上的
    // 3D 模型快取讓 Playwright 以 ERR_STRING_TOO_LONG 中止），Blob 只傳參照；送到伺服器的位元組相同
    payload = (body instanceof ArrayBuffer || body instanceof Uint8Array) && body.byteLength > BLOB_BODY_MIN ? new Blob([body]) : body;
    headers['Content-Type'] = 'application/octet-stream';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  if (!resp.ok) throw httpError(path, resp.status, resp.statusText, await resp.text().catch(() => ''), resp.headers.get('Retry-After'));
  return resp;
}

/** 把錯誤回應轉成 ApiError（本文若是 {"error": "..."} 則使用其訊息）；401 時通知登入失效。 */
function httpError(path: string, status: number, statusText: string, body: string, retryAfter: string | null): ApiError {
  let msg = statusText || `HTTP ${status}`;
  try {
    const j = JSON.parse(body) as { error?: unknown };
    if (typeof j.error === 'string') msg = j.error;
  } catch {
    // 非 JSON 錯誤本文
  }
  const ra = Number(retryAfter);
  if (status === 401 && path !== '/api/auth/login') onUnauthorized();
  return new ApiError(status, msg, Number.isFinite(ra) && ra > 0 ? ra : undefined);
}

export async function api<T = unknown>(method: string, path: string, body?: Body): Promise<T> {
  const resp = await request(method, path, body);
  if (resp.status === 204) return undefined as T;
  const text = await resp.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface Me {
  user_id: string;
  groups: string[];
  is_admin: boolean;
  expires_at: string;
}

export interface FileInfo {
  name: string;
  path: string;
  size: number;
  mod_time: string;
  is_dir: boolean;
  is_symlink?: boolean;
}

export interface VolumeInfo {
  name: string;
  writable: boolean;
  trash?: boolean;
}

export interface UploadOptions {
  overwrite?: boolean;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

const q = (path: string) => encodeURIComponent(path);
const uploadUrl = (path: string, overwrite?: boolean) => `/api/fs/upload?path=${q(path)}${overwrite ? '&overwrite=1' : ''}`;

/** 以 XMLHttpRequest 上傳（fetch 無法回報上傳進度）。本文是原始位元組，瀏覽器直接串流 Blob，不會整個讀入記憶體。 */
function uploadBlob(path: string, data: Blob, opts: UploadOptions = {}): Promise<FileInfo> {
  const url = uploadUrl(path, opts.overwrite);
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new ApiError(0, 'canceled'));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('X-Requested-With', 'webos');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => opts.onProgress?.(e.loaded, e.lengthComputable ? e.total : data.size);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as FileInfo);
        } catch {
          reject(new ApiError(xhr.status, 'invalid response'));
        }
      } else {
        reject(httpError(url, xhr.status, xhr.statusText, xhr.responseText, xhr.getResponseHeader('Retry-After')));
      }
    };
    xhr.onerror = () => reject(new ApiError(0, 'network error'));
    xhr.onabort = () => reject(new ApiError(0, 'canceled'));
    opts.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(data);
  });
}

/** 檔案 API。路徑一律是 VFS 虛擬路徑（例如 user:/a.txt），由伺服器驗證。 */
export const fsApi = {
  list: (path: string) => api<{ entries: FileInfo[] }>('GET', `/api/fs/list?path=${q(path)}`).then((r) => r.entries),
  stat: (path: string) => api<FileInfo>('GET', `/api/fs/stat?path=${q(path)}`),
  search: (path: string, query: string, limit = 100) =>
    api<{ entries: FileInfo[] }>('GET', `/api/fs/search?path=${q(path)}&q=${q(query)}&limit=${limit}`).then((r) => r.entries),
  mkdir: (path: string) => api<FileInfo>('POST', '/api/fs/mkdir', { path }),
  move: (src: string, dst: string) => api<FileInfo>('POST', '/api/fs/move', { src, dst }),
  copy: (src: string, dst: string) => api<FileInfo>('POST', '/api/fs/copy', { src, dst }),
  delete: (path: string) => api<void>('POST', '/api/fs/delete', { path }),
  volumes: () => api<{ volumes: VolumeInfo[] }>('GET', '/api/fs/volumes').then((r) => r.volumes),
  /** inline=true 時媒體檔案（圖片／影片／音訊）以正確的類型回應，可直接當作 <img>/<video> 的來源。 */
  downloadUrl: (path: string, inline = false) => `/api/fs/download?path=${q(path)}${inline ? '&inline=1' : ''}`,
  read: async (path: string) => {
    const resp = await request('GET', `/api/fs/download?path=${q(path)}`);
    return resp.arrayBuffer();
  },
  write: async (path: string, data: Blob | ArrayBuffer | string, overwrite = false) => {
    const resp = await request('POST', uploadUrl(path, overwrite), data, true);
    return (await resp.json()) as FileInfo;
  },
  upload: uploadBlob,
};

/** 背景任務（job-service）。 */
export interface JobInfo {
  id: string;
  owner: string;
  type: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
  progress: number;
  message?: string;
  result?: unknown;
  error?: string;
}

export const jobsApi = {
  submit: (type: string, params: object) => api<JobInfo>('POST', '/api/jobs', { type, params }),
  get: (id: string) => api<JobInfo>('GET', `/api/jobs/${encodeURIComponent(id)}`),
  cancel: (id: string) => api<JobInfo>('POST', `/api/jobs/${encodeURIComponent(id)}/cancel`),
};

/** service-manager 回報的服務狀態（一般使用者只看得到有 used_by_apps 的服務）。 */
export interface ServiceInfo {
  id: string;
  display_name: string;
  state: 'stopped' | 'starting' | 'ready' | 'idle' | 'stopping' | 'failed';
  used_by_apps: string[];
  last_start_ms?: number;
}

const svcPath = (id: string, action: string) => `/api/services/${encodeURIComponent(id)}/${action}`;

/** 服務生命週期：App 開啟時 acquire（租約）、定期 heartbeat、關閉時 release。 */
export const servicesApi = {
  list: () => api<{ services: ServiceInfo[] }>('GET', '/api/services').then((r) => r.services),
  acquire: (id: string, leaseId: string, ttlSeconds: number) => api<ServiceInfo>('POST', svcPath(id, 'acquire'), { lease_id: leaseId, ttl_seconds: ttlSeconds }),
  heartbeat: (id: string, leaseId: string) => api<unknown>('POST', svcPath(id, 'heartbeat'), { lease_id: leaseId }).then(() => undefined),
  release: (id: string, leaseId: string) => api<unknown>('POST', svcPath(id, 'release'), { lease_id: leaseId }).then(() => undefined),
  /** 頁面關閉時使用：keepalive 讓請求在頁面卸載後仍會送出。 */
  releaseOnUnload: (id: string, leaseId: string) => {
    void fetch(svcPath(id, 'release'), {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'webos', 'Content-Type': 'application/json' },
      body: JSON.stringify({ lease_id: leaseId }),
    }).catch(() => undefined);
  },
};
