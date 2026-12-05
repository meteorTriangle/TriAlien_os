import { describe, expect, it } from 'vitest';
import { SchematicDoc, getAt, readPts } from '@webos/eda-core';
import { demoSchematic, demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import { SchEditor } from '@webos/sch-tools';
import { kicadLengthFormat, type PropGroup, type PropRow } from '@webos/kicad-ui';
import { propTitle, selectionProps, type PropContext } from './props';
import { colorNode, colorOf } from '../shared/kicad-props';

function setup(): { doc: SchematicDoc; ctx: PropContext; changes: () => number } {
  const doc = SchematicDoc.parse(demoSchematic(demoSymbolLib()).serialize());
  let n = 0;
  return { doc, ctx: { ed: new SchEditor(doc), doc, changed: () => n++ }, changes: () => n };
}

const names = (groups: PropGroup[]) => groups.map((g) => [g.name, g.rows.map((r) => r.name)]);
const find = (groups: PropGroup[], name: string): PropRow => {
  const r = groups.flatMap((g) => g.rows).find((x) => x.name === name);
  if (!r) throw new Error(`no row ${name}`);
  return r;
};

describe('schematic Properties panel (KiCad 10.0.8 layout)', () => {
  it('shows the KiCad groups and rows for a symbol', () => {
    const { doc, ctx } = setup();
    const r1 = doc.symbolNodes()[0]!;
    const p = selectionProps([r1], ctx);
    expect(p.title).toBe('Symbol');
    expect(names(p.groups)).toEqual([
      ['Basic Properties', ['Pin numbers', 'Pin names', 'Position X', 'Position Y', 'Orientation', 'Mirror X', 'Mirror Y']],
      ['Fields', ['Reference', 'Value', 'Library Link', 'Library Description', 'Keywords', 'Datasheet', 'Description', 'Footprint']],
      ['Attributes', ['Exclude From Simulation', 'Exclude From Bill of Materials', 'Exclude From Board', 'Exclude From Position Files', 'Do not Populate']],
      ['Pin Display', ['Show Pin Number', 'Show Pin Name', 'Pin Name Position Offset']],
    ]);
    expect(find(p.groups, 'Reference').value).toBe('R1');
    expect(find(p.groups, 'Library Link')).toMatchObject({ value: 'Demo:RES', readOnly: true });
    expect(find(p.groups, 'Position X')).toMatchObject({ type: 'length', value: 50.8 });
    expect(find(p.groups, 'Orientation')).toMatchObject({ type: 'choice', value: '0', choices: ['0', '90', '180', '270'] });
  });

  it('edits symbol fields, position, orientation, mirror and attributes undoably', () => {
    const { doc, ctx, changes } = setup();
    const r1 = doc.symbolNodes()[0]!;
    const rows = () => selectionProps([r1], ctx).groups;
    find(rows(), 'Value').set!('22k');
    expect(r1.children('property').find((p) => p.argText(0) === 'Value')!.argText(1)).toBe('22k');
    find(rows(), 'Position X').set!(60.96);
    expect(getAt(r1).x).toBe(60.96);
    find(rows(), 'Orientation').set!('90');
    expect(getAt(r1).angle).toBe(90);
    find(rows(), 'Mirror Y').set!(true);
    expect(r1.text('mirror')).toBe('y');
    expect(find(rows(), 'Mirror Y').value).toBe(true);
    find(rows(), 'Do not Populate').set!(true);
    expect(find(rows(), 'Do not Populate').value).toBe(true);
    expect(changes()).toBe(5);
    for (let i = 0; i < 5; i++) ctx.ed.undo();
    expect(getAt(r1)).toMatchObject({ x: 50.8, angle: 0 });
    expect(r1.text('mirror')).toBeUndefined();
    expect(find(rows(), 'Value').value).toBe('10k');
  });

  it('wires show start, end, length, style, width and colour', () => {
    const { doc, ctx } = setup();
    const w = doc.wires()[0]!;
    const p = selectionProps([w], ctx);
    expect(p.title).toBe('Wire');
    expect(names(p.groups)).toEqual([['Basic Properties', ['Start X', 'Start Y', 'End X', 'End Y', 'Length', 'Wire Style', 'Line Width', 'Color']]]);
    expect(find(p.groups, 'Length').value).toBeCloseTo(6.99);
    expect(find(p.groups, 'Color').value).toBe('');
    find(p.groups, 'Wire Style').set!('Dashed');
    expect(w.child('stroke')!.text('type')).toBe('dash');
    expect(doc.serialize()).toContain('(type dash)');
    find(selectionProps([w], ctx).groups, 'End Y').set!(30);
    expect(readPts(w.child('pts'))[1]).toEqual({ x: 50.8, y: 30 });
    find(selectionProps([w], ctx).groups, 'Color').set!('#ff000080');
    expect(colorOf(w.child('stroke'))).toBe('#ff000080');
  });

  it('labels and text follow KiCad: Shape for global/hierarchical, Hyperlink only for text', () => {
    const { doc, ctx } = setup();
    const g = doc.globalLabels()[0]!;
    const gp = selectionProps([g], ctx);
    expect(gp.title).toBe('Global Label');
    expect(names(gp.groups)).toEqual([
      ['Basic Properties', ['Shape']],
      ['Text Properties', ['Text', 'Font', 'Auto Thickness', 'Italic', 'Bold', 'Horizontal Justification', 'Vertical Justification', 'Color', 'Text Size']],
    ]);
    expect(find(gp.groups, 'Shape').value).toBe('Input');
    find(gp.groups, 'Shape').set!('Tri-State');
    expect(g.text('shape')).toBe('tri_state');
    const l = doc.labels()[0]!;
    expect(names(selectionProps([l], ctx).groups).map(([n]) => n)).toEqual(['Text Properties']);
    const t = doc.root.children('text')[0]!;
    const tp = selectionProps([t], ctx).groups;
    expect(tp[0]!.rows.map((r) => r.name)).toContain('Hyperlink');
    find(tp, 'Bold').set!(true);
    expect(t.child('effects')!.child('font')!.flag('bold')).toBe(true);
    find(selectionProps([t], ctx).groups, 'Text Size').set!(2.54);
    expect(t.child('effects')!.child('font')!.child('size')!.items.slice(1)).toEqual([2.54, 2.54]);
    find(selectionProps([t], ctx).groups, 'Horizontal Justification').set!('Right');
    expect(t.child('effects')!.child('justify')!.atoms().map(String)).toContain('right');
  });

  it('junction and no-connect', () => {
    const { doc, ctx } = setup();
    const j = doc.root.children('junction')[0]!;
    expect(selectionProps([j], ctx)).toMatchObject({ title: 'Junction', groups: [{ name: 'Basic Properties', rows: [{ name: 'Diameter' }, { name: 'Color' }] }] });
    const nc = doc.root.children('no_connect')[0]!;
    expect(selectionProps([nc], ctx)).toEqual({ title: 'No-Connect Flag', groups: [] });
  });

  it('multi-selection: same kind merges rows (<...> when different) in one undo step; mixed kinds show no rows', () => {
    const { doc, ctx } = setup();
    const [a, b] = doc.wires();
    const p = selectionProps([a!, b!], ctx);
    expect(p.title).toBe('2 objects selected');
    expect(find(p.groups, 'Start X').value).toBe(50.8);
    expect(find(p.groups, 'Start Y').value).toBeNull();
    const before = ctx.ed.history.undoDepth;
    find(p.groups, 'Line Width').set!(0.254);
    expect([a, b].map((w) => w!.child('stroke')!.num('width'))).toEqual([0.254, 0.254]);
    expect(ctx.ed.history.undoDepth).toBe(before + 1);
    ctx.ed.undo();
    expect([a, b].map((w) => w!.child('stroke')!.num('width'))).toEqual([0, 0]);
    expect(selectionProps([a!, doc.symbolNodes()[0]!], ctx)).toEqual({ title: '2 objects selected', groups: [] });
    expect(selectionProps([], ctx)).toEqual({ title: 'No objects selected', groups: [] });
  });

  it('titles and colours', () => {
    const { doc } = setup();
    expect(propTitle(doc.root.children('text')[0]!)).toBe('Text');
    expect(colorOf(SchematicDoc.parse('(kicad_sch (x (color 0 0 0 0)))').root.child('x'))).toBe('');
    expect(colorOf(SchematicDoc.parse('(kicad_sch (x (color 16 32 48 1)))').root.child('x'))).toBe('#102030ff');
    expect(colorNode('#10203080').items.slice(1)).toEqual([16, 32, 48, 0.502]);
  });
});

describe('kicadLengthFormat', () => {
  it('formats like the KiCad property grid and parses units', () => {
    let units: 'mm' | 'mils' | 'in' = 'mils';
    const f = kicadLengthFormat(() => units);
    expect(f.formatLength(100.33)).toBe('3950 mils');
    expect(f.formatLength(0.1524)).toBe('6 mils');
    expect(f.parseLength('100')).toBeCloseTo(2.54);
    expect(f.parseLength('2.54 mm')).toBe(2.54);
    expect(f.parseLength('0.1in')).toBeCloseTo(2.54);
    expect(f.parseLength('abc')).toBeNull();
    units = 'mm';
    expect(f.formatLength(100.33)).toBe('100.33 mm');
    expect(f.parseLength('5')).toBe(5);
    units = 'in';
    expect(f.formatLength(100.33)).toBe('3.95 in');
  });
});

describe('symbol orientation like KiCad', () => {
  it('keeps the requested representation and moves fields with the symbol', () => {
    const { doc, ctx } = setup();
    const r1 = doc.symbolNodes()[0]!;
    const ref = () => getAt(r1.children('property').find((p) => p.argText(0) === 'Reference')!);
    const rows = () => selectionProps([r1], ctx).groups;
    const before = ref();
    find(rows(), 'Mirror X').set!(true);
    expect([getAt(r1).angle, r1.text('mirror')]).toEqual([0, 'x']);
    // 上下翻轉：欄位繞符號原點翻到另一邊
    expect(ref().y - getAt(r1).y).toBeCloseTo(-(before.y - getAt(r1).y));
    find(rows(), 'Orientation').set!('270');
    expect([getAt(r1).angle, r1.text('mirror')]).toEqual([270, 'x']);
    find(rows(), 'Mirror Y').set!(true);
    // X＋Y 鏡射寫成轉 180°
    expect([getAt(r1).angle, r1.text('mirror')]).toEqual([90, undefined]);
    ctx.ed.undo();
    ctx.ed.undo();
    ctx.ed.undo();
    expect([getAt(r1).angle, r1.text('mirror')]).toEqual([0, undefined]);
    expect(ref()).toEqual(before);
  });
});
