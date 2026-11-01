// 幾何疊加示範：用 Clipper2 做聯集／交集／位移，並把結果整理成可三角化的多邊形（外環＋孔）。
import { area, pointInPolygon, type Geom, type Path } from '@webos/geom';

export interface GeomDemo {
  a: Path[];
  b: Path[];
  union: Path[];
  intersection: Path[];
  grown: Path[];
  shrunk: Path[];
  /** 開放折線位移成的帶狀輪廓。 */
  stroke: Path[];
  unionArea: number;
  intersectionArea: number;
}

const rect = (x: number, y: number, w: number, h: number): Path => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

/** 在 (cx, cy) 附近建立示範圖形；size 為方形邊長。 */
export function buildGeomDemo(g: Geom, cx: number, cy: number, size: number): GeomDemo {
  const a = [rect(cx - size * 0.75, cy - size * 0.5, size, size)];
  // 第二個圖形：菱形（45° 旋轉的方形），與第一個部分重疊
  const h = size * 0.6;
  const bx = cx + size * 0.25;
  const by = cy + size * 0.1;
  const b: Path[] = [
    [
      { x: bx, y: by - h },
      { x: bx + h, y: by },
      { x: bx, y: by + h },
      { x: bx - h, y: by },
    ],
  ];
  const union = g.union(a, b);
  const intersection = g.intersect(a, b);
  const d = size * 0.08;
  const grown = g.offset(union, d, { joinType: 'round' });
  const shrunk = g.offset(union, -d, { joinType: 'miter' });
  const line: Path = [
    { x: cx - size * 1.1, y: cy + size * 0.75 },
    { x: cx - size * 0.3, y: cy + size * 0.95 },
    { x: cx + size * 0.3, y: cy + size * 0.65 },
    { x: cx + size * 1.1, y: cy + size * 0.9 },
  ];
  const stroke = g.offset([line], d * 0.6, { endType: 'round', joinType: 'round' });
  return { a, b, union, intersection, grown, shrunk, stroke, unionArea: Math.abs(g.area(union)), intersectionArea: Math.abs(g.area(intersection)) };
}

export interface PolygonWithHoles {
  outer: Path;
  holes: Path[];
}

/** Clipper2 的輸出：外環與孔的方向相反（外環面積為正）。把每個孔歸到包含它的外環。 */
export function groupRings(paths: Path[]): PolygonWithHoles[] {
  const outers: PolygonWithHoles[] = paths.filter((p) => p.length >= 3 && area(p) > 0).map((outer) => ({ outer, holes: [] }));
  for (const p of paths) {
    if (p.length < 3 || area(p) >= 0) continue;
    const owner = outers
      .filter((o) => pointInPolygon(p[0], o.outer) !== 'outside' || p.some((pt) => pointInPolygon(pt, o.outer) === 'inside'))
      .sort((x, y) => area(x.outer) - area(y.outer))[0]; // 最小的外環包含它
    owner?.holes.push(p);
  }
  return outers;
}

export const flat = (p: Path): number[] => p.flatMap((pt) => [pt.x, pt.y]);
