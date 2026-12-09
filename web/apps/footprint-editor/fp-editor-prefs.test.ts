import { describe, expect, it } from 'vitest';
import { defaultFpPrefs, fpOverrideKindFor, fpToolOverrideKind } from './fp-editor-prefs';

describe('Footprint Editor preferences (D15-31)', () => {
  it('uses KiCad 10.0.8 defaults (fp-display.txt, fp-grids.txt, fp-origins.txt, fp-layernames.txt)', () => {
    const p = defaultFpPrefs();
    expect([p.gridStyle, p.gridThickness, p.minGridSpacing, p.snapMode]).toEqual(['dots', 1, 10, 'always']);
    expect([p.cursor, p.alwaysCursor]).toEqual(['small', true]);
    expect([p.invertX, p.invertY]).toEqual([false, false]);
    expect(p.userLayers.count).toBe(4);
    expect([p.grids.grids[p.grids.fast1], p.grids.grids[p.grids.fast2]]).toEqual([0.5, 0.25]);
  });

  it('picks the grid override for what is moved or drawn', () => {
    expect(fpOverrideKindFor(['pad', 'pad'])).toBe('pads');
    expect(fpOverrideKindFor(['fp_text', 'property'])).toBe('text');
    expect(fpOverrideKindFor(['fp_line', 'fp_circle', 'fp_poly'])).toBe('graphics');
    expect(fpOverrideKindFor(['pad', 'fp_line'])).toBeUndefined();
    expect(fpOverrideKindFor(['model'])).toBeUndefined();
    expect(['pad', 'text', 'line', 'arc', 'rect', 'circle', 'poly'].map(fpToolOverrideKind)).toEqual(['pads', 'text', 'graphics', 'graphics', 'graphics', 'graphics', 'graphics']);
    expect(fpToolOverrideKind(null)).toBeUndefined();
  });
});
