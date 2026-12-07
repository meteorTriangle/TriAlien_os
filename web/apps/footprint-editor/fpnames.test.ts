import { describe, expect, it } from 'vitest';
import { cleanName, titleOf } from './fpnames';

describe('window titles (KiCad 10.0.8)', () => {
  it('no footprint, unsaved, library, read-only, modified', () => {
    expect(titleOf({ loaded: false, dirty: false, name: '' })).toBe('[no footprint loaded] — Footprint Editor');
    expect(titleOf({ loaded: true, dirty: true, name: 'Untitled' })).toBe('*Untitled [Unsaved] — Footprint Editor');
    expect(titleOf({ loaded: true, dirty: true, name: 'R_1206_3216Metric' })).toBe('*R_1206_3216Metric [Unsaved] — Footprint Editor');
    expect(titleOf({ loaded: true, dirty: false, name: 'NEWFP', lib: 'demo' })).toBe('demo:NEWFP — Footprint Editor');
    expect(titleOf({ loaded: true, dirty: true, name: 'C', lib: 'demo' })).toBe('*demo:C — Footprint Editor');
    expect(titleOf({ loaded: true, dirty: false, name: 'R_01005', lib: 'Resistor_SMD', readOnly: true })).toBe('Resistor_SMD:R_01005 [Read Only] — Footprint Editor');
  });
});

describe('footprint names', () => {
  it('rejects / \\ : " < > while typing but keeps * ? | and spaces (KiCad recording)', () => {
    expect(cleanName('a/b:c*d?')).toBe('abc*d?');
    expect(cleanName('p\\q"r<s>t|u v')).toBe('pqrst|u v');
  });
});
