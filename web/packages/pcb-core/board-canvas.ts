// 電路板畫布（D15-4）：把 `buildBoardScene` 的圖元編成「批次」——同一層、同一種畫法（填色／描邊、顏色、透明度、線寬）
// 而且落在同一個 10 mm 格子的圖元併成一條 Path2D，畫的時候只畫和視窗相交的批次。
// 文字（瀏覽器字型）逐一畫，螢幕上字高不到 `minTextPx` 的省略。
// 編譯是純函式（路徑用注入的 `PathSink`，測試用記錄器），可在 Node 驗證批次與順序。
import { padOutline, type BBox, type Vec2 } from '@webos/eda-core';
import { arcPoints, drawGalGrid, drawText, textCorners, type Prim, type View } from '@webos/fp-editor';

type TextPrim = Extract<Prim, { kind: 'text' }>;
type PadPrim = Extract<Prim, { kind: 'pad' }>;

/** Path2D 用到的子集（瀏覽器直接給 `new Path2D()`）。 */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean): void;
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect(x: number, y: number, w: number, h: number, r: number): void;
}

export interface PathBatch {
  kind: 'path';
  layer: string;
  color: string;
  alpha: number;
  /** true＝填色；false＝描邊（線寬 `width`，0 是一個螢幕像素的細線）。 */
  fill: boolean;
  width: number;
  box: BBox;
  path: PathSink;
  /** 併進來的圖元數。 */
  count: number;
}

export interface TextItem {
  kind: 'text';
  layer: string;
  prim: TextPrim;
  box: BBox;
}

export type DrawItem = PathBatch | TextItem;

export interface CompiledBoard {
  items: DrawItem[];
  /** 圖元總數（文字算一個）。 */
  prims: number;
}

const emptyBox = (): BBox => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const growBox = (b: BBox, x: number, y: number, r = 0): void => {
  if (x - r < b.minX) b.minX = x - r;
  if (y - r < b.minY) b.minY = y - r;
  if (x + r > b.maxX) b.maxX = x + r;
  if (y + r > b.maxY) b.maxY = y + r;
};
const mergeBox = (a: BBox, b: BBox): void => {
  if (b.minX < a.minX) a.minX = b.minX;
  if (b.minY < a.minY) a.minY = b.minY;
  if (b.maxX > a.maxX) a.maxX = b.maxX;
  if (b.maxY > a.maxY) a.maxY = b.maxY;
};
export const boxesIntersect = (a: BBox, b: BBox): boolean => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

/** 有號面積（y 向下的畫面座標：順時針為正）。 */
function signedArea(pts: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j]!.x - pts[i]!.x) * (pts[j]!.y + pts[i]!.y);
  return a / 2;
}

/**
 * 多個填色形狀併在一條路徑時，方向相反的兩個形狀重疊處在 nonzero 規則下會變成洞：
 * 單一外框的形狀（焊盤、覆銅填充——KiCad 的填充多邊形是把孔用零寬的橋接起來的一條外框）一律轉成同一個方向。
 */
function ring(path: PathSink, pts: readonly Vec2[], closed: boolean, orient: boolean, hole = false): void {
  if (pts.length === 0) return;
  // 洞（`holes`）轉成反方向：nonzero 規則下外框 +1、洞 −1，洞裡就不填
  const rev = orient && closed && (signedArea(pts) < 0) !== hole;
  const n = pts.length;
  const at = (i: number): Vec2 => pts[rev ? n - 1 - i : i]!;
  path.moveTo(at(0).x, at(0).y);
  for (let i = 1; i < n; i++) path.lineTo(at(i).x, at(i).y);
  if (closed) path.closePath();
}

const RIGHT_ANGLE = (deg: number): boolean => Math.abs(((deg % 90) + 90) % 90) < 1e-9;

/** 焊盤外形加到路徑（軸向的矩形、圓角矩形、橢圓用原生形狀，其餘用多邊形外框）。 */
function padShape(path: PathSink, g: PadPrim['geom'], box: BBox): void {
  const { at, size } = g;
  const r = Math.max(size.x, size.y) / 2;
  growBox(box, at.x, at.y, Math.hypot(size.x, size.y) / 2);
  if (g.shape === 'circle') {
    path.moveTo(at.x + r, at.y);
    path.arc(at.x, at.y, r, 0, Math.PI * 2);
    return;
  }
  if ((g.shape === 'rect' || g.shape === 'roundrect' || g.shape === 'oval') && RIGHT_ANGLE(g.rotation)) {
    const swap = Math.abs(((g.rotation % 180) + 180) % 180 - 90) < 1e-9;
    const w = swap ? size.y : size.x;
    const h = swap ? size.x : size.y;
    const x = at.x - w / 2;
    const y = at.y - h / 2;
    if (g.shape === 'rect') path.rect(x, y, w, h);
    else path.roundRect(x, y, w, h, g.shape === 'oval' ? Math.min(w, h) / 2 : (g.roundrectRatio ?? 0.25) * Math.min(w, h));
    return;
  }
  for (const poly of padOutline(g, 16)) ring(path, poly, true, true);
}

function textBox(p: TextPrim): BBox {
  const b = emptyBox();
  for (const q of textCorners(p.text, p.at.x, p.at.y, p.w, p.h, p.angle, p.justify, p.mirror)) growBox(b, q.x, q.y, p.thickness);
  return b;
}

/**
 * 編譯場景：圖元已依繪製順序排好（`buildBoardScene`）。相鄰、同層的圖元算一段；段內依「畫法＋格子」分批，
 * 批次依畫法第一次出現的順序排（同一段內不同畫法的先後照原本的順序）。
 */
export function compileBoard(prims: readonly Prim[], newPath: () => PathSink, tile = 10): CompiledBoard {
  const items: DrawItem[] = [];
  let runLayer: string | undefined;
  let styles: string[] = [];
  let batches = new Map<string, Map<string, PathBatch>>();
  let texts: TextItem[] = [];
  const flush = (): void => {
    for (const s of styles) for (const b of batches.get(s)!.values()) items.push(b);
    items.push(...texts);
    styles = [];
    batches = new Map();
    texts = [];
  };
  const batch = (layer: string, color: string, alpha: number, fill: boolean, width: number, cx: number, cy: number): PathBatch => {
    const style = `${fill ? 'F' : 'S'}${width}|${color}|${alpha}`;
    let byTile = batches.get(style);
    if (!byTile) {
      byTile = new Map();
      batches.set(style, byTile);
      styles.push(style);
    }
    const t = `${Math.floor(cx / tile)},${Math.floor(cy / tile)}`;
    let b = byTile.get(t);
    if (!b) {
      b = { kind: 'path', layer, color, alpha, fill, width, box: emptyBox(), path: newPath(), count: 0 };
      byTile.set(t, b);
    }
    b.count++;
    return b;
  };
  for (const p of prims) {
    if (p.layer !== runLayer) {
      flush();
      runLayer = p.layer;
    }
    const pb = emptyBox();
    switch (p.kind) {
      case 'text': {
        texts.push({ kind: 'text', layer: p.layer, prim: p, box: textBox(p) });
        continue;
      }
      case 'poly': {
        for (const q of p.pts) growBox(pb, q.x, q.y, p.width / 2);
        const cx = (pb.minX + pb.maxX) / 2;
        const cy = (pb.minY + pb.maxY) / 2;
        if (p.fill) {
          const b = batch(p.layer, p.color, p.alpha, true, 0, cx, cy);
          ring(b.path, p.pts, true, true);
          for (const h of p.holes ?? []) ring(b.path, h, true, true, true);
          mergeBox(b.box, pb);
        }
        if (p.width > 0 || !p.fill) {
          const b = batch(p.layer, p.color, p.alpha, false, p.width, cx, cy);
          ring(b.path, p.pts, p.closed, false);
          mergeBox(b.box, pb);
        }
        break;
      }
      case 'circle': {
        growBox(pb, p.c.x, p.c.y, p.r + p.width / 2);
        const add = (b: PathBatch): void => {
          b.path.moveTo(p.c.x + p.r, p.c.y);
          b.path.arc(p.c.x, p.c.y, p.r, 0, Math.PI * 2);
          mergeBox(b.box, pb);
        };
        if (p.fill) add(batch(p.layer, p.color, p.alpha, true, 0, p.c.x, p.c.y));
        if (p.width > 0 || !p.fill) add(batch(p.layer, p.color, p.alpha, false, p.width, p.c.x, p.c.y));
        break;
      }
      case 'arc': {
        const pts = arcPoints(p.arc.start, p.arc.mid, p.arc.end);
        for (const q of pts) growBox(pb, q.x, q.y, p.width / 2);
        const b = batch(p.layer, p.color, p.alpha, false, p.width, (pb.minX + pb.maxX) / 2, (pb.minY + pb.maxY) / 2);
        ring(b.path, pts, false, false);
        mergeBox(b.box, pb);
        break;
      }
      case 'pad': {
        const b = batch(p.layer, p.color, p.alpha, !p.sketch, 0, p.geom.at.x, p.geom.at.y);
        padShape(b.path, p.geom, pb);
        mergeBox(b.box, pb);
        break;
      }
      case 'hole': {
        const rot = (-p.angle * Math.PI) / 180;
        growBox(pb, p.at.x, p.at.y, Math.max(p.w, p.h) / 2);
        const add = (b: PathBatch): void => {
          b.path.moveTo(p.at.x + (p.w / 2) * Math.cos(rot), p.at.y + (p.w / 2) * Math.sin(rot));
          b.path.ellipse(p.at.x, p.at.y, p.w / 2, p.h / 2, rot, 0, Math.PI * 2);
          mergeBox(b.box, pb);
        };
        add(batch(p.layer, p.color, 1, true, 0, p.at.x, p.at.y));
        add(batch(`${p.layer}:ring`, p.ringColor, 1, false, 0, p.at.x, p.at.y));
        break;
      }
    }
  }
  flush();
  return { items, prims: prims.length };
}

export interface BoardDrawOptions {
  background: string;
  /** 格點（mm）與顏色；null＝不畫。KiCad 的 PCB 編輯器把格點畫在板子上面（rec-pcb 的截圖：覆銅上也看得到格點）。 */
  grid?: { step: number; color: string; origin?: Vec2; minSpacing?: number; style?: 'dots' | 'lines' | 'crosses'; thickness?: number } | null;
  /** 圖層的額外透明度（Inactive layer 的 Dim／Hide）；回傳 0 不畫。 */
  layerAlpha?: (layer: string) => number;
  /** 字高小於這個 CSS 像素就不畫（預設 1.5）。 */
  minTextPx?: number;
  /** 左右翻面檢視（View › Flip Board View）。 */
  flip?: boolean;
  /** Board Area Shadow：板框（Edge.Cuts）內的底色，畫在所有物件下面（奇偶規則，挖孔不塗）。 */
  boardArea?: { path: Path2D; color: string; alpha: number } | null;
  /** 畫在物件之上的暫時圖形（世界座標）。 */
  overlay?: (ctx: CanvasRenderingContext2D, scale: number) => void;
}

export interface DrawStats {
  batches: number;
  texts: number;
  ms: number;
}


/** 世界座標中看得到的範圍。 */
export function visibleBox(v: View, w: number, h: number): BBox {
  return { minX: v.cx - w / 2 / v.scale, maxX: v.cx + w / 2 / v.scale, minY: v.cy - h / 2 / v.scale, maxY: v.cy + h / 2 / v.scale };
}

/**
 * 畫編好的批次（目前的變換已是世界座標）。選取高亮與移動中的物件也用這個畫在 overlay 裡。
 * `stats` 給了就累計畫了幾個批次與文字。
 */
export function drawItems(
  ctx: CanvasRenderingContext2D,
  items: readonly DrawItem[],
  scale: number,
  vis?: BBox,
  layerAlpha?: (layer: string) => number,
  minTextPx = 1.5,
  stats?: DrawStats,
): void {
  const hair = 1 / scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const it of items) {
    if (vis && !boxesIntersect(it.box, vis)) continue;
    const la = layerAlpha ? layerAlpha(it.layer) : 1;
    if (la <= 0) continue;
    if (it.kind === 'text') {
      if (it.prim.h * scale < minTextPx) continue;
      ctx.globalAlpha = it.prim.alpha * la;
      // 翻面檢視時整個畫面左右鏡射，文字也跟著成反字（和 KiCad 的 Flip Board View 相同）
      drawText(ctx, it.prim);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (stats) stats.texts++;
      continue;
    }
    ctx.globalAlpha = it.alpha * la;
    const path = it.path as unknown as Path2D;
    if (it.fill) {
      ctx.fillStyle = it.color;
      ctx.fill(path);
    } else {
      ctx.strokeStyle = it.color;
      ctx.lineWidth = Math.max(it.width, hair);
      ctx.stroke(path);
    }
    if (stats) stats.batches++;
  }
  ctx.globalAlpha = 1;
}

export function drawBoard(ctx: CanvasRenderingContext2D, board: CompiledBoard, v: View, w: number, h: number, dpr: number, o: BoardDrawOptions): DrawStats {
  const t0 = performance.now();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = o.background;
  ctx.fillRect(0, 0, Math.round(w * dpr), Math.round(h * dpr));
  const flip = o.flip ? -1 : 1;
  // 格點畫在最底下：板子區域的陰影、覆銅與絲印都蓋在它上面（rec-pcb47 Lines 實測：格線經過覆銅處是 (94,124,166)＝
  // 格線色 (132,132,132) 被 α≈0.74 的覆銅蓋過；板子區域內是 (121,121,121)）
  if (o.grid) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ox = o.grid.origin?.x ?? 0;
    const oy = o.grid.origin?.y ?? 0;
    drawGalGrid(ctx, w, h, w / 2 + flip * (ox - v.cx) * v.scale, h / 2 + (oy - v.cy) * v.scale, o.grid.step * v.scale, o.grid.color, o.grid.minSpacing, { style: o.grid.style, thickness: o.grid.thickness });
  }
  // 世界 → 裝置像素：x' = dpr·(w/2 + flip·(x − cx)·s)
  ctx.setTransform(dpr * v.scale * flip, 0, 0, dpr * v.scale, dpr * (w / 2 - flip * v.cx * v.scale), dpr * (h / 2 - v.cy * v.scale));
  const vis = visibleBox(v, w, h);
  const minText = o.minTextPx ?? 1.5;
  const stats: DrawStats = { batches: 0, texts: 0, ms: 0 };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (o.boardArea) {
    ctx.globalAlpha = o.boardArea.alpha;
    ctx.fillStyle = o.boardArea.color;
    ctx.fill(o.boardArea.path, 'evenodd');
    ctx.globalAlpha = 1;
  }
  drawItems(ctx, board.items, v.scale, vis, o.layerAlpha, minText, stats);
  ctx.globalAlpha = 1;
  if (o.overlay) {
    ctx.setTransform(dpr * v.scale * flip, 0, 0, dpr * v.scale, dpr * (w / 2 - flip * v.cx * v.scale), dpr * (h / 2 - v.cy * v.scale));
    o.overlay(ctx, v.scale);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  stats.ms = performance.now() - t0;
  return stats;
}
