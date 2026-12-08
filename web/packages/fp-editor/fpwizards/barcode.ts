// 條碼精靈：BARCODE USS-39（Code 39）與 2D Barcode QRCode。規則由 KiCad 10.0.8 的輸出整理。
import { type FootprintWizard, type FpBuilder, type XY } from './framework';
import { type EcLevel, encodeQr } from './qrcode';

// ── USS-39 ──
// Code 39 的標準字元表（9 個元素：條、空、條…；1 = 寬）。KiCad 的精靈畫的是「空」而不是「條」（窄 1 格、寬 2 格），
// 字元之間的窄空也畫；每字 12 格加 1 格間隔，首尾加 '*'。格寬 p，第 m 格中心 x = m·p。
// 1 格寬的畫一條直線，2 格寬的畫成框線加中線（線寬都是 p）。外圍以 p/2 為間距畫一圈圈的框，共 ⌈6.35/(p/2)⌉ 圈
// （Margin 參數與 Caption 頁在 KiCad 10 的輸出裡沒有作用）。

const CODE39: Record<string, string> = {
  '0': '000110100',
  '1': '100100001',
  '2': '001100001',
  '3': '101100000',
  '4': '000110001',
  '5': '100110000',
  '6': '001110000',
  '7': '000100101',
  '8': '100100100',
  '9': '001100100',
  A: '100001001',
  B: '001001001',
  C: '101001000',
  D: '000011001',
  E: '100011000',
  F: '001011000',
  G: '000001101',
  H: '100001100',
  I: '001001100',
  J: '000011100',
  K: '100000011',
  L: '001000011',
  M: '101000010',
  N: '000010011',
  O: '100010010',
  P: '001010010',
  Q: '000000111',
  R: '100000110',
  S: '001000110',
  T: '000010110',
  U: '110000001',
  V: '011000001',
  W: '111000000',
  X: '010010001',
  Y: '110010000',
  Z: '011010000',
  '-': '010000101',
  '.': '110000100',
  ' ': '011000100',
  '*': '010010100',
  $: '010101000',
  '/': '010100010',
  '+': '010001010',
  '%': '000101010',
};

/** 內容轉大寫，去掉 Code 39 沒有的字元（例如 ':'）。 */
export function uss39Text(s: string): string {
  return [...s.toUpperCase()].filter((c) => c !== '*' && c in CODE39).join('');
}

/** 精靈畫出的格（true = 畫）：每個字元的空（含字元間隔）。 */
export function uss39Modules(text: string): boolean[] {
  const out: boolean[] = [];
  const chars = ['*', ...text, '*'];
  chars.forEach((c, i) => {
    const pat = CODE39[c]!;
    for (let e = 0; e < 9; e++) {
      const w = pat[e] === '1' ? 2 : 1;
      for (let k = 0; k < w; k++) out.push(e % 2 === 1);
    }
    if (i < chars.length - 1) out.push(true);
  });
  return out;
}

export const uss39Wizard: FootprintWizard = {
  name: 'BARCODE USS-39',
  description: 'USS-39 Barcode',
  params: [
    { page: 'Barcode', name: 'Pixel Width', type: 'mm', value: '0.2' },
    { page: 'Barcode', name: 'Height', type: 'mm', value: '3.0' },
    { page: 'Barcode', name: 'Margin', type: 'mm', value: '2.0' },
    { page: 'Barcode', name: 'Contents', type: 'string', value: 'BARCODE' },
    { page: 'Caption', name: 'Enabled', type: 'bool', value: '1' },
    { page: 'Caption', name: 'Height', type: 'mm', value: '1.2' },
    { page: 'Caption', name: 'Thickness', type: 'mm', value: '0.12' },
  ],
  check() {},
  value(p) {
    return uss39Text(p.str('Barcode', 'Contents'));
  },
  build(p, b) {
    const px = p.mm('Barcode', 'Pixel Width');
    const H = p.mm('Barcode', 'Height');
    const text = uss39Text(p.str('Barcode', 'Contents'));
    b.reference = { ...b.reference, text: 'BARCODE**', at: [0, 0, 0], size: [1.27, 1.27] };
    b.value = { ...b.value, at: [0, 0, 0], size: [1.27, 1.27] };
    const L = (s: XY, e: XY): void => b.line(s, e, 'F.SilkS', px);

    const mods = uss39Modules(text);
    for (let m = 0; m < mods.length; m++) {
      if (!mods[m]) continue;
      const x = m * px;
      if (mods[m + 1]) {
        const x2 = (m + 1) * px;
        L([x, 0], [x, H]);
        L([x, 0], [x2, 0]);
        L([x, H], [x2, H]);
        L([x + px / 2, 0], [x + px / 2, H]);
        L([x2, 0], [x2, H]);
        m++;
      } else {
        L([x, 0], [x, H]);
      }
    }

    const right = (mods.length + 1) * px;
    const stepNm = Math.round((px / 2) * 1e6);
    const frames = Math.ceil(6350000 / stepNm);
    for (let k = 0; k < frames; k++) {
      const d = (k * stepNm) / 1e6;
      const xl = -px - d;
      const xr = right + d;
      const yt = -px / 2 - d;
      const yb = H + px / 2 + d;
      L([xl, yt], [xl, yb]);
      L([xl, yt], [xr, yt]);
      L([xl, yb], [xr, yb]);
      L([xr, yt], [xr, yb]);
    }
    originMark(b);
  },
};

/** 原點標記：F.CrtYd 上的十字與小圓（條碼精靈共用）。 */
function originMark(b: FpBuilder): void {
  b.line([-0.35, 0], [0.35, 0], 'F.CrtYd', 0.05);
  b.line([0, -0.35], [0, 0.35], 'F.CrtYd', 0.05);
  b.circle([0, 0], [0, 0.25], 'F.CrtYd', 0.05);
}

// ── 2D Barcode QRCode ──
// 內容以位元組模式編碼（版本 0 = 自動取最小）。每個深色模組（Negative 時為淺色，含 Border 外框）在模組中心
// 放一個 p×p 的 SMD 方形焊盤（編號空白，只在 F.Cu）及／或一個實心的 F.SilkS 矩形；用 Cu 時另加整片 F.Mask 矩形。
// F.Mask 半寬 N·p/2 + b·p + 0.05、Courtyard 再外 0.05；KiCad 的輸出在這兩者每多一格 border 就多 1 nm，照樣重現。
// 文字：Reference 在下、Value 在上，距中心 (N + 2b)·p/2 + p + 字高，皆在 F.SilkS；Caption 的 Enabled 在輸出裡沒有作用。

const EC_LEVELS: readonly string[] = ['L', 'M', 'Q', 'H'];

function qrOf(p: Parameters<FootprintWizard['build']>[0]) {
  const ecRaw = p.str('Barcode', 'Error Correction Level').toUpperCase();
  const ec = (EC_LEVELS.includes(ecRaw) ? ecRaw : 'M') as EcLevel;
  return encodeQr(new TextEncoder().encode(p.str('Barcode', 'Contents')), ec, p.int('Barcode', 'Type Number'));
}

export const qrWizard: FootprintWizard = {
  name: '2D Barcode QRCode',
  description: 'QR Code barcode generator',
  params: [
    { page: 'Barcode', name: 'Qr Pixel Width', type: 'mm', value: '0.5' },
    { page: 'Barcode', name: 'Border Margin (Px)', type: 'integer', value: '0' },
    { page: 'Barcode', name: 'Error Correction Level', type: 'string', value: 'M', hint: 'One of L(7%), M(15%), Q(25%), H(30%)' },
    { page: 'Barcode', name: 'Type Number', type: 'integer', value: '0', hint: 'Set to 0 for autodetect (will use the smallest possible)' },
    { page: 'Barcode', name: 'Contents', type: 'string', value: 'Example' },
    { page: 'Barcode', name: 'Negative', type: 'bool', value: '0' },
    { page: 'Barcode', name: 'Use SilkS layer', type: 'bool', value: '0' },
    { page: 'Barcode', name: 'Use Cu layer', type: 'bool', value: '1' },
    { page: 'Caption', name: 'Enabled', type: 'bool', value: '1' },
    { page: 'Caption', name: 'Height', type: 'mm', value: '1.0' },
    { page: 'Caption', name: 'Width', type: 'mm', value: '1.0' },
    { page: 'Caption', name: 'Thickness', type: 'mm', value: '0.15' },
  ],
  check(p) {
    // 內容放不進指定版本時 KiCad 的輸出沒有涵蓋；這裡當成參數錯誤。
    if (!qrOf(p)) p.error('Barcode', 'Contents', `value '${p.raw('Barcode', 'Contents')}' does not fit in the QR code`);
  },
  value(p) {
    return p.str('Barcode', 'Contents');
  },
  build(p, b) {
    const q = qrOf(p)!;
    const px = p.mm('Barcode', 'Qr Pixel Width');
    const border = p.int('Barcode', 'Border Margin (Px)');
    const neg = p.bool('Barcode', 'Negative');
    const silk = p.bool('Barcode', 'Use SilkS layer');
    const cu = p.bool('Barcode', 'Use Cu layer');
    const h = p.mm('Caption', 'Height');
    const w = p.mm('Caption', 'Width');
    const t = p.mm('Caption', 'Thickness');
    const N = q.size;
    const c0 = (N - 1) / 2;
    for (let r = -border; r < N + border; r++)
      for (let c = -border; c < N + border; c++) {
        const inside = r >= 0 && c >= 0 && r < N && c < N;
        if ((inside && q.dark[r]![c]!) === neg) continue;
        const x = (c - c0) * px;
        const y = (r - c0) * px;
        if (cu) b.pad({ number: '', type: 'smd', shape: 'rect', at: [x, y], size: [px, px], layers: ['F.Cu'] });
        if (silk) b.rect([x - px / 2, y - px / 2], [x + px / 2, y + px / 2], 'F.SilkS', 0, true);
      }
    const half = (N * px) / 2 + border * (px + 1e-6);
    if (cu) b.rect([-(half + 0.05), -(half + 0.05)], [half + 0.05, half + 0.05], 'F.Mask', 0, true);
    const cy = half + 0.1;
    b.polyline(
      [
        [-cy, -cy],
        [cy, -cy],
        [cy, cy],
        [-cy, cy],
        [-cy, -cy],
      ],
      'F.CrtYd',
      0.05,
    );
    const ty = ((N + 2 * border) * px) / 2 + px + h;
    b.reference = { text: 'QR*****', at: [0, ty, 0], layer: 'F.SilkS', size: [h, w], thickness: t };
    b.value = { ...b.value, at: [0, -ty, 0], layer: 'F.SilkS', size: [h, w], thickness: t };
  },
};
