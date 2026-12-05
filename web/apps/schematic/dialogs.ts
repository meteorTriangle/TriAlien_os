// 原理圖的屬性對話框（KiCad 的 Properties…／E）。每個對話框的標題、欄位、順序、選項與按鈕照 KiCad 10.0.8 的錄製
// （scripts/kicad10-ui/dialogs/：AT-SPI 讀出的控制項＋截圖，D12A-41～D12A-43）。對話框框架在 kicad-ui/dialog.ts。
// 只寫回使用者改過的值（沒改的欄位保持檔案原樣）；按 OK 時所有修改是一個復原步驟。
import { SList, Sym, effectsNode, getAt, isHidden, list, readPts, setAt, sym, unitLetters, yesNo, type SchematicDoc } from '@webos/eda-core';
import { attributeOn, type SchAttribute, type SchEditor } from '@webos/sch-tools';
import {
  CheckCtrl,
  ChoiceCtrl,
  ColorCtrl,
  ComboCtrl,
  FieldsGrid,
  KiDialog,
  RadioCtrl,
  TEXT_ICONS,
  TextCtrl,
  ToggleCtrl,
  UnitCtrl,
  formGrid,
  hbox,
  toolRow,
  hint,
  kdButton,
  kdLabel as label,
  lineStyleIcon,
  linkButton,
  notebook,
  spacer,
  staticBox,
  toggleSeparator,
  vbox,
  type FieldRow,
  type LengthUnits,
} from '@webos/kicad-ui';
import { colorNode, colorOf, LINE_STYLES, readTextStyle, round6, setStroke, writeTextStyle } from '../shared/kicad-props';
import { bodyStyleOf, symbolUnits } from './model';
import { setOrientation } from './props';

const UNSUPPORTED = '尚未支援';

export interface DialogContext {
  ed: SchEditor;
  doc: SchematicDoc;
  units: () => LengthUnits;
  /** 改完之後通知（重畫、更新面板）。 */
  changed(): void;
  /** 標籤名稱的下拉清單（KiCad：這張圖中已有的標籤名稱）。 */
  labelNames?(): string[];
  /** 圖紙的階層路徑（Sheet Properties 下方的 Hierarchical path）。 */
  sheetPath?(sheet: SList): string;
  /** 圖紙在目前實例下的頁碼。 */
  sheetPage?(sheet: SList): string;
  /** Syntax help 的說明視窗。 */
  syntaxHelp?(): void;
  /** Symbol Properties 的 Edit Symbol...／Edit Library Symbol... 按鈕。 */
  editLibSymbol?(symbol: SList): void;
}

// ───────────── 共用 ─────────────

const same = <T>(vals: readonly T[]): T | null => (vals.length > 0 && vals.every((v) => v === vals[0]) ? vals[0]! : null);

/** KiCad 對話框的線型選項（Wire & Bus 多一個 Default，放在最後）。 */
const LINE_STYLE_NAMES = ['Solid', 'Dashed', 'Dotted', 'Dash-Dot', 'Dash-Dot-Dot'] as const;
const WIRE_STYLE_NAMES = [...LINE_STYLE_NAMES, 'Default'] as const;
type StyleName = (typeof WIRE_STYLE_NAMES)[number];

const widthOf = (n: SList): number => n.child('stroke')?.num('width', 0) ?? 0;
function styleOf(n: SList, fallback: StyleName): StyleName {
  const t = n.child('stroke')?.text('type') ?? 'default';
  if (t === 'default') return fallback;
  return (LINE_STYLES.find(([, f]) => f === t)?.[0] as StyleName | undefined) ?? fallback;
}
const styleFile = (name: string): string => LINE_STYLES.find(([n]) => n === name)?.[1] ?? 'default';
const styleIcon = (v: string) => lineStyleIcon(v);

/** 欄位跨多欄（formGrid 中的 grid-column）。 */
function span<T extends HTMLElement>(e: T, from: number, to: number): T {
  e.style.gridColumn = `${from} / ${to}`;
  return e;
}

/** 對話框按 OK 時套用：一個復原步驟、改完通知。 */
async function run(d: KiDialog, c: DialogContext, title: string, apply: () => void): Promise<boolean> {
  const ok = await d.show();
  if (!ok) return false;
  c.ed.tx(title, apply);
  c.changed();
  return true;
}

// ───────────── 對話框的選擇 ─────────────

type Kind = 'wire-bus' | 'junction' | 'line' | 'graphic' | 'label' | 'directive' | 'text' | 'text_box' | 'sheet' | 'symbol';

function kindOf(n: SList): Kind | null {
  switch (n.head) {
    case 'wire':
    case 'bus':
    case 'bus_entry':
      return 'wire-bus';
    case 'junction':
      return 'junction';
    case 'polyline':
      return readPts(n.child('pts')).length === 2 ? 'line' : 'graphic';
    case 'rectangle':
    case 'circle':
    case 'arc':
    case 'bezier':
      return 'graphic';
    case 'label':
    case 'global_label':
    case 'hierarchical_label':
      return 'label';
    case 'netclass_flag':
      return 'directive';
    case 'text':
      return 'text';
    case 'text_box':
      return 'text_box';
    case 'sheet':
      return 'sheet';
    case 'symbol':
      return 'symbol';
    default:
      return null;
  }
}

/**
 * 選取的物件用哪個屬性對話框（KiCad：導線、匯流排、wire entry、接點一起選時是 Wire & Bus Properties；
 * 只有接點時是 Junction Properties；其他物件只能單選）。沒有對應的對話框時 null。
 */
export function dialogKind(nodes: readonly SList[]): Kind | null {
  const kinds = nodes.map(kindOf);
  if (kinds.length === 0 || kinds.some((k) => k === null)) return null;
  if (kinds.every((k) => k === 'junction')) return 'junction';
  if (kinds.every((k) => k === 'wire-bus' || k === 'junction')) return 'wire-bus';
  if (kinds.every((k) => k === 'line')) return 'line';
  return kinds.length === 1 ? kinds[0]! : null;
}

/** 開啟選取物件的屬性對話框；按 OK 並套用時 true。沒有對應的對話框時 null。 */
export function editProperties(nodes: readonly SList[], c: DialogContext): Promise<boolean> | null {
  const k = dialogKind(nodes);
  const n = nodes[0]!;
  switch (k) {
    case 'wire-bus':
      return wireBusDialog(nodes, c);
    case 'junction':
      return junctionDialog(nodes, c);
    case 'line':
      return lineDialog(nodes, c);
    case 'graphic':
      return graphicDialog(n, c);
    case 'label':
      return labelDialog(n, c);
    case 'directive':
      return directiveDialog(n, c);
    case 'text':
    case 'text_box':
      return textDialog(n, c);
    case 'sheet':
      return sheetDialog(n, c);
    case 'symbol':
      return symbolDialog(n, c);
    default:
      return null;
  }
}

// ───────────── Wire & Bus Properties ─────────────

function wireBusDialog(nodes: readonly SList[], c: DialogContext): Promise<boolean> {
  const lines = nodes.filter((n) => n.head !== 'junction');
  const juncs = nodes.filter((n) => n.head === 'junction');
  const d = new KiDialog({
    title: 'Wire & Bus Properties',
    units: c.units,
    className: 'kd-wire',
    extraButtons: [
      {
        label: 'Default',
        onClick: () => {
          width.setValue(0);
          color.setValue('');
          style.setValue('Default');
          if (juncs.length) junction.setValue(0);
        },
      },
    ],
  });
  const width = new UnitCtrl(d, same(lines.map(widthOf)));
  const color = new ColorCtrl(d, same(lines.map((n) => colorOf(n.child('stroke')))));
  const style = new ChoiceCtrl<StyleName>(d, WIRE_STYLE_NAMES, same(lines.map((n) => styleOf(n, 'Default'))), { icon: styleIcon });
  const junction = new UnitCtrl(d, juncs.length ? same(juncs.map((j) => j.num('diameter', 0))) : null, { label: 'Junction size:' });
  if (!juncs.length) junction.disabled = true;
  d.body.append(
    formGrid('auto 146px auto auto auto', label('Wire/bus width:'), width.el, width.unitEl, label('Color:'), color.el, label('Style:'), span(style.el, 2, 6), junction.labelEl, junction.el, junction.unitEl),
    vbox(hint("Set width to 0 to use netclass's wire/bus widths."), hint('Clear color to use Schematic Editor colors.')),
  );
  return run(d, c, 'Wire & Bus Properties', () => {
    c.ed.ed.edit('edit wire & bus properties', [...nodes], () => {
      for (const n of lines) {
        if (width.changed && width.value !== null) setStroke(n, 'width', round6(Math.max(0, width.value)));
        if (style.value !== null && style.value !== styleOf(n, 'Default')) setStroke(n, 'type', styleFile(style.value));
        if (color.value !== null && color.value !== colorOf(n.child('stroke'))) setStroke(n, 'color', colorNode(color.value));
      }
      for (const j of juncs) if (junction.changed && junction.value !== null) j.set('diameter', [round6(Math.max(0, junction.value))], ['at']);
    });
  });
}

// ───────────── Junction Properties ─────────────

function junctionDialog(nodes: readonly SList[], c: DialogContext): Promise<boolean> {
  const d = new KiDialog({
    title: 'Junction Properties',
    units: c.units,
    extraButtons: [{ label: 'Default', onClick: () => (diameter.setValue(0), color.setValue('')) }],
  });
  const diameter = new UnitCtrl(d, same(nodes.map((j) => j.num('diameter', 0))));
  diameter.el.style.width = '195px';
  const color = new ColorCtrl(d, same(nodes.map((j) => colorOf(j))));
  d.body.append(
    formGrid('auto auto auto', label('Diameter:'), diameter.el, diameter.unitEl, label('Color:'), span(hbox(color.el), 2, 4)),
    vbox(hint("Set diameter to 0 to use schematic's junction dot\nsize."), hint('Clear color to use Schematic Editor colors.')),
  );
  return run(d, c, 'Junction Properties', () => {
    c.ed.ed.edit('edit junction properties', [...nodes], () => {
      for (const j of nodes) {
        if (diameter.changed && diameter.value !== null) j.set('diameter', [round6(Math.max(0, diameter.value))], ['at']);
        if (color.value !== null && color.value !== colorOf(j)) j.set('color', colorNode(color.value).items.slice(1), ['diameter']);
      }
    });
  });
}

// ───────────── Line Properties（圖形線段） ─────────────

function lineDialog(nodes: readonly SList[], c: DialogContext): Promise<boolean> {
  const d = new KiDialog({
    title: 'Line Properties',
    units: c.units,
    extraButtons: [{ label: 'Default', onClick: () => (width.setValue(0), color.setValue(''), style.setValue('Solid')) }],
  });
  const width = new UnitCtrl(d, same(nodes.map(widthOf)));
  width.el.style.width = '146px';
  const color = new ColorCtrl(d, same(nodes.map((n) => colorOf(n.child('stroke')))));
  const style = new ChoiceCtrl(d, LINE_STYLE_NAMES, same(nodes.map((n) => styleOf(n, 'Solid'))) as (typeof LINE_STYLE_NAMES)[number] | null, { icon: styleIcon });
  d.body.append(
    formGrid('auto auto auto auto auto', label('Width:'), width.el, width.unitEl, label('Color:'), color.el, label('Style:'), span(style.el, 2, 6)),
    vbox(hint("Set width to 0 to use schematic's default line width."), hint('Clear color to use Schematic Editor colors.')),
  );
  return run(d, c, 'Line Properties', () => {
    c.ed.ed.edit('edit line properties', [...nodes], () => {
      for (const n of nodes) {
        if (width.changed && width.value !== null) setStroke(n, 'width', round6(Math.max(0, width.value)));
        if (style.value !== null && style.value !== styleOf(n, 'Solid')) setStroke(n, 'type', styleFile(style.value));
        if (color.value !== null && color.value !== colorOf(n.child('stroke'))) setStroke(n, 'color', colorNode(color.value));
      }
    });
  });
}

// ───────────── Graphic Properties（矩形、圓、弧、多邊形、曲線） ─────────────

/** 填色：對話框選項 ↔ 檔案的 `(fill (type …))`。 */
const FILL_TYPES: readonly [string, string][] = [
  ['None', 'none'],
  ['Solid', 'color'],
  ['Hatch', 'hatch'],
  ['Reverse Hatch', 'reverse_hatch'],
  ['Cross-hatch', 'cross_hatch'],
];

function fillName(n: SList): string {
  const t = n.child('fill')?.text('type') ?? 'none';
  // 符號庫的 outline／background 填色在原理圖對話框顯示為 Solid
  if (t === 'outline' || t === 'background') return 'Solid';
  return FILL_TYPES.find(([, f]) => f === t)?.[0] ?? 'None';
}

function graphicDialog(n: SList, c: DialogContext): Promise<boolean> {
  const d = new KiDialog({ title: 'Graphic Properties', units: c.units });
  const border = new CheckCtrl(d, 'Border', widthOf(n) >= 0);
  border.disabled = true;
  border.el.title = UNSUPPORTED;
  const width = new UnitCtrl(d, Math.max(0, widthOf(n)));
  const color = new ColorCtrl(d, colorOf(n.child('stroke')));
  const style = new ChoiceCtrl(d, LINE_STYLE_NAMES, styleOf(n, 'Solid') as (typeof LINE_STYLE_NAMES)[number], { icon: styleIcon });
  const fill = new ChoiceCtrl(d, FILL_TYPES.map(([x]) => x), fillName(n));
  const fillColor = new ColorCtrl(d, colorOf(n.child('fill')));
  const fillColorLabel = label('Fill color:');
  const syncFill = () => {
    const off = fill.value === 'None';
    fillColor.disabled = off;
    fillColorLabel.classList.toggle('disabled', off);
  };
  fill.onChange(syncFill);
  syncFill();
  d.body.append(
    hbox(
      vbox(border.el, formGrid('auto 121px auto auto auto', label('Width:'), width.el, width.unitEl, label('Color:'), color.el, label('Style:'), span(style.el, 2, 6)), hint("Set border width to 0 to use schematic's default\nline width.")),
      spacer(),
      vbox(formGrid('auto 207px', label('Fill:'), fill.el, fillColorLabel, hbox(fillColor.el)), hint('Clear colors to use Schematic Editor colors.')),
    ),
  );
  return run(d, c, 'Graphic Properties', () => {
    c.ed.ed.edit('edit graphic properties', n, () => {
      if (width.changed && width.value !== null) setStroke(n, 'width', round6(Math.max(0, width.value)));
      if (style.value !== null && style.value !== styleOf(n, 'Solid')) setStroke(n, 'type', styleFile(style.value));
      if (color.value !== null && color.value !== colorOf(n.child('stroke'))) setStroke(n, 'color', colorNode(color.value));
      const f = n.child('fill') ?? n.set('fill', [list('type', sym('none'))], ['stroke']);
      if (fill.value !== null && fill.value !== fillName(n)) f.set('type', [sym(FILL_TYPES.find(([x]) => x === fill.value)?.[1] ?? 'none')]);
      if (fillColor.value !== null && fillColor.value !== colorOf(f)) f.set('color', colorNode(fillColor.value).items.slice(1), ['type']);
    });
  });
}

// ───────────── 欄位表（符號、圖紙、標籤） ─────────────

const FIELD_DISPLAY: Record<string, string> = { Intersheetrefs: 'Sheet References' };
const READ_ONLY_FIELDS = new Set(['Intersheetrefs']);

export function fieldRows(owner: SList, mandatory: readonly string[]): FieldRow[] {
  const props = owner.children('property').filter((p) => !(p.argText(0) ?? '').startsWith('ki_'));
  return props.map((p) => {
    const name = p.argText(0) ?? '';
    const st = readTextStyle(p);
    return {
      name: FIELD_DISPLAY[name] ?? name,
      value: p.argText(1) ?? '',
      show: !isHidden(p),
      showName: p.flag('show_name'),
      hAlign: st.h,
      vAlign: st.v,
      italic: st.italic,
      bold: st.bold,
      mandatory: mandatory.includes(name),
      readOnly: READ_ONLY_FIELDS.has(name),
      key: p,
    };
  });
}

/** `(hide yes)`：KiCad 9 起寫在 property 下；舊檔在 effects 內（含單獨的 hide 旗標），改的時候搬到新位置。 */
function setHidden(p: SList, hide: boolean): void {
  const e = p.child('effects');
  if (e) {
    e.removeChild('hide');
    for (let i = e.items.length - 1; i >= 1; i--) {
      const x = e.items[i];
      if (x instanceof Sym && x.text === 'hide') e.items.splice(i, 1);
    }
  }
  if (hide) p.set('hide', [yesNo(true)], ['at']);
  else p.removeChild('hide');
}

/** 欄位表的修改寫回 `(property …)`：值、顯示、名稱顯示、對齊、斜體、粗體；新增、刪除、順序。 */
export function writeFields(owner: SList, before: readonly FieldRow[], after: readonly FieldRow[], setValue?: (p: SList, name: string, value: string) => void): void {
  const keep = new Set(after.map((r) => r.key));
  for (const r of before) if (!keep.has(r.key)) owner.remove(r.key as SList);
  const at = getAt(owner);
  const nodes: SList[] = [];
  for (const r of after) {
    let p = r.key as SList | undefined;
    if (!p) {
      p = list('property', r.name, r.value, list('at', round6(at.x), round6(at.y), 0), effectsNode());
      const last = owner.children('property').at(-1);
      const items = owner.items;
      items.splice(last ? items.indexOf(last) + 1 : items.length, 0, p);
      if (!r.show) setHidden(p, true);
    }
    const old = before.find((b) => b.key === p);
    const fileName = p.argText(0) ?? r.name;
    if (!r.readOnly) {
      if (!r.mandatory && old && r.name !== old.name) p.items[1] = r.name;
      if (old && r.value !== old.value) {
        if (setValue) setValue(p, fileName, r.value);
        else p.items[2] = r.value;
      }
    }
    if (old && r.show !== old.show) setHidden(p, !r.show);
    if (!old || r.showName !== old.showName) {
      if (r.showName) p.set('show_name', [yesNo(true)], ['at', 'hide']);
      else p.removeChild('show_name');
    }
    writeTextStyle(p, { h: r.hAlign, v: r.vAlign, italic: r.italic, bold: r.bold });
    nodes.push(p);
  }
  // 順序照表格
  const idx = owner.items.map((x, i) => (x instanceof SList && x.head === 'property' && nodes.includes(x) ? i : -1)).filter((i) => i >= 0);
  idx.forEach((i, k) => (owner.items[i] = nodes[k]!));
}

const fieldsChanged = (a: readonly FieldRow[], b: readonly FieldRow[]) => JSON.stringify(a.map(({ key: _k, ...r }) => r)) !== JSON.stringify(b.map(({ key: _k, ...r }) => r)) || a.some((r, i) => r.key !== b[i]?.key);

// ───────────── 文字格式列（字型、粗斜體、對齊、方向、大小、顏色） ─────────────

const FONTS = ['Default Font', 'KiCad Font'];

function fontCombo(d: KiDialog, face: string): ComboCtrl {
  const cur = face || 'Default Font';
  const ctl = new ComboCtrl(d, cur, () => (FONTS.includes(cur) ? FONTS : [...FONTS, cur]));
  ctl.input.el.style.width = '240px';
  return ctl;
}

const faceOf = (v: string | null): string | undefined => (v === null ? undefined : v === 'Default Font' ? '' : v);

function boldItalic(d: KiDialog, bold: boolean, italic: boolean): ToggleCtrl<'bold' | 'italic'> {
  return new ToggleCtrl(
    d,
    [
      { value: 'bold', icon: TEXT_ICONS.bold(), title: 'Bold' },
      { value: 'italic', icon: TEXT_ICONS.italic(), title: 'Italic' },
    ],
    [...(bold ? ['bold' as const] : []), ...(italic ? ['italic' as const] : [])],
    false,
  );
}

type Spin = 'right' | 'left' | 'up' | 'down';

/** 標籤的方向（KiCad 的 spin style）：角度與對齊。 */
function spinOf(n: SList): Spin {
  const a = ((Math.round(getAt(n).angle) % 360) + 360) % 360;
  return a === 180 ? 'left' : a === 90 ? 'up' : a === 270 ? 'down' : 'right';
}

function setSpin(n: SList, s: Spin): void {
  const at = getAt(n);
  const angle = { right: 0, left: 180, up: 90, down: 270 }[s];
  setAt(n, { x: at.x, y: at.y, angle });
  writeTextStyle(n, { h: s === 'left' || s === 'down' ? 'Right' : 'Left' });
}

function spinToggles(d: KiDialog, cur: Spin): ToggleCtrl<Spin> {
  return new ToggleCtrl<Spin>(
    d,
    [
      { value: 'right', icon: TEXT_ICONS.spinRight(), title: 'Align right' },
      { value: 'left', icon: TEXT_ICONS.spinLeft(), title: 'Align left' },
      { value: 'up', icon: TEXT_ICONS.spinUp(), title: 'Align top' },
      { value: 'down', icon: TEXT_ICONS.spinDown(), title: 'Align bottom' },
    ],
    [cur],
    true,
  );
}

// ───────────── Label Properties（標籤、全域、階層） ─────────────

const SHAPES: readonly { value: string; label: string }[] = [
  { value: 'input', label: 'Input' },
  { value: 'output', label: 'Output' },
  { value: 'bidirectional', label: 'Bidirectional' },
  { value: 'tri_state', label: 'Tri-state' },
  { value: 'passive', label: 'Passive' },
];

const LABEL_TITLES: Record<string, string> = { label: 'Label Properties', global_label: 'Global Label Properties', hierarchical_label: 'Hierarchical Label Properties' };

function syntaxLink(c: DialogContext): HTMLElement {
  const l = linkButton('Syntax help', () => c.syntaxHelp?.());
  l.style.alignSelf = 'flex-end';
  if (!c.syntaxHelp) {
    l.disabled = true;
    l.title = UNSUPPORTED;
  }
  return l;
}

function labelDialog(n: SList, c: DialogContext): Promise<boolean> {
  const d = new KiDialog({ title: LABEL_TITLES[n.head] ?? 'Label Properties', units: c.units, className: 'kd-label-dlg' });
  const text = new ComboCtrl(d, n.argText(0) ?? '', () => c.labelNames?.() ?? []);
  const before = fieldRows(n, []);
  const grid = new FieldsGrid(d, before);
  const st = readTextStyle(n);
  const font = fontCombo(d, st.face);
  const bi = boldItalic(d, st.bold, st.italic);
  const spin = spinToggles(d, spinOf(n));
  const size = new UnitCtrl(d, st.size);
  const color = new ColorCtrl(d, st.color);
  const shaped = n.head !== 'label';
  const shape = shaped ? new RadioCtrl(d, SHAPES, n.text('shape') ?? 'input') : null;
  const auto = new CheckCtrl(d, 'Auto', false);
  auto.disabled = true;
  auto.el.title = UNSUPPORTED;
  const formatting = staticBox(
    'Formatting',
    formGrid(
      'auto 1fr',
      label('Font:'),
      toolRow(font.el, toggleSeparator(), bi.el, toggleSeparator(), spin.el, shaped ? auto.el : null, toggleSeparator()),
      label('Text size:'),
      hbox(size.el, size.unitEl, label('Color:'), color.el),
    ),
  );
  formatting.classList.add('kd-grow');
  d.body.append(
    formGrid('auto 1fr', label('Label:'), text.el),
    syntaxLink(c),
    staticBox('Fields', grid.el),
    boxes(shape ? staticBox('Shape', shape.el) : null, formatting),
  );
  return run(d, c, LABEL_TITLES[n.head] ?? 'Label Properties', () => {
    c.ed.ed.edit('edit label properties', n, () => {
      if (text.input.changed && text.value !== null) n.items[1] = text.value;
      if (shape && shape.value !== null && shape.value !== (n.text('shape') ?? 'input')) n.set('shape', [sym(shape.value)], []);
      const s = spin.value;
      if (s && s !== spinOf(n)) setSpin(n, s);
      writeTextStyle(n, { face: faceOf(font.value), bold: bi.has('bold'), italic: bi.has('italic'), size: size.value ?? undefined, color: color.value ?? undefined });
      const after = grid.rows;
      if (fieldsChanged(before, after)) writeFields(n, before, after);
    });
  });
}

// ───────────── Directive Label Properties ─────────────

const FLAG_SHAPES: readonly { value: string; label: string }[] = [
  { value: 'dot', label: 'Dot' },
  { value: 'round', label: 'Circle' },
  { value: 'diamond', label: 'Diamond' },
  { value: 'rectangle', label: 'Rectangle' },
];

function directiveDialog(n: SList, c: DialogContext): Promise<boolean> {
  const d = new KiDialog({ title: 'Directive Label Properties', units: c.units, className: 'kd-label-dlg' });
  const before = fieldRows(n, []);
  const grid = new FieldsGrid(d, before);
  const shape = new RadioCtrl(d, FLAG_SHAPES, n.text('shape') ?? 'round');
  const spin = spinToggles(d, spinOf(n));
  const length = new UnitCtrl(d, n.num('length', 2.54));
  const st = readTextStyle(n);
  const color = new ColorCtrl(d, st.color);
  const formatting = staticBox('Formatting', formGrid('auto 1fr', label('Orientation:'), hbox(spin.el), label('Pin length:'), hbox(length.el, length.unitEl, label('Color:'), color.el)));
  formatting.classList.add('kd-grow');
  d.body.append(staticBox('Fields', grid.el), boxes(staticBox('Shape', shape.el), formatting));
  return run(d, c, 'Directive Label Properties', () => {
    c.ed.ed.edit('edit directive label properties', n, () => {
      if (shape.value !== null && shape.value !== (n.text('shape') ?? 'round')) n.set('shape', [sym(shape.value)], ['length']);
      if (length.changed && length.value !== null) n.set('length', [round6(Math.max(0, length.value))], []);
      const s = spin.value;
      if (s && s !== spinOf(n)) {
        const at = getAt(n);
        setAt(n, { x: at.x, y: at.y, angle: { right: 0, left: 180, up: 90, down: 270 }[s] });
      }
      writeTextStyle(n, { color: color.value ?? undefined });
      const after = grid.rows;
      if (fieldsChanged(before, after)) writeFields(n, before, after);
    });
  });
}

// ───────────── Text Properties／Text Box Properties ─────────────

function textDialog(n: SList, c: DialogContext): Promise<boolean> {
  const box = n.head === 'text_box';
  const title = box ? 'Text Box Properties' : 'Text Properties';
  const d = new KiDialog({ title, units: c.units, className: 'kd-text-dlg' });
  const text = new TextCtrl(d, n.argText(0) ?? '', { multiline: true });
  const sim = new CheckCtrl(d, 'Exclude from simulation', n.child('exclude_from_sim') ? n.text('exclude_from_sim') === 'yes' : false);
  const st = readTextStyle(n);
  const font = fontCombo(d, st.face);
  const bi = boldItalic(d, st.bold, st.italic);
  const h = new ToggleCtrl(
    d,
    [
      { value: 'Left', icon: TEXT_ICONS.alignLeft(), title: 'Align left' },
      { value: 'Center', icon: TEXT_ICONS.alignCenter(), title: 'Align horizontal center' },
      { value: 'Right', icon: TEXT_ICONS.alignRight(), title: 'Align right' },
    ],
    [st.h],
    true,
  );
  const v = new ToggleCtrl(
    d,
    [
      { value: 'Top', icon: TEXT_ICONS.valignTop(), title: 'Align top' },
      { value: 'Center', icon: TEXT_ICONS.valignCenter(), title: 'Align vertical center' },
      { value: 'Bottom', icon: TEXT_ICONS.valignBottom(), title: 'Align bottom' },
    ],
    [st.v],
    true,
  );
  const angle = ((Math.round(getAt(n).angle) % 360) + 360) % 360;
  const orient = new ToggleCtrl(
    d,
    [
      { value: 'h', icon: TEXT_ICONS.horizontal(), title: 'Horizontal text' },
      { value: 'v', icon: TEXT_ICONS.vertical(), title: 'Vertical text' },
    ],
    [angle === 90 || angle === 270 ? 'v' : 'h'],
    true,
  );
  const size = new UnitCtrl(d, st.size);
  const color = new ColorCtrl(d, st.color);
  const link = new CheckCtrl(d, 'Link:', st.href !== '');
  const href = new ComboCtrl(d, st.href, () => ['#1', 'file://', 'http://', 'https://']);
  const syncLink = (on: boolean) => (href.disabled = !on);
  link.onChange(syncLink);
  syncLink(st.href !== '');
  const formatRow = formGrid(
    '62px 1fr',
    label('Font:'),
    toolRow(font.el, toggleSeparator(), bi.el, toggleSeparator(), h.el, toggleSeparator(), v.el, toggleSeparator(), orient.el, toggleSeparator()),
    label('Text size:'),
    hbox(size.el, size.unitEl, label('Color:'), color.el),
  );
  const textLabel = label('Text:');
  textLabel.style.alignSelf = 'start';
  d.body.append(formGrid('62px 1fr', textLabel, text.el), hbox(sim.el, spacer(), syntaxLink(c)), formatRow);
  // 文字框：Border、Background fill
  let boxApply = () => {};
  if (box) {
    const border = new CheckCtrl(d, 'Border', widthOf(n) >= 0);
    border.disabled = true;
    border.el.title = UNSUPPORTED;
    const width = new UnitCtrl(d, Math.max(0, widthOf(n)));
    const bcolor = new ColorCtrl(d, colorOf(n.child('stroke')));
    const style = new ChoiceCtrl(d, LINE_STYLE_NAMES, styleOf(n, 'Solid') as (typeof LINE_STYLE_NAMES)[number], { icon: styleIcon });
    const fillType = n.child('fill')?.text('type') ?? 'none';
    const fill = new CheckCtrl(d, 'Background fill', fillType !== 'none');
    const fcolor = new ColorCtrl(d, colorOf(n.child('fill')));
    const fl = label('Fill color:');
    const syncFill = (on: boolean) => {
      fcolor.disabled = !on;
      fl.classList.toggle('disabled', !on);
    };
    fill.onChange(syncFill);
    syncFill(fillType !== 'none');
    d.body.append(
      hbox(
        vbox(border.el, formGrid('62px 1fr', label('Width:'), hbox(width.el, width.unitEl, label('Color:'), bcolor.el), label('Style:'), style.el)),
        spacer(),
        vbox(fill.el, formGrid('auto auto', fl, fcolor.el)),
        spacer(),
      ),
    );
    boxApply = () => {
      if (width.changed && width.value !== null) setStroke(n, 'width', round6(Math.max(0, width.value)));
      if (style.value !== null && style.value !== styleOf(n, 'Solid')) setStroke(n, 'type', styleFile(style.value));
      if (bcolor.value !== null && bcolor.value !== colorOf(n.child('stroke'))) setStroke(n, 'color', colorNode(bcolor.value));
      const on = fill.value === true;
      if (on !== (fillType !== 'none') || (on && fcolor.value !== colorOf(n.child('fill')))) {
        const f = n.child('fill') ?? n.set('fill', [list('type', sym('none'))], ['stroke']);
        f.set('type', [sym(on ? 'color' : 'none')]);
        if (on && fcolor.value) f.set('color', colorNode(fcolor.value).items.slice(1), ['type']);
      }
    };
  }
  d.body.append(formGrid('62px 1fr', link.el, href.el));
  return run(d, c, title, () => {
    c.ed.ed.edit(`edit ${box ? 'text box' : 'text'} properties`, n, () => {
      if (text.changed && text.value !== null) n.items[1] = text.value;
      const ex = sim.value === true;
      if (ex !== (n.text('exclude_from_sim') === 'yes')) n.set('exclude_from_sim', [yesNo(ex)], []);
      const o = orient.value;
      if (o && o !== (angle === 90 || angle === 270 ? 'v' : 'h')) {
        const at = getAt(n);
        setAt(n, { x: at.x, y: at.y, angle: o === 'v' ? 90 : 0 });
      }
      writeTextStyle(n, {
        face: faceOf(font.value),
        bold: bi.has('bold'),
        italic: bi.has('italic'),
        h: h.value ?? undefined,
        v: v.value ?? undefined,
        size: size.value ?? undefined,
        color: color.value ?? undefined,
        href: link.value ? (href.value ?? '') : '',
      });
      boxApply();
    });
  });
}

// ───────────── Sheet Properties ─────────────

const SHEET_FIELDS = ['Sheetname', 'Sheetfile'];

function sheetDialog(n: SList, c: DialogContext): Promise<boolean> {
  const footer = c.sheetPath ? [label('Hierarchical path: '), label(c.sheetPath(n))] : [];
  const d = new KiDialog({ title: 'Sheet Properties', units: c.units, footer, className: 'kd-sheet-dlg' });
  const before = fieldRows(n, SHEET_FIELDS);
  const grid = new FieldsGrid(d, before);
  const page0 = c.sheetPage?.(n) ?? '';
  const page = new TextCtrl(d, page0);
  page.el.style.width = '58px';
  const attr = (text: string, a: SchAttribute) => ({ a, ctl: new CheckCtrl(d, text, attributeOn(n, a)) });
  const attrs = [attr('Exclude from simulation', 'excludeFromSim'), attr('Exclude from bill of materials', 'excludeFromBom'), attr('Exclude from board', 'excludeFromBoard'), attr('Do not populate', 'dnp')];
  const width = new UnitCtrl(d, widthOf(n));
  const bcolor = new ColorCtrl(d, colorOf(n.child('stroke')));
  const fcolor = new ColorCtrl(d, colorOf(n.child('fill')));
  const style = staticBox(
    'Style',
    hbox(
      vbox(label('Border'), formGrid('auto auto auto auto auto', label('Width:'), width.el, width.unitEl, label('Color:'), bcolor.el)),
      spacer(),
      vbox(label('Fill'), formGrid('auto auto', label('Color:'), fcolor.el)),
      spacer(),
    ),
  );
  style.classList.add('kd-grow', 'kd-style');
  d.body.append(staticBox('Fields', grid.el), boxes(attrBox(staticBox('Attributes', formGrid('auto auto', label('Page number:'), page.el), ...attrs.map((x) => x.ctl.el)), 'kd-sheet-attrs'), style));
  d.initialFocus = d.body.querySelector('.kd-fvalue');
  return run(d, c, 'Sheet Properties', () => {
    if (page.changed && page.value !== null && page.value !== page0) c.ed.setSheetPage(n, page.value);
    for (const { a, ctl } of attrs) if (ctl.value !== null && ctl.value !== attributeOn(n, a)) c.ed.setAttribute([n], a, ctl.value);
    c.ed.ed.edit('edit sheet properties', n, () => {
      if (width.changed && width.value !== null) setStroke(n, 'width', round6(Math.max(0, width.value)));
      if (bcolor.value !== null && bcolor.value !== colorOf(n.child('stroke'))) setStroke(n, 'color', colorNode(bcolor.value));
      if (fcolor.value !== null && fcolor.value !== colorOf(n.child('fill'))) (n.child('fill') ?? n.set('fill', [], ['stroke'])).set('color', colorNode(fcolor.value).items.slice(1));
      const after = grid.rows;
      if (fieldsChanged(before, after)) writeFields(n, before, after);
    });
  });
}

// ───────────── Symbol Properties ─────────────

/** 並排的框（上緣對齊、同高，KiCad 的 wxBoxSizer 預設）。 */
function boxes(...children: (HTMLElement | null)[]): HTMLElement {
  const b = hbox(...children);
  b.classList.add('kd-boxes');
  return b;
}

function attrBox(box: HTMLElement, cls: string): HTMLElement {
  box.classList.add(cls);
  return box;
}

const SYMBOL_FIELDS = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'];
const ANGLES: readonly { value: string; label: string; deg: number }[] = [
  { value: '0', label: '0', deg: 0 },
  { value: '+90', label: '+90', deg: 90 },
  { value: '-90', label: '-90', deg: 270 },
  { value: '180', label: '180', deg: 180 },
];
const MIRRORS: readonly { value: string; label: string }[] = [
  { value: '', label: 'Not mirrored' },
  { value: 'x', label: 'Around X axis' },
  { value: 'y', label: 'Around Y axis' },
];

function symbolDialog(n: SList, c: DialogContext): Promise<boolean> {
  const { doc, ed } = c;
  const libId = n.text('lib_id') ?? '';
  const def = doc.libSymbolNode(n.text('lib_name') ?? libId);
  const power = !!def?.child('power');
  const footer: (HTMLElement | string)[] = [label('Library link: '), label(libId)];
  if (!power) footer.push(spacer(), kdButton('Simulation Model...', () => undefined, UNSUPPORTED));
  const d = new KiDialog({ title: 'Symbol Properties', units: c.units, footer, className: 'kd-symbol-dlg' });
  const before = fieldRows(n, SYMBOL_FIELDS);
  const grid = new FieldsGrid(d, before);
  const { units, alternate } = symbolUnits(doc, n);
  const letters = Array.from({ length: Math.max(1, units) }, (_, i) => unitLetters(i + 1));
  const unit0 = unitLetters(n.num('unit', 1));
  const unit = new ChoiceCtrl(d, units > 1 ? letters : [], units > 1 ? unit0 : null);
  const unitLabel = label('Unit:', units <= 1);
  if (units <= 1) {
    unit.disabled = true;
    unit.select.replaceChildren();
  }
  const body0 = bodyStyleOf(n) > 1 ? 'Alternate' : 'Standard';
  const body = new ChoiceCtrl(d, alternate ? ['Standard', 'Alternate'] : [], alternate ? body0 : null);
  const bodyLabel = label('Body style:', !alternate);
  if (!alternate) {
    body.disabled = true;
    body.select.replaceChildren();
  }
  const at = getAt(n);
  const deg0 = ((Math.round(at.angle) % 360) + 360) % 360;
  const angle0 = ANGLES.find((a) => a.deg === deg0)?.value ?? '0';
  const angle = new ChoiceCtrl(d, ANGLES, angle0);
  const mirror0 = n.text('mirror') ?? '';
  const mirror = new ChoiceCtrl(d, MIRRORS, mirror0);
  const pinFlag = (head: 'pin_numbers' | 'pin_names') => !(def?.child(head)?.flag('hide') ?? false);
  const showNumbers = new CheckCtrl(d, 'Show pin numbers', pinFlag('pin_numbers'));
  const showNames = new CheckCtrl(d, 'Show pin names', pinFlag('pin_names'));
  const attr = (text: string, a: SchAttribute) => ({ a, ctl: new CheckCtrl(d, text, attributeOn(n, a)) });
  const attrs = [
    attr('Exclude from simulation', 'excludeFromSim'),
    attr('Exclude from bill of materials', 'excludeFromBom'),
    attr('Exclude from board', 'excludeFromBoard'),
    attr('Exclude from position files', 'excludeFromPosFiles'),
    attr('Do not populate', 'dnp'),
  ];
  const general = staticBox(
    'General',
    formGrid('auto 1fr', unitLabel, unit.el, bodyLabel, body.el),
    formGrid('auto 1fr', label('Angle:'), angle.el, label('Mirror:'), mirror.el),
    hbox(showNumbers.el, showNames.el),
  );
  general.classList.add('kd-sym-general');
  const editLib = c.editLibSymbol;
  const buttons = vbox(
    kdButton('Update Symbol from Library...', () => undefined, UNSUPPORTED),
    kdButton('Change Symbol...', () => undefined, UNSUPPORTED),
    kdButton('Edit Symbol...', () => undefined, UNSUPPORTED),
    editLib ? kdButton('Edit Library Symbol...', () => (d.cancel(), editLib(n))) : kdButton('Edit Library Symbol...', () => undefined, UNSUPPORTED),
  );
  buttons.classList.add('kd-symbol-buttons');
  const page = vbox(staticBox('Fields', grid.el), boxes(general, attrBox(staticBox('Attributes', ...attrs.map((x) => x.ctl.el)), 'kd-sym-attrs'), buttons));
  const pinFunctions = vbox(hint('Pin Functions：尚未支援'));
  const files = vbox(hint('Embedded Files：尚未支援'));
  d.body.append(
    notebook([
      { title: 'General', el: page },
      { title: 'Pin Functions', el: pinFunctions, disabledTitle: UNSUPPORTED },
      { title: 'Embedded Files', el: files, disabledTitle: UNSUPPORTED },
    ]),
  );
  d.initialFocus = d.body.querySelector('.kd-fvalue');
  return run(d, c, 'Symbol Properties', () => {
    const after = grid.rows;
    if (fieldsChanged(before, after)) ed.ed.edit('edit fields', n, () => writeFields(n, before, after, (p, name, v) => (name === 'Reference' ? doc.setSymbolProperty(n, name, v) : void (p.items[2] = v))));
    if (unit.value !== null && unit.value !== unit0) ed.setUnit(n, letters.indexOf(unit.value) + 1);
    if (body.value !== null && body.value !== body0) ed.setBodyStyle(n, body.value === 'Alternate' ? 2 : 1);
    if (angle.value !== angle0 || mirror.value !== mirror0) setOrientation(ed, n, ANGLES.find((a) => a.value === angle.value)?.deg ?? 0, mirror.value ?? '');
    for (const { a, ctl } of attrs) if (ctl.value !== null && ctl.value !== attributeOn(n, a)) ed.setAttribute([n], a, ctl.value);
    for (const [head, ctl] of [['pin_numbers', showNumbers], ['pin_names', showNames]] as const) {
      if (!def || ctl.value === null || ctl.value === pinFlag(head)) continue;
      const show = ctl.value;
      ed.ed.edit(`set ${head}`, def, () => {
        const x = def.child(head) ?? def.set(head, [], ['exclude_from_sim', 'power']);
        for (let i = x.items.length - 1; i >= 1; i--) {
          const it = x.items[i];
          if (it instanceof Sym && it.text === 'hide') x.items.splice(i, 1);
        }
        x.removeChild('hide');
        if (!show) x.set('hide', [yesNo(true)], ['offset']);
        if (x.items.length === 1) def.remove(x);
      });
    }
  });
}
