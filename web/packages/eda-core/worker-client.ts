import { WorkerPool, type PoolOptions, type RunOptions } from '@webos/worker';
import { documentFromRoot, type AnyDocument } from './open';
import { decodeTree, type EncodedTree } from './sexpr/codec';
import type { SList } from './sexpr/types';
import type { BoardSummary, ParseResult, SchConnectivityResult } from './worker-tasks';

export interface EdaWorkerOptions {
  /** 同時存在的 Worker 數，預設 1（大檔解析記憶體用量高）。 */
  poolSize?: number;
  /** 自訂 Worker 工廠（測試或自訂打包）；預設載入同目錄的 `worker.ts`。 */
  factory?: PoolOptions['factory'];
  cancelTimeoutMs?: number;
}

/** 主執行緒端的小型客戶端：把重運算丟給 Worker，結果以 Transferable 取回。 */
export class EdaWorker {
  private pool: WorkerPool | undefined;
  private disposed = false;

  constructor(private readonly opts: EdaWorkerOptions = {}) {}

  private ensure(): WorkerPool {
    if (this.disposed) throw new Error('EdaWorker disposed');
    this.pool ??= new WorkerPool({
      size: this.opts.poolSize ?? 1,
      cancelTimeoutMs: this.opts.cancelTimeoutMs,
      factory: this.opts.factory ?? (() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as ReturnType<PoolOptions['factory']>),
    });
    return this.pool;
  }

  private run<T>(task: string, payload: unknown, o?: RunOptions): Promise<T> {
    return this.ensure().run<T>(task, payload, o);
  }

  /** 解析並回傳根節點（`SList`）。傳入 `ArrayBuffer` 時可選擇轉移所有權（零複製）。 */
  async parseRoot(input: string | ArrayBuffer | Uint8Array, o: { transfer?: boolean; signal?: AbortSignal } = {}): Promise<{ root: SList; info: Omit<ParseResult, 'tree'> }> {
    const payload = typeof input === 'string' ? { text: input } : { bytes: input };
    const transfer = typeof input !== 'string' && o.transfer ? [(input instanceof Uint8Array ? input.buffer : input) as ArrayBuffer] : undefined;
    const r = await this.run<ParseResult>('eda.parse', payload, { transfer, signal: o.signal });
    const { tree, ...info } = r;
    return { root: decodeTree(tree), info };
  }

  /** 解析並回傳對應種類的文件物件。 */
  async parse(input: string | ArrayBuffer | Uint8Array, o: { transfer?: boolean; signal?: AbortSignal } = {}): Promise<AnyDocument> {
    return documentFromRoot((await this.parseRoot(input, o)).root);
  }

  /** 序列化成 UTF-8 位元組（在 Worker 內做版面）。 */
  async serialize(root: SList, o: RunOptions = {}): Promise<Uint8Array> {
    const { encodeTree } = await import('./sexpr/codec');
    const tree: EncodedTree = encodeTree(root);
    const r = await this.run<{ bytes: Uint8Array }>('eda.serialize', { tree }, { ...o, transfer: [tree.ops.buffer as ArrayBuffer, tree.nums.buffer as ArrayBuffer] });
    return r.bytes;
  }

  board(input: string | Uint8Array, o: RunOptions & { tolerance?: number } = {}): Promise<BoardSummary> {
    return this.run<BoardSummary>('eda.board', typeof input === 'string' ? { text: input, tolerance: o.tolerance } : { bytes: input, tolerance: o.tolerance }, o);
  }

  schConnectivity(text: string, sheets: Record<string, string> = {}, o: RunOptions & { projectName?: string } = {}): Promise<SchConnectivityResult> {
    return this.run<SchConnectivityResult>('eda.schConnectivity', { text, sheets, projectName: o.projectName }, o);
  }

  dispose(): void {
    this.disposed = true;
    this.pool?.terminate();
    this.pool = undefined;
  }
}
