// Edit › Edit Text & Graphics Properties…（D14-10，14-D）：KiCad 10.0.8 錄製（rec-fpdlg.sh 的 textgfx）的
// 「Edit Text and Graphic Properties」——Scope（參考編號、值、其他欄位、圖形、文字、尺寸標註）、Filter Items
// （By layer、Selected items only）、Action（Set to specified values／Set to layer default values），按鈕 Apply、
// Close、Apply and Close。每次 Apply 是一步復原。勾選狀態在工作階段內保留（KiCad 用靜態變數記住）。
import { SList, bboxEmpty, bboxUnion, list, yesNo, type EdaEditor, type FootprintDoc } from '@webos/eda-core';
import { CheckCtrl, ChoiceCtrl, GRAPHIC_ROWS, KiDialog, LEAVE_UNCHANGED, UnitCtrl, formGrid, hbox, kdLabel, staticBox } from '@webos/kicad-ui';
import { itemBBox, listItems, type FpItem } from '@webos/fp-editor';
import { round6 } from '../shared/kicad-props';
import { layerClassOf, type GraphicDefaults } from './draw';
import { DIALOG_LAYERS } from './item-dialogs';
import { FONTS, applyTextSpec, textSpecOf } from './text-dialog';

export interface GlobalEditCtx {
  editor: EdaEditor;
  doc: FootprintDoc;
  selection: ReadonlySet<SList>;
  defaults: GraphicDefaults;
}

const SCOPES = [
  ['refs', 'Reference designators'],
  ['values', 'Values'],
  ['fields', 'Other footprint fields'],
  ['graphics', 'Graphic items'],
  ['texts', 'Text items'],
  ['dims', 'Dimension items'],
] as const;
type Scope = (typeof SCOPES)[number][0];

const SHAPES = new Set(['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve']);

/** 工作階段內記住的設定。 */
const state = {
  scope: new Set<Scope>(),
  byLayer: false,
  layer: null as string | null,
  selectedOnly: false,
  layerDefaults: false,
};

function scopeOf(n: SList): Scope | null {
  if (n.head === 'property') {
    const name = n.argText(0);
    return name === 'Reference' ? 'refs' : name === 'Value' ? 'values' : 'fields';
  }
  if (n.head === 'fp_text' || n.head === 'fp_text_box') return 'texts';
  if (SHAPES.has(n.head)) return 'graphics';
  if (n.head === 'dimension') return 'dims';
  return null;
}

const isText = (n: SList): boolean => n.head === 'property' || n.head === 'fp_text';

/** 封裝的中心（Center on footprint）：焊盤與圖形的外框中心（不含文字）。 */
function footprintCenter(doc: FootprintDoc): { x: number; y: number } {
  let b = bboxEmpty();
  for (const it of listItems(doc.shape()) as FpItem[]) if (it.kind !== 'text' && it.kind !== 'field') b = bboxUnion(b, itemBBox(it));
  return Number.isFinite(b.minX) ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : { x: 0, y: 0 };
}

export async function editTextAndGraphicsDialog(ctx: GlobalEditCtx): Promise<boolean> {
  let applied = false;
  const layerLabels = DIALOG_LAYERS.map((l) => l.label);
  const apply = (): void => {
    d.commitAll();
    state.scope = new Set(scopes.filter(([, c]) => c.value === true).map(([k]) => k));
    state.byLayer = byLayer.value === true;
    state.layer = DIALOG_LAYERS.find((l) => l.label === filterLayer.value)?.value ?? null;
    state.selectedOnly = selOnly.value === true;
    state.layerDefaults = defaultsMode.checked;
    const root = ctx.doc.root;
    const targets = root.lists().filter((n) => {
      const s = scopeOf(n);
      if (!s || !state.scope.has(s)) return false;
      if (state.byLayer && state.layer && n.text('layer') !== state.layer) return false;
      if (state.selectedOnly && !ctx.selection.has(n)) return false;
      return true;
    });
    if (!targets.length) return;
    const newLayer = DIALOG_LAYERS.find((l) => l.label === layer.value)?.value ?? null;
    const center = centerOn.value === true ? footprintCenter(ctx.doc) : null;
    ctx.editor.edit('Edit text and graphics', targets, () => {
      for (const n of targets) {
        if (state.layerDefaults) {
          const c = ctx.defaults.classes[layerClassOf(n.text('layer') ?? '')];
          if (SHAPES.has(n.head)) setStrokeWidth(n, c.lineWidth);
          if (isText(n)) {
            const before = textSpecOf(n);
            applyTextSpec(n, before, { ...before, width: c.textWidth, height: c.textHeight, thickness: c.textThickness, italic: c.italic, keepUpright: false });
          }
          continue;
        }
        if (newLayer) {
          const l = n.child('layer');
          if (l) l.items[1] = newLayer;
        }
        if (n.head === 'property' && visible.value !== null) {
          if (visible.value) n.removeChild('hide');
          else n.set('hide', [yesNo(true)], ['layer', 'unlocked', 'at']);
        }
        if (SHAPES.has(n.head) && lineWidth.value !== null) setStrokeWidth(n, lineWidth.value);
        if (isText(n)) {
          const before = textSpecOf(n);
          const r = { ...before };
          if (font.value !== null) r.font = font.value;
          if (bold.value !== null) r.bold = bold.value;
          if (italic.value !== null) r.italic = italic.value;
          if (upright.value !== null) r.keepUpright = upright.value;
          if (textW.value !== null) r.width = textW.value;
          if (textH.value !== null) r.height = textH.value;
          if (textT.value !== null) r.thickness = textT.value;
          if (center) r.at = { ...center };
          applyTextSpec(n, before, r);
        }
      }
    });
    applied = true;
  };

  const d = new KiDialog({
    title: 'Edit Text and Graphic Properties',
    ok: 'Apply and Close',
    cancel: 'Close',
    className: 'fp-global-edit',
    extraButtons: [{ label: 'Apply', onClick: () => apply() }],
    onOk: () => {
      apply();
      return true;
    },
  });
  const scopes = SCOPES.map(([k, l]) => [k, new CheckCtrl(d, l, state.scope.has(k))] as const);
  const byLayer = new CheckCtrl(d, 'By layer:', state.byLayer);
  const filterLayer = new ChoiceCtrl<string>(d, layerLabels, state.layer ? (DIALOG_LAYERS.find((l) => l.value === state.layer)?.label ?? '') : '');
  const selOnly = new CheckCtrl(d, 'Selected items only', state.selectedOnly);

  const specified = radio('Set to specified values:', !state.layerDefaults);
  const defaultsMode = radio('Set to layer default values:', state.layerDefaults);
  const layer = new ChoiceCtrl<string>(d, layerLabels, null);
  const visible = new CheckCtrl(d, 'Visible  (fields only)', null);
  const lineWidth = new UnitCtrl(d, null);
  const font = new ChoiceCtrl<string>(d, FONTS, null);
  const bold = new CheckCtrl(d, 'Bold', null);
  const textW = new UnitCtrl(d, null);
  const italic = new CheckCtrl(d, 'Italic', null);
  const textH = new UnitCtrl(d, null);
  const upright = new CheckCtrl(d, 'Keep upright', null);
  const textT = new UnitCtrl(d, null);
  const centerOn = new CheckCtrl(d, 'Center on footprint', false);
  const specifiedBox = formGrid(
    'auto auto auto 1fr auto',
    kdLabel('Layer:'), layer.el, kdLabel(''), kdLabel(''), visible.el,
    kdLabel('Line thickness:'), lineWidth.el, lineWidth.unitEl, kdLabel(''), kdLabel(''),
    kdLabel('Font:'), font.el, kdLabel(''), kdLabel(''), bold.el,
    kdLabel('Text width:'), textW.el, textW.unitEl, kdLabel(''), italic.el,
    kdLabel('Text height:'), textH.el, textH.unitEl, kdLabel(''), upright.el,
    kdLabel('Text thickness:'), textT.el, textT.unitEl, kdLabel(''), centerOn.el,
  );
  specifiedBox.classList.add('fp-ge-specified');

  // Set to layer default values：Preferences › Graphics Defaults 的表（唯讀）
  const t = document.createElement('table');
  t.className = 'fp-ge-defaults';
  const head = t.insertRow();
  for (const h of ['', 'Line Thickness', 'Text Width', 'Text Height', 'Text Thickness', 'Italic', 'Keep Upright']) head.insertCell().textContent = h;
  for (const r of GRAPHIC_ROWS) {
    const c = ctx.defaults.classes[r.key];
    const tr = t.insertRow();
    tr.insertCell().textContent = r.label;
    tr.insertCell().textContent = `${round6(c.lineWidth)} mm`;
    for (const v of r.text ? [c.textWidth, c.textHeight, c.textThickness] : []) tr.insertCell().textContent = `${round6(v)} mm`;
    if (r.text) {
      for (const on of [c.italic, false]) {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = on;
        cb.disabled = true;
        tr.insertCell().append(cb);
      }
    }
  }
  const sync = (): void => {
    const def = defaultsMode.checked;
    for (const c of [layer, font]) c.disabled = def;
    for (const c of [visible, bold, italic, upright, centerOn]) c.disabled = def;
    for (const c of [lineWidth, textW, textH, textT]) c.disabled = def;
    t.classList.toggle('disabled', !def);
    filterLayer.disabled = byLayer.value !== true;
  };
  for (const r of [specified, defaultsMode]) r.addEventListener('change', sync);
  byLayer.onChange(sync);

  d.body.append(
    hbox(staticBox('Scope', ...scopes.map(([, c]) => c.el)), staticBox('Filter Items', hbox(byLayer.el, filterLayer.el), selOnly.el)),
    staticBox('Action', radioLabel(specified, 'Set to specified values:'), specifiedBox, radioLabel(defaultsMode, 'Set to layer default values:'), t),
  );
  sync();
  await d.show();
  return applied;

  function radio(_label: string, checked: boolean): HTMLInputElement {
    const r = document.createElement('input');
    r.type = 'radio';
    r.name = 'fp-ge-action';
    r.checked = checked;
    return r;
  }
}

function radioLabel(r: HTMLInputElement, text: string): HTMLElement {
  const l = document.createElement('label');
  l.className = 'kd-check fp-ge-radio';
  l.append(r, document.createTextNode(` ${text}`));
  return l;
}

function setStrokeWidth(n: SList, w: number): void {
  const s = n.child('stroke') ?? n.set('stroke', [list('width', round6(w))], ['end', 'pts', 'mid', 'center', 'start']);
  s.set('width', [round6(w)]);
}

export { LEAVE_UNCHANGED };
