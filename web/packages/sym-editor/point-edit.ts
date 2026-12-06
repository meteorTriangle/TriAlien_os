// 點編輯器拖曳矩形的邊時，「Keep pins attached when dragging edges」讓貼在該邊上的腳位跟著移動。
// 行為照 KiCad 10.0.8 實測（scripts/kicad10-ui/dialogs/rec-sympoint.sh）：拖邊的把手，腳位內側端點（連接端往本體方向 `length`）落在該邊上的
// 腳位，沿垂直於邊的方向移動同樣的距離；拖角的把手，腳位不動。矩形把手編號與 sch-tools 的 `pointHandles` 相同（0–3 角、4–7 邊）。
import { SList, type Vec2 } from '@webos/eda-core';

export interface PinGeom {
  at: Vec2;
  /** 朝本體的角度（度，y 向上）。 */
  angle: number;
  length: number;
}

export interface PinMove {
  /** 在傳入 pins 陣列的索引。 */
  index: number;
  dx: number;
  dy: number;
}

const TOL = 1e-3;
const num = (n: SList | undefined, i: number): number => (n ? n.argNum(i) : NaN);

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** 腳位內側端點（接到本體的那端）；四個直角方向不經三角函數，避免 1e-16 的誤差。 */
export function pinInnerEnd(p: PinGeom): Vec2 {
  const a = ((p.angle % 360) + 360) % 360;
  const [c, s] = a === 0 ? [1, 0] : a === 90 ? [0, 1] : a === 180 ? [-1, 0] : a === 270 ? [0, -1] : [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
  return { x: round6(p.at.x + p.length * c), y: round6(p.at.y + p.length * s) };
}

/**
 * 矩形 `rect` 的邊把手 `handleId`（4 下緣 y 最小、5 右緣 x 最大、6 上緣 y 最大、7 左緣 x 最小）拖到 `to` 時，
 * `pins` 之中要跟著移動的腳位；不是邊的把手或矩形資料不全時回傳空陣列。
 */
export function attachedPinMoves(rect: SList, handleId: number, to: Vec2, pins: readonly PinGeom[]): PinMove[] {
  if (handleId < 4 || handleId > 7) return [];
  const sx = num(rect.child('start'), 0);
  const sy = num(rect.child('start'), 1);
  const ex = num(rect.child('end'), 0);
  const ey = num(rect.child('end'), 1);
  if (![sx, sy, ex, ey].every(Number.isFinite)) return [];
  const x0 = Math.min(sx, ex);
  const x1 = Math.max(sx, ex);
  const y0 = Math.min(sy, ey);
  const y1 = Math.max(sy, ey);
  const horizontal = handleId === 4 || handleId === 6; // 水平的邊：沿 y 移動
  const edge = handleId === 4 ? y0 : handleId === 6 ? y1 : handleId === 5 ? x1 : x0;
  const delta = (horizontal ? to.y : to.x) - edge;
  if (delta === 0) return [];
  const moves: PinMove[] = [];
  pins.forEach((p, index) => {
    const e = pinInnerEnd(p);
    const onEdge = horizontal ? Math.abs(e.y - edge) <= TOL && e.x >= x0 - TOL && e.x <= x1 + TOL : Math.abs(e.x - edge) <= TOL && e.y >= y0 - TOL && e.y <= y1 + TOL;
    if (onEdge) moves.push(horizontal ? { index, dx: 0, dy: delta } : { index, dx: delta, dy: 0 });
  });
  return moves;
}

/** 矩形的 start／end 照 KiCad 的寫法：start 左上（x 最小、y 最大）、end 右下（x 最大、y 最小）。 */
export function normalizeRect(rect: SList): void {
  const s = rect.child('start');
  const e = rect.child('end');
  if (!s || !e) return;
  const sx = s.argNum(0);
  const sy = s.argNum(1);
  const ex = e.argNum(0);
  const ey = e.argNum(1);
  s.items.splice(1, s.items.length - 1, Math.min(sx, ex), Math.max(sy, ey));
  e.items.splice(1, e.items.length - 1, Math.max(sx, ex), Math.min(sy, ey));
}
