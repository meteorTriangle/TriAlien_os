// KiCad 10.0.8 電路板內部的數值規則（D15-5，全部由 `scripts/kicad-oracle/pcb_edit.py` 讓 KiCad 存出的檔歸納，不看原始碼）：
// - 座標是整數奈米；檔案裡的 mm 最多 6 位小數，讀進來就是整數 nm。
// - 旋轉：角度先折到 [0, 360)，0／90／180／270 用精確交換，其他角度 x' = round(y·sin + x·cos)、y' = round(y·cos − x·sin)，
//   round 是四捨五入（0.5 遠離 0）。`editlab` 板上 4 個非 90° 倍數角度的封裝、120 個點，讀進來再存的 1 nm 漂移全部吻合。
// - 封裝的子物件在 KiCad 記憶體裡是絕對座標：讀檔時「絕對 = 位置 + 旋轉(局部, 角度)」，存檔時「局部 = 旋轉(絕對 − 位置, −角度)」，
//   兩次都取整，所以非 90° 倍數的封裝每讀寫一次可能差 1 nm。
import type { SList } from '@webos/eda-core';

export interface Pt {
  x: number;
  y: number;
}

/** mm（檔案裡的數字）→ 整數 nm。 */
export const nm = (mm: number): number => Math.round(mm * 1e6);
/** 整數 nm → mm（寫回檔案的數字）。 */
export const mm = (n: number): number => (n || 0) / 1e6;

/** 四捨五入到整數，0.5 遠離 0。 */
export const kiRound = (v: number): number => (v >= 0 ? Math.floor(v + 0.5) : -Math.floor(-v + 0.5));

/** 角度折到 [0, 360)。 */
export function norm360(a: number): number {
  let r = a % 360;
  if (r < 0) r += 360;
  return r === 0 ? 0 : r;
}

/** 角度折到 (−180, 180]。 */
export function norm180(a: number): number {
  let r = norm360(a);
  if (r > 180) r -= 360;
  return r === 0 ? 0 : r;
}

/** 以原點為中心、畫面上逆時針（Y 向下）旋轉整數 nm 座標。 */
export function rotNm(p: Pt, deg: number): Pt {
  const a = norm360(deg);
  const { x, y } = p;
  if (a === 0) return { x, y };
  if (a === 90) return { x: y, y: -x || 0 };
  if (a === 180) return { x: -x || 0, y: -y || 0 };
  if (a === 270) return { x: -y || 0, y: x };
  const r = (a * Math.PI) / 180;
  const s = Math.sin(r);
  const c = Math.cos(r);
  return { x: kiRound(y * s + x * c) || 0, y: kiRound(y * c - x * s) || 0 };
}

/** 以 `c` 為中心旋轉。 */
export const rotAround = (p: Pt, c: Pt, deg: number): Pt => {
  const r = rotNm({ x: p.x - c.x, y: p.y - c.y }, deg);
  return { x: r.x + c.x, y: r.y + c.y };
};

export const isCardinal = (deg: number): boolean => norm360(deg) % 90 === 0;

/** 讀 `(head x y …)` 的前兩個數字成 nm。 */
export const readPt = (n: SList, i = 0): Pt => ({ x: nm(n.argNum(i)), y: nm(n.argNum(i + 1)) });

/** 寫回 `(head x y …)` 的前兩個數字。 */
export function writePt(n: SList, p: Pt, i = 0): void {
  n.items[1 + i] = mm(p.x);
  n.items[2 + i] = mm(p.y);
}
