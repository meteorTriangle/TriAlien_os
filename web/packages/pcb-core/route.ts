// 手動佈線基礎（15-I，D15-33）：Route Single Track（X）與 Place Vias（Ctrl+Shift+X）裡和畫面無關的部分——
// 網路類別的寬度與間距、起點與終點下面的物件、焊盤吸附、滑鼠軌跡決定姿態、共線段合併、在走線中間接上時切斷走線、
// 佈線中從線頭拉出的飛線。全部依 KiCad 10.0.8 的實測歸納（rec-pcb52、rec-pcb53，只看輸出）；
// PNS 的繞行與推擠（Walk around／Shove）是 Phase 16，這裡不避開障礙物。
import { buildPcbConnectivity, padContainsPoint, pointSegmentDistance } from '@webos/eda-core';
import type { BoardShape, PlacedPad, Track, Vec2, Via } from '@webos/eda-core';
import { routeCorner } from './router';
import { netclassResolver } from './teardrop';

/** 佈線用到的網路類別數值（mm）。 */
export interface RouteRules {
  netclass: string;
  /** 類別寫在專案檔裡（訊息面板的來源文字：有＝「(from netclass 'X')」，沒有＝「(from )」，rec-pcb52／54）。 */
  defined: boolean;
  clearance: number;
  trackWidth: number;
  viaDiameter: number;
  viaDrill: number;
  /** 微孔（Ctrl+V）用類別的微孔尺寸，不看 Via 下拉（rec-pcb63 microsz）。 */
  microviaDiameter: number;
  microviaDrill: number;
  /** 差分對（16-J）：類別的 DP Width、DP Gap、DP Via Gap。 */
  diffPairWidth: number;
  diffPairGap: number;
  diffPairViaGap: number;
}

/** KiCad 新專案 Default 類別的預設值（`.kicad_pro` 是 `{}` 時，rec-pcb52 的訊息面板 0.2000 mm、過孔 0.6／0.3）。 */
const RULE_DEFAULTS = { clearance: 0.2, track_width: 0.2, via_diameter: 0.6, via_drill: 0.3, microvia_diameter: 0.3, microvia_drill: 0.1, diff_pair_width: 0.2, diff_pair_gap: 0.25, diff_pair_via_gap: 0.25 } as const;

/**
 * 網路的類別與數值：沒有網路（空白處開始的走線）是 Default（rec-pcb53 f1-end：Resolved Netclass: Default）；
 * 類別沒填的欄位用 Default 的（推定），Default 也沒有時用 KiCad 的預設值。
 */
export function netclassRules(project: unknown, net: string): RouteRules {
  const ns = ((project as { net_settings?: Record<string, unknown> } | undefined)?.net_settings ?? {}) as Record<string, unknown>;
  const classes = (Array.isArray(ns.classes) ? ns.classes : []) as Record<string, unknown>[];
  const name = net ? netclassResolver(project)(net) : 'Default';
  const def = classes.find((c) => c.name === 'Default') ?? {};
  const cls = classes.find((c) => c.name === name) ?? def;
  const num = (k: keyof typeof RULE_DEFAULTS): number => (typeof cls[k] === 'number' ? (cls[k] as number) : typeof def[k] === 'number' ? (def[k] as number) : RULE_DEFAULTS[k]);
  return { netclass: name, defined: classes.some((c) => c.name === name), clearance: num('clearance'), trackWidth: num('track_width'), viaDiameter: num('via_diameter'), viaDrill: num('via_drill'), microviaDiameter: num('microvia_diameter'), microviaDrill: num('microvia_drill'), diffPairWidth: num('diff_pair_width'), diffPairGap: num('diff_pair_gap'), diffPairViaGap: num('diff_pair_via_gap') };
}

/** 游標下面、可以接上走線的物件。 */
export type RouteItem =
  | { kind: 'pad'; at: Vec2; net: string; layers: readonly string[]; pad: PlacedPad }
  | { kind: 'via'; at: Vec2; net: string; layers: readonly string[]; via: Via }
  | { kind: 'track'; at: Vec2; net: string; layers: readonly string[]; track: Track; endpoint: boolean };

const EPS = 1e-6;
const same = (a: Vec2, b: Vec2, tol = EPS): boolean => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;

/** 兩層之間（含）的銅層；層不在板上時是全部。 */
export function layerSpan(copper: readonly string[], a: string, b: string): string[] {
  const i = copper.indexOf(a);
  const j = copper.indexOf(b);
  if (i < 0 || j < 0) return [...copper];
  return copper.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** 過孔跨過的銅層（通孔＝全部；盲埋孔＝兩層之間）。 */
export function viaSpan(v: Via, copper: readonly string[]): string[] {
  return layerSpan(copper, v.layers[0], v.layers[1]);
}

/** 點在線段上的投影（落在兩端之間）。 */
function project(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < EPS * EPS) return { ...a };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/**
 * 點下面的物件（layer 省略＝任何銅層）。順序：焊盤、過孔、走線（KiCad 從焊盤上按 X 時從焊盤中心出發，rec-pcb52 x1）。
 * 走線：靠近端點（半個線寬內）時取端點，否則取中心線上的投影點。
 */
export function routeItemsAt(board: BoardShape, p: Vec2, layer?: string): RouteItem[] {
  const out: RouteItem[] = [];
  const on = (ls: readonly string[]): boolean => layer === undefined || ls.includes(layer);
  for (const f of board.footprints)
    for (const pp of f.pads) {
      if (!pp.copperLayers.length || !on(pp.copperLayers)) continue;
      if (padContainsPoint(pp.geometry, p)) out.push({ kind: 'pad', at: { ...pp.geometry.at }, net: pp.net ?? '', layers: pp.copperLayers, pad: pp });
    }
  for (const v of board.vias) {
    const span = viaSpan(v, board.copperLayers);
    if (on(span) && Math.hypot(p.x - v.at.x, p.y - v.at.y) <= v.size / 2) out.push({ kind: 'via', at: { ...v.at }, net: v.net ?? '', layers: span, via: v });
  }
  for (const t of board.tracks) {
    if (t.kind !== 'segment' || !on([t.layer])) continue;
    if (pointSegmentDistance(p, t.start, t.end) > t.width / 2) continue;
    const end = [t.start, t.end].find((e) => Math.hypot(p.x - e.x, p.y - e.y) <= t.width / 2);
    out.push({ kind: 'track', at: end ? { ...end } : project(p, t.start, t.end), net: t.net ?? '', layers: [t.layer], track: t, endpoint: !!end });
  }
  return out;
}

/** 佈線的起點：作用層上的物件優先，其次別層的物件（佈線換到那一層）；都沒有＝空白處（沒有網路）。 */
export function routeStart(board: BoardShape, p: Vec2, active: string): { at: Vec2; net: string; layer: string; item?: RouteItem } {
  const here = routeItemsAt(board, p, active)[0];
  if (here) return { at: here.at, net: here.net, layer: active, item: here };
  const other = routeItemsAt(board, p)[0];
  if (other) return { at: other.at, net: other.net, layer: other.layers[0]!, item: other };
  return { at: { ...p }, net: '', layer: active };
}

/**
 * 線頭的吸附：游標在同網路的焊盤或過孔上時線頭跳到中心、在同網路走線的端點附近時跳到端點（KiCad 的 Magnetic points
 * 預設 Snap to pads／tracks: When creating tracks；rec-pcb52 x1 的線頭停在 J1.1 中心）。沒有網路時不吸附。
 */
export function routeSnap(board: BoardShape, p: Vec2, layer: string, net: string, skip?: ReadonlySet<object>): { at: Vec2; item?: RouteItem } {
  if (!net) return { at: p };
  for (const it of routeItemsAt(board, p, layer)) {
    if (it.net !== net || (skip && skip.has(itemKey(it)))) continue;
    if (it.kind === 'track' && !it.endpoint) continue;
    return { at: it.at, item: it };
  }
  return { at: p };
}

/** 物件的識別（用節點本身）：佈線自己剛放的走線、起點物件不算終點。 */
export function itemKey(it: RouteItem): object {
  return it.kind === 'pad' ? it.pad.pad.node : it.kind === 'via' ? it.via.node : it.track.node;
}

/**
 * 線頭落在同網路的物件上（佈線完成，rec-pcb52 x1：點 J1.1 之後回到等待起點的狀態；x6：過孔落在背面的 B1.1 上也算）。
 * layers：線頭所在的層（帶著過孔時是過孔跨過的所有層）。
 */
export function routeTarget(board: BoardShape, p: Vec2, layers: readonly string[], net: string, skip: ReadonlySet<object>): RouteItem | undefined {
  if (!net) return undefined;
  for (const l of layers)
    for (const it of routeItemsAt(board, p, l)) if (it.net === net && !skip.has(itemKey(it))) return it;
  return undefined;
}

/** 45° 兩段路徑（diagonalFirst：先斜後直），去掉零長度的段。 */
export function headPath(a: Vec2, b: Vec2, diagonalFirst: boolean): Vec2[] {
  const pts = routeCorner(a, b, '45', !diagonalFirst).points;
  const out: Vec2[] = [pts[0]!];
  for (const q of pts.slice(1)) if (!same(q, out[out.length - 1]!)) out.push(q);
  return out;
}

/** 段的方向是斜的（45° 的倍數裡的斜向）。 */
export function isDiagonal(a: Vec2, b: Vec2): boolean {
  return Math.abs(b.x - a.x) > EPS && Math.abs(b.y - a.y) > EPS;
}

/**
 * 滑鼠軌跡決定姿態（Interactive Router Settings 的 Use mouse path to set track posture，預設勾選）。
 * rec-pcb52／53 的 14 個實驗歸納（推定，KiCad 沒有說明規則）：
 * - 每一段從起點開始記軌跡；游標第一次離起點 radius 以上時看那一點的方向：
 *   離水平／垂直 10° 以內＝先直，離 45° 斜向 10° 以內＝先斜，其他方向（直直往終點移動）維持預設。
 *   （f2 先斜 3 mm、f3 先水平、f4 先往下、f5 第一點 36.9°＝先斜；f1 26.6°、x3 第二段 −11.3°、c1 −14° 維持預設）
 * - 預設：從起點開始是先直；點擊固定之後沿用上一段固定的段的類型（x3、c1 上一段斜＝先斜，c3 上一段直＝先直）。
 * - 從焊盤出發的第一段不看軌跡（x3、p1 從 U1 的焊盤先斜著移動仍是先直）：是 Optimize pad connections 的效果（rec-pcb60
 *   x3off 關掉後照軌跡先斜），由呼叫端決定（RouteTool.ignoreTrail）。
 * - 回到起點附近（radius 的一半以內）重新判斷；按 / 切換後這一段不再看軌跡。
 */
export class PostureTracer {
  private origin: Vec2 = { x: 0, y: 0 };
  private dflt = false;
  private ignore = false;
  private decided: boolean | null = null;
  /** 軌跡第一次離開時的方向：水平、垂直、斜（90° 模式用，16-C）。 */
  private axis: 'h' | 'v' | 'd' | null = null;
  private manual: boolean | null = null;
  private manualH: boolean | null = null;
  static readonly TOLERANCE_DEG = 10;

  reset(origin: Vec2, diagonalDefault: boolean, ignoreTrail: boolean): void {
    this.origin = { ...origin };
    this.dflt = diagonalDefault;
    this.ignore = ignoreTrail;
    this.decided = null;
    this.axis = null;
    this.manual = null;
    this.manualH = null;
  }

  add(p: Vec2, radius: number): void {
    if (this.manual !== null || this.manualH !== null || this.ignore) return;
    const dx = Math.abs(p.x - this.origin.x);
    const dy = Math.abs(p.y - this.origin.y);
    const d = Math.hypot(dx, dy);
    if (d < radius / 2) {
      this.decided = null;
      this.axis = null;
      return;
    }
    if (this.decided !== null || d < radius) return;
    const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    const tol = PostureTracer.TOLERANCE_DEG;
    if (ang <= tol || ang >= 90 - tol) {
      this.decided = false;
      this.axis = ang <= tol ? 'h' : 'v';
    } else if (Math.abs(ang - 45) <= tol) {
      this.decided = true;
      this.axis = 'd';
    } else this.decided = this.dflt;
  }

  diagonalFirst(): boolean {
    return this.manual ?? this.decided ?? this.dflt;
  }

  /**
   * 90° 模式先走水平嗎（rec-pcb61）：軌跡先往水平／垂直走就先走那個方向（m90t），否則先走比較長的軸（a90、a90b），
   * / 換成另一個（m90p）。
   */
  horizontalFirst(to: Vec2): boolean {
    if (this.manualH !== null) return this.manualH;
    if (this.axis === 'h' || this.axis === 'v') return this.axis === 'h';
    return Math.abs(to.x - this.origin.x) >= Math.abs(to.y - this.origin.y);
  }

  /** / （Switch Track Posture）；90° 模式換先走的軸。 */
  toggle(ninety = false, to?: Vec2): void {
    if (ninety && to) this.manualH = !this.horizontalFirst(to);
    else this.manual = !this.diagonalFirst();
  }
}

/**
 * Remove redundant tracks（預設勾選）：新的段接在同一條線上、方向相同時併成一段（rec-pcb53 c3：(96,103)→(100,103) 點擊固定後
 * 再往右的段併成 (96,103)→(104,103)）。接點上還有別的物件時不併。回傳要延長的舊段，沒有就 undefined。
 */
export function mergeTarget(board: BoardShape, a: Vec2, b: Vec2, layer: string, width: number, net: string): Track | undefined {
  const touching = board.tracks.filter((t) => t.kind === 'segment' && t.layer === layer && (same(t.start, a) || same(t.end, a)));
  if (touching.length !== 1) return undefined;
  const t = touching[0]!;
  if (Math.abs(t.width - width) > EPS || (t.net ?? '') !== net) return undefined;
  if (board.vias.some((v) => same(v.at, a))) return undefined;
  for (const f of board.footprints) for (const pp of f.pads) if (pp.copperLayers.includes(layer) && padContainsPoint(pp.geometry, a)) return undefined;
  const far = same(t.start, a) ? t.end : t.start;
  const ux = a.x - far.x;
  const uy = a.y - far.y;
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  if (Math.abs(ux * vy - uy * vx) > 1e-9 * Math.max(1, Math.hypot(ux, uy) * Math.hypot(vx, vy))) return undefined;
  return ux * vx + uy * vy > 0 ? t : undefined;
}

/** 在走線中間接上（過孔、佈線的起點或終點）時要切斷的走線：點落在中心線上、不在兩端。 */
export function tracksToSplit(board: BoardShape, p: Vec2, layers: readonly string[]): Track[] {
  return board.tracks.filter(
    (t) => t.kind === 'segment' && layers.includes(t.layer) && !same(t.start, p, 1e-4) && !same(t.end, p, 1e-4) && pointSegmentDistance(p, t.start, t.end) < 1e-4,
  );
}

/**
 * 佈線中的飛線：從線頭到同網路、還沒接上起點那一塊銅的最近錨點（焊盤中心、走線端點、過孔中心）。
 * KiCad 畫一條從線頭出發的亮青色線（rec-pcb52 x1-mid、x3-fixed、x6-via）。
 */
export class RouteRatsnest {
  private anchors: Vec2[] = [];

  /** home：佈線已經接上的物件的節點（起點物件、這次放下的走線與過孔），用來找起點那一塊銅。 */
  constructor(board: BoardShape, net: string, home: readonly object[]) {
    if (!net || !home.length) return;
    const conn = buildPcbConnectivity(board, { nets: new Set([net]) });
    const islands = conn.byNet.get(net) ?? [];
    const pads = board.footprints.flatMap((f) => f.pads);
    const keys = new Set(home);
    const nodeOf = (kind: string, i: number): object | undefined => (kind === 'pad' ? pads[i]?.pad.node : kind === 'track' ? board.tracks[i]?.node : kind === 'via' ? board.vias[i]?.node : undefined);
    const homeIsland = islands.find((isl) => isl.items.some((it) => keys.has(nodeOf(it.kind, it.index) ?? keys)));
    if (!homeIsland) return;
    for (const isl of islands) {
      if (isl === homeIsland) continue;
      for (const it of isl.items) {
        if (it.kind === 'pad') {
          const pp = pads[it.index];
          if (pp) this.anchors.push(pp.geometry.at);
        } else if (it.kind === 'track') {
          const t = board.tracks[it.index];
          if (t) this.anchors.push(t.start, t.end);
        } else if (it.kind === 'via') {
          const v = board.vias[it.index];
          if (v) this.anchors.push(v.at);
        }
      }
    }
  }

  /** 離 p 最近的目標點（沒有＝這個網路都接好了）。 */
  nearest(p: Vec2): Vec2 | undefined {
    let best: Vec2 | undefined;
    let bd = Infinity;
    for (const a of this.anchors) {
      const d = (a.x - p.x) ** 2 + (a.y - p.y) ** 2;
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }
}

/**
 * 移動時的即時飛線（rec-pcb52 rats-moving：按 M 拖著 J1 走時，U1 各焊盤的飛線跟著接到 J1 焊盤的新位置，舊位置的飛線不畫）。
 * 不動的部分與移動的部分各算一次連通性（移動中的封裝和原本接著它的走線之間視為斷開），每一幀把移動的那幾塊銅加上位移，
 * 受影響的網路重新做一次最小生成樹（與 buildPcbConnectivity 的飛線同一種：島為節點、兩島最近的錨點相連）。
 */
export class MoveRatsnest {
  readonly nets = new Set<string>();
  private readonly fixed = new Map<string, Vec2[][]>();
  private readonly moving = new Map<string, Vec2[][]>();

  constructor(board: BoardShape, moved: ReadonlySet<object>) {
    const isMoved = (n: object | undefined): boolean => !!n && moved.has(n);
    // movedPart：只留移動的物件（沒有覆銅與圖形）；否則只留不動的
    const pick = (movedPart: boolean): BoardShape => ({
      ...board,
      footprints: board.footprints.filter((f) => isMoved(f.shape.node) === movedPart),
      tracks: board.tracks.filter((t) => isMoved(t.node) === movedPart),
      vias: board.vias.filter((v) => isMoved(v.node) === movedPart),
      zones: movedPart ? [] : board.zones,
      graphics: movedPart ? [] : board.graphics,
    });
    const movedBoard = pick(true);
    if (!movedBoard.footprints.length && !movedBoard.tracks.length && !movedBoard.vias.length) return;
    const anchorsOf = (b: BoardShape, into: Map<string, Vec2[][]>, only?: ReadonlySet<string>): void => {
      const conn = buildPcbConnectivity(b);
      const pads = b.footprints.flatMap((f) => f.pads);
      for (const [net, isls] of conn.byNet) {
        if (!net || (only && !only.has(net))) continue;
        for (const isl of isls) {
          const pts: Vec2[] = [];
          for (const it of isl.items) {
            if (it.kind === 'pad') pts.push(pads[it.index]!.geometry.at);
            else if (it.kind === 'track') pts.push(b.tracks[it.index]!.start, b.tracks[it.index]!.end);
            else if (it.kind === 'via') pts.push(b.vias[it.index]!.at);
          }
          if (!pts.length) continue;
          // 錨點很多的島取樣（同 buildPcbConnectivity 的做法，只影響端點的精確度）
          const cap = 24;
          const step = pts.length / cap;
          const reps = pts.length <= cap ? pts : Array.from({ length: cap }, (_, k) => pts[Math.floor(k * step)]!);
          let a = into.get(net);
          if (!a) into.set(net, (a = []));
          a.push(reps);
        }
      }
    };
    anchorsOf(movedBoard, this.moving);
    for (const n of this.moving.keys()) this.nets.add(n);
    if (this.nets.size) anchorsOf(pick(false), this.fixed, this.nets);
  }

  /** 位移 d 時的飛線（每條是一對端點）。 */
  edges(d: Vec2): { net: string; a: Vec2; b: Vec2 }[] {
    const out: { net: string; a: Vec2; b: Vec2 }[] = [];
    for (const net of this.nets) {
      const nodes = [...(this.fixed.get(net) ?? []), ...(this.moving.get(net) ?? []).map((ps) => ps.map((p) => ({ x: p.x + d.x, y: p.y + d.y })))];
      const n = nodes.length;
      if (n < 2 || n > 4000) continue;
      const key = new Float64Array(n).fill(Infinity);
      const from: (Vec2 | undefined)[] = new Array(n);
      const to: (Vec2 | undefined)[] = new Array(n);
      const inTree = new Uint8Array(n);
      const reach = (i: number): void => {
        for (let j = 0; j < n; j++) {
          if (inTree[j]) continue;
          for (const A of nodes[i]!)
            for (const B of nodes[j]!) {
              const dd = (A.x - B.x) ** 2 + (A.y - B.y) ** 2;
              if (dd < key[j]!) {
                key[j] = dd;
                from[j] = A;
                to[j] = B;
              }
            }
        }
      };
      inTree[0] = 1;
      reach(0);
      for (let added = 1; added < n; added++) {
        let j = -1;
        for (let k = 0; k < n; k++) if (!inTree[k] && (j < 0 || key[k]! < key[j]!)) j = k;
        if (j < 0 || !from[j] || !to[j]) break;
        inTree[j] = 1;
        if (key[j]! > 1e-12) out.push({ net, a: from[j]!, b: to[j]! });
        reach(j);
      }
    }
    return out;
  }
}
