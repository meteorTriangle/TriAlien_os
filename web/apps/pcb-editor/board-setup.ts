// File › Board Setup...（KiCad 10.0.8，rec-pcb16 edit-sev：980×600，左邊頁面樹 220 px、右邊頁面、下面
// 「Import Settings from Another Board...」與 Cancel／OK）。15-F2b 先做 Design Rules › Violation Severity；
// Constraints 頁暫時是原型的四個最小值，其他頁留到 15-G（樹上列出但停用）。
import { KiDialog, RadioCtrl, UnitCtrl, formGrid, kdLabel } from '@webos/kicad-ui';
import { DRC_CHECKS, drcSeverities, type DrcSeverity } from '@webos/pcb-core';
import { h } from '../../src/dom';

/** Violation Severity 頁的分組與項目（rec-pcb16 edit-sev 的順序；KiCad 沒列的檢查不在這頁）。 */
export const SEVERITY_GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ['Electrical', ['shorting_items', 'tracks_crossing', 'clearance', 'creepage', 'via_dangling', 'track_dangling', 'starved_thermal']],
  [
    'Design for Manufacturing',
    [
      'copper_edge_clearance', 'hole_clearance', 'hole_to_hole', 'holes_co_located', 'track_width', 'track_angle', 'track_segment_length',
      'annular_width', 'drill_out_of_range', 'microvia_drill_out_of_range', 'courtyards_overlap', 'missing_courtyard', 'malformed_courtyard',
      'invalid_outline', 'copper_sliver', 'solder_mask_bridge', 'connection_width', 'track_on_post_machined_layer', 'track_not_centered_on_via',
      'tuning_profile_track_geometries',
    ],
  ],
  ['Schematic Parity', ['duplicate_footprints', 'missing_footprint', 'extra_footprint', 'footprint_symbol_field_mismatch', 'unconnected_items']],
  ['Signal Integrity', ['length_out_of_range', 'skew_out_of_range', 'too_many_vias', 'diff_pair_gap_out_of_range', 'diff_pair_uncoupled_length_too_long']],
  ['Readability', ['silk_overlap', 'silk_over_copper', 'silk_edge_clearance', 'text_height', 'text_thickness', 'mirrored_text_on_front_layer', 'nonmirrored_text_on_back_layer']],
  [
    'Miscellaneous',
    [
      'items_not_allowed', 'text_on_edge_cuts', 'zones_intersect', 'isolated_copper', 'footprint', 'padstack', 'pth_inside_courtyard',
      'npth_inside_courtyard', 'item_on_disabled_layer', 'unresolved_variable', 'lib_footprint_issues', 'through_hole_pad_without_hole', 'missing_tuning_profile',
    ],
  ],
];

/** 頁面樹（KiCad 的順序）；`null` 是群組標題。 */
const PAGES: readonly (readonly [string, readonly string[]])[] = [
  ['Board Stackup', ['Board Editor Layers', 'Physical Stackup', 'Board Finish', 'Solder Mask/Paste', 'Zone Hatch Offsets']],
  ['Text & Graphics', ['Defaults', 'Formatting', 'Text Variables']],
  ['Design Rules', ['Constraints', 'Pre-defined Sizes', 'Teardrops', 'Length-tuning Patterns', 'Tuning Profiles', 'Net Classes', 'Component Classes', 'Custom Rules', 'Violation Severity']],
  ['Board Data', ['Embedded Files']],
];

export interface BoardSetupConstraints {
  minClearanceMm: number;
  minTrackWidthMm: number;
  minViaDiaMm: number;
  minViaDrillMm: number;
}

export interface BoardSetupResult {
  severities: Record<string, DrcSeverity>;
  constraints: BoardSetupConstraints;
}

let lastPage = 'Constraints';

/** 開 Board Setup；`page` 指定一開始的頁（Edit violation severities... 開 Violation Severity）。按 OK 回傳新的設定。 */
export async function boardSetupDialog(project: unknown, constraints: BoardSetupConstraints, page?: string): Promise<BoardSetupResult | null> {
  const d = new KiDialog({ title: 'Board Setup', className: 'pcb-board-setup', footer: [h('button', { type: 'button', class: 'kd-btn', disabled: true, title: '尚未支援' }, 'Import Settings from Another Board...')] });
  const sev = drcSeverities(project);
  const titles = new Map(DRC_CHECKS.map(([k, t]) => [k, t] as const));
  const radios = new Map<string, RadioCtrl<DrcSeverity>>();

  // Violation Severity
  const sevPage = h('div', { class: 'bs-page bs-severity' });
  for (const [group, keys] of SEVERITY_GROUPS) {
    sevPage.append(h('div', { class: 'bs-group' }, group));
    for (const k of keys) {
      const r = new RadioCtrl<DrcSeverity>(d, [{ value: 'error', label: 'Error' }, { value: 'warning', label: 'Warning' }, { value: 'ignore', label: 'Ignore' }], sev.of(k));
      radios.set(k, r);
      sevPage.append(h('div', { class: 'bs-sev-row' }, h('span', { class: 'bs-sev-label' }, `${titles.get(k) ?? k}:`), r.el));
    }
  }
  // Constraints（原型：四個最小值）
  const clr = new UnitCtrl(d, constraints.minClearanceMm);
  const trk = new UnitCtrl(d, constraints.minTrackWidthMm);
  const via = new UnitCtrl(d, constraints.minViaDiaMm);
  const drl = new UnitCtrl(d, constraints.minViaDrillMm);
  const conPage = h(
    'div',
    { class: 'bs-page' },
    formGrid('auto 1fr', kdLabel('Min Clearance:'), clr.el, kdLabel('Min Track Width:'), trk.el, kdLabel('Min Via Diameter:'), via.el, kdLabel('Min Via Drill:'), drl.el),
  );
  const pages = new Map<string, HTMLElement>([
    ['Violation Severity', sevPage],
    ['Constraints', conPage],
  ]);

  const host = h('div', { class: 'bs-host' });
  const tree = h('div', { class: 'bs-tree', role: 'tree' });
  const rows = new Map<string, HTMLElement>();
  const show = (name: string): void => {
    const p = pages.get(name);
    if (!p) return;
    lastPage = name;
    host.replaceChildren(p);
    host.scrollTop = 0;
    for (const [n, r] of rows) r.classList.toggle('selected', n === name);
  };
  for (const [group, items] of PAGES) {
    tree.append(h('div', { class: 'bs-tree-group' }, h('span', { class: 'bs-chev' }), group));
    for (const it of items) {
      const ok = pages.has(it);
      const r = h('div', { class: `bs-tree-item${ok ? '' : ' disabled'}`, role: 'treeitem', title: ok ? undefined : '尚未支援（15-G）' }, it);
      if (ok) r.addEventListener('click', () => show(it));
      rows.set(it, r);
      tree.append(r);
    }
  }
  d.body.append(h('div', { class: 'bs-layout' }, tree, host));
  show(page && pages.has(page) ? page : pages.has(lastPage) ? lastPage : 'Constraints');
  if (!(await d.show())) return null;
  const severities: Record<string, DrcSeverity> = {};
  for (const [k, r] of radios) if (r.value) severities[k] = r.value;
  return {
    severities,
    constraints: {
      minClearanceMm: clr.value ?? constraints.minClearanceMm,
      minTrackWidthMm: trk.value ?? constraints.minTrackWidthMm,
      minViaDiaMm: via.value ?? constraints.minViaDiaMm,
      minViaDrillMm: drl.value ?? constraints.minViaDrillMm,
    },
  };
}
