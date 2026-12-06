import { describe, expect, it } from 'vitest';
import { RECENT_KEY, RECENT_MAX, columnsFor, formatModified, formatSize, globMatch, loadRecent, matchesSearch, parseTrashName, pushRecent, recordRecent, resolveVfs, sortEntries, splitVfs, stemLength, typeOf, withExtension } from './file-dialog';

const SYM = { label: 'KiCad symbol library files (*.kicad_sym)', patterns: ['*.kicad_sym'] };
const SCH = { label: 'All KiCad schematic files (*.kicad_sch; *.sch)', patterns: ['*.kicad_sch', '*.sch'] };

describe('VFS file dialog helpers (GTK file chooser as recorded from KiCad 10.0.8)', () => {
  it('formats sizes like g_format_size', () => {
    // 錄製：213 bytes、5.4 kB、395.2 kB、1.4 MB
    expect(formatSize(213)).toBe('213 bytes');
    expect(formatSize(1)).toBe('1 byte');
    expect(formatSize(5400)).toBe('5.4 kB');
    expect(formatSize(395_210)).toBe('395.2 kB');
    expect(formatSize(1_400_000)).toBe('1.4 MB');
  });

  it('formats modification times like the file chooser', () => {
    const now = new Date(2026, 11, 5, 14, 0);
    expect(formatModified(new Date(2026, 11, 5, 13, 34).toISOString(), now)).toBe('13:34');
    expect(formatModified(new Date(2026, 11, 4, 9, 0).toISOString(), now)).toBe('Yesterday');
    expect(formatModified(new Date(2026, 11, 1, 9, 0).toISOString(), now)).toBe('Tue');
    expect(formatModified(new Date(2026, 9, 30, 9, 0).toISOString(), now)).toBe('30 Oct');
    expect(formatModified(new Date(2024, 9, 30, 9, 0).toISOString(), now)).toBe('30 Oct 2024');
  });

  it('matches filters and adds the extension when saving', () => {
    expect(globMatch('A.KICAD_SYM', '*.kicad_sym')).toBe(true);
    expect(globMatch('a.kicad_sym.bak', '*.kicad_sym')).toBe(false);
    expect(withExtension('MyLib', SYM)).toBe('MyLib.kicad_sym');
    expect(withExtension('MyLib.kicad_sym', SYM)).toBe('MyLib.kicad_sym');
    expect(withExtension('old.sch', SCH)).toBe('old.sch');
    expect(withExtension('x', { label: 'All files', patterns: ['*'] })).toBe('x');
    // Name 欄預選主檔名：New_Library.kicad_sym → New_Library
    expect(stemLength('New_Library.kicad_sym')).toBe(11);
    expect(stemLength('sym-lib-table')).toBe(13);
  });

  it('resolves typed locations against the current folder', () => {
    expect(splitVfs('user:/a/b')).toEqual({ volume: 'user', parts: ['a', 'b'] });
    expect(resolveVfs('user:/a/b', 'c.kicad_sch')).toBe('user:/a/b/c.kicad_sch');
    expect(resolveVfs('user:/a/b', '../c')).toBe('user:/a/c');
    expect(resolveVfs('user:/a/b', '/x/y')).toBe('user:/x/y');
    expect(resolveVfs('user:/a', 'shared:/lib/./z.kicad_sym')).toBe('shared:/lib/z.kicad_sym');
    expect(resolveVfs('user:/a', '..')).toBe('user:/');
  });

  it('lists folders first and names case-insensitively', () => {
    const e = (name: string, is_dir = false) => ({ name, path: `user:/${name}`, size: 0, mod_time: '', is_dir });
    expect(sortEntries([e('sp.kicad_sch'), e('libs', true), e('A.kicad_sym'), e('Zed', true)]).map((x) => x.name)).toEqual(['libs', 'Zed', 'A.kicad_sym', 'sp.kicad_sch']);
    expect(typeOf(e('sp.kicad_sch'))).toBe('Text');
    expect(typeOf(e('sym-lib-table'))).toBe('Text');
    expect(typeOf(e('libs', true))).toBe('');
  });
});

describe('file dialog: Recent, Trash and search (scripts/kicad10-ui/dialogs/rec-filegtk.sh)', () => {
  it('uses the GTK columns of each view: Recent has Location and Accessed, search has Location and Modified', () => {
    expect(columnsFor('folder').map((c) => c.title)).toEqual(['Name', 'Size', 'Type', 'Modified']);
    expect(columnsFor('recent').map((c) => c.title)).toEqual(['Name', 'Location', 'Size', 'Type', 'Accessed']);
    expect(columnsFor('search').map((c) => c.title)).toEqual(['Name', 'Location', 'Size', 'Type', 'Modified']);
    expect(columnsFor('trash').map((c) => c.title)).toEqual(['Name', 'Size', 'Type', 'Deleted']);
  });

  it('keeps the most recent file first, without duplicates, up to the limit', () => {
    let l = pushRecent([], 'user:/a.kicad_sch', 1);
    l = pushRecent(l, 'user:/b.kicad_sch', 2);
    l = pushRecent(l, 'user:/a.kicad_sch', 3);
    expect(l).toEqual([{ path: 'user:/a.kicad_sch', at: 3 }, { path: 'user:/b.kicad_sch', at: 2 }]);
    for (let i = 0; i < RECENT_MAX + 10; i++) l = pushRecent(l, `user:/f${i}`, 10 + i);
    expect(l).toHaveLength(RECENT_MAX);
    expect(l[0]!.path).toBe(`user:/f${RECENT_MAX + 9}`);
  });

  it('stores the list in localStorage and ignores damaged data', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    recordRecent('user:/x/a.kicad_sym', 5, store);
    recordRecent('user:/x/b.kicad_sym', 6, store);
    expect(loadRecent(store).map((r) => r.path)).toEqual(['user:/x/b.kicad_sym', 'user:/x/a.kicad_sym']);
    mem.set(RECENT_KEY, '{oops');
    expect(loadRecent(store)).toEqual([]);
    mem.set(RECENT_KEY, JSON.stringify([{ path: 1 }, { path: 'user:/ok', at: 1 }, 'x']));
    expect(loadRecent(store)).toEqual([{ path: 'user:/ok', at: 1 }]);
  });

  it('decodes trash names (<name>.<YYYYMMDDTHHMMSS>-<hex>) and leaves other names alone', () => {
    const t = parseTrashName('old notes.txt.20261204T090000-0a1b2c3d');
    expect(t?.name).toBe('old notes.txt');
    expect(t?.deletedAt.toISOString()).toBe('2026-12-04T09:00:00.000Z');
    expect(parseTrashName('plain.txt')).toBeNull();
  });

  it('searches names case-insensitively and skips hidden files', () => {
    expect(matchesSearch('sp.kicad_sch', 'SP')).toBe(true);
    expect(matchesSearch('~sp.kicad_pro.lck', 'sp')).toBe(true); // 錄製：搜尋結果包含 ~sp.kicad_pro.lck
    expect(matchesSearch('.sp-hidden', 'sp')).toBe(false);
    expect(matchesSearch('demo.kicad_sym', 'sp')).toBe(false);
  });
});
