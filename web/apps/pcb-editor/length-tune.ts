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
import { dpComplement } from './diff-pair';
import { inspectBoardNets, layerDelay, tuningProfileResolver, type Obstacle, type RouteWorld } from '@webos/pcb-core';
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
  /** 目標的範圍；沒有時是目標 ∓ 0.1（偏移填負數時 KiCad 存 0～2147.483647，rec-pcb77 sktn）。 */
  range?: [number, number];
  /** Target Delay（16-M）：target 是延遲（ps），由調校設定檔換算成長度再拉蛇形。 */
  delay?: boolean;
}

// ── 時域（16-M）──────────────────────────────────────────

/** 網路的延遲（ps，與 Net Inspector 的時域欄相同）與網路在某層每 mm 的延遲（調校設定檔；沒有時 0）。 */
export interface NetTiming {
  delay(net: string): number;
  perMm(net: string, layer: string): number;
}

/** 延遲目標換算成的長度目標（rec-pcb80）。 */
export interface DelayConv {
  /** 這一層每 mm 的延遲（ps） */
  ud: number;
  /** 目前的長度與延遲（偏移模式是這條減對方） */
  nowLen: number;
  nowDelay: number;
  target: number;
  /** 長度的目標與範圍（存成 target_length、target_length_min／max，偏移是 target_skew…） */
  lenTarget: number;
  lenRange: [number, number];
}

/** 板子的 NetTiming（Net Inspector 的延遲、網路類別的調校設定檔）。 */
export function boardTiming(root: SList, project: unknown, board: BoardShape): NetTiming {
  const rows = new Map(inspectBoardNets(root, project, board).rows.map((r) => [r.raw, r]));
  const prof = tuningProfileResolver(project);
  const name = (raw: string): string => rows.get(raw)?.name ?? raw;
  return {
    delay: (net) => rows.get(net)?.delay?.total ?? 0,
    perMm: (net, layer) => layerDelay(prof(name(net)), layer),
  };
}

/** 時域的容許差（target_delay_min／max＝目標 ∓ 0.1 ps，rec-pcb80 t7）。 */
export const DELAY_TOLERANCE = 0.1;
/** mm → 整數 nm，往 0 截斷（加一點點避免 0.9999999 變成少 1 nm）。 */
const truncNm = (mm: number): number => Math.trunc(mm * 1e6 + Math.sign(mm) * 1e-6);

/**
 * KiCad 存的換算（rec-pcb80）：目標長度＝目前長度＋trunc((目標延遲 − 目前延遲) ÷ 每 mm 延遲)（nm；t7 200 ps → 28.571428、
 * t7s 120 → 17.142858）；範圍是目標 ∓ trunc(0.1 ps ÷ 每 mm 延遲)（14285 nm）。偏移的範圍兩頭各自換算（m9：−0.014286／0.014285）。
 */
export function delayConv(nowLen: number, nowDelay: number, ud: number, target: number, skew: boolean): DelayConv {
  const base = Math.round(nowLen * 1e6);
  const at = (ps: number): number => base + truncNm((ps - nowDelay) / ud);
  const t = at(target);
  const tol = truncNm(DELAY_TOLERANCE / ud);
  const lenRange: [number, number] = skew ? [at(target - DELAY_TOLERANCE) / 1e6, at(target + DELAY_TOLERANCE) / 1e6] : [(t - tol) / 1e6, (t + tol) / 1e6];
  return { ud, nowLen, nowDelay, target, lenTarget: t / 1e6, lenRange };
}

/** 延遲的文字（ps，兩位小數；不是 0 但小於 0.005 時用指數，rec-pcb80 m9「-5.320e-04 ps」、DRC「1.000e-03 ps」）。 */
export function psText(v: number): string {
  if (v !== 0 && Math.abs(v) < 0.005) {
    const [m, e] = v.toExponential(3).split('e');
    const n = Number(e);
    return `${m}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`;
  }
  return v.toFixed(2);
}

/** 偏移的範圍「沒有上限」（INT_MAX nm）。 */
export const SKEW_UNSET_MAX = 2147.483647;
const rangeOf = (st: TuneSettings, target: number): [number, number] => st.range ?? [target - TUNE_TOLERANCE, target + TUNE_TOLERANCE];

/** KiCad 的預設（Board Setup › Tuning Patterns 的 Single Track 預設、pcb73 tset 的對話框）。 */
export const DEFAULT_TUNE_SETTINGS: TuneSettings = { target: null, minAmp: 0.2, maxAmp: 1, spacing: 0.6, rounded: true, radius: 80, singleSided: false, overrideRules: false };

/** 熱鍵 7 單線、8 差分對長度、9 差分對偏移（存成 tuning_mode）。 */
export type TuneMode = 'single' | 'diff_pair' | 'diff_pair_skew';

/** Properties 面板的 Tuning Mode（rec-pcb75 sel、rec-pcb76 dp30-sel／sk0-sel）。 */
export const TUNE_MODE_LABEL: Record<TuneMode, string> = { single: 'Single track', diff_pair: 'Differential pair', diff_pair_skew: 'Diff pair skew' };

/** 各模式的預設：差分對的 Spacing 是 1（rec-pcb76 dpidle-dlg）；偏移的目標是 0（skidle-dlg）。 */
const MODE_DEFAULTS: Record<TuneMode, TuneSettings> = {
  single: DEFAULT_TUNE_SETTINGS,
  diff_pair: { ...DEFAULT_TUNE_SETTINGS, spacing: 1 },
  diff_pair_skew: { ...DEFAULT_TUNE_SETTINGS, target: 0 },
};
const MODE_KEY: Record<TuneMode, string> = { single: 'single_track_defaults', diff_pair: 'diff_pair_defaults', diff_pair_skew: 'diff_pair_skew_defaults' };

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

/** 專案檔的預設（board.design_settings.tuning_pattern_settings 的 single_track_defaults 等）；沒有時是 KiCad 的預設。 */
export function tuneDefaults(project: unknown, mode: TuneMode = 'single'): TuneSettings {
  const ds = (project as { board?: { design_settings?: { tuning_pattern_settings?: Record<string, Record<string, unknown> | undefined> } } } | undefined)?.board?.design_settings;
  const o = ds?.tuning_pattern_settings?.[MODE_KEY[mode]] ?? {};
  const d = MODE_DEFAULTS[mode];
  const num = (k: string, v: number): number => (typeof o[k] === 'number' ? (o[k] as number) : v);
  return {
    ...d,
    minAmp: num('min_amplitude', d.minAmp),
    maxAmp: num('max_amplitude', d.maxAmp),
    spacing: num('spacing', d.spacing),
    rounded: num('corner_style', 1) !== 0,
    radius: num('corner_radius_percentage', d.radius),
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
/** 振幅小於 2r 時轉角半徑縮成 A/2（腳的長度是 0，rec-pcb76 sk0：A 0.437968、r 0.218984）。 */
const shapeAt = (sh: Shape, A: number): Shape => (A < 2 * sh.r ? { ...sh, r: A / 2 } : sh);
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

/**
 * 一段直線上的 n 個轉彎（局部座標，見檔頭）。sigma：起始側 +1／−1。d：差分對的半個中心距（單線 0）：中間的腳在
 * ±d（兩條線原本的位置）切開，第 1 隻腳起始側那個換成 r、第 N−1 隻腳最後一個轉彎那側換成 r（rec-pcb76 dp30）。
 */
function localMeanders(n: number, amp: (k: number) => number, base: Shape, sigma: number, d = 0): LocalPiece[] {
  const { s, rounded, single } = base;
  // 每個轉彎自己的振幅與半徑（一側被障礙物擋住時兩側不一樣，rec-pcb77 dpm）；起點、終點的轉角用第一個、最後一個的半徑
  const A = (k: number): number => amp(k);
  const R = (k: number): number => shapeAt(base, amp(k)).r;
  const r = R(0);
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
      from = k % 2 === 0 ? sigma * r : sigma * (A(0) - r);
      to = k % 2 === 0 ? sigma * (A(0) - r) : sigma * r;
    } else {
      from = k === 0 ? sigma * r : side(k - 1) * (A(k - 1) - R(k - 1));
      to = k === n ? side(k - 1) * R(n - 1) : side(k) * (A(k) - R(k));
    }
    const cuts: number[] = [];
    if (!single && rounded && k >= 1 && k <= n - 1) {
      if (d <= 0) {
        cuts.push(0);
        if (k === 1) cuts.push(side(0) * r);
        if (k === n - 1) cuts.push(side(n - 1) * R(n - 1));
      } else {
        let up = sigma * d;
        let down = -sigma * d;
        if (k === 1) up = sigma * r;
        if (k === n - 1) {
          if (side(n - 1) === sigma) up = sigma * R(n - 1);
          else down = -sigma * R(n - 1);
        }
        cuts.push(up, down);
      }
    }
    const dir = Math.sign(to - from);
    const pts = [from, ...[...new Set(cuts)].filter((v) => (v - from) * dir > 1e-12 && (to - v) * dir > 1e-12).sort((p, q) => (p - q) * dir), to];
    for (let i = 0; i + 1 < pts.length; i++) line([x(k), pts[i]!], [x(k), pts[i + 1]!]);
    if (k === n) break;
    if (!single || k % 2 === 0) {
      const t = side(k);
      const a = single ? A(0) : A(k);
      const rk = single ? r : R(k);
      turnCorner([x(k), t * (a - rk)], [x(k) + rk, t * a], [x(k) + rk, t * (a - rk)]);
      line([x(k) + rk, t * a], [x(k + 1) - rk, t * a]);
      turnCorner([x(k + 1) - rk, t * a], [x(k + 1), t * (a - rk)], [x(k + 1) - rk, t * (a - rk)]);
    } else {
      turnCorner([x(k), sigma * r], [x(k) + r, 0], [x(k) + r, sigma * r]);
      line([x(k) + r, 0], [x(k + 1) - r, 0]);
      turnCorner([x(k + 1) - r, 0], [x(k + 1), sigma * r], [x(k + 1) - r, sigma * r]);
    }
  }
  const te = single ? sigma : side(n - 1);
  const re = single ? r : R(n - 1);
  turnCorner([x(n), te * re], [x(n) + re, 0], [x(n) + re, te * re]);
  line([x(n) + re, 0], [(n + 1) * s, 0]);
  return out;
}

/** localMeanders 的總長（轉角是四分之一圓或斜邊）。 */
function localLength(ps: readonly LocalPiece[]): number {
  return ps.reduce((t, p) => t + (p.kind === 'segment' ? Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) : (Math.PI / 2) * Math.hypot(p.a[0] - p.c[0], p.a[1] - p.c[1])), 0);
}

/**
 * 差分對的 Chamfer（rec-pcb77 dpchamf）：每條線先照中心線的直角折線移開（交點接上），再在每個轉角切 45°：在內側的線切
 * r−d，外側的線切 r+3d−2√2·d（兩條斜線的間距剛好是 2d）；腳不切開，最後的平段和剩下的直線合成一段。e：這條線在中心線
 * 右手邊的距離（負的在左邊）。
 */
function chamferLineLocal(n: number, amp: (k: number) => number, base: Shape, sigma: number, e: number, L: number): LV[] {
  const { s, single } = base;
  const R = (k: number): number => shapeAt(base, amp(k)).r;
  const r0 = R(0);
  const d = Math.abs(e);
  const apex = (k: number): number => (k % 2 === 0 ? sigma * amp(k) : single ? 0 : -sigma * amp(k));
  // 每個頂點帶自己的切口半徑（那個轉彎的 r）
  const V: [LV, number][] = [[[0, 0], r0]];
  for (let k = 0; k <= n; k++) {
    const x = r0 + k * s;
    V.push([[x, k === 0 ? 0 : apex(k - 1)], k === 0 ? r0 : R(k - 1)], [[x, k === n ? 0 : apex(k)], k === n ? R(n - 1) : R(k)]);
  }
  V.push([[Math.max(L, (n + 1) * s), 0], r0]);
  // 去掉重複與共線的點
  const P: LV[] = [];
  const PR: number[] = [];
  for (const [v, rv] of V) {
    const last = P[P.length - 1];
    if (last && Math.hypot(v[0] - last[0], v[1] - last[1]) < 1e-12) continue;
    const prev = P[P.length - 2];
    if (last && prev && Math.abs((last[0] - prev[0]) * (v[1] - last[1]) - (last[1] - prev[1]) * (v[0] - last[0])) < 1e-12) {
      P[P.length - 1] = v;
      PR[PR.length - 1] = rv;
    } else {
      P.push(v);
      PR.push(rv);
    }
  }
  // 每段往右手邊（局部座標 +v）移 e，相鄰兩段的交點
  const dirOf = (a: LV, b: LV): LV => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const W: LV[] = P.map((p, i) => {
    const dIn = i > 0 ? dirOf(P[i - 1]!, p) : null;
    const dOut = i + 1 < P.length ? dirOf(p, P[i + 1]!) : null;
    const nIn: LV | null = dIn && [-dIn[1], dIn[0]];
    const nOut: LV | null = dOut && [-dOut[1], dOut[0]];
    if (!nIn) return [p[0] + nOut![0] * e, p[1] + nOut![1] * e];
    if (!nOut) return [p[0] + nIn[0] * e, p[1] + nIn[1] * e];
    // 直角：兩條法線相加
    return [p[0] + (nIn[0] + nOut[0]) * e, p[1] + (nIn[1] + nOut[1]) * e];
  });
  const out: LV[] = [W[0]!];
  for (let i = 1; i + 1 < W.length; i++) {
    const d1 = dirOf(W[i - 1]!, W[i]!);
    const d2 = dirOf(W[i]!, W[i + 1]!);
    const turn = d1[0] * d2[1] - d1[1] * d2[0];
    const inner = (turn > 0 && e > 0) || (turn < 0 && e < 0);
    const r = PR[i]!;
    const cut = inner ? r - d : r + 3 * d - 2 * Math.SQRT2 * d;
    out.push([W[i]![0] - d1[0] * cut, W[i]![1] - d1[1] * cut], [W[i]![0] + d2[0] * cut, W[i]![1] + d2[1] * cut]);
  }
  out.push(W[W.length - 1]!);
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
  /**
   * 兩側被障礙物限制的振幅 [起始側, 另一側]（不一樣時才有）：每個轉彎的振幅是 min(amp, 它那側的上限)（rec-pcb77 dpm：往
   * 板框那側停在 0.65，另一側照目標解）。
   */
  sideCap?: [number, number];
}

/** 第 k 個轉彎的振幅。 */
export const ampAt = (lay: PatternLayout, k: number, single = false): number => (lay.sideCap ? Math.min(lay.amp, single || k % 2 === 0 ? lay.sideCap[0] : lay.sideCap[1]) : lay.amp);

/**
 * 各段放幾個、振幅多少：依序填滿每段（多段的分配沒有量過，tcorner 第一段就放得下，推定）。ampOffset：差分對的中心線
 * 振幅範圍是最小／最大振幅＋半個中心距（rec-pcb77 dp100：最大 1、半距 0.225 → 中心線 1.225）。
 */
export function patternLayout(
  segLens: readonly number[],
  needed: number,
  st: TuneSettings,
  ampOffset = 0,
  cap: number | readonly [number, number] = Infinity,
  gainOf?: (counts: number[], A: number, sideCap?: [number, number]) => number,
): PatternLayout {
  const sh = shapeOf(st);
  const caps = segLens.map((L) => Math.max(0, Math.floor(L / sh.s + 1e-9) - 1)).map((c) => (sh.single && c % 2 === 0 ? c - 1 : c));
  const total = caps.reduce((a, b) => a + Math.max(0, b), 0);
  const clampA = (c: number): number => Math.max(st.minAmp + ampOffset, Math.min(st.maxAmp + ampOffset, c));
  const [c0, c1] = typeof cap === 'number' ? [cap, cap] : cap;
  // 障礙物離得比最小振幅還近：放不下蛇形（不拉到最小振幅撞上去；推定，16-N 在 cm5_minima 上調校時發現，KiCad 沒錄到）
  if ((sh.single ? c0 : Math.min(c0, c1)) < st.minAmp + ampOffset - 1e-9) return { counts: segLens.map(() => 0), amp: st.minAmp + ampOffset, short: needed > 0, gain: 0 };
  const capI = clampA(c0);
  const capO = sh.single ? capI : clampA(c1);
  const maxA = Math.max(capI, capO);
  const minA = Math.min(maxA, st.minAmp + ampOffset);
  const sideCap: [number, number] | undefined = Math.abs(capI - capO) > 1e-12 ? [capI, capO] : undefined;
  // 兩側上限不一樣：照每個轉彎實際的振幅算長度（局部座標的蛇形）
  if (sideCap && !gainOf)
    gainOf = (counts, A) =>
      counts.reduce((t, c) => (c > 0 ? t + localLength(localMeanders(c, (k) => ampAt({ counts, amp: A, short: false, gain: 0, sideCap }, k, sh.single), sh, 1)) - (c + 1) * sh.s : t), 0);
  if (!(needed > 0) || total <= 0) return { counts: segLens.map(() => 0), amp: maxA, short: needed > 0, gain: 0, ...(sideCap ? { sideCap } : {}) };
  const fill = (n: number): number[] => {
    const out = segLens.map(() => 0);
    for (let i = 0, left = n; i < caps.length && left > 0; i++) {
      let c = Math.min(Math.max(0, caps[i]!), left);
      if (sh.single && c % 2 === 0) c--;
      if (c <= 0) continue;
      out[i] = c;
      left -= c;
    }
    return out;
  };
  // 個數：最大振幅時夠長的最少個數。gainOf（差分對 Chamfer：這條線實際多出的長度）時照它一個一個試
  let n: number | null = null;
  if (gainOf) {
    for (let k = 1; k <= total && n === null; k += sh.single ? 2 : 1) if (gainOf(fill(k), maxA, sideCap) >= needed) n = k;
  } else n = meanderCount(total, needed, maxA, shapeAt(sh, maxA));
  const short = n === null;
  if (n === null) n = total;
  const counts = fill(n);
  const g = (A: number): number => (gainOf ? gainOf(counts, A, sideCap) : counts.reduce((a, c) => a + meanderGain(c, A, shapeAt(sh, A)), 0));
  // 所有轉彎同一個振幅、總長剛好是目標（g 隨 A 遞增；A ≥ 2r 時是直線，A < 2r 時 r 跟著縮）
  let amp = maxA;
  if (!short) {
    if (g(minA) >= needed) amp = minA;
    else {
      let lo = minA;
      let hi = maxA;
      for (let i = 0; i < 200 && hi - lo > 1e-13; i++) {
        const m = (lo + hi) / 2;
        if (g(m) < needed) lo = m;
        else hi = m;
      }
      amp = (lo + hi) / 2;
    }
  }
  return { counts, amp, short, gain: g(amp), ...(sideCap ? { sideCap } : {}) };
}

/**
 * base line 上的走線（依行進方向）：每段先放蛇形，接著剩下的直線到這段的終點。keep 是整段都沒動、原本就在那裡的走線
 * （tcorner 中間的 (104,100)→(107,103) 留著）。
 */
export function patternPieces(
  base: readonly Vec2[],
  side: 'left' | 'right',
  lay: PatternLayout,
  st: TuneSettings,
  keep: (a: Vec2, b: Vec2) => Track | undefined = () => undefined,
  o: { d?: number; round?: boolean } = {},
): TunePiece[] {
  const sh = shapeOf(st);
  const rnd = o.round === false ? (p: Vec2): Vec2 => p : nm;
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
    const w = (v: LV): Vec2 => (Math.abs(v[0]) < 1e-12 && Math.abs(v[1]) < 1e-12 ? p0 : Math.abs(v[0] - L) < 1e-9 && Math.abs(v[1]) < 1e-12 ? p1 : rnd({ x: p0.x + d.x * v[0] + nr.x * v[1], y: p0.y + d.y * v[0] + nr.y * v[1] }));
    const local = localMeanders(n, (k) => ampAt(lay, k, sh.single), sh, sigma, o.d ?? 0);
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
        const k = Math.hypot(ca[0]!, ca[1]!) / Math.hypot(m[0]!, m[1]!);
        out.push({ kind: 'arc', a: w(lp.a), mid: w([lp.c[0] + m[0]! * k, lp.c[1] + m[1]! * k]), b: w(lp.b) });
      }
    }
  }
  return out;
}

/**
 * 差分對一條線的蛇形：中心線照單線的方法排（腳在 ±d 切開），圓角時整串往右手邊移 e（同心弧）；Chamfer 見 chamferLineLocal。
 */
export function pairPieces(center: readonly Vec2[], side: 'left' | 'right', lay: PatternLayout, st: TuneSettings, half: number, e: number, round = true): TunePiece[] {
  if (st.rounded) return offsetPieces(patternPieces(center, side, lay, st, undefined, { d: half, round: false }), e, round);
  const sh = shapeOf(st);
  const sigma = side === 'right' ? 1 : -1;
  const raw: TunePiece[] = [];
  for (let i = 0; i + 1 < center.length; i++) {
    const p0 = center[i]!;
    const p1 = center[i + 1]!;
    const L = dist(p0, p1);
    if (L < 1e-9) continue;
    const d = { x: (p1.x - p0.x) / L, y: (p1.y - p0.y) / L };
    const nr = { x: -d.y, y: d.x };
    const w = (v: LV): Vec2 => ({ x: p0.x + d.x * v[0] + nr.x * v[1], y: p0.y + d.y * v[0] + nr.y * v[1] });
    const n = lay.counts[i] ?? 0;
    const pts: LV[] = n > 0 ? chamferLineLocal(n, (k) => ampAt(lay, k, sh.single), sh, sigma, e, L) : [[0, e], [L, e]];
    for (let j = 0; j + 1 < pts.length; j++) raw.push({ kind: 'segment', a: w(pts[j]!), b: w(pts[j + 1]!) });
  }
  return offsetPieces(raw, 0, round);
}

export const piecesLength = (ps: readonly TunePiece[]): number => ps.reduce((s, p) => s + trackLength(p.kind === 'arc' ? { kind: 'arc', start: p.a, mid: p.mid, end: p.b } : { kind: 'segment', start: p.a, end: p.b }), 0);

const circumcenter = (a: Vec2, b: Vec2, c: Vec2): Vec2 => {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  return { x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d };
};

const lineCross = (a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null => {
  const r = sub(b, a);
  const q = sub(d, c);
  const den = cross(r, q);
  if (Math.abs(den) < 1e-12) return null;
  const t = cross(sub(c, a), q) / den;
  return { x: a.x + r.x * t, y: a.y + r.y * t };
};

/**
 * 差分對的兩條線：中心線的每一段沿行進方向右手邊的法線移 delta（弧是同心弧，rec-pcb76 dp30：中心線 r 0.4、兩條 0.175／
 * 0.625）；相鄰兩條直線移開後不再相接時（轉角、斜角）接到交點。取到 nm。
 */
export function offsetPieces(ps: readonly TunePiece[], delta: number, round = true): TunePiece[] {
  const out: TunePiece[] = [];
  const off = (p: Vec2, t: Vec2): Vec2 => ({ x: p.x - t.y * delta, y: p.y + t.x * delta });
  for (const p of ps) {
    if (p.kind === 'segment') {
      const L = dist(p.a, p.b);
      if (L < 1e-12) continue;
      const t = { x: (p.b.x - p.a.x) / L, y: (p.b.y - p.a.y) / L };
      out.push({ kind: 'segment', a: off(p.a, t), b: off(p.b, t) });
    } else {
      const c = circumcenter(p.a, p.mid, p.b);
      const sgn = Math.sign(cross(sub(p.a, c), sub(p.mid, c))) || 1;
      const tan = (q: Vec2): Vec2 => {
        const v = sub(q, c);
        const R = Math.hypot(v.x, v.y);
        return { x: (-v.y * sgn) / R, y: (v.x * sgn) / R };
      };
      out.push({ kind: 'arc', a: off(p.a, tan(p.a)), mid: off(p.mid, tan(p.mid)), b: off(p.b, tan(p.b)) });
    }
  }
  for (let i = 0; i + 1 < out.length; i++) {
    const u = out[i]!;
    const v = out[i + 1]!;
    if (u.kind !== 'segment' || v.kind !== 'segment' || dist(u.b, v.a) < 1e-9) continue;
    const x = lineCross(u.a, u.b, v.a, v.b);
    if (x) {
      u.b = x;
      v.a = { ...x };
    }
  }
  if (!round) return out;
  return out.map((p) => (p.kind === 'arc' ? { kind: 'arc', a: nm(p.a), mid: nm(p.mid), b: nm(p.b) } : { kind: 'segment', a: nm(p.a), b: nm(p.b) }));
}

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

/** 差分對的另一條線：同一層、對方網路（+／−、P／N）離 p 最近的直線段所在的那串走線；沒有時 null。 */
export function coupledLine(board: BoardShape, t: Track, p: Vec2): TuneLine | null {
  const other = dpComplement(t.net ?? '');
  if (!other) return null;
  let best: { t: Track; d: number } | null = null;
  for (const u of board.tracks) {
    if ((u.net ?? '') !== other || u.layer !== t.layer || u.kind !== 'segment') continue;
    const ab = sub(u.end, u.start);
    const l2 = ab.x * ab.x + ab.y * ab.y;
    const k = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - u.start.x) * ab.x + (p.y - u.start.y) * ab.y) / l2));
    const d = dist(p, { x: u.start.x + ab.x * k, y: u.start.y + ab.y * k });
    if (!best || d < best.d) best = { t: u, d };
  }
  return best ? tuneLine(assembleLine(board, best.t)) : null;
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
  mode: TuneMode;
  layer: string;
  base: Vec2[];
  /** base_line_coupled（差分對、偏移：對方那條線上對應的點）。 */
  coupled: Vec2[];
  /** last_diff_pair_gap：差分對是兩條線的間距，單線與偏移寫 0.18（rec-pcb76 sk0）。 */
  dpGap: number;
  origin: Vec2;
  end: Vec2;
  side: 'left' | 'right';
  net: string;
  width: number;
  status: TuneStatus;
  /** last_tuning_length：單線、差分對是這條線的長度，偏移是這條減對方。 */
  length: number;
  /** 偏移模式的 target 是目標偏移，targetMin／Max 是偏移的範圍。 */
  settings: TuneSettings;
  targetMin: number;
  targetMax: number;
  members: string[];
  /**
   * 時域（is_time_domain yes，16-M）：延遲目標與範圍（ps）。偏移模式 KiCad 不存延遲目標（target_delay 是 1000000，
   * 只有換算後的 target_skew），target 是 null。
   */
  time?: { target: number | null; min: number; max: number };
}

/**
 * 圖樣的範圍（選取時的虛線框、點在裡面就選到整個圖樣）：base line 的每一段（不往前後延伸）往兩側 maxAmp＋w/2；差分對以
 * 中心線為準、再加兩條線的距離（2d）。偏移照這條線、兩側都算（rec-pcb76 dp30-sel、sk0-sel 量到的框）。
 */
export function patternArea(info: PatternInfo): { segs: [Vec2, Vec2][]; half: number } {
  const pair = info.mode === 'diff_pair' && info.coupled.length === info.base.length;
  const line = pair ? info.base.map((p, i) => midOf(p, info.coupled[i]!)) : info.base;
  const d = pair ? dist(info.base[0]!, info.coupled[0]!) / 2 : 0;
  const segs: [Vec2, Vec2][] = [];
  for (let i = 0; i + 1 < line.length; i++) if (dist(line[i]!, line[i + 1]!) > 1e-9) segs.push([line[i]!, line[i + 1]!]);
  return { segs, half: info.settings.maxAmp + 2 * d + info.width / 2 };
}

/** patternArea 的外框（軸對齊）。 */
export function patternBox(info: PatternInfo): { minX: number; minY: number; maxX: number; maxY: number } {
  const { segs, half } = patternArea(info);
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const [p0, p1] of segs) {
    const l = dist(p0, p1);
    const nx = (-(p1.y - p0.y) / l) * half;
    const ny = ((p1.x - p0.x) / l) * half;
    for (const q of [p0, p1])
      for (const k of [-1, 1]) {
        b.minX = Math.min(b.minX, q.x + k * nx);
        b.maxX = Math.max(b.maxX, q.x + k * nx);
        b.minY = Math.min(b.minY, q.y + k * ny);
        b.maxY = Math.max(b.maxY, q.y + k * ny);
      }
  }
  return Number.isFinite(b.minX) ? b : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

/** p 在圖樣的範圍裡（rec-pcb77 dpdel：點在蛇形的腳中間、沒有碰到銅也選到圖樣）。 */
export function patternHit(info: PatternInfo, p: Vec2): boolean {
  const { segs, half } = patternArea(info);
  return segs.some(([a, b]) => {
    const l = dist(a, b);
    const ux = (b.x - a.x) / l;
    const uy = (b.y - a.y) / l;
    const t = (p.x - a.x) * ux + (p.y - a.y) * uy;
    const n = -(p.x - a.x) * uy + (p.y - a.y) * ux;
    return t >= 0 && t <= l && Math.abs(n) <= half;
  });
}

const yn = (b: boolean): ReturnType<typeof sym> => sym(b ? 'yes' : 'no');
const xy = (p: Vec2): SList => list('xy', r6(p.x), r6(p.y));

/** `(generated … (type tuning_pattern) …)`：欄位與順序照 KiCad 存的（t30）。 */
export function generatedNode(p: PatternInfo, uuid = newUuid()): SList {
  const st = p.settings;
  const skew = p.mode === 'diff_pair_skew';
  return list(
    'generated',
    list('uuid', uuid),
    list('type', sym('tuning_pattern')),
    list('name', 'Tuning Pattern'),
    list('layer', p.layer),
    list('base_line', list('pts', ...p.base.map(xy))),
    ...(p.mode === 'single' ? [] : [list('base_line_coupled', list('pts', ...p.coupled.map(xy)))]),
    list('corner_radius_percent', r6(st.radius)),
    list('end', xy(p.end)),
    list('initial_side', p.side),
    list('is_time_domain', yn(!!p.time)),
    list('last_diff_pair_gap', r6(p.dpGap)),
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
    ...(p.time && p.time.target !== null
      ? [list('target_delay', r6(p.time.target)), list('target_delay_max', r6(p.time.max)), list('target_delay_min', r6(p.time.min))]
      : [list('target_delay', 1000000), list('target_delay_max', 1000000), list('target_delay_min', 0)]),
    // 偏移模式的長度欄位是 1000000／1000000／0，其他模式的偏移欄位是 0／0.1／−0.1（rec-pcb76 sk0、dp30）
    ...(skew
      ? [list('target_length', 1000000), list('target_length_max', 1000000), list('target_length_min', 0), list('target_skew', r6(st.target ?? 0)), list('target_skew_max', r6(p.targetMax)), list('target_skew_min', r6(p.targetMin))]
      : [list('target_length', r6(st.target ?? 0)), list('target_length_max', r6(p.targetMax)), list('target_length_min', r6(p.targetMin)), list('target_skew', 0), list('target_skew_max', 0.1), list('target_skew_min', -0.1)]),
    list('tuning_mode', p.mode),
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
  const mt = n.text('tuning_mode');
  const mode: TuneMode = mt === 'diff_pair' || mt === 'diff_pair_skew' ? mt : 'single';
  const skew = mode === 'diff_pair_skew';
  const target = skew ? num('target_skew', 0) : num('target_length', 0);
  const pts = (k: string): Vec2[] => (n.child(k)?.child('pts')?.lists() ?? []).filter((c) => c.head === 'xy').map((c) => ({ x: c.argNum(0), y: c.argNum(1) }));
  return {
    mode,
    layer: n.text('layer') ?? 'F.Cu',
    base: pts('base_line'),
    coupled: pts('base_line_coupled'),
    dpGap: num('last_diff_pair_gap', LAST_DP_GAP),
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
    targetMin: num(skew ? 'target_skew_min' : 'target_length_min', target - TUNE_TOLERANCE),
    targetMax: num(skew ? 'target_skew_max' : 'target_length_max', target + TUNE_TOLERANCE),
    members: (n.child('members')?.atoms() ?? []).map((a) => atomText(a) ?? '').filter(Boolean),
    ...(flag('is_time_domain', false) ? { time: { target: skew ? null : num('target_delay'), min: num('target_delay_min'), max: num('target_delay_max') } } : {}),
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

/** 對方那條線（差分對、偏移）：這次的 base 與蛇形（偏移模式不動對方，pieces 是空的）。 */
export interface CoupledPlan {
  tl: TuneLine;
  base: Vec2[];
  pieces: TunePiece[];
}

export interface TunePlan {
  /** 時域：換算與放下之後的延遲（偏移模式是延遲差）。 */
  time?: { conv: DelayConv; delay: number };
  mode: TuneMode;
  tl: TuneLine;
  a: LinePoint;
  b: LinePoint;
  base: Vec2[];
  side: 'left' | 'right';
  layout: PatternLayout;
  pieces: TunePiece[];
  coupled: CoupledPlan | null;
  /** 放下之後的長度（偏移模式是這條減對方）。 */
  length: number;
  status: TuneStatus | null;
}

/**
 * 障礙物限制的振幅（rec-pcb77 skshort／rec-pcb78 ska2、skgap：M_N 往板框那邊，振幅停在 0.65＝離板框 0.5（加板框線寬一半）
 * 的位置，和最大振幅、網路類別的間距無關）：每段 base line 往蛇形那側平移 A＋offset、線寬 width 的一段，從 0 往外掃
 * （蛇形的腳會穿過中間），找到第一個碰撞的 A 再二分（只看到 limit 為止）。板框的間距多算它線寬的一半（佈線器只算中心線，
 * 16-A）。nets 的物件不算（自己、差分對的對方）。
 */
export function ampCap(world: RouteWorld | undefined, base: readonly Vec2[], sides: readonly number[], width: number, layer: string, nets: readonly string[], limit: number, offset = 0): number {
  if (!world) return Infinity;
  let cap = Infinity;
  const skip = (o: { net: string }): boolean => nets.includes(o.net);
  const EX = 0.25;
  const edgeHalf = (o: Obstacle): number => (o.okind === 'edge' ? Math.max(0, o.owner.child('stroke')?.num('width', 0) ?? 0) / 2 : 0);
  const step = Math.max(0.01, Math.min(0.05, width / 2));
  for (let i = 0; i + 1 < base.length; i++) {
    const p0 = base[i]!;
    const p1 = base[i + 1]!;
    const L = dist(p0, p1);
    if (L < 1e-9) continue;
    const nr = { x: -(p1.y - p0.y) / L, y: (p1.x - p0.x) / L };
    for (const sg of sides) {
      const hit = (A: number): boolean => {
        const k = sg * (A + offset);
        const a = { x: p0.x + nr.x * k, y: p0.y + nr.y * k };
        const b = { x: p1.x + nr.x * k, y: p1.y + nr.y * k };
        return world.segmentHits(a, b, width + 2 * EX, layer, nets[0] ?? '', skip).some((c) => c.dist + EX < c.need + edgeHalf(c.obstacle) - 1e-12);
      };
      let lo = 0;
      let hi = -1;
      for (let A = 0; ; A = Math.min(limit, A + step)) {
        if (hit(A)) {
          hi = A;
          break;
        }
        lo = A;
        if (A >= limit) break;
      }
      if (hi < 0) continue;
      if (hi === 0) {
        cap = 0;
        continue;
      }
      for (let j = 0; j < 60 && hi - lo > 1e-12; j++) {
        const m = (lo + hi) / 2;
        if (hit(m)) hi = m;
        else lo = m;
      }
      cap = Math.min(cap, lo);
    }
  }
  return cap;
}

/** 兩側的振幅上限 [side 那側, 另一側]（單邊只有 side 那側）。 */
function sideCaps(world: RouteWorld | undefined, base: readonly Vec2[], side: 'left' | 'right', single: boolean, width: number, layer: string, nets: readonly string[], limit: number, offset = 0): [number, number] {
  const sg = side === 'right' ? 1 : -1;
  const c0 = ampCap(world, base, [sg], width, layer, nets, limit, offset);
  return [c0, single ? c0 : ampCap(world, base, [-sg], width, layer, nets, limit, offset)];
}

/** 放不下蛇形（目標比現在短）時 base line 換成直線段，照樣存成 tuning pattern（rec-pcb77 skp：一段、too_long）。 */
const straight = (base: readonly Vec2[], keep?: (a: Vec2, b: Vec2) => Track | undefined): TunePiece[] =>
  base.length < 2 || polylineLength(base) < 1e-9
    ? []
    : base.slice(1).flatMap((b, i): TunePiece[] => {
        const a = base[i]!;
        if (dist(a, b) < 1e-9) return [];
        const k = keep?.(a, b);
        return [k ? { kind: 'segment', a, b, keep: k } : { kind: 'segment', a, b }];
      });

const NO_LAYOUT = (n: number, amp: number): PatternLayout => ({ counts: Array.from({ length: n }, () => 0), amp, short: false, gain: 0 });
const segLens = (pts: readonly Vec2[]): number[] => pts.slice(1).map((p, i) => dist(pts[i]!, p));
const midOf = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** 這條線在中心線右手邊的距離（中心線第一段的法線；左邊是負的）。 */
function sideOffset(center: readonly Vec2[], p: Vec2): number {
  const a = center[0]!;
  const b = center.find((q) => dist(q, a) > 1e-9) ?? a;
  const L = dist(a, b) || 1;
  return ((p.x - a.x) * -(b.y - a.y)) / L + ((p.y - a.y) * (b.x - a.x)) / L;
}

interface PairResult {
  layout: PatternLayout;
  pieces: TunePiece[];
  cpieces: TunePiece[];
}

/**
 * 差分對兩條線的蛇形：中心線（兩條 base 的中點）放蛇形，個數照中心線算，振幅讓這條線的長度剛好是目標（圓角時兩條一樣長；
 * Chamfer 的內外切口不一樣，照這條線實際的長度解）。回傳 [這條, 對方]。
 */
function pairPlan(base: readonly Vec2[], cbase: readonly Vec2[], side: 'left' | 'right', needed: number, st: TuneSettings, world?: RouteWorld, nets: readonly string[] = [], width = 0, layer = ''): PairResult {
  const center = base.map((p, i) => midOf(p, cbase[i] ?? p));
  const half = dist(base[0]!, cbase[0] ?? base[0]!) / 2;
  const e = sideOffset(center, base[0]!);
  const cap = sideCaps(world, center, side, st.singleSided, width, layer, nets, st.maxAmp + half, half);
  // Chamfer：內外切口不一樣，個數與振幅照這條線實際的長度（rec-pcb77 dpchamf：和圓角一樣 5 個）
  const baseLen = polylineLength(base);
  const lineGain = st.rounded
    ? undefined
    : (counts: number[], A: number, sideCap?: [number, number]): number => piecesLength(pairPieces(center, side, { counts, amp: A, short: false, gain: 0, ...(sideCap ? { sideCap } : {}) }, st, half, e, false)) - baseLen;
  const layout = patternLayout(segLens(center), needed, st, half, cap, lineGain);
  if (!layout.counts.some((c) => c > 0)) return { layout, pieces: [], cpieces: [] };
  return { layout, pieces: pairPieces(center, side, layout, st, half, e), cpieces: pairPieces(center, side, layout, st, half, -e) };
}

/** 偏移模式一定是單邊、在離開對方的那一側（rec-pcb76 sk0：游標在 M_N 上方，蛇形還是往下）。 */
const skewSettings = (st: TuneSettings): TuneSettings => ({ ...st, singleSided: true });
const awayFrom = (base: readonly Vec2[], other: Vec2): 'left' | 'right' => (sideOf(base, other) === 'left' ? 'right' : 'left');

/**
 * 拉蛇形中（從起點 a 到游標投影 b）：還沒有目標長度時不放蛇形（pieces 是空的，t0）。差分對（ctl 是對方那條線）：中心線
 * 的哪一側照游標（rec-pcb77 dpn：游標在 K_N 上方、中心線下方 → right）。偏移：只動這條，長度是這條減對方。
 */
export function planTune(board: BoardShape, tl: TuneLine, a: LinePoint, cursor: Vec2, st: TuneSettings, mode: TuneMode = 'single', ctl: TuneLine | null = null, world?: RouteWorld, timing?: NetTiming): TunePlan {
  if (!st.delay) return planTuneLen(board, tl, a, cursor, st, mode, ctl, world);
  // 時域：延遲目標換算成長度（沒有調校設定檔、這層沒有延遲時不放蛇形）
  const skew = mode === 'diff_pair_skew' && !!ctl;
  const ud = timing?.perMm(tl.line.net, tl.line.layer) ?? 0;
  let conv: DelayConv | null = null;
  if (timing && ud > 0 && st.target !== null) {
    const net = tl.line.net;
    const nowLen = netLength(board, net) - (skew ? netLength(board, ctl!.line.net) : 0);
    const nowDelay = timing.delay(net) - (skew ? timing.delay(ctl!.line.net) : 0);
    conv = delayConv(nowLen, nowDelay, ud, st.target, skew);
  }
  const plan = planTuneLen(board, tl, a, cursor, conv ? { ...st, target: conv.lenTarget, range: conv.lenRange } : { ...st, target: null }, mode, ctl, world);
  if (conv) plan.time = { conv, delay: conv.nowDelay + (plan.length - conv.nowLen) * conv.ud };
  return plan;
}

function planTuneLen(board: BoardShape, tl: TuneLine, a: LinePoint, cursor: Vec2, st: TuneSettings, mode: TuneMode, ctl: TuneLine | null, world?: RouteWorld): TunePlan {
  const b = projectOnLine(tl, cursor);
  const base = baseLine(tl, a, b);
  const now = netLength(board, tl.line.net);
  const target = st.target;
  if (mode === 'single' || !ctl) {
    const side = sideOf(base, cursor);
    const lens = segLens(base);
    const layout = target === null || base.length < 2 ? NO_LAYOUT(lens.length, st.maxAmp) : patternLayout(lens, target - now, st, 0, sideCaps(world, base, side, st.singleSided, tl.line.width, tl.line.layer, [tl.line.net], st.maxAmp));
    const tracks = tl.line.tracks;
    const keep = (p: Vec2, q: Vec2): Track | undefined => tracks.find((t) => (dist(t.start, p) < 1e-6 && dist(t.end, q) < 1e-6) || (dist(t.start, q) < 1e-6 && dist(t.end, p) < 1e-6));
    const pieces = layout.counts.some((c) => c > 0) ? patternPieces(base, side, layout, st, keep) : target === null ? [] : straight(base, keep);
    const length = pieces.length ? now - polylineLength(base) + piecesLength(pieces) : now;
    return { mode: 'single', tl, a, b, base, side, layout, pieces, coupled: null, length, status: target === null ? null : tuneStatus(length, ...rangeOf(st, target)) };
  }
  const cbase = base.map((p) => projectOnLine(ctl, p).at);
  if (mode === 'diff_pair') {
    const center = base.map((p, i) => midOf(p, cbase[i]!));
    const side = sideOf(center, cursor);
    const r: PairResult = target === null || base.length < 2 ? { layout: NO_LAYOUT(base.length - 1, st.maxAmp), pieces: [], cpieces: [] } : pairPlan(base, cbase, side, target - now, st, world, [tl.line.net, ctl.line.net], tl.line.width, tl.line.layer);
    if (target !== null && !r.pieces.length) {
      r.pieces = straight(base);
      r.cpieces = straight(cbase);
    }
    const length = r.pieces.length ? now - polylineLength(base) + piecesLength(r.pieces) : now;
    return { mode, tl, a, b, base, side, layout: r.layout, pieces: r.pieces, coupled: { tl: ctl, base: cbase, pieces: r.cpieces }, length, status: target === null ? null : tuneStatus(length, ...rangeOf(st, target)) };
  }
  const sst = skewSettings(st);
  const other = netLength(board, ctl.line.net);
  const side = awayFrom(base, cbase[0]!);
  const lens = segLens(base);
  const cap = ampCap(world, base, [side === 'right' ? 1 : -1], tl.line.width, tl.line.layer, [tl.line.net, ctl.line.net], st.maxAmp);
  const layout = target === null || base.length < 2 ? NO_LAYOUT(lens.length, st.maxAmp) : patternLayout(lens, target - (now - other), sst, 0, cap);
  const pieces = layout.counts.some((c) => c > 0) ? patternPieces(base, side, layout, sst) : target === null ? [] : straight(base);
  const length = (pieces.length ? now - polylineLength(base) + piecesLength(pieces) : now) - other;
  return { mode, tl, a, b, base, side, layout, pieces, coupled: { tl: ctl, base: cbase, pieces: [] }, length, status: target === null ? null : tuneStatus(length, ...rangeOf(st, target)) };
}

/** 一條線上 a～b 換成 pieces：兩頭所在的走線切開（外面那段照行進方向）。keep 的段留著原來的走線。 */
function spliceLine(tl: TuneLine, a: LinePoint, b: LinePoint, pieces: readonly TunePiece[]): { remove: SList[]; add: SList[]; members: string[] } {
  const { line } = tl;
  const fwd = b.s >= a.s;
  const lo = fwd ? a : b;
  const hi = fwd ? b : a;
  const remove: SList[] = [];
  const add: SList[] = [];
  const kept = new Set(pieces.flatMap((p) => (p.kind === 'segment' && p.keep ? [p.keep] : [])));
  for (let i = lo.seg; i <= hi.seg; i++) if (!kept.has(line.tracks[i]!)) remove.push(line.tracks[i]!.node);
  const mk = (p: Vec2, q: Vec2): SList | null => (dist(p, q) > 1e-9 ? pieceNode({ kind: 'segment', a: p, b: q }, line.width, line.layer, line.net) : null);
  const pts = line.pts;
  // 外面兩段：照行進方向（trev：(112.5,94)→(109.98,94)、(95.02,94)→(92.5,94)）
  const before = fwd ? mk(pts[lo.seg]!, lo.at) : mk(pts[hi.seg + 1]!, hi.at);
  const after = fwd ? mk(hi.at, pts[hi.seg + 1]!) : mk(lo.at, pts[lo.seg]!);
  const members: string[] = [];
  if (before) add.push(before);
  for (const p of pieces) {
    if (p.kind === 'segment' && p.keep) {
      members.push(uuidOfNode(p.keep.node));
      continue;
    }
    const n = pieceNode(p, line.width, line.layer, line.net);
    members.push(uuidOfNode(n));
    add.push(n);
  }
  if (after) add.push(after);
  return { remove, add, members };
}

/** 放下新的蛇形：起點、終點所在的走線切開，中間換成蛇形（差分對兩條都換），加一個 generated 節點。 */
export function commitTuneEdit(plan: TunePlan, st0: TuneSettings, coupledEnd?: Vec2): TuneEdit | null {
  // 時域：圖樣存換算後的長度目標，延遲目標另外存（target_delay）
  const st = plan.time ? { ...st0, target: plan.time.conv.lenTarget, range: plan.time.conv.lenRange } : st0;
  if (!plan.pieces.length || st.target === null) return null;
  const { line } = plan.tl;
  const main = spliceLine(plan.tl, plan.a, plan.b, plan.pieces);
  const remove = [...main.remove];
  const add = [...main.add];
  const members = [...main.members];
  const c = plan.coupled;
  let coupled: Vec2[] = [];
  let dpGap = LAST_DP_GAP;
  if (c && plan.mode === 'diff_pair') {
    const ca = projectOnLine(c.tl, c.base[0]!);
    const cb = projectOnLine(c.tl, c.base[c.base.length - 1]!);
    const other = spliceLine(c.tl, ca, cb, c.pieces);
    remove.push(...other.remove);
    add.push(...other.add);
    members.push(...other.members);
    coupled = c.base;
    dpGap = dist(plan.base[0]!, c.base[0]!) - line.width;
  } else if (c) {
    // 偏移：base_line_coupled 的終點是 KiCad 開始放蛇形之前最後一次的游標（rec-pcb76 sk0、rec-pcb77 skjump）
    coupled = [c.base[0]!, coupledEnd ? projectOnLine(c.tl, coupledEnd).at : c.base[c.base.length - 1]!];
  }
  const [targetMin, targetMax] = rangeOf(st, st.target);
  const info: PatternInfo = {
    mode: plan.mode,
    layer: line.layer,
    base: plan.base,
    coupled,
    dpGap,
    origin: plan.a.at,
    end: plan.b.at,
    side: plan.side,
    net: line.net,
    width: line.width,
    status: plan.status ?? 'tuned',
    length: plan.length,
    settings: st,
    targetMin,
    targetMax,
    members,
    ...(plan.time ? { time: { target: plan.mode === 'diff_pair_skew' ? null : plan.time.conv.target, min: plan.time.conv.target - DELAY_TOLERANCE, max: plan.time.conv.target + DELAY_TOLERANCE } } : {}),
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

/** 對方網路（差分對、偏移）：成員裡別的網路，沒有時照 +／−、P／N 配對。 */
const partnerNet = (info: PatternInfo, old: readonly Track[]): string => old.find((t) => (t.net ?? '') !== info.net)?.net ?? dpComplement(info.net) ?? '';

/**
 * 依 base line 重做蛇形（E 改屬性、Edit › Update All Tuning Patterns）：成員全部換新，形狀照設定與 target_length，狀態照
 * 存檔的 target_length_min／max（upd：目標改成 25、min/max 還是 29.9／30.1 → 形狀同 t25、狀態 too_short）。差分對兩條
 * 都重做（rec-pcb77 dpedit）。
 */
export function regenerateEdit(board: BoardShape, node: SList, info0: PatternInfo = readPattern(node), world?: RouteWorld, timing?: NetTiming): TuneEdit {
  let info = info0;
  const old = memberTracks(board, info);
  const mine = old.filter((t) => (t.net ?? '') === info.net);
  const ref = mine[0] ?? old[0];
  const width = ref?.width ?? info.width;
  const net = info.net;
  const minus = mine.reduce((s, t) => s + trackLength(t), 0) - polylineLength(info.base);
  const now = netLength(board, net) - minus;
  const pnet = partnerNet(info, old);
  // 時域：照現在的延遲重新換算長度目標（成員換回 base line 時的延遲）
  const ud = timing?.perMm(net, info.layer) ?? 0;
  if (info.time && info.time.target !== null && timing && ud > 0) {
    const skew = info.mode === 'diff_pair_skew';
    const nowLen = now - (skew ? netLength(board, pnet) : 0);
    const nowDelay = timing.delay(net) - minus * ud - (skew ? timing.delay(pnet) : 0);
    const c = delayConv(nowLen, nowDelay, ud, info.time.target, skew);
    info = { ...info, settings: { ...info.settings, target: c.lenTarget }, targetMin: c.lenRange[0], targetMax: c.lenRange[1] };
  }
  const target = info.settings.target ?? 0;
  let add: SList[];
  let length: number;
  if (info.mode === 'diff_pair' && info.coupled.length === info.base.length) {
    const r = pairPlan(info.base, info.coupled, info.side, target - now, info.settings, world, [net, pnet], width, info.layer);
    add = [...r.pieces.map((p) => pieceNode(p, width, info.layer, net)), ...r.cpieces.map((p) => pieceNode(p, width, info.layer, pnet))];
    length = now - polylineLength(info.base) + piecesLength(r.pieces);
  } else if (info.mode === 'diff_pair_skew') {
    const sst = skewSettings(info.settings);
    const other = netLength(board, pnet);
    const cap = ampCap(world, info.base, [info.side === 'right' ? 1 : -1], width, info.layer, [net, pnet], sst.maxAmp);
    const layout = patternLayout(segLens(info.base), target - (now - other), sst, 0, cap);
    const pieces = patternPieces(info.base, info.side, layout, sst);
    add = pieces.map((p) => pieceNode(p, width, info.layer, net));
    length = now - polylineLength(info.base) + piecesLength(pieces) - other;
  } else {
    const layout = patternLayout(segLens(info.base), target - now, info.settings, 0, sideCaps(world, info.base, info.side, info.settings.singleSided, width, info.layer, [net], info.settings.maxAmp));
    const pieces = patternPieces(info.base, info.side, layout, info.settings);
    add = pieces.map((p) => pieceNode(p, width, info.layer, net));
    length = now - polylineLength(info.base) + piecesLength(pieces);
  }
  const fresh: PatternInfo = { ...info, width, net, length, status: tuneStatus(length, info.targetMin, info.targetMax), members: add.map(uuidOfNode) };
  return { remove: old.map((t) => t.node), add, generated: { node: generatedNode(fresh, uuidOfNode(node) || newUuid()), replace: node } };
}

/**
 * 刪掉 tuning pattern（選到後 Delete）：成員拿掉，base line 換回直線；兩頭接著的走線共線、那裡沒有別的東西時合成一段
 * （seldel：L1 變回一段 (92.5,94)→(112.5,94)；差分對兩條都換回，rec-pcb77 dpdel）。
 */
export function deletePatternEdit(board: BoardShape, node: SList, info: PatternInfo = readPattern(node)): TuneEdit {
  const old = memberTracks(board, info);
  const gone = new Set(old);
  const graph = new CopperGraph(board);
  const remove = old.map((t) => t.node);
  const add: SList[] = [];
  const restore = (net: string, base: readonly Vec2[]): void => {
    const mine = old.filter((t) => (t.net ?? '') === net);
    if (!mine.length || base.length < 2) return;
    const width = mine[0]!.width;
    const pts = [...base];
    // 端點 e 上只有一條別的（不是成員的）走線、沒有焊盤過孔，且和 base 的那一段共線：接上它
    const extend = (e: Vec2, inward: Vec2): Vec2 | null => {
      const probe = mine.find((t) => dist(t.start, e) < 1e-6 || dist(t.end, e) < 1e-6);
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
      remove.push(u.node);
      return far;
    };
    const s = extend(pts[0]!, pts[1]!);
    if (s) pts[0] = s;
    const e = extend(pts[pts.length - 1]!, pts[pts.length - 2]!);
    if (e) pts[pts.length - 1] = e;
    for (let i = 0; i + 1 < pts.length; i++) if (dist(pts[i]!, pts[i + 1]!) > 1e-9) add.push(pieceNode({ kind: 'segment', a: pts[i]!, b: pts[i + 1]! }, width, info.layer, net));
  };
  restore(info.net, info.base);
  if (info.mode === 'diff_pair') restore(partnerNet(info, old), info.coupled);
  return { remove: [...remove, node], add };
}

/**
 * 從游標下的走線開始（存在的 tuning pattern 的成員不開始：tagain 點它什麼都沒變）。差分對、偏移要找得到對方那條線
 * （8 在單線 L1 上什麼都不做，rec-pcb76 dpl1）。
 */
export function tuneStart(board: BoardShape, p: Vec2, tol: number, layer: string | undefined, members: ReadonlySet<string>, mode: TuneMode = 'single'): { tl: TuneLine; a: LinePoint; ctl: TuneLine | null } | null {
  const t = trackUnder(board, p, tol, layer);
  if (!t || t.kind !== 'segment' || members.has(t.uuid ?? uuidOfNode(t.node))) return null;
  let ctl: TuneLine | null = null;
  if (mode !== 'single') {
    ctl = coupledLine(board, t, p);
    if (!ctl) return null;
  }
  const tl = tuneLine(assembleLine(board, t));
  return { tl, a: projectOnLine(tl, p), ctl };
}

// ── 工具 ────────────────────────────────────────────────

export interface TuneHost {
  board(): BoardShape;
  /** 障礙物（蛇形的振幅不碰到別的東西，ampCap）；沒有時不限制。 */
  world?(): RouteWorld;
  mode(): TuneMode;
  settings(): TuneSettings;
  layer(): string;
  /** 存在的 tuning pattern 的成員 uuid。 */
  members(): ReadonlySet<string>;
  /** 游標點到走線的距離容許（mm）。 */
  pickTol(): number;
  /** 時域（Target Delay，16-M）：網路的延遲；沒有時延遲目標不放蛇形。 */
  timing?(): NetTiming | undefined;
  commit(label: string, edit: TuneEdit): void;
  changed(): void;
}

/** 小框的內容（current length｜min｜max，偏移模式是 current skew；沒有目標時 min、max 是 ---）。 */
export interface TunePopup {
  label: 'current length' | 'current skew' | 'current delay';
  length: number;
  min: number | null;
  max: number | null;
  /** 時域：數值是 ps（rec-pcb80 t7「current delay 200.00 ps」、m9「current skew -5.320e-04 ps」）。 */
  unit?: 'ps';
}

/** 動作名稱（復原清單、狀態列）。 */
export const TUNE_TITLE: Record<TuneMode, string> = {
  single: 'Tune Length of a Single Track',
  diff_pair: 'Tune Length of a Differential Pair',
  diff_pair_skew: 'Tune Skew of a Differential Pair',
};

/**
 * 調長工具（熱鍵 7 單線、8 差分對、9 偏移）：待命時游標下的走線高亮、顯示長度；點一下開始、移動游標拉出蛇形、再點一下
 * 放下（放下之後還在工具裡，可以接著調別條）；Esc 取消這一次，待命時 Esc 離開工具。
 */
export class TuneTool {
  hover: { tl: TuneLine; net: string; ctl: TuneLine | null } | null = null;
  session: { tl: TuneLine; a: LinePoint; ctl: TuneLine | null; mode: TuneMode; coupledEnd: Vec2 | null } | null = null;
  plan: TunePlan | null = null;
  cursor: Vec2 | null = null;

  constructor(private readonly host: TuneHost) {}

  get tuning(): boolean {
    return !!this.session;
  }

  private replan(raw: Vec2): void {
    const s = this.session!;
    this.plan = planTune(this.host.board(), s.tl, s.a, raw, this.host.settings(), s.mode, s.ctl, this.host.world?.(), this.host.timing?.());
  }

  move(raw: Vec2): void {
    this.cursor = { ...raw };
    const s = this.session;
    // 偏移：點下起點之後第一次移動的游標存成 base_line_coupled 的終點（rec-pcb76 sk0、rec-pcb77 skjump、skshort）
    if (s && s.mode === 'diff_pair_skew' && !s.coupledEnd) s.coupledEnd = { ...raw };
    if (s) this.replan(raw);
    else this.updateHover(raw);
    this.host.changed();
  }

  private updateHover(raw: Vec2): void {
    const board = this.host.board();
    const mode = this.host.mode();
    const t = trackUnder(board, raw, this.host.pickTol(), this.host.layer());
    if (!t) {
      this.hover = null;
      return;
    }
    const ctl = mode === 'single' ? null : coupledLine(board, t, raw);
    // 差分對（偏移推定一樣）在不是差分對的線上什麼都不顯示（不提亮、沒有小框，點了也不開始，rec-pcb76 dpl1）
    if (mode !== 'single' && !ctl) {
      this.hover = null;
      return;
    }
    const tl = t.kind === 'segment' ? tuneLine(assembleLine(board, t)) : tuneLine({ tracks: [t], pts: [t.start, t.end], layer: t.layer, width: t.width, net: t.net ?? '' });
    this.hover = { tl, net: t.net ?? '', ctl };
  }

  click(raw: Vec2): void {
    this.cursor = { ...raw };
    const mode = this.host.mode();
    if (this.session) {
      const s = this.session;
      this.replan(raw);
      const plan = this.plan!;
      this.session = null;
      this.plan = null;
      const edit = commitTuneEdit(plan, this.host.settings(), s.coupledEnd ?? undefined);
      if (edit) this.host.commit(TUNE_TITLE[s.mode], edit);
      this.updateHover(raw);
      this.host.changed();
      return;
    }
    const st = tuneStart(this.host.board(), raw, this.host.pickTol(), this.host.layer(), this.host.members(), mode);
    if (!st) return;
    this.session = { ...st, mode, coupledEnd: null };
    this.hover = null;
    this.replan(raw);
    this.host.changed();
  }

  /** 設定改了（1～4、Ctrl+L）：拉蛇形中照新的設定重算。 */
  refresh(): void {
    if (this.session && this.cursor) this.replan(this.cursor);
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

  /** 高亮的網路（待命：游標下那條，差分對兩條都亮）。 */
  nets(): string[] {
    const h = this.plan ? { net: this.plan.tl.line.net, ctl: this.plan.mode === 'diff_pair' ? this.plan.coupled?.tl ?? null : null } : this.hover ? { net: this.hover.net, ctl: this.host.mode() === 'diff_pair' ? this.hover.ctl : null } : null;
    if (!h) return [];
    return h.ctl ? [h.net, h.ctl.line.net] : [h.net];
  }

  popup(): TunePopup | null {
    const st = this.host.settings();
    const mode = this.session?.mode ?? this.host.mode();
    if (st.delay) {
      const label = mode === 'diff_pair_skew' ? 'current skew' : 'current delay';
      const min = st.target === null ? null : st.target - DELAY_TOLERANCE;
      const max = st.target === null ? null : st.target + DELAY_TOLERANCE;
      const timing = this.host.timing?.();
      if (this.plan) return { label, length: this.plan.time?.delay ?? 0, min, max, unit: 'ps' };
      if (this.hover) {
        const d = (n: string): number => timing?.delay(n) ?? 0;
        if (mode === 'diff_pair_skew') return this.hover.ctl ? { label, length: d(this.hover.net) - d(this.hover.ctl.line.net), min, max, unit: 'ps' } : null;
        return { label, length: d(this.hover.net), min, max, unit: 'ps' };
      }
      return null;
    }
    const label = mode === 'diff_pair_skew' ? 'current skew' : 'current length';
    const min = st.target === null ? null : st.target - TUNE_TOLERANCE;
    const max = st.target === null ? null : st.target + TUNE_TOLERANCE;
    if (this.plan) return { label, length: this.plan.length, min, max };
    if (this.hover) {
      const board = this.host.board();
      const len = netLength(board, this.hover.net);
      if (mode === 'diff_pair_skew') return this.hover.ctl ? { label, length: len - netLength(board, this.hover.ctl.line.net), min, max } : null;
      return { label, length: len, min, max };
    }
    return null;
  }
}
