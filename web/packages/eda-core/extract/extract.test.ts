import { describe, expect, it } from 'vitest';
import {
  BoardDoc, applyT, chainLoops, copperish, extractBoard, extractFootprint, extractSymbol, footprintBBox, footprintTransform, graphicBBox, outlineFromGraphics, padGeometry, parse, pinOutward, pinPosition, pt, ptsOf, readFill, readGraphic,
  readLayers, readNetName, readNetTable, readPad, readStroke, readTextStyle, symbolBBox, symbolItems, symbolTransform,
} from '../index';
import { demoBoard, demoFootprint, demoSymbolLib } from '../testing/fixtures';

describe('common readers', () => {
  it('stroke, fill, text style, points', () => {
    const n = parse('(x (start 1 2) (stroke (width 0.2) (type dash) (color 1 2 3 4)) (fill (type background)) (pts (xy 0 0) (xy 1 1)))');
    expect(readStroke(n)).toEqual({ width: 0.2, type: 'dash', color: [1, 2, 3, 4] });
    expect(readStroke(parse('(x (width 0.3))'))).toEqual({ width: 0.3, type: 'default' });
    expect(readFill(n)).toBe('background');
    expect(readFill(parse('(x (fill yes))'))).toBe('outline');
    expect(readFill(parse('(x (fill solid))'))).toBe('outline');
    expect(readFill(parse('(x (fill no))'))).toBe('none');
    expect(readFill(parse('(x)'))).toBe('none');
    expect(pt(n, 'start')).toEqual({ x: 1, y: 2 });
    expect(pt(undefined, 'a')).toEqual({ x: 0, y: 0 });
    expect(ptsOf(n)).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    const ts = readTextStyle(parse('(effects (font (size 2 3) (bold yes) (italic yes)) (justify left mirror) (hide yes))'));
    // (size 高 寬)（kicad-cli 實測）
    expect(ts).toMatchObject({ w: 3, h: 2, bold: true, italic: true, justify: ['left'], hidden: true, mirror: true });
    expect(readTextStyle(undefined).hidden).toBe(false);
  });
});

describe('symbol extraction', () => {
  const lib = demoSymbolLib();

  it('extracts pins, graphics, properties and unit/body-style filters', () => {
    const s = extractSymbol(lib.symbolNode('IC4')!);
    expect(s).toMatchObject({ name: 'IC4', unitCount: 1, bodyStyleCount: 1, power: 'none' });
    expect(s.properties.get('Reference')).toBe('U');
    const p = s.pins[0]!;
    expect(p).toMatchObject({ number: '1', name: 'IN', type: 'input', shape: 'line', at: { x: -7.62, y: 2.54 }, angle: 0, length: 2.54 });
    expect(symbolItems(s, 1, 1).pins.length).toBe(4);
    expect(symbolItems(s, 2, 1).pins.length).toBe(0);
    expect(symbolItems(s, 0, 0).pins.length).toBe(4);
    expect(s.graphics.map((g) => g.kind).sort()).toEqual(['polyline', 'rect', 'text']);
    const bb = symbolBBox(s);
    expect(bb.minX).toBe(-7.62);
    expect(bb.maxX).toBe(7.62);
  });

  it('multi-unit, de Morgan, alternates, power, unit names and all graphic kinds', () => {
    const s = extractSymbol(
      parse(`(symbol "M" (power local) (pin_names (offset 0.5) (hide yes)) (pin_numbers (hide yes))
        (symbol "M_0_1" (circle (center 0 0) (radius 2) (stroke (width 0) (type default)) (fill (type none)))
          (arc (start 1 0) (mid 0 1) (end -1 0) (stroke (width 0) (type default)) (fill (type none)))
          (bezier (pts (xy 0 0) (xy 1 1) (xy 2 1) (xy 3 0)) (stroke (width 0) (type default)) (fill (type none)))
          (text_box "hi" (at 1 1 0) (size 1 1) (effects (font (size 1 1)))))
        (symbol "M_1_1" (unit_name "A") (pin input line (at 0 0 0) (length 1) (name "A") (number "1") (alternate "ALT" output inverted)))
        (symbol "M_2_2" (pin output line (at 0 0 90) (length 1) hide (name "B") (number "2"))))`),
    );
    expect(s).toMatchObject({ power: 'local', unitCount: 2, bodyStyleCount: 2, pinNamesOffset: 0.5, pinNamesHidden: true, pinNumbersHidden: true });
    expect(s.unitNames.get(1)).toBe('A');
    expect(s.pins[0]!.alternates).toEqual([{ name: 'ALT', type: 'output', shape: 'inverted' }]);
    expect(s.pins[1]!.hidden).toBe(true);
    expect(symbolItems(s, 1, 1).pins.map((p) => p.number)).toEqual(['1']);
    expect(symbolItems(s, 2, 2).pins.map((p) => p.number)).toEqual(['2']);
    expect(symbolItems(s, 1, 2).pins.length).toBe(0);
    expect(symbolItems(s, 2, 1).graphics.length).toBe(4);
    expect(s.graphics.map((g) => g.kind)).toEqual(['circle', 'arc', 'bezier', 'textbox']);
    expect(symbolBBox(s).maxX).toBeGreaterThanOrEqual(3);
  });

  it('transforms: y flip, rotation, mirror applied after rotation; pin positions and outward direction', () => {
    const s = extractSymbol(lib.symbolNode('IC4')!);
    const pin = s.pins[0]!; // (-7.62, 2.54), angle 0
    expect(pinPosition(pin, symbolTransform({ x: 100, y: 100 }))).toEqual({ x: 92.38, y: 97.46 });
    const r90 = pinPosition(pin, symbolTransform({ x: 100, y: 100 }, 90));
    expect(r90.x).toBeCloseTo(100 - 2.54, 9);
    expect(r90.y).toBeCloseTo(100 + 7.62, 9);
    expect(pinPosition(pin, symbolTransform({ x: 0, y: 0 }, 0, 'y')).x).toBe(7.62);
    expect(pinPosition(pin, symbolTransform({ x: 0, y: 0 }, 0, 'x')).y).toBe(2.54);
    expect(pinPosition(pin, symbolTransform({ x: 0, y: 0 }, 0, 'xy'))).toEqual({ x: 7.62, y: 2.54 });
    const o = pinOutward(pin, symbolTransform({ x: 0, y: 0 }));
    expect(o.x).toBeCloseTo(-1, 9); // 腳朝本體在 +x，導線從左邊接入
    expect(o.y).toBeCloseTo(0, 9);
    expect(applyT(symbolTransform({ x: 1, y: 1 }), { x: 1, y: 1 })).toEqual({ x: 2, y: 0 });
  });
});

describe('footprint extraction', () => {
  it('reads pads, graphics, drills and models from a footprint', () => {
    const fp = extractFootprint(
      parse(`(footprint "F" (layer "B.Cu") (at 10 20 90) (descr "d") (tags "t") (attr through_hole)
        (property "Reference" "R1" (at 0 0 0) (layer "F.SilkS")) (property "Value" "V" (at 0 0 0) (layer "F.Fab"))
        (fp_text reference "R9" (at 0 0) (layer "F.SilkS")) (fp_text user "hello" (at 1 1 0) (layer "F.Fab") (effects (font (size 1 1)) (justify mirror)))
        (fp_line (start 0 0) (end 1 1) (stroke (width 0.1) (type solid)) (layer "F.SilkS"))
        (fp_circle (center 0 0) (end 1 0) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
        (fp_arc (start 1 0) (mid 0 1) (end -1 0) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
        (fp_poly (pts (xy 0 0) (xy 1 0) (xy 0 1)) (stroke (width 0.1) (type solid)) (fill yes) (layer "F.Fab"))
        (fp_curve (pts (xy 0 0) (xy 1 1) (xy 2 1) (xy 3 0)) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
        (pad "1" thru_hole oval (at 1 2 45) (size 2 1) (drill oval 1 0.5 (offset 0.1 0)) (layers "*.Cu" "*.Mask") (net "N") (pinfunction "f") (pintype "passive") (rect_delta 0.1 0))
        (pad "2" np_thru_hole circle (at 0 0) (size 1) (drill 1) (layers "*.Cu"))
        (model "m.step" (offset (xyz 1 2 3)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 90))))`),
    );
    expect(fp).toMatchObject({ name: 'F', layer: 'B.Cu', at: { x: 10, y: 20 }, angle: 90, reference: 'R9', value: 'V', descr: 'd', tags: 't', attr: ['through_hole'] });
    expect(fp.graphics.map((g) => g.kind)).toEqual(['text', 'line', 'circle', 'arc', 'poly', 'bezier']);
    const text = fp.graphics[0]!;
    expect(text.kind === 'text' && text.mirrored).toBe(true);
    const p = fp.pads[0]!;
    expect(p).toMatchObject({ number: '1', type: 'thru_hole', shape: 'oval', angle: 45, net: 'N', pinFunction: 'f', rectDelta: { x: 0.1, y: 0 } });
    expect(p.drill).toEqual({ oval: true, x: 1, y: 0.5, offset: { x: 0.1, y: 0 } });
    expect(fp.pads[1]!.drill).toEqual({ oval: false, x: 1, y: 1, offset: undefined });
    expect(fp.models[0]).toEqual({ path: 'm.step', offset: [1, 2, 3], scale: [1, 1, 1], rotate: [0, 0, 90] });
    const g = padGeometry(p);
    expect(g.rotation).toBe(45);
    const gb = padGeometry(p, { x: 10, y: 20 }, 90, true);
    expect(gb.rotation).toBe(45);
    // 本地 (1,2) 旋轉 90° → (2,-1)；`at` 是鑽孔中心，銅形狀再加上 drill offset (0.1,0) 隨焊盤旋轉 45°
    expect(gb.at.x).toBeCloseTo(10 + 2 + 0.1 * Math.SQRT1_2, 9);
    expect(gb.at.y).toBeCloseTo(20 - 1 - 0.1 * Math.SQRT1_2, 9); // 與 (1,2)→(2,-1) 同一個旋轉方向：(0.1,0) → (0.0707,-0.0707)
    const bb = footprintBBox(fp);
    expect(bb.maxX).toBeGreaterThan(1);
    expect(footprintBBox(fp, (l) => l === 'nothing').minX).toBeLessThan(5);
    expect(copperish('*.Cu')).toBe(true);
    expect(copperish('F.SilkS')).toBe(false);
  });

  it('readPad handles custom pads with primitives and older net syntax', () => {
    const pad = readPad(parse('(pad "1" smd custom (at 0 0) (size 1 1) (layers "F.Cu") (net 3 "VCC") (options (clearance outline) (anchor rect)) (primitives (gr_poly (pts (xy 0 0) (xy 1 0) (xy 0 1)) (width 0) (fill yes)) (gr_line (start 0 0) (end 1 1) (width 0.2)) (gr_rect (start 0 0) (end 1 1) (width 0) (fill yes)) (gr_circle (center 0 0) (end 1 0) (width 0.1)) (gr_arc (start 1 0) (mid 0 1) (end -1 0) (width 0.1))))'), new Map([[3, 'VCC']]));
    expect(pad.net).toBe('VCC');
    expect(pad.anchor).toBe('rect');
    expect(pad.primitives!.map((p) => p.kind)).toEqual(['poly', 'line', 'rect', 'circle', 'arc']);
    expect(readNetName(parse('(x (net 3))'), new Map([[3, 'T']]))).toBe('T');
    expect(readNetName(parse('(x)'))).toBeUndefined();
    expect(readGraphic(parse('(unknown_thing)'))).toBeUndefined();
  });

  it('transform helpers and bounding boxes', () => {
    const t = footprintTransform({ x: 10, y: 10 }, 90);
    expect(applyT(t, { x: 1, y: 0 })).toEqual({ x: 10, y: 9 });
    const f = footprintTransform({ x: 0, y: 0 }, 0, true);
    expect(applyT(f, { x: 1, y: 2 })).toEqual({ x: -1, y: 2 });
    const fp = extractFootprint(demoFootprint().root);
    const gl = fp.graphics.find((g) => g.kind === 'line')!;
    const bb = graphicBBox(gl);
    expect(bb.maxY).toBeCloseTo(-0.52 + 0.06, 9);
    expect(graphicBBox(fp.graphics.find((g) => g.kind === 'rect')!).minX).toBeCloseTo(-1.48 - 0.025, 9);
  });
});

describe('board extraction', () => {
  it('layers, net table, loops and outlines', () => {
    const root = parse('(kicad_pcb (layers (0 "F.Cu" signal) (31 "F.CrtYd" user "F.Courtyard")) (net 0 "") (net 2 "X"))');
    expect(readLayers(root)).toEqual([{ id: 0, name: 'F.Cu', type: 'signal', userName: undefined }, { id: 31, name: 'F.CrtYd', type: 'user', userName: 'F.Courtyard' }]);
    expect(readNetTable(root)).toEqual([{ code: 0, name: '' }, { code: 2, name: 'X' }]);
    expect(readLayers(parse('(kicad_pcb)'))).toEqual([]);
    const loops = chainLoops([[{ x: 0, y: 0 }, { x: 1, y: 0 }], [{ x: 1, y: 1 }, { x: 1, y: 0 }], [{ x: 1, y: 1 }, { x: 0, y: 1 }], [{ x: 0, y: 1 }, { x: 0, y: 0 }], [{ x: 5, y: 5 }, { x: 6, y: 5 }]]);
    expect(loops.length).toBe(2);
    expect(loops.find((l) => l.length >= 5)!.length).toBe(5);
    expect(chainLoops([])).toEqual([]);
  });

  it('outlineFromGraphics assembles Edge.Cuts shapes only', () => {
    const b = BoardDoc.create();
    b.addRect({ x: 0, y: 0 }, { x: 10, y: 10 }, { layer: 'Edge.Cuts' });
    b.addCircle({ x: 5, y: 5 }, { x: 6, y: 5 }, { layer: 'Edge.Cuts' });
    b.addLine({ x: 20, y: 0 }, { x: 30, y: 0 }, { layer: 'F.SilkS' });
    b.addPoly([{ x: 40, y: 0 }, { x: 41, y: 0 }, { x: 40, y: 1 }], { layer: 'Edge.Cuts' });
    const loops = extractBoard(b.root).outline;
    expect(loops.length).toBe(3);
    expect(outlineFromGraphics(extractBoard(b.root).graphics, 'F.SilkS').length).toBe(1);
    expect(outlineFromGraphics(extractBoard(b.root).graphics, 'B.Cu').length).toBe(0);
  });

  it('extractBoard collects everything with bounding box', () => {
    const s = extractBoard(demoBoard(demoFootprint()).root);
    expect(s.footprints[2]!.angle).toBe(90);
    expect(s.footprints[0]!.pads[0]!.copperLayers).toEqual(['F.Cu']);
    expect(s.footprints[0]!.flipped).toBe(false);
    expect(s.tracks[0]).toMatchObject({ kind: 'segment', layer: 'F.Cu', net: 'SIG' });
    expect(s.vias[0]).toMatchObject({ size: 0.8, drill: 0.4, layers: ['F.Cu', 'B.Cu'], type: 'through' });
    expect(s.bbox.minX).toBe(99.975);
    expect(s.bbox.maxX).toBe(130.025);
    expect(extractBoard(parse('(kicad_pcb)')).bbox).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
    // 通孔焊盤展開 *.Cu；NPTH 沒有銅層
    const b = BoardDoc.parse('(kicad_pcb (layers (0 "F.Cu" signal) (4 "In1.Cu" signal) (2 "B.Cu" signal)) (footprint "x" (layer "B.Cu") (at 0 0) (pad "1" thru_hole circle (at 0 0) (size 1 1) (drill 0.5) (layers "*.Cu")) (pad "2" np_thru_hole circle (at 3 0) (size 1 1) (drill 1) (layers "*.Mask")) (pad "3" smd rect (at 6 0) (size 1 1) (layers "F&B.Cu"))))');
    const fp = b.shape().footprints[0]!;
    expect(fp.flipped).toBe(true);
    expect(fp.pads.map((p) => p.copperLayers)).toEqual([['F.Cu', 'In1.Cu', 'B.Cu'], [], ['F.Cu', 'B.Cu']]);
    const via = BoardDoc.parse('(kicad_pcb (via micro (at 0 0) (size 0.3) (drill 0.1) (layers "F.Cu" "In1.Cu")) (via blind (at 0 0) (size 0.3) (drill 0.1) (layers "F.Cu" "In1.Cu")) (via (at 0 0) (size 0.3) (drill 0.1) (layers "F.Cu" "B.Cu")))').shape().vias;
    expect(via.map((v) => v.type)).toEqual(['micro', 'blind', 'through']);
  });
});
