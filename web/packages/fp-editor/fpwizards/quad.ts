// BGA、QFP、QFN 精靈（四邊或格狀焊盤）。規則由 KiCad 10.0.8 的輸出整理：本體外框（F.Fab）在第一腳角切 1 mm；
// Courtyard 四捨五入（偶數）到 0.05 mm；第一腳在左上。
import { FpBuilder, type FootprintWizard, type XY, pf, pyRepr, roundToGrid } from './framework';

const SILK = 0.12;
const CRTYD = 0.05;

/** 本體外框：左上切角 c。 */
function fabOutline(b: FpBuilder, hx: number, hy: number, c: number, w: number): void {
  b.polyline(
    [
      [hx, -hy],
      [-hx + c, -hy],
      [-hx, -hy + c],
      [-hx, hy],
      [hx, hy],
      [hx, -hy],
    ],
    'F.Fab',
    w,
  );
}

function crtydBox(b: FpBuilder, hx: number, hy: number): void {
  b.polyline(
    [
      [-hx, -hy],
      [hx, -hy],
      [hx, hy],
      [-hx, hy],
      [-hx, -hy],
    ],
    'F.CrtYd',
    CRTYD,
  );
}

const fabRef = (b: FpBuilder): void => b.text('user', '${REFERENCE}', [0, 0, 0], 'F.Fab', { size: [1, 1], thickness: null });

// ── BGA ──

const BGA_LETTERS = 'ABCDEFGHJKLMNPRTUVWY';

/** BGA 的列名：A…Y（略過 I、O、Q、S、X、Z），之後 AA、AB…。 */
export function bgaRow(i: number): string {
  const n = BGA_LETTERS.length;
  if (i < n) return BGA_LETTERS[i]!;
  return bgaRow(Math.floor(i / n) - 1) + BGA_LETTERS[i % n]!;
}

export const bgaWizard: FootprintWizard = {
  name: 'BGA',
  description: 'Ball Grid Array Footprint Wizard',
  params: [
    { page: 'Pads', name: 'pitch', type: 'mm', value: '1', designator: 'p', hint: '' },
    { page: 'Pads', name: 'size', type: 'mm', value: '0.5' },
    { page: 'Pads', name: 'columns', type: 'integer', value: '5', designator: 'nx' },
    { page: 'Pads', name: 'rows', type: 'integer', value: '5', designator: 'ny' },
    { page: 'Package', name: 'width', type: 'mm', value: '6', designator: 'X' },
    { page: 'Package', name: 'length', type: 'mm', value: '6', designator: 'Y' },
    { page: 'Package', name: 'margin', type: 'mm', value: '0.25', hint: 'Courtyard margin' },
  ],
  check(p) {
    const pitch = p.mm('Pads', 'pitch');
    const w = p.int('Pads', 'columns') * pitch;
    const l = p.int('Pads', 'rows') * pitch;
    p.min('Package', 'width', pf(w), `Package width is too small (< ${pyRepr(pf(w))}mm)`);
    p.min('Package', 'length', pf(l), `Package length is too small (< ${pyRepr(pf(l))}mm`);
    p.min('Package', 'margin', pf(0.2));
  },
  value(p) {
    const nx = p.int('Pads', 'columns');
    const ny = p.int('Pads', 'rows');
    return `BGA-${nx * ny}_${nx}x${ny}_${pyRepr(pf(p.mm('Package', 'width')))}x${pyRepr(pf(p.mm('Package', 'length')))}mm`;
  },
  build(p, b) {
    b.attr = ['smd'];
    const pitch = p.mm('Pads', 'pitch');
    const size = p.mm('Pads', 'size');
    const nx = p.int('Pads', 'columns');
    const ny = p.int('Pads', 'rows');
    const X = p.mm('Package', 'width');
    const Y = p.mm('Package', 'length');
    const hx = X / 2;
    const hy = Y / 2;
    const sx = hx + SILK;
    const sy = hy + SILK;
    const ix = X / 4 + SILK;
    const iy = Y / 4 + SILK;
    b.polyline(
      [
        [-ix, -sy],
        [-hx + 1, -sy],
        [-sx, -hy + 1],
        [-sx, -iy],
      ],
      'F.SilkS',
      SILK,
    );
    b.polyline(
      [
        [-ix, sy],
        [-sx, sy],
        [-sx, iy],
      ],
      'F.SilkS',
      SILK,
    );
    b.polyline(
      [
        [ix, -sy],
        [sx, -sy],
        [sx, -iy],
      ],
      'F.SilkS',
      SILK,
    );
    b.polyline(
      [
        [ix, sy],
        [sx, sy],
        [sx, iy],
      ],
      'F.SilkS',
      SILK,
    );
    b.circle([-hx, -hy], [-hx, -hy + 0.1], 'F.SilkS', 0.2);
    const m = p.mm('Package', 'margin');
    crtydBox(b, roundToGrid(hx + m, 0.05), roundToGrid(hy + m, 0.05));
    fabOutline(b, hx, hy, 1, 0.1);
    fabRef(b);
    b.reference.at = [0, -(hy + 1), 0];
    b.value.at = [0, hy + 1, 0];
    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        b.pad({
          number: `${bgaRow(r)}${c + 1}`,
          type: 'smd',
          shape: 'circle',
          at: [(-(nx - 1) * pitch) / 2 + c * pitch, (-(ny - 1) * pitch) / 2 + r * pitch],
          size: [size, size],
          layers: ['F.Cu', 'F.Mask', 'F.Paste'],
          thermalAngle: null,
        });
      }
    }
  },
};

// ── QFP／QFN 共用：四邊焊盤 ──

interface Side {
  /** 這一邊的焊盤數 */
  count: number;
  /** 焊盤中心到原點的距離（垂直於這一邊） */
  dist: number;
}

/** 左、下、右、上四邊（逆時針，1 號在左邊最上面）。 */
function quadPads(b: FpBuilder, left: Side, bottom: Side, pitch: number, size: XY, shape: 'oval' | 'rect', start = 1): number {
  let num = start;
  const pad = (at: XY, rot: boolean) => b.pad({ number: String(num++), type: 'smd', shape, at, angle: rot ? 90 : undefined, size, layers: ['F.Cu', 'F.Mask', 'F.Paste'] });
  const y0 = (-(left.count - 1) * pitch) / 2;
  const x0 = (-(bottom.count - 1) * pitch) / 2;
  for (let i = 0; i < left.count; i++) pad([-left.dist, y0 + i * pitch], true);
  for (let i = 0; i < bottom.count; i++) pad([x0 + i * pitch, bottom.dist], false);
  for (let i = 0; i < left.count; i++) pad([left.dist, -y0 - i * pitch], true);
  for (let i = 0; i < bottom.count; i++) pad([-x0 - i * pitch, -bottom.dist], false);
  return num;
}

/** 四個角的絲印（a：焊盤列外一個 pitch 的位置；sx／sy：本體 + 0.15）；第一腳角另外處理。 */
function quadCorners(b: FpBuilder, ax: number, ay: number, sx: number, sy: number): void {
  b.polyline(
    [
      [-ax, sy],
      [-sx, sy],
      [-sx, ay],
    ],
    'F.SilkS',
    SILK,
  );
  b.polyline(
    [
      [ax, -sy],
      [sx, -sy],
      [sx, -ay],
    ],
    'F.SilkS',
    SILK,
  );
  b.polyline(
    [
      [ax, sy],
      [sx, sy],
      [sx, ay],
    ],
    'F.SilkS',
    SILK,
  );
}

export const qfpWizard: FootprintWizard = {
  name: 'QFP',
  description: 'Quad Flat Package (QFP) footprint wizard',
  params: [
    { page: 'Pads', name: 'n', type: 'integer', value: '100' },
    { page: 'Pads', name: 'pitch', type: 'mm', value: '0.5', designator: 'e' },
    { page: 'Pads', name: 'width', type: 'mm', value: '0.25', designator: 'X1' },
    { page: 'Pads', name: 'length', type: 'mm', value: '1.5', designator: 'Y1' },
    { page: 'Pads', name: 'horizontal spacing', type: 'mm', value: '15', designator: 'C1' },
    { page: 'Pads', name: 'vertical spacing', type: 'mm', value: '15', designator: 'C2' },
    { page: 'Pads', name: 'oval', type: 'bool', value: '1' },
    { page: 'Package', name: 'width', type: 'mm', value: '14', designator: 'D1' },
    { page: 'Package', name: 'height', type: 'mm', value: '14', designator: 'E1' },
    { page: 'Package', name: 'courtyard margin', type: 'mm', value: '0.25' },
  ],
  check(p) {
    p.min('Pads', 'n', 4);
    p.multiple('Pads', 'n', 4);
    p.min('Package', 'courtyard margin', pf(0.2));
  },
  value: (p) => `QFP-${p.int('Pads', 'n')}_${p.raw('Package', 'width')}x${p.raw('Package', 'height')}_Pitch${p.raw('Pads', 'pitch')}mm`,
  build(p, b) {
    b.attr = ['smd'];
    const n = p.int('Pads', 'n');
    const k = n / 4;
    const pitch = p.mm('Pads', 'pitch');
    const w = p.mm('Pads', 'width');
    const len = p.mm('Pads', 'length');
    const c1 = p.mm('Pads', 'horizontal spacing');
    const c2 = p.mm('Pads', 'vertical spacing');
    const hx = p.mm('Package', 'width') / 2;
    const hy = p.mm('Package', 'height') / 2;
    const sx = hx + 0.15;
    const sy = hy + 0.15;
    const a = ((k - 1) * pitch) / 2 + pitch;
    b.polyline(
      [
        [-a, -sy],
        [-sx, -sy],
        [-sx, -a],
        [-(c1 / 2 + len / 2), -a],
      ],
      'F.SilkS',
      SILK,
    );
    quadCorners(b, a, a, sx, sy);
    const m = p.mm('Package', 'courtyard margin');
    crtydBox(b, roundToGrid(c1 / 2 + len / 2 + m, 0.05), roundToGrid(c2 / 2 + len / 2 + m, 0.05));
    fabOutline(b, hx, hy, 1, 0.1);
    fabRef(b);
    const ty = c2 / 2 + len / 2 + 1;
    b.reference.at = [0, -ty, 0];
    b.value.at = [0, ty, 0];
    quadPads(b, { count: k, dist: c1 / 2 }, { count: k, dist: c2 / 2 }, pitch, [w, len], p.bool('Pads', 'oval') ? 'oval' : 'rect');
  },
};

export const qfnWizard: FootprintWizard = {
  name: 'QFN',
  description: 'Quad Flat No-lead (QFN) footprint wizard',
  params: [
    { page: 'Pads', name: 'nx', type: 'integer', value: '25' },
    { page: 'Pads', name: 'ny', type: 'integer', value: '25' },
    { page: 'Pads', name: 'pitch', type: 'mm', value: '0.4', designator: 'e' },
    { page: 'Pads', name: 'width', type: 'mm', value: '0.2', designator: 'X1' },
    { page: 'Pads', name: 'length', type: 'mm', value: '0.75', designator: 'Y1' },
    { page: 'Pads', name: 'offset', type: 'mm', value: '0.0' },
    { page: 'Pads', name: 'oval', type: 'bool', value: '1' },
    { page: 'EPad', name: 'epad', type: 'bool', value: '1' },
    { page: 'EPad', name: 'width', type: 'mm', value: '10', designator: 'E2' },
    { page: 'EPad', name: 'length', type: 'mm', value: '10', designator: 'D2' },
    { page: 'EPad', name: 'thermal vias', type: 'bool', value: '0' },
    { page: 'EPad', name: 'thermal vias drill', type: 'mm', value: '0.6' },
    { page: 'EPad', name: 'x divisions', type: 'integer', value: '4' },
    { page: 'EPad', name: 'y divisions', type: 'integer', value: '4' },
    { page: 'EPad', name: 'paste margin', type: 'mm', value: '0.75' },
    { page: 'Package', name: 'width', type: 'mm', value: '14', designator: 'E' },
    { page: 'Package', name: 'height', type: 'mm', value: '14', designator: 'D' },
    { page: 'Package', name: 'margin', type: 'mm', value: '0.25' },
  ],
  check() {},
  value(p) {
    const n = 2 * (p.int('Pads', 'nx') + p.int('Pads', 'ny'));
    const ep = p.bool('EPad', 'epad') ? '_EP' : '';
    return `QFN-${n}${ep}_${p.raw('Package', 'width')}x${p.raw('Package', 'height')}_Pitch${p.raw('Pads', 'pitch')}mm`;
  },
  build(p, b) {
    b.attr = ['smd'];
    const nx = p.int('Pads', 'nx');
    const ny = p.int('Pads', 'ny');
    const pitch = p.mm('Pads', 'pitch');
    const w = p.mm('Pads', 'width');
    const len = p.mm('Pads', 'length');
    const off = p.mm('Pads', 'offset');
    const hx = p.mm('Package', 'width') / 2;
    const hy = p.mm('Package', 'height') / 2;
    const sx = hx + 0.15;
    const sy = hy + 0.15;
    const ax = ((nx - 1) * pitch) / 2 + pitch;
    const ay = ((ny - 1) * pitch) / 2 + pitch;
    b.line([-ax, -sy], [-(hx + len / 2), -sy], 'F.SilkS', SILK);
    quadCorners(b, ax, ay, sx, sy);
    const m = p.mm('Package', 'margin');
    const cx = roundToGrid(hx + len / 2 + m, 0.05);
    const cy = roundToGrid(hy + len / 2 + m, 0.05);
    crtydBox(b, cx, cy);
    fabOutline(b, hx, hy, 1, 0.15);
    fabRef(b);
    b.reference.at = [0, -(cy + 1), 0];
    b.value.at = [0, cy + 1, 0];
    const shape = p.bool('Pads', 'oval') ? 'oval' : 'rect';
    const next = quadPads(b, { count: ny, dist: hx - len / 2 + off }, { count: nx, dist: hy - len / 2 + off }, pitch, [w, len], shape);
    if (!p.bool('EPad', 'epad')) return;
    const ew = p.mm('EPad', 'width');
    const el = p.mm('EPad', 'length');
    const epNum = String(next);
    b.pad({ number: epNum, type: 'smd', shape: 'rect', at: [0, 0], size: [ew, el], layers: ['F.Cu', 'F.Mask'] });
    const dx = p.int('EPad', 'x divisions');
    const dy = p.int('EPad', 'y divisions');
    const sw = ew / dx;
    const sh = el / dy;
    // 錫膏內縮不超過最小分格（再少 1 nm）：分格比內縮小時錫膏片只剩 1 nm 寬
    const pm = Math.min(p.mm('EPad', 'paste margin'), Math.min(sw, sh) - 1e-6);
    for (let i = 0; i < dx; i++) {
      for (let j = 0; j < dy; j++) {
        b.pad({ number: '1', type: 'smd', shape: 'rect', at: [-ew / 2 + sw / 2 + i * sw, -el / 2 + sh / 2 + j * sh], size: [sw - pm, sh - pm], layers: ['F.Paste'] });
      }
    }
    if (p.bool('EPad', 'thermal vias')) {
      const vs = Math.min(sw, sh) / 2;
      const drill = p.mm('EPad', 'thermal vias drill');
      for (let i = 1; i < dx; i++) {
        for (let j = 1; j < dy; j++) {
          b.pad({
            number: epNum,
            type: 'thru_hole',
            shape: 'circle',
            at: [-ew / 2 + i * sw, -el / 2 + j * sh],
            size: [vs, vs],
            drill,
            property: 'pad_prop_heatsink',
            layers: ['*.Cu', '*.Mask'],
            thermalAngle: null,
          });
        }
      }
    }
  },
};
