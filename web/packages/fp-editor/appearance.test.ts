import { describe, expect, it } from 'vitest';
import { LAYER_PRESETS, applyLayerPreset, defaultAppearance, matchingPreset, normalizeAppearance } from './appearance';

describe('footprint editor appearance state', () => {
  it('starts with everything visible and F.Silkscreen active', () => {
    const d = defaultAppearance();
    expect(Object.values(d.layers).every(Boolean)).toBe(true);
    expect(Object.values(d.objects).every(Boolean)).toBe(true);
    expect(d.active).toBe('F.SilkS');
    expect(d.inactive).toBe('normal');
    expect(matchingPreset(d)).toBe('All Layers');
  });

  it('lists the presets in the same order as KiCad', () => {
    expect(LAYER_PRESETS.map((p) => p.name)).toEqual(['All Copper Layers', 'All Layers', 'Back Assembly View', 'Back Layers', 'Front Assembly View', 'Front Layers', 'Inner Copper Layers', 'No Layers']);
  });

  it('applies a preset: other layers hide, the active layer moves to a visible one, back views flip', () => {
    const d = defaultAppearance();
    expect(applyLayerPreset(d, 'Back Assembly View')).toBe(true);
    expect(d.layers['F.SilkS']).toBe(false);
    expect(d.layers['B.SilkS']).toBe(true);
    expect(d.flip).toBe(true);
    expect(d.layers[d.active]).toBe(true);
    expect(matchingPreset(d)).toBe('Back Assembly View');
    expect(applyLayerPreset(d, 'nope')).toBe(false);
    applyLayerPreset(d, 'All Layers');
    expect(d.flip).toBe(false);
  });

  it('only accepts known keys and sane values from storage', () => {
    const d = normalizeAppearance({ layers: { 'F.Cu': false, bogus: false }, objects: { pads: 3 }, opacity: { pads: 40, tracks: 900, nothing: 5 }, inactive: 'dim', active: 'B.Fab', viewports: [{ name: 'a', cx: 1, cy: 2, scale: 3 }, { name: 'bad' }], userPresets: [{ name: 'mine', layers: { 'B.Cu': false }, active: 'nope' }] });
    expect(d.layers['F.Cu']).toBe(false);
    expect('bogus' in d.layers).toBe(false);
    expect(d.objects.pads).toBe(true);
    expect(d.opacity.pads).toBe(40);
    expect(d.opacity.tracks).toBe(100);
    expect(d.inactive).toBe('dim');
    expect(d.active).toBe('B.Fab');
    expect(d.viewports).toEqual([{ name: 'a', cx: 1, cy: 2, scale: 3 }]);
    expect(d.userPresets[0]!.layers['B.Cu']).toBe(false);
    expect(d.userPresets[0]!.active).toBe('B.Fab'); // 沒有合法的作用層時沿用目前的
    expect(normalizeAppearance('x')).toEqual(defaultAppearance());
  });
});
