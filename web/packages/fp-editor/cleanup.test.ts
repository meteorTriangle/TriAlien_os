import { describe, expect, it } from 'vitest';
import { FootprintDoc, parse, serialize, type SList } from '@webos/eda-core';
import { cleanupGraphics } from './cleanup';
import { footprintSaveText } from './saveorder';

// 與 rec-fpclean.sh 的測試封裝相同的圖形
const FP = `(footprint "T" (layer "F.Cu")
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (uuid "a"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (uuid "b"))
  (fp_line (start 1 1) (end 1 1) (stroke (width 0.12) (type solid)) (layer "F.SilkS") (uuid "c"))
  (fp_circle (center 0 -2) (end 0 -2) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS") (uuid "d"))
  (fp_line (start -3 2) (end 3 2) (stroke (width 0.1) (type solid)) (layer "F.Fab") (uuid "e"))
  (fp_line (start 3 2) (end 3 5) (stroke (width 0.1) (type solid)) (layer "F.Fab") (uuid "f"))
  (fp_line (start 3 5) (end -3 5) (stroke (width 0.1) (type solid)) (layer "F.Fab") (uuid "g"))
  (fp_line (start -3 5) (end -3 2) (stroke (width 0.1) (type solid)) (layer "F.Fab") (uuid "h"))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
)`;
// rec-fpclean.sh 的完整測試封裝（cl-pads 用：兩個焊盤、蓋到焊盤的銅箔矩形與線）
const FULL = `(footprint "T" (version 20260206) (generator "pcbnew") (generator_version "10.0") (layer "F.Cu")
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (attr through_hole)
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" smd roundrect (at 4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_line (start 1 1) (end 1 1) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_circle (center 0 -2) (end 0 -2) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_line (start -3 2) (end 3 2) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_line (start 3 2) (end 3 5) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_line (start 3 5) (end -3 5) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_line (start -3 5) (end -3 2) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_rect (start -4.5 -1.5) (end -3.5 -0.2) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu"))
  (fp_line (start 4 0) (end 6 0) (stroke (width 0.3) (type solid)) (layer "F.Cu"))
)`;
const flat = (s: string): string => s.replace(/\(uuid "[^"]*"\)/g, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const uuids = (_r: SList, items: SList[]): string[] => items.map((n) => n.text('uuid') ?? n.head);

describe('Cleanup Graphics', () => {
  it('Delete redundant：零長度的線與重複的線（cl-redundant：半徑 0 的圓留著）', () => {
    const r = parse(FP);
    const items = cleanupGraphics(r, { deleteRedundant: true, mergeRects: false });
    // 對話框（cl-redundant-dlg）：Remove duplicated graphic／Segment on F.Silkscreen，Remove zero-size graphic／Segment on F.Silkscreen
    expect(items.map((i) => [i.code, uuids(r, i.items)])).toEqual([
      ['duplicate', ['b']],
      ['null', ['c']],
    ]);
    // 預覽不改檔
    expect(r.children('fp_line').length).toBe(7);
    cleanupGraphics(r, { deleteRedundant: true, mergeRects: false }, true);
    expect(r.lists().map((n) => n.text('uuid') ?? n.head)).toEqual(['layer', 'a', 'd', 'e', 'f', 'g', 'h', 'pad']);
  });
  it('Merge lines into rectangles：方向不一的四條線', () => {
    const r = parse(FP);
    const items = cleanupGraphics(r, { deleteRedundant: false, mergeRects: true }, true);
    expect(items.map((i) => [i.code, uuids(r, i.items)])).toEqual([['rect', ['h', 'e', 'f', 'g']]]);
    const rect = r.child('fp_rect')!;
    expect(rect.child('start')?.items.slice(1)).toEqual([-3, 2]);
    expect(rect.child('end')?.items.slice(1)).toEqual([3, 5]);
    expect(rect.text('layer')).toBe('F.Fab');
    expect(rect.child('stroke')?.num('width')).toBe(0.1);
    expect(r.children('fp_line').map((n) => n.text('uuid'))).toEqual(['a', 'b', 'c']);
  });
  it('Merge overlapping graphics into pads（cl-pads：焊盤變自訂形狀、圖形留著）', () => {
    const d = FootprintDoc.parse(FULL);
    const r = d.root;
    const items = cleanupGraphics(r, { deleteRedundant: false, mergeRects: false, mergePads: true });
    expect(items.map((i) => [i.code, i.items.map((n) => (n.head === 'pad' ? `pad ${n.argText(0)}` : n.head))])).toEqual([
      ['pad', ['fp_rect', 'pad 1']],
      ['pad', ['fp_line', 'pad 2']],
    ]);
    cleanupGraphics(r, { deleteRedundant: false, mergeRects: false, mergePads: true }, true);
    const out = flat(footprintSaveText(d));
    expect(out).toContain('(fp_rect (start -4.5 -1.5) (end -3.5 -0.2) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu"))');
    expect(out).toContain('(fp_line (start 4 0) (end 6 0) (stroke (width 0.3) (type solid)) (layer "F.Cu"))');
    const pads = d.padNodes().map((n) => flat(serialize(n)));
    expect(pads[0]).toBe('(pad "1" smd custom (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (options (clearance outline) (anchor rect)) (primitives (gr_rect (start -0.5 -1.5) (end 0.5 -0.2) (width 0) (fill yes))))');
    expect(pads[1]).toBe(
      '(pad "2" smd custom (at 4 0) (size 1.2 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (thermal_bridge_angle 90) (options (clearance outline) (anchor circle)) (primitives (gr_poly (pts' +
        ' (xy -0.8 -0.3) (xy -0.792031 -0.368685) (xy -0.747499 -0.469541) (xy -0.669541 -0.547499) (xy -0.568685 -0.592031)' +
        ' (xy -0.5 -0.6) (xy 0.5 -0.6) (xy 0.568685 -0.592031) (xy 0.669541 -0.547499) (xy 0.747499 -0.469541)' +
        ' (xy 0.792031 -0.368685) (xy 0.8 -0.3) (xy 0.8 0.3) (xy 0.792031 0.368685) (xy 0.747499 0.469541)' +
        ' (xy 0.669541 0.547499) (xy 0.568685 0.592031) (xy 0.5 0.6) (xy -0.5 0.6) (xy -0.568685 0.592031)' +
        ' (xy -0.669541 0.547499) (xy -0.747499 0.469541) (xy -0.792031 0.368685) (xy -0.8 0.3))' +
        ' (width 0) (fill yes)) (gr_line (start 0 0) (end 2 0) (width 0.3))))',
    );
  });
});
