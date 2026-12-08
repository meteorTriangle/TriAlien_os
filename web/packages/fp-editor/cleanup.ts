// Tools › Cleanup Graphics…（D14-11，14-D）：行為以 KiCad 10.0.8 的錄製為準（rec-fpclean.sh：每次只勾一個選項，按
// Update Footprint 後存回板子讀檔；cl-redundant、cl-rects、cl-pads，結果與對話框清單都在 cleanup.test.ts 比對）。
//   Delete redundant graphics：零長度的線刪除（實測）；矩形／弧起終點重合、沒有頂點的多邊形也當零尺寸（推定）；
//     半徑 0 的圓不刪（實測）。同類、同層、同線寬、端點都在 0.005 mm 內的第二個以後刪除（實測一組重複的線；多邊形不比）。
//   Merge lines into rectangles：同層同線寬的水平／垂直線圍成的矩形 → 刪掉四條線，加一個不填滿的矩形（線型照上邊那條；實測）。
//   Merge overlapping graphics into pads：見檔尾。
// 清單順序：重複、零尺寸、矩形、焊盤。文字框不算（未錄製核對）。
import { SList, list, newUuid, padOutline, readPad as readPadShape, round6, sym, type Vec2 } from '@webos/eda-core';
import { arcCenter } from './saveorder';
import { padLocalPrimitive, polygonsOverlap, primitivePolygons } from './padedit';
import { readPad, writePad } from './padprops';

export type CleanupCode = 'null' | 'duplicate' | 'rect' | 'pad';
/** 清單上的說明文字（KiCad cleanup_item.cpp）。 */
export const CLEANUP_TEXT: Record<CleanupCode, string> = {
  null: 'Remove zero-size graphic',
  duplicate: 'Remove duplicated graphic',
  rect: 'Convert lines to rectangle',
  pad: 'Merge overlapping shapes into pad',
};

export interface CleanupOptions {
  mergeRects: boolean;
  deleteRedundant: boolean;
  /** Merge overlapping graphics into pads（rec-fpclean 的 cl-pads）。 */
  mergePads?: boolean;
}

export interface CleanupItem {
  code: CleanupCode;
  items: SList[];
}

type P = [number, number];
type Kind = 'segment' | 'rect' | 'circle' | 'arc' | 'poly' | 'bezier';
interface G {
  node: SList;
  kind: Kind;
  layer: string;
  width: number;
  start: P;
  end: P;
  center: P;
  pts: P[];
  deleted: boolean;
}

const KIND: Record<string, Kind> = { fp_line: 'segment', fp_rect: 'rect', fp_circle: 'circle', fp_arc: 'arc', fp_poly: 'poly', fp_curve: 'bezier' };
const EPS = 5000; // nm：BOARD_DESIGN_SETTINGS::m_MaxError 預設
const nm = (v: number): number => Math.round(v * 1e6);
const pt = (n: SList | undefined): P => [nm(n?.argNum(0) ?? 0), nm(n?.argNum(1) ?? 0)];
const same = (a: P, b: P): boolean => a[0] === b[0] && a[1] === b[1];
const equivalent = (a: P, b: P): boolean => Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;

function shapes(root: SList): G[] {
  const out: G[] = [];
  for (const n of root.lists()) {
    const kind = KIND[n.head];
    if (!kind) continue;
    const pts = (n.child('pts')?.lists() ?? []).filter((c) => c.head === 'xy').map(pt);
    const g: G = {
      node: n,
      kind,
      layer: n.text('layer') ?? '',
      width: nm(n.child('stroke')?.num('width', 0) ?? n.num('width', 0)),
      start: kind === 'circle' ? pt(n.child('center')) : kind === 'bezier' ? (pts[0] ?? [0, 0]) : pt(n.child('start')),
      end: kind === 'bezier' ? (pts[3] ?? [0, 0]) : pt(n.child('end')),
      center: kind === 'arc' ? arcCenter(n) : [0, 0],
      pts,
      deleted: false,
    };
    out.push(g);
  }
  return out;
}

function isNull(g: G): boolean {
  switch (g.kind) {
    case 'segment':
    case 'rect':
    case 'arc':
      return equivalent(g.start, g.end);
    case 'circle':
      // 實測（cl-redundant）：半徑 0 的圓沒有被當成零尺寸刪掉
      return false;
    case 'poly':
      return g.pts.length === 0;
    case 'bezier':
      // KiCad 先把貝茲曲線切成線段：只剩一點時等於一個點，兩點時看起終點
      return g.pts.every((p) => same(p, g.pts[0]!)) || equivalent(g.start, g.end) && g.pts.every((p) => equivalent(p, g.start));
  }
}

function areEquivalent(a: G, b: G): boolean {
  if (a.kind !== b.kind || a.layer !== b.layer || a.width !== b.width) return false;
  switch (a.kind) {
    case 'segment':
    case 'rect':
    case 'circle':
      return equivalent(a.start, b.start) && equivalent(a.end, b.end);
    case 'arc':
      return equivalent(a.center, b.center) && equivalent(a.start, b.start) && equivalent(a.end, b.end);
    case 'poly':
      return false;
    case 'bezier':
      return a.pts.length === b.pts.length && a.pts.every((p, i) => equivalent(p, b.pts[i]!));
  }
}

interface Side {
  start: P;
  end: P;
  g: G;
}

/**
 * 找出要清理的項目；`apply` 為 true 時直接改 `root`（刪節點、加矩形）。
 * 回傳的清單就是對話框「Changes To Be Applied」的內容。
 */
export function cleanupGraphics(root: SList, o: CleanupOptions, apply = false): CleanupItem[] {
  const gs = shapes(root);
  const items: CleanupItem[] = [];
  const remove = new Set<SList>();
  const add: SList[] = [];

  if (o.deleteRedundant) {
    gs.forEach((g, i) => {
      if (g.deleted) return;
      if (isNull(g)) {
        items.push({ code: 'null', items: [g.node] });
        remove.add(g.node);
        return;
      }
      for (const h of gs.slice(i + 1)) {
        if (h.deleted || !areEquivalent(g, h)) continue;
        items.push({ code: 'duplicate', items: [h.node] });
        h.deleted = true;
        remove.add(h.node);
      }
    });
  }

  if (o.mergeRects) {
    const sides: Side[] = [];
    const at = new Map<string, Side[]>();
    const key = (p: P): string => `${p[0]},${p[1]}`;
    for (const g of gs) {
      if (g.kind !== 'segment' || isNull(g)) continue;
      if (g.start[0] !== g.end[0] && g.start[1] !== g.end[1]) continue;
      let [s, e] = [g.start, g.end];
      if (s[0] > e[0] || s[1] > e[1]) [s, e] = [e, s];
      const side = { start: s, end: e, g };
      sides.push(side);
      const k = key(s);
      at.set(k, [...(at.get(k) ?? []), side]);
    }
    for (const side of sides) {
      if (side.g.deleted) continue;
      const viable = (c: Side): boolean => c.g.layer === side.g.layer && c.g.width === side.g.width && !c.g.deleted;
      let left: Side | undefined;
      let top: Side | undefined;
      if (side.start[0] === side.end[0]) {
        left = side;
        top = (at.get(key(left.start)) ?? []).find((c) => c !== left && viable(c));
      } else if (side.start[1] === side.end[1]) {
        top = side;
        left = (at.get(key(top.start)) ?? []).find((c) => c !== top && viable(c));
      }
      if (!top || !left) continue;
      const right = (at.get(key(top.end)) ?? []).find((c) => c !== top && c !== left && viable(c));
      const bottom = (at.get(key(left.end)) ?? []).find((c) => c !== top && c !== left && viable(c));
      if (!right || !bottom || !same(right.end, bottom.end)) continue;
      for (const s of [left, top, right, bottom]) {
        s.g.deleted = true;
        remove.add(s.g.node);
      }
      items.push({ code: 'rect', items: [left.g.node, top.g.node, right.g.node, bottom.g.node] });
      const stroke = top.g.node.child('stroke')?.clone() ?? list('stroke', list('width', 0), list('type', sym('default')));
      add.push(
        list(
          'fp_rect',
          list('start', round6(top.start[0] / 1e6), round6(top.start[1] / 1e6)),
          list('end', round6(bottom.end[0] / 1e6), round6(bottom.end[1] / 1e6)),
          stroke,
          list('fill', sym('no')),
          list('layer', top.g.layer),
          list('uuid', newUuid()),
        ),
      );
    }
  }

  if (o.mergePads) mergeIntoPads(root, gs, items, apply);

  if (apply && (remove.size || add.length)) {
    const kids = root.items;
    let last = -1;
    kids.forEach((k, i) => {
      if (k instanceof SList && KIND[k.head]) last = i;
    });
    const at = last >= 0 ? last + 1 : kids.length;
    kids.splice(at, 0, ...add);
    for (let i = kids.length - 1; i >= 0; i--) {
      const k = kids[i];
      if (k instanceof SList && remove.has(k)) kids.splice(i, 1);
    }
  }
  return items;
}

// ─── Merge overlapping graphics into pads ───
// 實測（rec-fpclean 的 cl-pads，KiCad 10.0.8）：
// - 銅層上的圖形和同層焊盤的銅箔有面積重疊，就把它換成焊盤本地座標的 gr_* 圖元加進焊盤；清單一筆是「圖形、焊盤」兩行；
// - 矩形焊盤變成方形錨點的自訂焊盤（尺寸不變）；圓角矩形變成圓形錨點（直徑＝短邊）的自訂焊盤，原外形換成一個 gr_poly；
//   原本的 spoke angle（圓角矩形 90°）和新形狀的預設不同時寫出來；
// - 圖形本身還留在封裝裡（存回板子的檔案裡 fp_rect 與 fp_line 都在）。
// 推定：圓形焊盤變成圓形錨點；橢圓與梯形也像圓角矩形一樣換成多邊形；倒角矩形不合併（沒有錄到它的外形怎麼轉）；
// 一個圖形碰到好幾個焊盤時只合進文件順序的第一個；Net Tie 群組裡的焊盤不合併。

const ARC_ERROR = 0.005;

/** 圓角的折線點（KiCad 的轉換實測：整圓切 N 段，N 由 0.005 mm 誤差決定；一個圓角內的中間點以 360/N 的間距對稱排在圓角中央，含兩端點）。 */
function cornerPoints(c: Vec2, r: number, from: number, sweep: number): Vec2[] {
  const at = (deg: number): Vec2 => ({ x: round6(c.x + r * Math.cos((deg * Math.PI) / 180)), y: round6(c.y + r * Math.sin((deg * Math.PI) / 180)) });
  if (r <= 0) return [at(from)];
  const half = (Math.acos(Math.max(-1, 1 - ARC_ERROR / r)) * 180) / Math.PI;
  const n = Math.max(8, Math.round(360 / (2 * half)));
  const step = 360 / n;
  const k = Math.max(0, Math.ceil(sweep / step - 1e-9) - 1);
  const mid = from + sweep / 2;
  const out = [at(from)];
  for (let j = 0; j < k; j++) out.push(at(mid + (j - (k - 1) / 2) * step));
  out.push(at(from + sweep));
  return out;
}

/** 圓角矩形（橢圓是圓角＝短邊一半）的外形，焊盤本地座標；從左上圓角的左端開始，畫面上順時針（cl-pads 的 gr_poly）。 */
function roundRectOutline(w: number, h: number, r: number): Vec2[] {
  const hw = w / 2;
  const hh = h / 2;
  const cx = hw - r;
  const cy = hh - r;
  const pts = [
    ...cornerPoints({ x: -cx, y: -cy }, r, 180, 90),
    ...cornerPoints({ x: cx, y: -cy }, r, 270, 90),
    ...cornerPoints({ x: cx, y: cy }, r, 0, 90),
    ...cornerPoints({ x: -cx, y: cy }, r, 90, 90),
  ];
  const out: Vec2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || q.x !== p.x || q.y !== p.y) out.push(p);
  }
  while (out.length > 1 && out[0]!.x === out[out.length - 1]!.x && out[0]!.y === out[out.length - 1]!.y) out.pop();
  return out;
}

const polyNode = (pts: readonly Vec2[]): SList => list('gr_poly', list('pts', ...pts.map((p) => list('xy', p.x, p.y))), list('width', 0), list('fill', sym('yes')));

/** 焊盤的銅層（`*.Cu`、`F&B.Cu` 展開成 F.Cu／B.Cu；內層不算）。 */
function padCopper(pad: SList): Set<string> {
  const out = new Set<string>();
  for (const l of (pad.child('layers')?.atoms() ?? []).map(String)) {
    if (l === '*.Cu' || l === 'F&B.Cu') {
      out.add('F.Cu');
      out.add('B.Cu');
    } else if (l === 'F.Cu' || l === 'B.Cu') out.add(l);
  }
  return out;
}

/** Net Tie 群組裡的焊盤編號。 */
function netTiePads(root: SList): Set<string> {
  const out = new Set<string>();
  for (const g of root.children('net_tie_pad_groups'))
    for (const a of g.items.slice(1)) for (const n of String(a).split(/[\s,]+/)) if (n) out.add(n);
  return out;
}

function mergeIntoPads(root: SList, gs: G[], items: CleanupItem[], apply: boolean): void {
  const tied = netTiePads(root);
  const pads = root
    .children('pad')
    .filter((p) => !tied.has(p.argText(0) ?? '') && p.argText(1) !== 'np_thru_hole' && p.argText(2) !== 'chamfered' && !(p.argText(2) === 'roundrect' && p.child('chamfer')))
    .map((node) => {
      const shape = readPadShape(node);
      const local = padOutline({ at: { x: 0, y: 0 }, rotation: 0, shape: shape.shape, size: shape.size, roundrectRatio: shape.roundrectRatio, rectDelta: shape.rectDelta, anchor: shape.anchor, primitives: shape.primitives });
      return { node, copper: padCopper(node), local };
    });
  const converted = new Set<SList>();
  for (const g of gs) {
    if (g.deleted || (g.layer !== 'F.Cu' && g.layer !== 'B.Cu') || g.kind === 'bezier') continue;
    for (const pad of pads) {
      if (!pad.copper.has(g.layer)) continue;
      const prim = padLocalPrimitive(g.node, pad.node);
      const polys = primitivePolygons(prim);
      if (!polys.some((p) => pad.local.some((q) => polygonsOverlap(p, q)))) continue;
      items.push({ code: 'pad', items: [g.node, pad.node] });
      if (apply) {
        if (!converted.has(pad.node)) {
          toCustom(pad.node);
          converted.add(pad.node);
        }
        (pad.node.child('primitives') ?? pad.node.set('primitives', [])).push(prim);
      }
      break;
    }
  }
}

/** 焊盤改成自訂形狀：矩形 → 方形錨點；其他 → 圓形錨點（直徑＝短邊），原外形變成 gr_poly。 */
function toCustom(node: SList): void {
  const p = readPad(node);
  if (p.shape === 'custom_circle' || p.shape === 'custom_rect') return;
  const outline: Vec2[] | null =
    p.shape === 'roundrect'
      ? roundRectOutline(p.sizeX, p.sizeY, p.rratio * Math.min(p.sizeX, p.sizeY))
      : p.shape === 'oval'
        ? roundRectOutline(p.sizeX, p.sizeY, Math.min(p.sizeX, p.sizeY) / 2)
        : p.shape === 'trapezoid'
          ? (padOutline({ at: { x: 0, y: 0 }, rotation: 0, shape: 'trapezoid', size: { x: p.sizeX, y: p.sizeY }, rectDelta: p.deltaAxis === 'x' ? { x: p.delta, y: 0 } : { x: 0, y: p.delta } })[0] ?? []).map((q) => ({ x: round6(q.x), y: round6(q.y) }))
          : null;
  const rect = p.shape === 'rect';
  const side = Math.min(p.sizeX, p.sizeY);
  const next = { ...p, shape: rect ? ('custom_rect' as const) : ('custom_circle' as const), ...(rect || p.shape === 'circle' ? {} : { sizeX: side, sizeY: side }), rratio: 0, chamferRatio: 0 };
  writePad(node, next);
  if (outline) (node.child('primitives') ?? node.set('primitives', [])).push(polyNode(outline));
}
