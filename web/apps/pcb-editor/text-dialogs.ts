// 電路板的 Text Properties 與 Text Box Properties 對話框（15-D）。版面照 KiCad 10.0.8 的錄製
// （`rec-pcb9.sh` text-new、tbox-new）：多行的 Text 欄與 Syntax help、Locked、Layer（文字另有 Knockout）、
// Font 與粗體／斜體／水平對齊／垂直對齊／鏡射、字寬／字高／線寬、Position X／Y（文字）、Orientation，
// 文字框另有 Border、Border width、Border style。預設值依 Board Setup › Text & Graphics 的層類別
// （絲印 1 × 1 mm、線寬 0.1；水平靠左、垂直靠下——text-new 的截圖）。
import {
  CheckCtrl,
  ComboCtrl,
  ChoiceCtrl,
  KiDialog,
  TEXT_ICONS,
  TextCtrl,
  ToggleCtrl,
  UnitCtrl,
  formGrid,
  hbox,
  kdLabel,
  lineStyleIcon,
  linkButton,
  toggleSeparator,
  vbox,
  type LengthUnits,
} from '@webos/kicad-ui';
import { LINE_STYLES } from '../shared/kicad-props';
import { layerChoice } from '../shared/shape-dialog';
import { userCoords } from '../shared/user-coords';

export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'center' | 'bottom';

export interface BoardTextSpec {
  text: string;
  layer: string;
  locked: boolean;
  knockout: boolean;
  font: string;
  bold: boolean;
  italic: boolean;
  halign: HAlign;
  valign: VAlign;
  mirror: boolean;
  /** 字寬、字高（mm）。檔案寫 `(size 高 寬)`。 */
  width: number;
  height: number;
  thickness: number;
  at: { x: number; y: number };
  angle: number;
}

export interface BoardTextBoxSpec extends Omit<BoardTextSpec, 'at' | 'knockout'> {
  border: boolean;
  borderWidth: number;
  /** 檔案的線型（solid／dash／dot／dash_dot／dash_dot_dot）。 */
  borderStyle: string;
}

export interface TextDialogCtx {
  units?: () => LengthUnits;
  layers: readonly { value: string; label: string }[];
  layerColor?(id: string): string | undefined;
  /** Syntax help 的說明視窗（沒給就不做事）。 */
  syntaxHelp?(): void;
}

export const BOARD_FONTS = ['KiCad Font', 'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Noto Sans Mono', 'Nimbus Sans', 'Nimbus Roman', 'Nimbus Mono PS'];
/** Orientation 下拉的選項（推定；錄製只看到可輸入的下拉框）。 */
const ANGLES = ['0', '90', '-90', '180'];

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

/** 共用的部分：文字欄、字型列（粗體、斜體、對齊、鏡射）、大小三欄。 */
function common(d: KiDialog, s: Omit<BoardTextSpec, 'at' | 'knockout'>, ctx: TextDialogCtx) {
  const text = new TextCtrl(d, s.text, { multiline: true });
  text.el.classList.add('pcb-text-area');
  const help = linkButton('Syntax help', () => ctx.syntaxHelp?.());
  const locked = new CheckCtrl(d, 'Locked', s.locked);
  const layer = layerChoice(d, s.layer, ctx);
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
  const mirror = new ToggleCtrl(d, [{ value: 'mirror', icon: 'Я', title: 'Mirror' }], s.mirror ? ['mirror'] : [], false);
  const fontRow = hbox(font.el, style.el, toggleSeparator(), h.el, toggleSeparator(), v.el, toggleSeparator(), mirror.el);
  fontRow.classList.add('pcb-font-row');
  const angle = new ComboCtrl(d, String(s.angle), () => ANGLES);
  const read = () => ({
    text: text.value ?? '',
    layer: layer.value ?? s.layer,
    locked: locked.value === true,
    font: (font.value ?? '').trim() || 'KiCad Font',
    bold: style.has('bold'),
    italic: style.has('italic'),
    halign: (h.value ?? 'left') as HAlign,
    valign: (v.value ?? 'bottom') as VAlign,
    mirror: mirror.has('mirror'),
    angle: Number(angle.value ?? '0') || 0,
  });
  return { text, help, locked, layer, font, fontRow, angle, read };
}

/** 自動線寬的連結圖示（錄製看得到，按下去的行為沒量；這裡只顯示）。 */
export function linkIcon(): HTMLElement {
  const b = document.createElement('span');
  b.className = 'pcb-link-icon';
  b.title = 'Link thickness to text size';
  b.textContent = '🔗';
  return b;
}

export async function boardTextDialog(s: BoardTextSpec, ctx: TextDialogCtx, title = 'Text Properties'): Promise<BoardTextSpec | null> {
  const d = new KiDialog({ title, ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-text-dialog' });
  const c = common(d, s, ctx);
  const knockout = new CheckCtrl(d, 'Knockout', s.knockout);
  const width = new UnitCtrl(d, s.width);
  const height = new UnitCtrl(d, s.height);
  const thickness = new UnitCtrl(d, s.thickness);
  const x = new UnitCtrl(d, s.at.x, { coord: { axis: 'x', t: userCoords } });
  const y = new UnitCtrl(d, s.at.y, { coord: { axis: 'y', t: userCoords } });
  d.body.append(
    vbox(kdLabel('Text:'), c.text.el, c.help),
    c.locked.el,
    hbox(kdLabel('Layer:'), c.layer.el, knockout.el),
    hbox(kdLabel('Font:'), c.fontRow),
    formGrid(
      'auto auto auto auto auto auto auto',
      kdLabel('Width:'), width.el, width.unitEl, kdLabel(''), kdLabel('Position X:'), x.el, x.unitEl,
      kdLabel('Height:'), height.el, height.unitEl, kdLabel(''), kdLabel('Position Y:'), y.el, y.unitEl,
      kdLabel('Thickness:'), thickness.el, thickness.unitEl, linkIcon(), kdLabel('Orientation:'), c.angle.el, kdLabel(''),
    ),
  );
  d.initialFocus = c.text.el;
  if (!(await d.show())) return null;
  return {
    ...c.read(),
    knockout: knockout.value === true,
    width: width.value ?? s.width,
    height: height.value ?? s.height,
    thickness: thickness.value ?? s.thickness,
    at: { x: x.value ?? s.at.x, y: y.value ?? s.at.y },
  };
}

const STYLE_CHOICES = LINE_STYLES.filter(([, f]) => f !== 'default').map(([l]) => l);

export async function boardTextBoxDialog(s: BoardTextBoxSpec, ctx: TextDialogCtx): Promise<BoardTextBoxSpec | null> {
  const d = new KiDialog({ title: 'Text Box Properties', ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-text-dialog pcb-tbox-dialog' });
  const c = common(d, s, ctx);
  const width = new UnitCtrl(d, s.width);
  const height = new UnitCtrl(d, s.height);
  const thickness = new UnitCtrl(d, s.thickness);
  const border = new CheckCtrl(d, 'Border', s.border);
  const bw = new UnitCtrl(d, s.borderWidth);
  const styleLabel = LINE_STYLES.find(([, f]) => f === (s.borderStyle === 'default' ? 'solid' : s.borderStyle))?.[0] ?? 'Solid';
  const bs = new ChoiceCtrl<string>(d, STYLE_CHOICES, styleLabel, { icon: (v) => lineStyleIcon(v) });
  const sync = (): void => {
    bw.el.disabled = border.value !== true;
    bs.disabled = border.value !== true;
  };
  border.onChange(sync);
  d.body.append(
    vbox(kdLabel('Text:'), c.text.el, c.help),
    c.locked.el,
    formGrid('auto auto auto auto', kdLabel('Layer:'), c.layer.el, kdLabel('Orientation:'), c.angle.el),
    hbox(kdLabel('Font:'), c.fontRow),
    formGrid(
      'auto auto auto auto auto auto auto',
      kdLabel('Text width:'), width.el, width.unitEl, kdLabel(''), border.el, kdLabel(''), kdLabel(''),
      kdLabel('Text height:'), height.el, height.unitEl, kdLabel(''), kdLabel('Border width:'), bw.el, bw.unitEl,
      kdLabel('Thickness:'), thickness.el, thickness.unitEl, linkIcon(), kdLabel('Border style:'), bs.el, kdLabel(''),
    ),
  );
  sync();
  d.initialFocus = c.text.el;
  if (!(await d.show())) return null;
  return {
    ...c.read(),
    width: width.value ?? s.width,
    height: height.value ?? s.height,
    thickness: thickness.value ?? s.thickness,
    border: border.value === true,
    borderWidth: bw.value ?? s.borderWidth,
    borderStyle: LINE_STYLES.find(([l]) => l === bs.value)?.[1] ?? 'solid',
  };
}
