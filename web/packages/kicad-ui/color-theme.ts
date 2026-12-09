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
  /** PCB 與封裝編輯器的色彩（KiCad 的主題檔用 `board`）。 */
  board?: Record<string, unknown>;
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

// ───────────── PCB 的色彩項目（15-H4） ─────────────

/** KiCad 顯示的層名稱（沒有自訂名稱時；Colors 頁與 Appearance 相同，rec-pcb2 pcbprefs-colors.txt）。 */
export const BOARD_LAYER_LABELS: Readonly<Record<string, string>> = {
  'F.Adhes': 'F.Adhesive',
  'B.Adhes': 'B.Adhesive',
  'F.Paste': 'F.Paste',
  'B.Paste': 'B.Paste',
  'F.SilkS': 'F.Silkscreen',
  'B.SilkS': 'B.Silkscreen',
  'F.Mask': 'F.Mask',
  'B.Mask': 'B.Mask',
  'Dwgs.User': 'User.Drawings',
  'Cmts.User': 'User.Comments',
  'Eco1.User': 'User.Eco1',
  'Eco2.User': 'User.Eco2',
  'Edge.Cuts': 'Edge.Cuts',
  Margin: 'Margin',
  'F.CrtYd': 'F.Courtyard',
  'B.CrtYd': 'B.Courtyard',
  'F.Fab': 'F.Fab',
  'B.Fab': 'B.Fab',
};

/** Colors 頁的一項：`key` 是主題檔 board 區的鍵（銅層是 `copper.f`、`copper.in1`…），`layer` 是板層（標籤可換成板上的自訂名稱）。 */
export interface BoardColorItem {
  key: string;
  label: string;
  layer?: string;
}

const NONCOPPER: readonly (readonly [string, string])[] = [
  ['F.Adhes', 'f_adhes'],
  ['B.Adhes', 'b_adhes'],
  ['F.Paste', 'f_paste'],
  ['B.Paste', 'b_paste'],
  ['F.SilkS', 'f_silks'],
  ['B.SilkS', 'b_silks'],
  ['F.Mask', 'f_mask'],
  ['B.Mask', 'b_mask'],
  ['Dwgs.User', 'dwgs_user'],
  ['Cmts.User', 'cmts_user'],
  ['Eco1.User', 'eco1_user'],
  ['Eco2.User', 'eco2_user'],
  ['Edge.Cuts', 'edge_cuts'],
  ['Margin', 'margin'],
  ['F.CrtYd', 'f_crtyd'],
  ['B.CrtYd', 'b_crtyd'],
  ['F.Fab', 'f_fab'],
  ['B.Fab', 'b_fab'],
];

/**
 * PCB 的 Colors 頁項目，順序照 KiCad 10.0.8（rec-pcb2 pcbprefs-colors.txt、rec-pcb47／48 捲到底）：F.Cu、In1–In30.Cu、B.Cu、
 * 其他板層、User.1–User.45，再來是依名稱排序的物件。`layerName` 給板上的自訂名稱（pic_programmer 的 F.Cu 顯示 `top_layer`）。
 * 「Non-plated holes」是主題檔的 `plated_hole`（KiCad 10.0.8 實測非鍍通孔畫成這個顏色，見 boardPalette）。
 */
export function boardColorItems(layerName: (layer: string) => string | undefined = () => undefined): BoardColorItem[] {
  const lbl = (layer: string): string => layerName(layer) || BOARD_LAYER_LABELS[layer] || layer;
  const out: BoardColorItem[] = [{ key: 'copper.f', label: lbl('F.Cu'), layer: 'F.Cu' }];
  for (let i = 1; i <= 30; i++) out.push({ key: `copper.in${i}`, label: lbl(`In${i}.Cu`), layer: `In${i}.Cu` });
  out.push({ key: 'copper.b', label: lbl('B.Cu'), layer: 'B.Cu' });
  for (const [layer, key] of NONCOPPER) out.push({ key, label: lbl(layer), layer });
  for (let i = 1; i <= 45; i++) out.push({ key: `user_${i}`, label: lbl(`User.${i}`), layer: `User.${i}` });
  out.push(
    { key: 'anchor', label: 'Anchors' },
    { key: 'background', label: 'Background' },
    { key: 'outline_area', label: 'Board outline area' },
    { key: 'conflicts_shadow', label: 'Courtyard collision shadow' },
    { key: 'cursor', label: 'Cursor' },
    { key: 'drc_error', label: 'DRC errors' },
    { key: 'drc_exclusion', label: 'DRC exclusions' },
    { key: 'drc_warning', label: 'DRC warnings' },
    { key: 'worksheet', label: 'Drawing sheet' },
    { key: 'grid', label: 'Grid' },
    { key: 'grid_axes', label: 'Grid axes' },
    { key: 'aux_items', label: 'Helper items' },
    { key: 'locked_shadow', label: 'Locked item shadow' },
    { key: 'plated_hole', label: 'Non-plated holes' },
    { key: 'pad_net_names', label: 'Pad net names' },
    { key: 'page_limits', label: 'Page limits' },
    { key: 'ratsnest', label: 'Ratsnest' },
    { key: 'selection', label: 'Selection highlight' },
    { key: 'track_net_names', label: 'Track net names' },
    { key: 'via_hole', label: 'Via holes' },
  );
  return out;
}

/**
 * 封裝編輯器的 Colors 頁項目（rec-pcb51 pcb51-colors-combo：只有 20 項、不捲動）：F.Cu、Internal Layers（主題的 `copper.in1`）、
 * B.Cu，再來是依名稱排序的物件；沒有其他板層、Pad／Track net names、Selection highlight 與 Via holes。
 */
export function fpColorItems(): BoardColorItem[] {
  return [
    { key: 'copper.f', label: 'F.Cu', layer: 'F.Cu' },
    { key: 'copper.in1', label: 'Internal Layers', layer: 'In1.Cu' },
    { key: 'copper.b', label: 'B.Cu', layer: 'B.Cu' },
    { key: 'anchor', label: 'Anchors' },
    { key: 'background', label: 'Background' },
    { key: 'outline_area', label: 'Board outline area' },
    { key: 'conflicts_shadow', label: 'Courtyard collision shadow' },
    { key: 'cursor', label: 'Cursor' },
    { key: 'drc_error', label: 'DRC errors' },
    { key: 'drc_exclusion', label: 'DRC exclusions' },
    { key: 'drc_warning', label: 'DRC warnings' },
    { key: 'worksheet', label: 'Drawing sheet' },
    { key: 'grid', label: 'Grid' },
    { key: 'grid_axes', label: 'Grid axes' },
    { key: 'aux_items', label: 'Helper items' },
    { key: 'locked_shadow', label: 'Locked item shadow' },
    { key: 'plated_hole', label: 'Non-plated holes' },
    { key: 'page_limits', label: 'Page limits' },
    { key: 'points', label: 'Points' },
    { key: 'ratsnest', label: 'Ratsnest' },
  ];
}

/** 主題檔 board 區（`copper.f` 這種鍵到 `copper` 物件裡）的顏色；沒有或壞掉時用 KiCad Default 的，再沒有就是 null。 */
export function boardColor(theme: KiCadColorTheme, key: string): Rgba | null {
  const get = (t: KiCadColorTheme): unknown => {
    const b = (t.board ?? {}) as Record<string, unknown>;
    if (key.startsWith('copper.')) return ((b.copper ?? {}) as Record<string, unknown>)[key.slice(7)];
    return b[key];
  };
  const v = get(theme);
  const d = get(KICAD_DEFAULT_THEME);
  return (typeof v === 'string' ? parseColor(v) : null) ?? (typeof d === 'string' ? parseColor(d) : null);
}

/** 把 board 區的一項改成 `c` 的新主題（不改原物件；保留未知欄位）。 */
export function withBoardColor(theme: KiCadColorTheme, key: string, c: Rgba): KiCadColorTheme {
  const b = { ...((theme.board ?? {}) as Record<string, unknown>) };
  if (key.startsWith('copper.')) b.copper = { ...((b.copper ?? {}) as Record<string, unknown>), [key.slice(7)]: formatColor(c) };
  else b[key] = formatColor(c);
  return { ...theme, board: b };
}

// ───────────── 設定中的主題選擇與使用者主題 ─────────────

export interface ColorThemeSettings {
  /** 原理圖編輯器使用的主題名稱。 */
  theme: string;
  /** 符號編輯器：空字串＝沿用原理圖編輯器的主題，否則是主題名稱。 */
  symTheme: string;
  /**
   * PCB 編輯器的主題（KiCad 的 pcbnew.json `appearance.color_theme`，與原理圖各自選）。空字串＝沿用原理圖編輯器的主題
   * （15-H4 之前 PCB 編輯器用的就是 `theme`，舊設定照舊）。
   */
  pcbTheme: string;
  /**
   * 封裝編輯器的主題（KiCad 的 footprint_editor.json 各自存一份；下拉有 KiCad Classic，rec-pcb50 fp-colors-choices）。
   * 預設 KiCad Default。
   */
  fpTheme: string;
  /** 使用者主題（名稱 → 主題）。內建主題唯讀。 */
  user: Record<string, KiCadColorTheme>;
}

export const BUILTIN_THEME_NAMES: readonly string[] = ['KiCad Default', 'KiCad Classic'];
export const DEFAULT_THEME_NAME = 'KiCad Default';
/** KiCad Classic：PCB 編輯器的主題下拉沒有它（rec-pcb49），原理圖、符號與封裝編輯器有；它的 board 區和 Default 一樣。 */
export const CLASSIC_THEME_NAME = 'KiCad Classic';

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
  return {
    theme: known(o.theme) ? o.theme : DEFAULT_THEME_NAME,
    symTheme: o.symTheme === '' ? '' : known(o.symTheme) ? o.symTheme : '',
    pcbTheme: o.pcbTheme === '' ? '' : known(o.pcbTheme) ? o.pcbTheme : '',
    fpTheme: known(o.fpTheme) ? o.fpTheme : DEFAULT_THEME_NAME,
    user,
  };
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
/** PCB 編輯器實際使用的主題名稱與主題。 */
export const pcbThemeName = (s: ColorThemeSettings): string => {
  const n = s.pcbTheme === '' ? s.theme : s.pcbTheme;
  return n === CLASSIC_THEME_NAME ? DEFAULT_THEME_NAME : n;
};
export const pcbTheme = (s: ColorThemeSettings): KiCadColorTheme => resolveTheme(s, pcbThemeName(s));
/** 封裝編輯器實際使用的主題。 */
export const fpTheme = (s: ColorThemeSettings): KiCadColorTheme => resolveTheme(s, s.fpTheme);

/**
 * 偏好設定對話框裡每個 Colors 頁（符號、原理圖、封裝、PCB）各拿一份開啟時的設定，按 OK 時依序寫回。只寫回這一頁改過的部分：
 * 主題的選擇（theme／symTheme／pcbTheme／fpTheme 中改過的）與新增或改過的使用者主題，其他保持 `cur`（前面的頁已寫入的值），
 * 這樣後寫的頁不會蓋掉前面頁面的修改。`before` 是這一頁開啟時的設定，`after` 是這一頁目前的值。
 */
export function mergeColorSettings(cur: ColorThemeSettings, before: ColorThemeSettings, after: ColorThemeSettings): ColorThemeSettings {
  const out: ColorThemeSettings = { ...cur, user: { ...cur.user } };
  for (const k of ['theme', 'symTheme', 'pcbTheme', 'fpTheme'] as const) if (after[k] !== before[k]) out[k] = after[k];
  for (const [name, t] of Object.entries(after.user)) if (JSON.stringify(t) !== JSON.stringify(before.user[name])) out.user[name] = t;
  for (const name of Object.keys(before.user)) if (!(name in after.user)) delete out.user[name];
  return normalizeColorSettings(out);
}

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
