import { describe, expect, it } from 'vitest';
import { FootprintDoc, padBBox, padGeometry } from '@webos/eda-core';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { boardPalette, expandPadLayers } from './layers';
import { buildScene, copperBeyondHole, pasteMarginOf } from './scene';

const pal = boardPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);

const fpText = (body: string): FootprintDoc =>
  FootprintDoc.parse(`(footprint "T" (version 20260206) (generator "t") (layer "F.Cu")
  (property "Reference" "REF**" (at 0 -3 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "V" (at 0 3 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  ${body})`);

const layersOf = (doc: FootprintDoc, o = {}): string[] => buildScene(doc.shape(), { palette: pal, ...o }).prims.map((p) => `${p.kind}:${p.layer}`);
const bboxOf = (doc: FootprintDoc, kind: string, layer: string): [number, number, number, number] | undefined => {
  const p = buildScene(doc.shape(), { palette: pal, showPadNumbers: false }).prims.find((x) => x.kind === kind && x.layer === layer);
  if (!p || p.kind !== 'pad') return undefined;
  const b = padBBox(p.geom);
  return [b.minX, b.minY, b.maxX, b.maxY].map((v) => Math.round(v * 1000) / 1000) as [number, number, number, number];
};

describe('footprint scene', () => {
  it('expands wildcard pad layers into front/back layers and drops inner copper', () => {
    expect(expandPadLayers(['*.Cu', '*.Mask'])).toEqual(['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask']);
    expect(expandPadLayers(['In1.Cu', 'F.Cu'])).toEqual(['F.Cu']);
  });

  it('padstack front_inner_back: B.Cu and B.Mask use the back shape, inner copper sits between B.Cu and F.Cu (rec-fpstack st-fib)', () => {
    const doc = fpText(`(pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask") (remove_unused_layers no)
      (padstack (mode front_inner_back) (layer "Inner" (shape rect) (size 1.2 1.6)) (layer "B.Cu" (shape roundrect) (size 2 2) (roundrect_rratio 0.15625))))`);
    const prims = buildScene(doc.shape(), { palette: pal, showPadNumbers: false }).prims.filter((p) => p.kind === 'pad');
    expect(prims.map((p) => p.layer)).toEqual(['B.Mask', 'B.Cu', 'Inner', 'F.Mask', 'F.Cu']);
    const shape = (l: string): string => {
      const p = prims.find((x) => x.layer === l);
      return p?.kind === 'pad' ? `${p.geom.shape} ${p.geom.size.x}×${p.geom.size.y}` : '';
    };
    expect([shape('F.Cu'), shape('Inner'), shape('B.Cu')]).toEqual(['circle 1.6×1.6', 'rect 1.2×1.6', 'roundrect 2×2']);
    expect(bboxOf(doc, 'pad', 'B.Mask')).toEqual([3, 1, 5, 3]);
    expect(layersOf(doc, { layerVisible: (l: string) => l !== 'Inner' })).not.toContain('pad:Inner');
    // Normal 模式沒有內層圖元（和 kicad-cli 的 SVG 一致）
    expect(layersOf(fpText('(pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))'))).not.toContain('pad:Inner');
  });

  it('pad numbers follow the long side: tall pads read bottom-to-top (rec-fpwiz2 SOIC 0.6×2.2)', () => {
    const doc = fpText('(pad "1" smd rect (at 0 0) (size 0.6 2.2) (layers "F.Cu"))\n(pad "2" smd rect (at 3 0) (size 2.2 0.6) (layers "F.Cu"))\n(pad "3" smd rect (at 6 0 90) (size 0.6 2.2) (layers "F.Cu"))\n(pad "4" smd rect (at 9 0 180) (size 0.6 2.2) (layers "F.Cu"))');
    const ang = buildScene(doc.shape(), { palette: pal })
      .prims.filter((p) => p.kind === 'text' && p.layer === 'padnum')
      .map((p) => (p.kind === 'text' ? `${p.text}:${p.angle}` : ''));
    expect(ang).toEqual(['1:90', '2:0', '3:0', '4:90']); // 不倒著寫
  });

  it('draws mask and paste beneath copper, silkscreen on top, holes above everything', () => {
    const doc = fpText('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))\n(fp_line (start -1 -1) (end 1 -1) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))');
    const order = layersOf(doc, { showPadNumbers: false });
    const idx = (s: string): number => order.indexOf(s);
    expect(idx('pad:F.Paste')).toBeLessThan(idx('pad:F.Cu'));
    expect(idx('pad:F.Mask')).toBeLessThan(idx('pad:F.Cu'));
    expect(idx('pad:F.Cu')).toBeLessThan(idx('poly:F.SilkS'));
  });

  it('hides layers and object classes', () => {
    const doc = fpText('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask"))');
    expect(layersOf(doc, { layerVisible: (l: string) => l !== 'F.Mask', showPadNumbers: false })).not.toContain('pad:F.Mask');
    expect(layersOf(doc, { showPads: false })).not.toContain('pad:F.Cu');
    expect(layersOf(doc, { showReferences: false }).filter((x) => x.startsWith('text:F.SilkS'))).toHaveLength(0);
  });

  it('keeps ${REFERENCE} unexpanded in the editor view (KiCad 10.0.8 does) but expands for plots', () => {
    const doc = fpText('(fp_text user "${REFERENCE}" (at 0 0 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))');
    const texts = (o: object): string[] => buildScene(doc.shape(), { palette: pal, ...o }).prims.flatMap((p) => (p.kind === 'text' ? [p.text] : []));
    expect(texts({})).toContain('${REFERENCE}');
    expect(texts({ expandTextVars: true })).toContain('REF**');
  });

  it('skips the copper of a non-plated hole unless the pad is larger than the drill', () => {
    const plain = fpText('(pad "" np_thru_hole circle (at 0 0) (size 1 1) (drill 1) (layers "*.Cu" "*.Mask"))');
    expect(layersOf(plain, { showPadNumbers: false })).not.toContain('pad:F.Cu');
    expect(layersOf(plain, { showPadNumbers: false })).toContain('pad:F.Mask');
    expect(copperBeyondHole(plain.shape().pads[0]!)).toBe(false);
    const ring = fpText('(pad "" np_thru_hole circle (at 0 0) (size 1.6 1.6) (drill 1) (layers "*.Cu" "*.Mask"))');
    expect(layersOf(ring, { showPadNumbers: false })).toContain('pad:F.Cu');
  });

  it('applies mask and paste margins only to pads that have a copper layer', () => {
    const doc = fpText(`(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste") (solder_mask_margin 0.1) (solder_paste_margin -0.05))
(pad "" smd rect (at 3 0) (size 1 1) (layers "F.Paste") (solder_paste_margin -0.05))`);
    const prims = buildScene(doc.shape(), { palette: pal, showPadNumbers: false }).prims.filter((p) => p.kind === 'pad');
    const w = (layer: string, i: number): number => {
      const b = padBBox((prims.filter((p) => p.layer === layer)[i] as Extract<(typeof prims)[number], { kind: 'pad' }>).geom);
      return Math.round((b.maxX - b.minX) * 1000) / 1000;
    };
    expect(w('F.Mask', 0)).toBeCloseTo(1.2, 6);
    expect(w('F.Paste', 0)).toBeCloseTo(0.9, 6); // 有銅層：套用邊距
    expect(w('F.Paste', 1)).toBeCloseTo(1, 6); // 只有錫膏層：不套用
  });

  it('computes the paste ratio margin per axis (KiCad: 1.35×1.8 at −0.2 → 0.81×1.08)', () => {
    const doc = fpText('(pad "9" smd rect (at 0 0) (size 1.35 1.8) (layers "F.Cu" "F.Mask" "F.Paste") (solder_paste_margin_ratio -0.2))');
    const pad = doc.shape().pads[0]!;
    const m = pasteMarginOf(pad, doc.shape().node, 0);
    expect(m.x).toBeCloseTo(-0.27, 9);
    expect(m.y).toBeCloseTo(-0.36, 9);
    const b = bboxOf(doc, 'pad', 'F.Paste')!;
    expect(b[2] - b[0]).toBeCloseTo(0.81, 3);
    expect(b[3] - b[1]).toBeCloseTo(1.08, 3);
  });

  it('moves the copper by the drill offset (rotated with the pad) while the hole stays at the pad position', () => {
    const doc = fpText('(pad "1" thru_hole rect (at 0 0 90) (size 1.1 1.8) (drill 0.75 (offset 0 0.4)) (layers "*.Cu" "*.Mask"))');
    const pad = doc.shape().pads[0]!;
    const g = padGeometry(pad);
    // 焊盤轉 90°，(0,0.4) 的位移跟著轉成 (0.4,0)（y 向下、逆時針為正）
    expect(Math.abs(g.at.x)).toBeCloseTo(0.4, 6);
    expect(g.at.y).toBeCloseTo(0, 6);
    const hole = buildScene(doc.shape(), { palette: pal }).prims.find((p) => p.kind === 'hole');
    expect(hole && hole.kind === 'hole' ? hole.at : undefined).toEqual({ x: 0, y: 0 });
  });

  it('draws a start==end three-point arc as a full circle and includes it in the extents', () => {
    const doc = fpText('(fp_arc (start -2 2.5) (mid 7 2.5) (end -2 2.5) (stroke (width 0.12) (type solid)) (layer "F.Fab"))');
    const sc = buildScene(doc.shape(), { palette: pal });
    expect(sc.bbox!.minX).toBeLessThanOrEqual(-2);
    expect(sc.bbox!.maxX).toBeGreaterThanOrEqual(7);
    expect(sc.bbox!.minY).toBeLessThanOrEqual(-2); // 圓心 (2.5,2.5)、半徑 4.5
    expect(sc.bbox!.maxY).toBeGreaterThanOrEqual(7);
  });

  it('draws text boxes: border plus text placed by justification inside the margins', () => {
    const doc = fpText('(fp_text_box "KEEP-OUT" (start -6 -9) (end 6 -4.2) (margins 0.35 0.35 0.35 0.35) (layer "Dwgs.User") (effects (font (size 0.4 0.4) (thickness 0.1)) (justify top)) (border yes) (stroke (width 0.1) (type solid)) (knockout no))');
    const prims = buildScene(doc.shape(), { palette: pal }).prims.filter((p) => p.layer === 'Dwgs.User');
    const border = prims.find((p) => p.kind === 'poly');
    const text = prims.find((p) => p.kind === 'text');
    expect(border && border.kind === 'poly' ? border.pts : []).toHaveLength(4);
    expect(text && text.kind === 'text' ? text.text : '').toBe('KEEP-OUT');
    expect(text && text.kind === 'text' ? text.at.x : NaN).toBeCloseTo(0, 9);
    expect(text && text.kind === 'text' ? text.at.y : NaN).toBeCloseTo(-8.65, 9);
  });
});
