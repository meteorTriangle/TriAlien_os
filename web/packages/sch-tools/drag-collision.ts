/**
 * Drag net collisions（Colors › Drag net collisions）：拖曳（G）符號時，腳位落在另一個「具名網路」的物件上
 * （會把兩個網路短路）的位置畫一個圓圈。規格取自 KiCad 10.0.8 的錄製（`rec-drag*.sh`）：
 *   - 圓的半徑 58 mil，外圈線寬 6 mil；內部以色彩的 0.08 倍透明度填色，外圈為 0.8 倍。
 *   - 只有拖曳（Drag）會畫；一般移動（Move）沒有圓圈。
 * 與 KiCad 的差異：KiCad 的拖曳會把導線以直角重新繞線，圓圈也畫在繞線轉角碰到其他網路的位置；這裡的導線只拉伸端點，
 * 所以圓圈只在腳位新位置出現。兩個沒有名稱的網路（只靠腳位自動命名）接在一起不算碰撞——錄製只涵蓋具名網路。
 */
import type { SList, Vec2 } from '@webos/eda-core';
import type { SchGraph, GItem } from './graph';
import { parseCssColor, formatCssColor } from './dnp';

export const DRAG_COLLISION_RADIUS_MM = 1.4732;
export const DRAG_COLLISION_RING_MM = 0.1524;

const HIER_LABEL_PRIORITY = 3;

/** 圓圈填色與外圈的顏色（沿用 Drag net collisions 的色彩，改透明度）。 */
export function collisionColors(css: string): { fill: string; ring: string } {
  const c = parseCssColor(css);
  if (!c) return { fill: css, ring: css };
  return { fill: formatCssColor({ ...c, a: c.a * 0.08 }), ring: formatCssColor({ ...c, a: c.a * 0.8 }) };
}

const near = (a: Vec2, b: Vec2, eps: number): boolean => Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;

function onSegment(p: Vec2, a: Vec2, b: Vec2, eps: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return near(p, a, eps);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  const cx = a.x + t * dx - p.x;
  const cy = a.y + t * dy - p.y;
  return cx * cx + cy * cy <= eps * eps;
}

/**
 * 拖曳 `symbols`（位移 `off`）時的碰撞位置：被拖曳符號的每個腳位在新位置上，若落在另一個具名網路的
 * 腳位、階層腳位、標籤端點或導線上，而原本的網路也有名稱，該點就是一處碰撞。
 */
export function dragCollisions(graph: SchGraph, sheetIndex: number, symbols: ReadonlySet<SList>, off: Vec2, eps = 1e-3): Vec2[] {
  if (symbols.size === 0 || (off.x === 0 && off.y === 0)) return [];
  const items = graph.bySheet.get(sheetIndex) ?? [];
  const netOf = (it: GItem): number => graph.subs[it.sub]?.net ?? -1;
  const named = (net: number): boolean => (graph.nets[net]?.drivers ?? []).some((d) => d.priority >= HIER_LABEL_PRIORITY);
  const dragged = items.filter((it) => it.kind === 'pin' && it.pin && symbols.has(it.pin.symbolNode));
  const others = items.filter((it) => !(it.kind === 'pin' && it.pin && symbols.has(it.pin.symbolNode)));
  const out: Vec2[] = [];
  const seen = new Set<string>();
  for (const d of dragged) {
    const n1 = netOf(d);
    if (n1 < 0 || !named(n1)) continue;
    const p = { x: d.at.x + off.x, y: d.at.y + off.y };
    const hit = others.some((o) => {
      const n2 = netOf(o);
      if (n2 < 0 || n2 === n1 || !named(n2)) return false;
      switch (o.kind) {
        case 'pin':
        case 'sheetpin':
        case 'label':
        case 'global':
        case 'hier':
          return near(p, o.at, eps);
        case 'wire':
          return o.end !== undefined && onSegment(p, o.at, o.end, eps);
        default:
          return false;
      }
    });
    const k = `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
    if (hit && !seen.has(k)) {
      seen.add(k);
      out.push(p);
    }
  }
  return out;
}
