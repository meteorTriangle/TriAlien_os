import { describe, expect, it } from 'vitest';
import { BUILTIN_COLOR_THEMES, KICAD_DEFAULT_THEME, parseColorTheme, serializeColorTheme } from './color-theme';

describe('color-theme', () => {
  it('round-trips KiCad color theme JSON preserving unknown fields', () => {
    const custom = { ...KICAD_DEFAULT_THEME, pcb: { copper: { f: 'rgb(200, 52, 52)' } }, extra: 42 };
    const parsed = parseColorTheme(serializeColorTheme(custom));
    expect(parsed).toEqual(custom);
    expect(BUILTIN_COLOR_THEMES.length).toBeGreaterThanOrEqual(2);
  });
});
