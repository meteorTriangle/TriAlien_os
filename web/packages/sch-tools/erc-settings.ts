import { ProjectDoc, isJsonObject, jsonNum, type JsonValue } from '@webos/eda-core';

/** KiCad 的腳位型別順序（也是 `.kicad_pro` 的 `erc.pin_map` 行列順序）。 */
export const PIN_TYPES = ['input', 'output', 'bidirectional', 'tri_state', 'passive', 'free', 'unspecified', 'power_in', 'power_out', 'open_collector', 'open_emitter', 'no_connect'] as const;
export type PinTypeName = (typeof PIN_TYPES)[number];

/** 0 = 允許、1 = 警告、2 = 錯誤。預設矩陣取自 KiCad 10 新專案的 `.kicad_pro`（語料中所有專案都相同）。 */
export const DEFAULT_PIN_MAP: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2],
  [0, 2, 0, 1, 0, 0, 1, 0, 2, 2, 2, 2],
  [0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 2],
  [0, 1, 0, 0, 0, 0, 1, 1, 2, 1, 1, 2],
  [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
  [1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 2],
  [0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 2],
  [0, 2, 1, 2, 0, 0, 1, 0, 2, 2, 2, 2],
  [0, 2, 0, 1, 0, 0, 1, 0, 2, 0, 0, 2],
  [0, 2, 1, 1, 0, 0, 1, 0, 2, 0, 0, 2],
  [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
];

export const PIN_TYPE_LABEL: Record<string, string> = {
  input: 'Input',
  output: 'Output',
  bidirectional: 'Bidirectional',
  tri_state: 'Tri-state',
  passive: 'Passive',
  free: 'Free',
  unspecified: 'Unspecified',
  power_in: 'Power input',
  power_out: 'Power output',
  open_collector: 'Open collector',
  open_emitter: 'Open emitter',
  no_connect: 'Unconnected',
};

export const PIN_SHAPE_LABEL: Record<string, string> = {
  line: 'Line',
  inverted: 'Inverted',
  clock: 'Clock',
  inverted_clock: 'Inverted clock',
  input_low: 'Input low',
  clock_low: 'Clock low',
  output_low: 'Output low',
  edge_clock_high: 'Falling edge clock',
  non_logic: 'NonLogic',
};

export type RuleSeverity = 'error' | 'warning' | 'ignore';

/** 規則鍵（與 `kicad-cli sch erc --format json` 的 `type`、`.kicad_pro` 的 `rule_severities` 相同）及預設嚴重度。 */
export const DEFAULT_SEVERITIES: Readonly<Record<string, RuleSeverity>> = {
  bus_definition_conflict: 'error',
  bus_entry_needed: 'error',
  bus_label_syntax: 'error',
  bus_to_bus_conflict: 'error',
  bus_to_net_conflict: 'error',
  conflicting_netclasses: 'error',
  different_unit_footprint: 'error',
  different_unit_net: 'error',
  duplicate_reference: 'error',
  duplicate_sheet_names: 'error',
  endpoint_off_grid: 'warning',
  extra_units: 'error',
  field_name_whitespace: 'warning',
  footprint_filter: 'ignore',
  footprint_link_issues: 'warning',
  four_way_junction: 'ignore',
  global_label_dangling: 'warning',
  ground_pin_not_ground: 'warning',
  hier_label_mismatch: 'error',
  isolated_pin_label: 'warning',
  label_dangling: 'error',
  label_multiple_wires: 'warning',
  lib_symbol_issues: 'warning',
  lib_symbol_mismatch: 'warning',
  missing_bidi_pin: 'warning',
  missing_input_pin: 'warning',
  missing_power_pin: 'error',
  missing_unit: 'warning',
  multiple_net_names: 'warning',
  net_not_bus_member: 'warning',
  no_connect_connected: 'warning',
  no_connect_dangling: 'warning',
  pin_not_connected: 'error',
  pin_not_driven: 'error',
  pin_to_pin: 'warning',
  power_pin_not_driven: 'error',
  same_local_global_label: 'warning',
  similar_label_and_power: 'warning',
  similar_labels: 'warning',
  similar_power: 'warning',
  simulation_model_issue: 'ignore',
  single_global_label: 'ignore',
  stacked_pin_name: 'warning',
  unannotated: 'error',
  unconnected_wire_endpoint: 'warning',
  undefined_netclass: 'error',
  unit_value_mismatch: 'error',
  unresolved_variable: 'error',
  wire_dangling: 'error',
};

export interface ErcSettings {
  pinMap: number[][];
  severities: Record<string, RuleSeverity>;
  /** 已排除的違規（`erc_exclusions` 的原文）。 */
  exclusions: string[];
}

export function defaultErcSettings(): ErcSettings {
  return { pinMap: DEFAULT_PIN_MAP.map((r) => [...r]), severities: { ...DEFAULT_SEVERITIES }, exclusions: [] };
}

/** 從 `.kicad_pro` 讀 `erc.pin_map`、`erc.rule_severities`、`erc.erc_exclusions`；缺少的部分用預設值。 */
export function ercSettingsFromProject(project: ProjectDoc | undefined): ErcSettings {
  const s = defaultErcSettings();
  const erc = project?.get('erc');
  if (!isJsonObject(erc)) return s;
  const pm = erc.get('pin_map');
  if (Array.isArray(pm) && pm.length === PIN_TYPES.length) {
    const rows = pm.map((r: JsonValue) => (Array.isArray(r) ? r.map((v) => jsonNum(v) ?? 0) : []));
    if (rows.every((r) => r.length === PIN_TYPES.length)) s.pinMap = rows;
  }
  const rs = erc.get('rule_severities');
  if (isJsonObject(rs)) {
    for (const [k, v] of rs) if (v === 'error' || v === 'warning' || v === 'ignore') s.severities[k] = v;
  }
  const ex = erc.get('erc_exclusions');
  if (Array.isArray(ex)) s.exclusions = ex.filter((x): x is string => typeof x === 'string');
  return s;
}

/** 專案定義的網路類別名稱（`net_settings.classes`，含永遠存在的 Default）。 */
export function netclassNamesFromProject(project: ProjectDoc | undefined): Set<string> {
  const out = new Set<string>(['Default']);
  const classes = project?.get('net_settings', 'classes');
  if (Array.isArray(classes)) for (const cl of classes) if (cl instanceof Map && typeof cl.get('name') === 'string') out.add(cl.get('name') as string);
  return out;
}
