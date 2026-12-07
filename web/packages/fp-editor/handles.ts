// 選取單一物件時 KiCad 畫的編輯點（白色小方塊，D14-3；位置取自 10.0.8 的截圖）：
// 線＝兩端；矩形＝四角、四邊中點、中心；圓＝圓心與半徑點（檔案的 end）；弧＝起點、中點、終點、圓心；
// 多邊形＝每個頂點；焊盤＝四個角；文字沒有編輯點（只有錨點十字）。
import { arcGeometry, type Vec2 } from '@webos/eda-core';
import { rotatePoint } from './edit';
import type { FpItem } from './items';

const pt = (n: { argNum(i: number): number } | undefined): Vec2 => ({ x: n?.argNum(0) ?? 0, y: n?.argNum(1) ?? 0 });

export function editPoints(it: FpItem): Vec2[] {
  const n = it.node;
  switch (it.kind) {
    case 'line':
      return [pt(n.child('start')), pt(n.child('end'))];
    case 'rect': {
      const a = pt(n.child('start'));
      const b = pt(n.child('end'));
      const x0 = Math.min(a.x, b.x);
      const x1 = Math.max(a.x, b.x);
      const y0 = Math.min(a.y, b.y);
      const y1 = Math.max(a.y, b.y);
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      return [{ x: x0, y: y0 }, { x: mx, y: y0 }, { x: x1, y: y0 }, { x: x0, y: my }, { x: mx, y: my }, { x: x1, y: my }, { x: x0, y: y1 }, { x: mx, y: y1 }, { x: x1, y: y1 }];
    }
    case 'circle':
      return [pt(n.child('center')), pt(n.child('end'))];
    case 'arc': {
      const s = pt(n.child('start'));
      const m = pt(n.child('mid'));
      const e = pt(n.child('end'));
      const g = arcGeometry({ start: s, mid: m, end: e });
      return g.degenerate ? [s, m, e] : [s, m, e, g.center];
    }
    case 'poly':
    case 'bezier':
      return (n.child('pts')?.lists() ?? []).filter((p) => p.head === 'xy').map((p) => pt(p));
    case 'pad': {
      const p = it.pad;
      if (!p) return [];
      const hx = p.size.x / 2;
      const hy = p.size.y / 2;
      return [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }].map((q) => rotatePoint({ x: p.at.x + q.x, y: p.at.y + q.y }, p.at, p.angle));
    }
    default:
      return [];
  }
}
