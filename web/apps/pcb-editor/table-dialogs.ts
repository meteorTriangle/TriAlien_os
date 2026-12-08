// 電路板表格的 Table Properties 與 Table Cell Properties（15-D2）。版面照 KiCad 10.0.8 的錄製
// （rec-pcb11 table-*-new、table-text-dlg）：
//  - Table Properties：左邊 Cell contents 的格子；右邊 Layer、Locked、External border／Header border 與它們的
//    Width／Style、Row lines／Column lines 與 Width／Style；左下 Syntax help。電路板的線沒有 Color（與原理圖不同）。
//  - Table Cell Properties：左邊 Cell contents；右邊 Font、粗體／斜體與水平、垂直對齊、Text width／height、
//    Thickness（自動時停用）與連結圖示、Cell margins（上；左、右；下）；左下 Edit Table... 與 Syntax help。
import { SList, list, sym } from '@webos/eda-core';
import { CheckCtrl, ChoiceCtrl, ComboCtrl, KiDialog, TEXT_ICONS, TextCtrl, ToggleCtrl, UnitCtrl, kdButton, formGrid, hbox, kdLabel, lineStyleIcon, linkButton, toggleSeparator, vbox, type LengthUnits } from '@webos/kicad-ui';
import { LINE_STYLES, round6 } from '../shared/kicad-props';
import { layerChoice } from '../shared/shape-dialog';
import { BOARD_FONTS, type HAlign, type VAlign } from './text-dialogs';

export interface TableDialogCtx {
  units?: () => LengthUnits;
  layers: readonly { value: string; label: string }[];
  layerColor?(id: string): string | undefined;
  syntaxHelp?(): void;
}

export interface TableSpec {
  cols: number;
  /** 欄寬、列高（Cell contents 格子依比例撐滿，rec-pcb12 table-wide-new）。 */
  colWidths: number[];
  rowHeights: number[];
  texts: string[];
  /** 被合併格蓋住的格子（不能編輯）。 */
  covered: boolean[];
  layer: string;
  locked: boolean;
  external: boolean;
  header: boolean;
  borderWidth: number;
  /** 檔案的線型（solid、dash…）。 */
  borderStyle: string;
  rowLines: boolean;
  colLines: boolean;
  sepWidth: number;
  sepStyle: string;
}

const yes = (n: SList | undefined, k: string): boolean => (n?.child(k)?.argText(0) ?? 'yes') !== 'no';
const STYLE_CHOICES = LINE_STYLES.filter(([, f]) => f !== 'default').map(([l]) => l);
const styleLabel = (f: string): string => LINE_STYLES.find(([, x]) => x === (f === 'default' ? 'solid' : f))?.[0] ?? 'Solid';
const styleFile = (l: string | null): string => LINE_STYLES.find(([x]) => x === l)?.[1] ?? 'solid';

export function readTableSpec(t: SList): TableSpec {
  const cells = t.child('cells')?.children('table_cell') ?? [];
  const border = t.child('border');
  const sep = t.child('separators');
  const isLocked = t.flag('locked') || t.child('locked')?.argText(0) === 'yes';
  return {
    cols: Math.max(1, t.child('column_count')?.argNum(0) ?? 1),
    colWidths: (t.child('column_widths')?.items.slice(1) ?? []).map(Number),
    rowHeights: (t.child('row_heights')?.items.slice(1) ?? []).map(Number),
    texts: cells.map((c) => c.argText(0) ?? ''),
    covered: cells.map((c) => c.child('span')?.argNum(0) === 0),
    layer: t.child('layer')?.argText(0) ?? 'F.SilkS',
    locked: isLocked,
    external: yes(border, 'external'),
    header: yes(border, 'header'),
    borderWidth: border?.child('stroke')?.child('width')?.argNum(0) ?? 0.1,
    borderStyle: border?.child('stroke')?.child('type')?.argText(0) ?? 'solid',
    rowLines: yes(sep, 'rows'),
    colLines: yes(sep, 'cols'),
    sepWidth: sep?.child('stroke')?.child('width')?.argNum(0) ?? 0.1,
    sepStyle: sep?.child('stroke')?.child('type')?.argText(0) ?? 'solid',
  };
}

const yn = (v: boolean): ReturnType<typeof sym> => sym(v ? 'yes' : 'no');

/** 寫回表格（與每一格的文字、層）。 */
export function applyTableSpec(t: SList, s: TableSpec): void {
  const cells = t.child('cells')?.children('table_cell') ?? [];
  cells.forEach((c, i) => {
    const v = s.texts[i];
    if (v !== undefined && v !== (c.argText(0) ?? '')) c.items[1] = v;
    if (c.child('layer')) c.set('layer', [s.layer]);
  });
  t.set('layer', [s.layer], ['uuid', 'column_count']);
  const lk = t.child('locked');
  if (s.locked && !lk) t.items.splice(1, 0, list('locked', sym('yes')));
  if (!s.locked && lk) t.remove(lk);
  const line = (n: SList, width: number, style: string): void => {
    const st = n.child('stroke') ?? n.set('stroke', []);
    st.set('width', [round6(Math.max(0, width))]);
    st.set('type', [sym(style)], ['width']);
  };
  const bd = t.child('border') ?? t.set('border', [], ['layer']);
  bd.set('external', [yn(s.external)]);
  bd.set('header', [yn(s.header)], ['external']);
  line(bd, s.borderWidth, s.borderStyle);
  const sp = t.child('separators') ?? t.set('separators', [], ['border']);
  sp.set('rows', [yn(s.rowLines)]);
  sp.set('cols', [yn(s.colLines)], ['rows']);
  line(sp, s.sepWidth, s.sepStyle);
}

export async function tablePropsDialog(s: TableSpec, ctx: TableDialogCtx): Promise<TableSpec | null> {
  const help = linkButton('Syntax help', () => ctx.syntaxHelp?.());
  const d = new KiDialog({ title: 'Table Properties', ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-table-dialog' });
  const grid = document.createElement('div');
  grid.className = 'pcb-table-cells';
  // 格子撐滿 599 × 347 的框，欄寬、列高依表格的比例（rec-pcb11 table-small-new 一格滿框；pcb12 table-wide-new 兩列平分）
  const fr = (xs: number[], n: number): string => Array.from({ length: n }, (_, i) => `${Math.max(0.001, xs[i] ?? 1)}fr`).join(' ');
  grid.style.gridTemplateColumns = fr(s.colWidths, s.cols);
  grid.style.gridTemplateRows = fr(s.rowHeights, Math.max(1, Math.ceil(s.texts.length / s.cols)));
  const inputs = s.texts.map((t, i) => {
    const c = new TextCtrl(d, t, { multiline: true });
    c.el.classList.add('pcb-table-cell');
    if (s.covered[i]) c.el.disabled = true;
    grid.append(c.el);
    return c;
  });
  const layer = layerChoice(d, s.layer, ctx);
  const locked = new CheckCtrl(d, 'Locked', s.locked);
  const external = new CheckCtrl(d, 'External border', s.external);
  const header = new CheckCtrl(d, 'Header border', s.header);
  const bw = new UnitCtrl(d, s.borderWidth);
  const bs = new ChoiceCtrl<string>(d, STYLE_CHOICES, styleLabel(s.borderStyle), { icon: (v) => lineStyleIcon(v) });
  const rows = new CheckCtrl(d, 'Row lines', s.rowLines);
  const cols = new CheckCtrl(d, 'Column lines', s.colLines);
  const sw = new UnitCtrl(d, s.sepWidth);
  const ss = new ChoiceCtrl<string>(d, STYLE_CHOICES, styleLabel(s.sepStyle), { icon: (v) => lineStyleIcon(v) });
  // 右欄（rec-pcb11 table-small-new）：Layer；Locked；External／Header border 與 Width、Style；Row／Column lines 與
  // Width、Style。勾選框兩欄對齊，Width 欄 120 px，Style 與 Layer 拉滿 238 px。
  const pair = (a: HTMLElement, b: HTMLElement): HTMLElement => {
    const e = hbox(a, b);
    e.classList.add('pcb-table-pair');
    return e;
  };
  const lineGrid = (w: UnitCtrl, st: ChoiceCtrl<string>): HTMLElement => {
    const g = formGrid('auto 120px auto', kdLabel('Width:'), w.el, w.unitEl, kdLabel('Style:'), st.el);
    g.classList.add('pcb-table-line');
    return g;
  };
  const layerRow = formGrid('auto 1fr', kdLabel('Layer:'), layer.el);
  layerRow.classList.add('pcb-table-layer');
  const right = vbox(layerRow, locked.el, pair(external.el, header.el), lineGrid(bw, bs), pair(rows.el, cols.el), lineGrid(sw, ss));
  right.classList.add('pcb-table-right');
  // Syntax help 在格子下方（不在按鈕列）
  const left = vbox(kdLabel('Cell contents:'), grid, help);
  left.classList.add('pcb-table-left');
  const main = hbox(left, right);
  main.classList.add('pcb-table-main');
  d.body.append(main);
  // 開啟時焦點在 Syntax help（rec-pcb11 table-*-new 的 AT-SPI：[focused]）
  d.initialFocus = help;
  if (!(await d.show())) return null;
  return {
    ...s,
    texts: inputs.map((c, i) => c.value ?? s.texts[i]!),
    layer: layer.value ?? s.layer,
    locked: locked.value === true,
    external: external.value === true,
    header: header.value === true,
    borderWidth: bw.value ?? s.borderWidth,
    borderStyle: styleFile(bs.value),
    rowLines: rows.value === true,
    colLines: cols.value === true,
    sepWidth: sw.value ?? s.sepWidth,
    sepStyle: styleFile(ss.value),
  };
}

export interface CellSpec {
  text: string;
  font: string;
  bold: boolean;
  italic: boolean;
  halign: HAlign;
  valign: VAlign;
  width: number;
  height: number;
  /** null＝自動（字高的 1/8，rec-pcb11：1.27 → 0.15875）。 */
  thickness: number | null;
  /** 左、上、右、下。 */
  margins: [number, number, number, number];
}

export function readCellSpec(c: SList): CellSpec {
  const eff = c.child('effects');
  const font = eff?.child('font');
  const size = font?.child('size');
  const just = (eff?.child('justify')?.items.slice(1) ?? []).map(String);
  const m = c.child('margins');
  const h = size?.argNum(0) ?? 1.27;
  return {
    text: c.argText(0) ?? '',
    font: font?.child('face')?.argText(0) ?? 'KiCad Font',
    bold: !!font?.child('bold') && font.child('bold')!.argText(0) !== 'no',
    italic: !!font?.child('italic') && font.child('italic')!.argText(0) !== 'no',
    halign: just.includes('right') ? 'right' : just.includes('center') ? 'center' : 'left',
    valign: just.includes('top') ? 'top' : just.includes('bottom') ? 'bottom' : 'center',
    width: size?.argNum(1) ?? h,
    height: h,
    thickness: font?.child('thickness')?.argNum(0) ?? null,
    margins: m ? [m.argNum(0), m.argNum(1), m.argNum(2), m.argNum(3)] : [1.0025, 1.0025, 1.0025, 1.0025],
  };
}

/** 寫回格子的文字與格式（justify：水平對齊、非置中的垂直對齊、原本的 mirror）。 */
export function applyCellSpec(c: SList, s: CellSpec): void {
  if (s.text !== (c.argText(0) ?? '')) c.items[1] = s.text;
  c.set('margins', s.margins.map((x) => round6(Math.max(0, x))), ['end']);
  const eff = c.child('effects') ?? c.set('effects', []);
  const font = eff.child('font') ?? eff.set('font', []);
  if (s.font !== 'KiCad Font') font.set('face', [s.font]);
  else if (font.child('face')) font.remove(font.child('face')!);
  font.set('size', [round6(s.height), round6(s.width)], ['face']);
  const opt = (k: string, on: boolean, after: string[]): void => {
    const cur = font.child(k);
    if (on) font.set(k, [sym('yes')], after);
    else if (cur) font.remove(cur);
  };
  if (s.thickness !== null) font.set('thickness', [round6(s.thickness)], ['size']);
  else if (font.child('thickness')) font.remove(font.child('thickness')!);
  opt('bold', s.bold, ['thickness', 'size']);
  opt('italic', s.italic, ['bold', 'thickness', 'size']);
  const mirror = (eff.child('justify')?.items.slice(1) ?? []).map(String).includes('mirror');
  const j = [s.halign, ...(s.valign === 'center' ? [] : [s.valign]), ...(mirror ? ['mirror'] : [])];
  eff.set('justify', j.map((x) => sym(x)), ['font']);
}

const H: readonly { value: HAlign; icon: () => SVGElement; title: string }[] = [
  { value: 'left', icon: TEXT_ICONS.alignLeft, title: 'Align left' },
  { value: 'center', icon: TEXT_ICONS.alignCenter, title: 'Align center' },
  { value: 'right', icon: TEXT_ICONS.alignRight, title: 'Align right' },
];
const V: readonly { value: VAlign; icon: () => SVGElement; title: string }[] = [
  { value: 'top', icon: TEXT_ICONS.valignTop, title: 'Align top' },
  { value: 'center', icon: TEXT_ICONS.valignCenter, title: 'Align middle' },
  { value: 'bottom', icon: TEXT_ICONS.valignBottom, title: 'Align bottom' },
];

/** `editTable`：Edit Table... 按鈕（關掉這個對話框，開 Table Properties）。 */
export async function tableCellDialog(s: CellSpec, ctx: TableDialogCtx, editTable?: () => void): Promise<CellSpec | null> {
  let d!: KiDialog;
  const footer = [kdButton('Edit Table...', () => (d.cancel(), editTable?.())), linkButton('Syntax help', () => ctx.syntaxHelp?.())];
  d = new KiDialog({ title: 'Table Cell Properties', ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-cell-dialog', footer });
  const text = new TextCtrl(d, s.text, { multiline: true });
  text.el.classList.add('pcb-cell-text');
  const font = new ComboCtrl(d, s.font, () => BOARD_FONTS);
  const style = new ToggleCtrl(
    d,
    [
      { value: 'bold', icon: TEXT_ICONS.bold(), title: 'Bold' },
      { value: 'italic', icon: TEXT_ICONS.italic(), title: 'Italic' },
    ],
    [...(s.bold ? ['bold' as const] : []), ...(s.italic ? ['italic' as const] : [])],
    false,
  );
  const h = new ToggleCtrl(d, H.map((x) => ({ ...x, icon: x.icon() })), [s.halign], true);
  const v = new ToggleCtrl(d, V.map((x) => ({ ...x, icon: x.icon() })), [s.valign], true);
  const width = new UnitCtrl(d, s.width);
  const height = new UnitCtrl(d, s.height);
  const thickness = new UnitCtrl(d, s.thickness ?? s.height / 8);
  // 自動線寬：Thickness 旁的連結鈕按下時（rec-pcb11 table-text-dlg：按下、0.15875 與標籤、單位都灰色）。
  // 按鈕切換自動／手動是推定（錄製只看過自動的狀態）。
  const thLabel = kdLabel('Thickness:');
  const auto = new ToggleCtrl(d, [{ value: 'auto', icon: '🔗', title: 'Link thickness to text size' }], s.thickness === null ? ['auto'] : [], false);
  auto.el.classList.add('pcb-cell-link');
  const syncAuto = (): void => {
    const on = auto.has('auto');
    thickness.el.disabled = on;
    thLabel.classList.toggle('disabled', on);
    thickness.unitEl.classList.toggle('disabled', on);
  };
  auto.el.addEventListener('click', syncAuto);
  syncAuto();
  const [ml, mt, mr, mb] = s.margins.map((x) => new UnitCtrl(d, x));
  const left = vbox(kdLabel('Cell contents:'), text.el);
  left.classList.add('pcb-cell-left');
  const tools = hbox(style.el, toggleSeparator(), h.el, toggleSeparator(), v.el);
  tools.classList.add('pcb-cell-tools');
  const fontRow = hbox(kdLabel('Font:'), font.el);
  fontRow.classList.add('pcb-cell-font');
  const sizes = formGrid(
    'auto 120px auto auto',
    kdLabel('Text width:'), width.el, width.unitEl, kdLabel(''),
    kdLabel('Text height:'), height.el, height.unitEl, kdLabel(''),
    thLabel, thickness.el, thickness.unitEl, auto.el,
  );
  sizes.classList.add('pcb-cell-sizes');
  // Cell margins（rec-pcb11 table-text-dlg）：上在標籤右邊，左、右分兩端，下在中間
  const margins = formGrid('120px 122px 120px', kdLabel('Cell margins:'), mt!.el, mt!.unitEl, ml!.el, kdLabel(''), mr!.el, kdLabel(''), mb!.el, kdLabel(''));
  margins.classList.add('pcb-cell-margins');
  const right = vbox(fontRow, tools, sizes, margins);
  right.classList.add('pcb-cell-right');
  const main = hbox(left, right);
  main.classList.add('pcb-cell-main');
  d.body.append(main);
  d.initialFocus = font.input.el;
  if (!(await d.show())) return null;
  return {
    text: text.value ?? s.text,
    font: (font.value ?? '').trim() || 'KiCad Font',
    bold: style.has('bold'),
    italic: style.has('italic'),
    halign: (h.value ?? s.halign) as HAlign,
    valign: (v.value ?? s.valign) as VAlign,
    width: width.value ?? s.width,
    height: height.value ?? s.height,
    thickness: auto.has('auto') ? null : (thickness.value ?? s.thickness ?? s.height / 8),
    margins: [ml!.value ?? s.margins[0], mt!.value ?? s.margins[1], mr!.value ?? s.margins[2], mb!.value ?? s.margins[3]],
  };
}
