// 封裝編輯器訊息面板用的量測（D14-3）：焊盤面積。
// KiCad 的 Area 是焊盤外形多邊形化之後的面積：圓與圓角用「內接」多邊形（最大誤差 0.005 mm），
// 段數取偶數（r = 0.6 → 24 段、r = 0.3 → 18 段）。實測對照（10.0.8）：1×1 矩形 1.00、圓 ⌀1.2 → 1.118、
// 1.6×1.2 圓角矩形（比例 0.25）→ 1.837、1.5×1.5 倒左上角（0.2）並圓角（0.25）→ 2.109、梯形 1.5×1（delta 0.2）→ 1.50。
import type { Pad } from '@webos/eda-core';

/** 以最大誤差 0.005 mm 近似半徑 `r` 的圓所需的段數（偶數，至少 8）。 */
export function circleSegments(r: number): number {
  if (r <= 0.005) return 8;
  const half = Math.acos(1 - 0.005 / r);
  return Math.max(8, 2 * Math.round(Math.PI / half / 2));
}

/** 內接於半徑 `r` 的圓的正 n 邊形面積。 */
function circlePolyArea(r: number): number {
  const n = circleSegments(r);
  return ((n / 2) * r * r * Math.sin((2 * Math.PI) / n));
}

/** 焊盤的面積（mm²，單一層）。自訂形狀＝錨點外形＋圖元面積（KiCad 取聯集，重疊的部分這裡不扣）。 */
export function padArea(p: Pad): number {
  const { x: w, y: h } = p.size;
  switch (p.shape) {
    case 'circle':
      return circlePolyArea(w / 2);
    case 'oval': {
      const d = Math.min(w, h);
      return (Math.max(w, h) - d) * d + circlePolyArea(d / 2);
    }
    case 'roundrect': {
      const m = Math.min(w, h);
      const r = (p.roundrectRatio ?? 0.25) * m;
      const ratio = p.node.child('chamfer_ratio') ? p.node.num('chamfer_ratio', 0) : 0;
      const corners = p.node.child('chamfer')?.atoms().length ?? 0;
      const c = ratio * m;
      const n = circleSegments(r);
      // 一個圓角相對於直角缺少的面積：r² − 內接四分之一圓多邊形
      const corner = r > 0 ? r * r - (n * r * r * Math.sin((2 * Math.PI) / n)) / 8 : 0;
      return w * h - corners * (c * c) / 2 - (4 - corners) * corner;
    }
    case 'custom': {
      const anchor = p.anchor === 'circle' ? circlePolyArea(w / 2) : w * h;
      let prim = 0;
      for (const g of p.primitives ?? []) if (g.kind === 'poly') prim += Math.abs(shoelace(g.pts));
      return anchor + prim;
    }
    default:
      // 矩形、梯形（兩條對邊一長一短，面積等於 w·h）
      return w * h;
  }
}

function shoelace(pts: readonly { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}
