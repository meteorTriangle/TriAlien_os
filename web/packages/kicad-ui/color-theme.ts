// KiCad 色彩主題：內建的 KiCad Default／KiCad Classic（資料是 KiCad 10.0.8 自己匯出的 JSON，
// `kicad10/colors/*.json`，由 scripts/kicad10-ui/dialogs/rec-theme.sh 在 Colors 頁以 New Theme… 取得）、
// 使用者主題、KiCad JSON 匯入／匯出（保留未知欄位），以及原理圖畫布用的色盤。
import classicRaw from './kicad10/colors/classic.json?raw';
import defaultRaw from './kicad10/colors/default.json?raw';
import type { Settings } from '@webos/settings';

export interface KiCadColorTheme {
  meta?: {
    name?: string;
    version?: number;
    [key: string]: unknown;
  };
  /** 色彩字串為 KiCad 的 `rgb(r, g, b)`／`rgba(r, g, b, a)`；另有布林 `override_item_colors`。 */
  schematic?: Record<string, string | boolean>;
  pcb?: Record<string, unknown>;
  [key: string]: unknown;
}

export function parseColorTheme(raw: string): KiCadColorTheme {
  const v: unknown = JSON.parse(raw);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid KiCad color theme JSON');
  return v as KiCadColorTheme;
}

export function serializeColorTheme(theme: KiCadColorTheme): string {
  return `${JSON.stringify(theme, null, 2)}\n`;
}

export const KICAD_DEFAULT_THEME: KiCadColorTheme = parseColorTheme(defaultRaw);
export const KICAD_CLASSIC_THEME: KiCadColorTheme = parseColorTheme(classicRaw);
export const BUILTIN_COLOR_THEMES: readonly KiCadColorTheme[] = [KICAD_DEFAULT_THEME, KICAD_CLASSIC_THEME];

// ───────────── 色彩 ─────────────

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** 0～1 */
  a: number;
}

/** 解析 KiCad 的 `rgb(…)`／`rgba(…)` 與 `#rrggbb`；失敗回傳 null。 */
export function parseColor(s: string): Rgba | null {
  const t = s.trim();
  let m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([0-9]*\.?[0-9]+)\s*)?\)$/i.exec(t);
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x))) as [number, number, number];
    return { r, g, b, a: m[4] === undefined ? 1 : Math.min(1, Number(m[4])) };
  }
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(t);
  if (m) return { r: parseInt(m[1]!, 16), g: parseInt(m[2]!, 16), b: parseInt(m[3]!, 16), a: 1 };
  return null;
}

/** KiCad 主題檔的寫法：不透明 `rgb(r, g, b)`，否則 `rgba(r, g, b, 0.800)`。 */
export function formatColor(c: Rgba): string {
  return c.a >= 1 ? `rgb(${c.r}, ${c.g}, ${c.b})` : `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a.toFixed(3)})`;
}

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/** 畫布用的 CSS 色彩：不透明 `#rrggbb`，半透明 `rgba(…)`。 */
export function cssColor(c: Rgba): string {
  return c.a >= 1 ? `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}` : `rgba(${c.r}, ${c.g}, ${c.b}, ${Number(c.a.toFixed(3))})`;
}

export const rgbHex = (c: Rgba): string => `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;

// ───────────── 原理圖的色彩項目 ─────────────

/** Colors 頁的項目（標籤與順序照 KiCad 10.0.8 的錄製 `kicad10/dialogs/preferences/sch-colors.txt`）與主題檔的鍵。 */
export const SCH_COLOR_ITEMS = [
  { key: 'anchor', label: 'Anchors' },
  { key: 'grid_axes', label: 'Axes (symbol editor only)' },
  { key: 'background', label: 'Background' },
  { key: 'bus_junction', label: 'Bus junctions' },
  { key: 'bus', label: 'Buses' },
  { key: 'cursor', label: 'Cursor' },
  { key: 'dnp_marker', label: 'DNP markers' },
  { key: 'drag_net_collision', label: 'Drag net collisions' },
  { key: 'worksheet', label: 'Drawing sheet' },
  { key: 'erc_error', label: 'ERC errors' },
  { key: 'erc_exclusion', label: 'ERC exclusions' },
  { key: 'erc_warning', label: 'ERC warnings' },
  { key: 'excluded_from_sim', label: 'Excluded-from-simulation markers' },
  { key: 'label_global', label: 'Global labels' },
  { key: 'grid', label: 'Grid' },
  { key: 'aux_items', label: 'Helper items' },
  { key: 'hidden', label: 'Hidden items' },
  { key: 'label_hier', label: 'Hierarchical labels' },
  { key: 'brightened', label: 'Highlighted items' },
  { key: 'hovered', label: 'Hovered items' },
  { key: 'junction', label: 'Junctions' },
  { key: 'label_local', label: 'Labels' },
  { key: 'netclass_flag', label: 'Net class references' },
  { key: 'no_connect', label: 'No-connect symbols' },
  { key: 'op_currents', label: 'Operating point currents' },
  { key: 'op_voltages', label: 'Operating point voltages' },
  { key: 'page_limits', label: 'Page limits' },
  { key: 'pin_name', label: 'Pin names' },
  { key: 'pin_number', label: 'Pin numbers' },
  { key: 'pin', label: 'Pins' },
  { key: 'rule_area', label: 'Rule areas' },
  { key: 'note', label: 'Schematic text & graphics' },
  { key: 'shadow', label: 'Selection highlight' },
  { key: 'note_background', label: 'Shape fills' },
  { key: 'sheet_fields', label: 'Sheet fields' },
  { key: 'sheet_filename', label: 'Sheet file names' },
  { key: 'sheet_name', label: 'Sheet names' },
  { key: 'sheet_label', label: 'Sheet pins' },
  { key: 'sheet', label: 'Sheet references' },
  { key: 'component_body', label: 'Symbol body fills' },
  { key: 'component_outline', label: 'Symbol body outlines' },
  { key: 'fields', label: 'Symbol fields' },
  { key: 'private_note', label: 'Symbol private text & graphics' },
  { key: 'reference', label: 'Symbol references' },
  { key: 'value', label: 'Symbol values' },
  { key: 'wire', label: 'Wires' },
] as const;

export type SchColorKey = (typeof SCH_COLOR_ITEMS)[number]['key'] | 'sheet_background';
export type SchColors = Record<SchColorKey, Rgba>;

const SCH_KEYS: readonly SchColorKey[] = [...SCH_COLOR_ITEMS.map((i) => i.key), 'sheet_background'];

/** 主題的原理圖色彩（缺的鍵或壞掉的值用 KiCad Default 的）。 */
export function schColors(theme: KiCadColorTheme): SchColors {
  const base = KICAD_DEFAULT_THEME.schematic!;
  const own = theme.schematic ?? {};
  const out = {} as SchColors;
  for (const k of SCH_KEYS) {
    const v = own[k];
    out[k] = (typeof v === 'string' ? parseColor(v) : null) ?? parseColor(base[k] as string)!;
  }
  return out;
}

/** 主題的「Override individual item colors」：true 時畫面忽略檔案中各物件自己的顏色。 */
export const overridesItemColors = (theme: KiCadColorTheme): boolean => theme.schematic?.override_item_colors === true;

/** 把一項色彩改成 `c` 的新主題（不改原物件；保留未知欄位）。 */
export function withSchColor(theme: KiCadColorTheme, key: SchColorKey, c: Rgba): KiCadColorTheme {
  return { ...theme, schematic: { ...theme.schematic, [key]: formatColor(c) } };
}

export function withOverride(theme: KiCadColorTheme, on: boolean): KiCadColorTheme {
  return { ...theme, schematic: { ...theme.schematic, override_item_colors: on } };
}

/** 畫布與繪圖程式用的 CSS 色盤（鍵名沿用 sch-tools 的 `COLORS`）。 */
export interface SchPalette {
  background: string;
  grid: string;
  gridAxes: string;
  cursor: string;
  wire: string;
  bus: string;
  junction: string;
  noconnect: string;
  busJunction: string;
  body: string;
  bodyFill: string;
  pin: string;
  pinName: string;
  pinNumber: string;
  reference: string;
  value: string;
  field: string;
  label: string;
  globalLabel: string;
  hierLabel: string;
  sheet: string;
  sheetName: string;
  sheetFile: string;
  sheetField: string;
  sheetFill: string;
  sheetPinName: string;
  text: string;
  notes: string;
  privateNote: string;
  noteFill: string;
  hidden: string;
  frame: string;
  pageLimits: string;
  selection: string;
  brightened: string;
  hovered: string;
  anchor: string;
  aux: string;
  ercError: string;
  ercWarning: string;
  ercExclusion: string;
  dnp: string;
  dragCollision: string;
  excludedFromSim: string;
  ruleArea: string;
  netclass: string;
  opVoltages: string;
  opCurrents: string;
}

export function schPalette(theme: KiCadColorTheme): SchPalette {
  const c = schColors(theme);
  const css = (k: SchColorKey): string => cssColor(c[k]);
  return {
    background: css('background'),
    grid: css('grid'),
    gridAxes: css('grid_axes'),
    cursor: css('cursor'),
    wire: css('wire'),
    bus: css('bus'),
    junction: css('junction'),
    noconnect: css('no_connect'),
    busJunction: css('bus_junction'),
    body: css('component_outline'),
    bodyFill: css('component_body'),
    pin: css('pin'),
    pinName: css('pin_name'),
    pinNumber: css('pin_number'),
    reference: css('reference'),
    value: css('value'),
    field: css('fields'),
    label: css('label_local'),
    globalLabel: css('label_global'),
    hierLabel: css('label_hier'),
    sheet: css('sheet'),
    sheetName: css('sheet_name'),
    sheetFile: css('sheet_filename'),
    sheetField: css('sheet_fields'),
    sheetFill: css('sheet_background'),
    sheetPinName: css('sheet_label'),
    text: css('note'),
    notes: css('note'),
    privateNote: css('private_note'),
    noteFill: css('note_background'),
    hidden: css('hidden'),
    frame: css('worksheet'),
    pageLimits: css('page_limits'),
    selection: css('shadow'),
    brightened: css('brightened'),
    hovered: css('hovered'),
    anchor: css('anchor'),
    aux: css('aux_items'),
    ercError: css('erc_error'),
    ercWarning: css('erc_warning'),
    ercExclusion: css('erc_exclusion'),
    dnp: css('dnp_marker'),
    dragCollision: css('drag_net_collision'),
    excludedFromSim: css('excluded_from_sim'),
    ruleArea: css('rule_area'),
    netclass: css('netclass_flag'),
    opVoltages: css('op_voltages'),
    opCurrents: css('op_currents'),
  };
}

// ───────────── 設定中的主題選擇與使用者主題 ─────────────

export interface ColorThemeSettings {
  /** 原理圖編輯器使用的主題名稱。 */
  theme: string;
  /** 符號編輯器：空字串＝沿用原理圖編輯器的主題，否則是主題名稱。 */
  symTheme: string;
  /** 使用者主題（名稱 → 主題）。內建主題唯讀。 */
  user: Record<string, KiCadColorTheme>;
}

export const BUILTIN_THEME_NAMES: readonly string[] = ['KiCad Default', 'KiCad Classic'];
export const DEFAULT_THEME_NAME = 'KiCad Default';

export const isBuiltinTheme = (name: string): boolean => BUILTIN_THEME_NAMES.includes(name);

/** 主題下拉選單的文字：內建的加 `(read-only)`。 */
export const themeLabel = (name: string): string => (isBuiltinTheme(name) ? `${name} (read-only)` : name);

/** 主題名稱必須非空、不含路徑字元，不與內建主題同名。 */
export const validThemeName = (name: string): boolean => /^[^/\\:*?"<>|]+$/.test(name.trim()) && name.trim() !== '' && !isBuiltinTheme(name.trim());

export function normalizeColorSettings(raw: unknown): ColorThemeSettings {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const user: Record<string, KiCadColorTheme> = {};
  if (typeof o.user === 'object' && o.user !== null && !Array.isArray(o.user)) {
    for (const [name, t] of Object.entries(o.user as Record<string, unknown>)) {
      if (validThemeName(name) && typeof t === 'object' && t !== null && !Array.isArray(t)) user[name] = t as KiCadColorTheme;
    }
  }
  const known = (n: unknown): n is string => typeof n === 'string' && (isBuiltinTheme(n) || n in user);
  return { theme: known(o.theme) ? o.theme : DEFAULT_THEME_NAME, symTheme: o.symTheme === '' ? '' : known(o.symTheme) ? o.symTheme : '', user };
}

export function themeNames(s: ColorThemeSettings): string[] {
  return [...BUILTIN_THEME_NAMES, ...Object.keys(s.user).sort((a, b) => a.localeCompare(b))];
}

export function resolveTheme(s: ColorThemeSettings, name: string): KiCadColorTheme {
  return BUILTIN_COLOR_THEMES.find((t) => t.meta?.name === name) ?? s.user[name] ?? KICAD_DEFAULT_THEME;
}

/** 原理圖編輯器與符號編輯器各自實際使用的主題。 */
export const schematicTheme = (s: ColorThemeSettings): KiCadColorTheme => resolveTheme(s, s.theme);
export const symbolTheme = (s: ColorThemeSettings): KiCadColorTheme => resolveTheme(s, s.symTheme === '' ? s.theme : s.symTheme);

export interface ColorThemeStore {
  get(): ColorThemeSettings;
  set(v: ColorThemeSettings): void;
}

const stores = new WeakMap<Settings, ColorThemeStore>();

/** 設定 key `kicad.colors`（兩個編輯器共用）。 */
export function colorThemeStore(settings: Settings): ColorThemeStore {
  let s = stores.get(settings);
  if (!s) {
    const key = settings.define('kicad.colors', { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = { get: () => normalizeColorSettings(settings.get(key)), set: (v) => settings.set(key, JSON.parse(JSON.stringify(normalizeColorSettings(v))) as Record<string, unknown>) };
    stores.set(settings, s);
  }
  return s;
}
