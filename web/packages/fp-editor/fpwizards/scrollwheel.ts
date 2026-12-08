// ScrollWheel（電容式滾輪）：規則由 KiCad 10.0.8 的輸出整理（14-E），沒有參考 KiCad 的精靈原始碼。
//
// 環帶 ri..ro 分成 steps 個電極；相鄰兩個電極之間有 2·bands − 1 條交錯的弧形梳齒，偶數環屬順時針側的電極、
// 往逆時針延伸，奇數環屬逆時針側的電極、往順時針延伸。梳齒末端是半徑 cr 的半圓，圓心離對面電極的中軸
// c = deadzone/2 + cr；第 k 環末端在中軸方向的距離 y_k 由 y_0 = √((ri+cr)² − c²) 到 y_N = √((ro−cr)² − c²) 等距，
// 該環半徑 R_k = √(c² + y_k²)、離中軸的角度 φ_k = atan2(c, y_k)。相鄰兩環的分界是過兩端點與「角度、半徑都取中間」
// 那一點的圓弧，兩端分別貼著兩邊梳齒末端半圓的內、外極點。
//
// 分界弧的半徑是兩端半徑的平均（圓心在原點附近那側）。
//
// 每個電極是一條外框：外圓弧、對面梳齒末端、分界弧、自己的梳齒末端……、內圓弧；每段弧切成 19 段折線
// （去掉自己的起點，見 outlinePoints），整條外框再以 Clipper2 往內縮 clearance/2（圓角），結果的每個多邊形是一個
// gr_poly。絲印把這些弧原樣畫出（full_silkscreen），但內圓弧的角度是 −(360° − 360°/steps)，而且每個電極畫
// bands − 1 次（KiCad 輸出就是如此）；不畫 full 時 edge_silkscreen 畫內外兩個 360° 圓弧；full 打開時 edge 沒有作用。
//
// 銅箔多邊形的頂點數與 KiCad 不同（KiCad 的多邊形運算多留幾個共線點），比對時只比外形（compare.ts 的
// customPadTol）：30 組參數裡 29 組差 < 0.5 µm；bands = 8 時梳齒重疊、外框自我相交，細頸處差 0.066 mm（D14-13）。
import { createGeom, type Geom, type Path } from '@webos/geom';
import { list, sym, type SList } from '@webos/eda-core';
import { type FootprintWizard, type XY, pf, r6 } from './framework';

const SEGS = 19;
const D2R = Math.PI / 180;

let geom: Geom | null = null;

/** 極座標（數學角度，度）→ KiCad 座標（y 向下）。 */
const polar = (deg: number, r: number): XY => [r * Math.cos(deg * D2R), -r * Math.sin(deg * D2R)];

/** 過三點的圓：圓心、半徑與從 a 經 m 到 b 的轉角（弧度，KiCad 座標裡的 atan2 方向）。 */
function circle3(a: XY, m: XY, b: XY): { c: XY; r: number; sweep: number } {
  const [x1, y1] = a;
  const [x2, y2] = m;
  const [x3, y3] = b;
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  const s1 = x1 * x1 + y1 * y1;
  const s2 = x2 * x2 + y2 * y2;
  const s3 = x3 * x3 + y3 * y3;
  const cx = (s1 * (y2 - y3) + s2 * (y3 - y1) + s3 * (y1 - y2)) / d;
  const cy = (s1 * (x3 - x2) + s2 * (x1 - x3) + s3 * (x2 - x1)) / d;
  const ang = (p: XY): number => Math.atan2(p[1] - cy, p[0] - cx);
  const norm = (t: number): number => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ta = ang(a);
  const toM = norm(ang(m) - ta);
  const toB = norm(ang(b) - ta);
  const sweep = toM <= toB ? toB : toB - 2 * Math.PI;
  return { c: [cx, cy], r: Math.hypot(x1 - cx, y1 - cy), sweep };
}

const rot = (p: XY, c: XY, t: number): XY => {
  const dx = p[0] - c[0];
  const dy = p[1] - c[1];
  return [c[0] + dx * Math.cos(t) - dy * Math.sin(t), c[1] + dx * Math.sin(t) + dy * Math.cos(t)];
};

/** 一段弧（起點、弧上一點、終點）。 */
interface Arc {
  s: XY;
  m: XY;
  e: XY;
}

/** 弧的折線（SEGS 段，含兩端）。 */
function arcPoints(a: Arc): XY[] {
  const { c, sweep } = circle3(a.s, a.m, a.e);
  const out: XY[] = [];
  for (let i = 0; i <= SEGS; i++) out.push(i === SEGS ? a.e : i === 0 ? a.s : rot(a.s, c, (sweep * i) / SEGS));
  return out;
}

/** 檔案裡的弧：精靈給圓心、起點與轉角（都截成 nm），KiCad 把起點繞圓心轉出終點與中點（四捨五入到 nm）。 */
function silkArc(a: Arc): [XY, XY, XY] {
  const { c, sweep } = circle3(a.s, a.m, a.e);
  const nm = (p: XY): XY => [Math.trunc(p[0] * 1e6), Math.trunc(p[1] * 1e6)];
  const s = nm(a.s);
  const cn = nm(c);
  const mm = (p: XY): XY => [Math.round(p[0]) / 1e6, Math.round(p[1]) / 1e6];
  return [mm(s), mm(rot(s, cn, sweep / 2)), mm(rot(s, cn, sweep))];
}

const reverse = (a: Arc): Arc => ({ s: a.e, m: a.m, e: a.s });

interface Geometry {
  n: number;
  sector: number;
  axis: (i: number) => number;
  R: number[];
  phi: number[];
  N: number;
  ri: number;
  ro: number;
  cr: number;
}

/** 分界弧：扇區（逆時針側電極的中軸 tA，順時針側 tB = tA − sector）裡第 k 與 k+1 環之間；起點在 tA 那端。 */
function boundary(g: Geometry, tA: number, k: number): Arc {
  const { R, phi, cr } = g;
  const tB = tA - g.sector;
  const [sa, sr] = k % 2 === 0 ? [tA - phi[k]!, R[k]! + cr] : [tA - phi[k + 1]!, R[k + 1]! - cr];
  const [ea, er] = k % 2 === 0 ? [tB + phi[k + 1]!, R[k + 1]! - cr] : [tB + phi[k]!, R[k]! + cr];
  // 過兩端點、半徑取兩端半徑平均的圓（圓心在靠原點那側），取短的那段弧
  const s = polar(sa, sr);
  const e = polar(ea, er);
  const r = (sr + er) / 2;
  const q: XY = [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2];
  const h = Math.hypot(e[0] - s[0], e[1] - s[1]) / 2;
  const nx = -(e[1] - s[1]) / (2 * h);
  const ny = (e[0] - s[0]) / (2 * h);
  const dd = Math.sqrt(Math.max(0, r * r - h * h));
  const c1: XY = [q[0] + nx * dd, q[1] + ny * dd];
  const c2: XY = [q[0] - nx * dd, q[1] - ny * dd];
  const c = Math.hypot(...c1) <= Math.hypot(...c2) ? c1 : c2;
  const l = Math.hypot(q[0] - c[0], q[1] - c[1]);
  return { s, m: [c[0] + (r * (q[0] - c[0])) / l, c[1] + (r * (q[1] - c[1])) / l], e };
}

/** 梳齒末端的半圓：圓心在 (t, R_k)，dir = +1 往逆時針凸、−1 往順時針凸；起點在內側極點。 */
function tip(g: Geometry, t: number, k: number, dir: 1 | -1): Arc {
  const { R, cr } = g;
  const c = polar(t, R[k]!);
  const tx = -Math.sin(t * D2R) * dir;
  const ty = -Math.cos(t * D2R) * dir;
  return { s: polar(t, R[k]! - cr), m: [c[0] + cr * tx, c[1] + cr * ty], e: polar(t, R[k]! + cr) };
}

const circArc = (t0: number, t1: number, r: number): Arc => ({ s: polar(t0, r), m: polar((t0 + t1) / 2, r), e: polar(t1, r) });

/** 外框上的一段弧：a 是弧本身的方向（與絲印相同），rev 表示外框沿反方向走。 */
interface Piece {
  a: Arc;
  rev: boolean;
}

/** 第 i 號電極（0 起算）的外框：外圓弧、順時針側扇區由外往內、內圓弧、逆時針側扇區由內往外。 */
function outline(g: Geometry, i: number): Piece[] {
  const { N, sector, phi } = g;
  const tA = g.axis(i);
  const tB = tA - sector;
  const tC = tA + sector;
  const out: Piece[] = [{ a: circArc(tC - phi[N]!, tA - phi[N]!, g.ro), rev: false }];
  // 順時針側的扇區：偶數環是對面電極的梳齒末端（內 → 外的弧，反著走），奇數環是自己的（外 → 內）
  for (let k = N; k >= 0; k--) {
    if (k % 2 === 0) out.push({ a: tip(g, tA - phi[k]!, k, 1), rev: true });
    else out.push({ a: reverse(tip(g, tB + phi[k]!, k, -1)), rev: false });
    if (k > 0) out.push({ a: boundary(g, tA, k - 1), rev: k % 2 === 1 });
  }
  out.push({ a: circArc(tC - phi[0]!, tA - phi[0]!, g.ri), rev: true });
  // 逆時針側的扇區：偶數環是自己的梳齒末端（內 → 外），奇數環是對面的（外 → 內的弧，反著走）
  for (let k = 0; k <= N; k++) {
    if (k % 2 === 0) out.push({ a: tip(g, tC - phi[k]!, k, 1), rev: false });
    else out.push({ a: reverse(tip(g, tA + phi[k]!, k, -1)), rev: true });
    if (k < N) out.push({ a: boundary(g, tC, k), rev: k % 2 === 1 });
  }
  return out;
}

/**
 * 外框的頂點：每段弧照自己的方向取 SEGS + 1 點、去掉自己的起點，再依走向排。反著走的弧接順著走的弧時，
 * 兩段都不含交點，外框在那裡直接連過去（KiCad 的輸出就是如此，內縮後梳齒根部的轉角形狀因此不同）。
 */
function outlinePoints(pieces: Piece[]): XY[] {
  const pts: XY[] = [];
  for (const { a, rev } of pieces) {
    const q = arcPoints(a).slice(1);
    if (rev) q.reverse();
    for (const p of q) {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-9) pts.push(p);
    }
  }
  return pts;
}

function geometry(n: number, bands: number, ro: number, ri: number, dz: number, cr: number): Geometry {
  const N = 2 * bands - 2;
  const c = dz / 2 + cr;
  const y0 = Math.sqrt((ri + cr) ** 2 - c * c);
  const yN = Math.sqrt((ro - cr) ** 2 - c * c);
  const R: number[] = [];
  const phi: number[] = [];
  for (let k = 0; k <= N; k++) {
    const y = y0 + ((yN - y0) * k) / N;
    R.push(Math.hypot(c, y));
    phi.push(Math.atan2(c, y) / D2R);
  }
  const sector = 360 / n;
  return { n, sector, axis: (i) => 90 + i * sector, R, phi, N, ri, ro, cr };
}

const P = 'Pads';

export const scrollWheelWizard: FootprintWizard = {
  name: 'ScrollWheel',
  description: 'Capacitive ScrollWheel wizard',
  params: [
    { page: P, name: 'steps', type: 'integer', value: '3' },
    { page: P, name: 'bands', type: 'integer', value: '4' },
    { page: P, name: 'outer_diameter', type: 'mm', value: '40' },
    { page: P, name: 'inner_diameter', type: 'mm', value: '12' },
    { page: P, name: 'deadzone', type: 'mm', value: '4' },
    { page: P, name: 'corner_radius', type: 'mm', value: '1' },
    { page: P, name: 'clearance', type: 'mm', value: '0.5' },
    { page: P, name: 'edge_silkscreen', type: 'bool', value: '1' },
    { page: P, name: 'full_silkscreen', type: 'bool', value: '1' },
  ],
  async prepare() {
    geom ??= await createGeom({ precision: 6 });
  },
  check(p) {
    const od = p.mm(P, 'outer_diameter');
    const id = p.mm(P, 'inner_diameter');
    p.min(P, 'steps', 2);
    p.min(P, 'bands', 2);
    p.max(P, 'outer_diameter', pf(id + 40), 'Electrode height must be less than 20mm');
    p.min(P, 'inner_diameter', pf(od - 40), 'Electrode height must be less than 20mm');
    p.min(P, 'outer_diameter', pf(id + 16), 'Electrode height must be at least 8mm');
    p.max(P, 'inner_diameter', pf(od - 16), 'Electrode height must be at least 8mm');
    p.min(P, 'clearance', pf(0.5));
  },
  value(p) {
    return `ScrollWheel-${String(p.mm(P, 'outer_diameter'))}x${String(p.mm(P, 'inner_diameter'))}mm`;
  },
  build(p, b) {
    if (!geom) throw new Error('ScrollWheel: call prepare() first (Clipper2 WASM)');
    const n = p.int(P, 'steps');
    const ro = p.mm(P, 'outer_diameter') / 2;
    const ri = p.mm(P, 'inner_diameter') / 2;
    const dz = p.mm(P, 'deadzone');
    const cl = p.mm(P, 'clearance');
    const g = geometry(n, p.int(P, 'bands'), ro, ri, dz, p.mm(P, 'corner_radius'));
    b.attr = ['smd'];
    b.reference.at = [0, -(ro + 1.95), 0];
    b.value.at = [0, -(ro + 0.65), 0];
    const rc = (ro + ri) / 2;
    for (let i = 0; i < n; i++) {
      const path: Path = outlinePoints(outline(g, i)).map(([x, y]) => ({ x, y }));
      const polys = geom.offset([path], -cl / 2, { joinType: 'round', arcTolerance: 0.005 });
      const at = polar(g.axis(i), rc);
      const ang = i * g.sector;
      const local = (q: { x: number; y: number }): XY => {
        // 存成焊盤座標（以焊盤為原點、轉回 0°）：KiCad 的 y 向下，焊盤轉 +ang 是畫面逆時針
        const dx = q.x - at[0];
        const dy = q.y - at[1];
        const t = ang * D2R;
        return [dx * Math.cos(t) - dy * Math.sin(t), dx * Math.sin(t) + dy * Math.cos(t)];
      };
      const prims: SList[] = polys.map((poly) =>
        list('gr_poly', list('pts', ...poly.map((q) => { const [x, y] = local(q); return list('xy', r6(x), r6(y)); })), list('width', 0), list('fill', sym('yes'))),
      );
      b.pad({
        number: String(i + 1),
        type: 'smd',
        shape: 'custom',
        at,
        angle: ang,
        size: [dz / 2, dz / 2],
        layers: ['F.Cu'],
        options: list('options', list('clearance', sym('outline')), list('anchor', sym('circle'))),
        primitives: prims,
        thermalAngle: null,
      });
    }
    const silk = (a: Arc): void => b.arc(...silkArc(a), 'F.SilkS', 0.15);
    if (p.bool(P, 'full_silkscreen')) {
      const { N, sector, phi } = g;
      for (let i = 0; i < n; i++) {
        const tA = g.axis(i);
        const tC = tA + sector;
        silk(circArc(tC - phi[N]!, tA - phi[N]!, ro));
        const t0 = tC - phi[0]!;
        for (let k = 1; k < p.int(P, 'bands'); k++) silk(circArc(t0, t0 - (360 - sector), ri));
        // 扇區（tC, tA）：tA 那側是順時針側
        for (let k = 0; k <= N; k++) {
          if (k % 2 === 0) silk(tip(g, tC - phi[k]!, k, 1));
          else silk(reverse(tip(g, tA + phi[k]!, k, -1)));
          if (k < N) silk(boundary(g, tC, k));
        }
      }
    } else if (p.bool(P, 'edge_silkscreen')) {
      for (const r of [ri, ro]) b.arc([0, r], [0, -r], [0, r], 'F.SilkS', 0.15);
    }
  },
};
