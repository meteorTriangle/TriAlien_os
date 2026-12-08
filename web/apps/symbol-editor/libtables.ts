// 符號編輯器開啟時列出的庫（D14-16）：全域庫表與專案庫表合併。不依賴 DOM，可單元測試。
import { libUriToPath, type LibEntry } from '@webos/eda-core';

export interface TableLib {
  name: string;
  descr: string;
  /** 庫檔的 VFS 路徑。 */
  path: string;
  source: 'global' | 'project';
}

/**
 * 專案庫表的同名項目優先（KiCad 的專案庫表蓋過全域庫表），停用的項目不列，路徑解不出來（未知的變數、本機絕對路徑）
 * 或不是 `.kicad_sym` 的項目（舊格式、資料庫庫）也不列。`${KIPRJMOD}` 是專案資料夾；沒有專案時是 `user:/`。
 */
export function mergeSymLibTables(project: readonly LibEntry[], global: readonly LibEntry[], projectDir: string | null): TableLib[] {
  const out = new Map<string, TableLib>();
  for (const [entries, source] of [
    [project, 'project'],
    [global, 'global'],
  ] as const) {
    for (const e of entries) {
      if (e.disabled || out.has(e.name)) continue;
      const path = libUriToPath(e.uri, projectDir ?? 'user:/');
      if (path?.endsWith('.kicad_sym')) out.set(e.name, { name: e.name, descr: e.descr, path, source });
    }
  }
  return [...out.values()];
}
