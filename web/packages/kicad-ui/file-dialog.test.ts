import { describe, expect, it } from 'vitest';
import { formatModified, formatSize, globMatch, resolveVfs, sortEntries, splitVfs, stemLength, typeOf, withExtension } from './file-dialog';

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
