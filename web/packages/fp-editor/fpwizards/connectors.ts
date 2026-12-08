// 連接器精靈：Micromatch SMD connectors、FPC (SMT connector)。規則由 KiCad 10.0.8 的輸出整理。
import { type FootprintWizard, type XY, roundToGrid } from './framework';

const SILK = 0.12;
const CRTYD = 0.05;
const SMD_LAYERS = ['F.Cu', 'F.Mask', 'F.Paste'];

// ── Micromatch ──
// 焊盤交錯兩排：奇數號在上排 y = −rs/2，偶數號在下排並往右錯開 stagger；同排間距 pitch。
// 本體（絲印）高 5 mm，半寬 n/4·pitch + 0.96；上排左端與下排右端各留 0.5 mm 的短線，另一端停在 bx − pitch/2 − 0.5；
// 「draw lock」在右側畫 0.7 mm 深、2.5 mm 高的缺口。Courtyard：本體 + 0.25、焊盤外緣 + 0.25（不取整）。

export const micromatchWizard: FootprintWizard = {
  name: 'Micromatch SMD connectors',
  description: 'Micromatch (with lock and w/o lock), footprint wizard',
  params: [
    { page: 'Body', name: 'draw lock', type: 'bool', value: '1' },
    { page: 'Pads', name: 'pad count', type: 'integer', value: '8' },
    { page: 'Pads', name: 'pad width', type: 'mm', value: '1.5' },
    { page: 'Pads', name: 'pad length', type: 'mm', value: '3.0' },
    { page: 'Pads', name: 'pad pitch', type: 'mm', value: '2.54' },
    { page: 'Pads', name: 'row spacing', type: 'mm', value: '5.2' },
    { page: 'Pads', name: 'stagger_offset', type: 'mm', value: '1.27' },
  ],
  check(p) {
    p.multiple('Pads', 'pad count', 2);
  },
  value(p) {
    return `ConnectorMicromatch-${p.int('Pads', 'pad count')}`;
  },
  build(p, b) {
    const n = p.int('Pads', 'pad count');
    const w = p.mm('Pads', 'pad width');
    const len = p.mm('Pads', 'pad length');
    const pitch = p.mm('Pads', 'pad pitch');
    const rs = p.mm('Pads', 'row spacing');
    const st = p.mm('Pads', 'stagger_offset');
    const lock = p.bool('Body', 'draw lock');
    b.attr = ['smd'];
    b.descr = micromatchWizard.value(p);

    const half = n / 2;
    const x0 = -((half - 1) * pitch + st) / 2;
    for (let i = 0; i < n; i++) {
      const k = Math.floor(i / 2);
      const bottom = i % 2 === 1;
      b.pad({
        number: String(i + 1),
        type: 'smd',
        shape: 'rect',
        at: [x0 + k * pitch + (bottom ? st : 0), bottom ? rs / 2 : -rs / 2],
        size: [w, len],
        layers: SMD_LAYERS,
      });
    }

    const bx = (half * pitch) / 2 + 0.96;
    const by = 2.5;
    const gap = bx - pitch / 2 - 0.5;
    b.polyline(
      [
        [-(bx - 0.5), -by],
        [-bx, -by],
        [-bx, by],
        [-gap, by],
      ],
      'F.SilkS',
      SILK,
    );
    const right: XY[] = lock
      ? [
          [bx, -by],
          [bx, -1.25],
          [bx - 0.7, -1.25],
          [bx - 0.7, 1.25],
          [bx, 1.25],
          [bx, by],
        ]
      : [
          [bx, -by],
          [bx, by],
        ];
    b.polyline([[gap, -by], ...right, [bx - 0.5, by]], 'F.SilkS', SILK);

    const cx = bx + 0.25;
    const cy = rs / 2 + len / 2 + 0.25;
    b.polyline(
      [
        [-cx, -cy],
        [cx, -cy],
        [cx, cy],
        [-cx, cy],
        [-cx, -cy],
      ],
      'F.CrtYd',
      CRTYD,
    );
    b.text('user', '${REFERENCE}', [0, 0, 0], 'F.Fab', { size: [1, 1], thickness: null });
    b.reference.at = [0, -(cy + 1), 0];
    b.value.at = [0, cy + 1, 0];
  },
};

// ── FPC ──
// 焊盤一排在 y = 0；兩個固定焊盤（編號 0）在最外側焊盤再往外 shield_to_pad、y = from_top。
// 絲印：焊盤列上下 h/2 + 0.18 的兩條橫線、本體兩側（半寬 n·pitch/2），及包住固定焊盤的框（外緣 + 0.36，上 −0.24、下 + 0.12）。
// Courtyard：x、下緣四捨五入（偶數）到 0.05 mm；上緣見 courtyardTop。

/**
 * FPC courtyard 上緣（取正值）。KiCad 的輸出只有 h = 0.8、1.6、2.4（剛好在格點上）與 1.73（1.265 → 1.3）四個點；
 * 1.265 進到 1.3 不是 0.05 的偶數捨入（那會是 1.25），這裡取無條件進位到 0.05。
 */
const courtyardTop = (h: number): number => {
  const nm = Math.round((h / 2 + 0.4) * 1e6);
  return (Math.ceil(nm / 50000) * 50000) / 1e6;
};

export const fpcWizard: FootprintWizard = {
  name: 'FPC (SMT connector)',
  description: 'FPC (SMT connector) Footprint Wizard',
  params: [
    { page: 'Pads', name: 'n', type: 'integer', value: '40' },
    { page: 'Pads', name: 'pitch', type: 'mm', value: '0.5' },
    { page: 'Pads', name: 'width', type: 'mm', value: '0.25' },
    { page: 'Pads', name: 'height', type: 'mm', value: '1.6' },
    { page: 'Shield', name: 'shield_to_pad', type: 'mm', value: '1.6' },
    { page: 'Shield', name: 'from_top', type: 'mm', value: '1.3' },
    { page: 'Shield', name: 'width', type: 'mm', value: '1.5' },
    { page: 'Shield', name: 'height', type: 'mm', value: '2' },
  ],
  check() {},
  value(p) {
    return `FPC_${p.int('Pads', 'n')}`;
  },
  build(p, b) {
    const n = p.int('Pads', 'n');
    const pitch = p.mm('Pads', 'pitch');
    const w = p.mm('Pads', 'width');
    const h = p.mm('Pads', 'height');
    const s2p = p.mm('Shield', 'shield_to_pad');
    const ft = p.mm('Shield', 'from_top');
    const sw = p.mm('Shield', 'width');
    const sh = p.mm('Shield', 'height');
    b.attr = ['smd'];

    const x0 = -((n - 1) * pitch) / 2;
    for (let i = 0; i < n; i++) {
      b.pad({ number: String(i + 1), type: 'smd', shape: 'rect', at: [x0 + i * pitch, 0], size: [w, h], layers: SMD_LAYERS });
    }
    const xs = -x0 + s2p;
    for (const sx of [-xs, xs]) {
      b.pad({ number: '0', type: 'smd', shape: 'rect', at: [sx, ft], size: [sw, sh], layers: SMD_LAYERS });
    }

    const bx = (n * pitch) / 2;
    const a = h / 2 + 0.18;
    const yt = ft - sh / 2 - 0.24;
    const yb = ft + sh / 2 + SILK;
    const ox = xs + sw / 2 + 0.36;
    const L = (s: XY, e: XY): void => b.line(s, e, 'F.SilkS', SILK);
    L([-bx, -a], [bx, -a]);
    L([-bx, a], [bx, a]);
    for (const k of [-1, 1]) {
      L([k * bx, yt], [k * bx, -a]);
      L([k * bx, a], [k * bx, yb]);
      L([k * bx, yb], [k * ox, yb]);
      L([k * ox, yt], [k * bx, yt]);
      L([k * ox, yb], [k * ox, yt]);
    }

    const cx = roundToGrid(ox + 0.24, 0.05);
    const cyTop = courtyardTop(h);
    const cyBot = roundToGrid(ft + sh / 2 + 0.35, 0.05);
    const C = (s: XY, e: XY): void => b.line(s, e, 'F.CrtYd', CRTYD);
    C([-cx, -cyTop], [-cx, cyBot]);
    C([-cx, -cyTop], [cx, -cyTop]);
    C([-cx, cyBot], [cx, cyBot]);
    C([cx, -cyTop], [cx, cyBot]);
    b.reference.at = [0, h / 2 + 1.15, 0];
    b.value.at = [0, h / 2 + 2.3, 0];
  },
};
