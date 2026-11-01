import type { CacheStorage } from './cache';

/** WebOS SDK 的 `webos.fs` 中快取需要的部分。 */
export interface VfsLike {
  read(path: string): Promise<ArrayBuffer>;
  write(path: string, data: ArrayBuffer, overwrite?: boolean): Promise<unknown>;
  delete(path: string): Promise<unknown>;
  mkdir?(path: string): Promise<unknown>;
}

/**
 * 把 GlbCache 存到使用者 VFS 的某個目錄（例如 `/<磁碟>/.webos-cache/models`）。
 * 讀不到（不存在或權限）一律視為未命中；寫入失敗會丟出錯誤，由 GlbCache 的 onError 接住。
 */
export function createVfsCacheStorage(fs: VfsLike, dir: string): CacheStorage {
  const base = dir.replace(/\/+$/, '');
  let ensured: Promise<void> | undefined;
  const ensureDir = () =>
    (ensured ??= (async () => {
      if (!fs.mkdir) return;
      // 逐層建立；已存在時 mkdir 會失敗，忽略即可。
      const parts = base.split('/').filter(Boolean);
      for (let i = 1; i <= parts.length; i++) await fs.mkdir(`/${parts.slice(0, i).join('/')}`).catch(() => undefined);
    })());
  const path = (key: string) => `${base}/${key}`;
  return {
    async get(key) {
      try {
        return new Uint8Array(await fs.read(path(key)));
      } catch {
        return undefined;
      }
    },
    async put(key, value) {
      await ensureDir();
      // SDK 的 write 會轉移（detach）傳入的 ArrayBuffer，所以傳複本。
      await fs.write(path(key), value.slice().buffer, true);
    },
    async delete(key) {
      await fs.delete(path(key)).catch(() => undefined);
    },
  };
}
