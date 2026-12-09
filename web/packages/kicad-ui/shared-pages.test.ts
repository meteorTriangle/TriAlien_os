// 偏好設定是全域的：從任何 KiCad 程式（專案管理員、封裝編輯器、PCB 編輯器…）開啟，原理圖與符號編輯器的頁面都要能用。
import { describe, expect, it } from 'vitest';
import { MemoryStorage, Settings } from '@webos/settings';
import { PCB_TOOLBAR_DEFAULTS, PREFERENCES_PAGES, SCH_TOOLBAR_DEFAULTS, SYM_TOOLBAR_DEFAULTS, sharedEditorPages } from './preferences';
import { toolbarNames } from './toolbar-prefs';

const fresh = (): Settings => new Settings({ storage: new MemoryStorage(), storageKey: 's' });

describe('sharedEditorPages', () => {
  it('原理圖編輯器與符號編輯器的每一頁（除了還沒做的 Data Sources、Simulator）都有內容', () => {
    const have = new Set(Object.keys(sharedEditorPages(fresh())));
    const want: string[] = [];
    for (const g of ['Symbol Editor', 'Schematic Editor']) for (const c of PREFERENCES_PAGES.find((p) => p.name === g)!.children!) if (!['Data Sources', 'Simulator'].includes(c)) want.push(`${g}/${c}`);
    expect(want).toHaveLength(11);
    // 封裝編輯器的三頁（Editing Options、Footprint Defaults、Graphics Defaults）也註冊在共用頁面（D14-7）
    expect([...have].filter((k) => k.startsWith('Footprint Editor/')).sort()).toEqual(['Footprint Editor/Editing Options', 'Footprint Editor/Footprint Defaults', 'Footprint Editor/Graphics Defaults']);
    // PCB 編輯器的六頁（15-H4；Plugins 還沒做）
    expect([...have].filter((k) => k.startsWith('PCB Editor/')).sort()).toEqual(
      PREFERENCES_PAGES.find((p) => p.name === 'PCB Editor')!.children!.filter((c) => c !== 'Plugins').map((c) => `PCB Editor/${c}`).sort(),
    );
    expect([...have].filter((k) => !k.startsWith('Footprint Editor/') && !k.startsWith('PCB Editor/')).sort()).toEqual(want.sort());
  });

  it('預設工具列：原理圖與符號編輯器各有自己的三條', () => {
    expect(Object.keys(SCH_TOOLBAR_DEFAULTS)).toEqual(['Left', 'Right', 'Top main']);
    expect(Object.keys(SYM_TOOLBAR_DEFAULTS)).toEqual(['Left', 'Right', 'Top main']);
    expect(SYM_TOOLBAR_DEFAULTS['Top main']).not.toEqual(SCH_TOOLBAR_DEFAULTS['Top main']);
    // PCB 編輯器多一條 Top auxiliary（rec-pcb2 pcbprefs-toolbars-on 的 Toolbar 下拉）
    expect(toolbarNames(PCB_TOOLBAR_DEFAULTS)).toEqual(['Left', 'Right', 'Top main', 'Top auxiliary']);
    expect(toolbarNames(SCH_TOOLBAR_DEFAULTS)).toEqual(['Left', 'Right', 'Top main']);
    expect(PCB_TOOLBAR_DEFAULTS['Top auxiliary']!.length).toBeGreaterThan(5);
  });
});
