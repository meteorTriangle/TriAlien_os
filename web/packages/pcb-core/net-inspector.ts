// PCB Net Inspector（15-G3，D15-24）：每個網路的長度、過孔、焊盤統計，與 KiCad 10.0.8 的 Net Inspector 表格相同。
// 規則全部由 KiCad 的輸出歸納（scratch 的 rec-pcb25 錄製：13 塊範例板的表格與報告檔），自行實作；沒有參考 KiCad 原始碼。
//
// · Track Length：走線與圓弧的長度和；各銅層一欄。走線伸進焊盤／過孔的部分改成直線：
//   從「鏈的端點」E（同層端點相接數 ≠ 2 的點）沿著走線走到第一次離開錨點外形的位置 X，
//   - 焊盤：E 必須正好在焊盤位置（nm 相同）；改成 |X − E|，比較短才換；
//   - 過孔：E 在過孔圓內即可；改成 |X − 過孔中心|（比較長也換）；
//   走到分岔或死路都還沒離開就不改。E 同時在幾個錨點裡時取面積最大的。
//   焊盤外形依專案的 max_error 多邊形化（與淚滴相同的切法）；自訂焊盤是錨點與各圖元的聯集。
// · Via Length：過孔連到的最上層與最下層之間的疊層距離（外層取銅的外表面、內層取銅的中間）；
//   連到的層＝同網路走線端點落在過孔圓內的層，加上銅箔和過孔重疊的同網路焊盤所在的層；少於兩層為 0。
//   疊層厚度含介電層的子層；沒有 (stackup) 時用 KiCad 的預設疊層。
// · Die Length：焊盤 (die_length) 的和；Total Length = Track + Via + Die。
// · 延遲（16-M）：各層走線長度 × 調校設定檔的 Unit Delay、過孔（覆寫或長度 × 全域延遲）、焊盤 (die_delay)，見 tuning-profile.ts。
// 已知差異：圓弧每段約 1e-5 mm 的誤差；焊盤裡的走線環（video GND，0.127 mm）；vme-wren 的 5 個網路與 1 個過孔。
import { arcGeometry, extractBoard, padOutline, readLayers, vRotate, type BoardShape, type PlacedPad, type SList, type Vec2 } from '@webos/eda-core';
import { defaultStackup, readStackup, type Stackup } from './stackup';
import { netclassResolver, teardropCircle, teardropPadShape } from './teardrop';
import { layerDelay, tuningProfileResolver, viaDelay } from './tuning-profile';

export interface NetInspectorRow {
  /** 顯示用的網路名稱（已還原跳脫）。 */
  name: string;
  /** 檔案內的名稱（跳脫過）。 */
  raw: string;
  netclass: string;
  totalLength: number;
  viaCount: number;
  viaLength: number;
  trackLength: number;
  dieLength: number;
  padCount: number;
  /** 銅層名稱（F.Cu…）→ 這一層的走線長度。 */
  layers: Record<string, number>;
  /** 網路在檔案中第一次出現的順序（報告檔的列順序）。 */
  order: number;
  /** 時域（16-M，Show Time Domain Details）：延遲（ps）；網路沒有啟用時域的調校設定檔時全是 0。 */
  delay?: NetDelay;
}

export interface NetDelay {
  total: number;
  via: number;
  track: number;
  die: number;
  /** 銅層 → 這一層走線的延遲 */
  layers: Record<string, number>;
}

export interface NetInspectorLayer {
  /** F.Cu、B.Cu、In1.Cu… */
  name: string;
  /** 欄位標題：使用者自訂的層名，沒有時同 name。 */
  title: string;
}

export interface NetInspectorData {
  rows: NetInspectorRow[];
  /** 銅層欄位的順序：F.Cu、B.Cu、In1.Cu、In2.Cu…（KiCad 10 的層編號順序）。 */
  layers: NetInspectorLayer[];
}

const ESC: Record<string, string> = { slash: '/', backslash: '\\', dblquote: '"', lt: '<', gt: '>', colon: ':', brace: '{' };
/** 檔案內網路名稱的跳脫還原（{slash} → / 等）。 */
export const unescapeNetName = (s: string): string => (s.includes('{') ? s.replace(/\{(slash|backslash|dblquote|lt|gt|colon|brace)\}/g, (_, k: string) => ESC[k]!) : s);

/** 銅層在 KiCad 10 的編號順序：F.Cu、B.Cu、In1.Cu、In2.Cu… */
const cuRank = (l: string): number => (l === 'F.Cu' ? 0 : l === 'B.Cu' ? 1 : 1 + Number(/^In(\d+)\.Cu$/.exec(l)?.[1] ?? 99));
/** 由上到下的實體順序：F.Cu、In1.Cu…、B.Cu。 */
const stackRank = (l: string): number => (l === 'F.Cu' ? 0 : l === 'B.Cu' ? 1000 : Number(/^In(\d+)\.Cu$/.exec(l)?.[1] ?? 999));

// ───────────── 走線 ─────────────

interface Item {
  a: Vec2;
  b: Vec2;
  layer: string;
  net: string;
  len: number;
  pt(t: number): Vec2;
}

function trackItems(board: BoardShape): Item[] {
  const out: Item[] = [];
  for (const t of board.tracks) {
    if (!t.net) continue;
    const { start: a, end: b } = t;
    if (t.kind === 'arc' && t.mid) {
      const g = arcGeometry({ start: a, mid: t.mid, end: b });
      if (!g.degenerate) {
        const r = g.radius;
        const c = g.center;
        const a0 = (g.startAngle * Math.PI) / 180;
        const sw = (g.sweep * Math.PI) / 180;
        out.push({ a, b, layer: t.layer, net: t.net, len: Math.abs(sw) * r, pt: (u) => ({ x: c.x + r * Math.cos(a0 + sw * u), y: c.y - r * Math.sin(a0 + sw * u) }) });
        continue;
      }
    }
    out.push({ a, b, layer: t.layer, net: t.net, len: Math.hypot(b.x - a.x, b.y - a.y), pt: (u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }) });
  }
  return out;
}

// ───────────── 錨點（焊盤、過孔） ─────────────

interface Anchor {
  kind: 'pad' | 'via';
  /** 焊盤位置（鑽孔中心）或過孔中心。 */
  c: Vec2;
  /** null＝所有銅層。 */
  layers: string[] | null;
  area: number;
  /** 外框（先用它篩，大板上每個鏈端要看同網路的上千個錨點）。 */
  box: Box;
  inside(q: Vec2): boolean;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function polysBox(polys: readonly Vec2[][]): Box {
  const b: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const P of polys)
    for (const p of P) {
      if (p.x < b.minX) b.minX = p.x;
      if (p.x > b.maxX) b.maxX = p.x;
      if (p.y < b.minY) b.minY = p.y;
      if (p.y > b.maxY) b.maxY = p.y;
    }
  return b;
}

/** q 在外框（各邊放寬 m）裡。 */
const inBox = (b: Box, q: Vec2, m = 1e-9): boolean => q.x >= b.minX - m && q.x <= b.maxX + m && q.y >= b.minY - m && q.y <= b.maxY + m;

/** 走線端點的網格（1 mm 一格），找過孔圓內的端點用。 */
class EndGrid {
  private readonly cells = new Map<string, { p: Vec2; layer: string }[]>();
  private readonly k = (net: string, x: number, y: number): string => `${net}|${x}|${y}`;

  add(net: string, p: Vec2, layer: string): void {
    const k = this.k(net, Math.floor(p.x), Math.floor(p.y));
    let l = this.cells.get(k);
    if (!l) this.cells.set(k, (l = []));
    l.push({ p, layer });
  }

  /** 網路 net 在 c 的 R 以內的端點所在的層。 */
  layersNear(net: string, c: Vec2, R: number, out: Set<string>): void {
    for (let x = Math.floor(c.x - R); x <= Math.floor(c.x + R); x++)
      for (let y = Math.floor(c.y - R); y <= Math.floor(c.y + R); y++)
        for (const e of this.cells.get(this.k(net, x, y)) ?? []) if (Math.hypot(e.p.x - c.x, e.p.y - c.y) <= R) out.add(e.layer);
  }
}

function inPoly(P: readonly Vec2[], q: Vec2): boolean {
  let w = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i]!;
    const b = P[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) w = !w;
  }
  return w;
}

/** 焊盤位置：`geometry.at` 已加上鑽孔偏移（銅箔中心），扣回來。 */
function padPosition(pp: PlacedPad): Vec2 {
  const off = pp.pad.drill?.offset;
  if (!off) return pp.geometry.at;
  const o = vRotate(off, pp.geometry.rotation);
  return { x: pp.geometry.at.x - o.x, y: pp.geometry.at.y - o.y };
}

function padPolys(pp: PlacedPad, maxError: number): Vec2[][] {
  const s = teardropPadShape(pp, maxError);
  if (s) return [s.shape.poly];
  const g = pp.geometry;
  if (g.shape !== 'custom') return padOutline(g, 64).filter((p) => p.length >= 3);
  // 自訂焊盤：錨點＋圖元；填滿的圓依 max_error 切段（頂點角度固定在板座標上，與圓形焊盤相同）
  const place = (q: Vec2): Vec2 => {
    const r = vRotate(q, g.rotation);
    return { x: g.at.x + r.x, y: g.at.y + r.y };
  };
  const out = padOutline({ ...g, primitives: (g.primitives ?? []).filter((p) => !(p.kind === 'circle' && p.filled)) }, 64).filter((p) => p.length >= 3);
  for (const p of g.primitives ?? [])
    if (p.kind === 'circle' && p.filled) out.push(teardropCircle(place(p.center), Math.hypot(p.end.x - p.center.x, p.end.y - p.center.y) + p.width / 2, maxError));
  return out;
}

/** 點到焊盤銅箔的距離（外面為正）：矩形、圓角矩形、長圓、圓用精確外形，其他用多邊形。 */
function padDistance(pp: PlacedPad, polys: readonly Vec2[][], q: Vec2): number {
  const g = pp.geometry;
  if (g.shape === 'rect' || g.shape === 'roundrect' || g.shape === 'oval' || g.shape === 'circle') {
    const a = (-g.rotation * Math.PI) / 180;
    const dx = q.x - g.at.x;
    const dy = q.y - g.at.y;
    const lx = Math.abs(dx * Math.cos(a) + dy * Math.sin(a));
    const ly = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a));
    const w = g.size.x / 2;
    const h = g.size.y / 2;
    if (g.shape === 'circle') return Math.hypot(lx, ly) - w;
    const r = g.shape === 'oval' ? Math.min(w, h) : g.shape === 'roundrect' ? Math.min(g.size.x, g.size.y) * (g.roundrectRatio ?? 0.25) : 0;
    return Math.hypot(Math.max(lx - (w - r), 0), Math.max(ly - (h - r), 0)) - r;
  }
  if (polys.some((P) => inPoly(P, q))) return 0;
  let m = Infinity;
  for (const P of polys)
    for (let i = 0; i < P.length; i++) {
      const a = P[i]!;
      const b = P[(i + 1) % P.length]!;
      const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / L2)) : 0;
      m = Math.min(m, Math.hypot(q.x - a.x - t * (b.x - a.x), q.y - a.y - t * (b.y - a.y)));
    }
  return m;
}

// ───────────── 疊層高度 ─────────────

/** 每個銅層的高度：F.Cu 取上表面、B.Cu 取下表面、內層取銅的中間（從最上面量起）。 */
function copperHeights(stack: Stackup): Map<string, number> {
  const z = new Map<string, number>();
  let acc = 0;
  for (const l of stack.layers) {
    const t = l.subs.reduce((s, p) => s + (p.thickness ?? 0), 0);
    if (l.type === 'copper') z.set(l.name, l.name === 'F.Cu' ? acc : l.name === 'B.Cu' ? acc + t : acc + t / 2);
    acc += t;
  }
  return z;
}

// ───────────── 計算 ─────────────

const projectMaxError = (project: unknown): number => {
  const v = (project as { board?: { design_settings?: { rules?: { max_error?: unknown } } } } | undefined)?.board?.design_settings?.rules?.max_error;
  return typeof v === 'number' && v > 0 ? v : 0.005;
};

/** 網路在檔案中第一次出現的順序（深度優先、依檔案順序）。 */
function netOrder(root: SList): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (n: SList): void => {
    for (const c of n.lists()) {
      if (c.head === 'net') {
        const a = c.arg(0);
        const name = typeof a === 'number' ? c.argText(1) : c.argText(0);
        if (name && !seen.has(name)) {
          seen.add(name);
          out.push(name);
        }
        continue;
      }
      walk(c);
    }
  };
  walk(root);
  return out;
}

/** 整塊板的 Net Inspector 資料。`project` 是 .kicad_pro 的內容（網路類別、max_error）。 */
export function inspectBoardNets(root: SList, project?: unknown, board: BoardShape = extractBoard(root)): NetInspectorData {
  const maxError = projectMaxError(project);
  const classOf = netclassResolver(project);
  const profOf = tuningProfileResolver(project);
  const defs = readLayers(root).filter((l) => /\.Cu$/.test(l.name));
  const layers = defs.map((l) => ({ name: l.name, title: l.userName ?? l.name })).sort((a, b) => cuRank(a.name) - cuRank(b.name));
  const stackOrder = defs.map((l) => l.name).sort((a, b) => stackRank(a) - stackRank(b));

  // 列與統計
  const rows = new Map<string, NetInspectorRow>();
  const order = netOrder(root);
  const pos = new Map(order.map((n, i) => [n, i]));
  const row = (raw: string): NetInspectorRow => {
    let r = rows.get(raw);
    if (!r) {
      const name = unescapeNetName(raw);
      r = { name, raw, netclass: classOf(name), totalLength: 0, viaCount: 0, viaLength: 0, trackLength: 0, dieLength: 0, padCount: 0, layers: {}, order: pos.get(raw) ?? order.length + rows.size, delay: { total: 0, via: 0, track: 0, die: 0, layers: {} } };
      rows.set(raw, r);
    }
    return r;
  };
  for (const raw of order) if (raw) row(raw);

  // 錨點
  const pads = new Map<string, { pp: PlacedPad; polys: Vec2[][]; box: Box }[]>();
  const anchors = new Map<string, Anchor[]>();
  const addAnchor = (net: string, a: Anchor): void => {
    let l = anchors.get(net);
    if (!l) anchors.set(net, (l = []));
    l.push(a);
  };
  for (const fp of board.footprints)
    for (const pp of fp.pads) {
      if (!pp.net) continue;
      const r = row(pp.net);
      r.padCount++;
      const die = pp.pad.node.child('die_length')?.argNum(0);
      if (die) r.dieLength += die;
      const dd = pp.pad.node.child('die_delay')?.argNum(0);
      if (dd && profOf(unescapeNetName(pp.net))?.timeDomain) r.delay!.die += dd;
      const polys = padPolys(pp, maxError);
      const box = polysBox(polys);
      let pl = pads.get(pp.net);
      if (!pl) pads.set(pp.net, (pl = []));
      pl.push({ pp, polys, box });
      addAnchor(pp.net, { kind: 'pad', c: padPosition(pp), layers: pp.copperLayers, area: pp.geometry.size.x * pp.geometry.size.y, box, inside: (q) => inBox(box, q) && polys.some((P) => inPoly(P, q)) });
    }
  for (const v of board.vias) {
    if (!v.net) continue;
    const r2 = (v.size / 2) ** 2 + 1e-12;
    const h = v.size / 2;
    const box = { minX: v.at.x - h, minY: v.at.y - h, maxX: v.at.x + h, maxY: v.at.y + h };
    addAnchor(v.net, { kind: 'via', c: v.at, layers: null, area: v.size * v.size, box, inside: (q) => (q.x - v.at.x) ** 2 + (q.y - v.at.y) ** 2 <= r2 });
  }

  // 走線長度與最佳化：先處理過孔、再處理焊盤，後者看的是前者改過的走線（rec-pcb25 tt 的 out5）
  const items = trackItems(board);
  const addLen = (net: string, layer: string, d: number): void => {
    const r = row(net);
    r.trackLength += d;
    r.layers[layer] = (r.layers[layer] ?? 0) + d;
  };
  for (const it of items) addLen(it.net, it.layer, it.len);
  const g = new TrackGraph(items);
  for (const phase of ['via', 'pad'] as const) {
    // 同一階段的每個鏈端都在階段開始時的圖上計算；過孔階段算完才一起改圖（給焊盤階段用）
    const done: { walk: Walk; T: Vec2 }[] = [];
    for (const { it, end } of g.chainEnds()) {
      const E = end ? it.b : it.a;
      let best: { A: Anchor; walk: Walk } | undefined;
      for (const A of anchors.get(it.net) ?? []) {
        if (!inBox(A.box, E) || (A.layers && !A.layers.includes(it.layer))) continue;
        if (!A.inside(E)) continue;
        if (A.kind === 'pad' && Math.hypot(E.x - A.c.x, E.y - A.c.y) > 5e-7) continue;
        const walk = g.walkOut(it, end, A.inside);
        if (walk && (!best || A.area > best.A.area)) best = { A, walk };
      }
      if (!best || best.A.kind !== phase) continue;
      const T = phase === 'via' ? best.A.c : E;
      const { X, inside } = best.walk;
      const save = inside - Math.hypot(X.x - T.x, X.y - T.y);
      if (Math.abs(save) <= 1e-9 || (save < 0 && phase === 'pad')) continue;
      addLen(it.net, it.layer, -save);
      done.push({ walk: best.walk, T });
    }
    if (phase === 'via') for (const d of done) g.replace(d.walk, d.T);
  }

  // 過孔
  const heights = copperHeights(readStackup(root.child('setup')) ?? defaultStackup(stackOrder, board.thickness));
  const ends = new EndGrid();
  for (const it of items) {
    ends.add(it.net, it.a, it.layer);
    ends.add(it.net, it.b, it.layer);
  }
  for (const v of board.vias) {
    if (!v.net) continue;
    const r = row(v.net);
    r.viaCount++;
    const R = v.size / 2 + 1e-9;
    const conn = new Set<string>();
    ends.layersNear(v.net, v.at, R, conn);
    for (const { pp, polys, box } of pads.get(v.net) ?? []) if (inBox(box, v.at, R + 0.01) && padDistance(pp, polys, v.at) <= R) for (const l of pp.copperLayers) conn.add(l);
    const idx = [...conn].filter((l) => heights.has(l)).sort((a, b) => stackRank(a) - stackRank(b));
    if (idx.length >= 2) {
      const len = Math.abs(heights.get(idx[idx.length - 1]!)! - heights.get(idx[0]!)!);
      r.viaLength += len;
      r.delay!.via += viaDelay(profOf(unescapeNetName(v.net)), len, [idx[0]!, idx[idx.length - 1]!], v.layers);
    }
  }

  for (const r of rows.values()) {
    r.totalLength = r.trackLength + r.viaLength + r.dieLength;
    const d = r.delay!;
    const prof = profOf(r.name);
    for (const [l, len] of Object.entries(r.layers)) {
      const v = len * layerDelay(prof, l);
      d.layers[l] = v;
      d.track += v;
    }
    d.total = d.track + d.via + d.die;
  }
  return { rows: [...rows.values()].filter((r) => r.raw !== '').sort((a, b) => a.order - b.order), layers };
}

interface Walk {
  X: Vec2;
  /** 從鏈端走到 X 的長度。 */
  inside: number;
  /** 整段都在錨點裡的走線。 */
  path: Item[];
  /** 在 X 離開錨點的那一段，與從哪一端進入、X 在整段的比例。 */
  exit: Item;
  from: 0 | 1;
  frac: number;
}

/** 同層走線的端點圖（端點以 nm 相同視為相接）；最佳化時把錨點裡的一段換成直線。 */
class TrackGraph {
  private readonly nodes = new Map<string, Set<Item>>();
  private readonly dead = new Set<Item>();

  constructor(items: readonly Item[]) {
    for (const it of items) this.add(it);
  }

  private key(p: Vec2, l: string): string {
    return `${l}|${Math.round(p.x * 1e6)}|${Math.round(p.y * 1e6)}`;
  }

  private add(it: Item): void {
    for (const p of [it.a, it.b]) {
      const k = this.key(p, it.layer);
      let s = this.nodes.get(k);
      if (!s) this.nodes.set(k, (s = new Set()));
      s.add(it);
    }
  }

  private remove(it: Item): void {
    this.dead.add(it);
    for (const p of [it.a, it.b]) this.nodes.get(this.key(p, it.layer))?.delete(it);
  }

  /** 端點相接數 ≠ 2 的走線端（此刻的圖）。 */
  chainEnds(): { it: Item; end: 0 | 1 }[] {
    const out: { it: Item; end: 0 | 1 }[] = [];
    for (const [k, s] of this.nodes) {
      if (s.size === 2) continue;
      for (const it of s) {
        if (this.key(it.a, it.layer) === k) out.push({ it, end: 0 });
        if (this.key(it.b, it.layer) === k) out.push({ it, end: 1 });
      }
    }
    return out;
  }

  /** 從鏈端 `end` 沿走線往外走到第一次離開 `inside` 的位置；碰到分岔或死路回傳 null。 */
  walkOut(it: Item, end: 0 | 1, inside: (q: Vec2) => boolean): Walk | null {
    let cur = it;
    let from = end;
    let len = 0;
    const path: Item[] = [];
    for (let guard = 0; guard < 10000; guard++) {
      const t0 = from ? 1 : 0;
      const dt = from ? -1 : 1;
      // 取樣找第一個在外面的點，再二分
      const n = Math.max(4, Math.ceil(cur.len / 0.02));
      let out = -1;
      for (let k = 1; k <= n; k++)
        if (!inside(cur.pt(t0 + (dt * k) / n))) {
          out = k;
          break;
        }
      if (out > 0) {
        let lo = (out - 1) / n;
        let hi = out / n;
        for (let k = 0; k < 60; k++) {
          const m = (lo + hi) / 2;
          if (inside(cur.pt(t0 + dt * m))) lo = m;
          else hi = m;
        }
        return { X: cur.pt(t0 + dt * lo), inside: len + cur.len * lo, path, exit: cur, from, frac: lo };
      }
      len += cur.len;
      path.push(cur);
      const far = from ? cur.a : cur.b;
      const next = [...(this.nodes.get(this.key(far, cur.layer)) ?? [])].filter((x) => x !== cur);
      if (next.length !== 1) return null;
      const nx = next[0]!;
      from = this.key(nx.a, nx.layer) === this.key(far, cur.layer) ? 0 : 1;
      cur = nx;
    }
    return null;
  }

  /** 把走過的一段換成從 `T` 到 X 的直線：整段在裡面的走線拿掉，離開的那段從 X 截斷（已被別的替換動過就不改）。 */
  replace(w: Walk, T: Vec2): void {
    if (w.path.some((p) => this.dead.has(p)) || this.dead.has(w.exit)) return;
    for (const p of w.path) this.remove(p);
    const cur = w.exit;
    const t0 = w.from ? 1 : 0;
    const dt = w.from ? -1 : 1;
    const lo = w.frac;
    const far = w.from ? cur.a : cur.b;
    this.remove(cur);
    this.add({ a: w.X, b: far, layer: cur.layer, net: cur.net, len: cur.len * (1 - lo), pt: (u) => cur.pt(t0 + dt * (lo + (1 - lo) * u)) });
    this.add({ a: T, b: w.X, layer: cur.layer, net: cur.net, len: Math.hypot(w.X.x - T.x, w.X.y - T.y), pt: (u) => ({ x: T.x + (w.X.x - T.x) * u, y: T.y + (w.X.y - T.y) * u }) });
  }
}

// ───────────── 顯示、排序、篩選、報告 ─────────────

/**
 * Name 欄的排序（rec-pcb25 的 13 塊板歸納）：以最後一段數字切成「前段、數字、後段」，
 * 前段不分大小寫比字串，再比數字大小，再比後段。（KiCad 少數網路的順序和這個不同，見 D15-24。）
 */
export function netNameCompare(a: string, b: string): number {
  const split = (s: string): [string, number, string] => {
    const m = /^(.*?)(\d+)(\D*)$/s.exec(s);
    return m ? [m[1]!.toUpperCase(), Number(m[2]), m[3]!.toUpperCase()] : [s.toUpperCase(), 0, ''];
  };
  const A = split(a);
  const B = split(b);
  const sc = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
  return sc(A[0], B[0]) || A[1] - B[1] || sc(A[2], B[2]);
}

export interface NetInspectorFilter {
  /** 篩選框的文字（空白＝全部）。 */
  text: string;
  byName: boolean;
  byNetclass: boolean;
  showZeroPad: boolean;
  showUnconnected: boolean;
}

export const NET_INSPECTOR_FILTER_DEFAULTS: NetInspectorFilter = { text: '', byName: true, byNetclass: true, showZeroPad: false, showUnconnected: false };

/** 篩選：預設不列 unconnected-(…) 網路與沒有焊盤的網路；篩選文字不分大小寫，`*`、`?` 為萬用字元。 */
export function netInspectorVisible(r: NetInspectorRow, f: NetInspectorFilter): boolean {
  if (!f.showUnconnected && r.name.startsWith('unconnected-')) return false;
  if (!f.showZeroPad && r.padCount === 0) return false;
  const q = f.text.trim();
  if (!q) return true;
  const re = new RegExp(q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.'), 'i');
  return (f.byName && re.test(r.name)) || (f.byNetclass && re.test(r.netclass));
}

/** 長度欄的文字（KiCad：小數 4 位加單位）。 */
export function netLengthText(mm: number, units: 'mm' | 'in' | 'mils' = 'mm'): string {
  if (units === 'in') return `${(mm / 25.4).toFixed(4)} in`;
  if (units === 'mils') return `${(mm / 0.0254).toFixed(2)} mils`;
  return `${mm.toFixed(4)} mm`;
}

/**
 * Save Net Inspector Report... 的 CSV：分號分隔、每列結尾也有分號；列依網路在檔案中的順序，只含目前顯示的網路。
 * 時域（timeDomain）：長度欄換成延遲（ps，兩位小數），標題照舊寫長度單位（rec-pcb80 ni-td.csv：「Net Length (mm)」140.00）。
 */
export function netInspectorReport(data: NetInspectorData, visible: (r: NetInspectorRow) => boolean, units: 'mm' | 'in' | 'mils' = 'mm', timeDomain = false): string {
  const u = units;
  const conv = (mm: number): string => (timeDomain ? mm.toFixed(2) : u === 'in' ? (mm / 25.4).toFixed(4) : u === 'mils' ? (mm / 0.0254).toFixed(2) : mm.toFixed(4));
  const q = (s: string): string => `"${s.replace(/"/g, '""')}"`;
  const head = ['Net Name', 'Netclass', `Net Length (${u})`, 'Via Count', `Via Length (${u})`, `Track Length (${u})`, `Die Length (${u})`, 'Pad Count', ...data.layers.map((l) => `${l.title} (${u})`)];
  const lines = [head.map(q).join(';') + ';'];
  for (const r of data.rows) {
    if (!visible(r)) continue;
    const d = timeDomain ? (r.delay ?? { total: 0, via: 0, track: 0, die: 0, layers: {} }) : null;
    const cells = d
      ? [q(r.name), q(r.netclass), conv(d.total), String(r.viaCount), conv(d.via), conv(d.track), conv(d.die), String(r.padCount), ...data.layers.map((l) => conv(d.layers[l.name] ?? 0))]
      : [q(r.name), q(r.netclass), conv(r.totalLength), String(r.viaCount), conv(r.viaLength), conv(r.trackLength), conv(r.dieLength), String(r.padCount), ...data.layers.map((l) => conv(r.layers[l.name] ?? 0))];
    lines.push(cells.join(';') + ';');
  }
  return lines.join('\n') + '\n';
}

/**
 * 板上引用某網路（檔案內的名稱）的節點，供 Net Inspector 改名／刪除網路用：
 * `name`＝KiCad 10 的 `(net "名稱")`；`coded`＝舊格式的 `(net N "名稱")`（焊盤與檔頭的宣告）；
 * `code`＝舊格式只寫編號的 `(net N)`（走線、過孔、覆銅）；`zoneName`＝舊格式覆銅的 `(net_name "名稱")`。
 */
export interface NetRef {
  owner: SList;
  ref: SList;
  kind: 'name' | 'coded' | 'code' | 'zoneName';
}

export function netRefs(root: SList, raw: string): NetRef[] {
  const out: NetRef[] = [];
  const codes = new Set<number>();
  const walk = (n: SList): void => {
    for (const c of n.lists()) {
      if (c.head === 'net') {
        const a = c.arg(0);
        if (typeof a === 'number') {
          if (c.argText(1) === raw) {
            out.push({ owner: n, ref: c, kind: 'coded' });
            codes.add(a);
          } else if (c.items.length === 2) out.push({ owner: n, ref: c, kind: 'code' });
        } else if (c.argText(0) === raw) out.push({ owner: n, ref: c, kind: 'name' });
        continue;
      }
      if (c.head === 'net_name') {
        if (c.argText(0) === raw) out.push({ owner: n, ref: c, kind: 'zoneName' });
        continue;
      }
      if (c.head === 'pts' || c.head === 'filled_polygon' || c.head === 'effects' || c.head === 'stroke') continue;
      walk(c);
    }
  };
  walk(root);
  // 只寫編號的引用：留下編號屬於這個網路的
  return out.filter((r) => r.kind !== 'code' || codes.has(r.ref.arg(0) as number));
}
