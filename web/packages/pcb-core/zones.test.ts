import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { computeTeardropDims, inspectNets, polygonAreaMm2, summarizeZones } from './zones';

describe('pcb-core zones, teardrops, and net inspector', () => {
  it('computes polygon area, zone summaries, teardrops, and net statistics', () => {
    expect(polygonAreaMm2([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }])).toBeCloseTo(50, 6);
    const td = computeTeardropDims(1.2, 0.25);
    expect(td.lengthMm).toBeCloseTo(0.6, 6);
    expect(td.widthMm).toBeCloseTo(1.2, 6);

    const doc = BoardDoc.create({ copperLayers: 2 });
    doc.addSegment({ start: { x: 0, y: 0 }, end: { x: 12, y: 0 }, width: 0.25, layer: 'F.Cu', net: 'GND' });
    doc.addVia({ at: { x: 12, y: 0 }, size: 0.8, drill: 0.4, net: 'GND' });
    doc.addZone({
      net: 'GND',
      layers: ['B.Cu'],
      outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }],
    });
    const board = doc.shape();
    const nets = inspectNets(board);
    const gnd = nets.find((n) => n.name === 'GND');
    expect(gnd?.trackLengthMm).toBeCloseTo(12, 6);
    expect(gnd?.viaCount).toBe(1);
    const zs = summarizeZones(board);
    expect(zs[0]?.areaMm2).toBeCloseTo(200, 6);
  });
});
