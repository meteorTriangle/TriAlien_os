// 封裝編輯器套用 Preferences › Footprint Editor 的設定（D15-31）：頁面在 kicad-ui（fpEditorPages），這裡把存好的值轉成
// 編輯器用的形式，並決定移動中的物件或作用中的工具該用哪一種覆寫格點。
import {
  FP_DISPLAY_SPEC,
  FP_GRID_PROFILE,
  FP_ORIGINS_SPEC,
  normalizeForm,
  normalizeGridPrefs,
  normalizeUserLayers,
  type CrosshairMode,
  type FpGridPrefs,
  type FpOverrideKey,
  type FpPrefsStores,
  type UserLayersPrefs,
} from '@webos/kicad-ui';

export interface FpEditorPrefs {
  grids: FpGridPrefs;
  gridStyle: 'dots' | 'lines' | 'crosses';
  gridThickness: number;
  minGridSpacing: number;
  snapMode: 'always' | 'shown' | 'never';
  cursor: CrosshairMode;
  alwaysCursor: boolean;
  invertX: boolean;
  invertY: boolean;
  userLayers: UserLayersPrefs;
}

function fromValues(display: Record<string, unknown>, origins: Record<string, unknown>, grids: FpGridPrefs, userLayers: unknown): FpEditorPrefs {
  const d = normalizeForm(FP_DISPLAY_SPEC, display);
  const o = normalizeForm(FP_ORIGINS_SPEC, origins);
  return {
    grids,
    gridStyle: d.gridStyle as FpEditorPrefs['gridStyle'],
    gridThickness: Number(d.gridThickness),
    minGridSpacing: Number(d.minGridSpacing),
    snapMode: d.snapMode as FpEditorPrefs['snapMode'],
    cursor: d.cursor as CrosshairMode,
    alwaysCursor: d.alwaysCursor === true,
    invertX: o.xAxis === 'left',
    invertY: o.yAxis === 'up',
    userLayers: normalizeUserLayers(userLayers),
  };
}

/** KiCad 10.0.8 的預設（fp-display.txt、fp-grids.txt、fp-origins.txt、fp-layernames.txt）。 */
export const defaultFpPrefs = (): FpEditorPrefs => fromValues({}, {}, normalizeGridPrefs({}, FP_GRID_PROFILE), {});

export const readFpPrefs = (s: FpPrefsStores): FpEditorPrefs => fromValues(s.display.get(), s.origins.get(), s.grids.get(), s.userLayers.get());

/** 封裝裡的節點（head）對應的覆寫格點類別。 */
export function fpOverrideKindOf(head: string): FpOverrideKey | undefined {
  switch (head) {
    case 'pad':
      return 'pads';
    case 'fp_text':
    case 'fp_text_box':
    case 'property':
      return 'text';
    case 'fp_line':
    case 'fp_rect':
    case 'fp_circle':
    case 'fp_arc':
    case 'fp_poly':
    case 'fp_curve':
    case 'dimension':
    case 'zone':
      return 'graphics';
    default:
      return undefined;
  }
}

/** 一組物件共同的覆寫類別：全部同一類時是那一類，混合時 undefined（用目前格點；KiCad 混合時的作法沒有錄，推定）。 */
export function fpOverrideKindFor(heads: readonly string[]): FpOverrideKey | undefined {
  let k: FpOverrideKey | undefined;
  for (const h of heads) {
    const x = fpOverrideKindOf(h);
    if (!x || (k && k !== x)) return undefined;
    k = x;
  }
  return k;
}

/** 繪圖工具對應的覆寫類別。 */
export const fpToolOverrideKind = (tool: string | null): FpOverrideKey | undefined =>
  tool === 'pad' ? 'pads' : tool === 'text' ? 'text' : tool === 'line' || tool === 'arc' || tool === 'rect' || tool === 'circle' || tool === 'poly' ? 'graphics' : undefined;
