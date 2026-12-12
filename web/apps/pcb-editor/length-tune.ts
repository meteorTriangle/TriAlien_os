// 調整單一走線的長度（16-K，Route › Tune Length of a Single Track，熱鍵 7）——依 KiCad 10.0.8 的實測歸納
// （rec-pcb73／74／75，只看輸出，見 kicad10/dialogs/pcb-editor/routing.md 的 16-K 一節）。
//
// 操作：游標移到走線上（整條網路高亮、旁邊的小框顯示 current length｜min｜max），點一下是起點（游標原始位置投影到走線上，
// 不吸附格點），之後游標投影到同一串走線上的點是終點，兩點之間的走線（base line，含中間的轉角）換成蛇形；再點一下放下。
// 沒有設目標長度（Ctrl+L 的 Target Length 是空的）時不放蛇形、也不存任何東西（t0）。
//
// 蛇形（spacing s、轉角半徑 r = s/2 × Radius%、振幅 A；u 沿行進方向、v 往起始側為正）：
//  - 腳 k 在 u = r + k·s（k = 0…N），轉彎 k 在腳 k 與 k+1 之間：圓角（或 45° 斜角）→ 頂上 s−2r 的平段 → 圓角。
//  - 雙邊：轉彎 k 在 (−1)^k 側、頂點離基線 A；起點 (0,0) 先用四分之一圓轉到 (r, r)，腳 0 從 r 到 A−r；中間的腳從一側的
//    A−r 到另一側的 A−r，圓角時在 0 切開，第 1 隻腳再在起始側的 r 切開、第 N−1 隻腳在最後一個轉彎那側的 r 切開（t30）；
//    最後一隻腳從 A−r 回到 r，圓角轉到基線上 (N·s+2r, 0)，再一段 s−2r 的平段到 ((N+1)·s, 0)，剩下的直線到終點是另一段。
//  - 單邊：偶數的轉彎在起始側、頂點 A；奇數的轉彎回到基線（圓角到 0、平段、圓角回 r），腳都在 r 與 A−r 之間（tsingle）。
//  - Chamfer：同樣的位置，轉角是長 r√2 的斜線；中間的腳不切開，最後的平段和剩下的直線合成一段（tchamf）。
// 數量與振幅：一段直線放得下 floor(L/s) − 1 個；雙邊從最大振幅開始依序扣掉第一個（gS）與之後每個（gN）增加的長度，
// 剩下的需求第一次小於 0 時就是 N 個；單邊用最少的奇數個。放不下時放滿、振幅最大（t100，too_short）。最後所有轉彎用同一個
// 振幅，讓總長剛好是目標：A = Amax − (G(N, Amax) − 需要)/(dG/dA)，雙邊 dG/dA = 2N、單邊 N+1（不小於 Minimum amplitude）。
// KiCad 量弧長時每個弧多算約 1e-5 mm，所以它的振幅比這裡小 2～4e-5、每個蛇形之間還差 10～25 nm（D16-11）。
// 狀態：長度在 target_length_min～max 之間是 tuned，否則 too_short／too_long（Update All 用存檔裡的 min/max，upd）。
import { arcGeometry, atomText, list, newUuid, sym, type BoardShape, type EdaEditor, type SList, type Track, type Vec2 } from '@webos/eda-core';
import { assembleLine, type DragLine } from './track-drag';
import { CopperGraph } from './track-connect';

export interface TuneSettings {
  /** Target Length（mm）；null＝沒有設（對話框是空的，KiCad 不放蛇形）。 */
  target: number | null;
  minAmp: number;
  maxAmp: number;
  spacing: number;
  /** Corner style：true＝Fillet、false＝Chamfer。 */
  rounded: boolean;
  /** Radius (r)：轉角半徑是 spacing/2 的這個百分比。 */
  radius: number;
  singleSided: boolean;
  overrideRules: boolean;
}

/** KiCad 的預設（Board Setup › Tuning Patterns 的 Single Track 預設、pcb73 tset 的對話框）。 */
export const DEFAULT_TUNE_SETTINGS: TuneSettings = { target: null, minAmp: 0.2, maxAmp: 1, spacing: 0.6, rounded: true, radius: 80, singleSided: false, overrideRules: false };

/** 1／2 增減 spacing、3／4 增減最大振幅的步距（rec-pcb74 tkeys：3、4、4、1、2、2 之後 spacing 0.55、振幅 0.95）。 */
export const TUNE_STEP = 0.05;
/** 目標長度的容許差（target_length_min／max＝目標 ∓ 0.1）。 */
export const TUNE_TOLERANCE = 0.1;
/** 單一走線的圖樣也寫 last_diff_pair_gap 0.18（和網路類別的 diff_pair_gap 無關，t30）。 */
const LAST_DP_GAP = 0.18;

const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
const nm = (p: Vec2): Vec2 => ({ x: r6(p.x), y: r6(p.y) });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;

/** 專案檔的預設（board.design_settings.tuning_pattern_settings.single_track_defaults）；沒有時是 KiCad 的預設。 */
export function tuneDefaults(project: unknown): TuneSettings {
  const ds = (project as { board?: { design_settings?: { tuning_pattern_settings?: { single_track_defaults?: Record<string, unknown> } } } } | undefined)?.board?.design_settings;
  const o = ds?.tuning_pattern_settings?.single_track_defaults ?? {};
  const num = (k: string, d: number): number => (typeof o[k] === 'number' ? (o[k] as number) : d);
  return {
    ...DEFAULT_TUNE_SETTINGS,
    minAmp: num('min_amplitude', 0.2),
    maxAmp: num('max_amplitude', 1),
    spacing: num('spacing', 0.6),
    rounded: num('corner_style', 1) !== 0,
    radius: num('corner_radius_percentage', 80),
    singleSided: o.single_sided === true,
  };
}

/** 1～4 鍵（pcbnew.lengthTuner.*）：spacing 不小於 0.05、最大振幅不小於最小振幅（推定）。 */
export function stepTune(st: TuneSettings, what: 'spacing' | 'amp', dir: 1 | -1): TuneSettings {
  if (what === 'spacing') return { ...st, spacing: r6(Math.max(TUNE_STEP, st.spacing + dir * TUNE_STEP)) };
  return { ...st, maxAmp: r6(Math.max(st.minAmp, st.maxAmp + dir * TUNE_STEP)) };
}

// ── 長度 ──────────────────────────────────────────────

export function trackLength(t: Pick<Track, 'kind' | 'start' | 'end' | 'mid'>): number {
  if (t.kind !== 'arc' || !t.mid) return dist(t.start, t.end);
  const g = arcGeometry({ start: t.start, mid: t.mid, end: t.end });
  return g.degenerate ? dist(t.start, t.end) : (Math.abs(g.sweep) * Math.PI * g.radius) / 180;
}

/** 網路的走線總長（KiCad 的 Routed Length：焊盤中心到焊盤中心的走線長度，routedemo 的 L1 是 20）。 */
export function netLength(board: BoardShape, net: string): number {
  let l = 0;
  for (const t of board.tracks) if ((t.net ?? '') === net) l += trackLength(t);
  return l;
}

export const polylineLength = (pts: readonly Vec2[]): number => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : s), 0);

// ── 蛇形的幾何 ──────────────────────────────────────────

export type TunePiece = { kind: 'segment'; a: Vec2; b: Vec2; keep?: Track } | { kind: 'arc'; a: Vec2; mid: Vec2; b: Vec2 };

interface Shape {
  s: number;
  r: number;
  rounded: boolean;
  single: boolean;
}

const shapeOf = (st: TuneSettings): Shape => ({ s: st.spacing, r: ((st.radius / 100) * st.spacing) / 2, rounded: st.rounded, single: st.singleSided });
/** 一個轉角的長度：四分之一圓或 45° 斜邊。 */
const corner = (sh: Shape): number => (sh.rounded ? (Math.PI * sh.r) / 2 : sh.r * Math.SQRT2);

/** n 個轉彎、振幅 A 比原本的直線多出的長度。 */
export function meanderGain(n: number, A: number, sh: Shape): number {
  if (n <= 0) return 0;
  const k = corner(sh);
  const turn = 2 * k + sh.s - 2 * sh.r;
  const legs = sh.single ? (n + 1) * (A - 2 * sh.r) : 2 * (A - 2 * sh.r) + (n - 1) * 2 * (A - sh.r);
  return 2 * k + legs + n * turn + (sh.s - 2 * sh.r) - (n + 1) * sh.s;
}

const gainSlope = (n: number, sh: Shape): number => (n <= 0 ? 0 : sh.single ? n + 1 : 2 * n);

/** 放得下的轉彎數（雙邊依序扣掉 gS、gN；單邊最少的奇數個）；放不下回傳 null。 */
function meanderCount(cap: number, needed: number, A: number, sh: Shape): number | null {
  if (sh.single) {
    for (let n = 1; n <= cap; n += 2) if (meanderGain(n, A, sh) >= needed) return n;
    return null;
  }
  const k = corner(sh);
  const turn = 2 * k + sh.s - 2 * sh.r;
  const gS = k + (A - 2 * sh.r) + turn + (A - sh.r) - (sh.s + sh.r);
  const gN = 2 * (A - sh.r) + turn - sh.s;
  let rem = needed;
  for (let i = 0; i < cap; i++) {
    rem -= i === 0 ? gS : gN;
    if (rem < 0) return i + 1;
  }
  return null;
}

type LV = [number, number];
type LocalPiece = { kind: 'segment'; a: LV; b: LV } | { kind: 'arc'; a: LV; b: LV; c: LV };

/** 一段直線上的 n 個轉彎（局部座標，見檔頭）。sigma：起始側 +1／−1。 */
function localMeanders(n: number, A: number, sh: Shape, sigma: number): LocalPiece[] {
  const { s, r, rounded, single } = sh;
  const out: LocalPiece[] = [];
  const turnCorner = (a: LV, b: LV, c: LV): void => void out.push(rounded ? { kind: 'arc', a, b, c } : { kind: 'segment', a, b });
  const line = (a: LV, b: LV): void => {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9) out.push({ kind: 'segment', a, b });
  };
  const x = (k: number): number => r + k * s;
  const side = (k: number): number => (single || k % 2 === 0 ? sigma : -sigma);
  turnCorner([0, 0], [r, sigma * r], [0, sigma * r]);
  for (let k = 0; k <= n; k++) {
    let from: number;
    let to: number;
    if (single) {
      from = k % 2 === 0 ? sigma * r : sigma * (A - r);
      to = k % 2 === 0 ? sigma * (A - r) : sigma * r;
    } else {
      from = k === 0 ? sigma * r : side(k - 1) * (A - r);
      to = k === n ? side(k - 1) * r : side(k) * (A - r);
    }
    const cuts: number[] = [];
    if (!single && rounded && k >= 1 && k <= n - 1) {
      cuts.push(0);
      if (k === 1) cuts.push(side(0) * r);
      if (k === n - 1) cuts.push(side(n - 1) * r);
    }
    const dir = Math.sign(to - from);
    const pts = [from, ...[...new Set(cuts)].filter((v) => (v - from) * dir > 1e-12 && (to - v) * dir > 1e-12).sort((p, q) => (p - q) * dir), to];
    for (let i = 0; i + 1 < pts.length; i++) line([x(k), pts[i]!], [x(k), pts[i + 1]!]);
    if (k === n) break;
    if (!single || k % 2 === 0) {
      const t = side(k);
      turnCorner([x(k), t * (A - r)], [x(k) + r, t * A], [x(k) + r, t * (A - r)]);
      line([x(k) + r, t * A], [x(k + 1) - r, t * A]);
      turnCorner([x(k + 1) - r, t * A], [x(k + 1), t * (A - r)], [x(k + 1) - r, t * (A - r)]);
    } else {
      turnCorner([x(k), sigma * r], [x(k) + r, 0], [x(k) + r, sigma * r]);
      line([x(k) + r, 0], [x(k + 1) - r, 0]);
      turnCorner([x(k + 1) - r, 0], [x(k + 1), sigma * r], [x(k + 1) - r, sigma * r]);
    }
  }
  const te = single ? sigma : side(n - 1);
  turnCorner([x(n), te * r], [x(n) + r, 0], [x(n) + r, te * r]);
  line([x(n) + r, 0], [(n + 1) * s, 0]);
  return out;
}

export interface PatternLayout {
  /** 每段 base line 的轉彎數。 */
  counts: number[];
  amp: number;
  /** 放滿了還不夠（振幅最大）。 */
  short: boolean;
  /** 比直線多出的長度。 */
  gain: number;
}

/** 各段放幾個、振幅多少：依序填滿每段（多段的分配沒有量過，tcorner 第一段就放得下，推定）。 */
export function patternLayout(segLens: readonly number[], needed: number, st: TuneSettings): PatternLayout {
  const sh = shapeOf(st);
  const caps = segLens.map((L) => Math.max(0, Math.floor(L / sh.s + 1e-9) - 1)).map((c) => (sh.single && c % 2 === 0 ? c - 1 : c));
  const total = caps.reduce((a, b) => a + Math.max(0, b), 0);
  const counts = segLens.map(() => 0);
  const maxA = st.maxAmp;
  if (!(needed > 0) || total <= 0) return { counts, amp: maxA, short: needed > 0, gain: 0 };
  let n = meanderCount(total, needed, maxA, sh);
  const short = n === null;
  if (n === null) n = total;
  for (let i = 0, left = n; i < caps.length && left > 0; i++) {
    let c = Math.min(Math.max(0, caps[i]!), left);
    if (sh.single && c % 2 === 0) c--;
    if (c <= 0) continue;
    counts[i] = c;
    left -= c;
  }
  const g = (A: number): number => counts.reduce((a, c) => a + meanderGain(c, A, sh), 0);
  const slope = counts.reduce((a, c) => a + gainSlope(c, sh), 0);
  let amp = short ? maxA : maxA - (g(maxA) - needed) / slope;
  amp = Math.min(maxA, Math.max(st.minAmp, 2 * sh.r, amp));
  return { counts, amp, short, gain: g(amp) };
}

/**
 * base line 上的走線（依行進方向）：每段先放蛇形，接著剩下的直線到這段的終點。keep 是整段都沒動、原本就在那裡的走線
 * （tcorner 中間的 (104,100)→(107,103) 留著）。
 */
export function patternPieces(base: readonly Vec2[], side: 'left' | 'right', lay: PatternLayout, st: TuneSettings, keep: (a: Vec2, b: Vec2) => Track | undefined = () => undefined): TunePiece[] {
  const sh = shapeOf(st);
  const sigma = side === 'right' ? 1 : -1;
  const out: TunePiece[] = [];
  for (let i = 0; i + 1 < base.length; i++) {
    const p0 = base[i]!;
    const p1 = base[i + 1]!;
    const L = dist(p0, p1);
    if (L < 1e-9) continue;
    const n = lay.counts[i] ?? 0;
    if (n <= 0) {
      const k = keep(p0, p1);
      out.push(k ? { kind: 'segment', a: p0, b: p1, keep: k } : { kind: 'segment', a: p0, b: p1 });
      continue;
    }
    const d = { x: (p1.x - p0.x) / L, y: (p1.y - p0.y) / L };
    // 右手邊的法線（螢幕座標 y 朝下：往 +x 走時右邊是 +y）
    const nr = { x: -d.y, y: d.x };
    const w = (v: LV): Vec2 => (Math.abs(v[0]) < 1e-12 && Math.abs(v[1]) < 1e-12 ? p0 : Math.abs(v[0] - L) < 1e-9 && Math.abs(v[1]) < 1e-12 ? p1 : nm({ x: p0.x + d.x * v[0] + nr.x * v[1], y: p0.y + d.y * v[0] + nr.y * v[1] }));
    const local = localMeanders(n, lay.amp, sh, sigma);
    const rest = (n + 1) * sh.s;
    if (L - rest > 1e-9) {
      const last = local[local.length - 1];
      // Chamfer：最後的平段和剩下的直線合成一段（tchamf）
      if (!st.rounded && last?.kind === 'segment' && Math.abs(last.a[1]) < 1e-12 && Math.abs(last.b[1]) < 1e-12) last.b = [L, 0];
      else local.push({ kind: 'segment', a: [rest, 0], b: [L, 0] });
    }
    for (const lp of local) {
      if (lp.kind === 'segment') out.push({ kind: 'segment', a: w(lp.a), b: w(lp.b) });
      else {
        const ca = [lp.a[0] - lp.c[0], lp.a[1] - lp.c[1]];
        const cb = [lp.b[0] - lp.c[0], lp.b[1] - lp.c[1]];
        const m = [ca[0]! + cb[0]!, ca[1]! + cb[1]!];
        const k = sh.r / Math.hypot(m[0]!, m[1]!);
        out.push({ kind: 'arc', a: w(lp.a), mid: w([lp.c[0] + m[0]! * k, lp.c[1] + m[1]! * k]), b: w(lp.b) });
      }
    }
  }
  return out;
}

export const piecesLength = (ps: readonly TunePiece[]): number => ps.reduce((s, p) => s + trackLength(p.kind === 'arc' ? { kind: 'arc', start: p.a, mid: p.mid, end: p.b } : { kind: 'segment', start: p.a, end: p.b }), 0);

export type TuneStatus = 'tuned' | 'too_short' | 'too_long';

export function tuneStatus(length: number, min: number, max: number): TuneStatus {
  return length < min ? 'too_short' : length > max ? 'too_long' : 'tuned';
}

// ── 游標下的走線 ────────────────────────────────────────

export interface TuneLine {
  line: DragLine;
  /** pts 上各點的累積長度。 */
  acc: number[];
}

export interface LinePoint {
  at: Vec2;
  /** 沿線的位置（從 pts[0] 起的長度）。 */
  s: number;
  seg: number;
  d: number;
}

export function tuneLine(line: DragLine): TuneLine {
  const acc = [0];
  for (let i = 1; i < line.pts.length; i++) acc.push(acc[i - 1]! + dist(line.pts[i - 1]!, line.pts[i]!));
  return { line, acc };
}

/** 點投影到線上最近的點（取到 nm）。 */
export function projectOnLine(tl: TuneLine, p: Vec2): LinePoint {
  const pts = tl.line.pts;
  let best: LinePoint = { at: pts[0]!, s: 0, seg: 0, d: Infinity };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const ab = sub(b, a);
    const l2 = ab.x * ab.x + ab.y * ab.y;
    const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2));
    const q = { x: a.x + ab.x * t, y: a.y + ab.y * t };
    const d = dist(p, q);
    if (d < best.d - 1e-12) best = { at: nm(q), s: tl.acc[i]! + Math.sqrt(l2) * t, seg: i, d };
  }
  return best;
}

/** 游標下的走線（只看直線段；作用層優先），在 tol 內。 */
export function trackUnder(board: BoardShape, p: Vec2, tol: number, layer?: string): Track | undefined {
  let best: { t: Track; d: number; pri: number } | undefined;
  for (const t of board.tracks) {
    const ab = sub(t.end, t.start);
    const l2 = ab.x * ab.x + ab.y * ab.y;
    let d: number;
    if (t.kind === 'arc' && t.mid) d = Math.min(dist(p, t.mid), dist(p, t.start), dist(p, t.end));
    else {
      const k = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - t.start.x) * ab.x + (p.y - t.start.y) * ab.y) / l2));
      d = dist(p, { x: t.start.x + ab.x * k, y: t.start.y + ab.y * k });
    }
    if (d > Math.max(tol, t.width / 2) + 1e-9) continue;
    const pri = t.layer === layer ? 0 : 1;
    if (!best || pri < best.pri || (pri === best.pri && d < best.d)) best = { t, d, pri };
  }
  return best?.t;
}

/** base line：起點、兩點之間的轉角、終點（依行進方向；終點在起點前面時倒過來走，trev）。 */
export function baseLine(tl: TuneLine, a: LinePoint, b: LinePoint): Vec2[] {
  const out: Vec2[] = [a.at];
  const pts = tl.line.pts;
  if (b.s >= a.s) for (let i = a.seg + 1; i <= b.seg; i++) out.push(pts[i]!);
  else for (let i = a.seg; i > b.seg; i--) out.push(pts[i]!);
  out.push(b.at);
  return out.filter((p, i) => i === 0 || dist(p, out[i - 1]!) > 1e-9);
}

/** 游標在 base line 的哪一側（行進方向的右邊或左邊；最近的那段來判斷）。 */
export function sideOf(base: readonly Vec2[], p: Vec2): 'left' | 'right' {
  let best = { d: Infinity, c: 0 };
  for (let i = 0; i + 1 < base.length; i++) {
    const a = base[i]!;
    const ab = sub(base[i + 1]!, a);
    const l2 = ab.x * ab.x + ab.y * ab.y;
    if (l2 < 1e-18) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2));
    const q = { x: a.x + ab.x * t, y: a.y + ab.y * t };
    const d = dist(p, q);
    if (d < best.d - 1e-12) best = { d, c: cross(ab, sub(p, q)) };
  }
  return best.c >= 0 ? 'right' : 'left';
}

// ── tuning pattern（generated 節點） ───────────────────────

export interface PatternInfo {
  layer: string;
  base: Vec2[];
  origin: Vec2;
  end: Vec2;
  side: 'left' | 'right';
  net: string;
  width: number;
  status: TuneStatus;
  length: number;
  settings: TuneSettings;
  targetMin: number;
  targetMax: number;
  members: string[];
}

const yn = (b: boolean): ReturnType<typeof sym> => sym(b ? 'yes' : 'no');
const xy = (p: Vec2): SList => list('xy', r6(p.x), r6(p.y));

/** `(generated … (type tuning_pattern) …)`：欄位與順序照 KiCad 存的（t30）。 */
export function generatedNode(p: PatternInfo, uuid = newUuid()): SList {
  const st = p.settings;
  return list(
    'generated',
    list('uuid', uuid),
    list('type', sym('tuning_pattern')),
    list('name', 'Tuning Pattern'),
    list('layer', p.layer),
    list('base_line', list('pts', ...p.base.map(xy))),
    list('corner_radius_percent', r6(st.radius)),
    list('end', xy(p.end)),
    list('initial_side', p.side),
    list('is_time_domain', yn(false)),
    list('last_diff_pair_gap', LAST_DP_GAP),
    list('last_netname', p.net),
    list('last_status', p.status),
    list('last_track_width', r6(p.width)),
    list('last_tuning_length', r6(p.length)),
    list('max_amplitude', r6(st.maxAmp)),
    list('min_amplitude', r6(st.minAmp)),
    list('min_spacing', r6(st.spacing)),
    list('origin', xy(p.origin)),
    list('override_custom_rules', yn(st.overrideRules)),
    list('rounded', yn(st.rounded)),
    list('single_sided', yn(st.singleSided)),
    list('target_delay', 1000000),
    list('target_delay_max', 1000000),
    list('target_delay_min', 0),
    list('target_length', r6(st.target ?? 0)),
    list('target_length_max', r6(p.targetMax)),
    list('target_length_min', r6(p.targetMin)),
    list('target_skew', 0),
    list('target_skew_max', 0.1),
    list('target_skew_min', -0.1),
    list('tuning_mode', 'single'),
    list('members', ...[...p.members].sort()),
  );
}

export const isTuningPattern = (n: SList): boolean => n.head === 'generated' && n.text('type') === 'tuning_pattern';

const ptOf = (n: SList | undefined): Vec2 => {
  const x = n?.child('xy') ?? n;
  return { x: x?.argNum(0) ?? 0, y: x?.argNum(1) ?? 0 };
};

export function readPattern(n: SList): PatternInfo {
  const num = (k: string, d = 0): number => n.num(k, d);
  const flag = (k: string, d: boolean): boolean => (n.child(k) ? n.flag(k, d) : d);
  const target = num('target_length', 0);
  return {
    layer: n.text('layer') ?? 'F.Cu',
    base: (n.child('base_line')?.child('pts')?.lists() ?? []).filter((c) => c.head === 'xy').map((c) => ({ x: c.argNum(0), y: c.argNum(1) })),
    origin: ptOf(n.child('origin')),
    end: ptOf(n.child('end')),
    side: n.text('initial_side') === 'left' ? 'left' : 'right',
    net: n.text('last_netname') ?? '',
    width: num('last_track_width', 0.2),
    status: (n.text('last_status') as TuneStatus | undefined) ?? 'tuned',
    length: num('last_tuning_length'),
    settings: {
      target,
      minAmp: num('min_amplitude', 0.2),
      maxAmp: num('max_amplitude', 1),
      spacing: num('min_spacing', 0.6),
      rounded: flag('rounded', true),
      radius: num('corner_radius_percent', 80),
      singleSided: flag('single_sided', false),
      overrideRules: flag('override_custom_rules', false),
    },
    targetMin: num('target_length_min', target - TUNE_TOLERANCE),
    targetMax: num('target_length_max', target + TUNE_TOLERANCE),
    members: (n.child('members')?.atoms() ?? []).map((a) => atomText(a) ?? '').filter(Boolean),
  };
}

/** 成員 uuid → tuning pattern 節點。 */
export function patternIndex(root: SList): Map<string, SList> {
  const out = new Map<string, SList>();
  for (const g of root.lists()) if (isTuningPattern(g)) for (const u of readPattern(g).members) out.set(u, g);
  return out;
}

// ── 板上的修改 ──────────────────────────────────────────

/** 一次修改：拿掉、加上（依序）、generated 節點（replace 有給時換掉它）。 */
export interface TuneEdit {
  remove: SList[];
  add: SList[];
  generated?: { node: SList; replace?: SList };
}

function pieceNode(p: TunePiece, width: number, layer: string, net: string): SList {
  if (p.kind === 'arc')
    return list('arc', list('start', r6(p.a.x), r6(p.a.y)), list('mid', r6(p.mid.x), r6(p.mid.y)), list('end', r6(p.b.x), r6(p.b.y)), list('width', width), list('layer', layer), list('net', net), list('uuid', newUuid()));
  return list('segment', list('start', r6(p.a.x), r6(p.a.y)), list('end', r6(p.b.x), r6(p.b.y)), list('width', width), list('layer', layer), list('net', net), list('uuid', newUuid()));
}

const uuidOfNode = (n: SList): string => n.text('uuid') ?? '';

export interface TunePlan {
  tl: TuneLine;
  a: LinePoint;
  b: LinePoint;
  base: Vec2[];
  side: 'left' | 'right';
  layout: PatternLayout;
  pieces: TunePiece[];
  /** 放下之後的網路長度。 */
  length: number;
  status: TuneStatus | null;
}

/** 拉蛇形中（從起點 a 到游標投影 b）：還沒有目標長度時不放蛇形（pieces 是空的，t0）。 */
export function planTune(board: BoardShape, tl: TuneLine, a: LinePoint, cursor: Vec2, st: TuneSettings): TunePlan {
  const b = projectOnLine(tl, cursor);
  const base = baseLine(tl, a, b);
  const side = sideOf(base, cursor);
  const now = netLength(board, tl.line.net);
  const lens = base.slice(1).map((p, i) => dist(base[i]!, p));
  const target = st.target;
  const layout = target === null || base.length < 2 ? { counts: lens.map(() => 0), amp: st.maxAmp, short: false, gain: 0 } : patternLayout(lens, target - now, st);
  const tracks = tl.line.tracks;
  const keep = (p: Vec2, q: Vec2): Track | undefined => tracks.find((t) => (dist(t.start, p) < 1e-6 && dist(t.end, q) < 1e-6) || (dist(t.start, q) < 1e-6 && dist(t.end, p) < 1e-6));
  const pieces = layout.counts.some((c) => c > 0) ? patternPieces(base, side, layout, st, keep) : [];
  const length = pieces.length ? now - polylineLength(base) + piecesLength(pieces) : now;
  return { tl, a, b, base, side, layout, pieces, length, status: target === null ? null : tuneStatus(length, target - TUNE_TOLERANCE, target + TUNE_TOLERANCE) };
}

/** 放下新的蛇形：起點、終點所在的走線切開（外面那段照行進方向），中間換成蛇形，加一個 generated 節點。 */
export function commitTuneEdit(plan: TunePlan, st: TuneSettings): TuneEdit | null {
  if (!plan.pieces.length || st.target === null) return null;
  const { line } = plan.tl;
  const fwd = plan.b.s >= plan.a.s;
  const lo = fwd ? plan.a : plan.b;
  const hi = fwd ? plan.b : plan.a;
  const remove: SList[] = [];
  const add: SList[] = [];
  const kept = new Set(plan.pieces.flatMap((p) => (p.kind === 'segment' && p.keep ? [p.keep] : [])));
  for (let i = lo.seg; i <= hi.seg; i++) if (!kept.has(line.tracks[i]!)) remove.push(line.tracks[i]!.node);
  const mk = (p: Vec2, q: Vec2): SList | null => (dist(p, q) > 1e-9 ? pieceNode({ kind: 'segment', a: p, b: q }, line.width, line.layer, line.net) : null);
  const pts = line.pts;
  // 外面兩段：照行進方向（trev：(112.5,94)→(109.98,94)、(95.02,94)→(92.5,94)）
  const before = fwd ? mk(pts[lo.seg]!, lo.at) : mk(pts[hi.seg + 1]!, hi.at);
  const after = fwd ? mk(hi.at, pts[hi.seg + 1]!) : mk(lo.at, pts[lo.seg]!);
  const members: string[] = [];
  if (before) add.push(before);
  for (const p of plan.pieces) {
    if (p.kind === 'segment' && p.keep) {
      members.push(uuidOfNode(p.keep.node));
      continue;
    }
    const n = pieceNode(p, line.width, line.layer, line.net);
    members.push(uuidOfNode(n));
    add.push(n);
  }
  if (after) add.push(after);
  const target = st.target;
  const info: PatternInfo = {
    layer: line.layer,
    base: plan.base,
    origin: plan.a.at,
    end: plan.b.at,
    side: plan.side,
    net: line.net,
    width: line.width,
    status: plan.status ?? 'tuned',
    length: plan.length,
    settings: st,
    targetMin: target - TUNE_TOLERANCE,
    targetMax: target + TUNE_TOLERANCE,
    members,
  };
  return { remove, add, generated: { node: generatedNode(info) } };
}

/**
 * 調長的修改（length-tune 的 TuneEdit）寫回板上：新的走線加在最後一條走線後面，generated 節點換掉舊的或加在最後
 * （存檔時 sortForSave 會再排）。own＝自己開一個交易。
 */
export function applyTuneEdit(editor: EdaEditor, root: SList, label: string, edit: TuneEdit, own = true): void {
  const run = (): void => {
    if (edit.remove.length) editor.remove(edit.remove, root, label);
    for (const n of edit.add) editor.insert(n, root, undefined, label);
    const g = edit.generated;
    if (g) {
      const at = g.replace ? root.items.indexOf(g.replace) : -1;
      if (g.replace && at >= 0) editor.remove(g.replace, root, label);
      editor.insert(g.node, root, at >= 0 ? at : undefined, label);
    }
  };
  if (own) editor.history.transaction(label, run);
  else run();
}

const memberTracks = (board: BoardShape, info: PatternInfo): Track[] => {
  const set = new Set(info.members);
  return board.tracks.filter((t) => set.has(t.uuid ?? uuidOfNode(t.node)));
};

/**
 * 依 base line 重做蛇形（E 改屬性、Edit › Update All Tuning Patterns）：成員全部換新，形狀照設定與 target_length，狀態照
 * 存檔的 target_length_min／max（upd：目標改成 25、min/max 還是 29.9／30.1 → 形狀同 t25、狀態 too_short）。
 */
export function regenerateEdit(board: BoardShape, node: SList, info: PatternInfo = readPattern(node)): TuneEdit {
  const old = memberTracks(board, info);
  const now = netLength(board, info.net) - old.reduce((s, t) => s + trackLength(t), 0) + polylineLength(info.base);
  const lens = info.base.slice(1).map((p, i) => dist(info.base[i]!, p));
  const target = info.settings.target ?? 0;
  const layout = patternLayout(lens, target - now, info.settings);
  const pieces = patternPieces(info.base, info.side, layout, info.settings);
  const width = old[0]?.width ?? info.width;
  const net = old[0]?.net ?? info.net;
  const add = pieces.map((p) => pieceNode(p, width, info.layer, net));
  const length = now - polylineLength(info.base) + piecesLength(pieces);
  const fresh: PatternInfo = { ...info, width, net, length, status: tuneStatus(length, info.targetMin, info.targetMax), members: add.map(uuidOfNode) };
  return { remove: old.map((t) => t.node), add, generated: { node: generatedNode(fresh, uuidOfNode(node) || newUuid()), replace: node } };
}

/**
 * 刪掉 tuning pattern（選到後 Delete）：成員拿掉，base line 換回直線；兩頭接著的走線共線、那裡沒有別的東西時合成一段
 * （seldel：L1 變回一段 (92.5,94)→(112.5,94)）。
 */
export function deletePatternEdit(board: BoardShape, node: SList, info: PatternInfo = readPattern(node)): TuneEdit {
  const old = memberTracks(board, info);
  const gone = new Set(old);
  const graph = new CopperGraph(board);
  const width = old[0]?.width ?? info.width;
  const net = old[0]?.net ?? info.net;
  const pts = [...info.base];
  const remove = old.map((t) => t.node);
  // 端點 e 上只有一條別的（不是成員的）走線、沒有焊盤過孔，且和 base 的那一段共線：接上它
  const extend = (e: Vec2, inward: Vec2): Vec2 | null => {
    const probe = old.find((t) => dist(t.start, e) < 1e-6 || dist(t.end, e) < 1e-6);
    if (!probe) return null;
    const here = graph.atEnd(probe, e).filter((x) => !(x.k === 'track' && gone.has(x.t)));
    if (here.length !== 1 || here[0]!.k !== 'track') return null;
    const u = here[0]!.t;
    if (u.kind !== 'segment' || u.layer !== info.layer || Math.abs(u.width - width) > 1e-9) return null;
    const far = dist(u.start, e) < 1e-6 ? u.end : dist(u.end, e) < 1e-6 ? u.start : null;
    if (!far) return null;
    const v1 = sub(e, far);
    const v2 = sub(inward, e);
    if (Math.abs(cross(v1, v2)) > 1e-9 * Math.max(1, Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y)) || v1.x * v2.x + v1.y * v2.y <= 0) return null;
    // 那段的另一頭也不能被這次拿掉
    remove.push(u.node);
    return far;
  };
  if (pts.length >= 2) {
    const s = extend(pts[0]!, pts[1]!);
    if (s) pts[0] = s;
    const e = extend(pts[pts.length - 1]!, pts[pts.length - 2]!);
    if (e) pts[pts.length - 1] = e;
  }
  const add: SList[] = [];
  for (let i = 0; i + 1 < pts.length; i++) if (dist(pts[i]!, pts[i + 1]!) > 1e-9) add.push(pieceNode({ kind: 'segment', a: pts[i]!, b: pts[i + 1]! }, width, info.layer, net));
  return { remove: [...remove, node], add };
}

/** 從游標下的走線開始（存在的 tuning pattern 的成員不開始：tagain 點它什麼都沒變）。 */
export function tuneStart(board: BoardShape, p: Vec2, tol: number, layer: string | undefined, members: ReadonlySet<string>): { tl: TuneLine; a: LinePoint } | null {
  const t = trackUnder(board, p, tol, layer);
  if (!t || t.kind !== 'segment' || members.has(t.uuid ?? uuidOfNode(t.node))) return null;
  const tl = tuneLine(assembleLine(board, t));
  return { tl, a: projectOnLine(tl, p) };
}

// ── 工具 ────────────────────────────────────────────────

export interface TuneHost {
  board(): BoardShape;
  settings(): TuneSettings;
  layer(): string;
  /** 存在的 tuning pattern 的成員 uuid。 */
  members(): ReadonlySet<string>;
  /** 游標點到走線的距離容許（mm）。 */
  pickTol(): number;
  commit(label: string, edit: TuneEdit): void;
  changed(): void;
}

/** 小框的內容（current length｜min｜max；沒有目標時 min、max 是 ---）。 */
export interface TunePopup {
  length: number;
  min: number | null;
  max: number | null;
}

/**
 * Tune Length of a Single Track（熱鍵 7）：待命時游標下的走線高亮、顯示長度；點一下開始、移動游標拉出蛇形、再點一下放下
 * （放下之後還在工具裡，可以接著調別條）；Esc 取消這一次，待命時 Esc 離開工具。
 */
export class TuneTool {
  hover: { tl: TuneLine; net: string } | null = null;
  session: { tl: TuneLine; a: LinePoint } | null = null;
  plan: TunePlan | null = null;
  cursor: Vec2 | null = null;

  constructor(private readonly host: TuneHost) {}

  get tuning(): boolean {
    return !!this.session;
  }

  move(raw: Vec2): void {
    this.cursor = { ...raw };
    if (this.session) this.plan = planTune(this.host.board(), this.session.tl, this.session.a, raw, this.host.settings());
    else this.updateHover(raw);
    this.host.changed();
  }

  private updateHover(raw: Vec2): void {
    const board = this.host.board();
    const t = trackUnder(board, raw, this.host.pickTol(), this.host.layer());
    this.hover = t && t.kind === 'segment' ? { tl: tuneLine(assembleLine(board, t)), net: t.net ?? '' } : t ? { tl: tuneLine({ tracks: [t], pts: [t.start, t.end], layer: t.layer, width: t.width, net: t.net ?? '' }), net: t.net ?? '' } : null;
  }

  click(raw: Vec2): void {
    this.cursor = { ...raw };
    if (this.session) {
      const plan = planTune(this.host.board(), this.session.tl, this.session.a, raw, this.host.settings());
      this.session = null;
      this.plan = null;
      const edit = commitTuneEdit(plan, this.host.settings());
      if (edit) this.host.commit('Tune Length', edit);
      this.updateHover(raw);
      this.host.changed();
      return;
    }
    const st = tuneStart(this.host.board(), raw, this.host.pickTol(), this.host.layer(), this.host.members());
    if (!st) return;
    this.session = st;
    this.hover = null;
    this.plan = planTune(this.host.board(), st.tl, st.a, raw, this.host.settings());
    this.host.changed();
  }

  /** 設定改了（1～4、Ctrl+L）：拉蛇形中照新的設定重算。 */
  refresh(): void {
    if (this.session && this.cursor) this.plan = planTune(this.host.board(), this.session.tl, this.session.a, this.cursor, this.host.settings());
    this.host.changed();
  }

  /** Esc：拉蛇形中取消（回傳 true），待命時回傳 false（離開工具）。 */
  cancel(): boolean {
    if (!this.session) return false;
    this.session = null;
    this.plan = null;
    if (this.cursor) this.updateHover(this.cursor);
    this.host.changed();
    return true;
  }

  stop(): void {
    this.session = null;
    this.plan = null;
    this.hover = null;
    this.host.changed();
  }

  popup(): TunePopup | null {
    const st = this.host.settings();
    const min = st.target === null ? null : st.target - TUNE_TOLERANCE;
    const max = st.target === null ? null : st.target + TUNE_TOLERANCE;
    if (this.plan) return { length: this.plan.length, min, max };
    if (this.hover) return { length: netLength(this.host.board(), this.hover.net), min, max };
    return null;
  }
}
