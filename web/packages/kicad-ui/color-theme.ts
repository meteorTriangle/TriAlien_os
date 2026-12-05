// KiCad 色彩主題（Default / Classic 與 KiCad JSON 匯入／匯出，保留未知欄位）。

export interface KiCadColorTheme {
  meta?: {
    name?: string;
    version?: number;
    [key: string]: unknown;
  };
  schematic?: Record<string, string>;
  pcb?: Record<string, unknown>;
  [key: string]: unknown;
}

export const KICAD_DEFAULT_THEME: KiCadColorTheme = {
  meta: { name: 'KiCad Default', version: 5 },
  schematic: {
    background: 'rgb(255, 255, 255)',
    grid: 'rgb(132, 132, 132)',
    wire: 'rgb(0, 150, 0)',
    bus: 'rgb(0, 0, 132)',
    junction: 'rgb(0, 150, 0)',
    label_local: 'rgb(0, 0, 0)',
    label_global: 'rgb(132, 0, 0)',
    label_hier: 'rgb(132, 0, 0)',
    component_outline: 'rgb(132, 0, 0)',
    component_body: 'rgb(255, 255, 194)',
    pin: 'rgb(132, 0, 0)',
    pin_name: 'rgb(0, 100, 100)',
    pin_number: 'rgb(132, 0, 0)',
    erc_error: 'rgb(211, 47, 47)',
    erc_warning: 'rgb(224, 138, 0)',
    selection_highlight: 'rgb(255, 122, 0)',
  },
};

export const KICAD_CLASSIC_THEME: KiCadColorTheme = {
  meta: { name: 'KiCad Classic', version: 5 },
  schematic: {
    background: 'rgb(255, 255, 255)',
    grid: 'rgb(128, 128, 128)',
    wire: 'rgb(0, 132, 0)',
    bus: 'rgb(0, 0, 132)',
    junction: 'rgb(0, 132, 0)',
    label_local: 'rgb(0, 0, 0)',
    label_global: 'rgb(132, 0, 0)',
    label_hier: 'rgb(132, 0, 0)',
    component_outline: 'rgb(132, 0, 0)',
    component_body: 'rgb(255, 255, 194)',
    pin: 'rgb(132, 0, 0)',
    pin_name: 'rgb(0, 132, 132)',
    pin_number: 'rgb(132, 0, 0)',
    erc_error: 'rgb(255, 0, 0)',
    erc_warning: 'rgb(255, 165, 0)',
    selection_highlight: 'rgb(0, 100, 255)',
  },
};

export const BUILTIN_COLOR_THEMES: readonly KiCadColorTheme[] = [KICAD_DEFAULT_THEME, KICAD_CLASSIC_THEME];

export function parseColorTheme(raw: string): KiCadColorTheme {
  const v: unknown = JSON.parse(raw);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid KiCad color theme JSON');
  return v as KiCadColorTheme;
}

export function serializeColorTheme(theme: KiCadColorTheme): string {
  return `${JSON.stringify(theme, null, 2)}\n`;
}
