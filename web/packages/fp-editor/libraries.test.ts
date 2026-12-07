import { describe, expect, it } from 'vitest';
import { FpLibraries, scanMeta, GLOBAL_TABLE_PATH, USER_TABLE_PATH } from './libraries';
import type { FpLibFs } from './library';

function memFs(files: Record<string, string>): FpLibFs & { files: Map<string, string>; dirs: Set<string> } {
  const m = new Map(Object.entries(files));
  const dirs = new Set<string>();
  return {
    files: m,
    dirs,
    list: async (dir) => {
      const prefix = dir.replace(/\/+$/, '') + '/';
      const names = new Map<string, boolean>();
      for (const k of m.keys()) if (k.startsWith(prefix)) names.set(k.slice(prefix.length).split('/')[0]!, k.slice(prefix.length).includes('/'));
      for (const d of dirs) if (d.startsWith(prefix)) names.set(d.slice(prefix.length).split('/')[0]!, true);
      return [...names].map(([name, is_dir]) => ({ name, is_dir }));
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
    mkdir: async (p) => void dirs.add(p),
    delete: async (p) => {
      if (!m.delete(p)) throw new Error(`no such file: ${p}`);
    },
  };
}

const MOD = (name: string, descr = '', tags = ''): string => `(footprint "${name}"\n\t(version 20260206)\n\t(generator "pcbnew")\n\t(layer "F.Cu")\n${descr ? `\t(descr "${descr}")\n` : ''}${tags ? `\t(tags "${tags}")\n` : ''})\n`;
const TABLE = (...libs: [string, string, string?][]): string => `(fp_lib_table\n\t(version 7)\n${libs.map(([n, u, d]) => `\t(lib (name "${n}")(type "KiCad")(uri "${u}")(options "")(descr "${d ?? ''}"))\n`).join('')})\n`;

function setup() {
  return memFs({
    [GLOBAL_TABLE_PATH]: TABLE(['Resistor_SMD', '${KICAD10_FOOTPRINT_DIR}/Resistor_SMD.pretty', 'Resistor SMD'], ['Capacitor_SMD', '${KICAD10_FOOTPRINT_DIR}/Capacitor_SMD.pretty']),
    'kicad:/.webos/footprints-index.json': JSON.stringify({ format: 1, libraries: [{ name: 'Resistor_SMD', footprints: [{ n: 'R_0805', d: 'Resistor SMD 0805', k: 'resistor' }, { n: 'R_0603', d: 'Resistor SMD 0603', k: 'resistor' }] }] }),
    'kicad:/footprints/Resistor_SMD.pretty/R_0603.kicad_mod': MOD('R_0603'),
    'user:/proj/fp-lib-table': TABLE(['demo', '${KIPRJMOD}/demo.pretty', 'Demo']),
    'user:/proj/demo.pretty/B.kicad_mod': MOD('B', 'Second part', 'two'),
    'user:/proj/demo.pretty/a.kicad_mod': MOD('a', 'First part'),
    'user:/proj/demo.pretty/notes.txt': 'not a footprint',
  });
}

describe('footprint library set', () => {
  it('merges the global template and the project table, sorted like the tree', async () => {
    const libs = new FpLibraries(setup(), { projectDir: 'user:/proj' });
    await libs.load();
    expect(libs.libraries().map((l) => `${l.name}:${l.scope}:${l.writable ? 'rw' : 'ro'}`)).toEqual(['Capacitor_SMD:global:ro', 'demo:project:rw', 'Resistor_SMD:global:ro']);
    expect(libs.info('demo')!.path).toBe('user:/proj/demo.pretty');
    expect(libs.info('Resistor_SMD')!.path).toBe('kicad:/footprints/Resistor_SMD.pretty');
  });

  it('lists project footprints from the folder (descr and tags scanned) and official ones from the index', async () => {
    const libs = new FpLibraries(setup(), { projectDir: 'user:/proj' });
    await libs.load();
    expect(await libs.items('demo')).toEqual([
      { name: 'a', desc: 'First part', tags: '' },
      { name: 'B', desc: 'Second part', tags: 'two' },
    ]);
    // 官方庫用索引（資料夾裡只有一個檔案，索引有兩個）
    expect((await libs.items('Resistor_SMD')).map((i) => i.name)).toEqual(['R_0603', 'R_0805']);
    expect((await libs.items('Resistor_SMD'))[1]!.desc).toBe('Resistor SMD 0805');
  });

  it('works without a project and without the index', async () => {
    const fs = setup();
    fs.files.delete('kicad:/.webos/footprints-index.json');
    const libs = new FpLibraries(fs);
    await libs.load();
    expect(libs.libraries().map((l) => l.name)).toEqual(['Capacitor_SMD', 'Resistor_SMD']);
    expect((await libs.items('Resistor_SMD')).map((i) => i.name)).toEqual(['R_0603']);
    expect(libs.projectTablePath).toBeUndefined();
    await expect(libs.createLibrary('user:/x.pretty', 'project')).rejects.toThrow('no project');
  });

  it('New Library makes the folder and registers it with a ${KIPRJMOD} path (project) or a plain path (global)', async () => {
    const fs = setup();
    const libs = new FpLibraries(fs, { projectDir: 'user:/proj' });
    await libs.load();
    expect(await libs.createLibrary('user:/proj/MyLib.pretty', 'project')).toBe('MyLib');
    expect(fs.dirs.has('user:/proj/MyLib.pretty')).toBe(true);
    expect(fs.files.get('user:/proj/fp-lib-table')).toContain('(uri "${KIPRJMOD}/MyLib.pretty")');
    expect(libs.info('MyLib')).toMatchObject({ scope: 'project', writable: true, path: 'user:/proj/MyLib.pretty' });
    expect(await libs.createLibrary('user:/elsewhere/Glob.pretty', 'global')).toBe('Glob');
    expect(fs.files.get(USER_TABLE_PATH)).toContain('(name "Glob")');
    expect(libs.info('Glob')).toMatchObject({ scope: 'global', writable: true });
    await expect(libs.createLibrary('user:/proj/demo.pretty', 'project')).rejects.toThrow('already exists');
  });

  it('Manage Footprint Libraries: only what differs from the read-only template goes to the user table', async () => {
    const fs = setup();
    const libs = new FpLibraries(fs, { projectDir: 'user:/proj' });
    await libs.load();
    const global = libs.tableEntries('global');
    expect(global.map((e) => e.name)).toEqual(['Resistor_SMD', 'Capacitor_SMD']);
    // 停用 Capacitor_SMD、刪掉 Resistor_SMD、加一個新的
    const next = [{ ...global[1]!, disabled: true }, { ...global[0]!, name: 'Mine', uri: 'user:/mine.pretty' }];
    await libs.saveTables(next, libs.tableEntries('project'));
    const user = fs.files.get(USER_TABLE_PATH)!;
    expect(user).toContain('(name "Capacitor_SMD")');
    expect(user).toContain('(name "Mine")');
    expect(libs.libraries().map((l) => l.name)).toEqual(['demo', 'Mine']);
    // 範本檔沒有被寫
    expect(fs.files.get(GLOBAL_TABLE_PATH)).not.toContain('Mine');
  });
});

describe('scanMeta', () => {
  it('reads the top-level descr and tags, unescaping quotes', () => {
    expect(scanMeta('(footprint "X"\n\t(descr "A \\"quoted\\" thing")\n\t(tags "a b")\n\t(fp_text user "descr \\"no\\"" (at 0 0))\n)')).toEqual({ desc: 'A "quoted" thing', tags: 'a b' });
    expect(scanMeta('(footprint "X")')).toEqual({ desc: '', tags: '' });
  });
});
