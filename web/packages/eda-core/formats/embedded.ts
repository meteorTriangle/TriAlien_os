// KiCad 9 起的內嵌檔案：`(embedded_files (file (name "x.step") (type model) (data |base64|) (checksum "…")))`，
// 物件用 `kicad-embed://x.step` 引用。資料是 zstd 壓縮後的 base64（見 zstd.ts）。封裝本身可以帶內嵌檔案，
// 放到電路板上之後封裝裡也保留一份（vme-wren 範例：電路板上的每個封裝各自有 `(embedded_files)`）。
import { Blob, SList } from '../sexpr/types';
import { isZstd, zstdDecompress } from './zstd';

/** `kicad-embed://名稱` → 名稱；不是內嵌檔案的引用時 null。 */
export function embeddedRefName(ref: string): string | null {
  const m = /^kicad-embed:\/\/(.+)$/.exec(ref.trim());
  return m ? m[1]! : null;
}

/** 依序在每個節點（封裝本身、所在的電路板…）的 `(embedded_files)` 找這個檔名，回傳 base64 資料；找不到時 null。 */
export function findEmbeddedData(roots: readonly SList[], name: string): string | null {
  for (const root of roots) {
    for (const f of root.child('embedded_files')?.children('file') ?? []) {
      if (f.text('name') !== name) continue;
      const d = f.child('data')?.items[1];
      if (d instanceof Blob) return d.data;
      if (typeof d === 'string') return d;
    }
  }
  return null;
}

/** 內嵌檔案的 base64 資料 → 原始內容（KiCad 寫出的是 zstd 壓縮；不是 zstd 時原樣回傳）。 */
export function decodeEmbeddedData(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const raw = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
  return isZstd(raw) ? zstdDecompress(raw) : raw;
}
