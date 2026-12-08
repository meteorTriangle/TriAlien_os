// 板上其他物件的節點（15-D）：點（Place › Place Point）。格式照 rec-pcb9 point 存出的檔：
// `(point (at 93 92) (size 1) (layer "F.SilkS") (uuid …))`，大小預設 1 mm、層是作用層。
import type { BarcodeKind, EcLevel } from '@webos/barcode';
import { list, newUuid, sym, type SList, type Vec2 } from '@webos/eda-core';
import { round6 } from '../shared/kicad-props';

export function pointNode(at: Vec2, layer: string, size = 1, uuid = true): SList {
  const n = list('point', list('at', round6(at.x), round6(at.y)), list('size', round6(size)), list('layer', layer));
  if (uuid) n.push(list('uuid', newUuid()));
  return n;
}

export interface BarcodeParams {
  at: Vec2;
  angle: number;
  layer: string;
  w: number;
  h: number;
  text: string;
  textHeight: number;
  kind: BarcodeKind;
  ecc: EcLevel;
  hide: boolean;
  knockout: boolean;
  locked?: boolean;
}

/**
 * 條碼（Place › Add Barcode，15-D2）。格式照 rec-pcb9／pcb11 存出的檔：at、layer、size、text、text_height、type、
 * ecc_level（只有 QR 與 Micro QR）、hide、knockout，uuid 在最後。
 */
export function barcodeNode(p: BarcodeParams, uuid = true): SList {
  const n = list('barcode');
  if (p.locked) n.push(list('locked', sym('yes')));
  n.push(
    list('at', round6(p.at.x), round6(p.at.y), round6(p.angle)),
    list('layer', p.layer),
    list('size', round6(p.w), round6(p.h)),
    list('text', p.text),
    list('text_height', round6(p.textHeight)),
    list('type', sym(p.kind)),
  );
  if (p.kind === 'qr' || p.kind === 'microqr') n.push(list('ecc_level', sym(p.ecc)));
  n.push(list('hide', sym(p.hide ? 'yes' : 'no')), list('knockout', sym(p.knockout ? 'yes' : 'no')));
  if (uuid) n.push(list('uuid', newUuid()));
  return n;
}

/** 新表格的預設格子：字 1.27 mm、四邊內距 1.0025 mm，框線與分隔線 0.1 mm 實線（rec-pcb9／pcb11 table-*）。 */
const CELL_MARGIN = 1.0025;
const CELL_TEXT = 1.27;
const MIN_W = 5;
const ROW_H = 3;

/**
 * Draw Tables 兩點拉出的欄寬與列高（rec-pcb11／pcb12 的七個樣本）：只有一欄，寬＝往右拉的距離、至少 5 mm；
 * 往下每 3 mm 一列（無條件捨去、至少一列），列高＝拉的高度平分、至少 3 mm。往左上拉時從第一點起放 5 × 3 的一格。
 */
export function tableSizeFromDrag(a: Vec2, b: Vec2): { widths: number[]; heights: number[] } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const rows = Math.max(1, Math.floor(dy / ROW_H + 1e-9));
  const h = Math.max(ROW_H, dy / rows);
  return { widths: [round6(Math.max(MIN_W, dx))], heights: Array.from({ length: rows }, () => round6(h)) };
}

/** 新表格節點（格式照 rec-pcb11 table-text 存出的檔；表格的 uuid 在 column_count 之後，格子的 uuid 在 layer 之後）。 */
export function tableNode(at: Vec2, widths: readonly number[], heights: readonly number[], layer: string, uuid = true): SList {
  const stroke = (): SList => list('stroke', list('width', 0.1), list('type', sym('solid')));
  const t = list('table', list('column_count', widths.length));
  if (uuid) t.push(list('uuid', newUuid()));
  t.push(
    list('layer', layer),
    list('border', list('external', sym('yes')), list('header', sym('yes')), stroke()),
    list('separators', list('rows', sym('yes')), list('cols', sym('yes')), stroke()),
    list('column_widths', ...widths.map(round6)),
    list('row_heights', ...heights.map(round6)),
  );
  const cells = list('cells');
  let y = at.y;
  for (const h of heights) {
    let x = at.x;
    for (const w of widths) {
      const c = list('table_cell', '', list('start', round6(x), round6(y)), list('end', round6(x + w), round6(y + h)), list('margins', CELL_MARGIN, CELL_MARGIN, CELL_MARGIN, CELL_MARGIN), list('span', 1, 1), list('layer', layer));
      if (uuid) c.push(list('uuid', newUuid()));
      c.push(list('effects', list('font', list('size', CELL_TEXT, CELL_TEXT)), list('justify', sym('left'))));
      cells.push(c);
      x += w;
    }
    y += h;
  }
  t.push(cells);
  return t;
}
