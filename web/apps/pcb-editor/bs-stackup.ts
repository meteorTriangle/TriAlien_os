// Board Setup › Board Stackup 的各頁（15-G）：Board Editor Layers、Physical Stackup、Board Finish、Solder Mask/Paste、
// Zone Hatch Offsets。五頁共用一個疊層模型（StackModel）：Physical Stackup 改了銅層數，Layers 與 Hatch 兩頁跟著變；
// 所有頁 apply 之後模型一次寫進 setup／layers／general（ctx.finally）。KiCad 10.0.8 的寫法（rec-pcb20、rec-pcb21）：
//   - 只打開 Physical Stackup 或 Zone Hatch Offsets 再按 OK，板子就算改過，寫出 (stackup …)（沒有時是預設疊層）與
//     (zone_defaults …)（沒有偏移時是空的）；改了網路類別也一樣（rec-pcb21 netclass）。
//   - 只打開 Board Finish 改值、沒開 Physical Stackup 時 KiCad 不會存（rec-pcb20 finish）；這裡照樣寫進 (stackup)，
//     免得改的值不見（刻意的差異）。
//   - 銅層 2 → 4：(layers) 在 F.Cu 後面加 (4 "In1.Cu" signal) (6 "In2.Cu" signal)，疊層是預設的（stackup.ts）。
//   - 改介電層厚度：(general (thickness …)) 跟著變成疊層總厚度（rec-pcb21 diel：1.2 → 1.29）。
//   - 改層名：(2 "B.Cu" signal "BOTTOM")；改類型：(0 "F.Cu" power)。
//   - Solder Mask/Paste：pad_to_mask_clearance（一定寫）、solder_mask_min_width、pad_to_paste_clearance、
//     pad_to_paste_clearance_ratio（0 時不寫）、allow_soldermask_bridges_in_footprints、(tenting (front …) (back …))；
//     錫膏欄「-5%」寫成 ratio -0.05、「-0.02mm + -4%」兩個都寫（rec-pcb21 pastepct／pastemix）；
//     Solder mask to copper clearance 在 .kicad_pro 的 rules.solder_mask_to_copper_clearance。
//   - Zone Hatch Offsets：(zone_defaults (property (layer "F.Cu") (hatch_position (xy 0.5 0))))，放在 (filling …) 後面。
import { CheckCtrl, ChoiceCtrl, KiDialog, UnitCtrl, formGrid, hbox, kdLabel, type LengthUnits } from '@webos/kicad-ui';
import { SList, isList, isSym, list, sym, type Node } from '@webos/eda-core';
import { defaultStackup, isDielectric, readStackup, stackupThickness, writeStackup, type Stackup } from '@webos/pcb-core';
import { h } from '../../src/dom';
import { bsSection, lenText, numAt, objAt, parseLen, row3, type BsCtx, type BsPage } from './bs-common';

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

// ── 層的表 ─────────────────────────────────────────────────────────

/** Board Editor Layers 的列（由上到下）：canonical 名、id、預設使用者名稱、說明、必要（勾選框灰掉）。銅層另外插在 F.Mask 後面。 */
const NON_COPPER: readonly (readonly [string, number, string | undefined, string, boolean])[] = [
  ['F.CrtYd', 31, 'F.Courtyard', 'Off-board, testing', true],
  ['F.Fab', 35, undefined, 'Off-board, manufacturing', false],
  ['F.Adhes', 9, 'F.Adhesive', 'On-board, non-copper', false],
  ['F.Paste', 13, undefined, 'On-board, non-copper', false],
  ['F.SilkS', 5, 'F.Silkscreen', 'On-board, non-copper', false],
  ['F.Mask', 1, undefined, 'On-board, non-copper', false],
  ['B.Mask', 3, undefined, 'On-board, non-copper', false],
  ['B.SilkS', 7, 'B.Silkscreen', 'On-board, non-copper', false],
  ['B.Paste', 15, undefined, 'On-board, non-copper', false],
  ['B.Adhes', 11, 'B.Adhesive', 'On-board, non-copper', false],
  ['B.Fab', 33, undefined, 'Off-board, manufacturing', false],
  ['B.CrtYd', 29, 'B.Courtyard', 'Off-board, testing', true],
  ['Edge.Cuts', 25, undefined, 'Board contour', true],
  ['Margin', 27, undefined, 'Board contour setback', true],
  ['Eco1.User', 21, 'User.Eco1', 'Auxiliary', false],
  ['Eco2.User', 23, 'User.Eco2', 'Auxiliary', false],
  ['Cmts.User', 19, 'User.Comments', 'Auxiliary', false],
  ['Dwgs.User', 17, 'User.Drawings', 'Auxiliary', false],
];
/** .kicad_pcb 裡 (layers) 的順序（KiCad 存出的檔）。 */
const FILE_ORDER = ['F.Cu', '*Cu', 'B.Cu', 'F.Adhes', 'B.Adhes', 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'F.Mask', 'B.Mask', 'Dwgs.User', 'Cmts.User', 'Eco1.User', 'Eco2.User', 'Edge.Cuts', 'Margin', 'F.CrtYd', 'B.CrtYd', 'F.Fab', 'B.Fab'];
const fileRank = (canon: string): number => {
  if (/^In\d+\.Cu$/.test(canon)) return 1 + Number(/\d+/.exec(canon)![0]) / 1000;
  const i = FILE_ORDER.indexOf(canon);
  return i >= 0 ? i : 100 + (Number(/\d+/.exec(canon)?.[0] ?? 0) || 0);
};
const COPPER_TYPES = [
  { value: 'signal', label: 'signal' },
  { value: 'power', label: 'power plane' },
  { value: 'mixed', label: 'mixed' },
  { value: 'jumper', label: 'jumper' },
] as const;

interface LayerRow {
  id: number;
  canon: string;
  type: string;
  /** 顯示／使用者名稱（跟 canon 一樣時不寫進檔案）。 */
  name: string;
  enabled: boolean;
  /** 原本的節點（保留看不懂的欄位）。 */
  node?: SList;
}

const copperName = (i: number, n: number): string => (i === 0 ? 'F.Cu' : i === n - 1 ? 'B.Cu' : `In${i}.Cu`);
const copperId = (canon: string): number => (canon === 'F.Cu' ? 0 : canon === 'B.Cu' ? 2 : 2 * Number(/\d+/.exec(canon)![0]) + 2);

/** 五頁共用的模型。 */
export class StackModel {
  rows: LayerRow[];
  copperCount: number;
  stackup: Stackup;
  readonly hadStackup: boolean;
  /** 銅層 → 網紋偏移 [x, y]（mm）。 */
  hatch = new Map<string, [number, number]>();
  /** 要寫 (stackup) 與 (zone_defaults)。 */
  writeStack = false;
  layersChanged = false;
  thicknessChanged = false;
  private listeners: (() => void)[] = [];

  constructor(private ctx: BsCtx) {
    const rows: LayerRow[] = [];
    for (const l of ctx.layers.lists()) {
      const id = Number(l.head);
      const canon = l.argText(0) ?? '';
      if (!canon || !Number.isFinite(id)) continue;
      rows.push({ id, canon, type: l.argText(1) ?? 'user', name: l.argText(2) ?? canon, enabled: true, node: l });
    }
    for (const [canon, id, user] of NON_COPPER) if (!rows.some((r) => r.canon === canon)) rows.push({ id, canon, type: 'user', name: user ?? canon, enabled: false });
    this.rows = rows;
    this.copperCount = rows.filter((r) => r.enabled && r.canon.endsWith('.Cu')).length || 2;
    const st = readStackup(ctx.setup);
    this.hadStackup = !!st;
    this.stackup = st ?? this.defaultFor(this.copperCount);
    for (const p of ctx.setup.child('zone_defaults')?.children('property') ?? []) {
      const layer = p.text('layer');
      const xy = p.child('hatch_position')?.child('xy');
      if (layer && xy) this.hatch.set(layer, [xy.argNum(0), xy.argNum(1)]);
    }
  }

  private boardThickness(): number {
    return this.ctx.general.num('thickness', 1.6);
  }

  private defaultFor(n: number): Stackup {
    const copper = Array.from({ length: n }, (_, i) => copperName(i, n));
    const has = (c: string): boolean => this.rows.some((r) => r.canon === c && r.enabled);
    return defaultStackup(copper, this.hadStackup ? stackupThickness(this.stackup) : this.boardThickness(), has);
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }
  changed(): void {
    for (const f of this.listeners) f();
  }

  copper(): LayerRow[] {
    return this.rows.filter((r) => r.enabled && r.canon.endsWith('.Cu')).sort((a, b) => fileRank(a.canon) - fileRank(b.canon));
  }

  /** 改銅層數：(layers) 增減 In*.Cu、疊層換成預設的（保留阻焊／絲印與外層銅的屬性、表面處理）。 */
  setCopperCount(n: number): void {
    if (n === this.copperCount) return;
    const keep = new Map(this.stackup.layers.filter((l) => !isDielectric(l.type) && !/^In\d+\.Cu$/.test(l.name)).map((l) => [l.name, l] as const));
    this.rows = this.rows.filter((r) => !/^In\d+\.Cu$/.test(r.canon));
    for (let i = 1; i < n - 1; i++) this.rows.push({ id: copperId(`In${i}.Cu`), canon: `In${i}.Cu`, type: 'signal', name: `In${i}.Cu`, enabled: true });
    this.copperCount = n;
    const fresh = this.defaultFor(n);
    fresh.layers = fresh.layers.map((l) => keep.get(l.name) ?? l);
    this.stackup = { ...fresh, copperFinish: this.stackup.copperFinish, dielectricConstraints: this.stackup.dielectricConstraints, edgeConnector: this.stackup.edgeConnector, castellatedPads: this.stackup.castellatedPads, edgePlating: this.stackup.edgePlating };
    this.layersChanged = true;
    this.writeStack = true;
    this.changed();
  }

  /** 板子上用到的層（減少銅層前檢查）。 */
  usedLayers(): Set<string> {
    const used = new Set<string>();
    const walk = (n: SList): void => {
      for (const it of n.items) {
        if (!isList(it)) continue;
        if (it.head === 'layer' || it.head === 'layers') for (const a of it.items.slice(1)) if (typeof a === 'string') used.add(a);
        if (it.head !== 'setup' && it.head !== 'layers') walk(it);
      }
    };
    walk(this.ctx.root);
    return used;
  }

  /** 寫進 ctx 的 setup／layers／general。 */
  commit(): string | void {
    const ctx = this.ctx;
    if (this.layersChanged) {
      const used = this.usedLayers();
      const gone = ctx.layers.lists().map((l) => l.argText(0) ?? '').filter((c) => c && !this.rows.some((r) => r.canon === c && r.enabled) && used.has(c));
      if (gone.length) return `Items exist on layers that would be removed (${gone.join(', ')}). Delete or move them first.`;
      const items: Node[] = [ctx.layers.items[0]!];
      for (const r of [...this.rows].filter((x) => x.enabled).sort((a, b) => fileRank(a.canon) - fileRank(b.canon))) {
        const n = r.node ? r.node.clone() : new SList([r.id, r.canon, sym(r.type)]);
        n.items.length = Math.min(n.items.length, 3);
        n.items[0] = r.id;
        n.items[1] = r.canon;
        n.items[2] = sym(r.type);
        if (r.name && r.name !== r.canon) n.items[3] = r.name;
        if (r.node) n.items.push(...r.node.items.slice(4));
        items.push(n);
      }
      ctx.layers.items.splice(0, ctx.layers.items.length, ...items);
      ctx.touch('layers');
    }
    if (this.writeStack || this.thicknessChanged) {
      writeStackup(ctx.setup, this.stackup);
      const zd = list('zone_defaults');
      for (const c of this.copper()) {
        const o = this.hatch.get(c.canon);
        if (o && (o[0] || o[1])) zd.push(list('property', list('layer', c.canon), list('hatch_position', list('xy', o[0], o[1]))));
      }
      const i = ctx.setup.items.findIndex((x, k) => k > 0 && isList(x) && x.head === 'zone_defaults');
      if (i > 0) ctx.setup.items[i] = zd;
      else {
        // 放在 (filling …) 之後（沒有時放在 pcbplotparams 前面）
        const after = ['filling', 'capping', 'plugging', 'covering', 'tenting', 'allow_soldermask_bridges_in_footprints', 'pad_to_paste_clearance_ratio', 'pad_to_paste_clearance', 'solder_mask_min_width', 'pad_to_mask_clearance', 'stackup'];
        let at = -1;
        for (const a of after) {
          at = ctx.setup.items.findIndex((x, k) => k > 0 && isList(x) && x.head === a);
          if (at > 0) break;
        }
        ctx.setup.items.splice(at > 0 ? at + 1 : ctx.setup.items.length, 0, zd);
      }
      ctx.touch('setup');
      const t = stackupThickness(this.stackup);
      if (Math.abs(t - this.boardThickness()) > 1e-9) {
        ctx.general.set('thickness', [t]);
        ctx.touch('general');
      }
    }
  }
}

/** 頁面共用的模型（第一次用時建立，並在所有頁 apply 之後寫回）。 */
export function stackModel(ctx: BsCtx): StackModel {
  let m = ctx.shared.get('stack') as StackModel | undefined;
  if (!m) {
    m = new StackModel(ctx);
    ctx.shared.set('stack', m);
    const mm = m;
    ctx.finally(() => mm.commit());
  }
  return m;
}

/** 層的顏色方塊（自己的配色：銅金色、介電綠、阻焊／絲印深灰、錫膏淺灰）。 */
function swatch(type: string): HTMLElement {
  const cls = type === 'copper' ? 'cu' : isDielectric(type) ? 'diel' : /Paste/.test(type) ? 'paste' : 'dark';
  return h('span', { class: `bs-swatch bs-sw-${cls}` });
}

/** 文字欄位的小工具：改值時記錄一步復原並通知。 */
function textField(d: KiDialog, value: string, onCommit: (v: string) => void, cls = 'bs-cell'): HTMLInputElement {
  const i = h('input', { class: `kd-text ${cls}`, type: 'text', spellcheck: 'false' });
  i.value = value;
  let last = value;
  i.addEventListener('change', () => {
    const v = i.value;
    d.undo.change(last, v, (x) => {
      i.value = x;
      last = x;
      onCommit(x);
    });
    last = v;
    onCommit(v);
  });
  return i;
}

// ── Board Editor Layers ───────────────────────────────────────────

export function layersPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const m = stackModel(ctx);
  const list_ = h('div', { class: 'bs-layer-list' });
  const render = (): void => {
    list_.replaceChildren();
    const copper = m.copper();
    const order: (LayerRow | 'copper')[] = [];
    for (const [canon] of NON_COPPER) {
      if (canon === 'B.Mask') order.push('copper');
      const r = m.rows.find((x) => x.canon === canon);
      if (r) order.push(r);
    }
    for (const r of m.rows) if (/^User\.\d+$/.test(r.canon)) order.push(r);
    for (const o of order) {
      if (o === 'copper') {
        for (const r of copper) {
          const cb = h('input', { type: 'checkbox', class: 'kd-check', disabled: true });
          cb.checked = true;
          const name = textField(d, r.name, (v) => {
            r.name = v.trim() || r.canon;
            m.layersChanged = true;
          });
          const sel = new ChoiceCtrl(d, COPPER_TYPES as never, (r.type === 'power' || r.type === 'mixed' || r.type === 'jumper' ? r.type : 'signal') as never);
          sel.onChange((v) => {
            r.type = String(v ?? 'signal');
            m.layersChanged = true;
          });
          list_.append(cb, name, sel.el);
        }
        continue;
      }
      const meta = NON_COPPER.find((x) => x[0] === o.canon);
      const cb = h('input', { type: 'checkbox', class: 'kd-check', disabled: meta?.[4] ?? false });
      cb.checked = o.enabled;
      cb.addEventListener('change', () => {
        const v = cb.checked;
        d.undo.change(!v, v, (x) => {
          cb.checked = x;
          o.enabled = x;
          m.layersChanged = true;
        });
        o.enabled = v;
        m.layersChanged = true;
      });
      const name = textField(d, o.name, (v) => {
        o.name = v.trim() || o.canon;
        m.layersChanged = true;
      });
      list_.append(cb, name, kdLabel(meta?.[3] ?? 'Auxiliary'));
    }
  };
  render();
  m.onChange(render);
  const add = h('button', { type: 'button', class: 'kd-btn', disabled: true, title: '尚未支援：新增使用者層' }, 'Add User Defined Layer...');
  return { el: h('div', { class: 'bs-page bs-layers' }, h('div', { class: 'bs-layers-head' }, add), h('div', { class: 'bs-sep' }), list_) };
}

// ── Physical Stackup ──────────────────────────────────────────────

const MASK_COLORS = ['Not specified', 'Green', 'Red', 'Blue', 'Purple', 'Black', 'White', 'Yellow'];
const DIEL_COLORS = ['Not specified', 'FR4 natural', 'PTFE natural', 'Polyimide', 'Phenolic natural', 'Aluminum'];

export function physicalPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const units = d.units();
  const m = stackModel(ctx);
  const countSel = h('select', { class: 'kd-choice bs-cu-count', 'aria-label': 'Copper layers' });
  for (let n = 2; n <= 32; n += 2) countSel.append(h('option', { value: String(n) }, String(n)));
  countSel.value = String(m.copperCount);
  const impedance = new CheckCtrl(d, 'Impedance controlled', m.stackup.dielectricConstraints);
  impedance.onChange((v) => {
    m.stackup.dielectricConstraints = v;
    m.writeStack = true;
  });
  const addDiel = h('button', { type: 'button', class: 'kd-btn', disabled: true, title: '尚未支援：介電子層' }, 'Add Dielectric Layer...');
  const delDiel = h('button', { type: 'button', class: 'kd-btn', disabled: true }, 'Remove Dielectric Layer...');
  const grid = h('div', { class: 'bs-stackup-grid', role: 'group' });
  const thick = h('input', { class: 'kd-text bs-thick', type: 'text', readonly: true, 'aria-label': 'Board thickness from stackup' });
  const updThick = (): void => {
    thick.value = lenText(stackupThickness(m.stackup), units);
  };
  const touched = (): void => {
    m.writeStack = true;
    m.thicknessChanged = true;
    updThick();
  };
  const render = (): void => {
    grid.replaceChildren(...['Layer', 'Id', 'Type', 'Material', 'Thickness', '🔒', 'Color', 'Epsilon R', 'Loss Tan'].map((t) => h('div', { class: 'bs-sg-head' }, t)));
    for (const l of m.stackup.layers) {
      l.subs.forEach((p, si) => {
        const diel = isDielectric(l.type);
        const isMask = /Solder Mask/.test(l.type);
        const isSilk = /Silk Screen/.test(l.type);
        const label = diel ? l.name.replace(/^dielectric/, 'Dielectric') : (m.rows.find((r) => r.canon === l.name)?.name ?? l.name);
        grid.append(h('div', { class: 'bs-sg-layer' }, swatch(l.type), si === 0 ? label : ''), h('div', {}, ''));
        if (diel && si === 0) {
          const t = new ChoiceCtrl<'core' | 'prepreg'>(d, [{ value: 'core', label: 'Core' }, { value: 'prepreg', label: 'PrePreg' }], l.type === 'prepreg' ? 'prepreg' : 'core');
          t.onChange((v) => {
            l.type = v ?? 'core';
            m.writeStack = true;
          });
          grid.append(t.el);
        } else grid.append(h('div', { class: 'bs-sg-type' }, diel ? '' : l.type === 'copper' ? 'Copper' : l.type));
        // 材料
        if (diel || isMask || isSilk) {
          const mat = textField(d, p.material ?? 'Not specified', (v) => {
            p.material = v === 'Not specified' || !v.trim() ? undefined : v;
            m.writeStack = true;
          });
          const more = h('button', { type: 'button', class: 'kd-btn bs-more', disabled: true, title: '尚未支援：材料清單' }, '...');
          grid.append(h('div', { class: 'bs-sg-mat' }, mat, more));
        } else grid.append(h('div', {}));
        // 厚度
        if (p.thickness !== undefined || l.type === 'copper' || diel || isMask) {
          grid.append(
            textField(d, lenText(p.thickness ?? 0, units), (v) => {
              const mm = parseLen(v, units);
              if (mm !== null && mm >= 0) p.thickness = round6(mm);
              touched();
            }),
          );
        } else grid.append(h('div', {}));
        // 鎖
        if (diel) {
          const lock = h('input', { type: 'checkbox', class: 'kd-check', title: 'Lock thickness (Adjust Dielectric Thickness keeps it)' });
          lock.checked = !!p.locked;
          lock.addEventListener('change', () => {
            p.locked = lock.checked || undefined;
            m.writeStack = true;
          });
          grid.append(lock);
        } else grid.append(h('div', {}));
        // 顏色
        if (diel || isMask || isSilk) {
          const opts = diel ? DIEL_COLORS : MASK_COLORS;
          const cur = p.color && opts.includes(p.color) ? p.color : 'Not specified';
          const c = new ChoiceCtrl<string>(d, p.color && !opts.includes(p.color) ? [...opts, p.color] : opts, p.color ?? cur);
          c.onChange((v) => {
            p.color = !v || v === 'Not specified' ? undefined : v;
            m.writeStack = true;
          });
          grid.append(c.el);
        } else grid.append(h('div', {}));
        // εr／tanδ
        if (diel || isMask) {
          grid.append(
            textField(d, String(p.epsilonR ?? (isMask ? 3.3 : 4.5)), (v) => {
              const n = Number(v);
              if (Number.isFinite(n)) p.epsilonR = n;
              m.writeStack = true;
            }),
            textField(d, String(p.lossTangent ?? 0), (v) => {
              const n = Number(v);
              if (Number.isFinite(n)) p.lossTangent = n;
              m.writeStack = true;
            }),
          );
        } else grid.append(h('div', {}), h('div', {}));
      });
    }
    updThick();
  };
  let lastCount = countSel.value;
  const setCount = (v: string): void => {
    countSel.value = v;
    lastCount = v;
    m.setCopperCount(Number(v));
  };
  countSel.addEventListener('change', () => {
    const v = countSel.value;
    const n = Number(v);
    // 減少銅層：板上有東西的內層不能拿掉
    if (n < m.copperCount) {
      const used = m.usedLayers();
      const gone = m.copper().map((r) => r.canon).filter((c) => /^In\d+\.Cu$/.test(c) && Number(/\d+/.exec(c)![0]) > n - 2 && used.has(c));
      if (gone.length) {
        countSel.value = lastCount;
        void notice(`Items exist on ${gone.join(', ')}. Delete or move them before removing these layers.`);
        return;
      }
    }
    const before = lastCount;
    d.undo.change(before, v, setCount);
    setCount(v);
  });
  m.onChange(render);
  render();
  const adjust = h('button', {
    type: 'button',
    class: 'kd-btn',
    onclick: () => void adjustDielectric(m, units).then((ok) => ok && (touched(), render())),
  }, 'Adjust Dielectric Thickness');
  const exportBtn = h('button', { type: 'button', class: 'kd-btn', onclick: () => void navigator.clipboard?.writeText(stackupText(m.stackup, units)) }, 'Export to Clipboard');
  return {
    el: h(
      'div',
      { class: 'bs-page bs-fill bs-physical' },
      h('div', { class: 'bs-phys-head' }, kdLabel('Copper layers:'), countSel, impedance.el, h('span', { class: 'kd-fbar-fill' }), addDiel, delDiel),
      h('div', { class: 'bs-stackup-scroll' }, grid),
      h('div', { class: 'bs-phys-foot' }, kdLabel('Board thickness from stackup:'), thick, adjust, h('span', { class: 'kd-fbar-fill' }), exportBtn),
    ),
    size: [1054, 604],
    shown() {
      // KiCad：打開這頁按 OK 就寫出疊層（rec-pcb21 physonly）
      m.writeStack = true;
    },
  };
}

/** Adjust Dielectric Thickness：輸入目標板厚，差額平均分給沒鎖的介電層（演算法是推定）。 */
async function adjustDielectric(m: StackModel, units: LengthUnits): Promise<boolean> {
  const d = new KiDialog({ title: 'Adjust Dielectric Thickness', units: () => units });
  const target = new UnitCtrl(d, stackupThickness(m.stackup));
  d.body.append(formGrid('auto auto auto', ...row3('Board thickness:', target.el, target.unitEl)));
  if (!(await d.show())) return false;
  const want = target.value;
  if (want === null) return false;
  const free = m.stackup.layers.filter((l) => isDielectric(l.type)).flatMap((l) => l.subs.filter((p) => !p.locked));
  if (!free.length) return false;
  const diff = (want - stackupThickness(m.stackup)) / free.length;
  for (const p of free) p.thickness = round6(Math.max(0, (p.thickness ?? 0) + diff));
  return true;
}

/** 訊息框（減少銅層被擋下時；KiCad 的確認框內容沒有錄到，文字是自己的）。 */
async function notice(text: string): Promise<void> {
  const d = new KiDialog({ title: 'Board Setup', cancel: false });
  d.body.append(h('div', { class: 'bs-notice' }, text));
  await d.show();
}

/** Export to Clipboard 的文字（自己的格式：每層一行，Tab 分隔）。 */
function stackupText(s: Stackup, units: LengthUnits): string {
  const lines = ['Layer\tType\tMaterial\tThickness\tColor\tEpsilon R\tLoss Tan'];
  for (const l of s.layers)
    for (const p of l.subs)
      lines.push([l.name, l.type, p.material ?? '', p.thickness !== undefined ? lenText(p.thickness, units) : '', p.color ?? '', p.epsilonR ?? '', p.lossTangent ?? ''].join('\t'));
  lines.push(`Board thickness\t${lenText(stackupThickness(s), units)}`, `Copper finish\t${s.copperFinish}`);
  return `${lines.join('\n')}\n`;
}

// ── Board Finish ──────────────────────────────────────────────────

const FINISHES = ['Not specified', 'ENIG', 'ENEPIG', 'HAL SnPb', 'HAL lead-free', 'Hard gold', 'Immersion tin', 'Immersion nickel', 'Immersion silver', 'Immersion gold', 'HT_OSP', 'OSP', 'None', 'User defined'];

export function finishPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const m = stackModel(ctx);
  const s = m.stackup;
  const plated = new CheckCtrl(d, 'Plated board edge', s.edgePlating);
  const fin = new ChoiceCtrl<string>(d, FINISHES.includes(s.copperFinish) ? FINISHES : [...FINISHES, s.copperFinish], s.copperFinish);
  const edge = new ChoiceCtrl<'no' | 'yes' | 'bevelled'>(d, [{ value: 'no', label: 'None' }, { value: 'yes', label: 'Yes' }, { value: 'bevelled', label: 'Yes, bevelled' }], s.edgeConnector);
  return {
    el: h('div', { class: 'bs-page' }, plated.el, formGrid('auto auto', kdLabel('Copper finish:'), fin.el, kdLabel('Edge card connectors:'), edge.el)),
    apply() {
      const st = m.stackup;
      const nv = { edgePlating: plated.value ?? st.edgePlating, copperFinish: fin.value ?? st.copperFinish, edgeConnector: edge.value ?? st.edgeConnector };
      if (nv.edgePlating !== st.edgePlating || nv.copperFinish !== st.copperFinish || nv.edgeConnector !== st.edgeConnector) {
        Object.assign(st, nv);
        m.writeStack = true;
      }
    },
  };
}

// ── Solder Mask/Paste ─────────────────────────────────────────────

/** 錫膏間隙欄的文字（重開時：只有絕對值顯示「-0.03」（rec-pcb21 reopenmask）；百分比與兩者並存的寫法是推定）。 */
export function pasteText(abs: number, ratio: number): string {
  const pct = `${round6(ratio * 100)}%`;
  if (abs && ratio) return `${round6(abs)}mm + ${pct}`;
  if (ratio) return pct;
  return abs ? String(round6(abs)) : '';
}

/** 「-0.02mm + -4%」→ { abs: -0.02, ratio: -0.04 }；讀不懂時 null。 */
export function parsePaste(t: string, units: LengthUnits): { abs: number; ratio: number } | null {
  const s = t.trim();
  if (!s) return { abs: 0, ratio: 0 };
  let abs = 0;
  let ratio = 0;
  for (const part of s.split(/\s*\+\s*(?=[-+]?\s*\d|\.)/)) {
    const p = part.replace(/\s+/g, '');
    if (!p) continue;
    if (p.endsWith('%')) {
      const v = Number(p.slice(0, -1));
      if (!Number.isFinite(v)) return null;
      ratio += v / 100;
    } else {
      const v = parseLen(p, units);
      if (v === null) return null;
      abs += v;
    }
  }
  return { abs: round6(abs), ratio: round6(ratio) };
}

export function maskPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const units = d.units();
  const st = ctx.setup;
  const tent = st.child('tenting');
  // KiCad 10：(tenting (front yes) (back yes))；舊檔：(tenting front back) 列出蓋孔的面
  const tentOf = (side: 'front' | 'back'): boolean => {
    if (!tent) return true;
    const c = tent.child(side);
    if (c) return c.argText(0) !== 'no';
    return tent.items.some((x, i) => i > 0 && isSym(x) && x.text === side);
  };
  const expansion = new UnitCtrl(d, st.num('pad_to_mask_clearance', 0));
  const web = new UnitCtrl(d, st.num('solder_mask_min_width', 0));
  const rules = objAt(ctx.get('board.design_settings.rules'));
  const toCopper = new UnitCtrl(d, numAt(rules, 'solder_mask_to_copper_clearance', 0));
  const bridges = new CheckCtrl(d, 'Allow bridged solder mask apertures between pads within footprints', st.flag('allow_soldermask_bridges_in_footprints'));
  const front = new CheckCtrl(d, 'Front', tentOf('front'));
  const back = new CheckCtrl(d, 'Back', tentOf('back'));
  const pasteOrig = pasteText(st.num('pad_to_paste_clearance', 0), st.num('pad_to_paste_clearance_ratio', 0));
  const paste = h('input', { class: 'kd-text bs-paste', type: 'text', spellcheck: 'false', 'aria-label': 'Solder paste clearance' });
  paste.value = pasteOrig;
  let lastPaste = pasteOrig;
  paste.addEventListener('change', () => {
    const v = paste.value;
    d.undo.change(lastPaste, v, (x) => {
      paste.value = x;
      lastPaste = x;
    });
    lastPaste = v;
  });
  const warn = h(
    'div',
    { class: 'bs-mask-warn' },
    h('span', { class: 'bs-warn-icon', 'aria-hidden': 'true' }, '⚠'),
    h('div', {}, 'Consult your PCB manufacturer’s specifications for solder mask expansion, web width, and clearance settings.', h('br'), 'If no specifications are provided, setting these values to zero is recommended.'),
  );
  return {
    el: h(
      'div',
      { class: 'bs-page bs-mask' },
      warn,
      bsSection(
        'Solder Mask Settings',
        formGrid('auto auto auto', ...row3('Solder mask expansion:', expansion.el, expansion.unitEl), ...row3('Solder mask minimum web width:', web.el, web.unitEl), ...row3('Solder mask to copper clearance:', toCopper.el, toCopper.unitEl)),
        bridges.el,
        hbox(kdLabel('Tent vias:'), front.el, back.el),
      ),
      bsSection('Solder Paste Settings', formGrid('auto auto', kdLabel('Solder paste clearance:'), paste)),
    ),
    size: [988, 604],
    apply() {
      const p = parsePaste(paste.value, units);
      if (!p) return `Solder paste clearance: 無效的值「${paste.value}」`;
      const before = st.clone();
      const num = (u: UnitCtrl, k: string): number => (u.changed && u.value !== null ? round6(u.value) : st.num(k, 0));
      if (!st.child('pad_to_mask_clearance') && !st.child('stackup')) st.items.splice(1, 0, list('pad_to_mask_clearance', 0));
      st.set('pad_to_mask_clearance', [num(expansion, 'pad_to_mask_clearance')], ['stackup']);
      const opt = (k: string, v: number, after: string[]): void => {
        if (v) st.set(k, [v], after);
        else st.removeChild(k);
      };
      opt('solder_mask_min_width', num(web, 'solder_mask_min_width'), ['pad_to_mask_clearance']);
      opt('pad_to_paste_clearance', p.abs, ['solder_mask_min_width', 'pad_to_mask_clearance']);
      opt('pad_to_paste_clearance_ratio', p.ratio, ['pad_to_paste_clearance', 'solder_mask_min_width', 'pad_to_mask_clearance']);
      st.set('allow_soldermask_bridges_in_footprints', [sym(bridges.value ? 'yes' : 'no')], ['pad_to_paste_clearance_ratio', 'pad_to_paste_clearance', 'solder_mask_min_width', 'pad_to_mask_clearance']);
      const t = list('tenting', list('front', sym(front.value ? 'yes' : 'no')), list('back', sym(back.value ? 'yes' : 'no')));
      const ti = st.items.findIndex((x, k) => k > 0 && isList(x) && x.head === 'tenting');
      if (ti > 0) st.items[ti] = t;
      else st.set('tenting', t.items.slice(1), ['allow_soldermask_bridges_in_footprints']);
      if (!serializeEq(before, st)) ctx.touch('setup');
      if (toCopper.changed && toCopper.value !== null) ctx.set('board.design_settings.rules', { ...rules, solder_mask_to_copper_clearance: round6(toCopper.value) });
    },
  };
}

/** 兩個節點的內容一樣嗎（setup 有沒有真的改）。 */
function serializeEq(a: SList, b: SList): boolean {
  const flat = (n: SList): string => n.items.map((x) => (isList(x) ? `(${flat(x)})` : typeof x === 'object' ? String((x as { text?: string }).text) : JSON.stringify(x))).join(' ');
  return flat(a) === flat(b);
}

// ── Zone Hatch Offsets ────────────────────────────────────────────

export function hatchPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const units = d.units();
  const m = stackModel(ctx);
  const grid = h('div', { class: 'bs-hatch-grid', role: 'grid' });
  const render = (): void => {
    grid.replaceChildren(h('div', { class: 'bs-sg-head' }, 'Layer'), h('div', { class: 'bs-sg-head' }, 'Offset X'), h('div', { class: 'bs-sg-head' }, 'Offset Y'));
    for (const r of m.copper()) {
      const cur = m.hatch.get(r.canon) ?? [0, 0];
      const cell = (k: 0 | 1) =>
        textField(
          d,
          lenText(cur[k], units),
          (v) => {
            const mm = parseLen(v, units);
            const o = m.hatch.get(r.canon) ?? [0, 0];
            o[k] = mm === null ? o[k] : round6(mm);
            m.hatch.set(r.canon, o);
          },
          'bs-cell bs-hatch-cell',
        );
      // KiCad：層的配色方塊（F.Cu 紅、B.Cu 藍），不是疊層頁的銅色（rec-pcb20 hatch）
      const chip = h('span', { class: 'bs-layer-chip' });
      chip.style.background = ctx.layerColor(r.canon) ?? '#c83434';
      grid.append(h('div', { class: 'bs-sg-layer' }, chip, r.name), cell(0), cell(1));
    }
  };
  render();
  m.onChange(render);
  return {
    el: h('div', { class: 'bs-page' }, bsSection('Zone Hatched Fill Offsets', grid)),
    shown() {
      // KiCad：打開這頁按 OK 就寫出疊層與 (zone_defaults)（rec-pcb21 hatchonly）
      m.writeStack = true;
    },
  };
}
