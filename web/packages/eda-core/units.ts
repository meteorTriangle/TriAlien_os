/** 單位與常數。所有座標、長度都以毫米（mm）表示，角度以度表示。 */

export const MM_PER_INCH = 25.4;
/** 1 mil（千分之一吋）= 0.0254 mm。 */
export const MM_PER_MIL = 0.0254;
/** PCB 內部單位 nm；檔案最多 6 位小數（1 nm）。 */
export const NM_PER_MM = 1e6;
/** 原理圖預設格點 50 mil = 1.27 mm。 */
export const SCH_GRID_MM = 1.27;
/** 原理圖符號庫常用腳距 100 mil = 2.54 mm。 */
export const SCH_PIN_PITCH_MM = 2.54;
/** PCB 常用格點。 */
export const PCB_GRID_MM = 0.05;

export const mmToMil = (mm: number): number => mm / MM_PER_MIL;
export const milToMm = (mil: number): number => mil * MM_PER_MIL;
export const mmToInch = (mm: number): number => mm / MM_PER_INCH;
export const inchToMm = (inch: number): number => inch * MM_PER_INCH;

/** 四捨五入到 6 位小數（1 nm），避免浮點雜訊寫進檔案。 */
export function round6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

/** 對齊格點。 */
export function snap(n: number, grid: number): number {
  return round6(Math.round(n / grid) * grid);
}

/** 角度正規化到 [0, 360)。 */
export function normAngle(deg: number): number {
  const a = deg % 360;
  return a < 0 ? a + 360 : a;
}

/** 角度正規化到 (-180, 180]。 */
export function normAngleSigned(deg: number): number {
  const a = normAngle(deg);
  return a > 180 ? a - 360 : a;
}

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
