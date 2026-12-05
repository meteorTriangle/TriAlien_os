// 快捷鍵清單（偏好設定 → Hotkeys、Ctrl+F1）：資料與 KiCad 10.0.8 一致、編輯邏輯（D12A-35）。
import { MemoryStorage, Settings } from '@webos/settings';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ActionManager,
  EESCHEMA_SCOPES,
  HOTKEY_CONTEXT_MENU,
  HOTKEY_SECTIONS,
  HotkeyEditor,
  KICAD10_ACTIONS,
  KICAD10_HOTKEYS,
  KICAD10_READONLY_HOTKEYS,
  actionInfo,
  actionLabel,
  createHotkeyStore,
  eeschemaIncludes,
  kicadKeyText,
  parseHotkeys,
} from './index';

const key = (k: string, mods: { ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean; code?: string } = {}) => ({
  key: k,
  code: mods.code,
  ctrlKey: !!mods.ctrlKey,
  altKey: !!mods.altKey,
  shiftKey: !!mods.shiftKey,
  metaKey: !!mods.metaKey,
  preventDefault: () => undefined,
});

describe('KiCad 10 hotkey list data', () => {
  it('covers every action in user.hotkeys, in KiCad order, with the recorded sections', () => {
    expect(KICAD10_ACTIONS.map((a) => a.id)).toEqual(parseHotkeys(KICAD10_HOTKEYS).map((h) => h.id));
    expect(KICAD10_ACTIONS.filter((a) => a.section).length).toBe(806);
    expect(HOTKEY_SECTIONS).toEqual(['3D Viewer', 'Common', 'Schematic Editor', 'Gerber Viewer', 'PCB Editor', 'Drawing Sheet Editor', 'Gestures']);
    expect(actionInfo('common.Control.save')).toEqual({ id: 'common.Control.save', section: 'Common', label: 'Save', description: 'Save changes' });
    expect(actionInfo('3DViewer.Control.attribute_dnp')?.label).toBe('Show 3D Models marked DNP');
    // 原理圖、符號編輯器、模擬器的動作都在 Schematic Editor 區段（KiCad 以程式分區段）
    expect(actionInfo('eeschema.SymbolLibraryControl.saveLibraryAs')?.section).toBe('Schematic Editor');
    expect(KICAD10_READONLY_HOTKEYS.slice(0, 2)).toEqual([
      { section: 'Common', label: 'Close', key: 'Ctrl+W', alt: '' },
      { section: 'Common', label: 'Quit', key: 'Ctrl+Q', alt: '' },
    ]);
    expect(HOTKEY_CONTEXT_MENU.map((e) => (e.type === 'item' ? e.label : e.type))).toEqual(['Edit…', 'Edit Alternate...', 'Undo Changes', 'Clear Assigned Hotkey', 'Clear Assigned Alternate', 'Restore Defaults']);
  });

  it('action labels fall back to the KiCad hotkey-list names', () => {
    expect(actionLabel('pcbnew.InteractiveRouter.SingleTrack')).toBe(actionInfo('pcbnew.InteractiveRouter.SingleTrack')!.label);
  });

  it('converts key events to KiCad key names', () => {
    expect(kicadKeyText(key('s', { ctrlKey: true, code: 'KeyS' }))).toBe('Ctrl+S');
    expect(kicadKeyText(key('S', { ctrlKey: true, shiftKey: true, code: 'KeyS' }))).toBe('Ctrl+Shift+S');
    expect(kicadKeyText(key('f', { ctrlKey: true, altKey: true, code: 'KeyF' }))).toBe('Ctrl+Alt+F');
    expect(kicadKeyText(key('{', { shiftKey: true, code: 'BracketLeft' }))).toBe('{');
    expect(kicadKeyText(key('+', { ctrlKey: true, shiftKey: true, code: 'Equal' }))).toBe('Ctrl++');
    expect(kicadKeyText(key('Delete'))).toBe('Del');
    expect(kicadKeyText(key('PageDown'))).toBe('PgDn');
    expect(kicadKeyText(key('Backspace', { altKey: true }))).toBe('Alt+Back');
    expect(kicadKeyText(key('F5', { ctrlKey: true }))).toBe('Ctrl+F5');
    expect(kicadKeyText(key(' '))).toBe('Space');
    expect(kicadKeyText(key('Shift', { shiftKey: true }))).toBeNull();
    // macOS：Cmd 寫成 Ctrl（KiCad 的語意）
    expect(kicadKeyText(key('s', { metaKey: true, code: 'KeyS' }), true)).toBe('Ctrl+S');
  });
});

function setup() {
  const settings = new Settings({ storage: new MemoryStorage(), storageKey: 's' });
  const am = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: EESCHEMA_SCOPES, include: eeschemaIncludes, settings });
  const store = createHotkeyStore({ settings, overridesKey: am.shortcuts.overridesKey });
  return { settings, am, store, ed: new HotkeyEditor(store) };
}

describe('hotkey editor (KiCad WIDGET_HOTKEY_LIST)', () => {
  it('keeps edits pending until apply, then the editor dispatches the new key', () => {
    const { am, ed } = setup();
    let ran = 0;
    am.implement('common.Control.save', () => void ran++);
    const original = am.shortcuts.exportHotkeys();
    ed.set('common.Control.save', 0, 'F12');
    expect(ed.get('common.Control.save')).toEqual(['F12', '']);
    expect(ed.changed('common.Control.save')).toBe(true);
    expect(am.keyText('common.Control.save')).toBe('Ctrl+S');
    ed.apply();
    expect(ed.dirty).toBe(false);
    expect(am.keyText('common.Control.save')).toBe('F12');
    expect(am.handleKeydown(key('F12'))).toBe(true);
    expect(ran).toBe(1);
    // 寫回的是 KiCad user.hotkeys 的覆寫；restore + apply 回到預設（清除覆寫）
    expect(am.shortcuts.exportHotkeys()).toContain('common.Control.save\tF12\t\n');
    ed.restoreDefault('common.Control.save');
    ed.apply();
    expect(am.keyText('common.Control.save')).toBe('Ctrl+S');
    expect(am.shortcuts.exportHotkeys()).toBe(original);
  });

  it('edits actions of other editors too (the list is shared by all KiCad programs)', () => {
    const { store, ed } = setup();
    ed.set('pcbnew.InteractiveRouter.SingleTrack', 1, 'Shift+X');
    ed.apply();
    expect(store.binding('pcbnew.InteractiveRouter.SingleTrack', 1)).toBe('Shift+X');
  });

  it('undo, undo all, clear and reset all', () => {
    const { ed } = setup();
    ed.set('common.Control.save', 0, '');
    ed.set('common.Control.saveAs', 1, 'F11');
    ed.undo('common.Control.save');
    expect(ed.get('common.Control.save')).toEqual(['Ctrl+S', '']);
    expect(ed.dirty).toBe(true);
    ed.undoAll();
    expect(ed.dirty).toBe(false);
    ed.set('common.Control.save', 0, 'F12');
    ed.apply();
    ed.resetAll();
    expect(ed.get('common.Control.save')).toEqual(['Ctrl+S', '']);
    expect(ed.changed('common.Control.save')).toBe(true);
    expect(ed.changed('common.Control.open')).toBe(false);
  });

  it('reports conflicts in the same section or Common, like KiCad', () => {
    const { ed } = setup();
    expect(ed.conflict('common.Control.save', 'Ctrl+O')).toEqual({ id: 'common.Control.open', label: 'Open', section: 'Common' });
    // 原理圖的 W（Draw Wires）與 PCB 的動作不同區段：不算衝突
    expect(ed.conflict('eeschema.InteractiveDrawingLineWireBus.drawWires', 'X')?.section ?? 'none').not.toBe('PCB Editor');
    expect(ed.conflict('common.Control.save', 'Ctrl+Alt+Shift+F9')).toBeNull();
    // 尚未套用的修改也算
    ed.set('common.Control.saveAs', 1, 'Ctrl+Alt+Shift+F9');
    expect(ed.conflict('common.Control.save', 'Ctrl+Alt+Shift+F9')?.id).toBe('common.Control.saveAs');
  });

  it('lists sections and rows like KiCad, with filtering', () => {
    const { ed } = setup();
    const all = ed.sections();
    expect(all.map((s) => s.name)).toEqual(HOTKEY_SECTIONS);
    const common = all.find((s) => s.name === 'Common')!;
    expect(common.rows.slice(0, 3).map((r) => r.label)).toEqual(['Close', 'Quit', 'Refresh Plugins']);
    expect(common.rows[0]).toMatchObject({ id: null, key: 'Ctrl+W' });
    expect(all.reduce((n, s) => n + s.rows.length, 0)).toBe(806 + KICAD10_READONLY_HOTKEYS.length);
    const save = ed.sections('save');
    expect(save.find((s) => s.name === 'Common')!.rows.map((r) => r.label)).toEqual(['Save', 'Save All', 'Save As', 'Save a Copy']);
    expect(save.find((s) => s.name === '3D Viewer')!.rows).toEqual([]);
    // KiCad 10.0.8 篩選 save 時的 Schematic Editor 區段（只比對名稱與按鍵，不比對說明）
    expect(save.find((s) => s.name === 'Schematic Editor')!.rows.map((r) => r.label)).toEqual([
      'Save Current Sheet Copy As',
      'Save to Linked Design Block',
      'Save Selection as Design Block',
      'Save Current Sheet as Design Block',
      'Save Workbook',
      'Save Workbook As',
      'Save Library As',
      'Save As',
      'Save Copy As',
    ]);
    expect(ed.sections('ctrl+shift+s').flatMap((s) => s.rows.map((r) => r.id))).toContain('common.Control.saveAs');
  });

  it('imports a KiCad user.hotkeys into the pending edits and refuses read-only rows', () => {
    const { ed, store } = setup();
    const custom = readFileSync(new URL('./kicad10/custom.hotkeys', import.meta.url), 'utf8');
    expect(ed.importText(custom)).toEqual({ applied: 864, unknown: [], invalid: [] });
    ed.apply();
    expect(store.exportHotkeys()).toBe(custom);
    expect(() => ed.set('common.Control.close', 0, 'F9')).toThrow(/not editable/);
    expect(() => ed.set('common.InteractiveSelection.selectItem', 0, 'F9')).toThrow(/not editable/);
    expect(ed.importText('common.Control.close\tF9\t\nbogus\n')).toEqual({ applied: 0, unknown: ['common.Control.close', 'bogus'], invalid: [] });
  });
});

describe('preferences dialog data', () => {
  it('lists the KiCad 10.0.8 preferences page tree', async () => {
    const { PREFERENCES_PAGES } = await import('./preferences');
    expect(PREFERENCES_PAGES.map((p) => p.name)).toEqual([
      'Common',
      'Mouse and Touchpad',
      'SpaceMouse',
      'Hotkeys',
      'Version Control',
      'Symbol Editor',
      'Schematic Editor',
      'Footprint Editor',
      'PCB Editor',
      '3D Viewer',
      'Gerber Viewer',
      'Drawing Sheet Editor',
      'Packages and Updates',
      'Plugins',
      'Maintenance',
    ]);
    expect(PREFERENCES_PAGES.find((p) => p.name === 'Schematic Editor')?.children).toContain('Field Name Templates');
  });

  it('takes friendly names (with the ellipsis) from the editor menus for the conflict message', async () => {
    const { menuFriendlyNames } = await import('./preferences');
    const { EESCHEMA_MENUS, EESCHEMA_MENU_ACTIONS } = await import('./eeschema');
    const names = menuFriendlyNames(EESCHEMA_MENUS, EESCHEMA_MENU_ACTIONS);
    expect(names.get('common.Control.open')).toBe('Open...');
    expect(names.get('common.Control.save')).toBe('Save');
    for (const [id, name] of names) expect(name.replace(/(\.\.\.|…)$/, '').trim()).toBe(actionInfo(id)?.label);
  });
});
