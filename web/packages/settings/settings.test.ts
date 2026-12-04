import { describe, expect, it } from 'vitest';
import { MemoryStorage, Settings, Shortcuts, Theme, comboId, comboText, eventCombo, eventKey, formatCombo, is, isTextInput, parseCombo, resolveTheme, type KeyEventLike, type ThemeTargets } from './index';

const KEY = 'webos.settings.v1:u1';
const mk = (storage = new MemoryStorage()) => ({ storage, settings: new Settings({ storage, storageKey: KEY }) });

describe('Settings', () => {
  it('returns defaults, stores values and persists them', () => {
    const { storage, settings } = mk();
    const size = settings.define('editor.fontSize', { default: 14, validate: is.number });
    expect(settings.get(size)).toBe(14);
    settings.set(size, 18);
    expect(settings.get(size)).toBe(18);
    const again = new Settings({ storage, storageKey: KEY });
    expect(again.get(again.define('editor.fontSize', { default: 14, validate: is.number }))).toBe(18);
    expect(JSON.parse(storage.getItem(KEY)!)).toEqual({ v: 1, values: { 'editor.fontSize': 18 } });
  });

  it('validates values on set and ignores invalid stored values', () => {
    const { storage, settings } = mk();
    const mode = settings.define('ui.mode', { default: 'a', validate: is.oneOf('a', 'b') });
    expect(() => settings.set(mode, 'zzz' as 'a')).toThrow(TypeError);
    storage.setItem(KEY, JSON.stringify({ v: 1, values: { 'ui.mode': 'bogus' } }));
    settings.reload();
    expect(settings.get(mode)).toBe('a');
  });

  it('rejects bad and duplicate keys', () => {
    const { settings } = mk();
    expect(() => settings.define('bad key', { default: 1, validate: is.number })).toThrow();
    settings.define('x.y', { default: 1, validate: is.number });
    expect(() => settings.define('x.y', { default: 1, validate: is.number })).toThrow('already defined');
  });

  it('preserves unknown keys and unknown top-level fields when writing', () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, JSON.stringify({ v: 1, values: { 'future.thing': { a: 1 }, 'x.n': 1 }, other: 'keep' }));
    const settings = new Settings({ storage, storageKey: KEY });
    const n = settings.define('x.n', { default: 0, validate: is.number });
    settings.set(n, 2);
    expect(JSON.parse(storage.getItem(KEY)!)).toEqual({ v: 1, values: { 'future.thing': { a: 1 }, 'x.n': 2 }, other: 'keep' });
    expect(settings.getRaw('future.thing')).toEqual({ a: 1 });
    expect(settings.keys().sort()).toEqual(['future.thing', 'x.n']);
  });

  it('migrates an unversioned flat object and survives corrupt storage', () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, JSON.stringify({ 'a.b': 5, __proto__: { x: 1 } }));
    const s1 = new Settings({ storage, storageKey: KEY });
    expect(s1.get(s1.define('a.b', { default: 0, validate: is.number }))).toBe(5);
    storage.setItem(KEY, '{not json');
    const s2 = new Settings({ storage, storageKey: KEY });
    expect(s2.get(s2.define('a.b', { default: 7, validate: is.number }))).toBe(7);
    storage.setItem(KEY, '[1,2]');
    expect(new Settings({ storage, storageKey: KEY }).keys()).toEqual([]);
  });

  it('is not poisoned by __proto__ keys', () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, '{"v":1,"values":{"__proto__":{"polluted":true}}}');
    const s = new Settings({ storage, storageKey: KEY });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(s.keys()).toEqual([]);
    expect(is.stringRecord(JSON.parse('{"__proto__":"x"}'))).toBe(false);
  });

  it('emits change events (set, reset, reload) and skips no-op writes', () => {
    const { storage, settings } = mk();
    const k = settings.define('a.b', { default: 1, validate: is.number });
    const seen: unknown[] = [];
    const off = settings.on((c) => seen.push([c.key, c.value, c.oldValue]));
    const perKey: number[][] = [];
    settings.onKey(k, (v, old) => perKey.push([v, old]));
    settings.set(k, 2);
    settings.set(k, 2);
    settings.reset(k);
    settings.reset(k);
    expect(seen).toEqual([['a.b', 2, undefined], ['a.b', undefined, 2]]);
    expect(perKey).toEqual([[2, 1], [1, 2]]);
    storage.setItem(KEY, JSON.stringify({ v: 1, values: { 'a.b': 9 } })); // 另一個視窗寫入
    settings.reload();
    expect(settings.get(k)).toBe(9);
    expect(seen.at(-1)).toEqual(['a.b', 9, undefined]);
    off();
    settings.set(k, 10);
    expect(seen).toHaveLength(3);
  });

  it('does not clobber keys written by another instance (read-modify-write)', () => {
    const { storage, settings } = mk();
    const other = new Settings({ storage, storageKey: KEY });
    const a = settings.define('a', { default: 0, validate: is.number });
    const b = other.define('b', { default: 0, validate: is.number });
    settings.set(a, 1);
    other.set(b, 2);
    settings.set(a, 3);
    expect(JSON.parse(storage.getItem(KEY)!).values).toEqual({ a: 3, b: 2 });
  });

  it('watch() reloads on storage events for its key only', () => {
    const { storage, settings } = mk();
    const k = settings.define('a', { default: 0, validate: is.number });
    const handlers = new Set<(ev: { key: string | null }) => void>();
    const target = { addEventListener: (_t: 'storage', fn: (ev: { key: string | null }) => void) => void handlers.add(fn), removeEventListener: (_t: 'storage', fn: (ev: { key: string | null }) => void) => void handlers.delete(fn) };
    const off = settings.watch(target);
    storage.setItem(KEY, JSON.stringify({ v: 1, values: { a: 4 } }));
    for (const h of handlers) h({ key: 'unrelated' });
    expect(settings.get(k)).toBe(0);
    for (const h of handlers) h({ key: KEY });
    expect(settings.get(k)).toBe(4);
    off();
    expect(handlers.size).toBe(0);
  });

  it('namespaces', () => {
    const { settings } = mk();
    const ns = settings.ns('files');
    const k = ns.define('showHidden', { default: false, validate: is.boolean });
    ns.set(k, true);
    expect(k.key).toBe('files.showHidden');
    expect(ns.get(k)).toBe(true);
    expect(settings.getRaw('files.showHidden')).toBe(true);
  });

  it('survives a storage that throws on write', () => {
    const storage = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
    const s = new Settings({ storage, storageKey: KEY });
    const k = s.define('a', { default: 0, validate: is.number });
    expect(() => s.set(k, 1)).not.toThrow();
  });

  it('validators', () => {
    expect(is.string('a') && is.boolean(false) && is.number(1)).toBe(true);
    expect(is.number(NaN)).toBe(false);
    expect(is.stringRecord({ a: 'b' })).toBe(true);
    expect(is.stringRecord({ a: 1 })).toBe(false);
    expect(is.stringRecord([])).toBe(false);
    expect(is.oneOf('a')('b')).toBe(false);
  });
});

const ev = (key: string, mods: Partial<Pick<KeyEventLike, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'repeat' | 'target' | 'code' | 'isComposing'>> = {}) => {
  const e = { key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods, prevented: false, preventDefault() { this.prevented = true; } };
  return e;
};

describe('combo parsing and formatting', () => {
  it('parses modifiers, aliases and Mod per platform', () => {
    expect(comboId(parseCombo('Ctrl+Shift+Z', 'other')!)).toBe('ctrl+shift+z');
    expect(comboId(parseCombo('shift+ctrl+z', 'other')!)).toBe('ctrl+shift+z');
    expect(comboId(parseCombo('Mod+S', 'mac')!)).toBe('meta+s');
    expect(comboId(parseCombo('Mod+S', 'other')!)).toBe('ctrl+s');
    expect(comboId(parseCombo('Esc', 'other')!)).toBe('escape');
    expect(comboId(parseCombo('Alt+Left', 'other')!)).toBe('alt+arrowleft');
    expect(comboId(parseCombo('Ctrl+Space', 'other')!)).toBe('ctrl+space');
    expect(comboId(parseCombo('Ctrl++', 'other')!)).toBe('ctrl++');
    expect(comboId(parseCombo('F5', 'other')!)).toBe('f5');
  });

  it('rejects malformed combos', () => {
    for (const bad of ['', 'Ctrl+', '+Z', 'Foo+Z', 'Ctrl+Shift', 'Ctrl+ab!', 'Ctrl+Z+']) expect(parseCombo(bad, 'other'), bad).toBeNull();
  });

  it('formats for display', () => {
    expect(formatCombo('Mod+Shift+Z', 'mac')).toBe('⇧⌘Z');
    expect(formatCombo('Mod+Shift+Z', 'other')).toBe('Ctrl+Shift+Z');
    expect(formatCombo('Alt+Left', 'other')).toBe('Alt+←');
    expect(formatCombo('Delete', 'other')).toBe('Del');
    expect(formatCombo('F5', 'other')).toBe('F5');
    expect(formatCombo('garbage++x', 'other')).toBe('garbage++x');
  });

  it('eventKey prefers the key, falls back to the physical code', () => {
    expect(eventKey({ key: 'Z', code: 'KeyZ' })).toBe('z');
    expect(eventKey({ key: 'Ω', code: 'KeyZ' })).toBe('z');
    expect(eventKey({ key: 'ㄈ', code: 'KeyZ' })).toBe('z');
    expect(eventKey({ key: 'Escape' })).toBe('escape');
    expect(eventKey({ key: 'Up' })).toBe('arrowup');
  });

  it('comboText is the inverse of parseCombo and ignores bare modifiers', () => {
    for (const text of ['Ctrl+Shift+Z', 'Alt+Left', 'Ctrl+Space', 'Delete', 'F5', 'Esc', 'Ctrl+Alt+Shift+Meta+A', 'Ctrl++']) {
      const c = parseCombo(text, 'other')!;
      expect(comboId(parseCombo(comboText(c)!, 'other')!)).toBe(comboId(c));
    }
    expect(comboText(eventCombo(ev('Z', { ctrlKey: true, shiftKey: true, code: 'KeyZ' })))).toBe('Ctrl+Shift+Z');
    expect(comboText(eventCombo(ev('Control', { ctrlKey: true })))).toBeNull();
    expect(comboText(eventCombo(ev('Shift', { shiftKey: true })))).toBeNull();
    expect(comboText(eventCombo(ev('ArrowUp')))).toBe('Up');
  });

  it('isTextInput', () => {
    expect(isTextInput({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTextInput({ tagName: 'input' })).toBe(true);
    expect(isTextInput({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTextInput({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextInput({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTextInput({ tagName: 'DIV' })).toBe(false);
    expect(isTextInput(null)).toBe(false);
    expect(isTextInput('x')).toBe(false);
  });
});

describe('Shortcuts', () => {
  it('dispatches registered shortcuts and prevents default', () => {
    const sc = new Shortcuts({ platform: 'other' });
    const calls: string[] = [];
    sc.register({ id: 'edit.undo', combo: 'Mod+Z', handler: () => void calls.push('undo') });
    sc.register({ id: 'edit.redo', combo: 'Mod+Shift+Z', handler: () => void calls.push('redo') });
    const e1 = ev('z', { ctrlKey: true });
    expect(sc.handleKeydown(e1)).toBe(true);
    expect(e1.prevented).toBe(true);
    expect(sc.handleKeydown(ev('Z', { ctrlKey: true, shiftKey: true }))).toBe(true);
    const e3 = ev('q', { ctrlKey: true });
    expect(sc.handleKeydown(e3)).toBe(false);
    expect(e3.prevented).toBe(false);
    expect(calls).toEqual(['undo', 'redo']);
  });

  it('uses Cmd for Mod on mac and ignores Ctrl there', () => {
    const sc = new Shortcuts({ platform: 'mac' });
    let n = 0;
    sc.register({ id: 's', combo: 'Mod+S', handler: () => void n++ });
    expect(sc.handleKeydown(ev('s', { ctrlKey: true }))).toBe(false);
    expect(sc.handleKeydown(ev('s', { metaKey: true }))).toBe(true);
    expect(n).toBe(1);
    expect(sc.display('s')).toBe('⌘S');
  });

  it('ignores events from text inputs unless allowInInput, and repeats unless repeat', () => {
    const sc = new Shortcuts({ platform: 'other' });
    const calls: string[] = [];
    sc.register({ id: 'a', combo: 'Ctrl+A', handler: () => void calls.push('a') });
    sc.register({ id: 'b', combo: 'Ctrl+B', allowInInput: true, handler: () => void calls.push('b') });
    sc.register({ id: 'r', combo: 'Ctrl+R', repeat: true, handler: () => void calls.push('r') });
    const input = { tagName: 'INPUT', type: 'text' };
    expect(sc.handleKeydown(ev('a', { ctrlKey: true, target: input }))).toBe(false);
    expect(sc.handleKeydown(ev('b', { ctrlKey: true, target: input }))).toBe(true);
    expect(sc.handleKeydown(ev('a', { ctrlKey: true, repeat: true }))).toBe(false);
    expect(sc.handleKeydown(ev('r', { ctrlKey: true, repeat: true }))).toBe(true);
    expect(sc.handleKeydown(ev('a', { ctrlKey: true, isComposing: true }))).toBe(false);
    expect(calls).toEqual(['b', 'r']);
  });

  it('a handler returning false falls through to the next binding', () => {
    const sc = new Shortcuts({ platform: 'other' });
    const calls: string[] = [];
    sc.register({ id: 'first', combo: 'Ctrl+K', handler: () => (calls.push('first'), false) });
    sc.register({ id: 'second', combo: 'Ctrl+K', handler: () => void calls.push('second') });
    const e = ev('k', { ctrlKey: true });
    expect(sc.handleKeydown(e)).toBe(true);
    expect(calls).toEqual(['first', 'second']);
  });

  it('user overrides win, are stored in settings and can be reset or cleared', () => {
    const { storage, settings } = mk();
    const sc = new Shortcuts({ platform: 'other', settings });
    let n = 0;
    sc.register({ id: 'x', combo: 'Ctrl+X', handler: () => void n++ });
    sc.setBinding('x', 'Alt+X');
    expect(sc.binding('x')).toBe('Alt+X');
    expect(sc.handleKeydown(ev('x', { ctrlKey: true }))).toBe(false);
    expect(sc.handleKeydown(ev('x', { altKey: true }))).toBe(true);
    expect(JSON.parse(storage.getItem(KEY)!).values['shortcuts.overrides']).toEqual({ x: 'Alt+X' });
    // 重新載入後仍然有效
    const s2 = new Settings({ storage, storageKey: KEY });
    const sc2 = new Shortcuts({ platform: 'other', settings: s2 });
    sc2.register({ id: 'x', combo: 'Ctrl+X' });
    expect(sc2.binding('x')).toBe('Alt+X');
    sc.setBinding('x', null);
    expect(sc.binding('x')).toBe('');
    expect(sc.handleKeydown(ev('x', { altKey: true }))).toBe(false);
    sc.resetBinding('x');
    expect(sc.binding('x')).toBe('Ctrl+X');
    expect(n).toBe(1);
  });

  it('works without settings (in-memory overrides)', () => {
    const sc = new Shortcuts({ platform: 'other' });
    sc.register({ id: 'x', combo: 'Ctrl+X' });
    sc.setBinding('x', 'Ctrl+Y');
    expect(sc.binding('x')).toBe('Ctrl+Y');
    sc.resetBinding('x');
    expect(sc.binding('x')).toBe('Ctrl+X');
  });

  it('detects conflicts', () => {
    const sc = new Shortcuts({ platform: 'other' });
    sc.register({ id: 'a', combo: 'Ctrl+A' });
    sc.register({ id: 'b', combo: 'Ctrl+B' });
    sc.register({ id: 'c', combo: '' });
    expect(sc.conflicts()).toEqual([]);
    expect(sc.conflictsFor('ctrl+a')).toEqual(['a']);
    expect(sc.conflictsFor('Ctrl+A', 'a')).toEqual([]);
    expect(sc.conflictsFor('bogus+')).toEqual([]);
    sc.setBinding('b', 'Ctrl+A');
    expect(sc.conflicts()).toEqual([{ combo: 'ctrl+a', ids: ['a', 'b'] }]);
    expect(sc.conflictsFor('Ctrl+A', 'a')).toEqual(['b']);
  });

  it('validates registration and bindings, supports unregister and change events', () => {
    const sc = new Shortcuts({ platform: 'other' });
    const off = sc.register({ id: 'a', combo: 'Ctrl+A' });
    expect(() => sc.register({ id: 'a', combo: 'Ctrl+B' })).toThrow('already registered');
    expect(() => sc.register({ id: 'z', combo: 'nope+' })).toThrow('invalid key combo');
    expect(() => sc.setBinding('missing', 'Ctrl+A')).toThrow('unknown shortcut');
    expect(() => sc.setBinding('a', 'Ctrl+')).toThrow('invalid key combo');
    let changes = 0;
    sc.onChange(() => changes++);
    sc.setBinding('a', 'Ctrl+C');
    off();
    expect(sc.binding('a')).toBeNull();
    expect(sc.ids()).toEqual([]);
    expect(changes).toBe(2);
    expect(sc.display('a')).toBe('');
  });

  it('setHandler/def and attach()', () => {
    const sc = new Shortcuts({ platform: 'other' });
    sc.register({ id: 'a', combo: 'Ctrl+A' });
    let n = 0;
    sc.setHandler('a', () => void n++);
    expect(sc.def('a')?.combo).toBe('Ctrl+A');
    const handlers = new Set<(e: KeyboardEvent) => void>();
    const off = sc.attach({ addEventListener: (_t, fn) => void handlers.add(fn), removeEventListener: (_t, fn) => void handlers.delete(fn) });
    for (const h of handlers) h(ev('a', { ctrlKey: true }) as unknown as KeyboardEvent);
    expect(n).toBe(1);
    off();
    expect(handlers.size).toBe(0);
    sc.dispose();
  });

  it('picks up override changes made through settings by another window', () => {
    const { storage, settings } = mk();
    const sc = new Shortcuts({ platform: 'other', settings });
    sc.register({ id: 'a', combo: 'Ctrl+A' });
    let changes = 0;
    sc.onChange(() => changes++);
    storage.setItem(KEY, JSON.stringify({ v: 1, values: { 'shortcuts.overrides': { a: 'Ctrl+Q' } } }));
    settings.reload();
    expect(sc.binding('a')).toBe('Ctrl+Q');
    expect(changes).toBe(1);
  });
});

describe('Theme', () => {
  function targets(prefersDark: boolean) {
    const attrs: Record<string, string> = {};
    const mqlHandlers = new Set<() => void>();
    const mql = { matches: prefersDark, addEventListener: (_t: 'change', fn: () => void) => void mqlHandlers.add(fn), removeEventListener: (_t: 'change', fn: () => void) => void mqlHandlers.delete(fn) };
    const t: ThemeTargets = { root: { setAttribute: (k, v) => void (attrs[k] = v) }, matchMedia: () => mql };
    return { attrs, mql, mqlHandlers, t };
  }

  it('resolveTheme', () => {
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('auto', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('applies auto/light/dark, follows the system and cleans up', () => {
    const { settings } = mk();
    const { attrs, mql, mqlHandlers, t } = targets(true);
    const theme = new Theme(settings, t);
    expect(attrs['data-theme']).toBe('dark');
    const seen: string[] = [];
    theme.on((r) => seen.push(r));
    theme.setMode('light');
    expect(attrs['data-theme']).toBe('light');
    theme.setMode('auto');
    mql.matches = false;
    for (const h of mqlHandlers) h();
    expect(attrs['data-theme']).toBe('light');
    expect(theme.mode).toBe('auto');
    expect(seen).toEqual(['light', 'dark', 'light']);
    theme.dispose();
    expect(mqlHandlers.size).toBe(0);
    theme.setMode('dark'); // 已釋放：不再更新
    expect(attrs['data-theme']).toBe('light');
  });

  it('works without matchMedia', () => {
    const { settings } = mk();
    const attrs: Record<string, string> = {};
    const theme = new Theme(settings, { root: { setAttribute: (k, v) => void (attrs[k] = v) } });
    expect(attrs['data-theme']).toBe('light');
    theme.dispose();
  });
});

describe('Shortcuts (scopes, second key, KiCad conventions)', () => {
  it('parses bare "+" and KiCad key names, and drops Shift for symbol keys', () => {
    expect(comboId(parseCombo('+', 'other')!)).toBe('+');
    expect(comboId(parseCombo('Back', 'other')!)).toBe('backspace');
    expect(comboId(parseCombo('Ctrl+S', 'mac', true)!)).toBe('meta+s');
    expect(comboId(parseCombo('Ctrl+S', 'mac')!)).toBe('ctrl+s');
    expect(comboId(eventCombo(ev('~', { shiftKey: true, code: 'Backquote' })))).toBe('~');
    expect(comboId(eventCombo(ev('R', { shiftKey: true, code: 'KeyR' })))).toBe('shift+r');
  });

  it('dispatches the innermost active scope first, then global; inactive scopes never fire', () => {
    const sc = new Shortcuts({ platform: 'other' });
    const calls: string[] = [];
    sc.register({ id: 'global.v', combo: 'V', handler: () => void calls.push('global') });
    sc.register({ id: 'editor.v', combo: 'V', scope: 'editor', handler: () => void calls.push('editor') });
    sc.register({ id: 'router.v', combo: 'V', scope: 'router', handler: () => void calls.push('router') });
    sc.handleKeydown(ev('v'));
    sc.setScopes(['editor']);
    sc.handleKeydown(ev('v'));
    sc.setScopes(['router', 'editor']);
    sc.handleKeydown(ev('v'));
    expect(calls).toEqual(['global', 'editor', 'router']);
    expect(sc.conflicts()).toEqual([]);
  });

  it('supports a second key per action that can be overridden separately', () => {
    const sc = new Shortcuts({ platform: 'other' });
    let n = 0;
    sc.register({ id: 'a', combo: 'A', combo2: 'Shift+A', handler: () => void n++ });
    expect(sc.handleKeydown(ev('A', { shiftKey: true }))).toBe(true);
    sc.setBinding('a', 'Ctrl+K', 1);
    expect(sc.handleKeydown(ev('A', { shiftKey: true }))).toBe(false);
    expect(sc.handleKeydown(ev('k', { ctrlKey: true }))).toBe(true);
    expect(sc.displayAll('a')).toEqual(['A', 'Ctrl+K']);
    sc.resetBinding('a');
    expect(sc.binding('a', 1)).toBe('Shift+A');
    expect(n).toBe(2);
  });

  it('importHotkeys reports unknown ids and invalid lines without applying them', () => {
    const sc = new Shortcuts({ platform: 'other' });
    sc.register({ id: 'x.a', combo: 'A' });
    sc.register({ id: 'x.b', combo: 'B' });
    const res = sc.importHotkeys('x.a\tCtrl+A\t\nx.zzz\tQ\t\nx.b\tCtrl+\t\n');
    expect(res).toEqual({ applied: 1, unknown: ['x.zzz'], invalid: [3] });
    expect(sc.binding('x.a')).toBe('Ctrl+A');
    expect(sc.binding('x.b')).toBe('B');
    expect(sc.exportHotkeys()).toBe('x.a\tCtrl+A\t\nx.b\tB\t\n');
  });
});
