// PCB 覆銅填充（15-E，D15-12）。規則全部從 KiCad 10.0.8 的輸出歸納（scripts/kicad-oracle/zonelab.cjs 的實驗板，
// 以 zonefill.py 呼叫 pcbnew 的 ZONE_FILLER 重新填充；不讀 KiCad 原始碼）。座標 mm，Clipper2 以 nm 精度運算。
//
// 歸納出的流程（每個覆銅 × 每個銅層）：
//  1. 範圍＝覆銅外框（倒角／圓角平滑；與同層同網路的其他覆銅重疊時對聯集修角，見 zoneArea）∩ 板框；
//     板框以 min_copper_edge_clearance 內縮（覆銅自己的間距不用在板框）。
//  2. 挖掉（knockout）：
//     - 不同網路（或沒有網路）的焊盤、過孔、走線、銅層圖形、文字：外形外擴 clearance + 0.0005 mm；
//       clearance＝max(覆銅的 clearance、覆銅網路的網路類別、物件的網路類別（焊盤／封裝的本地 clearance 取代它）、min_clearance)。
//       文字用字形外框（矩形，角不圓）。
//     - 沒有銅的 NPTH：孔外擴 min_hole_clearance + 0.0005（不用覆銅的間距）。
//     - 同網路焊盤：熱焊盤（預設）外擴 thermal_gap（不加 0.0005）；none 外擴 clearance；solid 不挖；
//       焊盤的 zone_connect／thermal_bridge_width／thermal_gap 優先於封裝、再優先於覆銅。同網路過孔、走線不挖。
//     - 優先權較高的覆銅（同優先權時是檔案裡較後面的）：不同網路的用它的填充外擴 clearance；同網路的用範圍本身。
//       禁止覆銅的規則區：外框本身。
//  3. 熱焊盤輻條：自焊盤中心向外、寬 thermal_bridge_width；圓形焊盤 45°，其他沿焊盤的軸；保留條件見 fillZoneLayer 的註解。
//  4. 最小寬度：以 min_thickness/2 − 0.001 內縮再外擴（圓角，弧誤差 max_error，Clipper2）；網格（hatch）的洞在內縮之後扣掉
//     （hatchHoles）。
//  5. 挖掉熱焊盤自己的鑽孔（剛好孔徑，不加間距；在 4 之後，所以孔邊的角是尖的）。
//  6. 孤島：所有覆銅填完後，連到焊盤（經由走線、過孔、其他填充）的多邊形才保留；整個覆銅層沒有一塊連到焊盤時全部保留。
//     island_removal_mode 1 全留，2 只刪面積小於 island_area_min 的。
// 多邊形化（ERROR_OUTSIDE：多邊形包住真正的形狀，邊與圓相切）：
//  - 圓（過孔、圓焊盤、走線兩端）：每圈 n 段，n＝round(π / acos(1 − e/R)) 進位到 8 的倍數，頂點錯開半段。
//  - 圓角矩形的角：每圈 round(π / acos(1 − e/r)) 段（不進位），以 45° 對稱，兩端截在直邊上。
import { arcToPolyline, atomText, segmentPolygonDistance, strokeTextCorners, extractBoard, list, makePts, padOutline, readNetName, readPts, SList, sym, vRotate, type BoardShape, type PlacedPad, type StrokeTextSpec, type Vec2 } from '@webos/eda-core';
import { createGeom, type Geom, type Path } from '@webos/geom';
import { viaLayers } from './scene';

// ───────────── 專案設定（.kicad_pro） ─────────────

export interface ZoneFillRules {
  /** board.design_settings.rules.max_error：圓弧轉多邊形的最大誤差。 */
  maxError: number;
  minClearance: number;
  /** min_copper_edge_clearance：銅到板框。 */
  edgeClearance: number;
  /** min_hole_clearance：銅到孔（沒有銅的 NPTH 用）。 */
  holeClearance: number;
}

export interface ZoneFillProject {
  rules: ZoneFillRules;
  /** 網路的網路類別間距（沒有網路＝Default）。 */
  clearanceOf(net: string | undefined): number;
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** 萬用字元（`*`、`?`）轉成正規式。 */
function wildcard(p: string): RegExp {
  return new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
}

/** 由 `.kicad_pro` 的 JSON（沒有就用 KiCad 的預設）讀出填充需要的規則與網路類別。 */
export function zoneFillProject(project?: unknown): ZoneFillProject {
  const p = (project ?? {}) as { board?: { design_settings?: { rules?: Record<string, unknown> } }; net_settings?: Record<string, unknown> };
  const r = p.board?.design_settings?.rules ?? {};
  const rules: ZoneFillRules = {
    maxError: num(r.max_error, 0.005),
    minClearance: num(r.min_clearance, 0),
    edgeClearance: num(r.min_copper_edge_clearance, 0.5),
    holeClearance: num(r.min_hole_clearance, 0.25),
  };
  const ns = p.net_settings ?? {};
  const classes = new Map<string, { clearance?: number; priority: number }>();
  for (const c of (Array.isArray(ns.classes) ? ns.classes : []) as { name?: unknown; clearance?: unknown; priority?: unknown }[]) {
    if (typeof c.name !== 'string') continue;
    classes.set(c.name, { clearance: typeof c.clearance === 'number' ? c.clearance : undefined, priority: num(c.priority, c.name === 'Default' ? 2147483647 : 0) });
  }
  const defaultClr = classes.get('Default')?.clearance ?? 0.2;
  const assign = (ns.netclass_assignments ?? {}) as Record<string, string | string[]>;
  const patterns = ((Array.isArray(ns.netclass_patterns) ? ns.netclass_patterns : []) as { netclass?: unknown; pattern?: unknown }[])
    .filter((q): q is { netclass: string; pattern: string } => typeof q.netclass === 'string' && typeof q.pattern === 'string')
    .map((q) => ({ cls: q.netclass, re: wildcard(q.pattern) }));
  const cache = new Map<string, number>();
  return {
    rules,
    clearanceOf(net) {
      if (!net) return defaultClr;
      let v = cache.get(net);
      if (v !== undefined) return v;
      const names = new Set<string>();
      const a = assign[net];
      for (const n of Array.isArray(a) ? a : a ? [a] : []) names.add(n);
      for (const q of patterns) if (q.re.test(net)) names.add(q.cls);
      // 多個類別：依優先權（數字小者優先），取第一個有設定間距的
      const hit = [...names].map((n) => classes.get(n)).filter((c) => c?.clearance !== undefined).sort((x, y) => x!.priority - y!.priority)[0];
      v = hit?.clearance ?? defaultClr;
      cache.set(net, v);
      return v;
    },
  };
}

// ───────────── 多邊形化（ERROR_OUTSIDE） ─────────────

/** 掃過一整圈要用幾段，誤差不超過 e。 */
function segs360(r: number, e: number): number {
  if (r <= 0) return 8;
  return Math.max(4, Math.round(Math.PI / Math.acos(1 - Math.min(1, e / r))));
}
const circleSegs = (r: number, e: number): number => Math.max(8, Math.ceil(segs360(r, e) / 8) * 8);

/** 圓：n 段、頂點在半段處，邊與半徑 R 的圓相切。 */
export function circleOut(c: Vec2, r: number, e: number): Path {
  const n = circleSegs(r, e);
  const s = (2 * Math.PI) / n;
  const rho = r / Math.cos(s / 2);
  const out: Path = [];
  for (let k = 0; k < n; k++) {
    const a = -Math.PI + s / 2 + k * s;
    out.push({ x: c.x + rho * Math.cos(a), y: c.y + rho * Math.sin(a) });
  }
  return out;
}

/** 兩端半圓的長條（走線、橢圓焊盤）：兩個圓（同上）的凸包。 */
export function capsuleOut(a: Vec2, b: Vec2, r: number, e: number): Path {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-9) return circleOut(a, r, e);
  const n = circleSegs(r, e);
  const s = (2 * Math.PI) / n;
  const rho = r / Math.cos(s / 2);
  const th = Math.atan2(b.y - a.y, b.x - a.x);
  const out: Path = [];
  for (let k = 0; k < n / 2; k++) {
    const t = th - Math.PI / 2 + s / 2 + k * s;
    out.push({ x: b.x + rho * Math.cos(t), y: b.y + rho * Math.sin(t) });
  }
  for (let k = 0; k < n / 2; k++) {
    const t = th + Math.PI / 2 + s / 2 + k * s;
    out.push({ x: a.x + rho * Math.cos(t), y: a.y + rho * Math.sin(t) });
  }
  return out;
}

/** 一圈的段數（弧形走線的內外緣）：round(π / acos(1 − e/R)) 進位到 4 的倍數。 */
const arcSegs = (r: number, e: number): number => Math.max(4, Math.ceil(segs360(r, e) / 4) * 4);

/**
 * 弧形走線（圓心 c、半徑 R、起始角 a0、掃角 sweep，弧度，數學方向）加粗成半寬 h 的帶子：外緣外切（頂點在半段處、
 * 兩端點在外緣圓上），內緣內接（頂點在圓上、每段一格），兩端各一個圓（circleOut）。
 */
export function arcBandOut(c: Vec2, R: number, a0: number, sweep: number, h: number, e: number): Path[] {
  const ro = R + h;
  const ri = R - h;
  const sg = Math.sign(sweep) || 1;
  const abs = Math.abs(sweep);
  const pts: Vec2[] = [];
  const at = (r: number, a: number): Vec2 => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
  const no = arcSegs(ro, e);
  const so = (2 * Math.PI) / no;
  const rho = ro / Math.cos(so / 2);
  pts.push(at(ro, a0));
  for (let k = 0; (k + 0.5) * so < abs - 1e-12; k++) pts.push(at(rho, a0 + sg * (k + 0.5) * so));
  pts.push(at(ro, a0 + sweep));
  if (ri > 0) {
    const ni = arcSegs(ri, e);
    const si = (2 * Math.PI) / ni;
    const inner: Vec2[] = [];
    for (let k = 0; k * si < abs - 1e-12; k++) inner.push(at(ri, a0 + sg * k * si));
    inner.push(at(ri, a0 + sweep));
    pts.push(...inner.reverse());
  } else pts.push(c);
  return [pts, circleOut(at(R, a0), h, e), circleOut(at(R, a0 + sweep), h, e)];
}

/**
 * 圓角矩形：角的圓心在 (±hx, ±hy)、半徑 r，繞 c 轉 rotDeg 度（KiCad 方向）。每個角（90°）的中間頂點有 ceil(n/4) − 1 個、
 * 間隔 360°/n、對 45° 對稱（n = 22：12.27°…77.73°；n = 17：13.24°…76.76°；n = 16：22.5°、45°、67.5°），
 * 兩端（0°、90° 處的外切頂點）截在直邊上。r = 0 就是矩形。
 */
export function roundRectOut(c: Vec2, hx: number, hy: number, r: number, rotDeg: number, e: number): Path {
  const local: Vec2[] = [];
  if (r <= 0) {
    local.push({ x: hx, y: hy }, { x: -hx, y: hy }, { x: -hx, y: -hy }, { x: hx, y: -hy });
  } else {
    const n = segs360(r, e);
    const s = 360 / n;
    const rho = r / Math.cos((s * Math.PI) / 360);
    const m = Math.max(0, Math.ceil(n / 4) - 1);
    const corners = [
      { x: hx, y: hy },
      { x: -hx, y: hy },
      { x: -hx, y: -hy },
      { x: hx, y: -hy },
    ];
    corners.forEach((cc, q) => {
      const p0 = q * 90;
      const at = (deg: number): Vec2 => ({ x: rho * Math.cos((deg * Math.PI) / 180), y: rho * Math.sin((deg * Math.PI) / 180) });
      const mids: Vec2[] = [];
      for (let j = 0; j < m; j++) mids.push(at(p0 + 45 + (j - (m - 1) / 2) * s));
      // 端點：外切頂點與第一個（最後一個）中間頂點的連線，截在 u = r（沿 p0 方向）／w = r（沿 p0 + 90° 方向）的直邊上
      const clip = (end: Vec2, nb: Vec2, dirDeg: number): Vec2 => {
        const ux = Math.cos((dirDeg * Math.PI) / 180);
        const uy = Math.sin((dirDeg * Math.PI) / 180);
        const ue = end.x * ux + end.y * uy;
        const un = nb.x * ux + nb.y * uy;
        if (ue - un < 1e-12) return end;
        const t = (ue - r) / (ue - un);
        return { x: end.x + t * (nb.x - end.x), y: end.y + t * (nb.y - end.y) };
      };
      const e0 = at(p0);
      const e1 = at(p0 + 90);
      const first = mids[0] ?? e1;
      const last = mids[mids.length - 1] ?? e0;
      const pts = [clip(e0, first, p0), ...mids, clip(e1, last, p0 + 90)];
      for (const p of pts) local.push({ x: cc.x + p.x, y: cc.y + p.y });
    });
  }
  return local.map((p) => {
    const q = vRotate(p, rotDeg);
    return { x: c.x + q.x, y: c.y + q.y };
  });
}

const EXTRA = 0.0005;
/** 輻條保留測試點：熱隙邊界外多少（mm）。 */
const SPOKE_PROBE = 0.001;

// ───────────── 讀覆銅 ─────────────

type Connect = 'thermal' | 'solid' | 'none' | 'tht';

interface ZoneInfo {
  node: SList;
  index: number;
  net?: string;
  layers: string[];
  priority: number;
  keepout: boolean;
  /** 規則區：禁止覆銅。 */
  noCopper: boolean;
  outline: Path[];
  /** 修角（smoothing chamfer／fillet）之前的外框；沒有修角時就是 outline。 */
  raw: Path[];
  smoothing: { mode: string; radius: number };
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  clearance: number;
  minThickness: number;
  connect: Connect;
  thermalGap: number;
  bridge: number;
  islandMode: number;
  islandAreaMin: number;
  /** 淚滴（`(attr (teardrop …))`）：同網路焊盤一律實心連接（不管焊盤的 zone_connect）。 */
  teardrop: boolean;
  hatch?: { thickness: number; gap: number; orientation: number; minHoleArea: number; smoothLevel: number; smoothValue: number };
}

function expandLayers(ls: string[], copper: readonly string[]): string[] {
  const out: string[] = [];
  for (const l of ls) {
    if (l === '*.Cu') out.push(...copper);
    else if (l === 'F&B.Cu') out.push('F.Cu', 'B.Cu');
    else out.push(l);
  }
  return [...new Set(out)].filter((l) => copper.includes(l));
}

/** 外框的倒角（chamfer）／圓角（fillet）：每個頂點都處理，距離不超過兩邊各一半。 */
function smoothRing(pts: Vec2[], mode: string, r: number, e: number): Vec2[] {
  if (!(r > 0) || (mode !== 'chamfer' && mode !== 'fillet') || pts.length < 3) return pts;
  const out: Vec2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n]!;
    const v = pts[i]!;
    const q = pts[(i + 1) % n]!;
    const l1 = Math.hypot(p.x - v.x, p.y - v.y);
    const l2 = Math.hypot(q.x - v.x, q.y - v.y);
    if (l1 < 1e-9 || l2 < 1e-9) {
      out.push(v);
      continue;
    }
    const u1 = { x: (p.x - v.x) / l1, y: (p.y - v.y) / l1 };
    const u2 = { x: (q.x - v.x) / l2, y: (q.y - v.y) / l2 };
    if (mode === 'chamfer') {
      const d = Math.min(r, l1 / 2, l2 / 2);
      out.push({ x: v.x + u1.x * d, y: v.y + u1.y * d }, { x: v.x + u2.x * d, y: v.y + u2.y * d });
      continue;
    }
    // 圓角：與兩邊相切、半徑 r 的圓弧（切點距離不超過兩邊各一半）
    const cosA = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
    const ang = Math.acos(cosA); // 兩邊夾角
    if (ang > Math.PI - 1e-6 || ang < 1e-6) {
      out.push(v);
      continue;
    }
    let t = r / Math.tan(ang / 2);
    let rr = r;
    const tmax = Math.min(l1 / 2, l2 / 2);
    if (t > tmax) {
      t = tmax;
      rr = t * Math.tan(ang / 2);
    }
    const bis = { x: u1.x + u2.x, y: u1.y + u2.y };
    const bl = Math.hypot(bis.x, bis.y);
    const dc = rr / Math.sin(ang / 2);
    const cen = { x: v.x + (bis.x / bl) * dc, y: v.y + (bis.y / bl) * dc };
    const a0 = Math.atan2(v.y + u1.y * t - cen.y, v.x + u1.x * t - cen.x);
    const a1 = Math.atan2(v.y + u2.y * t - cen.y, v.x + u2.x * t - cen.x);
    let sweep = a1 - a0;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    const segs = Math.max(1, Math.ceil((segs360(rr, e) * Math.abs(sweep)) / (2 * Math.PI)));
    for (let k = 0; k <= segs; k++) {
      const a = a0 + (sweep * k) / segs;
      out.push({ x: cen.x + rr * Math.cos(a), y: cen.y + rr * Math.sin(a) });
    }
  }
  return out;
}

function readZone(z: SList, index: number, copper: readonly string[], e: number, netTable: Map<number, string>): ZoneInfo {
  const ls: string[] = [];
  const l1 = z.text('layer');
  if (l1) ls.push(l1);
  for (const a of z.child('layers')?.atoms() ?? []) ls.push(atomText(a) ?? '');
  const layers = expandLayers(ls, copper);
  const fill = z.child('fill');
  const smoothing = fill?.text('smoothing') ?? 'none';
  const radius = fill?.num('radius', 0) ?? 0;
  const raw = z.children('polygon').map((p) => readPts(p.child('pts'))).filter((p) => p.length >= 3);
  const outline = raw.map((p) => smoothRing(p, smoothing, radius, e));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of outline)
    for (const p of r) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  const cp = z.child('connect_pads');
  const mode = cp?.argText(0);
  const connect: Connect = mode === 'yes' ? 'solid' : mode === 'no' ? 'none' : mode === 'thru_hole_only' ? 'tht' : 'thermal';
  const kp = z.child('keepout');
  const net = readNetName(z, netTable) ?? z.text('net_name');
  const hatch =
    fill?.text('mode') === 'hatch'
      ? {
          thickness: fill.num('hatch_thickness', 1),
          gap: fill.num('hatch_gap', 1.5),
          orientation: fill.num('hatch_orientation', 0),
          minHoleArea: fill.num('hatch_min_hole_area', 0.15),
          smoothLevel: fill.num('hatch_smoothing_level', 0),
          smoothValue: fill.num('hatch_smoothing_value', 0.1),
        }
      : undefined;
  return {
    node: z,
    index,
    net: net || undefined,
    layers,
    priority: z.num('priority', 0),
    keepout: kp !== undefined,
    noCopper: kp?.text('copperpour') === 'not_allowed',
    outline,
    raw,
    smoothing: { mode: smoothing, radius },
    bbox: { minX, minY, maxX, maxY },
    clearance: cp?.num('clearance', 0) ?? 0,
    minThickness: z.num('min_thickness', 0.25),
    connect,
    thermalGap: fill?.num('thermal_gap', 0.5) ?? 0.5,
    bridge: fill?.num('thermal_bridge_width', 0.5) ?? 0.5,
    islandMode: fill?.num('island_removal_mode', 0) ?? 0,
    islandAreaMin: fill?.num('island_area_min', 10) ?? 10,
    teardrop: z.child('attr')?.child('teardrop') !== undefined,
    hatch,
  };
}

// ───────────── 物件外形 ─────────────

/** 焊盤銅箔外形外擴 d（d = 0 就是焊盤本身；DRC 也用）。 */
export function padShapeOut(pp: PlacedPad, d: number, e: number, geom: Geom): Path[] {
  const g = pp.geometry;
  const n = pp.pad.node;
  const rot = g.rotation;
  const sx = g.size.x;
  const sy = g.size.y;
  switch (g.shape) {
    case 'circle':
      return [circleOut(g.at, sx / 2 + d, e)];
    case 'rect':
      return [roundRectOut(g.at, sx / 2, sy / 2, d, rot, e)];
    case 'oval': {
      if (Math.abs(sx - sy) < 1e-9) return [circleOut(g.at, sx / 2 + d, e)];
      const half = Math.abs(sx - sy) / 2;
      const ax = sx > sy ? { x: half, y: 0 } : { x: 0, y: half };
      const a = vRotate(ax, rot);
      return [capsuleOut({ x: g.at.x - a.x, y: g.at.y - a.y }, { x: g.at.x + a.x, y: g.at.y + a.y }, Math.min(sx, sy) / 2 + d, e)];
    }
    case 'roundrect': {
      const rr = (g.roundrectRatio ?? 0.25) * Math.min(sx, sy);
      const cr = n.num('chamfer_ratio', 0);
      const ch = n.child('chamfer');
      const corners = new Set((ch?.atoms() ?? []).map((a) => atomText(a) ?? ''));
      if (cr > 0 && corners.size) {
        // 倒角的角：先做未外擴的外形，再以 Clipper 圓角外擴
        const base = chamferedRoundRect(g.at, sx, sy, rr, cr * Math.min(sx, sy), corners, rot, e);
        return d > 0 ? geom.offset([base], d, { joinType: 'round', arcTolerance: e }) : [base];
      }
      return [roundRectOut(g.at, sx / 2 - rr, sy / 2 - rr, rr + d, rot, e)];
    }
    default: {
      // trapezoid、custom：用一般外形再以 Clipper 圓角外擴
      // 各片的方向統一成正面積再聯集（自訂焊盤的錨點與圖形方向相反時，nonzero 會把錨點變成洞：pic_programmer JP1）
      const polys = padOutline(g, circleSegs(Math.max(sx, sy) / 2, e)).map((q) => (ringArea(q) < 0 ? q.slice().reverse() : q));
      // 自訂焊盤 (options (clearance convexhull))：間距以外形的凸包計（lab6 cell10）
      const hull = g.shape === 'custom' && d > 0 && atomText(pp.pad.node.child('options')?.child('clearance')?.atoms()[0]) === 'convexhull';
      const u = hull ? [convexHull(polys.flat())] : geom.union(polys, [], 'nonzero');
      // 自訂焊盤的外擴多 max_error（lab6 cell11：直邊在 c + 0.0005 + 0.005，圓角頂點在同半徑的圓上）；梯形不加（lab5 cell16）
      const dd = g.shape === 'custom' ? d + e : d;
      return d > 0 ? geom.offset(u, dd, { joinType: 'round', arcTolerance: e }) : u;
    }
  }
}

/** 凸包（單調鏈）。 */
function convexHull(pts: readonly Vec2[]): Path {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** 倒角＋圓角的矩形（KiCad roundrect 的 chamfer）：corners 是 top_left／top_right／bottom_left／bottom_right。 */
function chamferedRoundRect(c: Vec2, w: number, h: number, rr: number, cd: number, corners: Set<string>, rot: number, e: number): Path {
  const hx = w / 2;
  const hy = h / 2;
  const out: Vec2[] = [];
  // 依 roundRectOut 的角順序：(+,+)＝bottom_right、(−,+)＝bottom_left、(−,−)＝top_left、(+,−)＝top_right
  const names = ['bottom_right', 'bottom_left', 'top_left', 'top_right'];
  const sgn = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ] as const;
  const round = rr > 0 ? roundRectOut({ x: 0, y: 0 }, hx - rr, hy - rr, rr, 0, e) : [];
  const per = rr > 0 ? round.length / 4 : 0;
  for (let q = 0; q < 4; q++) {
    const [sx, sy] = sgn[q]!;
    if (corners.has(names[q]!) || corners.has('all')) {
      // 從前一邊進來的點、再到下一邊的點（逆時針順序與 roundRectOut 相同：x 邊 → y 邊）
      const pA = q % 2 === 0 ? { x: sx * hx, y: sy * (hy - cd) } : { x: sx * (hx - cd), y: sy * hy };
      const pB = q % 2 === 0 ? { x: sx * (hx - cd), y: sy * hy } : { x: sx * hx, y: sy * (hy - cd) };
      out.push(pA, pB);
    } else if (rr > 0) out.push(...round.slice(q * per, (q + 1) * per));
    else out.push({ x: sx * hx, y: sy * hy });
  }
  return out.map((p) => {
    const r = vRotate(p, rot);
    return { x: c.x + r.x, y: c.y + r.y };
  });
}

/** 焊盤的鑽孔（板座標）外擴 d。 */
function drillOut(pp: PlacedPad, d: number, e: number): Path | undefined {
  const dr = pp.pad.drill;
  if (!dr || !(dr.x > 0)) return undefined;
  const g = pp.geometry;
  const off = dr.offset ? vRotate(dr.offset, g.rotation) : { x: 0, y: 0 };
  const c = { x: g.at.x + off.x, y: g.at.y + off.y };
  const w = dr.x;
  const h = dr.oval ? dr.y || dr.x : dr.x;
  if (Math.abs(w - h) < 1e-9) return circleOut(c, w / 2 + d, e);
  const half = Math.abs(w - h) / 2;
  const a = vRotate(w > h ? { x: half, y: 0 } : { x: 0, y: half }, g.rotation);
  return capsuleOut({ x: c.x - a.x, y: c.y - a.y }, { x: c.x + a.x, y: c.y + a.y }, Math.min(w, h) / 2 + d, e);
}

/** 開放折線（弧、曲線）加粗成半徑 r 的帶子。 */
function strokeOut(pts: Vec2[], r: number, e: number, geom: Geom, closed = false): Path[] {
  if (pts.length < 2) return pts.length ? [circleOut(pts[0]!, r, e)] : [];
  if (pts.length === 2 && !closed) return [capsuleOut(pts[0]!, pts[1]!, r, e)];
  const out: Path[] = [];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) out.push(capsuleOut(pts[i]!, pts[(i + 1) % pts.length]!, r, e));
  return geom.union(out, [], 'nonzero');
}

/** 三點弧（原始座標的數學角度）：圓心、半徑、起始角、掃角；三點共線時 undefined。 */
function arc3(a: Vec2, m: Vec2, b: Vec2): { c: Vec2; r: number; a0: number; sweep: number } | undefined {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (Math.abs(d) < 1e-12) return undefined;
  const a2 = a.x * a.x + a.y * a.y;
  const m2 = m.x * m.x + m.y * m.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c = { x: (a2 * (m.y - b.y) + m2 * (b.y - a.y) + b2 * (a.y - m.y)) / d, y: (a2 * (b.x - m.x) + m2 * (a.x - b.x) + b2 * (m.x - a.x)) / d };
  const T = 2 * Math.PI;
  const ang = (p: Vec2): number => Math.atan2(p.y - c.y, p.x - c.x);
  const a0 = ang(a);
  const mod = (v: number): number => ((v % T) + T) % T;
  const ccw = mod(ang(b) - a0);
  const mccw = mod(ang(m) - a0);
  return { c, r: Math.hypot(a.x - c.x, a.y - c.y), a0, sweep: mccw <= ccw ? ccw : ccw - T };
}

/** 弧加粗（半寬 h）：弧形帶子；三點共線就當直線。 */
function arcStrokeOut(a: Vec2, m: Vec2, b: Vec2, h: number, e: number): Path[] {
  const g = arc3(a, m, b);
  if (!g) return [capsuleOut(a, b, h, e)];
  return arcBandOut(g.c, g.r, g.a0, g.sweep, h, e);
}

function arcPts(a: Vec2, m: Vec2, b: Vec2, e: number): Vec2[] {
  return arcToPolyline({ start: a, mid: m, end: b }, e / 4);
}

/** 圖形文字（gr_text、fp_text、封裝欄位）的筆畫字型規格；隱藏的回傳 undefined。DRC 也用。 */
export function graphicTextSpec(gr: { kind: string; text?: string; mirrored?: boolean; style?: unknown; node: SList }): StrokeTextSpec | undefined {
  const st = gr.style as { hidden?: boolean } | undefined;
  if (gr.kind !== 'text' || st?.hidden) return undefined;
  const eff = gr.node.child('effects');
  const font = eff?.child('font');
  const sz = font?.child('size');
  // (size 高 寬)
  const sy = sz?.argNum(0) ?? 1;
  const sx = sz?.argNum(1) ?? sy;
  const th = font?.num('thickness', sx * 0.15) ?? sx * 0.15;
  const yes = (k: string): boolean => {
    const n = font?.child(k);
    return !!n && (n.atoms().length === 0 || atomText(n.atoms()[0]!) !== 'no');
  };
  const just = (eff?.child('justify')?.atoms() ?? []).map((a) => atomText(a) ?? '');
  return {
    text: gr.text ?? '',
    width: sx,
    height: sy,
    thickness: th,
    bold: yes('bold'),
    italic: yes('italic'),
    hJustify: just.includes('left') ? 'left' : just.includes('right') ? 'right' : 'center',
    vJustify: just.includes('top') ? 'top' : just.includes('bottom') ? 'bottom' : 'center',
    mirror: !!gr.mirrored,
  };
}

/**
 * 文字的挖空：筆畫外框（`strokeTextBox`，KiCad 筆畫字型實測）外擴 d 的矩形，尖角、隨文字旋轉（lab9：
 * 30° 的文字挖空是旋轉後的矩形）。全是空白時沒有挖空。
 */
function textBoxOut(t: { spec: StrokeTextSpec; at: Vec2; angle: number }, d: number): Path | undefined {
  return strokeTextCorners(t.spec, t.at, t.angle, d);
}

// ───────────── 填充 ─────────────

export interface FilledPolygon {
  outer: Path;
  holes: Path[];
}

export interface ZoneLayerFill {
  layer: string;
  polys: FilledPolygon[];
  /** 面積（mm²）。 */
  area: number;
}

export interface ZoneFill {
  zone: SList;
  /** 在檔案中的第幾個 zone（含封裝內的，依出現順序）。 */
  index: number;
  layers: ZoneLayerFill[];
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
const bboxOf = (paths: readonly Path[]): BBox => {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of paths)
    for (const q of p) {
      if (q.x < b.minX) b.minX = q.x;
      if (q.y < b.minY) b.minY = q.y;
      if (q.x > b.maxX) b.maxX = q.x;
      if (q.y > b.maxY) b.maxY = q.y;
    }
  return b;
};
const overlaps = (a: BBox, b: BBox, m = 0): boolean => a.minX - m <= b.maxX && b.minX - m <= a.maxX && a.minY - m <= b.maxY && b.minY - m <= a.maxY;

/** 點在多邊形集合內（奇偶規則；Clipper 輸出的外框＋洞）。 */
function insidePaths(p: Vec2, paths: readonly Path[]): boolean {
  let inside = false;
  for (const poly of paths) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i]!;
      const b = poly[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

const ringArea = (p: Path): number => {
  let s = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j]!.x * p[i]!.y - p[i]!.x * p[j]!.y;
  return s / 2;
};
const polyArea = (p: FilledPolygon): number => Math.abs(ringArea(p.outer)) - p.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);

/**
 * 網格（hatch）覆銅的洞（最後的座標，直接從填充扣掉；規則全由實驗板 lab5 cell18、lab14、lab15 的 KiCad 輸出歸納）：
 * · 網格以板子原點為準、轉 orientation 度：點 p 轉到網格座標 q＝R(+θ)·p。最小寬度處理「內縮 d」之後
 *   （d＝min_thickness/2 − 0.001），扣掉 q 座標 [k·pitch, k·pitch + gap + min_thickness] 見方的洞再外擴 d，
 *   所以最後的洞是 [k·pitch + d, k·pitch + gap + min_thickness − d]、角是尖的（pitch＝thickness＋gap）。
 * · 洞只開在填充（含挖空、熱隙）往內 thickness − 0.002 的範圍裡：板框邊、過孔挖空、熱隙外都留一圈 thickness 寬的銅。
 * · 洞角修圓（hatch_smoothing_level／value）只修網格的角，被邊界切掉的角維持尖角。
 * · 面積小於 hatch_min_hole_area 的洞不開。
 */
function hatchHoles(geom: Geom, z: ZoneInfo, fill0: Path[], e: number): Path[] {
  const h = z.hatch!;
  if (!(h.gap > 0) || !(h.thickness > 0)) return [];
  const d = Math.max(z.minThickness / 2 - 0.001, 0);
  // 內縮空間：填充內縮 d 後，再往內 thickness − min_thickness 才開洞。
  // thickness 比 min_thickness 細時（lab15 cell23/24）：洞與洞之間在內縮空間只留 0.001，邊框留 min_thickness。
  const big = h.gap + 2 * d + 0.002; // 內縮空間裡的洞寬＝gap＋min_thickness
  const pitch = big + Math.max(h.thickness - 2 * d - 0.002, 0.001);
  const border = geom.offset(fill0, -Math.max(h.thickness - 0.002 - d, 2 * d + 0.002), { joinType: 'round', arcTolerance: e });
  if (!border.length) return [];
  const a = (h.orientation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  for (const r of border)
    for (const p of r) {
      const u = p.x * c - p.y * s;
      const v = p.x * s + p.y * c;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
  const shape = hatchHoleShape(big, h.gap, z.minThickness, h.smoothLevel, h.smoothValue);
  const squares: Path[] = [];
  for (let i = Math.floor(minU / pitch) - 1; i * pitch <= maxU; i++)
    for (let j = Math.floor(minV / pitch) - 1; j * pitch <= maxV; j++)
      squares.push(
        shape.map((q) => {
          const u = q.x + i * pitch;
          const v = q.y + j * pitch;
          return { x: u * c + v * s, y: -u * s + v * c };
        }),
      );
  let holes = geom.intersect(squares, border, 'nonzero');
  // 太小的洞不開：內縮空間裡的面積小於 hatch_min_hole_area × 洞寬²（lab14 cell1、lab15 cell16–21）
  const minArea = h.minHoleArea * big * big * (1 - 1e-6);
  if (minArea > 0) holes = holes.filter((p) => Math.abs(ringArea(p)) >= minArea);
  // 回傳內縮空間裡的洞：最小寬度處理在內縮之後扣掉它們再外擴，洞因此縮 d、角維持尖角
  return holes;
}

/**
 * 內縮空間裡的一個洞（0..w 見方）。修圓（lab14 cell11/12、lab15 cell0–15）：四個角換成半徑
 * R＝min((value × gap ＋ min_thickness) / 2, gap / 2) 的圓弧，頂點落在圓弧上；
 * 每個角的段數：等級 1 → 1（倒角）、2 → 2、3 以上 → 4。
 */
function hatchHoleShape(w: number, gap: number, minThickness: number, level: number, value: number): Path {
  const sq: Path = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: w },
    { x: 0, y: w },
  ];
  if (!(level > 0) || !(value > 0)) return sq;
  const r = Math.min((value * gap + minThickness) / 2, gap / 2, w / 2);
  const n = level >= 3 ? 4 : level;
  const out: Path = [];
  const corners = [
    { cx: w - r, cy: r, a0: -90 },
    { cx: w - r, cy: w - r, a0: 0 },
    { cx: r, cy: w - r, a0: 90 },
    { cx: r, cy: r, a0: 180 },
  ];
  for (const k of corners)
    for (let i = 0; i <= n; i++) {
      const t = ((k.a0 + (90 * i) / n) * Math.PI) / 180;
      out.push({ x: k.cx + r * Math.cos(t), y: k.cy + r * Math.sin(t) });
    }
  return out;
}

/** 從中心沿 dir 射出，離開多邊形集合的最遠距離。 */
function exitDistance(c: Vec2, dir: Vec2, paths: readonly Path[]): number {
  let best = 0;
  for (const poly of paths)
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j]!;
      const b = poly[i]!;
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const den = dir.x * ey - dir.y * ex;
      if (Math.abs(den) < 1e-15) continue;
      const t = ((a.x - c.x) * ey - (a.y - c.y) * ex) / den;
      const u = ((a.x - c.x) * dir.y - (a.y - c.y) * dir.x) / den;
      if (t > 0 && u >= 0 && u <= 1 && t > best) best = t;
    }
  return best;
}

interface PadInfo {
  pp: PlacedPad;
  bbox: BBox;
  /** 本地 clearance（焊盤，否則封裝）。 */
  localClearance?: number;
  zoneConnect?: number;
  thermalGap?: number;
  bridge?: number;
  spokeAngle?: number;
  tht: boolean;
  /** 有銅（沒有銅的 NPTH 只挖孔）。 */
  copper: boolean;
}

function padInfo(pp: PlacedPad): PadInfo {
  const n = pp.pad.node;
  const f = pp.footprint.shape.node;
  const val = (k: string, ...alt: string[]): number | undefined => {
    for (const key of [k, ...alt]) {
      const v = n.child(key)?.argNum(0);
      if (v !== undefined && Number.isFinite(v)) return v;
    }
    for (const key of [k, ...alt]) {
      const v = f.child(key)?.argNum(0);
      if (v !== undefined && Number.isFinite(v)) return v;
    }
    return undefined;
  };
  const g = pp.geometry;
  const r = Math.hypot(g.size.x, g.size.y) / 2 + 2;
  const dr = pp.pad.drill;
  const copper = !(pp.pad.type === 'np_thru_hole' && (!pp.copperLayers.length || (dr && Math.max(g.size.x, g.size.y) <= Math.max(dr.x, dr.y || 0) + 1e-9)));
  return {
    pp,
    bbox: { minX: g.at.x - r, minY: g.at.y - r, maxX: g.at.x + r, maxY: g.at.y + r },
    localClearance: val('clearance'),
    zoneConnect: val('zone_connect'),
    thermalGap: val('thermal_gap'),
    bridge: val('thermal_bridge_width', 'thermal_width'),
    spokeAngle: n.child('thermal_bridge_angle')?.argNum(0),
    tht: pp.pad.type === 'thru_hole',
    copper,
  };
}

interface Ctx {
  board: BoardShape;
  root: SList;
  geom: Geom;
  project: ZoneFillProject;
  e: number;
  pads: PadInfo[];
  /** 板子範圍（Edge.Cuts 圍出的區域以 edge clearance 內縮）；沒有板框時 undefined。 */
  boardArea?: Path[];
  zones: ZoneInfo[];
  /** 銅層圖形與文字（板座標）。 */
  copperItems: { layer: string; net?: string; bbox: BBox; shape: (d: number) => Path[] }[];
  /** 已填好的覆銅（孤島移除前）：給優先權較低的覆銅挖空用。 */
  filled: Map<ZoneInfo, Map<string, Path[]>>;
  /** 每個 zone 每層的範圍（zoneArea 的快取）。 */
  areas: Map<ZoneInfo, Map<string, Path[]>>;
  trace?: FillOptions['trace'];
}

function collectCopperItems(board: BoardShape, e: number, geom: Geom): Ctx['copperItems'] {
  const out: Ctx['copperItems'] = [];
  const add = (layer: string, net: string | undefined, polys: (d: number) => Path[], ref: Path[]): void => {
    out.push({ layer, net, bbox: bboxOf(ref), shape: polys });
  };
  const place = (fp: { at: Vec2; angle: number } | undefined) => (q: Vec2): Vec2 => {
    if (!fp) return q;
    const r = vRotate(q, fp.angle);
    return { x: r.x + fp.at.x, y: r.y + fp.at.y };
  };
  const handle = (gr: (typeof board.graphics)[number], fp: { at: Vec2; angle: number } | undefined): void => {
    if (!gr.layer.endsWith('.Cu')) return;
    const tp = place(fp);
    const w = gr.stroke.width > 0 ? gr.stroke.width : 0;
    const filled = gr.fill !== 'none' && gr.fill !== undefined && (gr.fill as string) !== 'no';
    switch (gr.kind) {
      case 'line': {
        const a = tp(gr.start);
        const b = tp(gr.end);
        add(gr.layer, gr.net, (d) => [capsuleOut(a, b, w / 2 + d, e)], [[a, b]]);
        break;
      }
      case 'rect': {
        const pts = [gr.start, { x: gr.end.x, y: gr.start.y }, gr.end, { x: gr.start.x, y: gr.end.y }].map(tp);
        add(gr.layer, gr.net, (d) => (filled ? geom.offset([pts], w / 2 + d, { joinType: 'round', arcTolerance: e }) : strokeOut(pts, w / 2 + d, e, geom, true)), [pts]);
        break;
      }
      case 'circle': {
        const c = tp(gr.center);
        const r = Math.hypot(gr.end.x - gr.center.x, gr.end.y - gr.center.y);
        add(
          gr.layer,
          gr.net,
          (d) => {
            const o = circleOut(c, r + w / 2 + d, e);
            if (filled || r - w / 2 - d <= 0) return [o];
            return geom.difference([o], [circleOut(c, r - w / 2 - d, e).reverse()]);
          },
          [[{ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r }]],
        );
        break;
      }
      case 'arc': {
        const a = tp(gr.start);
        const m = tp(gr.mid);
        const b = tp(gr.end);
        add(gr.layer, gr.net, (d) => arcStrokeOut(a, m, b, w / 2 + d, e), [arcPts(a, m, b, e)]);
        break;
      }
      case 'poly':
      case 'bezier': {
        const pts = gr.pts.map(tp);
        add(gr.layer, gr.net, (d) => (filled && gr.kind === 'poly' ? geom.offset([pts], w / 2 + d, { joinType: 'round', arcTolerance: e }) : strokeOut(pts, w / 2 + d, e, geom, gr.kind === 'poly')), [pts]);
        break;
      }
      case 'text': {
        const spec = graphicTextSpec(gr);
        if (!spec) return;
        // fp_text 的角度在 .kicad_pcb 內已含封裝旋轉
        const t = { spec, at: tp(gr.at), angle: gr.angle };
        const ref = textBoxOut(t, 0);
        if (!ref) return;
        // 文字挖空比其他圖形多外擴 max_error（lab9：筆畫外框 + c + 0.0005 + 0.005）
        add(gr.layer, undefined, (d) => [textBoxOut(t, d + e)!], [ref]);
        break;
      }
    }
  };
  for (const g of board.graphics) handle(g, undefined);
  for (const fp of board.footprints) for (const g of fp.shape.graphics) handle(g, { at: fp.at, angle: fp.angle });
  return out;
}

/** 一個覆銅在一層的填充（孤島移除前）。 */
function fillZoneLayer(ctx: Ctx, z: ZoneInfo, layer: string): { polys: FilledPolygon[]; paths: Path[] } {
  const { geom, e, project, board } = ctx;
  const zb = z.bbox;
  const zoneNc = project.clearanceOf(z.net);
  const baseClr = Math.max(z.clearance, zoneNc, project.rules.minClearance);
  const clrFor = (itemClr: number): number => Math.max(baseClr, itemClr);

  // 1. 範圍
  let area: Path[] = zoneArea(ctx, z, layer);
  if (ctx.boardArea) area = geom.intersect(area, ctx.boardArea);
  if (!area.length) return { polys: [], paths: [] };

  // 2. 挖空
  const ko: Path[] = [];
  const src: { kind: string; ref: string; polys: Path[] }[] = [];
  const tag = (kind: string, ref: string, from: number): void => {
    if (ctx.trace) src.push({ kind, ref, polys: ko.slice(from) });
  };
  const gaps: Path[] = [];
  const thermal: { pi: PadInfo; gap: number; bridge: number }[] = [];
  const holes: Path[] = [];
  const margin = 5;
  for (const pi of ctx.pads) {
    const pp = pi.pp;
    if (!overlaps(pi.bbox, zb, margin)) continue;
    const onLayer = pp.copperLayers.includes(layer);
    const sameNet = !!z.net && pp.net === z.net;
    if (!pi.copper) {
      // 沒有銅的 NPTH：孔外擴 max(孔間距, 焊盤／封裝的本地 clearance)；覆銅與網路類別的 clearance 不算
      // （lab2；cm5：3 mm 孔、本地 1.7 → 半徑 3.2005）
      {
        const h = drillOut(pp, Math.max(project.rules.holeClearance, pi.localClearance ?? 0) + EXTRA, e);
        if (h) ko.push(h);
        tag('npth', `${pp.footprint.reference}.${pp.pad.number}`, ko.length - 1);
      }
      continue;
    }
    if (!onLayer) {
      // 不在這層的通孔焊盤：只有孔
      if (pp.pad.drill && pp.pad.drill.x > 0 && pi.tht) {
        const h = drillOut(pp, project.rules.holeClearance + EXTRA, e);
        if (h) ko.push(h);
        tag('hole', `${pp.footprint.reference}.${pp.pad.number} ${pp.net ?? ''}`, ko.length - 1);
      }
      continue;
    }
    if (!sameNet) {
      const c = clrFor(pi.localClearance ?? project.clearanceOf(pp.net));
      const k0 = ko.length;
      ko.push(...padShapeOut(pp, c + EXTRA, e, geom));
      tag('pad', `${pp.footprint.reference}.${pp.pad.number} ${pp.net ?? ''} c=${c}`, k0);
      continue;
    }
    let mode: Connect = z.connect;
    if (z.teardrop) continue;
    if (pi.zoneConnect !== undefined) mode = pi.zoneConnect === 0 ? 'none' : pi.zoneConnect === 2 ? 'solid' : pi.zoneConnect === 3 ? 'tht' : 'thermal';
    if (mode === 'tht') mode = pi.tht ? 'thermal' : 'solid';
    if (mode === 'solid') continue;
    if (mode === 'none') {
      // 不連接：外擴覆銅的間距（不加 0.0005，lab5 cell2）
      ko.push(...padShapeOut(pp, baseClr, e, geom));
      continue;
    }
    const gap = pi.thermalGap ?? z.thermalGap;
    // 輻條寬：不小於最小寬度（lab8 cell13：焊盤設 0.2、最小寬度 0.25 → 0.25），不大於焊盤短邊
    // （lab8 cell0/1/4/5：1×0.25 焊盤 → 0.25）；比最小寬度窄的會在最小寬度處理時消失（lab7 cell15：1×0.2 焊盤沒有輻條）
    const g0 = pp.geometry;
    const bridge = Math.min(Math.max(pi.bridge ?? z.bridge, z.minThickness), Math.min(g0.size.x, g0.size.y));
    gaps.push(...padShapeOut(pp, gap, e, geom));
    thermal.push({ pi, gap, bridge });
    const h = drillOut(pp, 0, e);
    if (h) holes.push(h);
  }
  for (const v of board.vias) {
    const r = v.size / 2;
    if (v.at.x + r < zb.minX - margin || v.at.x - r > zb.maxX + margin || v.at.y + r < zb.minY - margin || v.at.y - r > zb.maxY + margin) continue;
    if (!viaLayers(v, board.copperLayers).includes(layer)) continue;
    if (z.net && v.net === z.net) continue;
    const c = clrFor(project.clearanceOf(v.net));
    ko.push(circleOut(v.at, r + c + EXTRA, e));
    tag('via', `${v.net ?? ''} c=${c}`, ko.length - 1);
  }
  for (const t of board.tracks) {
    if (t.layer !== layer) continue;
    if (z.net && t.net === z.net) continue;
    const hw = t.width / 2;
    const tb = { minX: Math.min(t.start.x, t.end.x) - hw, minY: Math.min(t.start.y, t.end.y) - hw, maxX: Math.max(t.start.x, t.end.x) + hw, maxY: Math.max(t.start.y, t.end.y) + hw };
    if (t.kind === 'arc' && t.mid) {
      tb.minX = Math.min(tb.minX, t.mid.x - hw);
      tb.maxX = Math.max(tb.maxX, t.mid.x + hw);
      tb.minY = Math.min(tb.minY, t.mid.y - hw);
      tb.maxY = Math.max(tb.maxY, t.mid.y + hw);
    }
    if (!overlaps(tb, zb, margin + 5)) continue;
    const c = clrFor(project.clearanceOf(t.net));
    if (t.kind === 'arc' && t.mid) ko.push(...arcStrokeOut(t.start, t.mid, t.end, hw + c + EXTRA, e));
    else ko.push(capsuleOut(t.start, t.end, hw + c + EXTRA, e));
    tag('track', `${t.net ?? ''} c=${c}`, ko.length - 1);
  }
  for (const it of ctx.copperItems) {
    if (it.layer !== layer || !overlaps(it.bbox, zb, margin)) continue;
    if (z.net && it.net === z.net) continue;
    const c = clrFor(project.clearanceOf(it.net));
    const k0 = ko.length;
    ko.push(...it.shape(c + EXTRA));
    tag('item', `${it.net ?? ''} c=${c}`, k0);
  }
  for (const o of ctx.zones) {
    if (o === z || !o.layers.includes(layer) || !overlaps(o.bbox, zb, margin)) continue;
    if (o.keepout) {
      if (o.noCopper) {
        ko.push(...o.outline);
        tag('keepout', `#${o.index}`, ko.length - o.outline.length);
      }
      continue;
    }
    // 優先度較高的挖掉較低的；同優先度、不同網路時檔案裡後面的挖掉前面的（lab16 cell0–15、openair #17／#19）
    if (o.priority < z.priority) continue;
    if (o.priority === z.priority && (o.index < z.index || (z.net && o.net === z.net))) continue;
    if (z.net && o.net === z.net) {
      // 同網路的淚滴彼此不挖（complex_hierarchy #25／#117 重疊、KiCad 兩個都填滿）
      if (z.teardrop || o.teardrop) continue;
      const oa = zoneArea(ctx, o, layer);
      ko.push(...oa);
      tag('samezone', `#${o.index} p${o.priority}${o.teardrop ? ' teardrop' : ''}`, ko.length - oa.length);
    } else {
      // 不同網路：用對方（已先填好的）填充外擴 clearance + max_error + 0.0005（lab5 cell10）；還沒填就用外框
      const c = Math.max(baseClr, o.clearance, project.clearanceOf(o.net));
      const filled = ctx.filled.get(o)?.get(layer);
      const src = filled ?? zoneArea(ctx, o, layer);
      const k0 = ko.length;
      if (src.length) ko.push(...geom.offset(src, c + e + EXTRA, { joinType: 'round', arcTolerance: e }));
      tag('zone', `#${o.index} ${o.net ?? ''} p${o.priority} c=${c}`, k0);
    }
  }

  const allowed = ko.length ? geom.difference(area, ko) : area;
  let fill = gaps.length ? geom.difference(allowed, gaps) : allowed;
  const hatch = z.hatch ? hatchHoles(geom, z, fill, e) : [];
  if (ctx.trace) {
    src.push({ kind: 'stage', ref: 'area', polys: area }, { kind: 'stage', ref: 'allowed', polys: allowed }, { kind: 'stage', ref: 'gaps', polys: gaps }, { kind: 'stage', ref: 'fill0', polys: fill });
  }

  // 最小寬度：內縮再外擴。同層、同網路、重疊的其他覆銅：角落在對方範圍內就不磨圓
  // （lab5 cell1110、cell1240：與對方重疊的角保持尖角）
  const d = z.minThickness / 2 - 0.001;
  const same = z.net && d > 0 ? ctx.zones.filter((o) => o !== z && !o.keepout && o.net === z.net && o.layers.includes(layer) && overlaps(o.bbox, zb)) : [];
  const S = same.length
    ? geom.intersect(
        same.flatMap((o) => o.outline),
        [
          [
            { x: zb.minX - 1, y: zb.minY - 1 },
            { x: zb.maxX + 1, y: zb.minY - 1 },
            { x: zb.maxX + 1, y: zb.maxY + 1 },
            { x: zb.minX - 1, y: zb.maxY + 1 },
          ],
        ],
        'nonzero',
      )
    : [];
  const open = (p: Path[], hp: Path[] = []): Path[] => {
    if (!(d > 0)) return hp.length ? geom.difference(p, hp) : p;
    const o = (q: Path[]): Path[] => {
      const shrunk = geom.offset(q, -d, { joinType: 'round', arcTolerance: e });
      return geom.offset(hp.length ? geom.difference(shrunk, hp) : shrunk, d, { joinType: 'round', arcTolerance: e });
    };
    return S.length ? geom.intersect(o(geom.union(p, S, 'nonzero')), p, 'nonzero') : o(p);
  };

  // 3. 輻條（規則全由實驗板 lab6–lab13 與 royalblue、tinytapeout 等實板歸納）：
  //    · 寬度＝min(max(bridge, 最小寬度), 焊盤短邊)；寬度一半 ≤ 最小寬度處理門檻的整根不畫（lab7 cell15）。
  //    · t＝中心到熱隙外緣：圓形焊盤用熱隙圓；矩形類用「焊盤外框盒 ± 熱隙」（lab11：方形 45° 輻條在外框盒角）。
  //    · 測試點＝中心線上 t 再往外一點。保留條件（任一）：
  //      a. 測試點在「最小寬度處理後的填充」裡；
  //      b. 測試點在處理前的填充裡，沿中心線往外不離開填充就走進處理後的填充（video P1.2 等：熱隙圓與板邊之間的尖角；
  //         lab6 cell0/1、lab8 cell10：熱隙外的細縫後面是挖空 → 不算）；
  //      c. 測試點落在別的焊盤長 t + bridge 的輻條上：迎面（反向）的一定算（lab7 cell0–4、13）；同向的不算（lab10 cell3）；
  //         斜交、垂直的要測試點已越過它的中心線（lab10 cell0、lab12 散熱孔陣列、royalblue U5.41）。
  //      同網路的走線、過孔、別的焊盤的銅都不算（lab10 cell1/2/6；tinytapeout、coldfire、royalblue 共 13 根）。
  //    · 畫出的輻條只到 t + 最小寬度門檻 d（lab10 cell0 的圓角、lab12、lab13 量得），之後的最小寬度處理再把端角修圓。
  if (thermal.length) {
    const open0 = open(fill);
    interface Spoke { full: Path; draw: Path; probe: Vec2; pad: number; dir: Vec2; at: Vec2; t: number; w: number }
    const cand: Spoke[] = [];
    const bar = (a: Vec2, dir: Vec2, len: number, w: number): Path => {
      const nx = -dir.y * (w / 2);
      const ny = dir.x * (w / 2);
      const q = { x: a.x + dir.x * len, y: a.y + dir.y * len };
      return [
        { x: a.x + nx, y: a.y + ny },
        { x: q.x + nx, y: q.y + ny },
        { x: q.x - nx, y: q.y - ny },
        { x: a.x - nx, y: a.y - ny },
      ];
    };
    thermal.forEach(({ pi, gap, bridge }, k) => {
      if (d > 0 && bridge / 2 <= d) return;
      const g = pi.pp.geometry;
      const ang = pi.spokeAngle ?? (g.shape === 'circle' || (g.shape === 'custom' && g.anchor === 'circle') ? 45 : 90);
      const base = g.rotation + (Math.abs((ang % 90) - 45) < 1e-6 ? 45 : 0);
      const boxy = g.shape === 'rect' || g.shape === 'roundrect' || g.shape === 'oval';
      const gapShape = boxy ? undefined : padShapeOut(pi.pp, gap, e, geom);
      for (let q = 0; q < 4; q++) {
        const dir = vRotate({ x: 1, y: 0 }, base + q * 90);
        let t: number;
        if (gapShape) t = exitDistance(g.at, dir, gapShape);
        else {
          const loc = vRotate({ x: 1, y: 0 }, base - g.rotation + q * 90);
          const tx = Math.abs(loc.x) > 1e-12 ? (g.size.x / 2 + gap) / Math.abs(loc.x) : Infinity;
          const ty = Math.abs(loc.y) > 1e-12 ? (g.size.y / 2 + gap) / Math.abs(loc.y) : Infinity;
          t = Math.min(tx, ty);
        }
        const probe = { x: g.at.x + dir.x * (t + SPOKE_PROBE), y: g.at.y + dir.y * (t + SPOKE_PROBE) };
        cand.push({ full: bar(g.at, dir, t + bridge, bridge), draw: bar(g.at, dir, t + Math.max(d, 0), bridge), probe, pad: k, dir, at: g.at, t, w: bridge });
      }
    });
    const boxes = cand.map((c) => bboxOf([c.full]));
    // 點不在某條路徑的外框盒內時，該路徑不影響奇偶，可略過
    const inside = (p: Vec2, paths: Path[], bb: { minX: number; minY: number; maxX: number; maxY: number }[]): boolean =>
      insidePaths(p, paths.filter((_, j) => { const b = bb[j]!; return p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY; }));
    const oboxes = open0.map((p) => bboxOf([p]));
    const fboxes = fill.map((p) => bboxOf([p]));
    const inOpen0 = (p: Vec2): boolean => inside(p, open0, oboxes);
    const inFill0 = (p: Vec2): boolean => inside(p, fill, fboxes);
    const reachesOpen = (c: Spoke): boolean => {
      for (let u = SPOKE_PROBE; u <= c.w + 1e-9; u += 0.002) {
        const p = { x: c.at.x + c.dir.x * (c.t + u), y: c.at.y + c.dir.y * (c.t + u) };
        if (!inFill0(p)) return false;
        if (inOpen0(p)) return true;
      }
      return false;
    };
    const supported = (c: Spoke): boolean =>
      cand.some((o, j) => {
        if (o.pad === c.pad) return false;
        const dot = o.dir.x * c.dir.x + o.dir.y * c.dir.y;
        if (dot > 0.99) return false;
        const b = boxes[j]!;
        if (c.probe.x < b.minX || c.probe.x > b.maxX || c.probe.y < b.minY || c.probe.y > b.maxY) return false;
        if (dot >= -0.99) {
          const s1 = o.dir.x * (c.at.y - o.at.y) - o.dir.y * (c.at.x - o.at.x);
          const s2 = o.dir.x * (c.probe.y - o.at.y) - o.dir.y * (c.probe.x - o.at.x);
          if (s1 * s2 > 0) return false;
        }
        return insidePaths(c.probe, [o.full]);
      });
    const spokes = cand.filter((c) => inOpen0(c.probe) || reachesOpen(c) || supported(c)).map((c) => c.draw);
    if (spokes.length) fill = geom.union(fill, geom.intersect(spokes, allowed, 'nonzero'));
    if (ctx.trace) src.push({ kind: 'stage', ref: 'spokes', polys: fill });
  }

  // 4. 最小寬度（網格的洞在內縮之後扣掉）
  fill = open(fill, hatch);
  if (ctx.trace) {
    src.push({ kind: 'stage', ref: 'open', polys: fill });
    ctx.trace(z.node, layer, src);
  }

  // 5. 熱焊盤的孔
  const tree = geom.booleanTree(holes.length ? 'difference' : 'union', fill, holes, 'nonzero');
  return { polys: tree, paths: fill };
}

/**
 * 覆銅外框圍出的區域：每個 polygon 自己以非零規則（淚滴的外框會自我交叉，重疊處 KiCad 照填，complex_hierarchy），
 * 多個 polygon 之間奇偶（後面的在前面裡面就是挖空）。
 */
function zoneRegion(geom: Geom, z: ZoneInfo): Path[] {
  return regionOf(geom, z.outline);
}

function regionOf(geom: Geom, rings: readonly Path[]): Path[] {
  let r: Path[] = [];
  for (const ring of rings) {
    const u = geom.union([ring], [], 'nonzero');
    r = r.length ? geom.xor(r, u, 'nonzero') : u;
  }
  return r;
}

/**
 * zone 在某一層的範圍（含修角）。同層、同網路、外框重疊的其他 zone：修角是對「兩者外框的聯集」做，再切回自己的外框，
 * 所以落在對方範圍裡的角不修（cm5 #8／#12：In3.Cu 上兩個重疊的 M2_3V3，重疊處的角都是尖的；同一個 zone 在 F.Cu 上照修）。
 */
function zoneArea(ctx: Ctx, z: ZoneInfo, layer: string): Path[] {
  let m = ctx.areas.get(z);
  if (!m) ctx.areas.set(z, (m = new Map()));
  const hit = m.get(layer);
  if (hit) return hit;
  const { geom, e } = ctx;
  let r: Path[];
  const { mode, radius } = z.smoothing;
  const smoothed = radius > 0 && (mode === 'chamfer' || mode === 'fillet');
  const same = smoothed && z.net ? ctx.zones.filter((o) => o !== z && !o.keepout && o.net === z.net && o.layers.includes(layer) && overlaps(o.bbox, z.bbox)) : [];
  if (!same.length) r = zoneRegion(geom, z);
  else {
    const own = regionOf(geom, z.raw);
    const u = geom.union(own, same.flatMap((o) => regionOf(geom, o.raw)), 'nonzero');
    r = geom.intersect(
      u.map((p) => smoothRing(p, mode, radius, e)),
      own,
      'nonzero',
    );
  }
  m.set(layer, r);
  return r;
}

/** 板框區域（Edge.Cuts 的封閉輪廓，奇偶規則），以 edge clearance 內縮。 */
function boardRegion(board: BoardShape, geom: Geom, edgeClr: number, e: number): Path[] | undefined {
  const loops = board.outline.filter((l) => l.length >= 3);
  if (!loops.length) return undefined;
  let r = geom.union(loops, [], 'evenodd');
  if (edgeClr > 0) r = geom.offset(r, -edgeClr, { joinType: 'round', arcTolerance: e });
  return r;
}

/** 所有 zone 節點（板上與封裝內），依檔案順序。 */
export function zoneNodes(root: SList): SList[] {
  const out: SList[] = [];
  for (const c of root.lists()) {
    if (c.head === 'zone') out.push(c);
    else if (c.head === 'footprint' || c.head === 'module') for (const z of c.children('zone')) out.push(z);
  }
  return out;
}

export interface FillOptions {
  /** 只填這些 zone（預設全部、不含規則區）。其他覆銅照樣參與挖空與連通。 */
  only?: readonly SList[];
  /** 除錯：每個覆銅層的挖空來源。 */
  trace?: (zone: SList, layer: string, knockouts: { kind: string; ref: string; polys: Path[] }[]) => void;
}

/**
 * 依 KiCad 10.0.8 的規則填充覆銅：回傳每個 zone、每層的填充多邊形（外框＋洞，孤島已依設定移除）。
 * 不改動文件；寫回用 `applyZoneFills`。
 */
export async function fillZones(root: SList, project: ZoneFillProject, opts: FillOptions = {}): Promise<ZoneFill[]> {
  const geom = await createGeom({ precision: 6 });
  const board = extractBoard(root);
  const e = project.rules.maxError;
  const netTable = new Map(board.nets.map((n) => [n.code, n.name] as const));
  const zones = zoneNodes(root).map((z, i) => readZone(z, i, board.copperLayers, e, netTable));
  const pads = board.footprints.flatMap((f) => f.pads.map(padInfo));
  const ctx: Ctx = {
    board,
    root,
    geom,
    project,
    e,
    pads,
    boardArea: boardRegion(board, geom, project.rules.edgeClearance, e),
    zones,
    copperItems: collectCopperItems(board, e, geom),
    filled: new Map(),
    areas: new Map(),
    trace: opts.trace,
  };
  const want = new Set(opts.only ?? []);
  const targets = zones.filter((z) => !z.keepout && z.outline.length && (!opts.only || want.has(z.node)));
  // 優先權高的先填（低的要用它的填充挖空）；結果仍依檔案順序
  // 優先度高的先填；同優先度時檔案裡後面的先填（它會挖掉前面不同網路的，lab16）
  const order = [...targets].sort((a, b) => b.priority - a.priority || b.index - a.index);
  const byZone = new Map<ZoneInfo, { layer: string; polys: FilledPolygon[] }[]>();
  for (const z of order) {
    const layers = z.layers.map((layer) => ({ layer, ...fillZoneLayer(ctx, z, layer) }));
    ctx.filled.set(z, new Map(layers.map((l) => [l.layer, l.paths] as const)));
    byZone.set(z, layers);
  }
  const raw = targets.map((z) => ({ z, layers: byZone.get(z)! }));
  removeIslands(ctx, raw);
  return raw.map(({ z, layers }) => ({
    zone: z.node,
    index: z.index,
    layers: layers.map((l) => ({ layer: l.layer, polys: l.polys, area: l.polys.reduce((s, p) => s + polyArea(p), 0) })),
  }));
}

// ───────────── 孤島 ─────────────

class DSU {
  private p: number[] = [];
  add(): number {
    this.p.push(this.p.length);
    return this.p.length - 1;
  }
  find(a: number): number {
    while (this.p[a] !== a) {
      this.p[a] = this.p[this.p[a]!]!;
      a = this.p[a]!;
    }
    return a;
  }
  union(a: number, b: number): void {
    const x = this.find(a);
    const y = this.find(b);
    if (x !== y) this.p[x] = y;
  }
}

const insidePoly = (p: Vec2, fp: FilledPolygon): boolean => insidePaths(p, [fp.outer, ...fp.holes]);

/** 焊盤上的取樣點：中心、外形頂點、中心到頂點的中點。 */
function padSamples(pp: PlacedPad): Vec2[] {
  const g = pp.geometry;
  const out: Vec2[] = [g.at];
  for (const poly of padOutline(g, 24))
    for (const q of poly) out.push(q, { x: (q.x + g.at.x) / 2, y: (q.y + g.at.y) / 2 }, { x: q.x * 0.9 + g.at.x * 0.1, y: q.y * 0.9 + g.at.y * 0.1 });
  return out;
}

/**
 * 填完全部覆銅後移除孤島：同網路的焊盤、走線、過孔、填充多邊形依幾何接觸連成群；
 * 群裡有焊盤的多邊形才算「連上」。一個覆銅層沒有任何一塊連上時全留（KiCad 10.0.8 實測）。
 */
function removeIslands(ctx: Ctx, raw: { z: ZoneInfo; layers: { layer: string; polys: FilledPolygon[] }[] }[]): void {
  const { board } = ctx;
  const nets = new Set(raw.filter((r) => r.z.net && r.z.islandMode !== 1).map((r) => r.z.net!));
  if (!nets.size) return;
  for (const net of nets) {
    const dsu = new DSU();
    const padNodes: { id: number; pi: PadInfo; samples?: Vec2[]; outline?: Vec2[][] }[] = [];
    for (const pi of ctx.pads) if (pi.pp.net === net && pi.copper) padNodes.push({ id: dsu.add(), pi });
    const tracks = board.tracks.filter((t) => t.net === net).map((t) => ({ id: dsu.add(), t }));
    const vias = board.vias.filter((v) => v.net === net).map((v) => ({ id: dsu.add(), v, layers: viaLayers(v, board.copperLayers) }));
    const polys: { id: number; layer: string; fp: FilledPolygon; bbox: BBox; zi: number; li: number; pi: number }[] = [];
    raw.forEach((r, zi) => {
      if (r.z.net !== net) return;
      r.layers.forEach((l, li) => l.polys.forEach((fp, pi) => polys.push({ id: dsu.add(), layer: l.layer, fp, bbox: bboxOf([fp.outer]), zi, li, pi })));
    });
    const anchorIds = new Set(padNodes.map((p) => p.id));
    const nearPt = (a: Vec2, b: Vec2, tol: number): boolean => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.hypot(a.x - b.x, a.y - b.y) <= tol;
    const segDist = (p: Vec2, a: Vec2, b: Vec2): number => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    };
    // 走線彼此、走線與過孔、走線與焊盤、過孔與焊盤
    for (let i = 0; i < tracks.length; i++) {
      const a = tracks[i]!.t;
      for (let j = i + 1; j < tracks.length; j++) {
        const b = tracks[j]!.t;
        if (a.layer !== b.layer) continue;
        const tol = Math.max(a.width, b.width) / 2;
        if (segDist(a.start, b.start, b.end) <= tol || segDist(a.end, b.start, b.end) <= tol || segDist(b.start, a.start, a.end) <= tol || segDist(b.end, a.start, a.end) <= tol) dsu.union(tracks[i]!.id, tracks[j]!.id);
      }
      for (const v of vias) if (v.layers.includes(a.layer) && (nearPt(a.start, v.v.at, v.v.size / 2) || nearPt(a.end, v.v.at, v.v.size / 2))) dsu.union(tracks[i]!.id, v.id);
      for (const p of padNodes) {
        if (!p.pi.pp.copperLayers.includes(a.layer)) continue;
        if (!overlaps(p.pi.bbox, { minX: Math.min(a.start.x, a.end.x), minY: Math.min(a.start.y, a.end.y), maxX: Math.max(a.start.x, a.end.x), maxY: Math.max(a.start.y, a.end.y) })) continue;
        // 走線碰到焊盤（端點在裡面，或穿過：lab3 cell2 的 B.Cu 走線從過孔穿過通孔焊盤）
        const outl = padOutline(p.pi.pp.geometry, 24);
        if (outl.some((o) => insidePaths(a.start, [o]) || insidePaths(a.end, [o]) || segmentPolygonDistance(a.start, a.end, o) <= a.width / 2)) dsu.union(tracks[i]!.id, p.id);
      }
    }
    for (const v of vias)
      for (const p of padNodes) {
        if (!overlaps(p.pi.bbox, { minX: v.v.at.x, minY: v.v.at.y, maxX: v.v.at.x, maxY: v.v.at.y })) continue;
        if (!v.layers.some((l) => p.pi.pp.copperLayers.includes(l))) continue;
        if (padOutline(p.pi.pp.geometry, 24).some((o) => insidePaths(v.v.at, [o]))) dsu.union(v.id, p.id);
      }
    // 填充多邊形與其他物件
    for (const P of polys) {
      for (const p of padNodes) {
        if (!p.pi.pp.copperLayers.includes(P.layer) || !overlaps(p.pi.bbox, P.bbox)) continue;
        p.samples ??= padSamples(p.pi.pp);
        if (p.samples.some((q) => insidePoly(q, P.fp))) {
          dsu.union(P.id, p.id);
          continue;
        }
        // 熱輻條只連到孔邊（通孔焊盤的中心、角落都不在填充裡）：填充的頂點落在焊盤銅上也算連上（tinytapeout J10.1）
        const pb = p.pi.pp.geometry;
        const ext = Math.max(pb.size.x, pb.size.y);
        const box = { minX: pb.at.x - ext, minY: pb.at.y - ext, maxX: pb.at.x + ext, maxY: pb.at.y + ext };
        p.outline ??= padOutline(pb, 24);
        const ol = p.outline;
        const hit = [P.fp.outer, ...P.fp.holes].some((ring) => ring.some((q) => q.x >= box.minX && q.x <= box.maxX && q.y >= box.minY && q.y <= box.maxY && ol.some((o) => insidePaths(q, [o]))));
        if (hit) dsu.union(P.id, p.id);
      }
      for (const t of tracks) {
        const a = t.t;
        if (a.layer !== P.layer) continue;
        const tb = { minX: Math.min(a.start.x, a.end.x), minY: Math.min(a.start.y, a.end.y), maxX: Math.max(a.start.x, a.end.x), maxY: Math.max(a.start.y, a.end.y) };
        if (!overlaps(tb, P.bbox)) continue;
        const len = Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y);
        const n = Math.min(64, Math.max(1, Math.ceil(len / 0.2)));
        for (let k = 0; k <= n; k++) {
          const q = { x: a.start.x + ((a.end.x - a.start.x) * k) / n, y: a.start.y + ((a.end.y - a.start.y) * k) / n };
          if (insidePoly(q, P.fp)) {
            dsu.union(P.id, t.id);
            break;
          }
        }
      }
      for (const v of vias) {
        if (!v.layers.includes(P.layer) || !overlaps({ minX: v.v.at.x, minY: v.v.at.y, maxX: v.v.at.x, maxY: v.v.at.y }, P.bbox, v.v.size / 2)) continue;
        const r = v.v.size / 2;
        const pts = [v.v.at, ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ x: v.v.at.x + r * 0.9 * Math.cos((k * Math.PI) / 4), y: v.v.at.y + r * 0.9 * Math.sin((k * Math.PI) / 4) }))];
        if (pts.some((q) => insidePoly(q, P.fp))) dsu.union(P.id, v.id);
      }
    }
    // 同層、不同覆銅的填充重疊
    for (let i = 0; i < polys.length; i++)
      for (let j = i + 1; j < polys.length; j++) {
        const A = polys[i]!;
        const B = polys[j]!;
        if (A.layer !== B.layer || A.zi === B.zi || !overlaps(A.bbox, B.bbox)) continue;
        if (dsu.find(A.id) === dsu.find(B.id)) continue;
        if (A.fp.outer.some((q) => insidePoly(q, B.fp)) || B.fp.outer.some((q) => insidePoly(q, A.fp))) {
          dsu.union(A.id, B.id);
          continue;
        }
        // 頂點都不在對方裡面時：兩塊只共用一段邊也算連上（openair #8／#10：低優先權的同網路覆銅被高的外框切開，
        // 切口正好是對方填充的邊；KiCad 留下高優先權那塊只碰到邊的小三角）。外擴 0.001 再看有沒有重疊
        const grown = ctx.geom.offset([A.fp.outer, ...A.fp.holes], 0.001, { joinType: 'miter' });
        const ov = ctx.geom.area(ctx.geom.intersect(grown, [B.fp.outer, ...B.fp.holes], 'evenodd'));
        if (Math.abs(ov) > 1e-9) dsu.union(A.id, B.id);
      }
    const anchoredRoots = new Set([...anchorIds].map((id) => dsu.find(id)));
    // 每個覆銅層：沒有一塊連上就全留；否則依模式刪
    const byLayer = new Map<string, typeof polys>();
    for (const P of polys) {
      const k = `${P.zi}/${P.li}`;
      let a = byLayer.get(k);
      if (!a) byLayer.set(k, (a = []));
      a.push(P);
    }
    for (const group of byLayer.values()) {
      const z = raw[group[0]!.zi]!.z;
      const ok = group.map((P) => anchoredRoots.has(dsu.find(P.id)));
      if (!ok.some(Boolean)) continue;
      const layer = raw[group[0]!.zi]!.layers[group[0]!.li]!;
      const drop = new Set<FilledPolygon>();
      group.forEach((P, i) => {
        if (ok[i]) return;
        if (z.islandMode === 2 && polyArea(P.fp) >= z.islandAreaMin) return;
        drop.add(P.fp);
      });
      if (drop.size) layer.polys = layer.polys.filter((p) => !drop.has(p));
    }
  }
}

// ───────────── 寫回 ─────────────

/**
 * 把洞接到外框，成為一條輪廓（KiCad 的 filled_polygon 只有一條 pts）：洞依最左點排序，
 * 從洞的最左點向左水平拉到目前輪廓最近的邊，來回各走一次。
 */
export function fracture(fp: FilledPolygon): Path {
  let ring = [...fp.outer];
  const holes = fp.holes
    .filter((h) => h.length >= 3)
    .map((h) => {
      let li = 0;
      for (let i = 1; i < h.length; i++) if (h[i]!.x < h[li]!.x || (h[i]!.x === h[li]!.x && h[i]!.y < h[li]!.y)) li = i;
      return { h, li };
    })
    .sort((a, b) => a.h[a.li]!.x - b.h[b.li]!.x || a.h[a.li]!.y - b.h[b.li]!.y);
  for (const { h, li } of holes) {
    const p = h[li]!;
    // 向左找最近的交點
    let best = -Infinity;
    let at = -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      if (a.y > p.y === b.y > p.y && a.y !== p.y && b.y !== p.y) continue;
      if (a.y === b.y) continue;
      if (Math.min(a.y, b.y) > p.y || Math.max(a.y, b.y) < p.y) continue;
      const x = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (x <= p.x && x > best) {
        best = x;
        at = i;
      }
    }
    if (at < 0) continue;
    const bridge = { x: best, y: p.y };
    const hole = [...h.slice(li), ...h.slice(0, li), p];
    ring = [...ring.slice(0, at + 1), bridge, ...hole, bridge, ...ring.slice(at + 1)];
  }
  return ring;
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** 移除 zone 的填充（Unfill）：刪掉 filled_polygon、把 `(fill yes …)` 的 yes 拿掉。 */
export function unfillZone(z: SList): void {
  while (z.removeChild('filled_polygon'));
  const f = z.child('fill');
  if (f) {
    const i = f.items.findIndex((a, k) => k > 0 && atomText(a as never) === 'yes');
    if (i > 0) f.items.splice(i, 1);
  }
}

/** 把填充結果寫進文件：每個 zone 的 filled_polygon 換成新的（KiCad 順序：layer 依 zone 的層、多邊形依結果）。 */
export function applyZoneFills(fills: readonly ZoneFill[]): void {
  for (const f of fills) {
    const z = f.zone;
    unfillZone(z);
    const fill = z.child('fill');
    if (fill) fill.items.splice(1, 0, sym('yes'));
    else z.set('fill', [sym('yes')], ['min_thickness', 'keepout', 'placement', 'filled_areas_thickness']);
    for (const l of f.layers)
      for (const p of l.polys) {
        const ring = fracture(p).map((q) => ({ x: round6(q.x), y: round6(q.y) }));
        if (ring.length < 3) continue;
        z.push(list('filled_polygon', list('layer', l.layer), makePts(ring)));
      }
  }
}
