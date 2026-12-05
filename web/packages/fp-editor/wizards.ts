// IPC-7351 封裝精靈（Phase 14）：產生 R/C (0402–2512)、SOIC、QFP、QFN、BGA、DIP、排針（Pin Header）的 FootprintDoc。
import { FootprintDoc, type PadSpec } from '@webos/eda-core';

export interface ChipParams {
  name?: string;
  bodyLengthMm: number;
  bodyWidthMm: number;
  padWidthMm: number;
  padLengthMm: number;
  pitchMm: number;
  courtyardMarginMm?: number;
}

export const CHIP_PRESETS: Readonly<Record<string, ChipParams>> = {
  '0402': { bodyLengthMm: 1.0, bodyWidthMm: 0.5, padWidthMm: 0.62, padLengthMm: 0.6, pitchMm: 0.95 },
  '0603': { bodyLengthMm: 1.6, bodyWidthMm: 0.8, padWidthMm: 0.95, padLengthMm: 0.8, pitchMm: 1.55 },
  '0805': { bodyLengthMm: 2.0, bodyWidthMm: 1.25, padWidthMm: 1.4, padLengthMm: 0.95, pitchMm: 1.9 },
  '1206': { bodyLengthMm: 3.2, bodyWidthMm: 1.6, padWidthMm: 1.75, padLengthMm: 1.1, pitchMm: 3.0 },
  '2512': { bodyLengthMm: 6.3, bodyWidthMm: 3.2, padWidthMm: 3.3, padLengthMm: 1.3, pitchMm: 5.7 },
};

function addRectOutline(doc: FootprintDoc, w: number, h: number, layer: string, width = 0.12): void {
  doc.addRect({ x: -w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { layer, width });
}

export function wizardChip(code: string, params?: Partial<ChipParams>): FootprintDoc {
  const base = CHIP_PRESETS[code] ?? CHIP_PRESETS['0603']!;
  const p: ChipParams = { ...base, ...params };
  const name = p.name ?? `R_${code}_${Math.round(p.bodyLengthMm * 10)}${Math.round(p.bodyWidthMm * 10)}Metric`;
  const doc = FootprintDoc.create({ name, attr: ['smd'], descr: `Chip SMD ${code}` });
  const x = p.pitchMm / 2;
  doc.addPad({ number: '1', type: 'smd', shape: 'roundrect', at: { x: -x, y: 0 }, size: { x: p.padLengthMm, y: p.padWidthMm }, roundrectRatio: 0.25 });
  doc.addPad({ number: '2', type: 'smd', shape: 'roundrect', at: { x: x, y: 0 }, size: { x: p.padLengthMm, y: p.padWidthMm }, roundrectRatio: 0.25 });
  addRectOutline(doc, p.bodyLengthMm, p.bodyWidthMm, 'F.Fab', 0.1);
  const m = p.courtyardMarginMm ?? 0.25;
  addRectOutline(doc, p.pitchMm + p.padLengthMm + m * 2, Math.max(p.bodyWidthMm, p.padWidthMm) + m * 2, 'F.CrtYd', 0.05);
  return doc;
}

export interface SoicParams {
  name?: string;
  pins: number;
  pitchMm: number;
  spanMm: number;
  padLengthMm: number;
  padWidthMm: number;
  bodyWidthMm: number;
  bodyLengthMm: number;
}

export function wizardSoic(p: SoicParams): FootprintDoc {
  if (p.pins < 4 || p.pins % 2 !== 0) throw new Error('SOIC pin count must be an even number >= 4');
  const half = p.pins / 2;
  const doc = FootprintDoc.create({ name: p.name ?? `SOIC-${p.pins}`, attr: ['smd'], descr: `SOIC-${p.pins} pitch ${p.pitchMm}mm` });
  const yStart = -((half - 1) * p.pitchMm) / 2;
  for (let i = 0; i < half; i++) {
    const y = yStart + i * p.pitchMm;
    doc.addPad({ number: String(i + 1), type: 'smd', shape: 'roundrect', at: { x: -p.spanMm / 2, y }, size: { x: p.padLengthMm, y: p.padWidthMm }, roundrectRatio: 0.25 });
    doc.addPad({ number: String(p.pins - i), type: 'smd', shape: 'roundrect', at: { x: p.spanMm / 2, y }, size: { x: p.padLengthMm, y: p.padWidthMm }, roundrectRatio: 0.25 });
  }
  addRectOutline(doc, p.bodyWidthMm, p.bodyLengthMm, 'F.Fab', 0.1);
  addRectOutline(doc, p.spanMm + p.padLengthMm + 0.5, Math.max(p.bodyLengthMm, (half - 1) * p.pitchMm + p.padWidthMm) + 0.5, 'F.CrtYd', 0.05);
  return doc;
}

export interface QuadParams {
  name?: string;
  pinsPerSide: number;
  pitchMm: number;
  spanMm: number;
  padLengthMm: number;
  padWidthMm: number;
  bodySizeMm: number;
  exposedPadMm?: number;
}

export function wizardQuad(kind: 'QFP' | 'QFN', p: QuadParams): FootprintDoc {
  if (p.pinsPerSide < 1) throw new Error('pinsPerSide must be >= 1');
  const total = p.pinsPerSide * 4;
  const doc = FootprintDoc.create({ name: p.name ?? `${kind}-${total}`, attr: ['smd'], descr: `${kind}-${total} pitch ${p.pitchMm}mm` });
  const start = -((p.pinsPerSide - 1) * p.pitchMm) / 2;
  const s = p.spanMm / 2;
  let pin = 1;
  for (let i = 0; i < p.pinsPerSide; i++) doc.addPad({ number: String(pin++), type: 'smd', shape: 'roundrect', at: { x: -s, y: start + i * p.pitchMm }, size: { x: p.padLengthMm, y: p.padWidthMm }, roundrectRatio: 0.25 });
  for (let i = 0; i < p.pinsPerSide; i++) doc.addPad({ number: String(pin++), type: 'smd', shape: 'roundrect', at: { x: start + i * p.pitchMm, y: s }, size: { x: p.padWidthMm, y: p.padLengthMm }, roundrectRatio: 0.25 });
  for (let i = p.pinsPerSide - 1; i >= 0; i--) doc.addPad({ number: String(pin++), type: 'smd', shape: 'roundrect', at: { x: s, y: start + i * p.pitchMm }, size: { x: p.padLengthMm, y: p.padWidthMm }, roundrectRatio: 0.25 });
  for (let i = p.pinsPerSide - 1; i >= 0; i--) doc.addPad({ number: String(pin++), type: 'smd', shape: 'roundrect', at: { x: start + i * p.pitchMm, y: -s }, size: { x: p.padWidthMm, y: p.padLengthMm }, roundrectRatio: 0.25 });
  if (p.exposedPadMm && p.exposedPadMm > 0) {
    doc.addPad({ number: String(total + 1), type: 'smd', shape: 'rect', at: { x: 0, y: 0 }, size: { x: p.exposedPadMm, y: p.exposedPadMm } });
  }
  addRectOutline(doc, p.bodySizeMm, p.bodySizeMm, 'F.Fab', 0.1);
  addRectOutline(doc, p.spanMm + p.padLengthMm + 0.5, p.spanMm + p.padLengthMm + 0.5, 'F.CrtYd', 0.05);
  return doc;
}

export interface BgaParams {
  name?: string;
  rows: number;
  cols: number;
  pitchMm: number;
  ballPadMm: number;
  bodyWidthMm: number;
  bodyHeightMm: number;
}

const BGA_ROW_LETTERS = 'ABCDEFGHJKLMNPRTUVWY';

export function bgaRowName(r: number): string {
  const n = BGA_ROW_LETTERS.length;
  if (r < n) return BGA_ROW_LETTERS[r]!;
  return BGA_ROW_LETTERS[Math.floor(r / n) - 1]! + BGA_ROW_LETTERS[r % n]!;
}

export function wizardBga(p: BgaParams): FootprintDoc {
  const doc = FootprintDoc.create({ name: p.name ?? `BGA-${p.rows * p.cols}`, attr: ['smd'], descr: `BGA ${p.rows}x${p.cols} pitch ${p.pitchMm}mm` });
  const x0 = -((p.cols - 1) * p.pitchMm) / 2;
  const y0 = -((p.rows - 1) * p.pitchMm) / 2;
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < p.cols; c++) {
      doc.addPad({
        number: `${bgaRowName(r)}${c + 1}`,
        type: 'smd',
        shape: 'circle',
        at: { x: x0 + c * p.pitchMm, y: y0 + r * p.pitchMm },
        size: { x: p.ballPadMm, y: p.ballPadMm },
      });
    }
  }
  addRectOutline(doc, p.bodyWidthMm, p.bodyHeightMm, 'F.Fab', 0.1);
  addRectOutline(doc, p.bodyWidthMm + 1.0, p.bodyHeightMm + 1.0, 'F.CrtYd', 0.05);
  return doc;
}

export interface DipHeaderParams {
  name?: string;
  rows: number;
  cols: number;
  pitchMm?: number;
  rowPitchMm?: number;
  padSizeMm?: number;
  drillMm?: number;
}

export function wizardDipOrHeader(kind: 'DIP' | 'Header', p: DipHeaderParams): FootprintDoc {
  const pitch = p.pitchMm ?? 2.54;
  const rowPitch = p.rowPitchMm ?? (kind === 'DIP' ? 7.62 : 2.54);
  const pad = p.padSizeMm ?? 1.6;
  const drill = p.drillMm ?? 0.8;
  const doc = FootprintDoc.create({ name: p.name ?? `${kind}-${p.rows * p.cols}`, attr: ['through_hole'] });
  const y0 = -((p.rows - 1) * pitch) / 2;
  const x0 = -((p.cols - 1) * rowPitch) / 2;
  let num = 1;
  const add = (r: number, c: number) => {
    const spec: PadSpec = {
      number: String(num++),
      type: 'thru_hole',
      shape: num === 2 ? 'rect' : 'oval',
      at: { x: x0 + c * rowPitch, y: y0 + r * pitch },
      size: { x: pad, y: pad },
      drill,
    };
    doc.addPad(spec);
  };
  if (kind === 'DIP' && p.cols === 2) {
    for (let r = 0; r < p.rows; r++) add(r, 0);
    for (let r = p.rows - 1; r >= 0; r--) add(r, 1);
  } else {
    for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.cols; c++) add(r, c);
  }
  const w = (p.cols - 1) * rowPitch + pad + 0.5;
  const h = (p.rows - 1) * pitch + pad + 0.5;
  addRectOutline(doc, w, h, 'F.CrtYd', 0.05);
  return doc;
}
