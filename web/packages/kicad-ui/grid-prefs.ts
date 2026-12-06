// 原理圖的 Grids 偏好：格點清單、快速格點 1／2（Alt+1／Alt+2）、Grid Overrides（連接物件／導線／文字／圖形）。
// 預設值與版面照 KiCad 10.0.8 的錄製（kicad10/dialogs/preferences/sch-grids.txt）。格點以 mm 存放。
import type { Settings } from '@webos/settings';
import { el } from './popup';

export interface GridOverride {
  on: boolean;
  mm: number;
}

export interface GridPrefs {
  grids: number[];
  /** 快速格點在 grids 中的索引。 */
  fast1: number;
  fast2: number;
  connected: GridOverride;
  wires: GridOverride;
  text: GridOverride;
  graphics: GridOverride;
}

export type OverrideKey = 'connected' | 'wires' | 'text' | 'graphics';
export const OVERRIDE_KEYS: readonly { key: OverrideKey; label: string }[] = [
  { key: 'connected', label: 'Connected items:' },
  { key: 'wires', label: 'Wires:' },
  { key: 'text', label: 'Text:' },
  { key: 'graphics', label: 'Graphics:' },
];

export const GRID_DEFAULTS: GridPrefs = {
  grids: [2.54, 1.27, 0.635, 0.254],
  fast1: 1,
  fast2: 2,
  connected: { on: true, mm: 1.27 },
  wires: { on: true, mm: 1.27 },
  text: { on: true, mm: 0.254 },
  graphics: { on: false, mm: 0.635 },
};

const trim = (n: number): string => String(Number(n.toFixed(4)));

/** KiCad 的格點標籤：`50 mils (1.27 mm)`。 */
export const gridLabel = (mm: number): string => `${trim(mm / 0.0254)} mils (${trim(mm)} mm)`;

/** 解析 `50 mils`、`1.27 mm`、`0.05 in`；沒有單位時視為 mils。失敗回傳 null。 */
export function parseGridSize(text: string): number | null {
  const m = /^\s*([0-9]*\.?[0-9]+)\s*(mils?|mm|in|inch|")?\s*$/i.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  const u = (m[2] ?? 'mil').toLowerCase();
  const mm = u.startsWith('mil') ? v * 0.0254 : u === 'mm' ? v : v * 25.4;
  return mm > 0 && mm <= 1000 ? Math.round(mm * 1e4) / 1e4 : null;
}

export function normalizeGridPrefs(raw: unknown): GridPrefs {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const grids = Array.isArray(o.grids) ? o.grids.filter((x): x is number => typeof x === 'number' && x > 0 && x <= 1000) : [];
  const list = grids.length ? grids : [...GRID_DEFAULTS.grids];
  const idx = (k: 'fast1' | 'fast2'): number => {
    const x = o[k];
    return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < list.length ? x : Math.min(GRID_DEFAULTS[k], list.length - 1);
  };
  const ovr = (k: OverrideKey): GridOverride => {
    const x = (typeof o[k] === 'object' && o[k] !== null ? o[k] : {}) as Record<string, unknown>;
    const mm = typeof x.mm === 'number' && list.some((g) => Math.abs(g - (x.mm as number)) < 1e-6) ? x.mm : list.find((g) => Math.abs(g - GRID_DEFAULTS[k].mm) < 1e-6) ?? list[0]!;
    return { on: typeof x.on === 'boolean' ? x.on : GRID_DEFAULTS[k].on, mm };
  };
  return { grids: list, fast1: idx('fast1'), fast2: idx('fast2'), connected: ovr('connected'), wires: ovr('wires'), text: ovr('text'), graphics: ovr('graphics') };
}

export interface GridPrefsStore {
  get(): GridPrefs;
  set(v: GridPrefs): void;
}

const stores = new WeakMap<Settings, Map<string, GridPrefsStore>>();

/** `key`：原理圖 `kicad.sch.grids`、符號編輯器 `kicad.sym.grids`。 */
export function gridPrefsStore(settings: Settings, name = 'kicad.sch.grids'): GridPrefsStore {
  let m = stores.get(settings);
  if (!m) stores.set(settings, (m = new Map()));
  let s = m.get(name);
  if (!s) {
    const key = settings.define(name, { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = { get: () => normalizeGridPrefs(settings.get(key)), set: (v) => settings.set(key, JSON.parse(JSON.stringify(normalizeGridPrefs(v))) as Record<string, unknown>) };
    m.set(name, s);
  }
  return s;
}

/** 目前工具的覆寫格點（mm）；沒有啟用或不適用時 undefined。 */
export function overrideFor(p: GridPrefs, kind: OverrideKey): number | undefined {
  return p[kind].on ? p[kind].mm : undefined;
}

export interface GridsPageOptions {
  /** 新增／編輯格點時詢問文字（回傳 null＝取消）。 */
  ask(title: string, initial: string): Promise<string | null>;
}

/** Grids 頁：左邊格點清單（＋ ✎ ↑ ↓ 🗑），右邊 Fast Grid Switching 與 Grid Overrides。 */
export function gridsPage(initial: GridPrefs, o: GridsPageOptions): { el: HTMLElement; value(): GridPrefs; reset(): void } {
  let st = normalizeGridPrefs(initial);
  let sel = 0;
  const root = el('div', 'kui-prefs-form kui-grids');
  const list = el('div', 'kui-grids-list');
  list.setAttribute('role', 'listbox');
  const bar = el('div', 'kui-grids-bar');
  const right = el('div', 'kui-grids-right');
  root.append(el('div', 'kui-prefs-section', 'Grids'), list, bar, right);

  const sizeSel = (onChange: (mm: number) => void): HTMLSelectElement => {
    const s = el('select', 'kd-choice') as HTMLSelectElement;
    s.addEventListener('change', () => onChange(st.grids[Number(s.value)]!));
    return s;
  };
  const fill = (s: HTMLSelectElement, mm: number | undefined): void => {
    s.replaceChildren(...st.grids.map((g, i) => Object.assign(el('option', '', gridLabel(g)), { value: String(i) })));
    const i = mm === undefined ? -1 : st.grids.findIndex((g) => Math.abs(g - mm) < 1e-6);
    s.value = String(Math.max(0, i));
  };
  const fast1 = el('select', 'kd-choice') as HTMLSelectElement;
  const fast2 = el('select', 'kd-choice') as HTMLSelectElement;
  fast1.addEventListener('change', () => (st.fast1 = Number(fast1.value)));
  fast2.addEventListener('change', () => (st.fast2 = Number(fast2.value)));
  const ovr = OVERRIDE_KEYS.map(({ key, label }) => {
    const cb = el('input', '') as HTMLInputElement;
    cb.type = 'checkbox';
    cb.addEventListener('change', () => (st[key].on = cb.checked));
    const s = sizeSel((mm) => (st[key].mm = mm));
    const row = el('label', 'kui-prefs-row');
    row.append(cb, el('span', '', label), s);
    return { key, cb, s, row };
  });
  const r1 = el('label', 'kui-prefs-row');
  r1.append(el('span', '', 'Grid 1:'), fast1, el('span', '', '(Alt+1)'));
  const r2 = el('label', 'kui-prefs-row');
  r2.append(el('span', '', 'Grid 2:'), fast2, el('span', '', '(Alt+2)'));
  right.replaceChildren(el('div', 'kui-prefs-section', 'Fast Grid Switching'), r1, r2, el('div', 'kui-prefs-section', 'Grid Overrides'), ...ovr.map((x) => x.row));

  const render = (): void => {
    list.replaceChildren(
      ...st.grids.map((g, i) => {
        const r = el('div', `kui-grids-item${i === sel ? ' selected' : ''}`, gridLabel(g));
        r.setAttribute('role', 'option');
        r.addEventListener('click', () => {
          sel = i;
          render();
        });
        return r;
      }),
    );
    fill(fast1, st.grids[st.fast1]);
    fill(fast2, st.grids[st.fast2]);
    for (const x of ovr) {
      fill(x.s, st[x.key].mm);
      x.cb.checked = st[x.key].on;
    }
  };

  /** 清單變動後，索引與覆寫值跟著格點走。 */
  const reindex = (before: number[]): void => {
    const find = (mm: number | undefined, dflt: number): number => {
      const i = mm === undefined ? -1 : st.grids.findIndex((g) => Math.abs(g - mm) < 1e-6);
      return i >= 0 ? i : Math.min(dflt, st.grids.length - 1);
    };
    st.fast1 = find(before[st.fast1], 0);
    st.fast2 = find(before[st.fast2], 0);
    for (const k of OVERRIDE_KEYS) {
      const i = find(st[k.key].mm, 0);
      st[k.key].mm = st.grids[i]!;
    }
  };
  const btn = (title: string, glyph: string, fn: () => void | Promise<void>): HTMLButtonElement => {
    const b = el('button', 'kui-btn kui-grids-btn', glyph);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', () => void fn());
    return b;
  };
  const edit = async (title: string, at: number | null): Promise<void> => {
    const before = [...st.grids];
    const text = await o.ask(title, at === null ? '' : `${trim(st.grids[at]! / 0.0254)} mils`);
    if (text === null) return;
    const mm = parseGridSize(text);
    if (mm === null || st.grids.some((g, i) => i !== at && Math.abs(g - mm) < 1e-6)) return;
    if (at === null) {
      st.grids.push(mm);
      sel = st.grids.length - 1;
    } else st.grids[at] = mm;
    if (at !== null) {
      // 編輯後，指向舊值的設定改指向新值
      const old = before[at]!;
      for (const k of OVERRIDE_KEYS) if (Math.abs(st[k.key].mm - old) < 1e-6) st[k.key].mm = mm;
    }
    render();
  };
  bar.append(
    btn('Add grid', '+', () => edit('Add Grid', null)),
    btn('Edit grid', '✎', () => edit('Edit Grid', sel)),
    btn('Move up', '↑', () => {
      if (sel <= 0) return;
      const before = [...st.grids];
      [st.grids[sel - 1], st.grids[sel]] = [st.grids[sel]!, st.grids[sel - 1]!];
      sel--;
      reindex(before);
      render();
    }),
    btn('Move down', '↓', () => {
      if (sel >= st.grids.length - 1) return;
      const before = [...st.grids];
      [st.grids[sel + 1], st.grids[sel]] = [st.grids[sel]!, st.grids[sel + 1]!];
      sel++;
      reindex(before);
      render();
    }),
    btn('Delete grid', '✕', () => {
      if (st.grids.length <= 1) return;
      const before = [...st.grids];
      st.grids.splice(sel, 1);
      sel = Math.min(sel, st.grids.length - 1);
      reindex(before);
      render();
    }),
  );
  render();
  return {
    el: root,
    value: () => normalizeGridPrefs(st),
    reset: () => {
      st = normalizeGridPrefs(GRID_DEFAULTS);
      sel = 0;
      render();
    },
  };
}
