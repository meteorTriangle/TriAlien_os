// Footprint Text Properties 對話框（文字工具按下去之後開啟；D14-3，版面抄自 KiCad 10.0.8 的截圖）：
// Text；Layer、Knockout、Keep upright；Font、粗體／斜體、水平與垂直對齊、鏡射；Width／Height／Thickness；
// Offset X／Y、Orientation；底下一行說明所屬的封裝。預設值（大小與線寬）依 Graphics Defaults，水平靠左、垂直靠下（實測）。
import { SList, Sym, getAt, list, sym, yesNo } from '@webos/eda-core';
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
import { round6 } from '../shared/kicad-props';
import type { TextSpec } from './controller';
import { layerChoice } from './item-dialogs';

export const FONTS = ['KiCad Font', 'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Noto Sans Mono', 'Nimbus Sans', 'Nimbus Roman', 'Nimbus Mono PS'];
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

export interface TextDialogOptions {
  /** 欄位（Reference、Value…）：標題是 `Footprint <名稱> Properties`、文字列的標籤是 `<名稱>:`，多一個 Show 勾選框。 */
  field?: { name: string; show: boolean };
  /** 層下拉左側的色塊。 */
  layerColor?(id: string): string | undefined;
}

/** Reference 的編號部分（KiCad 開對話框時只選取它：`R12` 選 `12`、`REF**` 選 `**`）。 */
export function referenceNumberRange(ref: string): [number, number] {
  let i = ref.length;
  while (i > 0 && /[0-9?*]/.test(ref[i - 1]!)) i--;
  return i === ref.length ? [0, ref.length] : [i, ref.length];
}

/** 開啟對話框；OK 回傳設定，取消回傳 null。 */
export async function textDialog(initial: TextSpec, footprintInfo: string, opts: TextDialogOptions = {}): Promise<(TextSpec & { show?: boolean }) | null> {
  const f = opts.field;
  const d = new KiDialog({ title: f ? `Footprint ${f.name} Properties` : 'Footprint Text Properties', ok: 'OK', cancel: 'Cancel' });
  const text = new TextCtrl(d, initial.text);
  const show = f ? new CheckCtrl(d, 'Show', f.show) : null;
  const layer = layerChoice(d, initial.layer, { layerColor: opts.layerColor });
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
    formGrid('auto 1fr', kdLabel(f ? `${f.name}:` : 'Text:'), text.el),
    hbox(kdLabel('Layer:'), layer.el, knockout.el, upright.el, ...(show ? [show.el] : [])),
    hbox(kdLabel('Font:'), font.el, style.el, toggleSeparator(), h.el, toggleSeparator(), v.el, toggleSeparator(), mirror.el),
    formGrid('auto auto auto auto auto auto', width.labelEl!, width.el, width.unitEl, x.labelEl!, x.el, x.unitEl, height.labelEl!, height.el, height.unitEl, y.labelEl!, y.el, y.unitEl, thickness.labelEl!, thickness.el, thickness.unitEl, angle.labelEl!, angle.el, angle.unitEl),
    kdLabel(footprintInfo),
  );
  d.initialFocus = text.el;
  const shown = d.show();
  if (f?.name === 'Reference' && text.el instanceof HTMLInputElement) text.el.setSelectionRange(...referenceNumberRange(text.el.value));
  if (!(await shown)) return null;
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
    ...(show ? { show: show.value !== false } : {}),
  };
}

// ───────────── 既有文字的讀寫（編輯文字、Reference／Value 欄位；D14-10） ─────────────

const atomStr = (a: unknown): string => String(a instanceof Sym ? a.text : a);

/** `(fp_text …)`／`(property …)` → 對話框的值。`(size 高 寬)`：KiCad 先寫字高。 */
export function textSpecOf(n: SList): TextSpec {
  const at = getAt(n);
  const e = n.child('effects');
  const f = e?.child('font');
  const size = f?.child('size');
  const justify = e?.child('justify')?.atoms().map(atomStr) ?? [];
  const layer = n.child('layer');
  return {
    text: n.head === 'property' ? (n.argText(1) ?? '') : (n.argText(1) ?? ''),
    layer: layer?.argText(0) ?? 'F.SilkS',
    knockout: layer?.atoms().some((a) => a instanceof Sym && a.text === 'knockout') ?? false,
    keepUpright: !n.flag('unlocked'),
    bold: f?.flag('bold') ?? false,
    italic: f?.flag('italic') ?? false,
    font: f?.text('face') ?? 'KiCad Font',
    halign: justify.includes('left') ? 'left' : justify.includes('right') ? 'right' : 'center',
    valign: justify.includes('top') ? 'top' : justify.includes('bottom') ? 'bottom' : 'center',
    mirror: justify.includes('mirror'),
    width: size ? size.argNum(1) : 1,
    height: size ? size.argNum(0) : 1,
    thickness: f?.num('thickness', 0.15) ?? 0.15,
    at: { x: at.x, y: at.y },
    angle: at.angle,
  };
}

/** 對話框的值寫回文字節點（只改有差的部分，其餘照檔案原樣）。 */
export function applyTextSpec(n: SList, before: TextSpec, r: TextSpec): void {
  if (r.text !== before.text) n.items[n.head === 'property' ? 2 : 2] = r.text;
  if (r.at.x !== before.at.x || r.at.y !== before.at.y || r.angle !== before.angle) {
    n.set('at', [round6(r.at.x), round6(r.at.y), round6(r.angle)]);
  }
  if (r.keepUpright !== before.keepUpright) {
    if (r.keepUpright) n.removeChild('unlocked');
    else n.set('unlocked', [yesNo(true)], ['at']);
  }
  if (r.layer !== before.layer || r.knockout !== before.knockout) n.set('layer', [r.layer, ...(r.knockout ? [sym('knockout')] : [])], ['at', 'unlocked']);
  let e = n.child('effects');
  if (!e) {
    e = list('effects', list('font', list('size', 1, 1), list('thickness', 0.15)));
    n.push(e);
  }
  let f = e.child('font');
  if (!f) {
    f = list('font');
    e.items.splice(1, 0, f);
  }
  if (r.font !== before.font) {
    if (r.font === 'KiCad Font') f.removeChild('face');
    else if (f.child('face')) f.set('face', [r.font]);
    else f.items.splice(1, 0, list('face', r.font));
  }
  if (r.width !== before.width || r.height !== before.height) f.set('size', [round6(r.height), round6(r.width)], ['face']);
  if (r.thickness !== before.thickness) f.set('thickness', [round6(r.thickness)], ['size']);
  for (const k of ['bold', 'italic'] as const) {
    if (r[k] === before[k]) continue;
    if (r[k]) f.set(k, [yesNo(true)], ['size', 'thickness']);
    else f.removeChild(k);
  }
  if (r.halign !== before.halign || r.valign !== before.valign || r.mirror !== before.mirror) {
    const j = [r.halign === 'center' ? '' : r.halign, r.valign === 'center' ? '' : r.valign, r.mirror ? 'mirror' : ''].filter(Boolean);
    if (j.length === 0) e.removeChild('justify');
    else e.set('justify', j.map((x) => sym(x)), ['font']);
  }
}
