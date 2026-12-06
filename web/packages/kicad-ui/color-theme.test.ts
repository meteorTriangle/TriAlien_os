import { describe, expect, it } from 'vitest';
import {
  BUILTIN_COLOR_THEMES,
  KICAD_CLASSIC_THEME,
  KICAD_DEFAULT_THEME,
  SCH_COLOR_ITEMS,
  cssColor,
  formatColor,
  normalizeColorSettings,
  overridesItemColors,
  parseColor,
  parseColorTheme,
  schColors,
  schPalette,
  schematicTheme,
  serializeColorTheme,
  symbolTheme,
  themeLabel,
  themeNames,
  validThemeName,
  withOverride,
  withSchColor,
} from './color-theme';

describe('color-theme', () => {
  it('round-trips KiCad color theme JSON preserving unknown fields', () => {
    const custom = { ...KICAD_DEFAULT_THEME, pcb: { copper: { f: 'rgb(200, 52, 52)' } }, extra: 42 };
    const parsed = parseColorTheme(serializeColorTheme(custom));
    expect(parsed).toEqual(custom);
    expect(BUILTIN_COLOR_THEMES.length).toBeGreaterThanOrEqual(2);
  });

  it('built-in themes are KiCad 10.0.8 exports with every item present', () => {
    for (const t of BUILTIN_COLOR_THEMES) for (const i of SCH_COLOR_ITEMS) expect(typeof t.schematic![i.key], `${t.meta?.name}:${i.key}`).toBe('string');
    expect(SCH_COLOR_ITEMS).toHaveLength(46);
    const d = schColors(KICAD_DEFAULT_THEME);
    expect(cssColor(d.background)).toBe('#f5f4ef');
    expect(cssColor(d.wire)).toBe('#009600');
    expect(cssColor(d.shadow)).toBe('rgba(102, 179, 255, 0.8)');
    expect(cssColor(schColors(KICAD_CLASSIC_THEME).background)).toBe('#ffffff');
  });

  it('parses and formats KiCad colours', () => {
    expect(parseColor('rgba(230, 9, 13, 0.800)')).toEqual({ r: 230, g: 9, b: 13, a: 0.8 });
    expect(parseColor('#00ff7f')).toEqual({ r: 0, g: 255, b: 127, a: 1 });
    expect(parseColor('rgb(1, 2')).toBeNull();
    expect(formatColor({ r: 1, g: 2, b: 3, a: 1 })).toBe('rgb(1, 2, 3)');
    expect(formatColor({ r: 1, g: 2, b: 3, a: 0.5 })).toBe('rgba(1, 2, 3, 0.500)');
    // 原樣往返
    for (const i of SCH_COLOR_ITEMS) {
      const s = KICAD_DEFAULT_THEME.schematic![i.key] as string;
      expect(formatColor(parseColor(s)!)).toBe(s);
    }
  });

  it('falls back to KiCad Default for missing or bad values', () => {
    const t = { schematic: { wire: 'nonsense', bus: 'rgb(1, 2, 3)' } };
    const c = schColors(t);
    expect(cssColor(c.wire)).toBe('#009600');
    expect(cssColor(c.bus)).toBe('#010203');
    expect(schPalette(t).background).toBe('#f5f4ef');
  });

  it('edits a colour without mutating the source and keeps unknown fields', () => {
    const t = withSchColor({ ...KICAD_DEFAULT_THEME, extra: 1 }, 'wire', { r: 10, g: 20, b: 30, a: 1 });
    expect(t.schematic!.wire).toBe('rgb(10, 20, 30)');
    expect(KICAD_DEFAULT_THEME.schematic!.wire).toBe('rgb(0, 150, 0)');
    expect(t.extra).toBe(1);
    expect(overridesItemColors(withOverride(t, true))).toBe(true);
    expect(overridesItemColors(t)).toBe(false);
  });

  it('normalizes the theme settings and picks themes per editor', () => {
    expect(normalizeColorSettings(undefined)).toEqual({ theme: 'KiCad Default', symTheme: '', user: {} });
    const mine = withSchColor(KICAD_DEFAULT_THEME, 'background', { r: 0, g: 0, b: 0, a: 1 });
    const s = normalizeColorSettings({ theme: 'Dark', symTheme: 'KiCad Classic', user: { Dark: mine, 'bad/name': mine, Junk: 5 } });
    expect(Object.keys(s.user)).toEqual(['Dark']);
    expect(themeNames(s)).toEqual(['KiCad Default', 'KiCad Classic', 'Dark']);
    expect(schematicTheme(s)).toBe(mine);
    expect(symbolTheme(s).meta?.name).toBe('KiCad Classic');
    expect(symbolTheme({ ...s, symTheme: '' })).toBe(mine);
    // 已不存在的主題名稱退回預設
    expect(normalizeColorSettings({ theme: 'Gone' }).theme).toBe('KiCad Default');
    expect(themeLabel('KiCad Classic')).toBe('KiCad Classic (read-only)');
    expect(themeLabel('Dark')).toBe('Dark');
  });

  it('validates theme names', () => {
    expect(validThemeName('Dark blue')).toBe(true);
    expect(validThemeName('  ')).toBe(false);
    expect(validThemeName('a/b')).toBe(false);
    expect(validThemeName('KiCad Default')).toBe(false);
  });
});
