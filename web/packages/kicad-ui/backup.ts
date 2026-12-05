// KiCad 自動備份規則（<專案>-backups/）：命名與保留數量／總大小修剪。

export function backupDirFor(projectName: string): string {
  return `${projectName}-backups`;
}

export function formatBackupTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

export function backupFileName(projectName: string, now = new Date()): string {
  return `${projectName}-${formatBackupTimestamp(now)}.zip`;
}

export interface BackupEntry {
  name: string;
  size: number;
}

/** 依檔名時間由舊到新排序，選出超過 maxCount 或 maxTotalBytes 需要刪除的備份檔名。 */
export function selectPrunedBackups(entries: readonly BackupEntry[], maxCount: number, maxTotalBytes: number): string[] {
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  const drop: string[] = [];
  let count = sorted.length;
  let total = sorted.reduce((s, e) => s + e.size, 0);
  for (const e of sorted) {
    if (count <= maxCount && total <= maxTotalBytes) break;
    drop.push(e.name);
    count--;
    total -= e.size;
  }
  return drop;
}
