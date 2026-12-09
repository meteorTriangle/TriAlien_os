// Dimension Properties（15-D）：版面照 KiCad 10.0.8 的錄製（rec-pcb9 dim-al-dlg、dim-rad-dlg、leader-new）。
// 三個框：Dimension Format（Value＋Override value、Units、Prefix、Units format、Suffix、Precision、Layer、
// Suppress trailing zeroes、Preview）、Dimension Text（Font＋粗體／斜體／水平對齊／鏡射、Width／Height／Thickness、
// Position X／Y、Orientation、Position mode、Keep aligned with dimension）、Dimension Line（Line thickness、Arrow length、
// Extension line offset、Extension line overshoot（只有對齊與正交）、Arrow direction）。
// 引線的第一個框是 Leader Format（Text、Text frame、Layer），沒有 Position mode。
// 中心標註只有 Layer（Dimension Format）與 Line thickness、Arrow direction（rec-pcb10 dim-ctr-dlg）。
// 文字位置在 Outside／Inline 模式時由標註決定（欄位灰掉）；Keep aligned 勾著時 Orientation 灰掉。
import { SList, list, sym, yesNo } from '@webos/eda-core';
import {
  CheckCtrl,
  ChoiceCtrl,
  ComboCtrl,
  KiDialog,
  TEXT_ICONS,
  TextCtrl,
  ToggleCtrl,
  UnitCtrl,
  formGrid,
  hbox,
  kdLabel,
  staticBox,
  toggleSeparator,
  type LengthUnits,
} from '@webos/kicad-ui';
import { dimFormat, dimType, formatDimension, dimensionValue, updateDimensionText, type DimFormat } from '@webos/pcb-core';
import { round6 } from '../shared/kicad-props';
import { layerChoice } from '../shared/shape-dialog';
import { userCoords } from '../shared/user-coords';
import { BOARD_FONTS, linkIcon } from './text-dialogs';

export interface DimDialogCtx {
  units?: () => LengthUnits;
  layers: readonly { value: string; label: string }[];
  layerColor?(id: string): string | undefined;
}

export const UNITS = ['Inches', 'Mils', 'Millimeters', 'Automatic'];
const UNITS_FORMAT = ['1234', '1234 mm', '1234 (mm)'];
export const PRECISION = ['0', '0.0', '0.00', '0.000', '0.0000', '0.00000', '0.00 in / 0 mils / 0.0 mm', '0.000 / 0 / 0.00', '0.0000 / 0.0 / 0.000', '0.00000 / 0.00 / 0.0000'];
const POSITION = ['Outside', 'Inline', 'Manual'];
const FRAME = ['None', 'Rectangle', 'Circle', 'Rounded Rectangle'];
export const ARROWS = ['Outward', 'Inward'];
const ANGLES = ['0', '90', '-90', '180'];

const num = (n: SList | undefined, k: string, d: number): number => n?.child(k)?.argNum(0) ?? d;

/** 開對話框；OK 時直接改 `n`（呼叫端包成一個復原步驟）並回傳 true。 */
export async function dimensionDialog(n: SList, ctx: DimDialogCtx, apply: (fn: () => void) => void): Promise<boolean> {
  const type = dimType(n);
  const leader = type === 'leader';
  const d = new KiDialog({ title: 'Dimension Properties', ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-dim-dialog' });
  const f = dimFormat(n);
  const style = n.child('style');
  const t = n.child('gr_text');
  const font = t?.child('effects')?.child('font');
  const at = t?.child('at');
  const layer = layerChoice(d, n.text('layer') ?? 'Dwgs.User', ctx);

  // ── Format ──
  const value = new TextCtrl(d, leader ? (f.override ?? '') : f.override ?? formatDimension(dimensionValue(n), { ...f, prefix: '', suffix: '', unitsFormat: 0, override: null }));
  const override = new CheckCtrl(d, 'Override value', f.override !== null);
  const units = new ChoiceCtrl<string>(d, UNITS, UNITS[f.units] ?? 'Automatic');
  const prefix = new TextCtrl(d, f.prefix);
  const unitsFormat = new ChoiceCtrl<string>(d, UNITS_FORMAT, UNITS_FORMAT[f.unitsFormat] ?? '1234');
  const suffix = new TextCtrl(d, f.suffix);
  const precision = new ChoiceCtrl<string>(d, PRECISION, PRECISION[f.precision] ?? '0.0000');
  const suppress = new CheckCtrl(d, 'Suppress trailing zeroes', f.suppressZeroes);
  const preview = kdLabel('');
  const frame = new ChoiceCtrl<string>(d, FRAME, FRAME[num(style, 'text_frame', 0)] ?? 'None');
  const readFormat = (): DimFormat => ({
    prefix: prefix.value ?? '',
    suffix: suffix.value ?? '',
    units: UNITS.indexOf(units.value ?? 'Automatic'),
    unitsFormat: UNITS_FORMAT.indexOf(unitsFormat.value ?? '1234'),
    precision: PRECISION.indexOf(precision.value ?? '0.0000'),
    suppressZeroes: suppress.value === true,
    override: leader || override.value ? (value.value ?? '') : null,
  });
  const syncFormat = (): void => {
    value.disabled = !leader && override.value !== true;
    if (!leader && override.value !== true) value.el.value = formatDimension(dimensionValue(n), { ...readFormat(), prefix: '', suffix: '', unitsFormat: 0, override: null });
    preview.textContent = formatDimension(dimensionValue(n), readFormat());
  };
  for (const c of [override, suppress]) c.onChange(syncFormat);
  for (const c of [units, unitsFormat, precision]) c.onChange(syncFormat);
  for (const c of [prefix, suffix, value]) c.el.addEventListener('input', syncFormat);

  // ── Text ──
  const face = new ComboCtrl(d, font?.text('face') ?? 'KiCad Font', () => BOARD_FONTS);
  const bi = new ToggleCtrl(
    d,
    [
      { value: 'bold', icon: TEXT_ICONS.bold(), title: 'Bold' },
      { value: 'italic', icon: TEXT_ICONS.italic(), title: 'Italic' },
    ],
    [...(font?.flag('bold') ? ['bold' as const] : []), ...(font?.flag('italic') ? ['italic' as const] : [])],
    false,
  );
  const just = t?.child('effects')?.child('justify')?.atoms().map((a) => String((a as { text?: string }).text ?? a)) ?? [];
  const h = new ToggleCtrl(
    d,
    [
      { value: 'left', icon: TEXT_ICONS.alignLeft(), title: 'Align left' },
      { value: 'center', icon: TEXT_ICONS.alignCenter(), title: 'Align center' },
      { value: 'right', icon: TEXT_ICONS.alignRight(), title: 'Align right' },
    ],
    [just.includes('left') ? 'left' : just.includes('right') ? 'right' : 'center'],
    true,
  );
  const mirror = new ToggleCtrl(d, [{ value: 'mirror', icon: 'Я', title: 'Mirror' }], just.includes('mirror') ? ['mirror'] : [], false);
  const width = new UnitCtrl(d, font?.child('size')?.argNum(1) ?? 1);
  const height = new UnitCtrl(d, font?.child('size')?.argNum(0) ?? 1);
  const thickness = new UnitCtrl(d, font?.num('thickness', 0.15) ?? 0.15);
  const px = new UnitCtrl(d, at?.argNum(0) ?? 0, { coord: { axis: 'x', t: userCoords } });
  const py = new UnitCtrl(d, at?.argNum(1) ?? 0, { coord: { axis: 'y', t: userCoords } });
  const angle = new ComboCtrl(d, String(at?.argNum(2) ?? 0), () => ANGLES);
  const mode = new ChoiceCtrl<string>(d, POSITION, POSITION[num(style, 'text_position_mode', 0)] ?? 'Outside');
  const keep = new CheckCtrl(d, 'Keep aligned with dimension', style?.child('keep_text_aligned')?.argText(0) === 'yes');
  const syncText = (): void => {
    const manual = leader || mode.value === 'Manual';
    px.disabled = !manual || leader;
    py.disabled = !manual || leader;
    angle.disabled = keep.value === true;
  };
  mode.onChange(syncText);
  keep.onChange(syncText);

  // ── Line ──
  const lineW = new UnitCtrl(d, num(style, 'thickness', 0.15));
  const arrowLen = new UnitCtrl(d, num(style, 'arrow_length', 1.27));
  const extOff = new UnitCtrl(d, num(style, 'extension_offset', 0.5));
  const overshoot = new UnitCtrl(d, num(style, 'extension_height', 0.58642));
  const arrowDir = new ChoiceCtrl<string>(d, ARROWS, style?.child('arrow_direction')?.argText(0) === 'inward' ? 'Inward' : 'Outward');
  const hasOvershoot = type === 'aligned' || type === 'orthogonal';

  // 欄寬照 KiCad 10.0.8 對話框的控制項位置（rec-pcb10 dim-orth-dlg、dim-ctr-dlg 的 AT-SPI 座標）：
  // Dimension Format 標籤 61、欄位 169、右欄標籤從 416 開始、下拉 199；Dimension Text 標籤 103、欄位 230、
  // 右欄標籤 83；Dimension Line 標籤 109、欄位 199、右欄標籤 171。引線標註沒有錄到，照原本的自動欄寬。
  const W = <T extends HTMLElement>(e: T, px: number): T => {
    e.style.width = `${px}px`;
    e.style.flex = 'none';
    e.style.boxSizing = 'border-box';
    return e;
  };
  const span = <T extends HTMLElement>(e: T, k: number): T => {
    e.style.gridColumn = `span ${k}`;
    return e;
  };
  const grid = (cols: string, ...c: (HTMLElement | string)[]): HTMLElement => {
    const g = formGrid(cols, ...c);
    g.style.columnGap = '0';
    return g;
  };
  const gap = (px: number): HTMLElement => W(kdLabel(''), px);
  // 單位標籤離欄位 5px（KiCad：欄位到 355、mm 從 360 開始）
  for (const u of [width, height, thickness, px, py, lineW, arrowLen, extOff, overshoot]) u.unitEl.style.paddingLeft = '5px';
  const fontRow = (): HTMLElement => {
    const r = hbox(W(kdLabel('Font:'), 103), W(face.el, 294), gap(40), toggleSeparator(), bi.el, toggleSeparator(), h.el, toggleSeparator(), mirror.el, toggleSeparator());
    r.style.gap = '0';
    return r;
  };
  const formatBox = leader
    ? staticBox('Leader Format', formGrid('auto auto auto auto', kdLabel('Text:'), value.el, kdLabel('Text frame:'), frame.el, kdLabel('Layer:'), layer.el, kdLabel(''), kdLabel('')))
    : staticBox(
        'Dimension Format',
        grid(
          '61px 338px 184px 199px',
          kdLabel('Value:'), hbox(W(value.el, 169), override.el), kdLabel('Units:'), W(units.el, 199),
          kdLabel('Prefix:'), W(prefix.el, 169), kdLabel('Units format:'), W(unitsFormat.el, 199),
          kdLabel('Suffix:'), W(suffix.el, 169), kdLabel('Precision:'), W(precision.el, 199),
          kdLabel('Layer:'), W(layer.el, 169), suppress.el, kdLabel(''),
          kdLabel('Preview:'), preview, kdLabel(''), kdLabel(''),
        ),
      );
  const textBox = leader
    ? staticBox(
        'Dimension Text',
        hbox(kdLabel('Font:'), face.el, bi.el, toggleSeparator(), h.el, toggleSeparator(), mirror.el),
        formGrid(
          'auto auto auto auto auto auto',
          kdLabel('Width:'), width.el, width.unitEl, kdLabel('Position X:'), px.el, px.unitEl,
          kdLabel('Height:'), height.el, height.unitEl, kdLabel('Position Y:'), py.el, py.unitEl,
          kdLabel('Thickness:'), thickness.el, thickness.unitEl, kdLabel('Orientation:'), angle.el, kdLabel(''),
          kdLabel(''), kdLabel(''), kdLabel(''), keep.el, kdLabel(''), kdLabel(''),
        ),
      )
    : staticBox(
        'Dimension Text',
        fontRow(),
        grid(
          '103px 230px 35px 69px 83px 230px 32px',
          kdLabel('Width:'), W(width.el, 230), width.unitEl, kdLabel(''), kdLabel('Position X:'), W(px.el, 230), px.unitEl,
          kdLabel('Height:'), W(height.el, 230), height.unitEl, kdLabel(''), kdLabel('Position Y:'), W(py.el, 230), py.unitEl,
          kdLabel('Thickness:'), W(thickness.el, 230), thickness.unitEl, linkIcon(), kdLabel('Orientation:'), span(W(angle.el, 262), 2),
          kdLabel('Position mode:'), span(W(mode.el, 294), 3), span(keep.el, 3),
        ),
      );
  // 中心標註（rec-pcb10 dim-ctr-dlg，762×294）：Dimension Format 只有 Layer，沒有 Dimension Text，
  // Dimension Line 只有 Line thickness（547 寬）與 Arrow direction（579 寬）
  const center = type === 'center';
  const lineBox = center
    ? staticBox('Dimension Line', grid('109px 547px 32px', kdLabel('Line thickness:'), W(lineW.el, 547), lineW.unitEl, kdLabel('Arrow direction:'), span(W(arrowDir.el, 579), 2)))
    : leader
      ? staticBox(
          'Dimension Line',
          formGrid(
            'auto auto auto auto auto auto',
            kdLabel('Line thickness:'), lineW.el, lineW.unitEl, kdLabel('Extension line offset:'), extOff.el, extOff.unitEl,
            kdLabel('Arrow length:'), arrowLen.el, arrowLen.unitEl, kdLabel(''), kdLabel(''), kdLabel(''),
            kdLabel('Arrow direction:'), arrowDir.el, kdLabel(''), kdLabel(''), kdLabel(''), kdLabel(''),
          ),
        )
      : staticBox(
          'Dimension Line',
          grid(
            '109px 199px 72px 171px 199px 32px',
            kdLabel('Line thickness:'), W(lineW.el, 199), lineW.unitEl, kdLabel('Extension line offset:'), W(extOff.el, 199), extOff.unitEl,
            kdLabel('Arrow length:'), W(arrowLen.el, 199), arrowLen.unitEl, ...(hasOvershoot ? [kdLabel('Extension line overshoot:'), W(overshoot.el, 199), overshoot.unitEl] : [kdLabel(''), kdLabel(''), kdLabel('')]),
            kdLabel('Arrow direction:'), span(W(arrowDir.el, 231), 2), kdLabel(''), kdLabel(''), kdLabel(''),
          ),
        );
  if (center) d.body.append(staticBox('Dimension Format', grid('51px 169px', kdLabel('Layer:'), W(layer.el, 169))), lineBox);
  else d.body.append(formatBox, textBox, lineBox);
  syncFormat();
  syncText();
  // KiCad：Value 停用時焦點落在 Override value 勾選框（錄影 pcb10-dim-orth-dlg 的虛線焦點框）
  if (!center && !leader && override.value !== true) d.initialFocus = override.input;
  if (!(await d.show())) return false;

  apply(() => {
    n.set('layer', [layer.value ?? n.text('layer') ?? 'Dwgs.User']);
    if (type !== 'center') {
      const r = readFormat();
      const fl = list('format', list('prefix', r.prefix), list('suffix', r.suffix), list('units', r.units), list('units_format', r.unitsFormat), list('precision', r.precision));
      if (r.suppressZeroes && !leader) fl.push(list('suppress_zeroes', yesNo(true)));
      if (r.override !== null) fl.push(list('override_value', r.override));
      n.set('format', fl.items.slice(1), ['height', 'orientation', 'leader_length', 'pts']);
    }
    const st = n.child('style') ?? list('style');
    const set = (k: string, v: unknown, after: string[]): void => void st.set(k, [v as number], after);
    set('thickness', round6(lineW.value ?? 0.15), []);
    set('arrow_length', round6(arrowLen.value ?? 1.27), ['thickness']);
    if (!leader) set('text_position_mode', POSITION.indexOf(mode.value ?? 'Outside'), ['arrow_length']);
    if (hasOvershoot) {
      st.set('arrow_direction', [sym((arrowDir.value ?? 'Outward').toLowerCase())], ['text_position_mode']);
      set('extension_height', round6(overshoot.value ?? 0.58642), ['arrow_direction']);
    }
    if (leader) set('text_frame', FRAME.indexOf(frame.value ?? 'None'), ['text_position_mode', 'arrow_length']);
    set('extension_offset', round6(extOff.value ?? 0.5), ['extension_height', 'text_frame', 'text_position_mode']);
    if (!leader) st.set('keep_text_aligned', [yesNo(keep.value === true)], ['extension_offset']);
    if (t) {
      t.set('layer', [layer.value ?? 'Dwgs.User']);
      const fo = t.child('effects')?.child('font');
      if (fo) {
        const faceV = (face.value ?? '').trim();
        if (!faceV || faceV === 'KiCad Font') fo.removeChild('face');
        else if (fo.child('face')) fo.set('face', [faceV]);
        else fo.items.splice(1, 0, list('face', faceV));
        fo.set('size', [round6(height.value ?? 1), round6(width.value ?? 1)], ['face']);
        fo.set('thickness', [round6(thickness.value ?? 0.15)], ['size']);
        for (const k of ['bold', 'italic'] as const) {
          if (bi.has(k)) fo.set(k, [yesNo(true)], ['size', 'thickness']);
          else fo.removeChild(k);
        }
      }
      const e = t.child('effects');
      const j = [h.value === 'center' ? '' : (h.value ?? ''), mirror.has('mirror') ? 'mirror' : ''].filter(Boolean);
      if (e) {
        if (j.length) e.set('justify', j.map((x) => sym(x)), ['font']);
        else e.removeChild('justify');
      }
      if (leader || mode.value === 'Manual' || keep.value !== true) {
        t.set('at', [round6(px.value ?? 0), round6(py.value ?? 0), Number(angle.value ?? '0') || 0]);
      }
    }
    updateDimensionText(n);
  });
  return true;
}
