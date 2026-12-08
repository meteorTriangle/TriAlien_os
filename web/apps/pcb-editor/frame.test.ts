// PCB 編輯器框架的資料（15-B）：與 KiCad 10.0.8 錄到的 Appearance、作用層下拉、Track 下拉、訊息面板比對。
import { describe, expect, it } from 'vitest';
import { BoardDoc, parse } from '@webos/eda-core';
import { corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import { buildBoardScene, pcbPalette } from '@webos/pcb-core';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { boardMessage, boardPaper, drawingSheetPrims, layerSelectorLabel, pcbLayerRows, predefinedSizes, trackWidthChoices, viaChoices } from './frame';

const pal = pcbPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);
const closeup = BoardDoc.parse(fs.readFileSync(new URL('../../packages/pcb-core/fixtures/closeup.kicad_pcb', import.meta.url).pathname, 'utf8')).shape();
const root = corpusRoot();
const demo = (name: string) => BoardDoc.parse(fs.readFileSync(path.join(root!, 'demos', name, `${name}.kicad_pcb`), 'utf8')).shape();

describe('pcb editor frame data', () => {
  it('lists the layers like the Appearance panel (rec-pcb3 closeup)', () => {
    const rows = pcbLayerRows(closeup);
    expect(rows.map((r) => r.name)).toEqual([
      'F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu', 'F.Adhesive', 'B.Adhesive', 'F.Paste', 'B.Paste', 'F.Silkscreen', 'B.Silkscreen', 'F.Mask', 'B.Mask',
      'User.Drawings', 'User.Comments', 'User.Eco1', 'User.Eco2', 'Edge.Cuts', 'Margin', 'F.Courtyard', 'B.Courtyard', 'F.Fab', 'B.Fab',
    ]);
    const labels = rows.map((r) => layerSelectorLabel(r, closeup.copperLayers));
    expect(labels.slice(0, 4)).toEqual(['F.Cu (PgUp)', 'In1.Cu', 'In2.Cu', 'B.Cu (PgDn)']);
  });

  it('formats the Track drop-down like KiCad (pic_programmer: [0.5, 0.4, 0.5])', () => {
    expect(trackWidthChoices(predefinedSizes({ board: { design_settings: { track_widths: [0.5, 0.4, 0.5] } } }))).toEqual([
      'Track: use netclass width',
      'Track: 0.400 mm (15.75 mils)',
      'Track: 0.500 mm (19.69 mils)',
      '---',
      'Edit Pre-defined Sizes...',
    ]);
    // rec-pcb4：專案檔 track_widths [0, 0.25, 0.4]、via_dimensions [0/0, 0.6/0.3, 0.8/0.4]
    const s = predefinedSizes({ board: { design_settings: { track_widths: [0, 0.25, 0.4], via_dimensions: [{ diameter: 0, drill: 0 }, { diameter: 0.6, drill: 0.3 }, { diameter: 0.8, drill: 0.4 }] } } });
    expect(trackWidthChoices(s).slice(0, 3)).toEqual(['Track: use netclass width', 'Track: 0.250 mm (9.84 mils)', 'Track: 0.400 mm (15.75 mils)']);
    expect(viaChoices(s).slice(0, 3)).toEqual(['Via: use netclass sizes', 'Via: 0.600 / 0.300 mm (23.62 / 11.81 mils)', 'Via: 0.800 / 0.400 mm (31.50 / 15.75 mils)']);
    // pic_programmer 的過孔清單只有一筆（第 0 筆不列）
    expect(viaChoices(predefinedSizes({ board: { design_settings: { via_dimensions: [{ diameter: 1.6, drill: 0.6 }] } } }))).toEqual(['Via: use netclass sizes', '---', 'Edit Pre-defined Sizes...']);
  });

  it('message panel of the closeup board (rec-pcb3: Pads 5, Vias 3, Track Segments 4, Nets 3, Unrouted 5)', () => {
    expect(boardMessage(closeup, buildBoardScene(closeup, { palette: pal }).unrouted)).toEqual([
      ['Pads', '5'],
      ['Vias', '3'],
      ['Track Segments', '4'],
      ['Nets', '3'],
      ['Unrouted', '5'],
    ]);
  });

  it('lays out the drawing sheet on the board paper with the title block variables', () => {
    expect(boardPaper(parse('(kicad_pcb (paper "A3"))'))).toEqual([420, 297]);
    expect(boardPaper(parse('(kicad_pcb (paper "A4" portrait))'))).toEqual([210, 297]);
    expect(boardPaper(parse('(kicad_pcb (paper "User" 100 80))'))).toEqual([100, 80]);
    const r = parse('(kicad_pcb (paper "A4") (title_block (title "Demo") (rev "B")))');
    const prims = drawingSheetPrims(r, 'demo.kicad_pcb', new Map([['TITLE', 'Demo'], ['REVISION', 'B']]), { hex: '#c872ab', alpha: 1 });
    const texts = prims.flatMap((p) => (p.kind === 'text' ? [p.text] : []));
    expect(texts).toEqual(expect.arrayContaining(['File: demo.kicad_pcb', 'Size: A4', 'Id: 1/1']));
    expect(texts.some((t) => t.includes('Demo'))).toBe(true);
    // 外框：A4 的頁邊 10 mm
    const xs = prims.flatMap((p) => (p.kind === 'poly' ? p.pts.map((q) => q.x) : []));
    expect(Math.min(...xs)).toBeCloseTo(10);
    expect(Math.max(...xs)).toBeCloseTo(287);
    expect(prims.every((p) => p.layer === 'worksheet')).toBe(true);
  });

  // KiCad 10.0.8 開啟示範板時的訊息面板（rec-pcb.sh 的截圖）
  const recorded: [string, string[], string[]][] = [
    ['pic_programmer', ['247', '6', '370', '111', '0'], ['top_layer (PgUp)', 'bottom_layer (PgDn)']],
    ['video', ['2118', '808', '7932', '588', '0'], ['top_copper (PgUp)', 'In1.Cu', 'In2.Cu', 'B.Cu (PgDn)']],
    ['microwave', ['8', '0', '0', '0', '0'], []],
  ];
  for (const [name, values, layers] of recorded) {
    it.skipIf(!root)(`message panel and layer names of ${name}`, () => {
      const b = demo(name);
      expect(boardMessage(b, buildBoardScene(b, { palette: pal }).unrouted).map(([, v]) => v)).toEqual(values);
      if (layers.length) expect(pcbLayerRows(b).slice(0, layers.length).map((r) => layerSelectorLabel(r, b.copperLayers))).toEqual(layers);
    });
  }
});
