import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ActionManager,
  FIXED_KEYS,
  PCB_CONTEXT_ACTIONS,
  PCB_CONTEXT_GENERIC,
  PCB_CONTEXT_MENUS,
  PCB_ROUTER_MENUS,
  PCB_TUNER_MENU,
  withLeaveGroup,
  PCB_GRID_PRESETS,
  SCH_CONTEXT_ACTIONS,
  SCH_CONTEXT_GENERIC,
  SCH_CONTEXT_MENUS,
  SCH_GRID_PRESETS,
  SCH_ZOOM_PRESETS,
  composeContextMenu,
  composePcbContextMenu,
  lockingSubmenu,
  unitLetter,
  unitSubmenu,
  withoutEntries,
  type PcbContextKind,
  type SchContextKind,
  EESCHEMA_MENUS, EESCHEMA_MENU_ACTIONS, EESCHEMA_SCOPES, EESCHEMA_TOOLBARS, FPEDIT_MENUS, FPEDIT_MENU_ACTIONS, ICONS, eeschemaIncludes, KICAD_MENUS, KICAD_MENU_ACTIONS, KICAD_TOOLBAR, KICAD10_HOTKEYS, PCBNEW_MENUS, PCBNEW_MENU_ACTIONS, PCBNEW_SCOPES, pcbnewIncludes, SYMEDIT_MENUS, SYMEDIT_MENU_ACTIONS, SYMEDIT_SCOPES, SYMEDIT_TOOLBARS, clampWidth, menuPaths, parseDockLayout, parseHotkeys, parseMenuMarkdown, parseToolbars, symeditIncludes, toolbarActions, type MenuEntry } from './index';
import type { KeyEventLike } from '@webos/settings';

const dir = new URL('./kicad10/', import.meta.url);
const ev = (key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike & { prevented: boolean } => ({ key, code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...mods });

describe('recorded KiCad 10 menus', () => {
  it('every recorded window parses into a non-empty menu tree', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md' && f !== 'hotkeys-context.md' && !f.startsWith('schematic-context-') && !f.startsWith('pcbnew-context-'));
    expect(files.length).toBe(13);
    for (const f of files) {
      const menus = parseMenuMarkdown(readFileSync(new URL(f, dir), 'utf8'));
      expect(menus.length, f).toBeGreaterThan(0);
      expect(menus.every((m) => m.type === 'menu'), f).toBe(true);
    }
  });

  it('parses submenus, separators, check items and keys', () => {
    const m = parseMenuMarkdown('## 選單\n\n- **File**\n  - Save `Ctrl+S`\n  - ---\n  - **Export**\n    - Netlist...\n- **View**\n  - ☐ Show Hidden Pins （停用）\n');
    expect(m).toEqual([
      { type: 'menu', label: 'File', items: [{ type: 'item', label: 'Save', key: 'Ctrl+S', checkable: false }, { type: 'separator' }, { type: 'menu', label: 'Export', items: [{ type: 'item', label: 'Netlist...', key: '', checkable: false }] }] },
      { type: 'menu', label: 'View', items: [{ type: 'item', label: 'Show Hidden Pins', key: '', checkable: true }] },
    ]);
    expect(menuPaths(m)).toEqual(['File/Save', 'File/Export/Netlist', 'View/Show Hidden Pins']);
  });

  const editors: [string, MenuEntry[], Readonly<Record<string, string>>][] = [
    ['project manager', KICAD_MENUS, KICAD_MENU_ACTIONS],
    ['schematic', EESCHEMA_MENUS, EESCHEMA_MENU_ACTIONS],
    ['symbol editor', SYMEDIT_MENUS, SYMEDIT_MENU_ACTIONS],
    ['footprint editor', FPEDIT_MENUS, FPEDIT_MENU_ACTIONS],
    ['pcb editor', PCBNEW_MENUS, PCBNEW_MENU_ACTIONS],
  ];

  for (const [name, menus, map] of editors) {
    it(`the ${name} menu map only uses real menu paths and real KiCad action names`, () => {
      const paths = new Set(menuPaths(menus));
      const ids = new Set([...parseHotkeys(KICAD10_HOTKEYS).map((h) => h.id), ...Object.keys(FIXED_KEYS)]);
      for (const [p, id] of Object.entries(map)) {
        expect(paths.has(p), p).toBe(true);
        expect(ids.has(id), id).toBe(true);
      }
    });

    it(`project manager toolbar icons exist`, () => {
      for (const id of toolbarActions(KICAD_TOOLBAR)) expect(ICONS[id], id).toBeTruthy();
    });

    it(`${name}: menu keys recorded from KiCad agree with the default hotkeys of the mapped action`, () => {
      const keys = new Map([...parseHotkeys(KICAD10_HOTKEYS).map((h) => [h.id, h.key] as const), ...Object.entries(FIXED_KEYS)]);
      let checked = 0;
      const walk = (items: MenuEntry[], prefix: string): void => {
        for (const e of items) {
          if (e.type === 'menu') walk(e.items, `${prefix}${e.label}/`);
          else if (e.type === 'item' && e.key) {
            const id = map[`${prefix}${e.label.replace(/(\.\.\.|…)$/, '')}`];
            // Quit／Close 的 Ctrl+Q／Ctrl+W 是 wx 的標準選單鍵，不在 user.hotkeys（FIXED_KEYS）
            // 專案管理器的 Tools/* 快捷鍵（Ctrl+L 等）是 wx 選單加速鍵，不在 default.hotkeys
            if (id && (name !== 'project manager' || keys.get(id))) {
              expect(keys.get(id), `${prefix}${e.label}`).toBe(e.key);
              checked++;
            }
          }
        }
      };
      walk(menus, '');
      expect(checked).toBeGreaterThanOrEqual(10);
    });
  }
});

describe('ActionManager', () => {
  const mk = (blocked = false) => {
    const unsupported: string[] = [];
    const am = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: EESCHEMA_SCOPES, onUnsupported: (id) => void unsupported.push(id), blocked: () => blocked });
    return { am, unsupported };
  };

  it('runs implemented actions from their KiCad default keys and swallows unimplemented ones', () => {
    const { am, unsupported } = mk();
    const ran: string[] = [];
    am.implement('eeschema.InteractiveDrawing.placeGlobalLabel', () => void ran.push('global'));
    am.implement('eeschema.InteractiveEdit.mirrorH', () => void ran.push('mirrorH'));
    expect(am.handleKeydown(ev('l', { ctrlKey: true, code: 'KeyL' }))).toBe(true);
    expect(am.handleKeydown(ev('x', { code: 'KeyX' }))).toBe(true);
    const f = ev('f', { ctrlKey: true, code: 'KeyF' });
    expect(am.handleKeydown(f)).toBe(true);
    expect(f.prevented).toBe(true);
    expect(ran).toEqual(['global', 'mirrorH']);
    expect(unsupported).toEqual(['common.Interactive.find']);
    // PCB 的動作沒有登錄：原理圖裡按 X 以外的 PCB 鍵（例如 6）沒有作用
    expect(am.handleKeydown(ev('6', { code: 'Digit6' }))).toBe(false);
  });

  it('nativeClipboard leaves Ctrl+C/X/V to the browser so the system clipboard works', () => {
    const ran: string[] = [];
    const native = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: EESCHEMA_SCOPES, nativeClipboard: true });
    native.implement('common.Interactive.paste', () => void ran.push('paste'));
    const v = ev('v', { ctrlKey: true, code: 'KeyV' });
    expect(native.handleKeydown(v)).toBe(false);
    expect(v.prevented).toBe(false);
    const plain = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: EESCHEMA_SCOPES });
    plain.implement('common.Interactive.paste', () => void ran.push('paste'));
    expect(plain.handleKeydown(ev('v', { ctrlKey: true, code: 'KeyV' }))).toBe(true);
    expect(ran).toEqual(['paste']);
  });

  it('Esc runs cancel; disabled actions do nothing; blocked() suspends all keys', () => {
    const { am } = mk();
    let n = 0;
    am.implement('common.Interactive.cancel', () => void n++);
    am.implement('common.Interactive.delete', { run: () => void n++, enabled: () => false });
    expect(am.handleKeydown(ev('Escape'))).toBe(true);
    am.handleKeydown(ev('Delete'));
    expect(am.run('common.Interactive.delete')).toBe(false);
    expect(n).toBe(1);
    const b = mk(true);
    b.am.implement('common.Interactive.cancel', () => void n++);
    expect(b.am.handleKeydown(ev('Escape'))).toBe(false);
    expect(n).toBe(1);
  });

  it('leaves Tab/Enter/Space to focused buttons', () => {
    const { am, unsupported } = mk();
    expect(am.handleKeydown(ev('Tab', { target: { tagName: 'BUTTON' } }))).toBe(false);
    expect(am.handleKeydown(ev('Tab'))).toBe(true);
    expect(unsupported).toEqual(['eeschema.EditorControl.nextNetItem']);
  });

  it('a key shared by several actions goes to the one that can run (KiCad: / and Backspace while routing)', () => {
    const am = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: PCBNEW_SCOPES, include: pcbnewIncludes });
    const ran: string[] = [];
    let routing = false;
    let outlining = false;
    am.implement('pcbnew.InteractiveDrawing.deleteLastPoint', { run: () => void ran.push('point'), enabled: () => outlining });
    am.implement('pcbnew.InteractiveRouter.UndoLastSegment', { run: () => void ran.push('segment'), enabled: () => routing });
    am.implement('pcbnew.InteractiveRouter.SwitchPosture', { run: () => void ran.push('posture'), enabled: () => routing });
    // 都不能執行時第一個吃掉按鍵、什麼都不做
    expect(am.handleKeydown(ev('Backspace', { code: 'Backspace' }))).toBe(true);
    routing = true;
    am.handleKeydown(ev('Backspace', { code: 'Backspace' }));
    am.handleKeydown(ev('/', { code: 'Slash' }));
    routing = false;
    outlining = true;
    am.handleKeydown(ev('Backspace', { code: 'Backspace' }));
    expect(ran).toEqual(['segment', 'posture', 'point']);
  });

  it('the symbol editor only registers its own eeschema actions (no W = Draw Wires)', () => {
    const unsupported: string[] = [];
    const am = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: SYMEDIT_SCOPES, include: symeditIncludes, onUnsupported: (id) => void unsupported.push(id) });
    let pins = 0;
    am.implement('eeschema.SymbolDrawing.placeSymbolPin', () => void pins++);
    expect(am.handleKeydown(ev('p', { code: 'KeyP' }))).toBe(true);
    expect(pins).toBe(1);
    expect(am.handleKeydown(ev('w', { code: 'KeyW' }))).toBe(false);
    expect(am.handleKeydown(ev('a', { code: 'KeyA' }))).toBe(false);
    // 符號編輯器有的 KiCad 鍵：R 旋轉、E 屬性、Ctrl+D 複製
    for (const [k, mods] of [['r', {}], ['e', {}], ['d', { ctrlKey: true }]] as const) expect(am.handleKeydown(ev(k, { code: `Key${k.toUpperCase()}`, ...mods })), k).toBe(true);
    expect(unsupported).toEqual(['eeschema.InteractiveEdit.rotateCCW', 'eeschema.InteractiveEdit.properties', 'common.Interactive.duplicate']);
  });

  it('the schematic editor does not register simulator or symbol editor actions (Ctrl+S is Save)', () => {
    const unsupported: string[] = [];
    const am = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: EESCHEMA_SCOPES, include: eeschemaIncludes, onUnsupported: (id) => void unsupported.push(id) });
    let saved = 0;
    am.implement('common.Control.save', () => void saved++);
    expect(am.handleKeydown(ev('s', { code: 'KeyS', ctrlKey: true }))).toBe(true);
    expect(saved).toBe(1);
    for (const [k, mods] of [['o', { ctrlKey: true }], ['s', { ctrlKey: true, shiftKey: true }], ['r', {}], ['p', {}]] as const) am.handleKeydown(ev(k, { code: `Key${k.toUpperCase()}`, ...mods }));
    expect(unsupported).toEqual(['common.Control.open', 'common.Control.saveAs', 'eeschema.InteractiveEdit.rotateCCW', 'eeschema.InteractiveDrawing.placePowerSymbol']);
    // 選單與工具列不會用到被排除的動作
    for (const id of [...Object.values(EESCHEMA_MENU_ACTIONS), ...toolbarActions([...EESCHEMA_TOOLBARS.LEFT, ...EESCHEMA_TOOLBARS.RIGHT, ...EESCHEMA_TOOLBARS.TOP_MAIN, ...(EESCHEMA_TOOLBARS.TOP_AUX ?? [])])]) expect(eeschemaIncludes(id), id).toBe(true);
  });

  it('fixed keys (Quit Ctrl+Q, Close Ctrl+W) dispatch, get alternates and never reach user.hotkeys', () => {
    const { am, unsupported } = mk();
    const ran: string[] = [];
    am.implement('common.Control.quit', () => void ran.push('quit'));
    am.implement('common.Control.close', () => void ran.push('close'));
    expect(am.handleKeydown(ev('q', { code: 'KeyQ', ctrlKey: true, altKey: true }))).toBe(true);
    expect(am.handleKeydown(ev('w', { code: 'KeyW', ctrlKey: true, altKey: true }))).toBe(true);
    // 全螢幕＋Keyboard Lock 時瀏覽器才會把 Ctrl+Q／Ctrl+W 交給網頁
    am.shortcuts.setKeyboardLocked(true);
    expect(am.handleKeydown(ev('q', { code: 'KeyQ', ctrlKey: true }))).toBe(true);
    expect(am.handleKeydown(ev('w', { code: 'KeyW', ctrlKey: true }))).toBe(true);
    expect(ran).toEqual(['quit', 'close', 'quit', 'close']);
    expect(unsupported).toEqual([]);
    // 匯出仍與 KiCad 寫出的檔案相同：quit 的鍵是空的、沒有 close 這一行，也不能自訂
    expect(am.shortcuts.exportHotkeys()).toBe(KICAD10_HOTKEYS.split('\n').filter((l) => /^(eeschema|common)\./.test(l)).map((l) => l + '\n').join(''));
    expect(() => am.shortcuts.setBinding('common.Control.close', 'F9')).toThrow(/not customizable/);
    expect(am.shortcuts.importHotkeys('common.Control.close\tF9\t\n').unknown).toEqual(['common.Control.close']);
  });

  it('keyText shows fixed keys and browser-reserved alternates', () => {
    const { am } = mk();
    expect(am.keyText('common.Control.quit')).toBe('Ctrl+Q / Ctrl+Alt+Q');
    expect(am.keyText('common.Control.close')).toBe('Ctrl+W / Ctrl+Alt+W');
    expect(am.keyText('common.Interactive.cancel')).toBe('Esc');
    expect(am.keyText('common.Control.save')).toBe('Ctrl+S');
    expect(am.keyText('common.Control.new')).toBe('Ctrl+N / Ctrl+Alt+N');
  });

  it('keyboard lock (EDA fullscreen) drops the alternates and notifies menus and toolbars', () => {
    const { am } = mk();
    let changes = 0;
    am.onChange(() => void changes++);
    am.setKeyboardLocked(true);
    expect(changes).toBe(1);
    expect(am.keyText('common.Control.close')).toBe('Ctrl+W');
    expect(am.keyText('common.Control.new')).toBe('Ctrl+N');
    // 鎖定時替代鍵不再分派（與 KiCad 相同，只有原本的鍵）
    expect(am.handleKeydown(ev('n', { code: 'KeyN', ctrlKey: true, altKey: true }))).toBe(false);
    am.setKeyboardLocked(false);
    expect(changes).toBe(2);
    expect(am.keyText('common.Control.new')).toBe('Ctrl+N / Ctrl+Alt+N');
  });
});

describe('recorded KiCad 10 toolbars and icons', () => {
  const ids = new Set(parseHotkeys(KICAD10_HOTKEYS).map((h) => h.id));
  const all = [...EESCHEMA_TOOLBARS.LEFT, ...EESCHEMA_TOOLBARS.RIGHT, ...EESCHEMA_TOOLBARS.TOP_MAIN];

  it('every toolbar file parses and every tool is a real KiCad action', () => {
    for (const f of readdirSync(new URL('toolbars/', dir))) {
      const set = parseToolbars(readFileSync(new URL(`toolbars/${f}`, dir), 'utf8'));
      for (const id of toolbarActions([...set.LEFT, ...set.RIGHT, ...set.TOP_MAIN])) expect(ids.has(id), `${f}: ${id}`).toBe(true);
    }
    expect(toolbarActions(EESCHEMA_TOOLBARS.RIGHT)).toContain('eeschema.InteractiveDrawingLineWireBus.drawWires');
  });

  it('every schematic and symbol editor toolbar action has a hand-drawn icon with well-formed markup', () => {
    for (const id of toolbarActions([...all, ...SYMEDIT_TOOLBARS.LEFT, ...SYMEDIT_TOOLBARS.RIGHT, ...SYMEDIT_TOOLBARS.TOP_MAIN])) {
      const svg = ICONS[id];
      expect(svg, id).toBeTruthy();
      // 每個元素都要自我封閉或有對應的結束標籤；不得有 style 屬性（嚴格 CSP）
      const open = (svg.match(/<(?!\/)[a-z]+[^>]*[^/]>/g) ?? []).length;
      const close = (svg.match(/<\/[a-z]+>/g) ?? []).length;
      expect(open, id).toBe(close);
      expect(svg, id).not.toMatch(/style=/);
    }
  });
});

describe('dock layout', () => {
  it('keeps only known panels with valid sides and clamps widths', () => {
    const l = parseDockLayout(JSON.stringify({ panels: { tree: { side: 'right', visible: false }, props: { side: 'up', visible: true }, evil: { side: 'left', visible: true } }, width: { left: 5000, right: 'x' } }), ['tree', 'props']);
    expect(l.panels).toEqual({ tree: { side: 'right', visible: false } });
    expect(l.width.left).toBe(640);
    expect(l.width.right).toBe(260);
  });

  it('falls back to defaults for malformed storage', () => {
    for (const raw of [null, '', '{bad', '42', '"x"', '{"panels":null}']) expect(parseDockLayout(raw, ['a'])).toEqual({ panels: {}, width: { left: 260, right: 260 } });
    expect(clampWidth(10)).toBe(160);
    expect(clampWidth(300.4)).toBe(300);
  });
});

describe('schematic context menus (recorded from KiCad 10)', () => {
  const kinds = Object.keys(SCH_CONTEXT_MENUS) as SchContextKind[];
  const paths = (items: MenuEntry[]): string[] => menuPaths(items);

  it('every recorded object kind has a context menu file and it parses', () => {
    const files = readdirSync(dir).filter((f) => f.startsWith('schematic-context-') && f.endsWith('.md'));
    expect(files.map((f) => f.slice('schematic-context-'.length, -3)).sort()).toEqual([...kinds].sort());
    for (const k of kinds) expect(SCH_CONTEXT_MENUS[k].length, k).toBeGreaterThan(5);
  });

  it('the context map only uses recorded paths and real KiCad action names, and recorded keys match the action defaults', () => {
    const all = new Set(kinds.flatMap((k) => paths(SCH_CONTEXT_MENUS[k])));
    const hk = new Map(parseHotkeys(KICAD10_HOTKEYS).map((h) => [h.id, h.key]));
    for (const [p, id] of Object.entries(SCH_CONTEXT_ACTIONS)) {
      expect(all.has(p), p).toBe(true);
      expect(hk.has(id), id).toBe(true);
    }
    let checked = 0;
    const walk = (items: MenuEntry[], prefix: string): void => {
      for (const e of items) {
        if (e.type === 'menu') walk(e.items, `${prefix}${e.label}/`);
        else if (e.type === 'item' && e.key) {
          const id = SCH_CONTEXT_ACTIONS[`${prefix}${e.label.replace(/(\.\.\.|…)$/, '')}`];
          if (id) {
            expect(hk.get(id), `${prefix}${e.label}`).toBe(e.key);
            checked++;
          }
        }
      }
    };
    for (const k of kinds) walk(SCH_CONTEXT_MENUS[k], '');
    expect(checked).toBeGreaterThan(100);
  });

  it('chooses the menu by selection: none, one kind, or the common items of several kinds', () => {
    expect(composeContextMenu([])).toBe(SCH_CONTEXT_MENUS.none);
    expect(composeContextMenu(['symbol', 'symbol'])).toEqual(SCH_CONTEXT_MENUS.symbol);
    const mixed = paths(composeContextMenu(['symbol', 'wire']));
    expect(mixed).toContain('Move');
    expect(mixed).toContain('Transform Selection/Rotate Clockwise');
    expect(mixed).not.toContain('Break');
    expect(mixed).not.toContain('Edit Main Fields/Edit Value');
    // 沒有記錄的物件：各物件選單的共同項目
    expect(composeContextMenu([null])).toBe(SCH_CONTEXT_GENERIC);
    expect(paths(SCH_CONTEXT_GENERIC)).toEqual(expect.arrayContaining(['Move', 'Drag', 'Cut', 'Delete', 'Select All']));
    const top = SCH_CONTEXT_GENERIC.filter((e) => e.type !== 'separator');
    expect(SCH_CONTEXT_GENERIC[0]!.type).not.toBe('separator');
    expect(SCH_CONTEXT_GENERIC[SCH_CONTEXT_GENERIC.length - 1]!.type).not.toBe('separator');
    expect(top.length).toBeGreaterThan(8);
  });

  it('a single-unit symbol is the multi-unit menu without Symbol Unit and Body Style', () => {
    expect(withoutEntries(SCH_CONTEXT_MENUS['multi-unit-symbol'], ['Symbol Unit', 'Body Style'])).toEqual(SCH_CONTEXT_MENUS.symbol);
  });

  it('builds the Symbol Unit submenu in the recorded KiCad format', () => {
    const rec = SCH_CONTEXT_MENUS['multi-unit-symbol'].find((e) => e.type === 'menu' && e.label === 'Symbol Unit') as Extract<MenuEntry, { type: 'menu' }>;
    expect(unitSubmenu(5, new Set([1]))).toEqual(rec.items);
    expect(unitSubmenu(2, new Set([1, 2])).map((e) => (e.type === 'item' ? e.label : '---'))).toEqual(['A (already placed)', 'B (already placed)']);
    expect([1, 2, 26, 27, 52, 53, 702].map(unitLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AZ', 'BA', 'ZZ']);
  });

  it('reads the zoom and grid presets from the recording', () => {
    expect(SCH_ZOOM_PRESETS.length).toBe(21);
    expect(SCH_ZOOM_PRESETS[0]).toBe(0.05);
    expect(SCH_ZOOM_PRESETS[SCH_ZOOM_PRESETS.length - 1]).toBe(100);
    expect(SCH_GRID_PRESETS.map((g) => g.mm)).toEqual([2.54, 1.27, 0.635, 0.254]);
    expect(SCH_GRID_PRESETS[1]!.label).toBe('50 mils (1.27 mm)');
  });
});

// ---- PARITY §3.4：docs/KICAD10_HOTKEYS.md 逐列驗收 ----

/** 美式鍵盤上按下 KiCad 鍵名（例如 'Ctrl+Shift+.'、'~'、'Alt+<'）時瀏覽器送出的 keydown。 */
function usKeyEvent(text: string): KeyEventLike & { prevented: boolean } {
  const SHIFT_OF: Record<string, string> = { '`': '~', '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?' };
  const CODE_OF: Record<string, string> = { '`': 'Backquote', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period', '/': 'Slash' };
  const NAMED: Record<string, string> = { Back: 'Backspace', Del: 'Delete', Ins: 'Insert', Return: 'Enter', Esc: 'Escape', Space: ' ', Tab: 'Tab', Home: 'Home', End: 'End', PgUp: 'PageUp', PgDn: 'PageDown', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight' };
  const parts = text.endsWith('++') ? [...text.slice(0, -2).split('+').filter(Boolean), '+'] : text.split('+');
  const last = parts.pop()!;
  const mods = { ctrlKey: parts.includes('Ctrl'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift') };
  let key: string;
  let code: string;
  if (NAMED[last]) [key, code] = [NAMED[last], last === 'Space' ? 'Space' : NAMED[last]];
  else if (/^F\d+$/.test(last)) [key, code] = [last, last];
  else if (/^[A-Z]$/.test(last)) [key, code] = [mods.shiftKey ? last : last.toLowerCase(), `Key${last}`];
  else if (/^\d$/.test(last)) [key, code] = [mods.shiftKey ? SHIFT_OF[last] : last, `Digit${last}`];
  else if (CODE_OF[last]) [key, code] = [mods.shiftKey ? SHIFT_OF[last] : last, CODE_OF[last]];
  else {
    const base = Object.keys(SHIFT_OF).find((b) => SHIFT_OF[b] === last);
    if (!base) throw new Error(`no US key for ${text}`);
    [key, code, mods.shiftKey] = [last, CODE_OF[base] ?? `Digit${base}`, true];
  }
  return ev(key, { code, ...mods });
}

describe('docs/KICAD10_HOTKEYS.md row by row (PARITY §3.4)', () => {
  const docRows = readFileSync(new URL('../../../docs/KICAD10_HOTKEYS.md', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => /^\| .+ \| `/.test(l))
    .map((l) => {
      const c = l.slice(2, -2).split(' | ');
      const key = c[1].replace(/^``\s(.*)\s``$/, '$1').replace(/^`(.*)`$/, '$1').replace('\\|', '|');
      return { name: c[0], key, scope: c[2], browser: c[3], id: c[4].replace(/^`(.*)`$/, '$1') };
    });
  const hotkeys = new Map(parseHotkeys(KICAD10_HOTKEYS).map((h) => [h.id, h]));
  const SCOPE_OK: Record<string, (id: string) => boolean> = {
    原理圖: (id) => id.startsWith('eeschema.') && eeschemaIncludes(id),
    符號編輯器: (id) => id.startsWith('eeschema.') && symeditIncludes(id) && !eeschemaIncludes(id),
    模擬器: (id) => /^eeschema\.(Simulation|Simulator)\./.test(id),
    PCB: (id) => id.startsWith('pcbnew.'),
    封裝編輯器: (id) => id.startsWith('pcbnew.'),
    'PCB（調校中）': (id) => id.startsWith('pcbnew.'),
    '3D 檢視器': (id) => id.startsWith('3DViewer.'),
    共用: (id) => id.startsWith('common.'),
  };

  it('every row names a distinct KiCad action whose default key is the row key, in the right scope', () => {
    expect(docRows.length).toBe(239);
    expect(new Set(docRows.map((r) => r.id)).size).toBe(239);
    for (const r of docRows) {
      const h = hotkeys.get(r.id);
      const keys = [h?.key, h?.key2, FIXED_KEYS[r.id]].filter(Boolean);
      expect(h || FIXED_KEYS[r.id], `${r.name}: ${r.id}`).toBeTruthy();
      expect(keys, `${r.name}: ${r.id}`).toContain(r.key);
      expect(SCOPE_OK[r.scope]?.(r.id), `${r.name}: ${r.id} in ${r.scope}`).toBe(true);
    }
  });

  // 實際的編輯器設定：原理圖（原理圖＋共用列）、符號編輯器（符號編輯器＋共用列）。按下該列的鍵（美式鍵盤），被分派到的就是該列的動作
  const editors = [
    // 共用鍵被編輯器自己的動作蓋掉（KiCad 錄下的選單也是這樣：原理圖 Place Global Labels Ctrl+L、Place Hierarchical Labels H；
    // 符號編輯器 New Symbol Ctrl+N、Save Library As Ctrl+Shift+S）。End 同時是 Double-click 與 Finish（KiCad 依目前工具決定），
    // 這裡登錄在前的 Double-click 先接到；原理圖的 Double-click 在繪圖中就是結束繪製。
    {
      name: 'schematic', scopes: EESCHEMA_SCOPES, include: eeschemaIncludes, rows: ['原理圖', '共用'],
      shadowed: [
        'H: common.Control.highContrastModeCycle → eeschema.InteractiveDrawing.placeHierarchicalLabel',
        'Ctrl+L: common.Control.libraryTreeSearch → eeschema.InteractiveDrawing.placeGlobalLabel',
        'Alt+3: common.Control.show3DViewer → eeschema.InteractiveSelection.SelectNode',
        'End: common.Interactive.finish → common.Control.cursorDblClick',
      ],
    },
    {
      name: 'symbol editor', scopes: SYMEDIT_SCOPES, include: symeditIncludes, rows: ['符號編輯器', '共用'],
      shadowed: [
        'Ctrl+N: common.Control.new → eeschema.SymbolLibraryControl.newSymbol',
        'Ctrl+Alt+N: common.Control.new → eeschema.SymbolLibraryControl.newSymbol',
        'Ctrl+Shift+S: common.Control.saveAs → eeschema.SymbolLibraryControl.saveLibraryAs',
        'End: common.Interactive.finish → common.Control.cursorDblClick',
      ],
    },
  ];
  for (const ed of editors) {
    it(`${ed.name}: pressing each row's key (and the alternate of a reserved key) dispatches that row's action`, () => {
      let got: string[] = [];
      const shadowed: string[] = [];
      const am = new ActionManager({ hotkeys: KICAD10_HOTKEYS, scopes: ed.scopes, include: ed.include, onUnsupported: (id) => void got.push(id) });
      let n = 0;
      for (const r of docRows.filter((x) => ed.rows.includes(x.scope))) {
        const presses = [r.key];
        const alt = am.shortcuts.autoAlternate(r.id);
        if (r.browser.includes('保留')) {
          expect(alt, `${r.name}: alternate`).toBeTruthy();
          presses.push(alt!);
        }
        for (const k of presses) {
          got = [];
          const e = usKeyEvent(k);
          expect(am.handleKeydown(e), `${r.name}: ${k}`).toBe(true);
          expect(e.prevented, `${r.name}: ${k}`).toBe(true);
          expect(got.length, `${r.name}: ${k}`).toBe(1);
          if (got[0] !== r.id) shadowed.push(`${k}: ${r.id} → ${got[0]}`);
          n++;
        }
      }
      expect(n).toBeGreaterThan(60);
      expect(shadowed).toEqual(ed.shadowed);
    });
  }
});

describe('PCB editor context menus (recorded from KiCad 10)', () => {
  const kinds = Object.keys(PCB_CONTEXT_MENUS) as PcbContextKind[];
  const paths = (items: MenuEntry[]): string[] => menuPaths(items);

  it('every recorded selection has a context menu file and it parses', () => {
    const files = readdirSync(dir).filter((f) => f.startsWith('pcbnew-context-') && f.endsWith('.md'));
    expect(files.map((f) => f.slice('pcbnew-context-'.length, -3)).sort()).toEqual([...kinds, 'router', 'router-diffpair', 'router-idle', 'router-net', 'tuner'].sort());
    for (const k of kinds) expect(PCB_CONTEXT_MENUS[k].length, k).toBeGreaterThan(5);
    expect(PCB_ROUTER_MENUS.routing.length).toBeGreaterThan(5);
  });

  it('the context map only uses recorded paths and real KiCad action names, and recorded keys match the action defaults', () => {
    const menus = [...kinds.map((k) => PCB_CONTEXT_MENUS[k]), PCB_ROUTER_MENUS.routing, PCB_ROUTER_MENUS.routingNet, PCB_ROUTER_MENUS.diffPair, PCB_ROUTER_MENUS.idle, PCB_TUNER_MENU];
    const all = new Set(menus.flatMap((m) => paths(m)));
    const hk = new Map(parseHotkeys(KICAD10_HOTKEYS).map((h) => [h.id, h.key]));
    for (const [p, id] of Object.entries(PCB_CONTEXT_ACTIONS)) {
      expect(all.has(p), p).toBe(true);
      expect(hk.has(id), id).toBe(true);
    }
    let checked = 0;
    const walk = (items: MenuEntry[], prefix: string): void => {
      for (const e of items) {
        if (e.type === 'menu') walk(e.items, `${prefix}${e.label}/`);
        else if (e.type === 'item' && e.key) {
          const id = PCB_CONTEXT_ACTIONS[`${prefix}${e.label.replace(/(\.\.\.|…)$/, '')}`];
          if (id) {
            expect(hk.get(id), `${prefix}${e.label}`).toBe(e.key);
            checked++;
          }
        }
      }
    };
    for (const m of menus) walk(m, '');
    expect(checked).toBeGreaterThan(100);
  });

  it('chooses the menu by selection like KiCad: count-dependent items and mixed selections', () => {
    expect(composePcbContextMenu([])).toBe(PCB_CONTEXT_MENUS.none);
    expect(composePcbContextMenu(['footprint'])).toBe(PCB_CONTEXT_MENUS.footprint);
    expect(composePcbContextMenu(['footprint', 'footprint'])).toEqual(PCB_CONTEXT_MENUS['footprint-pair']);
    expect(composePcbContextMenu(['footprint', 'footprint', 'footprint'])).toEqual(PCB_CONTEXT_MENUS.footprints);
    // 四個封裝：同三個（Distribute 在，Clearance Resolution 不在）
    const four = paths(composePcbContextMenu(['footprint', 'footprint', 'footprint', 'footprint']));
    expect(four).toContain('Align/Distribute/Distribute Horizontally by Centers');
    expect(four).not.toContain('Clearance Resolution');
    expect(paths(composePcbContextMenu(['track', 'track']))).toEqual(paths(PCB_CONTEXT_MENUS.tracks));
    const three = paths(composePcbContextMenu(['track', 'track', 'track']));
    expect(three).not.toContain('Clearance Resolution');
    expect(three).toContain('Align/Distribute/Distribute Vertically with Even Gaps');
    expect(paths(composePcbContextMenu(['pad', 'footprint']))).toEqual(paths(PCB_CONTEXT_MENUS['pad-footprint']));
    const mixed = paths(composePcbContextMenu(['footprint', 'via']));
    expect(mixed).toContain('Move');
    expect(mixed).toContain('Position/Move Exactly');
    expect(mixed).not.toContain('Open in Footprint Editor');
    expect(composePcbContextMenu([null])).toBe(PCB_CONTEXT_GENERIC);
    expect(paths(PCB_CONTEXT_GENERIC)).toEqual(expect.arrayContaining(['Move', 'Cut', 'Delete', 'Select All']));
    expect(PCB_CONTEXT_GENERIC[0]!.type).not.toBe('separator');
  });

  it('composes the group menus recorded in KiCad 10.0.8 (rec-pcb29, rec-pcb30, rec-pcb31)', () => {
    // 群組＋焊盤；群組＋封裝；進入群組後選一個成員；進入群組（成員全選）後在空白處
    expect(paths(composePcbContextMenu(['group', 'pad']))).toEqual(paths(PCB_CONTEXT_MENUS['group-pad']));
    expect(paths(composePcbContextMenu(['footprint', 'group']))).toEqual(paths(PCB_CONTEXT_MENUS['group-footprint']));
    expect(paths(withLeaveGroup(composePcbContextMenu(['footprint'])))).toEqual(paths(PCB_CONTEXT_MENUS['group-member']));
    expect(paths(withLeaveGroup(composePcbContextMenu(['footprint', 'footprint'])))).toEqual(paths(PCB_CONTEXT_MENUS['group-entered']));
    expect(withLeaveGroup(withLeaveGroup(PCB_CONTEXT_MENUS.footprint))).toEqual(withLeaveGroup(PCB_CONTEXT_MENUS.footprint));
  });

  it('shows Unlock when the selection is locked, and reads the grid list from the recording', () => {
    const lockLabels = (m: MenuEntry[]): string[] => (m.find((e) => e.type === 'menu' && e.label === 'Locking') as Extract<MenuEntry, { type: 'menu' }>).items.flatMap((e) => (e.type === 'item' ? [e.label] : []));
    expect(lockLabels(lockingSubmenu(PCB_CONTEXT_MENUS.footprint, true))).toEqual(['Unlock', 'Toggle Lock']);
    expect(lockLabels(lockingSubmenu(PCB_CONTEXT_MENUS.footprint, false))).toEqual(['Lock', 'Toggle Lock']);
    expect(PCB_GRID_PRESETS.length).toBe(22);
    expect(PCB_GRID_PRESETS[0]).toEqual({ label: '25.4000 mm (1000.00 mils)', mm: 25.4 });
  });
});
