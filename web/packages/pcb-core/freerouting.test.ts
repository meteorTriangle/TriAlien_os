import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { exportSpecctraDsn, parseSpecctraSes } from './freerouting';

describe('pcb-core Specctra DSN/SES', () => {
  it('exports DSN and parses SES wires', () => {
    const doc = BoardDoc.create({ copperLayers: 2 });
    const dsn = exportSpecctraDsn(doc.shape(), 'demo');
    expect(dsn).toContain('(pcb "demo.dsn"');
    expect(dsn).toContain('(layer F.Cu (type signal))');

    const ses = '(session "demo.ses" (routes (network_out (net "GND" (wire (path F.Cu 2500 0 0 100000 0))))))';
    const wires = parseSpecctraSes(ses);
    expect(wires).toHaveLength(1);
    expect(wires[0]).toMatchObject({ net: 'GND', layer: 'F.Cu', widthMm: 0.25 });
    expect(wires[0]!.points).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  });
});
