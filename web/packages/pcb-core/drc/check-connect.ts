// 連接相關的 DRC 檢查（15-F）：未連接（飛線）、懸空過孔、走線端點懸空。
// 規則由 kicad-cli 10.0.8 對 demo 板的輸出歸納（DECISIONS D15-16）。
import { buildPcbConnectivity, placeGraphic, type BoardGraphic, type SList, type Vec2 } from '@webos/eda-core';
import { ShapeGrid, graphicPieces, makeShape, padPieces, pointDist, shapeDist, trackPieces, type DShape } from './spatial';
import { viaLayers } from '../scene';
import type { DrcCheck, DrcContext } from './run';

const TOL = 1e-6;

export interface CopperModel {
  grid: ShapeGrid;
  byOwner: Map<SList, DShape[]>;
  /** 連接用的錨點：焊盤中心、走線兩端、過孔中心、圖形線段／弧的兩端（多邊形、覆銅沒有）。 */
  anchors: Map<SList, Vec2[]>;
}

/** 各銅層的形狀索引（焊盤、走線、過孔、覆銅填充）；一次 DRC 只建一次。 */
export function copperModel(ctx: DrcContext): CopperModel {
  return ctx.memo('copper', () => {
    const b = ctx.board;
    const grid = new ShapeGrid();
    const byOwner = new Map<SList, DShape[]>();
    const anchors = new Map<SList, Vec2[]>();
    const add = (s: DShape): void => {
      grid.add(s);
      const a = byOwner.get(s.owner);
      if (a) a.push(s);
      else byOwner.set(s.owner, [s]);
    };
    for (const f of b.footprints)
      for (const p of f.placed.pads) {
        if (p.copperLayers.length === 0) continue;
        // NPTH 焊盤的銅不比孔大時沒有銅（KiCad 不把它當銅物件）
        const d = p.pad.drill;
        if (p.pad.type === 'np_thru_hole' && d && p.geometry.size.x <= Math.max(d.x, d.y || d.x) + 1e-9 && p.geometry.size.y <= Math.max(d.x, d.y || d.x) + 1e-9) continue;
        const pieces = padPieces(p, ctx.geom);
        anchors.set(p.pad.node, [p.geometry.at]);
        for (const l of p.copperLayers)
          for (const pc of pieces) {
            const s = makeShape(p.pad.node, p.net ?? '', l, 'pad', pc);
            s.fp = f.node;
            s.num = p.pad.number;
            add(s);
          }
      }
    for (const t of b.shape.tracks) {
      anchors.set(t.node, [t.start, t.end]);
      for (const pc of trackPieces(t)) add(makeShape(t.node, t.net ?? '', t.layer, 'track', pc));
    }
    // 走線端點（每層一個 1 mm 格網），給「移除未使用層」的過孔判斷哪些層有連接
    const ends = new Map<string, Vec2[]>();
    for (const t of b.shape.tracks)
      for (const p of [t.start, t.end]) {
        const k = `${t.layer}|${Math.floor(p.x)}|${Math.floor(p.y)}`;
        const a = ends.get(k);
        if (a) a.push(p);
        else ends.set(k, [p]);
      }
    const endNear = (layer: string, at: Vec2, r: number): boolean => {
      for (let i = Math.floor(at.x - r); i <= Math.floor(at.x + r); i++)
        for (let j = Math.floor(at.y - r); j <= Math.floor(at.y + r); j++)
          for (const p of ends.get(`${layer}|${i}|${j}`) ?? []) if (Math.hypot(p.x - at.x, p.y - at.y) <= r + TOL) return true;
      return false;
    };
    for (const v of b.shape.vias) {
      anchors.set(v.node, [v.at]);
      const r = v.size / 2;
      // remove_unused_layers：只在起訖層（keep_end_layers）、覆銅連接層（zone_layer_connections）
      // 與有走線接上的層有銅環；其他層只剩孔（vme、jetson）
      const strip = v.node.flag('remove_unused_layers');
      const keepEnd = v.node.flag('keep_end_layers');
      const zl = new Set((v.node.child('zone_layer_connections')?.atoms() ?? []).map((a) => String(a)));
      for (const l of viaLayers(v, b.shape.copperLayers)) {
        if (strip && !(keepEnd && (l === v.layers[0] || l === v.layers[1])) && !zl.has(l) && !endNear(l, v.at, r)) continue;
        add(makeShape(v.node, v.net ?? '', l, 'via', { pts: [v.at], r }));
      }
    }
    for (const z of b.shape.zones) {
      if (z.keepout) continue;
      for (const f of z.filled) if (f.pts.length >= 3) add(makeShape(z.node, z.net ?? '', f.layer, 'zone', { pts: f.pts, r: 0 }));
    }
    // 銅層上的圖形（板上 gr_*，可帶 net；封裝內的 fp_* 沒有 net）
    const shapeOn = (g: BoardGraphic, fp?: SList): void => {
      if (!b.shape.copperLayers.includes(g.layer)) return;
      if (g.kind === 'line' || g.kind === 'arc') anchors.set(g.node, [g.start, g.end]);
      for (const pc of graphicPieces(g)) {
        const s = makeShape(g.node, g.net ?? '', g.layer, 'shape', pc);
        if (fp) s.fp = fp;
        add(s);
      }
    };
    for (const g of b.shape.graphics) shapeOn(g);
    for (const f of b.footprints) for (const g of f.placed.shape.graphics) if (g.kind !== 'text' && b.shape.copperLayers.includes(g.layer)) shapeOn(placeGraphic(g, f.at, f.angle), f.node);
    // 沒有網路的銅層圖形碰到焊盤時跟著焊盤的網路（只碰到一個網路時；KiCad 載入時的網路傳遞：實驗 short c8、c9，
    // tinytapeout 銲錫跳線 JP 的銅箔多邊形）
    for (const [owner, shapes] of byOwner) {
      if (shapes[0]!.kind !== 'shape' || shapes[0]!.net) continue;
      const nets = new Set<string>();
      for (const s of shapes)
        for (const o of grid.near(s.layer, s.minX, s.minY, s.maxX, s.maxY)) if (o.kind === 'pad' && o.owner !== owner && shapeDist(s, o, TOL) <= TOL) nets.add(o.net);
      if (nets.size === 1 && !nets.has('')) {
        const net = [...nets][0]!;
        for (const s of shapes) s.net = net;
      }
    }
    return { grid, byOwner, anchors };
  });
}

const unconnected: DrcCheck = (ctx) => {
  if (!ctx.enabled('unconnected_items')) return;
  const b = ctx.board;
  const conn = buildPcbConnectivity(b.shape);
  for (const e of conn.unconnected) {
    const n1 = e.from.uuid ? b.byUuid.get(e.from.uuid) : undefined;
    const n2 = e.to.uuid ? b.byUuid.get(e.to.uuid) : undefined;
    if (!n1 || !n2) continue;
    ctx.report('unconnected_items', [n1, n2], { marker: e.from.at });
  }
};

const dangling: DrcCheck = (ctx) => {
  const wantVia = ctx.enabled('via_dangling');
  const wantTrack = ctx.enabled('track_dangling');
  if (!wantVia && !wantTrack) return;
  const b = ctx.board;
  const m = copperModel(ctx);
  // 走線端點（dangle 實驗 26 格 + pcbnew 對 tinytapeout、RoyalBlue NFC 的探測，D15-17）：
  //  - 兩條走線相接時，連接只記在 T 上「離對方端點最近」的那個端點：對方有端點的圓頭碰到 T，就把連接算給 T 兩端中
  //    離那個端點最近的一端（tinytapeout 0.21 mm 的短線兩端都蓋在別的走線上，但對方的端點都在它的同一端，另一端算懸空；
  //    NFC 天線上 0.0057、0.0088 mm 的小圓弧同理，0.0028 mm 的兩端各有對方端點，不算懸空）。
  //  - 對方沒有端點碰到 T（T 形接到走線中段）、或對方是焊盤／過孔／覆銅：T 端點的圓頭（半徑＝線寬/2）碰到對方就算接上。
  //  - 任何網路都算（不同網路的走線交叉是 tracks_crossing，不是懸空）。
  if (wantTrack) {
    for (const t of b.shape.tracks) {
      const ends = [t.start, t.end];
      const r = t.width / 2;
      const mine = (m.byOwner.get(t.node) ?? []).filter((s) => s.layer === t.layer);
      const touchesT = (q: Vec2, rq: number): boolean => mine.some((s) => pointDist(q, s, rq + TOL) <= rq + TOL);
      const ok = [false, false];
      const seen = new Set<SList>();
      for (const s of mine) {
        for (const o of m.grid.near(t.layer, s.minX - TOL, s.minY - TOL, s.maxX + TOL, s.maxY + TOL)) {
          if (o.owner === t.node || seen.has(o.owner)) continue;
          if (shapeDist(s, o, TOL) > TOL) continue;
          seen.add(o.owner);
          const x = b.trackOf.get(o.owner);
          if (x) {
            let best = Infinity;
            let which = -1;
            for (const q of [x.start, x.end]) {
              if (!touchesT(q, x.width / 2)) continue;
              for (let k = 0; k < 2; k++) {
                const d = Math.hypot(q.x - ends[k]!.x, q.y - ends[k]!.y);
                if (d < best) {
                  best = d;
                  which = k;
                }
              }
            }
            if (which >= 0) {
              ok[which] = true;
              continue;
            }
          }
          const theirs = (m.byOwner.get(o.owner) ?? []).filter((p) => p.layer === t.layer);
          for (let k = 0; k < 2; k++) if (!ok[k] && theirs.some((p) => pointDist(ends[k]!, p, r + TOL) <= r + TOL)) ok[k] = true;
        }
      }
      const bad = ends.filter((_, k) => !ok[k]);
      if (bad.length) ctx.report('track_dangling', [t.node], { marker: bad[0], layer: t.layer });
    }
  }
  if (wantVia) {
    for (const v of b.shape.vias) {
      const layers = new Set<string>();
      for (const s of m.byOwner.get(v.node) ?? []) {
        for (const o of m.grid.near(s.layer, s.minX, s.minY, s.maxX, s.maxY)) {
          if (o.owner === v.node) continue;
          // 該層有任何東西與過孔重疊就算接上（dangle 實驗：穿過過孔的走線也算；只接一層的算懸空）
          if (shapeDist(s, o, TOL) <= TOL) {
            layers.add(s.layer);
            break;
          }
        }
      }
      if (layers.size < 2) ctx.report('via_dangling', [v.node], { layer: v.layers[0] });
    }
  }
};

export const connectionChecks: DrcCheck[] = [unconnected, dangling];
