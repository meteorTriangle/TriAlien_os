// 佈線的障礙物模型（16-A2）：別的網路的焊盤、走線、過孔、銅層圖形、板框、禁止區，各自加上要求的間距，
// 放進按層分格的索引（沿用 DRC 的片段與距離：drc/spatial.ts）。線頭的每一段、過孔都拿來問「碰到誰、差多少」。
// 覆銅填充不算（rec-pcb59 zhl：Highlight collisions 穿過別的網路的覆銅不標示、點擊照放，覆銅也不重新填；16-B4 更正）。
// 間距照 DRC 的順序（D15-18）：焊盤／封裝的本地間距 ＞ 兩邊網路類別較大者 ＞ Board Setup 最小值；
// 差動對的 P、N 之間用類別的 diff_pair_gap；板框用 Board Setup 的 copper edge clearance、以中心線計算；禁止區（tracks／vias
// not_allowed）碰到就算。自訂規則（.kicad_dru）還沒有接（推定與 DRC 相同，之後要錄）。
import { placeGraphic, type BoardGraphic, type BoardShape, type SList, type Vec2 } from '@webos/eda-core';
import type { Geom } from '@webos/geom';
import { DRC_EPSILON } from './drc/check-clearance';
import { viaSpan } from './route';
import { NetClasses } from './drc/netclass';
import { boardRules } from './drc/rules';
import { ShapeGrid, graphicPieces, makeShape, padPieces, shapeDist, trackPieces, type DShape, type Piece } from './drc/spatial';

export type ObstacleKind = 'pad' | 'track' | 'via' | 'shape' | 'edge' | 'keepout';

/** 一個障礙物片段。`local` 是它自己的本地間距（焊盤、封裝）；`blocks` 只對禁止區有意義。 */
export interface Obstacle extends DShape {
  okind: ObstacleKind;
  local?: { value: number; source: string };
  /** 禁止區擋的是走線、過孔還是兩者。 */
  blocks?: { tracks: boolean; vias: boolean };
}

/** 一個碰撞：線頭（或過孔）與障礙物的距離小於要求的間距。 */
export interface Collision {
  obstacle: Obstacle;
  /** 要求的間距與來源（訊息面板「(from …)」的寫法）。 */
  need: number;
  source: string;
  /** 實際距離（重疊為 ≤ 0）。 */
  dist: number;
}

const numArg = (n: SList | undefined): number | undefined => {
  const v = Number(n?.argText(0));
  return n && Number.isFinite(v) ? v : undefined;
};

/** 同一對差動對的兩條網路：名稱只差結尾的 P／N 或 +／-（與 DRC 相同）。 */
export function coupledNets(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 2 || a.slice(0, -1) !== b.slice(0, -1)) return false;
  const e = a.slice(-1) + b.slice(-1);
  return e === 'PN' || e === 'NP' || e === '+-' || e === '-+';
}

/** 走線、過孔的形狀：膠囊（a–b 外擴 r）。 */
export function capsule(a: Vec2, b: Vec2, r: number): Piece {
  return a.x === b.x && a.y === b.y ? { pts: [a], r } : { pts: [a, b], r };
}

export class RouteWorld {
  private readonly grid = new ShapeGrid(2);
  private readonly netclasses: NetClasses;
  private readonly minClearance: number;
  private readonly edgeClearance: number;
  /** 所有障礙物裡最大的間距要求（查索引時外擴這麼多）。 */
  readonly maxClearance: number;
  readonly obstacles: Obstacle[] = [];
  private readonly byOwner = new Map<SList, Obstacle[]>();

  constructor(
    readonly board: BoardShape,
    project: unknown,
    geom?: Geom,
  ) {
    this.netclasses = new NetClasses(project);
    const rules = boardRules(project);
    this.minClearance = rules.minClearance;
    this.edgeClearance = rules.edgeClearance;
    let max = Math.max(this.minClearance, this.edgeClearance, this.netclasses.default.clearance ?? 0);
    for (const c of this.netclasses.classes.values()) max = Math.max(max, c.clearance ?? 0);
    const add = (o: Obstacle): void => {
      this.obstacles.push(o);
      this.grid.add(o);
      const a = this.byOwner.get(o.owner);
      if (a) a.push(o);
      else this.byOwner.set(o.owner, [o]);
      if (o.local) max = Math.max(max, o.local.value);
    };
    const shape = (owner: SList, net: string, layer: string, okind: ObstacleKind, p: Piece): Obstacle => {
      const kind = okind === 'keepout' ? 'zone' : okind;
      return Object.assign(makeShape(owner, net, layer, kind, p), { okind });
    };
    for (const f of board.footprints) {
      const fpClr = numArg(f.shape.node?.child('clearance'));
      for (const p of f.pads) {
        if (p.copperLayers.length === 0) continue;
        const d = p.pad.drill;
        // 沒有銅的 NPTH（銅不比孔大）：只有孔，孔對走線的間距另外處理（推定，之後的段落）
        if (p.pad.type === 'np_thru_hole' && d && p.geometry.size.x <= Math.max(d.x, d.y || d.x) + 1e-9 && p.geometry.size.y <= Math.max(d.x, d.y || d.x) + 1e-9) continue;
        const pv = numArg(p.pad.node.child('clearance'));
        const local = pv !== undefined ? { value: pv, source: 'pad' } : fpClr !== undefined ? { value: fpClr, source: `footprint ${f.reference}` } : undefined;
        let pieces: Piece[];
        try {
          pieces = padPieces(p, geom as Geom);
        } catch {
          // 自訂與梯形焊盤要 Geom：沒有時用外接矩形（推定，只在 Geom 還沒載入時）
          const g = p.geometry;
          const h = Math.hypot(g.size.x, g.size.y) / 2;
          pieces = [{ pts: [{ x: g.at.x - h, y: g.at.y - h }, { x: g.at.x + h, y: g.at.y - h }, { x: g.at.x + h, y: g.at.y + h }, { x: g.at.x - h, y: g.at.y + h }], r: 0 }];
        }
        for (const l of p.copperLayers)
          for (const pc of pieces) {
            const s = shape(p.pad.node, p.net ?? '', l, 'pad', pc);
            s.fp = f.shape.node;
            s.num = p.pad.number;
            if (local) s.local = local;
            add(s);
          }
      }
      // 封裝內的銅層圖形
      for (const g of f.shape.graphics) {
        if (!g.layer.endsWith('.Cu') || g.kind === 'text') continue;
        const pg = placeGraphic(g, f.at, f.angle);
        for (const pc of graphicPieces(pg)) add(Object.assign(shape(g.node, '', g.layer, 'shape', pc), { fp: f.shape.node }));
      }
    }
    for (const t of board.tracks) for (const pc of trackPieces(t)) add(shape(t.node, t.net ?? '', t.layer, 'track', pc));
    for (const v of board.vias) {
      const layers = viaSpan(v, board.copperLayers);
      for (const l of layers) add(shape(v.node, v.net ?? '', l, 'via', { pts: [v.at], r: v.size / 2 }));
    }
    for (const z of board.zones) {
      if (z.keepout) {
        const kp = z.node.child('keepout');
        const blocks = { tracks: kp?.child('tracks')?.argText(0) === 'not_allowed', vias: kp?.child('vias')?.argText(0) === 'not_allowed' };
        if (!blocks.tracks && !blocks.vias) continue;
        for (const l of expandLayers(z.layers, board.copperLayers)) {
          const s = shape(z.node, '', l, 'keepout', { pts: z.outline, r: 0 });
          s.blocks = blocks;
          add(s);
        }
      }
      // 覆銅填充不是佈線的障礙物（rec-pcb59）
    }
    for (const g of board.graphics) {
      if (g.kind === 'text') continue;
      if (g.layer.endsWith('.Cu')) for (const pc of graphicPieces(g)) add(shape(g.node, '', g.layer, 'shape', pc));
    }
    // 板框：Edge.Cuts 的中心線，每一個銅層都是障礙
    const edges: BoardGraphic[] = board.graphics.filter((g) => g.layer === 'Edge.Cuts');
    for (const f of board.footprints) for (const g of f.shape.graphics) if (g.layer === 'Edge.Cuts') edges.push(placeGraphic(g, f.at, f.angle));
    for (const g of edges)
      for (const pc of graphicPieces(g))
        for (const l of board.copperLayers) add(shape(g.node, '', l, 'edge', { ...pc, r: 0 }));
    this.maxClearance = max;
  }

  /** 一個物件在某一層的所有片段（畫碰撞標示用）。 */
  piecesOf(owner: SList, layer: string): Obstacle[] {
    return (this.byOwner.get(owner) ?? []).filter((o) => o.layer === layer);
  }

  /** 網路類別的間距（與提供它的類別）。 */
  netClearance(net: string): { value: number; cls: string } {
    const f = this.netclasses.field(net || undefined, 'clearance');
    return { value: f?.value ?? 0, cls: f?.cls.name ?? 'Default' };
  }

  /** 這條網路的線頭與障礙物之間要求的間距。 */
  need(net: string, o: Obstacle): { value: number; source: string } {
    if (o.okind === 'edge') return { value: this.edgeClearance, source: 'board setup' };
    if (o.okind === 'keepout') return { value: 0, source: 'rule area' };
    let n: { value: number; source: string };
    if (o.local) n = o.local;
    else {
      const x = this.netClearance(net);
      const y = this.netClearance(o.net);
      n = y.value > x.value || (y.value === x.value && y.cls > x.cls) ? { value: y.value, source: `netclass '${y.cls}'` } : { value: x.value, source: `netclass '${x.cls}'` };
      if (net && o.net && coupledNets(net, o.net)) {
        const cls = this.netclasses.field(net, 'clearance')?.cls;
        const g = cls?.diffPairGap;
        if (cls && g !== undefined && g < (cls.clearance ?? 0)) n = { value: g, source: `netclass '${cls.name}' (diff pair)` };
      }
    }
    if (this.minClearance > n.value) n = { value: this.minClearance, source: 'board minimum clearance' };
    return n;
  }

  /**
   * 形狀 `p`（在 `layer` 上、屬於 `net`）碰到的障礙物：同網路的不算；沒有網路的線頭碰到沒有網路的走線、過孔不算，其他都算（sameNet）。
   * `what` 是走線還是過孔（禁止區分開擋）。`skip` 排除特定物件（例如起點那條要切開的走線）。
   */
  hits(p: Piece, layer: string, net: string, what: 'track' | 'via' = 'track', skip?: (o: Obstacle) => boolean): Collision[] {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const q of p.pts) {
      minX = Math.min(minX, q.x);
      minY = Math.min(minY, q.y);
      maxX = Math.max(maxX, q.x);
      maxY = Math.max(maxY, q.y);
    }
    const m = p.r + this.maxClearance;
    const best = new Map<SList, Collision>();
    for (const o of this.grid.near(layer, minX - m, minY - m, maxX + m, maxY + m) as Set<Obstacle>) {
      if (sameNet(net, o)) continue;
      if (o.okind === 'keepout' && !(what === 'track' ? o.blocks?.tracks : o.blocks?.vias)) continue;
      if (skip?.(o)) continue;
      const nd = this.need(net, o);
      const d = shapeDist(p, o, nd.value + 0.01);
      const hit = o.okind === 'keepout' ? d <= 0 : d < nd.value - DRC_EPSILON;
      if (!hit) continue;
      const prev = best.get(o.owner);
      if (!prev || d < prev.dist) best.set(o.owner, { obstacle: o, need: nd.value, source: nd.source, dist: d });
    }
    return [...best.values()];
  }

  /**
   * 範圍內（外框相交）會擋住這條網路的障礙物：同網路的不算、禁止區只算擋 `what` 的、`skip` 排除的不算（繞線用）。
   */
  near(layer: string, net: string, minX: number, minY: number, maxX: number, maxY: number, what: 'track' | 'via' = 'track', skip?: (o: Obstacle) => boolean): Obstacle[] {
    const m = this.maxClearance;
    const out: Obstacle[] = [];
    for (const o of this.grid.near(layer, minX - m, minY - m, maxX + m, maxY + m) as Set<Obstacle>) {
      if (sameNet(net, o)) continue;
      if (o.okind === 'keepout' && !(what === 'track' ? o.blocks?.tracks : o.blocks?.vias)) continue;
      if (skip?.(o)) continue;
      out.push(o);
    }
    return out;
  }

  /** 一段走線（a–b，寬 width）的碰撞。 */
  segmentHits(a: Vec2, b: Vec2, width: number, layer: string, net: string, skip?: (o: Obstacle) => boolean): Collision[] {
    return this.hits(capsule(a, b, width / 2), layer, net, 'track', skip);
  }

  /** 過孔（直徑 diameter，跨 layers）的碰撞。 */
  viaHits(at: Vec2, diameter: number, layers: readonly string[], net: string, skip?: (o: Obstacle) => boolean): Collision[] {
    const out: Collision[] = [];
    const seen = new Set<SList>();
    for (const l of layers)
      for (const c of this.hits({ pts: [at], r: diameter / 2 }, l, net, 'via', skip))
        if (!seen.has(c.obstacle.owner)) {
          seen.add(c.obstacle.owner);
          out.push(c);
        }
    return out;
  }
}

/**
 * 同網路（不是障礙物）。沒有網路的線頭碰到別的東西都算（推定），但沒有網路的走線與過孔不算：rec-pcb61 keep 第二條沒有網路
 * 的線（90° 模式）照樣穿過第一條沒有網路的線放下。
 */
function sameNet(net: string, o: Obstacle): boolean {
  if (net) return o.net === net;
  return !o.net && (o.okind === 'track' || o.okind === 'via');
}

function expandLayers(layers: readonly string[], copper: readonly string[]): string[] {
  const out = new Set<string>();
  for (const l of layers) {
    if (l === '*.Cu') copper.forEach((c) => out.add(c));
    else if (l === 'F&B.Cu') ['F.Cu', 'B.Cu'].forEach((c) => out.add(c));
    else if (l.endsWith('.Cu')) out.add(l);
  }
  return [...out];
}
