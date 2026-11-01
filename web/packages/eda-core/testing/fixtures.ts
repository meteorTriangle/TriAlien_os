import type { SList } from '../sexpr/types';
import { BoardDoc } from '../model/board';
import { FootprintDoc } from '../model/footprint';
import { SchematicDoc } from '../model/schematic';
import { SymbolLibDoc, buildSymbol, symPin, symPolyline, symRect, symText } from '../model/symbol';

export const ROOT_UUID = '11111111-1111-4111-8111-111111111111';

/** 從零建立的符號庫：`RES`（2 腳）與 `IC4`（4 腳，含電源腳）。 */
export function demoSymbolLib(): SymbolLibDoc {
  const lib = SymbolLibDoc.create();
  lib.addSymbol(
    buildSymbol({
      name: 'RES',
      reference: 'R',
      value: 'RES',
      footprint: 'Demo:R_0603',
      keywords: 'resistor',
      hidePinNumbers: true,
      pinNamesOffset: 0,
      units: [
        { unit: 0, bodyStyle: 1, graphics: [symRect({ x: -1.016, y: 2.54 }, { x: 1.016, y: -2.54 })] },
        { unit: 1, bodyStyle: 1, pins: [symPin({ number: '1', name: '~', at: { x: 0, y: 3.81 }, angle: 270, length: 1.27 }), symPin({ number: '2', name: '~', at: { x: 0, y: -3.81 }, angle: 90, length: 1.27 })] },
      ],
    }),
  );
  lib.addSymbol(
    buildSymbol({
      name: 'IC4',
      reference: 'U',
      value: 'IC4',
      units: [
        { unit: 1, bodyStyle: 1, graphics: [symRect({ x: -5.08, y: 5.08 }, { x: 5.08, y: -5.08 }), symText('IC4', { x: 0, y: 0 }), symPolyline([{ x: -5.08, y: 2.54 }, { x: -4, y: 2.54 }])] },
        {
          unit: 1,
          bodyStyle: 1,
          pins: [
            symPin({ number: '1', name: 'IN', type: 'input', at: { x: -7.62, y: 2.54 }, angle: 0 }),
            symPin({ number: '2', name: 'OUT', type: 'output', at: { x: 7.62, y: 2.54 }, angle: 180 }),
            symPin({ number: '3', name: 'GND', type: 'power_in', at: { x: 0, y: -7.62 }, angle: 90 }),
            symPin({ number: '4', name: 'VCC', type: 'power_in', at: { x: 0, y: 7.62 }, angle: 270 }),
          ],
        },
      ],
    }),
  );
  lib.addSymbol(buildSymbol({ name: 'GNDPWR', power: 'global', reference: '#PWR', value: 'GND', units: [{ unit: 1, bodyStyle: 1, pins: [symPin({ number: '1', name: 'GND', type: 'power_in', at: { x: 0, y: 0 }, angle: 270, length: 0, hidden: true })] }] }));
  return lib;
}

export function demoFootprint(): FootprintDoc {
  const fp = FootprintDoc.create({ name: 'R_0603', descr: 'Resistor 0603', tags: 'resistor', attr: ['smd'], reference: 'REF**', value: 'R_0603' });
  fp.addPad({ number: '1', type: 'smd', shape: 'roundrect', at: { x: -0.825, y: 0 }, size: { x: 0.8, y: 0.95 }, roundrectRatio: 0.25 });
  fp.addPad({ number: '2', type: 'smd', shape: 'roundrect', at: { x: 0.825, y: 0 }, size: { x: 0.8, y: 0.95 }, roundrectRatio: 0.25 });
  fp.addRect({ x: -1.48, y: -0.73 }, { x: 1.48, y: 0.73 }, { layer: 'F.CrtYd', width: 0.05 });
  fp.addLine({ x: -0.24, y: -0.52 }, { x: 0.24, y: -0.52 }, { layer: 'F.SilkS', width: 0.12 });
  fp.addText({ text: '${REFERENCE}', at: { x: 0, y: 0 }, layer: 'F.Fab', size: 0.4 });
  fp.addModel('${KICAD10_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.step');
  return fp;
}

/** 兩顆 RES 與一顆 IC4 以導線、標籤、電源符號連成：R1.1–IN、OUT–R2.1、GND。 */
export function demoSchematic(lib: SymbolLibDoc, project = 'demo'): SchematicDoc {
  const sch = SchematicDoc.create({ uuid: ROOT_UUID, title: 'Demo', paper: 'A4' });
  const res = lib.resolve('RES')!;
  const ic = lib.resolve('IC4')!;
  const gnd = lib.resolve('GNDPWR')!;
  sch.addSymbol({ libId: 'Demo:RES', libSymbol: res, at: { x: 50.8, y: 50.8 }, reference: 'R1', value: '10k', footprint: 'Demo:R_0603', project });
  sch.addSymbol({ libId: 'Demo:IC4', libSymbol: ic, at: { x: 101.6, y: 50.8 }, reference: 'U1', project });
  sch.addSymbol({ libId: 'Demo:RES', libSymbol: res, at: { x: 152.4, y: 50.8 }, reference: 'R2', value: '1k', angle: 90, project });
  sch.addSymbol({ libId: 'Demo:GNDPWR', libSymbol: gnd, at: { x: 101.6, y: 66.04 }, reference: '#PWR01', project });
  // R1.1 → 全域標籤 VIN；R1.2 → U1.IN（區域標籤 SIG）
  sch.addWire({ x: 50.8, y: 46.99 }, { x: 50.8, y: 40 });
  sch.addGlobalLabel('VIN', 'input', { x: 50.8, y: 40 }, 90);
  sch.addWire({ x: 50.8, y: 54.61 }, { x: 50.8, y: 60.96 });
  sch.addWire({ x: 50.8, y: 60.96 }, { x: 86, y: 60.96 });
  sch.addWire({ x: 86, y: 60.96 }, { x: 86, y: 48.26 });
  sch.addWire({ x: 86, y: 48.26 }, { x: 93.98, y: 48.26 });
  sch.addLabel('SIG', { x: 70, y: 60.96 });
  sch.addJunction({ x: 70, y: 60.96 });
  // U1.OUT → R2.1（無名稱 → 自動命名）；U1.GND → 電源符號
  sch.addWire({ x: 109.22, y: 48.26 }, { x: 112, y: 48.26 });
  sch.addWire({ x: 112, y: 48.26 }, { x: 112, y: 50.8 });
  sch.addWire({ x: 112, y: 50.8 }, { x: 148.59, y: 50.8 });
  sch.addWire({ x: 101.6, y: 58.42 }, { x: 101.6, y: 66.04 });
  sch.addNoConnect({ x: 156.21, y: 50.8 });
  sch.addText('demo', { x: 20, y: 20 });
  return sch;
}

export function demoBoard(fp: FootprintDoc): BoardDoc {
  const b = BoardDoc.create({ title: 'Demo board', copperLayers: 2 });
  b.addBoardRect({ x: 100, y: 100 }, { x: 130, y: 120 });
  const def: SList = fp.root;
  b.placeFootprint(def, { at: { x: 110, y: 110 }, reference: 'R1', nets: { '1': 'SIG', '2': 'GND' } });
  b.placeFootprint(def, { at: { x: 110, y: 115 }, reference: 'R2', nets: { '1': 'SIG', '2': 'GND' } });
  // R3 故意不連線：兩個 net 各產生一條飛線
  b.placeFootprint(def, { at: { x: 122, y: 110 }, angle: 90, reference: 'R3', nets: { '1': 'SIG', '2': 'GND' } });
  b.addSegment({ start: { x: 109.175, y: 110 }, end: { x: 109.175, y: 115 }, width: 0.25, layer: 'F.Cu', net: 'SIG' });
  b.addSegment({ start: { x: 110.825, y: 110 }, end: { x: 110.825, y: 112.5 }, width: 0.25, layer: 'F.Cu', net: 'GND' });
  b.addSegment({ start: { x: 110.825, y: 112.5 }, end: { x: 110.825, y: 115 }, width: 0.25, layer: 'F.Cu', net: 'GND' });
  b.addVia({ at: { x: 110.825, y: 112.5 }, size: 0.8, drill: 0.4, net: 'GND' });
  b.addText({ text: 'DEMO', at: { x: 115, y: 105 }, layer: 'F.SilkS' });
  b.addZone({ net: 'GND', layers: ['B.Cu'], outline: [{ x: 101, y: 101 }, { x: 129, y: 101 }, { x: 129, y: 119 }, { x: 101, y: 119 }] });
  return b;
}
