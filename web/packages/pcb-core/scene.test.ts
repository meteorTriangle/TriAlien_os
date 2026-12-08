// 電路板場景（D15-1）：用 KiCad 10.0.8 存回的 closeup 板（rec-pcb3，fixtures/closeup.kicad_pcb，覆銅已由 KiCad 填充）。
// KiCad 開這塊板時訊息面板是 Pads 5、Vias 3、Track Segments 4、Nets 3、Unrouted 5。
import { describe, expect, it } from 'vitest';
import { BoardDoc, parse } from '@webos/eda-core';
import { fs } from '@webos/eda-core/testing/env';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { boardDrawOrder, buildBoardScene, displayNetName, keepUpright, pcbPalette, viaLayers, zoneHatch } from './scene';

const pal = pcbPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);
const board = BoardDoc.parse(fs.readFileSync(new URL('./fixtures/closeup.kicad_pcb', import.meta.url).pathname, 'utf8')).shape();
const hex = (l: string): string => pal.layers[l]!.hex;

describe('board scene (closeup)', () => {
  it('counts match the KiCad message panel', () => {
    expect(board.footprints.reduce((n, f) => n + f.pads.length, 0)).toBe(5);
    expect(board.vias.length).toBe(3);
    expect(board.tracks.length).toBe(4);
    expect(buildBoardScene(board, { palette: pal }).unrouted).toBe(5);
  });

  it('draws the inner layers between back and front, and the active copper layer last', () => {
    const order = boardDrawOrder(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(order.indexOf('B.Cu')).toBeLessThan(order.indexOf('In2.Cu'));
    expect(order.indexOf('In2.Cu')).toBeLessThan(order.indexOf('In1.Cu'));
    expect(order.indexOf('In1.Cu')).toBeLessThan(order.indexOf('F.Cu'));
    const pads = (active: string): string[] =>
      buildBoardScene(board, { palette: pal, activeLayer: active })
        .prims.filter((p) => p.kind === 'pad' && p.pad.number === '2' && p.pad.type === 'thru_hole')
        .map((p) => p.layer);
    expect(pads('F.Cu').at(-1)).toBe('F.Cu');
    expect(pads('B.Cu').at(-1)).toBe('B.Cu');
    expect(pads('In2.Cu').at(-1)).toBe('In2.Cu');
    expect(pads('F.Cu')).toEqual(expect.arrayContaining(['In1.Cu', 'In2.Cu']));
  });

  it('colours vias like KiCad: through via in the active layer with a via_hole disc; blind via halves', () => {
    const vias = (active: string) => buildBoardScene(board, { palette: pal, activeLayer: active, padClearance: false }).prims.filter((p) => p.layer === 'via');
    const through = (active: string) => vias(active).filter((p) => p.kind === 'circle' && Math.abs(p.c.x - 100) < 1e-6 && Math.abs(p.c.y - 95) < 1e-6);
    expect(through('F.Cu').map((p) => p.color)).toEqual([hex('F.Cu'), pal.viaHole.hex]);
    expect(through('B.Cu').map((p) => p.color)).toEqual([hex('B.Cu'), pal.viaHole.hex]);
    expect(through('F.Cu').map((p) => (p.kind === 'circle' ? p.r : 0))).toEqual([0.4, 0.2]);
    // 盲孔 F.Cu–In1.Cu：B.Cu 作用時外圈仍是 F.Cu（不在範圍內）；上半 F.Cu、下半 In1.Cu
    const blind = vias('B.Cu').filter((p) => (p.kind === 'circle' ? Math.abs(p.c.x - 104) < 1e-6 : p.kind === 'poly' && Math.abs(p.pts[0]!.x - 104) < 0.5));
    expect(blind[0]!.color).toBe(hex('F.Cu'));
    const halves = blind.filter((p) => p.kind === 'poly');
    expect(halves.map((p) => p.color)).toEqual([hex('F.Cu'), hex('In1.Cu')]);
    const upper = halves[0]!;
    expect(upper.kind === 'poly' && Math.max(...upper.pts.map((q) => q.y))).toBeLessThanOrEqual(95 + 1e-9);
  });

  it('draws clearance outlines only on the active layer', () => {
    const outlines = (active: string) => buildBoardScene(board, { palette: pal, activeLayer: active }).prims.filter((p) => p.kind === 'poly' && p.closed && !p.fill && p.node?.head === 'pad');
    // F.Cu：P1 的 SMD 焊盤與 P2 的兩個通孔焊盤；B.Cu：P2 的兩個通孔焊盤與 B1 的兩個焊盤
    expect(outlines('F.Cu').length).toBe(3);
    expect(outlines('B.Cu').length).toBe(4);
    expect(outlines('B.Cu').every((p) => p.layer === 'B.Cu' && p.color === hex('B.Cu'))).toBe(true);
    expect(buildBoardScene(board, { palette: pal, padClearance: false }).prims.some((p) => p.kind === 'poly' && p.node?.head === 'pad')).toBe(false);
  });

  it('puts the pad number above the net name', () => {
    const texts = buildBoardScene(board, { palette: pal }).prims.filter((p) => p.kind === 'text' && p.layer === 'padnum');
    const t = (s: string) => texts.filter((p) => p.kind === 'text' && p.text === s);
    expect(t('N3').length).toBe(3);
    expect(t('GND').length).toBe(1);
    // P1（SMD，0°）：「1」在上、「N3」在下
    const one = t('1').find((p) => p.kind === 'text' && Math.abs(p.at.x - 95) < 0.01)!;
    const n3 = t('N3').find((p) => p.kind === 'text' && Math.abs(p.at.x - 95) < 0.01)!;
    expect(one.kind === 'text' && n3.kind === 'text' && one.at.y < n3.at.y).toBe(true);
    // P2 的 2 號焊盤沒有網路：只有編號
    expect(t('2').length).toBe(2);
  });

  it('fills the zone at 60% and hatches its edge', () => {
    const prims = buildBoardScene(board, { palette: pal }).prims.filter((p) => p.node?.head === 'zone');
    const fill = prims.filter((p) => p.kind === 'poly' && p.fill);
    expect(fill.length).toBeGreaterThan(0);
    expect(fill.every((p) => p.layer === 'B.Cu' && Math.abs(p.alpha - 0.6) < 1e-9)).toBe(true);
    const hatch = prims.filter((p) => p.kind === 'poly' && !p.closed);
    expect(hatch.length).toBeGreaterThan(20);
    for (const h of hatch) if (h.kind === 'poly') expect(h.pts[0]!.x + h.pts[0]!.y).toBeCloseTo(h.pts[1]!.x + h.pts[1]!.y, 9);
  });

  it('ratsnest lines are on top of everything', () => {
    const prims = buildBoardScene(board, { palette: pal }).prims;
    const first = prims.findIndex((p) => p.layer === 'ratsnest');
    expect(prims.slice(first).every((p) => p.layer === 'ratsnest')).toBe(true);
    expect(prims.filter((p) => p.layer === 'ratsnest').length).toBe(5);
    expect(buildBoardScene(board, { palette: pal, objects: { ratsnest: false } }).prims.some((p) => p.layer === 'ratsnest')).toBe(false);
  });

  it('hidden layers are not drawn; footprints on the back can be hidden', () => {
    const s = buildBoardScene(board, { palette: pal, layerVisible: (l) => l !== 'B.Cu' });
    expect(s.prims.some((p) => p.layer === 'B.Cu')).toBe(false);
    const noBack = buildBoardScene(board, { palette: pal, objects: { footprintsBack: false } });
    expect(noBack.prims.some((p) => p.kind === 'text' && p.text === 'B1')).toBe(false);
  });
});

describe('board scene helpers', () => {
  it('via layers', () => {
    const cu = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'];
    expect(viaLayers(board.vias[0]!, cu)).toEqual(cu);
    expect(viaLayers({ ...board.vias[0]!, type: 'buried', layers: ['In2.Cu', 'In1.Cu'] }, cu)).toEqual(['In1.Cu', 'In2.Cu']);
  });

  it('net display names keep only the last sheet path segment', () => {
    expect(displayNetName('/power/VCC')).toBe('VCC');
    expect(displayNetName('GND')).toBe('GND');
    expect(displayNetName('Net-(R1-Pad1)')).toBe('Net-(R1-Pad1)');
  });

  it('keeps footprint text readable', () => {
    const t: Parameters<typeof keepUpright>[0] = { kind: 'text', layer: 'F.SilkS', color: '#fff', alpha: 1, text: 'R1', at: { x: 0, y: 0 }, angle: 180, w: 1, h: 1, thickness: 0.15, bold: false, italic: false, mirror: false, justify: ['left'], knockout: false };
    expect(keepUpright(t)).toMatchObject({ angle: 0, justify: ['left'] });
    // (unlocked yes)：不保持正向
    expect(keepUpright({ ...t, node: parse('(property "Reference" "R1" (at 0 0 180) (unlocked yes))') }).angle).toBe(180);
    expect(keepUpright({ ...t, angle: 270 })).toMatchObject({ angle: 90 });
    expect(keepUpright({ ...t, angle: 90 }).angle).toBe(90);
  });

  it('edge hatch: two short 45° strokes per crossing, full hatch spans the zone', () => {
    const sq = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
    const full = zoneHatch(sq, 1, true);
    expect(full.length).toBe(7);
    const edge = zoneHatch(sq, 1, false);
    expect(edge.length).toBe(14);
    for (const [a, b] of edge) expect(Math.abs(b!.x - a!.x)).toBeLessThanOrEqual(1 + 1e-9);
  });
});
