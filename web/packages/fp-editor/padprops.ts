// Pad Properties 對話框的資料模型（D14-10，14-D）：`(pad …)` ↔ 對話框的值。
// 寫回時照 KiCad 10.0.8 的檔案格式：子節點的順序、層清單的寫法（`*.Cu`、`*.Mask` 這種萬用字＋其餘依層編號）、
// 各類型與形狀的預設。對照 `scripts/kicad10-ui/dialogs/rec-fppad.sh` 錄到的檔案（`fixtures/pad-*.txt`）。
// 沒有對話框欄位的子節點（net、pinfunction、primitives、uuid…）原樣保留。
import { SList, Sym, list, sym, yesNo, type Node, type Vec2 } from '@webos/eda-core';

/** 對話框的 Pad type（SMD Aperture 在檔案裡是沒有銅層的 smd）。 */
export type PadTypeChoice = 'thru_hole' | 'smd' | 'connect' | 'np_thru_hole' | 'aperture';
export const PAD_KINDS: readonly [PadTypeChoice, string][] = [
  ['thru_hole', 'Through-hole'],
  ['smd', 'SMD'],
  ['connect', 'Edge Connector'],
  ['np_thru_hole', 'NPTH, Mechanical'],
  ['aperture', 'SMD Aperture'],
];

/** 對話框的 Pad shape（倒角兩種、自訂兩種在檔案裡由其他欄位區分）。 */
export type PadShapeChoice = 'circle' | 'oval' | 'rect' | 'trapezoid' | 'roundrect' | 'chamfered' | 'chamfered_round' | 'custom_circle' | 'custom_rect';
export const PAD_SHAPE_CHOICES: readonly [PadShapeChoice, string][] = [
  ['circle', 'Circular'],
  ['oval', 'Oval'],
  ['rect', 'Rectangular'],
  ['trapezoid', 'Trapezoidal'],
  ['roundrect', 'Rounded rectangle'],
  ['chamfered', 'Chamfered rectangle'],
  ['chamfered_round', 'Chamfered with other corners rounded'],
  ['custom_circle', 'Custom (circular base)'],
  ['custom_rect', 'Custom (rectangular base)'],
];

export const FAB_PROPERTIES: readonly [string | null, string][] = [
  [null, 'None'],
  ['pad_prop_bga', 'BGA pad'],
  ['pad_prop_fiducial_loc', 'Fiducial, local to footprint'],
  ['pad_prop_fiducial_glob', 'Fiducial, global to board'],
  ['pad_prop_testpoint', 'Test point pad'],
  ['pad_prop_heatsink', 'Heatsink pad'],
  ['pad_prop_mechanical', 'Mechanical'],
  ['pad_prop_castellated', 'Castellated pad (TH only)'],
  ['pad_prop_pressfit', 'Press-fit (round TH only)'],
];

/** Technical Layers 的勾選框（實測順序；沒有 User.Comments）。 */
export const PAD_TECH_LAYERS: readonly [string, string][] = [
  ['F.Adhes', 'F.Adhesive'],
  ['B.Adhes', 'B.Adhesive'],
  ['F.Paste', 'F.Paste'],
  ['B.Paste', 'B.Paste'],
  ['F.SilkS', 'F.Silkscreen'],
  ['B.SilkS', 'B.Silkscreen'],
  ['F.Mask', 'F.Mask'],
  ['B.Mask', 'B.Mask'],
  ['Dwgs.User', 'User.Drawings'],
  ['Eco1.User', 'User.Eco1'],
  ['Eco2.User', 'User.Eco2'],
];

/** Copper layers 下拉：各類型的選項（實測 10.0.8 封裝編輯器，2 層板）。值是寫進檔案的銅層。 */
/** Copper layers 的選項：[標籤, 層, 通孔的 unused layers 模式]。 */
export type CopperChoice = [string, string[], UnusedLayers?];

export function copperChoices(kind: PadTypeChoice): CopperChoice[] {
  switch (kind) {
    case 'thru_hole':
      // 錄製 rec-fppad2.sh 的 pad-th-cu：四個選項；前三個都是 *.Cu，差在 remove_unused_layers／keep_end_layers
      return [
        ['All copper layers', ['*.Cu'], 'keep'],
        ['F.Cu, B.Cu and connected layers', ['*.Cu'], 'ends'],
        ['Connected layers only', ['*.Cu'], 'remove'],
        ['None', [], 'keep'],
      ];
    case 'np_thru_hole':
      return [
        ['F.Cu and B.Cu', ['*.Cu']],
        ['F.Cu', ['F.Cu']],
        ['B.Cu', ['B.Cu']],
        ['None', []],
      ];
    case 'aperture':
      return [['None', []]];
    default:
      return [
        ['F.Cu', ['F.Cu']],
        ['B.Cu', ['B.Cu']],
      ];
  }
}

export interface Teardrops {
  enabled: boolean;
  preferZone: boolean;
  twoSegments: boolean;
  /** Track width limit（%）。 */
  filterRatio: number;
  bestLength: number;
  maxLength: number;
  bestWidth: number;
  maxWidth: number;
  curved: boolean;
}

/** 通孔焊盤沒接線的內層：keep＝(remove_unused_layers no)；ends＝移除但保留頂底層；remove＝都移除。 */
export type UnusedLayers = 'keep' | 'ends' | 'remove';

/** 對話框的 Copper layers 選項對應目前的焊盤。 */
export function copperLabel(p: Pick<PadProps, 'kind' | 'copper' | 'unused'>): string {
  const cs = copperChoices(p.kind);
  return (cs.find(([, ls, u]) => ls.join() === p.copper.join() && (u === undefined || ls.length === 0 || u === p.unused)) ?? cs[0])?.[0] ?? '';
}

/** Padstack mode（KiCad 10）：normal＝所有銅層同一個形狀；front_inner_back＝頂層、內層、底層各一；custom＝每個銅層各一。 */
export type PadstackMode = 'normal' | 'front_inner_back' | 'custom';

/** 焊盤在一層上的形狀（F.Cu 的在 PadProps 本身，其他層在 `(padstack (layer …))`）。 */
export interface PadGeometry {
  shape: PadShapeChoice;
  sizeX: number;
  sizeY: number;
  rratio: number;
  chamferRatio: number;
  chamfer: { tl: boolean; tr: boolean; bl: boolean; br: boolean };
  delta: number;
  deltaAxis: 'x' | 'y';
}

/** `(padstack (layer "Inner" …))`：F.Cu 以外的一層。 */
export interface PadstackLayer extends PadGeometry {
  /** 檔案裡的層名：`Inner`（Front/Inner/Back 的內層）、`B.Cu`、`In1.Cu`…。 */
  layer: string;
  thermalAngle: number;
  /** `(zone_connect …)`；-1＝沿用（INHERITED）；null＝不寫。 */
  zoneConnect: number | null;
  /** 讀進來的節點；沒有改過時原樣寫回（保留不認得的子節點）。 */
  src: SList | null;
  edited: boolean;
}

export const GEOMETRY_KEYS = ['shape', 'sizeX', 'sizeY', 'rratio', 'chamferRatio', 'chamfer', 'delta', 'deltaAxis'] as const;
export const geometryOf = (g: PadGeometry): PadGeometry => ({
  shape: g.shape,
  sizeX: g.sizeX,
  sizeY: g.sizeY,
  rratio: g.rratio,
  chamferRatio: g.chamferRatio,
  chamfer: { ...g.chamfer },
  delta: g.delta,
  deltaAxis: g.deltaAxis,
});

export interface PadProps {
  kind: PadTypeChoice;
  padstackMode: PadstackMode;
  /** F.Cu 以外各層的形狀（padstackMode 為 normal 時空的）。 */
  stackLayers: PadstackLayer[];
  unused: UnusedLayers;
  number: string;
  x: number;
  y: number;
  angle: number;
  shape: PadShapeChoice;
  sizeX: number;
  sizeY: number;
  /** 圓角比例（Corner size %／100）。 */
  rratio: number;
  chamferRatio: number;
  chamfer: { tl: boolean; tr: boolean; bl: boolean; br: boolean };
  /** 梯形：`(rect_delta …)` 的大小與方向（`y`＝Vertical）。 */
  delta: number;
  deltaAxis: 'x' | 'y';
  /** Offset shape from hole：`(drill … (offset x y))`。 */
  offset: Vec2 | null;
  holeOblong: boolean;
  drillX: number;
  drillY: number;
  dieLength: number | null;
  dieDelay: number | null;
  /** 銅層（檔案寫法：`*.Cu`、`F.Cu`…）。 */
  copper: string[];
  /** 勾選的技術層（檔案層名）。 */
  tech: string[];
  /** Fabrication property（`pad_prop_*`）。 */
  fab: string | null;
  /** Pad connection：null＝From parent footprint；0 None、1 Thermal relief、2 Solid。 */
  zoneConnect: number | null;
  /** Zone knockout：Pad convex hull（只有自訂形狀存）。 */
  hullKnockout: boolean;
  thermalGap: number | null;
  thermalWidth: number | null;
  thermalAngle: number;
  clearance: number | null;
  maskMargin: number | null;
  pasteMargin: number | null;
  /** 錫膏外擴比例（-0.1＝-10%）。 */
  pasteRatio: number | null;
  teardrops: Teardrops;
  /** Hole Post Machining（Backdrill 分頁）：`(front_post_machining countersink (size …) (angle …))`、`back_post_machining`。 */
  postTop: PostMachining | null;
  postBottom: PostMachining | null;
  /** Backdrill 的鑽孔直徑：上面 `(backdrill (size 1) (layers "F.Cu" "UNDEFINED"))`、下面 `(tertiary_drill … "B.Cu" …)`（rec-fppad3 的 pad-bd-top／pad-bd-both）。 */
  backdrillTop: number | null;
  backdrillBottom: number | null;
}

export interface PostMachining {
  kind: 'countersink' | 'counterbore';
  size: number;
  angle: number;
}

const isList = (n: Node): n is SList => n instanceof SList;
const atomText = (a: unknown): string => String(a instanceof Sym ? a.text : a);

export const DEFAULT_TEARDROPS: Teardrops = { enabled: false, preferZone: true, twoSegments: true, filterRatio: 90, bestLength: 50, maxLength: 1, bestWidth: 100, maxWidth: 2, curved: false };

/** `(pad …)` → 對話框的值。 */
export function readPad(n: SList): PadProps {
  const type = n.argText(1) ?? 'smd';
  const fileShape = n.argText(2) ?? 'rect';
  const at = n.child('at');
  const size = n.child('size');
  const drill = n.child('drill');
  const dnums = (drill?.atoms() ?? []).filter((a): a is number => typeof a === 'number');
  const oblong = !!drill?.atoms().some((a) => a instanceof Sym && a.text === 'oval');
  const layers = (n.child('layers')?.atoms() ?? []).map(atomText);
  const copper = layers.filter((l) => l.endsWith('.Cu') || l === 'F&B.Cu');
  const tech = expandTech(layers.filter((l) => !(l.endsWith('.Cu') || l === 'F&B.Cu')));
  const kind: PadTypeChoice = type === 'smd' && copper.length === 0 ? 'aperture' : (type as PadTypeChoice);
  const chamfers = (n.child('chamfer')?.atoms() ?? []).map(atomText);
  const anchor = n.child('options')?.text('anchor');
  const rr = n.child('roundrect_rratio') ? n.num('roundrect_rratio') : fileShape === 'roundrect' ? 0.25 : 0;
  const shape = shapeOf(fileShape, chamfers, !!n.child('chamfer_ratio'), rr, anchor);
  const delta = n.child('rect_delta');
  const dx = delta?.argNum(0) ?? 0;
  const dy = delta?.argNum(1) ?? 0;
  const off = drill?.child('offset');
  const fab = n.children('property').map((p) => p.argText(0) ?? '').find((t) => t.startsWith('pad_prop_')) ?? null;
  const optNum = (k: string): number | null => (n.child(k) ? n.num(k) : null);
  const td = n.child('teardrops');
  const tdNum = (k: string, d: number): number => td?.num(k, d) ?? d;
  const tdFlag = (k: string, d: boolean): boolean => (td?.child(k) ? td.flag(k, d) : d);
  const unused: UnusedLayers = n.flag('remove_unused_layers', false) ? (n.flag('keep_end_layers', false) ? 'ends' : 'remove') : 'keep';
  const ps = n.child('padstack');
  const mode = ps?.child('mode')?.argText(0);
  return {
    kind,
    padstackMode: mode === 'front_inner_back' || mode === 'custom' ? mode : 'normal',
    stackLayers: ps && (mode === 'front_inner_back' || mode === 'custom') ? ps.children('layer').map(readStackLayer) : [],
    unused,
    number: n.argText(0) ?? '',
    x: at?.argNum(0) ?? 0,
    y: at?.argNum(1) ?? 0,
    angle: at && at.length >= 4 ? at.argNum(2) : 0,
    shape,
    sizeX: size?.argNum(0) ?? 1,
    sizeY: size ? (Number.isNaN(size.argNum(1)) ? size.argNum(0) : size.argNum(1)) : 1,
    rratio: rr,
    chamferRatio: n.child('chamfer_ratio') ? n.num('chamfer_ratio') : 0.2,
    chamfer: { tl: chamfers.includes('top_left'), tr: chamfers.includes('top_right'), bl: chamfers.includes('bottom_left'), br: chamfers.includes('bottom_right') },
    delta: dx !== 0 ? dx : dy,
    deltaAxis: dx !== 0 ? 'x' : 'y',
    offset: off ? { x: off.argNum(0), y: off.argNum(1) } : null,
    holeOblong: oblong,
    drillX: dnums[0] ?? 0,
    drillY: dnums[1] ?? dnums[0] ?? 0,
    dieLength: optNum('die_length'),
    dieDelay: optNum('die_delay'),
    copper: copper.map((c) => (c === 'F&B.Cu' ? '*.Cu' : c)),
    tech,
    fab,
    zoneConnect: optNum('zone_connect'),
    hullKnockout: n.child('options')?.text('clearance') === 'convexhull',
    thermalGap: optNum('thermal_gap'),
    thermalWidth: optNum('thermal_bridge_width') ?? optNum('thermal_width'),
    thermalAngle: optNum('thermal_bridge_angle') ?? (fileShape === 'circle' || (fileShape === 'custom' && (n.child('options')?.text('anchor') ?? 'circle') === 'circle') ? 45 : 90),
    clearance: optNum('clearance'),
    maskMargin: optNum('solder_mask_margin'),
    pasteMargin: optNum('solder_paste_margin'),
    pasteRatio: optNum('solder_paste_margin_ratio'),
    teardrops: {
      enabled: tdFlag('enabled', false),
      preferZone: tdFlag('prefer_zone_connections', true),
      twoSegments: tdFlag('allow_two_segments', true),
      filterRatio: Math.round(tdNum('filter_ratio', 0.9) * 100),
      bestLength: Math.round(tdNum('best_length_ratio', 0.5) * 100),
      maxLength: tdNum('max_length', 1),
      bestWidth: Math.round(tdNum('best_width_ratio', 1) * 100),
      maxWidth: tdNum('max_width', 2),
      curved: tdFlag('curved_edges', false),
    },
    postTop: readPost(n.child('front_post_machining')),
    postBottom: readPost(n.child('back_post_machining')),
    backdrillTop: readBackdrill(n, 'F.Cu'),
    backdrillBottom: readBackdrill(n, 'B.Cu'),
  };
}

function readPost(c: SList | undefined): PostMachining | null {
  const k = c?.argText(0);
  if (!c || (k !== 'countersink' && k !== 'counterbore')) return null;
  return { kind: k, size: c.num('size', 0), angle: c.num('angle', 90) };
}

/** `(backdrill …)`／`(tertiary_drill …)` 依起始層分上下面。 */
function readBackdrill(n: SList, side: 'F.Cu' | 'B.Cu'): number | null {
  for (const k of ['backdrill', 'tertiary_drill']) {
    const c = n.child(k);
    if (c && c.child('layers')?.argText(0) === side) return c.num('size', 0);
  }
  return null;
}

/** `*.Mask` 之類的萬用字展開成個別的技術層（對話框的勾選框）。 */
function expandTech(layers: readonly string[]): string[] {
  const out: string[] = [];
  for (const l of layers) {
    const m = /^\*\.(\w+)$/.exec(l);
    if (m) out.push(`F.${m[1]}`, `B.${m[1]}`);
    else out.push(l);
  }
  return out;
}

/**
 * KiCad 9 起的層編號（`layer_ids.h`）：F.Cu 0、B.Cu 2、In1.Cu 4…；F.Mask 1、B.Mask 3、F.SilkS 5、B.SilkS 7、
 * F.Adhes 9、B.Adhes 11、F.Paste 13、B.Paste 15、Dwgs 17、Cmts 19、Eco1 21、Eco2 23、Edge 25、Margin 27、
 * B.CrtYd 29、F.CrtYd 31、B.Fab 33、F.Fab 35、User.1 39…。層清單除了萬用字以外依這個編號排序。
 */
export function layerNumber(id: string): number {
  const fixed: Record<string, number> = {
    'F.Cu': 0,
    'B.Cu': 2,
    'F.Mask': 1,
    'B.Mask': 3,
    'F.SilkS': 5,
    'B.SilkS': 7,
    'F.Adhes': 9,
    'B.Adhes': 11,
    'F.Paste': 13,
    'B.Paste': 15,
    'Dwgs.User': 17,
    'Cmts.User': 19,
    'Eco1.User': 21,
    'Eco2.User': 23,
    'Edge.Cuts': 25,
    Margin: 27,
    'B.CrtYd': 29,
    'F.CrtYd': 31,
    'B.Fab': 33,
    'F.Fab': 35,
  };
  if (id in fixed) return fixed[id]!;
  const inner = /^In(\d+)\.Cu$/.exec(id);
  if (inner) return 2 + 2 * Number(inner[1]);
  const user = /^User\.(\d+)$/.exec(id);
  if (user) return 37 + 2 * Number(user[1]);
  return 1000;
}

/** 層清單的寫法（KiCad 的 formatLayers）：先銅層萬用字，再 Adhes、Paste、SilkS、Mask、CrtYd、Fab 的成對萬用字，其餘依層編號。 */
export function formatPadLayers(copper: readonly string[], tech: readonly string[]): string[] {
  const out: string[] = [];
  const rest = new Set<string>();
  for (const c of copper) {
    if (c === '*.Cu') out.push('*.Cu');
    else rest.add(c);
  }
  const t = new Set(tech);
  for (const k of ['Adhes', 'Paste', 'SilkS', 'Mask', 'CrtYd', 'Fab']) {
    if (t.has(`F.${k}`) && t.has(`B.${k}`)) {
      out.push(`*.${k}`);
      t.delete(`F.${k}`);
      t.delete(`B.${k}`);
    }
  }
  for (const l of t) rest.add(l);
  return [...out, ...[...rest].sort((a, b) => layerNumber(a) - layerNumber(b))];
}

/** `(shape …)` 與它的附帶欄位 → 對話框的形狀（`(pad …)` 與 padstack 的 `(layer …)` 共用）。 */
function shapeOf(fileShape: string, chamfers: string[], hasChamferRatio: boolean, rr: number, anchor: string | undefined): PadShapeChoice {
  switch (fileShape) {
    case 'roundrect':
      return chamfers.length > 0 || hasChamferRatio ? (rr > 0 ? 'chamfered_round' : 'chamfered') : 'roundrect';
    case 'custom':
      return anchor === 'circle' ? 'custom_circle' : 'custom_rect';
    default:
      return fileShape as PadShapeChoice;
  }
}

function readStackLayer(l: SList): PadstackLayer {
  const fileShape = l.child('shape')?.argText(0) ?? 'circle';
  const chamfers = (l.child('chamfer')?.atoms() ?? []).map(atomText);
  const rr = l.child('roundrect_rratio') ? l.num('roundrect_rratio') : fileShape === 'roundrect' ? 0.25 : 0;
  const size = l.child('size');
  const delta = l.child('rect_delta');
  const dx = delta?.argNum(0) ?? 0;
  const dy = delta?.argNum(1) ?? 0;
  const shape = shapeOf(fileShape, chamfers, !!l.child('chamfer_ratio'), rr, l.child('options')?.text('anchor'));
  return {
    layer: l.argText(0) ?? '',
    shape,
    sizeX: size?.argNum(0) ?? 1,
    sizeY: size ? (Number.isNaN(size.argNum(1)) ? size.argNum(0) : size.argNum(1)) : 1,
    rratio: rr,
    chamferRatio: l.child('chamfer_ratio') ? l.num('chamfer_ratio') : 0.2,
    chamfer: { tl: chamfers.includes('top_left'), tr: chamfers.includes('top_right'), bl: chamfers.includes('bottom_left'), br: chamfers.includes('bottom_right') },
    delta: dx !== 0 ? dx : dy,
    deltaAxis: dx !== 0 ? 'x' : 'y',
    thermalAngle: l.child('thermal_bridge_angle') ? l.num('thermal_bridge_angle') : defaultThermalAngle(shape),
    zoneConnect: l.child('zone_connect') ? l.num('zone_connect') : null,
    src: l,
    edited: false,
  };
}

/** 形狀的預設 Thermal spoke angle：只有直徑的形狀 45°，其他 90°。 */
export const defaultThermalAngle = (shape: PadShapeChoice): number => (shape === 'circle' || shape === 'custom_circle' ? 45 : 90);

/**
 * padstack 的一層（rec-fpstack.sh 的 st-fib、st-cust）：`(shape …) (size …) [(rect_delta …)] [(roundrect_rratio …)]
 * [(chamfer_ratio …)] [(chamfer …)] [(thermal_bridge_angle …)] [(zone_connect …)]`；角度只在和這層形狀的預設不同時寫。
 */
function writeStackLayer(l: PadstackLayer): SList {
  if (l.src && !l.edited) return l.src.clone();
  const fileShape = l.shape === 'chamfered' || l.shape === 'chamfered_round' ? 'roundrect' : l.shape === 'custom_circle' || l.shape === 'custom_rect' ? 'custom' : l.shape;
  const round = l.shape === 'circle' || l.shape === 'custom_circle';
  const out = list('layer', l.layer, list('shape', sym(fileShape)), list('size', r6(l.sizeX), r6(round ? l.sizeX : l.sizeY)));
  if (l.shape === 'trapezoid' && l.delta !== 0) out.push(list('rect_delta', ...(l.deltaAxis === 'x' ? [r6(l.delta), 0] : [0, r6(l.delta)])));
  const rounded = l.shape === 'roundrect' || l.shape === 'chamfered_round';
  const chamfered = l.shape === 'chamfered' || l.shape === 'chamfered_round';
  if (rounded || chamfered) out.push(list('roundrect_rratio', r10(rounded ? l.rratio : 0)));
  if (chamfered) {
    out.push(list('chamfer_ratio', r10(l.chamferRatio)));
    out.push(list('chamfer', ...(['tl', 'tr', 'bl', 'br'] as const).filter((k) => l.chamfer[k]).map((k) => sym({ tl: 'top_left', tr: 'top_right', bl: 'bottom_left', br: 'bottom_right' }[k]))));
  }
  if (l.thermalAngle !== defaultThermalAngle(l.shape)) out.push(list('thermal_bridge_angle', r6(l.thermalAngle)));
  if (l.zoneConnect !== null) out.push(list('zone_connect', l.zoneConnect));
  if (fileShape === 'custom' && l.src) {
    // 自訂形狀的層：沿用原本的 options／primitives（對話框不編輯它們）
    for (const k of ['options', 'primitives']) {
      const c = l.src.child(k);
      if (c) out.push(c.clone());
    }
  }
  return out;
}

/** 這個模式的 padstack 有哪些層（F.Cu 以外）。封裝編輯器是兩層板：Custom 只有 B.Cu（st-cust0）。 */
export function stackLayerNames(mode: PadstackMode): string[] {
  return mode === 'front_inner_back' ? ['Inner', 'B.Cu'] : mode === 'custom' ? ['B.Cu'] : [];
}

/**
 * 換 Padstack mode（rec-fpstack.sh）：新的層從 F.Cu 複製形狀與 spoke angle，zone connection 是 -1（沿用，
 * st-fib0／st-cust0 都寫 `(zone_connect -1)`）；兩個模式都有的層保留；換回 Normal 時去掉所有層。
 */
export function applyPadstackMode(p: PadProps, mode: PadstackMode): PadProps {
  const names = stackLayerNames(mode);
  const keep = new Map(p.stackLayers.map((l) => [l.layer, l]));
  const fresh = (layer: string): PadstackLayer => ({ layer, ...geometryOf(p), thermalAngle: p.thermalAngle, zoneConnect: p.zoneConnect ?? -1, src: null, edited: true });
  return { ...p, padstackMode: mode, stackLayers: names.map((n) => keep.get(n) ?? fresh(n)) };
}

/** KiCad 10.0.8 寫 `(pad …)` 子節點的順序（PCB_IO_KICAD_SEXPR::format(PAD)，以官方庫與錄製核對）。 */
export const PAD_CHILD_ORDER = [
  'at',
  'locked',
  'size',
  'rect_delta',
  'drill',
  'front_post_machining',
  'back_post_machining',
  'backdrill',
  'tertiary_drill',
  'property',
  'layers',
  'remove_unused_layers',
  'keep_end_layers',
  'zone_layer_connections',
  'roundrect_rratio',
  'chamfer_ratio',
  'chamfer',
  'net',
  'pinfunction',
  'pintype',
  'die_length',
  'die_delay',
  'solder_mask_margin',
  'solder_paste_margin',
  'solder_paste_margin_ratio',
  'clearance',
  'zone_connect',
  'thermal_bridge_width',
  'thermal_bridge_angle',
  'thermal_gap',
  'options',
  'primitives',
  'teardrops',
  'uuid',
  // 實測（st-fib）：padstack 在 uuid 之後
  'padstack',
];

/** 依 PAD_CHILD_ORDER 重排子節點；不認得的節點跟在它前一個節點後面。 */
export function sortPadChildren(n: SList): void {
  const head = n.items.slice(0, 4).filter((x) => !isList(x));
  const kids = n.items.slice(head.length);
  let lastRank = -1;
  const ranked = kids.map((k, i) => {
    let r = isList(k) ? PAD_CHILD_ORDER.indexOf(k.head) : -1;
    if (r < 0) r = lastRank + 0.5;
    else lastRank = r;
    return { k, r, i };
  });
  ranked.sort((a, b) => a.r - b.r || a.i - b.i);
  n.items.splice(head.length, kids.length, ...ranked.map((x) => x.k));
}

const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
/** 比例值 KiCad 寫到小數 10 位（`0.2083333333`）。 */
const r10 = (v: number): number => Math.round(v * 1e10) / 1e10;

/** 依目前值寫一個子節點：`args` 為 null 時移除。 */
function put(n: SList, name: string, args: Node[] | null): void {
  if (args === null) n.removeChild(name);
  else n.set(name, args);
}

/** 對話框的值寫回 `(pad …)`（KiCad 的 TransferDataFromWindow：值、類型與形狀的附帶欄位、順序）。 */
export function writePad(n: SList, p: PadProps): void {
  const fileType = p.kind === 'aperture' ? 'smd' : p.kind;
  const fileShape = p.shape === 'chamfered' || p.shape === 'chamfered_round' ? 'roundrect' : p.shape === 'custom_circle' || p.shape === 'custom_rect' ? 'custom' : p.shape;
  // NPTH 與 SMD Aperture 沒有焊盤編號（實測：換成 SMD Aperture 存檔時編號被清空）
  const number = p.kind === 'np_thru_hole' || p.kind === 'aperture' ? '' : p.number;
  n.items.splice(1, 3, number, sym(fileType), sym(fileShape));
  put(n, 'at', [r6(p.x), r6(p.y), ...(p.angle !== 0 ? [r6(p.angle)] : [])]);
  const round = p.shape === 'circle' || p.shape === 'custom_circle';
  put(n, 'size', [r6(p.sizeX), r6(round ? p.sizeX : p.sizeY)]);
  put(n, 'rect_delta', p.shape === 'trapezoid' && p.delta !== 0 ? (p.deltaAxis === 'x' ? [r6(p.delta), 0] : [0, r6(p.delta)]) : null);
  const hasHole = p.kind === 'thru_hole' || p.kind === 'np_thru_hole';
  if (hasHole || p.offset) {
    const d: Node[] = hasHole ? (p.holeOblong ? [sym('oval'), r6(p.drillX), r6(p.drillY)] : [r6(p.drillX)]) : [];
    if (p.offset) d.push(list('offset', r6(p.offset.x), r6(p.offset.y)));
    put(n, 'drill', d);
  } else put(n, 'drill', null);
  // 實測（rec-fppad.sh 的 pad-pm-top／pad-bd-bot）：放在 drill 之後；兩層板 must-cut 層沒得選，寫成 "UNDEFINED"
  const post = (v: PostMachining | null): Node[] | null =>
    hasHole && v ? [sym(v.kind), list('size', r6(v.size)), ...(v.kind === 'countersink' ? [list('angle', r6(v.angle))] : [])] : null;
  put(n, 'front_post_machining', post(p.postTop));
  put(n, 'back_post_machining', post(p.postBottom));
  const bd = (v: number | null, layer: string): Node[] | null => (hasHole && v !== null ? [list('size', r6(v)), list('layers', layer, 'UNDEFINED')] : null);
  put(n, 'backdrill', bd(p.backdrillTop, 'F.Cu'));
  n.removeChild('secondary_drill');
  put(n, 'tertiary_drill', bd(p.backdrillBottom, 'B.Cu'));
  for (const q of n.children('property')) if ((q.argText(0) ?? '').startsWith('pad_prop_')) n.remove(q);
  if (p.fab) n.set('property', [sym(p.fab)]);
  put(n, 'layers', formatPadLayers(p.copper, p.tech));
  if (p.kind === 'thru_hole') {
    // KiCad 一定寫 remove_unused_layers；為 yes 時才寫 keep_end_layers 與空的 (zone_layer_connections)
    // （rec-fppad3 的 pad-th-ends／pad-th-conn）
    n.set('remove_unused_layers', [yesNo(p.unused !== 'keep')]);
    if (p.unused === 'keep') {
      n.removeChild('keep_end_layers');
      n.removeChild('zone_layer_connections');
    } else {
      n.set('keep_end_layers', [yesNo(p.unused === 'ends')]);
      if (!n.child('zone_layer_connections')) n.set('zone_layer_connections', []);
    }
  } else {
    n.removeChild('remove_unused_layers');
    n.removeChild('keep_end_layers');
    n.removeChild('zone_layer_connections');
  }
  const rounded = p.shape === 'roundrect' || p.shape === 'chamfered_round';
  const chamfered = p.shape === 'chamfered' || p.shape === 'chamfered_round';
  put(n, 'roundrect_rratio', rounded || chamfered ? [r10(rounded ? p.rratio : 0)] : null);
  put(n, 'chamfer_ratio', chamfered ? [r10(p.chamferRatio)] : null);
  const corners = (['tl', 'tr', 'bl', 'br'] as const).filter((k) => p.chamfer[k]).map((k) => sym({ tl: 'top_left', tr: 'top_right', bl: 'bottom_left', br: 'bottom_right' }[k]));
  // 倒角形狀一定寫 `(chamfer …)`，沒有勾任何角落時是空的 `(chamfer)`（實測）
  put(n, 'chamfer', chamfered ? corners : null);
  const pads = p.kind !== 'np_thru_hole';
  put(n, 'die_length', pads && p.dieLength !== null ? [r6(p.dieLength)] : null);
  put(n, 'die_delay', pads && p.dieDelay !== null ? [r6(p.dieDelay)] : null);
  put(n, 'solder_mask_margin', p.maskMargin !== null ? [r6(p.maskMargin)] : null);
  put(n, 'solder_paste_margin', p.pasteMargin !== null ? [r6(p.pasteMargin)] : null);
  put(n, 'solder_paste_margin_ratio', p.pasteRatio !== null ? [r10(p.pasteRatio)] : null);
  put(n, 'clearance', p.clearance !== null ? [r6(p.clearance)] : null);
  put(n, 'zone_connect', p.zoneConnect !== null ? [p.zoneConnect] : null);
  put(n, 'thermal_bridge_width', p.thermalWidth !== null ? [r6(p.thermalWidth)] : null);
  n.removeChild('thermal_width');
  const defAngle = fileShape === 'circle' || (fileShape === 'custom' && p.shape === 'custom_circle') ? 45 : 90;
  put(n, 'thermal_bridge_angle', p.thermalAngle !== defAngle ? [r6(p.thermalAngle)] : null);
  put(n, 'thermal_gap', p.thermalGap !== null ? [r6(p.thermalGap)] : null);
  if (fileShape === 'custom') {
    const o = n.child('options') ?? n.set('options', []);
    o.set('clearance', [sym(p.hullKnockout ? 'convexhull' : 'outline')]);
    o.set('anchor', [sym(p.shape === 'custom_circle' ? 'circle' : 'rect')], ['clearance']);
    if (!n.child('primitives')) n.set('primitives', []);
  } else {
    n.removeChild('options');
    n.removeChild('primitives');
  }
  writeTeardrops(n, p.teardrops);
  put(n, 'padstack', p.padstackMode === 'normal' || p.stackLayers.length === 0 ? null : [list('mode', sym(p.padstackMode)), ...p.stackLayers.map(writeStackLayer)]);
  sortPadChildren(n);
}

function writeTeardrops(n: SList, t: Teardrops): void {
  const cur = n.child('teardrops');
  const same = (Object.keys(DEFAULT_TEARDROPS) as (keyof Teardrops)[]).every((k) => t[k] === DEFAULT_TEARDROPS[k]);
  if (!cur && same) return;
  n.set('teardrops', [
    list('best_length_ratio', r6(t.bestLength / 100)),
    list('max_length', r6(t.maxLength)),
    list('best_width_ratio', r6(t.bestWidth / 100)),
    list('max_width', r6(t.maxWidth)),
    list('curved_edges', yesNo(t.curved)),
    list('filter_ratio', r6(t.filterRatio / 100)),
    list('enabled', yesNo(t.enabled)),
    list('allow_two_segments', yesNo(t.twoSegments)),
    list('prefer_zone_connections', yesNo(t.preferZone)),
  ]);
}

/** 換 Pad type 時 KiCad 換掉的層與鑽孔（PAD::ApplyAttribute 與對話框的 OnPadTypeSelection）。 */
export function applyKind(p: PadProps, kind: PadTypeChoice): PadProps {
  const q = { ...p, kind };
  switch (kind) {
    // 換成通孔時孔徑維持原值（SMD 是 0）：KiCad 不會自動給孔徑，按 OK 時由 padErrors 擋下
    case 'thru_hole':
    case 'np_thru_hole':
      q.copper = ['*.Cu'];
      q.tech = ['F.Mask', 'B.Mask'];
      break;
    case 'smd':
      q.copper = [q.copper.includes('B.Cu') && !q.copper.includes('*.Cu') ? 'B.Cu' : 'F.Cu'];
      q.tech = q.copper[0] === 'B.Cu' ? ['B.Mask', 'B.Paste'] : ['F.Mask', 'F.Paste'];
      break;
    case 'connect':
      q.copper = [q.copper.includes('B.Cu') && !q.copper.includes('*.Cu') ? 'B.Cu' : 'F.Cu'];
      q.tech = q.copper[0] === 'B.Cu' ? ['B.Mask'] : ['F.Mask'];
      break;
    case 'aperture':
      q.copper = [];
      q.tech = ['F.Paste'];
      break;
  }
  return q;
}

/** 換 Pad shape 時的附帶值（倒角預設 20%、沒有倒角角落時勾左上；圓角預設 25%）。 */
export function applyShape(p: PadProps, shape: PadShapeChoice): PadProps {
  const q = { ...p, shape, chamfer: { ...p.chamfer } };
  // 實測：矩形換成 Chamfered rectangle 寫出 (chamfer_ratio 0.2) (chamfer top_left)；
  // 換成 Chamfered with other corners rounded 寫出 (roundrect_rratio 0) (chamfer_ratio 0.2) (chamfer)
  if (shape === 'chamfered' || shape === 'chamfered_round') {
    if (q.chamferRatio === 0) q.chamferRatio = 0.2;
    if (shape === 'chamfered') {
      if (!q.chamfer.tl && !q.chamfer.tr && !q.chamfer.bl && !q.chamfer.br) q.chamfer.tl = true;
      q.rratio = 0;
    }
  }
  // 換成圓角矩形且原本沒有圓角：圓角半徑 0.25 mm（實測 1.6×1.2 的焊盤寫成 0.2083333333）
  if (shape === 'roundrect' && q.rratio === 0) q.rratio = Math.min(0.5, 0.25 / Math.max(1e-9, Math.min(q.sizeX, q.sizeY)));
  // Thermal spoke angle（DIALOG_PAD_PROPERTIES::OnPadShapeSelection）：從有 Y 尺寸的形狀換成圓形時 90°→45°；
  // 從只有直徑的形狀（圓形、Custom (circular base)）換成其他形狀時 45°→90°。實測矩形→圓形不再寫出角度，
  // 矩形→Custom (circular base) 保留 90°（檔案寫出 (thermal_bridge_angle 90)）。
  const wasSingle = p.shape === 'circle' || p.shape === 'custom_circle';
  if (shape === 'circle') {
    if (!wasSingle && q.thermalAngle === 90) q.thermalAngle = 45;
  } else if (wasSingle && q.thermalAngle === 45) q.thermalAngle = 90;
  if (shape === 'circle' || shape === 'custom_circle') q.sizeY = q.sizeX;
  return q;
}

/**
 * 按 OK 前的檢查（KiCad 的 padValuesOK）：有錯誤時列在「Pad Properties Errors」（警告也列在同一個清單），對話框
 * 不關。文字照 rec-fppad3 的 pad-size-err2-err／pad-ty-pth-err2-err 截圖（有的有括號、有的有句點）。
 */
export function padErrors(p: PadProps): string[] {
  const out: string[] = [];
  const hole = p.kind === 'thru_hole' || p.kind === 'np_thru_hole';
  if (hole && (p.drillX <= 0 || (p.holeOblong && p.drillY <= 0))) out.push('Error: Through hole pad has no hole.');
  if (p.sizeX <= 0 || (!(p.shape === 'circle' || p.shape === 'custom_circle') && p.sizeY <= 0)) out.push('Error: (Pad must have a positive size)');
  return out;
}

/**
 * 警告（截圖 pad-size-err2-err、pad-cu-b2、pad-th-none）：只有警告時 KiCad 開「Pad Properties Warnings」。
 * 按 OK 之後焊盤照常套用是推定（錄製腳本沒有處理這個視窗，兩個案例都沒有存出檔案）。
 */
export function padWarnings(p: PadProps): string[] {
  const out: string[] = [];
  const front = p.copper.some((c) => c === 'F.Cu' || c === '*.Cu');
  const back = p.copper.some((c) => c === 'B.Cu' || c === '*.Cu');
  if (p.kind === 'thru_hole' && !front && !back) out.push('Warning: (plated through holes normally have a copper pad on at least one outer layer)');
  if (p.kind === 'smd' && front !== back && p.tech.some((t) => t === (front ? 'B.Mask' : 'F.Mask'))) out.push('Warning: (SMD pad has copper and mask layers on different sides of the board)');
  if (p.tech.some((t) => t.endsWith('.Paste'))) {
    const round = p.shape === 'circle' || p.shape === 'custom_circle';
    const paste = (size: number): number => size + 2 * (p.pasteMargin ?? 0) + size * (p.pasteRatio ?? 0);
    if (paste(p.sizeX) <= 0 || paste(round ? p.sizeX : p.sizeY) <= 0) out.push('Warning: (negative solder paste margin is larger than pad; no solder paste mask will be generated)');
  }
  return out;
}
