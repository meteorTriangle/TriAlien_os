// Worker 池與 Worker 端輔助函式共用的訊息協定。

export type ToWorker = { type: 'run'; id: number; task: string; payload: unknown } | { type: 'cancel'; id: number };

export type FromWorker =
  | { type: 'progress'; id: number; value: unknown }
  | { type: 'result'; id: number; value: unknown }
  | { type: 'error'; id: number; name: string; message: string }
  /** Worker 已收到取消、且任務已結束（不論結果）；之後可以接新任務。 */
  | { type: 'cancelled'; id: number };

/** 池需要的最小 Worker 介面；真正的 `Worker` 與測試用的假 Worker 都符合。 */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message', fn: (ev: { data: unknown }) => void): void;
  addEventListener(type: 'error' | 'messageerror', fn: (ev: unknown) => void): void;
  removeEventListener(type: 'message', fn: (ev: { data: unknown }) => void): void;
  removeEventListener(type: 'error' | 'messageerror', fn: (ev: unknown) => void): void;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function isFromWorker(v: unknown): v is FromWorker {
  if (!isObj(v) || !Number.isSafeInteger(v.id)) return false;
  return v.type === 'progress' || v.type === 'result' || v.type === 'error' || v.type === 'cancelled';
}

export function isToWorker(v: unknown): v is ToWorker {
  if (!isObj(v) || !Number.isSafeInteger(v.id)) return false;
  return (v.type === 'run' && typeof v.task === 'string') || v.type === 'cancel';
}

export function abortError(message = 'aborted'): Error {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

export function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}
