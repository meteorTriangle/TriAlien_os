import { describe, expect, it } from 'vitest';
import { FootprintDoc } from '@webos/eda-core';
import { FpLibrary, footprintFile, libraryNameFromPretty, parseFootprintIndex, newFpLibTable, nameCompare, readFpLibTable, registerFpLibrary, type FpLibFs } from './library';

/** 記憶體檔案系統：路徑 → 內容（資料夾以 `/` 結尾的鍵記錄）。 */
function memFs(files: Record<string, string>): FpLibFs & { files: Map<string, string> } {
  const m = new Map(Object.entries(files));
  return {
    files: m,
    list: async (dir) => {
      const prefix = dir.replace(/\/+$/, '') + '/';
      return [...m.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map((k) => ({ name: k.slice(prefix.length), is_dir: false }));
    },
    readText: async (p) => {
      const v = m.get(p);
      if (v === undefined) throw new Error(`no such file: ${p}`);
      return v;
    },
    write: async (p, d, overwrite) => {
      if (!overwrite && m.has(p)) throw new Error(`exists: ${p}`);
      m.set(p, d);
    },
    mkdir: async () => undefined,
    delete: async (p) => {
      if (!m.delete(p)) throw new Error(`no such file: ${p}`);
    },
  };
}

describe('FpLibrary', () => {
  const fpText = (name: string): string => FootprintDoc.create({ name }).serialize();

  it('lists footprints sorted like KiCad (case-insensitive, numbers by value)', async () => {
    const fs = memFs({ 'p/a.pretty/R_10.kicad_mod': fpText('R_10'), 'p/a.pretty/R_2.kicad_mod': fpText('R_2'), 'p/a.pretty/c_1.kicad_mod': fpText('c_1'), 'p/a.pretty/notes.txt': 'x' });
    const lib = new FpLibrary('a', 'p/a.pretty', fs);
    expect(await lib.names()).toEqual(['c_1', 'R_2', 'R_10']);
    expect(await lib.has('R_2')).toBe(true);
    expect((await lib.read('R_2')).name).toBe('R_2');
  });

  it('writes under the footprint name and deletes; read-only libraries refuse', async () => {
    const fs = memFs({});
    const lib = new FpLibrary('a', 'p/a.pretty', fs);
    await lib.write(FootprintDoc.create({ name: 'X' }));
    expect([...fs.files.keys()]).toEqual(['p/a.pretty/X.kicad_mod']);
    await expect(lib.write(FootprintDoc.create({ name: 'X' }), false)).rejects.toThrow('exists');
    await lib.delete('X');
    expect(fs.files.size).toBe(0);
    const ro = new FpLibrary('kicad', 'kicad:/footprints/a.pretty', fs, false);
    await expect(ro.write(FootprintDoc.create({ name: 'Y' }))).rejects.toThrow('read-only');
    await expect(ro.delete('Y')).rejects.toThrow('read-only');
  });

  it('names a library after its folder', () => {
    expect(libraryNameFromPretty('user:/proj/My_Lib.pretty/')).toBe('My_Lib');
    expect(libraryNameFromPretty('x.pretty')).toBe('x');
  });
});

describe('fp-lib-table', () => {
  it('reads, registers (update on repeat) and refuses a symbol table', () => {
    const t = newFpLibTable();
    expect(registerFpLibrary(t, 'demo', '${KIPRJMOD}/demo.pretty', 'Demo')).toBe(true);
    expect(registerFpLibrary(t, 'demo', '${KIPRJMOD}/other.pretty')).toBe(false);
    const back = readFpLibTable(t.serialize());
    expect(back.find('demo')).toMatchObject({ uri: '${KIPRJMOD}/other.pretty', type: 'KiCad' });
    expect(() => readFpLibTable('(sym_lib_table (version 7))')).toThrow('fp-lib-table');
  });

  it('nameCompare orders names naturally', () => {
    expect(['R_10', 'r_2', 'R_1'].sort(nameCompare)).toEqual(['R_1', 'r_2', 'R_10']);
  });
});

describe('footprints-index.json', () => {
  it('parses format 1 and ignores anything else', () => {
    const text = JSON.stringify({ format: 1, version: '10.0.0', libraries: [{ name: 'R', footprints: [{ n: 'R_0402', d: 'Resistor', k: 'res' }, { n: 'R_0603' }, { x: 1 }] }, { name: 3 }] });
    expect(parseFootprintIndex(text)).toEqual([{ name: 'R', footprints: [{ name: 'R_0402', desc: 'Resistor', tags: 'res' }, { name: 'R_0603', desc: '', tags: '' }] }]);
    expect(parseFootprintIndex('{"format":2,"libraries":[]}')).toEqual([]);
    expect(parseFootprintIndex('not json')).toEqual([]);
  });
});

describe('file names', () => {
  it('replaces characters a file name cannot have with _ (KiCad recording: abc*d? → abc_d_.kicad_mod)', () => {
    expect(footprintFile('abc*d?')).toBe('abc_d_.kicad_mod');
    expect(footprintFile('R_0603_1608Metric')).toBe('R_0603_1608Metric.kicad_mod');
    expect(footprintFile('a"b<c>d|e\\f')).toBe('a_b_c_d_e_f.kicad_mod');
  });
});
