import { isToWorker, type FromWorker } from './protocol';

export interface TaskContext {
  /** 回報進度；值會以 structured clone 傳給 `run()` 的 onProgress。 */
  progress(value: unknown): void;
  /** 呼叫端取消任務時會被中止。長時間的工作請定期檢查，或在 await 之間呼叫 `signal.throwIfAborted()`。 */
  signal: AbortSignal;
}

export type TaskHandler = (payload: any, ctx: TaskContext) => unknown | Promise<unknown>;

/** Worker 端的最小全域介面（真正的 `self` 與測試用的假 scope 都符合）。 */
export interface WorkerScope {
  addEventListener(type: 'message', fn: (ev: { data: unknown }) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const TRANSFER = Symbol('webos.transfer');

interface Transferred {
  [TRANSFER]: true;
  value: unknown;
  transfer: Transferable[];
}

/** 處理函式的回傳值若要以 Transferable 傳回（不複製），用這個包起來。 */
export function withTransfer(value: unknown, transfer: Transferable[]): unknown {
  return { [TRANSFER]: true, value, transfer } satisfies Transferred;
}

function isTransferred(v: unknown): v is Transferred {
  return typeof v === 'object' && v !== null && (v as Partial<Transferred>)[TRANSFER] === true;
}

export interface DefineWorkerOptions {
  handlers: Record<string, TaskHandler>;
  /** 預設為 `self`。 */
  scope?: WorkerScope;
}

/**
 * 在 Worker 檔案中呼叫：註冊任務處理函式，接收 WorkerPool 的訊息。
 * 取消時只會中止 `ctx.signal`；任務結束後才回覆確認，所以不理會 signal 的任務會讓池逾時並終止這個 Worker。
 */
export function defineWorker(opts: DefineWorkerOptions): void {
  const scope = opts.scope ?? (globalThis as unknown as WorkerScope);
  const running = new Map<number, AbortController>();
  const send = (msg: FromWorker, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);

  scope.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!isToWorker(msg)) return;
    if (msg.type === 'cancel') {
      running.get(msg.id)?.abort();
      return;
    }
    const handler = Object.hasOwn(opts.handlers, msg.task) ? opts.handlers[msg.task] : undefined;
    if (!handler) {
      send({ type: 'error', id: msg.id, name: 'Error', message: `unknown task: ${msg.task}` });
      return;
    }
    const ac = new AbortController();
    running.set(msg.id, ac);
    const ctx: TaskContext = {
      progress: (value) => {
        if (!ac.signal.aborted) send({ type: 'progress', id: msg.id, value });
      },
      signal: ac.signal,
    };
    void (async () => {
      try {
        const out = await handler(msg.payload, ctx);
        if (ac.signal.aborted) send({ type: 'cancelled', id: msg.id });
        else if (isTransferred(out)) send({ type: 'result', id: msg.id, value: out.value }, out.transfer);
        else send({ type: 'result', id: msg.id, value: out });
      } catch (e) {
        if (ac.signal.aborted) send({ type: 'cancelled', id: msg.id });
        else send({ type: 'error', id: msg.id, name: e instanceof Error ? e.name : 'Error', message: e instanceof Error ? e.message : String(e) });
      } finally {
        running.delete(msg.id);
      }
    })();
  });
}
