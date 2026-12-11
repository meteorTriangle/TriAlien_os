// 多選走線時訊息面板的 Selected 2D Length 與 Selected 2D Copper Area（16-G，rec-pcb65）：
// 長度是各段長度的和（useg-u1：N1 三段 17.0000 mm；uvia1-u：12.4853 mm）。面積是各段（兩端半圓的長圓）聯集的面積，圓用
// KiCad 誤差 0.005 mm 的內接多邊形（線寬 0.2 時 10 邊：N1 三段共線 3.429 mm²＝3.4＋一個 10 邊形；N3 兩段 45° 轉角 2.526 mm²）。
// 有過孔時 KiCad 的面積（uvia2-u：3.66 mm²）和這裡試過的幾種算法都對不上，先不顯示。
import { arcToPolyline, pointInPolygon, type BoardShape, type SList, type Track, type Vec2 } from '@webos/eda-core';
import { isDielectric, type Stackup } from '@webos/pcb-core';
import { connectedCopper } from './track-connect';

/** KiCad 把圓轉成多邊形時的最大誤差（mm）。 */
const MAX_ERROR = 0.005;

/** 半徑 r 的圓要幾邊（內接、誤差不超過 MAX_ERROR），至少 8。 */
export function circleSegments(r: number): number {
  if (r <= MAX_ERROR) return 8;
  return Math.max(8, Math.ceil(Math.PI / Math.acos(1 - MAX_ERROR / r)));
}

/** 中心線（折線）加寬成的外形：各段一個長圓（逆時針）。 */
function capsules(pts: readonly Vec2[], width: number): Vec2[][] {
  const r = width / 2;
  const n = circleSegments(r);
  const half = n / 2;
  const out: Vec2[][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const poly: Vec2[] = [];
    // b 端的半圓（從 -90° 轉到 +90°），再 a 端的半圓；邊數是奇數時多的一邊給 b 端
    const kb = Math.ceil(half);
    const ka = Math.floor(half);
    for (let k = 0; k <= kb; k++) {
      const t = ang - Math.PI / 2 + (Math.PI * k) / kb;
      poly.push({ x: b.x + r * Math.cos(t), y: b.y + r * Math.sin(t) });
    }
    for (let k = 0; k <= ka; k++) {
      const t = ang + Math.PI / 2 + (Math.PI * k) / ka;
      poly.push({ x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t) });
    }
    out.push(poly);
  }
  return out;
}

const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;

/**
 * 多個逆時針簡單多邊形的聯集面積：每條邊切在和別的多邊形的交點上，留下不在別的多邊形裡面的小段，用鞋帶公式加總。
 * 和別的多邊形的邊重合的小段：同方向只留編號小的、反方向都不留。
 */
export function unionArea(polys: readonly Vec2[][]): number {
  const boxes = polys.map((p) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of p) {
      x0 = Math.min(x0, q.x);
      y0 = Math.min(y0, q.y);
      x1 = Math.max(x1, q.x);
      y1 = Math.max(y1, q.y);
    }
    return { x0, y0, x1, y1 };
  });
  const EPS = 1e-12;
  let sum = 0;
  for (let i = 0; i < polys.length; i++) {
    const P = polys[i]!;
    const bi = boxes[i]!;
    const others = polys.map((_, j) => j).filter((j) => j !== i && boxes[j]!.x0 <= bi.x1 && boxes[j]!.x1 >= bi.x0 && boxes[j]!.y0 <= bi.y1 && boxes[j]!.y1 >= bi.y0);
    for (let e = 0; e < P.length; e++) {
      const a = P[e]!;
      const b = P[(e + 1) % P.length]!;
      const d = { x: b.x - a.x, y: b.y - a.y };
      const ts = [0, 1];
      for (const j of others) {
        const Q = polys[j]!;
        for (let f = 0; f < Q.length; f++) {
          const c = Q[f]!;
          const g = Q[(f + 1) % Q.length]!;
          const h = { x: g.x - c.x, y: g.y - c.y };
          const den = cross(d, h);
          const ac = { x: c.x - a.x, y: c.y - a.y };
          if (Math.abs(den) < EPS) {
            // 平行：共線時兩端點投影到 a→b 上也是切點
            if (Math.abs(cross(ac, d)) < 1e-12) {
              const l2 = d.x * d.x + d.y * d.y;
              for (const q of [c, g]) {
                const t = ((q.x - a.x) * d.x + (q.y - a.y) * d.y) / l2;
                if (t > 0 && t < 1) ts.push(t);
              }
            }
            continue;
          }
          const t = cross(ac, h) / den;
          const u = cross(ac, d) / den;
          if (t > 0 && t < 1 && u >= -1e-12 && u <= 1 + 1e-12) ts.push(t);
        }
      }
      ts.sort((x, y) => x - y);
      for (let k = 0; k + 1 < ts.length; k++) {
        const t0 = ts[k]!;
        const t1 = ts[k + 1]!;
        if (t1 - t0 < 1e-12) continue;
        const p0 = { x: a.x + d.x * t0, y: a.y + d.y * t0 };
        const p1 = { x: a.x + d.x * t1, y: a.y + d.y * t1 };
        const m = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
        let keep = true;
        for (const j of others) {
          const Q = polys[j]!;
          // 在 Q 的邊上？
          let onEdge = 0;
          for (let f = 0; f < Q.length && !onEdge; f++) {
            const c = Q[f]!;
            const g = Q[(f + 1) % Q.length]!;
            const h = { x: g.x - c.x, y: g.y - c.y };
            const l2 = h.x * h.x + h.y * h.y;
            const cm = { x: m.x - c.x, y: m.y - c.y };
            if (l2 < EPS || Math.abs(cross(h, cm)) / Math.sqrt(l2) > 1e-9) continue;
            const t = (cm.x * h.x + cm.y * h.y) / l2;
            if (t < 0 || t > 1) continue;
            onEdge = d.x * h.x + d.y * h.y > 0 ? 1 : -1;
          }
          if (onEdge === 1) {
            if (j < i) keep = false;
          } else if (onEdge === -1) keep = false;
          else if (pointInPolygon(m, Q)) keep = false;
          if (!keep) break;
        }
        if (keep) sum += cross(p0, p1);
      }
    }
  }
  return sum / 2;
}

/** 走線的中心線（弧轉成折線）。 */
const centerline = (t: Track): Vec2[] => (t.kind === 'arc' && t.mid ? arcToPolyline({ start: t.start, mid: t.mid, end: t.end }, MAX_ERROR) : [t.start, t.end]);

/** 選取的走線的總長（mm）。 */
export function tracksLength(tracks: readonly Track[]): number {
  let l = 0;
  for (const t of tracks) {
    const p = centerline(t);
    for (let i = 0; i + 1 < p.length; i++) l += Math.hypot(p[i + 1]!.x - p[i]!.x, p[i + 1]!.y - p[i]!.y);
  }
  return l;
}

/** 選取的走線的銅面積（mm²，各層分開算聯集再加總）。 */
export function tracksArea(tracks: readonly Track[]): number {
  const byLayer = new Map<string, Vec2[][]>();
  for (const t of tracks) {
    const a = byLayer.get(t.layer) ?? [];
    a.push(...capsules(centerline(t), t.width));
    byLayer.set(t.layer, a);
  }
  let s = 0;
  for (const polys of byLayer.values()) s += unionArea(polys);
  return s;
}

/** 面積的顯示：小數三位、去掉尾端的 0（3.429、2.526、3.66）。 */
export const fmtArea = (v: number): string => `${v.toFixed(3).replace(/\.?0+$/, '')} mm²`;

/** 疊層裡兩層之間（含兩層）的銅與介電層厚度：通孔 F.Cu→B.Cu 在預設疊層是 0.035＋1.51＋0.035＝1.58（upad-sel）。 */
export function stackHeight(stack: Stackup, a: string, b: string): number {
  const names = stack.layers.map((l) => l.name);
  let i = names.indexOf(a);
  let j = names.indexOf(b);
  if (i < 0 || j < 0) return 0;
  if (i > j) [i, j] = [j, i];
  let t = 0;
  for (let k = i; k <= j; k++) {
    const l = stack.layers[k]!;
    if (l.type === 'copper' || isDielectric(l.type)) for (const p of l.subs) t += p.thickness ?? 0;
  }
  return t;
}

/**
 * 走線的 Routed Length：同網路、整條連線（U 的第三段）的走線長度加上過孔跨過的疊層厚度（upad-sel：N3 三段 16.7279＋過孔 1.58＝
 * 18.3079；clsel-list：N4 三段 18.8426）。過孔不在路徑上時也算進去（推定）。
 */
export function trackStats(board: BoardShape, node: SList, stack: Stackup): { routed: number; area: number } | null {
  const t = board.tracks.find((x) => x.node === node);
  if (!t) return null;
  const net = t.net ?? '';
  const set = new Set(connectedCopper(board, [{ node, kind: 'track' }], 3));
  let routed = tracksLength(board.tracks.filter((x) => set.has(x.node) && (x.net ?? '') === net));
  for (const v of board.vias) if (set.has(v.node) && (v.net ?? '') === net) routed += stackHeight(stack, v.layers[0], v.layers[1]);
  return { routed, area: tracksArea([t]) };
}
