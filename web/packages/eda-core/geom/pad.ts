import { arcToPolyline, type Arc3 } from './arc';
import { bboxContains, type BBox } from './bbox';
import { capsulePolygon, circlePolygon, ovalPolygon, pointPolygonDistance, polygonBBox, rectPolygon, roundRectPolygon } from './polygon';
import { vRotate, type Vec2 } from './vec';

export type PadShape = 'circle' | 'rect' | 'oval' | 'roundrect' | 'trapezoid' | 'custom';

/** 自訂焊盤的基本圖元（座標相對於焊盤原點，未旋轉）。 */
export type PadPrimitive =
  | { kind: 'poly'; pts: Vec2[]; width: number; filled: boolean }
  | { kind: 'line'; start: Vec2; end: Vec2; width: number }
  | { kind: 'rect'; start: Vec2; end: Vec2; width: number; filled: boolean }
  | { kind: 'circle'; center: Vec2; end: Vec2; width: number; filled: boolean }
  | { kind: 'arc'; arc: Arc3; width: number };

export interface PadGeometry {
  /** 焊盤中心（板座標）。 */
  at: Vec2;
  /** 焊盤旋轉角（度，檔案中 pad 的 at 第三個值；在 .kicad_pcb 內已包含封裝旋轉）。 */
  rotation: number;
  shape: PadShape;
  size: Vec2;
  /** roundrect 的圓角比例（相對短邊）；chamfer 以外預設 0.25。 */
  roundrectRatio?: number;
  /** trapezoid 的 (rect_delta dx dy)。 */
  rectDelta?: Vec2;
  /** custom：錨點形狀（rect 或 circle）。 */
  anchor?: 'rect' | 'circle';
  primitives?: PadPrimitive[];
}

/**
 * 焊盤銅箔外形（板座標的多邊形集合）。圓形與圓角用多邊形近似。
 * custom 回傳 錨點 + 各圖元（有寬度的線／弧加粗成膠囊）的多邊形，彼此可重疊。
 */
export function padOutline(p: PadGeometry, circleSegments = 24): Vec2[][] {
  const place = (pts: Vec2[]): Vec2[] =>
    pts.map((q) => {
      const r = vRotate(q, p.rotation);
      return { x: p.at.x + r.x, y: p.at.y + r.y };
    });
  const local = (pts: Vec2[]): Vec2[] => pts;
  const o = { x: 0, y: 0 };
  switch (p.shape) {
    case 'circle':
      return [place(circlePolygon(o, Math.max(p.size.x, p.size.y) / 2, circleSegments))];
    case 'rect':
      return [place(rectPolygon(o, p.size.x, p.size.y))];
    case 'oval':
      return [place(ovalPolygon(o, p.size.x, p.size.y, 0, Math.max(4, circleSegments / 4)))];
    case 'roundrect': {
      const r = (p.roundrectRatio ?? 0.25) * Math.min(p.size.x, p.size.y);
      return [place(roundRectPolygon(o, p.size.x, p.size.y, r, 0, Math.max(6, circleSegments / 4)))];
    }
    case 'trapezoid': {
      const hw = p.size.x / 2;
      const hh = p.size.y / 2;
      // KiCad 10.0.8 實測（15-E lab5 cell16、lab6 cell9 的覆銅挖空）：rect_delta x 為正時左邊（−x）較高，
      // y 為正時下邊（+y）較寬
      const dx = (p.rectDelta?.x ?? 0) / 2;
      const dy = (p.rectDelta?.y ?? 0) / 2;
      return [place([
        { x: -hw + dy, y: -hh - dx },
        { x: hw - dy, y: -hh + dx },
        { x: hw + dy, y: hh - dx },
        { x: -hw - dy, y: hh + dx },
      ])];
    }
    case 'custom': {
      const out: Vec2[][] = [];
      const sz = p.size;
      if (p.anchor === 'rect') out.push(place(rectPolygon(o, sz.x, sz.y)));
      else out.push(place(circlePolygon(o, Math.max(sz.x, 0.0001) / 2, circleSegments)));
      // 圖元的線寬：KiCad 會把外框以該寬度加粗（`PCB_SHAPE::TransformShapeToPolygon`）；填滿的圖元是「填色 + 外框」，沒填滿的只有外框
      const stroke = (pts: Vec2[], width: number, closed: boolean): void => {
        if (width <= 0) return;
        const n = closed ? pts.length : pts.length - 1;
        for (let i = 0; i < n; i++) out.push(place(capsulePolygon(pts[i]!, pts[(i + 1) % pts.length]!, width, 4)));
      };
      for (const pr of p.primitives ?? []) {
        if (pr.kind === 'poly') {
          if (pr.filled) out.push(place(local(pr.pts)));
          stroke(pr.pts, pr.width, true);
        } else if (pr.kind === 'line') out.push(place(capsulePolygon(pr.start, pr.end, Math.max(pr.width, 0.0001), 4)));
        else if (pr.kind === 'rect') {
          const corners: Vec2[] = [pr.start, { x: pr.end.x, y: pr.start.y }, pr.end, { x: pr.start.x, y: pr.end.y }];
          if (pr.filled) out.push(place(corners));
          stroke(corners, pr.width, true);
        } else if (pr.kind === 'circle') {
          const r = Math.hypot(pr.end.x - pr.center.x, pr.end.y - pr.center.y);
          if (pr.filled) out.push(place(circlePolygon(pr.center, r + pr.width / 2, circleSegments)));
          else stroke(circlePolygon(pr.center, r, circleSegments), pr.width, true);
        } else {
          const pl = arcToPolyline(pr.arc, 0.02);
          for (let i = 0; i + 1 < pl.length; i++) out.push(place(capsulePolygon(pl[i]!, pl[i + 1]!, Math.max(pr.width, 0.0001), 4)));
        }
      }
      return out;
    }
  }
}

export function padBBox(p: PadGeometry): BBox {
  const polys = padOutline(p);
  let b = polygonBBox(polys[0] ?? []);
  for (const q of polys.slice(1)) {
    const c = polygonBBox(q);
    b = { minX: Math.min(b.minX, c.minX), minY: Math.min(b.minY, c.minY), maxX: Math.max(b.maxX, c.maxX), maxY: Math.max(b.maxY, c.maxY) };
  }
  return b;
}

/** 點是否在焊盤外形內（`tolerance`：允許的外擴距離，mm）。 */
export function padContainsPoint(p: PadGeometry, pt: Vec2, tolerance = 0): boolean {
  // 先用外接圓篩掉遠的（自訂焊盤的圖元可以超出 size，不篩）
  if (p.shape !== 'custom') {
    const r = Math.hypot(Math.abs(p.size.x) + Math.abs(p.rectDelta?.y ?? 0), Math.abs(p.size.y) + Math.abs(p.rectDelta?.x ?? 0)) / 2 + tolerance + 1e-9;
    if ((pt.x - p.at.x) ** 2 + (pt.y - p.at.y) ** 2 > r * r) return false;
  }
  const polys = padOutline(p);
  for (const poly of polys) {
    if (!bboxContains(polygonBBox(poly), { x: pt.x, y: pt.y }) && tolerance === 0) continue;
    if (pointPolygonDistance(pt, poly) <= tolerance) return true;
  }
  return false;
}
