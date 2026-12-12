// DRC 的檢查項目與嚴重度（15-F）。項目的鍵、標題與順序是 kicad-cli 10.0.8 在全部設成 ignore 時列出的 ignored_checks；
// 預設嚴重度是 pcbnew 新建專案存出的 rule_severities（scripts 見 DECISIONS D15-16）。
export type DrcSeverity = 'error' | 'warning' | 'ignore';

/** [鍵, 標題, 預設嚴重度]，依 KiCad 的順序。 */
export const DRC_CHECKS: readonly (readonly [string, string, DrcSeverity])[] = [
  ['shorting_items', 'Items shorting two nets', 'error'],
  ['tracks_crossing', 'Tracks crossing', 'error'],
  ['clearance', 'Clearance violation', 'error'],
  ['creepage', 'Creepage violation', 'error'],
  ['via_dangling', 'Via is not connected or connected on only one layer', 'warning'],
  ['track_dangling', 'Track has unconnected end', 'warning'],
  ['starved_thermal', 'Thermal relief connection to zone incomplete', 'error'],
  ['copper_edge_clearance', 'Board edge clearance violation', 'error'],
  ['hole_clearance', 'Hole clearance violation', 'error'],
  ['hole_to_hole', 'Drilled hole too close to other hole', 'warning'],
  ['holes_co_located', 'Drilled holes co-located', 'warning'],
  ['track_width', 'Track width', 'error'],
  ['track_angle', 'Track angle', 'error'],
  ['track_segment_length', 'Track segment length', 'error'],
  ['annular_width', 'Annular width', 'error'],
  ['drill_out_of_range', 'Hole size out of range', 'error'],
  ['microvia_drill_out_of_range', 'Micro via hole size out of range', 'error'],
  ['courtyards_overlap', 'Courtyards overlap', 'error'],
  ['missing_courtyard', 'Footprint has no courtyard defined', 'ignore'],
  ['malformed_courtyard', 'Footprint has malformed courtyard', 'error'],
  ['invalid_outline', 'Board has malformed outline', 'error'],
  ['copper_sliver', 'Copper sliver', 'warning'],
  ['solder_mask_bridge', 'Solder mask aperture bridges items with different nets', 'error'],
  ['connection_width', 'Copper connection too narrow', 'warning'],
  ['track_on_post_machined_layer', 'Track connected to post-machined or backdrilled layer', 'error'],
  ['track_not_centered_on_via', 'Track endpoint not centered on via', 'ignore'],
  ['tuning_profile_track_geometries', 'Tuning profile track geometries', 'ignore'],
  ['duplicate_footprints', 'Duplicate footprints', 'warning'],
  ['missing_footprint', 'Missing footprint', 'warning'],
  ['extra_footprint', 'Extra footprint', 'warning'],
  ['footprint_symbol_mismatch', "Footprint attributes don't match symbol", 'warning'],
  ['footprint_symbol_field_mismatch', 'Footprint field does not match symbol field', 'warning'],
  ['footprint_filters_mismatch', "Footprint doesn't match symbol's footprint filters", 'ignore'],
  ['net_conflict', "Pad net doesn't match schematic", 'warning'],
  ['unconnected_items', 'Missing connection between items', 'error'],
  ['length_out_of_range', 'Track length out of range', 'error'],
  ['skew_out_of_range', 'Skew between tracks out of range', 'error'],
  ['too_many_vias', 'Too many or too few vias on a connection', 'error'],
  ['diff_pair_gap_out_of_range', 'Differential pair gap out of range', 'error'],
  ['diff_pair_uncoupled_length_too_long', 'Differential uncoupled length too long', 'error'],
  ['silk_overlap', 'Silkscreen clearance', 'warning'],
  ['silk_over_copper', 'Silkscreen clipped by solder mask', 'warning'],
  ['silk_edge_clearance', 'Silkscreen clipped by board edge', 'warning'],
  ['text_height', 'Text height out of range', 'warning'],
  ['text_thickness', 'Text thickness out of range', 'warning'],
  ['mirrored_text_on_front_layer', 'Mirrored text on front layer', 'warning'],
  ['nonmirrored_text_on_back_layer', 'Non-Mirrored text on back layer', 'warning'],
  ['items_not_allowed', 'Items not allowed', 'error'],
  ['text_on_edge_cuts', 'Text or graphic on Edge.Cuts layer', 'error'],
  ['zones_intersect', 'Copper zones intersect', 'error'],
  ['isolated_copper', 'Isolated copper fill', 'warning'],
  ['footprint', 'Footprint is not valid', 'error'],
  ['padstack', 'Padstack is questionable', 'warning'],
  ['pth_inside_courtyard', 'PTH inside courtyard', 'error'],
  ['npth_inside_courtyard', 'NPTH inside courtyard', 'error'],
  ['item_on_disabled_layer', 'Item on a disabled copper layer', 'error'],
  ['unresolved_variable', 'Unresolved text variable', 'error'],
  ['footprint_type_mismatch', "Footprint component type doesn't match footprint pads", 'ignore'],
  ['lib_footprint_issues', 'Footprint not found in libraries', 'warning'],
  ['lib_footprint_mismatch', "Footprint doesn't match copy in library", 'warning'],
  ['through_hole_pad_without_hole', 'Through hole pad has no hole', 'error'],
  ['missing_tuning_profile', 'Missing tuning profile', 'warning'],
];

const TITLES = new Map(DRC_CHECKS.map(([k, t]) => [k, t] as const));
const DEFAULTS = new Map(DRC_CHECKS.map(([k, , s]) => [k, s] as const));

/** 已經實作、逐筆對過 kicad-cli 的檢查（drc.test.ts 只比這些；其他類型 KiCad 有報、我們還不報）。 */
export const DRC_IMPLEMENTED: ReadonlySet<string> = new Set([
  'shorting_items', 'tracks_crossing', 'clearance', 'zones_intersect', 'unconnected_items', 'track_dangling', 'via_dangling',
  'annular_width', 'drill_out_of_range', 'microvia_drill_out_of_range', 'holes_co_located', 'padstack', 'padstack_invalid',
  'text_height', 'text_thickness', 'nonmirrored_text_on_back_layer', 'mirrored_text_on_front_layer', 'footprint_type_mismatch',
  'copper_edge_clearance', 'silk_edge_clearance', 'courtyards_overlap', 'pth_inside_courtyard', 'npth_inside_courtyard',
  'length_out_of_range', 'skew_out_of_range',
]);

/** 違規類型的標題（`padstack_invalid` 不在設定清單裡，標題由輸出得到）。 */
export function drcTitle(type: string): string {
  if (type === 'padstack_invalid') return 'Padstack is not valid';
  return TITLES.get(type) ?? type;
}

/** 違規類型讀哪一個設定鍵（`padstack_invalid` 沒有自己的鍵，推定跟 footprint 相同；demo 板上兩者都是 error）。 */
const severityKey = (type: string): string => (type === 'padstack_invalid' ? 'footprint' : type);

export interface DrcSeverities {
  of(type: string): DrcSeverity;
  /** 設成 ignore 的檢查（依 KiCad 的順序），即 JSON 的 ignored_checks。 */
  ignored(): { key: string; description: string }[];
}

/** 由 `.kicad_pro` 的 board.design_settings.rule_severities 讀嚴重度（沒有的鍵用預設）。 */
export function drcSeverities(project?: unknown): DrcSeverities {
  const rs = ((project as { board?: { design_settings?: { rule_severities?: Record<string, unknown> } } } | undefined)?.board?.design_settings?.rule_severities ?? {}) as Record<string, unknown>;
  const of = (type: string): DrcSeverity => {
    const k = severityKey(type);
    const v = rs[k];
    if (v === 'error' || v === 'warning' || v === 'ignore') return v;
    return DEFAULTS.get(k) ?? 'error';
  };
  return {
    of,
    ignored: () => DRC_CHECKS.filter(([k]) => of(k) === 'ignore').map(([key, description]) => ({ key, description })),
  };
}
