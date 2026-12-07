// 原理圖的屬性對話框（KiCad 的 Properties…／E）。每個對話框的標題、欄位、順序、選項與按鈕照 KiCad 10.0.8 的錄製
// （scripts/kicad10-ui/dialogs/：AT-SPI 讀出的控制項＋截圖，D12A-41～D12A-43）。對話框框架在 kicad-ui/dialog.ts。
// 只寫回使用者改過的值（沒改的欄位保持檔案原樣）；按 OK 時所有修改是一個復原步驟。
import { SList, Sym, getAt, list, readPts, setAt, sym, unitLetters, yesNo, type SchematicDoc } from '@webos/eda-core';
import { attributeOn, tableOfCell, type SchAttribute, type SchEditor } from '@webos/sch-tools';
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
  linkButton,
  notebook,
  spacer,
  staticBox,
  toggleSeparator,
  vbox,
  missingTemplates,
  type FieldRow,
  type FieldTemplate,
  type LengthUnits,
} from '@webos/kicad-ui';
import {
  LINE_STYLE_NAMES,
  UNSUPPORTED,
  WIRE_STYLE_NAMES,
  attrBox,
  boldItalic,
  boxes,
  faceOf,
  fieldRows,
  fieldsChanged,
  fontCombo,
  hAlignToggles,
  orientToggles,
  same,
  span,
  styleFile,
  styleIcon,
  styleOf,
  vAlignToggles,
  widthOf,
  writeFields,
  type StyleName,
} from '../shared/kicad-dialogs';
import { colorNode, colorOf, readTextStyle, round6, setStroke, writeTextStyle } from '../shared/kicad-props';
import { bodyStyleOf, symbolUnits } from './model';
import { imageDialog } from './image-dialog';
import { setOrientation } from './props';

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
  /** 錯誤訊息框（Image Properties 的 Scale 檢查）。 */
  alert?(title: string, message: string): Promise<void>;
  /** 確認框；回答「是」時 true。 */
  confirm?(title: string, message: string): Promise<boolean>;
  /** Symbol Properties 的 Edit Symbol...／Edit Library Symbol... 按鈕。 */
  editLibSymbol?(symbol: SList): void;
  /** Table Cell Properties 的 Edit Table... 按鈕：關掉儲存格對話框，開 Table Properties。 */
  editTable?(table: SList): void;
  /** 偏好設定的 Field Name Templates：Symbol Properties 開啟時，缺少的範本欄位會加進欄位表。 */
  fieldTemplates?(): readonly FieldTemplate[];
}

// ───────────── 共用 ─────────────

export { fieldRows, writeFields };

/** 對話框按 OK 時套用：一個復原步驟、改完通知。 */
async function run(d: KiDialog, c: DialogContext, title: string, apply: () => void): Promise<boolean> {
  const ok = await d.show();
  if (!ok) return false;
  c.ed.tx(title, apply);
  c.changed();
  return true;
}

// ───────────── 對話框的選擇 ─────────────

type Kind = 'wire-bus' | 'junction' | 'line' | 'graphic' | 'rule-area' | 'label' | 'directive' | 'text' | 'text_box' | 'table' | 'table-cell' | 'image' | 'sheet' | 'symbol';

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
    case 'rule_area':
      return 'rule-area';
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
    case 'table':
      return 'table';
    case 'table_cell':
      return 'table-cell';
    case 'image':
      return 'image';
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
    case 'rule-area':
      return n.child('polyline') ? graphicDialog(n.child('polyline')!, c, n) : null;
    case 'label':
      return labelDialog(n, c);
    case 'directive':
      return directiveDialog(n, c);
    case 'text':
    case 'text_box':
      return textDialog(n, c);
    case 'table':
      return tableDialog(n, c);
    case 'table-cell':
      return tableCellDialog(n, c);
    case 'image':
      return imageDialog(n, c);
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

/**
 * Graphic Properties；規則區域（`rule` 是 `rule_area` 節點，`n` 是它裡面的 `polyline`）用同一個對話框，標題是
 * Rule Area Properties，上方多四個屬性勾選方塊（Exclude from simulation／bill of materials／board、Do not populate），
 * 版面照 KiCad 10.0.8 的錄製（`kicad10/colors/drawing.md`）。
 */
function graphicDialog(n: SList, c: DialogContext, rule?: SList): Promise<boolean> {
  const title = rule ? 'Rule Area Properties' : 'Graphic Properties';
  const d = new KiDialog({ title, units: c.units });
  const attrs = rule
    ? ([['Exclude from simulation', 'excludeFromSim'], ['Exclude from bill of materials', 'excludeFromBom'], ['Exclude from board', 'excludeFromBoard'], ['Do not populate', 'dnp']] as const).map(([name, a]) => ({ a, ctl: new CheckCtrl(d, name, attributeOn(rule, a)) }))
    : [];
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
  if (rule) d.body.append(vbox(...attrs.map((x) => x.ctl.el)));
  d.body.append(
    hbox(
      vbox(border.el, formGrid('auto 121px auto auto auto', label('Width:'), width.el, width.unitEl, label('Color:'), color.el, label('Style:'), span(style.el, 2, 6)), hint("Set border width to 0 to use schematic's default\nline width.")),
      spacer(),
      vbox(formGrid('auto 207px', label('Fill:'), fill.el, fillColorLabel, hbox(fillColor.el)), hint('Clear colors to use Schematic Editor colors.')),
    ),
  );
  return run(d, c, title, () => {
    if (rule) for (const x of attrs) if (x.ctl.value !== null && x.ctl.value !== attributeOn(rule, x.a)) c.ed.setAttribute([rule], x.a, x.ctl.value);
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

// ───────────── Table Properties（D12A-48） ─────────────

/**
 * KiCad 10 的 Table Properties：左邊 Cell contents 的格子（每格可直接編輯文字），右邊外框（External border、Header border）
 * 與分隔線（Row lines、Column lines）各自的 Width／Color／Style。版面照錄製（kicad10/dialogs/draw/draw-table-dialog.*）。
 */
function tableDialog(n: SList, c: DialogContext): Promise<boolean> {
  const d = new KiDialog({ title: 'Table Properties', units: c.units, className: 'kd-table-dlg' });
  const cols = Math.max(1, n.num('column_count', 1));
  const cells = n.child('cells')?.children('table_cell') ?? [];
  const grid = document.createElement('div');
  grid.className = 'kd-table-cells';
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(120px, 1fr))`;
  const inputs = cells.map((cell) => {
    const t = new TextCtrl(d, cell.argText(0) ?? '', { cls: 'kd-table-cell' });
    // 被合併掉的格子（span 0 0）不能編輯
    const sp = cell.child('span');
    if (sp && sp.argNum(0) === 0) t.el.disabled = true;
    grid.append(t.el);
    return t;
  });
  const border = n.child('border');
  const seps = n.child('separators');
  const yes = (l: SList | undefined, k: string): boolean => (l?.text(k) ?? 'yes') !== 'no';
  const lineCtrls = (l: SList | undefined) => ({
    width: new UnitCtrl(d, l ? widthOf(l) : 0),
    color: new ColorCtrl(d, colorOf(l?.child('stroke'))),
    style: new ChoiceCtrl(d, LINE_STYLE_NAMES, (l ? styleOf(l, 'Solid') : 'Solid') as (typeof LINE_STYLE_NAMES)[number], { icon: styleIcon }),
  });
  const external = new CheckCtrl(d, 'External border', yes(border, 'external'));
  const header = new CheckCtrl(d, 'Header border', yes(border, 'header'));
  const rows = new CheckCtrl(d, 'Row lines', yes(seps, 'rows'));
  const colLines = new CheckCtrl(d, 'Column lines', yes(seps, 'cols'));
  const b = lineCtrls(border);
  const s = lineCtrls(seps);
  const lineGrid = (x: ReturnType<typeof lineCtrls>) => formGrid('auto 121px auto auto auto', label('Width:'), x.width.el, x.width.unitEl, label('Color:'), x.color.el, label('Style:'), span(x.style.el, 2, 6));
  const sepRow = hbox(rows.el, colLines.el);
  sepRow.style.marginTop = '18px';
  const right = vbox(hbox(external.el, header.el), lineGrid(b), sepRow, lineGrid(s));
  right.style.alignSelf = 'flex-start';
  d.body.append(hbox(vbox(label('Cell contents:'), grid), right));
  if (inputs[0]) d.initialFocus = inputs[0].el;
  const writeLine = (l: SList, x: ReturnType<typeof lineCtrls>): void => {
    if (x.width.changed && x.width.value !== null) setStroke(l, 'width', round6(Math.max(0, x.width.value)));
    if (x.style.value !== null && x.style.value !== styleOf(l, 'Solid')) setStroke(l, 'type', styleFile(x.style.value));
    if (x.color.value !== null && x.color.value !== colorOf(l.child('stroke'))) setStroke(l, 'color', colorNode(x.color.value));
  };
  return run(d, c, 'Table Properties', () => {
    c.ed.ed.edit('edit table properties', n, () => {
      cells.forEach((cell, i) => {
        const v = inputs[i]!.value;
        if (v !== null && v !== (cell.argText(0) ?? '')) cell.items[1] = v;
      });
      const bd = n.child('border') ?? n.set('border', [list('external', yesNo(true)), list('header', yesNo(true)), list('stroke', list('width', 0), list('type', sym('solid')))], ['column_count']);
      if (external.value !== null) bd.set('external', [yesNo(external.value)]);
      if (header.value !== null) bd.set('header', [yesNo(header.value)]);
      writeLine(bd, b);
      const sp = n.child('separators') ?? n.set('separators', [list('rows', yesNo(true)), list('cols', yesNo(true)), list('stroke', list('width', 0), list('type', sym('solid')))], ['border']);
      if (rows.value !== null) sp.set('rows', [yesNo(rows.value)]);
      if (colLines.value !== null) sp.set('cols', [yesNo(colLines.value)]);
      writeLine(sp, s);
    });
  });
}

/**
 * Table Cell Properties（KiCad 10.0.8 錄製：kicad10/dialogs/table/）：左邊是儲存格內容，右邊是對齊、字型、大小、粗斜體、
 * 文字顏色、背景填色與四個內距（上、左、右、下）；左下 Edit Table... 與 Syntax help。
 */
function tableCellDialog(n: SList, c: DialogContext): Promise<boolean> {
  const table = tableOfCell(c.doc.root, n);
  const editTable = c.editTable;
  const footer: HTMLElement[] = [
    editTable && table ? kdButton('Edit Table...', () => (d.cancel(), editTable(table))) : kdButton('Edit Table...', () => undefined, UNSUPPORTED),
    syntaxLink(c),
  ];
  const d = new KiDialog({ title: 'Table Cell Properties', units: c.units, footer, className: 'kd-cell-dlg' });
  const st = readTextStyle(n);
  const text = new TextCtrl(d, n.argText(0) ?? '', { multiline: true });
  const h = hAlignToggles(d, st.h);
  const v = vAlignToggles(d, st.v);
  const font = fontCombo(d, st.face);
  const size = new UnitCtrl(d, st.size);
  const bold = new CheckCtrl(d, 'Bold', st.bold);
  const italic = new CheckCtrl(d, 'Italic', st.italic);
  const color = new ColorCtrl(d, st.color);
  const fillType = n.child('fill')?.text('type') ?? 'none';
  const fill = new ColorCtrl(d, fillType === 'color' ? colorOf(n.child('fill')) : '');
  const m = n.child('margins');
  const margin = (i: number) => new UnitCtrl(d, m ? m.argNum(i) : 0.9525);
  const mTop = margin(1);
  const mLeft = margin(0);
  const mRight = margin(2);
  const mBottom = margin(3);
  // 版面比照 KiCad 10.0.8 錄製：每列各自靠左排列（標籤寬度各列不同，見 style.css 的 .kd-cell-*）
  const row = (cls: string, ...children: HTMLElement[]): HTMLElement => {
    const r = hbox(...children);
    r.classList.add('kd-cell-row', cls);
    return r;
  };
  const left = vbox(label('Cell contents:'), text.el);
  left.classList.add('kd-cell-left');
  const marginGrid = formGrid('121px 121px 121px', mLeft.el, spacer(), mRight.el, spacer(), mBottom.el, spacer());
  marginGrid.classList.add('kd-cell-margins');
  const rightCol = vbox(
    row('kd-cell-align', label('Horizontal alignment:'), h.el),
    row('kd-cell-align', label('Vertical alignment:'), v.el),
    row('kd-cell-font', label('Font:'), font.el),
    row('kd-cell-size', label('Size:'), size.el, size.unitEl),
    row('kd-cell-style', label('Style:'), bold.el, italic.el),
    row('kd-cell-color', label('Text color:'), color.el),
    row('kd-cell-fill', label('Background fill:'), fill.el),
    row('kd-cell-mtop', label('Cell margins:'), mTop.el, mTop.unitEl),
    marginGrid,
  );
  rightCol.classList.add('kd-cell-right');
  const cols = hbox(left, rightCol);
  cols.classList.add('kd-cell-cols');
  d.body.append(cols);
  return run(d, c, 'Table Cell Properties', () => {
    c.ed.ed.edit('edit table cell', n, () => {
      if (text.changed && text.value !== null) n.items[1] = text.value;
      writeTextStyle(n, { face: faceOf(font.value), bold: bold.value === true, italic: italic.value === true, h: h.value ?? undefined, v: v.value ?? undefined, size: size.value ?? undefined, color: color.value ?? undefined });
      const f = n.child('fill') ?? n.set('fill', [list('type', sym('none'))], ['span', 'margins']);
      const wanted = fill.value ?? '';
      if (wanted) {
        f.set('type', [sym('color')]);
        f.set('color', colorNode(wanted).items.slice(1), ['type']);
      } else if (fillType === 'color') f.set('type', [sym('none')]);
      const cur = [0, 1, 2, 3].map((i) => (m ? m.argNum(i) : 0.9525));
      const next = [mLeft.value ?? cur[0]!, mTop.value ?? cur[1]!, mRight.value ?? cur[2]!, mBottom.value ?? cur[3]!].map((x) => round6(Math.max(0, x)));
      if (next.some((x, i) => x !== cur[i])) n.set('margins', next, ['size']);
    });
  });
}

// ───────────── 文字格式列（字型、粗斜體、對齊、方向、大小、顏色） ─────────────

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
  const h = hAlignToggles(d, st.h);
  const v = vAlignToggles(d, st.v);
  const angle = ((Math.round(getAt(n).angle) % 360) + 360) % 360;
  const orient = orientToggles(d, angle === 90 || angle === 270);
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
  // KiCad：缺少的範本欄位以空值加進表格（Show＝範本的 Visible、Show Name 關、置中對齊）；按 OK 才寫進符號
  const templated = missingTemplates(before.map((r) => r.name), c.fieldTemplates?.() ?? []).map((t): FieldRow => ({ name: t.name, value: '', show: t.visible, showName: false, hAlign: 'Center', vAlign: 'Center', italic: false, bold: false }));
  const grid = new FieldsGrid(d, [...before, ...templated], { newAlign: { h: 'Center', v: 'Center' } });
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
