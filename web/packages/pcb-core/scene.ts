// 電路板的繪製場景（D15-1，15-B）：封裝沿用封裝編輯器的場景（`buildScene` 加上 `place`），再加上走線、過孔、覆銅、
// 板上圖形、作用層的間距外框、焊盤編號與網路名稱、封裝原點、飛線。座標為板座標（mm，Y 向下）。
// 外觀依 KiCad 10.0.8 的 rec-pcb3 近照（closeup 板）：作用中的銅層畫在最上面；換到 B.Cu 時通孔焊盤、通孔過孔改成 B.Cu 的顏色；
// 間距外框只畫在作用層的焊盤與過孔；盲孔／微孔外圈用作用層（不在範圍內時用最上層）的顏色，裡面白圈隔開、上下半是兩端層的顏色；
// 覆銅是半透明填充加 45° 的短斜線邊（hatch edge）；飛線是細的青色線，畫在所有東西上面。
import { arcBBox, buildPcbConnectivity, list, readGraphic, unescapeLabel, padOutline, pointInPolygon, type BBox, type BoardShape, type FootprintShape, type PadGeometry, type PlacedFootprint, type SList, type Vec2, type Via } from '@webos/eda-core';
import { barcodePrims, readBarcode } from './barcode';
import { dimensionNodes } from './dimension';
import { readTable, tablePrims } from './table';
import { buildScene, boardPalette, copperBeyondHole, padNumberSize, parseBoardColor, type BoardPalette, type LayerColor, type Prim, type Scene } from '@webos/fp-editor';

/** 電路板用的色盤：封裝編輯器的色盤加上內層銅、飛線、過孔孔、網路名稱。 */
export interface PcbPalette extends BoardPalette {
  ratsnest: LayerColor;
  viaHole: LayerColor;
  padNetNames: LayerColor;
  trackNetNames: LayerColor;
  /** 板上的點（`(point …)`，15-D）。 */
  points: LayerColor;
}

export function pcbPalette(board: Record<string, unknown> | undefined): PcbPalette {
  const base = boardPalette(board);
  const b = (board ?? {}) as Record<string, unknown>;
  const copper = (b.copper ?? {}) as Record<string, unknown>;
  const layers = { ...base.layers };
  for (let i = 1; i <= 30; i++) layers[`In${i}.Cu`] = parseBoardColor(copper[`in${i}`]) ?? base.innerCopper;
  const get = (k: string, d: LayerColor): LayerColor => parseBoardColor(b[k]) ?? d;
  return {
    ...base,
    layers,
    ratsnest: get('ratsnest', { hex: '#00f8ff', alpha: 0.349 }),
    viaHole: get('via_hole', { hex: '#e3b72e', alpha: 1 }),
    padNetNames: get('pad_net_names', { hex: '#ffffff', alpha: 0.9 }),
    trackNetNames: get('track_net_names', { hex: '#ffffff', alpha: 0.7 }),
    points: get('points', { hex: '#ff26e2', alpha: 1 }),
  };
}

const isInner = (l: string): boolean => /^In\d+\.Cu$/.test(l);
const innerNo = (l: string): number => Number(l.slice(2, -3));

/** 板上各層由下而上的順序（未含作用層的調整）。內層在背面與正面之間，In1 最靠近正面。 */
export function boardDrawOrder(copperLayers: readonly string[]): string[] {
  const inner = copperLayers.filter(isInner).sort((a, b) => innerNo(b) - innerNo(a));
  const user = Array.from({ length: 45 }, (_, i) => `User.${45 - i}`);
  return [...user, 'Margin', 'Edge.Cuts', 'Eco2.User', 'Eco1.User', 'Cmts.User', 'Dwgs.User', 'B.CrtYd', 'B.Fab', 'B.Adhes', 'B.Paste', 'B.Mask', 'B.SilkS', 'B.Cu', ...inner, 'F.CrtYd', 'F.Fab', 'F.Adhes', 'F.Paste', 'F.Mask', 'F.Cu', 'F.SilkS'];
}

/** Appearance 的 Objects 分頁（KiCad 10.0.8 的 rec-pcb：Zones 預設 60%，其餘 100%）。 */
export interface BoardObjects {
  tracks: number;
  vias: number;
  pads: number;
  zones: number;
  shapes: number;
  footprintsFront: boolean;
  footprintsBack: boolean;
  values: boolean;
  references: boolean;
  footprintText: boolean;
  ratsnest: boolean;
  anchors: boolean;
}

export const DEFAULT_OBJECTS: BoardObjects = { tracks: 1, vias: 1, pads: 1, zones: 0.6, shapes: 1, footprintsFront: true, footprintsBack: true, values: true, references: true, footprintText: true, ratsnest: true, anchors: true };

export interface BoardSceneOptions {
  palette: PcbPalette;
  /** 作用中的層（工具列的層下拉）：銅層畫在最上面，通孔與過孔用它的顏色，間距外框畫在這一層。 */
  activeLayer?: string;
  layerVisible?: (layer: string) => boolean;
  objects?: Partial<BoardObjects>;
  /** 焊盤編號（Display Options › Show pad numbers，預設是）。 */
  padNumbers?: boolean;
  /** 焊盤上的網路名稱（Net names 的 pads 部分，預設是）。 */
  padNetNames?: boolean;
  /** 焊盤的間距外框（Show pad clearance，預設是；rec-pcb3 close-fit 的 P2 焊盤有細外框）。 */
  padClearance?: boolean;
  /**
   * 過孔的間距外框：跟著 Show track clearance（預設 Show when routing），平常不畫
   * （rec-pcb3 close-fit：過孔外沒有間距圓）。
   */
  viaClearance?: boolean;
  /** 沒有自己的間距時用的間距（mm）：網路類別 Default 的 Clearance，預設 0.2。 */
  clearance?: number;
  /** 板子的阻焊擴張與錫膏邊距（`(setup (pad_to_mask_clearance …) (pad_to_paste_clearance …))`，見 `boardMargins`）。 */
  maskMargin?: number;
  pasteMargin?: number;
  /** 展開封裝文字的 `${REFERENCE}` 等變數（板上顯示與繪圖輸出都展開，預設是）。 */
  expandTextVars?: boolean;
  /** 板檔的根節點：板上的文字方塊（`gr_text_box`）從這裡取。 */
  root?: SList;
  /** 文字變數（`boardTextVars`）；沒給時從 `root` 的標題欄算。 */
  textVars?: ReadonlyMap<string, string>;
  /** 這個網路的飛線要不要畫（Appearance › Nets 的眼睛）；沒給＝全部畫。 */
  ratsnestNet?: (net: string) => boolean;
}

/**
 * 板上文字可用的變數：標題欄（`${TITLE}`、`${ISSUE_DATE}`、`${REVISION}`、`${COMPANY}`、`${COMMENT1..9}`）
 * 加上專案的文字變數（`.kicad_pro` 的 `text_variables`，同名時專案優先）。
 * jetson 板 F.Mask 的 "Rev. ${REVISION}" 由 kicad-cli 輸出成 "Rev. 1.1.0"（標題欄 rev）。
 */
export function boardTextVars(root: SList | undefined, project?: Record<string, string>): Map<string, string> {
  const m = new Map<string, string>();
  const tb = root?.child('title_block');
  if (tb) {
    const put = (k: string, v: string | undefined) => v !== undefined && m.set(k, v);
    put('TITLE', tb.text('title'));
    put('ISSUE_DATE', tb.text('date'));
    put('REVISION', tb.text('rev'));
    put('COMPANY', tb.text('company'));
    for (const c of tb.children('comment')) put(`COMMENT${c.argNum(0)}`, c.argText(1));
  }
  for (const [k, v] of Object.entries(project ?? {})) m.set(k.toUpperCase(), v);
  return m;
}

/** 板檔 `setup` 裡的阻焊擴張、錫膏邊距（沒寫是 0）。 */
export function boardMargins(root: SList): { maskMargin: number; pasteMargin: number } {
  const setup = root.child('setup');
  return { maskMargin: setup?.child('pad_to_mask_clearance')?.argNum(0) ?? 0, pasteMargin: setup?.child('pad_to_paste_clearance')?.argNum(0) ?? 0 };
}

export interface BoardScene extends Scene {
  /** 未佈線的連線數（訊息面板的 Unrouted）。 */
  unrouted: number;
}

/** 孔、過孔、焊盤編號、飛線在所有層之上。 */
const TOP = 1e6;

export function buildBoardScene(board: BoardShape, o: BoardSceneOptions): BoardScene {
  const pal = o.palette;
  const textVars = o.textVars ?? boardTextVars(o.root);
  const vis = (l: string): boolean => o.layerVisible?.(l) ?? true;
  const obj = { ...DEFAULT_OBJECTS, ...o.objects };
  const active = o.activeLayer ?? 'F.Cu';
  const order = boardDrawOrder(board.copperLayers);
  if (active.endsWith('.Cu') && active !== 'F.Cu') {
    const i = order.indexOf(active);
    if (i >= 0) order.splice(i, 1);
    order.push(active);
  }
  const z = new Map(order.map((l, i) => [l, i]));
  const zOf = (layer: string): number => z.get(layer) ?? 0;
  const col = (l: string): LayerColor => pal.layers[l] ?? { hex: '#c2c2c2', alpha: 1 };
  const paint = (c: LayerColor, a = 1): { color: string; alpha: number } => ({ color: c.hex, alpha: c.alpha * a });
  const showClearance = o.padClearance ?? true;
  const dfltClearance = o.clearance ?? 0.2;
  const flash = new FlashIndex(board);

  const prims: (Prim & { z: number; seq: number })[] = [];
  let seq = 0;
  const push = (p: Prim, zz?: number): void => void prims.push({ ...p, z: zz ?? zOf(p.layer), seq: seq++ });
  const bb: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const grow = (b: BBox | undefined): void => {
    if (!b) return;
    bb.minX = Math.min(bb.minX, b.minX);
    bb.minY = Math.min(bb.minY, b.minY);
    bb.maxX = Math.max(bb.maxX, b.maxX);
    bb.maxY = Math.max(bb.maxY, b.maxY);
  };

  // 覆銅：填充在同層所有物件之下；外框與斜線邊。規則區（keepout）沒有填充，只畫外框與斜線邊
  // （rec-pcb36：多通道的 auto-placement 規則區是 hatch none，KiCad 畫成各層顏色的細外框，可以點選）
  for (const zn of board.zones) {
    for (const f of zn.keepout ? [] : zn.filled) {
      if (!vis(f.layer) || f.pts.length < 3) continue;
      push({ kind: 'poly', layer: f.layer, ...paint(col(f.layer), obj.zones), pts: f.pts, width: 0, fill: true, closed: true, node: zn.node }, zOf(f.layer) - 0.4);
    }
    if (zn.outline.length < 3) continue;
    const hatch = zn.node.child('hatch');
    const style = hatch?.argText(0) ?? 'edge';
    const pitch = hatch?.argNum(1) || 0.5;
    const lines = style === 'none' ? [] : zoneHatch(zn.outline, pitch, style === 'full');
    for (const l of zn.layers) {
      if (!vis(l)) continue;
      push({ kind: 'poly', layer: l, ...paint(col(l)), pts: zn.outline, width: 0, fill: false, closed: true, node: zn.node }, zOf(l) - 0.3);
      for (const seg of lines) push({ kind: 'poly', layer: l, ...paint(col(l)), pts: seg, width: 0, fill: false, closed: false, node: zn.node }, zOf(l) - 0.3);
    }
    for (const p of zn.outline) grow({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y });
  }

  // 封裝
  for (const fp of board.footprints) {
    if (fp.flipped ? !obj.footprintsBack : !obj.footprintsFront) continue;
    const sc = buildScene(fp.shape, {
      palette: pal,
      layerVisible: (l) => l !== 'Inner' && vis(l),
      showPadNumbers: false,
      showReferences: obj.references,
      showValues: obj.values,
      showFootprintText: obj.footprintText,
      innerCopper: true,
      textVars,
      expandTextVars: o.expandTextVars ?? true,
      maskMargin: o.maskMargin,
      pasteMargin: o.pasteMargin,
      place: { at: fp.at, angle: fp.angle },
    });
    for (const p of sc.prims) {
      if (p.kind === 'hole') push(p, TOP);
      else if (p.kind === 'pad') {
        if (p.layer.endsWith('.Cu') && !flash.pad(fp, p.pad, p.layer)) continue;
        push({ ...p, alpha: p.alpha * obj.pads });
      }
      else if (p.kind === 'text') push(keepUpright(p));
      else push(p);
    }
    grow(sc.bbox);
    padExtras(fp);
    if (obj.anchors) {
      // 錨點十字 0.4 mm 寬（rec-pcb3 close-fit：Z 7.91 時 11 px）
      const s = 0.2;
      const a = paint(pal.anchor);
      push({ kind: 'poly', layer: 'anchor', ...a, pts: [{ x: fp.at.x - s, y: fp.at.y }, { x: fp.at.x + s, y: fp.at.y }], width: 0, fill: false, closed: false, node: fp.shape.node }, TOP + 1);
      push({ kind: 'poly', layer: 'anchor', ...a, pts: [{ x: fp.at.x, y: fp.at.y - s }, { x: fp.at.x, y: fp.at.y + s }], width: 0, fill: false, closed: false, node: fp.shape.node }, TOP + 1);
    }
  }

  function padExtras(fp: PlacedFootprint): void {
    for (const pp of fp.pads) {
      const { pad, geometry: geom, copperLayers: copper } = pp;
      // 內層：通孔焊盤在每個內層的形狀（正面、背面由 buildScene 畫）；沒有比孔大的非鍍通孔沒有銅
      const noCopper = pad.type === 'np_thru_hole' && !copperBeyondHole(pad);
      for (const l of copper) if (isInner(l) && vis(l) && !noCopper && flash.pad(fp, pad, l)) push({ kind: 'pad', layer: l, ...paint(col(l), obj.pads), geom, sketch: false, pad, node: pad.node });
      // 作用層的間距外框
      if (showClearance && copper.includes(active) && vis(active) && !noCopper && flash.pad(fp, pad, active)) {
        const clr = pad.node.child('clearance')?.argNum(0) ?? dfltClearance;
        if (clr > 0) for (const ring of padOutline(inflate(geom, clr), 32)) push({ kind: 'poly', layer: active, ...paint(col(active)), pts: ring, width: 0, fill: false, closed: true, node: pad.node }, zOf(active) + 0.2);
      }
      // 焊盤編號與網路名稱：有網路時編號在上、名稱在下（rec-pcb3：P2 的 1／N3）
      if (pad.type === 'np_thru_hole' || copper.length === 0) continue;
      const showNum = (o.padNumbers ?? true) && pad.number !== '';
      const net = (o.padNetNames ?? true) && pp.net ? displayNetName(pp.net) : '';
      if (!showNum && !net) continue;
      const size = padNumberSize(pad);
      if (size <= 0) continue;
      const along = pad.size.y > pad.size.x * 1.0001;
      const angle = upright(geom.rotation + (along ? 90 : 0));
      const long = Math.max(pad.size.x, pad.size.y);
      const text = (t: string, at: Vec2, h: number, c: LayerColor): void =>
        push({ kind: 'text', layer: 'padnum', ...paint(c), text: t, at, angle, w: h, h, thickness: h * 0.15, bold: false, italic: false, mirror: false, justify: [], knockout: false, node: pad.node }, TOP + 1);
      const c = geom.at;
      if (showNum && net) {
        const h = size * 0.45;
        const up = rotate({ x: 0, y: -h * 0.6 }, angle);
        text(pad.number, { x: c.x + up.x, y: c.y + up.y }, h, pal.padNumber);
        text(net, { x: c.x - up.x, y: c.y - up.y }, Math.min(h, (long * 0.85) / net.length), pal.padNetNames);
      } else if (showNum) text(pad.number, c, size * 0.75, pal.padNumber);
      else text(net, c, Math.min(size * 0.5, (long * 0.85) / net.length), pal.padNetNames);
    }
  }

  // 板上圖形與文字（`gr_*`）：借用封裝場景（虛擬封裝在原點、角度 0）
  // 標註（15-D）：線段與文字照 dimension.ts 的規則展開成 gr_line／gr_text
  // 展開出來的節點對回標註本身（選取、高亮以標註為單位）
  const dimOwner = new Map<SList, SList>();
  const dimGraphics = (o.root?.children('dimension') ?? [])
    .flatMap((d) => dimensionNodes(d).map((n) => (dimOwner.set(n, d), n)))
    .map((n) => readGraphic(n))
    .filter((g): g is NonNullable<typeof g> => !!g);
  const pseudo: FootprintShape = { name: '', layer: 'F.Cu', at: { x: 0, y: 0 }, angle: 0, reference: '', value: '', descr: '', tags: '', attr: [], properties: new Map(), graphics: [...board.graphics, ...dimGraphics], pads: [], models: [], node: list('board', ...(o.root?.children('gr_text_box') ?? [])) };
  const gs = buildScene(pseudo, { palette: pal, layerVisible: (l) => l !== 'Inner' && vis(l), showPadNumbers: false, innerCopper: true, expandTextVars: o.expandTextVars ?? true, textVars });
  for (const p0 of gs.prims) {
    const owner = p0.node ? dimOwner.get(p0.node) : undefined;
    const p = owner ? { ...p0, node: owner } : p0;
    push(p.kind === 'poly' && p.fill ? { ...p, alpha: p.alpha * obj.shapes } : p);
  }
  grow(gs.bbox);

  // 點（`(point (at) (size) (layer))`）：細線的 × 加上直徑 size/2 的圓（rec-pcb9 point：size 1 時 × 的臂到 ±0.5）
  for (const pt of o.root?.children('point') ?? []) {
    const layer = pt.text('layer') ?? 'F.SilkS';
    if (!vis(layer)) continue;
    const at = pt.child('at');
    if (!at) continue;
    const c = { x: at.argNum(0), y: at.argNum(1) };
    const r = (pt.child('size')?.argNum(0) ?? 1) / 2;
    const a = paint(pal.points);
    push({ kind: 'poly', layer: 'point', ...a, pts: [{ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r }], width: 0, fill: false, closed: false, node: pt }, TOP + 1);
    push({ kind: 'poly', layer: 'point', ...a, pts: [{ x: c.x - r, y: c.y + r }, { x: c.x + r, y: c.y - r }], width: 0, fill: false, closed: false, node: pt }, TOP + 1);
    push({ kind: 'circle', layer: 'point', ...a, c, r: r / 2, width: 0, fill: false, node: pt }, TOP + 1);
  }

  // 條碼（15-D2）：和板上圖形同一層、同色
  for (const n of o.root?.children('barcode') ?? []) {
    const b = readBarcode(n);
    if (!vis(b.layer)) continue;
    for (const p of barcodePrims(b, paint(col(b.layer), obj.shapes), paint(pal.background))) {
      push(p);
      if (p.kind === 'poly') for (const q of p.pts) grow({ minX: q.x, minY: q.y, maxX: q.x, maxY: q.y });
    }
  }

  // 表格（15-D2）
  for (const n of o.root?.children('table') ?? []) {
    const t = readTable(n);
    if (!vis(t.layer)) continue;
    for (const p of tablePrims(t, paint(col(t.layer)))) {
      push(p);
      if (p.kind === 'poly') for (const q of p.pts) grow({ minX: q.x, minY: q.y, maxX: q.x, maxY: q.y });
    }
  }

  // 走線
  for (const t of board.tracks) {
    if (!vis(t.layer)) continue;
    const c = paint(col(t.layer), obj.tracks);
    const hw = t.width / 2;
    if (t.kind === 'arc' && t.mid) {
      const arc = { start: t.start, mid: t.mid, end: t.end };
      push({ kind: 'arc', layer: t.layer, ...c, arc, width: t.width, node: t.node });
      const b = arcBBox(arc);
      grow({ minX: b.minX - hw, minY: b.minY - hw, maxX: b.maxX + hw, maxY: b.maxY + hw });
    } else {
      push({ kind: 'poly', layer: t.layer, ...c, pts: [t.start, t.end], width: t.width, fill: false, closed: false, node: t.node });
      grow({ minX: Math.min(t.start.x, t.end.x) - hw, minY: Math.min(t.start.y, t.end.y) - hw, maxX: Math.max(t.start.x, t.end.x) + hw, maxY: Math.max(t.start.y, t.end.y) + hw });
    }
  }

  // 過孔：在所有層之上、焊盤孔之下
  for (const v of board.vias) {
    const span = viaLayers(v, board.copperLayers);
    const shown = span.filter((l) => vis(l) && flash.via(v, l));
    if (shown.length === 0) continue;
    const top = shown.includes(active) ? active : shown[0]!;
    // 各部分分層排序（外圈、孔／半圓、白圈、間距外框各自一層）：所有過孔的外圈先畫，繪製器才能把同一部分合成一批
    viaPrims(v, span, top, pal, obj.vias).forEach((p, i) => push(p, TOP - 1 + i * 0.01));
    if ((o.viaClearance ?? false) && shown.includes(active)) {
      const clr = v.node.child('clearance')?.argNum(0) ?? dfltClearance;
      push({ kind: 'circle', layer: active, ...paint(col(active)), c: v.at, r: v.size / 2 + clr, width: 0, fill: false, node: v.node }, TOP - 1 + 0.05);
    }
    grow({ minX: v.at.x - v.size / 2, minY: v.at.y - v.size / 2, maxX: v.at.x + v.size / 2, maxY: v.at.y + v.size / 2 });
  }

  // 飛線
  let unrouted = 0;
  try {
    const conn = buildPcbConnectivity(board);
    unrouted = conn.unconnected.length;
    if (obj.ratsnest) for (const e of conn.unconnected) if (!o.ratsnestNet || o.ratsnestNet(e.net)) push({ kind: 'poly', layer: 'ratsnest', ...paint(pal.ratsnest), pts: [e.from.at, e.to.at], width: 0, fill: false, closed: false, net: e.net }, TOP + 2);
  } catch {
    /* 連通性算不出來（檔案不完整）時不畫飛線 */
  }

  prims.sort((a, b) => a.z - b.z || a.seq - b.seq);
  return { prims: prims.map(({ z: _z, seq: _s, ...p }) => p as Prim), bbox: Number.isFinite(bb.minX) ? bb : undefined, unrouted };
}

/**
 * 不在文件裡的板面圖形（繪圖工具的預覽）：`gr_*` 節點借用封裝場景畫成圖元，與板上的圖形同色同寬。
 */
export function graphicPrims(input: readonly SList[], palette: PcbPalette): Prim[] {
  const nodes = input.flatMap((n) => (n.head === 'dimension' ? dimensionNodes(n) : [n]));
  const graphics = nodes.map((n) => readGraphic(n)).filter((g): g is NonNullable<typeof g> => !!g);
  const texts = nodes.filter((n) => n.head === 'gr_text_box');
  if (graphics.length === 0 && texts.length === 0) return [];
  const pseudo: FootprintShape = { name: '', layer: 'F.Cu', at: { x: 0, y: 0 }, angle: 0, reference: '', value: '', descr: '', tags: '', attr: [], properties: new Map(), graphics, pads: [], models: [], node: list('board', ...texts) };
  return buildScene(pseudo, { palette, showPadNumbers: false, innerCopper: true }).prims;
}

const yes = (n: SList | undefined): boolean => !!n && (n.arg(0) === undefined || n.argText(0) === 'yes');

/**
 * KiCad 10 的「移除未連接層的銅環」（過孔與焊盤的 `(remove_unused_layers yes)`）：只在有連接的層保留銅環——
 * 同網路的走線端點落在銅環內、`(zone_layer_connections …)` 列出的層（KiCad 存檔時記下的覆銅連接），
 * 以及 `(keep_end_layers yes)` 時的兩端層。沒有開這個選項時每一層都有。
 * 另外兩項是 vme-wren 的 `kicad-cli pcb export svg` 實測：同網路的覆銅填充蓋到中心的層（檔案裡的連接清單可能是舊的），
 * 以及和另一個同網路過孔的銅環重疊時，兩者共有的每一層（0.75 mm 間距、0.8 mm 過孔的陣列全部 10 個內層都有銅環，
 * 1.0 mm 間距的同類陣列只在有連接的層有）。
 */
export class FlashIndex {
  private readonly ends = new Map<string, Vec2[]>();
  private readonly fills = new Map<string, { pts: Vec2[]; box: BBox }[]>();
  /** 和同網路過孔重疊的過孔 → 重疊的層。 */
  private readonly touching = new Map<Via, Set<string>>();
  constructor(board: BoardShape) {
    // 過孔與過孔的重疊：以 2 mm 格子分桶，只比同網路
    const cell = 2;
    const grid = new Map<string, Via[]>();
    for (const v of board.vias) {
      if (!v.net) continue;
      const k = `${v.net}\u0000${Math.floor(v.at.x / cell)},${Math.floor(v.at.y / cell)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(v);
    }
    for (const v of board.vias) {
      if (!v.net || !yes(v.node.child('remove_unused_layers'))) continue;
      const gx = Math.floor(v.at.x / cell);
      const gy = Math.floor(v.at.y / cell);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const o of grid.get(`${v.net}\u0000${gx + dx},${gy + dy}`) ?? []) {
            // 剛好相切（0.6 mm 過孔、0.6 mm 間距）不算：vme-wren 那 32 個只在有連接的層有銅環
            if (o === v || Math.hypot(o.at.x - v.at.x, o.at.y - v.at.y) >= (o.size + v.size) / 2 - 1e-6) continue;
            const span = new Set(viaLayers(o, board.copperLayers));
            const set = this.touching.get(v) ?? this.touching.set(v, new Set()).get(v)!;
            for (const l of viaLayers(v, board.copperLayers)) if (span.has(l)) set.add(l);
          }
    }
    for (const t of board.tracks) {
      if (!t.net) continue;
      const k = `${t.net}\u0000${t.layer}`;
      const list = this.ends.get(k) ?? this.ends.set(k, []).get(k)!;
      list.push(t.start, t.end);
    }
    for (const z of board.zones) {
      if (!z.net || z.keepout) continue;
      for (const f of z.filled) {
        const k = `${z.net}\u0000${f.layer}`;
        const box: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        for (const p of f.pts) {
          box.minX = Math.min(box.minX, p.x);
          box.minY = Math.min(box.minY, p.y);
          box.maxX = Math.max(box.maxX, p.x);
          box.maxY = Math.max(box.maxY, p.y);
        }
        (this.fills.get(k) ?? this.fills.set(k, []).get(k)!).push({ pts: f.pts, box });
      }
    }
  }
  private flashes(node: SList, net: string | undefined, layer: string, at: Vec2, r: number, endLayers: readonly string[]): boolean {
    if (!yes(node.child('remove_unused_layers'))) return true;
    if (yes(node.child('keep_end_layers')) && endLayers.includes(layer)) return true;
    if (node.child('zone_layer_connections')?.atoms().some((a) => String(a) === layer)) return true;
    if (!net) return false;
    const k = `${net}\u0000${layer}`;
    if (this.ends.get(k)?.some((q) => Math.hypot(q.x - at.x, q.y - at.y) <= r + 1e-6)) return true;
    // 同網路的覆銅填充蓋到中心（KiCad 依填充結果算連接；檔案裡的 zone_layer_connections 可能是舊的，vme-wren 實測）
    return !!this.fills.get(k)?.some((f) => at.x >= f.box.minX && at.x <= f.box.maxX && at.y >= f.box.minY && at.y <= f.box.maxY && pointInPolygon(at, f.pts));
  }
  via(v: Via, layer: string): boolean {
    return this.flashes(v.node, v.net, layer, v.at, v.size / 2, v.layers) || !!this.touching.get(v)?.has(layer);
  }
  pad(fp: PlacedFootprint, pad: PlacedFootprint['pads'][number]['pad'], layer: string): boolean {
    if (!pad.node.child('remove_unused_layers')) return true;
    const pp = fp.pads.find((q) => q.pad === pad);
    return this.flashes(pad.node, pp?.net, layer, pp?.geometry.at ?? fp.at, Math.max(pad.size.x, pad.size.y) / 2, ['F.Cu', 'B.Cu']);
  }
}

const normalize = (a: number): number => ((a % 360) + 360) % 360;
/** 文字不倒著寫：90°（不含）到 270°（含）之間轉半圈。 */
const upright = (a: number): number => {
  const r = normalize(a);
  return r > 90 && r <= 270 ? normalize(r - 180) : r;
};
/** KiCad 的角度（Y 向下時逆時針為正）旋轉。 */
const rotate = (p: Vec2, deg: number): Vec2 => {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return { x: p.x * c + p.y * s, y: -p.x * s + p.y * c };
};

/**
 * 封裝文字保持可讀（Keep upright）：角度落在 (90°, 270°] 時轉半圈，對齊方式不變（kicad-cli 實測：左對齊的字轉 180° 後仍往右延伸）。
 * 文字有 `(unlocked yes)` 時不轉（實測：KiCad 10 把這個旗標當成關掉 Keep upright；正面與背面的鏡像文字都一樣）。
 */
export function keepUpright(p: Extract<Prim, { kind: 'text' }>): Extract<Prim, { kind: 'text' }> {
  const r = normalize(p.angle);
  if (!(r > 90 && r <= 270) || yes(p.node?.child('unlocked'))) return p;
  return { ...p, angle: normalize(r - 180) };
}

/** 焊盤外形往外擴 `m`（圓角半徑跟著加 `m`，外框與焊盤處處等距）。 */
function inflate(g: PadGeometry, m: number): PadGeometry {
  const size = { x: g.size.x + 2 * m, y: g.size.y + 2 * m };
  const min0 = Math.min(g.size.x, g.size.y);
  const min1 = Math.min(size.x, size.y);
  switch (g.shape) {
    case 'circle':
    case 'oval':
      return { ...g, size };
    case 'rect':
    case 'trapezoid':
      return { ...g, shape: 'roundrect', size, roundrectRatio: m / min1 };
    case 'roundrect':
      return { ...g, shape: 'roundrect', size, roundrectRatio: ((g.roundrectRatio ?? 0.25) * min0 + m) / min1 };
    default:
      return { ...g, shape: 'roundrect', size, roundrectRatio: m / min1 };
  }
}

/** 網路名稱的顯示：`/sheet/name` 只顯示最後一段。 */
export function displayNetName(net: string): string {
  const i = net.lastIndexOf('/');
  // 檔案內的名稱是跳脫過的（`/VPP{slash}MCLR`）：先取最後一個 `/` 之後，再還原跳脫（顯示 `VPP/MCLR`）
  return unescapeLabel(i >= 0 && i < net.length - 1 ? net.slice(i + 1) : net);
}

/** 過孔跨過的銅層（由正面往背面）。 */
export function viaLayers(v: Via, copperLayers: readonly string[]): string[] {
  const order = ['F.Cu', ...copperLayers.filter(isInner).sort((a, b) => innerNo(a) - innerNo(b)), 'B.Cu'];
  if (v.type === 'through' || !v.type) return order;
  const i = order.indexOf(v.layers[0]);
  const j = order.indexOf(v.layers[1]);
  if (i < 0 || j < 0) return [v.layers[0], v.layers[1]];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/**
 * 過孔的外觀：通孔是 `top` 層顏色的圓、中間是 `via_hole` 色的孔（鑽孔直徑）；
 * 盲孔／埋孔／微孔外圈是 `top` 層顏色，裡面白色細圈隔開，上半是起始層、下半是結束層的顏色。
 */
export function viaPrims(v: Via, span: readonly string[], top: string, pal: PcbPalette, alpha = 1): Prim[] {
  const c = (l: string): LayerColor => pal.layers[l] ?? { hex: '#c2c2c2', alpha: 1 };
  const r = v.size / 2;
  const out: Prim[] = [{ kind: 'circle', layer: 'via', color: c(top).hex, alpha: c(top).alpha * alpha, c: v.at, r, width: 0, fill: true, node: v.node }];
  if (v.type === 'through' || !v.type) {
    out.push({ kind: 'circle', layer: 'via', color: pal.viaHole.hex, alpha: pal.viaHole.alpha * alpha, c: v.at, r: v.drill / 2, width: 0, fill: true, node: v.node });
    return out;
  }
  const ri = r * 0.68;
  const half = (from: number, l: string): Prim => ({ kind: 'poly', layer: 'via', color: c(l).hex, alpha: c(l).alpha * alpha, pts: semicircle(v.at, ri, from), width: 0, fill: true, closed: true, node: v.node });
  out.push(half(0, span[0] ?? top), half(180, span[span.length - 1] ?? top));
  out.push({ kind: 'circle', layer: 'via', color: '#ffffff', alpha: 0.9 * alpha, c: v.at, r: ri, width: Math.max(0.01, r * 0.1), fill: false, node: v.node });
  return out;
}

/** 半圓：從角度 `from` 逆時針（畫面上）掃 180°；0 → 上半，180 → 下半。 */
function semicircle(c: Vec2, r: number, from: number): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = ((from + (180 * i) / 16) * Math.PI) / 180;
    pts.push({ x: c.x + r * Math.cos(a), y: c.y - r * Math.sin(a) });
  }
  return pts;
}

/**
 * 覆銅的斜線（rec-pcb3 的 zone 近照：全部是畫面上「/」方向的 45° 線，沿軸向每隔 pitch 一條）。
 * full：整條線在框內的部分；edge：每段框內線段的兩端各畫一小段（在軸向上長 pitch）。
 */
export function zoneHatch(outline: readonly Vec2[], pitch: number, full: boolean): Vec2[][] {
  if (outline.length < 3 || !(pitch > 0)) return [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of outline) {
    lo = Math.min(lo, p.x + p.y);
    hi = Math.max(hi, p.x + p.y);
  }
  const out: Vec2[][] = [];
  const n = outline.length;
  for (let k = Math.ceil(lo / pitch - 1e-9); k * pitch <= hi + 1e-9; k++) {
    const b = k * pitch;
    // 線 x + y = b 與各邊的交點，依 x 排序
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = outline[i]!;
      const q = outline[(i + 1) % n]!;
      const fa = a.x + a.y - b;
      const fq = q.x + q.y - b;
      if ((fa > 0) === (fq > 0) || fa === fq) continue;
      const t = fa / (fa - fq);
      xs.push(a.x + (q.x - a.x) * t);
    }
    xs.sort((u, v) => u - v);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = xs[i]!;
      const x1 = xs[i + 1]!;
      if (x1 - x0 < 1e-9) continue;
      const P = (x: number): Vec2 => ({ x, y: b - x });
      if (full) out.push([P(x0), P(x1)]);
      else {
        const d = Math.min(pitch, (x1 - x0) / 2);
        out.push([P(x0), P(x0 + d)], [P(x1 - d), P(x1)]);
      }
    }
  }
  return out;
}
