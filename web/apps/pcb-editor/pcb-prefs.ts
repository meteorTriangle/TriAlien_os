// PCB 編輯器套用 Preferences › PCB Editor 頁的設定（15-H4）：頁面本身在 kicad-ui（pcbEditorPages），這裡把存好的值
// 轉成編輯器用的形式，並放畫布上與設定相關的小工具（游標十字線、狀態列座標的原點與軸向、格點覆寫的物件類別）。
import type { SList } from '@webos/eda-core';
import {
  PCB_DISPLAY_SPEC,
  PCB_EDITING_SPEC,
  PCB_GRID_PROFILE,
  PCB_ORIGINS_SPEC,
  normalizeForm,
  normalizeGridPrefs,
  type CrosshairMode,
  type PcbGridPrefs,
  type PcbOverrideKey,
  type PcbPrefsStores,
} from '@webos/kicad-ui';

export type GridStyle = 'dots' | 'lines' | 'crosses';
export type SnapMode = 'always' | 'shown' | 'never';

export interface PcbPrefs {
  grids: PcbGridPrefs;
  gridStyle: GridStyle;
  gridThickness: number;
  minGridSpacing: number;
  snapMode: SnapMode;
  cursor: CrosshairMode;
  alwaysCursor: boolean;
  padNetNames: boolean;
  trackNetNames: boolean;
  padNumbers: boolean;
  padClearance: boolean;
  /** 度。 */
  rotateStep: number;
  flip: 'lr' | 'tb';
  escClearsHighlight: boolean;
  /** Ctrl 點擊：切換選取，或高亮焊盤／走線的網路。 */
  ctrlClick: 'toggle' | 'highlight';
  pageLimits: boolean;
  origin: 'page' | 'aux' | 'grid';
  invertX: boolean;
  invertY: boolean;
}

function fromValues(display: Record<string, unknown>, editing: Record<string, unknown>, origins: Record<string, unknown>, grids: PcbGridPrefs): PcbPrefs {
  const d = normalizeForm(PCB_DISPLAY_SPEC, display);
  const e = normalizeForm(PCB_EDITING_SPEC, editing);
  const o = normalizeForm(PCB_ORIGINS_SPEC, origins);
  const nn = String(d.netNames);
  return {
    grids,
    gridStyle: d.gridStyle as GridStyle,
    gridThickness: Number(d.gridThickness),
    minGridSpacing: Number(d.minGridSpacing),
    snapMode: d.snapMode as SnapMode,
    cursor: d.cursor as CrosshairMode,
    alwaysCursor: d.alwaysCursor === true,
    padNetNames: nn === 'pads' || nn === 'both',
    trackNetNames: nn === 'tracks' || nn === 'both',
    padNumbers: d.padNumbers === true,
    padClearance: d.padClearance === true,
    rotateStep: Number(e.rotateStep),
    flip: e.flip === 'tb' ? 'tb' : 'lr',
    escClearsHighlight: e.escClearsHighlight === true,
    ctrlClick: e.ctrlClick === 'highlight' ? 'highlight' : 'toggle',
    pageLimits: e.pageLimits === true,
    origin: o.origin as PcbPrefs['origin'],
    invertX: o.xAxis === 'left',
    invertY: o.yAxis === 'up',
  };
}

/** KiCad 10.0.8 的預設（第一次存的 pcbnew.json）。 */
export const defaultPcbPrefs = (): PcbPrefs => fromValues({}, {}, {}, normalizeGridPrefs({}, PCB_GRID_PROFILE));

export const readPcbPrefs = (s: PcbPrefsStores): PcbPrefs => fromValues(s.display.get(), s.editing.get(), s.origins.get(), s.grids.get());

/** 只改 Display Options 的一項（左側工具列的 Crosshair modes 也寫這裡，偏好設定頁看得到）。 */
export function setDisplayPref(s: PcbPrefsStores, key: string, value: string | boolean | number): void {
  s.display.set({ ...s.display.get(), [key]: value });
}

/** 板子 `(setup (grid_origin …))`／`(aux_axis_origin …)`（mm）；沒有時是 0,0。 */
export function boardOrigin(root: SList | undefined, head: 'grid_origin' | 'aux_axis_origin'): { x: number; y: number } {
  const o = root?.child('setup')?.child(head);
  return o ? { x: o.argNum(0), y: o.argNum(1) } : { x: 0, y: 0 };
}

/**
 * 狀態列顯示的座標：以 Display Origin 為原點，X／Y Axis 反向時取負（rec-pcb47 pcbprefs3-axes：X 向左、Y 向上時
 * `X -146.5000  Y -83.0000`、`dx -146.5000 dy -83.0000`）。
 */
export function displayCoords(p: { x: number; y: number }, origin: { x: number; y: number }, prefs: Pick<PcbPrefs, 'invertX' | 'invertY'>): { x: number; y: number } {
  return { x: (p.x - origin.x) * (prefs.invertX ? -1 : 1), y: (p.y - origin.y) * (prefs.invertY ? -1 : 1) };
}

export function displayDelta(d: { x: number; y: number }, prefs: Pick<PcbPrefs, 'invertX' | 'invertY'>): { x: number; y: number } {
  return { x: d.x * (prefs.invertX ? -1 : 1), y: d.y * (prefs.invertY ? -1 : 1) };
}

/** 物件（節點的 head）對應的覆寫格點類別；沒有對應時 undefined。 */
export function overrideKindOf(head: string): PcbOverrideKey | undefined {
  switch (head) {
    case 'footprint':
    case 'pad':
      return 'footprints';
    case 'segment':
    case 'arc':
      return 'tracks';
    case 'via':
      return 'vias';
    case 'gr_text':
    case 'gr_text_box':
    case 'fp_text':
    case 'property':
      return 'text';
    case 'gr_line':
    case 'gr_rect':
    case 'gr_circle':
    case 'gr_arc':
    case 'gr_poly':
    case 'gr_curve':
    case 'dimension':
    case 'zone':
      return 'graphics';
    default:
      return undefined;
  }
}

/**
 * 一組物件共同的覆寫類別：全部同一類時是那一類，否則 undefined（用目前格點；混合時 KiCad 的作法沒有錄，推定）。
 */
export function overrideKindFor(heads: readonly string[]): PcbOverrideKey | undefined {
  let k: PcbOverrideKey | undefined;
  for (const h of heads) {
    const x = overrideKindOf(h);
    if (!x || (k && k !== x)) return undefined;
    k = x;
  }
  return k;
}

/**
 * 游標十字線（rec-pcb47：白色 `cursor` 以 50% 疊上去）。Small：以吸附點為中心的 80 px 十字（x−40…x+39，pcbprefs3-default）；
 * Full window：整個畫布（pcbprefs3-cursor-full）；45 degree：兩條穿過整個畫布的斜線（pcbprefs3-cursor-45）。螢幕座標（CSS px）。
 */
export function drawCrosshair(c: CanvasRenderingContext2D, mode: CrosshairMode, x: number, y: number, w: number, h: number, color: string): void {
  const px = Math.round(x);
  const py = Math.round(y);
  c.save();
  c.globalAlpha = 0.5;
  c.fillStyle = color;
  c.strokeStyle = color;
  if (mode === 'full') {
    c.fillRect(0, py, w, 1);
    c.fillRect(px, 0, 1, py);
    c.fillRect(px, py + 1, 1, h - py - 1);
  } else if (mode === '45') {
    const d = Math.max(w, h);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(px + 0.5 - d, py + 0.5 - d);
    c.lineTo(px + 0.5 + d, py + 0.5 + d);
    c.moveTo(px + 0.5 - d, py + 0.5 + d);
    c.lineTo(px + 0.5 + d, py + 0.5 - d);
    c.stroke();
  } else {
    c.fillRect(px - 40, py, 80, 1);
    c.fillRect(px, py - 40, 1, 40);
    c.fillRect(px, py + 1, 1, 39);
  }
  c.restore();
}
