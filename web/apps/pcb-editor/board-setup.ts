// File › Board Setup...（KiCad 10.0.8；15-F2b 先做 Violation Severity，15-G 補齊其他頁）。
// 版面：左邊頁面樹 220 px、右邊頁面、下面「Import Settings from Another Board...」與 Cancel／OK（rec-pcb16 edit-sev、
// rec-pcb19、rec-pcb20）。KiCad 的行為：
//   - 頁面第一次顯示時才建立；按 OK 時只有建立過的頁會寫回（rec-pcb20 finish／rec-pcb21 physonly 等：只打開
//     Physical Stackup 就寫出預設疊層，Board Finish 沒開 Physical Stackup 時改的值不會存）。
//   - 對話框隨頁面變大、不會變小（980×604 起；Constraints 1094、Solder Mask/Paste 988、Physical Stackup 1054、
//     Pre-defined Sizes 1049、Length-tuning Patterns 1182×694、Teardrops 與 Net Classes 1211×768）。
//   - 頁面內容改過標題變成「*Board Setup」（rec-pcb20 predefined、textvars）。
//   - 點群組（Board Stackup 等）顯示它的第一頁（rec-pcb19 bs-stackup／bs-rules）。
// 寫回：.kicad_pro 只換改過的路徑（project-file.ts）；setup／layers／general 由呼叫端包成一個復原步驟；.kicad_dru 改過才寫。
import { KiDialog, RadioCtrl, type LengthUnits } from '@webos/kicad-ui';
import { DRC_CHECKS, drcSeverities, type DrcSeverity } from '@webos/pcb-core';
import { list, type SList } from '@webos/eda-core';
import { h } from '../../src/dom';
import type { BsCtx, BsPage } from './bs-common';
import { netClassesPage } from './bs-netclass';
import { componentClassesPage, constraintsPage, customRulesPage, predefinedPage, teardropsPage, tuningPatternsPage } from './bs-rules';
import { tuningProfilesPage } from './bs-tuning';
import { finishPage, hatchPage, layersPage, maskPage, physicalPage, stackModel } from './bs-stackup';
import { defaultsPage, embeddedFilesPage, formattingPage, textVarsPage } from './bs-text';
import { getPath, setPath } from './project-file';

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

function severityPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const project = { board: { design_settings: { rule_severities: ctx.get('board.design_settings.rule_severities') } } };
  const sev = drcSeverities(project);
  const titles = new Map(DRC_CHECKS.map(([k, t]) => [k, t] as const));
  const radios = new Map<string, RadioCtrl<DrcSeverity>>();
  const el = h('div', { class: 'bs-page bs-severity' });
  for (const [group, keys] of SEVERITY_GROUPS) {
    el.append(h('div', { class: 'bs-group' }, group));
    for (const k of keys) {
      const r = new RadioCtrl<DrcSeverity>(d, [{ value: 'error', label: 'Error' }, { value: 'warning', label: 'Warning' }, { value: 'ignore', label: 'Ignore' }], sev.of(k));
      radios.set(k, r);
      el.append(h('div', { class: 'bs-sev-row' }, h('span', { class: 'bs-sev-label' }, `${titles.get(k) ?? k}:`), r.el));
    }
  }
  return {
    el,
    apply() {
      // 只寫改過的鍵（KiCad 存檔時寫全部的鍵；我們不動其他的）
      const changed = [...radios].filter(([k, r]) => r.value && r.value !== sev.of(k));
      if (!changed.length) return;
      const cur = (ctx.get('board.design_settings.rule_severities') ?? {}) as Record<string, string>;
      ctx.set('board.design_settings.rule_severities', { ...cur, ...Object.fromEntries(changed.map(([k, r]) => [k, r.value!])) });
    },
  };
}

/** 頁面樹（KiCad 的順序）與每頁的建立函式。 */
const PAGES: readonly (readonly [string, readonly (readonly [string, (ctx: BsCtx) => BsPage])[]])[] = [
  [
    'Board Stackup',
    [
      ['Board Editor Layers', layersPage],
      ['Physical Stackup', physicalPage],
      ['Board Finish', finishPage],
      ['Solder Mask/Paste', maskPage],
      ['Zone Hatch Offsets', hatchPage],
    ],
  ],
  [
    'Text & Graphics',
    [
      ['Defaults', defaultsPage],
      ['Formatting', formattingPage],
      ['Text Variables', textVarsPage],
    ],
  ],
  [
    'Design Rules',
    [
      ['Constraints', constraintsPage],
      ['Pre-defined Sizes', predefinedPage],
      ['Teardrops', teardropsPage],
      ['Length-tuning Patterns', tuningPatternsPage],
      ['Tuning Profiles', tuningProfilesPage],
      ['Net Classes', netClassesPage],
      ['Component Classes', componentClassesPage],
      ['Custom Rules', customRulesPage],
      ['Violation Severity', severityPage],
    ],
  ],
  ['Board Data', [['Embedded Files', embeddedFilesPage]]],
];

export interface BoardSetupInput {
  project: unknown;
  /** 板子（唯讀）。 */
  root: SList;
  /** .kicad_dru 的內容。 */
  dru?: string;
  page?: string;
  netNames: readonly string[];
  units: () => LengthUnits;
  layerColor?: (canon: string) => string | undefined;
}

export interface BoardSetupResult {
  /** 新的專案物件與改過的路徑（點分隔，給 projectText）。 */
  project: Record<string, unknown>;
  changed: string[];
  /** 改過的 setup／layers／general（新的內容；呼叫端換進板子、包成一個復原步驟）。 */
  setup?: SList;
  layers?: SList;
  general?: SList;
  /** 改過的 .kicad_dru。 */
  dru?: string;
  /** 板子頂層 (property …) 的新內容（依名稱排序）。 */
  boardVars?: [string, string][];
}

let lastPage = 'Board Editor Layers';

const clonePro = (p: unknown): Record<string, unknown> => (p && typeof p === 'object' ? (JSON.parse(JSON.stringify(p)) as Record<string, unknown>) : {});

/** 開 Board Setup；`page` 指定一開始的頁（Edit violation severities... 開 Violation Severity）。按 OK 回傳改過的東西。 */
export async function boardSetupDialog(input: BoardSetupInput): Promise<BoardSetupResult | null> {
  const project = clonePro(input.project);
  const original = clonePro(input.project);
  const changed = new Set<string>();
  const touched = new Set<'setup' | 'layers' | 'general'>();
  const finals: (() => string | void)[] = [];
  let druOut: string | undefined;
  let boardVars: [string, string][] | undefined;
  const d = new KiDialog({
    title: 'Board Setup',
    className: 'pcb-board-setup',
    units: input.units,
    footer: [h('button', { type: 'button', class: 'kd-btn', disabled: true, title: '尚未支援：從其他板子匯入設定' }, 'Import Settings from Another Board...')],
    onOk: () => {
      for (const [name, p] of pages) {
        const err = p.apply?.();
        if (err) {
          show(name);
          // 換頁時也會擋的錯誤（名稱空白）用提示列，其他用訊息框
          if (p.leave && p.leave() === err) {
            infobar.replaceChildren(h('span', { class: 'bs-infobar-icon' }, '⚠'), h('span', {}, err));
            infobar.hidden = false;
          } else void message(err);
          return false;
        }
      }
      for (const f of finals) {
        const err = f();
        if (err) {
          void message(err);
          return false;
        }
      }
      return true;
    },
  });
  const sec = (name: string): SList => input.root.child(name)?.clone() ?? list(name);
  const ctx: BsCtx = {
    d,
    get: (path) => getPath(original, path.split('.')),
    set: (path, value) => {
      const p = path.split('.');
      if (JSON.stringify(getPath(original, p)) === JSON.stringify(value)) {
        // 改回原值：拿掉這條路徑（專案物件也還原）
        setPath(project, p, getPath(original, p));
        changed.delete(path);
        return;
      }
      setPath(project, p, value);
      changed.add(path);
    },
    root: input.root,
    setup: sec('setup'),
    layers: sec('layers'),
    general: sec('general'),
    touch: (w) => touched.add(w),
    dru: input.dru ?? null,
    setDru: (t) => (druOut = t),
    setBoardVars: (v) => (boardVars = v),
    netNames: input.netNames,
    layerColor: (c) => input.layerColor?.(c),
    shared: new Map(),
    finally: (fn) => finals.push(fn),
  };
  // 改了網路類別：KiCad 也寫出疊層與 (zone_defaults)（rec-pcb21 netclass）
  finals.unshift(() => {
    if (changed.has('net_settings.classes')) stackModel(ctx).writeStack = true;
  });
  const titleEl = d.el.querySelector('.kd-title');
  d.undo.onRecord = () => {
    if (titleEl) titleEl.textContent = '*Board Setup';
  };

  const pages = new Map<string, BsPage>();
  const host = h('div', { class: 'bs-host' });
  const tree = h('div', { class: 'bs-tree', role: 'tree' });
  const rows = new Map<string, HTMLElement>();
  let size: [number, number] = [980, 604];
  // 上方的提示列（wxInfoBar）：頁面不能離開時顯示（rec-pcb79 tpadd-nc：「Tuning profile must have a name」）
  const infobar = h('div', { class: 'bs-infobar', role: 'alert', hidden: true });
  const show = (name: string): void => {
    const leaving = pages.get(lastPage);
    if (leaving && lastPage !== name && host.contains(leaving.el)) {
      const err = leaving.leave?.();
      if (err) {
        infobar.replaceChildren(h('span', { class: 'bs-infobar-icon' }, '⚠'), h('span', {}, err));
        infobar.hidden = false;
        return;
      }
    }
    infobar.hidden = true;
    let p = pages.get(name);
    if (!p) {
      const make = PAGES.flatMap(([, items]) => items).find(([n]) => n === name)?.[1];
      if (!make) return;
      p = make(ctx);
      pages.set(name, p);
    }
    lastPage = name;
    host.replaceChildren(p.el);
    host.scrollTop = 0;
    p.shown?.();
    for (const [n, r] of rows) r.classList.toggle('selected', n === name);
    // 對話框只會變大
    const want = p.size ?? [980, 604];
    size = [Math.max(size[0], want[0]), Math.max(size[1], want[1])];
    d.el.style.width = `${size[0]}px`;
    d.el.style.height = `${size[1]}px`;
  };
  for (const [group, items] of PAGES) {
    const g = h('div', { class: 'bs-tree-group', role: 'treeitem' }, h('span', { class: 'bs-chev' }), h('span', { class: 'bs-tree-label' }, group));
    g.addEventListener('click', () => show(items[0]![0]));
    tree.append(g);
    for (const [it] of items) {
      const r = h('div', { class: 'bs-tree-item', role: 'treeitem' }, h('span', { class: 'bs-tree-label' }, it));
      r.addEventListener('click', () => show(it));
      rows.set(it, r);
      tree.append(r);
    }
  }
  d.body.append(infobar, h('div', { class: 'bs-layout' }, tree, host));
  show(input.page && rows.has(input.page) ? input.page : rows.has(lastPage) ? lastPage : 'Board Editor Layers');
  if (!(await d.show())) return null;
  return {
    project,
    changed: [...changed],
    setup: touched.has('setup') ? ctx.setup : undefined,
    layers: touched.has('layers') ? ctx.layers : undefined,
    general: touched.has('general') ? ctx.general : undefined,
    dru: druOut,
    boardVars,
  };
}

/** OK 時頁面的錯誤（KiCad 的訊息框；文字是各頁自己的）。 */
async function message(text: string): Promise<void> {
  const d = new KiDialog({ title: 'Board Setup', cancel: false });
  d.body.append(h('div', { class: 'bs-notice' }, text));
  await d.show();
}
