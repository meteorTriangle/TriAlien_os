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
// - 覆銅區不參與（推定，沒有錄到）。
import { arcToPolyline, extractBoard, padOutline, pointInPolygon, pointPolygonDistance, pointSegmentDistance, segmentPolygonDistance, list, type BoardShape, type SList, type Vec2 } from '@webos/eda-core';

/** 物件的銅箔形狀：膠囊折線（走線、弧形走線）、圓（過孔）、多邊形（焊盤）。 */
type Shape = { k: 'path'; pts: Vec2[]; half: number } | { k: 'circle'; c: Vec2; r: number } | { k: 'polys'; polys: Vec2[][] };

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
