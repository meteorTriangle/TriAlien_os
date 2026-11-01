// /api/git/* 的 HTTP 客戶端：錯誤格式 {error,message,detail}、CSRF 標頭、服務啟動中（unavailable）自動重試。

export class GitError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'GitError';
  }
}

export const timing = {
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  /** unavailable 的最大重試次數與間隔（毫秒）。 */
  retries: 30,
  firstDelay: 500,
  maxDelay: 3000,
};

type Hook = (waiting: boolean) => void;
let unavailableHook: Hook = () => {};
let waiting = 0;

/** 服務啟動中時通知 UI（顯示／隱藏旋轉圖示）。 */
export function onUnavailable(fn: Hook) {
  unavailableHook = fn;
}

const STATUS_CODE: Record<number, string> = { 400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 413: 'too_large', 503: 'unavailable', 504: 'timeout' };

async function toError(resp: Response): Promise<GitError> {
  const text = await resp.text().catch(() => '');
  try {
    const j = JSON.parse(text) as { error?: unknown; message?: unknown; detail?: unknown };
    if (typeof j.error === 'string') {
      const detail = typeof j.detail === 'object' && j.detail !== null ? (j.detail as Record<string, unknown>) : undefined;
      return new GitError(resp.status, j.error, typeof j.message === 'string' ? j.message : '', detail);
    }
  } catch {
    // 非 JSON（例如 Gateway 的 503 純文字）
  }
  return new GitError(resp.status, STATUS_CODE[resp.status] ?? 'git_failed', text.slice(0, 300) || resp.statusText);
}

export type Params = Record<string, string | number | boolean | undefined | null>;

export function queryString(p: Params): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === null || v === false || v === '') continue;
    q.set(k, v === true ? '1' : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

async function send(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = {};
  let payload: string | undefined;
  if (method !== 'GET') headers['X-Requested-With'] = 'webos';
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let delay = timing.firstDelay;
  let marked = false;
  try {
    for (let attempt = 0; ; attempt++) {
      const resp = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', signal });
      if (resp.ok) return resp;
      const err = await toError(resp);
      if (err.code !== 'unavailable' || attempt >= timing.retries) throw err;
      if (!marked) {
        marked = true;
        waiting++;
        unavailableHook(true);
      }
      await timing.sleep(delay);
      delay = Math.min(delay * 2, timing.maxDelay);
    }
  } finally {
    if (marked && --waiting === 0) unavailableHook(false);
  }
}

export async function getJson<T>(path: string, params: Params = {}, signal?: AbortSignal): Promise<T> {
  const resp = await send('GET', `/api/git/${path}${queryString(params)}`, undefined, signal);
  return (await resp.json()) as T;
}

export async function postJson<T = unknown>(path: string, body: Record<string, unknown> = {}, method = 'POST'): Promise<T> {
  const resp = await send(method, `/api/git/${path}`, body);
  if (resp.status === 204) return undefined as T;
  const text = await resp.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export async function deleteReq<T = unknown>(path: string): Promise<T> {
  const resp = await send('DELETE', `/api/git/${path}`);
  if (resp.status === 204) return undefined as T;
  const text = await resp.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const fileUrl = (repo: string, rev: string, path: string, download = false) => `/api/git/file${queryString({ repo, rev, path, download })}`;

export interface FileContent {
  bytes: Uint8Array;
  size: number;
  blobSha: string;
  contentType: string;
  /** 前 8000 位元組含 NUL 時視為二進位。 */
  binary: boolean;
}

export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8000);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

export async function fetchFile(repo: string, rev: string, path: string, signal?: AbortSignal): Promise<FileContent> {
  const resp = await send('GET', fileUrl(repo, rev, path), undefined, signal);
  const bytes = new Uint8Array(await resp.arrayBuffer());
  return { bytes, size: bytes.length, blobSha: resp.headers.get('X-Git-Blob-Sha') ?? '', contentType: resp.headers.get('Content-Type') ?? '', binary: looksBinary(bytes) };
}
