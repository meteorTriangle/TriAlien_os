// 板子的 Text & Graphics 預設（Board Setup › Text & Graphics），存在 .kicad_pro 的
// `board.design_settings.defaults`：各層類別的線寬、字寬／字高（size_h／size_v）、線寬、斜體、保持正向，
// 以及新標註的單位、格式、精度、箭頭長度（nm）與延伸線偏移（nm）。沒有 .kicad_pro 或沒有這一段時
// 用 KiCad 10.0.8 的預設（rec-pcb9：銅 0.2、絲印 0.1、User.Drawings 0.1、Edge.Cuts 0.05；絲印文字 1 × 1、線寬 0.1）。
import { DEFAULT_GRAPHIC_DEFAULTS, GRAPHIC_ROWS, type GraphicDefaults, type LayerClass } from '@webos/kicad-ui';

/** 新標註的格式（寫進 `(format …)` 與 `(style …)`）。 */
export interface BoardDimensionDefaults {
  /** 檔案的 `(units n)`：0 inches、1 mils、2 mm、3 automatic。 */
  units: number;
  /** `(units_format n)`：0 `1234`、1 `1234 mm`、2 `1234 (mm)`。 */
  unitsFormat: number;
  precision: number;
  suppressZeroes: boolean;
  /** `(text_position_mode n)`：0 outside、1 inline、2 manual。 */
  textPosition: number;
  keepTextAligned: boolean;
  arrowLength: number;
  extensionOffset: number;
}

export interface BoardDefaults extends GraphicDefaults {
  upright: Record<LayerClass, boolean>;
  dims: BoardDimensionDefaults;
}

const KEY: Record<LayerClass, string> = { silk: 'silk', copper: 'copper', edge: 'board_outline', courtyard: 'courtyard', fab: 'fab', other: 'other' };

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

export const DEFAULT_BOARD_DIMS: BoardDimensionDefaults = {
  units: 3,
  unitsFormat: 0,
  precision: 4,
  suppressZeroes: true,
  textPosition: 0,
  keepTextAligned: true,
  arrowLength: 1.27,
  extensionOffset: 0.5,
};

export function boardDefaults(project: unknown): BoardDefaults {
  const d = rec(rec(rec(rec(project).board).design_settings).defaults);
  const out: BoardDefaults = {
    classes: {} as GraphicDefaults['classes'],
    dimension: { ...DEFAULT_GRAPHIC_DEFAULTS.dimension },
    upright: {} as Record<LayerClass, boolean>,
    dims: { ...DEFAULT_BOARD_DIMS },
  };
  for (const { key } of GRAPHIC_ROWS) {
    const base = DEFAULT_GRAPHIC_DEFAULTS.classes[key];
    const k = KEY[key];
    // Edge Cuts、Courtyards 沒有文字設定：沿用 Other 的文字欄位
    const t = key === 'edge' || key === 'courtyard' ? 'other' : k;
    out.classes[key] = {
      lineWidth: num(d[`${k}_line_width`], base.lineWidth),
      textWidth: num(d[`${t}_text_size_h`], base.textWidth),
      textHeight: num(d[`${t}_text_size_v`], base.textHeight),
      textThickness: num(d[`${t}_text_thickness`], base.textThickness),
      italic: bool(d[`${t}_text_italic`], base.italic),
    };
    out.upright[key] = bool(d[`${t}_text_upright`], false);
  }
  const m = rec(d.dimensions);
  const dm = out.dims;
  dm.units = num(d.dimension_units, dm.units);
  dm.precision = num(d.dimension_precision, dm.precision);
  dm.unitsFormat = num(m.units_format, dm.unitsFormat);
  dm.suppressZeroes = bool(m.suppress_zeroes, dm.suppressZeroes);
  dm.textPosition = num(m.text_position, dm.textPosition);
  dm.keepTextAligned = bool(m.keep_text_aligned, dm.keepTextAligned);
  if (typeof m.arrow_length === 'number') dm.arrowLength = m.arrow_length / 1e6;
  if (typeof m.extension_offset === 'number') dm.extensionOffset = m.extension_offset / 1e6;
  return out;
}
