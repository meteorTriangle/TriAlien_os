// 拖曳走線（D＝Drag 45 Degree Mode、G＝Drag Free Angle、選取工具按住走線拖）——16-H，依 KiCad 10.0.8 的實測歸納
// （rec-pcb67、rec-pcb68，只看輸出，見 kicad10/dialogs/pcb-editor/routing.md 的 16-H 一節）。
//
// 線：從抓到的走線往兩頭沿著走線串走，端點上有焊盤、過孔、兩條以上別的走線（交叉點）或弧就停（同 U 的第一段）。
// 拖曳時整條線刪掉重建（沒動到的段也換新 uuid，dseg），段的方向沿用抓到的那一段；拖過孔時每條接在上面的線從過孔往外重建
// （dvia：(101,101)→(100,101)→(97,98)→(93,98)，原本在外面的段也反過來）。
// D（45°）：
//  - 段：只看游標在這段法線方向的位移（dsegx 斜著拉和 dseg 一樣）。前一段和這段不平行時延長前一段接到新位置（dn4、
//    ddiag）；平行（共線）或這段是線頭時，原本的端點不動、用 45° 的短線往內接到新位置（dseg、dend、dlast）；後一段同樣。
//    兩頭的 45° 短線交叉（拖得比這段一半長還遠）時，這段消失、兩條短線接在交點（dbig：(98,94)→(100.5,91.5)→(103,94)）。
//  - 轉角（游標在段的端點、線寬一半以內，且不是線頭）：前一段的起點到游標、游標到後一段的終點各用兩段 45° 重畫，
//    第一段沿用前一段的方向類型（直／斜），最後一段沿用後一段的（dcorner、dcorn4）。
//  - 過孔：過孔移到游標；每條線接在過孔上的那一段從新位置用兩段 45° 接到它原本的另一端、最後一段沿用原本的方向類型（dvia）。
// G（自由角度）：轉角、過孔直接移到游標（gcorner、gvia）；段是拖它比較近的那個端點（gseg1、gsegn；線頭也會被拖離焊盤，
// gsegp），近的是整條線的最後一點時改拖這段的起點（gseg、gdiag）。
// 最後把整條線共線的段合併、零長度的段去掉（dend：沒動到的 (98,94)-(103,94)-(110,94) 也合成一段）。
// Walk around 模式下 D 拖出來的線碰到別的物件時繞過去（dobst2，八角形照碰到的合，見 Walker 的 cluster: 'touch'），不整理。
// Optimize entire track being dragged（預設關）：整條線合併轉角（dsegoe、dcornoe，見 optimizeEntire）。
// Smooth dragged segments（預設開）：關掉之後錄到的三個實驗都一樣（dsegns、dcorns、dn4ns），沒有做。
import { pointSegmentDistance, type BoardShape, type Track, type Vec2, type Via } from '@webos/eda-core';
import { headPath, isDiagonal, type RouteWorld, Walker } from '@webos/pcb-core';
import { CopperGraph } from './track-connect';
import type { ShoveEngine, ShoveStack, ShoveState } from './track-shove';

export type DragMode = '45' | 'free';

/** 一條線：依序的點（pts.length = tracks.length + 1）。 */
export interface DragLine {
  tracks: Track[];
  pts: Vec2[];
  layer: string;
  width: number;
  net: string;
}

export type DragStart =
  | { kind: 'segment'; line: DragLine; seg: number; grab: Vec2 }
  | { kind: 'corner'; line: DragLine; vertex: number; grab: Vec2 }
  | { kind: 'via'; via: Via; lines: DragLine[]; grab: Vec2 };

export interface DragResult {
  lines: { line: DragLine; pts: Vec2[] }[];
  via?: { via: Via; at: Vec2 };
  /** Shove 模式（16-I，rec-pcb69 sdrag）：拖的線推開的別的線與過孔。 */
  shove?: ShoveState;
}

const EPS = 1e-6;
const near = (a: Vec2, b: Vec2, r: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= r + EPS;
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
const len = (a: Vec2): number => Math.hypot(a.x, a.y);
/** 座標取到 nm（KiCad 的內部單位）。 */
const nm = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 1e6) / 1e6, y: Math.round(p.y * 1e6) / 1e6 });

/** 直線 p + t·d 與 q + s·e 的交點（平行時 null）。 */
function intersect(p: Vec2, d: Vec2, q: Vec2, e: Vec2): Vec2 | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-12) return null;
  const t = cross(sub(q, p), e) / den;
  return add(p, mul(d, t));
}

/** 去掉零長度的段與共線（同方向）的中間點。 */
export function simplify(pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) if (!out.length || !near(out[out.length - 1]!, p, 1e-9)) out.push(p);
  for (let i = out.length - 2; i >= 1; i--) {
    const a = sub(out[i]!, out[i - 1]!);
    const b = sub(out[i + 1]!, out[i]!);
    if (Math.abs(cross(a, b)) < 1e-9 * Math.max(1, len(a) * len(b)) && dot(a, b) > 0) out.splice(i, 1);
  }
  return out;
}

/** 從走線 t 沿著走線串往兩頭走（方向同 t）；從過孔出發時 from 是在過孔上的那一端，線從那裡開始。 */
export function assembleLine(board: BoardShape, t: Track, graph = new CopperGraph(board), from?: Vec2): DragLine {
  const tracks: Track[] = [t];
  let a = t.start;
  let b = t.end;
  if (from && near(from, t.end, t.width / 2)) [a, b] = [b, a];
  const pts: Vec2[] = [a, b];
  const seen = new Set<Track>([t]);
  // 往一頭走：回傳接著的走線與它另一端
  const next = (cur: Track, e: Vec2): { u: Track; far: Vec2 } | null => {
    const here = graph.atEnd(cur, e);
    if (here.length !== 1 || here[0]!.k !== 'track') return null;
    const u = here[0]!.t;
    if (seen.has(u) || u.kind !== 'segment') return null;
    const r = Math.max(cur.width, u.width) / 2;
    const ue = near(u.start, e, r) ? u.start : near(u.end, e, r) ? u.end : undefined;
    if (!ue || graph.atEnd(u, ue).length !== 1) return null;
    return { u, far: ue === u.start ? u.end : u.start };
  };
  for (let cur = t, e = b; ; ) {
    const n = next(cur, e);
    if (!n) break;
    seen.add(n.u);
    tracks.push(n.u);
    pts.push(n.far);
    cur = n.u;
    e = n.far;
  }
  if (!from) {
    for (let cur = t, e = a; ; ) {
      const n = next(cur, e);
      if (!n) break;
      seen.add(n.u);
      tracks.unshift(n.u);
      pts.unshift(n.far);
      cur = n.u;
      e = n.far;
    }
  }
  return { tracks, pts, layer: t.layer, width: t.width, net: t.net ?? '' };
}

/**
 * 游標（已吸附格點）下要拖的東西：過孔優先（中心在過孔裡），再來是線段（作用層優先）；弧與焊盤不拖。
 */
export function dragStart(board: BoardShape, p: Vec2, mode: DragMode, layer?: string): DragStart | null {
  const graph = new CopperGraph(board);
  const via = board.vias.find((v) => near(p, v.at, v.size / 2));
  if (via) {
    const lines = graph.ofVia(via).filter((t) => t.kind === 'segment').map((t) => assembleLine(board, t, graph, near(t.start, via.at, via.size / 2) ? t.start : t.end));
    return { kind: 'via', via, lines, grab: p };
  }
  const hits = board.tracks.filter((t) => t.kind === 'segment' && pointSegmentDistance(p, t.start, t.end) <= t.width / 2 + EPS);
  const t = hits.find((x) => x.layer === layer) ?? hits[0];
  if (!t) return null;
  const line = assembleLine(board, t, graph);
  const seg = line.tracks.indexOf(t);
  const n = line.pts.length;
  const A = line.pts[seg]!;
  const B = line.pts[seg + 1]!;
  if (near(p, A, t.width / 2) && seg > 0) return { kind: 'corner', line, vertex: seg, grab: p };
  if (near(p, B, t.width / 2) && seg + 1 < n - 1) return { kind: 'corner', line, vertex: seg + 1, grab: p };
  if (mode === 'free') {
    // 拖比較近的端點；近的是整條線的最後一點時拖這段的起點（gseg、gdiag）
    const toB = Math.hypot(p.x - B.x, p.y - B.y) < Math.hypot(p.x - A.x, p.y - A.y);
    return { kind: 'corner', line, vertex: toB && seg + 1 < n - 1 ? seg + 1 : seg, grab: p };
  }
  return { kind: 'segment', line, seg, grab: p };
}

/** D 拖一段：見檔頭。 */
export function dragSegment45(pts: readonly Vec2[], i: number, grab: Vec2, cursor: Vec2): Vec2[] {
  const A = pts[i]!;
  const B = pts[i + 1]!;
  const d = sub(B, A);
  const L = len(d);
  if (L < EPS) return [...pts];
  const u = mul(d, 1 / L);
  const nrm = { x: -u.y, y: u.x };
  const off = dot(sub(cursor, grab), nrm);
  if (Math.abs(off) < EPS) return [...pts];
  const o = mul(nrm, off);
  const base = add(A, o);
  const k = Math.abs(off);
  const n = pts.length;
  // 起點那一頭：延長前一段，或原本的端點用 45° 往內接
  const prev = i > 0 ? sub(A, pts[i - 1]!) : null;
  let sGuide: { p: Vec2; d: Vec2 };
  let head: Vec2[];
  let sNew: Vec2;
  const sx = prev && Math.abs(cross(prev, u)) > EPS * len(prev) ? intersect(pts[i - 1]!, prev, base, u) : null;
  if (sx && dot(sub(sx, pts[i - 1]!), prev!) > EPS) {
    sNew = sx;
    head = [...pts.slice(0, i), sx];
    sGuide = { p: pts[i - 1]!, d: prev! };
  } else {
    sNew = add(base, mul(u, k));
    head = [...pts.slice(0, i + 1), sNew];
    sGuide = { p: A, d: sub(sNew, A) };
  }
  const next = i + 2 < n ? sub(pts[i + 2]!, B) : null;
  let eGuide: { p: Vec2; d: Vec2 };
  let tail: Vec2[];
  let eNew: Vec2;
  const ex = next && Math.abs(cross(next, u)) > EPS * len(next) ? intersect(pts[i + 2]!, next, base, u) : null;
  if (ex && dot(sub(pts[i + 2]!, ex), next!) > EPS) {
    eNew = ex;
    tail = [ex, ...pts.slice(i + 2)];
    eGuide = { p: pts[i + 2]!, d: next! };
  } else {
    eNew = add(B, sub(o, mul(u, k)));
    tail = [eNew, ...pts.slice(i + 1)];
    eGuide = { p: B, d: sub(eNew, B) };
  }
  // 兩頭交叉：這段消失，兩條接線接在交點（dbig）
  if (dot(sub(eNew, sNew), u) < -EPS) {
    const apex = intersect(sGuide.p, sGuide.d, eGuide.p, eGuide.d);
    if (!apex) return [...pts];
    return simplify([...head.slice(0, -1), apex, ...tail.slice(1)].map(nm));
  }
  return simplify([...head, ...tail].map(nm));
}

/** D 拖轉角：見檔頭。 */
export function dragCorner45(pts: readonly Vec2[], k: number, c: Vec2): Vec2[] {
  const A = pts[k - 1]!;
  const B = pts[k + 1]!;
  const p1 = headPath(A, c, isDiagonal(A, pts[k]!));
  const p2 = headPath(c, B, !isDiagonal(pts[k]!, B));
  return simplify([...pts.slice(0, k - 1), ...p1, ...p2.slice(1), ...pts.slice(k + 2)].map(nm));
}

/** D 拖過孔時一條線（pts[0] 在過孔上）：見檔頭。 */
export function dragViaLine45(pts: readonly Vec2[], c: Vec2): Vec2[] {
  if (pts.length < 2) return [nm(c)];
  const p = headPath(c, pts[1]!, !isDiagonal(pts[0]!, pts[1]!));
  return simplify([...p, ...pts.slice(2)].map(nm));
}

const plen = (pts: readonly Vec2[]): number => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0), 0);
const onSeg = (p: Vec2, a: Vec2, b: Vec2): boolean => pointSegmentDistance(p, a, b) < 1e-6;

/**
 * Optimize entire track being dragged（dsegoe、dcornoe、dn4oe）：從線的後面往前，每個點往後找最遠、可以用兩段 45° 接過去
 * 而且段數變少、長度不變長、不碰到障礙物的點，換掉中間的轉角；拖的那一段（keep 兩點都要在同一段上）或轉角（keep 一點要
 * 在線上）要留著。從後面找是因為 dcornoe 從前面找會換成另一種一樣長的走法（推定）。
 */
export function optimizeEntire(pts: readonly Vec2[], keep: readonly Vec2[], clear?: (a: Vec2, b: Vec2) => boolean): Vec2[] {
  let cur = simplify(pts);
  const kept = (poly: readonly Vec2[]): boolean =>
    keep.length === 2 ? poly.some((p, i) => i > 0 && onSeg(keep[0]!, poly[i - 1]!, p) && onSeg(keep[1]!, poly[i - 1]!, p)) : poly.some((p, i) => i > 0 && onSeg(keep[0]!, poly[i - 1]!, p));
  for (let round = 0; round < 64; round++) {
    let changed = false;
    outer: for (let i = cur.length - 3; i >= 0; i--)
      for (let j = cur.length - 1; j >= i + 2; j--)
        for (const diag of [false, true]) {
          const c = headPath(cur[i]!, cur[j]!, diag);
          if (c.length - 1 >= j - i) continue;
          if (plen(c) > plen(cur.slice(i, j + 1)) + 1e-6) continue;
          const cand = simplify([...cur.slice(0, i), ...c, ...cur.slice(j + 1)]);
          if (!kept(cand)) continue;
          if (clear && !c.every((p, m) => m === 0 || clear(c[m - 1]!, p))) continue;
          cur = cand;
          changed = true;
          break outer;
        }
    if (!changed) break;
  }
  return cur.map(nm);
}

export interface DragOptions {
  mode: DragMode;
  /** Walk around 模式時繞過障礙物（D 才繞）。 */
  world?: RouteWorld | null;
  optimizeEntire?: boolean;
  /** Shove 模式：拖的線（段、轉角）推開別的東西（16-I）。 */
  shove?: { engine: ShoveEngine; stack: ShoveStack } | null;
}

/** 拖曳中的狀態：update(游標) 算出新的線。 */
export class DragSession {
  result: DragResult;
  private readonly walkers = new Map<DragLine, Walker>();

  constructor(
    readonly start: DragStart,
    private readonly opts: DragOptions,
  ) {
    this.result = this.compute(start.grab);
  }

  /** 拖的網路（畫底圖用）。 */
  get net(): string {
    const s = this.start;
    return s.kind === 'via' ? s.via.net ?? '' : s.line.net;
  }

  /** 拖曳中要藏起來的舊物件。 */
  get hidden(): Set<object> {
    const s = this.start;
    const out = new Set<object>();
    const lines = s.kind === 'via' ? s.lines : [s.line];
    for (const l of lines) for (const t of l.tracks) out.add(t.node);
    if (s.kind === 'via') out.add(s.via.node);
    return out;
  }

  update(cursor: Vec2): void {
    this.result = this.compute(cursor);
  }

  /** Shove：拖到的線當線頭推（回彈同佈線）；推不動時線停在上一個位置（推定）。 */
  private shove(r: DragResult): DragResult {
    const sh = this.opts.shove;
    if (!sh || this.start.kind === 'via' || r.lines.length !== 1) return r;
    const { line, pts } = r.lines[0]!;
    const head = { pts, width: line.width, net: line.net, line };
    const base = sh.stack.base(head);
    if (!sh.engine.headCollides(base, head)) return { ...r, shove: base };
    const res = sh.engine.shove(base, head);
    if (!res.ok) return this.result ?? { ...r, shove: base };
    sh.stack.push(res.state);
    return { ...r, shove: res.state };
  }

  /** 有沒有改到東西。 */
  get changed(): boolean {
    const r = this.result;
    if (r.shove && (r.shove.lines.size || r.shove.vias.size)) return true;
    if (r.via && !near(r.via.at, r.via.via.at, EPS)) return true;
    return r.lines.some(({ line, pts }) => pts.length !== line.pts.length || pts.some((p, i) => !near(p, line.pts[i]!, EPS)));
  }

  private walk(line: DragLine, pts: Vec2[]): Vec2[] {
    const world = this.opts.world;
    if (!world || this.opts.mode !== '45' || pts.length < 2) return pts;
    let w = this.walkers.get(line);
    if (!w) {
      const own = new Set<object>(line.tracks.map((t) => t.node));
      w = new Walker({ world, net: line.net, layer: line.layer, width: line.width, cluster: 'touch', skip: (o) => own.has(o.owner) });
      this.walkers.set(line, w);
    }
    const r = w.walk(pts, { smooth: false });
    return r.stuck ? pts : simplify(r.path.map(nm));
  }

  private optimize(line: DragLine, pts: Vec2[], keep: Vec2[]): Vec2[] {
    if (!this.opts.optimizeEntire || !keep.length) return pts;
    const w = this.walkers.get(line);
    return optimizeEntire(pts, keep, w ? (a, b) => w.clear(a, b) : undefined);
  }

  private compute(cursor: Vec2): DragResult {
    const s = this.start;
    const free = this.opts.mode === 'free';
    if (s.kind === 'via') {
      const at = nm(cursor);
      const lines = s.lines.map((line) => {
        let pts = free ? simplify([at, ...line.pts.slice(1)]) : dragViaLine45(line.pts, at);
        pts = this.walk(line, pts);
        return { line, pts };
      });
      return { lines, via: { via: s.via, at } };
    }
    const line = s.line;
    if (s.kind === 'corner') {
      const c = nm(cursor);
      let pts: Vec2[];
      if (free) {
        const q = [...line.pts];
        q[s.vertex] = c;
        pts = simplify(q);
      } else pts = dragCorner45(line.pts, s.vertex, c);
      if (this.opts.shove) return this.shove({ lines: [{ line, pts }] });
      pts = this.walk(line, pts);
      return { lines: [{ line, pts: this.optimize(line, pts, [c]) }] };
    }
    let pts = dragSegment45(line.pts, s.seg, s.grab, cursor);
    if (this.opts.shove) return this.shove({ lines: [{ line, pts }] });
    pts = this.walk(line, pts);
    // 拖的那一段：新位置上和原本平行的段（找不到時不整理）
    const A = line.pts[s.seg]!;
    const d = sub(line.pts[s.seg + 1]!, A);
    const nrm = { x: -d.y / len(d), y: d.x / len(d) };
    const off = dot(sub(cursor, s.grab), nrm);
    const keepSeg = pts.findIndex((p, i) => i > 0 && Math.abs(cross(sub(p, pts[i - 1]!), d)) < 1e-6 * len(d) * Math.max(1, len(sub(p, pts[i - 1]!))) && Math.abs(dot(sub(p, A), nrm) - off) < 1e-6);
    const keep = keepSeg > 0 ? [pts[keepSeg - 1]!, pts[keepSeg]!] : [];
    return { lines: [{ line, pts: this.optimize(line, pts, keep) }] };
  }
}

/** 寫回板子用的動作（要在交易裡呼叫）。 */
export interface DragOps {
  segment(a: Vec2, b: Vec2, width: number, layer: string, net: string): unknown;
  remove(node: Track['node']): void;
  moveVia(node: Via['node'], at: Vec2): void;
}

/** 固定：拖到的線整條刪掉重建，過孔移過去（uuid 不變，dvia）；Shove 推開的線與過孔一起寫回。 */
export function applyDrag(ops: DragOps, r: DragResult): void {
  for (const { line } of r.lines) for (const t of line.tracks) ops.remove(t.node);
  for (const { line, pts } of r.lines) for (let i = 1; i < pts.length; i++) ops.segment(pts[i - 1]!, pts[i]!, line.width, line.layer, line.net);
  if (r.via) ops.moveVia(r.via.via.node, r.via.at);
  if (r.shove) {
    for (const [l] of r.shove.lines) for (const t of l.tracks) ops.remove(t.node);
    for (const [l, pts] of r.shove.lines) for (let i = 1; i < pts.length; i++) ops.segment(pts[i - 1]!, pts[i]!, l.width, l.layer, l.net);
    for (const [v, at] of r.shove.vias) ops.moveVia(v.node, at);
  }
}
