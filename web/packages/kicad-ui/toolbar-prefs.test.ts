import { describe, expect, it } from 'vitest';
import { EESCHEMA_TOOLBARS } from './index';
import { defaultToolbarPrefs, deleteSel, effectiveToolbar, insertAfter, moveSel, normalizeToolbarPrefs, sepItem, toolItem, toolbarActionChoices, type ToolbarDefaults } from './toolbar-prefs';
import type { ToolbarItem } from './toolbar-data';

const D: ToolbarDefaults = { Left: EESCHEMA_TOOLBARS.LEFT, Right: EESCHEMA_TOOLBARS.RIGHT, 'Top main': EESCHEMA_TOOLBARS.TOP_MAIN };
const group = (): ToolbarItem => ({ type: 'TB_GROUP', group_name: 'g', group_items: [toolItem('a'), toolItem('b')] });

describe('toolbar prefs', () => {
  it('沒勾選自訂時用預設；勾選後用自己的內容', () => {
    const p = defaultToolbarPrefs(D);
    expect(effectiveToolbar(p, 'Left', D)).toEqual(D.Left);
    p.Left = [toolItem('x')];
    expect(effectiveToolbar(p, 'Left', D)).toEqual(D.Left);
    p.custom = true;
    expect(effectiveToolbar(p, 'Left', D)).toEqual([toolItem('x')]);
  });
  it('正規化：壞資料回到預設，壞項目整份捨棄', () => {
    expect(normalizeToolbarPrefs(undefined, D)).toEqual(defaultToolbarPrefs(D));
    const p = normalizeToolbarPrefs({ custom: true, Left: [{ type: 'TOOL', name: 'a' }, { type: 'BOGUS' }], Right: [{ type: 'SEPARATOR' }] }, D);
    expect(p.custom).toBe(true);
    expect(p.Left).toEqual(D.Left);
    expect(p.Right).toEqual([sepItem()]);
  });
  it('插入：選取之後；沒選取加在最後；工具插在群組成員後會進入群組', () => {
    const base: ToolbarItem[] = [toolItem('a'), group(), toolItem('z')];
    expect(insertAfter(base, [0], sepItem()).items[1]).toEqual(sepItem());
    expect(insertAfter(base, null, toolItem('n')).sel).toEqual([3]);
    const r = insertAfter(base, [1, 0], toolItem('n'));
    expect((r.items[1] as { group_items: unknown[] }).group_items).toHaveLength(3);
    expect(r.sel).toEqual([1, 1]);
    // 分隔線不會放進群組
    expect(insertAfter(base, [1, 0], sepItem()).items[2]).toEqual(sepItem());
  });
  it('移動與刪除（含群組內、群組刪空）', () => {
    const base: ToolbarItem[] = [toolItem('a'), group(), toolItem('z')];
    expect(moveSel(base, [2], -1).items.map((i) => i.type)).toEqual(['TOOL', 'TOOL', 'TB_GROUP']);
    expect(moveSel(base, [0], -1).items).toEqual(base);
    const m = moveSel(base, [1, 0], 1);
    expect((m.items[1] as { group_items: { name: string }[] }).group_items.map((g) => g.name)).toEqual(['b', 'a']);
    expect(m.sel).toEqual([1, 1]);
    const d1 = deleteSel(base, [1, 0]);
    expect((d1.items[1] as { group_items: unknown[] }).group_items).toHaveLength(1);
    const d2 = deleteSel(d1.items, [1, 0]);
    expect(d2.items.map((i) => i.type)).toEqual(['TOOL', 'TOOL']);
    expect(deleteSel([toolItem('a')], [0])).toEqual({ items: [], sel: null });
  });
  it('動作清單：有名稱、依名稱排序、名稱不重複', () => {
    const c = toolbarActionChoices();
    expect(c.length).toBeGreaterThan(300);
    expect(new Set(c.map((x) => x.label)).size).toBe(c.length);
    expect(c.map((x) => x.label)).toEqual([...c.map((x) => x.label)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  });
});
