import { readFileSync } from 'node:fs';
import { EdaEditor, FootprintDoc } from '@webos/eda-core';
import { listItems, type FpItem } from '@webos/fp-editor';
import type { PropGroup, PropRow } from '@webos/kicad-ui';
import { describe, expect, it } from 'vitest';
import { fpMessageRows, fpSelectionProps, type FpPropContext } from './props';

// KiCad 10.0.8 錄下的示範封裝 T4（`rec-fpedit3.sh` 存檔後的原樣），Properties 版面抄自同一次錄製的截圖
const fx = (name: string): string => readFileSync(new URL(`../../packages/fp-editor/fixtures/kicad-edit/${name}.txt`, import.meta.url), 'utf8');

function setup(name = 'pr-none'): { doc: FootprintDoc; ctx: FpPropContext; items: () => FpItem[]; pick: (kind: string, pred?: (it: FpItem) => boolean) => FpItem } {
  const doc = FootprintDoc.parse(fx(name));
  const ctx: FpPropContext = { editor: new EdaEditor(doc), doc, libName: 'lib', changed: () => undefined };
  const items = (): FpItem[] => listItems(doc.shape());
  const pick = (kind: string, pred: (it: FpItem) => boolean = () => true): FpItem => items().find((i) => i.kind === kind && pred(i))!;
  return { doc, ctx, items, pick };
}
const names = (groups: PropGroup[]): [string, string[]][] => groups.map((g) => [g.name, g.rows.map((r) => r.name)]);
const find = (groups: PropGroup[], name: string): PropRow => groups.flatMap((g) => g.rows).find((r) => r.name === name)!;

describe('footprint editor Properties panel (KiCad 10.0.8 layout)', () => {
  it('nothing selected shows the footprint itself', () => {
    const { ctx } = setup();
    const p = fpSelectionProps([], ctx);
    expect(p.title).toBe('Footprint');
    expect(names(p.groups)).toEqual([
      ['Basic Properties', ['Position X', 'Position Y']],
      ['Fields', ['Reference', 'Value', 'Datasheet', 'Description']],
      ['Footprint Properties', ['Library Link', 'Library Description', 'Keywords']],
      ['Attributes', ['Not in Schematic', 'Exclude From Position Files', 'Exclude From Bill of Materials', 'Do not Populate']],
      [
        'Overrides',
        ['Exempt From Courtyard Requirement', 'Clearance Override', 'Solderpaste Margin Override', 'Solderpaste Margin Ratio Override', 'Zone Connection Style'],
      ],
    ]);
    expect(find(p.groups, 'Library Link').value).toBe('lib:T4');
    expect(find(p.groups, 'Reference').value).toBe('REF**');
    expect(find(p.groups, 'Zone Connection Style').value).toBe('Inherited');
  });

  it('footprint properties edit the file and undo in one step', () => {
    const { doc, ctx } = setup();
    const p = fpSelectionProps([], ctx);
    find(p.groups, 'Keywords').set!('led smd');
    find(p.groups, 'Library Description').set!('A test part');
    expect(doc.shape().tags).toBe('led smd');
    expect(doc.shape().descr).toBe('A test part');
    find(p.groups, 'Do not Populate').set!(true);
    expect(doc.shape().attr).toContain('dnp');
    find(p.groups, 'Zone Connection Style').set!('Solid');
    expect(doc.root.num('zone_connect')).toBe(2);
    find(p.groups, 'Clearance Override').set!(0.3);
    expect(doc.root.num('clearance')).toBeCloseTo(0.3);
    find(p.groups, 'Reference').set!('U1');
    expect(doc.shape().reference).toBe('U1');
    ctx.editor.undo();
    expect(doc.shape().reference).toBe('REF**');
    for (let i = 0; i < 5; i++) ctx.editor.undo();
    expect(doc.shape().tags).toBe('');
    expect(doc.shape().attr).not.toContain('dnp');
  });

  it('message panel with nothing selected: reference, library, name, pads, doc and keywords', () => {
    const { ctx } = setup();
    const rows = fpMessageRows([], ctx);
    expect(rows[0]).toEqual(['REF**', 'T4']);
    expect(rows.slice(1, 3)).toEqual([['Library', 'lib'], ['Footprint Name', 'T4']]);
    expect(rows[3]![0]).toBe('Pads');
    expect(rows[4]![0]).toMatch(/^Doc:/);
    expect(rows[4]![1]).toMatch(/^Keywords:/);
  });

  it('SMD pad: groups, rows and message', () => {
    const { ctx, pick } = setup();
    const pad = pick('pad', (i) => i.pad!.type === 'smd');
    const p = fpSelectionProps([pad], ctx);
    expect(p.title).toBe('Pad');
    expect(names(p.groups).map(([g]) => g)).toEqual(['Basic Properties', 'Pad Properties', 'Post-machining Properties', 'Backdrill Properties', 'Overrides', 'Teardrops']);
    expect(names(p.groups)[0]![1]).toEqual(['Position X', 'Position Y', 'Orientation']);
    for (const n of ['Pad Type', 'Pad Shape', 'Pad Number', 'Size X', 'Size Y', 'Fabrication Property', 'Copper Layers', 'Pad To Die Length', 'Pad To Die Delay'])
      expect(find(p.groups, n), n).toBeDefined();
    expect(find(p.groups, 'Pad Type').value).toBe('SMD');
    expect(find(p.groups, 'Fabrication Property').value).toBe('None');
    expect(find(p.groups, 'Hole Shape').readOnly).toBe(true);
    const rows = fpMessageRows([pad], ctx);
    expect(rows.map((r) => r[0])).toEqual(['Pad', 'Layer', 'Area', rows[3]![0], 'Width', 'Height', 'Rotation']);
    expect(rows[1]).toEqual(['Layer', 'F.Cu']);
    expect(rows[3]![1]).toBe('SMD');
  });

  it('through-hole pad shows the hole rows and Hole X / Y in the message', () => {
    const { ctx, pick } = setup();
    const pad = pick('pad', (i) => i.pad!.type === 'thru_hole');
    const p = fpSelectionProps([pad], ctx);
    expect(find(p.groups, 'Hole Shape')).toBeDefined();
    expect(find(p.groups, 'Hole Size X')).toBeDefined();
    const rows = fpMessageRows([pad], ctx);
    expect(rows.map((r) => r[0])).toEqual(['Pad', rows[1]![0], 'Width', 'Height', 'Rotation', 'Hole X / Y']);
    expect(rows[1]![1]).toBe('PTH');
  });

  it('pad edits move the file and undo', () => {
    const { ctx, pick } = setup();
    const pad = pick('pad', (i) => i.pad!.type === 'smd');
    const p = fpSelectionProps([pad], ctx);
    find(p.groups, 'Size X').set!(2.5);
    find(p.groups, 'Pad Number').set!('7');
    find(p.groups, 'Pad Shape').set!('Oval');
    const n = pad.node;
    expect(n.argText(0)).toBe('7');
    expect(n.argText(2)).toBe('oval');
    expect(n.child('size')!.argNum(0)).toBeCloseTo(2.5);
    ctx.editor.undo();
    expect(n.argText(2)).toBe('rect');
    ctx.editor.undo();
    expect(n.argText(0)).toBe('1');
  });

  it('line: Segment with Start/End, line width and style; message has Length and Angle', () => {
    const { ctx, pick } = setup();
    const line = pick('line');
    const p = fpSelectionProps([line], ctx);
    expect(p.title).toBe('Segment');
    expect(names(p.groups)[0]).toEqual(['Basic Properties', ['Layer']]);
    expect(names(p.groups)[1]![1]).toEqual(['Shape', 'Start X', 'Start Y', 'End X', 'End Y', 'Line Width', 'Line Style']);
    const rows = fpMessageRows([line], ctx);
    expect(rows.map((r) => r[0])).toEqual(['Type', 'Shape', 'Length', 'Angle', 'Line Style', 'Line Width', 'Layer']);
    expect(rows[1]).toEqual(['Shape', 'Segment']);
    expect(rows[3]![1]).toMatch(/°$/);
    find(p.groups, 'Line Style').set!('Dashed');
    expect(line.node.child('stroke')!.text('type')).toBe('dash');
    find(p.groups, 'End X').set!(10);
    expect(line.node.child('end')!.argNum(0)).toBe(10);
    ctx.editor.undo();
    expect(line.node.child('end')!.argNum(0)).not.toBe(10);
  });

  it('rectangle, circle, arc and text', () => {
    const { ctx, pick } = setup();
    const rect = fpSelectionProps([pick('rect')], ctx);
    expect(rect.title).toBe('Rectangle');
    expect(names(rect.groups)[1]![1]).toEqual(['Shape', 'Start X', 'Start Y', 'End X', 'End Y', 'Width', 'Height', 'Corner Radius', 'Line Width', 'Line Style', 'Fill']);
    expect(find(rect.groups, 'Fill').value).toBe('Solid');
    const circle = fpSelectionProps([pick('circle')], ctx);
    expect(circle.title).toBe('Circle');
    expect(names(circle.groups)[1]![1]).toEqual(['Shape', 'Center X', 'Center Y', 'Radius', 'Line Width', 'Line Style', 'Fill']);
    const arc = fpSelectionProps([pick('arc')], ctx);
    expect(arc.title).toBe('Arc');
    expect(names(arc.groups)[1]![1]).toEqual(['Shape', 'Start X', 'Start Y', 'End X', 'End Y', 'Line Width', 'Line Style', 'Angle']);
    const ref = pick('field', (i) => i.node.argText(0) === 'Reference');
    const t = fpSelectionProps([ref], ctx);
    expect(t.title).toBe('Text');
    expect(names(t.groups)[1]![1]).toEqual([
      'Text', 'Font', 'Auto Thickness', 'Thickness', 'Italic', 'Bold', 'Mirrored', 'Visible', 'Width', 'Height', 'Horizontal Justification', 'Vertical Justification', 'Knockout', 'Keep Upright',
    ]);
    const msg = fpMessageRows([ref], ctx);
    expect(msg.map((r) => r[0])).toEqual(['Text', 'Type', 'Layer', 'Mirror', 'Angle', 'Font', 'Text Thickness', 'Width', 'Height']);
    expect(msg[1]).toEqual(['Type', 'Reference']);
  });

  it('several objects: title, shared rows only, one undo step, and the Selected Items summary', () => {
    const { ctx, items } = setup();
    const pads = items().filter((i) => i.kind === 'pad');
    expect(pads.length).toBeGreaterThan(1);
    const p = fpSelectionProps(pads, ctx);
    expect(p.title).toBe(`${pads.length} objects selected`);
    find(p.groups, 'Size X').set!(3);
    expect(pads.every((x) => x.node.child('size')!.argNum(0) === 3)).toBe(true);
    ctx.editor.undo();
    expect(pads.every((x) => x.node.child('size')!.argNum(0) === 3)).toBe(false);
    const rows = fpMessageRows([pads[0]!, pick(items(), 'line')], ctx);
    expect(rows[0]![0]).toBe('Selected Items');
    expect(rows[0]![1]).toBe('2 (Pad: 1, Segment: 1)');
  });
});

function pick(all: FpItem[], kind: string): FpItem {
  return all.find((i) => i.kind === kind)!;
}

describe('footprint editor pad variants and messages (T5, KiCad 10.0.8 screenshots)', () => {
  const t5 = (): ReturnType<typeof setup> => setup('pr5-custom');
  const padOf = (s: ReturnType<typeof setup>, n: string, type?: string): FpItem => s.pick('pad', (i) => i.pad!.number === n && (!type || i.pad!.type === type));

  it('rounded rectangle: Corner Radius Ratio/Size, message with polygonized area', () => {
    const s = t5();
    const pad = padOf(s, '1');
    const p = fpSelectionProps([pad], s.ctx);
    expect(names(p.groups)[1]![1]).toEqual(['Pad Type', 'Pad Shape', 'Pad Number', 'Size X', 'Size Y', 'Corner Radius Ratio', 'Corner Radius Size', 'Hole Shape', 'Hole Size X', 'Fabrication Property', 'Copper Layers', 'Pad To Die Length', 'Pad To Die Delay']);
    expect([find(p.groups, 'Corner Radius Ratio').value, find(p.groups, 'Corner Radius Size').value]).toEqual(['0.25', 0.3]);
    expect(fpMessageRows([pad], s.ctx)).toEqual([['Pad', '1'], ['Layer', 'F.Cu'], ['Area', '1.837 mm²'], ['Rounded rectangle', 'SMD'], ['Width', '1.6000 mm'], ['Height', '1.2000 mm'], ['Rotation', '0']]);
  });

  it('trapezoid, chamfered rectangle and circle areas', () => {
    const s = t5();
    expect(fpMessageRows([padOf(s, '4')], s.ctx)[2]).toEqual(['Area', '1.50 mm²']);
    const chamf = fpMessageRows([padOf(s, '5')], s.ctx);
    expect(chamf[2]).toEqual(['Area', '2.109 mm²']);
    expect(chamf[3]).toEqual(['Chamfered rectangle', 'SMD']);
    expect(fpMessageRows([padOf(s, '6')], s.ctx)).toEqual([['Pad', '6'], ['Layer', 'F.Cu'], ['Area', '1.118 mm²'], ['Circle', 'SMD'], ['Diameter', '1.2000 mm'], ['Rotation', '0']]);
  });

  it('circle pads have no Size Y; round pads default the thermal spoke angle to 45°', () => {
    const s = t5();
    const p = fpSelectionProps([padOf(s, '8')], s.ctx);
    expect(find(p.groups, 'Size Y')).toBeUndefined();
    expect(find(p.groups, 'Thermal Relief Spoke Angle').value).toBe(45);
    expect(find(fpSelectionProps([padOf(s, '1')], s.ctx).groups, 'Thermal Relief Spoke Angle').value).toBe(90);
    expect(fpMessageRows([padOf(s, '8')], s.ctx)).toEqual([['Pad', '8'], ['Circle', 'PTH'], ['Diameter', '1.8000 mm'], ['Rotation', '0'], ['Hole', '1.0000 mm']]);
  });

  it('NPTH: no pad number and no pad-to-die rows; message has an empty pad name and Hole', () => {
    const s = t5();
    const npth = padOf(s, '', 'np_thru_hole');
    const p = fpSelectionProps([npth], s.ctx);
    expect(names(p.groups)[1]![1]).toEqual(['Pad Type', 'Pad Shape', 'Size X', 'Hole Shape', 'Hole Size X', 'Fabrication Property', 'Copper Layers']);
    expect(fpMessageRows([npth], s.ctx)).toEqual([['Pad', ''], ['Circle', 'NPTH'], ['Diameter', '1.2000 mm'], ['Rotation', '0'], ['Hole', '1.2000 mm']]);
  });

  it('custom pad reports "Custom shape"', () => {
    const s = t5();
    expect(fpMessageRows([padOf(s, '9')], s.ctx)[3]).toEqual(['Custom shape', 'SMD']);
  });

  it('polygon and curve', () => {
    const { ctx, pick } = setup();
    const poly = pick('poly');
    const p = fpSelectionProps([poly], ctx);
    expect(p.title).toBe('Polygon');
    expect(names(p.groups)).toEqual([['Basic Properties', ['Position X', 'Position Y', 'Layer']], ['Shape Properties', ['Shape', 'Line Width', 'Line Style', 'Fill']]]);
    expect([find(p.groups, 'Position X').value, find(p.groups, 'Position Y').value]).toEqual([-2, 3]);
    expect(fpMessageRows([poly], ctx).slice(0, 3)).toEqual([['Type', 'Drawing'], ['Shape', 'Polygon'], ['Points', '3']]);
    find(p.groups, 'Position X').set!(0);
    expect(poly.node.child('pts')!.lists()[0]!.argNum(0)).toBe(0);
    expect(poly.node.child('pts')!.lists()[1]!.argNum(0)).toBe(2);
    const curve = pick('bezier');
    const c = fpSelectionProps([curve], ctx);
    expect(c.title).toBe('Curve');
    expect(names(c.groups)).toEqual([['Basic Properties', ['Layer']], ['Shape Properties', ['Shape', 'Start X', 'Start Y', 'End X', 'End Y', 'Line Width', 'Line Style']]]);
    expect(find(c.groups, 'Shape').value).toBe('Bezier');
    expect(fpMessageRows([curve], ctx).slice(0, 3)).toEqual([['Type', 'Drawing'], ['Shape', 'Curve'], ['Length', '3.9082 mm']]);
  });

  it('several objects: same class shows `<name> | <count>`, mixed shows Selected Items', () => {
    const { ctx, items, pick } = setup();
    const pads = (): FpItem[] => items().filter((i) => i.kind === 'pad');
    expect(fpMessageRows([pads()[1]!, pads()[2]!], ctx)).toEqual([['Pad', '2']]);
    expect(fpMessageRows([pick('rect'), pick('circle')], ctx)).toEqual([['Circle', '2']]);
    expect(fpMessageRows([pick('line'), pick('bezier')], ctx)).toEqual([['Curve', '2']]);
    const ref = pick('field', (i) => i.node.argText(0) === 'Reference');
    expect(fpMessageRows([pick('text'), ref], ctx)).toEqual([['Selected Items', '2 (Text: 1, Text: 1)']]);
    expect(fpMessageRows([pads()[0]!, pick('rect')], ctx)).toEqual([['Selected Items', '2 (Pad: 1, Rectangle: 1)']]);
  });
});
