// 符號庫座標（y 向上）的項目變換。eda-core 的 `transformAngle` 以 y 向下為準，直接用在符號庫會讓腳位朝向的垂直分量反號，
// 所以這裡只用它的座標變換（rotateAt:false），朝向角度自己重算。
import { applyTVec, round6, transformCoords, type SList, type Transform, type Vec2 } from '@webos/eda-core';

const SKIP = new Set(['effects', 'stroke', 'fill', 'font', 'primitives']);

/** 繞 `c` 逆時針旋轉 `deg` 度（符號庫座標、y 向上，畫面看起來也是逆時針）。 */
export function rotationT(deg: number, c: Vec2): Transform {
  const d = ((deg % 360) + 360) % 360;
  const [cs, sn] = d === 0 ? [1, 0] : d === 90 ? [0, 1] : d === 180 ? [-1, 0] : d === 270 ? [0, -1] : [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)];
  return { a: cs, b: sn, c: -sn, d: cs, e: c.x - cs * c.x + sn * c.y, f: c.y - sn * c.x - cs * c.y };
}

const dirAngle = (t: Transform, deg: number): number => {
  const v = applyTVec(t, { x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) });
  const a = (Math.atan2(v.y, v.x) * 180) / Math.PI;
  return round6(((Math.round(a * 1e6) / 1e6) % 360 + 360) % 360);
};

/** 就地變換子符號內的一個項目（腳位、圖形、文字）。 */
export function transformSymItem(node: SList, t: Transform): void {
  const at = node.child('at');
  const oldAngle = at && at.length >= 4 ? at.argNum(2) : undefined;
  transformCoords(node, t, { rotateAt: false, skip: SKIP });
  if (at && oldAngle !== undefined && Number.isFinite(oldAngle)) {
    if (node.head === 'pin') at.items[3] = dirAngle(t, oldAngle);
    else if (node.head === 'text') {
      const a = dirAngle(t, oldAngle);
      at.items[3] = round6(a % 180);
    }
  }
}
