// GLB 快取：以「來源內容的 SHA-256 ＋ 轉換器版本 ＋ 轉換選項」為鍵。儲存層是介面，App 可以接到使用者 VFS 的 `.webos-cache/`。
import { looksLikeGlb } from './glb';
import { converterVersion, type ConvertOptions, type ConvertResult, type SourceKind } from './convert-core';
import type { Converter, ConvertCall } from './converter';
import { sha256 } from './sha256';

/** 快取儲存層。鍵只含 [0-9a-z.-]，可直接當檔名。 */
export interface CacheStorage {
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, value: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
}

/** 記憶體儲存；可設總位元組上限（超過時淘汰最久未使用者）。 */
export class MemoryCacheStorage implements CacheStorage {
  private map = new Map<string, Uint8Array>();
  private bytes = 0;

  constructor(private readonly maxBytes = Infinity) {}

  get size(): number {
    return this.map.size;
  }
  get totalBytes(): number {
    return this.bytes;
  }
  keys(): string[] {
    return [...this.map.keys()];
  }

  async get(key: string) {
    const v = this.map.get(key);
    if (v) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  async put(key: string, value: Uint8Array) {
    await this.delete(key);
    if (value.byteLength > this.maxBytes) return;
    this.map.set(key, value);
    this.bytes += value.byteLength;
    for (const [k, v] of this.map) {
      if (this.bytes <= this.maxBytes) break;
      this.map.delete(k);
      this.bytes -= v.byteLength;
    }
  }
  async delete(key: string) {
    const v = this.map.get(key);
    if (v) {
      this.map.delete(key);
      this.bytes -= v.byteLength;
    }
  }
}

/** SHA-256 的十六進位字串。非安全環境（http 的區網位址）沒有 `crypto.subtle`，改用 `sha256.ts`（結果相同）。 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  const d = subtle ? new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)) : await sha256(bytes);
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 與鍵順序無關的選項字串；undefined 的欄位忽略。 */
export function stableOptions(o: ConvertOptions): string {
  return JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export interface GlbCacheOptions {
  storage: CacheStorage;
  converter: Converter;
  /** 儲存層出錯（讀寫失敗）時的通知；快取失敗不影響轉換結果。 */
  onError?: (e: unknown, key: string) => void;
}

export interface CacheOutcome {
  glb: Uint8Array;
  /** true：從快取取得，沒有執行轉換。 */
  hit: boolean;
  key: string;
  /** 完整結果（僅在實際轉換時有）。 */
  converted?: ConvertResult;
  /** 計算雜湊所花毫秒。 */
  hashMs: number;
  totalMs: number;
}

export interface GetOrConvertCall extends ConvertCall {
  /** 呼叫端已知的來源 SHA-256（hex）；提供時不再重算（例如 VFS 已有內容雜湊）。 */
  sourceHash?: string;
}

interface Inflight {
  promise: Promise<CacheOutcome>;
  ac: AbortController;
  waiters: number;
}

export class GlbCache {
  private readonly inflight = new Map<string, Inflight>();

  constructor(private readonly o: GlbCacheOptions) {}

  async key(source: Uint8Array, kind: SourceKind, opts: ConvertOptions = {}, sourceHash?: string): Promise<string> {
    const h = sourceHash ?? (await sha256Hex(source));
    // 只取影響結果的轉換選項：呼叫層的欄位（signal、transferSource、sourceHash…）不能進鍵，否則 lookup 與 getOrConvert 對不上
    const conv: ConvertOptions = { quality: opts.quality, unitScale: opts.unitScale, merge: opts.merge };
    const sig = (await sha256Hex(new TextEncoder().encode(`${converterVersion(kind)}|${stableOptions(conv)}`))).slice(0, 12);
    return `${h}.${kind}.${sig}.glb`;
  }

  /** 只查快取、不轉檔（呼叫端已知來源雜湊，例如記下的「檔案大小＋修改時間 → 雜湊」）；沒有時 undefined。 */
  async lookup(sourceHash: string, kind: SourceKind, opts: ConvertOptions = {}): Promise<Uint8Array | undefined> {
    return this.read(await this.key(new Uint8Array(0), kind, opts, sourceHash));
  }

  async getOrConvert(source: Uint8Array, kind: SourceKind, opts: GetOrConvertCall = {}): Promise<CacheOutcome> {
    const t0 = performance.now();
    opts.signal?.throwIfAborted();
    const key = await this.key(source, kind, opts, opts.sourceHash);
    const hashMs = performance.now() - t0;
    opts.signal?.throwIfAborted();

    const cached = await this.read(key);
    if (cached) return { glb: cached, hit: true, key, hashMs, totalMs: performance.now() - t0 };

    let entry = this.inflight.get(key);
    if (!entry || entry.ac.signal.aborted) {
      const ac = new AbortController();
      const e: Inflight = { ac, waiters: 0, promise: undefined as unknown as Promise<CacheOutcome> };
      e.promise = (async () => {
        try {
          const converted = await this.o.converter.convert(source, kind, { ...opts, signal: ac.signal, onProgress: (p) => this.fan(key, p) });
          await this.write(key, converted.glb);
          return { glb: converted.glb, hit: false, key, converted, hashMs, totalMs: performance.now() - t0 } satisfies CacheOutcome;
        } finally {
          if (this.inflight.get(key) === e) {
            this.inflight.delete(key);
            this.progress.delete(key);
          }
        }
      })();
      this.inflight.set(key, e);
      entry = e;
    }
    return this.join(entry, key, opts);
  }

  private progress = new Map<string, Set<NonNullable<ConvertCall['onProgress']>>>();

  private fan(key: string, p: Parameters<NonNullable<ConvertCall['onProgress']>>[0]) {
    for (const fn of this.progress.get(key) ?? []) fn(p);
  }

  private join(entry: Inflight, key: string, opts: GetOrConvertCall): Promise<CacheOutcome> {
    entry.waiters++;
    if (opts.onProgress) {
      const set = this.progress.get(key) ?? new Set();
      set.add(opts.onProgress);
      this.progress.set(key, set);
    }
    return new Promise<CacheOutcome>((resolve, reject) => {
      const done = () => {
        opts.signal?.removeEventListener('abort', onAbort);
        this.progress.get(key)?.delete(opts.onProgress!);
      };
      const onAbort = () => {
        done();
        // 所有等待者都取消時才中止底層轉換。
        if (--entry.waiters === 0) entry.ac.abort();
        reject(opts.signal!.reason ?? new DOMException('aborted', 'AbortError'));
      };
      if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        (v) => (done(), resolve(v)),
        (e) => (done(), reject(e)),
      );
    });
  }

  private async read(key: string): Promise<Uint8Array | undefined> {
    try {
      const v = await this.o.storage.get(key);
      if (!v) return undefined;
      if (looksLikeGlb(v)) return v;
      await this.o.storage.delete(key);
    } catch (e) {
      this.o.onError?.(e, key);
    }
    return undefined;
  }

  private async write(key: string, glb: Uint8Array): Promise<void> {
    try {
      await this.o.storage.put(key, glb);
    } catch (e) {
      this.o.onError?.(e, key);
    }
  }

  async invalidate(source: Uint8Array, kind: SourceKind, opts: ConvertOptions = {}): Promise<void> {
    await this.o.storage.delete(await this.key(source, kind, opts));
  }
}
