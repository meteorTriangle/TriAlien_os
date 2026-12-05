import { describe, expect, it } from 'vitest';
import { bgaRowName, wizardBga, wizardChip, wizardDipOrHeader, wizardQuad, wizardSoic } from './wizards';

describe('fp-editor IPC-7351 wizards', () => {
  it('generates 0603 chip, SOIC-8, QFN-48, BGA-16, DIP-8 footprints', () => {
    const r0603 = wizardChip('0603');
    expect(r0603.shape().pads).toHaveLength(2);
    expect(r0603.shape().graphics.some((g) => g.layer === 'F.CrtYd')).toBe(true);

    const soic = wizardSoic({ pins: 8, pitchMm: 1.27, spanMm: 5.4, padLengthMm: 1.55, padWidthMm: 0.6, bodyWidthMm: 3.9, bodyLengthMm: 4.9 });
    expect(soic.shape().pads).toHaveLength(8);

    const qfn = wizardQuad('QFN', { pinsPerSide: 12, pitchMm: 0.5, spanMm: 6.8, padLengthMm: 0.8, padWidthMm: 0.3, bodySizeMm: 7.0, exposedPadMm: 5.1 });
    expect(qfn.shape().pads).toHaveLength(49); // 48 + EP

    const bga = wizardBga({ rows: 4, cols: 4, pitchMm: 0.8, ballPadMm: 0.4, bodyWidthMm: 4, bodyHeightMm: 4 });
    expect(bga.shape().pads.map((p) => p.number)).toContain('D4');
    expect(bgaRowName(0)).toBe('A');
    expect(bgaRowName(20)).toBe('AA');

    const dip = wizardDipOrHeader('DIP', { rows: 4, cols: 2 });
    expect(dip.shape().pads).toHaveLength(8);
  });
});
