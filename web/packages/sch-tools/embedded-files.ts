// 內嵌檔案（KiCad 9 起的 `(embedded_files (file (name ..) (type ..) (data |zstd 的 base64|) (checksum "…")))`）：
// 列出與刪除、切換 `embedded_fonts`。**不能新增**：KiCad 載入時會驗證 checksum，不符就整個檔案讀不進來
// （實測：改壞 checksum 或拿掉都會 "Unknown token 'name'"），而 checksum 的演算法試過 MD5、MurmurHash3（x64／x86、
// 種子 0 與 0xABBA2345、對解壓縮前後的資料）都對不上 KiCad 自己寫出的值，所以不寫出可能讓 KiCad 打不開的檔案（D12A-55）。
import { SList, list, sym } from '@webos/eda-core';

export interface EmbeddedFile {
  name: string;
  type: string;
  node: SList;
}

/** 內嵌檔案的引用：`kicad-embed://名稱`。 */
export const embedRef = (name: string): string => `kicad-embed://${name}`;

export function listEmbedded(root: SList): EmbeddedFile[] {
  return (root.child('embedded_files')?.children('file') ?? []).map((n) => ({ name: n.text('name') ?? '', type: n.text('type') ?? 'other', node: n }));
}

/** 內嵌檔案的大小（base64 資料長度換算的位元組數，壓縮後；沒有資料時 0）。 */
export function embeddedSize(f: EmbeddedFile): number {
  const d = f.node.child('data')?.items[1];
  const len = d && typeof d === 'object' && 'data' in d ? (d as { data: string }).data.length : typeof d === 'string' ? d.length : 0;
  return Math.floor((len * 3) / 4);
}

export function embedFontsOn(root: SList): boolean {
  return root.flag('embedded_fonts', false);
}

/** 設定 `embedded_fonts`（要放在 `embedded_files` 之前）。 */
export function setEmbedFonts(root: SList, on: boolean): void {
  const n = root.child('embedded_fonts');
  if (n) n.items.splice(1, n.items.length - 1, sym(on ? 'yes' : 'no'));
  else {
    const files = root.child('embedded_files');
    root.items.splice(files ? root.items.indexOf(files) : root.items.length, 0, list('embedded_fonts', sym(on ? 'yes' : 'no')));
  }
}

/** 刪除一個內嵌檔案；沒有檔案了就移除 `embedded_files`。 */
export function removeEmbedded(root: SList, name: string): boolean {
  const files = root.child('embedded_files');
  const f = files?.children('file').find((n) => n.text('name') === name);
  if (!files || !f) return false;
  files.remove(f);
  if (files.children('file').length === 0) root.remove(files);
  return true;
}
