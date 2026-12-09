// 使用者座標（Origins & Axes）：PCB 與封裝編輯器的 Properties 面板和對話框裡的絕對座標（Position X／Y、Start／End…）
// 顯示成相對於顯示原點、依 X／Y 方向變號的值，輸入時換回檔案座標（KiCad 10.0.8 實測 rec-pcb50：顯示原點改成
// Drill/place file origin (62.23, 153.67)、X 向左、Y 向上後，U1 (179.07, 109.22) 在 Properties 與 Footprint Properties
// 都顯示 X −116.84、Y 44.45）。長度、偏移與相對移動不換算。每個編輯器（iframe）各有一份目前的換算。
import type { CoordTransform } from '@webos/kicad-ui';

export interface UserCoordsSpec {
  origin: { x: number; y: number };
  invertX: boolean;
  invertY: boolean;
}

/** 由原點與方向建立換算。 */
export function userCoordTransform(spec: () => UserCoordsSpec): CoordTransform {
  return {
    toUser: (axis, mm) => {
      const s = spec();
      return axis === 'x' ? (mm - s.origin.x) * (s.invertX ? -1 : 1) : (mm - s.origin.y) * (s.invertY ? -1 : 1);
    },
    fromUser: (axis, v) => {
      const s = spec();
      return axis === 'x' ? s.origin.x + v * (s.invertX ? -1 : 1) : s.origin.y + v * (s.invertY ? -1 : 1);
    },
  };
}

let current: CoordTransform | null = null;

/** 編輯器設定目前的換算（對話框用 toUser／fromUser 讀寫座標欄）。 */
export function setUserCoords(t: CoordTransform | null): void {
  current = t;
}

/** 檔案座標 → 顯示的使用者座標（mm）。 */
export const toUser = (axis: 'x' | 'y', mm: number): number => (current ? current.toUser(axis, mm) : mm);
/** 使用者輸入的座標 → 檔案座標（mm）。 */
export const fromUser = (axis: 'x' | 'y', v: number): number => (current ? current.fromUser(axis, v) : v);
/** 目前的換算（給 PropertyGrid）。 */
export const userCoords: CoordTransform = { toUser: (a, v) => toUser(a, v), fromUser: (a, v) => fromUser(a, v) };
