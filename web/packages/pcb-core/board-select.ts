// 電路板的選取（15-C，D15-6）：從畫面圖元（`buildBoardScene` 的每個圖元帶來源節點）建立可選取物件，
// 點選、框選的規則照 KiCad 10.0.8 的錄影（rec-pcb6、rec-pcb7）：
// - 點封裝的圖形（絲印線、Fab 框…）或封裝範圍內的空白處 → 選到整個封裝；點焊盤 → 焊盤；點欄位文字 → 那個欄位。
// - 多個候選時：過孔 > 焊盤 > 文字 > 走線 > 板面圖形 > 封裝 > 覆銅區，同類取面積小的。
// - 框選：左→右只選完全在框內的，右→左選碰到的；封裝整個在框內（或碰到）才選封裝，不選它的子物件。
// 座標是 mm（畫面座標）；容許距離 `tol` 由呼叫端依畫面像素換算。
import {
  bboxIntersects,
  padOutline,
  pointInPolygon,
  pointPolygonDistance,
  pointSegmentDistance,
  segmentsIntersect,
  type BBox,
  type SList,
  type Vec2,
} from '@webos/eda-core';
import { arcPoints, textCorners, type Prim } from '@webos/fp-editor';
import { childPosition, itemPosition, polyPoints, type EditCtx } from './board-edit';
import { nm, type Pt } from './kicad-num';

export type SelKind =
  | 'footprint'
  | 'pad'
  | 'field'
  | 'fptext'
  | 'track'
  | 'arc'
  | 'via'
  | 'zone'
  | 'shape'
  | 'text'
  | 'textbox'
  | 'dimension'
  /** 群組（15-H2）：不在 PickIndex.items 裡，點到成員時由 App 換成群組（見 groups.ts 的 selectableGroupOf）。 */
  | 'group'
  /** tuning pattern（16-K）：同群組，點到成員時由 App 換成圖樣（generated 節點）。 */
  | 'tuning'
  | 'other';

/** Selection Filter 的類別（`FP_FILTER_LAYOUT` 的鍵）。 */
export type SelCategory = 'footprints' | 'text' | 'tracks' | 'vias' | 'pads' | 'graphics' | 'zones' | 'ruleAreas' | 'dimensions' | 'other';

interface Stroke {
  pts: Vec2[];
  closed: boolean;
  width: number;
}

/** 可選取的物件：節點、種類、所屬封裝，與畫面上的幾何（描邊與填滿）。 */
export interface Pickable {
  node: SList;
  kind: SelKind;
  /** 封裝內的物件（焊盤、欄位、文字）所屬的封裝節點。 */
  fp?: SList;
  strokes: Stroke[];
  fills: Vec2[][];
  /** 封裝：焊盤與圖形的凸包（點在封裝範圍內的空白處也算點到封裝，但排在文字之後）。 */
  hull?: Vec2[];
  box: BBox;
  locked: boolean;
}

export interface PickIndex {
  items: Pickable[];
  byNode: Map<SList, Pickable>;
  /** 封裝子物件 → 封裝。 */
  parent: Map<SList, SList>;
}

const SHAPE_HEADS = new Set(['gr_line', 'gr_rect', 'gr_circle', 'gr_arc', 'gr_poly', 'gr_curve', 'gr_bbox']);

function kindOf(n: SList, inFp: boolean): SelKind {
  switch (n.head) {
    case 'footprint':
      return 'footprint';
    case 'pad':
      return 'pad';
    case 'property':
      return 'field';
    case 'fp_text':
      return 'fptext';
    case 'fp_text_box':
      return 'fptext';
    case 'segment':
      return 'track';
    case 'arc':
      return 'arc';
    case 'via':
      return 'via';
    case 'zone':
      return 'zone';
    case 'gr_text':
      return 'text';
    case 'gr_text_box':
      return 'textbox';
    case 'dimension':
      return 'dimension';
    default:
      if (SHAPE_HEADS.has(n.head)) return 'shape';
      return inFp ? 'footprint' : 'other';
  }
}

export function categoryOf(p: Pickable): SelCategory {
  switch (p.kind) {
    case 'footprint':
      return 'footprints';
    case 'pad':
      return 'pads';
    case 'field':
    case 'fptext':
    case 'text':
    case 'textbox':
      return 'text';
    case 'track':
    case 'arc':
      return 'tracks';
    case 'via':
      return 'vias';
    case 'zone':
      return p.node.child('keepout') ? 'ruleAreas' : 'zones';
    case 'shape':
      return 'graphics';
    case 'dimension':
      return 'dimensions';
    default:
      return 'other';
  }
}

const isLocked = (n: SList): boolean => n.flag('locked') || n.child('locked')?.argText(0) === 'yes';

const emptyBox = (): BBox => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
function grow(b: BBox, p: Vec2, r = 0): void {
  b.minX = Math.min(b.minX, p.x - r);
  b.minY = Math.min(b.minY, p.y - r);
  b.maxX = Math.max(b.maxX, p.x + r);
  b.maxY = Math.max(b.maxY, p.y + r);
}

function circlePts(c: Vec2, r: number, n = 32): Vec2[] {
  return Array.from({ length: n }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / n), y: c.y + r * Math.sin((2 * Math.PI * i) / n) }));
}

/** 圖元的幾何（只取會被點到的部分：焊盤的間距圈、過孔的間距圈不算）。 */
function primGeom(p: Prim): { strokes: Stroke[]; fills: Vec2[][] } | null {
  switch (p.kind) {
    case 'pad':
      return { strokes: [], fills: padOutline(p.geom, 16) };
    case 'hole':
      return { strokes: [], fills: [circlePts(p.at, Math.max(p.w, p.h) / 2, 16)] };
    case 'poly':
      if (p.node?.head === 'pad') return null;
      return p.fill && p.closed ? { strokes: p.width > 0 ? [{ pts: p.pts, closed: true, width: p.width }] : [], fills: [p.pts] } : { strokes: [{ pts: p.pts, closed: p.closed, width: p.width }], fills: [] };
    case 'circle':
      if (!p.fill && p.node?.head === 'via') return null;
      return p.fill ? { strokes: [], fills: [circlePts(p.c, p.r + p.width / 2)] } : { strokes: [{ pts: circlePts(p.c, p.r), closed: true, width: p.width }], fills: [] };
    case 'arc':
      return { strokes: [{ pts: arcPoints(p.arc.start, p.arc.mid, p.arc.end, 0.01), closed: false, width: p.width }], fills: [] };
    case 'text':
      return { strokes: [], fills: [textCorners(p.text, p.at.x, p.at.y, p.w, p.h, p.angle, p.justify, p.mirror)] };
  }
}

/** 凸包（Andrew monotone chain）。 */
function convexHull(pts: Vec2[]): Vec2[] {
  const s = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (s.length < 3) return s;
  const cross = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Vec2[] = [];
  for (const p of s) {
    while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, p) <= 0) lo.pop();
    lo.push(p);
  }
  const up: Vec2[] = [];
  for (let i = s.length - 1; i >= 0; i--) {
    const p = s[i]!;
    while (up.length >= 2 && cross(up[up.length - 2]!, up[up.length - 1]!, p) <= 0) up.pop();
    up.push(p);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/**
 * 由場景圖元建立可選取物件。封裝的圖形（線、框、圓…）併到封裝本身；封裝的範圍另外是它的焊盤與圖形的凸包
 * （點在封裝範圍內的空白處也選到封裝）。
 */
export function buildPickIndex(prims: readonly Prim[], root: SList): PickIndex {
  const parent = new Map<SList, SList>();
  for (const fp of root.children('footprint')) for (const c of fp.lists()) parent.set(c, fp);
  const byNode = new Map<SList, Pickable>();
  const hullPts = new Map<SList, Vec2[]>();
  const get = (node: SList, kind: SelKind, fp: SList | undefined): Pickable => {
    let it = byNode.get(node);
    if (!it) {
      it = { node, kind, fp, strokes: [], fills: [], box: emptyBox(), locked: isLocked(fp && kind === 'footprint' ? fp : node) || (!!fp && isLocked(fp)) };
      byNode.set(node, it);
    }
    return it;
  };
  for (const p of prims) {
    const n = p.node;
    if (!n || p.layer === 'anchor' || p.layer === 'ratsnest' || p.layer === 'padnum') continue;
    // 表格的框線點不到：點表格選到的是格子（格子的透明底色涵蓋框線，rec-pcb11 table-edge）。表格本身仍有一個
    // 沒有幾何的項目（只有外框），旋轉、翻面時把選到的格子換成整張表格用（table-rot 之後 Properties 顯示 Table）。
    if (n.head === 'table') {
      const it = get(n, 'other', undefined);
      if (p.kind === 'poly') for (const q of p.pts) grow(it.box, q, p.width / 2);
      continue;
    }
    const g = primGeom(p);
    if (!g) continue;
    const fp = parent.get(n);
    const own = kindOf(n, !!fp);
    const target = fp && own === 'footprint' ? fp : n;
    const it = get(target, own, fp && own !== 'footprint' ? fp : undefined);
    // 封裝的 courtyard 線只算進凸包，不算直接點到封裝（rec-pcb36：點在 RV4 courtyard 外 0.125 mm、CH1 規則區的邊上，
    // KiCad 選了規則區）
    const crtyd = own === 'footprint' && /CrtYd|Courtyard/.test(p.layer);
    if (!crtyd) {
      it.strokes.push(...g.strokes);
      it.fills.push(...g.fills);
    }
    for (const s of g.strokes) for (const q of s.pts) grow(it.box, q, s.width / 2);
    for (const f of g.fills) for (const q of f) grow(it.box, q);
    if (fp && (own === 'footprint' || own === 'pad')) {
      const arr = hullPts.get(fp) ?? [];
      for (const s of g.strokes) arr.push(...s.pts);
      for (const f of g.fills) arr.push(...f);
      hullPts.set(fp, arr);
    }
  }
  for (const [fp, pts] of hullPts) {
    const it = get(fp, 'footprint', undefined);
    const hull = convexHull(pts);
    if (hull.length >= 3) it.hull = hull;
    for (const q of hull) grow(it.box, q);
  }
  return { items: [...byNode.values()], byNode, parent };
}

function hitGeom(it: Pickable, p: Vec2, tol: number): boolean {
  for (const f of it.fills) if (pointInPolygon(p, f) || pointPolygonDistance(p, f) <= tol) return true;
  for (const s of it.strokes) {
    const n = s.pts.length;
    const lim = s.width / 2 + tol;
    for (let i = 0; i < (s.closed ? n : n - 1); i++) if (pointSegmentDistance(p, s.pts[i]!, s.pts[(i + 1) % n]!) <= lim) return true;
    if (n === 1 && Math.hypot(p.x - s.pts[0]!.x, p.y - s.pts[0]!.y) <= lim) return true;
  }
  return false;
}

/**
 * 點選的優先順序（數字小的優先）。封裝分兩種：直接點到它的圖形線（絲印、Fab…）排在焊盤之後、文字之前
 * （rec-pcb6 sel-b1：點在 B1 的絲印線上、也在 B1 文字框裡，KiCad 選了封裝）；只落在凸包內的空白處排在走線之後。
 */
const RANK: Record<SelKind, number> = { via: 0, pad: 1, field: 2, fptext: 2, text: 2, textbox: 2, track: 3, arc: 3, dimension: 4, shape: 4, other: 4, group: 4, tuning: 4, footprint: 5, zone: 6 };
const FP_DIRECT = 1.5;
const HULL_NEAR = 6.5;

const area = (b: BBox): number => (b.maxX - b.minX) * (b.maxY - b.minY);

/** 點選：回傳點到的物件，優先順序高的在前（KiCad 有多個同級候選時彈出 Clarify Selection）。 */
export function pickAt(idx: PickIndex, p: Vec2, tol: number, accept: (it: Pickable) => boolean): Pickable[] {
  const hits: { it: Pickable; rank: number }[] = [];
  for (const it of idx.items) {
    if (!accept(it)) continue;
    if (hitGeom(it, p, tol)) hits.push({ it, rank: it.kind === 'footprint' ? FP_DIRECT : RANK[it.kind] });
    else if (it.hull && pointInPolygon(p, it.hull)) hits.push({ it, rank: RANK.footprint });
    // 凸包外、只靠容差碰到的封裝排在覆銅與規則區的邊之後（rec-pcb36 repgrp：點在 CH1 規則區的邊上、離 RV4 的凸包
    // 0.1 mm，KiCad 選了規則區；推定）
    else if (it.hull && pointPolygonDistance(p, it.hull) <= tol) hits.push({ it, rank: HULL_NEAR });
  }
  // 走線蓋在焊盤上時選走線（rec-pcb65 upad-sel：點在 U1.3 中心、N3 走線的起點，KiCad 選了走線；rec-pcb64 雙擊結束佈線的
  // 第二下也選了剛佈的走線）：排在焊盤前、過孔後
  if (hits.some((h) => h.it.kind === 'pad')) for (const h of hits) if (h.it.kind === 'track' || h.it.kind === 'arc') h.rank = RANK.pad - 0.1;
  return hits.sort((a, b) => a.rank - b.rank || area(a.it.box) - area(b.it.box)).map((h) => h.it);
}

const boxPoly = (b: BBox): Vec2[] => [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }];

function touches(it: Pickable, box: BBox): boolean {
  if (!bboxIntersects(it.box, box)) return false;
  const bp = boxPoly(box);
  const edges = (pts: readonly Vec2[], closed: boolean, width: number): boolean => {
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i]!;
      const c = pts[(i + 1) % n]!;
      if (pointInPolygon(a, bp) || pointInPolygon(c, bp)) return true;
      for (let k = 0; k < 4; k++) if (segmentsIntersect(a, c, bp[k]!, bp[(k + 1) % 4]!)) return true;
      if (width > 0) for (const q of bp) if (pointSegmentDistance(q, a, c) <= width / 2) return true;
    }
    return n === 1 && pointInPolygon(pts[0]!, bp);
  };
  for (const s of it.strokes) if (edges(s.pts, s.closed, s.width)) return true;
  for (const f of [...it.fills, ...(it.hull ? [it.hull] : [])]) if (edges(f, true, 0) || pointInPolygon(bp[0]!, f)) return true;
  return false;
}

/**
 * 框選。`crossing`（右→左）選碰到的，否則選完全在框內的。封裝子物件（焊盤、欄位）不單獨框選，
 * 由封裝代表；覆銅區只在左→右整個框住時選。
 */
export function pickBox(idx: PickIndex, box: BBox, crossing: boolean, accept: (it: Pickable) => boolean): Pickable[] {
  return idx.items.filter((it) => {
    if (it.fp || it.node.head === 'table' || !accept(it)) return false;
    if (!crossing) return it.box.minX >= box.minX && it.box.maxX <= box.maxX && it.box.minY >= box.minY && it.box.maxY <= box.maxY;
    return touches(it, box);
  });
}

/** 多個物件的外框（含線寬）。 */
export function selectionBox(items: readonly Pickable[]): BBox | undefined {
  const b = emptyBox();
  for (const it of items) {
    grow(b, { x: it.box.minX, y: it.box.minY });
    grow(b, { x: it.box.maxX, y: it.box.maxY });
  }
  return Number.isFinite(b.minX) ? b : undefined;
}

/** 走線、弧形走線、過孔的精確外框（mm，含線寬）；其他物件用畫面圖元的外框。 */
function exactBox(it: Pickable): BBox {
  const n = it.node;
  const num = (h: string, i: number): number => n.child(h)?.argNum(i) ?? NaN;
  if (n.head === 'via') {
    const r = (n.child('size')?.argNum(0) ?? 0) / 2;
    const [x, y] = [num('at', 0), num('at', 1)];
    return { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r };
  }
  const w = (n.child('width')?.argNum(0) ?? 0) / 2;
  if (n.head === 'segment') {
    const b = emptyBox();
    grow(b, { x: num('start', 0), y: num('start', 1) }, w);
    grow(b, { x: num('end', 0), y: num('end', 1) }, w);
    return b;
  }
  if (n.head === 'arc') {
    const s = { x: num('start', 0), y: num('start', 1) };
    const m = { x: num('mid', 0), y: num('mid', 1) };
    const e = { x: num('end', 0), y: num('end', 1) };
    const b = emptyBox();
    for (const q of arcPoints(s, m, e)) grow(b, q, w);
    // 圓上的四個極點若在弧上也算（arcPoints 的折線可能沒經過）
    const c = itemPosition(n);
    if (c) {
      const C = { x: c.x / 1e6, y: c.y / 1e6 };
      const r = Math.hypot(s.x - C.x, s.y - C.y);
      const ang = (q: Vec2): number => Math.atan2(q.y - C.y, q.x - C.x);
      const TAU = 2 * Math.PI;
      const mod = (v: number): number => ((v % TAU) + TAU) % TAU;
      const a0 = ang(s);
      let sw = mod(ang(e) - a0);
      if (mod(ang(m) - a0) > sw) sw -= TAU;
      for (let k = 0; k < 4; k++) {
        const t = (k * Math.PI) / 2;
        const d = sw >= 0 ? mod(t - a0) : -mod(a0 - t);
        if (Math.abs(d) <= Math.abs(sw)) grow(b, { x: C.x + r * Math.cos(t), y: C.y + r * Math.sin(t) }, w);
      }
    }
    return b;
  }
  return it.box;
}

/** 選取物件的外框（KiCad 的選取外框：含線寬）。 */
export function selectionBounds(items: readonly Pickable[]): BBox | undefined {
  const b = emptyBox();
  for (const it of items) {
    const x = exactBox(it);
    grow(b, { x: x.minX, y: x.minY });
    grow(b, { x: x.maxX, y: x.maxY });
  }
  return Number.isFinite(b.minX) ? b : undefined;
}

/** 單一物件的位置（nm）：封裝子物件用絕對位置，頂層物件見 `itemPosition`。 */
function singlePosition(it: Pickable, ctx: EditCtx): Pt | undefined {
  return it.fp ? childPosition(it.fp, it.node) : itemPosition(it.node, ctx);
}

const center = (b: BBox): Vec2 => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });

/**
 * 旋轉中心（nm）。rec-pcb6／7 實測：單選用物件的位置；多選用選取外框（含線寬）的中心吸附到格點
 * （兩條走線外框中心 (98.4875, 96.9875) → (98.5, 97)；弧＋走線 (98.475, 98.775) → (98.5, 99)，格點 0.5）。
 */
export function rotatePivot(items: readonly Pickable[], gridMm: number, ctx: EditCtx): Pt | undefined {
  if (items.length === 1) {
    const p = singlePosition(items[0]!, ctx);
    if (p) return p;
  }
  const b = selectionBounds(items);
  if (!b) return undefined;
  const c = center(b);
  const g = gridMm > 0 ? gridMm : 0;
  return g ? { x: nm(Math.round(c.x / g) * g), y: nm(Math.round(c.y / g) * g) } : { x: nm(c.x), y: nm(c.y) };
}

/** 翻面中心（nm）：單選用物件的位置；多選用選取外框中心，不吸附格點（rec-pcb7 flip-pair：x = 98.4875）。 */
export function flipPivot(items: readonly Pickable[], ctx: EditCtx): Pt | undefined {
  if (items.length === 1) {
    // 多邊形翻面的中心是第一個頂點（rec-pcb10 flip-poly：(91,91)(96,91)(94,93.5) → (91,91)(86,91)(88,93.5)；
    // 旋轉則用外框中心，rot-poly）。第一個頂點與外框左緣在這個實驗剛好相同，取頂點是推定。
    const n = items[0]!.node;
    if (!items[0]!.fp && n.head === 'gr_poly') {
      const first = polyPoints(n)[0];
      if (first) return first;
    }
    const p = singlePosition(items[0]!, ctx);
    if (p) return p;
  }
  const b = selectionBounds(items);
  if (!b) return undefined;
  const c = center(b);
  return { x: nm(c.x), y: nm(c.y) };
}
