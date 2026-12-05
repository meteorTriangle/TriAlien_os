// KiCad 的快捷鍵清單（偏好設定 → Hotkeys、Help → List Hotkeys［Ctrl+F1］）的資料與編輯邏輯（PARITY §3.2；D12A-35）。
// 資料取自 KiCad 10.0.8 本身（kicad10/actions.tsv、hotkeys-readonly.tsv、hotkeys-context.md，由 scripts/kicad10-ui/actions.sh 產生）。
import { BROWSER_RESERVED, Shortcuts, eventKey, parseCombo, type HotkeysImportResult, type KeyEventLike, type SettingKey, type Settings } from '@webos/settings';
import { FIXED_KEYS, parseHotkeys } from './actions';
import defaultHotkeys from './kicad10/default.hotkeys?raw';
import actionsTsv from './kicad10/actions.tsv?raw';
import readonlyTsv from './kicad10/hotkeys-readonly.tsv?raw';
import contextMd from './kicad10/hotkeys-context.md?raw';
import { parseMenuMarkdown, type MenuEntry } from './menu-data';

/** 一個 KiCad 動作在快捷鍵清單中的資料。section 與 label 為空＝KiCad 不列出的內部動作。 */
export interface ActionInfo {
  id: string;
  section: string;
  label: string;
  description: string;
}

export function parseActions(tsv: string): ActionInfo[] {
  return tsv
    .split('\n')
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((l) => {
      const [id, section = '', label = '', description = ''] = l.split('\t');
      return { id, section, label, description };
    });
}

/** KiCad 10.0.8 全部 864 個動作（依動作名稱排序，與 KiCad 清單的順序相同）。 */
export const KICAD10_ACTIONS: readonly ActionInfo[] = parseActions(actionsTsv);
const BY_ID = new Map(KICAD10_ACTIONS.map((a) => [a.id, a]));

export function actionInfo(id: string): ActionInfo | undefined {
  return BY_ID.get(id);
}

/** 清單中不能修改的列（Close、Quit 與 Gestures 區段）。 */
export interface ReadonlyHotkey {
  section: string;
  label: string;
  key: string;
  alt: string;
}

export const KICAD10_READONLY_HOTKEYS: readonly ReadonlyHotkey[] = readonlyTsv
  .split('\n')
  .filter((l) => l !== '' && !l.startsWith('#'))
  .map((l) => {
    const [section, label, key = '', alt = ''] = l.split('\t');
    return { section, label, key, alt };
  });

/** 清單中指令列的右鍵選單（KiCad 10.0.8 的記錄）。 */
export const HOTKEY_CONTEXT_MENU: MenuEntry[] = parseMenuMarkdown(contextMd).filter((e, i, all) => !(e.type === 'separator' && i === all.length - 1));

/** 區段的順序：KiCad 依動作名稱排序後依序出現的區段，Gestures 在最後。 */
export const HOTKEY_SECTIONS: readonly string[] = [
  ...new Set([...KICAD10_ACTIONS.filter((a) => a.section).map((a) => a.section), ...KICAD10_READONLY_HOTKEYS.map((r) => r.section)]),
];

/**
 * 全部 KiCad 動作的快捷鍵（設定頁用；不分派按鍵）。與編輯器的 ActionManager 共用同一份使用者覆寫
 * （傳入 ActionManager.shortcuts.overridesKey），在這裡修改後編輯器立即生效。
 */
export function createHotkeyStore(opts: { settings?: Settings; overridesKey?: SettingKey<Record<string, string>> | null; keyboardLocked?: boolean } = {}): Shortcuts {
  const s = new Shortcuts({ ctrlIsMod: true, reserved: BROWSER_RESERVED, settings: opts.settings, settingKey: 'kicad.hotkeys', overridesKey: opts.overridesKey ?? undefined });
  const noop = () => undefined;
  for (const { id, key, key2 } of parseHotkeys(defaultHotkeys)) s.register({ id, combo: key, combo2: key2, scope: id.split('.')[0], fixed: FIXED_KEYS[id], handler: noop });
  for (const [id, fixed] of Object.entries(FIXED_KEYS)) if (!s.def(id)) s.register({ id, combo: '', fixed, exported: false, scope: id.split('.')[0], handler: noop });
  s.setKeyboardLocked(opts.keyboardLocked ?? false);
  return s;
}

const KEY_NAMES: Record<string, string> = {
  Backspace: 'Back',
  Delete: 'Del',
  Insert: 'Ins',
  Enter: 'Return',
  Escape: 'Esc',
  ' ': 'Space',
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
};

/**
 * 按鍵事件 → KiCad 寫法（`user.hotkeys` 的格式，修飾鍵依 Ctrl、Alt、Shift 排列）；單獨的修飾鍵回傳 null。
 * 符號鍵以產生的字元為準、不加 Shift（`{`，不是 `Shift+[`），與 KiCad 相同；macOS 的 Cmd 寫成 Ctrl。
 */
export function kicadKeyText(ev: KeyEventLike, mac = false): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph', 'Dead', 'Unidentified', 'Process', ''].includes(ev.key)) return null;
  let key = KEY_NAMES[ev.key];
  let symbol = false;
  if (!key && /^F\d{1,2}$/.test(ev.key)) key = ev.key;
  if (!key) {
    const k = eventKey(ev);
    if (/^[a-z0-9]$/.test(k)) key = k.toUpperCase();
    else if (ev.key.length === 1) {
      key = ev.key;
      symbol = true;
    } else return null;
  }
  const ctrl = mac ? ev.metaKey : ev.ctrlKey;
  return [ctrl && 'Ctrl', ev.altKey && 'Alt', ev.shiftKey && !symbol && 'Shift', key].filter(Boolean).join('+');
}

export interface HotkeyRow {
  /** 動作名稱；唯讀列為 null。 */
  id: string | null;
  section: string;
  label: string;
  description: string;
  key: string;
  alt: string;
  /** 與目前生效的設定不同（尚未按 OK）。 */
  changed: boolean;
}

export interface HotkeySection {
  name: string;
  rows: HotkeyRow[];
}

export interface HotkeyConflict {
  id: string;
  label: string;
  section: string;
}

type Pair = [string, string];

/**
 * 快捷鍵清單的編輯狀態（KiCad 的 WIDGET_HOTKEY_LIST）：修改先記在這裡，按 OK 才寫回 Shortcuts（apply）。
 */
export class HotkeyEditor {
  private pending = new Map<string, Pair>();

  constructor(private store: Shortcuts) {}

  /** 目前（含尚未套用的修改）的快捷鍵。 */
  get(id: string): Pair {
    return this.pending.get(id) ?? this.current(id);
  }

  private current(id: string): Pair {
    return [this.store.binding(id, 0) ?? '', this.store.binding(id, 1) ?? ''];
  }

  private defaults(id: string): Pair {
    const d = this.store.def(id);
    return [d?.combo ?? '', d?.combo2 ?? ''];
  }

  private put(id: string, v: Pair): void {
    const cur = this.current(id);
    if (same(v[0], cur[0]) && same(v[1], cur[1])) this.pending.delete(id);
    else this.pending.set(id, v);
  }

  /** 是否可以修改（KiCad 清單中的動作，固定鍵與內部動作不行）。 */
  editable(id: string): boolean {
    return !!actionInfo(id)?.section && this.store.def(id)?.exported !== false;
  }

  set(id: string, slot: 0 | 1, combo: string): void {
    if (!this.editable(id)) throw new Error(`hotkey is not editable: ${id}`);
    if (combo !== '' && !parseCombo(combo, 'other', true)) throw new Error(`invalid key combo: ${combo}`);
    const v = this.get(id);
    v[slot] = combo;
    this.put(id, [...v]);
  }

  /** Undo Changes：回到開啟清單時（目前生效）的值。 */
  undo(id: string): void {
    this.pending.delete(id);
  }

  /** Restore Defaults：KiCad 的預設鍵（兩組）。 */
  restoreDefault(id: string): void {
    if (this.editable(id)) this.put(id, this.defaults(id));
  }

  /** Undo All Changes。 */
  undoAll(): void {
    this.pending.clear();
  }

  /** Reset Hotkeys to Defaults。 */
  resetAll(): void {
    for (const a of KICAD10_ACTIONS) if (this.editable(a.id)) this.put(a.id, this.defaults(a.id));
  }

  changed(id: string): boolean {
    return this.pending.has(id);
  }

  get dirty(): boolean {
    return this.pending.size > 0;
  }

  /**
   * 指定 combo 給 id 時會衝突的動作（KiCad 的 HOTKEY_STORE::CheckKeyConflicts）：同一區段或 Common 區段中，
   * 主要鍵或替代鍵相同的其他動作。KiCad 10 兩個綁定都保留（只有一個會執行），由使用者決定是否繼續。
   */
  conflict(id: string, combo: string): HotkeyConflict | null {
    const want = parseCombo(combo, 'other', true);
    if (!want) return null;
    const section = actionInfo(id)?.section;
    for (const a of KICAD10_ACTIONS) {
      if (a.id === id || !a.section || (a.section !== section && a.section !== 'Common')) continue;
      if (this.get(a.id).some((k) => k !== '' && same(k, combo))) return { id: a.id, label: a.label, section: a.section };
    }
    return null;
  }

  /**
   * 依 KiCad 的區段與順序列出；沒有符合項目的區段仍列出（與 KiCad 相同）。
   * filter 比對指令名稱與按鍵（不分大小寫），不比對說明（KiCad 10.0.8 輸入 save 時不會列出 Open Workbook）。
   */
  sections(filter = ''): HotkeySection[] {
    const f = filter.trim().toLowerCase();
    const match = (r: { label: string; key: string; alt: string }) => !f || [r.label, r.key, r.alt].some((x) => x.toLowerCase().includes(f));
    return HOTKEY_SECTIONS.map((name) => {
      const rows: HotkeyRow[] = [];
      for (const r of KICAD10_READONLY_HOTKEYS) if (r.section === name && match(r)) rows.push({ id: null, section: name, label: r.label, description: '', key: r.key, alt: r.alt, changed: false });
      for (const a of KICAD10_ACTIONS) {
        if (a.section !== name || !this.store.def(a.id)) continue;
        const [key, alt] = this.get(a.id);
        const row = { id: a.id, section: name, label: a.label, description: a.description, key, alt, changed: this.changed(a.id) };
        if (match(row)) rows.push(row);
      }
      return { name, rows };
    });
  }

  /** Import Hotkeys…：讀入 KiCad 的 user.hotkeys，放進修改中（按 OK 才生效）。 */
  importText(text: string): HotkeysImportResult {
    const res: HotkeysImportResult = { applied: 0, unknown: [], invalid: [] };
    text.split(/\r?\n/).forEach((line, i) => {
      if (line.trim() === '') return;
      const [id, k1 = '', k2 = ''] = line.split('\t');
      if (!this.store.def(id) || this.store.def(id)!.exported === false) return void res.unknown.push(id);
      if ((k1 !== '' && !parseCombo(k1, 'other', true)) || (k2 !== '' && !parseCombo(k2, 'other', true))) return void res.invalid.push(i + 1);
      this.put(id, [k1, k2]);
      res.applied++;
    });
    return res;
  }

  /** OK：把修改寫回（與預設相同的值清除覆寫）。 */
  apply(): void {
    if (!this.pending.size) return;
    const text = [...this.pending].map(([id, [k1, k2]]) => `${id}\t${k1}\t${k2}\n`).join('');
    this.store.importHotkeys(text);
    this.pending.clear();
  }
}

/** 兩個 KiCad 鍵名是否相同（忽略修飾鍵順序與大小寫）。 */
function same(a: string, b: string): boolean {
  if (a === b) return true;
  const ca = parseCombo(a, 'other', true);
  const cb = parseCombo(b, 'other', true);
  return !!ca && !!cb && ca.ctrl === cb.ctrl && ca.alt === cb.alt && ca.shift === cb.shift && ca.meta === cb.meta && ca.key === cb.key;
}
