// 推擠（Interactive Router Settings › Shove）——16-I，依 KiCad 10.0.8 的實測歸納（rec-pcb69、rec-pcb70，只看輸出，
// 見 kicad10/dialogs/pcb-editor/routing.md 的 16-I 一節）。
//
// 線：同 16-H 拖曳（assembleLine：從碰到的走線沿著走線串往兩頭走，端點上有焊盤、過孔、交叉點或弧就停）。
// 一步（游標每動一次）：
//  1. 推的東西（線頭、被推過的線、被推過的過孔）照「先碰到的先推」一個一個推（堆疊：推完的線再去推它碰到的）。
//  2. 被推的線繞過推它的線「每一段各自的八角形」（外擴＝推它的線寬一半＋間距＋被推的線寬一半，同 Walk around 的八角形），
//     兩頭不動、取順時針或逆時針較短的（sw0：P1 在線頭的八角形下面繞，P2 再繞過 P1 每一段的八角形，三條平行）。
//  3. 過孔沿著離推它的東西最近的點的方向推開到「要求的距離＋0.05 mm」（vp7、vp65、vp5：沿 y=95 的線頭把 94.7／94.65／
//     94.5 的過孔都推到 94.35；sv105：線頭的終點落在過孔中心時沿線頭的方向推）。
//  4. 全部推完之後整理被推過的線（最後推的先，兩輪、第二輪反過來）：找相隔兩段以上、方向差 45° 的兩段，延長到交點、拿掉中間的
//     段（兩條新的段方向不變、不碰到任何東西）；拿掉的頭尾兩點都要在「這一步改到的範圍」（每條線新舊不同的部分的外框，外擴
//     最大線寬）裡（s975、swmid：P1 的倒角是 97→97.5／98 那一步線頭八角形的斜邊延長；99.5 那一步要換掉的 (97.8,98.397) 在
//     範圍外，不再換）。
//  5. 推的結果碰到焊盤等推不動的東西：被推的線繞過它（sstop）；線頭本身先繞過焊盤（spad：從較短的下面繞）。
// 回彈：每一步的結果疊起來；新的線頭碰不到最上面那一步的結果時丟掉它，往下找到碰得到的那一步再接著推（sback 拉回 96 時
// 匯流排完全恢復；svia：x=100 那一步推出來的 Q 的凹口因為下面那一步還碰得到過孔而留著）。
import type { BoardShape, SList, Track, Vec2, Via } from '@webos/eda-core';
import { capsule, octHull, shapeDist, walkAroundHulls, type Hull, type Obstacle, type RouteWorld } from '@webos/pcb-core';
import { assembleLine, simplify, type DragLine } from './track-drag';
import { CopperGraph } from './track-connect';

/** 推擠後的狀態（不改）：改過的線的新點、移動過的過孔的新位置。 */
export interface ShoveState {
  readonly lines: ReadonlyMap<DragLine, readonly Vec2[]>;
  readonly vias: ReadonlyMap<Via, Vec2>;
}

export const EMPTY_SHOVE: ShoveState = { lines: new Map(), vias: new Map() };

/** 線頭（或拖曳中的線）：推別人的那條。 */
export interface ShoveHead {
  pts: readonly Vec2[];
  width: number;
  net: string;
  /** 拖曳中的線本身（它的舊位置不算障礙）。 */
  line?: DragLine;
}

export interface ShoveResult {
  state: ShoveState;
  ok: boolean;
  /** 推不動：solid＝焊盤等、via＝不能推的過孔（Shove vias 關掉、接著走線）、head＝推回線頭、limit＝推太多次。 */
  blocker?: 'solid' | 'via' | 'head' | 'limit';
}

export interface ShoveOptions {
  board: BoardShape;
  world: RouteWorld;
  layer: string;
  shoveVias: boolean;
  /** 不算障礙的物件（這次佈線放下的段、起點物件）。 */
  skip?: (o: Obstacle) => boolean;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

type Piece = { pts: Vec2[]; r: number };

type Item =
  | { kind: 'line'; line: DragLine; pts: readonly Vec2[]; rep: Obstacle }
  | { kind: 'via'; via: Via; at: Vec2; rep: Obstacle }
  | { kind: 'solid'; ob: Obstacle; rep: Obstacle };

type Pusher = { kind: 'head' } | { kind: 'line'; line: DragLine } | { kind: 'via'; via: Via };

/** 推的東西現在的形狀。 */
interface PushGeom {
  pieces: Piece[];
  net: string;
  /** 線：中心線的點（找先碰到哪一個用）。 */
  pts: readonly Vec2[];
  /** 線寬一半（過孔是半徑）。 */
  half: number;
  self: DragLine | Via | null;
  head: boolean;
}

const COLL_EPS = 2e-6;
/** 過孔推開時多留的距離（vp7、vp65、vp5）。 */
const VIA_EXTRA = 0.05;
const nm = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 1e6) / 1e6, y: Math.round(p.y * 1e6) / 1e6 });
const same = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
const plen = (pts: readonly Vec2[]): number => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0), 0);

function boxOf(pts: readonly Vec2[], m = 0): Box {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    b.minX = Math.min(b.minX, p.x - m);
    b.minY = Math.min(b.minY, p.y - m);
    b.maxX = Math.max(b.maxX, p.x + m);
    b.maxY = Math.max(b.maxY, p.y + m);
  }
  return b;
}

function union(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

const overlaps = (a: Box, b: Box): boolean => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
const inBox = (b: Box, p: Vec2): boolean => p.x >= b.minX - 1e-9 && p.x <= b.maxX + 1e-9 && p.y >= b.minY - 1e-9 && p.y <= b.maxY + 1e-9;

function onSeg(p: Vec2, a: Vec2, b: Vec2): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < 1e-6;
}

/**
 * 一條線新舊不同的部分的外框：從頭找第一個不同（而且新的點不在舊的那一段上）的點、從尾找第一個不同的點，中間的新舊頂點
 * （推定；s975、swmid 的整理範圍都對得上）。
 */
export function changedArea(oldPts: readonly Vec2[], newPts: readonly Vec2[]): Box | null {
  const self = simplify(oldPts);
  const other = simplify(newPts);
  const ns = self.length;
  const no = other.length;
  const n = Math.min(ns, no);
  let iStart = -1;
  let iEndSelf = -1;
  let iEndOther = -1;
  for (let i = 0; i < n; i++) {
    if (same(self[i]!, other[i]!)) continue;
    if (i !== n - 1 && onSeg(other[i]!, self[i]!, self[i + 1]!)) continue;
    iStart = i;
    break;
  }
  for (let i = 0; i < n; i++) {
    if (same(self[ns - 1 - i]!, other[no - 1 - i]!)) continue;
    iEndSelf = ns - 1 - i;
    iEndOther = no - 1 - i;
    break;
  }
  if (iStart < 0) iStart = n;
  if (iEndSelf < 0) iEndSelf = ns - 1;
  if (iEndOther < 0) iEndOther = no - 1;
  const pts = [...self.slice(iStart, iEndSelf + 1), ...other.slice(iStart, iEndOther + 1)];
  return pts.length ? boxOf(pts) : null;
}

/** 段的方向（0＝+x，y 往下時順時針每 45° 加一）；長度 0 或不是 45° 的倍數時 −1。 */
export function dir8(a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = 1.5e-6;
  if (Math.abs(dx) < t && Math.abs(dy) < t) return -1;
  if (Math.abs(dy) < t) return dx > 0 ? 0 : 4;
  if (Math.abs(dx) < t) return dy > 0 ? 2 : 6;
  if (Math.abs(Math.abs(dx) - Math.abs(dy)) < t) return dx > 0 ? (dy > 0 ? 1 : 7) : dy > 0 ? 3 : 5;
  return -1;
}

/** 兩個方向差 45°（轉角是鈍角）。 */
const obtuse = (a: number, b: number): boolean => a >= 0 && b >= 0 && ((a - b + 8) % 8 === 1 || (b - a + 8) % 8 === 1);

function lineX(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  return { x: a.x + r.x * t, y: a.y + r.y * t };
}

const linePieces = (pts: readonly Vec2[], half: number): Piece[] => {
  const out: Piece[] = [];
  for (let i = 1; i < pts.length; i++) out.push(capsule(pts[i - 1]!, pts[i]!, half) as Piece);
  if (pts.length === 1) out.push({ pts: [pts[0]!], r: half });
  return out;
};

/** 推擠：一個佈線（或拖曳）期間用同一個，板子改了要換新的。 */
export class ShoveEngine {
  private readonly graph: CopperGraph;
  private readonly lineOfNode = new Map<SList, DragLine>();
  private readonly trackOf = new Map<SList, Track>();
  private readonly viaOf = new Map<SList, Via>();
  private readonly lockedVia = new Map<Via, boolean>();

  constructor(readonly o: ShoveOptions) {
    this.graph = new CopperGraph(o.board);
    for (const t of o.board.tracks) this.trackOf.set(t.node, t);
    for (const v of o.board.vias) this.viaOf.set(v.node, v);
  }

  get layer(): string {
    return this.o.layer;
  }

  /** 走線所在的線（快取）。 */
  lineOf(t: Track): DragLine {
    let l = this.lineOfNode.get(t.node);
    if (!l) {
      l = assembleLine(this.o.board, t, this.graph);
      for (const x of l.tracks) this.lineOfNode.set(x.node, l);
    }
    return l;
  }

  /** 過孔接著走線時不推（推定：KiCad 會連走線一起拖，還沒做）。 */
  private viaLocked(v: Via): boolean {
    let b = this.lockedVia.get(v);
    if (b === undefined) {
      b = this.graph.ofVia(v).length > 0;
      this.lockedVia.set(v, b);
    }
    return b;
  }

  /** 範圍內、不同網路的東西（改過的線與過孔用新的位置）。 */
  private items(st: ShoveState, net: string, box: Box, exclude: DragLine | Via | null): Item[] {
    const out: Item[] = [];
    const seenL = new Set<DragLine>();
    const seenV = new Set<Via>();
    const w = this.o.world;
    for (const o of w.near(this.o.layer, net, box.minX, box.minY, box.maxX, box.maxY, 'track', this.o.skip)) {
      if (o.okind === 'track') {
        const t = this.trackOf.get(o.owner);
        if (!t || t.kind !== 'segment') {
          out.push({ kind: 'solid', ob: o, rep: o });
          continue;
        }
        const l = this.lineOf(t);
        if (l === exclude || seenL.has(l) || st.lines.has(l)) continue;
        seenL.add(l);
        out.push({ kind: 'line', line: l, pts: l.pts, rep: o });
      } else if (o.okind === 'via') {
        const v = this.viaOf.get(o.owner);
        if (!v) {
          out.push({ kind: 'solid', ob: o, rep: o });
          continue;
        }
        if (v === exclude || seenV.has(v) || st.vias.has(v)) continue;
        seenV.add(v);
        out.push({ kind: 'via', via: v, at: v.at, rep: o });
      } else out.push({ kind: 'solid', ob: o, rep: o });
    }
    const m = w.maxClearance;
    for (const [l, pts] of st.lines) {
      if (l === exclude || l.net === net || l.layer !== this.o.layer) continue;
      if (!overlaps(boxOf(pts, l.width / 2 + m), box)) continue;
      const first = this.o.world.piecesOf(l.tracks[0]!.node, this.o.layer)[0];
      if (first) out.push({ kind: 'line', line: l, pts, rep: first });
    }
    for (const [v, at] of st.vias) {
      if (v === exclude || (v.net ?? '') === net) continue;
      if (!overlaps(boxOf([at], v.size / 2 + m), box)) continue;
      const first = this.o.world.piecesOf(v.node, this.o.layer)[0];
      if (first) out.push({ kind: 'via', via: v, at, rep: first });
    }
    return out;
  }

  private piecesOfItem(it: Item): Piece[] {
    if (it.kind === 'line') return linePieces(it.pts, it.line.width / 2);
    if (it.kind === 'via') return [{ pts: [it.at], r: it.via.size / 2 }];
    return [it.ob as unknown as Piece];
  }

  /** 推的東西與 it 的距離（負＝重疊）減掉要求的間距：< 0 是碰到。 */
  private gap(g: PushGeom, it: Item): number {
    const need = this.o.world.need(g.net, it.rep).value;
    let best = Infinity;
    for (const p of g.pieces) for (const q of this.piecesOfItem(it)) best = Math.min(best, shapeDist(p, q, need + 0.01));
    return best - need;
  }

  private geom(st: ShoveState, p: Pusher, head: ShoveHead): PushGeom {
    if (p.kind === 'head') return { pieces: linePieces(head.pts, head.width / 2), net: head.net, pts: head.pts, half: head.width / 2, self: head.line ?? null, head: true };
    if (p.kind === 'line') {
      const pts = st.lines.get(p.line) ?? p.line.pts;
      return { pieces: linePieces(pts, p.line.width / 2), net: p.line.net, pts, half: p.line.width / 2, self: p.line, head: false };
    }
    const at = st.vias.get(p.via) ?? p.via.at;
    return { pieces: [{ pts: [at], r: p.via.size / 2 }], net: p.via.net ?? '', pts: [at], half: p.via.size / 2, self: p.via, head: false };
  }

  /** 碰到的東西裡沿著推的線最先碰到的（線頭以外的推的東西也看會不會碰到線頭）。 */
  private firstHit(st: ShoveState, g: PushGeom, head: ShoveHead): Item | 'head' | null {
    const box = boxOf(g.pts, g.half + this.o.world.maxClearance + 1);
    let best: { it: Item; pos: number } | null = null;
    for (const it of this.items(st, g.net, box, g.self)) {
      if (this.gap(g, it) >= -COLL_EPS) continue;
      const pos = this.contactPos(g, it);
      if (!best || pos < best.pos - 1e-9) best = { it, pos };
    }
    const rep = g.self ? this.o.world.piecesOf('tracks' in g.self ? g.self.tracks[0]!.node : g.self.node, this.o.layer)[0] : undefined;
    if (!g.head && head.net !== g.net && rep) {
      const need = this.o.world.need(head.net, rep).value;
      const hp = linePieces(head.pts, head.width / 2);
      let d = Infinity;
      for (const p of g.pieces) for (const q of hp) d = Math.min(d, shapeDist(p, q, need + 0.01));
      if (d - need < -COLL_EPS) return 'head';
    }
    return best?.it ?? null;
  }

  /** 沿著推的線第幾段的哪裡最先接近 it（找先碰到的用；過孔是 0）。 */
  private contactPos(g: PushGeom, it: Item): number {
    if (g.pts.length < 2) return 0;
    const need = this.o.world.need(g.net, it.rep).value;
    const qs = this.piecesOfItem(it);
    for (let s = 0; s + 1 < g.pts.length; s++) {
      const p = capsule(g.pts[s]!, g.pts[s + 1]!, g.half) as Piece;
      if (!qs.some((q) => shapeDist(p, q, need + 0.01) < need - COLL_EPS)) continue;
      // 這一段上離 it 的頂點最近的位置
      const a = g.pts[s]!;
      const b = g.pts[s + 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      let t = 1;
      for (const q of qs) for (const v of q.pts) t = Math.min(t, Math.max(0, Math.min(1, ((v.x - a.x) * dx + (v.y - a.y) * dy) / l2)));
      return s + t;
    }
    return g.pts.length;
  }

  /** 線頭碰到 st 裡的任何東西（回彈用；焊盤等不算）。 */
  headCollides(st: ShoveState, head: ShoveHead): boolean {
    const g = this.geom(st, { kind: 'head' }, head);
    const box = boxOf(g.pts, g.half + this.o.world.maxClearance + 1);
    return this.items(st, g.net, box, g.self).some((it) => it.kind !== 'solid' && this.gap(g, it) < -COLL_EPS);
  }

  /** 推的東西每一段（過孔是一點）的八角形，外擴 d。 */
  private hulls(g: PushGeom, d: number): Hull[] {
    const owner = null as unknown as SList;
    if (g.pts.length < 2) return [octHull([{ pts: [g.pts[0]!], r: g.half }], d, owner)];
    const out: Hull[] = [];
    for (let i = 1; i < g.pts.length; i++) out.push(octHull([{ pts: [g.pts[i - 1]!, g.pts[i]!], r: g.half }], d, owner));
    return out;
  }

  /** 線 pts 繞過八角形（順時針、逆時針取短的）。 */
  private walkLine(pts: readonly Vec2[], hulls: readonly Hull[]): Vec2[] | null {
    let best: Vec2[] | null = null;
    for (const side of ['cw', 'ccw'] as const) {
      const r = walkAroundHulls(pts, hulls, side);
      if (!r) continue;
      const q = simplify(r.map(nm));
      if (!best || plen(q) < plen(best) - 1e-9) best = q;
    }
    return best;
  }

  private shoveLine(g: PushGeom, it: Extract<Item, { kind: 'line' }>): Vec2[] | null {
    const need = this.o.world.need(g.net, it.rep).value;
    return this.walkLine(it.pts, this.hulls(g, need + it.line.width / 2));
  }

  /**
   * 被推的線碰到推不動的東西：繞過它的八角形，順時針、逆時針裡取不碰到別的線、過孔、線頭而且較短的（sstop：P3 從焊盤 Y
   * 下面繞，上面那邊會碰回 P2）。
   */
  private walkSolid(st: ShoveState, l: DragLine, solid: Item, head: ShoveHead): Vec2[] | null {
    const pts = st.lines.get(l) ?? l.pts;
    const need = this.o.world.need(l.net, solid.rep).value;
    const pieces = solid.kind === 'solid' ? this.o.world.piecesOf(solid.ob.owner, this.o.layer) : this.piecesOfItem(solid);
    const hl = octHull(pieces.length ? pieces : this.piecesOfItem(solid), need + l.width / 2, solid.rep.owner);
    let best: Vec2[] | null = null;
    for (const side of ['cw', 'ccw'] as const) {
      const r = walkAroundHulls(pts, [hl], side);
      if (!r) continue;
      const q = simplify(r.map(nm));
      if (this.pathCollides(st, l, q, head, true)) continue;
      if (!best || plen(q) < plen(best) - 1e-9) best = q;
    }
    return best;
  }

  /** 過孔推開的位置：離推它的東西最近的點往外，到要求的距離＋0.05。 */
  private pushVia(g: PushGeom, it: Extract<Item, { kind: 'via' }>): Vec2 | null {
    const need = this.o.world.need(g.net, it.rep).value;
    const R = g.half + need + it.via.size / 2 + VIA_EXTRA;
    let at = it.at;
    for (let iter = 0; iter < 4; iter++) {
      let best: { d: number; q: Vec2; dir: Vec2 } | null = null;
      const segs = g.pts.length < 2 ? [[g.pts[0]!, g.pts[0]!] as const] : g.pts.slice(1).map((b, i) => [g.pts[i]!, b] as const);
      for (const [a, b] of segs) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l2 = dx * dx + dy * dy;
        const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / l2));
        const q = { x: a.x + dx * t, y: a.y + dy * t };
        const d = Math.hypot(at.x - q.x, at.y - q.y);
        if (best && d >= best.d) continue;
        let dir: Vec2;
        if (d > 1e-9) dir = { x: (at.x - q.x) / d, y: (at.y - q.y) / d };
        else if (l2 > 1e-18) {
          const L = Math.sqrt(l2);
          // 過孔中心在線上：在線的終點就沿線的方向，在中間就往左邊（推定）
          dir = t >= 1 - 1e-9 ? { x: dx / L, y: dy / L } : { x: dy / L, y: -dx / L };
        } else dir = { x: 0, y: -1 };
        best = { d, q, dir };
      }
      if (!best || best.d >= R - VIA_EXTRA - COLL_EPS) return at === it.at ? null : nm(at);
      at = { x: best.q.x + best.dir.x * R, y: best.q.y + best.dir.y * R };
    }
    return nm(at);
  }

  /** 從 base 用線頭 head 推一次。 */
  shove(base: ShoveState, head: ShoveHead): ShoveResult {
    const lines = new Map(base.lines);
    const vias = new Map(base.vias);
    const st: ShoveState = { lines, vias };
    const stack: Pusher[] = [{ kind: 'head' }];
    const queue: DragLine[] = [];
    let area: Box | null = null;
    const fail = (blocker: ShoveResult['blocker']): ShoveResult => ({ state: base, ok: false, blocker });
    for (let iter = 0; stack.length; iter++) {
      if (iter > 400) return fail('limit');
      const top = stack[stack.length - 1]!;
      const g = this.geom(st, top, head);
      const hit = this.firstHit(st, g, head);
      if (!hit) {
        stack.pop();
        continue;
      }
      if (hit === 'head') return fail('head');
      if (hit.kind === 'solid' || (hit.kind === 'via' && (!this.o.shoveVias || this.viaLocked(hit.via)))) {
        // 線頭碰到推不動的：交給呼叫端（線頭繞過去）；被推的線碰到：那條線繞過它
        if (top.kind !== 'line') return fail(hit.kind === 'via' ? 'via' : 'solid');
        const before = lines.get(top.line) ?? top.line.pts;
        const np = this.walkSolid(st, top.line, hit, head);
        if (!np) return fail(hit.kind === 'via' ? 'via' : 'solid');
        area = union(area, changedArea(before, np));
        lines.set(top.line, np);
        continue;
      }
      if (hit.kind === 'via') {
        const at = this.pushVia(g, hit);
        if (!at) return fail('via');
        area = union(area, boxOf([hit.at, at]));
        vias.set(hit.via, at);
        stack.push({ kind: 'via', via: hit.via });
        continue;
      }
      const np = this.shoveLine(g, hit);
      if (!np) return fail('solid');
      area = union(area, changedArea(hit.pts, np));
      lines.set(hit.line, np);
      if (!queue.includes(hit.line)) queue.push(hit.line);
      stack.push({ kind: 'line', line: hit.line });
    }
    this.optimize(st, lines, queue, area, head);
    return { state: st, ok: true };
  }

  /** 整理被推過的線（見檔頭 4）。 */
  private optimize(st: ShoveState, lines: Map<DragLine, readonly Vec2[]>, queue: DragLine[], area: Box | null, head: ShoveHead): void {
    if (!area || !queue.length) return;
    const w = Math.max(...queue.map((l) => l.width));
    const box = { minX: area.minX - w, minY: area.minY - w, maxX: area.maxX + w, maxY: area.maxY + w };
    const order = [...queue];
    for (let pass = 0; pass < 2; pass++) {
      order.reverse();
      for (const l of order) {
        const np = this.mergeObtuse(st, l, lines.get(l)!, box, head);
        if (np) lines.set(l, np);
      }
    }
  }

  private mergeObtuse(st: ShoveState, l: DragLine, pts: readonly Vec2[], box: Box, head: ShoveHead): Vec2[] | null {
    let cur = [...pts];
    const pre = cur.length - 1;
    let step = cur.length - 3;
    if (step < 0) return null;
    for (let guard = 0; guard < 256; guard++) {
      const n = cur.length - 1;
      step = Math.min(step, n - 2);
      if (step < 2) break;
      let found = false;
      for (let i = 0; i < n - step; i++) {
        const a = cur[i]!;
        const b = cur[i + 1]!;
        const c = cur[i + step]!;
        const d = cur[i + step + 1]!;
        if (!obtuse(dir8(a, b), dir8(c, d))) continue;
        const x = lineX(a, b, c, d);
        if (!x) continue;
        const ip = nm(x);
        if (!obtuse(dir8(a, ip), dir8(ip, d))) continue;
        if (!inBox(box, cur[i + 1]!) || !inBox(box, cur[i + step]!)) continue;
        if (this.pathCollides(st, l, [a, ip, d], head)) continue;
        cur = [...cur.slice(0, i + 1), ip, ...cur.slice(i + step + 1)];
        found = true;
        break;
      }
      if (!found) {
        if (step <= 2) break;
        step--;
      }
    }
    return cur.length - 1 < pre ? cur : null;
  }

  /** 線 l 的一段新路徑碰到別的東西（改過的位置）或線頭。 */
  private pathCollides(st: ShoveState, l: DragLine, path: readonly Vec2[], head: ShoveHead, movableOnly = false): boolean {
    const g: PushGeom = { pieces: linePieces(path, l.width / 2), net: l.net, pts: path, half: l.width / 2, self: l, head: false };
    const box = boxOf(path, g.half + this.o.world.maxClearance + 1);
    if (this.items(st, l.net, box, l).some((it) => !(movableOnly && it.kind === 'solid') && this.gap(g, it) < -COLL_EPS)) return true;
    if (head.net === l.net) return false;
    const rep = this.o.world.piecesOf(l.tracks[0]!.node, this.o.layer)[0];
    const need = rep ? this.o.world.need(head.net, rep).value : 0;
    for (const p of g.pieces) for (const q of linePieces(head.pts, head.width / 2)) if (shapeDist(p, q, need + 0.01) < need - COLL_EPS) return true;
    return false;
  }

  /**
   * Walk around 用的障礙物模型：改過的線與過孔用 st 的位置（Shove vias 關掉時線頭繞過過孔與它旁邊被推過的線，sviaoff）。
   */
  worldOf(st: ShoveState): RouteWorld {
    const base = this.o.world;
    if (!st.lines.size && !st.vias.size) return base;
    const layer = this.o.layer;
    const syn: Obstacle[] = [];
    const byOwner = new Map<SList, Obstacle[]>();
    const mk = (net: string, pts: Vec2[], r: number, okind: 'track' | 'via', src: Obstacle | undefined): Obstacle => {
      const owner = { synthetic: true } as unknown as SList;
      const ob = { ...(src ?? {}), owner, net, layer, kind: okind, okind, pts, r } as unknown as Obstacle;
      delete (ob as { idx?: unknown }).idx;
      byOwner.set(owner, [ob]);
      return ob;
    };
    for (const [l, pts] of st.lines) {
      if (l.layer !== layer) continue;
      const src = base.piecesOf(l.tracks[0]!.node, layer)[0];
      for (let i = 1; i < pts.length; i++) syn.push(mk(l.net, [pts[i - 1]!, pts[i]!], l.width / 2, 'track', src));
    }
    for (const [v, at] of st.vias) syn.push(mk(v.net ?? '', [at], v.size / 2, 'via', base.piecesOf(v.node, layer)[0]));
    const movedTrack = (o: Obstacle): boolean => {
      if (o.okind === 'track') {
        const l = this.lineOfNode.get(o.owner);
        return !!l && st.lines.has(l);
      }
      if (o.okind === 'via') {
        const v = this.viaOf.get(o.owner);
        return !!v && st.vias.has(v);
      }
      return false;
    };
    const proxy = Object.create(base) as RouteWorld;
    proxy.piecesOf = (owner: SList, l: string): Obstacle[] => byOwner.get(owner)?.filter((o) => o.layer === l) ?? base.piecesOf(owner, l);
    proxy.near = (l, net, minX, minY, maxX, maxY, what, skip): Obstacle[] => {
      const out = base.near(l, net, minX, minY, maxX, maxY, what, skip).filter((o) => !movedTrack(o));
      if (l !== layer) return out;
      const m = base.maxClearance;
      for (const o of syn) {
        if (o.net === net || skip?.(o)) continue;
        const b = boxOf(o.pts, o.r + m);
        if (b.minX <= maxX && minX <= b.maxX && b.minY <= maxY && minY <= b.maxY) out.push(o);
      }
      return out;
    };
    return proxy;
  }
}

/**
 * 回彈的堆疊：每一步推完的結果疊上去；新的線頭碰不到最上面那一步的結果時丟掉它（見檔頭）。
 */
export class ShoveStack {
  private readonly stack: ShoveState[] = [];

  constructor(readonly engine: ShoveEngine) {}

  /** 丟掉線頭 head 已經碰不到的那幾步，回傳接著推的基礎。 */
  base(head: ShoveHead): ShoveState {
    while (this.stack.length && !this.engine.headCollides(this.stack[this.stack.length - 1]!, head)) this.stack.pop();
    return this.stack[this.stack.length - 1] ?? EMPTY_SHOVE;
  }

  push(st: ShoveState): void {
    this.stack.push(st);
  }

  get top(): ShoveState {
    return this.stack[this.stack.length - 1] ?? EMPTY_SHOVE;
  }
}

/** 推擠的結果寫回板子：改過的線整條刪掉、照新的點重建（方向同原本的線），過孔移過去。要在交易裡呼叫。 */
export function applyShove(ops: { segment(a: Vec2, b: Vec2, width: number, layer: string, net: string): unknown; remove(node: SList): void; moveVia(node: SList, at: Vec2): void }, st: ShoveState): void {
  for (const [l] of st.lines) for (const t of l.tracks) ops.remove(t.node);
  for (const [l, pts] of st.lines) for (let i = 1; i < pts.length; i++) ops.segment(pts[i - 1]!, pts[i]!, l.width, l.layer, l.net);
  for (const [v, at] of st.vias) ops.moveVia(v.node, at);
}

/** 推擠的狀態要藏起來的舊物件。 */
export function shoveHidden(st: ShoveState): Set<object> {
  const out = new Set<object>();
  for (const [l] of st.lines) for (const t of l.tracks) out.add(t.node);
  for (const [v] of st.vias) out.add(v.node);
  return out;
}
