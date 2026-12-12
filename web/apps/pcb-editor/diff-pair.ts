// 差分對佈線的幾何（16-J，rec-pcb71／72，D16-10）：只看 KiCad 10.0.8 的存檔推定。
//
// - 配對：網路名稱結尾 +／− 或 P／N（含 _P／_N）；結尾 + 或 P 的是正端。
// - 起點：游標下的焊盤，另一條是對方網路離它最近的焊盤（同層）。
// - 出焊盤（gateway）：兩個焊盤中心連線的垂直方向、往游標那邊。矩形類焊盤先直走「長邊＋1 nm 的 3/4」（rec-pcb71 d0：1.2 的焊盤
//   走 0.900001），再各自 45° 往中間收到差分對的間距（中心偏移＝(線寬＋間距)/2）；圓形焊盤、過孔對、帶著過孔時直接 45° 收
//   （dvia 的起點也是直接收）。
// - 中心線從收好的點用兩段 45° 到游標（第一段沿出焊盤的方向），兩條線是中心線往兩側平移（轉角斜切，ddiag）。
// - 終點：游標在對方那一對焊盤上（兩個焊盤的外框）時，照起點的方式反過來接進焊盤（dfin）。
// - 過孔對：中心線的終點是兩個過孔的中點，過孔沿最後一段的垂直方向分開（過孔直徑＋diff_pair_via_gap），兩條線在過孔前 45°
//   分開接進過孔；過孔放下後下一段從過孔直接 45° 收回差分對的間距（dvia）。
import type { BoardShape, PlacedPad, Vec2 } from '@webos/eda-core';
import { cornerPath, type TrackCornerMode } from '@webos/pcb-core';

/** 差分對的另一條網路名稱；不是差分對的網路是 null。 */
export function dpComplement(net: string): string | null {
  if (!net) return null;
  const last = net[net.length - 1]!;
  const other: Record<string, string> = { '+': '-', '-': '+', P: 'N', N: 'P' };
  return other[last] ? net.slice(0, -1) + other[last] : null;
}

/** 正端網路（結尾 + 或 P）。 */
export function dpIsPositive(net: string): boolean {
  return net.endsWith('+') || net.endsWith('P');
}

/** 差分對一端的兩個錨點（焊盤中心、過孔中心或上一段的終點）與出焊盤先直走的長度。 */
export interface DpAnchor {
  p: Vec2;
  n: Vec2;
  /** 先直走的長度（mm）：矩形類焊盤是長邊＋1 nm 的 3/4，其他 0。 */
  fan: number;
  /** 焊盤（終點判斷、外框）。 */
  pads?: readonly [PlacedPad, PlacedPad];
}

const nm = (v: number): number => Math.round(v * 1e6) / 1e6;
const P = (p: Vec2): Vec2 => ({ x: nm(p.x), y: nm(p.y) });
const add = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Vec2): number => Math.hypot(a.x, a.y);
const unit = (a: Vec2): Vec2 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
/** 法向（轉 90°）。 */
const nrm = (t: Vec2): Vec2 => ({ x: -t.y, y: t.x });
/** 線頭裡比這短的段（mm）當作沒有：游標的座標誤差（見 dpHead）。 */
const TINY_SEG = 1e-4;

/** 焊盤出焊盤先直走的長度：矩形、圓角矩形、橢圓是長邊＋1 nm 的 3/4（KiCad 以 nm 整數算，取到 nm），圓形 0。 */
export function padFan(pp: PlacedPad): number {
  const s = pp.geometry.shape;
  if (s === 'circle') return 0;
  const w = Math.max(pp.geometry.size.x, pp.geometry.size.y);
  return Math.round((Math.round(w * 1e6) + 1) * 0.75) / 1e6;
}

/** 起點的另一條：對方網路、在這一層、離起點焊盤最近的焊盤。 */
export function dpPartnerPad(board: BoardShape, start: PlacedPad, layer: string): PlacedPad | null {
  const other = dpComplement(start.net ?? '');
  if (!other) return null;
  let best: PlacedPad | null = null;
  let bd = Infinity;
  for (const f of board.footprints)
    for (const pp of f.pads) {
      if (pp.net !== other || !pp.copperLayers.includes(layer)) continue;
      const d = Math.hypot(pp.geometry.at.x - start.geometry.at.x, pp.geometry.at.y - start.geometry.at.y);
      if (d < bd) {
        bd = d;
        best = pp;
      }
    }
  return best;
}

/** 一對焊盤當錨點（正端在 p）。 */
export function padAnchor(a: PlacedPad, b: PlacedPad): DpAnchor {
  const [pp, pn] = dpIsPositive(a.net ?? '') ? [a, b] : [b, a];
  return { p: { ...pp.geometry.at }, n: { ...pn.geometry.at }, fan: Math.min(padFan(pp), padFan(pn)), pads: [pp, pn] };
}

/** 尺寸：線寬、間距、過孔對的間距（過孔直徑＋diff_pair_via_gap）。 */
export interface DpDims {
  width: number;
  gap: number;
  /** 帶著過孔時兩個過孔中心的距離；null＝沒有帶。 */
  viaPitch: number | null;
}

export interface DpHead {
  /** 正端、負端的折線（從錨點到線頭的終點）。 */
  p: Vec2[];
  n: Vec2[];
  /** 中心線（收好的點到游標或終點那一端收之前的點）。 */
  center: Vec2[];
  /** 帶著的過孔對（正端、負端的中心）。 */
  vias: [Vec2, Vec2] | null;
  /** 中心線最後一段是斜的（下一段的姿態）。 */
  lastDiagonal: boolean;
  /** 最後一段的方向（單位向量；下一段出過孔的方向）。 */
  lastDir: Vec2;
  /** 兩條線分成三段：出焊盤、收好之後（平行的那段，繞行只動這段）、接進焊盤或過孔。 */
  parts: [DpParts, DpParts];
}

export interface DpParts {
  pre: Vec2[];
  mid: Vec2[];
  post: Vec2[];
}

/** 三段接起來（去掉重複、共線的點）。 */
export function joinParts(x: DpParts): Vec2[] {
  return dedupe([...x.pre, ...x.mid, ...x.post]);
}

/** 折線往一側平移 d（轉角斜切）；side＝+1 往 nrm(方向) 那側。 */
export function offsetPolyline(pts: readonly Vec2[], d: number): Vec2[] {
  if (pts.length < 2) return pts.map((p) => ({ ...p }));
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const t0 = i > 0 ? unit(sub(pts[i]!, pts[i - 1]!)) : null;
    const t1 = i < pts.length - 1 ? unit(sub(pts[i + 1]!, pts[i]!)) : null;
    const n0 = t0 ? nrm(t0) : null;
    const n1 = t1 ? nrm(t1) : null;
    if (n0 && n1) {
      const k = 1 + dot(n0, n1);
      out.push(add(pts[i]!, { x: n0.x + n1.x, y: n0.y + n1.y }, d / (k || 1)));
    } else out.push(add(pts[i]!, (n0 ?? n1)!, d));
  }
  return out;
}

function dedupe(pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const q = P(p);
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - q.x) > 1e-9 || Math.abs(last.y - q.y) > 1e-9) out.push(q);
  }
  // 共線的中間點拿掉
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1]!;
    const b = out[i]!;
    const c = out[i + 1]!;
    if (Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 1e-12 && dot(sub(b, a), sub(c, b)) > 0) out.splice(i, 1);
  }
  return out;
}

const isDiag = (t: Vec2): boolean => Math.abs(t.x) > 1e-9 && Math.abs(t.y) > 1e-9;

/** 一端的出口：中心線起點、兩條線從錨點到收好的點（不含收好的點）。toward：中心線往哪個方向出去。 */
function gateway(a: DpAnchor, toward: Vec2, dims: DpDims, fan: number): { c0: Vec2; m: Vec2; p: Vec2[]; n: Vec2[]; side: number } {
  const mid = { x: (a.p.x + a.n.x) / 2, y: (a.p.y + a.n.y) / 2 };
  const v = sub(a.n, a.p);
  const d = len(v);
  const u = unit(v);
  let m = nrm(u);
  if (dot(sub(toward, mid), m) < 0) m = { x: -m.x, y: -m.y };
  const o = (dims.width + dims.gap) / 2;
  const c = d / 2 - o;
  const run = fan + Math.abs(c);
  const p: Vec2[] = [a.p];
  const n: Vec2[] = [a.n];
  if (fan > 0) {
    p.push(add(a.p, m, fan));
    n.push(add(a.n, m, fan));
  }
  // 正端在中心線的哪一側：nrm(m) 的 side 倍是正端的方向
  const side = dot(nrm(m), { x: -u.x, y: -u.y }) >= 0 ? 1 : -1;
  return { c0: add(mid, m, run), m, p, n, side };
}

/**
 * 差分對的線頭：從錨點 a 出去到游標 cursor（或對方那一對焊盤 end），mode 的兩段 45°，第一段沿出口方向（diagonalFirst 是 null
 * 時；給了就照它）。帶著過孔時 dims.viaPitch 是兩個過孔的距離。
 */
export function dpHead(a: DpAnchor, cursor: Vec2, dims: DpDims, mode: TrackCornerMode, opts: { end?: DpAnchor | null; diagonalFirst?: boolean | null } = {}): DpHead {
  const end = dims.viaPitch === null ? opts.end ?? null : null;
  const target = end ? { x: (end.p.x + end.n.x) / 2, y: (end.p.y + end.n.y) / 2 } : cursor;
  // 帶著過孔時起點直接收（rec-pcb71 dvia）
  const g = gateway(a, target, dims, dims.viaPitch === null ? a.fan : 0);
  const o = (dims.width + dims.gap) / 2;
  let tail: { c1: Vec2; p: Vec2[]; n: Vec2[] } | null = null;
  if (end) {
    const e = gateway(end, g.c0, dims, end.fan);
    tail = { c1: e.c0, p: [...e.p].reverse(), n: [...e.n].reverse() };
  }
  const goal = tail ? tail.c1 : target;
  const diagonalFirst = opts.diagonalFirst ?? isDiag(g.m);
  const posture = { diagonalFirst, horizontalFirst: Math.abs(g.m.x) >= Math.abs(g.m.y) };
  let center = cornerPath(g.c0, goal, mode, posture).map((p) => ({ ...p }));
  // 游標還在出口裡面或後面（離錨點比收好的點近）：不畫平行段，兩條線停在收好的點；往回畫會讓兩條線在出口交叉（16-N）
  if (center.length === 1 || (!tail && dot(sub(goal, g.c0), g.m) <= 1e-9)) center = [g.c0];
  // 游標離 45° 的軸只差一點點（< 0.1 µm）：不留那一段極短的線，終點落回軸上（16-N：瀏覽器的小數座標有 nm 級的誤差，那一段
  // 偏移之後在轉角做出往對方折的小段，P／N 之間剩 0.139 mm；放到最大一個像素也有 µm 級，使用者不會要這麼短的一段）
  if (!tail && center.length === 3) {
    const [c, k, e] = center as [Vec2, Vec2, Vec2];
    if (len(sub(e, k)) < TINY_SEG) center = [c, k];
    else if (len(sub(k, c)) < TINY_SEG) {
      const d = unit(sub(e, k));
      center = [c, add(c, d, dot(sub(e, c), d))];
    }
  }
  const lastDir = center.length >= 2 ? unit(sub(center[center.length - 1]!, center[center.length - 2]!)) : g.m;
  let vias: [Vec2, Vec2] | null = null;
  if (dims.viaPitch !== null) {
    const vp = dims.viaPitch / 2;
    const nv = nrm(lastDir);
    vias = [P(add(cursor, nv, g.side * vp)), P(add(cursor, nv, -g.side * vp))];
    // 中心線在過孔前 (vp－o) 結束，兩條線 45° 接進過孔
    const back = vp - o;
    if (center.length >= 2 && back > 0) {
      const last = center[center.length - 1]!;
      const prev = center[center.length - 2]!;
      if (len(sub(last, prev)) > back) center[center.length - 1] = add(last, lastDir, -back);
      else center.pop();
    }
  }
  // 從已經收好的一對線頭接著畫（上一次點擊的終點）而且馬上轉彎：兩條線照中心線的轉角接成 45°（外側延長、內側縮短上一段），
  // 不是從線頭各自斜切過去（那樣外側的轉角離內側太近，16-N 的 cm5 DPHY 在每個轉角點擊時間距剩 0.194 < 0.2）
  const joined = a.fan === 0 && Math.abs(len(sub(a.n, a.p)) - 2 * o) < 1e-6 && center.length >= 2;
  const offs = (d: number): Vec2[] => (joined ? offsetPolyline([add(center[0]!, g.m, -1), ...center], d).slice(1) : offsetPolyline(center, d));
  const op = center.length >= 2 ? offs(g.side * o) : [add(center[0]!, nrm(g.m), g.side * o)];
  const on = center.length >= 2 ? offs(-g.side * o) : [add(center[0]!, nrm(g.m), -g.side * o)];
  const pp: DpParts = { pre: g.p.map(P), mid: op.map(P), post: [...(tail ? tail.p : []), ...(vias ? [vias[0]] : [])].map(P) };
  const np: DpParts = { pre: g.n.map(P), mid: on.map(P), post: [...(tail ? tail.n : []), ...(vias ? [vias[1]] : [])].map(P) };
  return { p: joinParts(pp), n: joinParts(np), center: center.map(P), vias, lastDiagonal: isDiag(lastDir), lastDir, parts: [pp, np] };
}

/** 游標在對方那一對焊盤上（兩個焊盤的外框）：回傳那一對（正端在 p）。 */
export function dpEndAt(board: BoardShape, p: Vec2, nets: readonly [string, string], layer: string, exclude: ReadonlySet<object>): DpAnchor | null {
  const pads: PlacedPad[] = [];
  for (const f of board.footprints) for (const pp of f.pads) if ((pp.net === nets[0] || pp.net === nets[1]) && pp.copperLayers.includes(layer) && !exclude.has(pp.pad.node)) pads.push(pp);
  let best: DpAnchor | null = null;
  let bd = Infinity;
  for (const a of pads) {
    if (a.net !== nets[0]) continue;
    const b = pads.filter((x) => x.net === nets[1]).sort((x, y) => Math.hypot(x.geometry.at.x - a.geometry.at.x, x.geometry.at.y - a.geometry.at.y) - Math.hypot(y.geometry.at.x - a.geometry.at.x, y.geometry.at.y - a.geometry.at.y))[0];
    if (!b) continue;
    const box = [a, b].map((q) => {
      const hw = q.geometry.size.x / 2;
      const hh = q.geometry.size.y / 2;
      const r = Math.max(hw, hh);
      const rot = Math.abs(Math.round(q.geometry.rotation ?? 0)) % 180 === 90;
      const [w, h] = rot ? [hh, hw] : q.geometry.shape === 'circle' ? [r, r] : [hw, hh];
      return { minX: q.geometry.at.x - w, maxX: q.geometry.at.x + w, minY: q.geometry.at.y - h, maxY: q.geometry.at.y + h };
    });
    const minX = Math.min(box[0]!.minX, box[1]!.minX);
    const maxX = Math.max(box[0]!.maxX, box[1]!.maxX);
    const minY = Math.min(box[0]!.minY, box[1]!.minY);
    const maxY = Math.max(box[0]!.maxY, box[1]!.maxY);
    if (p.x < minX - 1e-9 || p.x > maxX + 1e-9 || p.y < minY - 1e-9 || p.y > maxY + 1e-9) continue;
    const d = Math.hypot(p.x - (a.geometry.at.x + b.geometry.at.x) / 2, p.y - (a.geometry.at.y + b.geometry.at.y) / 2);
    if (d < bd) {
      bd = d;
      best = padAnchor(a, b);
    }
  }
  return best;
}

/** 8 個方向的編號（0＝+x，逆時針每 45° 加 1；斜率不是 0／45° 時取最近的）。 */
function dir8(a: Vec2, b: Vec2): number {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  return ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
}
const obtuse = (d1: number, d2: number): boolean => {
  const d = Math.abs(d1 - d2) % 8;
  return d === 1 || d === 7;
};
function lineX(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  return add(a, r, t);
}
const plen = (pts: readonly Vec2[]): number => pts.reduce((acc, p, i) => (i ? acc + len(sub(p, pts[i - 1]!)) : 0), 0);

/**
 * 差分對一條線的繞行（rec-pcb71 dobst、rec-pcb72 wo*）：照原本的線（中心線平移出來的）繞過穿過的八角形，順時針、逆時針取短
 * 的，再把「隔一段以上、方向差 45°」的兩段接到交點（中間是鈍角、不碰東西）；接到游標的最後一段不動（dobst 出 P8 那邊沒有合，
 * 接進焊盤的 wofin、最後一段是斜的 woup 都有合）。兩條線各自繞（同一個障礙物可能一上一下）。
 */
export function dpWalkLine(
  pts: readonly Vec2[],
  walk: (path: readonly Vec2[], side: 'cw' | 'ccw') => Vec2[] | null,
  collides: (path: readonly Vec2[]) => boolean,
  keepLast: boolean,
): Vec2[] {
  let best: Vec2[] | null = null;
  for (const side of ['cw', 'ccw'] as const) {
    const r = walk(pts, side);
    if (!r) continue;
    const q = dedupe(r);
    if (!best || plen(q) < plen(best) - 1e-9) best = q;
  }
  if (!best) return [...pts];
  if (best.length === pts.length && best.every((p, i) => Math.abs(p.x - pts[i]!.x) < 1e-9 && Math.abs(p.y - pts[i]!.y) < 1e-9)) return best;
  let cur = best;
  let step = cur.length - 3;
  for (let guard = 0; guard < 256 && step >= 0; guard++) {
    const n = cur.length - 1;
    step = Math.min(step, n - 2);
    if (step < 2) break;
    let found = false;
    for (let i = 0; i < n - step; i++) {
      if (keepLast && i + step === n - 1) continue;
      const a = cur[i]!;
      const b = cur[i + 1]!;
      const c = cur[i + step]!;
      const d = cur[i + step + 1]!;
      if (!obtuse(dir8(a, b), dir8(c, d))) continue;
      const x = lineX(a, b, c, d);
      if (!x) continue;
      const ip = P(x);
      if (!obtuse(dir8(a, ip), dir8(ip, d))) continue;
      if (collides([a, ip, d])) continue;
      cur = [...cur.slice(0, i + 1), ip, ...cur.slice(i + step + 1)];
      found = true;
      break;
    }
    if (!found) {
      if (step <= 2) break;
      step--;
    }
  }
  return cur;
}
