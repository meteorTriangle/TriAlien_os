// 封裝編輯器的偏好設定頁（D14-3）：Editing Options、Graphics Defaults、Footprint Defaults。
// 版面、預設值與下拉選項照 KiCad 10.0.8 的錄製（kicad10/dialogs/preferences/fp-editing*.txt、fp-gfxdefaults*.txt、fp-fpdefaults*.txt
// 與同一次錄製的截圖）；KiCad 的偏好設定是全域的，從專案管理員或其他編輯器開啟也能改，所以頁面放在 kicad-ui。
import type { Settings } from '@webos/settings';
import type { FormSpec, FormStore } from './form-page';
import { formStore } from './form-page';
import { el } from './popup';
import type { PrefsPageSpec } from './preferences';

// ───────────── Editing Options ─────────────

export const FP_EDITING_SPEC: FormSpec = {
  columns: [
    [
      {
        title: 'Editing Options',
        fields: [
          { kind: 'check', key: 'constrain', label: 'Constrain actions to H, V, 45 degrees', default: true },
          { kind: 'number', key: 'rotateStep', label: 'Step for rotate commands:', unit: '°', default: 90, min: 0.1, max: 360 },
          {
            kind: 'select',
            key: 'arcMode',
            label: 'Arc editing mode:',
            default: 'center',
            options: [
              { value: 'center', label: 'Keep center, adjust radius' },
              { value: 'endpoints', label: 'Keep endpoints or direction of starting point' },
              { value: 'radius', label: 'Keep center and radius, adjust endpoints' },
            ],
          },
        ],
      },
      {
        title: 'Left Click Mouse Commands',
        fields: [
          {
            kind: 'info',
            label: 'Left click (and drag) actions depend on 2 modifier keys: Shift and Ctrl',
            rows: [
              ['Click:', 'Select item(s)'],
              ['Long Click:', 'Clarify selection from menu'],
              ['Shift:', 'Add item(s) to selection'],
              ['Ctrl+Shift:', 'Remove item(s) from selection'],
              ['Ctrl:', 'Toggle selection'],
            ],
          },
        ],
      },
    ],
    [
      {
        title: 'Magnetic Points',
        fields: [
          { kind: 'check', key: 'magneticPads', label: 'Magnetic pads', default: true, disabled: 'Magnetic snapping to pads is not implemented yet.' },
          { kind: 'check', key: 'magneticGraphics', label: 'Magnetic graphics', default: true, disabled: 'Magnetic snapping to graphics is not implemented yet.' },
        ],
      },
    ],
  ],
};

// ───────────── Graphics Defaults ─────────────

/** Graphics Defaults 表的一列（Silk／Copper／Edge Cuts／Courtyards／Fab／Other）。 */
export interface LayerClassDefaults {
  /** Line Thickness（mm）。 */
  lineWidth: number;
  textWidth: number;
  textHeight: number;
  textThickness: number;
  italic: boolean;
}

export type LayerClass = 'silk' | 'copper' | 'edge' | 'courtyard' | 'fab' | 'other';

export interface DimensionDefaults {
  /** `auto`（Automatic）、`in`（Inches）、`mils`（Mils）、`mm`（Millimeters）。 */
  units: 'auto' | 'in' | 'mils' | 'mm';
  /** 0 = `1234`，1 = `1234 mm`，2 = `1234 (mm)`。 */
  format: 0 | 1 | 2;
  precision: 0 | 1 | 2 | 3 | 4 | 5;
  suppressZeroes: boolean;
  /** `outside`／`inline`。 */
  textPosition: 'outside' | 'inline';
  keepTextAligned: boolean;
  arrowLength: number;
  extensionOffset: number;
}

export interface GraphicDefaults {
  classes: Record<LayerClass, LayerClassDefaults>;
  dimension: DimensionDefaults;
}

/** 表格列的順序與名稱；Edge Cuts 與 Courtyards 沒有文字欄（頁面上灰掉）。 */
export const GRAPHIC_ROWS: readonly { key: LayerClass; label: string; text: boolean }[] = [
  { key: 'silk', label: 'Silk Layers', text: true },
  { key: 'copper', label: 'Copper Layers', text: true },
  { key: 'edge', label: 'Edge Cuts', text: false },
  { key: 'courtyard', label: 'Courtyards', text: false },
  { key: 'fab', label: 'Fab Layers', text: true },
  { key: 'other', label: 'Other Layers', text: true },
];

/** KiCad 10.0.8 的預設值（沒改過的頁面）。 */
export const DEFAULT_GRAPHIC_DEFAULTS: GraphicDefaults = {
  classes: {
    silk: { lineWidth: 0.1, textWidth: 1, textHeight: 1, textThickness: 0.1, italic: false },
    copper: { lineWidth: 0.2, textWidth: 1.5, textHeight: 1.5, textThickness: 0.3, italic: false },
    edge: { lineWidth: 0.05, textWidth: 1, textHeight: 1, textThickness: 0.15, italic: false },
    courtyard: { lineWidth: 0.05, textWidth: 1, textHeight: 1, textThickness: 0.15, italic: false },
    fab: { lineWidth: 0.1, textWidth: 1, textHeight: 1, textThickness: 0.15, italic: false },
    other: { lineWidth: 0.1, textWidth: 1, textHeight: 1, textThickness: 0.15, italic: false },
  },
  dimension: { units: 'auto', format: 0, precision: 4, suppressZeroes: true, textPosition: 'outside', keepTextAligned: true, arrowLength: 1.27, extensionOffset: 0.5 },
};

const num = (v: unknown, d: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

export function normalizeGraphicDefaults(raw: unknown): GraphicDefaults {
  const o = rec(raw);
  const classes = rec(o.classes);
  const d = DEFAULT_GRAPHIC_DEFAULTS;
  const out: GraphicDefaults = { classes: {} as GraphicDefaults['classes'], dimension: { ...d.dimension } };
  for (const { key } of GRAPHIC_ROWS) {
    const c = rec(classes[key]);
    const dd = d.classes[key];
    out.classes[key] = {
      lineWidth: num(c.lineWidth, dd.lineWidth, 0, 100),
      textWidth: num(c.textWidth, dd.textWidth, 0.001, 100),
      textHeight: num(c.textHeight, dd.textHeight, 0.001, 100),
      textThickness: num(c.textThickness, dd.textThickness, 0, 100),
      italic: typeof c.italic === 'boolean' ? c.italic : dd.italic,
    };
  }
  const m = rec(o.dimension);
  const dm = out.dimension;
  if (m.units === 'auto' || m.units === 'in' || m.units === 'mils' || m.units === 'mm') dm.units = m.units;
  if (m.format === 0 || m.format === 1 || m.format === 2) dm.format = m.format;
  if (typeof m.precision === 'number' && Number.isInteger(m.precision) && m.precision >= 0 && m.precision <= 5) dm.precision = m.precision as DimensionDefaults['precision'];
  if (typeof m.suppressZeroes === 'boolean') dm.suppressZeroes = m.suppressZeroes;
  if (m.textPosition === 'outside' || m.textPosition === 'inline') dm.textPosition = m.textPosition;
  if (typeof m.keepTextAligned === 'boolean') dm.keepTextAligned = m.keepTextAligned;
  dm.arrowLength = num(m.arrowLength, dm.arrowLength, 0, 1000);
  dm.extensionOffset = num(m.extensionOffset, dm.extensionOffset, 0, 1000);
  return out;
}

export interface JsonStore<T> {
  get(): T;
  set(v: T): void;
}

const jsonStores = new WeakMap<Settings, Map<string, JsonStore<unknown>>>();

function jsonStore<T>(settings: Settings, name: string, normalize: (raw: unknown) => T): JsonStore<T> {
  let m = jsonStores.get(settings);
  if (!m) jsonStores.set(settings, (m = new Map()));
  let s = m.get(name) as JsonStore<T> | undefined;
  if (!s) {
    const key = settings.define(name, { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = { get: () => normalize(settings.get(key)), set: (v) => settings.set(key, JSON.parse(JSON.stringify(normalize(v))) as Record<string, unknown>) };
    m.set(name, s as JsonStore<unknown>);
  }
  return s;
}

export const graphicDefaultsStore = (settings: Settings): JsonStore<GraphicDefaults> => jsonStore(settings, 'kicad.fp.graphics', normalizeGraphicDefaults);
export const fpEditingStore = (settings: Settings): FormStore => formStore(settings, 'kicad.fp.editing', FP_EDITING_SPEC);

const mm = (v: number): string => `${Number(v.toFixed(6))} mm`;
/** 欄位文字 → mm（容許數字後面接 `mm`；不合法回傳 null）。 */
export function parseMm(text: string): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(mm)?\s*$/i.exec(text);
  return m ? Number(m[1]) : null;
}

/** Graphics Defaults 頁：上面 Default Properties for New Graphic Items 的表格，下面 Default Properties for New Dimension Objects。 */
export function graphicsDefaultsPage(initial: GraphicDefaults): { el: HTMLElement; value(): GraphicDefaults; reset(): void } {
  let st = normalizeGraphicDefaults(initial);
  const root = el('div', 'kui-form kui-fpgfx');
  const render = (): void => {
    root.replaceChildren();
    root.append(el('div', 'kui-form-title', 'Default Properties for New Graphic Items'));
    const table = el('table', 'kui-fpgfx-table');
    const head = el('tr', '');
    for (const h of ['', 'Line Thickness', 'Text Width', 'Text Height', 'Text Thickness', 'Italic']) head.append(el('th', '', h));
    table.append(head);
    for (const row of GRAPHIC_ROWS) {
      const tr = el('tr', '');
      tr.append(el('th', '', row.label));
      const c = st.classes[row.key];
      const field = (k: 'lineWidth' | 'textWidth' | 'textHeight' | 'textThickness', enabled: boolean): HTMLElement => {
        const td = el('td', enabled ? '' : 'kui-fpgfx-off');
        if (!enabled) return td;
        const i = el('input', 'kui-fpgfx-cell');
        i.type = 'text';
        i.name = `${row.key}.${k}`;
        i.value = mm(c[k]);
        i.addEventListener('change', () => {
          const v = parseMm(i.value);
          if (v !== null && v >= 0) c[k] = v;
          i.value = mm(c[k]);
        });
        td.append(i);
        return td;
      };
      tr.append(field('lineWidth', true), field('textWidth', row.text), field('textHeight', row.text), field('textThickness', row.text));
      const italic = el('td', row.text ? '' : 'kui-fpgfx-off');
      if (row.text) {
        const i = el('input', '');
        i.type = 'checkbox';
        i.name = `${row.key}.italic`;
        i.checked = c.italic;
        i.addEventListener('change', () => (c.italic = i.checked));
        italic.append(i);
      }
      tr.append(italic);
      table.append(tr);
    }
    root.append(table, el('div', 'kui-form-title', 'Default Properties for New Dimension Objects'));
    const d = st.dimension;
    const select = <T extends string | number>(label: string, name: string, options: readonly [T, string][], cur: T, set: (v: T) => void): HTMLElement => {
      const r = el('label', 'kui-form-row');
      const s = el('select', '');
      s.name = name;
      for (const [v, l] of options) {
        const o = el('option', '', l);
        o.value = String(v);
        s.append(o);
      }
      s.value = String(cur);
      s.addEventListener('change', () => set((typeof cur === 'number' ? Number(s.value) : s.value) as T));
      r.append(el('span', 'kui-form-lead', label), s);
      return r;
    };
    const check = (label: string, name: string, cur: boolean, set: (v: boolean) => void): HTMLElement => {
      const r = el('label', 'kui-form-row kui-form-check');
      const i = el('input', '');
      i.type = 'checkbox';
      i.name = name;
      i.checked = cur;
      i.addEventListener('change', () => set(i.checked));
      r.append(i, el('span', '', label));
      return r;
    };
    const length = (label: string, name: string, cur: number, set: (v: number) => void): HTMLElement => {
      const r = el('label', 'kui-form-row');
      const i = el('input', 'kui-fpgfx-cell');
      i.type = 'text';
      i.name = name;
      i.value = String(cur);
      i.addEventListener('change', () => {
        const v = parseMm(i.value);
        if (v !== null && v >= 0) set(v);
        i.value = String(Number(d[name === 'arrowLength' ? 'arrowLength' : 'extensionOffset']));
      });
      r.append(el('span', 'kui-form-lead', label), i, el('span', '', 'mm'));
      return r;
    };
    root.append(
      select('Units:', 'units', [['in', 'Inches'], ['mils', 'Mils'], ['mm', 'Millimeters'], ['auto', 'Automatic']] as const, d.units, (v) => (d.units = v)),
      select('Units format:', 'format', [[0, '1234'], [1, '1234 mm'], [2, '1234 (mm)']] as const, d.format, (v) => (d.format = v)),
      select('Precision:', 'precision', [[0, '0'], [1, '0.0'], [2, '0.00'], [3, '0.000'], [4, '0.0000'], [5, '0.00000']] as const, d.precision, (v) => (d.precision = v)),
      check('Suppress trailing zeroes', 'suppressZeroes', d.suppressZeroes, (v) => (d.suppressZeroes = v)),
      select('Text position:', 'textPosition', [['outside', 'Outside'], ['inline', 'Inline']] as const, d.textPosition, (v) => (d.textPosition = v)),
      check('Keep text aligned', 'keepTextAligned', d.keepTextAligned, (v) => (d.keepTextAligned = v)),
      length('Arrow length:', 'arrowLength', d.arrowLength, (v) => (d.arrowLength = v)),
      length('Extension line offset:', 'extensionOffset', d.extensionOffset, (v) => (d.extensionOffset = v)),
    );
  };
  render();
  return {
    el: root,
    value: () => normalizeGraphicDefaults(st),
    reset: () => {
      st = normalizeGraphicDefaults(DEFAULT_GRAPHIC_DEFAULTS);
      render();
    },
  };
}

export function graphicsDefaultsPageSpec(store: JsonStore<GraphicDefaults>): PrefsPageSpec {
  return {
    create() {
      const p = graphicsDefaultsPage(store.get());
      return { el: p.el, reset: p.reset, commit: () => store.set(p.value()) };
    },
  };
}

// ───────────── Footprint Defaults ─────────────

export interface FpFieldDefault {
  show: boolean;
  layer: string;
}

export interface FpTextItem {
  text: string;
  layer: string;
}

export interface FootprintDefaults {
  reference: FpFieldDefault;
  value: FpFieldDefault & { text: string };
  /** Default Text Items for New Footprints（預設一項 `${REFERENCE}` 在 F.Fab）。 */
  textItems: FpTextItem[];
}

export const DEFAULT_FOOTPRINT_DEFAULTS: FootprintDefaults = {
  reference: { show: true, layer: 'F.SilkS' },
  value: { text: '', show: true, layer: 'F.Fab' },
  textItems: [{ text: '${REFERENCE}', layer: 'F.Fab' }],
};

/** 面板上下拉清單用的層（實際的層 id → 顯示名稱）。 */
export const FP_DEFAULT_LAYERS: readonly (readonly [string, string])[] = [
  ['F.SilkS', 'F.Silkscreen'],
  ['B.SilkS', 'B.Silkscreen'],
  ['F.Fab', 'F.Fab'],
  ['B.Fab', 'B.Fab'],
  ['F.CrtYd', 'F.Courtyard'],
  ['B.CrtYd', 'B.Courtyard'],
  ['F.Cu', 'F.Cu'],
  ['B.Cu', 'B.Cu'],
  ['Cmts.User', 'User.Comments'],
  ['Dwgs.User', 'User.Drawings'],
];

export function normalizeFootprintDefaults(raw: unknown): FootprintDefaults {
  const o = rec(raw);
  const d = DEFAULT_FOOTPRINT_DEFAULTS;
  const layer = (v: unknown, def: string): string => (typeof v === 'string' && FP_DEFAULT_LAYERS.some(([id]) => id === v) ? v : def);
  const r = rec(o.reference);
  const v = rec(o.value);
  const items = Array.isArray(o.textItems) ? o.textItems : null;
  return {
    reference: { show: typeof r.show === 'boolean' ? r.show : d.reference.show, layer: layer(r.layer, d.reference.layer) },
    value: { text: typeof v.text === 'string' ? v.text : d.value.text, show: typeof v.show === 'boolean' ? v.show : d.value.show, layer: layer(v.layer, d.value.layer) },
    textItems: items
      ? items.flatMap((x) => {
          const t = rec(x);
          return typeof t.text === 'string' ? [{ text: t.text, layer: layer(t.layer, 'F.Fab') }] : [];
        })
      : d.textItems.map((x) => ({ ...x })),
  };
}

export const footprintDefaultsStore = (settings: Settings): JsonStore<FootprintDefaults> => jsonStore(settings, 'kicad.fp.defaults', normalizeFootprintDefaults);

/** Footprint Defaults 頁：新封裝的欄位（Reference 的文字固定是 REF**）與預設文字項目（＋ 新增、垃圾桶刪除）。 */
export function footprintDefaultsPage(initial: FootprintDefaults): { el: HTMLElement; value(): FootprintDefaults; reset(): void } {
  let st = normalizeFootprintDefaults(initial);
  const root = el('div', 'kui-form kui-fpdef');
  const layerSelect = (cur: string, set: (v: string) => void, name: string): HTMLSelectElement => {
    const s = el('select', '');
    s.name = name;
    for (const [id, label] of FP_DEFAULT_LAYERS) {
      const o = el('option', '', label);
      o.value = id;
      s.append(o);
    }
    s.value = cur;
    s.addEventListener('change', () => set(s.value));
    return s;
  };
  const render = (): void => {
    root.replaceChildren();
    root.append(el('div', 'kui-form-title', 'Default Field Properties for New Footprints'));
    const fields = el('table', 'kui-fpgfx-table');
    const head = el('tr', '');
    for (const h of ['', 'Value', 'Show', 'Layer']) head.append(el('th', '', h));
    fields.append(head);
    const show = (cur: boolean, set: (v: boolean) => void, name: string): HTMLElement => {
      const td = el('td', '');
      const i = el('input', '');
      i.type = 'checkbox';
      i.name = name;
      i.checked = cur;
      i.addEventListener('change', () => set(i.checked));
      td.append(i);
      return td;
    };
    const ref = el('tr', '');
    const refText = el('td', 'kui-fpgfx-off', 'REF**');
    ref.append(el('th', '', 'Reference designator'), refText, show(st.reference.show, (v) => (st.reference.show = v), 'reference.show'), el('td', '', ''));
    ref.lastElementChild!.append(layerSelect(st.reference.layer, (v) => (st.reference.layer = v), 'reference.layer'));
    const val = el('tr', '');
    const valText = el('td', '');
    const valInput = el('input', 'kui-fpgfx-cell');
    valInput.type = 'text';
    valInput.name = 'value.text';
    valInput.value = st.value.text;
    valInput.addEventListener('change', () => (st.value.text = valInput.value));
    valText.append(valInput);
    val.append(el('th', '', 'Value'), valText, show(st.value.show, (v) => (st.value.show = v), 'value.show'), el('td', '', ''));
    val.lastElementChild!.append(layerSelect(st.value.layer, (v) => (st.value.layer = v), 'value.layer'));
    fields.append(ref, val);
    root.append(fields, el('div', 'kui-form-title', 'Default Text Items for New Footprints'));
    const items = el('table', 'kui-fpgfx-table');
    const ih = el('tr', '');
    for (const h of ['Text Items', 'Layer']) ih.append(el('th', '', h));
    items.append(ih);
    st.textItems.forEach((it, idx) => {
      const tr = el('tr', '');
      const td = el('td', '');
      const i = el('input', 'kui-fpgfx-cell');
      i.type = 'text';
      i.name = `item.${idx}.text`;
      i.value = it.text;
      i.addEventListener('change', () => (it.text = i.value));
      td.append(i);
      const ld = el('td', '');
      ld.append(layerSelect(it.layer, (v) => (it.layer = v), `item.${idx}.layer`));
      const del = el('button', 'kui-fpdef-del', '🗑');
      del.type = 'button';
      del.title = 'Delete text item';
      del.addEventListener('click', () => {
        st.textItems.splice(idx, 1);
        render();
      });
      ld.append(del);
      tr.append(td, ld);
      items.append(tr);
    });
    const add = el('button', 'kui-fpdef-add', '+');
    add.type = 'button';
    add.title = 'Add text item';
    add.addEventListener('click', () => {
      st.textItems.push({ text: '', layer: 'F.Fab' });
      render();
    });
    root.append(items, add);
  };
  render();
  return {
    el: root,
    value: () => normalizeFootprintDefaults(st),
    reset: () => {
      st = normalizeFootprintDefaults(DEFAULT_FOOTPRINT_DEFAULTS);
      render();
    },
  };
}

export function footprintDefaultsPageSpec(store: JsonStore<FootprintDefaults>): PrefsPageSpec {
  return {
    create() {
      const p = footprintDefaultsPage(store.get());
      return { el: p.el, reset: p.reset, commit: () => store.set(p.value()) };
    },
  };
}
