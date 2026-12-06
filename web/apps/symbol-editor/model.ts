// 符號編輯器 UI 的純邏輯：視圖變換、場景（繪圖指令）、點選、繪圖工具狀態機、腳位表模型。不依賴 DOM，可單元測試。
import { arcGeometry, arcToPolyline, bboxAdd, bboxEmpty, bboxIsEmpty, pointArcDistance, type BBox } from '@webos/eda-core';
import { PIN_STYLES, PIN_TYPES, SIDE_ANGLE, type GraphicSpec, type ItemInfo, type ItemRef, type PinAlternate, type PinElectricalType, type PinGraphicStyle, type PinInfo, type PinPatch, type Side, type Vec2 } from '@webos/sym-editor';

// ---- 視圖 ----

/** 世界座標（符號座標，y 向上，mm）↔ 畫面像素（y 向下）。`cx,cy` 是畫面中心對應的世界座標。 */
export interface View {
  cx: number;
  cy: number;
  /** 像素／mm。 */
  scale: number;
  w: number;
  h: number;
}

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 400;

export const toScreen = (v: View, p: Vec2): Vec2 => ({ x: v.w / 2 + (p.x - v.cx) * v.scale, y: v.h / 2 - (p.y - v.cy) * v.scale });
export const toWorld = (v: View, s: Vec2): Vec2 => ({ x: v.cx + (s.x - v.w / 2) / v.scale, y: v.cy - (s.y - v.h / 2) / v.scale });

const FIT_MIN_EXTENT = 12.7;

export function fitView(b: BBox, w: number, h: number, margin = 48): View {
  if (bboxIsEmpty(b)) return { cx: 0, cy: 0, scale: 12, w, h };
  // 很小的符號（電源符號、單腳元件）至少以 12.7 mm 見方的範圍顯示，避免放大到文字蓋滿畫面
  const bw = Math.max(b.maxX - b.minX, FIT_MIN_EXTENT);
  const bh = Math.max(b.maxY - b.minY, FIT_MIN_EXTENT);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min((w - 2 * margin) / bw, (h - 2 * margin) / bh)));
  return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, scale, w, h };
}

/** 以畫面點 `s` 為中心縮放（該點對應的世界座標不動）。 */
export function zoomAt(v: View, s: Vec2, factor: number): View {
  const before = toWorld(v, s);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
  const next = { ...v, scale };
  const after = toWorld(next, s);
  return { ...next, cx: v.cx + before.x - after.x, cy: v.cy + before.y - after.y };
}

export function pan(v: View, dxPx: number, dyPx: number): View {
  return { ...v, cx: v.cx - dxPx / v.scale, cy: v.cy + dyPx / v.scale };
}

export const snap = (p: Vec2, grid: number): Vec2 => (grid > 0 ? { x: Math.round(p.x / grid) * grid + 0, y: Math.round(p.y / grid) * grid + 0 } : p);

// ---- 項目可見性、外框 ----

/** 目前單元／body style 要顯示的項目（共用的 unit 0／style 0 一併顯示）。 */
export function visibleItems(items: ItemInfo[], unit: number, bodyStyle: number): ItemInfo[] {
  return items.filter((i) => (i.ref.unit === 0 || i.ref.unit === unit) && (i.ref.bodyStyle === 0 || i.ref.bodyStyle === bodyStyle));
}

export const pinDir = (angle: number): Vec2 => ({ x: Math.cos((angle * Math.PI) / 180), y: Math.sin((angle * Math.PI) / 180) });

/** 腳的兩端：連線端（at）與本體端。 */
export function pinEnds(p: PinInfo): { a: Vec2; b: Vec2 } {
  const d = pinDir(p.angle);
  return { a: p.at, b: { x: p.at.x + d.x * p.length, y: p.at.y + d.y * p.length } };
}

function graphicPoints(g: GraphicSpec): Vec2[] {
  switch (g.kind) {
    case 'line':
      return [g.from, g.to];
    case 'polyline':
    case 'bezier':
      return g.points;
    case 'rectangle':
      return [g.start, g.end];
    case 'circle':
      return [{ x: g.center.x - g.radius, y: g.center.y - g.radius }, { x: g.center.x + g.radius, y: g.center.y + g.radius }];
    case 'arc':
      return arcToPolyline({ start: g.start, mid: g.mid, end: g.end });
    case 'text':
      return [g.at];
  }
}

export function itemBBox(i: ItemInfo): BBox {
  const b = bboxEmpty();
  if (i.kind === 'pin') {
    const e = pinEnds(i.pin);
    bboxAdd(b, e.a);
    bboxAdd(b, e.b);
  } else if (i.kind === 'graphic') for (const p of graphicPoints(i.graphic)) bboxAdd(b, p);
  else {
    bboxAdd(b, i.at);
    bboxAdd(b, { x: i.at.x + i.size.x, y: i.at.y + i.size.y });
  }
  return b;
}

export function sceneBBox(items: ItemInfo[]): BBox {
  const b = bboxEmpty();
  for (const i of items) {
    const ib = itemBBox(i);
    if (bboxIsEmpty(ib)) continue;
    bboxAdd(b, { x: ib.minX, y: ib.minY });
    bboxAdd(b, { x: ib.maxX, y: ib.maxY });
  }
  return b;
}

// ---- 繪圖指令（場景） ----

export interface PathOp {
  op: 'path';
  pts: Vec2[];
  closed: boolean;
  width: number;
  fill: 'none' | 'outline' | 'background';
  dash: number[];
  role: 'body' | 'pin';
  ref?: ItemRef;
}
export interface CircleOp {
  op: 'circle';
  c: Vec2;
  r: number;
  width: number;
  fill: 'none' | 'outline' | 'background';
  dash: number[];
  ref?: ItemRef;
}
export interface TextOp {
  op: 'text';
  text: string;
  at: Vec2;
  /** 0 水平、90 垂直（由下往上讀）。 */
  rot: 0 | 90;
  align: 'left' | 'center' | 'right';
  size: number;
  role: 'text' | 'pin-name' | 'pin-number';
  ref?: ItemRef;
}
export type DrawOp = PathOp | CircleOp | TextOp;

const DASHES: Record<string, number[]> = { dash: [3, 1.5], dot: [0.6, 1.2], dash_dot: [3, 1, 0.6, 1], dash_dot_dot: [3, 1, 0.6, 1, 0.6, 1] };

export function bezierPoints(p: readonly Vec2[], n = 24): Vec2[] {
  if (p.length !== 4) return [...p];
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    out.push({ x: k[0]! * p[0]!.x + k[1]! * p[1]!.x + k[2]! * p[2]!.x + k[3]! * p[3]!.x, y: k[0]! * p[0]!.y + k[1]! * p[1]!.y + k[2]! * p[2]!.y + k[3]! * p[3]!.y });
  }
  return out;
}

export function graphicOps(g: GraphicSpec, ref?: ItemRef): DrawOp[] {
  const width = g.stroke?.width && g.stroke.width > 0 ? g.stroke.width : 0.15;
  const dash = DASHES[g.stroke?.type ?? 'default'] ?? [];
  const fill = g.fill ?? 'none';
  switch (g.kind) {
    case 'line':
      return [{ op: 'path', pts: [g.from, g.to], closed: false, width, fill: 'none', dash, role: 'body', ref }];
    case 'polyline': {
      const closed = g.points.length > 2 && g.points[0]!.x === g.points[g.points.length - 1]!.x && g.points[0]!.y === g.points[g.points.length - 1]!.y;
      return [{ op: 'path', pts: g.points, closed, width, fill, dash, role: 'body', ref }];
    }
    case 'rectangle': {
      const { start: a, end: b } = g;
      return [{ op: 'path', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], closed: true, width, fill, dash, role: 'body', ref }];
    }
    case 'circle':
      return [{ op: 'circle', c: g.center, r: g.radius, width, fill, dash, ref }];
    case 'arc':
      return [{ op: 'path', pts: arcToPolyline({ start: g.start, mid: g.mid, end: g.end }, 0.02), closed: false, width, fill, dash, role: 'body', ref }];
    case 'bezier':
      return [{ op: 'path', pts: bezierPoints(g.points), closed: false, width, fill: 'none', dash, role: 'body', ref }];
    case 'text':
      return [{ op: 'text', text: g.text, at: g.at, rot: Math.round(g.angle ?? 0) % 180 === 90 ? 90 : 0, align: 'center', size: g.size ?? 1.27, role: 'text', ref }];
  }
}

/** 腳位的圖形（線、反相圓圈、時脈三角形）與名稱／編號文字。 */
export function pinOps(p: PinInfo, nameOffset: number, hideNames: boolean, hideNumbers: boolean, ref?: ItemRef): DrawOp[] {
  const { a, b } = pinEnds(p);
  const d = pinDir(p.angle);
  const n = { x: -d.y, y: d.x }; // 左手法線
  const ops: DrawOp[] = [];
  let lineEnd = b;
  const bubble = p.style === 'inverted' || p.style === 'inverted_clock';
  const r = 0.4;
  const path = (pts: Vec2[], closed = false): void => void ops.push({ op: 'path', pts, closed, width: 0.15, fill: 'none', dash: [], role: 'pin', ref });
  if (p.length > 0) {
    if (bubble) {
      const c = { x: b.x - d.x * r, y: b.y - d.y * r };
      ops.push({ op: 'circle', c, r, width: 0.15, fill: 'none', dash: [], ref });
      lineEnd = { x: b.x - d.x * 2 * r, y: b.y - d.y * 2 * r };
    }
    path([a, lineEnd]);
    if (p.style === 'clock' || p.style === 'inverted_clock' || p.style === 'clock_low' || p.style === 'edge_clock_high') {
      const tip = { x: b.x + d.x * 0.8, y: b.y + d.y * 0.8 };
      path([{ x: b.x + n.x * 0.6, y: b.y + n.y * 0.6 }, tip, { x: b.x - n.x * 0.6, y: b.y - n.y * 0.6 }]);
    }
    if (p.style === 'input_low' || p.style === 'clock_low') path([{ x: b.x - d.x * 1.0 + n.x * 0.0, y: b.y - d.y * 1.0 }, { x: b.x - d.x * 1.0 + n.x * 1.0, y: b.y - d.y * 1.0 + n.y * 1.0 }, b]);
    if (p.style === 'output_low') path([{ x: b.x - d.x * 1.0, y: b.y - d.y * 1.0 }, { x: b.x - d.x * 0, y: b.y + n.y * 1.0 }]);
  }
  const rot: 0 | 90 = Math.abs(d.y) > Math.abs(d.x) ? 90 : 0;
  const size = Math.min(p.nameSize, 1.27);
  if (!hideNames && p.name !== '' && p.name !== '~') {
    const inward = { x: b.x + d.x * nameOffset, y: b.y + d.y * nameOffset };
    const horiz = rot === 0;
    const align: TextOp['align'] = horiz ? (d.x > 0 ? 'left' : 'right') : d.y > 0 ? 'left' : 'right';
    ops.push({ op: 'text', text: p.name, at: inward, rot, align, size, role: 'pin-name', ref });
  }
  if (!hideNumbers && p.number !== '') {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const off = 0.6;
    ops.push({ op: 'text', text: p.number, at: rot === 0 ? { x: mid.x, y: mid.y + off } : { x: mid.x - off, y: mid.y }, rot, align: 'center', size: Math.min(p.numberSize, 1), role: 'pin-number', ref });
  }
  return ops;
}

export interface SceneOptions {
  nameOffset: number;
  hidePinNames: boolean;
  hidePinNumbers: boolean;
  showHiddenPins: boolean;
}

export function buildScene(items: ItemInfo[], o: SceneOptions): DrawOp[] {
  const ops: DrawOp[] = [];
  // 本體先畫（背景填色不能蓋住腳位與文字）
  for (const i of items) if (i.kind === 'graphic') ops.push(...graphicOps(i.graphic, i.ref));
  for (const i of items) {
    if (i.kind === 'pin') {
      if (i.pin.hidden && !o.showHiddenPins) continue;
      ops.push(...pinOps(i.pin, o.nameOffset, o.hidePinNames, o.hidePinNumbers, i.ref));
    } else if (i.kind === 'textbox') {
      const { at, size } = i;
      ops.push({ op: 'path', pts: [at, { x: at.x + size.x, y: at.y }, { x: at.x + size.x, y: at.y + size.y }, { x: at.x, y: at.y + size.y }], closed: true, width: 0.15, fill: 'none', dash: [1, 1], role: 'body', ref: i.ref });
      ops.push({ op: 'text', text: i.text, at: { x: at.x + 0.5, y: at.y + size.y - 1 }, rot: 0, align: 'left', size: 1, role: 'text', ref: i.ref });
    }
  }
  return ops;
}

// ---- 點選 ----

const distSeg = (p: Vec2, a: Vec2, b: Vec2): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

const distPoly = (p: Vec2, pts: Vec2[], closed: boolean): number => {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, distSeg(p, pts[i]!, pts[i + 1]!));
  if (closed && pts.length > 2) d = Math.min(d, distSeg(p, pts[pts.length - 1]!, pts[0]!));
  return d;
};

const inPoly = (p: Vec2, pts: Vec2[]): boolean => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/** 填色形狀內部的點選距離（mm）：比邊線的實際距離大一點，讓邊線與腳位優先。 */
const INTERIOR_HIT = 0.25;

/** 點到項目的距離（mm）。 */
export function itemDistance(i: ItemInfo, p: Vec2): number {
  if (i.kind === 'pin') {
    const { a, b } = pinEnds(i.pin);
    return Math.min(distSeg(p, a, b), Math.hypot(p.x - a.x, p.y - a.y) * 0.9);
  }
  if (i.kind === 'textbox') return distPoly(p, [i.at, { x: i.at.x + i.size.x, y: i.at.y }, { x: i.at.x + i.size.x, y: i.at.y + i.size.y }, { x: i.at.x, y: i.at.y + i.size.y }], true);
  const g = i.graphic;
  const filled = (g.fill ?? 'none') !== 'none';
  switch (g.kind) {
    case 'line':
      return distSeg(p, g.from, g.to);
    case 'polyline':
      return distPoly(p, g.points, false);
    case 'bezier':
      return distPoly(p, bezierPoints(g.points), false);
    case 'rectangle': {
      const poly = [g.start, { x: g.end.x, y: g.start.y }, g.end, { x: g.start.x, y: g.end.y }];
      const edge = distPoly(p, poly, true);
      return filled && inPoly(p, poly) ? Math.min(edge, INTERIOR_HIT) : edge;
    }
    case 'circle': {
      const edge = Math.abs(Math.hypot(p.x - g.center.x, p.y - g.center.y) - g.radius);
      return filled && Math.hypot(p.x - g.center.x, p.y - g.center.y) < g.radius ? Math.min(edge, INTERIOR_HIT) : edge;
    }
    case 'arc':
      return pointArcDistance(p, { start: g.start, mid: g.mid, end: g.end });
    case 'text':
      return Math.max(0, Math.hypot(p.x - g.at.x, p.y - g.at.y) - (g.size ?? 1.27) * Math.max(1, g.text.length) * 0.4);
  }
}

/** 最靠近 `p` 且在 `tol`（mm）內的項目；腳位優先於本體。 */
export function hitCandidates(items: ItemInfo[], p: Vec2, tol: number): { item: ItemInfo; score: number }[] {
  return items
    .map((item) => ({ item, score: itemDistance(item, p) - (item.kind === 'pin' ? 0.2 : 0) }))
    .filter((c) => c.score <= tol)
    .sort((a, b) => a.score - b.score);
}

/** 選取過濾器的類別（符號編輯器）。 */
export const filterKeyOf = (i: ItemInfo): 'pins' | 'text' | 'graphics' => (i.kind === 'pin' ? 'pins' : i.kind === 'textbox' || i.graphic.kind === 'text' ? 'text' : 'graphics');

export function hitTest(items: ItemInfo[], p: Vec2, tol: number): ItemInfo | undefined {
  let best: ItemInfo | undefined;
  let bestD = Infinity;
  for (const i of items) {
    const d = itemDistance(i, p) - (i.kind === 'pin' ? 0.2 : 0);
    if (d <= tol && d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

/**
 * 框選（`a` 是按下的點、`b` 是現在的點）。由左往右拉：外框完全在矩形內；由右往左拉（crossing）：外框與矩形有重疊。
 * crossing 用外框判斷，斜線的外框重疊但線沒碰到時也會選到。
 */
export function itemsInRect(items: ItemInfo[], a: Vec2, b: Vec2, crossing = b.x < a.x): ItemInfo[] {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return items.filter((i) => {
    const bb = itemBBox(i);
    if (bboxIsEmpty(bb)) return false;
    if (crossing) return bb.maxX >= minX && bb.minX <= maxX && bb.maxY >= minY && bb.minY <= maxY;
    return bb.minX >= minX && bb.maxX <= maxX && bb.minY >= minY && bb.maxY <= maxY;
  });
}

export const sameRef = (a: ItemRef, b: ItemRef): boolean => a.symbol === b.symbol && a.unit === b.unit && a.bodyStyle === b.bodyStyle && a.index === b.index;

// ---- 繪圖工具 ----

export type Tool = 'select' | 'pin' | 'line' | 'rectangle' | 'circle' | 'arc' | 'polyline' | 'polygon' | 'bezier' | 'text' | 'delete';

/**
 * 工具 → KiCad 10 符號編輯器的動作（工具列與選單用 KiCad 的動作名稱與圖示）。
 * KiCad 的「Draw Lines」就是多段線；`line`（兩點直線）不在 KiCad 的工具列，只保留給程式使用。
 */
export const TOOL_ACTIONS: readonly (readonly [Tool, string])[] = [
  ['select', 'common.InteractiveSelection.selectionTool'],
  ['pin', 'eeschema.SymbolDrawing.placeSymbolPin'],
  ['text', 'eeschema.SymbolDrawing.placeSymbolText'],
  ['rectangle', 'eeschema.InteractiveDrawing.drawRectangle'],
  ['circle', 'eeschema.InteractiveDrawing.drawCircle'],
  ['arc', 'eeschema.InteractiveDrawing.drawArc'],
  ['bezier', 'eeschema.InteractiveDrawing.drawBezier'],
  ['polyline', 'eeschema.SymbolDrawing.drawSymbolLines'],
  ['polygon', 'eeschema.SymbolDrawing.drawSymbolPolygon'],
  ['delete', 'common.Interactive.deleteTool'],
];

/** 連續點擊、雙擊（或 Enter）才結束的工具。 */
const isPath = (t: Tool): boolean => t === 'polyline' || t === 'polygon';

/** 需要幾個點才能完成（polyline 例外：不固定）。 */
const NEEDED: Partial<Record<Tool, number>> = { line: 2, rectangle: 2, circle: 2, arc: 3, bezier: 4, text: 1 };

export interface DrawStyle {
  width: number;
  /** 新文字的大小（mm）；沒給時 1.27。 */
  textSize?: number;
  fill: 'none' | 'outline' | 'background';
}

/** 圖形繪製的點擊狀態機：`click` 累積點並在湊齊時回傳圖形；`preview` 給游標位置的預覽。 */
export class Drafter {
  tool: Tool = 'select';
  points: Vec2[] = [];

  setTool(t: Tool): void {
    this.tool = t;
    this.points = [];
  }

  cancel(): void {
    this.points = [];
  }

  get active(): boolean {
    return this.points.length > 0;
  }

  /** 加入一個點；回傳完成的圖形（text 的文字內容由呼叫端填入）。 */
  click(p: Vec2, style: DrawStyle): GraphicSpec | undefined {
    const need = NEEDED[this.tool];
    if (need === undefined && !isPath(this.tool)) return undefined;
    if (isPath(this.tool)) {
      const last = this.points[this.points.length - 1];
      if (!last || last.x !== p.x || last.y !== p.y) this.points.push(p);
      return undefined;
    }
    this.points.push(p);
    if (this.points.length < need!) return undefined;
    const pts = this.points;
    this.points = [];
    return this.build(pts, style);
  }

  /** 結束多段線（至少 2 點）或多邊形（至少 3 點）。 */
  finish(style: DrawStyle): GraphicSpec | undefined {
    if (!isPath(this.tool) || this.points.length < (this.tool === 'polygon' ? 3 : 2)) {
      this.points = [];
      return undefined;
    }
    const pts = this.points;
    this.points = [];
    return this.build(pts, style);
  }

  preview(cursor: Vec2, style: DrawStyle): GraphicSpec | undefined {
    if (this.points.length === 0) return undefined;
    const pts = [...this.points, cursor];
    switch (this.tool) {
      case 'polyline':
        return pts.length >= 2 ? this.build(pts, style) : undefined;
      case 'polygon':
        return pts.length >= 3 ? this.build(pts, style) : pts.length === 2 ? { kind: 'polyline', points: pts, stroke: { width: style.width } } : undefined;
      case 'line':
      case 'rectangle':
      case 'circle':
        return this.build(pts.slice(0, 2), style);
      case 'arc':
        if (pts.length === 2) return { kind: 'line', from: pts[0]!, to: pts[1]!, stroke: { width: style.width } };
        return this.build(pts.slice(0, 3), style);
      case 'bezier':
        if (pts.length < 4) return { kind: 'polyline', points: pts, stroke: { width: style.width, type: 'dot' } };
        return this.build(pts.slice(0, 4), style);
      default:
        return undefined;
    }
  }

  private build(p: Vec2[], s: DrawStyle): GraphicSpec | undefined {
    const stroke = { width: s.width };
    switch (this.tool) {
      case 'line':
        return { kind: 'line', from: p[0]!, to: p[1]!, stroke };
      case 'rectangle':
        if (p[0]!.x === p[1]!.x || p[0]!.y === p[1]!.y) return undefined;
        return { kind: 'rectangle', start: p[0]!, end: p[1]!, stroke, fill: s.fill };
      case 'circle': {
        const r = Math.hypot(p[1]!.x - p[0]!.x, p[1]!.y - p[0]!.y);
        return r > 0 ? { kind: 'circle', center: p[0]!, radius: Math.round(r * 1e4) / 1e4, stroke, fill: s.fill } : undefined;
      }
      case 'arc': {
        const g = arcGeometry({ start: p[0]!, mid: p[1]!, end: p[2]! });
        return g.degenerate ? undefined : { kind: 'arc', start: p[0]!, mid: p[1]!, end: p[2]!, stroke, fill: s.fill };
      }
      case 'polyline':
        return { kind: 'polyline', points: p, stroke, fill: s.fill };
      case 'polygon':
        // KiCad 的 Draw Polygons：封閉的多段線（終點回到起點），沒有指定填色時填背景色
        return { kind: 'polyline', points: [...p, p[0]!], stroke, fill: s.fill === 'none' ? 'background' : s.fill };
      case 'bezier':
        return { kind: 'bezier', points: [p[0]!, p[1]!, p[2]!, p[3]!], stroke };
      case 'text':
        return { kind: 'text', text: '', at: p[0]!, size: s.textSize ?? 1.27 };
      default:
        return undefined;
    }
  }
}

/** 放置腳位時預設的下一個編號：現有數字編號的最大值＋1（沒有就 1）。 */
export function nextPinNumber(items: ItemInfo[]): string {
  let max = 0;
  for (const i of items) if (i.kind === 'pin' && /^\d+$/.test(i.pin.number)) max = Math.max(max, Number(i.pin.number));
  return String(max + 1);
}

/** 依游標靠近本體哪一側，決定新腳位朝向（腳朝本體延伸）。 */
export function sideFor(p: Vec2, body: BBox): Side {
  if (bboxIsEmpty(body)) return 'left';
  const dl = Math.abs(p.x - body.minX);
  const dr = Math.abs(p.x - body.maxX);
  const dt = Math.abs(p.y - body.maxY);
  const db = Math.abs(p.y - body.minY);
  const m = Math.min(dl, dr, dt, db);
  return m === dl ? 'left' : m === dr ? 'right' : m === dt ? 'top' : 'bottom';
}

// ---- 腳位表 ----

export interface PinRowModel {
  ref: ItemRef;
  unit: number;
  bodyStyle: number;
  number: string;
  name: string;
  type: PinElectricalType;
  style: PinGraphicStyle;
  side: string;
  length: number;
  hidden: boolean;
  /** 替代功能，以 `|` 分隔。 */
  alt: string;
  x: number;
  y: number;
}

export type PinColumn = 'number' | 'name' | 'type' | 'style' | 'side' | 'length' | 'unit' | 'hidden' | 'alt';
export const PIN_COLUMNS: { key: PinColumn; label: string }[] = [
  { key: 'number', label: '編號' },
  { key: 'name', label: '名稱' },
  { key: 'type', label: '電氣類型' },
  { key: 'style', label: '圖形樣式' },
  { key: 'side', label: '朝向／邊' },
  { key: 'length', label: '長度' },
  { key: 'unit', label: '單元' },
  { key: 'hidden', label: '隱藏' },
  { key: 'alt', label: '替代名稱' },
];

export function pinRows(items: ItemInfo[]): PinRowModel[] {
  const rows: PinRowModel[] = [];
  for (const i of items) {
    if (i.kind !== 'pin') continue;
    const p = i.pin;
    rows.push({ ref: i.ref, unit: i.ref.unit, bodyStyle: i.ref.bodyStyle, number: p.number, name: p.name, type: p.type, style: p.style, side: p.side ?? String(p.angle), length: p.length, hidden: p.hidden, alt: p.alternates.map((a) => a.name).join('|'), x: p.at.x, y: p.at.y });
  }
  return rows;
}

const natural = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

export function sortRows(rows: PinRowModel[], key: PinColumn | null, dir: 1 | -1): PinRowModel[] {
  if (key === null) return rows;
  const val = (r: PinRowModel): string | number => (key === 'hidden' ? Number(r.hidden) : r[key]);
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    return dir * (typeof x === 'number' && typeof y === 'number' ? x - y : natural(String(x), String(y)));
  });
}

export function filterRows(rows: PinRowModel[], q: string): PinRowModel[] {
  const t = q.trim().toLowerCase();
  if (t === '') return rows;
  return rows.filter((r) => [r.number, r.name, r.type, r.style, r.side, r.alt, String(r.unit)].some((s) => s.toLowerCase().includes(t)));
}

/** 腳位表一格的文字 → 修改內容；格式不對回傳 `error`（表格不改資料）。`alternates` 以現有替代名稱的類型為準。 */
export function cellPatch(row: PinRowModel, col: PinColumn, text: string, current?: PinInfo): { patch: PinPatch & { unit?: number } } | { error: string } {
  const t = text.trim();
  switch (col) {
    case 'number':
      return t === '' ? { error: '編號不可為空' } : { patch: { number: t } };
    case 'name':
      return { patch: { name: text } };
    case 'type':
      return (PIN_TYPES as readonly string[]).includes(t) ? { patch: { type: t as PinElectricalType } } : { error: `電氣類型必須是：${PIN_TYPES.join(', ')}` };
    case 'style':
      return (PIN_STYLES as readonly string[]).includes(t) ? { patch: { style: t as PinGraphicStyle } } : { error: `圖形樣式必須是：${PIN_STYLES.join(', ')}` };
    case 'side': {
      const s = t.toLowerCase();
      if (s in SIDE_ANGLE) return { patch: { angle: SIDE_ANGLE[s as Side] } };
      const n = Number(t);
      return Number.isFinite(n) && t !== '' ? { patch: { angle: ((n % 360) + 360) % 360 } } : { error: '朝向必須是 left／right／top／bottom 或角度' };
    }
    case 'length': {
      const n = Number(t);
      return Number.isFinite(n) && n >= 0 && t !== '' ? { patch: { length: n } } : { error: '長度必須是大於等於 0 的數字' };
    }
    case 'unit': {
      const n = Number(t);
      return Number.isInteger(n) && n >= 0 && t !== '' ? { patch: { unit: n } } : { error: '單元必須是整數（0 = 共用）' };
    }
    case 'hidden':
      return { patch: { hidden: ['1', 'true', 'yes', 'y', '是', 'x'].includes(t.toLowerCase()) } };
    case 'alt': {
      const type = current?.type ?? row.type;
      const alternates: PinAlternate[] = t === '' ? [] : t.split('|').map((s) => s.trim()).filter((s) => s !== '').map((name) => ({ name, type: current?.alternates.find((a) => a.name === name)?.type ?? type, style: current?.alternates.find((a) => a.name === name)?.style }));
      return { patch: { alternates } };
    }
  }
}

/** 腳位朝向角度 → 顯示用的邊名稱（不是 0／90／180／270 時顯示角度）。 */
export const sideLabel = (angle: number): string => (Object.keys(SIDE_ANGLE) as Side[]).find((s) => SIDE_ANGLE[s] === ((Math.round(angle) % 360) + 360) % 360) ?? `${angle}°`;
