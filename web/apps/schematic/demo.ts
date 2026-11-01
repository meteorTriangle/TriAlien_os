// 獨立開啟頁面（沒有 WebOS 殼層）時使用的示範原理圖：兩顆電阻、一個全域標籤與電源符號。
import { SchematicDoc, buildSymbol, newUuid, symPin, symRect } from '@webos/eda-core';
import { SchEditor } from '@webos/sch-tools';

export function demoDocument(): SchematicDoc {
  const doc = SchematicDoc.create({ uuid: newUuid(), title: '示範' });
  const ed = new SchEditor(doc, { projectName: 'demo' });
  const res = buildSymbol({
    name: 'R',
    reference: 'R',
    value: 'R',
    hidePinNumbers: true,
    pinNamesOffset: 0,
    units: [
      { unit: 0, bodyStyle: 1, graphics: [symRect({ x: -1.016, y: 2.54 }, { x: 1.016, y: -2.54 })] },
      { unit: 1, bodyStyle: 1, pins: [symPin({ number: '1', name: '~', at: { x: 0, y: 3.81 }, angle: 270, length: 1.27 }), symPin({ number: '2', name: '~', at: { x: 0, y: -3.81 }, angle: 90, length: 1.27 })] },
    ],
  });
  const r1 = ed.placeSymbol({ libId: 'Device:R', libSymbol: res, at: { x: 76.2, y: 63.5 }, reference: 'R1', value: '10k' });
  const r2 = ed.placeSymbol({ libId: 'Device:R', at: { x: 101.6, y: 63.5 }, reference: 'R2', value: '1k' });
  void r1;
  void r2;
  ed.addWirePath([{ x: 76.2, y: 67.31 }, { x: 76.2, y: 76.2 }, { x: 101.6, y: 76.2 }, { x: 101.6, y: 67.31 }]);
  ed.addLabel({ kind: 'local', text: 'MID', at: { x: 88.9, y: 76.2 } });
  ed.addWirePath([{ x: 76.2, y: 59.69 }, { x: 76.2, y: 50.8 }]);
  ed.addLabel({ kind: 'global', text: 'VIN', at: { x: 76.2, y: 50.8 }, shape: 'input', angle: 90 });
  ed.addPower('GND', { x: 101.6, y: 59.69 });
  ed.history.markSaved();
  return doc;
}
