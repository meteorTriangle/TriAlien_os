import type { Vec2 } from '../geom/vec';
import { arcToPolyline } from '../geom/arc';
import { padOutline } from '../geom/pad';
import { EdgeIndex, circlePolygon, pointPolygonDistance, segmentPolygonDistance, segmentSegmentDistance } from '../geom/polygon';
import type { BoardShape } from '../extract/board';
import { copperish } from '../extract/footprint';
import { UnionFind } from './union-find';

/** `shape`：板上帶 net 的銅層圖形（`gr_line`／`gr_rect`／`gr_poly`…）。 */
export type CopperKind = 'pad' | 'track' | 'via' | 'zone' | 'shape';

export interface CopperItemRef {
  kind: CopperKind;
  /** 在 `BoardShape` 對應陣列（pads 為封裝內順序的全域編號；shape 為 `graphics`）的索引。 */
  index: number;
  /** 焊盤：`REF.PAD`；其他：uuid（若有）。 */
  id: string;
  /** 銅區：這個項目是哪一層、第幾塊填充多邊形（同一塊銅區的每一塊填充各自是獨立的銅箔）。 */
  layer?: string;
  fill?: number;
}

export interface CopperIsland {
  net: string;
  items: CopperItemRef[];
  /** 此島內的焊盤（`REF.PAD`）。 */
  pads: string[];
  /** 包含的銅層。 */
  layers: string[];
}

/** 飛線的一端：項目（焊盤 `REF.PAD`、走線／過孔／銅區的 uuid）、板座標與該項目在檔案中的 uuid。 */
export interface RatsnestEnd {
  id: string;
  at: Vec2;
  uuid?: string;
}

export interface RatsnestEdge {
  net: string;
  from: RatsnestEnd;
  to: RatsnestEnd;
  length: number;
}

export interface PcbConnectivity {
  /** 每個 net 的銅箔島（只含有 net 的物件）。 */
  islands: CopperIsland[];
  byNet: Map<string, CopperIsland[]>;
  /**
   * 飛線：同一個 net 內的銅箔島（含只有走線或過孔、沒有焊盤的島；但不含只由單一塊銅區填充構成的孤島）為節點，
   * 以各島最近的錨點（焊盤中心、走線端點、過孔中心、銅區填充的頂點）連成的最小生成樹。
   * 與 kicad-cli 的 DRC `unconnected_items` 逐條對照過（見 oracle.test.ts）。
   */
  unconnected: RatsnestEdge[];
  /** 焊盤 `REF.PAD` → 所在島在 `islands` 的索引。 */
  padIsland: Map<string, number>;
  stats: { items: number; nets: number; islands: number; unconnected: number };
}

export interface PcbConnectivityOptions {
  /** 接觸容差（mm），預設 0.001。 */
  tolerance?: number;
  /** 圓弧近似的最大偏差（mm），預設 0.005。 */
  arcDeviation?: number;
  /** 只算這些網路（佈線時的飛線只要一個網路；物件的 index 仍是整塊板上的）。 */
  nets?: ReadonlySet<string>;
}

interface Shape {
  item: number;
  layer: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** 銅區填充（連接判斷與一般銅箔不同）。 */
  zone?: boolean;
  /** 線段／圓：a、b、r；多邊形：pts */
  a?: Vec2;
  b?: Vec2;
  r?: number;
  pts?: Vec2[];
}

function touches(s: Shape, t: Shape, eps: number): boolean {
  if (s.minX > t.maxX + eps || t.minX > s.maxX + eps || s.minY > t.maxY + eps || t.minY > s.maxY + eps) return false;
  if (s.pts && t.pts) return polyPoly(s.pts, t.pts, eps);
  if (s.pts) return segPoly(t, s.pts, eps);
  if (t.pts) return segPoly(s, t.pts, eps);
  return segmentSegmentDistance(s.a!, s.b!, t.a!, t.b!) - s.r! - t.r! <= eps;
}

function segPoly(s: Shape, pts: readonly Vec2[], eps: number): boolean {
  const d = s.a === s.b || (s.a!.x === s.b!.x && s.a!.y === s.b!.y) ? pointPolygonDistance(s.a!, pts) : segmentPolygonDistance(s.a!, s.b!, pts);
  return d - s.r! <= eps;
}

/** 兩多邊形（外輪廓）是否接觸；先用頂點測包含，再測邊。 */
function polyPoly(p: readonly Vec2[], q: readonly Vec2[], eps: number): boolean {
  const [small, large] = p.length <= q.length ? [p, q] : [q, p];
  let sMinX = Infinity;
  let sMaxX = -Infinity;
  let sMinY = Infinity;
  let sMaxY = -Infinity;
  for (const v of small) {
    if (v.x < sMinX) sMinX = v.x;
    if (v.x > sMaxX) sMaxX = v.x;
    if (v.y < sMinY) sMinY = v.y;
    if (v.y > sMaxY) sMaxY = v.y;
  }
  if (pointPolygonDistance(small[0]!, large) <= eps) return true;
  if (pointPolygonDistance(large[0]!, small) <= eps) return true;
  for (let i = 0, j = small.length - 1; i < small.length; j = i++) {
    const a = small[j]!;
    const b = small[i]!;
    for (let k = 0, l = large.length - 1; k < large.length; l = k++) {
      const c = large[l]!;
      const d = large[k]!;
      if ((c.x < sMinX - eps && d.x < sMinX - eps) || (c.x > sMaxX + eps && d.x > sMaxX + eps) || (c.y < sMinY - eps && d.y < sMinY - eps) || (c.y > sMaxY + eps && d.y > sMaxY + eps)) continue;
      if (segmentSegmentDistance(a, b, c, d) <= eps) return true;
    }
  }
  return false;
}

/** 大物件 b（有邊索引）與 s 是否接觸。 */
function touchesBig(b: Shape, idx: EdgeIndex, s: Shape, eps: number): boolean {
  if (s.minX > b.maxX + eps || b.minX > s.maxX + eps || s.minY > b.maxY + eps || b.minY > s.maxY + eps) return false;
  if (s.pts) {
    if (idx.contains(s.pts[0]!)) return true;
    if (pointPolygonDistance(b.pts![0]!, s.pts) <= eps) return true;
    // 逐邊只看附近的邊（兩個大多邊形互比時不會變成「邊數 × 邊數」）
    const n = s.pts.length;
    for (let i = 0; i < n; i++) {
      const p = s.pts[i]!;
      const q = s.pts[(i + 1) % n]!;
      for (const [c, d] of idx.near(Math.min(p.x, q.x) - eps, Math.min(p.y, q.y) - eps, Math.max(p.x, q.x) + eps, Math.max(p.y, q.y) + eps)) if (segmentSegmentDistance(p, q, c, d) <= eps) return true;
    }
    return false;
  }
  if (idx.contains(s.a!)) return true;
  for (const [c, d] of idx.near(s.minX - eps, s.minY - eps, s.maxX + eps, s.maxY + eps)) if (segmentSegmentDistance(s.a!, s.b!, c, d) - s.r! <= eps) return true;
  return false;
}

const polyShape = (item: number, layer: string, pts: Vec2[], zone = false): Shape => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { item, layer, minX, minY, maxX, maxY, pts, zone };
};

const segShape = (item: number, layer: string, a: Vec2, b: Vec2, r: number): Shape => ({
  item,
  layer,
  minX: Math.min(a.x, b.x) - r,
  minY: Math.min(a.y, b.y) - r,
  maxX: Math.max(a.x, b.x) + r,
  maxY: Math.max(a.y, b.y) + r,
  a,
  b,
  r,
});

/** 計算 PCB 銅箔連通性：同 net、同層、相互接觸的銅物件（焊盤、導線、過孔、銅區填充）屬於同一個島。 */
/** 一塊銅區填充多邊形作為飛線端點時最多取幾個頂點。 */
const MAX_ANCHORS_PER_FILL = 32;

export function buildPcbConnectivity(board: BoardShape, opts: PcbConnectivityOptions = {}): PcbConnectivity {
  const eps = opts.tolerance ?? 0.001;
  const arcDev = opts.arcDeviation ?? 0.005;
  const stack = board.copperLayers;
  const only = opts.nets;
  const skip = (net: string | undefined): boolean => !net || (!!only && !only.has(net));

  // 物件表：依 net 分組
  interface Item {
    kind: CopperKind;
    index: number;
    id: string;
    net: string;
    layers: Set<string>;
    at: Vec2;
    isPad: boolean;
    layer?: string;
    fill?: number;
    uuid?: string;
    /** 飛線的候選端點。 */
    anchors: Vec2[];
    /** 走線、過孔在檔案中的順序。 */
    seq?: number;
  }
  const items: Item[] = [];
  const shapesByNet = new Map<string, Shape[]>();
  const add = (net: string, s: Shape): void => {
    let a = shapesByNet.get(net);
    if (!a) shapesByNet.set(net, (a = []));
    a.push(s);
  };

  let padIndex = 0;
  for (const fp of board.footprints) {
    for (const p of fp.pads) {
      const idx = padIndex++;
      const net = p.net;
      if (skip(net) || !net || p.copperLayers.length === 0) continue;
      const id = items.length;
      items.push({ kind: 'pad', index: idx, id: `${fp.reference}.${p.pad.number}`, net, layers: new Set(p.copperLayers), at: p.geometry.at, isPad: true, uuid: p.pad.uuid, anchors: [p.geometry.at] });
      const polys = padOutline(p.geometry, 24);
      for (const layer of p.copperLayers) for (const poly of polys) add(net, polyShape(id, layer, poly));
    }
  }
  board.tracks.forEach((t, index) => {
    if (skip(t.net) || !t.net) return;
    const id = items.length;
    items.push({ kind: 'track', index, id: t.uuid ?? `track${index}`, net: t.net, layers: new Set([t.layer]), at: t.start, isPad: false, uuid: t.uuid, anchors: [t.start, t.end], seq: t.seq });
    const r = t.width / 2;
    if (t.kind === 'arc' && t.mid) {
      const pl = arcToPolyline({ start: t.start, mid: t.mid, end: t.end }, arcDev);
      for (let i = 0; i + 1 < pl.length; i++) add(t.net, segShape(id, t.layer, pl[i]!, pl[i + 1]!, r));
    } else add(t.net, segShape(id, t.layer, t.start, t.end, r));
  });
  board.vias.forEach((v, index) => {
    if (skip(v.net) || !v.net) return;
    const id = items.length;
    const i0 = stack.indexOf(v.layers[0]);
    const i1 = stack.indexOf(v.layers[1]);
    const span = i0 < 0 || i1 < 0 ? stack : stack.slice(Math.min(i0, i1), Math.max(i0, i1) + 1);
    // 通孔涵蓋全部銅層
    const layers = v.type === 'through' ? stack : span;
    items.push({ kind: 'via', index, id: v.uuid ?? `via${index}`, net: v.net, layers: new Set(layers), at: v.at, isPad: false, uuid: v.uuid, anchors: [v.at], seq: v.seq });
    for (const l of layers) add(v.net, segShape(id, l, v.at, v.at, v.size / 2));
  });
  // 板上帶 net 的銅層圖形（KiCad 7+）：與走線一樣是導體。填滿的圖形是多邊形，外框以線寬加粗。
  board.graphics.forEach((g, index) => {
    const net = g.net;
    if (skip(net) || !net || !copperish(g.layer) || g.kind === 'text') return;
    const r = g.stroke.width / 2;
    let outline: Vec2[];
    let closed = true;
    switch (g.kind) {
      case 'line':
        outline = [g.start, g.end];
        closed = false;
        break;
      case 'arc':
        outline = arcToPolyline({ start: g.start, mid: g.mid, end: g.end }, arcDev);
        closed = false;
        break;
      case 'bezier':
        outline = g.pts;
        closed = false;
        break;
      case 'rect':
        outline = [g.start, { x: g.end.x, y: g.start.y }, g.end, { x: g.start.x, y: g.end.y }];
        break;
      case 'circle':
        outline = circlePolygon(g.center, Math.hypot(g.end.x - g.center.x, g.end.y - g.center.y), 48);
        break;
      case 'poly':
        outline = g.pts;
        break;
    }
    if (outline.length === 0) return;
    const id = items.length;
    const anchors = g.kind === 'line' || g.kind === 'arc' ? [g.start, g.end] : [outline[0]!];
    items.push({ kind: 'shape', index, id: g.uuid ?? `shape${index}`, net, layers: new Set([g.layer]), at: outline[0]!, isPad: false, uuid: g.uuid, anchors });
    if (closed && g.fill !== 'none' && outline.length >= 3) add(net, polyShape(id, g.layer, outline));
    const n = closed ? outline.length : outline.length - 1;
    for (let i = 0; i < n; i++) add(net, segShape(id, g.layer, outline[i]!, outline[(i + 1) % outline.length]!, r));
    if (outline.length === 1) add(net, segShape(id, g.layer, outline[0]!, outline[0]!, r));
  });
  // KiCad 以「每一塊填充多邊形」為一個連通單元（不是整塊銅區或整層），且與焊盤／走線只看銅箔形狀是否重疊。
  board.zones.forEach((z, index) => {
    const net = z.net;
    if (skip(net) || !net || z.keepout || z.filled.length === 0) return;
    z.filled.forEach((f, fill) => {
      if (f.pts.length < 3) return;
      const id = items.length;
      const anchors: Vec2[] = [];
      const step = Math.max(1, Math.ceil(f.pts.length / MAX_ANCHORS_PER_FILL));
      for (let k = 0; k < f.pts.length; k += step) anchors.push(f.pts[k]!);
      items.push({ kind: 'zone', index, id: z.uuid ?? `zone${index}`, net, layers: new Set([f.layer]), at: f.pts[0]!, isPad: false, uuid: z.uuid, layer: f.layer, fill, anchors });
      add(net, polyShape(id, f.layer, f.pts, true));
    });
  });

  const uf = new UnionFind(items.length);
  const cell = 2;
  for (const shapes of shapesByNet.values()) {
    const grid = new Map<string, Shape[]>();
    for (const s of shapes) {
      const x0 = Math.floor(s.minX / cell);
      const x1 = Math.floor(s.maxX / cell);
      const y0 = Math.floor(s.minY / cell);
      const y1 = Math.floor(s.maxY / cell);
      // 巨大物件（銅區）或頂點很多的多邊形不進格網，改放「大物件清單」（用邊索引比對）
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400 || (s.pts && s.pts.length > 64)) {
        const k = `big|${s.layer}`;
        let a = grid.get(k);
        if (!a) grid.set(k, (a = []));
        a.push(s);
        continue;
      }
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = `${s.layer}|${x}|${y}`;
        let a = grid.get(k);
        if (!a) grid.set(k, (a = []));
        a.push(s);
      }
    }
    const bigs = new Map<string, Shape[]>();
    for (const [k, v] of grid) if (k.startsWith('big|')) bigs.set(k.slice(4), v);
    const tested = new Set<number>();
    const idx = new Map<Shape, number>();
    shapes.forEach((s, i) => idx.set(s, i));
    // 同一對物件可能共用很多格：每對只比一次
    const pairDone = new Set<number>();
    const ns = shapes.length;
    for (const [k, list] of grid) {
      if (k.startsWith('big|')) continue;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const s = list[i]!;
          const t = list[j]!;
          if (s.item === t.item || uf.same(s.item, t.item)) continue;
          const a = idx.get(s)!;
          const b = idx.get(t)!;
          const key = a < b ? a * ns + b : b * ns + a;
          if (pairDone.has(key)) continue;
          pairDone.add(key);
          if (touches(s, t, eps)) uf.union(s.item, t.item);
        }
      }
    }
    void tested;
    // 大物件與同層所有物件比
    for (const [layer, bl] of bigs) {
      for (const b of bl) {
        const idx = b.pts ? new EdgeIndex(b.pts, 1) : undefined;
        for (const s of shapes) {
          if (s === b || s.layer !== layer || s.item === b.item || uf.same(s.item, b.item)) continue;
          if (idx ? touchesBig(b, idx, s, eps) : touches(b, s, eps)) uf.union(s.item, b.item);
        }
      }
    }
  }

  const rootToIsland = new Map<number, number>();
  const islands: CopperIsland[] = [];
  items.forEach((it, i) => {
    const r = uf.find(i);
    let k = rootToIsland.get(r);
    if (k === undefined) {
      k = islands.length;
      rootToIsland.set(r, k);
      islands.push({ net: it.net, items: [], pads: [], layers: [] });
    }
    const isl = islands[k]!;
    isl.items.push(it.kind === 'zone' ? { kind: it.kind, index: it.index, id: it.id, layer: it.layer, fill: it.fill } : { kind: it.kind, index: it.index, id: it.id });
    if (it.isPad) isl.pads.push(it.id);
    for (const l of it.layers) if (!isl.layers.includes(l)) isl.layers.push(l);
  });
  const byNet = new Map<string, CopperIsland[]>();
  for (const isl of islands) {
    let a = byNet.get(isl.net);
    if (!a) byNet.set(isl.net, (a = []));
    a.push(isl);
  }
  const padIsland = new Map<string, number>();
  islands.forEach((isl, k) => isl.pads.forEach((p) => padIsland.set(p, k)));

  // 飛線：每個 net 內以「所有銅箔島」為節點做最小生成樹（Prim），邊長取兩島最近的錨點。
  const unconnected: RatsnestEdge[] = [];
  const itemsOfIsland: Item[][] = islands.map(() => []);
  items.forEach((it, i) => itemsOfIsland[rootToIsland.get(uf.find(i))!]!.push(it));
  // KiCad 不把「刻意保留的銅區孤島」（沒有焊盤、只由單一塊填充構成的島）放進飛線（connectivity_data.cpp）。
  const isKeptZoneIsland = (isl: CopperIsland): boolean => isl.pads.length === 0 && isl.items.length === 1 && isl.items[0]!.kind === 'zone';
  const rank = (it: Item): number => (it.kind === 'pad' ? 0 : it.kind === 'track' || it.kind === 'via' ? 1 + (it.seq ?? 0) : it.kind === 'shape' ? 1e9 : 2e9);
  for (const [net, all] of byNet) {
    const list = all.filter((isl) => !isKeptZoneIsland(isl));
    if (list.length < 2) continue;
    // 節點很多時降低每個島的候選錨點數（飛線數量永遠是「島數 − 1」，只影響端點的精確度）
    const cap = list.length <= 40 ? 48 : list.length <= 150 ? 16 : 6;
    const reps = list.map((isl) => {
      // 同一點有好幾個物件時，端點取走線／過孔清單（檔案順序）中較後的那個；焊盤排在走線之前
      // （kicad-cli：multichannel_mixer-unrouted 過孔優先於同點的走線起點、後寫的走線優先；tinytapeout 走線優先於焊盤中心）
      const its = itemsOfIsland[islands.indexOf(isl)]!.slice().sort((a, b) => rank(a) - rank(b));
      const at = new Map<string, RatsnestEnd>();
      for (const it of its) for (const p of it.anchors) at.set(`${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)}`, { at: p, id: it.id, uuid: it.uuid });
      const anchors = [...at.values()];
      if (anchors.length <= cap) return anchors;
      const step = anchors.length / cap;
      return Array.from({ length: cap }, (_, k) => anchors[Math.floor(k * step)]!);
    });
    const n = list.length;
    const key = new Float64Array(n).fill(Infinity);
    const from = new Array<RatsnestEnd | undefined>(n);
    const to = new Array<RatsnestEnd | undefined>(n);
    const inTree = new Uint8Array(n);
    const reach = (i: number): void => {
      for (let j = 0; j < n; j++) {
        if (inTree[j]) continue;
        let best = key[j]!;
        for (const A of reps[i]!) {
          for (const B of reps[j]!) {
            const d = (A.at.x - B.at.x) ** 2 + (A.at.y - B.at.y) ** 2;
            if (d < best) {
              best = d;
              from[j] = A;
              to[j] = B;
            }
          }
        }
        key[j] = best;
      }
    };
    inTree[0] = 1;
    reach(0);
    for (let added = 1; added < n; added++) {
      let j = -1;
      for (let k = 0; k < n; k++) if (!inTree[k] && (j < 0 || key[k]! < key[j]!)) j = k;
      if (j < 0 || !from[j] || !to[j]) break;
      inTree[j] = 1;
      unconnected.push({ net, from: from[j]!, to: to[j]!, length: Math.sqrt(key[j]!) });
      reach(j);
    }
  }
  return { islands, byNet, unconnected, padIsland, stats: { items: items.length, nets: byNet.size, islands: islands.length, unconnected: unconnected.length } };
}

