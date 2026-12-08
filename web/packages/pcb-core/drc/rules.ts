// DRC 的約束值（15-F）：Board Setup 的 Constraints（.kicad_pro 的 board.design_settings.rules），預設值是 pcbnew 新建專案存出的值。
// 自訂規則（.kicad_dru）與網路類別在後續批次加上。

export interface BoardRules {
  maxError: number;
  minClearance: number;
  minConnection: number;
  edgeClearance: number;
  holeClearance: number;
  holeToHole: number;
  minHole: number;
  microviaDiameter: number;
  microviaDrill: number;
  minResolvedSpokes: number;
  silkClearance: number;
  textHeight: number;
  textThickness: number;
  trackWidth: number;
  viaAnnular: number;
  viaDiameter: number;
  maskToCopper: number;
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function boardRules(project?: unknown): BoardRules {
  const r = ((project as { board?: { design_settings?: { rules?: Record<string, unknown> } } } | undefined)?.board?.design_settings?.rules ?? {}) as Record<string, unknown>;
  return {
    maxError: num(r.max_error, 0.005),
    minClearance: num(r.min_clearance, 0),
    minConnection: num(r.min_connection, 0),
    edgeClearance: num(r.min_copper_edge_clearance, 0.5),
    holeClearance: num(r.min_hole_clearance, 0.25),
    holeToHole: num(r.min_hole_to_hole, 0.25),
    minHole: num(r.min_through_hole_diameter, 0.3),
    microviaDiameter: num(r.min_microvia_diameter, 0.2),
    microviaDrill: num(r.min_microvia_drill, 0.1),
    minResolvedSpokes: num(r.min_resolved_spokes, 2),
    silkClearance: num(r.min_silk_clearance, 0),
    textHeight: num(r.min_text_height, 0.8),
    textThickness: num(r.min_text_thickness, 0.08),
    trackWidth: num(r.min_track_width, 0.2),
    viaAnnular: num(r.min_via_annular_width, 0.1),
    viaDiameter: num(r.min_via_diameter, 0.5),
    maskToCopper: num(r.solder_mask_to_copper_clearance, 0),
  };
}

/**
 * 訊息裡的長度：4 位小數加「 mm」；不是 0 卻小到 4 位小數會變 0 時用 3 位有效小數的指數（`1.000e-05 mm`，
 * RoyalBlue 盲孔的 drill 0.00001）。
 */
export function mmText(v: number): string {
  if (v !== 0 && Math.abs(v) < 0.00005) {
    const [m, e] = v.toExponential(3).split('e');
    const sign = e!.startsWith('-') ? '-' : '+';
    const digits = e!.replace(/^[-+]/, '').padStart(2, '0');
    return `${m}e${sign}${digits} mm`;
  }
  return `${v.toFixed(4)} mm`;
}
