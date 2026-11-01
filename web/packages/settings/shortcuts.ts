// 快捷鍵登錄：命令 id ↔ 組合鍵，使用者覆寫存在設定中。
import { is, type SettingKey, type Settings } from './settings';

export type Platform = 'mac' | 'other';

export function detectPlatform(): Platform {
  const nav = (globalThis as { navigator?: { platform?: string; userAgent?: string } }).navigator;
  return /mac|iphone|ipad/i.test(nav?.platform ?? nav?.userAgent ?? '') ? 'mac' : 'other';
}

export interface Combo {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  /** 小寫的按鍵名稱：'z'、'1'、'delete'、'arrowup'、'f5'、' '… */
  key: string;
}

const KEY_ALIASES: Record<string, string> = {
  esc: 'escape',
  del: 'delete',
  space: ' ',
  spacebar: ' ',
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
  return: 'enter',
  plus: '+',
  pgup: 'pageup',
  pgdn: 'pagedown',
  ins: 'insert',
};

/** 解析 'Ctrl+Shift+Z'、'Mod+S'；Mod 在 macOS 是 Cmd，其他是 Ctrl。格式錯誤時回傳 null。 */
export function parseCombo(text: string, platform: Platform = detectPlatform()): Combo | null {
  const parts = text.split('+').map((p) => p.trim());
  // 'Ctrl++' 表示 Ctrl 加上 '+' 鍵
  if (text.endsWith('++')) parts.splice(parts.length - 2, 2, '+');
  if (parts.length === 0 || parts.some((p) => p === '')) return null;
  const combo: Combo = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (const part of parts.slice(0, -1)) {
    switch (part.toLowerCase()) {
      case 'mod':
        if (platform === 'mac') combo.meta = true;
        else combo.ctrl = true;
        break;
      case 'ctrl':
      case 'control':
        combo.ctrl = true;
        break;
      case 'alt':
      case 'option':
      case 'opt':
        combo.alt = true;
        break;
      case 'shift':
        combo.shift = true;
        break;
      case 'meta':
      case 'cmd':
      case 'command':
      case 'win':
      case 'super':
        combo.meta = true;
        break;
      default:
        return null;
    }
  }
  const k = parts[parts.length - 1].toLowerCase();
  if (['mod', 'ctrl', 'control', 'alt', 'option', 'opt', 'shift', 'meta', 'cmd', 'command', 'win', 'super'].includes(k)) return null;
  combo.key = KEY_ALIASES[k] ?? k;
  if (combo.key.length > 1 && !/^(f\d{1,2}|[a-z]+)$/.test(combo.key)) return null;
  return combo;
}

/** 正規化字串（修飾鍵固定順序），用來比較與偵測衝突。 */
export function comboId(c: Combo): string {
  return [c.ctrl && 'ctrl', c.alt && 'alt', c.shift && 'shift', c.meta && 'meta', c.key === ' ' ? 'space' : c.key].filter(Boolean).join('+');
}

const KEY_TEXT: Record<string, string> = { ' ': 'Space', escape: 'Esc', delete: 'Delete', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right' };

/** 組合鍵轉成可存回設定的文字（parseCombo 的逆運算），例如 'Ctrl+Shift+Z'；修飾鍵本身（單獨按下 Ctrl 等）回傳 null。 */
export function comboText(c: Combo): string | null {
  if (['control', 'shift', 'alt', 'meta', 'os', 'altgraph', 'dead', 'unidentified', ''].includes(c.key)) return null;
  const key = KEY_TEXT[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key.replace(/^./, (x) => x.toUpperCase()));
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Meta', key].filter(Boolean).join('+');
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  target?: unknown;
  preventDefault(): void;
  stopPropagation?(): void;
}

/** 事件的按鍵名稱。按鍵產生 ASCII 字母／數字時用 key（尊重鍵盤配置）；否則（Option 組合、非拉丁鍵盤）退回實體按鍵 code。 */
export function eventKey(ev: Pick<KeyEventLike, 'key' | 'code'>): string {
  if (/^[a-z0-9]$/i.test(ev.key)) return ev.key.toLowerCase();
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(ev.code ?? '');
  if (m) return (m[1] ?? m[2]).toLowerCase();
  const k = ev.key.toLowerCase();
  return KEY_ALIASES[k] ?? k;
}

export function eventCombo(ev: KeyEventLike): Combo {
  return { ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey, meta: ev.metaKey, key: eventKey(ev) };
}

interface TargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  readOnly?: boolean;
}

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset', 'submit']);

/** 事件是否來自文字輸入元件（輸入框、文字區、下拉選單、contenteditable）。 */
export function isTextInput(target: unknown): boolean {
  const t = target as TargetLike | null | undefined;
  if (!t || typeof t !== 'object') return false;
  if (t.isContentEditable) return true;
  const tag = (t.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return tag === 'INPUT' && !NON_TEXT_INPUTS.has((t.type ?? 'text').toLowerCase());
}

const MAC_MODS = { ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' };
const KEY_LABELS: Record<string, string> = {
  ' ': 'Space',
  escape: 'Esc',
  delete: 'Del',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  enter: 'Enter',
  backspace: 'Backspace',
  tab: 'Tab',
};

/** 顯示用格式：macOS 為 ⌘⇧Z，其他為 Ctrl+Shift+Z。無法解析時原樣回傳。 */
export function formatCombo(text: string, platform: Platform = detectPlatform()): string {
  const c = parseCombo(text, platform);
  if (!c) return text;
  const key = KEY_LABELS[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key.replace(/^./, (x) => x.toUpperCase()));
  if (platform === 'mac') return `${c.ctrl ? MAC_MODS.ctrl : ''}${c.alt ? MAC_MODS.alt : ''}${c.shift ? MAC_MODS.shift : ''}${c.meta ? MAC_MODS.meta : ''}${key}`;
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Win', key].filter(Boolean).join('+');
}

export interface ShortcutDef {
  /** 命令 id，例如 'edit.undo'。 */
  id: string;
  /** 預設組合鍵，例如 'Mod+Z'；空字串表示預設不綁定。 */
  combo: string;
  title?: string;
  /** 即使焦點在文字輸入元件中也觸發（預設不觸發）。 */
  allowInInput?: boolean;
  /** 按住不放時是否重複觸發（預設否）。 */
  repeat?: boolean;
  /** 回傳 false 表示沒有處理（事件不會被 preventDefault，並繼續嘗試其他綁定）。 */
  handler?: (ev: KeyEventLike) => void | false;
}

export interface ShortcutsOptions {
  settings?: Settings;
  platform?: Platform;
  /** 使用者覆寫存放的設定鍵；預設 'shortcuts.overrides'。 */
  settingKey?: string;
}

export interface Conflict {
  combo: string;
  ids: string[];
}

export class Shortcuts {
  readonly platform: Platform;
  private defs = new Map<string, ShortcutDef>();
  private overrides: SettingKey<Record<string, string>> | null = null;
  private local: Record<string, string> = {};
  private settings: Settings | undefined;
  private listeners = new Set<() => void>();
  private offSettings: (() => void) | null = null;

  constructor(opts: ShortcutsOptions = {}) {
    this.platform = opts.platform ?? detectPlatform();
    this.settings = opts.settings;
    if (opts.settings) {
      this.overrides = opts.settings.define(opts.settingKey ?? 'shortcuts.overrides', { default: {}, validate: is.stringRecord });
      this.offSettings = opts.settings.onKey(this.overrides, () => this.emit());
    }
  }

  /** 登錄命令；回傳取消登錄的函式。id 重複時丟出錯誤，預設組合鍵格式錯誤時也會丟出錯誤。 */
  register(def: ShortcutDef): () => void {
    if (this.defs.has(def.id)) throw new Error(`shortcut already registered: ${def.id}`);
    if (def.combo !== '' && !parseCombo(def.combo, this.platform)) throw new Error(`invalid key combo: ${def.combo}`);
    this.defs.set(def.id, def);
    this.emit();
    return () => {
      if (this.defs.get(def.id) === def) {
        this.defs.delete(def.id);
        this.emit();
      }
    };
  }

  /** 設定（或換掉）命令的處理函式。 */
  setHandler(id: string, handler: ShortcutDef['handler']): void {
    const d = this.defs.get(id);
    if (d) d.handler = handler;
  }

  ids(): string[] {
    return [...this.defs.keys()];
  }

  def(id: string): ShortcutDef | undefined {
    return this.defs.get(id);
  }

  private userOverrides(): Record<string, string> {
    return this.overrides && this.settings ? this.settings.get(this.overrides) : this.local;
  }

  /** 目前生效的組合鍵（使用者覆寫優先）；沒有綁定時為空字串；未登錄的 id 回傳 null。 */
  binding(id: string): string | null {
    const d = this.defs.get(id);
    if (!d) return null;
    const o = this.userOverrides();
    return Object.hasOwn(o, id) ? o[id] : d.combo;
  }

  /** 設定使用者覆寫；null 或空字串＝解除綁定。格式錯誤時丟出錯誤。 */
  setBinding(id: string, combo: string | null): void {
    if (!this.defs.has(id)) throw new Error(`unknown shortcut: ${id}`);
    const text = combo ?? '';
    if (text !== '' && !parseCombo(text, this.platform)) throw new Error(`invalid key combo: ${text}`);
    this.writeOverrides({ ...this.userOverrides(), [id]: text });
  }

  /** 還原為預設組合鍵。 */
  resetBinding(id: string): void {
    const next = { ...this.userOverrides() };
    delete next[id];
    this.writeOverrides(next);
  }

  /** 哪些命令（除了 exceptId）目前綁定在這個組合鍵上。 */
  conflictsFor(combo: string, exceptId?: string): string[] {
    const want = parseCombo(combo, this.platform);
    if (!want) return [];
    const key = comboId(want);
    return this.ids().filter((id) => id !== exceptId && this.bindingId(id) === key);
  }

  /** 所有綁定在同一個組合鍵上的命令群組。 */
  conflicts(): Conflict[] {
    const by = new Map<string, string[]>();
    for (const id of this.defs.keys()) {
      const k = this.bindingId(id);
      if (k) by.set(k, [...(by.get(k) ?? []), id]);
    }
    return [...by].filter(([, ids]) => ids.length > 1).map(([combo, ids]) => ({ combo, ids }));
  }

  /** 顯示用的組合鍵文字；沒有綁定時為空字串。 */
  display(id: string): string {
    const b = this.binding(id);
    return b ? formatCombo(b, this.platform) : '';
  }

  /** 分派 keydown：找到符合的命令就執行並 preventDefault，回傳是否已處理。 */
  handleKeydown(ev: KeyEventLike): boolean {
    if (ev.isComposing) return false;
    const key = comboId(eventCombo(ev));
    const inInput = isTextInput(ev.target);
    for (const [id, d] of this.defs) {
      if (!d.handler || this.bindingId(id) !== key) continue;
      if (inInput && !d.allowInInput) continue;
      if (ev.repeat && !d.repeat) continue;
      if (d.handler(ev) === false) continue;
      ev.preventDefault();
      return true;
    }
    return false;
  }

  /** 綁定到 EventTarget（通常是 window）；回傳解除綁定的函式。 */
  attach(target: { addEventListener(t: 'keydown', fn: (ev: KeyboardEvent) => void): void; removeEventListener(t: 'keydown', fn: (ev: KeyboardEvent) => void): void }): () => void {
    const fn = (ev: KeyboardEvent) => void this.handleKeydown(ev);
    target.addEventListener('keydown', fn);
    return () => target.removeEventListener('keydown', fn);
  }

  /** 綁定或登錄改變時通知（設定畫面用）。 */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
    this.offSettings?.();
    this.offSettings = null;
    this.listeners.clear();
  }

  private bindingId(id: string): string | null {
    const b = this.binding(id);
    const c = b ? parseCombo(b, this.platform) : null;
    return c ? comboId(c) : null;
  }

  private writeOverrides(next: Record<string, string>) {
    if (this.overrides && this.settings) this.settings.set(this.overrides, next);
    else {
      this.local = next;
      this.emit();
    }
  }

  private emit() {
    for (const fn of [...this.listeners]) fn();
  }
}
