// 共用畫布與互動操作（Phase 12A）：格點／快速格點／覆寫／原點、相對座標與極座標、套索／包含相交框選、測量工具、點編輯與弧編輯模式。
import { fmtNum, type LengthUnits } from './property-grid';

export interface Pt {
  x: number;
  y: number;
}

export interface GridPreset {
  label: string;
  mm: number;
}

function fmtUnit(mm: number, units: LengthUnits): string {
  const v = units === 'in' ? mm / 25.4 : units === 'mils' ? (mm / 25.4) * 1000 : mm;
  return fmtNum(v);
}

export class CoordState {
  relOrigin: Pt = { x: 0, y: 0 };
  gridOrigin: Pt = { x: 0, y: 0 };
  polar = false;
  gridOverride = false;
  snap = true;
  fastGrid1Idx = 1; // e.g. 50 mil (1.27 mm)
  fastGrid2Idx = 2; // e.g. 25 mil (0.635 mm)
  activeFast: 1 | 2 = 1;
  gridIdx = 1;

  presets: readonly GridPreset[];

  constructor(presets: readonly GridPreset[]) {
    this.presets = presets;
    if (presets.length === 0) throw new Error('presets must not be empty');
    this.fastGrid1Idx = Math.min(1, presets.length - 1);
    this.fastGrid2Idx = Math.min(2, presets.length - 1);
    this.gridIdx = this.fastGrid1Idx;
  }

  /** 換一組格點（Preferences › Grids）：保持目前的格點大小（找不到時用快速格點 1）。 */
  setPresets(presets: readonly GridPreset[], fast1: number, fast2: number): void {
    if (presets.length === 0) return;
    const cur = this.gridMm;
    this.presets = presets;
    this.fastGrid1Idx = Math.min(fast1, presets.length - 1);
    this.fastGrid2Idx = Math.min(fast2, presets.length - 1);
    const i = presets.findIndex((p) => Math.abs(p.mm - cur) < 1e-6);
    this.gridIdx = i >= 0 ? i : this.fastGrid1Idx;
  }

  get gridMm(): number {
    return this.presets[this.gridIdx]?.mm ?? this.presets[0].mm;
  }

  setGridMm(mm: number): void {
    const idx = this.presets.findIndex((p) => Math.abs(p.mm - mm) < 1e-6);
    if (idx >= 0) this.gridIdx = idx;
  }

  gridNext(): number {
    this.gridIdx = Math.min(this.presets.length - 1, this.gridIdx + 1);
    return this.gridMm;
  }

  gridPrev(): number {
    this.gridIdx = Math.max(0, this.gridIdx - 1);
    return this.gridMm;
  }

  gridFast1(): number {
    this.activeFast = 1;
    this.gridIdx = this.fastGrid1Idx;
    return this.gridMm;
  }

  gridFast2(): number {
    this.activeFast = 2;
    this.gridIdx = this.fastGrid2Idx;
    return this.gridMm;
  }

  gridFastCycle(): number {
    return this.activeFast === 1 ? this.gridFast2() : this.gridFast1();
  }

  resetLocalCoords(at: Pt): void {
    this.relOrigin = { x: at.x, y: at.y };
  }

  setGridOrigin(at: Pt): void {
    this.gridOrigin = { x: at.x, y: at.y };
  }

  resetGridOrigin(): void {
    this.gridOrigin = { x: 0, y: 0 };
  }

  snapPoint(p: Pt, overrideMm?: number): Pt {
    if (!this.snap) return { x: p.x, y: p.y };
    const g = this.gridOverride && overrideMm ? overrideMm : this.gridMm;
    if (g <= 0) return { x: p.x, y: p.y };
    const ox = this.gridOrigin.x;
    const oy = this.gridOrigin.y;
    return {
      x: Math.round((p.x - ox) / g) * g + ox,
      y: Math.round((p.y - oy) / g) * g + oy,
    };
  }

  /** 狀態列的三個欄位，寫法照 KiCad（單位另有一欄，所以數值不帶單位）。 */
  formatCoords(p: Pt, units: LengthUnits): { abs: string; rel: string; grid: string } {
    const x = fmtUnit(p.x, units);
    const y = fmtUnit(p.y, units);
    const dxMm = p.x - this.relOrigin.x;
    const dyMm = p.y - this.relOrigin.y;
    const distMm = Math.hypot(dxMm, dyMm);
    let rel: string;
    if (this.polar) {
      const u = units === 'in' ? 'in' : units === 'mils' ? 'mil' : 'mm';
      const ang = ((Math.atan2(-dyMm, dxMm) * 180) / Math.PI).toFixed(2);
      rel = `r ${fmtUnit(distMm, units)} ${u}  θ ${ang}°`;
    } else {
      // KiCad 的 mils 距離顯示整數（例如 4400、4300 → dist 6152）
      const dist = units === 'mils' ? String(Math.round(distMm / 0.0254)) : fmtUnit(distMm, units);
      rel = `dx ${fmtUnit(dxMm, units)}  dy ${fmtUnit(dyMm, units)}  dist ${dist}`;
    }
    const grid = `grid ${fmtUnit(this.gridMm, units)}${this.gridOverride ? ' (ovr)' : ''}`;
    return { abs: `X ${x}  Y ${y}`, rel, grid };
  }
}

// ───────────── 選取：左→右包含、右→左相交、套索 ─────────────

/** KiCad 框選規則：從右往左拖曳為相交選取（crossing），從左往右為完全包含（enclosed）。 */
export const isCrossingBox = (start: Pt, end: Pt): boolean => end.x < start.x;

/** 點是否在多邊形內（ray casting，供套索選取）。 */
export function pointInPolygon(pt: Pt, poly: readonly Pt[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    const intersect = (a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y || 1e-12) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function boxInPolygon(box: { minX: number; minY: number; maxX: number; maxY: number }, poly: readonly Pt[], crossing: boolean): boolean {
  const corners: Pt[] = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ];
  if (crossing) {
    if (corners.some((c) => pointInPolygon(c, poly))) return true;
    return poly.some((p) => p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY);
  }
  return corners.every((c) => pointInPolygon(c, poly));
}

// ───────────── 測量工具（Ctrl+Shift+M） ─────────────

export class MeasureTool {
  active = false;
  start: Pt | null = null;
  end: Pt | null = null;

  begin(): void {
    this.active = true;
    this.start = null;
    this.end = null;
  }

  click(pt: Pt): 'started' | 'updated' {
    if (!this.start || (this.start && this.end && this.locked)) {
      this.start = { ...pt };
      this.end = { ...pt };
      this.locked = false;
      return 'started';
    }
    this.end = { ...pt };
    this.locked = true;
    return 'updated';
  }

  private locked = false;

  move(pt: Pt): void {
    if (this.active && this.start && !this.locked) this.end = { ...pt };
  }

  cancel(): void {
    this.active = false;
    this.start = null;
    this.end = null;
    this.locked = false;
  }

  metrics(units: LengthUnits): { dx: number; dy: number; dist: number; angleDeg: number; text: string } | null {
    if (!this.start || !this.end) return null;
    const dx = this.end.x - this.start.x;
    const dy = this.end.y - this.start.y;
    const dist = Math.hypot(dx, dy);
    const angleDeg = (Math.atan2(-dy, dx) * 180) / Math.PI;
    const u = units === 'in' ? 'in' : units === 'mils' ? 'mil' : 'mm';
    const text = `Dist: ${fmtUnit(dist, units)} ${u}  dX: ${fmtUnit(dx, units)}  dY: ${fmtUnit(dy, units)}  ∠: ${angleDeg.toFixed(2)}°`;
    return { dx, dy, dist, angleDeg, text };
  }
}

// ───────────── 點編輯器 & 弧編輯模式（Ctrl+Space） ─────────────

export type ArcEditMode = 'keep-center' | 'keep-endpoint' | 'keep-radius';

const ARC_MODES: readonly ArcEditMode[] = ['keep-center', 'keep-endpoint', 'keep-radius'];

export function cycleArcEditMode(cur: ArcEditMode): ArcEditMode {
  return ARC_MODES[(ARC_MODES.indexOf(cur) + 1) % ARC_MODES.length];
}

export interface VertexHandle {
  index: number;
  kind: 'vertex' | 'midpoint';
  x: number;
  y: number;
}

export function polygonHandles(pts: readonly Pt[], closed: boolean): VertexHandle[] {
  const out: VertexHandle[] = pts.map((p, i) => ({ index: i, kind: 'vertex', x: p.x, y: p.y }));
  const segCount = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push({ index: i, kind: 'midpoint', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  return out;
}

export function hitVertexHandle(handles: readonly VertexHandle[], pt: Pt, tolMm: number): VertexHandle | null {
  let best: VertexHandle | null = null;
  let bestD = tolMm;
  for (const h of handles) {
    const d = Math.hypot(h.x - pt.x, h.y - pt.y);
    if (d <= bestD) {
      bestD = d;
      best = h;
    }
  }
  return best;
}
