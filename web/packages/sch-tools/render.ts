import {
  applyT,
  applyTVec,
  compose,
  scaleT,
  arcBBox,
  arcToPolyline,
  extractSymbol,
  getAt,
  pinPosition,
  readFill,
  readPts,
  readSheet,
  readStroke,
  readSymbolInstance,
  readTextStyle,
  symbolItems,
  symbolTransform,
  type SList,
  type TextStyle,
  type SchematicDoc,
  type SymGraphic,
  type SymPin,
  type SymbolShape,
  type Transform,
  type Vec2,
} from '@webos/eda-core';
import { DEFAULT_DRAWING_SHEET, layoutDrawingSheet, substituteVars } from './drawing-sheet';
import { DNP_PIN_PAD_MM, DNP_STROKE_MM, boxOfPoints, dimDnpColor, dnpCross, dnpSheetBox, dnpSymbolBox, unionBox, type Box } from './dnp';
import { parseMarkup, textWidthMm } from './font';

export type Layer = 'frame' | 'wire' | 'bus' | 'junction' | 'noconnect' | 'label' | 'symbol' | 'pin' | 'field' | 'sheet' | 'text' | 'graphic' | 'image';

interface PrimBase {
  layer: Layer;
  /** 對應的文件節點（供選取與跨探測）。 */
  src?: SList;
}

/**
 * 線型 → 虛線樣式（單位：線寬的倍數，圓端點）。數值取自 KiCad 10.0.8 `kicad-cli sch export svg` 的 `stroke-dasharray`
 * （預設線寬 0.1524 mm 與 0.5 mm 兩種線寬量測，比例一致）：dash＝11w、空隙 4w；dot＝0.2w、空隙 4w。
 * 圓端點各吃掉半個線寬，所以畫面上看起來是 12w 的線段、3w 的空隙、約 1.2w 的點。
 */
const DASH_RATIOS: Record<NonNullable<PolyPrim['dash']>, readonly number[]> = {
  dash: [11, 4],
  dot: [0.2, 4],
  dash_dot: [11, 4, 0.2, 4],
  dash_dot_dot: [11, 4, 0.2, 4, 0.2, 4],
};

/** 虛線樣式（mm）；線寬小於預設線寬時以預設線寬計。 */
export function dashPattern(kind: NonNullable<PolyPrim['dash']>, width: number): number[] {
  const w = Math.max(width, DEFAULT_WIRE_W);
  return DASH_RATIOS[kind].map((x) => x * w);
}

export interface PolyPrim extends PrimBase {
  t: 'poly';
  pts: Vec2[];
  closed: boolean;
  width: number;
  stroke: string;
  /** `none` 或顏色。 */
  fill: string;
  dash?: 'dash' | 'dot' | 'dash_dot' | 'dash_dot_dot';
}
export interface CirclePrim extends PrimBase {
  t: 'circle';
  c: Vec2;
  r: number;
  width: number;
  stroke: string;
  fill: string;
}
export interface TextPrim extends PrimBase {
  t: 'text';
  at: Vec2;
  text: string;
  /** 字高（mm）。 */
  size: number;
  /** 逆時針為正（畫面上），只會是 0 或 90。 */
  angle: number;
  h: 'left' | 'center' | 'right';
  v: 'top' | 'center' | 'bottom';
  color: string;
  bold: boolean;
  italic: boolean;
  /** KiCad 標記 `~{…}` 的上劃線（`text` 已去掉標記；字元索引 [起, 迄)）。 */
  overbars?: [number, number][];
}
export type Prim = PolyPrim | CirclePrim | TextPrim;

/** 目前的配色（初始為 KiCad Default；編輯器依 Preferences › Colors 的主題以 `applyPalette` 改寫）。 */
const DEFAULT_COLORS = {
  wire: '#009600',
  bus: '#000084',
  junction: '#009600',
  noconnect: '#000084',
  body: '#840000',
  bodyFill: '#ffffc2',
  pin: '#840000',
  pinName: '#006464',
  pinNumber: '#a90000',
  /** 符號的 Reference／Value 欄位與其他欄位分別著色（KiCad 的 Symbol references／values／fields）。 */
  reference: '#006464',
  value: '#006464',
  field: '#840084',
  label: '#0f0f0f',
  globalLabel: '#840000',
  hierLabel: '#725600',
  /** KiCad 預設配色：圖紙框、圖紙名稱、檔名、其他圖紙欄位。 */
  sheet: '#840000',
  sheetName: '#006464',
  sheetFile: '#725600',
  sheetField: '#840084',
  sheetFill: '#ffffff',
  sheetPinName: '#006464',
  text: '#0000c2',
  /** KiCad 預設配色的 Notes（原理圖上的文字、文字方塊、表格、圖形線）。 */
  notes: '#0000c2',
  /** KiCad 預設配色的 Hidden items（rgb(94, 194, 194)）：View → Show Hidden Pins／Fields 時顯示的隱藏項目。 */
  hidden: '#5ec2c2',
  frame: '#840000',
  pageLimits: '#b5b5b5',
  /** 背景色：DNP 物件變暗時與它混合。 */
  background: '#f5f4ef',
  /** KiCad 預設配色的 DNP markers（rgba(220, 9, 13, 0.851)）：DNP 符號／圖紙上的 X。 */
  dnp: 'rgba(220, 9, 13, 0.851)',
  /** Drag net collisions（rgba(230, 9, 13, 0.8)）：拖曳時網路短路處的圓圈。 */
  dragCollision: 'rgba(230, 9, 13, 0.8)',
  /** Rule areas（rgb(255, 0, 0)）。 */
  ruleArea: '#ff0000',
  /** Hovered items（rgb(0, 0, 255)）。 */
  hovered: '#0000ff',
  none: 'none',
} as const;

export type Palette = { -readonly [K in keyof typeof DEFAULT_COLORS]: string };

export const COLORS: Palette = { ...DEFAULT_COLORS };

/** 套用色盤（只改 `COLORS` 已有的鍵）；回傳是否有改變。 */
export function applyPalette(p: Partial<Palette>): void {
  for (const k of Object.keys(DEFAULT_COLORS) as (keyof Palette)[]) {
    const v = p[k];
    if (typeof v === 'string' && k !== 'none') COLORS[k] = v;
  }
}

export function resetPalette(): void {
  Object.assign(COLORS, DEFAULT_COLORS);
}

/** 「Override individual item colors」：開啟時畫面忽略檔案中各物件自己的顏色。 */
let overrideItemColors = false;
export const setOverrideItemColors = (on: boolean): void => {
  overrideItemColors = on;
};

const PAPER: Record<string, [number, number]> = {
  A5: [210, 148],
  A4: [297, 210],
  A3: [420, 297],
  A2: [594, 420],
  A1: [841, 594],
  A0: [1189, 841],
  A: [279.4, 215.9],
  B: [431.8, 279.4],
  C: [558.8, 431.8],
  D: [863.6, 558.8],
  E: [1117.6, 863.6],
  USLetter: [279.4, 215.9],
  USLegal: [355.6, 215.9],
  USLedger: [431.8, 279.4],
};

/** 圖紙尺寸（mm，橫向）；`User` 格式或不認識時以 A4。 */
export function paperSize(doc: SchematicDoc): [number, number] {
  const p = doc.root.child('paper');
  const name = p?.argText(0) ?? 'A4';
  if (name === 'User') return [p?.argNum(1) || 297, p?.argNum(2) || 210];
  const base = PAPER[name] ?? PAPER.A4!;
  return p?.argText(1) === 'portrait' ? [base[1], base[0]] : base;
}

export interface RenderOptions {
  /** 畫圖紙邊框與標題欄（預設 true）。 */
  frame?: boolean;
  /** 顯示隱藏的欄位與腳位（預設 false）；個別的 showHiddenPins／showHiddenFields 優先。 */
  showHidden?: boolean;
  /** KiCad 的 View → Show Hidden Pins：隱藏的腳位以 hidden 顏色畫出。 */
  showHiddenPins?: boolean;
  /** KiCad 的 View → Show Hidden Fields：隱藏的欄位以 hidden 顏色畫出。 */
  showHiddenFields?: boolean;
  /** KiCad 的 View → Show Directive Labels（預設 true）。 */
  showDirectiveLabels?: boolean;
  /** 子圖紙實例的參考編號用它取（省略時取欄位值）。 */
  instancePath?: string;
  /** 畫紙張邊界（灰線，只供畫布；預設 false）。 */
  pageLimits?: boolean;
  /** 自訂圖框（`.kicad_wks` 內容）；省略時用內建預設。 */
  drawingSheet?: string;
  /** 標題欄用：檔名、圖紙路徑、頁碼與總頁數。 */
  fileName?: string;
  sheetPath?: string;
  page?: number;
  pageCount?: number;
  /** 專案文字變數（`.kicad_pro` 的 text_variables）。 */
  textVars?: Readonly<Record<string, string>>;
}

export interface Scene {
  prims: Prim[];
  paper: [number, number];
  /** 內容外框（不含圖紙邊框），沒有內容時為 undefined。 */
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
}

const rgba = (c: [number, number, number, number] | undefined, fallback: string): string => {
  if (!c || c[3] === 0 || overrideItemColors) return fallback;
  const h = (n: number): string => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
};

const DEFAULT_WIRE_W = 0.1524;
const DEFAULT_BUS_W = 0.3048;
const DEFAULT_SYM_W = 0.1524;

/** 文字寬度（mm），用 Helvetica 字寬估計；只用來決定標籤外框與對齊。 */
export const textWidth = textWidthMm;

function norm(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

function flatBezier(p: Vec2[]): Vec2[] {
  if (p.length < 4) return p;
  const out: Vec2[] = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push({
      x: u * u * u * p[0]!.x + 3 * u * u * t * p[1]!.x + 3 * u * t * t * p[2]!.x + t * t * t * p[3]!.x,
      y: u * u * u * p[0]!.y + 3 * u * u * t * p[1]!.y + 3 * u * t * t * p[2]!.y + t * t * t * p[3]!.y,
    });
  }
  return out;
}

class Builder {
  prims: Prim[] = [];
  poly(layer: Layer, pts: Vec2[], o: { closed?: boolean; width: number; stroke: string; fill?: string; dash?: PolyPrim['dash']; src?: SList }): void {
    this.prims.push({ t: 'poly', layer, pts, closed: o.closed ?? false, width: o.width, stroke: o.stroke, fill: o.fill ?? 'none', dash: o.dash, src: o.src });
  }
  circle(layer: Layer, c: Vec2, r: number, o: { width: number; stroke: string; fill?: string; src?: SList }): void {
    this.prims.push({ t: 'circle', layer, c, r, width: o.width, stroke: o.stroke, fill: o.fill ?? 'none', src: o.src });
  }
  text(layer: Layer, at: Vec2, text: string, o: { size: number; angle?: number; h?: TextPrim['h']; v?: TextPrim['v']; color: string; bold?: boolean; italic?: boolean; src?: SList }): void {
    if (text === '') return;
    let overbars: [number, number][] | undefined;
    if (text.includes('{')) {
      const m = parseMarkup(text);
      text = m.text;
      if (m.overbars.length > 0) overbars = m.overbars;
      if (text === '') return;
    }
    this.prims.push({ t: 'text', layer, at, text, overbars, size: o.size, angle: o.angle ?? 0, h: o.h ?? 'left', v: o.v ?? 'bottom', color: o.color, bold: o.bold ?? false, italic: o.italic ?? false, src: o.src });
  }
}

/** 由 `justify` 與文字角度得到畫面上的對齊（KiCad 的文字只有水平／垂直，反向時左右對調）。 */
function align(justify: string[], angle: number): { h: TextPrim['h']; v: TextPrim['v']; angle: number } {
  const h: TextPrim['h'] = justify.includes('left') ? 'left' : justify.includes('right') ? 'right' : 'center';
  const v: TextPrim['v'] = justify.includes('top') ? 'top' : justify.includes('bottom') ? 'bottom' : 'center';
  const a = norm(angle);
  // 檔案中的 justify 已是畫面上的對齊（KiCad 存檔時已把 180°／270° 的翻轉算進去），角度只取水平／垂直
  return { h, v, angle: a % 180 };
}

const showFields = (o: RenderOptions): boolean => o.showHiddenFields ?? o.showHidden ?? false;
const showPins = (o: RenderOptions): boolean => o.showHiddenPins ?? o.showHidden ?? false;

/** 執行 draw，把它新加的繪圖元素改成 hidden 顏色（KiCad 以 LAYER_HIDDEN 畫隱藏的腳位與欄位）。 */
function asHidden(b: Builder, draw: () => void): void {
  const n = b.prims.length;
  draw();
  for (let i = n; i < b.prims.length; i++) {
    const p = b.prims[i]!;
    if (p.t === 'text') p.color = COLORS.hidden;
    else {
      p.stroke = COLORS.hidden;
      if (p.fill !== 'none') p.fill = COLORS.hidden;
    }
  }
}

/** 把索引 n 之後新加的繪圖元素變暗（KiCad 對 DNP 的符號與圖紙這樣畫）。 */
function dimSince(b: Builder, n: number): void {
  for (let i = n; i < b.prims.length; i++) {
    const p = b.prims[i]!;
    if (p.t === 'text') p.color = dimDnpColor(p.color, COLORS.background);
    else {
      p.stroke = dimDnpColor(p.stroke, COLORS.background);
      p.fill = dimDnpColor(p.fill, COLORS.background);
    }
  }
}

/** DNP 的 X：外框兩條對角線（沒有 `src`，不可選取），畫在最上層。 */
function dnpMarker(b: Builder, box: Box): void {
  for (const [a, c] of dnpCross(box)) b.poly('symbol', [a, c], { width: DNP_STROKE_MM, stroke: COLORS.dnp });
}

function textProp(b: Builder, node: SList, text: string, layer: Layer, color: string, opts: RenderOptions, forceHidden?: boolean): void {
  const eff = node.child('effects');
  const style = readTextStyle(eff);
  const hidden = style.hidden || forceHidden || node.flag('hide');
  if (hidden && !showFields(opts)) return;
  const at = getAt(node);
  const al = align(style.justify, at.angle);
  const draw = (): void => b.text(layer, { x: at.x, y: at.y }, text, { size: style.h, angle: al.angle, h: al.h, v: al.v, color, bold: style.bold, italic: style.italic, src: node });
  if (hidden) asHidden(b, draw);
  else draw();
}

/**
 * 符號欄位（KiCad `SCH_FIELD`）：檔案中的位置是畫面上的絕對位置，但角度與對齊是相對於「未旋轉的符號」。
 * KiCad 以未變換座標算出文字框，再套用符號的變換（旋轉／鏡射），最後把文字畫在變換後文字框的中心；
 * 顯示角度只有水平或垂直：符號轉了 90°／270° 時，欄位的水平／垂直對調（`GetDrawRotation`）。
 */
function symbolField(b: Builder, node: SList, text: string, t: Transform, color: string, opts: RenderOptions): void {
  const style = readTextStyle(node.child('effects'));
  const hidden = style.hidden || node.flag('hide');
  if (hidden && !showFields(opts)) return;
  const at = getAt(node);
  const draw = (): void => symbolText(b, 'field', { x: at.x, y: at.y }, at.angle, text, style, t, color, node);
  if (hidden) asHidden(b, draw);
  else draw();
}

/**
 * 依 KiCad 規則畫「屬於符號」的文字（欄位與符號庫中的文字）：`anchor` 是畫面上的錨點，`angle`／`style.justify`
 * 相對於未旋轉的符號；以未變換座標算文字框，套用符號變換後畫在文字框中心。
 */
function symbolText(b: Builder, layer: Layer, anchor: Vec2, angle: number, text: string, style: TextStyle, t: Transform, color: string, src: SList): void {
  const w = textWidth(text, style.h);
  const hgt = style.h;
  const j = style.justify;
  // 未旋轉文字框中心相對於錨點的偏移（y 向下）
  const cx = j.includes('left') ? w / 2 : j.includes('right') ? -w / 2 : 0;
  const cy = j.includes('top') ? hgt / 2 : j.includes('bottom') ? -hgt / 2 : 0;
  const vert = norm(angle) % 180 === 90;
  // 文字角度 90（由下往上讀）：(x, y) → (y, −x)
  const off = vert ? { x: cy, y: -cx } : { x: cx, y: cy };
  // KiCad 的 TRANSFORM 不含「符號庫 y 向上」的翻轉（實測：justify top 的欄位在未旋轉的符號上往下長）
  const lin = compose({ ...t, e: 0, f: 0 }, scaleT(1, -1));
  const d = applyTVec(lin, off);
  const symVert = Math.abs(t.b) > 0.5; // 符號轉了 90°／270°
  b.text(layer, { x: anchor.x + d.x, y: anchor.y + d.y }, text, { size: style.h, angle: vert !== symVert ? 90 : 0, h: 'center', v: 'center', color, bold: style.bold, italic: style.italic, src });
}

function symbolGraphics(b: Builder, g: SymGraphic, t: Transform, src: SList): void {
  const stroke = g.stroke.width > 0 ? g.stroke.width : DEFAULT_SYM_W;
  const color = rgba(g.stroke.color, COLORS.body);
  const fill = g.fill === 'background' ? COLORS.bodyFill : g.fill === 'outline' ? color : g.fill === 'color' ? COLORS.bodyFill : 'none';
  const T = (p: Vec2): Vec2 => applyT(t, p);
  switch (g.kind) {
    case 'polyline':
      b.poly('symbol', g.pts.map(T), { width: stroke, stroke: color, fill: g.pts.length > 2 ? fill : 'none', closed: false, src });
      break;
    case 'rect': {
      const a = g.start;
      const c = g.end;
      b.poly('symbol', [T(a), T({ x: c.x, y: a.y }), T(c), T({ x: a.x, y: c.y })], { closed: true, width: stroke, stroke: color, fill, src });
      break;
    }
    case 'circle': {
      const c = T(g.center);
      b.circle('symbol', c, g.radius, { width: stroke, stroke: color, fill, src });
      break;
    }
    case 'arc':
      b.poly('symbol', arcToPolyline({ start: T(g.start), mid: T(g.mid), end: T(g.end) }, 0.02), { width: stroke, stroke: color, fill: 'none', src });
      break;
    case 'bezier':
      b.poly('symbol', flatBezier(g.pts).map(T), { width: stroke, stroke: color, src });
      break;
    case 'text': {
      if (g.style.hidden) break; // 符號庫中隱藏的文字（KiCad 不顯示）
      symbolText(b, 'symbol', T(g.at), g.angle, g.text, g.style, t, COLORS.body, src);
      break;
    }
    default:
  }
}

function drawPin(b: Builder, shape: SymbolShape, pin: SymbolShape['pins'][number], t: Transform, src: SList, opts: RenderOptions): void {
  if (pin.hidden) {
    if (showPins(opts)) asHidden(b, () => drawPinShape(b, shape, pin, t, src));
    return;
  }
  drawPinShape(b, shape, pin, t, src);
}

function drawPinShape(b: Builder, shape: SymbolShape, pin: SymbolShape['pins'][number], t: Transform, src: SList): void {
  const tip = pinPosition(pin, t);
  const r = (pin.angle * Math.PI) / 180;
  const bodyEnd = applyT(t, { x: pin.at.x + Math.cos(r) * pin.length, y: pin.at.y + Math.sin(r) * pin.length });
  b.poly('pin', [tip, bodyEnd], { width: DEFAULT_SYM_W, stroke: COLORS.pin, src });
  const dx = bodyEnd.x - tip.x;
  const dy = bodyEnd.y - tip.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  if (pin.shape === 'inverted' || pin.shape === 'inverted_clock') b.circle('pin', { x: bodyEnd.x - ux * 0.508, y: bodyEnd.y - uy * 0.508 }, 0.508, { width: DEFAULT_SYM_W, stroke: COLORS.pin, fill: 'none', src });
  if (pin.shape === 'clock' || pin.shape === 'inverted_clock' || pin.shape === 'clock_low' || pin.shape === 'edge_clock_high') {
    const px = -uy;
    const py = ux;
    const c = { x: bodyEnd.x, y: bodyEnd.y };
    b.poly('pin', [{ x: c.x + px * 0.635, y: c.y + py * 0.635 }, { x: c.x + ux * 0.635, y: c.y + uy * 0.635 }, { x: c.x - px * 0.635, y: c.y - py * 0.635 }], { width: DEFAULT_SYM_W, stroke: COLORS.pin, src });
  }
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const off = shape.pinNamesOffset;
  const size = 1.27;
  // pin_names offset 為 0：名稱畫在腳位線「上方」、腳號在「下方」（KiCad sch_painter 的 ABOVE／BELOW；垂直腳位的上方是左側）
  if (off === 0) {
    const mx = (tip.x + bodyEnd.x) / 2;
    const my = (tip.y + bodyEnd.y) / 2;
    const gap = 0.254;
    const place = (above: boolean, text: string): void =>
      horizontal
        ? b.text('pin', { x: mx, y: my + (above ? -gap : gap) }, text, { size, h: 'center', v: above ? 'bottom' : 'top', color: above ? COLORS.pinName : COLORS.pinNumber, src })
        : b.text('pin', { x: mx + (above ? -gap : gap), y: my }, text, { size, angle: 90, h: 'center', v: above ? 'bottom' : 'top', color: above ? COLORS.pinName : COLORS.pinNumber, src });
    if (!shape.pinNamesHidden && pin.name !== '' && pin.name !== '~') place(true, pin.name);
    if (!shape.pinNumbersHidden && pin.number !== '') place(false, pin.number);
    return;
  }
  if (!shape.pinNamesHidden && pin.name !== '' && pin.name !== '~') {
    if (horizontal) {
      const right = dx > 0;
      b.text('pin', { x: bodyEnd.x + ux * off, y: bodyEnd.y }, pin.name, { size, h: right ? 'left' : 'right', v: 'center', color: COLORS.pinName, src });
    } else {
      const down = dy > 0;
      b.text('pin', { x: bodyEnd.x, y: bodyEnd.y + uy * off }, pin.name, { size, angle: 90, h: down ? 'right' : 'left', v: 'center', color: COLORS.pinName, src });
    }
  }
  if (!shape.pinNumbersHidden && pin.number !== '') {
    const mx = (tip.x + bodyEnd.x) / 2;
    const my = (tip.y + bodyEnd.y) / 2;
    if (horizontal) b.text('pin', { x: mx, y: my - 0.254 }, pin.number, { size, h: 'center', v: 'bottom', color: COLORS.pinNumber, src });
    else b.text('pin', { x: mx - 0.254, y: my }, pin.number, { size, angle: 90, h: 'center', v: 'bottom', color: COLORS.pinNumber, src });
  }
}

/**
 * DNP 的 X 外框（原理圖座標）：本體圖形的外框（含線寬一半）與連腳位的外框，交給 `dnpSymbolBox` 放大。
 * 沒有任何圖形與腳位時回傳 undefined。
 */
function symbolDnpBox(graphics: SymGraphic[], pins: SymPin[], t: Transform): Box | undefined {
  const T = (p: Vec2): Vec2 => applyT(t, p);
  let body: Box | undefined;
  for (const g of graphics) {
    const pad = (g.stroke.width > 0 ? g.stroke.width : DEFAULT_SYM_W) / 2;
    let pts: Vec2[];
    switch (g.kind) {
      case 'polyline':
      case 'bezier':
        pts = g.pts;
        break;
      case 'rect':
      case 'textbox':
        pts = [g.start, g.end];
        break;
      case 'circle':
        pts = [{ x: g.center.x - g.radius, y: g.center.y - g.radius }, { x: g.center.x + g.radius, y: g.center.y + g.radius }];
        break;
      case 'arc': {
        const a = arcBBox({ start: g.start, mid: g.mid, end: g.end });
        pts = [{ x: a.minX, y: a.minY }, { x: a.maxX, y: a.maxY }];
        break;
      }
      default:
        continue; // 符號庫中的文字不計入（KiCad 會計入文字框；少見，這裡略過）
    }
    body = unionBox(body, boxOfPoints(pts.map(T), pad));
  }
  let withPins = body;
  for (const p of pins) {
    const r = (p.angle * Math.PI) / 180;
    const tip = { x: p.at.x + Math.cos(r) * p.length, y: p.at.y + Math.sin(r) * p.length };
    withPins = unionBox(withPins, boxOfPoints([T(p.at), T(tip)], DNP_PIN_PAD_MM));
  }
  return withPins ? dnpSymbolBox(body ?? withPins, withPins) : undefined;
}

function drawSymbol(b: Builder, doc: SchematicDoc, node: SList, opts: RenderOptions): void {
  const s = readSymbolInstance(node);
  const def = doc.libSymbolNode(s.libName ?? s.libId) ?? doc.libSymbolNode(s.libId);
  const t = symbolTransform(s.at, s.angle, s.mirror);
  const first = b.prims.length;
  let dnpBox: Box | undefined;
  if (def) {
    const shape = extractSymbol(def);
    const { graphics, pins } = symbolItems(shape, s.unit, s.bodyStyle);
    for (const g of graphics) symbolGraphics(b, g, t, node);
    for (const p of pins) drawPin(b, shape, p, t, node, opts);
    if (s.dnp) dnpBox = symbolDnpBox(graphics, pins, t);
  }
  for (const prop of node.children('property')) {
    const name = prop.argText(0) ?? '';
    let value = prop.argText(1) ?? '';
    if (name === 'Reference' && opts.instancePath) {
      value = s.instances.find((i) => i.path === opts.instancePath)?.reference ?? value;
      const unit = s.instances.find((i) => i.path === opts.instancePath)?.unit ?? s.unit;
      if (def && extractSymbol(def).unitCount > 1) value += String.fromCharCode(64 + unit);
    } else if (name === 'Reference' && def && extractSymbol(def).unitCount > 1) value += String.fromCharCode(64 + s.unit);
    symbolField(b, prop, value, t, name === 'Reference' ? COLORS.reference : name === 'Value' ? COLORS.value : COLORS.field, opts);
  }
  if (s.dnp) {
    dimSince(b, first);
    if (dnpBox) dnpMarker(b, dnpBox);
  }
}

const SHAPE_TIPS: Record<string, [boolean, boolean]> = {
  input: [true, false],
  output: [false, true],
  bidirectional: [true, true],
  tri_state: [true, true],
  passive: [false, false],
};

/** 全域／階層標籤的外框：文字左側是連接點，依形狀畫箭頭。座標先以「朝右」計算再轉到實際方向。 */
function flagOutline(label: SList, text: string, size: number, color: string, b: Builder): void {
  const at = getAt(label);
  const shape = label.text('shape') ?? 'bidirectional';
  const [leftTip, rightTip] = SHAPE_TIPS[shape] ?? [true, true];
  const w = textWidth(text, size) + size * 0.8;
  const h = size * 1.4;
  const halfH = h / 2;
  const x0 = 0;
  const pts: Vec2[] = [];
  if (leftTip) pts.push({ x: x0, y: 0 }, { x: x0 + halfH, y: -halfH });
  else pts.push({ x: x0, y: -halfH });
  if (rightTip) pts.push({ x: x0 + halfH + w, y: -halfH }, { x: x0 + 2 * halfH + w, y: 0 }, { x: x0 + halfH + w, y: halfH });
  else pts.push({ x: x0 + halfH + w, y: -halfH }, { x: x0 + halfH + w, y: halfH });
  if (leftTip) pts.push({ x: x0 + halfH, y: halfH });
  else pts.push({ x: x0, y: halfH });
  const rot = ((at.angle % 360) + 360) % 360;
  const flipX = rot === 180 || rot === 90 ? -1 : 1;
  const place = (p: Vec2): Vec2 => {
    // 角度 0：向右；90：向上；180：向左；270：向下（畫面座標 y 向下）
    switch (rot) {
      case 90:
        return { x: at.x + p.y, y: at.y - p.x };
      case 180:
        return { x: at.x - p.x, y: at.y - p.y };
      case 270:
        return { x: at.x + p.y, y: at.y + p.x };
      default:
        return { x: at.x + p.x, y: at.y + p.y };
    }
  };
  void flipX;
  b.poly('label', pts.map(place), { closed: true, width: DEFAULT_WIRE_W, stroke: color, src: label });
  // 文字置於外框內，沿著標籤方向
  const tx = x0 + halfH + size * 0.2;
  const tp = place({ x: tx, y: 0 });
  const isVert = rot === 90 || rot === 270;
  const toLeft = rot === 180;
  b.text('label', tp, text, { size, angle: isVert ? 90 : 0, h: rot === 180 || rot === 90 ? 'right' : 'left', v: 'center', color, src: label });
  void toLeft;
}

function drawLabel(b: Builder, node: SList, kind: 'label' | 'global' | 'hier', opts: RenderOptions): void {
  const text = substituteVars(node.argText(0) ?? '', opts.textVars ?? {});
  const style = readTextStyle(node.child('effects'));
  const at = getAt(node);
  if (kind === 'label') {
    const al = align(style.justify.length > 0 ? style.justify : ['left', 'bottom'], at.angle);
    // 區域標籤文字貼在連接點旁，並略高於線
    b.text('label', { x: at.x, y: at.y - 0.254 * (al.angle === 0 ? 1 : 0) }, text, { size: style.h, angle: al.angle, h: al.h, v: al.v, color: COLORS.label, bold: style.bold, italic: style.italic, src: node });
    return;
  }
  flagOutline(node, text, style.h, kind === 'global' ? COLORS.globalLabel : COLORS.hierLabel, b);
  for (const prop of node.children('property')) if (showFields(opts)) textProp(b, prop, prop.argText(1) ?? '', 'field', COLORS.field, opts);
}

/** 把一份原理圖（單一圖紙）轉成繪圖元素；與渲染後端（畫布、SVG、PDF）無關。 */
export function buildScene(doc: SchematicDoc, opts: RenderOptions = {}): Scene {
  const b = new Builder();
  const paper = paperSize(doc);

  if (opts.frame !== false) drawFrame(b, doc, paper, opts);

  for (const n of doc.children('polyline')) drawShape(b, n);
  for (const n of doc.children('rule_area')) drawRuleArea(b, n);
  for (const head of ['rectangle', 'circle', 'arc', 'bezier'] as const) for (const n of doc.children(head)) drawShape(b, n);

  for (const w of doc.buses()) {
    const p = readPts(w.child('pts'));
    const st = readStroke(w);
    if (p.length >= 2) b.poly('bus', p, { width: st.width > 0 ? st.width : DEFAULT_BUS_W, stroke: rgba(st.color, COLORS.bus), dash: dashOf(st.type), src: w });
  }
  for (const e of doc.busEntries()) {
    const a = getAt(e);
    const size = e.child('size');
    b.poly('wire', [{ x: a.x, y: a.y }, { x: a.x + (size?.argNum(0) ?? 0), y: a.y + (size?.argNum(1) ?? 0) }], { width: DEFAULT_WIRE_W, stroke: COLORS.wire, src: e });
  }
  for (const w of doc.wires()) {
    const p = readPts(w.child('pts'));
    const st = readStroke(w);
    if (p.length >= 2) b.poly('wire', p, { width: st.width > 0 ? st.width : DEFAULT_WIRE_W, stroke: rgba(st.color, COLORS.wire), dash: dashOf(st.type), src: w });
  }
  for (const s of doc.symbolNodes()) drawSymbol(b, doc, s, opts);
  for (const sh of doc.sheetNodes()) drawSheet(b, sh, opts);
  for (const j of doc.junctions()) {
    const a = getAt(j);
    const d = j.num('diameter', 0);
    b.circle('junction', { x: a.x, y: a.y }, (d > 0 ? d : 0.9144) / 2, { width: 0, stroke: COLORS.junction, fill: COLORS.junction, src: j });
  }
  for (const n of doc.noConnects()) {
    const a = getAt(n);
    const h = 0.6096;
    b.poly('noconnect', [{ x: a.x - h, y: a.y - h }, { x: a.x + h, y: a.y + h }], { width: DEFAULT_WIRE_W, stroke: COLORS.noconnect, src: n });
    b.poly('noconnect', [{ x: a.x - h, y: a.y + h }, { x: a.x + h, y: a.y - h }], { width: DEFAULT_WIRE_W, stroke: COLORS.noconnect, src: n });
  }
  for (const l of doc.labels()) drawLabel(b, l, 'label', opts);
  for (const l of doc.globalLabels()) drawLabel(b, l, 'global', opts);
  for (const l of doc.hierLabels()) drawLabel(b, l, 'hier', opts);
  for (const l of opts.showDirectiveLabels === false ? [] : doc.children('netclass_flag').concat(doc.children('directive_label'))) {
    const a = getAt(l);
    b.poly('label', [{ x: a.x, y: a.y }, { x: a.x, y: a.y + 2.54 }], { width: DEFAULT_WIRE_W, stroke: COLORS.pin, src: l });
    b.circle('label', { x: a.x, y: a.y + 2.54 }, 0.635, { width: DEFAULT_WIRE_W, stroke: COLORS.pin, fill: 'none', src: l });
    for (const prop of l.children('property')) textProp(b, prop, prop.argText(1) ?? '', 'field', COLORS.field, opts);
  }
  for (const t of doc.children('text')) {
    const style = readTextStyle(t.child('effects'));
    const at = getAt(t);
    const al = align(style.justify.length > 0 ? style.justify : ['left', 'bottom'], at.angle);
    const lines = substituteVars(t.argText(0) ?? '', opts.textVars ?? {}).split('\n');
    lines.forEach((line, i) => b.text('text', { x: at.x, y: at.y + i * style.h * 1.5 }, line, { size: style.h, angle: al.angle, h: al.h, v: al.v, color: COLORS.text, bold: style.bold, italic: style.italic, src: t }));
  }
  for (const t of doc.children('text_box')) {
    const at = getAt(t);
    const sz = t.child('size');
    const w = sz?.argNum(0) ?? 0;
    const h = sz?.argNum(1) ?? 0;
    const st = readStroke(t);
    const fill = readFill(t);
    const fc = t.child('fill')?.child('color');
    const fillColor = fill === 'color' && fc ? rgba([fc.argNum(0), fc.argNum(1), fc.argNum(2), fc.argNum(3)], 'none') : 'none';
    b.poly('text', [{ x: at.x, y: at.y }, { x: at.x + w, y: at.y }, { x: at.x + w, y: at.y + h }, { x: at.x, y: at.y + h }], { closed: true, width: st.width > 0 ? st.width : DEFAULT_WIRE_W, stroke: rgba(st.color, COLORS.notes), fill: fillColor, dash: dashOf(st.type), src: t });
    const style = readTextStyle(t.child('effects'));
    const m = t.child('margins');
    const mx = m ? m.argNum(0) : 0.9525;
    const my = m ? m.argNum(1) : 0.9525;
    substituteVars(t.argText(0) ?? '', opts.textVars ?? {}).split('\n').forEach((line, i) => b.text('text', { x: at.x + mx, y: at.y + my + i * style.h * 1.5 }, line, { size: style.h, h: 'left', v: 'top', color: COLORS.text, src: t }));
  }

  for (const t of doc.children('table')) drawTable(b, t, titleVars(doc, opts));
  for (const im of doc.children('image')) {
    const r = imageRect(im);
    if (r) b.poly('image', [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }], { closed: true, width: 0, stroke: 'none', src: im });
  }

  return { prims: b.prims, paper, bounds: boundsOf(b.prims) };
}

/**
 * 表格（KiCad 9 起的 `table`）：每格的文字（左上對齊、內距 margins），外框（border external）、標題列下的線（border header）、
 * 列與欄的分隔線（separators）。全部的繪圖元素都屬於表格節點（點任何一格選到整個表格，與 KiCad 相同）。
 */
function drawTable(b: Builder, t: SList, vars: Readonly<Record<string, string>>): void {
  const cells = t.child('cells')?.children('table_cell') ?? [];
  const cols = Math.max(1, t.num('column_count', 1));
  const widths = t.child('column_widths')?.items.filter((x): x is number => typeof x === 'number') ?? [];
  const heights = t.child('row_heights')?.items.filter((x): x is number => typeof x === 'number') ?? [];
  const first = cells[0] ? getAt(cells[0]) : { x: 0, y: 0 };
  const x0 = first.x;
  const y0 = first.y;
  const W = widths.reduce((a, c) => a + c, 0);
  const H = heights.reduce((a, c) => a + c, 0);
  const strokeOf = (n: SList | undefined): { width: number; stroke: string; dash: PolyPrim['dash'] } => {
    const st = n ? readStroke(n) : { width: 0, type: 'solid', color: undefined };
    return { width: st.width > 0 ? st.width : DEFAULT_WIRE_W, stroke: rgba(st.color, COLORS.notes), dash: dashOf(st.type) };
  };
  for (const c of cells) {
    const at = getAt(c);
    const style = readTextStyle(c.child('effects'));
    const m = c.child('margins');
    const fill = readFill(c);
    const fc = c.child('fill')?.child('color');
    if (fill === 'color' && fc) {
      const sz = c.child('size');
      const w = sz?.argNum(0) ?? 0;
      const h = sz?.argNum(1) ?? 0;
      b.poly('text', [{ x: at.x, y: at.y }, { x: at.x + w, y: at.y }, { x: at.x + w, y: at.y + h }, { x: at.x, y: at.y + h }], { closed: true, width: 0, stroke: 'none', fill: rgba([fc.argNum(0), fc.argNum(1), fc.argNum(2), fc.argNum(3)], 'none'), src: t });
    }
    substituteVars(c.argText(0) ?? '', vars).split('\n').forEach((line, i) => {
      if (line) b.text('text', { x: at.x + (m ? m.argNum(0) : 0.9525), y: at.y + (m ? m.argNum(1) : 0.9525) + i * style.h * 1.5 }, line, { size: style.h, h: 'left', v: 'top', color: COLORS.notes, bold: style.bold, italic: style.italic, src: t });
    });
  }
  const border = t.child('border');
  const sep = t.child('separators');
  const bs = strokeOf(border?.child('stroke') ? border : undefined);
  const ss = strokeOf(sep?.child('stroke') ? sep : undefined);
  const yes = (n: SList | undefined, k: string): boolean => (n?.text(k) ?? 'yes') === 'yes';
  const line = (a: Vec2, c: Vec2, s: typeof bs): void => b.poly('text', [a, c], { ...s, src: t });
  if (yes(border, 'external')) b.poly('text', [{ x: x0, y: y0 }, { x: x0 + W, y: y0 }, { x: x0 + W, y: y0 + H }, { x: x0, y: y0 + H }], { closed: true, ...bs, src: t });
  let y = y0;
  heights.forEach((h, i) => {
    y += h;
    if (i === heights.length - 1) return;
    if (i === 0 && yes(border, 'header')) line({ x: x0, y }, { x: x0 + W, y }, bs);
    else if (yes(sep, 'rows')) line({ x: x0, y }, { x: x0 + W, y }, ss);
  });
  let x = x0;
  widths.slice(0, cols).forEach((w, i) => {
    x += w;
    if (i < widths.length - 1 && yes(sep, 'cols')) line({ x, y: y0 }, { x, y: y0 + H }, ss);
  });
}

/** base64 圖片的像素大小（PNG 的 IHDR、JPEG 的 SOF）；讀不出時 undefined。 */
export function imagePixelSize(base64: string): { w: number; h: number } | undefined {
  let bin: string;
  try {
    bin = atob(base64.slice(0, 64 * 1024 - (64 * 1024) % 4).replace(/[^A-Za-z0-9+/=]/g, ''));
  } catch {
    return undefined;
  }
  const u8 = (i: number): number => bin.charCodeAt(i) & 0xff;
  const u16 = (i: number): number => (u8(i) << 8) | u8(i + 1);
  const u32 = (i: number): number => ((u16(i) << 16) | u16(i + 2)) >>> 0;
  if (bin.startsWith('\x89PNG')) return { w: u32(16), h: u32(20) };
  if (u8(0) === 0xff && u8(1) === 0xd8) {
    for (let i = 2; i + 9 < bin.length; ) {
      if (u8(i) !== 0xff) return undefined;
      const marker = u8(i + 1);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { w: u16(i + 7), h: u16(i + 5) };
      i += 2 + u16(i + 2);
    }
  }
  return undefined;
}

/** PNG 的解析度（pHYs，每公尺像素數 → PPI，取整數部分；KiCad 10.0.8 實測：`-density 600` 的 PNG 顯示 599 PPI）；沒有就是 KiCad 的預設 300。 */
export function imagePpi(base64: string): number {
  let bin: string;
  try {
    bin = atob(base64.slice(0, 64 * 1024 - ((64 * 1024) % 4)).replace(/[^A-Za-z0-9+/=]/g, ''));
  } catch {
    return DEFAULT_PPI;
  }
  if (!bin.startsWith('\x89PNG')) return DEFAULT_PPI;
  const u32 = (i: number): number => (((bin.charCodeAt(i) & 0xff) << 24) | ((bin.charCodeAt(i + 1) & 0xff) << 16) | ((bin.charCodeAt(i + 2) & 0xff) << 8) | (bin.charCodeAt(i + 3) & 0xff)) >>> 0;
  for (let i = 8; i + 12 <= bin.length; i += 12 + u32(i)) {
    const type = bin.slice(i + 4, i + 8);
    if (type === 'IDAT' || type === 'IEND') break;
    if (type === 'pHYs' && i + 17 <= bin.length && (bin.charCodeAt(i + 16) & 0xff) === 1) {
      const ppi = Math.trunc(u32(i + 8) * 0.0254);
      return ppi > 0 ? ppi : DEFAULT_PPI;
    }
  }
  return DEFAULT_PPI;
}

export const DEFAULT_PPI = 300;

export interface ImageInfo {
  /** 圖檔的像素大小。 */
  px: { w: number; h: number };
  ppi: number;
  scale: number;
  /** 目前大小（mm）：與 KiCad 相同以內部單位（0.1 µm）四捨五入。 */
  w: number;
  h: number;
}

/** 大小（mm）＝像素 ÷ PPI × 25.4 × scale，取整到 KiCad 原理圖的內部單位（0.1 µm；實測 30×20 px、300 PPI 的高是 66.665 mils，不是 66.667）。 */
export function imageSizeMm(px: number, ppi: number, scale: number): number {
  return Math.round(((px * 254000) / ppi) * scale) / 10000;
}

export function imageInfo(n: SList): ImageInfo | undefined {
  const data = (n.child('data')?.items.filter((x): x is string => typeof x === 'string') ?? []).join('');
  const px = imagePixelSize(data);
  if (!px) return undefined;
  const ppi = imagePpi(data);
  const scale = n.num('scale', 1);
  return { px, ppi, scale, w: imageSizeMm(px.w, ppi, scale), h: imageSizeMm(px.h, ppi, scale) };
}

/** KiCad 的點陣圖：`at` 是中心，大小＝像素 ÷ PPI（BITMAP_BASE 預設 300）× scale。 */
export function imageRect(n: SList): { x: number; y: number; w: number; h: number } | undefined {
  const info = imageInfo(n);
  if (!info) return undefined;
  const at = getAt(n);
  return { x: at.x - info.w / 2, y: at.y - info.h / 2, w: info.w, h: info.h };
}

function dashOf(type: string): PolyPrim['dash'] {
  return type === 'dash' || type === 'dot' || type === 'dash_dot' || type === 'dash_dot_dot' ? type : undefined;
}

/**
 * 規則區域（`rule_area`）：包著一個多邊形 `polyline`（預設虛線、不填色），沒有指定線色時用 Colors › Rule areas，
 * 並畫成封閉的多邊形；選取與命中的對象是 `rule_area` 節點本身。
 */
function drawRuleArea(b: Builder, n: SList): void {
  const poly = n.child('polyline');
  if (poly) drawShape(b, poly, { src: n, fallback: COLORS.ruleArea, closed: true });
}

function drawShape(b: Builder, n: SList, o: { src?: SList; fallback?: string; closed?: boolean } = {}): void {
  const src = o.src ?? n;
  const st = readStroke(n);
  const fill = readFill(n);
  const width = st.width > 0 ? st.width : DEFAULT_WIRE_W;
  const stroke = rgba(st.color, o.fallback ?? COLORS.notes);
  const fc = n.child('fill')?.child('color');
  const fillColor = fill === 'color' && fc ? rgba([fc.argNum(0), fc.argNum(1), fc.argNum(2), fc.argNum(3)], 'none') : fill === 'outline' ? stroke : fill === 'background' ? COLORS.bodyFill : 'none';
  const pt = (name: string): Vec2 => ({ x: n.child(name)?.argNum(0) ?? 0, y: n.child(name)?.argNum(1) ?? 0 });
  switch (n.head) {
    case 'polyline':
      b.poly('graphic', readPts(n.child('pts')), { closed: o.closed ?? false, width, stroke, fill: fillColor, dash: dashOf(st.type), src });
      break;
    case 'rectangle': {
      const a = pt('start');
      const c = pt('end');
      b.poly('graphic', [a, { x: c.x, y: a.y }, c, { x: a.x, y: c.y }], { closed: true, width, stroke, fill: fillColor, dash: dashOf(st.type), src: n });
      break;
    }
    case 'circle': {
      const c = pt('center');
      b.circle('graphic', c, n.num('radius', 0), { width, stroke, fill: fillColor, src: n });
      break;
    }
    case 'arc':
      b.poly('graphic', arcToPolyline({ start: pt('start'), mid: pt('mid'), end: pt('end') }, 0.02), { width, stroke, src: n });
      break;
    case 'bezier':
      b.poly('graphic', flatBezier(readPts(n.child('pts'))), { width, stroke, src: n });
      break;
    default:
  }
}

function drawSheet(b: Builder, node: SList, opts: RenderOptions): void {
  const first = b.prims.length;
  drawSheetBody(b, node, opts);
  if (node.flag('dnp')) {
    const sh = readSheet(node);
    dimSince(b, first);
    dnpMarker(b, dnpSheetBox(sh.at, sh.size));
  }
}

function drawSheetBody(b: Builder, node: SList, opts: RenderOptions): void {
  const sh = readSheet(node);
  const st = readStroke(node);
  const w = st.width > 0 ? st.width : 0.1524;
  const fc = node.child('fill')?.child('color');
  const fill = fc && fc.argNum(3) > 0 ? rgba([fc.argNum(0), fc.argNum(1), fc.argNum(2), fc.argNum(3)], 'none') : 'none';
  const { x, y } = sh.at;
  b.poly('sheet', [{ x, y }, { x: x + sh.size.x, y }, { x: x + sh.size.x, y: y + sh.size.y }, { x, y: y + sh.size.y }], { closed: true, width: w, stroke: rgba(st.color, COLORS.sheet), fill, src: node });
  for (const prop of node.children('property')) {
    const name = prop.argText(0) ?? '';
    const val = prop.argText(1) ?? '';
    const isFile = name.startsWith('Sheet') && name.toLowerCase().includes('file');
    const isName = name.startsWith('Sheet') && name.toLowerCase().includes('name');
    textProp(b, prop, isFile ? `File: ${val}` : val, 'field', isFile ? COLORS.sheetFile : isName ? COLORS.sheetName : COLORS.sheetField, opts);
  }
  for (const p of sh.pins) {
    const a = p.angle;
    const size = readTextStyle(p.node.child('effects')).h || 1.27;
    // KiCad 的階層標籤：文字距連接點「text_offset_ratio（預設 0.15）× 字高 ＋ 字高」
    const textDist = size * 0.15 + size;
    const half = size / 2;
    const [leftTip, rightTip] = SHAPE_TIPS[p.type] ?? [true, true];
    void leftTip;
    void rightTip;
    // 小方塊（腳位標記）與文字（在圖紙內側）
    const dx = a === 180 ? 1 : a === 0 ? -1 : 0;
    const dy = a === 90 ? 1 : a === 270 ? -1 : 0;
    const cx = p.at.x + (dx * size) / 2;
    const cy = p.at.y + (dy * size) / 2;
    b.poly('sheet', [{ x: cx - half, y: cy - half }, { x: cx + half, y: cy - half }, { x: cx + half, y: cy + half }, { x: cx - half, y: cy + half }], { closed: true, width: DEFAULT_WIRE_W, stroke: COLORS.sheet, src: p.node });
    const vertical = dy !== 0;
    b.text('sheet', { x: p.at.x + dx * textDist, y: p.at.y + dy * textDist }, p.name, { size, angle: vertical ? 90 : 0, h: dx === 1 ? 'left' : dx === -1 ? 'right' : vertical ? (dy === 1 ? 'right' : 'left') : 'left', v: 'center', color: COLORS.sheetPinName, src: p.node });
  }
}

/** 文字裡 `${VAR}` 可用的變數：專案的文字變數、標題欄位、檔名、頁碼、圖紙名稱（根圖紙是 Root，KiCad 10.0.8 實測）。 */
export function titleVars(doc: SchematicDoc, opts: RenderOptions): Record<string, string> {
  const tb = doc.root.child('title_block');
  const comments = new Map((tb?.children('comment') ?? []).map((c) => [c.argNum(0), c.argText(1) ?? '']));
  const vars: Record<string, string> = {
    ...(opts.textVars ?? {}),
    TITLE: tb?.text('title') ?? '',
    ISSUE_DATE: tb?.text('date') ?? '',
    REVISION: tb?.text('rev') ?? '',
    COMPANY: tb?.text('company') ?? '',
    PAPER: doc.root.child('paper')?.argText(0) ?? 'A4',
    FILENAME: opts.fileName ?? '',
    SHEETPATH: opts.sheetPath ?? '/',
    SHEETNAME: (opts.sheetPath ?? '/').split('/').filter(Boolean).pop() ?? 'Root',
    '#': String(opts.page ?? 1),
    '##': String(opts.pageCount ?? 1),
    KICAD_VERSION: 'WebOS EDA',
  };
  for (let i = 1; i <= 9; i++) vars[`COMMENT${i}`] = comments.get(i) ?? '';
  return vars;
}

function drawFrame(b: Builder, doc: SchematicDoc, [w, h]: [number, number], opts: RenderOptions): void {
  if (opts.pageLimits) b.poly('frame', [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], { closed: true, width: 0, stroke: COLORS.pageLimits });
  const vars = titleVars(doc, opts);
  let items;
  try {
    items = layoutDrawingSheet(opts.drawingSheet ?? DEFAULT_DRAWING_SHEET, [w, h], vars, opts.page ?? 1);
  } catch {
    items = layoutDrawingSheet(DEFAULT_DRAWING_SHEET, [w, h], vars, opts.page ?? 1);
  }
  for (const it of items) {
    if (it.t === 'line') b.poly('frame', [it.a, it.b], { width: it.width, stroke: COLORS.frame });
    else it.text.split('\n').forEach((l, i) => b.text('frame', { x: it.at.x, y: it.at.y + i * it.size * 1.5 }, l, { size: it.size, h: it.h, v: it.v, angle: it.angle, color: COLORS.frame, bold: it.bold, italic: it.italic }));
  }
}

function boundsOf(prims: Prim[]): Scene['bounds'] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const p of prims) {
    if (p.layer === 'frame') continue;
    if (p.t === 'poly') for (const q of p.pts) add(q.x, q.y);
    else if (p.t === 'circle') {
      add(p.c.x - p.r, p.c.y - p.r);
      add(p.c.x + p.r, p.c.y + p.r);
    } else {
      add(p.at.x, p.at.y);
      const w = textWidth(p.text, p.size);
      add(p.at.x + (p.angle === 0 ? (p.h === 'left' ? w : p.h === 'right' ? -w : 0) : 0), p.at.y);
    }
  }
  return minX > maxX ? undefined : { minX, minY, maxX, maxY };
}
