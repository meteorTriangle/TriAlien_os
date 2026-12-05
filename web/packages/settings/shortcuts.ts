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
  back: 'backspace',
};

/**
 * 解析 'Ctrl+Shift+Z'、'Mod+S'；Mod 在 macOS 是 Cmd，其他是 Ctrl。格式錯誤時回傳 null。
 * ctrlIsMod：把 'Ctrl' 也當成 Mod（KiCad 的快捷鍵檔在 macOS 上的語意）。
 */
export function parseCombo(text: string, platform: Platform = detectPlatform(), ctrlIsMod = false): Combo | null {
  if (text.trim() === '+') return { ctrl: false, alt: false, shift: false, meta: false, key: '+' };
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
        if (ctrlIsMod && platform === 'mac') combo.meta = true;
        else combo.ctrl = true;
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

/** 單一可見字元、但不是字母／數字／空白（例如 `{`、`~`、`+`、`<`）。 */
const isSymbolKey = (k: string): boolean => k.length === 1 && !/^[a-z0-9 ]$/.test(k);

/**
 * 事件的組合鍵。符號鍵以「產生的字元」為準並忽略 Shift（`{` 在美式鍵盤是 Shift+[，綁定寫 `{`），與 KiCad 相同。
 */
export function eventCombo(ev: KeyEventLike): Combo {
  const key = eventKey(ev);
  return { ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey && !isSymbolKey(key), meta: ev.metaKey, key };
}

const CODE_SYMBOLS: Record<string, string> = {
  Period: '.',
  Comma: ',',
  Minus: '-',
  Equal: '=',
  Slash: '/',
  Backslash: '\\',
  Quote: "'",
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
};

/**
 * 事件可對應的所有組合鍵 id（依優先序）。除了 eventCombo 之外，Shift 加符號鍵時再以實體按鍵的未加 Shift 字元比對一次，
 * 讓 'Ctrl+Shift+.'（美式鍵盤產生 '>'）這類綁定也能觸發。
 */
export function eventComboIds(ev: KeyEventLike): string[] {
  const c = eventCombo(ev);
  const ids = [comboId(c)];
  const base = CODE_SYMBOLS[ev.code ?? ''];
  if (ev.shiftKey && base && isSymbolKey(c.key) && base !== c.key) ids.push(comboId({ ...c, shift: true, key: base }));
  return ids;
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
export function formatCombo(text: string, platform: Platform = detectPlatform(), ctrlIsMod = false): string {
  const c = parseCombo(text, platform, ctrlIsMod);
  if (!c) return text;
  const key = KEY_LABELS[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key.replace(/^./, (x) => x.toUpperCase()));
  if (platform === 'mac') return `${c.ctrl ? MAC_MODS.ctrl : ''}${c.alt ? MAC_MODS.alt : ''}${c.shift ? MAC_MODS.shift : ''}${c.meta ? MAC_MODS.meta : ''}${key}`;
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Win', key].filter(Boolean).join('+');
}

export interface ShortcutDef {
  /** 命令 id，例如 'edit.undo'；KiCad 動作用 KiCad 的動作名稱，例如 'eeschema.InteractiveDrawing.placeGlobalLabel'。 */
  id: string;
  /** 預設組合鍵，例如 'Mod+Z'；空字串表示預設不綁定。 */
  combo: string;
  /** 預設的第二組合鍵（KiCad 每個動作可有兩組）。 */
  combo2?: string;
  /** 範圍；只有在 setScopes 啟用的範圍內才觸發。未指定＝全域（永遠啟用、優先序最低）。 */
  scope?: string;
  title?: string;
  /** 即使焦點在文字輸入元件中也觸發（預設不觸發）。 */
  allowInInput?: boolean;
  /** 按住不放時是否重複觸發（預設否）。 */
  repeat?: boolean;
  /** 回傳 false 表示沒有處理（事件不會被 preventDefault，並繼續嘗試其他綁定）。 */
  handler?: (ev: KeyEventLike) => void | false;
  /**
   * 固定組合鍵（KiCad 用 wx 標準選單快捷鍵的 Quit＝Ctrl+Q、Close＝Ctrl+W）：一律生效、不可自訂、不寫進 user.hotkeys；
   * 沒有主要鍵且固定鍵是保留鍵時，一樣產生替代鍵。
   */
  fixed?: string;
  /** false：不是 KiCad 動作（user.hotkeys 沒有這一行），匯出時略過、匯入時視為不認識、不可自訂。 */
  exported?: boolean;
}

export interface ShortcutsOptions {
  settings?: Settings;
  platform?: Platform;
  /** 使用者覆寫存放的設定鍵；預設 'shortcuts.overrides'。 */
  settingKey?: string;
  /** 共用另一個 Shortcuts 已宣告的設定鍵（同一個 Settings 不能重複宣告；例如快捷鍵設定頁與編輯器共用覆寫）。 */
  overridesKey?: SettingKey<Record<string, string>>;
  /** 'Ctrl' 在 macOS 上視為 Cmd（KiCad 的語意）。預設否。 */
  ctrlIsMod?: boolean;
  /**
   * 網頁攔截不到的組合鍵（例如瀏覽器的 Ctrl+W）。綁定到這些鍵、且第二組合鍵空著的命令，
   * 在鍵盤未鎖定（setKeyboardLocked(false)）時自動得到替代鍵，見 reservedAlternate。
   */
  reserved?: readonly string[];
}

export interface Conflict {
  combo: string;
  ids: string[];
  /** 衝突所在的範圍；全域為 undefined。 */
  scope?: string;
}

export interface HotkeysImportResult {
  /** 套用（與預設不同而寫入覆寫，或還原為預設）的命令數。 */
  applied: number;
  /** 檔案中有、但沒有登錄的命令 id。 */
  unknown: string[];
  /** 組合鍵格式錯誤的行（1 起算）。 */
  invalid: number[];
}

/**
 * 一般視窗模式下 Chromium／Firefox 不讓網頁攔截的組合鍵（docs/KICAD10_HOTKEYS.md 的「保留」欄）。
 */
export const BROWSER_RESERVED: readonly string[] = ['Ctrl+N', 'Ctrl+Shift+N', 'Ctrl+T', 'Ctrl+Shift+T', 'Ctrl+W', 'Ctrl+Shift+W', 'Ctrl+Q', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Ctrl+PgUp', 'Ctrl+PgDn'];

/**
 * 保留鍵的替代鍵候選（依序）：Ctrl → Ctrl+Alt；若已被占用，改成 Alt+Shift（取代 Ctrl）。
 * 都被占用時回傳 null。taken 以 comboId 比較。
 */
export function reservedAlternate(combo: Combo, taken: (id: string) => boolean): Combo | null {
  if (!combo.ctrl && !combo.meta) return null;
  const candidates: Combo[] = [
    { ...combo, alt: true },
    { ...combo, ctrl: false, meta: false, alt: true, shift: true },
  ];
  return candidates.find((c) => !(c.alt && combo.alt) && !taken(comboId(c))) ?? null;
}

const ALT_SUFFIX = '#2';

export class Shortcuts {
  readonly platform: Platform;
  readonly ctrlIsMod: boolean;
  private defs = new Map<string, ShortcutDef>();
  private overrides: SettingKey<Record<string, string>> | null = null;
  private local: Record<string, string> = {};
  private settings: Settings | undefined;
  private listeners = new Set<() => void>();
  private offSettings: (() => void) | null = null;
  private scopes: string[] = [];
  private reserved: Set<string>;
  private locked = false;
  private altCache: Map<string, string | null> | null = null;

  constructor(opts: ShortcutsOptions = {}) {
    this.platform = opts.platform ?? detectPlatform();
    this.ctrlIsMod = opts.ctrlIsMod ?? false;
    this.settings = opts.settings;
    this.reserved = new Set((opts.reserved ?? []).map((t) => this.idOf(t)).filter((x): x is string => x !== null));
    if (opts.settings) {
      this.overrides = opts.overridesKey ?? opts.settings.define(opts.settingKey ?? 'shortcuts.overrides', { default: {}, validate: is.stringRecord });
      this.offSettings = opts.settings.onKey(this.overrides, () => this.emit());
    }
  }

  /** 使用者覆寫的設定鍵（沒有 settings 時為 null）；給共用同一份覆寫的 Shortcuts 用（overridesKey）。 */
  get overridesKey(): SettingKey<Record<string, string>> | null {
    return this.overrides;
  }

  /** 登錄命令；回傳取消登錄的函式。id 重複時丟出錯誤，預設組合鍵格式錯誤時也會丟出錯誤。 */
  register(def: ShortcutDef): () => void {
    if (this.defs.has(def.id)) throw new Error(`shortcut already registered: ${def.id}`);
    if (def.id.endsWith(ALT_SUFFIX)) throw new Error(`invalid shortcut id: ${def.id}`);
    for (const c of [def.combo, def.combo2 ?? '', def.fixed ?? '']) if (c !== '' && !this.parse(c)) throw new Error(`invalid key combo: ${c}`);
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

  /** 啟用的範圍，優先序由高到低（例如 ['pcbnew.InteractiveRouter', 'pcbnew', 'common']）；全域命令永遠在最後。 */
  setScopes(scopes: readonly string[]): void {
    this.scopes = [...scopes];
  }

  activeScopes(): string[] {
    return [...this.scopes];
  }

  /** 鍵盤是否已鎖定（全螢幕＋Keyboard Lock）；鎖定時保留鍵可直接使用，不再產生替代鍵。 */
  setKeyboardLocked(locked: boolean): void {
    if (this.locked === locked) return;
    this.locked = locked;
    this.emit();
  }

  private userOverrides(): Record<string, string> {
    return this.overrides && this.settings ? this.settings.get(this.overrides) : this.local;
  }

  /** 目前生效的組合鍵（使用者覆寫優先）；slot 1 是第二組合鍵。沒有綁定時為空字串；未登錄的 id 回傳 null。 */
  binding(id: string, slot: 0 | 1 = 0): string | null {
    const d = this.defs.get(id);
    if (!d) return null;
    const o = this.userOverrides();
    const k = slot === 0 ? id : id + ALT_SUFFIX;
    if (Object.hasOwn(o, k)) return o[k];
    return slot === 0 ? d.combo : (d.combo2 ?? '');
  }

  /** 保留鍵在鍵盤未鎖定時自動產生的替代鍵（文字）；沒有時為 null。 */
  autoAlternate(id: string): string | null {
    if (this.locked || this.reserved.size === 0 || !this.defs.has(id)) return null;
    if (!this.altCache) this.altCache = this.computeAlternates();
    return this.altCache.get(id) ?? null;
  }

  /** 設定使用者覆寫；null 或空字串＝解除綁定。格式錯誤時丟出錯誤。 */
  setBinding(id: string, combo: string | null, slot: 0 | 1 = 0): void {
    if (!this.defs.has(id)) throw new Error(`unknown shortcut: ${id}`);
    if (this.defs.get(id)!.exported === false) throw new Error(`shortcut is not customizable: ${id}`);
    const text = combo ?? '';
    if (text !== '' && !this.parse(text)) throw new Error(`invalid key combo: ${text}`);
    this.writeOverrides({ ...this.userOverrides(), [slot === 0 ? id : id + ALT_SUFFIX]: text });
  }

  /** 還原為預設組合鍵（兩組都還原）。 */
  resetBinding(id: string): void {
    const next = { ...this.userOverrides() };
    delete next[id];
    delete next[id + ALT_SUFFIX];
    this.writeOverrides(next);
  }

  /** 全部還原為預設。 */
  resetAll(): void {
    this.writeOverrides({});
  }

  /** 哪些命令（除了 exceptId）目前綁定在這個組合鍵上；指定 scope 時只看同一範圍。 */
  conflictsFor(combo: string, exceptId?: string, scope?: string | null): string[] {
    const want = this.parse(combo);
    if (!want) return [];
    const key = comboId(want);
    return this.ids().filter((id) => id !== exceptId && (scope === null || scope === undefined || this.defs.get(id)!.scope === scope) && this.bindingIds(id).includes(key));
  }

  /** 同一範圍內綁定在同一個組合鍵上的命令群組（不同範圍之間依優先序分派，不算衝突）。 */
  conflicts(): Conflict[] {
    const by = new Map<string, { combo: string; scope?: string; ids: string[] }>();
    for (const [id, d] of this.defs) {
      for (const k of new Set(this.bindingIds(id))) {
        const g = `${d.scope ?? ''}\u0000${k}`;
        const e = by.get(g) ?? { combo: k, ...(d.scope !== undefined ? { scope: d.scope } : {}), ids: [] };
        e.ids.push(id);
        by.set(g, e);
      }
    }
    return [...by.values()].filter((e) => e.ids.length > 1);
  }

  /** 顯示用的組合鍵文字（主要組合鍵；沒有時用第二組或自動替代鍵）；沒有綁定時為空字串。 */
  display(id: string): string {
    const b = this.displayAll(id);
    return b[0] ?? '';
  }

  /** 顯示用的所有組合鍵：主要、第二、固定、自動替代鍵（有的才列）。 */
  displayAll(id: string): string[] {
    const out: string[] = [];
    for (const t of [this.binding(id, 0), this.binding(id, 1), this.defs.get(id)?.fixed, this.autoAlternate(id)]) if (t) out.push(formatCombo(t, this.platform, this.ctrlIsMod));
    return out;
  }

  /** 分派 keydown：依啟用範圍的優先序找到符合的命令就執行並 preventDefault，回傳是否已處理。 */
  handleKeydown(ev: KeyEventLike): boolean {
    if (ev.isComposing) return false;
    const keys = eventComboIds(ev);
    const inInput = isTextInput(ev.target);
    for (const scope of [...this.scopes, undefined]) {
      for (const [id, d] of this.defs) {
        if (d.scope !== scope || !d.handler) continue;
        const ids = this.bindingIds(id);
        if (!keys.some((k) => ids.includes(k))) continue;
        if (inInput && !d.allowInInput) continue;
        if (ev.repeat && !d.repeat) continue;
        if (d.handler(ev) === false) continue;
        ev.preventDefault();
        return true;
      }
    }
    return false;
  }

  /** 綁定到 EventTarget（通常是 window）；回傳解除綁定的函式。 */
  attach(target: { addEventListener(t: 'keydown', fn: (ev: KeyboardEvent) => void): void; removeEventListener(t: 'keydown', fn: (ev: KeyboardEvent) => void): void }): () => void {
    const fn = (ev: KeyboardEvent) => void this.handleKeydown(ev);
    target.addEventListener('keydown', fn);
    return () => target.removeEventListener('keydown', fn);
  }

  /**
   * 匯出成 KiCad `user.hotkeys` 格式：每個命令一行「id TAB 主要 TAB 第二」，依 id 排序，結尾有換行。
   * 'Mod' 寫成 'Ctrl'（KiCad 的寫法）。
   */
  exportHotkeys(): string {
    const text = (t: string | null) => (t ?? '').replace(/(^|\+)Mod(?=\+)/g, '$1Ctrl');
    return this.ids()
      .filter((id) => this.defs.get(id)!.exported !== false)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((id) => `${id}\t${text(this.binding(id, 0))}\t${text(this.binding(id, 1))}\n`)
      .join('');
  }

  /**
   * 匯入 KiCad `user.hotkeys`：與預設相同的值清除覆寫，不同的寫入覆寫；不認識的 id 與格式錯誤的行回報但不中斷。
   * 檔案中沒有出現的命令維持原狀（與 KiCad 的匯入相同）。
   */
  importHotkeys(text: string): HotkeysImportResult {
    const next = { ...this.userOverrides() };
    const res: HotkeysImportResult = { applied: 0, unknown: [], invalid: [] };
    text.split(/\r?\n/).forEach((line, i) => {
      if (line.trim() === '') return;
      const [id, k1 = '', k2 = ''] = line.split('\t');
      const d = this.defs.get(id);
      if (!d || d.exported === false) return void res.unknown.push(id);
      if ((k1 !== '' && !this.parse(k1)) || (k2 !== '' && !this.parse(k2))) return void res.invalid.push(i + 1);
      const set = (key: string, v: string, def: string) => {
        if (this.same(v, def)) delete next[key];
        else next[key] = v;
      };
      set(id, k1, d.combo);
      set(id + ALT_SUFFIX, k2, d.combo2 ?? '');
      res.applied++;
    });
    this.writeOverrides(next);
    return res;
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

  private parse(text: string): Combo | null {
    return parseCombo(text, this.platform, this.ctrlIsMod);
  }

  private idOf(text: string | null): string | null {
    const c = text ? this.parse(text) : null;
    return c ? comboId(c) : null;
  }

  private same(a: string, b: string): boolean {
    return a === b || (a !== '' && b !== '' && this.idOf(a) === this.idOf(b));
  }

  /** 命令目前會回應的所有組合鍵 id（主要、第二、固定、自動替代鍵）。 */
  private bindingIds(id: string): string[] {
    const out: string[] = [];
    for (const t of [this.binding(id, 0), this.binding(id, 1), this.defs.get(id)!.fixed ?? null, this.autoAlternate(id)]) {
      const k = this.idOf(t);
      if (k) out.push(k);
    }
    return out;
  }

  private computeAlternates(): Map<string, string | null> {
    const out = new Map<string, string | null>();
    const takenBy = new Map<string, Set<string>>();
    const scopeOf = (id: string) => this.defs.get(id)!.scope ?? '';
    const mark = (scope: string, k: string) => {
      const s = takenBy.get(scope) ?? new Set<string>();
      s.add(k);
      takenBy.set(scope, s);
    };
    for (const id of this.defs.keys())
      for (const t of [this.binding(id, 0), this.binding(id, 1), this.defs.get(id)!.fixed ?? null]) {
        const k = this.idOf(t);
        if (k) mark(scopeOf(id), k);
      }
    // 同一個保留鍵（例如多個工具的 Ctrl+N）共用同一個替代鍵，與原本的鍵一樣依範圍分派
    const perKey = new Map<string, string | null>();
    for (const id of this.defs.keys()) {
      // 沒有主要鍵時，以固定鍵（例如 Quit 的 Ctrl+Q）為準
      const primary = this.binding(id, 0) || (this.defs.get(id)!.fixed ?? '');
      const pk = this.idOf(primary);
      if (!pk || !this.reserved.has(pk) || this.binding(id, 1)) continue;
      if (!perKey.has(pk)) {
        // 任何範圍既有的鍵都要避開：替代鍵不能搶走既有的鍵
        const alt = reservedAlternate(this.parse(primary!)!, (k) => [...takenBy.values()].some((s) => s.has(k)) || this.reserved.has(k));
        perKey.set(pk, alt ? comboText(alt) : null);
        if (alt) mark(scopeOf(id), comboId(alt));
      }
      out.set(id, perKey.get(pk)!);
    }
    return out;
  }

  private writeOverrides(next: Record<string, string>) {
    if (this.overrides && this.settings) this.settings.set(this.overrides, next);
    else {
      this.local = next;
      this.emit();
    }
  }

  private emit() {
    this.altCache = null;
    for (const fn of [...this.listeners]) fn();
  }
}
