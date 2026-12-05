import { describe, expect, it } from 'vitest';
import { SymbolEditor, type ItemInfo } from '@webos/sym-editor';
import type { PropGroup, PropRow } from '@webos/kicad-ui';
import { arcSweep, symSelectionProps, type SymPropContext } from './props';

// KiCad 10.0.8 錄下的示範庫（scripts/kicad10-ui 的符號編輯器錄製用的同一份內容）
const LIB = `(kicad_symbol_lib
	(version 20241209)
	(generator "kicad_symbol_editor")
	(generator_version "9.0")
	(symbol "X"
		(exclude_from_sim no)
		(in_bom yes)
		(on_board yes)
		(property "Reference" "U" (at 0 5.08 0) (effects (font (size 1.27 1.27))))
		(property "Value" "X" (at 0 -5.08 0) (effects (font (size 1.27 1.27))))
		(property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
		(property "Datasheet" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
		(property "Description" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
		(symbol "X_1_1"
			(rectangle (start -2.54 2.54) (end 2.54 -2.54) (stroke (width 0.254) (type default)) (fill (type background)))
			(circle (center 0 0) (radius 2.54) (stroke (width 0.254) (type default)) (fill (type none)))
			(arc (start 2.54 0) (mid 0 2.54) (end -2.54 0) (stroke (width 0.254) (type default)) (fill (type none)))
			(text "TXT" (at 0 0 0) (effects (font (size 1.27 1.27))))
			(pin input line (at -7.62 0 0) (length 2.54) (name "IN" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
		)
		(embedded_fonts no)
	)
)
`;

function setup(): { e: SymbolEditor; ctx: SymPropContext; item: (kind: string) => ItemInfo } {
  const e = SymbolEditor.parse(LIB);
  const ctx: SymPropContext = { e, name: 'X', changed: () => undefined };
  const item = (kind: string) => e.items('X').find((i) => (i.kind === 'graphic' ? i.graphic.kind : i.kind) === kind)!;
  return { e, ctx, item };
}
const names = (groups: PropGroup[]) => groups.map((g) => [g.name, g.rows.map((r) => r.name)]);
const find = (groups: PropGroup[], name: string): PropRow => groups.flatMap((g) => g.rows).find((r) => r.name === name)!;

describe('symbol editor Properties panel (KiCad 10.0.8 layout)', () => {
  it('nothing selected shows the symbol itself', () => {
    const { e, ctx } = setup();
    const p = symSelectionProps([], ctx);
    expect(p.title).toBe('Symbol');
    expect(names(p.groups)).toEqual([
      ['Fields', ['Reference', 'Value', 'Footprint', 'Datasheet', 'Keywords']],
      ['Symbol Definition', ['Define as Power Symbol', 'Define as Local Power Symbol']],
      ['Pin Display', ['Show Pin Number', 'Show Pin Name', 'Pin Name Position Offset', 'Place Pin Names Inside']],
      ['Attributes', ['Exclude from Simulation', 'Exclude from Board', 'Exclude from Bill of Materials', 'Exclude from Position Files']],
      ['Units and Body Styles', ['Number of Symbol Units', 'Units are Interchangeable']],
    ]);
    expect(find(p.groups, 'Pin Name Position Offset').value).toBeCloseTo(0.508);
    find(p.groups, 'Define as Local Power Symbol').set!(true);
    expect(e.props('X').power).toBe('local');
    find(p.groups, 'Exclude from Board').set!(true);
    expect(e.props('X').onBoard).toBe(false);
    find(p.groups, 'Number of Symbol Units').set!(3);
    expect(e.unitCount('X')).toBe(3);
    e.undo();
    expect(e.unitCount('X')).toBe(1);
  });

  it('rectangle: KiCad shows Y flipped (Y down) and the fill as Fill + Fill Mode', () => {
    const { e, ctx, item } = setup();
    const p = symSelectionProps([item('rectangle')], ctx);
    expect(p.title).toBe('Graphic');
    expect(names(p.groups)).toEqual([
      ['Basic Properties', ['Private']],
      ['Shape Properties', ['Shape', 'Start X', 'Start Y', 'End X', 'End Y', 'Width', 'Height', 'Corner Radius', 'Line Width', 'Line Style', 'Line Color', 'Fill', 'Fill Color', 'Fill Mode']],
    ]);
    expect([find(p.groups, 'Start X').value, find(p.groups, 'Start Y').value, find(p.groups, 'End Y').value]).toEqual([-2.54, -2.54, 2.54]);
    expect([find(p.groups, 'Line Style').value, find(p.groups, 'Fill').value, find(p.groups, 'Fill Mode').value]).toEqual(['Solid', 'Solid', 'Body background color']);
    find(p.groups, 'Height').set!(10.16);
    const r = e.items('X').find((i) => i.kind === 'graphic' && i.graphic.kind === 'rectangle')!;
    expect(r.kind === 'graphic' && r.graphic.kind === 'rectangle' && r.graphic.end).toEqual({ x: 2.54, y: -7.62 });
    find(symSelectionProps([item('rectangle')], ctx).groups, 'Fill Mode').set!('None');
    expect(item('rectangle').node.child('fill')!.text('type')).toBe('none');
  });

  it('circle, arc (start/end swapped, Angle) and text', () => {
    const { ctx, item } = setup();
    expect(names(symSelectionProps([item('circle')], ctx).groups)[1]![1]).toEqual(['Shape', 'Center X', 'Center Y', 'Radius', 'Line Width', 'Line Style', 'Line Color', 'Fill', 'Fill Color', 'Fill Mode']);
    const arc = symSelectionProps([item('arc')], ctx).groups;
    expect(names(arc)[1]![1]).toEqual(['Shape', 'Start X', 'Start Y', 'End X', 'End Y', 'Line Width', 'Line Style', 'Line Color', 'Angle', 'Fill Mode']);
    expect([find(arc, 'Start X').value, find(arc, 'End X').value, find(arc, 'Angle').value]).toEqual([-2.54, 2.54, 180]);
    const t = symSelectionProps([item('text')], ctx);
    expect(t.title).toBe('Text');
    expect(names(t.groups)).toEqual([
      ['Basic Properties', ['Private']],
      ['Text Properties', ['Text', 'Font', 'Auto Thickness', 'Italic', 'Bold', 'Horizontal Justification', 'Vertical Justification', 'Color', 'Hyperlink', 'Text Size']],
    ]);
    find(t.groups, 'Italic').set!(true);
    expect(item('text').node.child('effects')!.child('font')!.flag('italic')).toBe(true);
  });

  it('pin rows use KiCad names', () => {
    const { e, ctx, item } = setup();
    const p = symSelectionProps([item('pin')], ctx);
    expect(p.title).toBe('Pin');
    expect(names(p.groups)[0]![1]).toEqual(['Private', 'Pin Name', 'Pin Number', 'Electrical Type', 'Graphic Style', 'Position X', 'Position Y', 'Orientation', 'Length', 'Name Text Size', 'Number Text Size', 'Visible']);
    expect([find(p.groups, 'Electrical Type').value, find(p.groups, 'Graphic Style').value, find(p.groups, 'Position X').value, find(p.groups, 'Orientation').value]).toEqual(['Input', 'Line', -7.62, 'Right']);
    find(p.groups, 'Electrical Type').set!('Power input');
    find(symSelectionProps([item('pin')], ctx).groups, 'Orientation').set!('Up');
    const pin = e.pins('X')[0]!.pin;
    expect([pin.type, pin.angle]).toEqual(['power_in', 90]);
  });

  it('multi-selection keeps the common rows and edits in one undo step', () => {
    const { e, ctx, item } = setup();
    const p = symSelectionProps([item('rectangle'), item('circle')], ctx);
    expect(p.title).toBe('2 objects selected');
    expect(find(p.groups, 'Fill Mode').value).toBeNull();
    find(p.groups, 'Line Width').set!(0.5);
    expect([item('rectangle'), item('circle')].map((i) => i.node.child('stroke')!.num('width'))).toEqual([0.5, 0.5]);
    e.undo();
    expect([item('rectangle'), item('circle')].map((i) => i.node.child('stroke')!.num('width'))).toEqual([0.254, 0.254]);
  });

  it('arc sweep', () => {
    expect(arcSweep({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 })).toBe(180);
    expect(arcSweep({ x: 1, y: 0 }, { x: Math.SQRT1_2, y: Math.SQRT1_2 }, { x: 0, y: 1 })).toBeCloseTo(90);
  });
});
