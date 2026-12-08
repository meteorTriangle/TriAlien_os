// 觸控精靈：Mutualcap Touch Button、Touch Slider，以及示範用的 DemoArc。規則由 KiCad 10.0.8 的輸出整理。
import { type FootprintWizard, type XY } from './framework';

/** 名稱裡的尺寸：整數不帶小數點（12 → "12"，12.13 → "12.13"）。 */
const dim = (v: number): string => String(v);

const box = (hx: number, hy: number): XY[] => [
  [-hx, -hy],
  [hx, -hy],
  [hx, hy],
  [-hx, hy],
  [-hx, -hy],
];

// ── DemoArc ──
// 一段絲印圓弧：起點在圓心正下方 r，轉 angle 度（KiCad 畫面方向為順時針）；角度為負時 KiCad 會把起訖點對調。

export const demoArcWizard: FootprintWizard = {
  name: 'DemoArc',
  description: 'Test for arc',
  params: [
    { page: 'demo', name: 'radius', type: 'mm', value: '8' },
    { page: 'demo', name: 'centerX', type: 'mm', value: '0' },
    { page: 'demo', name: 'centerY', type: 'mm', value: '0' },
    { page: 'demo', name: 'angle', type: 'degrees', value: '90' },
  ],
  check() {},
  value() {
    return 'Arc';
  },
  build(p, b) {
    const r = p.mm('demo', 'radius');
    const cx = p.mm('demo', 'centerX');
    const cy = p.mm('demo', 'centerY');
    const a = p.num('demo', 'angle');
    b.reference.text = 'demo**';
    b.reference.at = [0, -1, 0];
    b.value.at = [0, 1, 0];
    const at = (deg: number): XY => {
      const t = (deg * Math.PI) / 180;
      return [cx - r * Math.sin(t), cy + r * Math.cos(t)];
    };
    const s = at(0);
    const e = at(a);
    if (a < 0) b.arc(e, at(a / 2), s, 'F.SilkS', 0.15);
    else b.arc(s, at(a / 2), e, 'F.SilkS', 0.15);
  },
};

// ── Mutualcap Touch Button ──
// 外電極（1 號）：上下兩條寬 ow 的橫條、兩側的直條，以及寬 ow/2 的梳齒；內電極（2 號）：寬 iw 的梳齒與底部橫條。
// 梳齒交錯，相鄰中心距 d = 3·ow/4 + iw/2；內電極梳齒 m 根（最外側兩根），外電極 m − 1 根；
// m 取讓兩側直條至少 ow 寬的最大值：m = ⌊(W/2 + iw/2)/d⌋ − 1（剛好相等時的取捨 KiCad 的輸出沒有涵蓋）。

export const mutualcapButtonWizard: FootprintWizard = {
  name: 'Mutualcap Touch Button',
  description: 'Wizard for Mutual Capacitance Touch Buttons.',
  params: [
    { page: 'Pads', name: 'Width', type: 'mm', value: '12' },
    { page: 'Pads', name: 'Height', type: 'mm', value: '12' },
    { page: 'Pads', name: 'Outer electrode width', type: 'mm', value: '1' },
    { page: 'Pads', name: 'Inner electrode width', type: 'mm', value: '0.1' },
    { page: 'Pads', name: 'Draw line around button', type: 'bool', value: '1' },
  ],
  check() {},
  value(p) {
    return `TouchButton-${dim(p.mm('Pads', 'Width'))}x${dim(p.mm('Pads', 'Height'))}mm`;
  },
  build(p, b) {
    const W = p.mm('Pads', 'Width');
    const H = p.mm('Pads', 'Height');
    const ow = p.mm('Pads', 'Outer electrode width');
    const iw = p.mm('Pads', 'Inner electrode width');
    const pad = (n: string, at: XY, size: XY): void => b.pad({ number: n, type: 'smd', shape: 'rect', at, size, layers: ['F.Cu'] });

    const d = (3 * ow) / 4 + iw / 2;
    const m = Math.max(0, Math.floor((W / 2 + iw / 2) / d + 1e-9) - 1);
    const fingers = 2 * m - 1;
    const outerX = (m - 1) * d;
    // 外電極
    pad('1', [0, -H / 2 + ow / 2], [W, ow]);
    pad('1', [0, H / 2 - ow / 2], [W, ow]);
    const sideIn = outerX + iw / 2 + ow / 2;
    const side = W / 2 - sideIn;
    for (const k of [-1, 1]) pad('1', [k * (W / 2 - side / 2), 0], [side, H - 2 * ow]);
    const fy = (-ow - iw) / 2;
    const fl = H - 3 * ow - iw;
    const iy = H / 2 - 1.5 * ow;
    for (let i = 0; i < fingers; i++) {
      const x = (i - (fingers - 1) / 2) * d;
      if (i % 2 === 0) pad('2', [x, 0], [iw, 2 * iy]);
      else pad('1', [x, fy], [ow / 2, fl]);
    }
    // 內電極底部橫條
    if (m > 0) pad('2', [0, iy - iw / 2], [2 * (outerX + iw / 2), iw]);

    if (p.bool('Pads', 'Draw line around button')) b.polyline(box(W / 2, H / 2), 'F.SilkS', 0.12);
    b.polyline(box(W / 2 + 0.25, H / 2 + 0.25), 'F.CrtYd', 0.05);
    b.text('user', '${REFERENCE}', [0, 0, 0], 'F.Fab', { size: [1, 1], thickness: null });
    b.reference.at = [0, -(H / 2 + 1), 0];
    b.value.at = [0, H / 2 + 1, 0];
  },
};

// ── Touch Slider ──
// n 個電極沿 x 排列（間距 L/n），每個電極在每條 band（高 h = W/bands）上由矩形、左側的三角（尖端朝左）
// 與右側上下兩個三角（合成朝左的缺口）組成，相鄰電極彼此嵌合；w = (L/n − clearance)/2。
// 第一個電極沒有左側三角、最後一個沒有右側三角，兩端的矩形寬 5w/3、往外延伸。

export const touchSliderWizard: FootprintWizard = {
  name: 'Touch Slider',
  description: 'Capacitive Touch Slider wizard',
  params: [
    { page: 'Pads', name: 'steps', type: 'integer', value: '4' },
    { page: 'Pads', name: 'bands', type: 'integer', value: '2' },
    { page: 'Pads', name: 'width', type: 'mm', value: '10' },
    { page: 'Pads', name: 'length', type: 'mm', value: '50' },
    { page: 'Pads', name: 'clearance', type: 'mm', value: '1' },
  ],
  check(p) {
    p.min('Pads', 'steps', 2);
    // bands 的下限 KiCad 的輸出沒有涵蓋（1 可以）；取 1，避免除以 0。
    p.min('Pads', 'bands', 1);
  },
  value(p) {
    return `TouchSlider-${p.int('Pads', 'steps')}_${dim(p.mm('Pads', 'length'))}x${dim(p.mm('Pads', 'width'))}mm`;
  },
  build(p, b) {
    const n = p.int('Pads', 'steps');
    const bands = p.int('Pads', 'bands');
    const W = p.mm('Pads', 'width');
    const L = p.mm('Pads', 'length');
    const c = p.mm('Pads', 'clearance');
    b.attr = ['smd'];
    const layers = ['F.Cu', 'F.Mask'];
    const step = L / n;
    const w = (step - c) / 2;
    const wEnd = (5 * w) / 3;
    const h = W / bands;
    for (let k = 0; k < n; k++) {
      const num = String(k + 1);
      const x = -L / 2 + (k + 0.5) * step;
      for (let j = 0; j < bands; j++) {
        const y = -W / 2 + (j + 0.5) * h;
        if (k > 0) b.pad({ number: num, type: 'smd', shape: 'trapezoid', at: [x - w, y], size: [w, h / 2], rectDelta: [-h / 2, 0], layers });
        if (k === 0) b.pad({ number: num, type: 'smd', shape: 'rect', at: [x + w / 2 - wEnd / 2, y], size: [wEnd, h], layers });
        else if (k === n - 1) b.pad({ number: num, type: 'smd', shape: 'rect', at: [x - w / 2 + wEnd / 2, y], size: [wEnd, h], layers });
        else b.pad({ number: num, type: 'smd', shape: 'rect', at: [x, y], size: [w, h], layers });
        if (k < n - 1) {
          b.pad({ number: num, type: 'smd', shape: 'trapezoid', at: [x + w / 2, y - h / 4], size: [w, h / 2], rectDelta: [0, -w], layers });
          b.pad({ number: num, type: 'smd', shape: 'trapezoid', at: [x + w / 2, y + h / 4], size: [w, h / 2], rectDelta: [0, w], layers });
        }
      }
    }
    b.reference.at = [0, -(W / 2 + 1.95), 0];
    b.value.at = [0, -(W / 2 + 0.65), 0];
  },
};
