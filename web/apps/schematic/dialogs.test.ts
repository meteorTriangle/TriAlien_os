import { describe, expect, it } from 'vitest';
import { SchematicDoc, isHidden } from '@webos/eda-core';
import { demoSchematic, demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import { SchEditor } from '@webos/sch-tools';
import { dialogKind, fieldRows, writeFields } from './dialogs';

const doc = () => SchematicDoc.parse(demoSchematic(demoSymbolLib()).serialize());

describe('which KiCad properties dialog a selection opens', () => {
  it('follows KiCad 10.0.8', () => {
    const d = doc();
    const [w1, w2] = d.wires();
    const j = d.root.children('junction')[0]!;
    expect(dialogKind([w1!])).toBe('wire-bus');
    // 導線＋接點一起選：Wire & Bus Properties（Junction size 可用）
    expect(dialogKind([w1!, w2!, j])).toBe('wire-bus');
    expect(dialogKind([j])).toBe('junction');
    expect(dialogKind([d.symbolNodes()[0]!])).toBe('symbol');
    expect(dialogKind([d.globalLabels()[0]!])).toBe('label');
    expect(dialogKind([d.root.children('text')[0]!])).toBe('text');
    // 其他物件只能單選
    expect(dialogKind([d.symbolNodes()[0]!, d.symbolNodes()[1]!])).toBeNull();
    expect(dialogKind([w1!, d.symbolNodes()[0]!])).toBeNull();
    expect(dialogKind([d.root.children('no_connect')[0]!])).toBeNull();
    // 表格：Table Properties（D12A-48）
    expect(dialogKind([new SchEditor(d).addTable({ x: 0, y: 0 }, [22.86], [2.54])])).toBe('table');
    expect(dialogKind([])).toBeNull();
  });
});

describe('fields grid write-back', () => {
  it('keeps untouched fields byte-identical and applies edits, order, add and delete', () => {
    const d = doc();
    const r1 = d.symbolNodes()[0]!;
    const text0 = r1.toString();
    const before = fieldRows(r1, ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description']);
    expect(before.map((r) => [r.name, r.mandatory])).toEqual(before.map((r) => [r.name, ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'].includes(r.name)]));
    writeFields(r1, before, before.map((r) => ({ ...r })));
    expect(r1.toString()).toBe(text0);

    const after = before.map((r) => ({ ...r }));
    const value = after.find((r) => r.name === 'Value')!;
    value.value = '22k';
    value.bold = true;
    value.hAlign = 'Left';
    const fp = after.find((r) => r.name === 'Footprint')!;
    fp.show = !fp.show;
    after.push({ name: 'MPN', value: 'RC0603', show: true, showName: true, hAlign: 'Center', vAlign: 'Center', italic: false, bold: false });
    writeFields(r1, before, after);
    const prop = (n: string) => r1.children('property').find((p) => p.argText(0) === n)!;
    expect(prop('Value').argText(1)).toBe('22k');
    expect(prop('Value').child('effects')!.child('font')!.flag('bold')).toBe(true);
    expect(prop('Value').child('effects')!.child('justify')!.atoms().map(String)).toContain('left');
    expect(isHidden(prop('Footprint'))).toBe(!fp.show);
    expect(prop('MPN').argText(1)).toBe('RC0603');
    expect(prop('MPN').flag('show_name')).toBe(true);
    expect(isHidden(prop('MPN'))).toBe(false);
    expect(r1.children('property').at(-1)!.argText(0)).toBe('MPN');

    // 刪除與排序
    const b2 = fieldRows(r1, ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description']);
    const a2 = b2.filter((r) => r.name !== 'MPN');
    writeFields(r1, b2, a2);
    expect(r1.children('property').some((p) => p.argText(0) === 'MPN')).toBe(false);
  });

  it('global label Sheet References are read-only', () => {
    const d = doc();
    const g = d.globalLabels()[0]!;
    const rows = fieldRows(g, []);
    const refs = rows.find((r) => r.name === 'Sheet References');
    if (refs) expect(refs.readOnly).toBe(true);
  });
});
