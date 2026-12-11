// 選取連線（U）、取消佈線（Back、Unroute Selected）、刪除整條（Shift+Del）、切斷走線（Break Track）——16-G，
// 依 KiCad 10.0.8 的實測歸納（rec-pcb65，只看輸出）。
//
// 連接：走線的端點落在另一個物件的形狀裡（同層的走線、跨過該層的過孔、在該層的焊盤）就相連；Select/Expand Connection 的
// 說明是「expands an existing selection to junctions, pads, or entire connections」，分三段：
//  1. 沿著走線串走到交叉點為止：端點上有焊盤、過孔、或兩條以上別的走線就停（useg：N1 三段共線全選；uvia1：N3 的兩段 F.Cu
//     走到過孔停，過孔不選）
//  2. 經過過孔（過孔也選）、走到焊盤為止（uvia2：N3 整條含過孔）
//  3. 經過焊盤、整個連通的銅（推定；錄製的板子上第三次和第二次一樣）
// 從焊盤或封裝開始時，從那些焊盤出發（焊盤本身不留在選取裡，推定）。
import { arcToPolyline, padContainsPoint, pointSegmentDistance, type BoardShape, type PlacedPad, type SList, type Track, type Vec2, type Via } from '@webos/eda-core';
import { viaSpan } from '@webos/pcb-core';
import type { RouteOps } from './route-tool';

/** 選取的物件（main 的 Pickable、重播的選取都符合）。 */
export interface ConnRef {
  node: SList;
  kind: string;
}

type Item = { k: 'track'; t: Track } | { k: 'via'; v: Via } | { k: 'pad'; p: PlacedPad };

const EPS = 1e-6;

function trackDist(p: Vec2, t: Track): number {
  if (t.kind !== 'arc' || !t.mid) return pointSegmentDistance(p, t.start, t.end);
  const pts = arcToPolyline({ start: t.start, mid: t.mid, end: t.end }, 0.001);
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, pointSegmentDistance(p, pts[i]!, pts[i + 1]!));
  return d;
}

const near = (a: Vec2, b: Vec2, r: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= r + EPS;

/** 板上的連接關係（同網路與否都算：Cleanup 的「接到不同網路」也用它）。 */
export class CopperGraph {
  private readonly pads: PlacedPad[];
  constructor(readonly board: BoardShape) {
    this.pads = board.footprints.flatMap((f) => f.pads).filter((p) => p.copperLayers.length > 0);
  }

  /** 端點 e（走線 t 的）上的物件，不含 t。 */
  atEnd(t: Track, e: Vec2): Item[] {
    const out: Item[] = [];
    for (const p of this.pads) if (p.copperLayers.includes(t.layer) && padContainsPoint(p.geometry, e)) out.push({ k: 'pad', p });
    for (const v of this.board.vias) if (viaSpan(v, this.board.copperLayers).includes(t.layer) && near(e, v.at, v.size / 2)) out.push({ k: 'via', v });
    for (const u of this.board.tracks) {
      if (u === t || u.layer !== t.layer) continue;
      if (trackDist(e, u) <= u.width / 2 + EPS) out.push({ k: 'track', t: u });
    }
    return out;
  }

  /** 和走線相連的物件：它的端點落在別的物件上，或別的走線的端點落在它上面。 */
  ofTrack(t: Track): Item[] {
    const out = [...this.atEnd(t, t.start), ...this.atEnd(t, t.end)];
    for (const u of this.board.tracks) {
      if (u === t || u.layer !== t.layer) continue;
      if ([u.start, u.end].some((e) => trackDist(e, t) <= t.width / 2 + EPS)) out.push({ k: 'track', t: u });
    }
    return out;
  }

  /** 端點落在過孔上、在它跨過的層上的走線。 */
  ofVia(v: Via): Track[] {
    const span = viaSpan(v, this.board.copperLayers);
    return this.board.tracks.filter((t) => span.includes(t.layer) && [t.start, t.end].some((e) => near(e, v.at, v.size / 2)));
  }

  /** 端點落在焊盤上（焊盤的銅層上）的走線。 */
  ofPad(p: PlacedPad): Track[] {
    return this.board.tracks.filter((t) => p.copperLayers.includes(t.layer) && [t.start, t.end].some((e) => padContainsPoint(p.geometry, e)));
  }

  /** 選取對應的板上物件（封裝＝它的焊盤）。 */
  resolve(items: readonly ConnRef[]): Item[] {
    const out: Item[] = [];
    for (const it of items) {
      const t = this.board.tracks.find((x) => x.node === it.node);
      if (t) {
        out.push({ k: 'track', t });
        continue;
      }
      const v = this.board.vias.find((x) => x.node === it.node);
      if (v) {
        out.push({ k: 'via', v });
        continue;
      }
      const p = this.pads.find((x) => x.pad.node === it.node);
      if (p) {
        out.push({ k: 'pad', p });
        continue;
      }
      const f = this.board.footprints.find((x) => x.shape.node === it.node);
      for (const pp of f?.pads ?? []) if (pp.copperLayers.length) out.push({ k: 'pad', p: pp });
    }
    return out;
  }
}

/**
 * 第 stage 段連到的走線與過孔（節點，依板上的順序），含選取裡本來的走線與過孔。
 */
export function connectedCopper(board: BoardShape, items: readonly ConnRef[], stage: 1 | 2 | 3, graph = new CopperGraph(board)): SList[] {
  const start = graph.resolve(items);
  const tracks = new Set<Track>();
  const vias = new Set<Via>();
  const pads = new Set<PlacedPad>();
  if (stage === 1) {
    // 沿著串走：從走線的兩端出發；從過孔、焊盤出發時是接在上面的走線、從另一端繼續
    const queue: { t: Track; from?: Vec2 }[] = [];
    for (const it of start) {
      if (it.k === 'track') queue.push({ t: it.t });
      else if (it.k === 'via') {
        vias.add(it.v);
        for (const t of graph.ofVia(it.v)) queue.push({ t, from: near(t.start, it.v.at, it.v.size / 2) ? t.start : t.end });
      } else for (const t of graph.ofPad(it.p)) queue.push({ t, from: padContainsPoint(it.p.geometry, t.start) ? t.start : t.end });
    }
    while (queue.length) {
      const { t, from } = queue.shift()!;
      if (tracks.has(t)) continue;
      tracks.add(t);
      for (const e of [t.start, t.end]) {
        if (from && near(e, from, EPS)) continue;
        const here = graph.atEnd(t, e);
        if (here.some((x) => x.k !== 'track') || here.length !== 1) continue;
        const u = (here[0] as { k: 'track'; t: Track }).t;
        const ue = near(u.start, e, Math.max(t.width, u.width) / 2) ? u.start : near(u.end, e, Math.max(t.width, u.width) / 2) ? u.end : undefined;
        // 接到別的走線中間（T 字）＝交叉點
        if (!ue) continue;
        // 對方那一端也只有這一條
        if (graph.atEnd(u, ue).length !== 1) continue;
        queue.push({ t: u, from: ue });
      }
    }
  } else {
    const queue: Item[] = [...start];
    const seenStart = new Set(start.filter((x) => x.k === 'pad').map((x) => (x as { p: PlacedPad }).p));
    while (queue.length) {
      const it = queue.shift()!;
      if (it.k === 'track') {
        if (tracks.has(it.t)) continue;
        tracks.add(it.t);
        for (const n of graph.ofTrack(it.t)) if (n.k !== 'pad' || stage === 3) queue.push(n);
      } else if (it.k === 'via') {
        if (vias.has(it.v)) continue;
        vias.add(it.v);
        for (const t of graph.ofVia(it.v)) queue.push({ k: 'track', t });
      } else {
        if (pads.has(it.p)) continue;
        if (stage !== 3 && !seenStart.has(it.p)) continue;
        pads.add(it.p);
        for (const t of graph.ofPad(it.p)) queue.push({ k: 'track', t });
      }
    }
  }
  const out = new Set<SList>([...tracks].map((t) => t.node));
  for (const v of vias) out.add(v.node);
  return [...board.tracks, ...board.vias].sort((a, b) => a.seq - b.seq).map((x) => x.node).filter((n) => out.has(n));
}

/** U（Select/Expand Connection）：從第一段開始，選取沒有變多時換下一段（useg u2、uvia2）。 */
export function expandConnection(board: BoardShape, items: readonly ConnRef[]): SList[] {
  const graph = new CopperGraph(board);
  const cur = new Set(graph.resolve(items).flatMap((x) => (x.k === 'track' ? [x.t.node] : x.k === 'via' ? [x.v.node] : [])));
  let last: SList[] = [...cur];
  for (const stage of [1, 2, 3] as const) {
    last = connectedCopper(board, items, stage, graph);
    if (last.some((n) => !cur.has(n))) return last;
  }
  return last;
}

/** Unroute Selected：選取的物件經過過孔、到焊盤為止的走線與過孔（unsel、unselv、unfp）。 */
export function unrouteSelection(board: BoardShape, items: readonly ConnRef[]): SList[] {
  return connectedCopper(board, items, 2);
}

/** Shift+Del（Delete Full Track）：第一段（到交叉點、過孔、焊盤為止）的走線，連同選取的過孔（delfull、delfull1）。 */
export function fullTrackSelection(board: BoardShape, items: readonly ConnRef[]): SList[] {
  return connectedCopper(board, items, 1);
}

/** Back（Unroute Segment）：只刪選取的走線與過孔（back、backvia）。 */
export function selectedCopper(board: BoardShape, items: readonly ConnRef[]): SList[] {
  const set = new Set(items.map((i) => i.node));
  return [...board.tracks, ...board.vias].filter((x) => set.has(x.node)).map((x) => x.node);
}

/**
 * Break Track：游標（已吸附格點）下的線段在游標處切成兩段（rec-pcb65 brk：(98,94)-(103,94) 在 101 切成 (98,94)-(101,94)
 * 與 (101,94)-(103,94)；原本的 uuid 留給後一段，前一段是新的）。點在端點、在過孔上（brkv）、不在線段上時不動。
 * 游標不在中心線上時切在投影點（推定）。
 */
export function breakPoint(board: BoardShape, p: Vec2, layer?: string): { track: Track; at: Vec2 } | undefined {
  const onVia = board.vias.some((v) => near(p, v.at, v.size / 2));
  if (onVia) return undefined;
  const hits = board.tracks.filter((t) => t.kind === 'segment' && pointSegmentDistance(p, t.start, t.end) <= t.width / 2 + EPS);
  const t = hits.find((x) => x.layer === layer) ?? hits[0];
  if (!t) return undefined;
  const dx = t.end.x - t.start.x;
  const dy = t.end.y - t.start.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < EPS) return undefined;
  const u = ((p.x - t.start.x) * dx + (p.y - t.start.y) * dy) / l2;
  const at = { x: Math.round((t.start.x + dx * u) * 1e6) / 1e6, y: Math.round((t.start.y + dy * u) * 1e6) / 1e6 };
  if (near(at, t.start, EPS) || near(at, t.end, EPS) || u <= 0 || u >= 1) return undefined;
  return { track: t, at };
}

/** 切開：原本的走線從切點開始（保留 uuid），前一段是新的（要在交易裡呼叫）。 */
export function breakTrackOps(ops: RouteOps, hit: { track: Track; at: Vec2 }): void {
  const t = hit.track;
  ops.setEnd(t.node, 'start', hit.at);
  ops.segment(t.start, hit.at, t.width, t.layer, t.net ?? '');
}
