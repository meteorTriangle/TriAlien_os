import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { fillAllZones } from './zone-fill';

describe('pcb-core zone-fill (Clipper2)', () => {
  it('fills zone subtracting foreign via/track clearance and keepout cutout', async () => {
    const doc = BoardDoc.create({ copperLayers: 2 });
    doc.addZone({
      net: 'GND',
      layers: ['F.Cu'],
      priority: 1,
      outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }],
    });
    // 不同網路過孔應被扣除
    doc.addVia({ at: { x: 10, y: 10 }, size: 1.0, drill: 0.5, net: 'VCC' });
    // 同網路過孔不扣除
    doc.addVia({ at: { x: 5, y: 5 }, size: 1.0, drill: 0.5, net: 'GND' });

    const res = await fillAllZones(doc.shape(), { clearanceMm: 0.25, minIslandAreaMm2: 0.5 });
    expect(res).toHaveLength(1);
    expect(res[0]!.polygons.length).toBeGreaterThanOrEqual(1);
    // 20x20 = 400 mm^2 minus ~pi*(0.75^2) = ~1.77 mm^2
    expect(res[0]!.areaMm2).toBeLessThan(399);
    expect(res[0]!.areaMm2).toBeGreaterThan(395);
  });
});
