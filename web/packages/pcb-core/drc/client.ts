// 主執行緒端：把 DRC 丟到 Web Worker（jetson 這種板子要跑好幾秒，留在 UI 執行緒會卡住畫面）。
// 不支援 Worker 的環境（測試）直接在目前的執行緒跑同一個函式。
import { WorkerPool, type PoolOptions } from '@webos/worker';
import { encodeTree, transferablesOf, type SList } from '@webos/eda-core';
import { drcTask, type DrcProgress, type DrcTaskInput, type DrcTaskOutput } from './worker-task';

export interface DrcRunCall {
  project?: unknown;
  dru?: string;
  refill: boolean;
  allTrackErrors?: boolean;
  source?: string;
  signal?: AbortSignal;
  onProgress?: (p: DrcProgress) => void;
}

export class DrcRunner {
  private pool: WorkerPool | undefined;

  constructor(private readonly factory?: PoolOptions['factory']) {}

  private ensure(): WorkerPool | undefined {
    if (typeof Worker === 'undefined' && !this.factory) return undefined;
    this.pool ??= new WorkerPool({
      size: 1,
      cancelTimeoutMs: 500,
      factory: this.factory ?? (() => new Worker(new URL('./drc.worker.ts', import.meta.url), { type: 'module' }) as unknown as ReturnType<PoolOptions['factory']>),
    });
    return this.pool;
  }

  run(root: SList, o: DrcRunCall): Promise<DrcTaskOutput> {
    const tree = encodeTree(root);
    const input: DrcTaskInput = { tree, project: o.project, dru: o.dru, refill: o.refill, allTrackErrors: o.allTrackErrors, source: o.source };
    const pool = this.ensure();
    if (!pool) {
      const ac = new AbortController();
      o.signal?.addEventListener('abort', () => ac.abort(), { once: true });
      return drcTask(input, { progress: (v) => o.onProgress?.(v as DrcProgress), signal: ac.signal });
    }
    return pool.run<DrcTaskOutput>('pcb.drc', input, { transfer: transferablesOf(tree), signal: o.signal, onProgress: (v) => o.onProgress?.(v as DrcProgress) });
  }

  dispose(): void {
    this.pool?.terminate();
    this.pool = undefined;
  }
}
