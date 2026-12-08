// 板上條碼（`(barcode …)`，15-D2）的讀取與幾何。規則都是比對 kicad-cli 10.0.8 匯出的 SVG 量出來的（D15-10）：
//  - 符號拉伸到 Size（寬 × 高），沒有靜區；中心在 `(at)`，角度繞中心轉；
//  - 文字在符號下方置中，文字的外框（含筆畫）頂端在符號底下 1 mm；字高 text_height、筆畫 text_height / 8；
//    `(hide yes)` 不畫文字；
//  - Knockout：符號與文字合起來的外框往外擴 1 mm 的矩形，模組與文字挖空；
//  - 背面層左右鏡射（符號與文字都鏡射）。
// 文字的外框是用 KiCad 筆畫字型的字寬與大寫高估的（畫面上的文字是 Helvetica 縮放，與 KiCad 的筆畫字型不同）。
import type { SList, Vec2 } from '@webos/eda-core';
import { encodeBarcode, moduleRects, type BarcodeKind, type BarcodeSymbol, type EcLevel } from '@webos/barcode';
import type { Prim } from '@webos/fp-editor';
import { CAP_HEIGHT_EM, FONT_EM, textWidthMm } from '@webos/sch-tools';

export interface Barcode {
  node: SList;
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
  locked: boolean;
}

const KINDS = new Set<string>(['qr', 'microqr', 'datamatrix', 'code128', 'code39']);
const yes = (n: SList | undefined): boolean => !!n && (n.arg(0) === undefined || n.argText(0) === 'yes');

export function readBarcode(n: SList): Barcode {
  const at = n.child('at');
  const size = n.child('size');
  const kind = n.child('type')?.argText(0) ?? 'qr';
  const ecc = n.child('ecc_level')?.argText(0) ?? 'L';
  return {
    node: n,
    at: { x: at?.argNum(0) ?? 0, y: at?.argNum(1) ?? 0 },
    angle: at?.argNum(2) ?? 0,
    layer: n.child('layer')?.argText(0) ?? 'F.SilkS',
    w: size?.argNum(0) ?? 10,
    h: size?.argNum(1) ?? size?.argNum(0) ?? 10,
    text: n.child('text')?.argText(0) ?? '',
    textHeight: n.child('text_height')?.argNum(0) ?? 1,
    kind: (KINDS.has(kind) ? kind : 'qr') as BarcodeKind,
    ecc: (['L', 'M', 'Q', 'H'].includes(ecc) ? ecc : 'L') as EcLevel,
    hide: yes(n.child('hide')),
    knockout: yes(n.child('knockout')),
    locked: n.flag('locked') || yes(n.child('locked')),
  };
}

export const isBackLayer = (layer: string): boolean => layer.startsWith('B.');

/** 只有 x 高度的小寫字母與低的標點：整段都是這些字時，文字的頂端是 x 高度（KiCad 以墨跡外框對齊）。 */
const SHORT = new Set([...'acegmnopqrsuvwxyz .,:;-_=+~*']);
/** 低於基線的字。 */
const DESCENDER = new Set([...'gjpqy,;()[]{}|/\\_']);
/** KiCad 筆畫字型的 x 高度、下伸部（字高的倍數；kicad-cli 實測 "x" 的墨跡 0.787、"https://kicad.org" 1.505，字高 1、筆畫 0.125）。 */
const X_HEIGHT = 0.662;
const DESCENT = 0.38;

export interface BarcodeText {
  text: string;
  /** 文字基線的中點（條碼本地座標：中心為原點、未旋轉、未鏡射）。 */
  baseline: number;
  size: number;
  thickness: number;
  /** 墨跡外框（本地座標）。 */
  box: { minX: number; minY: number; maxX: number; maxY: number };
}

/** 條碼下方文字的位置與外框（本地座標）。隱藏或沒有文字時回傳 undefined。 */
export function barcodeText(b: Barcode): BarcodeText | undefined {
  if (b.hide || b.text === '') return undefined;
  const th = b.textHeight;
  const thick = th / 8;
  const chars = [...b.text];
  const tall = chars.some((c) => !SHORT.has(c));
  const top = b.h / 2 + 1;
  const baseline = top + thick / 2 + (tall ? 1 : X_HEIGHT) * th;
  const bottom = baseline + thick / 2 + (chars.some((c) => DESCENDER.has(c)) ? DESCENT * th : 0);
  const w = textWidthMm(b.text, th);
  return { text: b.text, baseline, size: th, thickness: thick, box: { minX: -w / 2, minY: top, maxX: w / 2, maxY: bottom } };
}

export interface BarcodeGeometry {
  symbol: BarcodeSymbol | null;
  /** 深色模組的矩形（本地座標）。 */
  modules: { x: number; y: number; w: number; h: number }[];
  text?: BarcodeText;
  /** Knockout 的矩形（本地座標）；沒有 knockout 時是符號與文字的外框。 */
  box: { minX: number; minY: number; maxX: number; maxY: number };
}

/** 條碼的幾何（本地座標）。沒有文字時什麼都不畫（KiCad 實測：Text 空白的條碼沒有任何圖形）。 */
export function barcodeGeometry(b: Barcode): BarcodeGeometry {
  const symbol = encodeBarcode(b.kind, b.text, b.ecc);
  const modules = symbol ? moduleRects(symbol, -b.w / 2, -b.h / 2, b.w, b.h) : [];
  const text = symbol ? barcodeText(b) : undefined;
  const box = { minX: -b.w / 2, minY: -b.h / 2, maxX: b.w / 2, maxY: b.h / 2 };
  if (text) {
    box.minX = Math.min(box.minX, text.box.minX);
    box.maxX = Math.max(box.maxX, text.box.maxX);
    box.maxY = Math.max(box.maxY, text.box.maxY);
  }
  if (b.knockout) {
    box.minX -= 1;
    box.minY -= 1;
    box.maxX += 1;
    box.maxY += 1;
  }
  return { symbol, modules, text, box };
}

/** 本地座標 → 板座標：背面層先左右鏡射，再繞中心轉（KiCad 的角度：畫面上逆時針為正）。 */
export function barcodeToBoard(b: Barcode): (p: Vec2) => Vec2 {
  const r = (b.angle * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const m = isBackLayer(b.layer) ? -1 : 1;
  return (p) => {
    const x = p.x * m;
    return { x: b.at.x + x * cos + p.y * sin, y: b.at.y - x * sin + p.y * cos };
  };
}

/** 條碼的外框四角（板座標）：選取、框選用。 */
export function barcodeCorners(b: Barcode): Vec2[] {
  const g = barcodeGeometry(b);
  const t = barcodeToBoard(b);
  const { minX, minY, maxX, maxY } = g.box;
  return [t({ x: minX, y: minY }), t({ x: maxX, y: minY }), t({ x: maxX, y: maxY }), t({ x: minX, y: maxY })];
}

/**
 * 編輯點用的符號四角（板座標，左上、右上、右下、左下；本地座標未鏡射——四角與邊中點左右對稱，鏡射不影響）。
 * KiCad 的條碼編輯點與矩形相同：四角方塊、四邊中點圓、中心方塊（rec-pcb11 bc-rect-sel、bc-rot-after 放大）。
 */
export function barcodeSymbolCorners(b: Barcode): Vec2[] {
  const t = barcodeToBoard({ ...b, layer: 'F.SilkS' });
  const w = b.w / 2;
  const h = b.h / 2;
  return [t({ x: -w, y: -h }), t({ x: w, y: -h }), t({ x: w, y: h }), t({ x: -w, y: h })];
}

interface Paint {
  color: string;
  alpha: number;
}

/**
 * 條碼的繪製圖元：一般是每段深色模組一個填色矩形、文字一個文字圖元；Knockout 是外框矩形挖掉模組（`holes`），
 * 文字用背景色蓋上去（畫面上文字處看到的是背景，KiCad 是透出下面的層）。最前面是一個透明的外框矩形：
 * 點在模組之間的空白也選得到條碼。
 */
export function barcodePrims(b: Barcode, paint: Paint, background: Paint): Prim[] {
  const g = barcodeGeometry(b);
  const t = barcodeToBoard(b);
  const node = b.node;
  const layer = b.layer;
  const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [t({ x: x0, y: y0 }), t({ x: x1, y: y0 }), t({ x: x1, y: y1 }), t({ x: x0, y: y1 })];
  const box = rect(g.box.minX, g.box.minY, g.box.maxX, g.box.maxY);
  const out: Prim[] = [{ kind: 'poly', layer, color: paint.color, alpha: 0, pts: box, width: 0, fill: true, closed: true, node }];
  if (!g.symbol) return out;
  const mods = g.modules.map((m) => rect(m.x, m.y, m.x + m.w, m.y + m.h));
  if (b.knockout) out.push({ kind: 'poly', layer, ...paint, pts: box, holes: mods, width: 0, fill: true, closed: true, node });
  else for (const pts of mods) out.push({ kind: 'poly', layer, ...paint, pts, width: 0, fill: true, closed: true, node });
  if (g.text) {
    const s = g.text.size;
    // 畫面文字（Helvetica）的垂直置中：基線在錨點下 cap/2
    const at = t({ x: 0, y: g.text.baseline - (s * FONT_EM * CAP_HEIGHT_EM) / 2 });
    out.push({ kind: 'text', layer, ...(b.knockout ? background : paint), text: g.text.text, at, angle: b.angle, w: s, h: s, thickness: g.text.thickness, bold: false, italic: false, mirror: isBackLayer(layer), justify: [], knockout: false, node });
  }
  return out;
}
