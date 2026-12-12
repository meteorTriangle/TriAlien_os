// Phase 16 驗收（16-N）：把真實板子上一些網路的走線拿掉，再用互動佈線工具（RouteTool，和瀏覽器裡同一套）照原本的轉角
// 一點一點佈回去——就像使用者沿著原來的路線點擊：移游標（每段中間 4 個點）、在轉角點擊、換層的地方帶過孔。測試專用。
import { extractBoard, padOutline, parse, pointInPolygon, serialize, SList, type BoardShape, type Vec2 } from '@webos/eda-core';
import { DEFAULT_ROUTER_SETTINGS, type DiffPairSize, type RouterSettings, type ViaType } from '../route-tool';
import { RouteReplay } from './route-replay';
import { padFan } from '../diff-pair';

/** 路徑上的一個轉角：到這裡的那段在 layer、線寬 width；via＝在這裡打孔換到 to 層。 */
export interface PathPoint {
  p: Vec2;
  layer: string;
  width: number;
  via?: { to: string; type: ViaType; diameter: number; drill: number };
}

/** 一個兩焊盤網路的路線：從 start（在第一個焊盤裡，layer 層）開始，依序經過 points，最後一點在另一個焊盤裡。 */
export interface NetPath {
  net: string;
  start: Vec2;
  layer: string;
  points: PathPoint[];
  /** 原本的走線總長（mm，不含過孔）。 */
  length: number;
}

const key = (p: Vec2): string => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * 網路的單一路線（兩個焊盤、只有直線段、沒有分岔）；不合條件時回傳原因。
 */
export function netPath(board: BoardShape, net: string, fromRef?: string): NetPath | string {
  if (board.tracks.some((t) => t.net === net && t.kind === 'arc')) return 'arc';
  const segs = board.tracks.filter((t) => t.net === net);
  const vias = board.vias.filter((v) => v.net === net);
  const pads = board.footprints.flatMap((f) => f.pads.filter((p) => p.net === net));
  if (pads.length !== 2) return `pads ${pads.length}`;
  const inPad = (i: number, p: Vec2, layer: string): boolean => pads[i]!.copperLayers.includes(layer) && padOutline(pads[i]!.geometry).some((poly) => pointInPolygon(p, poly));
  const at = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (const e of [s.start, s.end]) at.set(`${key(e)}|${s.layer}`, [...(at.get(`${key(e)}|${s.layer}`) ?? []), i]);
  });
  const order = fromRef && pads[1]!.footprint.reference === fromRef ? [1, 0] : [0, 1];
  for (const from of order) {
    const first = segs.findIndex((s) => inPad(from, s.start, s.layer) || inPad(from, s.end, s.layer));
    if (first < 0) continue;
    const s0 = segs[first]!;
    const start = inPad(from, s0.start, s0.layer) ? s0.start : s0.end;
    const used = new Set<number>();
    const points: PathPoint[] = [];
    let cur = start;
    let layer = s0.layer;
    let length = 0;
    for (let guard = 0; guard < 10000; guard++) {
      const cand = (at.get(`${key(cur)}|${layer}`) ?? []).filter((i) => !used.has(i));
      if (cand.length > 1) return 'branch';
      if (cand.length === 1) {
        const s = segs[cand[0]!]!;
        used.add(cand[0]!);
        const next = key(s.start) === key(cur) ? s.end : s.start;
        length += dist(cur, next);
        points.push({ p: next, layer, width: s.width });
        cur = next;
        continue;
      }
      // 沒有同層的下一段：這裡有過孔就換到有下一段的那一層
      const v = vias.find((x) => key(x.at) === key(cur));
      if (!v || points.length === 0) break;
      const to = board.copperLayers.find((l) => l !== layer && (at.get(`${key(cur)}|${l}`) ?? []).some((i) => !used.has(i)));
      if (!to) break;
      points[points.length - 1]!.via = { to, type: v.type === 'micro' ? 'micro' : v.type === 'blind' || v.type === 'buried' ? 'blind' : 'through', diameter: v.size, drill: v.drill };
      layer = to;
    }
    if (used.size !== segs.length) return 'stub';
    const end = points[points.length - 1];
    if (!end || !inPad(1 - from, end.p, end.layer)) return 'end';
    return { net, start, layer: s0.layer, points, length };
  }
  return 'start';
}

/** 板子拿掉這些網路的走線、弧與過孔（覆銅、焊盤不動）。 */
export function stripNets(text: string, nets: ReadonlySet<string>): string {
  const root = parse(text);
  const b = extractBoard(root);
  const kill = new Set<SList>([...b.tracks.filter((t) => t.net && nets.has(t.net)).map((t) => t.node), ...b.vias.filter((v) => v.net && nets.has(v.net)).map((v) => v.node)]);
  root.items.splice(0, root.items.length, ...root.items.filter((n) => !(n instanceof SList && kill.has(n))));
  return serialize(root);
}

export interface RerouteResult {
  net: string;
  /** 佈完（最後一下點在終點焊盤上，工具自己結束）。 */
  finished: boolean;
  /** 每次移動游標時佈線計算的時間（ms）。 */
  moves: number[];
  /** 每次點擊（固定一段、寫回板子）的時間（ms）。 */
  clicks: number[];
  /**
   * Walk around 停在障礙物前面、到不了原本的轉角時，改用 Highlight collisions 放下的點（沒有碰撞才放）。繞行的八角形比
   * DRC 保守（圓角焊盤也照直角外擴，D16-2），原本的板子貼著焊盤角走的線會被擋住。
   */
  fallbacks: string[];
}

/**
 * 依序佈回每條路線。線寬與過孔尺寸用原本的（Q 的自訂尺寸）；走線模式預設 Walk around。Walk around 到不了原本的
 * 轉角時像使用者一樣換成 Highlight collisions 放這一點（見 {@link RerouteResult.fallbacks}）。
 */
export function reroute(text: string, project: unknown, paths: readonly NetPath[], settings: Partial<RouterSettings> = {}): { replay: RouteReplay; results: RerouteResult[] } {
  const r = new RouteReplay(text, project, { ...DEFAULT_ROUTER_SETTINGS, ...settings });
  r.snap = false;
  r.useCustom = true;
  const results: RerouteResult[] = [];
  const tool = r.tool;
  const move0 = tool.move.bind(tool);
  let moves: number[] = [];
  let clicks: number[] = [];
  let fallbacks: string[] = [];
  tool.move = (p: Vec2): void => {
    const t0 = performance.now();
    move0(p);
    moves.push(performance.now() - t0);
  };
  const click = (p: Vec2): void => {
    const t0 = performance.now();
    r.step(`click ${p.x} ${p.y}`);
    clicks.push(performance.now() - t0);
  };
  for (const path of paths) {
    moves = [];
    clicks = [];
    fallbacks = [];
    r.active = path.layer;
    r.custom = { ...r.custom, track: path.points[0]!.width };
    r.step(`start ${path.start.x} ${path.start.y}`);
    let prev = path.start;
    for (const pt of path.points) {
      r.custom = { ...r.custom, track: pt.width, ...(pt.via ? { viaDiameter: pt.via.diameter, viaDrill: pt.via.drill } : {}) };
      for (let i = 1; i <= 4; i++) r.step(`move ${prev.x + ((pt.p.x - prev.x) * i) / 5} ${prev.y + ((pt.p.y - prev.y) * i) / 5}`);
      r.step(`move ${pt.p.x} ${pt.p.y}`);
      if (pt.via) tool.placeViaTo(pt.via.to, pt.via.type);
      if (tool.blocked && r.settings.mode === 'walkaround') {
        r.settings.mode = 'highlight';
        r.step(`move ${pt.p.x} ${pt.p.y}`);
        if (!tool.collisions.length) {
          fallbacks.push(`${pt.p.x},${pt.p.y}`);
          click(pt.p);
        }
        r.settings.mode = 'walkaround';
      } else click(pt.p);
      prev = pt.p;
      if (!tool.routing) break;
    }
    const finished = !tool.routing;
    if (tool.routing) {
      tool.finish();
      r.step('key Escape');
    }
    results.push({ net: path.net, finished, moves, clicks, fallbacks });
  }
  return { replay: r, results };
}

/** 差分對：兩條各自的路線（從同一個封裝開始）、中心線的轉角、尺寸（線寬、間距、過孔間距）。 */
export interface PairPath {
  p: NetPath;
  n: NetPath;
  /** 要點擊的中心線轉角（出焊盤、出過孔、接進焊盤那幾段工具自己會畫，略過）。 */
  center: { p: Vec2; via: boolean }[];
  /** 最後點在終點那一對的正端焊盤上（工具接進去、完成）。 */
  end: Vec2;
  size: DiffPairSize;
}

const segDist = (q: Vec2, a: Vec2, b: Vec2): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy);
};

export function pairPath(board: BoardShape, pNet: string, nNet: string, fromRef?: string): PairPath | string {
  const p = netPath(board, pNet, fromRef);
  const n = netPath(board, nNet, fromRef);
  if (typeof p === 'string') return `P ${p}`;
  if (typeof n === 'string') return `N ${n}`;
  if (p.points.length !== n.points.length) return 'vertex count';
  const pl = [p.start, ...p.points.map((x) => x.p)];
  const spacing = n.points
    .map((x) => Math.min(...pl.slice(1).map((b, i) => segDist(x.p, pl[i]!, b))))
    .sort((a, b) => a - b);
  const width = p.points[0]!.width;
  const vi = p.points.findIndex((x) => x.via);
  const via = p.points[vi]?.via;
  const viaGap = via && n.points[vi]?.via ? Math.hypot(p.points[vi]!.p.x - n.points[vi]!.p.x, p.points[vi]!.p.y - n.points[vi]!.p.y) - via.diameter : 0.25;
  const size = { width, gap: +(spacing[0]! - width).toFixed(4), viaGap: +viaGap.toFixed(4) };
  const o = (size.width + size.gap) / 2;
  // 兩端那一對焊盤（中心、出焊盤的長度 fan＋收到線距的距離）
  const padAt = (net: string, q: Vec2) => board.footprints.flatMap((f) => f.pads.filter((x) => x.net === net)).sort((a, b) => Math.hypot(a.geometry.at.x - q.x, a.geometry.at.y - q.y) - Math.hypot(b.geometry.at.x - q.x, b.geometry.at.y - q.y))[0]!;
  const ends = [
    [padAt(pNet, p.start), padAt(nNet, n.start)],
    [padAt(pNet, p.points[p.points.length - 1]!.p), padAt(nNet, n.points[n.points.length - 1]!.p)],
  ].map(([a, b]) => {
    const mid = { x: (a!.geometry.at.x + b!.geometry.at.x) / 2, y: (a!.geometry.at.y + b!.geometry.at.y) / 2 };
    const d = Math.hypot(a!.geometry.at.x - b!.geometry.at.x, a!.geometry.at.y - b!.geometry.at.y);
    return { mid, run: Math.min(padFan(a!), padFan(b!)) + Math.abs(d / 2 - o), at: a!.geometry.at };
  });
  const all = p.points.map((x, i) => ({ p: { x: (x.p.x + n.points[i]!.p.x) / 2, y: (x.p.y + n.points[i]!.p.y) / 2 }, via: !!x.via }));
  const near = (q: Vec2, c: Vec2, r: number): boolean => Math.hypot(q.x - c.x, q.y - c.y) < r + 1e-3;
  const center: { p: Vec2; via: boolean }[] = [];
  let skipFrom: { c: Vec2; r: number } | null = { c: ends[0]!.mid, r: ends[0]!.run };
  for (const c of all) {
    if (skipFrom && !c.via && near(c.p, skipFrom.c, skipFrom.r)) continue;
    skipFrom = null;
    if (!c.via && near(c.p, ends[1]!.mid, ends[1]!.run)) continue;
    center.push(c);
    if (c.via && via) skipFrom = { c: c.p, r: Math.abs((via.diameter + size.viaGap) / 2 - o) };
  }
  return { p, n, center, end: ends[1]!.at, size };
}

/** 差分對工具（6）從 P 的焊盤開始，沿中心線的轉角點擊，換層的地方帶過孔對。 */
export function rerouteDiff(r: RouteReplay, pairs: readonly PairPath[]): RerouteResult[] {
  const tool = r.tool;
  const out: RerouteResult[] = [];
  for (const pp of pairs) {
    const moves: number[] = [];
    const clicks: number[] = [];
    const click = (p: Vec2): void => {
      const t0 = performance.now();
      r.step(`click ${p.x} ${p.y}`);
      clicks.push(performance.now() - t0);
    };
    const move0 = tool.move.bind(tool);
    tool.move = (p: Vec2): void => {
      const t0 = performance.now();
      move0(p);
      moves.push(performance.now() - t0);
    };
    r.dpCustom = pp.size;
    r.active = pp.p.layer;
    const via = pp.p.points.find((x) => x.via)?.via;
    if (via) r.custom = { ...r.custom, viaDiameter: via.diameter, viaDrill: via.drill };
    r.step(`dp ${pp.p.start.x} ${pp.p.start.y}`);
    let prev = { x: (pp.p.start.x + pp.n.start.x) / 2, y: (pp.p.start.y + pp.n.start.y) / 2 };
    for (const c of pp.center) {
      for (let i = 1; i <= 4; i++) r.step(`move ${prev.x + ((c.p.x - prev.x) * i) / 5} ${prev.y + ((c.p.y - prev.y) * i) / 5}`);
      r.step(`move ${c.p.x} ${c.p.y}`);
      if (c.via) tool.toggleVia();
      click(c.p);
      prev = c.p;
      if (!tool.routing) break;
    }
    if (tool.routing) {
      for (let i = 1; i <= 4; i++) r.step(`move ${prev.x + ((pp.end.x - prev.x) * i) / 5} ${prev.y + ((pp.end.y - prev.y) * i) / 5}`);
      click(pp.end);
    }
    const finished = !tool.routing;
    if (tool.routing) {
      tool.finish();
      r.step('key Escape');
    }
    tool.move = move0;
    out.push({ net: `${pp.p.net} ${pp.n.net}`, finished, moves, clicks, fallbacks: [] });
  }
  return out;
}

/** 調校一條網路（16-N）：7 單線、8 差分對、9 偏移；target 是長度（mm）、偏移（mm）或 delay 時的延遲（ps）。 */
export interface TuneJob {
  net: string;
  key: '7' | '8' | '9';
  target: number;
  delay?: boolean;
}

export interface TuneResult {
  net: string;
  before: number;
  after: number;
  /** 每次移動游標時調校計算的時間（ms）。 */
  moves: number[];
}

const netLen = (b: BoardShape, net: string): number => b.tracks.filter((t) => t.net === net).reduce((s, t) => s + Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y), 0);

/**
 * 在網路最長的一段上，從 15% 點到 85% 拉一個 tuning pattern（Ctrl+L 設目標，游標從上方移過去再點，拉 10 步，再點放下）。
 * 長度只算直線段（給呼叫端看有沒有變長）。
 */
export function tuneNets(r: RouteReplay, jobs: readonly TuneJob[]): TuneResult[] {
  const tune = r.tune;
  const out: TuneResult[] = [];
  for (const j of jobs) {
    const b = extractBoard(r.root);
    const t = b.tracks.filter((x) => x.net === j.net && x.kind === 'segment').sort((p, q) => Math.hypot(q.end.x - q.start.x, q.end.y - q.start.y) - Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y))[0];
    if (!t) continue;
    const at = (k: number): Vec2 => ({ x: t.start.x + (t.end.x - t.start.x) * k, y: t.start.y + (t.end.y - t.start.y) * k });
    const a = at(0.15);
    const e = at(0.85);
    const moves: number[] = [];
    const move0 = tune.move.bind(tune);
    tune.move = (p: Vec2): void => {
      const t0 = performance.now();
      move0(p);
      moves.push(performance.now() - t0);
    };
    r.active = t.layer;
    r.step(`move ${a.x} ${a.y}`);
    r.step(`key ${j.key}`);
    r.step(j.delay ? `td ${j.target} 0` : `tl ${j.target}`);
    r.step(`move ${a.x} ${a.y - 0.5}`);
    r.step(`click ${a.x} ${a.y}`);
    for (let i = 1; i <= 10; i++) r.step(`move ${a.x + ((e.x - a.x) * i) / 10} ${a.y + ((e.y - a.y) * i) / 10}`);
    r.step(`click ${e.x} ${e.y}`);
    r.step('key Escape');
    r.step('key Escape');
    tune.move = move0;
    out.push({ net: j.net, before: netLen(b, j.net), after: netLen(extractBoard(r.root), j.net), moves });
  }
  return out;
}

/** 專案加一個調校設定檔 FAST（每個銅層 6.0、6.25… ps/mm，過孔 1 ps/mm），所有網路類別用它（時域調校用）。 */
export function withTuningProfile(project: unknown, copper: readonly string[]): unknown {
  const pro = structuredClone(project) as { net_settings: { classes: { tuning_profile?: string }[]; meta: { version: number } }; tuning_profiles?: unknown };
  const entries = copper.map((l, i) => ({ bottom_reference_layer: copper[i + 1] ?? 'UNDEFINED', delay: 6000000 + 250000 * i, diff_pair_gap: 0, signal_layer: l, top_reference_layer: copper[i - 1] ?? 'UNDEFINED', width: 200000 }));
  pro.tuning_profiles = { meta: { version: 0 }, tuning_profiles_impedance_geometric: [{ enable_time_domain_tuning: true, layer_entries: entries, profile_name: 'FAST', target_impedance: 0, type: 0, via_overrides: [], via_prop_delay: 1000000 }] };
  for (const c of pro.net_settings.classes) c.tuning_profile = 'FAST';
  pro.net_settings.meta.version = 5;
  return pro;
}
