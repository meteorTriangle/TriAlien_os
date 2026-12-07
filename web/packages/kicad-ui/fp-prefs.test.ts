// 封裝編輯器偏好頁的資料層（D14-3）：預設值、正規化、儲存與頁面註冊。
import { MemoryStorage, Settings } from '@webos/settings';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOOTPRINT_DEFAULTS,
  DEFAULT_GRAPHIC_DEFAULTS,
  FP_EDITING_SPEC,
  footprintDefaultsStore,
  fpEditingStore,
  graphicDefaultsStore,
  normalizeFootprintDefaults,
  normalizeGraphicDefaults,
  parseMm,
} from './fp-prefs';
import { sharedEditorPages } from './preferences';

const fresh = (): Settings => new Settings({ storage: new MemoryStorage(), storageKey: 'fp' });

describe('Graphics Defaults', () => {
  it('KiCad 10.0.8 的預設值：寬度依層類別', () => {
    const c = DEFAULT_GRAPHIC_DEFAULTS.classes;
    expect([c.silk.lineWidth, c.copper.lineWidth, c.edge.lineWidth, c.courtyard.lineWidth, c.fab.lineWidth, c.other.lineWidth]).toEqual([0.1, 0.2, 0.05, 0.05, 0.1, 0.1]);
    expect([c.silk.textThickness, c.copper.textThickness, c.fab.textThickness]).toEqual([0.1, 0.3, 0.15]);
    expect(c.copper.textWidth).toBe(1.5);
  });
  it('壞資料回到預設，數字被夾在範圍內', () => {
    expect(normalizeGraphicDefaults(null)).toEqual(DEFAULT_GRAPHIC_DEFAULTS);
    expect(normalizeGraphicDefaults({ classes: { silk: { lineWidth: -3, textWidth: 'x' } } }).classes.silk).toEqual({ ...DEFAULT_GRAPHIC_DEFAULTS.classes.silk, lineWidth: 0 });
    expect(normalizeGraphicDefaults({ dimension: { precision: 9, units: 'mm' } }).dimension).toMatchObject({ precision: 4, units: 'mm' });
  });
  it('store 往返並與預設分離', () => {
    const s = graphicDefaultsStore(fresh());
    expect(s.get()).toEqual(DEFAULT_GRAPHIC_DEFAULTS);
    const g = s.get();
    g.classes.fab.lineWidth = 0.2;
    s.set(g);
    expect(s.get().classes.fab.lineWidth).toBe(0.2);
    expect(DEFAULT_GRAPHIC_DEFAULTS.classes.fab.lineWidth).toBe(0.1);
  });
  it('parseMm 接受 mm 後綴與空白，拒絕其他單位', () => {
    expect(parseMm(' 0.25 mm ')).toBe(0.25);
    expect(parseMm('-1')).toBe(-1);
    expect(parseMm('1 in')).toBeNull();
    expect(parseMm('abc')).toBeNull();
  });
});

describe('Footprint Defaults', () => {
  it('預設：Reference 在 F.SilkS、Value 在 F.Fab、一個 ${REFERENCE} 文字在 F.Fab', () => {
    expect(DEFAULT_FOOTPRINT_DEFAULTS.reference.layer).toBe('F.SilkS');
    expect(DEFAULT_FOOTPRINT_DEFAULTS.value.layer).toBe('F.Fab');
    expect(DEFAULT_FOOTPRINT_DEFAULTS.textItems).toEqual([{ text: '${REFERENCE}', layer: 'F.Fab' }]);
  });
  it('不認得的層被換回預設層，沒有文字的項目被丟掉', () => {
    const n = normalizeFootprintDefaults({ reference: { layer: 'Nope' }, textItems: [{ text: 'a', layer: 'B.Fab' }, { layer: 'F.Fab' }, 7] });
    expect(n.reference.layer).toBe('F.SilkS');
    expect(n.textItems).toEqual([{ text: 'a', layer: 'B.Fab' }]);
  });
  it('store 往返；清空文字項目後仍是空的', () => {
    const s = footprintDefaultsStore(fresh());
    s.set({ ...s.get(), textItems: [] });
    expect(s.get().textItems).toEqual([]);
  });
});

describe('Editing Options 與頁面註冊', () => {
  it('預設值：45 度限制開啟、旋轉 90°', () => {
    const st = fpEditingStore(fresh());
    expect(st.get()).toMatchObject({ constrain: true, rotateStep: 90, arcMode: 'center' });
    expect(FP_EDITING_SPEC.columns.flat().some((s) => s.title === 'Magnetic Points')).toBe(true);
  });
  it('三頁都出現在每個編輯器的偏好設定樹', () => {
    const pages = sharedEditorPages(fresh());
    for (const id of ['Footprint Editor/Editing Options', 'Footprint Editor/Graphics Defaults', 'Footprint Editor/Footprint Defaults']) expect(pages, id).toHaveProperty([id]);
  });
});
