// 電路板條碼（KiCad 10 的 `(barcode …)`，15-D2）：五種碼制的編碼與模組格。各碼制的規則都是比對 kicad-cli 匯出的 SVG
// 推出來的（D15-10）：QR 52/52、Micro QR 78/78、Code 128＋Code 39 17/17、Data Matrix 尺寸 62/62、內容 58/62。
import { encodeDataMatrix } from './datamatrix';
import { encodeCode128, encodeCode39 } from './linear';
import { encodeMicroQr } from './microqr';
import { encodeQrText, type EcLevel } from './qr';

export { encodeDataMatrix, encodeMinimal, placement, type DmMatrix } from './datamatrix';
export { CODE39, code128Values, encodeCode128, encodeCode39 } from './linear';
export { encodeMicroQr, type MicroQrMatrix } from './microqr';
export { encodeQrText, type EcLevel, type QrMatrix } from './qr';

/** 檔案裡的 `(type …)`。 */
export type BarcodeKind = 'qr' | 'microqr' | 'datamatrix' | 'code128' | 'code39';

export const BARCODE_KINDS: readonly BarcodeKind[] = ['code39', 'code128', 'datamatrix', 'qr', 'microqr'];

/** Barcode Properties 的 Code 選項（錄製 pcb9-barcode-new 的順序由上而下）。 */
export const BARCODE_LABELS: Record<BarcodeKind, string> = {
  code39: 'Code 39 (ISO 16388)',
  code128: 'Code 128 (ISO 15417)',
  datamatrix: 'Data Matrix (ECC 200)',
  qr: 'QR Code (ISO 18004)',
  microqr: 'Micro QR Code',
};

/** 模組格：`dark[row][col]`；一維條碼只有一列（條的高度就是整個符號的高度）。 */
export interface BarcodeSymbol {
  rows: number;
  cols: number;
  dark: boolean[][];
}

/** 文字 → 模組格。空字串、字元不在碼制內、放不下（QR 版本 40、Micro QR M4、Data Matrix 144×144）時回傳 null。 */
export function encodeBarcode(kind: BarcodeKind, text: string, ecc: EcLevel = 'L'): BarcodeSymbol | null {
  if (text === '') return null;
  const grid = (dark: boolean[][]): BarcodeSymbol => ({ rows: dark.length, cols: dark[0]?.length ?? 0, dark });
  switch (kind) {
    case 'qr': {
      const m = encodeQrText(text, ecc);
      return m ? grid(m.dark) : null;
    }
    case 'microqr': {
      const m = encodeMicroQr(text, ecc);
      return m ? grid(m.dark) : null;
    }
    case 'datamatrix': {
      const m = encodeDataMatrix(text);
      return m ? grid(m.dark) : null;
    }
    case 'code128': {
      const b = encodeCode128(text);
      return b ? grid([b]) : null;
    }
    case 'code39': {
      const b = encodeCode39(text);
      return b ? grid([b]) : null;
    }
  }
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 深色模組併成矩形（同一列相鄰的深色併成一段），放滿 `x0,y0` 起 `w × h` 的範圍（KiCad 把符號拉伸到 Size，
 * 沒有靜區）。各矩形互不重疊（只共用邊），可以直接當挖空的洞。
 */
export function moduleRects(sym: BarcodeSymbol, x0: number, y0: number, w: number, h: number): Rect[] {
  const mw = w / sym.cols;
  const mh = h / sym.rows;
  const out: Rect[] = [];
  sym.dark.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c++;
        continue;
      }
      const s = c;
      while (c < row.length && row[c]) c++;
      out.push({ x: x0 + s * mw, y: y0 + r * mh, w: (c - s) * mw, h: mh });
    }
  });
  return out;
}
