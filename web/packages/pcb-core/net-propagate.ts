// 走線網路的連帶更新（15-H2）：KiCad 10.0.8 在讀板與每次修改之後依銅箔的連接重算走線與過孔的網路。規則取自
// scripts/kicad10-ui/dialogs/rec-pcb28.sh、rec-pcb30.sh 存出的板（packages/pcb-core/fixtures/edit/place）：
// - 連接：兩個物件在同一銅層上，且焊盤與其他物件的銅箔形狀重疊（rec-pcb28 netpad：P1 的焊盤只壓到 N1 走線邊緣 0.025 mm，
//   中心不在走線上、走線端點也不在焊盤內，整串仍變成 N3）；走線之間、走線與過孔是其中一個的錨點（走線、弧形走線的兩端，
//   過孔的中心）落在另一個的銅箔形狀內（推定：交叉的走線不相連）。
// - 一群互相連接的物件裡，有網路的焊盤只有一種網路時，群裡所有走線、過孔都改成那個網路（rec-pcb30 netload：沒有任何修改、
//   只是讀進來再存檔，碰到 P1 焊盤（N3）的 N1 走線就變成 N3；netchain：整串 N1 走線與過孔移到 P1 焊盤上，整串變成 N3；
//   netnone：沒有網路的走線碰到 P1 焊盤 → N3；rec-pcb28 netpad／nettrack 同）。
// - 兩種以上焊盤網路（rec-pcb28 netconf）、沒有焊盤（rec-pcb30 netglobal：過孔單獨移開仍是 N1）時不改；沒有網路的焊盤不算，
//   自己也不會被改（netpadnone：P2 沒有網路的焊盤壓在 N1 走線上，什麼都沒變）。
// - 覆銅區不參與上面的連接。只有一種情形：什麼都沒連到的過孔（沒有走線、焊盤）銅箔壓到覆銅的填充（存檔裡現有的
//   filled_polygon，不重新填充）時改成那個覆銅的網路（rec-pcb36 repanchor：Repeat Layout 用錨點複製時 6 個單獨的 vbias 過孔
//   只壓到 GND 填充 0.02–0.6 mm，存檔裡都變成 GND；連著 +12V 走線的過孔中心就在 GND 填充裡，仍是 +12V）。
import { arcToPolyline, extractBoard, padOutline, pointInPolygon, pointPolygonDistance, pointSegmentDistance, segmentPolygonDistance, list, type BoardShape, type SList, type Vec2 } from '@webos/eda-core';

/** 物件的銅箔形狀：膠囊折線（走線、弧形走線）、圓（過孔）、多邊形（焊盤）、覆銅填充（FillPoly）。 */
type Shape = { k: 'path'; pts: Vec2[]; half: number } | { k: 'circle'; c: Vec2; r: number } | { k: 'polys'; polys: Vec2[][] };

/**
 * 覆銅的填充多邊形：上萬個頂點，所以邊放進 1 mm 的格子（距離只看附近的格子），點在內的判斷用水平列的索引（射線只和那一列的邊比）。
 * 單獨的過孔（loneViaZoneNet）用。
 */
class FillPoly {
  private static CELL = 1;
  private cells = new Map<number, number[]>();
  private rows = new Map<number, number[]>();
  constructor(private pts: readonly Vec2[]) {
    const C = FillPoly.CELL;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[j]!;
      const b = pts[i]!;
      const x0 = Math.floor(Math.min(a.x, b.x) / C);
      const x1 = Math.floor(Math.max(a.x, b.x) / C);
      const y0 = Math.floor(Math.min(a.y, b.y) / C);
      const y1 = Math.floor(Math.max(a.y, b.y) / C);
      for (let y = y0; y <= y1; y++) {
        const r = this.rows.get(y);
        if (r) r.push(i);
        else this.rows.set(y, [i]);
        for (let x = x0; x <= x1; x++) {
          const k = x * 1048576 + y;
          const c = this.cells.get(k);
          if (c) c.push(i);
          else this.cells.set(k, [i]);
        }
      }
    }
  }
  private edge(i: number): [Vec2, Vec2] {
    return [this.pts[(i + this.pts.length - 1) % this.pts.length]!, this.pts[i]!];
  }
  inside(p: Vec2): boolean {
    let c = false;
    for (const i of this.rows.get(Math.floor(p.y / FillPoly.CELL)) ?? []) {
      const [b, a] = this.edge(i);
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  }
  /** 範圍內（外擴 r）的邊。 */
  private near(minX: number, minY: number, maxX: number, maxY: number, r: number): Set<number> {
    const C = FillPoly.CELL;
    const out = new Set<number>();
    for (let x = Math.floor((minX - r) / C); x <= Math.floor((maxX + r) / C); x++)
      for (let y = Math.floor((minY - r) / C); y <= Math.floor((maxY + r) / C); y++) for (const i of this.cells.get(x * 1048576 + y) ?? []) out.add(i);
    return out;
  }
  touchesCircle(c: Vec2, r: number): boolean {
    if (this.inside(c)) return true;
    for (const i of this.near(c.x, c.y, c.x, c.y, r)) {
      const [a, b] = this.edge(i);
      if (pointSegmentDistance(c, a, b) <= r + EPS) return true;
    }
    return false;
  }
}

interface ConnItem {
  /** 銅層的位元（板上銅層的順序，最多 32 層）。 */
  layers: number;
  anchors: Vec2[];
  contains(p: Vec2): boolean;
  shape: Shape;
  box: { minX: number; minY: number; maxX: number; maxY: number };
  /** 走線、過孔：可以改網路的節點。 */
  node?: SList;
  net: string;
  pad: boolean;
}

const EPS = 1e-6;

function boxOfPts(pts: readonly Vec2[], r: number): ConnItem['box'] {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    b.minX = Math.min(b.minX, p.x - r);
    b.minY = Math.min(b.minY, p.y - r);
    b.maxX = Math.max(b.maxX, p.x + r);
    b.maxY = Math.max(b.maxY, p.y + r);
  }
  return b;
}

function polylineContains(pts: readonly Vec2[], half: number): (p: Vec2) => boolean {
  return (p) => {
    for (let i = 1; i < pts.length; i++) if (pointSegmentDistance(p, pts[i - 1]!, pts[i]!) <= half + EPS) return true;
    return pts.length === 1 && Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y) <= half + EPS;
  };
}

/** 過孔經過的銅層（通孔：全部；盲埋孔、微孔：起訖層之間）。 */
function viaLayers(copper: readonly string[], a: string, b: string): string[] {
  const i = copper.indexOf(a);
  const j = copper.indexOf(b);
  if (i < 0 || j < 0) return [...copper];
  return copper.slice(Math.min(i, j), Math.max(i, j) + 1);
}

function connItems(board: BoardShape): ConnItem[] {
  const out: ConnItem[] = [];
  const bit = new Map(board.copperLayers.map((l, i) => [l, 1 << i] as const));
  const mask = (ls: Iterable<string>): number => {
    let m = 0;
    for (const l of ls) m |= bit.get(l) ?? 0;
    return m;
  };
  for (const t of board.tracks) {
    const pts = t.kind === 'arc' && t.mid ? arcToPolyline({ start: t.start, mid: t.mid, end: t.end }) : [t.start, t.end];
    out.push({ layers: mask([t.layer]), anchors: [t.start, t.end], contains: polylineContains(pts, t.width / 2), shape: { k: 'path', pts, half: t.width / 2 }, box: boxOfPts(pts, t.width / 2), node: t.node, net: t.net ?? '', pad: false });
  }
  for (const v of board.vias) {
    const r = v.size / 2;
    out.push({
      layers: mask(viaLayers(board.copperLayers, v.layers[0], v.layers[1])),
      anchors: [v.at],
      contains: (p) => Math.hypot(p.x - v.at.x, p.y - v.at.y) <= r + EPS,
      shape: { k: 'circle', c: v.at, r },
      box: boxOfPts([v.at], r),
      node: v.node,
      net: v.net ?? '',
      pad: false,
    });
  }
  for (const fp of board.footprints) {
    for (const pp of fp.pads) {
      if (!pp.copperLayers.length) continue;
      const polys = padOutline(pp.geometry, 16);
      if (!polys.length) continue;
      out.push({
        layers: mask(pp.copperLayers),
        anchors: [pp.geometry.at],
        contains: (p) => polys.some((poly) => pointInPolygon(p, poly) || pointPolygonDistance(p, poly) <= EPS),
        shape: { k: 'polys', polys },
        box: boxOfPts(polys.flat(), 0),
        net: pp.net ?? '',
        pad: true,
      });
    }
  }
  return out;
}

/** 單獨的過孔壓到的覆銅填充的網路（只有一種時才回傳）。 */
function loneViaZoneNet(board: BoardShape, v: BoardShape['vias'][number], fills: Map<object, FillPoly>): string | undefined {
  const layers = new Set(viaLayers(board.copperLayers, v.layers[0], v.layers[1]));
  const r = v.size / 2;
  const nets = new Set<string>();
  for (const z of board.zones) {
    if (z.keepout || !z.net) continue;
    for (const f of z.filled) {
      if (!layers.has(f.layer) || f.pts.length < 3) continue;
      const b = boxOfPts(f.pts, 0);
      if (v.at.x + r < b.minX || v.at.x - r > b.maxX || v.at.y + r < b.minY || v.at.y - r > b.maxY) continue;
      let fp = fills.get(f);
      if (!fp) fills.set(f, (fp = new FillPoly(f.pts)));
      if (fp.touchesCircle(v.at, r)) nets.add(z.net);
    }
  }
  return nets.size === 1 ? [...nets][0] : undefined;
}

/** 焊盤（多邊形）與另一個形狀是否重疊。 */
function polysTouch(polys: readonly Vec2[][], o: Shape): boolean {
  for (const poly of polys) {
    if (o.k === 'circle') {
      if (pointPolygonDistance(o.c, poly) <= o.r + EPS) return true;
    } else if (o.k === 'path') {
      for (let i = 1; i < o.pts.length; i++) if (segmentPolygonDistance(o.pts[i - 1]!, o.pts[i]!, poly) <= o.half + EPS) return true;
      if (o.pts.length === 1 && pointPolygonDistance(o.pts[0]!, poly) <= o.half + EPS) return true;
    } else {
      for (const q of o.polys) {
        for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (segmentPolygonDistance(q[j]!, q[i]!, poly) <= EPS) return true;
      }
    }
  }
  return false;
}

function connected(a: ConnItem, b: ConnItem): boolean {
  if (!(a.layers & b.layers)) return false;
  // 填充只和同網路的焊盤相連（移動封裝後舊的填充會壓到別的網路的焊盤：rec-pcb36 repanchor 若連起來，GND 填充那一群就有多種
  // 網路而不會改，與 KiCad 不符）；走線、過孔不論網路，銅箔重疊就相連
  if (a.shape.k === 'polys') return polysTouch(a.shape.polys, b.shape);
  if (b.shape.k === 'polys') return polysTouch(b.shape.polys, a.shape);
  return a.anchors.some((p) => b.contains(p)) || b.anchors.some((p) => a.contains(p));
}

/** 要改網路的走線與過孔（節點與新網路名稱）。 */
export interface NetChange {
  node: SList;
  net: string;
}

/** 依連接重算走線與過孔的網路，回傳要改的節點（不修改板子）。 */
export function trackNetChanges(root: SList, board: BoardShape = extractBoard(root)): NetChange[] {
  const items = connItems(board);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  // 格點分桶找候選（大板子也不必兩兩比對）
  const CELL = 2;
  const buckets = new Map<number, number[]>();
  items.forEach((it, i) => {
    const x0 = Math.floor(it.box.minX / CELL);
    const x1 = Math.floor(it.box.maxX / CELL);
    const y0 = Math.floor(it.box.minY / CELL);
    const y1 = Math.floor(it.box.maxY / CELL);
    const seen = new Set<number>();
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const k = x * 1048576 + y;
        const arr = buckets.get(k);
        if (arr) {
          for (const j of arr) {
            if (seen.has(j)) continue;
            seen.add(j);
            const o = items[j]!;
            if (!(o.layers & it.layers) || o.box.maxX < it.box.minX - EPS || o.box.minX > it.box.maxX + EPS || o.box.maxY < it.box.minY - EPS || o.box.minY > it.box.maxY + EPS) continue;
            if (find(i) !== find(j) && connected(it, o)) parent[find(i)] = find(j);
          }
          arr.push(i);
        } else buckets.set(k, [i]);
      }
  });
  const padNets = new Map<number, Set<string>>();
  items.forEach((it, i) => {
    if (!it.pad || !it.net) return;
    const r = find(i);
    const s = padNets.get(r) ?? new Set<string>();
    s.add(it.net);
    padNets.set(r, s);
  });
  const out: NetChange[] = [];
  items.forEach((it, i) => {
    if (!it.node) return;
    const nets = padNets.get(find(i));
    if (!nets || nets.size !== 1) return;
    const net = [...nets][0]!;
    if (net !== it.net) out.push({ node: it.node, net });
  });
  // 什麼都沒連到的過孔：壓到的覆銅填充的網路（connItems 裡過孔排在走線之後、順序與 board.vias 相同）
  const size = new Map<number, number>();
  items.forEach((_, i) => size.set(find(i), (size.get(find(i)) ?? 0) + 1));
  const fills = new Map<object, FillPoly>();
  board.vias.forEach((v, k) => {
    const i = board.tracks.length + k;
    if (items[i]?.node !== v.node || size.get(find(i)) !== 1) return;
    const net = loneViaZoneNet(board, v, fills);
    if (net !== undefined && net !== (v.net ?? '')) out.push({ node: v.node, net });
  });
  return out;
}

/**
 * 把網路寫進走線或過孔：舊格式（`(net 3)` 編號）照板上的網路表換成編號，新格式寫名稱；沒有 net 的節點加在 layer(s) 之後
 * （KiCad 10 的順序：segment … (layer) (net) (uuid)；via … (layers) (net) (uuid)）。
 */
export function setTrackNet(root: SList, n: SList, net: string): void {
  const c = n.child('net');
  if (c && typeof c.arg(0) === 'number') {
    const code = root.children('net').find((x) => x.argText(1) === net)?.argNum(0);
    if (code !== undefined) {
      c.items.splice(1, c.items.length - 1, code);
      return;
    }
  }
  if (c) {
    c.items.splice(1, c.items.length - 1, net);
    return;
  }
  const fresh = list('net', net);
  const after = n.child(n.head === 'via' ? 'layers' : 'layer');
  const i = after ? n.items.indexOf(after) + 1 : n.items.length;
  n.items.splice(i, 0, fresh);
}
