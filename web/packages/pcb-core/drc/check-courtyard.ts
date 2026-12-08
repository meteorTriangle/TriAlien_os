// 封裝外框（courtyard，15-F2）：courtyards_overlap、pth_inside_courtyard、npth_inside_courtyard。
// 規則由 kicad-cli 10.0.8 對範例板（CM5、jetson、RoyalBlue、tinytapeout、vme-wren）的輸出歸納（DECISIONS D15-19）：
//  - 外框是封裝在 F.CrtYd／B.CrtYd 上的圖形連成的封閉輪廓（同一面才比），線寬不算。
//  - 兩個封裝的外框重疊深度 ≥ 0.01 mm 才報 courtyards_overlap（實驗板 court／court2／court3：0.00999 不報、0.01 報；
//    與線寬、面積、max_error 無關，角對角 0.01×0.01 也報）＝兩邊各內縮 0.005 後相交或相貼。CM5 的 J701／C711（0.005）、
//    J1／R402（0.006）就是因此不報。
//  - 別的封裝的鑽孔（PTH、NPTH，孔的形狀）落進外框深度 > 0.005 mm 才報 pth_／npth_inside_courtyard（0.005 不報、0.0055 報，
//    圓孔、長圓孔的直邊一樣）＝孔與內縮 0.005 的外框有交集；項目是「焊盤、封裝」。
import { outlineFromGraphics, ovalPolygon, placeGraphic, type SList } from '@webos/eda-core';
import type { Path } from '@webos/geom';
import { boardHoles } from './check-items';
import type { DrcCheck } from './run';
import { collisionPoint, isAxisRect } from './spatial';

/** 外框內縮量（mm）。 */
const SHRINK = 0.005;
/** 外框對外框：比內縮量少 1 nm，讓剛好 0.01 的重疊（內縮後相貼）也留下面積。 */
const SHRINK_PAIR = SHRINK - 1e-6;

interface Court {
  fp: SList;
  side: 'F' | 'B';
  paths: Path[];
  /** 內縮 SHRINK_PAIR（外框對外框）與 SHRINK（鑽孔）。 */
  pair: Path[];
  hole: Path[];
  bb: [number, number, number, number];
}

const bbox = (paths: Path[]): [number, number, number, number] => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of paths)
    for (const q of p) {
      if (q.x < x0) x0 = q.x;
      if (q.x > x1) x1 = q.x;
      if (q.y < y0) y0 = q.y;
      if (q.y > y1) y1 = q.y;
    }
  return [x0, y0, x1, y1];
};
const apart = (a: readonly number[], b: readonly number[]): boolean => a[0]! > b[2]! || b[0]! > a[2]! || a[1]! > b[3]! || b[1]! > a[3]!;

/**
 * 外框重疊的標記：兩邊各內縮 0.005 後，用焊盤碰撞的規則（spatial.ts collisionPoint）取點。rec-pcb17 實驗板 court 的 17 筆
 * 矩形外框：第二個的左上角嚴格在第一個裡 → 那個角；否則重疊範圍上緣的中點（同一橫排相疊時 x 取重疊中點、y 是上緣 + 0.005）。
 */
function courtMarker(a: Path[], b: Path[]): { x: number; y: number } {
  const pa = { pts: a.find((p) => p.length >= 3) ?? a[0] ?? [], r: 0 };
  const pb = { pts: b.find((p) => p.length >= 3) ?? b[0] ?? [], r: 0 };
  if (!pa.pts.length || !pb.pts.length) return pa.pts[0] ?? pb.pts[0] ?? { x: 0, y: 0 };
  return collisionPoint(pa, pb, { rectPad: isAxisRect(pa) }, { rectPad: isAxisRect(pb) });
}

const courtyards: DrcCheck = (ctx) => {
  const wantOv = ctx.enabled('courtyards_overlap');
  const wantPth = ctx.enabled('pth_inside_courtyard');
  const wantNpth = ctx.enabled('npth_inside_courtyard');
  if (!wantOv && !wantPth && !wantNpth) return;
  const geom = ctx.geomFine;
  const courts: Court[] = [];
  for (const f of ctx.board.footprints) {
    const gs = f.placed.shape.graphics.filter((g) => g.layer.endsWith('.CrtYd')).map((g) => placeGraphic(g, f.at, f.angle));
    for (const side of ['F', 'B'] as const) {
      const loops = outlineFromGraphics(gs, `${side}.CrtYd`).filter((l) => l.length >= 3);
      if (loops.length === 0) continue;
      const paths = geom.union(loops as Path[], [], 'evenodd');
      if (!paths.length) continue;
      const shrink = (d: number): Path[] => geom.offset(paths, -d, { joinType: 'miter', miterLimit: 10 });
      courts.push({ fp: f.node, side, paths, pair: shrink(SHRINK_PAIR), hole: shrink(SHRINK), bb: bbox(paths) });
    }
  }
  const overlaps = (a: Path[], b: Path[]): boolean => a.length > 0 && b.length > 0 && geom.intersect(a, b, 'nonzero').some((p) => p.length >= 3);

  if (wantOv)
    for (let i = 0; i < courts.length; i++)
      for (let j = i + 1; j < courts.length; j++) {
        const a = courts[i]!;
        const b = courts[j]!;
        if (a.side !== b.side || a.fp === b.fp || apart(a.bb, b.bb)) continue;
        if (overlaps(a.pair, b.pair)) ctx.report('courtyards_overlap', [a.fp, b.fp], { marker: courtMarker(a.hole, b.hole), layer: `${a.side}.CrtYd` });
      }

  if (wantPth || wantNpth)
    for (const h of boardHoles(ctx)) {
      if (h.kind === 'via' || (h.kind === 'pth' ? !wantPth : !wantNpth)) continue;
      // 每個四分之一圓 16 段（頂點含 0°／90°…，正對外框時深度是精確的）
      const hole = ovalPolygon(h.at, h.w, h.h, h.rot ?? 0, 16) as Path;
      const hb = bbox([hole]);
      const done = new Set<SList>();
      for (const c of courts) {
        if (c.fp === h.fp || done.has(c.fp) || apart(hb, c.bb)) continue;
        if (!overlaps([hole], c.hole)) continue;
        done.add(c.fp);
        ctx.report(h.kind === 'pth' ? 'pth_inside_courtyard' : 'npth_inside_courtyard', [h.node, c.fp]);
      }
    }
};

export const courtyardChecks: DrcCheck[] = [courtyards];
