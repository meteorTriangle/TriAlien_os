// 主執行緒端：用 @webos/worker 的 WorkerPool 把轉檔丟到 Web Worker（STEP 的 100 MB 級讀取是同步呼叫，必須離開 UI 執行緒）。
import { WorkerPool, type PoolOptions } from '@webos/worker';
import type { ConvertOptions, ConvertProgress, ConvertResult, SourceKind } from './convert-core';

export interface ConvertCall extends ConvertOptions {
  signal?: AbortSignal;
  onProgress?: (p: ConvertProgress) => void;
  /**
   * true：把來源位元組「轉移」給 Worker（零複製，但呼叫端的 ArrayBuffer 會被分離，不能再使用）。
   * 預設 false：先複製一份（100 MB 約數十毫秒）。
   */
  transferSource?: boolean;
}

/** 轉換器介面；GlbCache 與測試都只依賴這個。 */
export interface Converter {
  convert(bytes: Uint8Array, kind: SourceKind, opts?: ConvertCall): Promise<ConvertResult>;
}

export interface ModelConverterOptions {
  /** Worker 數量。每個 STEP Worker 的 WASM 記憶體可能達數百 MB，預設 1。 */
  poolSize?: number;
  /** 測試或自訂打包時提供 Worker 工廠；預設為同源的 convert.worker.ts（Vite 會把它與 occt .wasm 一起打包）。 */
  factory?: PoolOptions['factory'];
  /** 取消後等待 Worker 確認的毫秒數；STEP 讀取期間 Worker 無法回應，逾時就終止它。預設 250。 */
  cancelTimeoutMs?: number;
}

export class ModelConverter implements Converter {
  private pool: WorkerPool | undefined;
  private disposed = false;

  constructor(private readonly opts: ModelConverterOptions = {}) {}

  private ensurePool(): WorkerPool {
    if (this.disposed) throw new Error('converter disposed');
    this.pool ??= new WorkerPool({
      size: this.opts.poolSize ?? 1,
      cancelTimeoutMs: this.opts.cancelTimeoutMs,
      factory: this.opts.factory ?? (() => new Worker(new URL('./convert.worker.ts', import.meta.url), { type: 'module' }) as unknown as ReturnType<PoolOptions['factory']>),
    });
    return this.pool;
  }

  /** 目前的 Worker 數與排隊任務數（測試用）。 */
  get stats() {
    return this.pool?.stats ?? { workers: 0, busy: 0, queued: 0, pending: 0 };
  }

  convert(bytes: Uint8Array, kind: SourceKind, opts: ConvertCall = {}): Promise<ConvertResult> {
    const copy = opts.transferSource ? bytes : bytes.slice();
    const options: ConvertOptions = { quality: opts.quality, unitScale: opts.unitScale, merge: opts.merge };
    return this.ensurePool().run<ConvertResult>('convert', { kind, bytes: copy, options }, { transfer: [copy.buffer], signal: opts.signal, onProgress: (p) => opts.onProgress?.(p as ConvertProgress) });
  }

  /** 終止所有 Worker（釋放 WASM 記憶體）。之後不能再用。 */
  dispose(): void {
    this.disposed = true;
    this.pool?.terminate();
    this.pool = undefined;
  }
}
