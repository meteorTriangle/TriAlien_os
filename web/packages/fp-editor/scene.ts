// 封裝的繪製場景（D14-2）：把 `FootprintShape` 轉成依 KiCad 規則上色、排序的圖元，供 Canvas 畫面與 SVG 匯出共用，
// 測試也用它與 `kicad-cli fp export svg` 比對幾何。座標為封裝本地座標（mm，Y 向下）。
import { arcBBox, padBBox, padGeometry, vRotate, type Arc3, type BBox, type BoardGraphic, type FootprintShape, type Pad, type PadGeometry, type SList, type Vec2 } from '@webos/eda-core';
import { DRAW_ORDER, expandPadLayers, isInnerCopper, type BoardPalette } from './layers';
import { textCorners } from './text';

export interface PrimBase {
  layer: string;
  /** `#rrggbb` */
  color: string;
  alpha: number;
  /** 圖元來自的節點（選取與點選用）。 */
  node?: SList;
  /** 飛線的網路（電路板：移動與佈線時換掉／提亮那個網路的飛線）。 */
  net?: string;
}

export type Prim =
  | (PrimBase & { kind: 'pad'; geom: PadGeometry; sketch: boolean; pad: Pad })
  | (PrimBase & { kind: 'hole'; at: Vec2; w: number; h: number; angle: number; ring: boolean; ringColor: string })
  /** `holes`：填色多邊形的洞（互不重疊；板上條碼的 knockout，15-D2）。 */
  | (PrimBase & { kind: 'poly'; pts: Vec2[]; width: number; fill: boolean; closed: boolean; holes?: Vec2[][] })
  | (PrimBase & { kind: 'circle'; c: Vec2; r: number; width: number; fill: boolean })
  | (PrimBase & { kind: 'arc'; arc: Arc3; width: number })
  | (PrimBase & { kind: 'text'; text: string; at: Vec2; angle: number; w: number; h: number; thickness: number; bold: boolean; italic: boolean; mirror: boolean; justify: string[]; knockout: boolean });

export interface SceneOptions {
  palette: BoardPalette;
  /** 層是否顯示（Appearance 的眼睛）；省略＝全部顯示。 */
  layerVisible?: (layer: string) => boolean;
  showPads?: boolean;
  showPadNumbers?: boolean;
  showReferences?: boolean;
  showValues?: boolean;
  showFootprintText?: boolean;
  showGraphics?: boolean;
  sketchPads?: boolean;
  sketchGraphics?: boolean;
  sketchText?: boolean;
  /**
   * 展開 `${REFERENCE}` 等變數。封裝編輯器的畫面不展開（KiCad 10.0.8 實測：F.Fab 的 `${REFERENCE}` 文字直接顯示成原文），
   * 繪圖輸出（SVG／PDF）才展開，所以這個預設是 false。
   */
  expandTextVars?: boolean;
  /** 封裝找不到的變數再查這裡（電路板的標題欄 `${REVISION}`、專案文字變數）。 */
  textVars?: ReadonlyMap<string, string>;
  /** 畫在內層銅（`In1.Cu`…）上的圖形與文字也畫（電路板；封裝編輯器只有 Inner layers 一列，不畫）。 */
  innerCopper?: boolean;
  /** 板子預設的阻焊開口擴張（mm，Board Setup 的 Solder mask expansion）；焊盤、封裝自己的值優先。 */
  maskMargin?: number;
  /** 板子預設的錫膏邊距（mm，負值縮小）；焊盤、封裝自己的值優先。 */
  pasteMargin?: number;
  /**
   * 放在電路板上的封裝（D15-1）：封裝的位置與角度。板檔中封裝內物件的座標是封裝本地座標（未旋轉），
   * 焊盤、文字與欄位的角度則已含封裝角度（絕對角度），所以位置要旋轉、平移，角度照檔案。
   */
  place?: { at: Vec2; angle: number };
}

export interface Scene {
  prims: Prim[];
  /** 畫面上所有物件的外框（含文字估計），Zoom to Fit 用；沒有物件時為 undefined。 */
  bbox: BBox | undefined;
}

const orderIndex = new Map(DRAW_ORDER.map((l, i) => [l, i]));
/** 焊盤孔與編號畫在所有層之上。 */
const TOP = DRAW_ORDER.length + 1;

/** `${REFERENCE}`、`${VALUE}` 等封裝內變數展開。 */
export function expandText(text: string, fp: FootprintShape, vars?: ReadonlyMap<string, string>): string {
  return text.replace(/\$\{([^}]*)\}/g, (m, name: string) => {
    switch (name.toUpperCase()) {
      case 'REFERENCE':
        return fp.reference;
      case 'VALUE':
        return fp.value;
      case 'FOOTPRINT_NAME':
      case 'FOOTPRINT_LIBRARY':
        return name.toUpperCase() === 'FOOTPRINT_NAME' ? fp.name : '';
      case 'LAYER':
        return fp.layer;
      default:
        return fp.properties.get(name) ?? vars?.get(name.toUpperCase()) ?? m;
    }
  });
}

/** 把焊盤外形往外（負值往內）擴 `m`；x、y 各自的邊距對應焊盤自己的長、寬方向（錫膏比例邊距是依各軸尺寸算的）。 */
const inflate = (g: PadGeometry, m: Vec2): PadGeometry => {
  if ((m.x === 0 && m.y === 0) || g.shape === 'custom') return g;
  const size = { x: Math.max(0, g.size.x + 2 * m.x), y: Math.max(0, g.size.y + 2 * m.y) };
  const r = (g.roundrectRatio ?? 0.25) * Math.min(g.size.x, g.size.y) + Math.min(m.x, m.y);
  return { ...g, size, roundrectRatio: g.roundrectRatio === undefined ? undefined : Math.max(0, r) / Math.max(1e-9, Math.min(size.x, size.y)) };
};

/** 焊盤有沒有露出孔以外的銅（尺寸比孔大任何一個方向）。 */
export function copperBeyondHole(p: Pad): boolean {
  if (!p.drill) return true;
  return p.size.x > p.drill.x + 1e-6 || p.size.y > p.drill.y + 1e-6;
}

/** 焊盤編號的字高（mm）：以 KiCad 10.0.8 的畫面實測校準（無孔：約焊盤短邊；有孔：不超過孔徑的 0.6）。 */
/**
 * Padstack 模式為 front_inner_back 或 custom 時，`(padstack (layer "B.Cu" …) (layer "Inner" …))` 每一層換掉形狀的焊盤；
 * Normal 模式（或沒有 padstack）回傳空的。沒寫的欄位沿用焊盤本身（KiCad 寫出的每層都有 shape 與 size）。
 */
export function padstackPads(pad: Pad): Map<string, Pad> {
  const out = new Map<string, Pad>();
  const ps = pad.node.child('padstack');
  const mode = ps?.child('mode')?.argText(0);
  if (!ps || (mode !== 'front_inner_back' && mode !== 'custom')) return out;
  for (const l of ps.lists()) {
    if (l.head !== 'layer') continue;
    const name = l.argText(0);
    if (!name) continue;
    const size = l.child('size');
    const rd = l.child('rect_delta');
    const anchor = l.child('options')?.child('anchor')?.argText(0);
    out.set(name, {
      ...pad,
      shape: (l.child('shape')?.argText(0) ?? pad.shape) as Pad['shape'],
      size: size ? { x: size.argNum(0), y: size.argNum(1) || size.argNum(0) } : pad.size,
      roundrectRatio: l.child('roundrect_rratio') ? l.num('roundrect_rratio', 0.25) : undefined,
      rectDelta: rd ? { x: rd.argNum(0), y: rd.argNum(1) } : undefined,
      anchor: anchor === 'rect' || anchor === 'circle' ? anchor : pad.anchor,
    });
  }
  return out;
}

export function padNumberSize(p: Pad): number {
  const min = Math.min(p.size.x, p.size.y);
  const hole = p.drill ? Math.min(p.drill.x, p.drill.y) : 0;
  const base = hole > 0 ? Math.min(min, hole * 0.6) : min * 0.97;
  return base;
}

export function buildScene(fp: FootprintShape, o: SceneOptions): Scene {
  const vis = (l: string): boolean => o.layerVisible?.(l) ?? true;
  const col = (l: string): { color: string; alpha: number } => {
    const c = o.palette.layers[l];
    return c ? { color: c.hex, alpha: c.alpha } : { color: '#c2c2c2', alpha: 1 };
  };
  const prims: (Prim & { z: number; seq: number })[] = [];
  let seq = 0;
  const push = (p: Prim, z?: number): void => void prims.push({ ...p, z: z ?? orderIndex.get(p.layer) ?? 0, seq: seq++ });
  const bb: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const grow = (x: number, y: number): void => {
    bb.minX = Math.min(bb.minX, x);
    bb.minY = Math.min(bb.minY, y);
    bb.maxX = Math.max(bb.maxX, x);
    bb.maxY = Math.max(bb.maxY, y);
  };
  const growBox = (b: BBox): void => {
    grow(b.minX, b.minY);
    grow(b.maxX, b.maxY);
  };
  const P = o.place;
  /** 封裝本地座標 → 畫面（板）座標。 */
  const tp = (q: Vec2): Vec2 => (P ? ((r) => ({ x: r.x + P.at.x, y: r.y + P.at.y }))(vRotate(q, P.angle)) : q);
  const pg = (pad: Pad): PadGeometry => (P ? padGeometry(pad, P.at, P.angle, true) : padGeometry(pad));

  // 焊盤
  if (o.showPads ?? true) {
    for (const pad of fp.pads) {
      const geom = pg(pad);
      growBox(padBBox(geom));
      // Padstack（Front/Inner/Back、Custom）：B.Cu 與內層各有自己的形狀；背面的阻焊／錫膏跟 B.Cu 的形狀
      const stack = padstackPads(pad);
      const back = stack.get('B.Cu');
      const backGeom = back ? pg(back) : null;
      if (backGeom) growBox(padBBox(backGeom));
      for (const [name, sp] of stack) {
        if (name !== 'Inner' && !/^In\d+\.Cu$/.test(name)) continue;
        const g = pg(sp);
        growBox(padBBox(g));
        // Pad Properties 的預覽：內層（綠）疊在 B.Cu 之上、F.Cu 之下（rec-fpstack 的 st-fib-3 截圖）
        if (vis('Inner') && pad.layers.some((l) => l === '*.Cu' || /^In\d+\.Cu$/.test(l))) push({ kind: 'pad', layer: 'Inner', color: o.palette.innerCopper.hex, alpha: o.palette.innerCopper.alpha, geom: g, sketch: o.sketchPads ?? false, pad, node: pad.node }, (orderIndex.get('B.Cu') ?? 0) + 0.5);
      }
      for (const l of expandPadLayers(pad.layers)) {
        if (!vis(l)) continue;
        // 非鍍通孔：焊盤沒有比孔大就沒有銅箔（kicad-cli 的 SVG 實測）；阻焊開口照常畫
        if (pad.type === 'np_thru_hole' && l.endsWith('.Cu') && !copperBeyondHole(pad)) continue;
        let g = backGeom && l.startsWith('B.') ? backGeom : geom;
        // 沒有任何銅層的焊盤（例如只在 F.Paste 的開孔）不套用阻焊／錫膏邊距（`PAD::GetSolderMaskExpansion`、`GetSolderPasteMargin`）
        const onCopper = pad.layers.some((x) => x.endsWith('.Cu'));
        if (onCopper && l.endsWith('.Mask')) { const m = maskMarginOf(pad, fp.node, o.maskMargin ?? 0); g = inflate(g, { x: m, y: m }); }
        else if (onCopper && l.endsWith('.Paste')) g = inflate(g, pasteMarginOf(pad, fp.node, o.pasteMargin ?? 0));
        // 邊距縮到沒有面積就不畫（vme-wren 的 1 mm 圓焊盤、錫膏邊距 −0.51：kicad-cli 的 B.Paste 沒有東西）
        if (g.shape !== 'custom' && (g.size.x <= 0 || g.size.y <= 0)) continue;
        push({ kind: 'pad', layer: l, ...col(l), geom: g, sketch: o.sketchPads ?? false, pad, node: pad.node });
      }
      if (pad.drill && pad.drill.x > 0) {
        const plated = pad.type !== 'np_thru_hole';
        push({ kind: 'hole', layer: 'hole', color: plated ? o.palette.background.hex : (o.palette.npthHole ?? o.palette.background).hex, alpha: 1, ringColor: plated ? o.palette.holeRing.hex : o.palette.layers['F.Cu']?.hex ?? '#ffffff', at: tp(pad.at), w: pad.drill.x, h: pad.drill.y, angle: pad.angle, ring: plated, node: pad.node }, TOP);
      }
      if ((o.showPadNumbers ?? true) && pad.number !== '' && pad.type !== 'np_thru_hole') {
        const size = padNumberSize(pad);
        if (size > 0) {
          // 編號沿焊盤的長邊：直立的焊盤（高大於寬）轉 90°、由下往上讀（rec-fpwiz2 的 soic／export 截圖：SOIC 0.6×2.2）。
          // 不倒著寫：90°–270° 之間的角度轉半圈（推定，錄製裡只有 0° 與 90° 的焊盤）。
          const along = pad.size.y > pad.size.x * 1.0001;
          const rot = normalize(pad.angle + (along ? 90 : 0));
          const readable = rot > 90 && rot <= 270 ? normalize(rot - 180) : rot;
          push({ kind: 'text', layer: 'padnum', color: o.palette.padNumber.hex, alpha: 1, text: pad.number, at: tp(pad.at), angle: readable, w: size, h: size, thickness: size * 0.15, bold: false, italic: false, mirror: false, justify: [], knockout: false }, TOP + 1);
        }
      }
    }
  }

  // 圖形與文字
  if (o.showGraphics ?? true) {
    for (const g of fp.graphics) {
      const layers = g.layer === '' ? [] : o.innerCopper && isInnerCopper(g.layer) ? [g.layer] : expandPadLayers([g.layer]);
      for (const l of layers) {
        if (!vis(l)) continue;
        if (g.kind === 'text') {
          if (g.style.hidden) continue;
          if (!(o.showFootprintText ?? true)) continue;
          pushText(g, l);
        } else pushGraphic(g, l);
      }
    }
  }
  // KiCad 10 的欄位是 property（有層與位置）；舊檔是 fp_text reference／value。Reference、Value 以外沒隱藏的欄位
  // （例如設成顯示的 Datasheet、Description）也畫，跟著 Footprint Text 的開關（kicad-cli 實測 jetson 範例板的 F.Fab）
  for (const c of fp.node.lists()) {
    if (c.head !== 'property') continue;
    const name = c.argText(0);
    if (c.flag('hide') || c.child('effects')?.flag('hide')) continue;
    if (name === 'Reference' && !(o.showReferences ?? true)) continue;
    if (name === 'Value' && !(o.showValues ?? true)) continue;
    if (name !== 'Reference' && name !== 'Value' && !(o.showFootprintText ?? true)) continue;
    if (name !== 'Reference' && name !== 'Value' && !c.child('layer')) continue;
    const l = c.text('layer') ?? (name === 'Reference' ? 'F.SilkS' : 'F.Fab');
    if (!vis(l)) continue;
    const at = c.child('at');
    const eff = c.child('effects');
    const size = eff?.child('font')?.child('size');
    // (size 高 寬)
    const h = size?.argNum(0) ?? 1;
    const w = size?.argNum(1) ?? h;
    const thick = eff?.child('font')?.child('thickness')?.argNum(0) ?? w * 0.15;
    const just = (eff?.child('justify')?.atoms() ?? []).map((a) => String(a));
    const pos = tp({ x: at?.argNum(0) ?? 0, y: at?.argNum(1) ?? 0 });
    push({ kind: 'text', layer: l, ...col(l), text: o.expandTextVars ? expandText(c.argText(1) ?? '', fp, o.textVars) : c.argText(1) ?? '', at: pos, angle: at?.argNum(2) ?? 0, w, h, thickness: thick, bold: eff?.child('font')?.flag('bold') ?? false, italic: eff?.child('font')?.flag('italic') ?? false, mirror: just.includes('mirror'), justify: just, knockout: c.child('layer')?.flag('knockout') ?? false, node: c });
    growText(c.argText(1) ?? '', pos.x, pos.y, w, h, at?.argNum(2) ?? 0, just, just.includes('mirror'));
  }

  function pushText(g: Extract<BoardGraphic, { kind: 'text' }>, l: string): void {
    const text = o.expandTextVars ? expandText(g.text, fp, o.textVars) : g.text;
    const pos = tp(g.at);
    push({ kind: 'text', layer: l, ...col(l), text, at: pos, angle: g.angle, w: g.style.w, h: g.style.h, thickness: g.style.thickness || g.stroke.width || g.style.w * 0.15, bold: g.style.bold, italic: g.style.italic, mirror: g.mirrored, justify: g.style.justify, knockout: g.knockout, node: g.node });
    growText(text, pos.x, pos.y, g.style.w, g.style.h, g.angle, g.style.justify, g.mirrored);
  }
  function growText(text: string, x: number, y: number, w: number, h: number, angle = 0, just: readonly string[] = [], mirror = false): void {
    for (const q of textCorners(text, x, y, w, h, angle, just, mirror)) grow(q.x, q.y);
  }
  /** 封裝本地的圖形 → 板座標（矩形轉成四個角的多邊形，旋轉後仍正確）。 */
  function placeGraphic(g: Exclude<BoardGraphic, { kind: 'text' }>): Exclude<BoardGraphic, { kind: 'text' }> {
    if (!P) return g;
    switch (g.kind) {
      case 'line':
        return { ...g, start: tp(g.start), end: tp(g.end) };
      case 'rect': {
        const { start: a, end: b } = g;
        return { ...g, kind: 'poly', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }].map(tp) } as Exclude<BoardGraphic, { kind: 'text' }>;
      }
      case 'circle':
        return { ...g, center: tp(g.center), end: tp(g.end) };
      case 'arc':
        return { ...g, start: tp(g.start), mid: tp(g.mid), end: tp(g.end) };
      case 'poly':
      case 'bezier':
        return { ...g, pts: g.pts.map(tp) };
    }
    return g;
  }
  function pushGraphic(g0: Exclude<BoardGraphic, { kind: 'text' }>, l: string): void {
    const g = placeGraphic(g0);
    const base = { layer: l, ...col(l), node: g.node };
    const width = g.stroke.width;
    const fill = g.fill === 'outline' || g.fill === 'color' || g.fill === 'background';
    const hw = width / 2;
    switch (g.kind) {
      case 'line':
        push({ ...base, kind: 'poly', pts: [g.start, g.end], width, fill: false, closed: false });
        grow(g.start.x - hw, g.start.y - hw);
        grow(g.start.x + hw, g.start.y + hw);
        grow(g.end.x - hw, g.end.y - hw);
        grow(g.end.x + hw, g.end.y + hw);
        break;
      case 'rect': {
        const { start: a, end: b } = g;
        push({ ...base, kind: 'poly', pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], width, fill, closed: true });
        grow(Math.min(a.x, b.x) - hw, Math.min(a.y, b.y) - hw);
        grow(Math.max(a.x, b.x) + hw, Math.max(a.y, b.y) + hw);
        break;
      }
      case 'circle': {
        const r = Math.hypot(g.end.x - g.center.x, g.end.y - g.center.y);
        push({ ...base, kind: 'circle', c: g.center, r, width, fill });
        grow(g.center.x - r - hw, g.center.y - r - hw);
        grow(g.center.x + r + hw, g.center.y + r + hw);
        break;
      }
      case 'arc': {
        const arc = { start: g.start, mid: g.mid, end: g.end };
        push({ ...base, kind: 'arc', arc, width });
        const b = arcBBox(arc);
        grow(b.minX - hw, b.minY - hw);
        grow(b.maxX + hw, b.maxY + hw);
        break;
      }
      case 'poly':
        push({ ...base, kind: 'poly', pts: g.pts, width, fill, closed: true });
        for (const p of g.pts) {
          grow(p.x - hw, p.y - hw);
          grow(p.x + hw, p.y + hw);
        }
        break;
      case 'bezier':
        push({ ...base, kind: 'poly', pts: bezierPolyline(g.pts), width, fill: false, closed: false });
        for (const p of g.pts) grow(p.x, p.y);
        break;
    }
  }

  // 文字方塊（`fp_text_box`）：外框（`border yes`）加上依 justify 擺在框內（扣掉 margins）的文字
  if ((o.showGraphics ?? true) && (o.showFootprintText ?? true)) {
    // 板上的 gr_text_box 結構相同（電路板場景把它們放進虛擬封裝）
    for (const c of [...fp.node.children('fp_text_box'), ...fp.node.children('gr_text_box')]) {
      const l = c.text('layer') ?? 'F.SilkS';
      for (const layer of o.innerCopper && isInnerCopper(l) ? [l] : expandPadLayers([l])) {
        if (!vis(layer)) continue;
        const local = textBoxCorners(c);
        if (!local) continue;
        const corners = local.map(tp);
        const [x0, y0] = [Math.min(...local.map((q) => q.x)), Math.min(...local.map((q) => q.y))];
        const [x1, y1] = [Math.max(...local.map((q) => q.x)), Math.max(...local.map((q) => q.y))];
        const border = c.child('border')?.argText(0) === 'yes';
        const sw = c.child('stroke')?.child('width')?.argNum(0) ?? 0.1;
        if (border) push({ kind: 'poly', layer, ...col(layer), pts: corners, width: sw, fill: false, closed: true, node: c });
        const eff = c.child('effects');
        const size = eff?.child('font')?.child('size');
        const hgt = size?.argNum(0) ?? 1;
        const w = size?.argNum(1) ?? hgt;
        const just = (eff?.child('justify')?.atoms() ?? []).map((a) => String(a));
        const m = c.child('margins');
        const [ml, mt, mr, mb] = [m?.argNum(0) ?? 0, m?.argNum(1) ?? 0, m?.argNum(2) ?? 0, m?.argNum(3) ?? 0];
        const ax = just.includes('left') ? x0 + ml : just.includes('right') ? x1 - mr : (x0 + ml + x1 - mr) / 2;
        const ay = just.includes('top') ? y0 + mt : just.includes('bottom') ? y1 - mb : (y0 + mt + y1 - mb) / 2;
        const text = o.expandTextVars ? expandText(c.argText(0) ?? '', fp, o.textVars) : c.argText(0) ?? '';
        push({ kind: 'text', layer, ...col(layer), text, at: tp({ x: ax, y: ay }), angle: c.child('angle')?.argNum(0) ?? (P ? P.angle : 0), w, h: hgt, thickness: eff?.child('font')?.child('thickness')?.argNum(0) ?? w * 0.15, bold: eff?.child('font')?.flag('bold') ?? false, italic: eff?.child('font')?.flag('italic') ?? false, mirror: just.includes('mirror'), justify: just, knockout: false, node: c });
        for (const q of corners) {
          grow(q.x - sw / 2, q.y - sw / 2);
          grow(q.x + sw / 2, q.y + sw / 2);
        }
      }
    }
  }

  // 排序：層的繪製順序；同層維持檔案順序
  prims.sort((a, b) => a.z - b.z || a.seq - b.seq);
  return { prims: prims.map(({ z: _z, seq: _s, ...p }) => p as Prim), bbox: Number.isFinite(bb.minX) ? bb : undefined };
}

/** `fp_text_box` 的四個角：`(start)(end)` 的矩形，或旋轉過的 `(pts (xy)…)`。 */
function textBoxCorners(c: SList): Vec2[] | undefined {
  const pts = c.child('pts');
  if (pts) {
    const q = pts.children('xy').map((n) => ({ x: n.argNum(0), y: n.argNum(1) }));
    return q.length >= 3 ? q : undefined;
  }
  const s = c.child('start');
  const e = c.child('end');
  if (!s || !e) return undefined;
  const [x0, y0, x1, y1] = [s.argNum(0), s.argNum(1), e.argNum(0), e.argNum(1)];
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

const normalize = (a: number): number => ((a % 360) + 360) % 360;

/** 三次貝茲曲線（4 個控制點）取樣；點數不是 4 時直接連線。 */
export function bezierPolyline(p: readonly Vec2[], steps = 24): Vec2[] {
  if (p.length !== 4) return [...p];
  const [a, b, c, d] = p as [Vec2, Vec2, Vec2, Vec2];
  const out: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
      y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
    });
  }
  return out;
}

/** 阻焊邊距：焊盤自己的 `solder_mask_margin`，沒有時用封裝的，再沒有用板子預設（mm）。 */
export function maskMarginOf(p: Pad, fp: SList, dflt: number): number {
  return p.node.child('solder_mask_margin')?.argNum(0) ?? fp.child('solder_mask_margin')?.argNum(0) ?? dflt;
}

/**
 * 錫膏邊距（x、y 各自）：絕對值 `solder_paste_margin` 加上 `solder_paste_margin_ratio` × 該軸的焊盤尺寸；
 * 焊盤、封裝、板子預設依序取用。比例為負時不會縮到小於焊盤一半（`PAD::GetSolderPasteMargin`；kicad-cli 實測 Diodes_PSOP-8 第 9 腳：
 * 1.35×1.8、比例 −0.2 → 0.81×1.08，兩軸各用自己的尺寸）。
 */
export function pasteMarginOf(p: Pad, fp: SList, dflt: number): Vec2 {
  const abs = p.node.child('solder_paste_margin') ?? fp.child('solder_paste_margin');
  const ratio = (p.node.child('solder_paste_margin_ratio') ?? fp.child('solder_paste_margin_ratio'))?.argNum(0) ?? 0;
  const a = abs ? abs.argNum(0) : dflt;
  const m = { x: a + ratio * p.size.x, y: a + ratio * p.size.y };
  if (ratio < 0) {
    m.x = Math.max(m.x, -p.size.x / 2);
    m.y = Math.max(m.y, -p.size.y / 2);
  }
  return m;
}
