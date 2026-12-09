import { describe, expect, it } from 'vitest';
import { CoordState } from './canvas-ops';
import { FP_GRID_PROFILE, GRID_DEFAULTS, PCB_GRID_PROFILE, gridLabel, normalizeGridPrefs, overrideFor, parseGridSize, pcbGridLabel } from './grid-prefs';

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
  it('PCB 的 Grids 頁：KiCad 10.0.8 第一次存的 pcbnew.json（rec-pcb46）與清單文字（pcbprefs2-grids-choices）', () => {
    const p = normalizeGridPrefs({}, PCB_GRID_PROFILE);
    expect(p.grids).toHaveLength(22);
    expect(p.grids.map(pcbGridLabel).slice(0, 2)).toEqual(['25.4000 mm (1000.00 mils)', '12.7000 mm (500.00 mils)']);
    expect(pcbGridLabel(0.5)).toBe('0.5000 mm (19.69 mils)');
    expect(pcbGridLabel(0.01)).toBe('0.0100 mm (0.39 mils)');
    // fast_grid_1＝15、fast_grid_2＝16；覆寫 connected 16、wires 19、vias 18、text 18、graphics 15，全部沒勾
    expect([p.grids[p.fast1], p.grids[p.fast2]]).toEqual([0.5, 0.25]);
    expect([p.footprints, p.tracks, p.vias, p.text, p.graphics]).toEqual([
      { on: false, mm: 0.25 },
      { on: false, mm: 0.05 },
      { on: false, mm: 0.1 },
      { on: false, mm: 0.1 },
      { on: false, mm: 0.5 },
    ]);
    expect(overrideFor(p, 'tracks')).toBeUndefined();
    expect(overrideFor({ ...p, tracks: { on: true, mm: 0.05 } }, 'tracks')).toBe(0.05);
    // PCB 的 Grid Settings 對話框以 mm 輸入
    expect(parseGridSize('0.15', 'mm')).toBe(0.15);
    expect(PCB_GRID_PROFILE.editText(0.25)).toBe('0.25 mm');
    // 原理圖的不受影響
    expect(normalizeGridPrefs({})).toEqual(GRID_DEFAULTS);
  });

  it('封裝編輯器的 Grids 頁（fp-grids.txt）：同樣 22 個格點，快速格點 0.5／0.25，覆寫 Pads 0.25、Text 0.1、Graphics 0.5 都沒勾', () => {
    const p = normalizeGridPrefs({}, FP_GRID_PROFILE);
    expect(p.grids).toEqual(normalizeGridPrefs({}, PCB_GRID_PROFILE).grids);
    expect([p.grids[p.fast1], p.grids[p.fast2]]).toEqual([0.5, 0.25]);
    expect(FP_GRID_PROFILE.overrides.map((o) => o.label)).toEqual(['Pads:', 'Text:', 'Graphics:']);
    expect([p.pads, p.text, p.graphics]).toEqual([
      { on: false, mm: 0.25 },
      { on: false, mm: 0.1 },
      { on: false, mm: 0.5 },
    ]);
    expect(overrideFor({ ...p, pads: { on: true, mm: 0.25 } }, 'pads')).toBe(0.25);
  });
});
