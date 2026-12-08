import { describe, expect, it } from 'vitest';
import { FootprintDoc, serialize, type SList } from '@webos/eda-core';
import { canExplodePad, explodePad, padEditLayer, polygonsOverlap, recombinePad } from './padedit';
import { footprintSaveText } from './saveorder';

// rec-fpstack.sh 的起始封裝（KiCad 10.0.8）：焊盤 3 是自訂焊盤（1×1 方形錨點、右邊一個三角形、左邊一個圓）
const START = `(footprint "T" (version 20260206) (generator "pcbnew") (generator_version "10.0") (layer "F.Cu")
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (pad "3" smd custom (at 0 -2) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste")
   (options (clearance outline) (anchor rect))
   (primitives
    (gr_poly (pts (xy 0.5 -0.5) (xy 1.5 0) (xy 0.5 0.5)) (width 0) (fill yes))
    (gr_circle (center -0.5 0) (end -0.1 0) (width 0) (fill yes))))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
)`;

const flat = (t: string): string => t.replace(/\(uuid "[^"]*"\)/g, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const pad3 = (d: FootprintDoc): SList => d.padNodes().find((p) => p.argText(0) === '3')!;

describe('Pad Edit Mode (rec-fpstack st-explode, KiCad 10.0.8)', () => {
  it('explodes the primitives into F.Cu shapes at footprint coordinates', () => {
    const d = FootprintDoc.parse(START);
    const pad = pad3(d);
    expect(canExplodePad(pad)).toBe(true);
    expect(canExplodePad(d.padNodes()[0]!)).toBe(false);
    expect(padEditLayer(pad)).toBe('F.Cu');
    const shapes = explodePad(d.root, pad);
    expect(shapes.map((s) => flat(serialize(s)))).toEqual([
      '(fp_poly (pts (xy 0.5 -2.5) (xy 1.5 -2) (xy 0.5 -1.5)) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu"))',
      '(fp_circle (center -0.5 -2) (end -0.1 -2) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu"))',
    ]);
    expect(flat(serialize(pad.child('primitives')!))).toBe('(primitives)');
  });

  it('Finish Pad Edit merges back only shapes that overlap the pad (the triangle only shares an edge with the anchor)', () => {
    const d = FootprintDoc.parse(START);
    const pad = pad3(d);
    explodePad(d.root, pad);
    const merged = recombinePad(d.root, pad);
    expect(merged.map((n) => n.head)).toEqual(['fp_circle']);
    const text = flat(footprintSaveText(d));
    // 錄製 fpedit-st-explode.txt：三角形留在 F.Cu（排在 F.SilkS 的線之前），圓回到焊盤
    expect(text).toContain('(fp_poly (pts (xy 0.5 -2.5) (xy 1.5 -2) (xy 0.5 -1.5)) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu")) (fp_line (start -5 -4)');
    expect(text).toContain('(pad "3" smd custom (at 0 -2) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste") (options (clearance outline) (anchor rect)) (primitives (gr_circle (center -0.5 0) (end -0.1 0) (width 0) (fill yes))))');
  });

  it('rotated pads: shapes follow the pad rotation and come back in pad-local coordinates', () => {
    const d = FootprintDoc.parse(START.replace('(at 0 -2)', '(at 0 -2 90)'));
    const pad = pad3(d);
    const shapes = explodePad(d.root, pad);
    // 90°（畫面逆時針）：本地 (1.5, 0) → (0, -1.5)，再加上焊盤位置
    expect(flat(serialize(shapes[0]!))).toContain('(pts (xy -0.5 -2.5) (xy 0 -3.5) (xy 0.5 -2.5))');
    recombinePad(d.root, pad);
    expect(flat(serialize(pad.child('primitives')!))).toBe('(primitives (gr_circle (center -0.5 0) (end -0.1 0) (width 0) (fill yes)))');
  });

  it('a shape drawn in pad edit mode that overlaps the pad is merged; touching chains merge through merged shapes', () => {
    const d = FootprintDoc.parse(START);
    const pad = pad3(d);
    explodePad(d.root, pad);
    // 和三角形重疊、但不碰錨點的線：三角形沒合回，所以它也不合
    d.root.push(FootprintDoc.parse(`(footprint "X" (fp_line (start 1 -2) (end 3 -2) (stroke (width 0.2) (type solid)) (layer "F.Cu")))`).root.child('fp_line')!.clone());
    // 和錨點重疊的線：合回成 gr_line
    d.root.push(FootprintDoc.parse(`(footprint "X" (fp_line (start 0 -2) (end 0 -4) (stroke (width 0.2) (type solid)) (layer "F.Cu")))`).root.child('fp_line')!.clone());
    // 另一層的圖形不動
    d.root.push(FootprintDoc.parse(`(footprint "X" (fp_circle (center 0 -2) (end 0.2 -2) (stroke (width 0.1) (type solid)) (fill yes) (layer "F.SilkS")))`).root.child('fp_circle')!.clone());
    const merged = recombinePad(d.root, pad);
    expect(merged.map((n) => n.head)).toEqual(['fp_circle', 'fp_line']);
    expect(flat(serialize(pad.child('primitives')!))).toBe('(primitives (gr_circle (center -0.5 0) (end -0.1 0) (width 0) (fill yes)) (gr_line (start 0 0) (end 0 -2) (width 0.2)))');
    expect(d.root.lists().filter((n) => n.head.startsWith('fp_')).map((n) => n.head)).toEqual(['fp_line', 'fp_poly', 'fp_line', 'fp_circle']);
  });

  it('polygon overlap: shared edges and corners do not count, containment does', () => {
    const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
    expect(polygonsOverlap(sq(0, 0, 1), sq(1, 0, 1))).toBe(false);
    expect(polygonsOverlap(sq(0, 0, 1), sq(1, 1, 1))).toBe(false);
    expect(polygonsOverlap(sq(0, 0, 1), sq(0.5, 0.5, 1))).toBe(true);
    expect(polygonsOverlap(sq(0, 0, 1), sq(0, 0, 1))).toBe(true);
    expect(polygonsOverlap(sq(0, 0, 3), sq(1, 1, 1))).toBe(true);
    expect(polygonsOverlap(sq(0, 0, 1), sq(5, 5, 1))).toBe(false);
  });
});
