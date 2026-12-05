import { describe, expect, it } from 'vitest';
import { serializeInline } from '@webos/eda-core';
import { SymbolEditor } from '@webos/sym-editor';
import { fieldRows, writeFields } from '../shared/kicad-dialogs';

const SYMBOL_FIELDS = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'];

describe('Library Symbol Properties fields grid', () => {
  it('lists user fields but not ki_ internals, and writes back as one undo step', () => {
    const ed = SymbolEditor.create();
    ed.addSymbol({ name: 'D', reference: 'U', value: 'D' });
    ed.setKeywords('D', 'diode');
    ed.setFootprintFilters('D', ['D_*']);
    const node = ed.node('D');
    const before = fieldRows(node, SYMBOL_FIELDS);
    expect(before.map((r) => r.name)).not.toContain('ki_keywords');
    expect(before.map((r) => r.name)).not.toContain('ki_fp_filters');
    expect(before.find((r) => r.name === 'Reference')?.mandatory).toBe(true);
    const snap = serializeInline(node);
    const after = [...before.map((r) => (r.name === 'Value' ? { ...r, value: '1N4148' } : r)), { ...before[0]!, name: 'MPN', value: 'X1', mandatory: false, key: undefined, show: false }];
    ed.editSymbol('D', 'edit fields', (n) => writeFields(n, before, after));
    expect(ed.field('D', 'Value')?.value).toBe('1N4148');
    expect(ed.field('D', 'MPN')).toMatchObject({ value: 'X1', hidden: true });
    // 內部欄位保留在原位
    expect(ed.field('D', 'ki_keywords')?.value).toBe('diode');
    ed.undo();
    expect(serializeInline(ed.node('D'))).toBe(snap);
  });
});
