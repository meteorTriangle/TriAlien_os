import { describe, expect, it } from 'vitest';
import { parse as parseSexpr } from '@webos/eda-core';
import { PLACED_LABEL, RECENT_LABEL, bestMatch, buildTree, countUnits, detailFields, flatten, matchScore, parseHistory, pushHistory, symbolInfo, unitLabel, unitLetter, type ChooserLib, type ChooserSymbol } from './chooser-model';

const sym = (lib: string, name: string, o: Partial<ChooserSymbol> = {}): ChooserSymbol => ({ lib, name, desc: '', keywords: '', units: 1, power: false, ...o });
const LIBS: ChooserLib[] = [
  { name: 'Device', desc: 'Generic symbols', symbols: [sym('Device', 'R_Small', { desc: 'Resistor, small symbol', keywords: 'R resistor' }), sym('Device', 'R', { desc: 'Resistor', keywords: 'R res resistor' }), sym('Device', 'C', { desc: 'Unpolarized capacitor', keywords: 'cap capacitor' })] },
  { name: '74xx', desc: '74xx symbols', symbols: [sym('74xx', '74LS00', { desc: 'quad 2-input NAND', units: 5 })] },
  { name: '4xxx', desc: '4xxx series symbols', symbols: [sym('4xxx', '4011', { desc: 'Quad Nand 2 inputs', units: 5, extends: '4001' })] },
];

describe('chooser model', () => {
  it('unit letters follow KiCad (A…Z, AA…)', () => {
    expect([1, 2, 26, 27, 28].map(unitLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AB']);
    expect(unitLabel(3)).toBe('Unit C');
  });

  it('match score: exact name > prefix > name contains > keywords > other; every term must match', () => {
    const r = LIBS[0]!.symbols[1]!;
    const rs = LIBS[0]!.symbols[0]!;
    expect(matchScore(r, ['r'])).toBe(100);
    expect(matchScore(rs, ['r'])).toBe(80);
    expect(matchScore(r, ['resistor'])).toBe(40);
    expect(matchScore(rs, ['small', 'resistor'])).toBe(20);
    expect(matchScore(r, ['capacitor'])).toBe(0);
    expect(matchScore(r, ['device:r'])).toBe(100);
  });

  it('empty search: Recently Used and Already Placed first (even when empty), libraries in KiCad order', () => {
    const roots = buildTree(LIBS, [], [], '', 'best');
    expect(roots.map((r) => r.label)).toEqual([RECENT_LABEL, PLACED_LABEL, '4xxx', '74xx', 'Device']);
    expect(roots[0]!.children).toHaveLength(0);
    expect(roots[4]!.children.map((c) => c.label)).toEqual(['C', 'R', 'R_Small']);
  });

  it('search hides libraries and special nodes without matches; best match sorts by score', () => {
    const roots = buildTree(LIBS, [LIBS[0]!.symbols[2]!], [], 'resistor', 'best');
    expect(roots.map((r) => r.label)).toEqual(['Device']);
    expect(roots[0]!.children.map((c) => c.label)).toEqual(['R', 'R_Small']);
    expect(bestMatch(roots)?.label).toBe('R');
    const alpha = buildTree(LIBS, [], [], 'nand', 'alpha');
    expect(alpha.map((r) => r.label)).toEqual(['4xxx', '74xx']);
  });

  it('multi-unit symbols have Unit rows; derived symbols are italic', () => {
    const roots = buildTree(LIBS, [], [], '', 'best');
    const n = roots[2]!.children[0]!;
    expect(n.italic).toBe(true);
    expect(n.children.map((c) => [c.label, c.unit])).toEqual([['Unit A', 1], ['Unit B', 2], ['Unit C', 3], ['Unit D', 4], ['Unit E', 5]]);
    const rows = flatten(roots, new Set(['4xxx', n.key]));
    expect(rows.map((r) => `${r.depth}${r.node.label}`).slice(0, 6)).toEqual(['0' + RECENT_LABEL, '0' + PLACED_LABEL, '04xxx', '14011', '2Unit A', '2Unit B']);
  });

  it('history keeps the newest first, no duplicates, at most 10', () => {
    let h = parseHistory(null);
    for (let i = 0; i < 12; i++) h = pushHistory(h, { libId: `L:${i}` });
    h = pushHistory(h, { libId: 'L:5', unit: 2 });
    expect(h).toHaveLength(10);
    expect(h[0]).toEqual({ libId: 'L:5', unit: 2 });
    expect(h.filter((e) => e.libId === 'L:5')).toHaveLength(1);
    expect(parseHistory(JSON.stringify(h))).toEqual(h);
    expect(parseHistory('{bad')).toEqual([]);
  });

  it('symbol info and detail fields from a library symbol', () => {
    const node = parseSexpr(`(symbol "LM358" (extends "LM2904")
      (property "Reference" "U" (at 0 0 0)) (property "Value" "LM358" (at 0 0 0)) (property "Footprint" "" (at 0 0 0))
      (property "Datasheet" "http://www.ti.com/lit/ds/symlink/lm2904-n.pdf" (at 0 0 0)) (property "Description" "Dual opamp" (at 0 0 0))
      (property "ki_keywords" "dual opamp" (at 0 0 0)) (property "ki_fp_filters" "SOIC*" (at 0 0 0))
      (symbol "LM358_1_1") (symbol "LM358_2_1") (symbol "LM358_3_1"))`);
    expect(countUnits(node)).toBe(3);
    expect(symbolInfo('Amplifier_Operational', node)).toEqual({ lib: 'Amplifier_Operational', name: 'LM358', desc: 'Dual opamp', keywords: 'dual opamp', units: 3, power: false, extends: 'LM2904' });
    expect(detailFields(node, 2)).toEqual([
      { name: 'Reference', value: 'U?B' },
      { name: 'Footprint', value: '', link: false },
      { name: 'Datasheet', value: 'http://www.ti.com/lit/ds/symlink/lm2904-n.pdf', link: true },
      { name: 'Description', value: 'Dual opamp', link: false },
    ]);
  });
});
