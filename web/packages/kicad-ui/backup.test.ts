import { describe, expect, it } from 'vitest';
import { backupDirFor, backupFileName, selectPrunedBackups } from './backup';

describe('backup', () => {
  it('formats backup dir/file names and prunes oldest exceeding limits', () => {
    expect(backupDirFor('amp')).toBe('amp-backups');
    const name = backupFileName('amp', new Date(2026, 11, 5, 15, 4, 9));
    expect(name).toBe('amp-2026-12-05_15-04-09.zip');
    const drop = selectPrunedBackups(
      [
        { name: 'amp-2026-12-01_10-00-00.zip', size: 500 },
        { name: 'amp-2026-12-02_10-00-00.zip', size: 600 },
        { name: 'amp-2026-12-03_10-00-00.zip', size: 400 },
      ],
      2,
      900,
    );
    expect(drop).toEqual(['amp-2026-12-01_10-00-00.zip', 'amp-2026-12-02_10-00-00.zip']);
  });
});
