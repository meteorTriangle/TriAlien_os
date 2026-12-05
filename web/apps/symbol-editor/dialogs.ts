// 符號編輯器的對話框（KiCad 10.0.8 的錄製：scripts/kicad10-ui/dialogs/rec-sym.sh，D12A-44）：Pin Properties、
// Graphic Properties（矩形、圓、弧、多邊形、曲線）、Text Properties、Text Box Properties、Library Symbol Properties。
// 按 OK 時所有修改是一個復原步驟，只寫回改過的值。
//
// 座標：KiCad 內部 Y 朝下，庫檔 Y 朝上，所以 Y 顯示為檔案的 −y（與 Properties 面板相同）。庫檔的 text 角度是 0.1°。
import { SList, Sym, getAt, list, serializeInline, setAt, sym, unitLetters } from '@webos/eda-core';
import {
  CheckCtrl,
  ChoiceCtrl,
  ColorCtrl,
  FieldsGrid,
  KiDialog,
  PIN_ICONS,
  RadioCtrl,
  SpinCtrl,
  TableGrid,
  TextCtrl,
  UnitCtrl,
  collapsible,
  formGrid,
  hbox,
  hint,
  kdButton,
  kdLabel as label,
  notebook,
  spacer,
  staticBox,
  toggleSeparator,
  toolRow,
  vbox,
  type LengthUnits,
} from '@webos/kicad-ui';
import type { ItemInfo, ItemRef, PinInfo, PinPatch, SymbolEditor } from '@webos/sym-editor';
import {
  LINE_STYLE_NAMES,
  UNSUPPORTED,
  boldItalic,
  boxes,
  faceOf,
  fieldRows,
  fieldsChanged,
  fontCombo,
  hAlignToggles,
  orientToggles,
  span,
  styleFile,
  styleIcon,
  styleOf,
  vAlignToggles,
  widthOf,
  writeFields,
  type LineStyleName,
} from '../shared/kicad-dialogs';
import { colorNode, colorOf, readTextStyle, round6, setStroke, writeTextStyle } from '../shared/kicad-props';
import { PIN_STYLE_NAMES, PIN_TYPE_NAMES } from './props';

export interface SymDialogContext {
  e: SymbolEditor;
  /** 目前的符號。 */
  name: string;
  /** 編輯器目前的單元與 body style（取消「Common to all units」時搬回這裡）。 */
  unit: number;
  bodyStyle: number;
  units: () => LengthUnits;
  /** 改完之後通知（重畫、更新面板）。 */
  changed(): void;
  /** Pin Properties 的預覽（畫在 canvas 上）。 */
  pinPreview?(canvas: HTMLCanvasElement, pin: PinInfo): void;
  /** Library Symbol Properties 改了符號名稱。 */
  renamed?(to: string): void;
}

/**
 * 對話框按 OK 時套用：一個復原步驟。符號沒有任何改變時（直接按 OK）收回，不產生復原步驟、不標記修改。
 * 回傳 OK／Cancel（放置新物件時，OK 但沒改也算放置）。
 */
async function run(d: KiDialog, c: SymDialogContext, title: string, apply: () => void): Promise<boolean> {
  const ok = await d.show();
  if (!ok) return false;
  const node = c.e.node(c.name);
  const before = serializeInline(node);
  const h = c.e.history;
  h.begin(title);
  try {
    apply();
  } catch (err) {
    h.rollback();
    throw err;
  }
  if (serializeInline(node) === before) h.rollback();
  else h.commit();
  c.changed();
  return true;
}

const isPrivate = (node: SList) => node.items.some((x, i) => i > 0 && x instanceof Sym && x.text === 'private');

/** Private 勾選框（與 Properties 面板相同，唯讀）。 */
function privateCheck(d: KiDialog, node: SList, text: string): CheckCtrl {
  const c = new CheckCtrl(d, text, isPrivate(node));
  c.disabled = true;
  c.el.title = UNSUPPORTED;
  return c;
}

/** Common to all units／body styles：單元 0、body style 0 是共用。只有一個單元（或沒有 De Morgan）時停用。 */
function commonChecks(d: KiDialog, c: SymDialogContext, ref: ItemRef, unitsText: string) {
  const units = new CheckCtrl(d, unitsText, ref.unit === 0);
  const bodies = new CheckCtrl(d, 'Common to all body styles', ref.bodyStyle === 0);
  units.disabled = c.e.unitCount(c.name) <= 1;
  bodies.disabled = c.e.bodyStyleCount(c.name) <= 1;
  /** 套用（在其他修改之後，搬動會改變 ref）。 */
  const apply = (r: ItemRef) => {
    const u = units.value === null ? r.unit : units.value ? 0 : r.unit === 0 ? c.unit : r.unit;
    const b = bodies.value === null ? r.bodyStyle : bodies.value ? 0 : r.bodyStyle === 0 ? c.bodyStyle : r.bodyStyle;
    if (u !== r.unit || b !== r.bodyStyle) c.e.moveItemsTo([r], { unit: u, bodyStyle: b });
  };
  return { units, bodies, apply };
}

/** 選取的項目 → 對應的對話框。 */
export function editItemDialog(i: ItemInfo, c: SymDialogContext, opts: { title?: string } = {}): Promise<boolean> {
  if (i.kind === 'pin') return pinDialog(i, c, opts);
  if (i.kind === 'textbox') return textDialog(i, c, opts);
  if (i.graphic.kind === 'text') return textDialog(i, c, opts);
  return graphicDialog(i, c, opts);
}

// ───────────── Pin Properties ─────────────

const PIN_ORIENTATIONS: readonly [number, string][] = [
  [0, 'Right'],
  [180, 'Left'],
  [90, 'Up'],
  [270, 'Down'],
];

const typeLabel = (k: string) => PIN_TYPE_NAMES.find(([v]) => v === k)?.[1] ?? 'Unspecified';
const typeKey = (l: string) => PIN_TYPE_NAMES.find(([, n]) => n === l)?.[0] ?? 'unspecified';
const styleLabel = (k: string) => PIN_STYLE_NAMES.find(([v]) => v === k)?.[1] ?? 'Line';
const styleKey = (l: string) => PIN_STYLE_NAMES.find(([, n]) => n === l)?.[0] ?? 'line';

function pinDialog(i: ItemInfo & { kind: 'pin' }, c: SymDialogContext, opts: { title?: string }): Promise<boolean> {
  const p = i.pin;
  const d = new KiDialog({ title: opts.title ?? 'Pin Properties', units: c.units, className: 'kd-pin-dlg' });
  const name = new TextCtrl(d, p.name);
  const number = new TextCtrl(d, p.number);
  const type = new ChoiceCtrl(
    d,
    PIN_TYPE_NAMES.map(([k, l]) => ({ value: k, label: l })),
    p.type,
    { icon: (k) => PIN_ICONS.type(k) },
  );
  const style = new ChoiceCtrl(
    d,
    PIN_STYLE_NAMES.map(([k, l]) => ({ value: k, label: l })),
    p.style,
    { icon: (k) => PIN_ICONS.style(k) },
  );
  const x = new UnitCtrl(d, p.at.x);
  const y = new UnitCtrl(d, -p.at.y);
  const angle0 = ((Math.round(p.angle) % 360) + 360) % 360;
  const orient0 = PIN_ORIENTATIONS.find(([a]) => a === angle0)?.[1] ?? 'Right';
  const orient = new ChoiceCtrl(d, PIN_ORIENTATIONS.map(([, l]) => l), orient0, { icon: (l) => PIN_ICONS.orientation(l) });
  const length = new UnitCtrl(d, p.length);
  const nameSize = new UnitCtrl(d, p.nameSize);
  const numberSize = new UnitCtrl(d, p.numberSize);
  const common = commonChecks(d, c, i.ref, 'Common to all units in symbol');
  const visible = new CheckCtrl(d, 'Visible', !p.hidden);
  const preview = document.createElement('canvas');
  preview.className = 'kd-preview';
  preview.width = 292;
  preview.height = 286;
  const typeNames = PIN_TYPE_NAMES.map(([, l]) => l);
  const styleNames = PIN_STYLE_NAMES.map(([, l]) => l);
  const altRows = p.alternates.map((a) => [a.name, typeLabel(a.type), styleLabel(a.style ?? 'line')]);
  const alts = new TableGrid(
    d,
    [
      { title: 'Alternate Pin Name', width: 'minmax(160px, 1fr)' },
      { title: 'Electrical Type', width: '180px', kind: 'choice', choices: typeNames },
      { title: 'Graphic Style', width: '180px', kind: 'choice', choices: styleNames },
    ],
    altRows,
    { buttons: ['add', 'delete'], newRow: () => ['', typeLabel(type.value ?? p.type), styleLabel(style.value ?? p.style)], cls: 'kd-alt-grid' },
  );
  // KiCad：文字欄與下拉 177 px，數值欄 121 px＋單位
  const wide = (e: HTMLElement) => {
    e.style.width = '177px';
    return span(e, 2, 4);
  };
  const grid = formGrid(
    'auto 121px auto',
    label('Pin name:'),
    wide(name.el),
    label('Pin number:'),
    wide(number.el),
    label('Electrical type:'),
    wide(type.el),
    label('Graphic style:'),
    wide(style.el),
    label('X position:'),
    x.el,
    x.unitEl,
    label('Y position:'),
    y.el,
    y.unitEl,
    label('Orientation:'),
    wide(orient.el),
    label('Pin length:'),
    length.el,
    length.unitEl,
    label('Name text size:'),
    nameSize.el,
    nameSize.unitEl,
    label('Number text size:'),
    numberSize.el,
    numberSize.unitEl,
  );
  grid.classList.add('kd-pin-grid');
  const right = vbox(common.units.el, common.bodies.el, visible.el, label('Preview:'), preview);
  right.classList.add('kd-pin-right');
  d.body.append(hbox(grid, right), collapsible('Alternate pin function definitions', alts.el));
  // 預覽隨欄位更新（含對話框內復原）
  const current = (): PinInfo => ({
    ...p,
    name: name.value ?? p.name,
    number: number.value ?? p.number,
    type: type.value ?? p.type,
    style: style.value ?? p.style,
    at: { x: 0, y: 0 },
    angle: PIN_ORIENTATIONS.find(([, l]) => l === orient.value)?.[0] ?? p.angle,
    length: length.value ?? p.length,
    nameSize: nameSize.value ?? p.nameSize,
    numberSize: numberSize.value ?? p.numberSize,
    hidden: visible.value === false,
  });
  let pending = false;
  const repaint = () => {
    if (pending || !c.pinPreview) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      c.pinPreview!(preview, current());
    });
  };
  for (const ev of ['input', 'change', 'click', 'keyup']) d.el.addEventListener(ev, repaint);
  repaint();
  return run(d, c, opts.title === 'Pin Properties' || !opts.title ? 'Pin Properties' : opts.title, () => {
    const patch: PinPatch = {};
    if (name.value !== null && name.value !== p.name) patch.name = name.value;
    if (number.value !== null && number.value !== p.number) patch.number = number.value;
    if (type.value && type.value !== p.type) patch.type = type.value;
    if (style.value && style.value !== p.style) patch.style = style.value;
    if ((x.changed && x.value !== null) || (y.changed && y.value !== null)) patch.at = { x: round6(x.value ?? p.at.x), y: round6(-(y.value ?? -p.at.y)) };
    if (orient.value !== orient0) patch.angle = PIN_ORIENTATIONS.find(([, l]) => l === orient.value)?.[0] ?? p.angle;
    if (length.changed && length.value !== null) patch.length = round6(Math.max(0, length.value));
    if (nameSize.changed && nameSize.value !== null) patch.nameSize = round6(Math.max(0.001, nameSize.value));
    if (numberSize.changed && numberSize.value !== null) patch.numberSize = round6(Math.max(0.001, numberSize.value));
    if (visible.value !== null && visible.value === p.hidden) patch.hidden = !visible.value;
    const rows = alts.rows;
    if (JSON.stringify(rows) !== JSON.stringify(altRows)) patch.alternates = rows.filter((r) => r[0]!.trim() !== '').map((r) => ({ name: r[0]!.trim(), type: typeKey(r[1]!), style: styleKey(r[2]!) }));
    if (Object.keys(patch).length) c.e.updatePin(i.ref, patch);
    common.apply(i.ref);
  });
}

// ───────────── Graphic Properties ─────────────

/** 填色樣式：Fill Style 的選項 ↔ 檔案的 `(fill (type …))`。 */
const FILL_STYLES: readonly { value: string; label: string }[] = [
  { value: 'none', label: 'Do not fill' },
  { value: 'outline', label: 'Fill with body outline color' },
  { value: 'background', label: 'Fill with body background color' },
  { value: 'color', label: 'Fill with:' },
];

/** 符號本體背景色（KiCad 預設配色的 body background，「Fill with:」色塊的預設值）。 */
const BODY_BACKGROUND = '#ffffc2ff';

function graphicDialog(i: ItemInfo, c: SymDialogContext, opts: { title?: string }): Promise<boolean> {
  const n = i.node;
  const title = opts.title ?? 'Graphic Properties';
  const d = new KiDialog({ title, units: c.units, className: 'kd-sym-graphic' });
  const border = new CheckCtrl(d, 'Border', widthOf(n) >= 0);
  border.disabled = true;
  border.el.title = UNSUPPORTED;
  const width = new UnitCtrl(d, Math.max(0, widthOf(n)));
  const color = new ColorCtrl(d, colorOf(n.child('stroke')));
  const style = new ChoiceCtrl(d, LINE_STYLE_NAMES, styleOf(n, 'Solid') as LineStyleName, { icon: styleIcon });
  const type0 = n.child('fill')?.text('type') ?? 'none';
  const fill = new RadioCtrl(d, FILL_STYLES, FILL_STYLES.some((f) => f.value === type0) ? type0 : null);
  const fillColor0 = colorOf(n.child('fill'));
  const fillColor = new ColorCtrl(d, fillColor0 || BODY_BACKGROUND);
  fill.option(3).append(fillColor.el);
  const priv = privateCheck(d, n, 'Private to Symbol Editor');
  const common = commonChecks(d, c, i.ref, 'Common to all units in symbol');
  d.body.append(
    hbox(
      vbox(border.el, formGrid('auto 121px auto auto auto', label('Width:'), width.el, width.unitEl, label('Color:'), color.el, label('Style:'), span(style.el, 2, 6)), hint("Set border width to 0 to use schematic's default\nline width.")),
      spacer(),
      staticBox('Fill Style', fill.el),
    ),
    hbox(priv.el, spacer(), vbox(common.units.el, common.bodies.el)),
  );
  return run(d, c, title, () => {
    c.e.editItem(i.ref, 'edit graphic properties', () => {
      if (width.changed && width.value !== null) setStroke(n, 'width', round6(Math.max(0, width.value)));
      if (style.value !== null && style.value !== styleOf(n, 'Solid')) setStroke(n, 'type', styleFile(style.value));
      if (color.value !== null && color.value !== colorOf(n.child('stroke'))) setStroke(n, 'color', colorNode(color.value));
      const t = fill.value;
      if (t !== null && t !== type0) (n.child('fill') ?? n.set('fill', [], ['stroke'])).set('type', [sym(t)]);
      if (t === 'color' && fillColor.value !== null && fillColor.value !== fillColor0) n.child('fill')!.set('color', colorNode(fillColor.value).items.slice(1), ['type']);
    });
    common.apply(i.ref);
  });
}

// ───────────── Text Properties／Text Box Properties ─────────────

function textDialog(i: ItemInfo, c: SymDialogContext, opts: { title?: string }): Promise<boolean> {
  const n = i.node;
  const box = i.kind === 'textbox';
  const title = opts.title ?? (box ? 'Text Box Properties' : 'Text Properties');
  const d = new KiDialog({ title, units: c.units, className: 'kd-text-dlg' });
  const text = new TextCtrl(d, n.argText(0) ?? '', { multiline: true });
  const st = readTextStyle(n);
  const font = fontCombo(d, st.face);
  const bi = boldItalic(d, st.bold, st.italic);
  const h = hAlignToggles(d, st.h);
  const v = vAlignToggles(d, st.v);
  // 庫檔的 text 角度以 0.1° 為單位（900＝垂直），文字框是度
  const at = getAt(n);
  const deg = box ? at.angle : at.angle / 10;
  const vertical0 = Math.round(((deg % 180) + 180) % 180) === 90;
  const orient = orientToggles(d, vertical0);
  const size = new UnitCtrl(d, st.size);
  const color = new ColorCtrl(d, st.color);
  const textLabel = label('Text:');
  textLabel.style.alignSelf = 'start';
  d.body.append(
    formGrid('62px 1fr', textLabel, text.el),
    formGrid(
      '62px 1fr',
      label('Font:'),
      toolRow(font.el, toggleSeparator(), bi.el, toggleSeparator(), h.el, toggleSeparator(), v.el, toggleSeparator(), orient.el, toggleSeparator()),
      label('Text size:'),
      hbox(size.el, size.unitEl, label('Color:'), color.el),
    ),
  );
  let boxApply = () => {};
  if (box) {
    const border = new CheckCtrl(d, 'Border', widthOf(n) >= 0);
    border.disabled = true;
    border.el.title = UNSUPPORTED;
    const width = new UnitCtrl(d, Math.max(0, widthOf(n)));
    const bcolor = new ColorCtrl(d, colorOf(n.child('stroke')));
    const style = new ChoiceCtrl(d, LINE_STYLE_NAMES, styleOf(n, 'Solid') as LineStyleName, { icon: styleIcon });
    const fillType = n.child('fill')?.text('type') ?? 'none';
    const fill = new CheckCtrl(d, 'Background fill', fillType !== 'none');
    const fcolor = new ColorCtrl(d, colorOf(n.child('fill')));
    const fl = label('Fill color:');
    const syncFill = (on: boolean) => {
      fcolor.disabled = !on;
      fl.classList.toggle('disabled', !on);
    };
    fill.onChange((on) => syncFill(on === true));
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
  const priv = privateCheck(d, n, 'Private to symbol editor');
  const common = commonChecks(d, c, i.ref, 'Common to all units');
  d.body.append(hbox(priv.el, spacer(), vbox(common.units.el, common.bodies.el)));
  return run(d, c, title, () => {
    const t = text.value;
    if (t !== null && t !== (n.argText(0) ?? '') && t.trim() === '') throw new Error('文字不可為空');
    c.e.editItem(i.ref, `edit ${box ? 'text box' : 'text'} properties`, () => {
      if (t !== null && t !== (n.argText(0) ?? '')) n.items[1] = t;
      const o = orient.value;
      if (o && o !== (vertical0 ? 'v' : 'h')) {
        const a = getAt(n);
        setAt(n, { x: a.x, y: a.y, angle: o === 'v' ? (box ? 90 : 900) : 0 });
      }
      writeTextStyle(n, { face: faceOf(font.value), bold: bi.has('bold'), italic: bi.has('italic'), h: h.value ?? undefined, v: v.value ?? undefined, size: size.value ?? undefined, color: color.value ?? undefined });
      boxApply();
    });
    common.apply(i.ref);
  });
}

// ───────────── Library Symbol Properties ─────────────

const SYMBOL_FIELDS = ['Reference', 'Value', 'Footprint', 'Datasheet', 'Description'];
const DEFAULT_PIN_NAME_OFFSET = 0.508;

export function symbolPropertiesDialog(c: SymDialogContext): Promise<boolean> {
  const { e, name } = c;
  const node = e.node(name);
  const props = e.props(name);
  const derived = e.parentOf(name);
  const footer = [kdButton('Edit Simulation Model...', () => undefined, UNSUPPORTED)];
  const d = new KiDialog({ title: 'Library Symbol Properties', units: c.units, footer, className: 'kd-libsym-dlg' });

  // General
  const before = fieldRows(node, SYMBOL_FIELDS);
  const grid = new FieldsGrid(d, before);
  const symName = new TextCtrl(d, name);
  const keywords0 = e.field(name, 'ki_keywords')?.value ?? '';
  const keywords = new TextCtrl(d, keywords0);
  const parent = new ChoiceCtrl(d, derived ? [derived] : [], derived ?? null);
  if (!derived) parent.select.replaceChildren();
  parent.disabled = true;
  const deriveLabel = label('Derive from symbol:', true);
  const power = new CheckCtrl(d, 'Define as power symbol', props.power !== 'none');
  const local = new CheckCtrl(d, 'Define as local power symbol', props.power === 'local');
  const syncPower = (on: boolean) => (local.disabled = !on);
  power.onChange((v) => syncPower(v === true));
  syncPower(props.power !== 'none');
  const showNumbers = new CheckCtrl(d, 'Show pin number', !props.pinNumbersHidden);
  const showNames = new CheckCtrl(d, 'Show pin name', !props.pinNamesHidden);
  const inside0 = props.pinNamesOffset > 0;
  const inside = new CheckCtrl(d, 'Place pin names inside', inside0);
  const offset = new UnitCtrl(d, props.pinNamesOffset);
  const offsetLabel = label('Position offset:');
  const syncInside = (on: boolean) => {
    offset.disabled = !on;
    offsetLabel.classList.toggle('disabled', !on);
  };
  inside.onChange((v) => syncInside(v === true));
  syncInside(inside0);
  const exSim = new CheckCtrl(d, 'Exclude from simulation', props.excludeFromSim);
  const exBom = new CheckCtrl(d, 'Exclude from bill of materials', !props.inBom);
  const exBoard = new CheckCtrl(d, 'Exclude from board', !props.onBoard);
  const exPos = new CheckCtrl(d, 'Exclude from position files', !props.inPosFiles);
  const general = vbox(
    staticBox('Fields', grid.el),
    formGrid('auto 1fr', label('Symbol name:'), symName.el, label('Keywords:'), keywords.el, deriveLabel, parent.el),
    boxes(
      staticBox('General', power.el, local.el),
      staticBox('Pin Text Options', showNumbers.el, showNames.el, inside.el, hbox(offsetLabel, offset.el, offset.unitEl)),
      staticBox('Attributes', exSim.el, exBom.el, exBoard.el, exPos.el),
    ),
  );
  general.classList.add('kd-libsym-general');
  local.el.classList.add('kd-indent');

  // Units & Body Styles
  const unitCount0 = e.unitCount(name);
  const count = new SpinCtrl(d, unitCount0, 1, 64);
  const interchangeable = new CheckCtrl(d, 'All units are interchangeable', true);
  interchangeable.disabled = true;
  interchangeable.el.title = UNSUPPORTED;
  const unitRow = (u: number) => [unitLetters(u), e.unitName(name, u) ?? ''];
  const names0 = Array.from({ length: unitCount0 }, (_, k) => unitRow(k + 1));
  const unitNames = new TableGrid(d, [{ title: '', width: '36px', kind: 'fixed' }, { title: '', width: '1fr' }], names0, { header: false, cls: 'kd-unit-names' });
  count.onChange((v) => {
    const cur = unitNames.rows;
    const next = Array.from({ length: v }, (_, k) => cur[k] ?? [unitLetters(k + 1), '']);
    if (next.length !== cur.length) unitNames.setRows(next);
  });
  const bodies0 = Array.isArray(props.bodyStyles) ? 'custom' : props.bodyStyles;
  const bodies = new RadioCtrl(
    d,
    [
      { value: 'single', label: 'Single body style' },
      { value: 'demorgan', label: '‘Standard’ and ‘Alternate’ De Morgan body styles' },
      { value: 'custom', label: 'Custom body styles:' },
    ],
    bodies0,
  );
  const customNames = new TableGrid(d, [{ title: '', width: '1fr' }], Array.isArray(props.bodyStyles) ? props.bodyStyles.map((s) => [s]) : [], { header: false, buttons: ['add', 'up', 'down', 'delete'], cls: 'kd-body-names' });
  customNames.disabled = true;
  bodies.option(2).querySelector('input')!.disabled = bodies0 !== 'custom';
  bodies.option(2).title = UNSUPPORTED;
  const ownOnly = [count, interchangeable];
  if (derived) {
    for (const x of ownOnly) x.disabled = true;
    unitNames.disabled = true;
    bodies.disabled = true;
  }
  const unitsPage = boxes(
    staticBox('Symbol Units', hbox(label('Number of units:'), count.el), interchangeable.el, label('Unit display names (optional):'), unitNames.el),
    staticBox('Body Styles', bodies.el, customNames.el),
  );
  unitsPage.classList.add('kd-libsym-units');

  // Footprint Filters
  const filters0 = e.footprintFilters(name);
  const filters = new TableGrid(d, [{ title: '', width: '1fr' }], filters0.map((f) => [f]), { header: false, buttons: ['add', 'edit', 'delete'], cls: 'kd-fp-filters' });
  const filtersPage = vbox(label('Footprint filters:'), filters.el);
  filtersPage.classList.add('kd-libsym-page');

  // Pin Connections
  const jumpers = new CheckCtrl(d, 'All pins with duplicate numbers are jumpers', props.duplicatePinNumbersAreJumpers);
  const groups = new TableGrid(d, [{ title: '', width: '1fr' }], [], { header: false, buttons: ['add', 'delete'], cls: 'kd-jumper-groups' });
  groups.disabled = true;
  groups.el.title = UNSUPPORTED;
  const pinsPage = vbox(jumpers.el, label('Explicit jumper pin groups:'), groups.el);
  pinsPage.classList.add('kd-libsym-page');

  d.body.append(
    notebook([
      { title: 'General', el: general },
      { title: 'Units & Body Styles', el: vbox(unitsPage) },
      { title: 'Footprint Filters', el: filtersPage },
      { title: 'Pin Connections', el: pinsPage },
      { title: 'Embedded Files', el: vbox(hint('Embedded Files：尚未支援')), disabledTitle: UNSUPPORTED },
    ]),
  );
  d.initialFocus = d.body.querySelector('.kd-fvalue');

  return run(d, c, 'Library Symbol Properties', () => {
    const after = grid.rows;
    if (fieldsChanged(before, after)) e.editSymbol(name, 'edit fields', (n) => writeFields(n, before, after));
    if (keywords.value !== null && keywords.value !== keywords0) e.setKeywords(name, keywords.value);
    const pw = power.value ? (local.value ? 'local' : 'global') : 'none';
    if (pw !== props.power) e.setPower(name, pw);
    if (showNumbers.value !== null && showNumbers.value === props.pinNumbersHidden) e.setPinNumbersHidden(name, !showNumbers.value);
    if (showNames.value !== null && showNames.value === props.pinNamesHidden) e.setPinNames(name, { hidden: !showNames.value });
    const off = inside.value ? (offset.value !== null && offset.value > 0 ? round6(offset.value) : DEFAULT_PIN_NAME_OFFSET) : 0;
    if (off !== props.pinNamesOffset) e.setPinNames(name, { offset: off });
    e.setFlags(name, {
      excludeFromSim: exSim.value ?? undefined,
      inBom: exBom.value === null ? undefined : !exBom.value,
      onBoard: exBoard.value === null ? undefined : !exBoard.value,
      inPosFiles: exPos.value === null ? undefined : !exPos.value,
      duplicatePinNumbersAreJumpers: jumpers.value ?? undefined,
    });
    if (!derived) {
      while (e.unitCount(name) < count.value) e.addUnit(name);
      while (e.unitCount(name) > count.value) e.removeUnit(name, e.unitCount(name));
      unitNames.rows.forEach((r, k) => {
        const v = r[1]!.trim() === '' ? undefined : r[1]!.trim();
        if (v !== e.unitName(name, k + 1)) e.setUnitName(name, k + 1, v);
      });
      const b = bodies.value;
      if ((b === 'single' || b === 'demorgan') && b !== bodies0) e.setBodyStyles(name, b);
    }
    const fl = filters.rows.map((r) => r[0]!.trim()).filter((f) => f !== '');
    if (fl.join(' ') !== filters0.join(' ')) e.setFootprintFilters(name, fl);
    const to = symName.value?.trim();
    if (to && to !== name) {
      e.renameSymbol(name, to);
      c.renamed?.(to);
    }
  });
}
