// Tools › Cleanup Tracks & Vias…（16-G）：依 KiCad 10.0.8 的實測歸納（rec-pcb65 cl*、rec-pcb66，只看輸出與畫面）。
//
// 每一項都只動「合格」的物件（Filter items by net／net class／layer、Selected items only），但所有物件都算連接與碰撞。
// 執行順序（clall 的結果推出來的）：
//  1. 重複的走線（一定做，沒勾任何選項也有，cl0）：同層、同寬、兩端相同的兩段，刪掉檔案順序在前的那段（刪 …23、留 …34）
//  2. Delete redundant vias：同一個位置的兩個過孔，刪掉在前的（刪 …29、留 …36）
//  3. Delete tracks connecting different nets：和別的網路的銅（走線、過孔、焊盤）碰到的走線全部刪掉——先找出來再一起刪，
//     所以交叉的兩條都刪（clnets：N3、N4 交叉，N1 被 N2 的一段碰到）
//  4. Delete vias connected on only one layer：接到它的走線與焊盤只在一層（或沒有）（clone：N4 在走線中間的過孔）
//  5. Delete tracks fully inside pads：整段在同網路焊盤裡（clpads）
//  6. Merge co-linear tracks：端點上只有另一條同層、同寬、同網路、共線的走線（沒有焊盤、過孔）時合成一段，留後面那段的
//     uuid（clmerge：N1 三段合成 …34）；3. 刪掉的不參與（clall 的清單只有一組合併）
//  7. Delete tracks unconnected at one end：有一端沒有碰到任何銅（哪個網路都算：碰到 N1 的 N2 那段不算懸空，cldang），
//     或接到的物件不到兩個（整段在焊盤裡的那段，接著它的 N4 被短路刪掉後只剩焊盤，也刪了，rec-pcb66 clsd）的走線，
//     一輪一輪刪到沒有為止（clall：N1 剩下的兩段、N3 的 F 面一段與 B 面一段都刪了）
// Build Changes 只是預覽、不連鎖：重複與多餘的過孔當作已刪，其他標記的物件不再當候選（短路的 N1 那段不參與合併），但連接
// 還算它們（N3 的過孔不列「只接到一層」、懸空只列 N2 的短線，rec-pcb66 clscroll）；合併不套用（clmerge 的第二組列出
// …34 的 5 mm）。清單的順序：重複、多餘的過孔、合併、短路、焊盤裡、懸空、只接到一層的過孔（clscroll-s6）。
import { arcToPolyline, padContainsPoint, padOutline, pointInPolygon, pointSegmentDistance, segmentPolygonDistance, segmentSegmentDistance, type BoardShape, type PlacedPad, type SList, type Vec2 } from '@webos/eda-core';
import { unescapeNetName, viaSpan } from '@webos/pcb-core';
import type { RouteOps } from './route-tool';

export interface CleanupOptions {
  refillZones: boolean;
  /** Delete tracks connecting different nets */
  shorts: boolean;
  /** Delete redundant vias */
  redundantVias: boolean;
  /** Delete vias connected on only one layer */
  oneLayerVias: boolean;
  /** Merge co-linear tracks */
  merge: boolean;
  /** Delete tracks unconnected at one end */
  dangling: boolean;
  /** Delete tracks fully inside pads */
  insidePads: boolean;
  /** Filter items by net（null＝不篩選）。 */
  net: string | null;
  /** Filter items by net class。 */
  netclass: string | null;
  /** Filter items by layer。 */
  layer: string | null;
  selectedOnly: boolean;
}

/** KiCad 的預設：七個 Actions 都不勾、不篩選（rec-pcb65 cln）。 */
export const DEFAULT_CLEANUP: CleanupOptions = { refillZones: false, shorts: false, redundantVias: false, oneLayerVias: false, merge: false, dangling: false, insidePads: false, net: null, netclass: null, layer: null, selectedOnly: false };

/** 錄製腳本 opts 的九個 0/1：七個 Actions、Filter items by layer（下拉是預設的 F.Cu）、Selected items only。 */
export function cleanupOptionsFrom(f: readonly number[]): CleanupOptions {
  const b = (i: number): boolean => f[i] === 1;
  return { refillZones: b(0), shorts: b(1), redundantVias: b(2), oneLayerVias: b(3), merge: b(4), dangling: b(5), insidePads: b(6), net: null, netclass: null, layer: b(7) ? 'F.Cu' : null, selectedOnly: b(8) };
}

/** 清單的一組：標題與底下的物件說明（「Track [N1] on F.Cu, length 5.0000 mm」「Via [N3] on F.Cu - B.Cu」）。 */
export interface CleanupChange {
  title: string;
  items: string[];
}

export interface CleanupPlan {
  changes: CleanupChange[];
  /** 要刪的走線與過孔。 */
  remove: SList[];
  /** 合併後留下的走線的新兩端。 */
  edits: { node: SList; start: Vec2; end: Vec2 }[];
}

interface W {
  node: SList;
  via: boolean;
  arc: boolean;
  start: Vec2;
  end: Vec2;
  mid?: Vec2;
  width: number;
  layer: string;
  /** 過孔跨過的層（走線＝[layer]）。 */
  layers: string[];
  net: string;
  at: Vec2;
  size: number;
  /** 已刪（預覽時只有重複與多餘的過孔）：不算連接、不當候選。 */
  gone: boolean;
  /** 已標記要刪（預覽時）：不當候選，但還算連接。 */
  flag: boolean;
  ok: boolean;
  desc: string;
  moved: boolean;
}

const EPS = 1e-6;
const f4 = (v: number): string => v.toFixed(4);
const same = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) <= EPS;

function poly(w: W): Vec2[] {
  return w.arc && w.mid ? arcToPolyline({ start: w.start, mid: w.mid, end: w.end }, 0.001) : [w.start, w.end];
}

function polyLength(pts: readonly Vec2[]): number {
  let l = 0;
  for (let i = 0; i + 1 < pts.length; i++) l += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
  return l;
}

/** 點到走線中心線的距離。 */
function distTo(p: Vec2, w: W): number {
  const pts = poly(w);
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, pointSegmentDistance(p, pts[i]!, pts[i + 1]!));
  return d;
}

/** 兩條走線中心線的距離。 */
function trackTrackDist(a: W, b: W): number {
  const pa = poly(a);
  const pb = poly(b);
  let d = Infinity;
  for (let i = 0; i + 1 < pa.length; i++) for (let j = 0; j + 1 < pb.length; j++) d = Math.min(d, segmentSegmentDistance(pa[i]!, pa[i + 1]!, pb[j]!, pb[j + 1]!));
  return d;
}

function trackPadDist(t: W, p: PlacedPad): number {
  const pts = poly(t);
  let d = Infinity;
  for (const o of padOutline(p.geometry, 24)) for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, segmentPolygonDistance(pts[i]!, pts[i + 1]!, o));
  return d;
}

/** 物件的說明（KiCad 的 GetItemDescription）。 */
function describe(w: W): string {
  const net = w.net ? ` [${unescapeNetName(w.net)}]` : '';
  if (w.via) return `Via${net} on ${w.layers[0]} - ${w.layers[w.layers.length - 1]}`;
  return `Track${w.arc ? ' (arc)' : ''}${net} on ${w.layer}, length ${f4(polyLength(poly(w)))} mm`;
}

/**
 * 算出清理的內容（Build Changes 的清單與 Update PCB 要做的修改）。`selection`：Selected items only 用的選取；
 * `netclassOf`：Filter items by net class 用。
 */
export function cleanupPlan(board: BoardShape, opts: CleanupOptions, selection: readonly { node: SList }[] = [], netclassOf: (net: string) => string = () => 'Default', preview = false): CleanupPlan {
  const copper = board.copperLayers;
  const sel = new Set(selection.map((s) => s.node));
  const items: W[] = [...board.tracks, ...board.vias]
    .sort((a, b) => a.seq - b.seq)
    .map((x): W => {
      if ('at' in x) {
        const span = viaSpan(x, copper);
        return { node: x.node, via: true, arc: false, start: x.at, end: x.at, width: 0, layer: span[0] ?? '', layers: span, net: x.net ?? '', at: x.at, size: x.size, gone: false, flag: false, ok: true, desc: '', moved: false };
      }
      return { node: x.node, via: false, arc: x.kind === 'arc', start: { ...x.start }, end: { ...x.end }, mid: x.mid, width: x.width, layer: x.layer, layers: [x.layer], net: x.net ?? '', at: x.start, size: 0, gone: false, flag: false, ok: true, desc: '', moved: false };
    });
  for (const w of items) {
    w.desc = describe(w);
    w.ok =
      (!opts.selectedOnly || sel.has(w.node)) &&
      (opts.layer === null || w.layers.includes(opts.layer)) &&
      (opts.net === null || w.net === opts.net) &&
      (opts.netclass === null || netclassOf(w.net) === opts.netclass);
  }
  const pads = board.footprints.flatMap((f) => f.pads).filter((p) => p.copperLayers.length > 0);
  const tracks = (): W[] => items.filter((w) => !w.via && !w.gone);
  const vias = (): W[] => items.filter((w) => w.via && !w.gone);
  const zonesOn = (layer: string): Vec2[][] => board.zones.flatMap((z) => z.filled.filter((f) => f.layer === layer).map((f) => f.pts));

  const groups: Record<'dup' | 'via' | 'merge' | 'short' | 'one' | 'pad' | 'dang', CleanupChange[]> = { dup: [], via: [], merge: [], short: [], one: [], pad: [], dang: [] };
  const drop = (w: W, g: keyof typeof groups, title: string): void => {
    w.flag = true;
    if (!preview || g === 'dup' || g === 'via') w.gone = true;
    groups[g].push({ title, items: [w.desc] });
  };
  /** 可以當候選：合格、還沒刪也沒標記。 */
  const cand = (w: W): boolean => w.ok && !w.gone && !w.flag;

  // 1. 重複的走線
  const ts = tracks();
  for (let i = 0; i < ts.length; i++) {
    const a = ts[i]!;
    if (!cand(a)) continue;
    const twin = ts.slice(i + 1).some((b) => !b.gone && b.arc === a.arc && b.layer === a.layer && Math.abs(b.width - a.width) < EPS && ((same(a.start, b.start) && same(a.end, b.end)) || (same(a.start, b.end) && same(a.end, b.start))) && (!a.arc || !a.mid || !b.mid || same(a.mid, b.mid)));
    if (twin) drop(a, 'dup', 'Remove duplicate track');
  }
  // 2. 多餘的過孔：同位置
  if (opts.redundantVias) {
    const vs = vias();
    for (let i = 0; i < vs.length; i++) {
      const a = vs[i]!;
      if (cand(a) && vs.slice(i + 1).some((b) => !b.gone && same(a.at, b.at))) drop(a, 'via', 'Remove redundant via');
    }
  }
  // 3. 接到不同網路：先全部找出來再刪
  if (opts.shorts) {
    const hit = tracks().filter((t) => {
      if (!cand(t)) return false;
      for (const u of items) {
        if (u === t || u.gone || u.net === t.net) continue;
        if (u.via ? u.layers.includes(t.layer) && distTo(u.at, t) < u.size / 2 + t.width / 2 - EPS : u.layer === t.layer && trackTrackDist(t, u) < (t.width + u.width) / 2 - EPS) return true;
      }
      return pads.some((p) => (p.net ?? '') !== t.net && p.copperLayers.includes(t.layer) && trackPadDist(t, p) < t.width / 2 - EPS);
    });
    for (const t of hit) drop(t, 'short', 'Remove track shorting two nets');
  }
  // 4. 只接到一層的過孔（預覽時排在最後：連接要算懸空標記的走線）
  const oneLayer = (): void => {
    if (!opts.oneLayerVias) return;
    for (const v of vias()) {
      if (!cand(v)) continue;
      const layers = new Set<string>();
      for (const t of tracks()) if (v.layers.includes(t.layer) && distTo(v.at, t) <= v.size / 2 + t.width / 2) layers.add(t.layer);
      for (const p of pads) for (const l of p.copperLayers) if (v.layers.includes(l) && padContainsPoint(p.geometry, v.at, v.size / 2)) layers.add(l);
      for (const l of v.layers) if (zonesOn(l).some((z) => pointInPolygon(v.at, z))) layers.add(l);
      if (layers.size < 2) drop(v, 'one', 'Remove via connected on less than 2 layers');
    }
  };
  if (!preview) oneLayer();
  // 5. 整段在焊盤裡（同網路）
  if (opts.insidePads) {
    for (const t of tracks()) {
      if (!cand(t) || t.arc) continue;
      const r = t.width / 2;
      const inside = pads.some((p) => (p.net ?? '') === t.net && p.copperLayers.includes(t.layer) && [t.start, t.end].every((e) => [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].every(([dx, dy]) => padContainsPoint(p.geometry, { x: e.x + dx!, y: e.y + dy! }))));
      if (inside) drop(t, 'pad', 'Remove track inside pad');
    }
  }
  // 6. 共線合併：B 吸收 A（A 刪掉、B 的那一端換成 A 的另一端）
  if (opts.merge) {
    for (const a of tracks()) {
      if (!cand(a) || a.arc) continue;
      for (const which of ['start', 'end'] as const) {
        const e = a[which];
        const far = which === 'start' ? a.end : a.start;
        if (pads.some((p) => p.copperLayers.includes(a.layer) && padContainsPoint(p.geometry, e))) continue;
        if (vias().some((v) => v.layers.includes(a.layer) && Math.hypot(v.at.x - e.x, v.at.y - e.y) <= v.size / 2)) continue;
        const touching = tracks().filter((u) => u !== a && u.layer === a.layer && distTo(e, u) <= u.width / 2 + EPS);
        if (touching.length !== 1) continue;
        const b = touching[0]!;
        if (!cand(b) || b.arc || b.net !== a.net || Math.abs(b.width - a.width) > EPS) continue;
        const bw = same(b.start, e) ? 'start' : same(b.end, e) ? 'end' : null;
        if (!bw) continue;
        const bfar = bw === 'start' ? b.end : b.start;
        // 共線、而且在 e 的兩側
        const cross = (far.x - e.x) * (bfar.y - e.y) - (far.y - e.y) * (bfar.x - e.x);
        const dot = (far.x - e.x) * (bfar.x - e.x) + (far.y - e.y) * (bfar.y - e.y);
        if (Math.abs(cross) > EPS || dot >= 0) continue;
        groups.merge.push({ title: 'Merge co-linear tracks', items: [b.desc, a.desc] });
        if (preview) a.flag = true;
        else {
          b[bw] = { ...far };
          b.moved = true;
          a.gone = true;
        }
        break;
      }
    }
  }
  // 7. 懸空的走線：一輪一輪刪（預覽只看一輪）
  if (opts.dangling) {
    for (let changed = true; changed; ) {
      changed = false;
      for (const t of tracks()) {
        if (!cand(t)) continue;
        // 碰到端點的物件、接到這段的物件（別的走線的端點落在它上面也算）
        const at = (e: Vec2): object[] => [
          ...tracks().filter((u) => u !== t && u.layer === t.layer && distTo(e, u) <= u.width / 2 + EPS),
          ...vias().filter((v) => v.layers.includes(t.layer) && Math.hypot(v.at.x - e.x, v.at.y - e.y) <= v.size / 2),
          ...pads.filter((p) => p.copperLayers.includes(t.layer) && padContainsPoint(p.geometry, e)),
          ...board.zones.filter((z) => z.filled.some((f) => f.layer === t.layer && pointInPolygon(e, f.pts))),
        ];
        const a = at(t.start);
        const b = at(t.end);
        const linked = new Set<object>([...a, ...b]);
        for (const u of tracks()) if (u !== t && u.layer === t.layer && [u.start, u.end].some((e) => distTo(e, t) <= t.width / 2 + EPS)) linked.add(u);
        for (const v of vias()) if (v.layers.includes(t.layer) && distTo(v.at, t) <= t.width / 2 + EPS) linked.add(v);
        if (!a.length || !b.length || linked.size < 2) {
          drop(t, 'dang', 'Remove track not connected at both ends');
          changed = !preview;
        }
      }
    }
  }
  if (preview) oneLayer();
  return {
    changes: [...groups.dup, ...groups.via, ...groups.merge, ...groups.short, ...groups.pad, ...groups.dang, ...groups.one],
    remove: items.filter((w) => w.gone || w.flag).map((w) => w.node),
    edits: items.filter((w) => w.moved && !w.gone).map((w) => ({ node: w.node, start: w.start, end: w.end })),
  };
}

/** Update PCB：照 cleanupPlan 刪除與合併（要在交易裡呼叫）。 */
export function applyCleanupPlan(ops: RouteOps, plan: CleanupPlan): void {
  for (const e of plan.edits) {
    ops.setEnd(e.node, 'start', e.start);
    ops.setEnd(e.node, 'end', e.end);
  }
  for (const n of plan.remove) ops.remove(n);
}
