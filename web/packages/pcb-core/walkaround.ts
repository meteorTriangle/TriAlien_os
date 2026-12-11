// 繞線（Walk around，KiCad 的預設模式）第一版（16-B3）。只看 KiCad 的輸出（rec-pcb57、58）推定，沒有看它的原始碼。
// 做法：
//  1. 每個障礙物（同一個物件在這一層的所有片段）外擴「要求的間距＋線寬一半」，用 0°、45°…315° 八個方向的切線圍成
//     凸八角形，邊都是 45° 的倍數，沿著它走的路徑也是。圓形焊盤、過孔與走線是外切的八角形；多邊形（矩形焊盤）外擴成
//     直角的矩形（rec-pcb57 wrow：繞過 U2 後的斜線從 (103.55, 98.075) 出發，正是焊盤角外擴 0.3 的直角點）。
//     互相重疊的八角形（中間過不去，例如一排間距小的焊盤）合成一個，整個繞過去（wrow：繞過整排 U2）。
//  2. 沿著原本的線頭（兩段 45°）前進，碰到第一個八角形時，從進入點沿著八角形的邊走到離開點，之後從離開點接著原本
//     的路徑。順時針、逆時針各繞一次（每個障礙物都同一個方向），再加上每個障礙物取較短的一邊，三條整理完取最短的；
//     一樣長時先順時針（從左往右時從上面繞：wpad、wrow、wtrk、wvia）。游標偏下時從下面繞（rec-pcb58 woffd、woffu）。
//  3. 繞過去的邊可能又碰到別的障礙物：整條路徑再繞一次，最多幾輪。碰到板框就停在板框前面（wedge）。
//     游標在障礙物裡時，終點移到離游標最近、不在任何八角形裡的點（一樣近時取離進入點近的），線頭用同一個姿態重畫
//     （wpadin 停在 P1 的外框 101.3、wdead 停在 U2 前面 101.45、wedge2 停在板框前面 (97, 90.6)）。
//     游標拉回來時只看現在的位置，不記得剛剛繞過的路（wback）。
//  4. 整理：從每個轉角往後找最遠、用兩段 45° 接得過去又不碰到任何八角形的點，換掉中間的轉角；兩種姿態都可以時取貼著
//     八角形的邊最短的（KiCad 的路徑是「斜上去 → 沿切線 → 斜下來」，不貼著障礙物多走：wpad、wrow、wtrk、wvia）。
import type { SList, Vec2 } from '@webos/eda-core';
import { headPath } from './route';
import type { Obstacle, RouteWorld } from './route-world';

const R = Math.SQRT1_2;
/** 八個方向的單位向量（y 往下，角度遞增）。 */
const DIRS: readonly Vec2[] = [
  { x: 1, y: 0 },
  { x: R, y: R },
  { x: 0, y: 1 },
  { x: -R, y: R },
  { x: -1, y: 0 },
  { x: -R, y: -R },
  { x: 0, y: -1 },
  { x: R, y: -R },
];
const EPS = 1e-6;

/** 凸八角形：第 k 條邊在直線 x·DIRS[k] = h[k] 上，從 v[k−1] 到 v[k]。 */
export interface Hull {
  h: number[];
  v: Vec2[];
  owner: SList;
  /** 板框不能繞（繞過去會出板子），碰到就停。 */
  wall: boolean;
  /** 合成的八角形：原本的幾個。 */
  members?: Hull[];
}

/** 八條邊的位置 → 八角形（頂點是相鄰兩條邊的交點）。 */
function fromH(h: number[], owner: SList, wall: boolean): Hull {
  const v: Vec2[] = [];
  for (let k = 0; k < 8; k++) {
    const a = DIRS[k]!;
    const b = DIRS[(k + 1) % 8]!;
    const ha = h[k]!;
    const hb = h[(k + 1) % 8]!;
    const det = a.x * b.y - a.y * b.x;
    v.push({ x: (ha * b.y - hb * a.y) / det, y: (a.x * hb - b.x * ha) / det });
  }
  return { h, v, owner, wall };
}

/** 兩個八角形的內部重疊（邊的法向量都在四個軸上，分離軸只要看這四個）。 */
export function hullsOverlap(a: Hull, b: Hull): boolean {
  for (let k = 0; k < 4; k++) if (Math.min(a.h[k]!, b.h[k]!) - Math.max(-a.h[k + 4]!, -b.h[k + 4]!) <= EPS) return false;
  return true;
}

/** 片段（點／線段／多邊形外擴 r）再外擴 d 的八角形。 */
export function octHull(pieces: readonly { pts: readonly Vec2[]; r: number }[], d: number, owner: SList, wall = false): Hull {
  const h = DIRS.map((u) => {
    let m = -Infinity;
    for (const pc of pieces) {
      // 點、線段：外擴成外切八角形；多邊形：外擴成直角（斜方向的支撐多 (|ux|+|uy|) 倍）。
      // 外切八角形的倒角長 e·(2−√2) 截成整數 nm（rec-pcb61 warc：P1 的八角形頂點 92.502943，不是 92.502944）
      const diag = u.x !== 0 && u.y !== 0;
      const e = pc.pts.length >= 3 ? (pc.r + d) * (Math.abs(u.x) + Math.abs(u.y)) : diag ? (2 * (pc.r + d) - Math.floor((pc.r + d) * (2 - Math.SQRT2) * 1e6 + 1e-6) / 1e6) * R : pc.r + d;
      for (const p of pc.pts) m = Math.max(m, p.x * u.x + p.y * u.y + e);
    }
    return m;
  });
  return fromH(h, owner, wall);
}

/** 點嚴格在八角形裡面。 */
export function insideHull(hl: Hull, p: Vec2): boolean {
  for (let k = 0; k < 8; k++) if (p.x * DIRS[k]!.x + p.y * DIRS[k]!.y >= hl.h[k]! - EPS) return false;
  return true;
}

/** 線段 a→b 穿過八角形內部的參數區間與進出的邊（Cyrus–Beck）；沒有穿過內部時是 null。 */
export function clip(hl: Hull, a: Vec2, b: Vec2): { t0: number; t1: number; k0: number; k1: number } | null {
  let tin = -Infinity;
  let tout = Infinity;
  let k0 = -1;
  let k1 = -1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (let k = 0; k < 8; k++) {
    const u = DIRS[k]!;
    const f0 = a.x * u.x + a.y * u.y - hl.h[k]!;
    const df = dx * u.x + dy * u.y;
    if (Math.abs(df) < 1e-12) {
      if (f0 >= -EPS) return null;
      continue;
    }
    const t = -f0 / df;
    if (df < 0) {
      if (t > tin) {
        tin = t;
        k0 = k;
      }
    } else if (t < tout) {
      tout = t;
      k1 = k;
    }
  }
  const t0 = Math.max(0, tin);
  const t1 = Math.min(1, tout);
  if (t1 - t0 <= 1e-9) return null;
  // 只是擦過邊（進出都在同一條邊上、內部長度為 0）不算
  const mid = { x: a.x + dx * ((t0 + t1) / 2), y: a.y + dy * ((t0 + t1) / 2) };
  if (!insideHull(hl, mid)) return null;
  return { t0, t1, k0, k1 };
}

const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const same = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
const plen = (pts: readonly Vec2[]): number => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : 0), 0);

/** 從邊 i 上的 e 沿八角形走到邊 j 上的 x：正向（v[i]、v[i+1]…）與反向（v[i−1]、v[i−2]…），回傳中間的頂點加上 x。 */
export function walks(hl: Hull, e: Vec2, i: number, x: Vec2, j: number): [Vec2[], Vec2[]] {
  const fwd: Vec2[] = [];
  const bwd: Vec2[] = [];
  if (i === j) {
    // 同一條邊：直接連（推定；凸八角形的內部不會只從同一條邊進出）
    return [[x], [x]];
  }
  for (let k = i; k !== j; k = (k + 1) % 8) fwd.push(hl.v[k]!);
  fwd.push(x);
  for (let k = (i + 7) % 8; ; k = (k + 7) % 8) {
    bwd.push(hl.v[k]!);
    if (k === j % 8) break;
  }
  bwd.push(x);
  return [dedupe([e, ...fwd]).slice(1), dedupe([e, ...bwd]).slice(1)];
}

export function dedupe(pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) if (!out.length || !same(out[out.length - 1]!, p)) out.push(p);
  // 共線的中間點去掉
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1]!;
    const b = out[i]!;
    const c = out[i + 1]!;
    if (Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 1e-9 && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) >= 0) out.splice(i, 1);
  }
  return out;
}

export interface WalkResult {
  path: Vec2[];
  /** 游標到不了（在障礙物裡、被板框擋住）：線頭停在前面。 */
  blocked: boolean;
  /** 繞了幾輪還是碰到（例如被包圍）：呼叫端照 Highlight collisions 處理。 */
  stuck: boolean;
}

export interface WalkOptions {
  world: RouteWorld;
  net: string;
  layer: string;
  width: number;
  /** 不算障礙的物件（起點那條要切開的走線、這次放下的段）。 */
  skip?: (o: Obstacle) => boolean;
  /** 一次繞行最多花的時間（ms）；超過時線頭停在第一個障礙物前面（推定）。預設 30。 */
  budgetMs?: number;
  /**
   * 互相重疊的八角形怎麼合（16-H）：overlap（預設，佈線用）＝所有直接或間接重疊的一次合成一個；touch（拖曳用）＝從碰到的
   * 那一個開始，沿著它繞的那一段邊碰到別的八角形才合進來，再重繞（rec-pcb67 dobst2：N2 往下拖過 N3 時貼著 N3 的走線與
   * 過孔繞，旁邊和 N3 走線的八角形重疊、但繞的路上碰不到的 U1.3 焊盤不算，八角形的上緣是走線的 97.6 不是焊盤的 97.3）。
   */
  cluster?: 'overlap' | 'touch';
}

type Side = 'cw' | 'ccw' | 'short';
/** 合成的八角形最多幾個（推定）。 */
const CLUSTER_MAX = 48;
type Hit = { hl: Hull; s0: number; t0: number; k0: number; s1: number; t1: number; k1: number; endInside: boolean };

export class Walker {
  /** 這次繞行的時間上限（performance.now()）。 */
  private deadline = Infinity;
  /** 物件（板框是每一段）→ 八角形。 */
  private readonly hulls = new Map<object, Hull>();
  /** 八角形 → 和它重疊的合成的八角形。 */
  private readonly clusters = new Map<Hull, Hull>();
  /** 繞過去之後整理路徑（弧形轉角模式不整理，rec-pcb61 warc 貼著八角形走）。 */
  private smoothing = true;

  constructor(private readonly o: WalkOptions) {}

  /** 物件在這一層的八角形（外擴這條網路對它要求的間距＋線寬一半）。 */
  private hullOf(ob: Obstacle): Hull {
    // 板框的每一段各自一個（整個板框包成一個八角形會蓋住整塊板）
    const wall = ob.okind === 'edge';
    const key: object = wall ? ob : ob.owner;
    let hl = this.hulls.get(key);
    if (!hl) {
      const { world, net, layer, width } = this.o;
      const pieces = wall ? [ob] : world.piecesOf(ob.owner, layer);
      const need = world.need(net, ob).value;
      hl = octHull(pieces.length ? pieces : [ob], need + width / 2, ob.owner, wall);
      this.hulls.set(key, hl);
    }
    return hl;
  }

  /** 點附近的八角形。 */
  hullsNear(pts: readonly Vec2[]): Hull[] {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const m = this.o.width / 2;
    const seen = new Set<Hull>();
    for (const ob of this.o.world.near(this.o.layer, this.o.net, minX - m, minY - m, maxX + m, maxY + m, 'track', this.o.skip)) seen.add(this.hullOf(ob));
    return [...seen];
  }

  /**
   * 和 hl 重疊（直接或間接）的八角形合成一個（中間過不去，要整個繞）；板框不合。超過 CLUSTER_MAX 個時不合
   * （密集的板子上一串零件會連成一大片，合起來的外框會蓋住能走的通道），改成一個一個繞、多繞幾輪。
   */
  clusterOf(hl: Hull): Hull {
    if (hl.wall) return hl;
    const done = this.clusters.get(hl);
    if (done) return done;
    const members = new Set<Hull>([hl]);
    const queue = [hl];
    while (queue.length) {
      // 時間到：這次先不合（不記下來，下次再找）
      if (performance.now() > this.deadline) return hl;
      if (members.size > CLUSTER_MAX) {
        // 找到的都在同一大片裡：全部記成不合
        for (const m of members) this.clusters.set(m, m);
        return hl;
      }
      const a = queue.pop()!;
      for (const b of this.hullsNear(a.v))
        if (!b.wall && !members.has(b) && hullsOverlap(a, b)) {
          members.add(b);
          queue.push(b);
        }
    }
    let out = hl;
    if (members.size > 1) {
      const list = [...members];
      out = fromH(
        DIRS.map((_, k) => Math.max(...list.map((m) => m.h[k]!))),
        hl.owner,
        false,
      );
      out.members = list;
    }
    for (const m of members) this.clusters.set(m, out);
    return out;
  }

  /** 路徑穿過八角形的第一段與最後一段（沒有穿過時是 null）。 */
  private crossing(hl: Hull, rest: readonly Vec2[]): Hit | null {
    let hit: Hit | null = null;
    for (let s = 0; s + 1 < rest.length; s++) {
      const c = clip(hl, rest[s]!, rest[s + 1]!);
      if (!c) continue;
      if (!hit) hit = { hl, s0: s, t0: c.t0, k0: c.k0, s1: s, t1: c.t1, k1: c.k1, endInside: false };
      else Object.assign(hit, { s1: s, t1: c.t1, k1: c.k1 });
    }
    if (hit) hit.endInside = insideHull(hl, rest[rest.length - 1]!);
    return hit;
  }

  /**
   * 路徑上第一個碰到的八角形（起點已在裡面的不算）。碰到的才去找和它重疊的、合成一個（沒碰到的不找，大板子上找一次
   * 要查很多鄰居）；合成的八角形包住起點或終點時改看原本的那一個。
   */
  private firstHit(rest: readonly Vec2[]): Hit | null {
    const start = rest[0]!;
    const end = rest[rest.length - 1]!;
    // 一段一段往前找（只查這一段附近的障礙物），第一個有碰到的段就停
    for (let s = 0; s + 1 < rest.length; s++) {
      let best: Hit | null = null;
      const seen = new Set<Hull>();
      for (const m of this.hullsNear([rest[s]!, rest[s + 1]!])) {
        if (insideHull(m, start) || !clip(m, rest[s]!, rest[s + 1]!)) continue;
        let hl = this.o.cluster === 'touch' ? m : this.clusterOf(m);
        if (hl !== m && (insideHull(hl, start) || insideHull(hl, end))) hl = m;
        if (seen.has(hl)) continue;
        seen.add(hl);
        const hit = this.crossing(hl, rest);
        if (hit && (!best || hit.s0 + hit.t0 < best.s0 + best.t0)) best = hit;
      }
      if (best) return best;
    }
    return null;
  }

  /** 一輪：沿著路徑繞過碰到的八角形（side：順時針、逆時針、每個取較短的）。 */
  private pass(path: readonly Vec2[], side: Side): { path: Vec2[]; blocked: boolean; changed: boolean } {
    const out: Vec2[] = [path[0]!];
    let rest: Vec2[] = [...path];
    let changed = false;
    for (let iter = 0; iter < 64; iter++) {
      if (performance.now() > this.deadline) return { path: dedupe([...out, ...rest.slice(1)]), blocked: false, changed: true };
      let hit = this.firstHit(rest);
      if (!hit) {
        out.push(...rest.slice(1));
        return { path: dedupe(out), blocked: false, changed };
      }
      changed = true;
      if (this.o.cluster === 'touch' && !hit.hl.wall) hit = this.grow(hit, rest, side);
      out.push(...rest.slice(1, hit.s0 + 1));
      const e = lerp(rest[hit.s0]!, rest[hit.s0 + 1]!, hit.t0);
      out.push(e);
      // 板框、游標在八角形裡：停在進入點
      if (hit.hl.wall || hit.k0 < 0 || hit.endInside) return { path: dedupe(out), blocked: true, changed };
      const x = lerp(rest[hit.s1]!, rest[hit.s1 + 1]!, hit.t1);
      const [f, b] = walks(hit.hl, e, hit.k0, x, hit.k1);
      out.push(...(side === 'cw' ? f : side === 'ccw' ? b : plen([e, ...f]) <= plen([e, ...b]) ? f : b));
      rest = [x, ...rest.slice(hit.s1 + 1)];
    }
    return { path: dedupe(out), blocked: false, changed };
  }

  /**
   * cluster: 'touch'：從碰到的八角形開始，照 side 沿邊繞的那一段碰到別的八角形（不含包住起點的、板框）就合進來再繞，
   * 直到沿邊的路上沒有別的八角形（最多 16 輪）。
   */
  private grow(hit: Hit, rest: readonly Vec2[], side: Side): Hit {
    const start = rest[0]!;
    const members: Hull[] = [hit.hl];
    let cur = hit;
    for (let round = 0; round < 16; round++) {
      const e = lerp(rest[cur.s0]!, rest[cur.s0 + 1]!, cur.t0);
      if (cur.k0 < 0 || cur.endInside) return cur;
      const x = lerp(rest[cur.s1]!, rest[cur.s1 + 1]!, cur.t1);
      const [f, b] = walks(cur.hl, e, cur.k0, x, cur.k1);
      const edge = [e, ...(side === 'cw' ? f : side === 'ccw' ? b : plen([e, ...f]) <= plen([e, ...b]) ? f : b)];
      const add = new Set<Hull>();
      for (let i = 0; i + 1 < edge.length; i++)
        for (const m of this.hullsNear([edge[i]!, edge[i + 1]!]))
          if (!m.wall && !members.includes(m) && !insideHull(m, start) && clip(m, edge[i]!, edge[i + 1]!)) add.add(m);
      if (!add.size) return cur;
      members.push(...add);
      const hl = fromH(
        DIRS.map((_, k) => Math.max(...members.map((m) => m.h[k]!))),
        hit.hl.owner,
        false,
      );
      hl.members = [...members];
      const next = this.crossing(hl, rest);
      if (!next) return cur;
      cur = next;
    }
    return cur;
  }

  /** 線段有沒有穿過任何八角形的內部。 */
  clear(a: Vec2, b: Vec2): boolean {
    for (const hl of this.hullsNear([a, b])) if (clip(hl, a, b)) return false;
    return true;
  }

  /** 線段貼在八角形邊上的長度。 */
  private contact(a: Vec2, b: Vec2): number {
    let sum = 0;
    for (const hl of this.hullsNear([a, b]))
      for (let k = 0; k < 8; k++) {
        const u = DIRS[k]!;
        if (Math.abs(a.x * u.x + a.y * u.y - hl.h[k]!) > 1e-6 || Math.abs(b.x * u.x + b.y * u.y - hl.h[k]!) > 1e-6) continue;
        // 沿著邊的方向投影，取重疊
        const t = { x: -u.y, y: u.x };
        const p = hl.v[(k + 7) % 8]!;
        const q = hl.v[k]!;
        const [s0, s1] = [a.x * t.x + a.y * t.y, b.x * t.x + b.y * t.y].sort((x, y) => x - y) as [number, number];
        const [e0, e1] = [p.x * t.x + p.y * t.y, q.x * t.x + q.y * t.y].sort((x, y) => x - y) as [number, number];
        sum += Math.max(0, Math.min(s1, e1) - Math.max(s0, e0));
      }
    return sum;
  }

  /**
   * 整理：從每個轉角找最遠、用兩段 45° 接得過去的點，換掉中間的轉角。兩種姿態都接得過去時取貼著八角形的邊最短的，
   * 一樣時先直後斜（推定）。
   */
  smooth(path: readonly Vec2[]): Vec2[] {
    const pts = [...path];
    for (let i = 0; i < pts.length - 2; i++) {
      if (performance.now() > this.deadline) break;
      for (let j = pts.length - 1; j >= i + 2; j--) {
        if (performance.now() > this.deadline) break;
        let best: { c: Vec2[]; touch: number } | null = null;
        for (const diag of [false, true]) {
          const c = headPath(pts[i]!, pts[j]!, diag);
          if (!c.every((p, k) => k === 0 || this.clear(c[k - 1]!, p))) continue;
          const touch = c.reduce((s, p, k) => (k ? s + this.contact(c[k - 1]!, p) : 0), 0);
          if (!best || touch < best.touch - 1e-9) best = { c, touch };
        }
        if (best) {
          pts.splice(i + 1, j - i - 1, ...best.c.slice(1, -1));
          break;
        }
      }
    }
    return dedupe(pts);
  }

  /** 用一個方向繞，繞到沒有碰到為止（最多幾輪），再整理。 */
  private run(path: readonly Vec2[], side: Side): WalkResult {
    let cur = dedupe(path);
    let blocked = false;
    for (let round = 0; round < 24; round++) {
      // 時間到：當作卡住（不採用）
      if (performance.now() > this.deadline) return { path: cur, blocked, stuck: true };
      const r = this.pass(cur, side);
      cur = r.path;
      blocked ||= r.blocked;
      // 第一輪就沒碰到：原樣（不整理，姿態是使用者的）
      if (!r.changed) return { path: round === 0 || !this.smoothing ? cur : this.smooth(cur), blocked, stuck: false };
    }
    const stuck = cur.some((p, i) => i > 0 && !this.clear(cur[i - 1]!, p));
    return { path: stuck || !this.smoothing ? cur : this.smooth(cur), blocked, stuck };
  }

  /** 把線頭（anchor 到游標的路徑）繞過障礙物：順時針、逆時針、每個取較短的，取最好的。 */
  walk(path: readonly Vec2[], opts: { smooth?: boolean } = {}): WalkResult {
    if (opts.smooth !== undefined) this.smoothing = opts.smooth;
    this.deadline = performance.now() + (this.o.budgetMs ?? 30);
    const goal = path[path.length - 1]!;
    let best: { r: WalkResult; key: number[] } | null = null;
    for (const side of ['cw', 'ccw', 'short'] as const) {
      const r = this.run(path, side);
      const end = r.path[r.path.length - 1]!;
      // 沒卡住 → 到得了游標 → 離游標近 → 短；一樣時照順序（先順時針）
      const key = [r.stuck ? 1 : 0, r.blocked ? 1 : 0, dist(end, goal), plen(r.path)];
      if (!best || less(key, best.key)) best = { r, key };
    }
    // 三個方向都繞不出去（被包圍）：停在第一個碰到的八角形前面（推定）
    if (best!.r.stuck) return { path: this.stopBefore(dedupe(path)), blocked: true, stuck: true };
    return best!.r;
  }

  /** 路徑停在第一次進到任何八角形的地方。 */
  stopBefore(path: readonly Vec2[]): Vec2[] {
    const start = path[0]!;
    let first = Infinity;
    for (const hl of this.hullsNear(path)) {
      if (insideHull(hl, start)) continue;
      for (let s = 0; s + 1 < path.length && s < first; s++) {
        const c = clip(hl, path[s]!, path[s + 1]!);
        if (c) first = Math.min(first, s + c.t0);
      }
    }
    if (!Number.isFinite(first)) return [...path];
    const s = Math.floor(first);
    return dedupe([...path.slice(0, s + 1), lerp(path[s]!, path[s + 1]!, first - s)]);
  }

  /**
   * 線頭從 anchor 用兩段 45°（diag：先斜）接到游標，再繞過障礙物。游標在障礙物裡時終點移到離游標最近、不在任何
   * 八角形裡的點（一樣近時取離進入點近的），用同一個姿態重畫（rec-pcb57 wpadin、rec-pcb58 wdead、wedge2）。
   */
  walkHead(anchor: Vec2, cursor: Vec2, diag: boolean, opts: { smooth?: boolean } = {}): WalkResult {
    this.smoothing = opts.smooth ?? true;
    const head = headPath(anchor, cursor, diag);
    const target = this.freeTarget(head);
    if (!target) return this.walk(head);
    const r = this.walk(headPath(anchor, target, diag));
    return { ...r, blocked: true };
  }

  /** 游標在八角形裡時，離游標最近、不在任何八角形裡的點；不在裡面時是 null。 */
  private freeTarget(head: readonly Vec2[]): Vec2 | null {
    const anchor = head[0]!;
    const end = head[head.length - 1]!;
    const around = this.hullsNear([end]).filter((hl) => !insideHull(hl, anchor));
    const inside = around.filter((hl) => insideHull(hl, end));
    if (!inside.length) return null;
    // 進入點：線頭第一次進到這些八角形的地方
    let entry = anchor;
    let first = Infinity;
    for (const hl of inside)
      for (let s = 0; s + 1 < head.length; s++) {
        const c = clip(hl, head[s]!, head[s + 1]!);
        if (c && s + c.t0 < first) {
          first = s + c.t0;
          entry = lerp(head[s]!, head[s + 1]!, c.t0);
        }
      }
    const cands: Vec2[] = [];
    for (const hl of inside)
      for (let k = 0; k < 8; k++) {
        const a = hl.v[(k + 7) % 8]!;
        const b = hl.v[k]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l2 = dx * dx + dy * dy;
        const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((end.x - a.x) * dx + (end.y - a.y) * dy) / l2));
        cands.push({ x: a.x + dx * t, y: a.y + dy * t }, b);
      }
    let best: { p: Vec2; d: number; e: number } | null = null;
    for (const p of cands) {
      if (this.hullsNear([p]).some((hl) => !insideHull(hl, anchor) && insideHull(hl, p))) continue;
      const d = dist(p, end);
      const e = dist(p, entry);
      if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) <= 1e-6 && e < best.e)) best = { p, d, e };
    }
    return best ? best.p : entry;
  }
}

/**
 * 推擠（16-I）：被推的線 path 繞過一組八角形（推它的線每一段各一個）。沿著路徑找第一個穿過的八角形，從進入點沿邊（side：
 * cw＝v[k] 遞增的方向）走到最後離開的點，接著原本的路徑，重複到沒有穿過的為止。端點在八角形裡、繞不完時是 null。
 */
export function walkAroundHulls(path: readonly Vec2[], hulls: readonly Hull[], side: 'cw' | 'ccw'): Vec2[] | null {
  let cur = dedupe(path);
  if (cur.length < 2) return null;
  type H = { hl: Hull; s0: number; t0: number; k0: number; s1: number; t1: number; k1: number };
  for (let round = 0; round < 48; round++) {
    let best = null as H | null;
    for (const hl of hulls) {
      if (insideHull(hl, cur[0]!) || insideHull(hl, cur[cur.length - 1]!)) return null;
      let hit = null as H | null;
      for (let s = 0; s + 1 < cur.length; s++) {
        const c = clip(hl, cur[s]!, cur[s + 1]!);
        if (!c) continue;
        if (!hit) hit = { hl, s0: s, t0: c.t0, k0: c.k0, s1: s, t1: c.t1, k1: c.k1 };
        else Object.assign(hit, { s1: s, t1: c.t1, k1: c.k1 });
      }
      if (hit && (!best || hit.s0 + hit.t0 < best.s0 + best.t0 - 1e-12)) best = hit;
    }
    if (!best) return cur;
    if (best.k0 < 0 || best.k1 < 0) return null;
    const e = lerp(cur[best.s0]!, cur[best.s0 + 1]!, best.t0);
    const x = lerp(cur[best.s1]!, cur[best.s1 + 1]!, best.t1);
    const [f, b] = walks(best.hl, e, best.k0, x, best.k1);
    cur = dedupe([...cur.slice(0, best.s0 + 1), e, ...(side === 'cw' ? f : b), ...cur.slice(best.s1 + 1)]);
  }
  return null;
}

function less(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! < b[i]! - 1e-9) return true;
    if (a[i]! > b[i]! + 1e-9) return false;
  }
  return false;
}
