// 封裝編輯器的可選取物件（D14-3）：把 `FootprintShape` 展開成「物件清單」，提供外框、命中測試與框選。
// 座標為封裝本地座標（mm，Y 向下）；`tol` 是點選的容許距離（mm，呼叫端依畫面像素換算）。
import {
  arcBBox,
  arcToPolyline,
  bboxEmpty,
  bboxIntersects,
  bboxUnion,
  circlePolygon,
  padBBox,
  padGeometry,
  padOutline,
  pointInPolygon,
  pointPolygonDistance,
  pointSegmentDistance,
  segmentsIntersect,
  type BBox,
  type BoardGraphic,
  type FootprintShape,
  type Pad,
  type SList,
  type Vec2,
} from '@webos/eda-core';
import { bezierPolyline } from './scene';
import { textCorners } from './text';

export type ItemKind = 'pad' | 'line' | 'rect' | 'circle' | 'arc' | 'poly' | 'bezier' | 'text' | 'textbox' | 'field';

/** Selection Filter 的類別（`FP_FILTER_LAYOUT` 的勾選框）。 */
export type FilterCategory = 'pads' | 'graphics' | 'text' | 'other';

export interface FpItem {
  kind: ItemKind;
  node: SList;
  layer: string;
  locked: boolean;
  pad?: Pad;
  gfx?: BoardGraphic;
}

export const categoryOf = (it: FpItem): FilterCategory => (it.kind === 'pad' ? 'pads' : it.kind === 'text' || it.kind === 'textbox' || it.kind === 'field' ? 'text' : it.kind === 'line' || it.kind === 'rect' || it.kind === 'circle' || it.kind === 'arc' || it.kind === 'poly' || it.kind === 'bezier' ? 'graphics' : 'other');

const isLocked = (n: SList): boolean => n.flag('locked') || n.child('locked')?.argText(0) === 'yes';

/** 欄位文字的層：KiCad 10 的 `property` 都有 `layer`；舊檔沒有時 Reference 在絲印、其他在 Fab。 */
function fieldLayer(n: SList): string {
  return n.text('layer') ?? (n.argText(0) === 'Reference' ? 'F.SilkS' : 'F.Fab');
}

/** 物件清單：焊盤、圖形、文字、欄位、文字方塊，依檔案順序。 */
export function listItems(fp: FootprintShape): FpItem[] {
  const out: FpItem[] = [];
  for (const c of fp.node.items) {
    if (!(typeof c === 'object' && c !== null && 'head' in c)) continue;
    const n = c as SList;
    if (n.head === 'pad') {
      const pad = fp.pads.find((p) => p.node === n);
      if (pad) out.push({ kind: 'pad', node: n, layer: pad.layers[0] ?? '', locked: isLocked(n), pad });
    } else if (n.head === 'property') {
      if (n.flag('hide') || n.child('effects')?.flag('hide') || n.child('hide')?.argText(0) === 'yes') continue;
      out.push({ kind: 'field', node: n, layer: fieldLayer(n), locked: false });
    } else if (n.head === 'fp_text_box') {
      out.push({ kind: 'textbox', node: n, layer: n.text('layer') ?? '', locked: isLocked(n) });
    } else {
      const g = fp.graphics.find((x) => x.node === n);
      if (g) out.push({ kind: g.kind, node: n, layer: g.layer, locked: isLocked(n), gfx: g });
    }
  }
  return out;
}

interface Stroke {
  pts: Vec2[];
  closed: boolean;
  width: number;
}
interface Shape {
  strokes: Stroke[];
  fills: Vec2[][];
}

/** 物件的幾何（描邊折線與填滿多邊形）。 */
export function itemShape(it: FpItem): Shape {
  switch (it.kind) {
    case 'pad': {
      const geom = padGeometry(it.pad!);
      return { strokes: [], fills: padOutline(geom) };
    }
    case 'line': {
      const g = it.gfx as Extract<BoardGraphic, { kind: 'line' }>;
      return { strokes: [{ pts: [g.start, g.end], closed: false, width: g.stroke.width }], fills: [] };
    }
    case 'rect': {
      const g = it.gfx as Extract<BoardGraphic, { kind: 'rect' }>;
      const pts = [g.start, { x: g.end.x, y: g.start.y }, g.end, { x: g.start.x, y: g.end.y }];
      return { strokes: [{ pts, closed: true, width: g.stroke.width }], fills: isFilled(g) ? [pts] : [] };
    }
    case 'circle': {
      const g = it.gfx as Extract<BoardGraphic, { kind: 'circle' }>;
      const r = Math.hypot(g.end.x - g.center.x, g.end.y - g.center.y);
      const pts = circlePolygon(g.center, r, 64);
      return { strokes: [{ pts, closed: true, width: g.stroke.width }], fills: isFilled(g) ? [pts] : [] };
    }
    case 'arc': {
      const g = it.gfx as Extract<BoardGraphic, { kind: 'arc' }>;
      return { strokes: [{ pts: arcToPolyline({ start: g.start, mid: g.mid, end: g.end }, 0.01), closed: false, width: g.stroke.width }], fills: [] };
    }
    case 'poly': {
      const g = it.gfx as Extract<BoardGraphic, { kind: 'poly' }>;
      return { strokes: [{ pts: g.pts, closed: true, width: g.stroke.width }], fills: isFilled(g) ? [g.pts] : [] };
    }
    case 'bezier': {
      const g = it.gfx as Extract<BoardGraphic, { kind: 'bezier' }>;
      return { strokes: [{ pts: bezierPolyline(g.pts), closed: false, width: g.stroke.width }], fills: [] };
    }
    case 'text': {
      const g = it.gfx as Extract<BoardGraphic, { kind: 'text' }>;
      return { strokes: [], fills: [textCorners(g.text, g.at.x, g.at.y, g.style.w, g.style.h, g.angle, g.style.justify, g.mirrored)] };
    }
    case 'field': {
      const eff = it.node.child('effects');
      const size = eff?.child('font')?.child('size');
      // (size 高 寬)
      const h = size?.argNum(0) ?? 1;
      const w = size?.argNum(1) ?? h;
      const at = it.node.child('at');
      const just = (eff?.child('justify')?.atoms() ?? []).map((a) => String(a));
      return { strokes: [], fills: [textCorners(it.node.argText(1) ?? '', at?.argNum(0) ?? 0, at?.argNum(1) ?? 0, w, h, at?.argNum(2) ?? 0, just, just.includes('mirror'))] };
    }
    case 'textbox': {
      const s = it.node.child('start');
      const e = it.node.child('end');
      if (!s || !e) return { strokes: [], fills: [] };
      const [x0, y0, x1, y1] = [s.argNum(0), s.argNum(1), e.argNum(0), e.argNum(1)];
      return { strokes: [], fills: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]] };
    }
  }
}

const isFilled = (g: BoardGraphic): boolean => g.fill === 'outline' || g.fill === 'color' || g.fill === 'background';

/** 物件外框（含線寬）。 */
export function itemBBox(it: FpItem): BBox {
  if (it.kind === 'pad') return padBBox(padGeometry(it.pad!));
  if (it.kind === 'arc') {
    const g = it.gfx as Extract<BoardGraphic, { kind: 'arc' }>;
    const b = arcBBox({ start: g.start, mid: g.mid, end: g.end });
    const hw = g.stroke.width / 2;
    return { minX: b.minX - hw, minY: b.minY - hw, maxX: b.maxX + hw, maxY: b.maxY + hw };
  }
  const sh = itemShape(it);
  let b = bboxEmpty();
  const grow = (p: Vec2, d: number): void => {
    b = bboxUnion(b, { minX: p.x - d, minY: p.y - d, maxX: p.x + d, maxY: p.y + d });
  };
  for (const s of sh.strokes) for (const p of s.pts) grow(p, s.width / 2);
  for (const f of sh.fills) for (const p of f) grow(p, 0);
  return b;
}

/** 點是否點到物件（描邊離線的距離不超過線寬一半＋`tol`；填滿的看是否在內）。 */
export function hitTest(it: FpItem, p: Vec2, tol: number): boolean {
  const sh = itemShape(it);
  for (const f of sh.fills) if (pointInPolygon(p, f) || pointPolygonDistance(p, f) <= tol) return true;
  for (const s of sh.strokes) {
    const n = s.pts.length;
    const lim = s.width / 2 + tol;
    for (let i = 0; i < (s.closed ? n : n - 1); i++) if (pointSegmentDistance(p, s.pts[i]!, s.pts[(i + 1) % n]!) <= lim) return true;
    if (n === 1 && Math.hypot(p.x - s.pts[0]!.x, p.y - s.pts[0]!.y) <= lim) return true;
  }
  return false;
}

const boxPoly = (b: BBox): Vec2[] => [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }];

/** 框選：`inside`（由左向右拉）要整個物件在框內；`touch`（由右向左拉）只要碰到。 */
export function inBox(it: FpItem, box: BBox, mode: 'inside' | 'touch'): boolean {
  const bb = itemBBox(it);
  if (mode === 'inside') return bb.minX >= box.minX && bb.maxX <= box.maxX && bb.minY >= box.minY && bb.maxY <= box.maxY;
  if (!bboxIntersects(bb, box)) return false;
  const bp = boxPoly(box);
  const sh = itemShape(it);
  const touchPoly = (pts: readonly Vec2[], closed: boolean, width: number): boolean => {
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i]!;
      const c = pts[(i + 1) % n]!;
      if (pointInPolygon(a, bp) || pointInPolygon(c, bp)) return true;
      for (let k = 0; k < 4; k++) if (segmentsIntersect(a, c, bp[k]!, bp[(k + 1) % 4]!)) return true;
      if (width > 0) {
        const hw = width / 2;
        for (const q of bp) if (pointSegmentDistance(q, a, c) <= hw) return true;
      }
    }
    return false;
  };
  for (const s of sh.strokes) if (touchPoly(s.pts, s.closed, s.width)) return true;
  for (const f of sh.fills) {
    if (touchPoly(f, true, 0)) return true;
    if (pointInPolygon(bp[0]!, f)) return true;
  }
  return false;
}

/** 選取篩選：哪些類別可被選到。 */
export type Accept = (it: FpItem) => boolean;

/**
 * 點選：回傳點到的物件，面積小的排前面（小物件壓在大物件上時優先選小的），同面積時檔案裡較後面的（畫在上面）優先。
 * KiCad 在有多個候選時會彈出「Clarify Selection」選單，這裡沒有做，只取第一個。
 */
export function pickAt(items: readonly FpItem[], p: Vec2, tol: number, accept: Accept): FpItem[] {
  const hits: { it: FpItem; area: number; idx: number }[] = [];
  items.forEach((it, idx) => {
    if (!accept(it) || !hitTest(it, p, tol)) return;
    const b = itemBBox(it);
    hits.push({ it, area: (b.maxX - b.minX) * (b.maxY - b.minY), idx });
  });
  hits.sort((a, b) => a.area - b.area || b.idx - a.idx);
  return hits.map((h) => h.it);
}
