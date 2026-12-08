// 板邊（15-F2）：copper_edge_clearance、silk_edge_clearance。規則由 kicad-cli 10.0.8 對範例板與實驗板 edge 的輸出
// 歸納（DECISIONS D15-19）：
//  - 板邊＝Edge.Cuts 上的圖形（板上與封裝內），以中心線計算，線寬不算（edge c0：走線邊緣離板邊 0.3 mm 報 0.3000）。
//  - 銅：焊盤（castellated 的不查：edge c12）、走線、過孔、覆銅填充、銅層圖形；每個銅物件最多一筆，配最近的板邊圖形
//    （KiCad 有時配的不是最近的：edge c13 報了 0.4713 的上緣而不是 0.2 的右緣，推定是它空間索引的順序）。
//    要求＝Board Setup 的 min_copper_edge_clearance（自訂規則的 edge_clearance 在實驗裡沒有作用，這裡不套）；
//    實際 < 要求 − 0.0005 才報（edge c15 0.4996 不報、c16 0.4994 報）；要求是 0 時碰到就報、沒有括號說明
//    （interf_u 的覆銅貼著板邊）。
//  - 絲印：F／B.SilkS 上的圖形與文字（文字用筆畫外框的矩形）的筆畫（含線寬）壓到板邊中心線才報，剛好相切不報
//    （silk c0–c12：壓 0.01 報、相切與離 0.005 不報；edge c18 離 0.05 不報），沒有說明。
//    絲印圓弧對板邊圓弧照 KiCad 的圓弧碰撞方式（silk2–silk4）：中心線相交才一定算；兩圓最近點都落在兩段弧上時用圓與圓的間隙；
//    否則只比端點對端點。所以絲印圓弧的端點靠近板邊圓弧中段時不報（CM5 Module301／302 的圓弧離板邊 0.038、線寬一半 0.06）。
import { arcGeometry, atomText, placeGraphic, readGraphic, strokeTextCorners, type BoardGraphic, type SList, type Vec2 } from '@webos/eda-core';
import { graphicTextSpec } from '../zone-fill';
import { copperModel } from './check-connect';
import { DRC_EPSILON } from './check-clearance';
import { mmText } from './rules';
import type { DrcCheck } from './run';
import { ShapeGrid, edgeMarker, graphicPieces, makeShape, shapeDist, type DShape, type Piece } from './spatial';

const EDGE = 'Edge.Cuts';
const TOUCH = 1e-9;

/** 圖形的片段；文字是筆畫外框的矩形（隱藏的沒有）。 */
function piecesOf(g: BoardGraphic): Piece[] {
  if (g.kind !== 'text') return graphicPieces(g);
  const spec = graphicTextSpec(g);
  const c = spec && strokeTextCorners(spec, g.at, g.angle);
  return c ? [{ pts: c, r: 0 }] : [];
}

/** 封裝欄位（property，舊格式的 fp_text reference／value）：extractFootprint 不放進 graphics，這裡另外取（edge：U1 的 Reference 跨板邊）。 */
function fieldGraphics(fp: SList): BoardGraphic[] {
  const out: BoardGraphic[] = [];
  for (const c of fp.lists()) {
    if (c.head !== 'property' && !(c.head === 'fp_text' && ['reference', 'value'].includes(atomText(c.arg(0)) ?? ''))) continue;
    if (!c.child('at') || !c.child('layer')) continue;
    const g = readGraphic(c);
    if (g) out.push(g);
  }
  return out;
}

interface ArcInfo {
  c: Vec2;
  r: number;
  sa: number;
  sweep: number;
  ends: [Vec2, Vec2];
}
const ang = (c: Vec2, p: Vec2): number => (Math.atan2(-(p.y - c.y), p.x - c.x) * 180) / Math.PI;
const mod360 = (a: number): number => ((a % 360) + 360) % 360;

function arcInfo(g: BoardGraphic): ArcInfo | undefined {
  if (g.kind !== 'arc') return undefined;
  const a = arcGeometry(g);
  if (a.degenerate || Math.abs(a.sweep) >= 360) return undefined;
  return { c: a.center, r: a.radius, sa: a.startAngle, sweep: a.sweep, ends: [g.start, g.end] };
}

const onArc = (a: ArcInfo, p: Vec2): boolean => {
  const u = a.sweep >= 0 ? mod360(ang(a.c, p) - a.sa) : mod360(a.sa - ang(a.c, p));
  return u <= Math.abs(a.sweep) + 1e-9 || u >= 360 - 1e-9;
};

/**
 * 兩段圓弧中心線的距離，照 KiCad 圓弧對圓弧的碰撞方式（由實驗板 silk2–silk4 歸納）：中心線相交是 0；兩圓的最近點都在
 * 兩段弧上時是圓與圓的間隙；其他情況只看四個端點兩兩的距離（端點到另一段弧中間的距離不算）。
 */
function kicadArcArc(a: ArcInfo, b: ArcInfo): number {
  const dx = b.c.x - a.c.x;
  const dy = b.c.y - a.c.y;
  const d = Math.hypot(dx, dy);
  let best = Infinity;
  for (const p of a.ends) for (const q of b.ends) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
  // 同心（檔案座標捨入到 1e-6 後算出的圓心會差一點點：silk c9）
  if (d < 1e-3) {
    if (a.ends.some((p) => onArc(b, p)) || b.ends.some((p) => onArc(a, p))) best = Math.min(best, Math.abs(a.r - b.r));
    return best;
  }
  const ux = dx / d;
  const uy = dy / d;
  if (d >= Math.abs(a.r - b.r) && d <= a.r + b.r) {
    // 兩圓相交：交點在兩段弧上就是 0
    const x = (d * d + a.r * a.r - b.r * b.r) / (2 * d);
    const h = Math.sqrt(Math.max(0, a.r * a.r - x * x));
    for (const sgn of [1, -1]) {
      const p = { x: a.c.x + ux * x - uy * h * sgn, y: a.c.y + uy * x + ux * h * sgn };
      if (onArc(a, p) && onArc(b, p)) return 0;
    }
    return best;
  }
  let pa: Vec2;
  let pb: Vec2;
  let gap: number;
  if (d > a.r + b.r) {
    pa = { x: a.c.x + ux * a.r, y: a.c.y + uy * a.r };
    pb = { x: b.c.x - ux * b.r, y: b.c.y - uy * b.r };
    gap = d - a.r - b.r;
  } else {
    // 一個圓在另一個裡面：最近點在同一側
    const s = a.r > b.r ? 1 : -1;
    pa = { x: a.c.x + s * ux * a.r, y: a.c.y + s * uy * a.r };
    pb = { x: b.c.x + s * ux * b.r, y: b.c.y + s * uy * b.r };
    gap = Math.abs(a.r - b.r) - d;
  }
  if (onArc(a, pa) && onArc(b, pb)) best = Math.min(best, gap);
  return best;
}

const edgeChecks: DrcCheck = (ctx) => {
  const wantCu = ctx.enabled('copper_edge_clearance');
  const wantSilk = ctx.enabled('silk_edge_clearance');
  if (!wantCu && !wantSilk) return;
  const b = ctx.board;
  // 板上與封裝內的圖形（板座標），依檔案順序：封裝在前
  const all: BoardGraphic[] = [];
  for (const f of b.footprints) for (const g of [...f.placed.shape.graphics, ...fieldGraphics(f.placed.shape.node)]) all.push(placeGraphic(g, f.at, f.angle));
  all.push(...b.shape.graphics);
  const edges = new ShapeGrid();
  const order = new Map<SList, number>();
  const edgeArc = new Map<SList, ArcInfo>();
  for (const g of all) {
    if (g.layer !== EDGE || g.kind === 'text') continue;
    order.set(g.node, order.size);
    const ai = arcInfo(g);
    if (ai) edgeArc.set(g.node, ai);
    for (const pc of graphicPieces({ ...g, stroke: { ...g.stroke, width: 0 }, fill: 'none' } as BoardGraphic)) edges.add(makeShape(g.node, '', EDGE, 'edge', pc));
  }
  if (order.size === 0) return;
  // 一個物件（多個片段）離板邊最近的圖形
  // override：某些板邊改用別的距離（絲印圓弧對板邊圓弧）
  const nearest = (shapes: readonly DShape[], reach: number, override?: (edge: SList) => number | undefined): { edge: SList; d: number; s: DShape; e: DShape } | undefined => {
    let best: { edge: SList; d: number; s: DShape; e: DShape } | undefined;
    for (const s of shapes)
      for (const e of edges.near(EDGE, s.minX - reach, s.minY - reach, s.maxX + reach, s.maxY + reach)) {
        const d = override?.(e.owner) ?? shapeDist(s, e, best ? best.d : reach + 1e-6);
        if (!best || d < best.d - 1e-12 || (Math.abs(d - best.d) <= 1e-12 && order.get(e.owner)! < order.get(best.edge)!)) best = { edge: e.owner, d, s, e };
      }
    return best;
  };

  if (wantCu) {
    const need = ctx.rules.edgeClearance;
    const m = copperModel(ctx);
    for (const [owner, shapes] of m.byOwner) {
      if (owner.head === 'pad' && owner.child('property')?.atoms().some((a) => String(a) === 'pad_prop_castellated')) continue;
      const hit = nearest(shapes, Math.max(need, 0));
      if (!hit) continue;
      if (need > 0 ? hit.d >= need - DRC_EPSILON : hit.d > TOUCH) continue;
      ctx.report('copper_edge_clearance', [hit.edge, owner], {
        marker: edgeMarker(hit.s, hit.e),
        layer: hit.s.layer,
        // 實際值是整數 nm（RoyalBlue NFC 的覆銅貼著板邊：0.0000，不是浮點誤差的 1.7e-15）
        detail: need > 0 ? `board setup constraints edge clearance ${mmText(need)}; actual ${mmText(Math.max(0, Math.round(hit.d * 1e6) / 1e6))}` : undefined,
      });
    }
  }

  if (wantSilk) {
    for (const g of all) {
      if (g.layer !== 'F.SilkS' && g.layer !== 'B.SilkS') continue;
      const shapes = piecesOf(g).map((pc) => makeShape(g.node, '', g.layer, 'shape', pc));
      const ai = arcInfo(g);
      const override = ai
        ? (e: SList): number | undefined => {
            const ea = edgeArc.get(e);
            return ea ? kicadArcArc(ai, ea) - g.stroke.width / 2 : undefined;
          }
        : undefined;
      const hit = nearest(shapes, 0, override);
      // 文字是外框矩形（r = 0，已含筆畫粗細）：跨過板邊時距離是 0，碰到就算
      if (hit && (g.kind === 'text' ? hit.d <= TOUCH : hit.d < -TOUCH)) ctx.report('silk_edge_clearance', [hit.edge, g.node], { marker: edgeMarker(hit.s, hit.e), layer: g.layer });
    }
  }
};

export const edgeCheckList: DrcCheck[] = [edgeChecks];
