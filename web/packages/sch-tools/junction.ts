import { readPts, type SList, type SchematicDoc, type Vec2 } from '@webos/eda-core';
import { symbolPinPositions } from './graph';

export interface JunctionAnalysis {
  /** 依 KiCad 規則必須有 junction 的點。 */
  required: Vec2[];
  /** 目前檔案內的 junction。 */
  existing: { node: SList; at: Vec2 }[];
  /** 需要但沒有的點。 */
  missing: Vec2[];
  /** 有但不需要的 junction。 */
  redundant: SList[];
}

const key = (p: Vec2): string => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;

interface Seg {
  a: Vec2;
  b: Vec2;
}

function onSegmentInterior(p: Vec2, s: Seg): boolean {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return false;
  const t = ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / len2;
  if (t <= 1e-9 || t >= 1 - 1e-9) return false;
  return Math.hypot(s.a.x + t * dx - p.x, s.a.y + t * dy - p.y) <= 1.5e-4;
}

/**
 * 依 KiCad 的 `IsExplicitJunctionNeeded` 規則計算哪些點需要 junction：
 * 某個點上（導線端點 ＋ 符號腳位）≥ 3 個，或有導線從中間穿過且該點還有端點／腳位。
 * wire 與 bus 各自獨立計算。
 */
export function analyzeJunctions(doc: SchematicDoc): JunctionAnalysis {
  const wires: Seg[] = [];
  const buses: Seg[] = [];
  for (const [list, out] of [[doc.wires(), wires], [doc.buses(), buses]] as const) {
    for (const n of list) {
      const p = readPts(n.child('pts'));
      if (p.length >= 2) out.push({ a: p[0]!, b: p[1]! });
    }
  }
  // 同一個符號在同一點疊了好幾支腳（stacked pins）只算一個連接點
  const pinPts: Vec2[] = [];
  for (const sym of doc.symbolNodes()) {
    const seen = new Set<string>();
    for (const p of symbolPinPositions(doc, sym)) {
      const k = key(p.at);
      if (seen.has(k)) continue;
      seen.add(k);
      pinPts.push(p.at);
    }
  }
  for (const sh of doc.sheets()) for (const p of sh.pins) pinPts.push(p.at);

  const required = new Map<string, Vec2>();
  const evaluate = (segs: Seg[], extra: Vec2[]): void => {
    const ends = new Map<string, { at: Vec2; n: number }>();
    const bump = (p: Vec2): void => {
      const k = key(p);
      const e = ends.get(k);
      if (e) e.n++;
      else ends.set(k, { at: p, n: 1 });
    };
    for (const s of segs) {
      bump(s.a);
      bump(s.b);
    }
    for (const p of extra) bump(p);
    // 網格索引找穿過的線段
    const cell = 5.08;
    const grid = new Map<string, Seg[]>();
    for (const s of segs) {
      const x0 = Math.floor(Math.min(s.a.x, s.b.x) / cell);
      const x1 = Math.floor(Math.max(s.a.x, s.b.x) / cell);
      const y0 = Math.floor(Math.min(s.a.y, s.b.y) / cell);
      const y1 = Math.floor(Math.max(s.a.y, s.b.y) / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) continue;
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = `${x}:${y}`;
        let g = grid.get(k);
        if (!g) grid.set(k, (g = []));
        g.push(s);
      }
    }
    for (const [k, e] of ends) {
      let mid = 0;
      for (const s of grid.get(`${Math.floor(e.at.x / cell)}:${Math.floor(e.at.y / cell)}`) ?? []) if (onSegmentInterior(e.at, s)) mid++;
      if (e.n >= 3 || (mid > 0 && e.n >= 1)) required.set(k, e.at);
    }
  };
  // 腳位只屬於 wire 領域；bus 領域只看 bus 端點
  evaluate(wires, pinPts);
  evaluate(buses, []);

  const existing = doc.junctions().map((node) => {
    const at = node.child('at');
    return { node, at: { x: at?.argNum(0) ?? 0, y: at?.argNum(1) ?? 0 } };
  });
  const have = new Set(existing.map((e) => key(e.at)));
  const missing = [...required].filter(([k]) => !have.has(k)).map(([, p]) => p);
  const redundant = existing.filter((e) => !required.has(key(e.at))).map((e) => e.node);
  return { required: [...required.values()], existing, missing, redundant };
}
