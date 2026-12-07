// 封裝編輯器 Appearance 面板的狀態（D14-3）：各層與物件類型的顯示、透明度、「非作用層」顯示方式、預設組合。
// 列的名稱與順序取自 KiCad 10.0.8 封裝編輯器（Layers 分頁、Objects 分頁、Presets 下拉選單）。
import { BOARD_LAYERS } from './layers';

/** Objects 分頁的列。`opacity` 的列有透明度滑桿（預設 100）。 */
export interface ObjectRow {
  id: string;
  name: string;
  opacity: boolean;
  /** 色彩主題 `board` 區的鍵（沒有色票的列為 undefined：Grid 以外的列在 KiCad 都有色票，Footprint Text 的色票在 KiCad 是不可改的灰色）。 */
  theme?: string;
}

export const OBJECT_ROWS: readonly ObjectRow[] = [
  { id: 'tracks', name: 'Tracks', opacity: true, theme: 'copper.f' },
  { id: 'vias', name: 'Vias', opacity: true, theme: 'via_through' },
  { id: 'pads', name: 'Pads', opacity: true, theme: 'pad_through_hole' },
  { id: 'zones', name: 'Zones', opacity: true, theme: 'copper.f' },
  { id: 'shapes', name: 'Filled Shapes', opacity: true },
  { id: 'images', name: 'Images', opacity: true, theme: 'worksheet' },
  { id: 'values', name: 'Values', opacity: false, theme: 'f_fab' },
  { id: 'references', name: 'References', opacity: false, theme: 'f_fab' },
  { id: 'footprintText', name: 'Footprint Text', opacity: false, theme: 'f_silks' },
  { id: 'points', name: 'Points', opacity: false, theme: 'aux_items' },
  { id: 'grid', name: 'Grid', opacity: false, theme: 'grid' },
];

export type InactiveLayers = 'normal' | 'dim' | 'hide';

const FRONT = ['F.Cu', 'F.Adhes', 'F.Paste', 'F.SilkS', 'F.Mask', 'F.CrtYd', 'F.Fab'];
const BACK = ['B.Cu', 'B.Adhes', 'B.Paste', 'B.SilkS', 'B.Mask', 'B.CrtYd', 'B.Fab'];

/** 內建的 Presets：要顯示的層（`Inner` 是 Inner layers 那一列）與是否翻面。其餘層都隱藏。 */
export const LAYER_PRESETS: readonly { name: string; visible: readonly string[]; flip?: boolean }[] = [
  { name: 'All Copper Layers', visible: ['F.Cu', 'Inner', 'B.Cu'] },
  { name: 'All Layers', visible: [...BOARD_LAYERS.map((l) => l.id), 'Inner'] },
  { name: 'Back Assembly View', visible: ['B.SilkS', 'B.Mask', 'B.Fab', 'B.CrtYd', 'Edge.Cuts'], flip: true },
  { name: 'Back Layers', visible: [...BACK, 'Edge.Cuts'], flip: true },
  { name: 'Front Assembly View', visible: ['F.SilkS', 'F.Mask', 'F.Fab', 'F.CrtYd', 'Edge.Cuts'] },
  { name: 'Front Layers', visible: [...FRONT, 'Edge.Cuts'] },
  { name: 'Inner Copper Layers', visible: ['Inner'] },
  { name: 'No Layers', visible: [] },
];

export interface AppearanceData {
  layers: Record<string, boolean>;
  objects: Record<string, boolean>;
  opacity: Record<string, number>;
  inactive: InactiveLayers;
  flip: boolean;
  active: string;
  /** 使用者存的 Presets／Viewports。 */
  userPresets: { name: string; layers: Record<string, boolean>; objects: Record<string, boolean>; active: string }[];
  viewports: { name: string; cx: number; cy: number; scale: number }[];
}

/** 全部開啟（KiCad 10.0.8 的封裝編輯器開啟時所有層與物件類型都可見），作用層是 F.Silkscreen（實測：頂端 Layer 下拉選單顯示 `F.Silkscreen`）。 */
export function defaultAppearance(): AppearanceData {
  const layers: Record<string, boolean> = { Inner: true };
  for (const l of BOARD_LAYERS) layers[l.id] = true;
  const objects: Record<string, boolean> = {};
  for (const o of OBJECT_ROWS) objects[o.id] = true;
  const opacity: Record<string, number> = {};
  for (const o of OBJECT_ROWS) if (o.opacity) opacity[o.id] = 100;
  return { layers, objects, opacity, inactive: 'normal', flip: false, active: 'F.SilkS', userPresets: [], viewports: [] };
}

/** 讀回的儲存值不可信：只接受已知的鍵與型別。 */
export function normalizeAppearance(raw: unknown): AppearanceData {
  const d = defaultAppearance();
  if (typeof raw !== 'object' || raw === null) return d;
  const o = raw as Record<string, unknown>;
  const bools = (src: unknown, into: Record<string, boolean>): void => {
    if (typeof src !== 'object' || src === null) return;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) if (k in into && typeof v === 'boolean') into[k] = v;
  };
  bools(o.layers, d.layers);
  bools(o.objects, d.objects);
  if (typeof o.opacity === 'object' && o.opacity !== null) for (const [k, v] of Object.entries(o.opacity as Record<string, unknown>)) if (k in d.opacity && typeof v === 'number' && v >= 0 && v <= 100) d.opacity[k] = v;
  if (o.inactive === 'normal' || o.inactive === 'dim' || o.inactive === 'hide') d.inactive = o.inactive;
  if (typeof o.flip === 'boolean') d.flip = o.flip;
  if (typeof o.active === 'string' && o.active in d.layers && o.active !== 'Inner') d.active = o.active;
  if (Array.isArray(o.userPresets)) {
    for (const p of o.userPresets) {
      if (typeof p !== 'object' || p === null || typeof (p as { name?: unknown }).name !== 'string') continue;
      const q = p as { name: string; layers?: unknown; objects?: unknown; active?: unknown };
      const layers = { ...d.layers };
      const objects = { ...d.objects };
      bools(q.layers, layers);
      bools(q.objects, objects);
      d.userPresets.push({ name: q.name, layers, objects, active: typeof q.active === 'string' && q.active in layers ? q.active : d.active });
    }
  }
  if (Array.isArray(o.viewports)) {
    for (const v of o.viewports) {
      const q = v as { name?: unknown; cx?: unknown; cy?: unknown; scale?: unknown };
      if (typeof q?.name === 'string' && typeof q.cx === 'number' && typeof q.cy === 'number' && typeof q.scale === 'number' && q.scale > 0) d.viewports.push({ name: q.name, cx: q.cx, cy: q.cy, scale: q.scale });
    }
  }
  return d;
}

/** 套用內建 preset：沒列在 `visible` 裡的層都隱藏。作用層若被隱藏，改成第一個可見的層。 */
export function applyLayerPreset(d: AppearanceData, name: string): boolean {
  const p = LAYER_PRESETS.find((x) => x.name === name);
  if (!p) return false;
  for (const k of Object.keys(d.layers)) d.layers[k] = p.visible.includes(k);
  d.flip = p.flip ?? false;
  if (!d.layers[d.active]) d.active = BOARD_LAYERS.find((l) => d.layers[l.id])?.id ?? d.active;
  return true;
}

/** 目前的層可見狀態剛好等於哪個內建 preset（沒有就 undefined，下拉選單顯示 `---`）。 */
export function matchingPreset(d: AppearanceData): string | undefined {
  const on = new Set(Object.keys(d.layers).filter((k) => d.layers[k]));
  for (const p of LAYER_PRESETS) if (p.visible.length === on.size && p.visible.every((k) => on.has(k)) && (p.flip ?? false) === d.flip) return p.name;
  return undefined;
}
