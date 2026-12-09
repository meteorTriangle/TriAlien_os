// 原理圖與 PCB 編輯器的 Grids 偏好：格點清單、快速格點 1／2（Alt+1／Alt+2）、Grid Overrides。
// 原理圖（及符號編輯器）的覆寫是連接物件／導線／文字／圖形（kicad10/dialogs/preferences/sch-grids.txt）；
// PCB 編輯器的是 Footprints/pads／Tracks／Vias／Text／Graphics（rec-pcb2、rec-pcb46 的 pcbprefs*-grids）。格點以 mm 存放。
import type { Settings } from '@webos/settings';
import { el } from './popup';

export interface GridOverride {
  on: boolean;
  mm: number;
}

/** 格點清單、快速格點在 grids 中的索引，以及各類物件的覆寫格點。 */
export type GridPrefsOf<K extends string> = { grids: number[]; fast1: number; fast2: number } & Record<K, GridOverride>;

export type OverrideKey = 'connected' | 'wires' | 'text' | 'graphics';
export type GridPrefs = GridPrefsOf<OverrideKey>;
export type PcbOverrideKey = 'footprints' | 'tracks' | 'vias' | 'text' | 'graphics';
export type PcbGridPrefs = GridPrefsOf<PcbOverrideKey>;
export type FpOverrideKey = 'pads' | 'text' | 'graphics';
export type FpGridPrefs = GridPrefsOf<FpOverrideKey>;

/** 實作用的寬鬆型別：覆寫項目以 `ov` 取用。 */
interface Loose {
  grids: number[];
  fast1: number;
  fast2: number;
}
const ov = (p: Loose, k: string): GridOverride => (p as unknown as Record<string, GridOverride>)[k]!;
interface LooseProfile {
  overrides: readonly { key: string; label: string }[];
  defaults: Loose;
  label(mm: number): string;
  editText(mm: number): string;
  unit: 'mil' | 'mm';
}

/** 一種編輯器的 Grids 頁：覆寫項目、預設值、清單文字與新增／編輯時的單位。 */
export interface GridProfile<K extends string> {
  overrides: readonly { key: K; label: string }[];
  defaults: GridPrefsOf<K>;
  label(mm: number): string;
  /** 編輯格點時預填的文字。 */
  editText(mm: number): string;
  /** 沒寫單位時的單位。 */
  unit: 'mil' | 'mm';
}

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

/** 解析 `50 mils`、`1.27 mm`、`0.05 in`；沒有單位時用 `unit`（預設 mils）。失敗回傳 null。 */
export function parseGridSize(text: string, unit: 'mil' | 'mm' = 'mil'): number | null {
  const m = /^\s*([0-9]*\.?[0-9]+)\s*(mils?|mm|in|inch|")?\s*$/i.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  const u = (m[2] ?? unit).toLowerCase();
  const mm = u.startsWith('mil') ? v * 0.0254 : u === 'mm' ? v : v * 25.4;
  return mm > 0 && mm <= 1000 ? Math.round(mm * 1e4) / 1e4 : null;
}

export const SCH_GRID_PROFILE: GridProfile<OverrideKey> = {
  overrides: OVERRIDE_KEYS,
  defaults: GRID_DEFAULTS,
  label: gridLabel,
  editText: (mm) => `${trim(mm / 0.0254)} mils`,
  unit: 'mil',
};

/** PCB 編輯器的預設格點（KiCad 10.0.8 的 pcbnew.json `window.grid.sizes`：1000 mil … 1 mil，5 mm … 0.01 mm）。 */
export const PCB_GRIDS_MM: readonly number[] = [25.4, 12.7, 6.35, 5.08, 2.54, 1.27, 0.635, 0.508, 0.254, 0.127, 0.0508, 0.0254, 5, 2.5, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.025, 0.01];

/** PCB 的格點標籤：`0.5000 mm (19.69 mils)`（rec-pcb46 pcbprefs2-grids-choices）。 */
export const pcbGridLabel = (mm: number): string => `${mm.toFixed(4)} mm (${(mm / 0.0254).toFixed(2)} mils)`;

/**
 * PCB 編輯器的 Grids 頁。預設照 KiCad 10.0.8 第一次存的 pcbnew.json（rec-pcb46）：fast_grid_1＝15（0.5 mm）、fast_grid_2＝16（0.25 mm），
 * 覆寫全部關閉：override_connected（Footprints/pads）16＝0.25、override_wires（Tracks）19＝0.05、override_vias 18＝0.1、
 * override_text 18＝0.1、override_graphics 15＝0.5。
 */
export const PCB_GRID_PROFILE: GridProfile<PcbOverrideKey> = {
  overrides: [
    { key: 'footprints', label: 'Footprints/pads:' },
    { key: 'tracks', label: 'Tracks:' },
    { key: 'vias', label: 'Vias:' },
    { key: 'text', label: 'Text:' },
    { key: 'graphics', label: 'Graphics:' },
  ],
  defaults: {
    grids: [...PCB_GRIDS_MM],
    fast1: 15,
    fast2: 16,
    footprints: { on: false, mm: 0.25 },
    tracks: { on: false, mm: 0.05 },
    vias: { on: false, mm: 0.1 },
    text: { on: false, mm: 0.1 },
    graphics: { on: false, mm: 0.5 },
  },
  label: pcbGridLabel,
  editText: (mm) => `${trim(mm)} mm`,
  unit: 'mm',
};

/**
 * 封裝編輯器的 Grids 頁（kicad10/dialogs/preferences/fp-grids.txt）：格點清單與 PCB 相同，快速格點 0.5／0.25 mm，
 * 覆寫只有 Pads／Text／Graphics 三種、預設都關（0.25、0.1、0.5 mm）。
 */
export const FP_GRID_PROFILE: GridProfile<FpOverrideKey> = {
  overrides: [
    { key: 'pads', label: 'Pads:' },
    { key: 'text', label: 'Text:' },
    { key: 'graphics', label: 'Graphics:' },
  ],
  defaults: {
    grids: [...PCB_GRIDS_MM],
    fast1: 15,
    fast2: 16,
    pads: { on: false, mm: 0.25 },
    text: { on: false, mm: 0.1 },
    graphics: { on: false, mm: 0.5 },
  },
  label: pcbGridLabel,
  editText: (mm) => `${trim(mm)} mm`,
  unit: 'mm',
};

export function normalizeGridPrefs(raw: unknown): GridPrefs;
export function normalizeGridPrefs<K extends string>(raw: unknown, profile: GridProfile<K>): GridPrefsOf<K>;
export function normalizeGridPrefs(raw: unknown, profile: LooseProfile = SCH_GRID_PROFILE): Loose {
  return normalizeLoose(raw, profile);
}

function normalizeLoose(raw: unknown, profile: LooseProfile): Loose {
  const D = profile.defaults;
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const grids = Array.isArray(o.grids) ? o.grids.filter((x): x is number => typeof x === 'number' && x > 0 && x <= 1000) : [];
  const list = grids.length ? grids : [...D.grids];
  const idx = (k: 'fast1' | 'fast2'): number => {
    const x = o[k];
    return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < list.length ? x : Math.min(D[k], list.length - 1);
  };
  const ovr = (k: string): GridOverride => {
    const x = (typeof o[k] === 'object' && o[k] !== null ? o[k] : {}) as Record<string, unknown>;
    const d = ov(D, k);
    const mm = typeof x.mm === 'number' && list.some((g) => Math.abs(g - (x.mm as number)) < 1e-6) ? x.mm : list.find((g) => Math.abs(g - d.mm) < 1e-6) ?? list[0]!;
    return { on: typeof x.on === 'boolean' ? x.on : d.on, mm };
  };
  const out: Record<string, unknown> = { grids: list, fast1: idx('fast1'), fast2: idx('fast2') };
  for (const { key } of profile.overrides) out[key] = ovr(key);
  return out as unknown as Loose;
}

export interface GridPrefsStore<K extends string = OverrideKey> {
  get(): GridPrefsOf<K>;
  set(v: GridPrefsOf<K>): void;
  /** 編輯器目前的格點（mm）：Grids 頁打開時清單選取它（KiCad 10.0.8 實測，pcbprefs-grids、sch-grids）。由編輯器設定。 */
  current?: () => number | undefined;
}

const stores = new WeakMap<Settings, Map<string, GridPrefsStore<never>>>();

/** `name`：原理圖 `kicad.sch.grids`、符號編輯器 `kicad.sym.grids`、PCB 編輯器 `kicad.pcb.grids`（配 PCB_GRID_PROFILE）。 */
export function gridPrefsStore(settings: Settings, name?: string): GridPrefsStore;
export function gridPrefsStore<K extends string>(settings: Settings, name: string, profile: GridProfile<K>): GridPrefsStore<K>;
export function gridPrefsStore(settings: Settings, name = 'kicad.sch.grids', profile: LooseProfile = SCH_GRID_PROFILE): GridPrefsStore<never> {
  let m = stores.get(settings);
  if (!m) stores.set(settings, (m = new Map()));
  let s = m.get(name);
  if (!s) {
    const key = settings.define(name, { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = {
      get: () => normalizeLoose(settings.get(key), profile) as GridPrefsOf<never>,
      set: (v: Loose) => settings.set(key, JSON.parse(JSON.stringify(normalizeLoose(v, profile))) as Record<string, unknown>),
    };
    m.set(name, s);
  }
  return s;
}

/** 目前工具的覆寫格點（mm）；沒有啟用或不適用時 undefined。 */
export function overrideFor<K extends string>(p: GridPrefsOf<K>, kind: K): number | undefined {
  return p[kind].on ? p[kind].mm : undefined;
}

export interface GridsPageOptions {
  /** 新增／編輯格點時詢問文字（回傳 null＝取消）。 */
  ask(title: string, initial: string): Promise<string | null>;
  /** 打開時選取的格點（mm，編輯器目前的格點）；不在清單中時選第一項。 */
  current?: number;
}

/** Grids 頁：左邊格點清單（＋ ✎ ↑ ↓ 🗑），右邊 Fast Grid Switching 與 Grid Overrides。 */
export function gridsPage(initial: GridPrefs, o: GridsPageOptions): { el: HTMLElement; value(): GridPrefs; reset(): void };
export function gridsPage<K extends string>(initial: GridPrefsOf<K>, o: GridsPageOptions, profile: GridProfile<K>): { el: HTMLElement; value(): GridPrefsOf<K>; reset(): void };
export function gridsPage(initial: Loose, o: GridsPageOptions, profile: LooseProfile = SCH_GRID_PROFILE): { el: HTMLElement; value(): Loose; reset(): void } {
  const KEYS = profile.overrides;
  const label = profile.label;
  let st = normalizeLoose(initial, profile);
  let sel = Math.max(0, o.current === undefined ? 0 : st.grids.findIndex((g) => Math.abs(g - o.current!) < 1e-6));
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
    s.replaceChildren(...st.grids.map((g, i) => Object.assign(el('option', '', label(g)), { value: String(i) })));
    const i = mm === undefined ? -1 : st.grids.findIndex((g) => Math.abs(g - mm) < 1e-6);
    s.value = String(Math.max(0, i));
  };
  const fast1 = el('select', 'kd-choice') as HTMLSelectElement;
  const fast2 = el('select', 'kd-choice') as HTMLSelectElement;
  fast1.addEventListener('change', () => (st.fast1 = Number(fast1.value)));
  fast2.addEventListener('change', () => (st.fast2 = Number(fast2.value)));
  const ovr = KEYS.map(({ key, label }) => {
    const cb = el('input', '') as HTMLInputElement;
    cb.type = 'checkbox';
    cb.addEventListener('change', () => (ov(st, key).on = cb.checked));
    const s = sizeSel((mm) => (ov(st, key).mm = mm));
    const row = el('label', 'kui-prefs-row');
    row.append(cb, el('span', '', label), s);
    return { key, cb, s, row };
  });
  const r1 = el('label', 'kui-prefs-row');
  r1.append(el('span', '', 'Grid 1:'), fast1, el('span', '', '(Alt+1)'));
  const r2 = el('label', 'kui-prefs-row');
  r2.append(el('span', '', 'Grid 2:'), fast2, el('span', '', '(Alt+2)'));
  // KiCad 的兩組各自對齊、右緣相同：PCB 快速格點的下拉 255 px、覆寫的下拉 221 px 且左緣對齊（pcbprefs-grids、sch-grids）
  const fastBox = el('div', 'kui-grids-fast');
  fastBox.append(r1, r2);
  const ovrBox = el('div', 'kui-grids-ovr');
  ovrBox.append(...ovr.map((x) => x.row));
  right.replaceChildren(el('div', 'kui-prefs-section', 'Fast Grid Switching'), fastBox, el('div', 'kui-prefs-section', 'Grid Overrides'), ovrBox);

  const render = (): void => {
    list.replaceChildren(
      ...st.grids.map((g, i) => {
        const r = el('div', `kui-grids-item${i === sel ? ' selected' : ''}`, label(g));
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
      fill(x.s, ov(st, x.key).mm);
      x.cb.checked = ov(st, x.key).on;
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
    for (const k of KEYS) {
      const i = find(ov(st, k.key).mm, 0);
      ov(st, k.key).mm = st.grids[i]!;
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
    const text = await o.ask(title, at === null ? '' : profile.editText(st.grids[at]!));
    if (text === null) return;
    const mm = parseGridSize(text, profile.unit);
    if (mm === null || st.grids.some((g, i) => i !== at && Math.abs(g - mm) < 1e-6)) return;
    if (at === null) {
      st.grids.push(mm);
      sel = st.grids.length - 1;
    } else st.grids[at] = mm;
    if (at !== null) {
      // 編輯後，指向舊值的設定改指向新值
      const old = before[at]!;
      for (const k of KEYS) if (Math.abs(ov(st, k.key).mm - old) < 1e-6) ov(st, k.key).mm = mm;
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
    value: () => normalizeLoose(st, profile),
    reset: () => {
      st = normalizeLoose(profile.defaults, profile);
      sel = 0;
      render();
    },
  };
}
