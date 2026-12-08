// 封裝的 3D 模型載入（14-F）：路徑變數展開 → 從 VFS 讀檔 → STEP／WRL 在 Worker 轉 GLB（@webos/model3d），
// 結果以內容雜湊快取在使用者磁碟的 `.webos-cache/models`（D14M-10）。轉檔在 Worker 裡，主執行緒不會被大檔卡住。
// 快取命中不讀來源檔：同一個快取目錄記著「路徑＋大小＋修改時間 → 內容雜湊」（`<路徑雜湊>.src.json`），stat 對得上就
// 直接用記下的雜湊找 GLB；對不上（檔案改過）才讀整個來源檔重算雜湊（D14-12）。
import { GlbCache, ModelConverter, sha256Hex, type CacheStorage, type ConvertProgress } from '@webos/model3d';
import { KICAD_PATH_VARS, decodeEmbeddedData, embeddedRefName, findEmbeddedData, type SList } from '@webos/eda-core';
import { expandModelPath, modelKind } from '@webos/fp-editor';

export interface ModelFs {
  read(path: string): Promise<ArrayBuffer>;
  write(path: string, data: ArrayBuffer, overwrite?: boolean): Promise<unknown>;
  delete(path: string): Promise<unknown>;
  mkdir(path: string): Promise<unknown>;
  /** SDK 的 fs.read 一次最多 64 MB；更大的檔案用下載網址讀。 */
  downloadUrl?(path: string): Promise<string>;
  /** 沒有時每次都讀來源檔算雜湊。 */
  stat?(path: string): Promise<{ size: number; mod_time: string }>;
}

/** 來源檔上次讀到的樣子。 */
interface SourceStamp {
  path: string;
  size: number;
  mod_time: string;
  hash: string;
}

/** 讀整個檔案：fs.read 拒絕（太大）時改用下載網址。 */
export async function readAll(fs: ModelFs, path: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await fs.read(path));
  } catch (e) {
    if (!fs.downloadUrl || !/too large/i.test(e instanceof Error ? e.message : String(e))) throw e;
    const r = await fetch(await fs.downloadUrl(path), { credentials: 'same-origin' });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }
}

/** `user:/.webos-cache/models/<key>`：卷名路徑（SDK 的格式），目錄逐層建立。 */
class VolumeCacheStorage implements CacheStorage {
  private ready: Promise<void> | null = null;
  constructor(
    private fs: ModelFs,
    private dir: string,
  ) {}
  private ensure(): Promise<void> {
    return (this.ready ??= (async () => {
      const m = /^([^:]+:\/)(.*)$/.exec(this.dir);
      if (!m) return;
      const parts = m[2]!.split('/').filter(Boolean);
      for (let i = 1; i <= parts.length; i++) await this.fs.mkdir(m[1] + parts.slice(0, i).join('/')).catch(() => undefined);
    })());
  }
  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      return await readAll(this.fs, `${this.dir}/${key}`);
    } catch {
      return undefined;
    }
  }
  async put(key: string, value: Uint8Array): Promise<void> {
    await this.ensure();
    // SDK 的 write 會轉移 buffer：給一份複本
    await this.fs.write(`${this.dir}/${key}`, value.slice().buffer as ArrayBuffer, true);
  }
  async delete(key: string): Promise<void> {
    await this.fs.delete(`${this.dir}/${key}`).catch(() => undefined);
  }
}

/** gzip 壓縮的模型（.stpz、.wrz、.step.gz…；KiCad 也接受）：依內容的魔術數字判斷，不看副檔名。 */
export async function gunzipIfNeeded(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 官方 3D 模型庫在 WebOS 裡的位置（kicad-libs 在佈署時下載；WEBOS_KICAD_LIBS=all 才有）。 */
const OFFICIAL_3D = KICAD_PATH_VARS['KICAD10_3DMODEL_DIR']!;

/** 超過這個大小的 GLB 不留在記憶體。 */
const MEMO_MAX_BYTES = 32 << 20;

export interface LoadedModel {
  glb: Uint8Array;
  /** 快取命中（沒有轉檔）。 */
  hit: boolean;
  /** 這個視窗已經載入過（記憶體，沒有讀檔）。 */
  memo?: boolean;
  /** 讀檔＋雜湊＋（轉檔）＋讀寫快取的總時間。 */
  ms: number;
}

export class ModelLoader {
  private converter: ModelConverter | null = null;
  private cache: GlbCache | null = null;
  private store: CacheStorage | null = null;
  /** 同一個路徑只載入一次（預覽重畫時不重讀）。 */
  private memo = new Map<string, Promise<LoadedModel>>();

  constructor(
    private fs: ModelFs,
    private vars: () => Record<string, string>,
    private cacheDir = 'user:/.webos-cache/models',
    /** 找 `kicad-embed://` 內嵌檔案的節點，依序：封裝本身、所在的電路板。 */
    private embedded: () => readonly SList[] = () => [],
  ) {}

  /** 展開後的 VFS 路徑；不是 STEP／WRL、變數無法展開或是本機路徑時 null（原因見 unresolved）。 */
  resolve(path: string): string | null {
    return this.unresolved(path) ? null : expandModelPath(path, { ...KICAD_PATH_VARS, ...this.vars() });
  }

  /** 路徑為什麼解析不了（給使用者看的說明）；可以解析時 null。內嵌檔案另外處理。 */
  unresolved(path: string): string | null {
    const p = expandModelPath(path, { ...KICAD_PATH_VARS, ...this.vars() });
    const v = /\$\{[^}]*\}|\$\([^)]*\)/.exec(p);
    if (v) return `路徑變數 ${v[0]} 沒有定義（Preferences › Configure Paths… 可以設定）`;
    if (!modelKind(p)) return '不支援的 3D 模型格式（支援 STEP、VRML 與其 gzip 壓縮檔）';
    if (/^[A-Za-z]:[\\/]/.test(p) || !/^[^:/]+:\//.test(p)) return `本機路徑在 WebOS 裡讀不到（把模型放進專案資料夾，路徑改用 \${KIPRJMOD}）`;
    return null;
  }

  /** 讀來源檔；讀不到時說明原因（官方 3D 模型庫沒安裝最常見）。 */
  private async readSource(real: string): Promise<Uint8Array> {
    try {
      return await readAll(this.fs, real);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (real.startsWith(`${OFFICIAL_3D}/`) && this.fs.stat && !(await this.fs.stat(OFFICIAL_3D).then(() => true, () => false))) {
        throw new Error('這台 WebOS 沒有安裝 KiCad 官方 3D 模型庫（佈署時設定 WEBOS_KICAD_LIBS=all 才會下載）');
      }
      throw new Error(`讀不到模型檔 ${real}：${msg}`);
    }
  }

  /** `kicad-embed://名稱`：從封裝（或電路板）的內嵌檔案解出來。 */
  private loadEmbedded(name: string, opts: { signal?: AbortSignal; onProgress?: (p: ConvertProgress) => void }): Promise<LoadedModel> {
    const kind = modelKind(name);
    if (!kind) return Promise.reject(new Error('不支援的 3D 模型格式（支援 STEP、VRML 與其 gzip 壓縮檔）'));
    const b64 = findEmbeddedData(this.embedded(), name);
    if (b64 === null) return Promise.reject(new Error(`內嵌檔案「${name}」不在這個封裝的內嵌檔案裡（KiCad 也會顯示不出來）`));
    return (async (): Promise<LoadedModel> => {
      const t0 = performance.now();
      const bytes = await gunzipIfNeeded(decodeEmbeddedData(b64));
      const hash = await sha256Hex(bytes);
      const key = `embed:${hash}`;
      const had = this.memo.get(key);
      if (had) return had.then((r) => ({ glb: r.glb, hit: true, memo: true, ms: performance.now() - t0 }));
      this.converter ??= new ModelConverter();
      this.cache ??= new GlbCache({ converter: this.converter, storage: this.storage(), onError: () => undefined });
      const p = this.cache.getOrConvert(bytes, kind, { signal: opts.signal, onProgress: opts.onProgress, transferSource: true, sourceHash: hash }).then((r) => ({ glb: r.glb, hit: r.hit, ms: performance.now() - t0 }));
      this.memo.set(key, p);
      p.then((r) => r.glb.byteLength > MEMO_MAX_BYTES && this.memo.delete(key)).catch(() => this.memo.delete(key));
      return p;
    })();
  }

  private storage(): CacheStorage {
    return (this.store ??= new VolumeCacheStorage(this.fs, this.cacheDir));
  }

  private async stampKey(real: string): Promise<string> {
    return `${(await sha256Hex(new TextEncoder().encode(real))).slice(0, 32)}.src.json`;
  }

  private async readStamp(key: string): Promise<SourceStamp | null> {
    const b = await this.storage().get(key);
    if (!b) return null;
    try {
      const v = JSON.parse(new TextDecoder().decode(b)) as Partial<SourceStamp>;
      return typeof v.path === 'string' && typeof v.size === 'number' && typeof v.mod_time === 'string' && typeof v.hash === 'string' && /^[0-9a-f]{64}$/.test(v.hash) ? (v as SourceStamp) : null;
    } catch {
      return null;
    }
  }

  load(path: string, opts: { signal?: AbortSignal; onProgress?: (p: ConvertProgress) => void } = {}): Promise<LoadedModel> {
    const embed = embeddedRefName(path);
    if (embed !== null) return this.loadEmbedded(embed, opts);
    const why = this.unresolved(path);
    if (why) return Promise.reject(new Error(why));
    const real = this.resolve(path)!;
    const had = this.memo.get(real);
    if (had) {
      const t0 = performance.now();
      return had.then((r) => ({ glb: r.glb, hit: true, memo: true, ms: performance.now() - t0 }));
    }
    const p = (async (): Promise<LoadedModel> => {
      const t0 = performance.now();
      const kind = modelKind(real)!;
      this.converter ??= new ModelConverter();
      this.cache ??= new GlbCache({ converter: this.converter, storage: this.storage(), onError: () => undefined });
      const key = await this.stampKey(real);
      const [st, known] = await Promise.all([this.fs.stat ? this.fs.stat(real).catch(() => null) : null, this.readStamp(key)]);
      if (st && known && known.path === real && known.size === st.size && known.mod_time === st.mod_time) {
        const glb = await this.cache.lookup(known.hash, kind);
        if (glb) return { glb, hit: true, ms: performance.now() - t0 };
      }
      const bytes = await gunzipIfNeeded(await this.readSource(real));
      const hash = await sha256Hex(bytes);
      // 來源讀完就不再用：轉移給 Worker，省一份（100 MB 等級的）複本
      const r = await this.cache.getOrConvert(bytes, kind, { signal: opts.signal, onProgress: opts.onProgress, transferSource: true, sourceHash: hash });
      // stat 在讀檔之前：讀檔期間檔案若又被改，記下的是舊的修改時間，下次對不上就重讀（不會用錯的雜湊）
      if (st) {
        const stamp: SourceStamp = { path: real, size: st.size, mod_time: st.mod_time, hash };
        void this.storage().put(key, new TextEncoder().encode(JSON.stringify(stamp))).catch(() => undefined);
      }
      return { glb: r.glb, hit: r.hit, ms: performance.now() - t0 };
    })();
    this.memo.set(real, p);
    // 大模型不留在記憶體（下次從磁碟快取讀）
    p.then((r) => r.glb.byteLength > MEMO_MAX_BYTES && this.memo.delete(real)).catch(() => this.memo.delete(real));
    return p;
  }

  /** 下次 load 重新讀檔（Reload 按鈕、路徑變數改了之後）。 */
  forget(): void {
    this.memo.clear();
  }

  dispose(): void {
    this.converter?.dispose();
    this.converter = null;
    this.cache = null;
    this.store = null;
    this.memo.clear();
  }
}
