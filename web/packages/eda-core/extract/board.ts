import { SList, atomText } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { vDist, vRotate } from '../geom/vec';
import { bboxEmpty, bboxIsEmpty, bboxUnion, type BBox } from '../geom/bbox';
import { arcToPolyline } from '../geom/arc';
import { circlePolygon } from '../geom/polygon';
import { padBBox, type PadGeometry } from '../geom/pad';
import { readPts, uuidOf } from '../model/base';
import { pt } from './common';
import { copperish, extractFootprint, graphicBBox, padGeometry, readGraphic, readNetName, type BoardGraphic, type FootprintShape, type Pad } from './footprint';

export interface LayerDef {
  id: number;
  name: string;
  /** signal / power / mixed / jumper / user */
  type: string;
  userName?: string;
}

export interface BoardNet {
  code: number;
  name: string;
}

export interface Track {
  kind: 'segment' | 'arc';
  start: Vec2;
  end: Vec2;
  mid?: Vec2;
  width: number;
  layer: string;
  net?: string;
  uuid?: string;
  node: SList;
  /** 在檔案中走線與過孔的共同順序（KiCad 的走線清單把兩者依檔案順序放在一起）。 */
  seq: number;
}

export interface Via {
  at: Vec2;
  size: number;
  drill: number;
  /** 起訖層（通孔為 F.Cu、B.Cu）。 */
  layers: [string, string];
  /** through（預設）／blind／buried／micro。 */
  type: string;
  net?: string;
  uuid?: string;
  node: SList;
  /** 見 {@link Track.seq}。 */
  seq: number;
}

export interface ZoneShape {
  net?: string;
  layers: string[];
  name?: string;
  priority: number;
  keepout: boolean;
  outline: Vec2[];
  /** 已填充的多邊形（每層一至多個）。 */
  filled: { layer: string; pts: Vec2[] }[];
  uuid?: string;
  node: SList;
}

export interface PlacedPad {
  pad: Pad;
  footprint: PlacedFootprint;
  /** 板座標、含旋轉的焊盤幾何。 */
  geometry: PadGeometry;
  /** 此焊盤所在的銅層（`*.Cu` 已展開為板上全部銅層）。 */
  copperLayers: string[];
  net?: string;
}

export interface PlacedFootprint {
  shape: FootprintShape;
  reference: string;
  at: Vec2;
  angle: number;
  /** 放在底層。 */
  flipped: boolean;
  pads: PlacedPad[];
}

export interface BoardShape {
  version: number;
  thickness: number;
  layers: LayerDef[];
  copperLayers: string[];
  nets: BoardNet[];
  footprints: PlacedFootprint[];
  tracks: Track[];
  vias: Via[];
  zones: ZoneShape[];
  /** 板上獨立圖形（`gr_*`）。 */
  graphics: BoardGraphic[];
  /** Edge.Cuts 組成的封閉輪廓（外輪廓與挖孔不分，依檔案順序）。 */
  outline: Vec2[][];
  bbox: BBox;
}

export function readLayers(root: SList): LayerDef[] {
  const l = root.child('layers');
  if (!l) return [];
  const out: LayerDef[] = [];
  for (const c of l.lists()) {
    out.push({ id: Number(c.head), name: c.argText(0) ?? '', type: atomText(c.arg(1)) ?? 'user', userName: c.argText(2) });
  }
  return out;
}

/** KiCad 10 之前的 `(net N "name")` 網路表（沒有時為空 Map）。 */
export function readNetTable(root: SList): BoardNet[] {
  return root.children('net').map((n) => ({ code: n.argNum(0), name: n.argText(1) ?? '' }));
}

/** 把一串多段線（含端點相接）接成封閉輪廓；端點相距小於 `tol` 視為相接。 */
export function chainLoops(segs: Vec2[][], tol = 1e-3): Vec2[][] {
  const left = segs.filter((s) => s.length >= 2).map((s) => s.slice());
  const loops: Vec2[][] = [];
  while (left.length > 0) {
    const cur = left.pop()!;
    for (;;) {
      const head = cur[0]!;
      const tail = cur[cur.length - 1]!;
      if (cur.length > 2 && vDist(head, tail) <= tol) break;
      let found = -1;
      let rev = false;
      let atHead = false;
      for (let i = 0; i < left.length && found < 0; i++) {
        const s = left[i]!;
        const a = s[0]!;
        const b = s[s.length - 1]!;
        if (vDist(tail, a) <= tol) ((found = i), (rev = false), (atHead = false));
        else if (vDist(tail, b) <= tol) ((found = i), (rev = true), (atHead = false));
        else if (vDist(head, b) <= tol) ((found = i), (rev = false), (atHead = true));
        else if (vDist(head, a) <= tol) ((found = i), (rev = true), (atHead = true));
      }
      if (found < 0) break;
      let s = left.splice(found, 1)[0]!;
      if (rev) s = s.slice().reverse();
      if (atHead) cur.unshift(...s.slice(0, -1));
      else cur.push(...s.slice(1));
    }
    loops.push(cur);
  }
  return loops;
}

function graphicPolyline(g: BoardGraphic): Vec2[] | undefined {
  switch (g.kind) {
    case 'line':
      return [g.start, g.end];
    case 'arc':
      return arcToPolyline({ start: g.start, mid: g.mid, end: g.end }, 0.01);
    case 'bezier':
      return g.pts;
    default:
      return undefined;
  }
}

/** 封裝本地座標的圖形轉成板座標（矩形轉成多邊形，因為旋轉後不一定與軸平行）。 */
export function placeGraphic(g: BoardGraphic, at: Vec2, angle: number): BoardGraphic {
  const t = (p: Vec2): Vec2 => {
    const r = vRotate(p, angle);
    return { x: r.x + at.x, y: r.y + at.y };
  };
  switch (g.kind) {
    case 'line':
      return { ...g, start: t(g.start), end: t(g.end) };
    case 'rect':
      return { ...g, kind: 'poly', pts: [g.start, { x: g.end.x, y: g.start.y }, g.end, { x: g.start.x, y: g.end.y }].map(t) } as BoardGraphic;
    case 'circle':
      return { ...g, center: t(g.center), end: t(g.end) };
    case 'arc':
      return { ...g, start: t(g.start), mid: t(g.mid), end: t(g.end) };
    case 'poly':
    case 'bezier':
      return { ...g, pts: g.pts.map(t) };
    case 'text':
      return { ...g, at: t(g.at) };
  }
}

/** 由圖形清單（板上 gr_* 或已轉成板座標的圖形）取得指定層的輪廓；沒有閉合的線段鏈（開放輪廓）也會原樣回傳。 */
export function outlineFromGraphics(graphics: readonly BoardGraphic[], layer = 'Edge.Cuts'): Vec2[][] {
  const open: Vec2[][] = [];
  const closed: Vec2[][] = [];
  for (const g of graphics) {
    if (g.layer !== layer) continue;
    if (g.kind === 'rect') {
      closed.push([g.start, { x: g.end.x, y: g.start.y }, g.end, { x: g.start.x, y: g.end.y }]);
    } else if (g.kind === 'circle') {
      closed.push(circlePolygon(g.center, vDist(g.center, g.end), 64));
    } else if (g.kind === 'poly') {
      if (g.pts.length >= 3) closed.push(g.pts);
    } else {
      const p = graphicPolyline(g);
      if (p) open.push(p);
    }
  }
  return [...closed, ...chainLoops(open)];
}

function readZone(z: SList, netTable: Map<number, string>, copperLayers: readonly string[]): ZoneShape {
  const raw: string[] = [];
  const l1 = z.text('layer');
  if (l1) raw.push(l1);
  for (const a of z.child('layers')?.atoms() ?? []) raw.push(atomText(a as never) ?? '');
  // 「F&B.Cu」「*.Cu」展開成實際的銅層（DRC 描述寫「F.Cu and B.Cu」：multichannel_mixer-unrouted）
  const layers = [...new Set(raw.flatMap((l) => (l === 'F&B.Cu' ? ['F.Cu', 'B.Cu'] : l === '*.Cu' ? [...copperLayers] : [l])))];
  const filled: ZoneShape['filled'] = [];
  for (const f of z.children('filled_polygon')) filled.push({ layer: f.text('layer') ?? layers[0] ?? '', pts: readPts(f.child('pts')) });
  const kp = z.child('keepout');
  return {
    net: readNetName(z, netTable) ?? z.text('net_name'),
    layers,
    name: z.text('name'),
    priority: z.num('priority', 0),
    keepout: kp !== undefined,
    outline: readPts(z.child('polygon')?.child('pts')),
    filled,
    uuid: uuidOf(z),
    node: z,
  };
}

/** 由 `kicad_pcb` 根節點抽取渲染／連通性需要的結構（唯讀；原樹仍是資料來源）。 */
export function extractBoard(root: SList): BoardShape {
  const layers = readLayers(root);
  const copperLayers = layers.filter((l) => copperish(l.name)).map((l) => l.name);
  const nets = readNetTable(root);
  const netTable = new Map(nets.map((n) => [n.code, n.name] as const));
  const footprints: PlacedFootprint[] = [];
  const tracks: Track[] = [];
  const vias: Via[] = [];
  const zones: ZoneShape[] = [];
  const graphics: BoardGraphic[] = [];
  /** 封裝內的 Edge.Cuts 圖形（已轉成板座標）：也是板框的一部分（例如 USB 接頭的板邊缺口）。 */
  const fpEdges: BoardGraphic[] = [];
  const bbox = bboxEmpty();
  let bb = bbox;

  let seq = 0;
  for (const c of root.lists()) {
    switch (c.head) {
      case 'footprint':
      case 'module': {
        const shape = extractFootprint(c, netTable);
        const placed: PlacedFootprint = { shape, reference: shape.reference, at: shape.at, angle: shape.angle, flipped: shape.layer.startsWith('B.'), pads: [] };
        for (const g of shape.graphics) if (g.layer === 'Edge.Cuts') fpEdges.push(placeGraphic(g, shape.at, shape.angle));
        for (const p of shape.pads) {
          const geometry = padGeometry(p, shape.at, shape.angle, true);
          let cl: string[] = [];
          if (p.type !== 'np_thru_hole' || p.layers.some((l) => copperish(l))) {
            for (const l of p.layers) {
              if (l === '*.Cu') cl.push(...copperLayers);
              else if (l === 'F&B.Cu') cl.push('F.Cu', 'B.Cu');
              else if (l.endsWith('.Cu')) cl.push(l);
            }
            cl = [...new Set(cl)];
          }
          placed.pads.push({ pad: p, footprint: placed, geometry, copperLayers: cl, net: p.net });
          bb = bboxUnion(bb, padBBox(geometry));
        }
        footprints.push(placed);
        break;
      }
      case 'segment':
        tracks.push({ kind: 'segment', start: pt(c, 'start'), end: pt(c, 'end'), width: c.num('width', 0), layer: c.text('layer') ?? '', net: readNetName(c, netTable), uuid: uuidOf(c), node: c, seq: seq++ });
        break;
      case 'arc':
        tracks.push({ kind: 'arc', start: pt(c, 'start'), mid: pt(c, 'mid'), end: pt(c, 'end'), width: c.num('width', 0), layer: c.text('layer') ?? '', net: readNetName(c, netTable), uuid: uuidOf(c), node: c, seq: seq++ });
        break;
      case 'via': {
        const ls = (c.child('layers')?.atoms() ?? []).map((a) => atomText(a as never) ?? '');
        const type = c.flag('micro') ? 'micro' : c.flag('blind') ? 'blind' : c.flag('buried') ? 'buried' : 'through';
        vias.push({ at: pt(c, 'at'), size: c.num('size', 0), drill: c.num('drill', 0), layers: [ls[0] ?? 'F.Cu', ls[1] ?? 'B.Cu'], type, net: readNetName(c, netTable), uuid: uuidOf(c), node: c, seq: seq++ });
        break;
      }
      case 'zone':
        zones.push(readZone(c, netTable, copperLayers));
        break;
      default:
        if (c.head.startsWith('gr_')) {
          const g = readGraphic(c);
          if (g) {
            const net = readNetName(c, netTable);
            if (net) g.net = net;
            graphics.push(g);
          }
        }
    }
  }
  for (const t of tracks) {
    const h = t.width / 2;
    bb = bboxUnion(bb, { minX: Math.min(t.start.x, t.end.x) - h, maxX: Math.max(t.start.x, t.end.x) + h, minY: Math.min(t.start.y, t.end.y) - h, maxY: Math.max(t.start.y, t.end.y) + h });
  }
  for (const v of vias) bb = bboxUnion(bb, { minX: v.at.x - v.size / 2, maxX: v.at.x + v.size / 2, minY: v.at.y - v.size / 2, maxY: v.at.y + v.size / 2 });
  const outline = outlineFromGraphics([...graphics, ...fpEdges]);
  for (const g of graphics) bb = bboxUnion(bb, graphicBBox(g));
  return {
    version: root.num('version', 0),
    thickness: root.child('general')?.num('thickness', 1.6) ?? 1.6,
    layers,
    copperLayers,
    nets,
    footprints,
    tracks,
    vias,
    zones,
    graphics,
    outline,
    bbox: bboxIsEmpty(bb) ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : bb,
  };
}

