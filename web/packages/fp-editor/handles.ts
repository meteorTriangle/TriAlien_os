// 選取單一物件時 KiCad 畫的編輯點（封裝編輯器 D14-3、電路板編輯器 rec-pcb10 的 pn-* 截圖）：
// 線＝兩端；矩形＝四角與中心是方塊、四邊中點是實心圓（pn-rect）；圓＝圓心與半徑點（檔案的 end），中間一條細線（pn-circle）；
// 弧＝起點、中點、終點、圓心，圓心到兩端各一條細線（pn-arc）；多邊形＝每個頂點是方塊、每邊（含閉合邊）中點是圓（pn-poly）；
// 焊盤＝四個角；文字沒有編輯點（只有錨點十字）。電路板另外有覆銅與標註（`boardEditHandles`，pcb-core 以外的部分在 App）。
import { arcGeometry, type Vec2 } from '@webos/eda-core';
import { rotatePoint } from './edit';
import type { FpItem } from './items';

const pt = (n: { argNum(i: number): number } | undefined): Vec2 => ({ x: n?.argNum(0) ?? 0, y: n?.argNum(1) ?? 0 });

/** 方塊＝角點；circle＝邊的中點（矩形、覆銅、多邊形外觀相同，rec-pcb10 pn-rect／pn-zone／pn-poly 的像素）。 */
export type HandleKind = 'square' | 'circle';
export interface EditHandles {
  points: { at: Vec2; kind: HandleKind }[];
  /** 細的輔助線（圓的半徑、弧的兩條半徑）。 */
  guides: [Vec2, Vec2][];
}

const sq = (at: Vec2): { at: Vec2; kind: HandleKind } => ({ at, kind: 'square' });
const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** 頂點是方塊、每邊中點是圓（`kind`）；`closed` 時含最後一點回到第一點的邊。 */
export function outlineHandles(pts: readonly Vec2[], kind: HandleKind, closed = true): EditHandles {
  const out: EditHandles = { points: pts.map(sq), guides: [] };
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1) && n > 1; i++) out.points.push({ at: mid(pts[i]!, pts[(i + 1) % n]!), kind });
  return out;
}

export function editHandles(it: FpItem): EditHandles {
  const n = it.node;
  switch (it.kind) {
    case 'line':
      return { points: [sq(pt(n.child('start'))), sq(pt(n.child('end')))], guides: [] };
    case 'rect': {
      const a = pt(n.child('start'));
      const b = pt(n.child('end'));
      const x0 = Math.min(a.x, b.x);
      const x1 = Math.max(a.x, b.x);
      const y0 = Math.min(a.y, b.y);
      const y1 = Math.max(a.y, b.y);
      const h = outlineHandles([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], 'circle');
      h.points.push(sq({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }));
      return h;
    }
    case 'circle': {
      const c = pt(n.child('center'));
      const e = pt(n.child('end'));
      return { points: [sq(c), sq(e)], guides: [[c, e]] };
    }
    case 'arc': {
      const s = pt(n.child('start'));
      const m = pt(n.child('mid'));
      const e = pt(n.child('end'));
      const g = arcGeometry({ start: s, mid: m, end: e });
      if (g.degenerate) return { points: [s, m, e].map(sq), guides: [] };
      return { points: [s, m, e, g.center].map(sq), guides: [[g.center, s], [g.center, e]] };
    }
    case 'poly':
      return outlineHandles((n.child('pts')?.lists() ?? []).filter((p) => p.head === 'xy').map((p) => pt(p)), 'circle');
    case 'bezier':
      return { points: (n.child('pts')?.lists() ?? []).filter((p) => p.head === 'xy').map((p) => sq(pt(p))), guides: [] };
    case 'pad': {
      const p = it.pad;
      if (!p) return { points: [], guides: [] };
      const hx = p.size.x / 2;
      const hy = p.size.y / 2;
      const corners = [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }];
      return { points: corners.map((q) => sq(rotatePoint({ x: p.at.x + q.x, y: p.at.y + q.y }, p.at, p.angle))), guides: [] };
    }
    default:
      return { points: [], guides: [] };
  }
}

/** 只要位置（舊介面）。 */
export function editPoints(it: FpItem): Vec2[] {
  return editHandles(it).points.map((p) => p.at);
}

/**
 * 畫編輯點：7 px 的白色方塊或圓，外面一圈 1 px 淺灰（總寬 9 px）；輔助線 1 px 的 #797979
 * （rec-pcb10 pn-rect／pn-zone／pn-poly／pn-circle／pn-arc 截圖的像素，`hair`＝1 px 的世界長度）。
 */
export function drawEditHandles(c: CanvasRenderingContext2D, h: EditHandles, hair: number): void {
  c.save();
  c.globalAlpha = 1;
  c.setLineDash([]);
  c.lineWidth = hair;
  c.strokeStyle = '#797979';
  for (const [a, b] of h.guides) {
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
    c.stroke();
  }
  const shape = (p: { at: Vec2; kind: HandleKind }, r: number): void => {
    c.beginPath();
    if (p.kind === 'square') c.rect(p.at.x - r, p.at.y - r, 2 * r, 2 * r);
    else c.arc(p.at.x, p.at.y, r, 0, 2 * Math.PI);
  };
  for (const p of h.points) {
    shape(p, 4.5 * hair);
    c.fillStyle = '#b4b5b8';
    c.fill();
    shape(p, 3.5 * hair);
    c.fillStyle = '#ffffff';
    c.fill();
  }
  c.restore();
}
