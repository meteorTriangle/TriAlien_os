import { describe, expect, it } from 'vitest';
import { CoordState } from './canvas-ops';
import { GRID_DEFAULTS, gridLabel, normalizeGridPrefs, overrideFor, parseGridSize } from './grid-prefs';

describe('grid prefs', () => {
  it('預設值與標籤照 KiCad 10.0.8 的錄製', () => {
    expect(GRID_DEFAULTS.grids.map(gridLabel)).toEqual(['100 mils (2.54 mm)', '50 mils (1.27 mm)', '25 mils (0.635 mm)', '10 mils (0.254 mm)']);
    expect(GRID_DEFAULTS.fast1).toBe(1);
    expect(GRID_DEFAULTS.fast2).toBe(2);
    expect(GRID_DEFAULTS.graphics.on).toBe(false);
    expect(overrideFor(GRID_DEFAULTS, 'text')).toBe(0.254);
    expect(overrideFor(GRID_DEFAULTS, 'graphics')).toBeUndefined();
  });
  it('解析格點大小', () => {
    expect(parseGridSize('50 mils')).toBe(1.27);
    expect(parseGridSize('25')).toBe(0.635);
    expect(parseGridSize('0.5 mm')).toBe(0.5);
    expect(parseGridSize('0.1 in')).toBe(2.54);
    expect(parseGridSize('abc')).toBeNull();
    expect(parseGridSize('0')).toBeNull();
  });
  it('正規化：壞資料回到預設，索引與覆寫值要落在清單內', () => {
    expect(normalizeGridPrefs(null)).toEqual(GRID_DEFAULTS);
    const p = normalizeGridPrefs({ grids: [1, 2], fast1: 5, fast2: 1, text: { on: false, mm: 99 } });
    expect(p.fast1).toBe(1);
    expect(p.fast2).toBe(1);
    expect(p.text).toEqual({ on: false, mm: 1 });
  });
  it('CoordState.setPresets 保持目前格點並套用快速格點', () => {
    const c = new CoordState([{ label: 'a', mm: 2.54 }, { label: 'b', mm: 1.27 }]);
    c.setGridMm(2.54);
    c.setPresets([{ label: 'x', mm: 5 }, { label: 'a', mm: 2.54 }, { label: 'c', mm: 0.5 }], 2, 0);
    expect(c.gridMm).toBe(2.54);
    expect(c.gridFast1()).toBe(0.5);
    expect(c.gridFast2()).toBe(5);
  });
});
