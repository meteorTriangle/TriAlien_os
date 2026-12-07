import { describe, expect, it } from 'vitest';
import { FootprintDoc } from '@webos/eda-core';
import { categoryOf, hitTest, inBox, itemBBox, listItems, pickAt, type FpItem } from './items';

const FP = `(footprint "T" (layer "F.Cu")
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (property "Datasheet" "" (at 0 0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_rect (start -5 3) (end 0 5) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_circle (center 0 0) (end 1.5 0) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_text user "AB" (at 6 -5 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
)`;
const items = (): FpItem[] => listItems(FootprintDoc.parse(FP).shape());
const by = (xs: FpItem[], k: string, pred?: (i: FpItem) => boolean): FpItem => xs.find((i) => i.kind === k && (pred?.(i) ?? true))!;

describe('footprint items', () => {
  it('lists pads, graphics, text and the visible fields (hidden fields are not selectable)', () => {
    const xs = items();
    expect(xs.map((i) => i.kind).sort()).toEqual(['circle', 'field', 'field', 'line', 'pad', 'pad', 'rect', 'text']);
    expect(xs.filter((i) => i.kind === 'field').map((i) => i.node.argText(0))).toEqual(['Reference', 'Value']);
    expect(categoryOf(by(xs, 'pad'))).toBe('pads');
    expect(categoryOf(by(xs, 'line'))).toBe('graphics');
    expect(categoryOf(by(xs, 'text'))).toBe('text');
    expect(categoryOf(by(xs, 'field'))).toBe('text');
  });

  it('hit tests strokes by their width plus the tolerance, and pads by their outline', () => {
    const xs = items();
    const line = by(xs, 'line');
    expect(hitTest(line, { x: 0, y: -4 }, 0)).toBe(true);
    expect(hitTest(line, { x: 0, y: -4.05 }, 0)).toBe(true); // 線寬 0.12 的一半是 0.06
    expect(hitTest(line, { x: 0, y: -4.1 }, 0)).toBe(false);
    expect(hitTest(line, { x: 0, y: -4.1 }, 0.1)).toBe(true);
    const pad = by(xs, 'pad', (i) => i.pad!.number === '1');
    expect(hitTest(pad, { x: -4, y: 0 }, 0)).toBe(true);
    expect(hitTest(pad, { x: -4.7, y: 0.5 }, 0)).toBe(true);
    expect(hitTest(pad, { x: -5, y: 0 }, 0)).toBe(false);
    // 沒填滿的圓只有圓周可以點
    const circle = by(xs, 'circle');
    expect(hitTest(circle, { x: 1.5, y: 0 }, 0)).toBe(true);
    expect(hitTest(circle, { x: 0, y: 0 }, 0)).toBe(false);
    // 文字的外框
    expect(hitTest(by(xs, 'text'), { x: 6, y: -5 }, 0)).toBe(true);
  });

  it('picks the smallest item under the cursor first', () => {
    const xs = items();
    const hits = pickAt(xs, { x: -4, y: -4 }, 0.05, () => true);
    expect(hits.map((h) => h.kind)).toEqual(['line']);
    const only = pickAt(xs, { x: -4, y: -4 }, 0.05, (i) => i.kind !== 'line');
    expect(only).toEqual([]);
  });

  it('box selection: inside needs the whole item, touch needs any overlap', () => {
    const xs = items();
    const box = { minX: -10, minY: -7, maxX: 3, maxY: 2 };
    const inside = xs.filter((i) => inBox(i, box, 'inside')).map((i) => i.kind);
    const touch = xs.filter((i) => inBox(i, box, 'touch')).map((i) => i.kind);
    expect(inside.sort()).toEqual(['circle', 'field', 'pad']);
    expect(touch.sort()).toEqual(['circle', 'field', 'line', 'pad']); // 線橫過框所以碰到，但沒有整個在框內
    expect(itemBBox(by(xs, 'rect'))).toEqual({ minX: -5.05, minY: 2.95, maxX: 0.05, maxY: 5.05 });
  });
});
