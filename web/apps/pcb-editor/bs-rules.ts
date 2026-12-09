// Board Setup › Design Rules 的各頁（15-G）：Constraints、Pre-defined Sizes、Teardrops、Length-tuning Patterns、
// Tuning Profiles、Component Classes、Custom Rules（Net Classes 在 bs-netclass.ts、Violation Severity 在 board-setup.ts）。
// 版面與 .kicad_pro 的鍵照 KiCad 10.0.8 的錄製（rec-pcb20：每頁改值、按 OK、存檔後比對；rec-pcb21 predefonly）。
// 圖示與示意圖是自己畫的（不照 KiCad 的圖）。
import { CheckCtrl, ChoiceCtrl, SpinCtrl, TableGrid, UnitCtrl, formGrid, hbox, kdLabel, linkButton, vbox } from '@webos/kicad-ui';
import { druCheck } from '@webos/pcb-core';
import { h } from '../../src/dom';
import { boolAt, bsSection, lenText, numAt, objAt, parseLen, row3, type BsCtx, type BsPage } from './bs-common';

const DS = 'board.design_settings';

// ── 圖示（24×24，自己畫的線條圖） ───────────────────────────────────
const SVGNS = 'http://www.w3.org/2000/svg';
function svgOf(w: number, hgt: number, markup: string, cls = ''): SVGSVGElement {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
  s.setAttribute('width', String(w));
  s.setAttribute('height', String(hgt));
  s.setAttribute('aria-hidden', 'true');
  if (cls) s.setAttribute('class', cls);
  s.innerHTML = markup;
  return s;
}
const ic = (markup: string): SVGSVGElement => svgOf(24, 24, markup, 'bs-icon');
const TRACK = '#c8a02a';
const HOLE = '#555';
const ICONS = {
  clearance: `<path d="M3 8h18M3 16h18" stroke="${TRACK}" stroke-width="3"/><path d="M12 9.5v5M10 11.5l2-2 2 2M10 12.5l2 2 2-2" stroke="#2a6fc9" stroke-width="1.2" fill="none"/>`,
  track: `<path d="M3 12h18" stroke="${TRACK}" stroke-width="5"/><path d="M12 4v4M12 16v4" stroke="#2a6fc9" stroke-width="1.2"/>`,
  connection: `<rect x="3" y="4" width="7" height="16" fill="${TRACK}"/><rect x="14" y="4" width="7" height="16" fill="${TRACK}"/><path d="M10 12h4" stroke="${TRACK}" stroke-width="2"/>`,
  annular: `<circle cx="12" cy="12" r="8" fill="${TRACK}"/><circle cx="12" cy="12" r="4" fill="#fff" stroke="${HOLE}"/><path d="M16 12h4" stroke="#2a6fc9" stroke-width="1.2"/>`,
  via: `<circle cx="12" cy="12" r="8" fill="${TRACK}"/><circle cx="12" cy="12" r="3" fill="#fff"/><path d="M4 21h16" stroke="#2a6fc9" stroke-width="1.2"/>`,
  holeClear: `<circle cx="7" cy="12" r="4" fill="#fff" stroke="${HOLE}" stroke-width="1.5"/><path d="M15 4v16" stroke="${TRACK}" stroke-width="3"/><path d="M11 12h3" stroke="#2a6fc9" stroke-width="1.2"/>`,
  edge: `<path d="M20 3v18" stroke="#d8c03a" stroke-width="2"/><path d="M3 12h11" stroke="${TRACK}" stroke-width="3"/><path d="M15 9v6" stroke="#2a6fc9" stroke-width="1.2"/>`,
  drill: `<circle cx="12" cy="12" r="6" fill="#fff" stroke="${HOLE}" stroke-width="2"/><path d="M5 19L19 5" stroke="#2a6fc9" stroke-width="1.2"/>`,
  h2h: `<circle cx="6" cy="12" r="3.5" fill="#fff" stroke="${HOLE}" stroke-width="1.5"/><circle cx="18" cy="12" r="3.5" fill="#fff" stroke="${HOLE}" stroke-width="1.5"/><path d="M9.5 12h5" stroke="#2a6fc9" stroke-width="1.2"/>`,
  uvia: `<circle cx="12" cy="12" r="6" fill="${TRACK}"/><circle cx="12" cy="12" r="2" fill="#fff"/>`,
  silk: `<path d="M4 18L12 5l8 13" stroke="#444" stroke-width="2" fill="none"/><path d="M7.5 13h9" stroke="#444" stroke-width="2"/>`,
  fillet: `<path d="M4 20V4M4 20h16" stroke="#333" stroke-width="1.5"/><path d="M4 9q0 11 11 11" stroke="#2a6fc9" stroke-width="2" fill="none"/>`,
  spokes: `<circle cx="12" cy="12" r="4" fill="${TRACK}"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6" stroke="${TRACK}" stroke-width="2"/>`,
};

// ── Constraints ───────────────────────────────────────────────────

/** Constraints 頁的欄位（標籤、rules 的鍵、KiCad 的預設、圖示）。 */
const CONSTRAINT_GROUPS: readonly (readonly [string, readonly (readonly [string, string, number, keyof typeof ICONS | null])[]])[] = [
  [
    'Copper',
    [
      ['Minimum clearance:', 'min_clearance', 0, 'clearance'],
      ['Minimum track width:', 'min_track_width', 0.2, 'track'],
      ['Minimum connection width:', 'min_connection', 0, 'connection'],
      ['Minimum annular width:', 'min_via_annular_width', 0.1, 'annular'],
      ['Minimum via diameter:', 'min_via_diameter', 0.5, 'via'],
      ['Copper to hole clearance:', 'min_hole_clearance', 0, 'holeClear'],
      ['Copper to edge clearance:', 'min_copper_edge_clearance', 0, 'edge'],
    ],
  ],
  ['Holes', [['Minimum drill size:', 'min_through_hole_diameter', 0.3, 'drill'], ['Hole to hole clearance:', 'min_hole_to_hole', 0.25, 'h2h']]],
  ['uVias', [['Minimum uVia diameter:', 'min_microvia_diameter', 0.2, 'uvia'], ['Minimum uVia hole:', 'min_microvia_drill', 0.1, 'drill']]],
  ['Silk', [['Minimum item clearance:', 'min_silk_clearance', 0, 'silk'], ['Minimum text height:', 'min_text_height', 0.8, 'silk'], ['Minimum text thickness:', 'min_text_thickness', 0.08, 'silk']]],
];

export function constraintsPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const rules = objAt(ctx.get(`${DS}.rules`));
  const fields: [string, UnitCtrl][] = [];
  const left = h('div', { class: 'bs-col' });
  for (const [group, items] of CONSTRAINT_GROUPS) {
    const cells: HTMLElement[] = [];
    for (const [lab, key, def, icon] of items) {
      const u = new UnitCtrl(d, numAt(rules, key, def));
      fields.push([key, u]);
      cells.push(h('span', { class: 'bs-icon-cell' }, ...(icon ? [ic(ICONS[icon])] : [])), kdLabel(lab), u.el, u.unitEl);
    }
    left.append(bsSection(group, formGrid('auto auto 1fr auto', ...cells)));
  }
  const maxErr = new UnitCtrl(d, numAt(rules, 'max_error', 0.005));
  const fillets = new CheckCtrl(d, 'Allow fillets/chamfers outside zone outline', boolAt(ctx.get(DS), 'zones_allow_external_fillets', false));
  const spokes = new SpinCtrl(d, numAt(rules, 'min_resolved_spokes', 2), 0, 99);
  const height = new CheckCtrl(d, 'Include stackup height in track length calculations', boolAt(rules, 'use_height_for_length_calcs', true));
  const right = h(
    'div',
    { class: 'bs-col' },
    bsSection('Arc/Circle Approximations', formGrid('auto 1fr auto', kdLabel('Maximum allowed deviation:'), maxErr.el, maxErr.unitEl), h('div', { class: 'bs-note' }, 'Note: zone filling can be slow when < 0.005 mm.')),
    bsSection(
      'Zone Fill Strategy',
      formGrid('auto 1fr', h('span', { class: 'bs-icon-cell' }, ic(ICONS.fillet)), fillets.el, h('span', { class: 'bs-icon-cell' }, ic(ICONS.spokes)), hbox(kdLabel('Minimum thermal relief spoke count:'), spokes.el)),
    ),
    bsSection('Length Tuning', height.el),
  );
  return {
    el: h('div', { class: 'bs-page bs-constraints' }, left, right),
    size: [1094, 604],
    apply() {
      const out: Record<string, unknown> = { ...rules };
      for (const [k, u] of [...fields, ['max_error', maxErr] as [string, UnitCtrl]]) if (u.changed && u.value !== null) out[k] = round6(u.value);
      if (spokes.value !== numAt(rules, 'min_resolved_spokes', 2)) out.min_resolved_spokes = spokes.value;
      if (height.value !== null && height.value !== boolAt(rules, 'use_height_for_length_calcs', true)) out.use_height_for_length_calcs = height.value;
      ctx.set(`${DS}.rules`, out);
      if (fillets.value !== null) ctx.set(`${DS}.zones_allow_external_fillets`, fillets.value);
    },
  };
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

// ── Pre-defined Sizes ─────────────────────────────────────────────

/**
 * 三個表（Tracks／Vias／Differential Pairs）。KiCad 存的清單第一個是「用網路類別的值」的佔位（0），表上不顯示；
 * 打開這頁按 OK 就會寫出佔位（rec-pcb21 predefonly：[] → [0.0]、[{diameter 0, drill 0}]、[{gap 0, via_gap 0, width 0}]）。
 */
export function predefinedPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const units = d.units();
  const ds = objAt(ctx.get(DS));
  const arr = (k: string): unknown[] => (Array.isArray(ds[k]) ? (ds[k] as unknown[]) : []);
  const tw = arr('track_widths').filter((v, i) => !(i === 0 && v === 0)) as number[];
  const vias = arr('via_dimensions').filter((v, i) => !(i === 0 && numAt(v, 'diameter', 0) === 0)) as Record<string, number>[];
  const dps = arr('diff_pair_dimensions').filter((v, i) => !(i === 0 && numAt(v, 'width', 0) === 0)) as Record<string, number>[];
  const L = (v: unknown): string => (typeof v === 'number' && v > 0 ? lenText(v, units) : '');
  const grid = (cols: string[], rows: string[][], cls: string) =>
    new TableGrid(d, cols.map((t) => ({ title: t, width: '1fr' })), rows, { buttons: ['add', 'sort', 'delete'], cls: `bs-sizes ${cls}` });
  const tGrid = grid(['Width'], tw.map((v) => [L(v)]), 'bs-sizes-1');
  const vGrid = grid(['Diameter', 'Hole'], vias.map((v) => [L(v.diameter), L(v.drill)]), 'bs-sizes-2');
  const pGrid = grid(['Width', 'Gap', 'Via Gap'], dps.map((v) => [L(v.width), L(v.gap), L(v.via_gap)]), 'bs-sizes-3');
  const num = (t: string | undefined): number => round6(parseLen(t ?? '', units) ?? 0);
  return {
    el: h(
      'div',
      { class: 'bs-page bs-predefined' },
      vbox(kdLabel('Tracks'), tGrid.el),
      vbox(kdLabel('Vias'), vGrid.el),
      vbox(kdLabel('Differential Pairs'), pGrid.el),
    ),
    size: [1049, 604],
    apply() {
      const t = tGrid.rows.map((r) => num(r[0])).filter((v) => v > 0);
      const v = vGrid.rows.map((r) => ({ diameter: num(r[0]), drill: num(r[1]) })).filter((x) => x.diameter > 0);
      const p = pGrid.rows.map((r) => ({ gap: num(r[1]), via_gap: num(r[2]), width: num(r[0]) })).filter((x) => x.width > 0);
      ctx.set(`${DS}.track_widths`, [0, ...t]);
      ctx.set(`${DS}.via_dimensions`, [{ diameter: 0, drill: 0 }, ...v]);
      ctx.set(`${DS}.diff_pair_dimensions`, [{ gap: 0, via_gap: 0, width: 0 }, ...p]);
    },
  };
}

// ── Teardrops ─────────────────────────────────────────────────────

const TD_SHAPES = ['td_round_shape', 'td_rect_shape', 'td_track_end'] as const;
const TD_DEFAULT = {
  td_allow_use_two_tracks: true,
  td_curve_segcount: 0,
  td_enabled: false,
  td_height_ratio: 1.0,
  td_length_ratio: 0.5,
  td_maxheight: 2.0,
  td_maxlen: 1.0,
  td_on_pad_in_zone: false,
  td_width_to_size_filter_ratio: 0.9,
};

/** 示意圖（自己畫的）：焊盤／走線＋淚滴的外形與 L、W 標註。`withD`：圓形焊盤左邊標出 d（Set Teardrops 的「%( d )」指的是它）。 */
export function teardropDiagram(kind: 0 | 1 | 2, withD = false): SVGSVGElement {
  const pad = '#e8952e';
  const cu = '#2f7d32';
  const td = '#7fb58a';
  const dim = '#3d7bd1';
  const body =
    kind === 0
      ? `<circle cx="62" cy="60" r="34" fill="${pad}" stroke="#a25d12"/><circle cx="62" cy="60" r="11" fill="#fff" stroke="#a25d12"/>`
      : kind === 1
        ? `<rect x="22" y="28" width="78" height="64" rx="3" fill="${pad}" stroke="#a25d12"/>`
        : `<path d="M30 40h70v40H30z" fill="${cu}"/>`;
  const x0 = kind === 2 ? 100 : kind === 0 ? 90 : 100;
  // 寬度的標示放在導線末端的右邊，不壓在銅上
  return svgOf(
    240,
    130,
    `${body}<path d="M${x0} 36 L${x0 + 58} 52 V68 L${x0} 84 Z" fill="${td}" stroke="${cu}" stroke-width="1"/>` +
      `<path d="M${x0 + 40} 52h60v16h-60z" fill="${cu}"/>` +
      `<g stroke="${dim}" stroke-width="1" fill="none" stroke-dasharray="3 2"><path d="M${x0} 88v26M${x0 + 58} 72v42M${x0 + 4} 36h106M${x0 + 4} 84h106"/></g>` +
      `<g stroke="${dim}" stroke-width="1.2" fill="none"><path d="M${x0} 108h58M${x0 + 106} 38v44"/></g>` +
      `<text x="${x0 + 25}" y="126" fill="${dim}" font-size="14" font-family="sans-serif">L</text><text x="${x0 + 112}" y="65" fill="${dim}" font-size="14" font-family="sans-serif">W</text>` +
      (withD && kind === 0
        ? `<g stroke="${dim}" fill="none"><path d="M8 26h50M8 94h50" stroke-dasharray="3 2"/><path d="M14 26v68" stroke-width="1.2"/></g>` +
          `<text x="0" y="64" fill="${dim}" font-size="14" font-style="italic" font-family="serif">d</text>`
        : ''),
    'bs-diagram',
  );
}

export function teardropsPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const params = Array.isArray(ctx.get(`${DS}.teardrop_parameters`)) ? (ctx.get(`${DS}.teardrop_parameters`) as Record<string, unknown>[]) : [];
  const of = (name: string): Record<string, unknown> => ({ ...TD_DEFAULT, ...(params.find((p) => p.td_target_name === name) ?? {}) });
  const titles = ['Default Properties for Round Shapes', 'Default Properties for Rectangular Shapes', 'Properties for Track-to-Track Teardrops'];
  const ref = ['%( d )', '%( w )', '%( w )'];
  const sections: { name: string; read(): Record<string, unknown> }[] = [];
  const el = h('div', { class: 'bs-page bs-teardrops' });
  TD_SHAPES.forEach((name, i) => {
    const p = of(name);
    const bestL = new SpinCtrl(d, Math.round(numAt(p, 'td_length_ratio', 0.5) * 100), 0, 300);
    const maxL = new UnitCtrl(d, numAt(p, 'td_maxlen', 1));
    const bestW = new SpinCtrl(d, Math.round(numAt(p, 'td_height_ratio', 1) * 100), 0, 100);
    const maxW = new UnitCtrl(d, numAt(p, 'td_maxheight', 2));
    const curved = new CheckCtrl(d, 'Curved edges', numAt(p, 'td_curve_segcount', 0) > 0);
    const two = new CheckCtrl(d, i === 0 ? 'Allow teardrop to span two track segments' : 'Allow teardrop to span track segments', boolAt(p, 'td_allow_use_two_tracks', true));
    // Prefer zone connection＝不在覆銅內的焊盤才加淚滴（td_on_pad_in_zone 的反面；推定）
    const zone = i < 2 ? new CheckCtrl(d, 'Prefer zone connection', !boolAt(p, 'td_on_pad_in_zone', false)) : null;
    const limit = new SpinCtrl(d, Math.round(numAt(p, 'td_width_to_size_filter_ratio', 0.9) * 100), 0, 100);
    // 右欄與左欄同列對齊：第 1、2 列是兩個勾選，Track width limit 跟 Best width 同一列（rec-pcb20 teardrops）
    const span = (e: HTMLElement | null): HTMLElement => h('div', { class: 'bs-span3' }, ...(e ? [e] : []));
    const gap = (): HTMLElement => h('span', {});
    const fields = formGrid(
      'auto auto auto 24px auto auto auto',
      ...row3('Best length (L):', bestL.el, ref[i]!), gap(), span(two.el),
      ...row3('Maximum length (L):', maxL.el, maxL.unitEl), gap(), span(zone?.el ?? null),
      ...row3('Best width (W):', bestW.el, ref[i]!), gap(), kdLabel('Track width limit:'), limit.el, kdLabel(ref[i]!),
      ...row3('Maximum width (W):', maxW.el, maxW.unitEl), gap(), span(null),
    );
    el.append(bsSection(titles[i]!, h('div', { class: 'bs-td-row' }, teardropDiagram(i as 0 | 1 | 2), vbox(fields, curved.el))));
    sections.push({
      name,
      read: () => ({
        ...p,
        td_curve_segcount: curved.value ? Math.max(1, numAt(p, 'td_curve_segcount', 0)) : 0,
        td_height_ratio: bestW.value / 100,
        td_length_ratio: bestL.value / 100,
        td_maxheight: round6(maxW.value ?? numAt(p, 'td_maxheight', 2)),
        td_maxlen: round6(maxL.value ?? numAt(p, 'td_maxlen', 1)),
        td_allow_use_two_tracks: two.value ?? true,
        td_on_pad_in_zone: zone ? !(zone.value ?? true) : p.td_on_pad_in_zone,
        td_target_name: name,
        td_width_to_size_filter_ratio: limit.value / 100,
      }),
    });
  });
  return {
    el,
    size: [1211, 768],
    apply() {
      const out = TD_SHAPES.map((n) => {
        const orig = params.find((p) => p.td_target_name === n);
        const nv = sections.find((s) => s.name === n)!.read();
        // 沒改的保持原樣（避免 KiCad 沒寫過的鍵被補上）
        return orig && JSON.stringify({ ...TD_DEFAULT, ...orig }) === JSON.stringify(nv) ? orig : nv;
      });
      ctx.set(`${DS}.teardrop_parameters`, out);
    },
  };
}

// ── Length-tuning Patterns ────────────────────────────────────────

const TUNE_KEYS = [
  ['single_track_defaults', 'Default Properties for Single Track Tuning', 0.6],
  ['diff_pair_defaults', 'Default Properties for Differential Pairs', 1],
  ['diff_pair_skew_defaults', 'Default Properties for Differential Pair Skews', 0.6],
] as const;

function meanderDiagram(kind: 0 | 1 | 2): SVGSVGElement {
  const c = '#c4283c';
  const dim = '#3d7bd1';
  const line = (dy: number) =>
    kind === 2
      ? `<path d="M30 ${98 + dy}h80v-30q0-8 8-8h40q8 0 8 8v30h80" stroke="${c}" stroke-width="5" fill="none"/>`
      : `<path d="M40 ${70 + dy}h40v40q0 14 14 14h0q14 0 14-14v-80q0-14 14-14h0q14 0 14 14v40h60" stroke="${c}" stroke-width="5" fill="none"/>`;
  const lines = kind === 1 ? line(-7) + line(7) : line(0);
  return svgOf(
    260,
    150,
    lines +
      `<g stroke="${dim}" stroke-width="1" stroke-dasharray="4 3" fill="none"><path d="M20 ${kind === 2 ? 60 : 16}h120M20 ${kind === 2 ? 98 : 70}h80"/></g>` +
      `<text x="24" y="${kind === 2 ? 86 : 50}" fill="${dim}" font-size="16" font-family="sans-serif">A</text><text x="${kind === 2 ? 132 : 100}" y="${kind === 2 ? 50 : 96}" fill="${dim}" font-size="16" font-family="sans-serif">s</text>`,
    'bs-diagram',
  );
}

export function tuningPatternsPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const base = objAt(ctx.get(`${DS}.tuning_pattern_settings`));
  const el = h('div', { class: 'bs-page bs-tuning' });
  const reads: [string, () => Record<string, unknown>][] = [];
  TUNE_KEYS.forEach(([key, title, spacing], i) => {
    const o = objAt(base[key]);
    const minA = new UnitCtrl(d, numAt(o, 'min_amplitude', 0.2));
    const maxA = new UnitCtrl(d, numAt(o, 'max_amplitude', 1));
    const sp = new UnitCtrl(d, numAt(o, 'spacing', spacing));
    const style = new ChoiceCtrl<'0' | '1'>(d, [{ value: '0', label: 'Chamfer' }, { value: '1', label: 'Fillet' }], numAt(o, 'corner_style', 1) === 0 ? '0' : '1');
    const radius = new UnitCtrl(d, numAt(o, 'corner_radius_percentage', 80), { kind: 'number', unitText: '%' });
    const single = new CheckCtrl(d, 'Single-sided', boolAt(o, 'single_sided', false));
    const grid = formGrid(
      'auto auto auto auto auto auto',
      ...row3('Minimum amplitude (A):', minA.el, minA.unitEl), ...row3('Maximum amplitude (A):', maxA.el, maxA.unitEl),
      ...row3('Spacing (s):', sp.el, sp.unitEl), kdLabel(''), kdLabel(''), kdLabel(''),
      ...row3('Corner style:', style.el), ...row3('Radius (r):', radius.el, radius.unitEl),
      kdLabel(''), single.el,
    );
    el.append(bsSection(title, h('div', { class: 'bs-td-row' }, meanderDiagram(i as 0 | 1 | 2), grid)));
    reads.push([
      key,
      () => ({
        ...o,
        corner_radius_percentage: Math.round(radius.value ?? numAt(o, 'corner_radius_percentage', 80)),
        corner_style: Number(style.value ?? '1'),
        max_amplitude: round6(maxA.value ?? numAt(o, 'max_amplitude', 1)),
        min_amplitude: round6(minA.value ?? numAt(o, 'min_amplitude', 0.2)),
        single_sided: single.value ?? false,
        spacing: round6(sp.value ?? numAt(o, 'spacing', spacing)),
      }),
    ]);
  });
  return {
    el,
    size: [1182, 694],
    apply() {
      const out: Record<string, unknown> = { ...base };
      for (const [k, r] of reads) out[k] = r();
      ctx.set(`${DS}.tuning_pattern_settings`, out);
    },
  };
}

// ── Tuning Profiles／Component Classes（只顯示） ──────────────────

export function tuningProfilesPage(ctx: BsCtx): BsPage {
  const list = (objAt(ctx.get('tuning_profiles')).tuning_profiles_impedance_geometric ?? []) as Record<string, unknown>[];
  const box = h('div', { class: 'bs-profiles' }, ...list.map((p) => h('div', { class: 'bs-profile' }, String(p.name ?? p.profile_name ?? '(unnamed)'))));
  const add = h('button', { type: 'button', class: 'kd-ibtn', disabled: true, title: '尚未支援：調校設定檔的編輯' }, '+');
  const del = h('button', { type: 'button', class: 'kd-ibtn', disabled: true, title: '尚未支援：調校設定檔的編輯' }, '🗑');
  return { el: h('div', { class: 'bs-page bs-fill' }, box, h('div', { class: 'kd-fbar' }, add, del)) };
}

export function componentClassesPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const cc = objAt(ctx.get('component_class_settings'));
  const sheet = new CheckCtrl(d, 'Assign component class per sheet', boolAt(objAt(cc.sheet_component_classes), 'enabled', false));
  const n = Array.isArray(cc.assignments) ? cc.assignments.length : 0;
  const add = h('button', { type: 'button', class: 'kd-btn', disabled: true, title: '尚未支援：自訂元件類別指派' }, 'Add Custom Assignment');
  return {
    el: h(
      'div',
      { class: 'bs-page' },
      sheet.el,
      h('div', { class: 'bs-sep' }),
      h('div', { class: 'bs-cc-head' }, kdLabel('Custom Assignments:'), add),
      ...(n ? [h('div', { class: 'bs-note' }, `${n} custom assignment(s)（尚未支援編輯）`)] : []),
    ),
    apply() {
      if (sheet.value !== null) ctx.set('component_class_settings.sheet_component_classes.enabled', sheet.value);
    },
  };
}

// ── Custom Rules ──────────────────────────────────────────────────

/** 沒有 .kicad_dru 時編輯器的內容（rec-pcb20 custom-before：第一行 (version 1)）。 */
export const EMPTY_DRU = '(version 1)\n';

const SYNTAX_HELP = `(version 1)

(rule "名稱"
   [(layer "層")]
   [(condition "條件運算式")]
   (constraint 約束 [(min 值)] [(opt 值)] [(max 值)])
   [(severity error|warning|ignore)])

約束：clearance、hole_clearance、edge_clearance、track_width、via_diameter、hole_size、annular_width、
diff_pair_gap、diff_pair_uncoupled、length、skew、silk_clearance、text_height、text_thickness、
courtyard_clearance、physical_clearance、disallow …
長度要帶單位（mm、mil、in）。例：
(rule "HV" (condition "A.NetClass == 'HV'") (constraint clearance (min 1.5mm)))`;

export function customRulesPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const orig = ctx.dru ?? EMPTY_DRU;
  const text = h('textarea', { class: 'bs-dru-text', spellcheck: 'false', wrap: 'off', 'aria-label': 'DRC Rules' });
  text.value = orig;
  const gutter = h('div', { class: 'bs-dru-gutter', 'aria-hidden': 'true' });
  const paint = (): void => {
    const n = text.value.split('\n').length;
    if (gutter.childElementCount !== n) gutter.replaceChildren(...Array.from({ length: n }, (_, i) => h('div', {}, String(i + 1))));
    gutter.scrollTop = text.scrollTop;
  };
  let last = orig;
  text.addEventListener('input', () => {
    d.undo.change(last, text.value, (v) => {
      text.value = v;
      last = v;
      paint();
    });
    last = text.value;
    paint();
  });
  text.addEventListener('scroll', () => (gutter.scrollTop = text.scrollTop));
  // Tab 縮排（KiCad 的編輯器是 Scintilla，Tab 插入縮排）
  text.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    e.preventDefault();
    text.setRangeText('    ', text.selectionStart, text.selectionEnd, 'end');
    text.dispatchEvent(new Event('input'));
  });
  paint();
  const msg = h('div', { class: 'bs-dru-msg', role: 'status' });
  const check = (): void => {
    const r = druCheck(text.value);
    if (!r) {
      msg.replaceChildren('No errors found.');
      return;
    }
    const link = linkButton(r.message, () => {
      text.focus();
      text.setSelectionRange(r.offset, r.offset);
    });
    msg.replaceChildren('ERROR: ', link, r.suffix ? ` ${r.suffix}` : '');
  };
  const checkBtn = h('button', { type: 'button', class: 'kd-ibtn bs-dru-check', title: 'Check rule syntax', 'aria-label': 'Check rule syntax', onclick: check }, ic('<path d="M4 6h10M4 11h10M4 16h6" stroke="#333" stroke-width="1.6"/><path d="M13 17l3 3 6-7" stroke="#2a8a3a" stroke-width="2" fill="none"/>'));
  const help = linkButton('Syntax help', () => {
    const pre = h('pre', { class: 'bs-dru-help' }, SYNTAX_HELP);
    msg.replaceChildren(pre);
  });
  return {
    el: h(
      'div',
      { class: 'bs-page bs-fill bs-custom' },
      h('div', { class: 'bs-dru-head' }, kdLabel('DRC Rules'), help),
      h('div', { class: 'bs-dru-editor' }, gutter, text),
      h('div', { class: 'bs-dru-foot' }, checkBtn, msg),
    ),
    apply() {
      if (text.value !== orig) ctx.setDru(text.value);
    },
  };
}
