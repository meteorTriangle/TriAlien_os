import { MemoryStorage, Settings } from '@webos/settings';
import { describe, expect, it } from 'vitest';
import { AutoSaver, DEFAULT_SAVE_SETTINGS, FileWatcher, backupProject, backupTime, normalizeSaveSettings, saveSettingsStore, type BackupFs, type FileStamp } from './autosave';
import { extractZip } from './zip';

function memFs(init: Record<string, string>): BackupFs & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>(Object.entries(init).map(([k, v]) => [k, new TextEncoder().encode(v)]));
  return {
    files,
    list: async (dir) => {
      const out = new Map<string, { name: string; path: string; size: number; is_dir: boolean }>();
      for (const [p, d] of files) {
        if (!p.startsWith(dir + '/')) continue;
        const rest = p.slice(dir.length + 1);
        const name = rest.split('/')[0]!;
        out.set(name, { name, path: `${dir}/${name}`, size: d.length, is_dir: rest.includes('/') });
      }
      return [...out.values()];
    },
    read: async (p) => files.get(p)!,
    write: async (p, d) => void files.set(p, d),
    mkdir: async () => undefined,
    remove: async (p) => void files.delete(p),
  };
}

const project = { 'u:/p/amp.kicad_pro': '{}', 'u:/p/amp.kicad_sch': '(kicad_sch)', 'u:/p/sub/a.kicad_sch': '(kicad_sch)', 'u:/p/sym-lib-table': '(sym_lib_table)', 'u:/p/notes.txt': 'x' };

describe('project backups', () => {
  it('zips the project files into <name>-backups', async () => {
    const fs = memFs(project);
    const path = await backupProject(fs, 'u:/p', 'amp', DEFAULT_SAVE_SETTINGS, new Date(2026, 11, 5, 10, 0, 0));
    expect(path).toBe('u:/p/amp-backups/amp-2026-12-05_10-00-00.zip');
    expect((await extractZip(fs.files.get(path!)!)).map((e) => e.name).sort()).toEqual(['amp.kicad_pro', 'amp.kicad_sch', 'sub/a.kicad_sch', 'sym-lib-table']);
  });

  it('respects the minimum interval and prunes old backups', async () => {
    const fs = memFs(project);
    const s = { ...DEFAULT_SAVE_SETTINGS, backupMaxCount: 2 };
    const at = (min: number) => backupProject(fs, 'u:/p', 'amp', s, new Date(2026, 11, 5, 10, min, 0));
    expect(await at(0)).toBeDefined();
    expect(await at(1)).toBeUndefined();
    await at(10);
    await at(20);
    const names = (await fs.list('u:/p/amp-backups')).map((f) => f.name).sort();
    expect(names).toEqual(['amp-2026-12-05_10-10-00.zip', 'amp-2026-12-05_10-20-00.zip']);
  });

  it('does nothing when disabled; ignores unrelated zips', async () => {
    const fs = memFs(project);
    expect(await backupProject(fs, 'u:/p', 'amp', { ...DEFAULT_SAVE_SETTINGS, backup: false })).toBeUndefined();
    expect(backupTime('amp', 'amp-old.zip')).toBeUndefined();
    expect(backupTime('amp', 'other-2026-12-05_10-00-00.zip')).toBeUndefined();
  });
});

describe('FileWatcher', () => {
  it('reports files changed by someone else, not our own writes or unreadable files', async () => {
    const disk = new Map<string, FileStamp>([['a', { mod_time: '1', size: 1 }]]);
    const w = new FileWatcher(async (p) => disk.get(p));
    await w.track('a');
    expect(await w.changed()).toEqual([]);
    disk.set('a', { mod_time: '2', size: 1 });
    expect(await w.changed()).toEqual(['a']);
    await w.track('a');
    expect(await w.changed()).toEqual([]);
    disk.delete('a');
    expect(await w.changed()).toEqual([]);
  });
});

describe('saveSettingsStore', () => {
  it('can be opened more than once on the same settings', () => {
    const settings = new Settings({ storage: new MemoryStorage(), storageKey: 'k' });
    saveSettingsStore(settings).set({ ...DEFAULT_SAVE_SETTINGS, autoSaveSec: 7 });
    expect(saveSettingsStore(settings).get().autoSaveSec).toBe(7);
  });
});

describe('AutoSaver', () => {
  it('saves once the document stayed dirty for the interval and saving is allowed', async () => {
    let dirty = false;
    let allowed = false;
    let saves = 0;
    const a = new AutoSaver({ settings: () => ({ ...DEFAULT_SAVE_SETTINGS, autoSaveSec: 10 }), isDirty: () => dirty, canSave: () => allowed, save: async () => void saves++ });
    await a.tick(0);
    dirty = true;
    await a.tick(1000);
    expect(await a.tick(5000)).toBe(false);
    expect(await a.tick(11000)).toBe(false);
    allowed = true;
    expect(await a.tick(12000)).toBe(true);
    expect(saves).toBe(1);
  });

  it('clamps settings and allows turning auto save off', () => {
    expect(normalizeSaveSettings({ autoSaveSec: -5, backupMaxCount: 1e9, backup: 'yes' })).toMatchObject({ autoSaveSec: 0, backupMaxCount: 1000, backup: true });
  });
});
