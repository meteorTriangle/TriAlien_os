import { describe, expect, it } from 'vitest';
import { FootprintDoc } from '@webos/eda-core';
import {
  buildPadstackNode,
  checkFootprint,
  diffFootprint,
  generateCourtyard,
  getJumperPadGroups,
  getNetTiePadGroups,
  isInnerOrPrivateLayer,
  setJumperPadGroups,
  setNetTiePadGroups,
} from './padstack';
import { wizardChip } from './wizards';

describe('fp-editor padstack, net tie, jumper, courtyard & checker', () => {
  it('supports padstack, net-tie groups, jumper pad groups, and inner/private layer check', () => {
    const doc = wizardChip('0603');
    const ps = buildPadstackNode('1', { x: 0, y: 0 }, [
      { layer: 'F.Cu', shape: 'roundrect', size: { x: 1.0, y: 0.8 } },
      { layer: 'In1.Cu', shape: 'circle', size: { x: 0.9, y: 0.9 } },
    ]);
    expect(ps.head).toBe('padstack');
    expect(isInnerOrPrivateLayer('In1.Cu')).toBe(true);
    expect(isInnerOrPrivateLayer('User.1')).toBe(true);
    expect(isInnerOrPrivateLayer('F.Cu')).toBe(false);

    setNetTiePadGroups(doc, ['1,2']);
    expect(getNetTiePadGroups(doc)).toEqual(['1,2']);

    setJumperPadGroups(doc, [['1', '2']]);
    expect(getJumperPadGroups(doc)).toEqual([['1', '2']]);
  });

  it('checks missing courtyard, duplicate pads, and diffs footprints', () => {
    const doc = FootprintDoc.create({ name: 'TestFP' });
    doc.addPad({ number: '1', type: 'thru_hole', shape: 'circle', at: { x: 0, y: 0 }, size: { x: 1.6, y: 1.6 } });
    doc.addPad({ number: '1', type: 'smd', shape: 'rect', at: { x: 2, y: 0 }, size: { x: 1, y: 1 } });
    const issues = checkFootprint(doc);
    expect(issues.some((i) => i.code === 'missing_courtyard')).toBe(true);
    expect(issues.some((i) => i.code === 'duplicate_pad')).toBe(true);
    expect(issues.some((i) => i.code === 'missing_drill')).toBe(true);

    generateCourtyard(doc, 0.25);
    expect(checkFootprint(doc).some((i) => i.code === 'missing_courtyard')).toBe(false);

    const a = wizardChip('0603').shape();
    const b = wizardChip('0805').shape();
    const d = diffFootprint(a, b);
    expect(d.equal).toBe(false);
    expect(d.movedPads).toEqual(['1', '2']);
  });
});
