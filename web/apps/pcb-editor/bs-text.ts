// Board Setup › Text & Graphics（Defaults、Formatting、Text Variables）與 Board Data › Embedded Files（15-G）。
// 版面照 KiCad 10.0.8 的錄製（rec-pcb20 defaults／formatting／textvars），.kicad_pro 的鍵照同一次存出的檔：
//   Defaults：board.design_settings.defaults 的 <層>_line_width／_text_size_h（Text Width）／_text_size_v（Text Height）／
//     _text_thickness／_text_italic／_text_upright；Edge Cuts＝board_outline_line_width、Courtyards＝courtyard_line_width；
//     dimension_units（0 Inches、1 Mils、2 Millimeters、3 Automatic）、dimension_precision、dimensions.{units_format,
//     suppress_zeroes, text_position, keep_text_aligned, arrow_length（nm）, extension_offset（nm）}；zones（新區域）。
//   Formatting：.kicad_pcb 的 (pcbplotparams (dashed_line_dash_ratio 12) (dashed_line_gap_ratio 3))；defaults.apply_defaults_to_fp_*。
//   Text Variables：text_variables（鍵依字母排列）。
import { CheckCtrl, ChoiceCtrl, TableGrid, UnitCtrl, formGrid, kdLabel, vbox } from '@webos/kicad-ui';
import { list, type SList } from '@webos/eda-core';
import { h } from '../../src/dom';
import { boolAt, bsSection, lenText, numAt, objAt, parseLen, type BsCtx, type BsPage } from './bs-common';
import { zoneDefaultsFromPro, zoneDefaultsPanel, zoneDefaultsToPro, newZoneSpec } from './zone-dialogs';

const DEF = 'board.design_settings.defaults';
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** Defaults 表的列：顯示名稱、鍵的前綴（null＝只有線寬）、線寬鍵、KiCad 預設（線寬、字寬、字高、字粗）。 */
const DEFAULT_ROWS: readonly (readonly [string, string | null, string, readonly number[]])[] = [
  ['Silk Layers', 'silk', 'silk_line_width', [0.1, 1, 1, 0.1]],
  ['Copper Layers', 'copper', 'copper_line_width', [0.2, 1.5, 1.5, 0.3]],
  ['Edge Cuts', null, 'board_outline_line_width', [0.05]],
  ['Courtyards', null, 'courtyard_line_width', [0.05]],
  ['Fab Layers', 'fab', 'fab_line_width', [0.1, 1, 1, 0.15]],
  ['Other Layers', 'other', 'other_line_width', [0.1, 1, 1, 0.15]],
];

const NM = 1e6;

export function defaultsPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const units = d.units();
  const def = objAt(ctx.get(DEF));
  const dims = objAt(def.dimensions);
  // 表：每格是文字（「0.1 mm」）或勾選
  type Cell = { key: string; kind: 'len' | 'bool'; input: HTMLInputElement; orig: string | boolean };
  const cells: Cell[] = [];
  const grid = h('div', { class: 'bs-defaults-grid', role: 'grid' });
  for (const t of ['', 'Line Thickness', 'Text Width', 'Text Height', 'Text Thickness', 'Italic', 'Keep Up']) grid.append(h('div', { class: 'bs-dg-head' }, t));
  for (const [title, prefix, lineKey, defs] of DEFAULT_ROWS) {
    grid.append(h('div', { class: 'bs-dg-rowhead' }, title));
    const keys: [string, 'len' | 'bool', number | boolean][] = [[lineKey, 'len', defs[0]!]];
    if (prefix) keys.push([`${prefix}_text_size_h`, 'len', defs[1]!], [`${prefix}_text_size_v`, 'len', defs[2]!], [`${prefix}_text_thickness`, 'len', defs[3]!], [`${prefix}_text_italic`, 'bool', false], [`${prefix}_text_upright`, 'bool', false]);
    for (const [key, kind, dv] of keys) {
      const input = h('input', { class: kind === 'len' ? 'bs-dg-cell' : 'bs-dg-check', type: kind === 'len' ? 'text' : 'checkbox', spellcheck: 'false' });
      const orig = kind === 'len' ? lenText(numAt(def, key, dv as number), units) : boolAt(def, key, dv as boolean);
      if (kind === 'len') input.value = orig as string;
      else input.checked = orig as boolean;
      let last: string | boolean = orig;
      input.addEventListener('change', () => {
        const now = kind === 'len' ? input.value : input.checked;
        d.undo.change(last, now, (v) => {
          if (kind === 'len') input.value = v as string;
          else input.checked = v as boolean;
          last = v;
        });
        last = now;
      });
      grid.append(h('div', { class: 'bs-dg-c' }, input));
      cells.push({ key, kind, input, orig });
    }
    if (!prefix) grid.append(h('div', { class: 'bs-dg-blank' }));
  }

  const unitsCtl = new ChoiceCtrl<'0' | '1' | '2' | '3'>(d, [{ value: '0', label: 'Inches' }, { value: '1', label: 'Mils' }, { value: '2', label: 'Millimeters' }, { value: '3', label: 'Automatic' }], String(numAt(def, 'dimension_units', 3)) as '0');
  const fmt = new ChoiceCtrl<'0' | '1' | '2'>(d, [{ value: '0', label: '1234' }, { value: '1', label: '1234 mm' }, { value: '2', label: '1234 (mm)' }], String(numAt(dims, 'units_format', 0)) as '0');
  const prec = new ChoiceCtrl<string>(d, ['0', '0.0', '0.00', '0.000', '0.0000', '0.00000'].map((l, i) => ({ value: String(i), label: l })), String(numAt(def, 'dimension_precision', 4)));
  const zeroes = new CheckCtrl(d, 'Suppress trailing zeroes', boolAt(dims, 'suppress_zeroes', true));
  const pos = new ChoiceCtrl<'0' | '1'>(d, [{ value: '0', label: 'Outside' }, { value: '1', label: 'Inline' }], numAt(dims, 'text_position', 0) === 1 ? '1' : '0');
  const aligned = new CheckCtrl(d, 'Keep text aligned', boolAt(dims, 'keep_text_aligned', true));
  const arrow = new UnitCtrl(d, numAt(dims, 'arrow_length', 1270000) / NM);
  const ext = new UnitCtrl(d, numAt(dims, 'extension_offset', 500000) / NM);
  // 左右兩欄同列對齊（rec-pcb20 defaults：Units↔Text position、Units format↔Keep text aligned、Precision↔Arrow length、Suppress↔Extension line offset）
  const span2 = (e: HTMLElement): HTMLElement => h('div', { class: 'bs-span2' }, e);
  const gap = (): HTMLElement => h('span', {});
  const dimBox = formGrid(
    'auto auto 1fr auto auto auto',
    kdLabel('Units:'), unitsCtl.el, gap(), kdLabel('Text position:'), pos.el, gap(),
    kdLabel('Units format:'), fmt.el, gap(), span2(aligned.el), gap(),
    kdLabel('Precision:'), prec.el, gap(), kdLabel('Arrow length:'), arrow.el, arrow.unitEl,
    span2(zeroes.el), gap(), kdLabel('Extension line offset:'), ext.el, ext.unitEl,
  );
  dimBox.classList.add('bs-dims');

  const zoneBase = newZoneSpec('copper', 'F.Cu', ctx.root, zoneDefaultsFromPro(def.zones));
  const zone = zoneDefaultsPanel(d, zoneBase);

  return {
    el: h(
      'div',
      { class: 'bs-page bs-defaults' },
      bsSection('Default Properties for New Graphics and Text', grid),
      bsSection('Default Properties for New Dimension Objects', dimBox),
      bsSection('Default Properties for New Zones', zone.el),
    ),
    apply() {
      const out: Record<string, unknown> = { ...def };
      for (const c of cells) {
        if (c.kind === 'bool') {
          if (c.input.checked !== c.orig) out[c.key] = c.input.checked;
        } else if (c.input.value !== c.orig) {
          const v = parseLen(c.input.value, units);
          if (v === null || v < 0) return `${c.key}: 無效的長度「${c.input.value}」`;
          out[c.key] = round6(v);
        }
      }
      const du = Number(unitsCtl.value ?? '3');
      if (du !== numAt(def, 'dimension_units', 3)) out.dimension_units = du;
      const dp = Number(prec.value ?? '4');
      if (dp !== numAt(def, 'dimension_precision', 4)) out.dimension_precision = dp;
      const nd: Record<string, unknown> = { ...dims };
      const setIf = (k: string, v: unknown, dv: unknown): void => {
        if (v !== (dims[k] ?? dv)) nd[k] = v;
      };
      setIf('units_format', Number(fmt.value ?? '0'), 0);
      setIf('suppress_zeroes', zeroes.value ?? true, true);
      setIf('text_position', Number(pos.value ?? '0'), 0);
      setIf('keep_text_aligned', aligned.value ?? true, true);
      if (arrow.changed && arrow.value !== null) nd.arrow_length = Math.round(arrow.value * NM);
      if (ext.changed && ext.value !== null) nd.extension_offset = Math.round(ext.value * NM);
      if (JSON.stringify(nd) !== JSON.stringify(dims)) out.dimensions = nd;
      const nz = zone.read();
      const zNow = zoneDefaultsToPro(nz, def.zones);
      const zWas = zoneDefaultsToPro(zoneBase, def.zones);
      if (JSON.stringify(zNow) !== JSON.stringify(zWas)) out.zones = zNow;
      ctx.set(DEF, out);
    },
  };
}

// ── Formatting ────────────────────────────────────────────────────

const FP_DEFAULTS = [
  ['apply_defaults_to_fp_fields', 'Apply board defaults to footprint fields'],
  ['apply_defaults_to_fp_text', 'Apply board defaults to footprint text'],
  ['apply_defaults_to_fp_shapes', 'Apply board defaults to non-copper footprint shapes'],
  ['apply_defaults_to_fp_dimensions', 'Apply board defaults to footprint dimensions'],
  ['apply_defaults_to_fp_barcodes', 'Apply board defaults to footprint barcodes'],
] as const;

/** setup 裡的 pcbplotparams（沒有時建一個空的）。 */
function plotParams(setup: SList): SList {
  let p = setup.child('pcbplotparams');
  if (!p) {
    p = list('pcbplotparams');
    setup.push(p);
  }
  return p;
}

export function formattingPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const pp = ctx.setup.child('pcbplotparams');
  const dashV = pp?.num('dashed_line_dash_ratio', 12) ?? 12;
  const gapV = pp?.num('dashed_line_gap_ratio', 3) ?? 3;
  const dash = new UnitCtrl(d, dashV, { kind: 'number' });
  const gap = new UnitCtrl(d, gapV, { kind: 'number' });
  const def = objAt(ctx.get(DEF));
  const checks = FP_DEFAULTS.map(([k, t]) => [k, new CheckCtrl(d, t, boolAt(def, k, false))] as const);
  return {
    el: h(
      'div',
      { class: 'bs-page' },
      bsSection('Dashed Lines', formGrid('auto auto', kdLabel('Dash length:'), dash.el, kdLabel('Gap length:'), gap.el), h('div', { class: 'bs-note' }, 'Dash and dot lengths are ratios of the line width.')),
      bsSection('When Adding Footprints to Board', vbox(...checks.map(([, c]) => c.el))),
    ),
    apply() {
      const dv = dash.value ?? dashV;
      const gv = gap.value ?? gapV;
      if (dv !== dashV || gv !== gapV) {
        const p = plotParams(ctx.setup);
        p.set('dashed_line_dash_ratio', [round6(dv)], ['creategerberjobfile']);
        p.set('dashed_line_gap_ratio', [round6(gv)], ['dashed_line_dash_ratio']);
        ctx.touch('setup');
      }
      const out: Record<string, unknown> = { ...def };
      for (const [k, c] of checks) if (c.value !== null && c.value !== boolAt(def, k, false)) out[k] = c.value;
      ctx.set(DEF, out);
    },
  };
}

// ── Text Variables ────────────────────────────────────────────────

export function textVarsPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  // 專案沒有 text_variables 時改看板子頂層的 (property …)（KiCad 也存在板子裡；只有板子有時的顯示是推定）
  const boardProps = ctx.root.children('property').map((p) => [p.argText(0) ?? '', p.argText(1) ?? ''] as [string, string]);
  const proVars = ctx.get('text_variables');
  const vars = proVars && typeof proVars === 'object' ? objAt(proVars) : Object.fromEntries(boardProps);
  const grid = new TableGrid(
    d,
    [
      { title: 'Variable Name', width: '105px' },
      { title: 'Text Substitution', width: '1fr' },
    ],
    Object.entries(vars).map(([k, v]) => [k, String(v)]),
    { buttons: ['add', 'delete'], cls: 'bs-textvars' },
  );
  return {
    el: h('div', { class: 'bs-page bs-fill' }, grid.el),
    apply() {
      const out: Record<string, string> = {};
      for (const [k, v] of grid.rows) {
        const name = (k ?? '').trim();
        if (!name) continue;
        if (name in out) return `Variable name '${name}' already in use.`;
        out[name] = v ?? '';
      }
      ctx.set('text_variables', out);
      // 板子頂層的 (property …)：依名稱排序（rec-pcb20 textvars：(setup …) 之後一行 (property "MYVAR" "hello")）
      const want = Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      if (JSON.stringify(want) !== JSON.stringify(boardProps)) ctx.setBoardVars(want);
    },
  };
}

// ── Embedded Files（只顯示） ──────────────────────────────────────

export function embeddedFilesPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const files = ctx.root.child('embedded_files')?.children('file') ?? [];
  const grid = new TableGrid(
    d,
    [
      { title: 'Filename', width: '1fr', kind: 'fixed' },
      { title: 'Embedded Reference', width: '1fr', kind: 'fixed' },
    ],
    files.map((f) => {
      const n = f.text('name') ?? '';
      return [n, `kicad-embed://${n}`];
    }),
    { cls: 'bs-embedded' },
  );
  const fonts = new CheckCtrl(d, 'Embed fonts', ctx.root.flag('embedded_fonts'));
  fonts.disabled = true;
  const exp = h('button', { type: 'button', class: 'kd-btn', disabled: true, title: '尚未支援：匯出內嵌檔案' }, 'Export...');
  return { el: h('div', { class: 'bs-page bs-fill' }, grid.el, h('div', { class: 'bs-embed-foot' }, fonts.el, h('span', { class: 'kd-fbar-fill' }), exp)) };
}
