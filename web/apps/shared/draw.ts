// 繪圖工具的純函式（封裝編輯器 D14-3、PCB 編輯器 15-D 共用）：角度約束、多邊形折點、預設線寬、焊盤編號。
// 數值與規則來自 KiCad 10.0.8 的實測（`rec-fpedit3.sh`、`rec-fpedit4.sh` 的 `d-*`）：見 DECISIONS.md D14-3。
import { round6, type Vec2 } from '@webos/eda-core';
import type { GraphicDefaults, LayerClass } from '@webos/kicad-ui';

export { DEFAULT_GRAPHIC_DEFAULTS } from '@webos/kicad-ui';
export type { GraphicDefaults, LayerClass };

/** 圖層屬於 Graphics Defaults 的哪一列（`BOARD_DESIGN_SETTINGS::GetLayerClass`）。 */
export function layerClassOf(layer: string): LayerClass {
  if (layer.endsWith('.Cu')) return 'copper';
  if (layer === 'Edge.Cuts') return 'edge';
  if (layer.endsWith('.SilkS')) return 'silk';
  if (layer.endsWith('.CrtYd')) return 'courtyard';
  if (layer.endsWith('.Fab')) return 'fab';
  return 'other';
}

export const lineWidthFor = (layer: string, d: GraphicDefaults): number => d.classes[layerClassOf(layer)].lineWidth;

/**
 * 角度約束（`GetVectorSnapped45`）：水平、垂直、45°。|dx| > 2.414·|dy| 取水平，|dy| > 2.414·|dx| 取垂直，
 * 其餘取斜線（兩軸都取較大的那個長度）。
 */
export function snap45(from: Vec2, to: Vec2): Vec2 {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax > ay * 2.414) return { x: to.x, y: from.y };
  if (ay > ax * 2.414) return { x: from.x, y: to.y };
  const m = Math.max(ax, ay);
  return { x: from.x + Math.sign(dx) * m, y: from.y + Math.sign(dy) * m };
}

export const samePoint = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

/**
 * 多邊形工具在 45° 模式下，從 `last` 走到游標 `cur`：不在 45° 倍數上時補一個折點，兩條路徑擇一——
 * 軸向段在前（沿長的那一軸走 `||dx|−|dy||`）再走 45° 斜線，或斜線在前再走軸向——取與上一段方向轉角較小的那一條，
 * 一樣大取軸向在前（`prev` 是上一個頂點，沒有時軸向在前）。
 * 實測（10.0.8）：上一段向東，(3,−2)→(0,3) 折在 (3,0)；上一段朝西南，(1,3)→(−2,1) 折在 (0,3)；
 * 上一段朝西北，(−2,1)→(−3,−1) 折在 (−3,0)（斜線繼續）。回傳要加入的點（折點在前，最後一個是 `cur`）。
 */
export function polyLeader(prev: Vec2 | undefined, last: Vec2, cur: Vec2): Vec2[] {
  const dx = cur.x - last.x;
  const dy = cur.y - last.y;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < 1e-9 || ay < 1e-9 || Math.abs(ax - ay) < 1e-9) return [cur];
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const d = Math.min(ax, ay);
  const straightDir: Vec2 = ax > ay ? { x: sx, y: 0 } : { x: 0, y: sy };
  const straightBend: Vec2 = ax > ay ? { x: last.x + sx * (ax - d), y: last.y } : { x: last.x, y: last.y + sy * (ay - d) };
  const diagBend: Vec2 = { x: last.x + sx * d, y: last.y + sy * d };
  let useDiag = false;
  if (prev) {
    const px = Math.sign(last.x - prev.x);
    const py = Math.sign(last.y - prev.y);
    const turn = (v: Vec2): number => {
      const dot = px * v.x + py * v.y;
      return Math.acos(Math.max(-1, Math.min(1, dot / (Math.hypot(px, py) * Math.hypot(v.x, v.y) || 1))));
    };
    useDiag = turn({ x: sx, y: sy }) < turn(straightDir) - 1e-9;
  }
  return [useDiag ? diagBend : straightBend, cur];
}

/**
 * 多邊形收尾時最後一點到起點的封閉線段，同樣依轉角補折點（實測：(−3,−2)(3,−2)(3,0)(0,3) 封閉補 (−3,0)）。
 * 回傳要補的折點（可能沒有）。
 */
export function polyClosingBend(prev: Vec2 | undefined, last: Vec2, first: Vec2): Vec2[] {
  const b = polyLeader(prev, last, first);
  return b.length === 2 ? [b[0]!] : [];
}

/** 移除共線的頂點與重複點（封閉多邊形，頭尾相接）：`SHAPE_LINE_CHAIN::Simplify`。 */
export function simplifyClosed(pts: readonly Vec2[]): Vec2[] {
  let out = pts.filter((p, i) => i === 0 || !samePoint(p, pts[i - 1]!));
  if (out.length > 1 && samePoint(out[0]!, out[out.length - 1]!)) out = out.slice(0, -1);
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length]!;
      const b = out[i]!;
      const c = out[(i + 1) % out.length]!;
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      if (Math.abs(cross) < 1e-9 && dot > 0) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

/**
 * 弧工具：圓心、起點（定半徑與起始角）、終點（只取角度）。游標繞著圓心連續累計角度（`sweep`，弧度，
 * 以螢幕座標 y 向下為正＝順時針），所以可以轉過 180°。一次跳到正對面（剛好 180°，沒有中間的滑鼠移動）時實測
 * 走「上方」那一側（`sweep = −π`）。
 */
export function stepSweep(center: Vec2, cursor: Vec2, last: number, sweep: number): { angle: number; sweep: number } {
  const a = Math.atan2(cursor.y - center.y, cursor.x - center.x);
  let d = a - last;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  if (Math.abs(d - Math.PI) < 1e-9) d = -Math.PI;
  const next = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, sweep + d));
  return { angle: a, sweep: next };
}

/**
 * 弧的掃角在「約束」狀態下吸到 45° 的倍數（實測第九輪：起點在 0°，游標一次跳到 9.5°、18.4° 沒有畫出弧，
 * 26.6°、33.7°、45°、63.4° 都存成 45°）；取最近的倍數，剛好一半時往遠離 0 的方向進位。
 */
export function snapSweep45(sweep: number): number {
  const q = Math.PI / 4;
  return Math.sign(sweep) * Math.round(Math.abs(sweep) / q + 1e-9) * q;
}

/** 圓心、起點與累計角度 → `(fp_arc (start)(mid)(end))` 的三點；KiCad 存檔時弧一律順時針，反向的交換起訖。 */
export function arcPoints3(center: Vec2, start: Vec2, sweep: number): { start: Vec2; mid: Vec2; end: Vec2 } {
  const r = Math.hypot(start.x - center.x, start.y - center.y);
  const a0 = Math.atan2(start.y - center.y, start.x - center.x);
  const at = (a: number): Vec2 => ({ x: round6(center.x + r * Math.cos(a)), y: round6(center.y + r * Math.sin(a)) });
  const s = at(a0);
  const e = at(a0 + sweep);
  const m = at(a0 + sweep / 2);
  return sweep < 0 ? { start: e, mid: m, end: s } : { start: s, mid: m, end: e };
}

/** 下一個焊盤編號：上一個編號的數字尾巴加一，跳過已用的（實測：已有 1、3 時新增得到 2，再一個得到 4）。 */
export function nextPadNumber(last: string | undefined, used: ReadonlySet<string>): string {
  const m = /^(.*?)(\d+)$/.exec(last ?? '');
  const prefix = m ? m[1]! : '';
  let n = m ? Number(m[2]) : 0;
  for (let i = 0; i < 100000; i++) {
    n += 1;
    const cand = `${prefix}${n}`;
    if (!used.has(cand)) return cand;
  }
  return `${prefix}${n}`;
}

/**
 * 拖曳移動時游標吸附的導引線（畫面上的洋紅色虛線）：通過按下那一點的水平、垂直與兩條 45° 線；
 * 游標到最近那條線的垂直距離在 `tol` 內就投影到線上，否則不動（實測 10.0.8：第七輪 `ds1`–`ds8`，
 * 44.37 px/mm 時 0.72 mm（32 px）吸附、0.84 mm（37 px）不吸附，門檻在兩者之間；確切值沒量到）。
 */
export function guideSnap(origin: Vec2, cur: Vec2, tol: number): Vec2 {
  const dx = cur.x - origin.x;
  const dy = cur.y - origin.y;
  const diag = (dx + dy) / 2;
  const anti = (dx - dy) / 2;
  const cands: { d: number; p: Vec2 }[] = [
    { d: Math.abs(dy), p: { x: cur.x, y: origin.y } },
    { d: Math.abs(dx), p: { x: origin.x, y: cur.y } },
    { d: Math.abs(dx - dy) / Math.SQRT2, p: { x: origin.x + diag, y: origin.y + diag } },
    { d: Math.abs(dx + dy) / Math.SQRT2, p: { x: origin.x + anti, y: origin.y - anti } },
  ];
  const best = cands.reduce((a, b) => (b.d < a.d ? b : a));
  return best.d <= tol ? best.p : cur;
}
