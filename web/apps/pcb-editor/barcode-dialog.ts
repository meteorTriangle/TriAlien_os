// Barcode Properties（Place › Add Barcode 與編輯既有條碼，15-D2）。版面照 KiCad 10.0.8 的錄製
// （rec-pcb9 barcode-new、rec-pcb11 bc-*-new）：最上面 Text 欄；Locked、Knockout、Show text；左欄 Layer、Position X／Y、
// Size X／Y、Orientation、Text size、Min margin X／Y（停用、0）；中欄 Code（Code 39、Code 128、Data Matrix、QR Code、
// Micro QR Code）與 Error Correction（~20% L、~37% M、~55% Q、~65% H）兩組單選；右邊是預覽（板子背景色、層的顏色）。
// 預設值（錄製）：QR Code、L、Show text、Size 40 × 40… 這裡由呼叫端給（新條碼見 main.ts）。
import { BARCODE_LABELS, type BarcodeKind, type EcLevel } from '@webos/barcode';
import { drawText } from '@webos/fp-editor';
import { barcodeGeometry, barcodePrims, type Barcode } from '@webos/pcb-core';
import { CheckCtrl, ComboCtrl, KiDialog, RadioCtrl, TextCtrl, UnitCtrl, formGrid, hbox, kdLabel, staticBox, vbox, type LengthUnits } from '@webos/kicad-ui';
import { list } from '@webos/eda-core';
import { layerChoice } from '../shared/shape-dialog';
import { userCoords } from '../shared/user-coords';

export interface BarcodeSpec {
  text: string;
  locked: boolean;
  knockout: boolean;
  showText: boolean;
  layer: string;
  at: { x: number; y: number };
  w: number;
  h: number;
  angle: number;
  textHeight: number;
  kind: BarcodeKind;
  ecc: EcLevel;
}

export interface BarcodeDialogCtx {
  units?: () => LengthUnits;
  layers: readonly { value: string; label: string }[];
  layerColor?(id: string): string | undefined;
  /** 預覽的背景色（板子的背景）。 */
  background: string;
}

const ANGLES = ['0', '90', '-90', '180'];
/** Code 框由上而下的順序（錄製）。 */
const CODES: readonly BarcodeKind[] = ['code39', 'code128', 'datamatrix', 'qr', 'microqr'];
const ECC: readonly { value: EcLevel; label: string }[] = [
  { value: 'L', label: '~20% (Level L)' },
  { value: 'M', label: '~37% (Level M)' },
  { value: 'Q', label: '~55% (Level Q)' },
  { value: 'H', label: '~65% (Level H)' },
];

/**
 * 預覽（rec-pcb11 bc-rect-typed：280 × 421 px 的框）：符號中心放在框中心，條碼連文字的外框縮放到框的七成
 * （10 × 6 的 QR 寬 196 px），文字照板上的畫法（KiCad 筆畫字）。
 */
function drawPreview(c: HTMLCanvasElement, s: BarcodeSpec, ctx: BarcodeDialogCtx): void {
  const dpr = window.devicePixelRatio || 1;
  const cw = c.clientWidth || 280;
  const ch = c.clientHeight || 421;
  c.width = Math.round(cw * dpr);
  c.height = Math.round(ch * dpr);
  const g = c.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = ctx.background;
  g.fillRect(0, 0, cw, ch);
  const b: Barcode = { node: list('barcode'), at: { x: 0, y: 0 }, angle: 0, layer: 'F.SilkS', w: s.w, h: s.h, text: s.text, textHeight: s.textHeight, kind: s.kind, ecc: s.ecc, hide: !s.showText, knockout: s.knockout, locked: false };
  const geo = barcodeGeometry(b);
  if (!geo.symbol || s.w <= 0 || s.h <= 0) return;
  const bw = geo.box.maxX - geo.box.minX;
  const bh = geo.box.maxY - geo.box.minY;
  const k = Math.min((cw * 0.7) / bw, (ch * 0.7) / bh);
  g.translate(cw / 2, ch / 2);
  g.scale(k, k);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const color = ctx.layerColor?.(s.layer) ?? '#f2eda1';
  for (const p of barcodePrims(b, { color, alpha: 1 }, { color: ctx.background, alpha: 1 })) {
    if (p.alpha <= 0) continue;
    if (p.kind === 'text') {
      drawText(g, p);
      continue;
    }
    if (p.kind !== 'poly') continue;
    g.fillStyle = p.color;
    g.beginPath();
    for (const ring of [p.pts, ...(p.holes ?? [])]) {
      ring.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      g.closePath();
    }
    g.fill('evenodd');
  }
}

export async function barcodeDialog(s: BarcodeSpec, ctx: BarcodeDialogCtx, title = 'Barcode Properties'): Promise<BarcodeSpec | null> {
  const d = new KiDialog({ title, ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-barcode-dialog' });
  const text = new TextCtrl(d, s.text);
  const locked = new CheckCtrl(d, 'Locked', s.locked);
  const knockout = new CheckCtrl(d, 'Knockout', s.knockout);
  const show = new CheckCtrl(d, 'Show text', s.showText);
  const layer = layerChoice(d, s.layer, ctx);
  const x = new UnitCtrl(d, s.at.x, { coord: { axis: 'x', t: userCoords } });
  const y = new UnitCtrl(d, s.at.y, { coord: { axis: 'y', t: userCoords } });
  const w = new UnitCtrl(d, s.w);
  const h = new UnitCtrl(d, s.h);
  const angle = new ComboCtrl(d, String(s.angle), () => ANGLES);
  const th = new UnitCtrl(d, s.textHeight);
  const mx = new UnitCtrl(d, 0);
  const my = new UnitCtrl(d, 0);
  mx.el.disabled = true;
  my.el.disabled = true;
  const code = new RadioCtrl<BarcodeKind>(d, CODES.map((k) => ({ value: k, label: BARCODE_LABELS[k] })), s.kind);
  const ecc = new RadioCtrl<EcLevel>(d, ECC, s.ecc);
  const preview = document.createElement('canvas');
  preview.className = 'pcb-barcode-preview';
  const read = (): BarcodeSpec => ({
    text: text.value ?? '',
    locked: locked.value === true,
    knockout: knockout.value === true,
    showText: show.value === true,
    layer: layer.value ?? s.layer,
    at: { x: x.value ?? s.at.x, y: y.value ?? s.at.y },
    w: w.value ?? s.w,
    h: h.value ?? s.h,
    angle: Number(angle.value ?? '0') || 0,
    textHeight: th.value ?? s.textHeight,
    kind: code.value ?? s.kind,
    ecc: ecc.value ?? s.ecc,
  });
  // 錯誤更正只有 QR 與 Micro QR 有（Code 39／128、Data Matrix 時停用：推定，錄製只看過 QR 的狀態）
  const sync = (): void => {
    const k = code.value ?? s.kind;
    ecc.disabled = k !== 'qr' && k !== 'microqr';
    drawPreview(preview, read(), ctx);
  };
  code.onChange(sync);
  d.body.addEventListener('input', sync);
  d.body.addEventListener('change', sync);
  const mm = (u: UnitCtrl): HTMLElement => u.unitEl;
  const deg = kdLabel('°');
  deg.classList.add('pcb-barcode-unit');
  // 版面照 rec-pcb11 bc-rect-typed（820 px 寬）：Orientation 與 Text size、Text size 與 Min margin 之間各空一段；
  // Min margin 兩列整列停用（灰字）。
  const gap = (): HTMLElement => {
    const e = document.createElement('div');
    e.className = 'pcb-barcode-gap';
    return e;
  };
  mm(mx).classList.add('disabled');
  mm(my).classList.add('disabled');
  const left = formGrid(
    'auto auto auto',
    kdLabel('Layer:'), layer.el, kdLabel(''),
    kdLabel('Position X:'), x.el, mm(x),
    kdLabel('Position Y:'), y.el, mm(y),
    kdLabel('Size X:'), w.el, mm(w),
    kdLabel('Size Y:'), h.el, mm(h),
    kdLabel('Orientation:'), angle.el, deg,
    gap(),
    kdLabel('Text size:'), th.el, mm(th),
    gap(),
    kdLabel('Min margin X:', true), mx.el, mm(mx),
    kdLabel('Min margin Y:', true), my.el, mm(my),
  );
  left.classList.add('pcb-barcode-left');
  const mid = vbox(staticBox('Code', code.el), staticBox('Error Correction', ecc.el));
  mid.classList.add('pcb-barcode-mid');
  const flags = hbox(locked.el, knockout.el, show.el);
  flags.classList.add('pcb-barcode-flags');
  const fields = hbox(left, mid);
  fields.classList.add('pcb-barcode-fields');
  const controls = vbox(flags, fields);
  controls.classList.add('pcb-barcode-controls');
  const main = hbox(controls, preview);
  main.classList.add('pcb-barcode-main');
  const textRow = hbox(kdLabel('Text:'), text.el);
  textRow.classList.add('pcb-barcode-textrow');
  d.body.append(textRow, main);
  d.initialFocus = text.el;
  const shown = d.show();
  requestAnimationFrame(sync);
  if (!(await shown)) return null;
  return read();
}
