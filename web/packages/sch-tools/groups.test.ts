import { describe, expect, it } from 'vitest';
import { SList, sym } from '@webos/eda-core';
import { buildGroupNode, expandBusMembers, jumperPeers, matchNetClass, parseGroups, resolveBusAlias } from './groups';

describe('sch-tools groups, jumpers, bus unfold & net classes', () => {
  it('round-trips schematic groups', () => {
    const root = new SList([
      sym('kicad_sch'),
      buildGroupNode({ name: 'PowerStage', id: 'g-1', locked: true, members: ['u1', 'c1'] }),
    ]);
    const parsed = parseGroups(root);
    expect(parsed).toEqual([{ name: 'PowerStage', id: 'g-1', locked: true, members: ['u1', 'c1'] }]);
  });

  it('expands vector buses, group buses and bus aliases', () => {
    expect(expandBusMembers('D[0..3]')).toEqual(['D0', 'D1', 'D2', 'D3']);
    expect(expandBusMembers('D[3..1]')).toEqual(['D3', 'D2', 'D1']);
    expect(expandBusMembers('SPI{MOSI MISO SCK}')).toEqual(['SPI.MOSI', 'SPI.MISO', 'SPI.SCK']);
    expect(resolveBusAlias('I2C1', [{ name: 'I2C1', members: ['SCL', 'SDA'] }])).toEqual(['SCL', 'SDA']);
  });

  it('resolves jumper pin peers and net class patterns', () => {
    expect(jumperPeers([['1', '2'], ['3', '4']], '2')).toEqual(['1', '2']);
    expect(jumperPeers([['1', '2']], '5')).toEqual(['5']);
    const rules = [{ name: 'Power', patterns: ['+*', 'GND'] }, { name: 'Diff', patterns: ['USB_D?'] }];
    expect(matchNetClass('+3V3', rules)).toBe('Power');
    expect(matchNetClass('USB_DP', rules)).toBe('Diff');
    expect(matchNetClass('IO1', rules)).toBe('Default');
  });
});
