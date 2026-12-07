// Footprint Text Properties 對話框（文字工具按下去之後開啟；D14-3，版面抄自 KiCad 10.0.8 的截圖）：
// Text；Layer、Knockout、Keep upright；Font、粗體／斜體、水平與垂直對齊、鏡射；Width／Height／Thickness；
// Offset X／Y、Orientation；底下一行說明所屬的封裝。預設值（大小與線寬）依 Graphics Defaults，水平靠左、垂直靠下（實測）。
import { BOARD_LAYERS } from '@webos/fp-editor';
import {
  CheckCtrl,
  ChoiceCtrl,
  KiDialog,
  TextCtrl,
  ToggleCtrl,
  UnitCtrl,
  formGrid,
  hbox,
  kdLabel,
  toggleSeparator,
} from '@webos/kicad-ui';
import type { TextSpec } from './controller';

const FONTS = ['KiCad Font', 'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Noto Sans Mono', 'Nimbus Sans', 'Nimbus Roman', 'Nimbus Mono PS'];
const H = [
  { value: 'left', icon: '⇤', title: 'Align left' },
  { value: 'center', icon: '↔', title: 'Align center' },
  { value: 'right', icon: '⇥', title: 'Align right' },
] as const;
const V = [
  { value: 'top', icon: '⤒', title: 'Align top' },
  { value: 'center', icon: '↕', title: 'Align middle' },
  { value: 'bottom', icon: '⤓', title: 'Align bottom' },
] as const;

/** 開啟對話框；OK 回傳設定，取消回傳 null。 */
export async function textDialog(initial: TextSpec, footprintInfo: string): Promise<TextSpec | null> {
  const d = new KiDialog({ title: 'Footprint Text Properties', ok: 'OK', cancel: 'Cancel' });
  const text = new TextCtrl(d, initial.text);
  const layer = new ChoiceCtrl(
    d,
    BOARD_LAYERS.map((l) => ({ value: l.id, label: l.name })),
    initial.layer,
  );
  const knockout = new CheckCtrl(d, 'Knockout', initial.knockout);
  const upright = new CheckCtrl(d, 'Keep upright', initial.keepUpright);
  const font = new ChoiceCtrl(d, FONTS, initial.font);
  const style = new ToggleCtrl(
    d,
    [
      { value: 'bold', icon: 'B', title: 'Bold' },
      { value: 'italic', icon: 'I', title: 'Italic' },
    ],
    [...(initial.bold ? ['bold' as const] : []), ...(initial.italic ? ['italic' as const] : [])],
    false,
  );
  const h = new ToggleCtrl(d, H, [initial.halign as 'left'], true);
  const v = new ToggleCtrl(d, V, [initial.valign as 'bottom'], true);
  const mirror = new ToggleCtrl(d, [{ value: 'mirror', icon: 'Я', title: 'Mirror' }], initial.mirror ? ['mirror'] : [], false);
  const width = new UnitCtrl(d, initial.width, { label: 'Width:' });
  const height = new UnitCtrl(d, initial.height, { label: 'Height:' });
  const thickness = new UnitCtrl(d, initial.thickness, { label: 'Thickness:' });
  const x = new UnitCtrl(d, initial.at.x, { label: 'Offset X:' });
  const y = new UnitCtrl(d, initial.at.y, { label: 'Offset Y:' });
  const angle = new UnitCtrl(d, initial.angle, { kind: 'angle', label: 'Orientation:' });
  d.body.append(
    formGrid('auto 1fr', kdLabel('Text:'), text.el),
    hbox(kdLabel('Layer:'), layer.el, knockout.el, upright.el),
    hbox(kdLabel('Font:'), font.el, style.el, toggleSeparator(), h.el, toggleSeparator(), v.el, toggleSeparator(), mirror.el),
    formGrid('auto auto auto auto auto auto', width.labelEl!, width.el, width.unitEl, x.labelEl!, x.el, x.unitEl, height.labelEl!, height.el, height.unitEl, y.labelEl!, y.el, y.unitEl, thickness.labelEl!, thickness.el, thickness.unitEl, angle.labelEl!, angle.el, angle.unitEl),
    kdLabel(footprintInfo),
  );
  d.initialFocus = text.el;
  if (!(await d.show())) return null;
  const num = (c: UnitCtrl, fallback: number): number => c.value ?? fallback;
  return {
    text: text.value ?? '',
    layer: layer.value ?? initial.layer,
    knockout: knockout.value === true,
    keepUpright: upright.value === true,
    bold: style.has('bold'),
    italic: style.has('italic'),
    font: font.value ?? initial.font,
    halign: h.value ?? 'left',
    valign: v.value ?? 'bottom',
    mirror: mirror.has('mirror'),
    width: num(width, initial.width),
    height: num(height, initial.height),
    thickness: num(thickness, initial.thickness),
    at: { x: num(x, initial.at.x), y: num(y, initial.at.y) },
    angle: num(angle, 0),
  };
}
