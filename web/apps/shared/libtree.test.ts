import { describe, expect, it } from 'vitest';
import { buildFpTree, expandedForSearch, flatten, type FpTreeLib } from './libtree';

const libs: FpTreeLib[] = [
  { name: 'demo', desc: 'Demo', items: [{ name: 'C_0603_1608Metric', desc: 'Capacitor SMD 0603', tags: 'capacitor' }, { name: 'R_0603_1608Metric', desc: 'Resistor SMD 0603', tags: 'resistor' }, { name: 'R_0805_2012Metric', desc: 'Resistor SMD 0805', tags: 'resistor' }] },
  { name: 'Diode_THT', desc: '', items: [{ name: 'Diode_Bridge_GeneSiC_KBPC_T', desc: 'Diode bridge https://www.diodemodule.com/x', tags: '' }, { name: 'D_DO-35', desc: 'Diode', tags: 'diode' }] },
  { name: 'Empty', desc: '', items: [] },
];

describe('library tree model', () => {
  it('lists every library alphabetically, empty ones included, when not searching', () => {
    const t = buildFpTree(libs, new Set(), '', 'best');
    expect(t.map((n) => n.label)).toEqual(['demo', 'Diode_THT', 'Empty']);
    expect(t[0]!.children.map((n) => n.label)).toEqual(['C_0603_1608Metric', 'R_0603_1608Metric', 'R_0805_2012Metric']);
  });

  it('"demo" matches by library name and by description text (KiCad recording)', () => {
    const t = buildFpTree(libs, new Set(), 'demo', 'best');
    expect(t.map((n) => n.label)).toEqual(['demo', 'Diode_THT']);
    expect(t[0]!.children).toHaveLength(3);
    expect(t[1]!.children.map((n) => n.label)).toEqual(['Diode_Bridge_GeneSiC_KBPC_T']);
    expect([...expandedForSearch(t)]).toEqual(['demo', 'Diode_THT']);
  });

  it('every term has to match; best match sorts footprints by score', () => {
    const t = buildFpTree(libs, new Set(), 'resistor 0805', 'best');
    expect(t).toHaveLength(1);
    expect(t[0]!.children.map((n) => n.label)).toEqual(['R_0805_2012Metric']);
    const u = buildFpTree(libs, new Set(), 'r_0', 'best');
    expect(u[0]!.children.map((n) => n.label)).toEqual(['R_0603_1608Metric', 'R_0805_2012Metric']);
  });

  it('alphabetical sort ignores the score', () => {
    const best = buildFpTree(libs, new Set(), 'diode', 'best');
    const alpha = buildFpTree(libs, new Set(), 'diode', 'alpha');
    expect(best[0]!.label).toBe('Diode_THT');
    expect(alpha[0]!.children.map((n) => n.label)).toEqual(['D_DO-35', 'Diode_Bridge_GeneSiC_KBPC_T']);
  });

  it('pinned libraries come first', () => {
    const t = buildFpTree(libs, new Set(['Empty']), '', 'best');
    expect(t.map((n) => n.label)).toEqual(['Empty', 'demo', 'Diode_THT']);
    expect(t[0]!.pinned).toBe(true);
  });

  it('flatten shows children only of expanded libraries', () => {
    const t = buildFpTree(libs, new Set(), '', 'best');
    expect(flatten(t, new Set()).map((r) => r.node.label)).toEqual(['demo', 'Diode_THT', 'Empty']);
    expect(flatten(t, new Set(['demo'])).map((r) => `${r.depth}:${r.node.label}`)).toEqual(['0:demo', '1:C_0603_1608Metric', '1:R_0603_1608Metric', '1:R_0805_2012Metric', '0:Diode_THT', '0:Empty']);
  });
});
