// 一排或兩排焊盤的精靈：SOIC、S-DIP（兩排相對）與 ZIP、ZOIC（多排交錯）。規則由 KiCad 10.0.8 的輸出整理：
// - SOIC／S-DIP：外框 = 焊盤外緣 + outline margin；Courtyard = 焊盤外緣 + 0.25，以 nm 整數四捨五入（偶數）到 0.01 mm。
// - ZIP／ZOIC：Courtyard = 焊盤外緣 + courtyard margin + 0.075，四捨五入（偶數）到 0.05 mm。
import { FpBuilder, type FootprintWizard, type ParamDef, Params, type XY, roundToGrid } from './framework';

const SILK = 0.12;
const CRTYD = 0.05;

function rectLoop(b: FpBuilder, sx: number, sy: number, layer: string, w: number): void {
  b.polyline(
    [
      [-sx, -sy],
      [sx, -sy],
      [sx, sy],
      [-sx, sy],
      [-sx, -sy],
    ],
    layer,
    w,
  );
}

/** 左下角切一個 c 的倒角（第一腳記號）的外框。 */
function chamferBox(b: FpBuilder, sx: number, sy: number, c: number): void {
  b.polyline(
    [
      [-sx, -sy],
      [sx, -sy],
      [sx, sy],
      [-sx + c, sy],
      [-sx, sy - c],
      [-sx, -sy],
    ],
    'F.SilkS',
    SILK,
  );
}

// ── SOIC／S-DIP ──

function rowPads(p: Params): { n: number; rows: number; perRow: number; pitch: number; rs: number } {
  const n = p.int('Pads', 'pad count');
  const rows = p.int('Pads', 'row count');
  const pitch = p.mm('Pads', 'pad pitch');
  const rs = p.mm('Pads', 'row spacing');
  return { n, rows, perRow: rows > 0 ? n / rows : n, pitch, rs };
}

/** 焊盤位置：兩排時 1 號在下排左邊、逆時針；一排時由左到右。 */
function rowPositions(n: number, rows: number, pitch: number, rs: number): XY[] {
  const out: XY[] = [];
  const k = rows === 2 ? n / 2 : n;
  const x0 = (-(k - 1) * pitch) / 2;
  for (let i = 0; i < n; i++) {
    if (rows === 2) {
      if (i < k) out.push([x0 + i * pitch, rs / 2]);
      else out.push([-x0 - (i - k) * pitch, -rs / 2]);
    } else out.push([x0 + i * pitch, 0]);
  }
  return out;
}

function checkRows(p: Params): void {
  const rows = p.int('Pads', 'row count');
  p.min('Pads', 'row count', 1);
  p.max('Pads', 'row count', 2);
  if (rows >= 1) p.multiple('Pads', 'pad count', rows, 'Pads must be multiple of row count');
}

function rowsBody(p: Params, b: FpBuilder, padW: number, padL: number, dip: boolean): void {
  const { n, rows, perRow, pitch, rs } = rowPads(p);
  const inside = p.bool('Body', 'silk screen inside');
  const xm = p.mm('Body', 'outline x margin');
  const ym = p.mm('Body', 'outline y margin');
  const ext = ((perRow - 1) * pitch) / 2 + padW / 2;
  const sx = ext + xm;
  if (rows === 2) {
    const sy = inside ? rs / 2 - padL / 2 - ym : rs / 2 + padL / 2 + ym;
    if (dip) {
      const t = sy / 3;
      const d = 0.36;
      b.polyline(
        [
          [-sx, -sy],
          [-sx, -t],
          [-sx + d, -t],
          [-sx + d, t],
          [-sx, t],
          [-sx, sy],
          [sx, sy],
          [sx, -sy],
          [-sx, -sy],
        ],
        'F.SilkS',
        SILK,
      );
    } else chamferBox(b, sx, sy, 0.8);
    b.reference.at = [-(sx + 1), 0, 90];
    b.value.at = [0, 0, 0];
  } else {
    const sy = padL / 2 + ym;
    if (dip) {
      rectLoop(b, sx, sy, 'F.SilkS', SILK);
      const x = (-(perRow - 1) * pitch) / 2 + pitch / 2;
      b.line([x, -sy], [x, sy], 'F.SilkS', SILK);
    } else chamferBox(b, sx, sy, 0.8);
    b.reference.at = [0, sy + 1, 0];
    b.value.at = [0, -(sy + 1), 0];
  }
  const cx = roundToGrid(ext + 0.25, 0.01);
  const cy = roundToGrid((rows === 2 ? rs / 2 : 0) + padL / 2 + 0.25, 0.01);
  rectLoop(b, cx, cy, 'F.CrtYd', CRTYD);
  rowPositions(n, rows, pitch, rs).forEach((at, i) => {
    if (dip) b.pad({ number: String(i + 1), type: 'thru_hole', shape: 'oval', at, size: [padW, padL], drill: p.mm('Pads', 'drill size'), layers: ['*.Cu', '*.Mask'] });
    else b.pad({ number: String(i + 1), type: 'smd', shape: 'rect', at, size: [padW, padL], layers: ['F.Cu', 'F.Mask', 'F.Paste'] });
  });
}

const BODY: ParamDef[] = [
  { page: 'Body', name: 'silk screen inside', type: 'bool', value: '0' },
  { page: 'Body', name: 'outline x margin', type: 'mm', value: '0.5' },
  { page: 'Body', name: 'outline y margin', type: 'mm', value: '0.5' },
];

export const soicWizard: FootprintWizard = {
  name: 'SOIC',
  description: 'SOIC, MSOP, SSOP, TSSOP, etc, footprint wizard',
  params: [
    { page: 'Pads', name: 'pad count', type: 'integer', value: '24' },
    { page: 'Pads', name: 'row count', type: 'integer', value: '2' },
    { page: 'Pads', name: 'pad pitch', type: 'mm', value: '1.27' },
    { page: 'Pads', name: 'pad width', type: 'mm', value: '0.6' },
    { page: 'Pads', name: 'pad length', type: 'mm', value: '2.2' },
    { page: 'Pads', name: 'row spacing', type: 'mm', value: '5.2' },
    ...BODY,
  ],
  check: checkRows,
  value: (p) => `SOIC-${p.int('Pads', 'pad count')}`,
  build(p, b) {
    b.attr = ['smd'];
    rowsBody(p, b, p.mm('Pads', 'pad width'), p.mm('Pads', 'pad length'), false);
  },
};

export const sdipWizard: FootprintWizard = {
  name: 'S-DIP',
  description: 'Single/Dual Inline Package Footprint Wizard',
  params: [
    { page: 'Pads', name: 'pad count', type: 'integer', value: '24' },
    { page: 'Pads', name: 'row count', type: 'integer', value: '2' },
    { page: 'Pads', name: 'pad pitch', type: 'mm', value: '2.54' },
    { page: 'Pads', name: 'pad width', type: 'mm', value: '1.2' },
    { page: 'Pads', name: 'pad length', type: 'mm', value: '2' },
    { page: 'Pads', name: 'row spacing', type: 'mm', value: '7.52' },
    { page: 'Pads', name: 'drill size', type: 'mm', value: '0.8' },
    ...BODY,
  ],
  check: checkRows,
  value(p) {
    const n = p.int('Pads', 'pad count');
    if (p.int('Pads', 'row count') !== 2) return `SIP-${n}`;
    return `DIP-${n}_${Math.round(p.mm('Pads', 'row spacing') / 0.0254)}_ELL`;
  },
  build(p, b) {
    b.attr = ['through_hole'];
    rowsBody(p, b, p.mm('Pads', 'pad width'), p.mm('Pads', 'pad length'), true);
  },
};

// ── ZIP／ZOIC ──

/** Courtyard：外緣 + 0.075 後四捨五入（偶數）到 0.05 mm 的格點（以 nm 整數計算；KiCad 的 73 組輸出全都符合）。 */
function crtyd05(x: number): number {
  return roundToGrid(x + 0.075, 0.05);
}

function zipBody(p: Params, b: FpBuilder, smd: boolean): void {
  const n = p.int('Pads', 'pad count');
  const lines = p.int('Pads', 'line count');
  const pitch = p.mm('Pads', 'pitch');
  const w = p.mm('Pads', 'pad width');
  const h = p.mm('Pads', 'pad height');
  const ls = p.mm('Pads', 'line spacing');
  const inside = p.bool('Body', 'silkscreen inside');
  const xm = p.mm('Body', 'outline x margin');
  const ym = p.mm('Body', 'outline y margin');
  const cm = p.mm('Body', 'courtyard margin');
  const extX = ((n - 1) * pitch) / 2 + w / 2;
  const half = ((lines - 1) * ls) / 2;
  const extY = half + h / 2;
  const sx = extX + xm;
  const sy = inside ? Math.max(half - h / 2 - ym, 0.15) : extY + ym;
  chamferBox(b, sx, sy, Math.min(1, sy));
  rectLoop(b, crtyd05(extX + cm), crtyd05(extY + cm), 'F.CrtYd', CRTYD);
  const ty = (inside ? extY + ym : sy) + 1;
  b.reference.at = [0, -ty, 0];
  b.value.at = [0, ty, 0];
  b.text('user', '${REFERENCE}', [0, 0, 0], 'F.Fab', { size: [1, 1], thickness: null });
  const x0 = (-(n - 1) * pitch) / 2;
  for (let i = 0; i < n; i++) {
    const at: XY = [x0 + i * pitch, half - (i % Math.max(1, lines)) * ls];
    if (smd) b.pad({ number: String(i + 1), type: 'smd', shape: 'rect', at, size: [w, h], layers: ['F.Cu', 'F.Mask', 'F.Paste'] });
    else b.pad({ number: String(i + 1), type: 'thru_hole', shape: 'oval', at, size: [w, h], drill: p.mm('Pads', 'drill size'), layers: ['*.Cu', '*.Mask'] });
  }
}

export const zipWizard: FootprintWizard = {
  name: 'ZIP',
  description: 'N lines Zip Package Footprint Wizard',
  params: [
    { page: 'Pads', name: 'pad count', type: 'integer', value: '24' },
    { page: 'Pads', name: 'line count', type: 'integer', value: '2' },
    { page: 'Pads', name: 'pitch', type: 'mm', value: '1.27' },
    { page: 'Pads', name: 'pad width', type: 'mm', value: '1.2' },
    { page: 'Pads', name: 'pad height', type: 'mm', value: '2' },
    { page: 'Pads', name: 'line spacing', type: 'mm', value: '2.54' },
    { page: 'Pads', name: 'drill size', type: 'mm', value: '0.8' },
    { page: 'Body', name: 'silkscreen inside', type: 'bool', value: '0' },
    { page: 'Body', name: 'courtyard margin', type: 'mm', value: '0.5' },
    { page: 'Body', name: 'outline x margin', type: 'mm', value: '1' },
    { page: 'Body', name: 'outline y margin', type: 'mm', value: '0.5' },
  ],
  check() {},
  value(p) {
    const n = p.int('Pads', 'pad count');
    const lines = p.int('Pads', 'line count');
    return `${lines === 1 ? 'SIP' : lines === 2 ? 'ZIP' : 'xIP'}-${n}`;
  },
  build(p, b) {
    b.attr = ['through_hole'];
    zipBody(p, b, false);
  },
};

export const zoicWizard: FootprintWizard = {
  name: 'ZOIC',
  description: 'ZOIC, etc, Footprint Wizard',
  params: [
    { page: 'Pads', name: 'pad count', type: 'integer', value: '24' },
    { page: 'Pads', name: 'line count', type: 'integer', value: '2' },
    { page: 'Pads', name: 'pitch', type: 'mm', value: '0.6' },
    { page: 'Pads', name: 'pad width', type: 'mm', value: '0.6' },
    { page: 'Pads', name: 'pad height', type: 'mm', value: '1.8' },
    { page: 'Pads', name: 'line spacing', type: 'mm', value: '5.2' },
    { page: 'Body', name: 'silkscreen inside', type: 'bool', value: '0' },
    { page: 'Body', name: 'courtyard margin', type: 'mm', value: '0.5' },
    { page: 'Body', name: 'outline x margin', type: 'mm', value: '0.5' },
    { page: 'Body', name: 'outline y margin', type: 'mm', value: '1' },
  ],
  check() {},
  value: (p) => `ZOIC--${p.int('Pads', 'pad count')}`,
  build(p, b) {
    b.attr = ['smd'];
    zipBody(p, b, true);
  },
};
