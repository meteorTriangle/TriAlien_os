import { abortError, isFromWorker, type FromWorker, type ToWorker, type WorkerLike } from './protocol';

export interface PoolOptions {
  /** 同時存在的 Worker 數量上限；預設 min(4, CPU 核心數)。Worker 在需要時才建立。 */
  size?: number;
  factory: () => WorkerLike;
  /** 取消執行中任務時，等待 Worker 回覆確認的時間（毫秒）；逾時就終止並汰換該 Worker。預設 250。 */
  cancelTimeoutMs?: number;
}

export interface RunOptions {
  transfer?: Transferable[];
  onProgress?: (value: unknown) => void;
  signal?: AbortSignal;
}

export interface PoolStats {
  /** 目前存在（尚未終止）的 Worker 數。 */
  workers: number;
  /** 正在執行（或取消中尚未確認）的 Worker 數。 */
  busy: number;
  queued: number;
  /** 尚未結束的任務（排隊中＋執行中）。 */
  pending: number;
}

interface Job {
  id: number;
  task: string;
  payload: unknown;
  transfer: Transferable[];
  onProgress?: (value: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
  resolve(v: unknown): void;
  reject(e: unknown): void;
  /** 已對呼叫端結算（resolve/reject）；若仍佔用 Worker，就是在等取消確認。 */
  settled: boolean;
  cancelTimer?: ReturnType<typeof setTimeout>;
}

interface Slot {
  worker: WorkerLike;
  job: Job | null;
  onMessage(ev: { data: unknown }): void;
  onError(ev: unknown): void;
}

function defaultSize(): number {
  const n = (globalThis as { navigator?: { hardwareConcurrency?: number } }).navigator?.hardwareConcurrency;
  return Math.max(1, Math.min(4, n ?? 2));
}

export class WorkerPool {
  private slots = new Set<Slot>();
  private queue: Job[] = [];
  private queuedIds = new Set<number>();
  private seq = 0;
  private terminated = false;
  private readonly size: number;
  private readonly factory: () => WorkerLike;
  private readonly cancelTimeoutMs: number;

  constructor(opts: PoolOptions) {
    const size = opts.size ?? defaultSize();
    if (!Number.isInteger(size) || size < 1) throw new RangeError('pool size must be a positive integer');
    this.size = size;
    this.factory = opts.factory;
    this.cancelTimeoutMs = opts.cancelTimeoutMs ?? 250;
  }

  get stats(): PoolStats {
    let busy = 0;
    let running = 0;
    for (const s of this.slots) {
      if (s.job) busy++;
      if (s.job && !s.job.settled) running++;
    }
    return { workers: this.slots.size, busy, queued: this.queue.length, pending: this.queue.length + running };
  }

  /** 在池中執行任務；Promise 在完成、失敗、取消或池終止時結算。 */
  run<T = unknown>(task: string, payload?: unknown, opts: RunOptions = {}): Promise<T> {
    if (this.terminated) return Promise.reject(new Error('worker pool terminated'));
    if (opts.signal?.aborted) return Promise.reject(abortError());
    return new Promise<T>((resolve, reject) => {
      const job: Job = {
        id: ++this.seq,
        task,
        payload,
        transfer: opts.transfer ?? [],
        onProgress: opts.onProgress,
        signal: opts.signal,
        resolve: resolve as (v: unknown) => void,
        reject,
        settled: false,
      };
      if (opts.signal) {
        job.onAbort = () => this.abort(job);
        opts.signal.addEventListener('abort', job.onAbort, { once: true });
      }
      this.queue.push(job);
      this.queuedIds.add(job.id);
      this.dispatch();
    });
  }

  /** 終止所有 Worker，並以錯誤結束所有未完成的任務。可重複呼叫。 */
  terminate(): void {
    if (this.terminated) return;
    this.terminated = true;
    const err = new Error('worker pool terminated');
    for (const job of this.queue) this.settle(job, undefined, err);
    this.queue = [];
    this.queuedIds.clear();
    for (const slot of [...this.slots]) {
      if (slot.job) this.settle(slot.job, undefined, err);
      this.discard(slot);
    }
  }

  private dispatch() {
    while (this.queue.length > 0 && !this.terminated) {
      let slot = [...this.slots].find((s) => !s.job);
      if (!slot) {
        if (this.slots.size >= this.size) return;
        try {
          slot = this.spawn();
        } catch (e) {
          const job = this.queue.shift()!;
          this.queuedIds.delete(job.id);
          this.settle(job, undefined, e);
          continue;
        }
      }
      const job = this.queue.shift()!;
      this.queuedIds.delete(job.id);
      slot.job = job;
      const msg: ToWorker = { type: 'run', id: job.id, task: job.task, payload: job.payload };
      try {
        slot.worker.postMessage(msg, job.transfer);
      } catch (e) {
        // 例如 payload 無法複製：只有這個任務失敗，Worker 仍可使用。
        slot.job = null;
        this.settle(job, undefined, e);
      }
    }
  }

  private spawn(): Slot {
    const worker = this.factory();
    const slot: Slot = {
      worker,
      job: null,
      onMessage: (ev) => this.onMessage(slot, ev.data),
      onError: (ev) => this.onCrash(slot, ev),
    };
    worker.addEventListener('message', slot.onMessage);
    worker.addEventListener('error', slot.onError);
    worker.addEventListener('messageerror', slot.onError);
    this.slots.add(slot);
    return slot;
  }

  private discard(slot: Slot) {
    if (!this.slots.delete(slot)) return;
    if (slot.job?.cancelTimer !== undefined) clearTimeout(slot.job.cancelTimer);
    slot.job = null;
    slot.worker.removeEventListener('message', slot.onMessage);
    slot.worker.removeEventListener('error', slot.onError);
    slot.worker.removeEventListener('messageerror', slot.onError);
    try {
      slot.worker.terminate();
    } catch {
      // 已經結束
    }
  }

  private onMessage(slot: Slot, data: unknown) {
    const job = slot.job;
    if (!job || !isFromWorker(data) || data.id !== job.id) return;
    const msg: FromWorker = data;
    if (msg.type === 'progress') {
      if (!job.settled) {
        try {
          job.onProgress?.(msg.value);
        } catch {
          // 進度回呼的錯誤不影響任務
        }
      }
      return;
    }
    // result / error / cancelled：Worker 已空閒。
    if (job.cancelTimer !== undefined) clearTimeout(job.cancelTimer);
    slot.job = null;
    if (msg.type === 'result') this.settle(job, msg.value);
    else if (msg.type === 'error') {
      const e = new Error(msg.message);
      e.name = msg.name;
      this.settle(job, undefined, e);
    } else this.settle(job, undefined, abortError());
    this.dispatch();
  }

  private onCrash(slot: Slot, ev: unknown) {
    const job = slot.job;
    this.discard(slot);
    if (job) {
      const detail = (ev as { message?: unknown } | null)?.message;
      this.settle(job, undefined, new Error(`worker crashed${typeof detail === 'string' && detail ? `: ${detail}` : ''}`));
    }
    this.dispatch();
  }

  private abort(job: Job) {
    if (job.settled) return;
    if (this.queuedIds.delete(job.id)) {
      this.queue = this.queue.filter((j) => j !== job);
      this.settle(job, undefined, abortError());
      return;
    }
    const slot = [...this.slots].find((s) => s.job === job);
    this.settle(job, undefined, abortError());
    if (!slot) return;
    try {
      slot.worker.postMessage({ type: 'cancel', id: job.id } satisfies ToWorker);
    } catch {
      // 由下面的逾時處理
    }
    job.cancelTimer = setTimeout(() => {
      this.discard(slot);
      this.dispatch();
    }, this.cancelTimeoutMs);
  }

  private settle(job: Job, value: unknown, err?: unknown) {
    if (job.settled) return;
    job.settled = true;
    if (job.onAbort) job.signal?.removeEventListener('abort', job.onAbort);
    job.onAbort = undefined;
    if (err !== undefined) job.reject(err);
    else job.resolve(value);
  }
}
