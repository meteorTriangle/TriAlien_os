// 多邊形三角化（耳切法，支援孔）與圓弧展開。純邏輯。

export interface Tessellation {
  /** 所有環的座標串接（x0, y0, x1, y1, …）：先外環，後孔。 */
  vertices: number[];
  /** 三角形頂點索引（每 3 個一組，指向 vertices 的點編號）。 */
  indices: number[];
}

interface N {
  i: number;
  x: number;
  y: number;
  prev: N;
  next: N;
}

type Ring = ArrayLike<number>;

/** 有號面積（鞋帶公式，y 向上時逆時針為正）。 */
export function ringArea(r: Ring): number {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += (r[2 * j] + r[2 * i]) * (r[2 * i + 1] - r[2 * j + 1]);
  return a / 2;
}

const cross = (a: N, b: N, c: N) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
const same = (a: N, b: N) => a.x === b.x && a.y === b.y;

/** 把環建成雙向環狀串列；wantPositive 為 true 時方向為正面積（逆時針），否則為負。 */
function linkedList(ring: Ring, offset: number, wantPositive: boolean): N | null {
  const n = ring.length / 2;
  const reverse = ringArea(ring) > 0 !== wantPositive;
  let last: N | null = null;
  let first: N | null = null;
  for (let k = 0; k < n; k++) {
    const idx = reverse ? n - 1 - k : k;
    const node = { i: offset + idx, x: ring[2 * idx], y: ring[2 * idx + 1] } as N;
    if (last && last.x === node.x && last.y === node.y) continue;
    if (!first) {
      first = node;
      node.prev = node;
      node.next = node;
    } else {
      node.prev = last!;
      node.next = first;
      last!.next = node;
      first.prev = node;
    }
    last = node;
  }
  if (first && last && first !== last && same(first, last)) {
    last.prev.next = first;
    first.prev = last.prev;
    last = first.prev;
  }
  if (!first || first.next === first || first.next.next === first) return null;
  return first;
}

function removeNode(p: N) {
  p.next.prev = p.prev;
  p.prev.next = p.next;
}

/** 移除重複點與共線點；回傳是否有移除。 */
function filterPoints(start: N): { start: N; removed: boolean } {
  let removed = false;
  let p = start;
  let again: boolean;
  do {
    again = false;
    if (p.next !== p && (same(p, p.next) || cross(p.prev, p, p.next) === 0)) {
      removeNode(p);
      removed = true;
      p = start = p.prev;
      if (p === p.next) break;
      again = true;
    } else {
      p = p.next;
    }
  } while (again || p !== start);
  return { start, removed };
}

function inTriangle(a: N, b: N, c: N, p: N): boolean {
  const d1 = (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
  const d2 = (p.x - c.x) * (b.y - c.y) - (b.x - c.x) * (p.y - c.y);
  const d3 = (p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y);
  return d1 >= 0 && d2 >= 0 && d3 >= 0;
}

function isEar(ear: N): boolean {
  const a = ear.prev;
  const b = ear;
  const c = ear.next;
  if (cross(a, b, c) <= 0) return false; // 反凹或共線
  for (let p = c.next; p !== a; p = p.next) {
    if (same(p, a) || same(p, b) || same(p, c)) continue;
    if (inTriangle(a, b, c, p) && cross(p.prev, p, p.next) <= 0) return false;
  }
  return true;
}

function earcutLinked(start: N, indices: number[]) {
  let ear = start;
  let stop = start;
  let guard = 0;
  while (ear.prev !== ear.next) {
    if (++guard > 1e7) break;
    const prev = ear.prev;
    const next = ear.next;
    if (isEar(ear)) {
      indices.push(prev.i, ear.i, next.i);
      removeNode(ear);
      ear = next.next;
      stop = next.next;
      continue;
    }
    ear = next;
    if (ear !== stop) continue;
    // 繞了一圈都沒有耳朵：先清掉共線點，再不行就硬切一個凸頂點（輸入不是簡單多邊形時才會發生）。
    const f = filterPoints(ear);
    if (f.removed) {
      ear = stop = f.start;
      continue;
    }
    let p = ear;
    let found: N | null = null;
    do {
      if (cross(p.prev, p, p.next) > 0) {
        found = p;
        break;
      }
      p = p.next;
    } while (p !== ear);
    if (!found) break;
    indices.push(found.prev.i, found.i, found.next.i);
    const nx = found.next;
    removeNode(found);
    ear = stop = nx;
  }
}

function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[2 * i];
    const yi = ring[2 * i + 1];
    const xj = ring[2 * j];
    const yj = ring[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  const o1 = o(ax, ay, bx, by, cx, cy);
  const o2 = o(ax, ay, bx, by, dx, dy);
  const o3 = o(cx, cy, dx, dy, ax, ay);
  const o4 = o(cx, cy, dx, dy, bx, by);
  return o1 !== o2 && o3 !== o4 && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
}

/** 孔的最左頂點與外環上的某個頂點連橋：選最近且連線不與任何邊交叉、且在多邊形內部的頂點。 */
function findBridge(h: N, outer: N, outerRing: Ring, holeRings: Ring[]): N | null {
  const cands: N[] = [];
  let p = outer;
  do {
    cands.push(p);
    p = p.next;
  } while (p !== outer);
  cands.sort((a, b) => (a.x - h.x) ** 2 + (a.y - h.y) ** 2 - ((b.x - h.x) ** 2 + (b.y - h.y) ** 2));
  const rings: Ring[] = [outerRing, ...holeRings];
  for (const v of cands) {
    let ok = true;
    // 與目前串列（外環＋已接上的孔）的邊不可交叉
    let q = outer;
    do {
      if (segmentsCross(h.x, h.y, v.x, v.y, q.x, q.y, q.next.x, q.next.y)) {
        ok = false;
        break;
      }
      q = q.next;
    } while (q !== outer);
    if (!ok) continue;
    for (const r of holeRings) {
      const n = r.length / 2;
      for (let i = 0, j = n - 1; i < n && ok; j = i++) if (segmentsCross(h.x, h.y, v.x, v.y, r[2 * j], r[2 * j + 1], r[2 * i], r[2 * i + 1])) ok = false;
      if (!ok) break;
    }
    if (!ok) continue;
    const mx = (h.x + v.x) / 2;
    const my = (h.y + v.y) / 2;
    if (!pointInRing(mx, my, rings[0])) continue;
    if (rings.slice(1).some((r) => pointInRing(mx, my, r))) continue;
    return v;
  }
  return null;
}

function splice(a: N, b: N): N {
  const a2 = { i: a.i, x: a.x, y: a.y } as N;
  const b2 = { i: b.i, x: b.x, y: b.y } as N;
  const an = a.next;
  const bp = b.prev;
  a.next = b;
  b.prev = a;
  a2.next = an;
  an.prev = a2;
  b2.next = a2;
  a2.prev = b2;
  bp.next = b2;
  b2.prev = bp;
  return b2;
}

/**
 * 三角化簡單多邊形（可含孔）。輸入為平面座標的環（x0, y0, x1, y1, …），首尾不需重複；不論順逆時針皆可。
 * 孔必須在外環內且彼此不相交。無法三角化（少於 3 個有效頂點）時回傳空的 indices。
 */
export function triangulate(outer: Ring, holes: Ring[] = []): Tessellation {
  const vertices: number[] = Array.from(outer);
  const indices: number[] = [];
  let outerNode = outer.length >= 6 ? linkedList(outer, 0, true) : null;
  if (!outerNode) return { vertices, indices };
  const holeNodes: { node: N; ring: Ring; left: N }[] = [];
  let offset = outer.length / 2;
  for (const hole of holes) {
    for (let k = 0; k < hole.length; k++) vertices.push(hole[k]);
    const node = hole.length >= 6 ? linkedList(hole, offset, false) : null;
    offset += hole.length / 2;
    if (!node) continue;
    let left = node;
    for (let p = node.next; p !== node; p = p.next) if (p.x < left.x || (p.x === left.x && p.y < left.y)) left = p;
    holeNodes.push({ node, ring: hole, left });
  }
  holeNodes.sort((a, b) => a.left.x - b.left.x);
  for (let k = 0; k < holeNodes.length; k++) {
    const hn = holeNodes[k];
    const rest = [hn.ring, ...holeNodes.slice(k + 1).map((x) => x.ring)];
    const bridge = findBridge(hn.left, outerNode, outer, rest);
    if (!bridge) continue; // 找不到可見的連橋（孔在外環外或相交）：略過這個孔
    splice(bridge, hn.left);
    outerNode = bridge;
  }
  const f = filterPoints(outerNode);
  earcutLinked(f.start, indices);
  return { vertices, indices };
}

/** 圓弧（角度為弧度，y 向下的畫面上順時針為正）展開為折線點（x0, y0, …）。tolerance 為弦高誤差。 */
export function flattenArc(cx: number, cy: number, r: number, a0: number, sweep: number, tolerance = 0.1): number[] {
  const absR = Math.abs(r);
  const step = absR <= tolerance ? Math.PI / 2 : 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / absR)));
  const n = Math.max(1, Math.min(4096, Math.ceil(Math.abs(sweep) / Math.max(step, 1e-3))));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (sweep * i) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

/** 圓形展開為正多邊形（不含重複的終點）。 */
export function circleRing(cx: number, cy: number, r: number, tolerance = 0.1): number[] {
  const pts = flattenArc(cx, cy, r, 0, Math.PI * 2, tolerance);
  return pts.slice(0, pts.length - 2);
}
