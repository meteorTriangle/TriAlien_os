import { describe, expect, it } from 'vitest';
import { LibTable } from '@webos/eda-core';
import { mergeSymLibTables } from './libtables';

const table = (rows: string): LibTable => LibTable.parse(`(sym_lib_table\n  (version 7)\n${rows})\n`);

describe('mergeSymLibTables', () => {
  const global = table(`  (lib (name "Device")(type "KiCad")(uri "\${KICAD10_SYMBOL_DIR}/Device.kicad_sym")(options "")(descr "Generic symbols"))
  (lib (name "power")(type "KiCad")(uri "\${KICAD10_SYMBOL_DIR}/power.kicad_sym")(options "")(descr "Power symbols"))
  (lib (name "Old")(type "Legacy")(uri "\${KICAD10_SYMBOL_DIR}/Old.lib")(options "")(descr ""))
  (lib (name "Off")(type "KiCad")(uri "\${KICAD10_SYMBOL_DIR}/Off.kicad_sym")(options "")(descr "")(disabled))
  (lib (name "Local")(type "KiCad")(uri "/home/me/Local.kicad_sym")(options "")(descr ""))
  (lib (name "Third")(type "KiCad")(uri "\${KICAD_3RD_PARTY}/x.kicad_sym")(options "")(descr ""))
`).entries();

  it('lists the global libraries that resolve to .kicad_sym files', () => {
    const libs = mergeSymLibTables([], global, null);
    expect(libs.map((l) => [l.name, l.path, l.source])).toEqual([
      ['Device', 'kicad:/symbols/Device.kicad_sym', 'global'],
      ['power', 'kicad:/symbols/power.kicad_sym', 'global'],
    ]);
    expect(libs[0]!.descr).toBe('Generic symbols');
  });

  it('lets project entries shadow global ones and resolves ${KIPRJMOD}', () => {
    const project = table(`  (lib (name "mylib")(type "KiCad")(uri "\${KIPRJMOD}/libs/mylib.kicad_sym")(options "")(descr "Mine"))
  (lib (name "Device")(type "KiCad")(uri "\${KIPRJMOD}/Device.kicad_sym")(options "")(descr "Project copy"))
`).entries();
    const libs = mergeSymLibTables(project, global, 'user:/proj');
    expect(libs.map((l) => [l.name, l.path, l.source])).toEqual([
      ['mylib', 'user:/proj/libs/mylib.kicad_sym', 'project'],
      ['Device', 'user:/proj/Device.kicad_sym', 'project'],
      ['power', 'kicad:/symbols/power.kicad_sym', 'global'],
    ]);
  });

  it('falls back to the global entry when the project entry is disabled', () => {
    const project = table(`  (lib (name "power")(type "KiCad")(uri "\${KIPRJMOD}/power.kicad_sym")(options "")(descr "")(disabled))
`).entries();
    expect(mergeSymLibTables(project, global, 'user:/proj').find((l) => l.name === 'power')?.source).toBe('global');
  });
});
