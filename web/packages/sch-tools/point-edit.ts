// 點編輯器：選取單一圖形時顯示的把手（頂點、矩形的角與邊、圓的圓心與半徑、弧的三點、貝茲曲線的四點）與拖曳它們的修改。
// 純函式（直接改節點的座標）；畫面與拖曳在原理圖的 main.ts。
import { SList, list, type Vec2 } from '@webos/eda-core';
import { editArc, type ArcEditMode } from './arc-edit';

export interface PointHandle {
  id: number;
  at: Vec2;
  kind: 'vertex' | 'edge' | 'center' | 'radius';
}

const xy = (n: SList | undefined): Vec2 | undefined => (n ? { x: n.argNum(0), y: n.argNum(1) } : undefined);
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

function ptsOf(node: SList): Vec2[] {
  return (node.child('pts')?.children('xy') ?? []).map((p) => ({ x: p.argNum(0), y: p.argNum(1) }));
}

function rectBox(node: SList): { x0: number; y0: number; x1: number; y1: number } | undefined {
  const a = xy(node.child('start'));
  const b = xy(node.child('end'));
  return a && b ? { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) } : undefined;
}

/** 可以用點編輯器改的物件種類。 */
export const POINT_EDITABLE = new Set(['wire', 'bus', 'polyline', 'rectangle', 'circle', 'arc', 'bezier', 'rule_area']);

/** 規則區域的多邊形（`rule_area` 裡的 `polyline`）；它是封閉的，最後一點接回第一點。 */
const ruleAreaPoly = (node: SList): SList | undefined => node.child('polyline');

export function pointHandles(node: SList): PointHandle[] {
  switch (node.head) {
    case 'rule_area': {
      const poly = ruleAreaPoly(node);
      const pts = poly ? ptsOf(poly) : [];
      const verts = pts.map((at, id) => ({ id, at, kind: 'vertex' as const }));
      // 每一邊（含最後一點到第一點的封閉邊）的中點是「插入頂點」把手
      const mids = pts.map((p, i) => {
        const q = pts[(i + 1) % pts.length]!;
        return { id: pts.length + i, at: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, kind: 'edge' as const };
      });
      return pts.length < 3 ? verts : [...verts, ...mids];
    }
    case 'wire':
    case 'bus':
    case 'bezier':
      return ptsOf(node).map((at, id) => ({ id, at, kind: 'vertex' as const }));
    case 'polyline': {
      // 頂點之外，每一段的中點是「插入頂點」把手（id 從頂點數開始；拖曳時在該段插入一個頂點）
      const pts = ptsOf(node);
      const verts = pts.map((at, id) => ({ id, at, kind: 'vertex' as const }));
      const mids = pts.slice(1).map((p, i) => ({ id: pts.length + i, at: { x: (p.x + pts[i]!.x) / 2, y: (p.y + pts[i]!.y) / 2 }, kind: 'edge' as const }));
      return [...verts, ...mids];
    }
    case 'rectangle': {
      const b = rectBox(node);
      if (!b) return [];
      const mx = (b.x0 + b.x1) / 2;
      const my = (b.y0 + b.y1) / 2;
      return [
        { id: 0, at: { x: b.x0, y: b.y0 }, kind: 'vertex' },
        { id: 1, at: { x: b.x1, y: b.y0 }, kind: 'vertex' },
        { id: 2, at: { x: b.x1, y: b.y1 }, kind: 'vertex' },
        { id: 3, at: { x: b.x0, y: b.y1 }, kind: 'vertex' },
        { id: 4, at: { x: mx, y: b.y0 }, kind: 'edge' },
        { id: 5, at: { x: b.x1, y: my }, kind: 'edge' },
        { id: 6, at: { x: mx, y: b.y1 }, kind: 'edge' },
        { id: 7, at: { x: b.x0, y: my }, kind: 'edge' },
      ];
    }
    case 'circle': {
      const c = xy(node.child('center'));
      if (!c) return [];
      return [{ id: 0, at: c, kind: 'center' }, { id: 1, at: { x: c.x + node.num('radius', 0), y: c.y }, kind: 'radius' }];
    }
    case 'arc':
      return (['start', 'mid', 'end'] as const).flatMap((k, id) => {
        const at = xy(node.child(k));
        return at ? [{ id, at, kind: 'vertex' as const }] : [];
      });
    default:
      return [];
  }
}

function setXY(node: SList, name: string, p: Vec2): void {
  const n = node.child(name);
  if (n) n.items.splice(1, n.items.length - 1, round6(p.x), round6(p.y));
}

/** 把手 `id` 拖到 `to`（直接改節點；呼叫端負責包成可復原的步驟）。 */
export function movePoint(node: SList, id: number, to: Vec2, arcMode: ArcEditMode = 'center'): void {
  switch (node.head) {
    case 'rule_area': {
      const poly = ruleAreaPoly(node);
      if (!poly) return;
      const pts = ptsOf(poly);
      // 邊 i（pts[i] → pts[i+1]，最後一邊接回第一點）的把手：在 pts[i] 之後插入新頂點
      if (id >= pts.length) pts.splice(id - pts.length + 1, 0, to);
      else if (pts[id]) pts[id] = to;
      else return;
      const pn = poly.child('pts')!;
      pn.items.splice(1, pn.items.length - 1, ...pts.map((p) => list('xy', round6(p.x), round6(p.y))));
      return;
    }
    case 'wire':
    case 'bus':
    case 'polyline':
    case 'bezier': {
      const pts = ptsOf(node);
      if (node.head === 'polyline' && id >= pts.length) pts.splice(id - pts.length + 1, 0, to);
      else if (pts[id]) pts[id] = to;
      else return;
      const pn = node.child('pts')!;
      pn.items.splice(1, pn.items.length - 1, ...pts.map((p) => list('xy', round6(p.x), round6(p.y))));
      return;
    }
    case 'rectangle': {
      const b = rectBox(node);
      if (!b) return;
      let { x0, y0, x1, y1 } = b;
      if (id === 0 || id === 3 || id === 7) x0 = to.x;
      if (id === 1 || id === 2 || id === 5) x1 = to.x;
      if (id === 0 || id === 1 || id === 4) y0 = to.y;
      if (id === 2 || id === 3 || id === 6) y1 = to.y;
      setXY(node, 'start', { x: Math.min(x0, x1), y: Math.min(y0, y1) });
      setXY(node, 'end', { x: Math.max(x0, x1), y: Math.max(y0, y1) });
      return;
    }
    case 'circle': {
      const c = xy(node.child('center'));
      if (!c) return;
      if (id === 0) setXY(node, 'center', to);
      else node.set('radius', [round6(Math.max(0.01, Math.hypot(to.x - c.x, to.y - c.y)))]);
      return;
    }
    case 'arc': {
      const name = (['start', 'mid', 'end'] as const)[id];
      const s0 = xy(node.child('start'));
      const m0 = xy(node.child('mid'));
      const e0 = xy(node.child('end'));
      if (!name) return;
      if (!s0 || !m0 || !e0) return setXY(node, name, to);
      const r = editArc({ start: s0, mid: m0, end: e0 }, name, to, arcMode);
      setXY(node, 'start', r.start);
      setXY(node, 'mid', r.mid);
      setXY(node, 'end', r.end);
      return;
    }
    default:
  }
}
