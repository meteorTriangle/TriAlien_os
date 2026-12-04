import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ActionManager, EESCHEMA_MENUS, EESCHEMA_MENU_ACTIONS, EESCHEMA_SCOPES, EESCHEMA_TOOLBARS, ICONS, KICAD10_HOTKEYS, SYMEDIT_MENUS, SYMEDIT_MENU_ACTIONS, SYMEDIT_SCOPES, SYMEDIT_TOOLBARS, clampWidth, menuPaths, parseDockLayout, parseHotkeys, parseMenuMarkdown, parseToolbars, symeditIncludes, toolbarActions, type MenuEntry } from './index';
import type { KeyEventLike } from '@webos/settings';

const dir = new URL('./kicad10/', import.meta.url);
const ev = (key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike & { prevented: boolean } => ({ key, code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...mods });

describe('recorded KiCad 10 menus', () => {
  it('every recorded window parses into a non-empty menu tree', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md');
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
    ['schematic', EESCHEMA_MENUS, EESCHEMA_MENU_ACTIONS],
    ['symbol editor', SYMEDIT_MENUS, SYMEDIT_MENU_ACTIONS],
  ];

  for (const [name, menus, map] of editors) {
    it(`the ${name} menu map only uses real menu paths and real KiCad action names`, () => {
      const paths = new Set(menuPaths(menus));
      const ids = new Set(parseHotkeys(KICAD10_HOTKEYS).map((h) => h.id));
      for (const [p, id] of Object.entries(map)) {
        expect(paths.has(p), p).toBe(true);
        expect(ids.has(id), id).toBe(true);
      }
    });

    it(`${name}: menu keys recorded from KiCad agree with the default hotkeys of the mapped action`, () => {
      const keys = new Map(parseHotkeys(KICAD10_HOTKEYS).map((h) => [h.id, h.key]));
      let checked = 0;
      const walk = (items: MenuEntry[], prefix: string): void => {
        for (const e of items) {
          if (e.type === 'menu') walk(e.items, `${prefix}${e.label}/`);
          else if (e.type === 'item' && e.key) {
            const id = map[`${prefix}${e.label.replace(/(\.\.\.|…)$/, '')}`];
            // Quit 的 Ctrl+Q 是 wx 的標準選單鍵，不在 user.hotkeys（FIXED_KEYS）
            if (id && id !== 'common.Control.quit') {
              expect(keys.get(id), `${prefix}${e.label}`).toBe(e.key);
              checked++;
            }
          }
        }
      };
      walk(menus, '');
      expect(checked).toBeGreaterThan(10);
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

  it('keyText shows fixed keys and browser-reserved alternates', () => {
    const { am } = mk();
    expect(am.keyText('common.Control.quit')).toBe('Ctrl+Q');
    expect(am.keyText('common.Control.save')).toBe('Ctrl+S');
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
