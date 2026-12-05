// 視窗標題：預期值是 KiCad 10.0.8 實際執行時的標題（kicad10/titles.tsv，由 scripts/kicad10-ui/titles.sh 記錄；D12A-33）。
// 沒有記錄到的狀態（[Unsaved]、[Read Only Library]、沒有專案）依 KiCad 原始碼的格式。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { onReadOnlyVolume, projectManagerTitle, schematicTitle, sheetPathHumanReadable, symbolEditorTitle } from './index';

/** kicad10/titles.tsv：狀態 → KiCad 10.0.8 的實際標題。 */
const K = Object.fromEntries(
  readFileSync(new URL('./kicad10/titles.tsv', import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t') as [string, string]),
);
const root = 'home:/demos/complex_hierarchy/complex_hierarchy.kicad_sch';
const sub = 'home:/demos/complex_hierarchy/ampli_ht.kicad_sch';

describe('KiCad 10 window titles', () => {
  it('covers every recorded state', () => {
    expect(Object.keys(K).sort()).toEqual(['project', 'project-read-only', 'schematic-read-only', 'schematic-root', 'schematic-root-modified', 'schematic-sheet', 'schematic-sheet-modified', 'symbol', 'symbol-modified', 'symbol-none']);
  });

  it('project manager', () => {
    expect(projectManagerTitle({ project: 'home:/demos/complex_hierarchy/complex_hierarchy.kicad_pro' })).toBe(K.project);
    expect(projectManagerTitle({ project: 'complex_hierarchy.kicad_pro', readOnly: true })).toBe(K['project-read-only']);
    expect(projectManagerTitle({})).toBe('[no project loaded] — KiCad 10.0');
  });

  it('schematic editor', () => {
    expect(schematicTitle({ file: root, rootFile: root, namePath: '/', modified: false })).toBe(K['schematic-root']);
    expect(schematicTitle({ file: root, rootFile: root, namePath: '/', modified: true })).toBe(K['schematic-root-modified']);
    expect(schematicTitle({ file: sub, rootFile: root, namePath: '/ampli_ht_vertical/', modified: false })).toBe(K['schematic-sheet']);
    expect(schematicTitle({ file: sub, rootFile: root, namePath: '/ampli_ht_vertical/', modified: true })).toBe(K['schematic-sheet-modified']);
    expect(schematicTitle({ file: root, rootFile: root, namePath: '/', modified: false, readOnly: true })).toBe(K['schematic-read-only']);
    expect(schematicTitle({ file: 'new_sheet.kicad_sch', rootFile: root, namePath: '/a/', modified: true, unsaved: true })).toBe('*new_sheet [complex_hierarchy/a] [Unsaved] — Schematic Editor');
    expect(sheetPathHumanReadable(root, '/a/b/')).toBe('complex_hierarchy/a/b');
  });

  it('symbol editor', () => {
    expect(symbolEditorTitle({})).toBe(K['symbol-none']);
    expect(symbolEditorTitle({ lib: 'complex_hierarchy', symbol: '7805' })).toBe(K.symbol);
    expect(symbolEditorTitle({ lib: 'complex_hierarchy', symbol: '7805', modified: true })).toBe(K['symbol-modified']);
    expect(symbolEditorTitle({ lib: 'Device', symbol: 'R', readOnlyLib: true })).toBe('Device:R [Read Only Library] — Symbol Editor');
  });

  it('read-only volumes', () => {
    const w = new Set(['home', 'shared']);
    expect(onReadOnlyVolume('kicad:/symbols/Device.kicad_sym', w)).toBe(true);
    expect(onReadOnlyVolume('home:/a.kicad_sch', w)).toBe(false);
  });
});
