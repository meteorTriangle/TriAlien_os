import { describe, expect, it } from 'vitest';
import {
  BUILTIN_COLOR_THEMES,
  KICAD_CLASSIC_THEME,
  KICAD_DEFAULT_THEME,
  SCH_COLOR_ITEMS,
  boardColor,
  boardColorItems,
  cssColor,
  fpColorItems,
  fpTheme,
  mergeColorSettings,
  pcbTheme,
  pcbThemeName,
  withBoardColor,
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
    expect(normalizeColorSettings(undefined)).toEqual({ theme: 'KiCad Default', symTheme: '', pcbTheme: '', fpTheme: 'KiCad Default', user: {} });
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
    // PCB 編輯器的主題：空字串＝沿用原理圖的（15-H4 之前的行為），選過之後各自獨立
    expect(pcbThemeName(s)).toBe('Dark');
    // KiCad Classic 不給 PCB 編輯器用（rec-pcb49：PCB 的主題下拉沒有它）：退回 KiCad Default
    expect(pcbTheme({ ...s, pcbTheme: 'KiCad Classic' }).meta?.name).toBe('KiCad Default');
    expect(pcbThemeName({ ...s, theme: 'KiCad Classic' })).toBe('KiCad Default');
    expect(normalizeColorSettings({ pcbTheme: 'Gone' }).pcbTheme).toBe('');
  });

  it('PCB 的 Colors 頁項目與 board 區的色彩（rec-pcb2／rec-pcb48 的 115 項）', () => {
    const items = boardColorItems((l) => (l === 'F.Cu' ? 'top_layer' : undefined));
    expect(items).toHaveLength(115);
    expect(items.slice(0, 2).map((i) => i.label)).toEqual(['top_layer', 'In1.Cu']);
    expect(items[31]).toEqual({ key: 'copper.b', label: 'B.Cu', layer: 'B.Cu' });
    expect(items.slice(32, 50).map((i) => i.label)).toEqual(['F.Adhesive', 'B.Adhesive', 'F.Paste', 'B.Paste', 'F.Silkscreen', 'B.Silkscreen', 'F.Mask', 'B.Mask', 'User.Drawings', 'User.Comments', 'User.Eco1', 'User.Eco2', 'Edge.Cuts', 'Margin', 'F.Courtyard', 'B.Courtyard', 'F.Fab', 'B.Fab']);
    expect(items.slice(95).map((i) => i.label)).toEqual([
      'Anchors', 'Background', 'Board outline area', 'Courtyard collision shadow', 'Cursor', 'DRC errors', 'DRC exclusions', 'DRC warnings', 'Drawing sheet', 'Grid',
      'Grid axes', 'Helper items', 'Locked item shadow', 'Non-plated holes', 'Pad net names', 'Page limits', 'Ratsnest', 'Selection highlight', 'Track net names', 'Via holes',
    ]);
    expect(items[94]!.label).toBe('User.45');
    expect(boardColor(KICAD_DEFAULT_THEME, 'copper.f')).toEqual({ r: 200, g: 52, b: 52, a: 1 });
    expect(boardColor(KICAD_DEFAULT_THEME, 'ratsnest')?.a).toBeCloseTo(0.349);
    // 主題檔沒有 Selection highlight 的顏色（KiCad 的色票畫成「未指定」的棋盤格）
    expect(boardColor(KICAD_DEFAULT_THEME, 'selection')).toBeNull();
    const t = withBoardColor(withBoardColor(KICAD_DEFAULT_THEME, 'copper.in3', { r: 1, g: 2, b: 3, a: 1 }), 'grid', { r: 9, g: 9, b: 9, a: 0.5 });
    expect(boardColor(t, 'copper.in3')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(boardColor(t, 'copper.f')).toEqual({ r: 200, g: 52, b: 52, a: 1 });
    expect((t.board as { grid: string }).grid).toBe('rgba(9, 9, 9, 0.500)');
    expect(KICAD_DEFAULT_THEME.board).not.toBe(t.board);
  });

  it('封裝編輯器的 Colors 頁：20 項、自己的主題（預設 KiCad Default，可選 Classic）（rec-pcb51 pcb51-colors-combo）', () => {
    const items = fpColorItems();
    expect(items.map((i) => i.label)).toEqual([
      'F.Cu', 'Internal Layers', 'B.Cu', 'Anchors', 'Background', 'Board outline area', 'Courtyard collision shadow', 'Cursor', 'DRC errors', 'DRC exclusions',
      'DRC warnings', 'Drawing sheet', 'Grid', 'Grid axes', 'Helper items', 'Locked item shadow', 'Non-plated holes', 'Page limits', 'Points', 'Ratsnest',
    ]);
    expect(boardColor(KICAD_DEFAULT_THEME, 'copper.in1')).toEqual({ r: 127, g: 200, b: 127, a: 1 });
    expect(items.every((i) => boardColor(KICAD_DEFAULT_THEME, i.key) !== null)).toBe(true);
    const s = normalizeColorSettings({ theme: 'KiCad Classic' });
    expect(s.fpTheme).toBe('KiCad Default');
    expect(normalizeColorSettings({ fpTheme: 'KiCad Classic' }).fpTheme).toBe('KiCad Classic');
    expect(normalizeColorSettings({ fpTheme: 'nope' }).fpTheme).toBe('KiCad Default');
    expect(fpTheme(normalizeColorSettings({ fpTheme: 'KiCad Classic' }))).toBe(KICAD_CLASSIC_THEME);
  });

  it('偏好設定對話框的四個 Colors 頁依序寫回時不互相蓋掉（mergeColorSettings）', () => {
    const before = normalizeColorSettings({});
    const mine = withSchColor(KICAD_DEFAULT_THEME, 'background', { r: 1, g: 2, b: 3, a: 1 });
    // 原理圖頁新增並選了 Mine、封裝頁選了 Classic、PCB 頁沒動
    const sch = normalizeColorSettings({ ...before, theme: 'Mine', user: { Mine: mine } });
    const fp = normalizeColorSettings({ ...before, fpTheme: 'KiCad Classic' });
    let cur = mergeColorSettings(before, before, sch);
    cur = mergeColorSettings(cur, before, fp);
    cur = mergeColorSettings(cur, before, before);
    expect([cur.theme, cur.fpTheme, cur.pcbTheme, Object.keys(cur.user)]).toEqual(['Mine', 'KiCad Classic', '', ['Mine']]);
    // 刪掉的使用者主題也刪掉
    expect(Object.keys(mergeColorSettings(cur, cur, { ...cur, theme: 'KiCad Default', user: {} }).user)).toEqual([]);
  });

  it('validates theme names', () => {
    expect(validThemeName('Dark blue')).toBe(true);
    expect(validThemeName('  ')).toBe(false);
    expect(validThemeName('a/b')).toBe(false);
    expect(validThemeName('KiCad Default')).toBe(false);
  });
});
