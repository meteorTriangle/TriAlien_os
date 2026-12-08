// 銅箔間距（15-F）：clearance、shorting_items、tracks_crossing。規則由 kicad-cli 10.0.8 對 demo 板與實驗板（srcA～D、srcX、short、ovr、
// eps、dp、dp2、tie、zsh、unc、nn、zeps、dangle）的
// 輸出歸納（DECISIONS D15-18）：
//  - 同一層上不同網路（或都沒有網路）的兩個銅物件：焊盤、走線、過孔、覆銅填充、銅層圖形；同一物件、同網路、覆銅對覆銅不比。
//    每一對只報一次（取各層、各片段最近的距離）。
//  - 要求的間距（訊息括號裡的來源 + " clearance"）：
//    1. 自訂規則（.kicad_dru，後面的優先）→「rule 'name'」，不再套 Board Setup 的最小值（vme-wren clearance_under_fpga 0.1 <
//       最小值 0.125，KiCad 不報）。
//    2. 任一邊有本地覆寫就用覆寫（比對方的網路類別小也一樣；實驗 ovr c2～c4、CM5 U702）：焊盤自己的「pad」優先於封裝的
//       「footprint U2」（ovr c5）；兩邊都有取大。
//    3. 否則兩邊網路類別的較大者；覆銅的本地間距（「zone」）不小於它時用它。
//    4. 小於 Board Setup 的最小間距時用它（「board minimum」）。
//  - 網路類別的來源文字：專案裡只要有一個類別的 clearance 大於它自己的 diff pair gap，就寫「netclass 'X'」；否則是空字串，
//    訊息成了「( clearance 0.1000 mm; …)」（One-Air-Max、RoyalBlue；實驗 srcX 逐欄二分）。沒有網路的圖形用 Default。
//  - 重疊或相碰（距離 ≤ 0）報 shorting_items「nets A and B」或 clearance（actual 0.0000），見 copperClearance 裡的 shorting()。
//  - 間距只在「實際 < 規定 − 0.0005 mm」時才算違規（實驗 eps）。
//  - 不互查的組合見 exempt()（同封裝的圖形、同封裝同編號的焊盤、net tie）；每條走線／過孔最多一筆（見報告前的配對）。
//  - 不同網路的兩條走線中心線相交報 tracks_crossing（不報 shorting）。
//  - remove_unused_layers 的過孔只在有連接的層有銅環（check-connect.ts 的 copperModel）。
//  - 差動對 P/N 之間、netclass 同值時的類別名稱：見 clearanceResolver（實驗 dp、dp2、tie）。
//  - 兩個物件的先後：KiCad 的順序不固定（同一塊實驗板兩次執行順序不同），這裡依 uuid 排，覆銅放後面。
import { unescapeLabel, type SList, type Vec2 } from '@webos/eda-core';
import { copperModel } from './check-connect';
import { mmText } from './rules';
import type { DrcCheck, DrcContext } from './run';
import { collisionPoint, fineDist, shapeDist, type CollideInfo, type DShape } from './spatial';

const EPS = 5e-7;
/** KiCad 的 DRC 容差：實際間距要小於「規定值 − 0.0005 mm」才算違規（實驗 eps：差 500 nm 不報、501 nm 報）。 */
export const DRC_EPSILON = 0.0005;

interface Need {
  value: number;
  source: string;
}

const numArg = (n: SList | undefined): number | undefined => {
  const v = Number(n?.argText(0));
  return n && Number.isFinite(v) ? v : undefined;
};

/** 同一對差動對的兩條網路：名稱只差結尾的 P／N 或 +／-（實驗 dp：_P/_N、P/N、+/- 都算）。 */
const coupled = (a: string, b: string): boolean => {
  if (a.length !== b.length || a.length < 2 || a.slice(0, -1) !== b.slice(0, -1)) return false;
  const e = a.slice(-1) + b.slice(-1);
  return e === 'PN' || e === 'NP' || e === '+-' || e === '-+';
};

/** 覆銅的本地間距（`(connect_pads … (clearance X))`）。 */
const zoneClearance = (n: SList): number | undefined => numArg(n.child('connect_pads')?.child('clearance'));

export function clearanceResolver(ctx: DrcContext): { need(a: DShape, b: DShape, layer: string): Need; max: number } {
  const b = ctx.board;
  const nc = ctx.engine.netclasses;
  const named = [...nc.classes.values()].some((c) => (c.clearance ?? 0) > (c.diffPairGap ?? nc.default.diffPairGap ?? 0));
  const ncOf = (s: DShape): Need & { cls: string } => {
    const f = s.kind === 'shape' && !s.net ? { value: nc.default.clearance ?? 0, cls: nc.default } : nc.field(s.net || undefined, 'clearance');
    const cls = f?.cls.name ?? 'Default';
    return { value: f?.value ?? 0, source: named ? `netclass '${cls}'` : '', cls };
  };
  const local = (s: DShape): Need | undefined => {
    if (s.kind !== 'pad') return undefined;
    const pv = numArg(s.owner.child('clearance'));
    if (pv !== undefined) return { value: pv, source: 'pad' };
    const f = b.fpOf.get(s.owner);
    const fv = f ? numArg(f.node.child('clearance')) : undefined;
    return fv !== undefined ? { value: fv, source: `footprint ${f!.ref}` } : undefined;
  };
  let max = ctx.rules.minClearance;
  for (const c of nc.classes.values()) max = Math.max(max, c.clearance ?? 0);
  for (const z of b.shape.zones) max = Math.max(max, zoneClearance(z.node) ?? 0);
  for (const r of ctx.engine.rules) for (const k of r.constraints) if (k.type === 'clearance') max = Math.max(max, k.min ?? 0);
  for (const f of b.footprints) {
    max = Math.max(max, numArg(f.node.child('clearance')) ?? 0);
    for (const p of f.placed.pads) max = Math.max(max, numArg(p.pad.node.child('clearance')) ?? 0);
  }
  const need = (a: DShape, c: DShape, layer: string): Need => {
    const hit = ctx.engine.resolve('clearance', 'min', a.owner, c.owner, layer);
    if (hit) return { value: hit.value, source: `rule '${hit.rule.name}'` };
    let n: Need;
    const la = local(a);
    const lc = local(c);
    if (la || lc) n = !lc || (la && la.value >= lc.value) ? la! : lc;
    else {
      const x = ncOf(a);
      const y = ncOf(c);
      // 同值時取名稱排序較後的類別（實驗 tie：Y 勝 X、X 勝 W，跟物件順序、優先權無關）
      n = y.value > x.value || (y.value === x.value && y.cls > x.cls) ? y : x;
      // 差動對 P、N 之間：類別的 diff_pair_gap 比 clearance 小時改用它（實驗 dp2："netclass 'X' (diff pair)"；
      // diff_pair_gap 較大的類別照常用 clearance）
      if (a.net && c.net && coupled(a.net, c.net)) {
        const cls = nc.field(a.net, 'clearance')?.cls;
        const g = cls?.diffPairGap;
        if (cls && g !== undefined && g < (cls.clearance ?? 0)) n = { value: g, source: `netclass '${cls.name}' (diff pair)` };
      }
      for (const s of [a, c]) {
        if (s.kind !== 'zone') continue;
        const zc = zoneClearance(s.owner);
        if (zc !== undefined && zc >= n.value) n = { value: zc, source: 'zone' };
      }
    }
    if (ctx.rules.minClearance > n.value) n = { value: ctx.rules.minClearance, source: 'board minimum' };
    return n;
  };
  return { need, max };
}

/** net-tie 封裝：焊盤編號 → 群組（`(net_tie_pad_groups "1, 2" "3, 4")`）。 */
function netTieGroups(fp: SList): Map<string, number> | undefined {
  const g = fp.child('net_tie_pad_groups');
  if (!g) return undefined;
  const out = new Map<string, number>();
  g.atoms().forEach((a, i) => {
    for (const n of String(a).split(',')) if (n.trim()) out.set(n.trim(), i);
  });
  return out;
}

interface Tie {
  groups: Map<string, number>;
  /** 群組內焊盤的網路。 */
  nets: Set<string>;
}

/**
 * 不互查的組合（kicad-cli 輸出歸納）：
 *  - 兩個沒有網路的銅層圖形（vme 的 U.FL 封裝 J4、J9 線段與圓弧互碰；microwave 不同 POLY 封裝的多邊形重疊，都沒報）；
 *    同一封裝的兩個銅層圖形也不查；
 *  - 同一封裝裡編號相同的兩個焊盤（jetson U30 的多個 57 號焊盤，網路不同也沒報；KiCad 視為同一腳）；
 *  - net-tie 封裝（net_tie_pad_groups）的銅層圖形 vs 群組內的焊盤，以及 vs 網路是群組焊盤網路之一的物件
 *    （tinytapeout JP、NT1 與接到 NT1 焊盤的走線，RoyalBlue C25、JP2/3；沒有 net-tie 的 microwave POLY 圖形碰焊盤照報）。
 */
function exempt(s: DShape, o: DShape, tieOf: (fp: SList) => Tie | undefined): boolean {
  if (s.kind === 'shape' && o.kind === 'shape' && ((!s.net && !o.net) || (s.fp && s.fp === o.fp))) return true;
  if (s.fp && s.fp === o.fp && s.kind === 'pad' && o.kind === 'pad') return !!s.num && s.num === o.num;
  for (const [g, x] of [[s, o], [o, s]] as const) {
    if (g.kind !== 'shape' || !g.fp) continue;
    const t = tieOf(g.fp);
    if (!t) continue;
    if (x.kind === 'pad' && x.fp === g.fp && t.groups.has(x.num ?? '')) return true;
    if (x.net && t.nets.has(x.net)) return true;
  }
  return false;
}

const copperClearance: DrcCheck = (ctx) => {
  const wantClr = ctx.enabled('clearance');
  const wantShort = ctx.enabled('shorting_items');
  if (!wantClr && !wantShort && !ctx.enabled('tracks_crossing')) return;
  const m = copperModel(ctx);
  const { need, max } = clearanceResolver(ctx);
  const b = ctx.board;
  const pairs = new Map<string, { a: DShape; b: DShape; d: number; need: Need }>();
  const uuid = (n: SList): string => b.item(n).uuid;
  const ties = new Map<SList, Tie | undefined>();
  const tieOf = (fp: SList): Tie | undefined => {
    if (ties.has(fp)) return ties.get(fp);
    const groups = netTieGroups(fp);
    let t: Tie | undefined;
    if (groups) {
      const nets = new Set<string>();
      for (const p of b.footprints.find((f) => f.node === fp)?.placed.pads ?? []) if (p.net && groups.has(p.pad.number)) nets.add(p.net);
      t = { groups, nets };
    }
    ties.set(fp, t);
    return t;
  };
  for (const [owner, shapes] of m.byOwner) {
    for (const s of shapes) {
      for (const o of m.grid.near(s.layer, s.minX - max, s.minY - max, s.maxX + max, s.maxY + max)) {
        if (o.owner === owner) continue;
        if (s.net && s.net === o.net) continue;
        if (s.kind === 'zone' && o.kind === 'zone') continue;
        if (exempt(s, o, tieOf)) continue;
        const [x, y] = uuid(s.owner) < uuid(o.owner) ? [s, o] : [o, s];
        const key = `${uuid(x.owner)}|${uuid(y.owner)}`;
        const prev = pairs.get(key);
        const nd = prev?.need ?? need(x, y, s.layer);
        if (nd.value <= 0) continue;
        let d = shapeDist(s, o, Math.min(nd.value + 0.002, prev ? prev.d : Infinity));
        if ((s.fine || o.fine) && d < nd.value + 0.0011) d = fineDist(s, o, nd.value);
        if (d >= nd.value - DRC_EPSILON) continue;
        if (!prev || d < prev.d) pairs.set(key, { a: x, b: y, d, need: nd });
      }
    }
  }
  const netText = (s: DShape): string => (s.net ? unescapeLabel(s.net) : '<no net>');
  // 重疊（距離 ≤ 0）時報 shorting_items 還是 clearance（actual 0）：
  //  - 有覆銅 → clearance（實驗 zsh：焊盤、走線、無網路覆銅都一樣；One-Air-Max I2C3）；
  //  - 兩邊都有網路 → shorting（實驗 short、unc，包括 unconnected-… 網路）；
  //  - 焊盤對焊盤、有一邊沒網路 → clearance（short c4、c5；實驗 nn c5、c6：小焊盤中心在大焊盤裡也一樣）；
  //  - 同一封裝的銅層圖形 vs 自己的焊盤：圖形的 uuid 比焊盤小才是 shorting（microwave 四個相同的 POLY 封裝，
  //    KiCad 的結果只跟 uuid 先後一致；推定是它不對稱的測試順序）；
  //  - 其他（板上圖形、走線、過孔碰到沒網路的焊盤…）→ shorting（實驗 nn c0～c4、c7、c8：與錨點位置、uuid 先後無關；short c12）。
  const shorting = (x: DShape, y: DShape): boolean => {
    if (x.kind === 'zone' || y.kind === 'zone') return false;
    if (x.net && y.net) return true;
    if (x.kind === 'pad' && y.kind === 'pad') return false;
    if (x.fp && x.fp === y.fp && (x.kind === 'pad') !== (y.kind === 'pad')) {
      const [g, pad] = x.kind === 'pad' ? [y, x] : [x, y];
      return uuid(g.owner) < uuid(pad.owner);
    }
    return true;
  };
  // 每條走線（含圓弧）與過孔最多出現在一筆裡：所有 oracle 裡沒有一條走線出現在兩筆以上（jetson 348 條），
  // 焊盤、覆銅則可以多筆；而且有違規的走線每條都會報到（One-Air-Max 四條走線兩兩相近，KiCad 配成兩筆）。
  // 依檔案順序走訪走線／過孔，從還沒用過的對象裡挑：其他選擇最少的優先（讓每條都配得到），再來是間距最小。
  // KiCad 實際挑哪一個取決於它空間索引的走訪順序（multichannel 四個相同的通道選了不同的焊盤），
  // 所以數量一致、對象可能不同（DECISIONS D15-18）。
  const limited = (x: DShape): boolean => x.kind === 'track' || x.kind === 'via';
  const seq = new Map<SList, number>();
  for (const t of b.shape.tracks) seq.set(t.node, t.seq);
  for (const v of b.shape.vias) seq.set(v.node, v.seq);
  type P = { a: DShape; b: DShape; d: number; need: Need };
  const of = new Map<SList, P[]>();
  const out: P[] = [];
  for (const p of pairs.values()) {
    const lim = [p.a, p.b].filter(limited);
    if (lim.length === 0) out.push(p);
    for (const x of lim) {
      const l = of.get(x.owner);
      if (l) l.push(p);
      else of.set(x.owner, [p]);
    }
  }
  // Report All Errors for Each Track：不挑，每一對都報
  if (ctx.allTrackErrors) {
    const seen = new Set(out);
    for (const ps of of.values()) for (const p of ps) if (!seen.has(p)) (seen.add(p), out.push(p));
  }
  const used = new Set<SList>(ctx.allTrackErrors ? of.keys() : []);
  const other = (p: P, me: SList): DShape => (p.a.owner === me ? p.b : p.a);
  const free = (p: P, me: SList): boolean => {
    const o = other(p, me);
    return !limited(o) || !used.has(o.owner);
  };
  for (const me of [...of.keys()].sort((x, y) => (seq.get(x) ?? 0) - (seq.get(y) ?? 0))) {
    if (used.has(me)) continue;
    let best: P | undefined;
    let bestDeg = Infinity;
    for (const p of of.get(me)!) {
      if (!free(p, me)) continue;
      const o = other(p, me);
      const deg = limited(o) ? of.get(o.owner)!.filter((q) => free(q, o.owner) && other(q, o.owner).owner !== me).length : -1;
      if (!best || deg < bestDeg || (deg === bestDeg && p.d < best.d)) {
        best = p;
        bestDeg = deg;
      }
    }
    if (!best) continue;
    used.add(me);
    const o = other(best, me);
    if (limited(o)) used.add(o.owner);
    out.push(best);
  }
  const wantCross = ctx.enabled('tracks_crossing');
  const info = (s: DShape): CollideInfo => {
    if (s.kind === 'via') return { center: b.item(s.owner).pos };
    if (s.kind !== 'pad') return {};
    const g = b.padOf.get(s.owner)?.geometry;
    return { center: b.item(s.owner).pos, rectPad: g?.shape === 'rect' && Math.abs(Math.round(g.rotation / 90) * 90 - g.rotation) < 1e-9 };
  };
  const at = (x: DShape, y: DShape): Vec2 => collisionPoint(x, y, info(x), info(y));
  for (const p of out) {
    const [x, y] = p.a.kind === 'zone' && p.b.kind !== 'zone' ? [p.b, p.a] : [p.a, p.b];
    // 兩條不同網路的走線中心線相交（含 T 型端點落在另一條中心線上）報 tracks_crossing，取代 shorting（實驗 dangle c14）
    // 標記在交點（rec-pcb17 dangle：KiCad 排除鍵的位置是兩條中心線的交點）
    const cross = p.d <= EPS && x.kind === 'track' && y.kind === 'track' ? centerlinesCross(x.pts, y.pts) : null;
    if (cross) {
      if (wantCross) ctx.report('tracks_crossing', [x.owner, y.owner], { marker: cross, layer: x.layer });
    } else if (p.d <= EPS && shorting(x, y)) {
      if (wantShort) ctx.report('shorting_items', [x.owner, y.owner], { detail: `nets ${netText(x)} and ${netText(y)}`, marker: at(x, y), layer: x.layer });
    } else if (wantClr) {
      ctx.report('clearance', [x.owner, y.owner], { detail: `${p.need.source} clearance ${mmText(p.need.value)}; actual ${mmText(Math.max(0, p.d))}`, marker: at(x, y), layer: x.layer });
    }
  }
};

/** 兩條折線（走線中心線）的第一個交點或碰觸點；不相交時 null。 */
function centerlinesCross(a: readonly Vec2[], b: readonly Vec2[]): Vec2 | null {
  const E = 1e-9;
  const cr = (o: Vec2, p: Vec2, q: Vec2): number => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const on = (o: Vec2, p: Vec2, q: Vec2): boolean => Math.min(o.x, p.x) - E <= q.x && q.x <= Math.max(o.x, p.x) + E && Math.min(o.y, p.y) - E <= q.y && q.y <= Math.max(o.y, p.y) + E;
  const seg = (p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): Vec2 | null => {
    const d1 = cr(p3, p4, p1);
    const d2 = cr(p3, p4, p2);
    const d3 = cr(p1, p2, p3);
    const d4 = cr(p1, p2, p4);
    if (((d1 > E && d2 < -E) || (d1 < -E && d2 > E)) && ((d3 > E && d4 < -E) || (d3 < -E && d4 > E))) {
      const k = d1 / (d1 - d2);
      return { x: p1.x + (p2.x - p1.x) * k, y: p1.y + (p2.y - p1.y) * k };
    }
    if (Math.abs(d1) <= E && on(p3, p4, p1)) return p1;
    if (Math.abs(d2) <= E && on(p3, p4, p2)) return p2;
    if (Math.abs(d3) <= E && on(p1, p2, p3)) return p3;
    if (Math.abs(d4) <= E && on(p1, p2, p4)) return p4;
    return null;
  };
  for (let i = 0; i + 1 < a.length; i++)
    for (let j = 0; j + 1 < b.length; j++) {
      const c = seg(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!);
      if (c) return c;
    }
  return null;
}

export const clearanceChecks: DrcCheck[] = [copperClearance];
