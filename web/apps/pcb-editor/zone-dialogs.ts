// 覆銅區（Copper Zone Properties）、規則區域（Rule Area Properties）與非銅區（Non Copper Zone Properties）
// 的對話框與 `(zone …)` 節點的讀寫（15-D）。版面照 KiCad 10.0.8 的錄製（rec-pcb9 zone-new／zone-props-dlg／
// rule-new／zone-silk-new），新節點的欄位照同一次錄製存出的檔：
//   覆銅（沒有網路）：layer、uuid、hatch edge 0.5、priority（現有覆銅的最大值＋1）、connect_pads (clearance 0.5)、
//     min_thickness 0.25、fill (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 1)、polygon
//   規則區域：connect_pads (clearance 0)、keepout（走線／過孔／焊盤禁止，覆銅／封裝允許）、placement (enabled no)
//   非銅區：沒有 priority，island_removal_mode 0
// 沒有網路的覆銅 KiCad 把 Remove islands 固定成 Never（下拉灰掉），並在上方顯示「<no net> will result in an
// isolated copper island.」。Display Overrides、Hatched Fill 兩頁沒有切過去截圖，內容照 rec-pcb10 zone-tabs 的
// AT-SPI（隱藏頁的控件也在樹裡）：Outline display／Outline hatch pitch；Hatched fill 勾選框與網紋參數。
import { SList, Sym, list, newUuid, sym, yesNo, type Vec2 } from '@webos/eda-core';
import {
  CheckCtrl,
  ChoiceCtrl,
  KiDialog,
  RadioCtrl,
  SpinCtrl,
  TextCtrl,
  UnitCtrl,
  formGrid,
  hbox,
  kdButton,
  kdLabel,
  notebook,
  staticBox,
  svgPath,
  vbox,
  type LengthUnits,
} from '@webos/kicad-ui';
import { round6 } from '../shared/kicad-props';

export type ZoneKind = 'copper' | 'rule' | 'noncopper';
export type PadConnection = 'thermal' | 'solid' | 'pth' | 'none';
export type Smoothing = 'none' | 'chamfer' | 'fillet';
export type HatchStyle = 'none' | 'edge' | 'full';

export interface Keepouts {
  tracks: boolean;
  vias: boolean;
  pads: boolean;
  copperpour: boolean;
  footprints: boolean;
}

export interface ZoneSpec {
  kind: ZoneKind;
  layers: string[];
  name: string;
  /** 網路名稱；'' 沒有網路。 */
  net: string;
  locked: boolean;
  priority: number;
  clearance: number;
  minWidth: number;
  pads: PadConnection;
  thermalGap: number;
  spokeWidth: number;
  smoothing: Smoothing;
  radius: number;
  /** 0 Always、1 Never、2 Below area limit。 */
  islands: 0 | 1 | 2;
  /** Below area limit 的最小面積（mm²）。 */
  islandMin: number;
  hatch: HatchStyle;
  hatchPitch: number;
  fillMode: 'solid' | 'hatch';
  hatchOrientation: number;
  hatchWidth: number;
  hatchGap: number;
  hatchSmoothLevel: number;
  hatchSmoothValue: number;
  keepout: Keepouts;
  placement: boolean;
  /** 放置來源的種類與名稱：`(placement (enabled …) (sheetname|component_class|group "名稱"))`（rec-pcb36 rpsheet／rpcc／rpgrp）。 */
  placementKind: 'sheet' | 'class' | 'group';
  sheetname: string;
}

/** `(placement …)` 裡來源的欄位名稱。 */
const PLACEMENT_FIELD = { sheet: 'sheetname', class: 'component_class', group: 'group' } as const;

const isCu = (l: string): boolean => /\.Cu$/.test(l);
const allowed = (n: SList | undefined, k: string, d: boolean): boolean => {
  const v = n?.child(k)?.argText(0);
  return v === undefined ? d : v === 'not_allowed';
};

export function zoneLayers(n: SList): string[] {
  const one = n.child('layer')?.argText(0);
  if (one) return [one];
  // 舊格式的「F&B.Cu」是正反兩面（multichannel_mixer-unrouted；KiCad 存檔寫成 (layers "F.Cu" "B.Cu")）
  return (n.child('layers')?.atoms() ?? []).flatMap((a) => {
    const l = String(a instanceof Sym ? a.text : a);
    return l === 'F&B.Cu' ? ['F.Cu', 'B.Cu'] : [l];
  });
}

export function zoneKindOf(n: SList): ZoneKind {
  if (n.child('keepout')) return 'rule';
  return zoneLayers(n).some(isCu) ? 'copper' : 'noncopper';
}

export function zoneSpecOf(n: SList): ZoneSpec {
  const fill = n.child('fill');
  const cp = n.child('connect_pads');
  const mode = cp?.argText(0);
  const hatch = n.child('hatch');
  const ko = n.child('keepout');
  const pl = n.child('placement');
  const netNode = n.child('net');
  const net = netNode ? (typeof netNode.arg(0) === 'number' ? (n.child('net_name')?.argText(0) ?? '') : (netNode.argText(0) ?? '')) : '';
  const isl = fill?.child('island_removal_mode')?.argNum(0) ?? 0;
  return {
    kind: zoneKindOf(n),
    layers: zoneLayers(n),
    name: n.child('name')?.argText(0) ?? '',
    net,
    locked: n.flag('locked') || n.child('locked')?.argText(0) === 'yes',
    priority: n.child('priority')?.argNum(0) ?? 0,
    clearance: cp?.num('clearance', 0) ?? 0,
    minWidth: n.child('min_thickness')?.argNum(0) ?? 0.25,
    pads: mode === 'yes' ? 'solid' : mode === 'no' ? 'none' : mode === 'thru_hole_only' ? 'pth' : 'thermal',
    thermalGap: fill?.num('thermal_gap', 0.5) ?? 0.5,
    spokeWidth: fill?.num('thermal_bridge_width', 0.5) ?? 0.5,
    smoothing: (fill?.text('smoothing') as Smoothing | undefined) ?? 'none',
    radius: fill?.num('radius', 0) ?? 0,
    islands: (isl === 1 || isl === 2 ? isl : 0) as 0 | 1 | 2,
    islandMin: fill?.num('island_area_min', 10) ?? 10,
    hatch: (hatch?.argText(0) as HatchStyle | undefined) ?? 'edge',
    hatchPitch: hatch?.argNum(1) ?? 0.5,
    fillMode: fill?.text('mode') === 'hatch' ? 'hatch' : 'solid',
    hatchOrientation: fill?.num('hatch_orientation', 0) ?? 0,
    hatchWidth: fill?.num('hatch_thickness', 1) ?? 1,
    hatchGap: fill?.num('hatch_gap', 1.5) ?? 1.5,
    hatchSmoothLevel: fill?.num('hatch_smoothing_level', 0) ?? 0,
    hatchSmoothValue: fill?.num('hatch_smoothing_value', 0.1) ?? 0.1,
    keepout: {
      tracks: allowed(ko, 'tracks', true),
      vias: allowed(ko, 'vias', true),
      pads: allowed(ko, 'pads', true),
      copperpour: allowed(ko, 'copperpour', false),
      footprints: allowed(ko, 'footprints', false),
    },
    placement: pl?.child('enabled')?.argText(0) === 'yes',
    placementKind: pl?.child('component_class') ? 'class' : pl?.child('group') ? 'group' : 'sheet',
    sheetname: pl?.text('sheetname') ?? pl?.text('component_class') ?? pl?.text('group') ?? '',
  };
}

// .kicad_pro 的 board.design_settings.defaults.zones（Board Setup › Defaults 的新區域預設值）。KiCad 預設值：
// pad_connection 1＝Thermal reliefs、border_display_style 2＝Hatched、fill_mode 0、corner_smoothing 0、remove_islands 0
// （rec-pcb20 base）。其他列舉值的對應（Solid 2、Reliefs for PTH 3、None 0；Line 0、Fully hatched 1；Chamfer 1、Fillet 2；
// Never 1、Below area limit 2）是推定。
const PAD_PRO: Record<PadConnection, number> = { none: 0, thermal: 1, solid: 2, pth: 3 };
const HATCH_PRO: Record<HatchStyle, number> = { none: 0, full: 1, edge: 2 };
const SMOOTH_PRO: Record<Smoothing, number> = { none: 0, chamfer: 1, fillet: 2 };
const keyOf = <K extends string>(m: Record<K, number>, v: unknown): K | undefined => (Object.keys(m) as K[]).find((k) => m[k] === v);
const numOr = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** 專案的新區域預設值（沒有時是 KiCad 的預設）。 */
export function zoneDefaultsFromPro(z: unknown): Partial<ZoneSpec> {
  const o = (z && typeof z === 'object' ? z : {}) as Record<string, unknown>;
  const r = numOr(o.remove_islands, 0);
  return {
    clearance: numOr(o.min_clearance, 0.5),
    minWidth: numOr(o.min_thickness, 0.25),
    pads: keyOf(PAD_PRO, o.pad_connection) ?? 'thermal',
    thermalGap: numOr(o.thermal_relief_gap, 0.5),
    spokeWidth: numOr(o.thermal_relief_spoke_width, 0.5),
    hatch: keyOf(HATCH_PRO, o.border_display_style) ?? 'edge',
    hatchPitch: numOr(o.border_hatch_pitch, 0.5),
    fillMode: o.fill_mode === 1 ? 'hatch' : 'solid',
    hatchOrientation: numOr(o.hatch_orientation, 0),
    hatchWidth: numOr(o.hatch_thickness, 1),
    hatchGap: numOr(o.hatch_gap, 1.5),
    hatchSmoothLevel: numOr(o.hatch_smoothing_level, 0),
    hatchSmoothValue: numOr(o.hatch_smoothing_value, 0.1),
    smoothing: keyOf(SMOOTH_PRO, o.corner_smoothing) ?? 'none',
    radius: numOr(o.corner_radius, 0),
    islands: (r === 1 || r === 2 ? r : 0) as 0 | 1 | 2,
    islandMin: numOr(o.min_island_area, 10),
  };
}

/** 新區域預設值寫回 .kicad_pro 的 zones 物件（保留 `base` 裡其他的鍵）。 */
export function zoneDefaultsToPro(s: ZoneSpec, base: unknown): Record<string, unknown> {
  return {
    ...((base && typeof base === 'object' ? base : {}) as Record<string, unknown>),
    border_display_style: HATCH_PRO[s.hatch],
    border_hatch_pitch: s.hatchPitch,
    corner_radius: s.radius,
    corner_smoothing: SMOOTH_PRO[s.smoothing],
    fill_mode: s.fillMode === 'hatch' ? 1 : 0,
    hatch_gap: s.hatchGap,
    hatch_orientation: s.hatchOrientation,
    hatch_smoothing_level: s.hatchSmoothLevel,
    hatch_smoothing_value: s.hatchSmoothValue,
    hatch_thickness: s.hatchWidth,
    min_clearance: s.clearance,
    min_island_area: s.islandMin,
    min_thickness: s.minWidth,
    pad_connection: PAD_PRO[s.pads],
    remove_islands: s.islands,
    thermal_relief_gap: s.thermalGap,
    thermal_relief_spoke_width: s.spokeWidth,
  };
}

/**
 * 新區域的預設（rec-pcb9 zone／rule／zone-silk 存出的值）。覆銅的 priority：現有覆銅的最大值＋1（只有一個 0 的板上量到 1；推定）。
 * `defaults`：Board Setup › Defaults 的新區域預設值（zoneDefaultsFromPro；規則區域不套用）。
 */
export function newZoneSpec(kind: ZoneKind, layer: string, root: SList, defaults?: Partial<ZoneSpec>): ZoneSpec {
  const zones = root.children('zone').filter((z) => zoneKindOf(z) === 'copper');
  const prio = zones.length ? Math.max(...zones.map((z) => z.child('priority')?.argNum(0) ?? 0)) + 1 : 0;
  return {
    kind,
    layers: [kind === 'copper' && !isCu(layer) ? 'F.Cu' : layer],
    name: '',
    net: '',
    locked: false,
    priority: kind === 'copper' ? prio : 0,
    clearance: kind === 'rule' ? 0 : 0.5,
    minWidth: 0.25,
    pads: 'thermal',
    thermalGap: 0.5,
    spokeWidth: 0.5,
    smoothing: 'none',
    radius: 0,
    islands: 0,
    islandMin: 10,
    hatch: 'edge',
    hatchPitch: 0.5,
    fillMode: 'solid',
    hatchOrientation: 0,
    hatchWidth: 1,
    hatchGap: 1.5,
    hatchSmoothLevel: 0,
    hatchSmoothValue: 0.1,
    keepout: { tracks: true, vias: true, pads: true, copperpour: false, footprints: false },
    placement: false,
    placementKind: 'sheet',
    sheetname: '',
    ...(kind === 'rule' ? {} : defaults),
  };
}

const PAD_FILE: Record<PadConnection, string | undefined> = { thermal: undefined, solid: 'yes', pth: 'thru_hole_only', none: 'no' };

function fillNode(s: ZoneSpec, filled: boolean): SList {
  const f = list('fill');
  if (filled) f.push(sym('yes'));
  if (s.fillMode === 'hatch') f.push(list('mode', sym('hatch')));
  f.push(list('thermal_gap', round6(s.thermalGap)), list('thermal_bridge_width', round6(s.spokeWidth)));
  if (s.smoothing !== 'none') f.push(list('smoothing', sym(s.smoothing)), list('radius', round6(s.radius)));
  // 沒有網路的覆銅：Remove islands 固定 Never（rec-pcb9 zone）
  const isl = s.kind === 'copper' && !s.net ? 1 : s.islands;
  f.push(list('island_removal_mode', isl));
  if (isl === 2) f.push(list('island_area_min', round6(s.islandMin)));
  if (s.fillMode === 'hatch') {
    f.push(list('hatch_thickness', round6(s.hatchWidth)), list('hatch_gap', round6(s.hatchGap)), list('hatch_orientation', round6(s.hatchOrientation)));
    if (s.hatchSmoothLevel) f.push(list('hatch_smoothing_level', s.hatchSmoothLevel), list('hatch_smoothing_value', round6(s.hatchSmoothValue)));
    f.push(list('hatch_border_algorithm', sym('hatch_thickness')), list('hatch_min_hole_area', 0.3));
  }
  return f;
}

const layerNode = (layers: readonly string[]): SList => (layers.length === 1 ? list('layer', layers[0]!) : list('layers', ...layers));

/** 新的 `(zone …)`（KiCad 10 的欄位順序：net、locked、layer(s)、uuid、name、hatch、priority、connect_pads、min_thickness、keepout、placement、fill、polygon）。 */
export function zoneNode(s: ZoneSpec, pts: readonly Vec2[], uuid = true): SList {
  const z = list('zone');
  if (s.net && s.kind === 'copper') z.push(list('net', s.net));
  if (s.locked) z.push(list('locked', yesNo(true)));
  z.push(layerNode(s.layers));
  if (uuid) z.push(list('uuid', newUuid()));
  if (s.name) z.push(list('name', s.name));
  z.push(list('hatch', sym(s.hatch), round6(s.hatchPitch)));
  if (s.priority) z.push(list('priority', s.priority));
  const cp = list('connect_pads');
  const m = PAD_FILE[s.pads];
  if (m) cp.push(sym(m));
  cp.push(list('clearance', round6(s.clearance)));
  z.push(cp, list('min_thickness', round6(s.minWidth)));
  if (s.kind === 'rule') {
    const na = (b: boolean) => sym(b ? 'not_allowed' : 'allowed');
    z.push(
      list('keepout', list('tracks', na(s.keepout.tracks)), list('vias', na(s.keepout.vias)), list('pads', na(s.keepout.pads)), list('copperpour', na(s.keepout.copperpour)), list('footprints', na(s.keepout.footprints))),
      list('placement', list('enabled', yesNo(s.placement)), list(PLACEMENT_FIELD[s.placementKind], s.sheetname)),
    );
  }
  z.push(fillNode(s, false), list('polygon', list('pts', ...pts.map((p) => list('xy', round6(p.x), round6(p.y))))));
  return z;
}

/** 對話框的值寫回現有的區域：重建表頭欄位，保留外框、填充結果與其他沒有對應控制項的欄位。 */
export function applyZone(n: SList, before: ZoneSpec, r: ZoneSpec): void {
  const filled = n.child('fill')?.argText(0) === 'yes';
  const fresh = zoneNode(r, [], false);
  const keep = new Set(['polygon', 'filled_polygon', 'filled_areas_thickness', 'uuid', 'attr', 'zone_layer_connections']);
  const kept = n.items.slice(1).filter((x): x is SList => x instanceof SList && keep.has(x.head));
  const extra = n.items.slice(1).filter((x): x is SList => x instanceof SList && !keep.has(x.head) && !fresh.child(x.head) && !['net', 'net_name', 'layer', 'layers', 'locked', 'name', 'priority', 'keepout', 'placement'].includes(x.head));
  const head = fresh.items.slice(1).filter((x): x is SList => x instanceof SList && x.head !== 'polygon' && x.head !== 'fill');
  const uuid = kept.filter((x) => x.head === 'uuid');
  const rest = kept.filter((x) => x.head !== 'uuid');
  // uuid 放在 layer(s) 後面
  const li = head.findIndex((x) => x.head === 'layer' || x.head === 'layers');
  head.splice(li + 1, 0, ...uuid);
  const fill = fillNode(r, filled && sameFill(before, r));
  n.items.splice(1, n.items.length - 1, ...head, ...extra, fill, ...rest);
}

/** 填充相關的設定沒變時保留 `(fill yes)`（KiCad 改了設定之後要重新填充）。 */
function sameFill(a: ZoneSpec, b: ZoneSpec): boolean {
  const k: (keyof ZoneSpec)[] = ['layers', 'net', 'clearance', 'minWidth', 'pads', 'thermalGap', 'spokeWidth', 'smoothing', 'radius', 'islands', 'islandMin', 'fillMode', 'hatchOrientation', 'hatchWidth', 'hatchGap', 'priority'];
  return k.every((x) => JSON.stringify(a[x]) === JSON.stringify(b[x]));
}

// ───────────── 對話框 ─────────────

export interface ZoneDialogCtx {
  units?: () => LengthUnits;
  /** 層清單（覆銅只列銅層；規則區域與非銅區列全部）。 */
  layers: readonly { value: string; label: string }[];
  layerColor?(id: string): string | undefined;
  nets: readonly string[];
  /** 已存在的區域才有 Open Zone Manager... 按鈕。 */
  existing?: boolean;
  /** 規則區 Placement 頁三個下拉的選項：板上的工作表路徑、元件類別、有名稱的群組（rec-pcb36 rpsheet-popup：/、/CH1/…/CH4/）。 */
  placementChoices?: { sheets: readonly string[]; classes: readonly string[]; groups: readonly string[] };
}

/** 左側的層清單：勾選框＋色塊＋名稱（KiCad 的 wxDataViewListCtrl）。 */
class LayerChecklist {
  readonly el: HTMLElement;
  private boxes = new Map<string, HTMLInputElement>();
  constructor(d: KiDialog, layers: readonly { value: string; label: string }[], selected: readonly string[], color?: (id: string) => string | undefined, swatch = true) {
    this.el = document.createElement('div');
    this.el.className = 'pcb-zone-layers';
    for (const l of layers) {
      const row = document.createElement('label');
      row.className = 'pcb-zone-layer';
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = selected.includes(l.value);
      c.addEventListener('change', () => {
        const v = c.checked;
        d.undo.change(!v, v, (x) => (c.checked = x));
      });
      row.append(c);
      if (swatch) {
        const sw = document.createElement('span');
        sw.className = 'pcb-zone-swatch';
        sw.style.background = color?.(l.value) ?? 'transparent';
        row.append(sw);
      }
      row.append(document.createTextNode(l.label));
      this.boxes.set(l.value, c);
      this.el.append(row);
    }
  }
  get value(): string[] {
    return [...this.boxes].filter(([, c]) => c.checked).map(([k]) => k);
  }
}

export const PADS: { value: PadConnection; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'thermal', label: 'Thermal reliefs' },
  { value: 'pth', label: 'Reliefs for PTH' },
  { value: 'none', label: 'None' },
];
const SMOOTH: { value: Smoothing; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'chamfer', label: 'Chamfer' },
  { value: 'fillet', label: 'Fillet' },
];
export const ISLANDS: { value: '0' | '1' | '2'; label: string }[] = [
  { value: '0', label: 'Always' },
  { value: '1', label: 'Never' },
  { value: '2', label: 'Below area limit' },
];
const OUTLINE: { value: HatchStyle; label: string }[] = [
  { value: 'none', label: 'Line' },
  { value: 'edge', label: 'Hatched' },
  { value: 'full', label: 'Fully hatched' },
];
const FILL: { value: 'solid' | 'hatch'; label: string }[] = [
  { value: 'solid', label: 'Solid fill' },
  { value: 'hatch', label: 'Hatch pattern' },
];
export const NO_NET_TEXT = '<no net>';

/**
 * 角落平滑。非銅區：None 時距離欄灰掉，Fillet 時標籤是 Fillet radius（rec-pcb9 zone-silk-new）；
 * 覆銅區：標籤固定 Radius:，None 時整列隱藏（rec-pcb9 zone-new、rec-pcb10 zone-tabs）。
 */
function smoothingRow(d: KiDialog, s: ZoneSpec, copper = false) {
  const smooth = new ChoiceCtrl(d, SMOOTH, s.smoothing);
  const radius = new UnitCtrl(d, s.radius);
  const rLabel = kdLabel(copper ? 'Radius:' : s.smoothing === 'fillet' ? 'Fillet radius:' : 'Chamfer distance:');
  const sync = (): void => {
    const none = smooth.value === 'none';
    if (copper) {
      rLabel.hidden = none;
      radius.el.hidden = none;
      radius.unitEl.hidden = none;
      return;
    }
    radius.disabled = none;
    rLabel.textContent = smooth.value === 'fillet' ? 'Fillet radius:' : 'Chamfer distance:';
    rLabel.classList.toggle('disabled', none);
  };
  smooth.onChange(sync);
  sync();
  return { smooth, radius, rLabel };
}

/**
 * 網紋填滿。非銅區是 Fill 框裡的 Fill type 下拉（Solid fill／Hatch pattern）；覆銅區的 Hatched Fill 頁是
 * 「Hatched fill」勾選框，下面多一個 Hatch offset overrides 表格與新增／刪除兩個按鈕（rec-pcb10 zone-tabs 的
 * AT-SPI：表格 270×173、表頭 22 高；欄名不在 AT-SPI 裡，Layer／Offset 是推定，表格目前不能編輯）。
 */
function hatchFillBox(d: KiDialog, s: ZoneSpec, copper = false) {
  const mode = new ChoiceCtrl(d, FILL, s.fillMode);
  const check = new CheckCtrl(d, 'Hatched fill', s.fillMode === 'hatch');
  const isHatch = (): boolean => (copper ? check.value === true : mode.value === 'hatch');
  const orient = new UnitCtrl(d, s.hatchOrientation, { kind: 'angle', unitText: '°' });
  const width = new UnitCtrl(d, s.hatchWidth);
  const gap = new UnitCtrl(d, s.hatchGap);
  const level = new SpinCtrl(d, s.hatchSmoothLevel, 0, 3);
  const amount = new UnitCtrl(d, s.hatchSmoothValue, { kind: 'number' });
  const labels = [kdLabel('Orientation:'), kdLabel('Hatch width:'), kdLabel('Hatch gap:'), kdLabel('Smoothing effort:'), kdLabel('Smoothing amount:')];
  const offLabel = kdLabel('Hatch offset overrides:');
  const table = document.createElement('div');
  table.className = 'pcb-hatch-offsets';
  const head = document.createElement('div');
  head.className = 'pcb-hatch-offsets-head';
  head.append(kdLabel('Layer'), kdLabel('Offset'));
  table.append(head);
  const ibtn = (title: string, path: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'kd-ibtn';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.append(svgPath(path));
    return b;
  };
  const add = ibtn('Add', 'M12 5v14M5 12h14');
  const del = ibtn('Delete', 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10v6M14 10v6');
  const sync = (): void => {
    const off = !isHatch();
    for (const c of [orient, width, gap, amount]) c.disabled = off;
    level.input.disabled = off;
    for (const l of [...labels, offLabel]) l.classList.toggle('disabled', off);
    table.classList.toggle('disabled', off);
    add.disabled = off;
    del.disabled = off;
  };
  mode.onChange(sync);
  check.onChange(sync);
  sync();
  const grid = formGrid(
    'auto auto auto',
    ...(copper ? [] : [kdLabel('Fill type:'), mode.el, kdLabel('')]),
    labels[0]!, orient.el, orient.unitEl,
    labels[1]!, width.el, width.unitEl,
    labels[2]!, gap.el, gap.unitEl,
    labels[3]!, level.el, kdLabel(''),
    labels[4]!, amount.el, kdLabel(''),
  );
  const el = copper ? vbox(check.el, hbox(grid, vbox(offLabel, table, hbox(add, del)))) : grid;
  return {
    el,
    read: () => ({
      fillMode: (isHatch() ? 'hatch' : 'solid') as 'solid' | 'hatch',
      hatchOrientation: orient.value ?? s.hatchOrientation,
      hatchWidth: width.value ?? s.hatchWidth,
      hatchGap: gap.value ?? s.hatchGap,
      hatchSmoothLevel: level.value,
      hatchSmoothValue: amount.value ?? s.hatchSmoothValue,
    }),
  };
}

/**
 * 覆銅區的屬性（Copper Zone Properties 右半邊）：Zone name（有 `nets` 時加 Net name）、Locked、三個分頁、角落平滑與
 * Remove islands。Board Setup › Defaults 的「Default Properties for New Zones」用同一塊、沒有 Net name（rec-pcb20 defaults）。
 */
function copperZonePanel(d: KiDialog, s: ZoneSpec, nets?: readonly string[]) {
  const warn = document.createElement('div');
  warn.className = 'pcb-zone-infobar';
  warn.textContent = '⚠ <no net> will result in an isolated copper island.';
  const name = new TextCtrl(d, s.name);
  const net = nets ? new ChoiceCtrl<string>(d, [NO_NET_TEXT, ...nets], s.net || NO_NET_TEXT) : null;
  const locked = new CheckCtrl(d, 'Locked', s.locked);
  const clearance = new UnitCtrl(d, s.clearance);
  const minWidth = new UnitCtrl(d, s.minWidth);
  const pads = new ChoiceCtrl(d, PADS, s.pads);
  const gap = new UnitCtrl(d, s.thermalGap);
  const spoke = new UnitCtrl(d, s.spokeWidth);
  const gapLabel = kdLabel('Thermal relief gap:');
  const spokeLabel = kdLabel('Thermal spoke width:');
  const hatch = new ChoiceCtrl(d, OUTLINE, s.hatch);
  const pitch = new UnitCtrl(d, s.hatchPitch);
  const fill = hatchFillBox(d, s, true);
  const sm = smoothingRow(d, s, true);
  const islands = new ChoiceCtrl(d, ISLANDS, String(net && !s.net ? 1 : s.islands) as '0' | '1' | '2');
  const islandMin = new UnitCtrl(d, s.islandMin, { kind: 'number', unitText: 'mm²' });
  const islandsLabel = kdLabel('Remove islands:');
  const minLabel = kdLabel('Area limit:');
  const sync = (): void => {
    const noNet = net !== null && net.value === NO_NET_TEXT;
    warn.hidden = !noNet;
    // KiCad：沒有網路時 Remove islands 灰掉、固定 Never
    islands.disabled = noNet;
    islandsLabel.classList.toggle('disabled', noNet);
    if (noNet && islands.value !== '1') islands.select.value = '1';
    const below = islands.value === '2';
    islandMin.el.hidden = !below;
    islandMin.unitEl.hidden = !below;
    minLabel.hidden = !below;
    const thermal = pads.value === 'thermal' || pads.value === 'pth';
    gap.disabled = !thermal;
    spoke.disabled = !thermal;
    gapLabel.classList.toggle('disabled', !thermal);
    spokeLabel.classList.toggle('disabled', !thermal);
  };
  net?.onChange(sync);
  pads.onChange(sync);
  islands.onChange(sync);
  const page1 = formGrid(
    'auto auto auto',
    kdLabel('Clearance:'), clearance.el, clearance.unitEl,
    kdLabel('Minimum width:'), minWidth.el, minWidth.unitEl,
    kdLabel('Pad connections:'), pads.el, kdLabel(''),
    gapLabel, gap.el, gap.unitEl,
    spokeLabel, spoke.el, spoke.unitEl,
  );
  const page2 = formGrid('auto auto auto', kdLabel('Outline display:'), hatch.el, kdLabel(''), kdLabel('Outline hatch pitch:'), pitch.el, pitch.unitEl);
  const el = vbox(
    warn,
    net ? formGrid('auto 1fr', kdLabel('Zone name:'), name.el, kdLabel('Net name:'), net.el) : formGrid('auto 1fr', kdLabel('Zone name:'), name.el),
    locked.el,
    notebook([
      { title: 'Clearances & Pad Connections', el: page1 },
      { title: 'Display Overrides', el: page2 },
      { title: 'Hatched Fill', el: fill.el },
    ]),
    formGrid('auto auto auto', kdLabel('Corner smoothing:'), sm.smooth.el, kdLabel(''), sm.rLabel, sm.radius.el, sm.radius.unitEl, islandsLabel, islands.el, kdLabel(''), minLabel, islandMin.el, islandMin.unitEl),
  );
  sync();
  const read = (): ZoneSpec => {
    const n = net ? (net.value === NO_NET_TEXT || net.value === null ? '' : net.value) : s.net;
    return {
      ...s,
      ...fill.read(),
      name: name.value ?? s.name,
      net: n,
      locked: locked.value === true,
      clearance: clearance.value ?? s.clearance,
      minWidth: minWidth.value ?? s.minWidth,
      pads: pads.value ?? s.pads,
      thermalGap: gap.value ?? s.thermalGap,
      spokeWidth: spoke.value ?? s.spokeWidth,
      hatch: hatch.value ?? s.hatch,
      hatchPitch: pitch.value ?? s.hatchPitch,
      smoothing: sm.smooth.value ?? s.smoothing,
      radius: sm.radius.value ?? s.radius,
      islands: n || !net ? (Number(islands.value ?? '0') as 0 | 1 | 2) : s.islands,
      islandMin: islandMin.value ?? s.islandMin,
    };
  };
  return { el, read, focus: clearance.el };
}

/** Board Setup › Defaults 的新區域預設值面板。 */
export function zoneDefaultsPanel(d: KiDialog, s: ZoneSpec): { el: HTMLElement; read(): ZoneSpec } {
  const p = copperZonePanel(d, s);
  p.el.classList.add('pcb-zone-defaults');
  return p;
}

export async function copperZoneDialog(s: ZoneSpec, ctx: ZoneDialogCtx): Promise<ZoneSpec | null> {
  const d = new KiDialog({
    title: 'Copper Zone Properties',
    ok: 'OK',
    cancel: 'Cancel',
    units: ctx.units,
    className: 'pcb-zone-dialog',
    footer: ctx.existing ? [kdButton('Open Zone Manager...', () => undefined, 'Zone Manager 尚未支援')] : [],
  });
  const layers = new LayerChecklist(d, ctx.layers, s.layers, ctx.layerColor);
  const panel = copperZonePanel(d, s, ctx.nets);
  d.body.append(hbox(vbox(kdLabel('Layers:'), layers.el), panel.el));
  d.initialFocus = panel.focus;
  if (!(await d.show())) return null;
  return { ...panel.read(), layers: layers.value.length ? layers.value : s.layers };
}

/** 第 2–4 個單選後面各接一個下拉（縮排 20 px：rule-placement 的單選在 x 275、下拉在 x 295）。 */
function placementPage(radio: RadioCtrl<'none' | 'sheet' | 'class' | 'group'>, combos: HTMLElement[]): HTMLElement {
  combos.forEach((c, i) => {
    c.classList.add('pcb-rule-pl-combo');
    radio.option(i + 1).after(c);
  });
  radio.el.classList.add('pcb-rule-placement');
  return radio.el;
}

/**
 * Placement 頁的結果：No placement 時 enabled no、來源保留原本的（rpnone：(placement (enabled no) (sheetname "/CH1/"))）；其他時 enabled yes、來源是那一列的下拉
 * （rpsheet：/CH2/ → (sheetname "/CH2/")；rpcc／rpgrp：沒有選項時 (component_class "")、(group "")）。
 */
function placementResult(s: ZoneSpec, kind: 'none' | 'sheet' | 'class' | 'group' | null, names: Record<'sheet' | 'class' | 'group', string | null>): Pick<ZoneSpec, 'placement' | 'placementKind' | 'sheetname'> {
  if (!kind) return { placement: s.placement, placementKind: s.placementKind, sheetname: s.sheetname };
  if (kind === 'none') return { placement: false, placementKind: s.placementKind, sheetname: s.sheetname };
  return { placement: true, placementKind: kind, sheetname: names[kind] ?? '' };
}

export async function ruleAreaDialog(s: ZoneSpec, ctx: ZoneDialogCtx): Promise<ZoneSpec | null> {
  const d = new KiDialog({ title: 'Rule Area Properties', ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-zone-dialog pcb-rule-dialog' });
  const layers = new LayerChecklist(d, ctx.layers, s.layers, ctx.layerColor);
  const name = new TextCtrl(d, s.name);
  const locked = new CheckCtrl(d, 'Locked', s.locked);
  const k = s.keepout;
  const tracks = new CheckCtrl(d, 'Keep out tracks', k.tracks);
  const vias = new CheckCtrl(d, 'Keep out vias', k.vias);
  const pads = new CheckCtrl(d, 'Keep out pads', k.pads);
  const pour = new CheckCtrl(d, 'Keep out zone fills', k.copperpour);
  const fps = new CheckCtrl(d, 'Keep out footprints', k.footprints);
  // Placement 頁（rec-pcb10 rule-placement、rec-pcb36 rpsheet-tab）：No placement／Place items from sheet:／Place items matching
  // component class:／Place items in group: 四個單選，後三個下面各有一個下拉（選項是板上現有的；rpcc／rpgrp 打字沒有作用，推定唯讀）
  type PlKind = 'none' | 'sheet' | 'class' | 'group';
  const pc = ctx.placementChoices ?? { sheets: [], classes: [], groups: [] };
  const plRadio = new RadioCtrl<PlKind>(
    d,
    [
      { value: 'none', label: 'No placement' },
      { value: 'sheet', label: 'Place items from sheet:' },
      { value: 'class', label: 'Place items matching component class:' },
      { value: 'group', label: 'Place items in group:' },
    ],
    s.placement ? s.placementKind : 'none',
  );
  const plChoice = (kind: 'sheet' | 'class' | 'group', items: readonly string[]): ChoiceCtrl<string> => {
    const cur = s.placementKind === kind ? s.sheetname : '';
    const opts = [...new Set([...(cur && !items.includes(cur) ? [cur] : []), ...items])];
    return new ChoiceCtrl<string>(d, opts.length ? opts : [''], cur || (opts[0] ?? ''));
  };
  const plSheet = plChoice('sheet', pc.sheets);
  const plClass = plChoice('class', pc.classes);
  const plGroup = plChoice('group', pc.groups);
  const hatch = new ChoiceCtrl(d, OUTLINE, s.hatch);
  const pitch = new UnitCtrl(d, s.hatchPitch);
  const right = vbox(
    kdLabel('Area name:'),
    name.el,
    locked.el,
    notebook([
      { title: 'Keepouts', el: vbox(tracks.el, vias.el, pads.el, pour.el, fps.el) },
      { title: 'Placement', el: placementPage(plRadio, [plSheet.el, plClass.el, plGroup.el]) },
    ]),
    formGrid('auto auto auto', kdLabel('Outline display:'), hatch.el, kdLabel(''), kdLabel('Outline hatch pitch:'), pitch.el, pitch.unitEl),
  );
  d.body.append(hbox(vbox(kdLabel('Layers:'), layers.el), right));
  d.initialFocus = name.el;
  if (!(await d.show())) return null;
  return {
    ...s,
    layers: layers.value.length ? layers.value : s.layers,
    name: name.value ?? s.name,
    locked: locked.value === true,
    keepout: { tracks: tracks.value === true, vias: vias.value === true, pads: pads.value === true, copperpour: pour.value === true, footprints: fps.value === true },
    ...placementResult(s, plRadio.value, { sheet: plSheet.value, class: plClass.value, group: plGroup.value }),
    hatch: hatch.value ?? s.hatch,
    hatchPitch: pitch.value ?? s.hatchPitch,
  };
}

export async function nonCopperZoneDialog(s: ZoneSpec, ctx: ZoneDialogCtx): Promise<ZoneSpec | null> {
  const d = new KiDialog({ title: 'Non Copper Zone Properties', ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'pcb-zone-dialog pcb-ncz-dialog' });
  const layers = new LayerChecklist(d, ctx.layers, s.layers, ctx.layerColor, false);
  const locked = new CheckCtrl(d, 'Locked', s.locked);
  const hatch = new ChoiceCtrl(d, OUTLINE, s.hatch);
  const pitch = new UnitCtrl(d, s.hatchPitch);
  const minWidth = new UnitCtrl(d, s.minWidth);
  const sm = smoothingRow(d, s);
  const fill = hatchFillBox(d, s);
  const shape = staticBox(
    'Shape',
    locked.el,
    formGrid(
      'auto auto auto',
      kdLabel('Outline style:'), hatch.el, kdLabel(''),
      kdLabel('Outline hatch pitch:'), pitch.el, pitch.unitEl,
      kdLabel('Minimum width:'), minWidth.el, minWidth.unitEl,
      kdLabel('Corner smoothing:'), sm.smooth.el, kdLabel(''),
      sm.rLabel, sm.radius.el, sm.radius.unitEl,
    ),
  );
  d.body.append(hbox(vbox(kdLabel('Layers'), layers.el), vbox(shape, staticBox('Fill', fill.el))));
  if (!(await d.show())) return null;
  return {
    ...s,
    ...fill.read(),
    layers: layers.value.length ? layers.value : s.layers,
    locked: locked.value === true,
    hatch: hatch.value ?? s.hatch,
    hatchPitch: pitch.value ?? s.hatchPitch,
    minWidth: minWidth.value ?? s.minWidth,
    smoothing: sm.smooth.value ?? s.smoothing,
    radius: sm.radius.value ?? s.radius,
  };
}

export function zoneDialog(s: ZoneSpec, ctx: ZoneDialogCtx): Promise<ZoneSpec | null> {
  return s.kind === 'copper' ? copperZoneDialog(s, ctx) : s.kind === 'rule' ? ruleAreaDialog(s, ctx) : nonCopperZoneDialog(s, ctx);
}
