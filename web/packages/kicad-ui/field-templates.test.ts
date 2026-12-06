import { describe, expect, it } from 'vitest';
import { missingTemplates, moveTemplate, normalizeFieldTemplates, type FieldTemplate } from './field-templates';
import { nextFieldName } from './dialog';

const t = (name: string, visible = false, url = false): FieldTemplate => ({ name, visible, url });

describe('Field Name Templates', () => {
  it('壞資料整理成乾淨的清單', () => {
    expect(normalizeFieldTemplates(undefined)).toEqual([]);
    expect(normalizeFieldTemplates('x')).toEqual([]);
    expect(normalizeFieldTemplates([null, 3, { name: 5 }, { name: '  ' }])).toEqual([]);
    expect(normalizeFieldTemplates([{ name: ' MPN ', visible: true, url: 'yes' }, { name: 'MPN', visible: true }, { name: 'Vendor' }])).toEqual([t('MPN', true, false), t('Vendor')]);
  });

  it('只加進欄位表裡還沒有的範本，順序照範本', () => {
    const tpl = [t('MPN', true), t('Vendor'), t('Description')];
    expect(missingTemplates(['Reference', 'Value', 'Description', 'vendor'], tpl).map((x) => x.name)).toEqual(['MPN', 'Vendor']);
    expect(missingTemplates(['MPN'], [])).toEqual([]);
  });

  it('上下移動：到頭不動，回傳新的選取位置', () => {
    const l = [t('a'), t('b'), t('c')];
    expect(moveTemplate(l, 0, -1)).toBe(0);
    expect(moveTemplate(l, 2, 1)).toBe(2);
    expect(moveTemplate(l, 1, 1)).toBe(2);
    expect(l.map((x) => x.name)).toEqual(['a', 'c', 'b']);
    expect(moveTemplate(l, 2, -1)).toBe(1);
    expect(l.map((x) => x.name)).toEqual(['a', 'b', 'c']);
    expect(moveTemplate(l, -1, 1)).toBe(-1);
  });

  it('新欄位名稱是 Field＋目前的欄位數（KiCad 實測），已被用掉就往後', () => {
    const base = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'];
    expect(nextFieldName(base)).toBe('Field5');
    expect(nextFieldName([...base, 'Field5'])).toBe('Field6');
    expect(nextFieldName([...base, 'Field6'])).toBe('Field7');
    expect(nextFieldName([])).toBe('Field0');
  });
});
