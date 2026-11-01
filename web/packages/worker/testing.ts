// 測試用：在同一個執行緒內模擬 Worker（訊息以 setTimeout 非同步送達，行為接近真正的 Worker）。
import { defineWorker, type DefineWorkerOptions, type WorkerScope } from './define';
import type { WorkerLike } from './protocol';

type Listener = (ev: never) => void;

export interface FakeWorker extends WorkerLike {
  terminated: boolean;
  /** 模擬 Worker 崩潰（觸發 error 事件）。 */
  crash(message?: string): void;
  messages: unknown[];
}

export interface FakeWorkerFactory {
  (): FakeWorker;
  /** 所有建立過的 Worker。 */
  created: FakeWorker[];
  /** 尚未終止的 Worker 數。 */
  live(): number;
  /** 目前掛在所有 Worker（含已終止者）上的事件監聽器總數。 */
  listeners(): number;
}

export function createFakeWorkerFactory(opts: Omit<DefineWorkerOptions, 'scope'>): FakeWorkerFactory {
  const created: FakeWorker[] = [];
  const listenerCounts = new Map<FakeWorker, () => number>();
  const factory = (() => {
    const fromWorker = new Map<string, Set<Listener>>();
    const workerSide = new Set<Listener>();
    const w: FakeWorker = {
      terminated: false,
      messages: [],
      postMessage(message: unknown, transfer: Transferable[] = []) {
        if (w.terminated) return;
        w.messages.push(message);
        const copy = structuredClone(message, { transfer });
        setTimeout(() => {
          if (!w.terminated) for (const fn of workerSide) (fn as (ev: { data: unknown }) => void)({ data: copy });
        }, 0);
      },
      terminate() {
        w.terminated = true;
      },
      addEventListener(type: string, fn: Listener) {
        const set = fromWorker.get(type) ?? new Set();
        set.add(fn);
        fromWorker.set(type, set);
      },
      removeEventListener(type: string, fn: Listener) {
        fromWorker.get(type)?.delete(fn);
      },
      crash(message = 'crash') {
        w.terminated = true;
        for (const fn of [...(fromWorker.get('error') ?? [])]) (fn as (ev: unknown) => void)({ message });
      },
    };
    const scope: WorkerScope = {
      addEventListener: (_type, fn) => void workerSide.add(fn as Listener),
      postMessage: (message, transfer = []) => {
        const copy = structuredClone(message, { transfer });
        setTimeout(() => {
          if (w.terminated) return;
          for (const fn of [...(fromWorker.get('message') ?? [])]) (fn as (ev: { data: unknown }) => void)({ data: copy });
        }, 0);
      },
    };
    defineWorker({ ...opts, scope });
    created.push(w);
    listenerCounts.set(w, () => [...fromWorker.values()].reduce((n, s) => n + s.size, 0));
    return w;
  }) as FakeWorkerFactory;
  factory.created = created;
  factory.live = () => created.filter((w) => !w.terminated).length;
  factory.listeners = () => created.reduce((n, w) => n + (listenerCounts.get(w)?.() ?? 0), 0);
  return factory;
}
