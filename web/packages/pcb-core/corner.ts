// 佈線的轉角模式（16-C，D16-3）：Track Corner Mode 45／90／Arc 45／Arc 90（Ctrl+W、Ctrl+Alt+W、Ctrl+Shift+W、Alt+W，
// Ctrl+/ 依序切換）。只看 KiCad 10.0.8 存下來的走線推定（rec-pcb61），沒有看原始碼。
// - 45°：兩段，一段直、一段斜（姿態決定先後，15-I 的 headPath）。
// - 90°：兩段水平／垂直。預設先走比較長的那個方向（a90 8/4 先水平、a90b 3/6 先垂直），/ 換成另一個方向（m90p）；
//   滑鼠先往哪個軸走就先走那個方向（m90t：先往下 2 mm → 先垂直）。
// - 弧形：同樣的兩段，轉角換成和兩段都相切的弧，切線長 T 取兩段中較短的那段（較短的段整段變成弧）：
//   半徑 R＝T／tan(轉角／2)，45° 轉角 R＝T／tan 22.5°（cyc：直 4、斜 5.657 → 從起點開始的弧，R 9.656854；
//   apad：直 13、斜 5.657 → 弧結束在終點，R 13.656854；a45c 直 7、斜 1.414），90° 轉角 R＝T（a90：8/4 → R 4、a90c 8/1 → R 1）。
// 存檔的弧是 (arc (start) (mid) (end) …)，mid 是弧的中點。
import { arcToPolyline, type Vec2 } from '@webos/eda-core';
import { headPath } from './route';

export type TrackCornerMode = 'mitred45' | 'mitred90' | 'rounded45' | 'rounded90';

/** 訊息面板 Corner Style 的文字（rec-pcb61 cyc-0～5、a45-mid、a90-mid）。 */
export const CORNER_TEXT: Record<TrackCornerMode, string> = {
  mitred45: '45-degree',
  rounded45: '45-degree rounded',
  mitred90: '90-degree',
  rounded90: '90-degree rounded',
};

/** Ctrl+/（Track Corner Mode Switch）的順序：45 → 弧 45 → 90 → 弧 90 → 45（rec-pcb61 cyc）。 */
export function nextCornerMode(m: TrackCornerMode): TrackCornerMode {
  const order: TrackCornerMode[] = ['mitred45', 'rounded45', 'mitred90', 'rounded90'];
  return order[(order.indexOf(m) + 1) % order.length]!;
}

export const is90 = (m: TrackCornerMode): boolean => m === 'mitred90' || m === 'rounded90';
export const isRounded = (m: TrackCornerMode): boolean => m === 'rounded45' || m === 'rounded90';

/** 線頭的一段：直線，或有 mid（弧的中點）的弧。 */
export interface HeadSeg {
  a: Vec2;
  b: Vec2;
  mid?: Vec2;
}

const EPS = 1e-9;
/** 取整到 nm（KiCad 的內部單位）。 */
const nm = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 1e6) / 1e6, y: Math.round(p.y * 1e6) / 1e6 });
const same = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

/** 90° 兩段（horizontalFirst：先水平），去掉零長度的段。 */
export function path90(a: Vec2, b: Vec2, horizontalFirst: boolean): Vec2[] {
  const c = horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  const out: Vec2[] = [a];
  for (const p of [c, b]) if (!same(p, out[out.length - 1]!)) out.push(p);
  return out;
}

/** 90° 預設先走的方向：比較長的那個軸（一樣長時先水平，推定）。 */
export function dominantHorizontal(a: Vec2, b: Vec2): boolean {
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
}

/**
 * 從 a 到 b 的兩段（還沒加弧）。45° 模式 diagonalFirst 是「先斜」；90° 模式 horizontalFirst 是「先水平」。
 */
export function cornerPath(a: Vec2, b: Vec2, mode: TrackCornerMode, posture: { diagonalFirst: boolean; horizontalFirst: boolean }): Vec2[] {
  return is90(mode) ? path90(a, b, posture.horizontalFirst) : headPath(a, b, posture.diagonalFirst);
}

/**
 * 弧形模式：每個轉角換成和前後兩段相切的弧，切線長取前後兩段中較短的（同一段兩頭都有轉角時各用一半，推定；
 * 錄到的線頭都只有一個轉角）。直線模式原樣轉成段。
 */
export function roundPath(pts: readonly Vec2[], rounded: boolean): HeadSeg[] {
  const segs: HeadSeg[] = [];
  if (pts.length < 2) return segs;
  if (!rounded || pts.length < 3) {
    for (let i = 1; i < pts.length; i++) segs.push({ a: pts[i - 1]!, b: pts[i]! });
    return segs;
  }
  const n = pts.length;
  const len = (i: number): number => Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
  // 每個轉角的切線長：兩邊的段，裡面的段（兩頭都有轉角）只能用一半
  const tan: number[] = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const l0 = i - 1 === 0 ? len(i - 1) : len(i - 1) / 2;
    const l1 = i + 1 === n - 1 ? len(i) : len(i) / 2;
    tan[i] = Math.min(l0, l1);
  }
  let cur = pts[0]!;
  for (let i = 1; i < n - 1; i++) {
    const p = pts[i - 1]!;
    const c = pts[i]!;
    const q = pts[i + 1]!;
    const l0 = Math.hypot(c.x - p.x, c.y - p.y);
    const l1 = Math.hypot(q.x - c.x, q.y - c.y);
    const u0 = { x: (c.x - p.x) / l0, y: (c.y - p.y) / l0 };
    const u1 = { x: (q.x - c.x) / l1, y: (q.y - c.y) / l1 };
    const cross = u0.x * u1.y - u0.y * u1.x;
    const t = tan[i]!;
    if (Math.abs(cross) < 1e-12 || t < EPS) {
      if (!same(cur, c)) segs.push({ a: cur, b: c });
      cur = c;
      continue;
    }
    // KiCad 的座標是整數 nm：弧的起點、終點先取整，圓心是兩點法線的交點（取整），半徑取到起點的距離，中點在兩端角度的
    // 一半（rec-pcb61 的 9 個弧有 8 個逐 nm 相同，apad 差 1 nm）
    const s = nm({ x: c.x - u0.x * t, y: c.y - u0.y * t });
    const e = nm({ x: c.x + u1.x * t, y: c.y + u1.y * t });
    const n0 = cross > 0 ? { x: -u0.y, y: u0.x } : { x: u0.y, y: -u0.x };
    const n1 = cross > 0 ? { x: -u1.y, y: u1.x } : { x: u1.y, y: -u1.x };
    // s + n0·k = e + n1·j
    const det = n0.x * -n1.y - n0.y * -n1.x;
    const k = ((e.x - s.x) * -n1.y - (e.y - s.y) * -n1.x) / det;
    const ctr = nm({ x: s.x + n0.x * k, y: s.y + n0.y * k });
    const r = Math.hypot(s.x - ctr.x, s.y - ctr.y);
    const a0 = Math.atan2(s.y - ctr.y, s.x - ctr.x);
    let d = Math.atan2(e.y - ctr.y, e.x - ctr.x) - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const mid = nm({ x: ctr.x + r * Math.cos(a0 + d / 2), y: ctr.y + r * Math.sin(a0 + d / 2) });
    if (!same(cur, s)) segs.push({ a: cur, b: s });
    segs.push({ a: s, b: e, mid });
    cur = e;
  }
  const last = pts[n - 1]!;
  if (!same(cur, last)) segs.push({ a: cur, b: last });
  return segs;
}

/** 線頭畫出來與檢查碰撞用的折線（弧用誤差 0.001 mm 的折線）。 */
export function segsPolyline(segs: readonly HeadSeg[], start: Vec2): Vec2[] {
  const out: Vec2[] = [start];
  for (const s of segs) {
    if (s.mid) out.push(...arcToPolyline({ start: s.a, mid: s.mid, end: s.b }, 0.001).slice(1));
    else out.push(s.b);
  }
  return out;
}
