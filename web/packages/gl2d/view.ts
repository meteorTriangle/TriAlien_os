// 2D 檢視（平移、縮放）與座標轉換。世界座標的 y 軸向下（與螢幕一致，KiCad 也是如此）。
// 單位：螢幕座標為 CSS 像素；zoom 為「每個世界單位幾個 CSS 像素」。

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface ViewOptions {
  width?: number;
  height?: number;
  cx?: number;
  cy?: number;
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
}

export class View2D {
  /** 畫面中心對應的世界座標。 */
  cx: number;
  cy: number;
  zoom: number;
  width: number;
  height: number;
  minZoom: number;
  maxZoom: number;

  constructor(o: ViewOptions = {}) {
    this.width = o.width ?? 1;
    this.height = o.height ?? 1;
    this.cx = o.cx ?? 0;
    this.cy = o.cy ?? 0;
    this.minZoom = o.minZoom ?? 1e-6;
    this.maxZoom = o.maxZoom ?? 1e6;
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, o.zoom ?? 1));
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  worldToScreen(x: number, y: number): Vec2 {
    return { x: (x - this.cx) * this.zoom + this.width / 2, y: (y - this.cy) * this.zoom + this.height / 2 };
  }

  screenToWorld(sx: number, sy: number): Vec2 {
    return { x: (sx - this.width / 2) / this.zoom + this.cx, y: (sy - this.height / 2) / this.zoom + this.cy };
  }

  /** 以螢幕像素平移（內容跟著滑鼠移動）。 */
  panBy(dxPx: number, dyPx: number): void {
    this.cx -= dxPx / this.zoom;
    this.cy -= dyPx / this.zoom;
  }

  /** 以螢幕上的一點為中心縮放：該點下的世界座標保持不變。 */
  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.screenToWorld(sx, sy);
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom * factor));
    const after = this.screenToWorld(sx, sy);
    this.cx += before.x - after.x;
    this.cy += before.y - after.y;
  }

  /** 讓 bounds 完整顯示在畫面內（留 paddingPx 邊距）。bounds 為空（寬高皆 0）時只置中。 */
  fitBounds(b: Bounds, paddingPx = 0): void {
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    this.cx = (b.minX + b.maxX) / 2;
    this.cy = (b.minY + b.maxY) / 2;
    const availW = Math.max(1, this.width - 2 * paddingPx);
    const availH = Math.max(1, this.height - 2 * paddingPx);
    const z = Math.min(w > 0 ? availW / w : Infinity, h > 0 ? availH / h : Infinity);
    if (Number.isFinite(z)) this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, z));
  }

  /** 目前畫面涵蓋的世界範圍。 */
  visibleBounds(): Bounds {
    const hw = this.width / 2 / this.zoom;
    const hh = this.height / 2 / this.zoom;
    return { minX: this.cx - hw, minY: this.cy - hh, maxX: this.cx + hw, maxY: this.cy + hh };
  }

  /** 螢幕像素長度換算為世界長度。 */
  pxToWorld(px: number): number {
    return px / this.zoom;
  }

  /**
   * 著色器用的 uniform：clip = world * (sx, sy) + (tx, ty)。
   * 世界座標先減去中心再縮放，所以座標很大時精度仍然足夠。
   */
  uniforms(): { scale: [number, number]; center: [number, number]; screen: [number, number, number] } {
    return {
      scale: [(2 * this.zoom) / this.width, (-2 * this.zoom) / this.height],
      center: [this.cx, this.cy],
      screen: [this.width, this.height, this.zoom],
    };
  }

  /** 3×3 矩陣（欄優先），world → clip；給需要矩陣的使用者。 */
  matrix(): Float32Array {
    const sx = (2 * this.zoom) / this.width;
    const sy = (-2 * this.zoom) / this.height;
    // prettier-ignore
    return new Float32Array([
      sx, 0, 0,
      0, sy, 0,
      -this.cx * sx, -this.cy * sy, 1,
    ]);
  }

  clone(): View2D {
    return new View2D(this);
  }
}

export function boundsUnion(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function boundsContain(outer: Bounds, inner: Bounds): boolean {
  return outer.minX <= inner.minX && outer.maxX >= inner.maxX && outer.minY <= inner.minY && outer.maxY >= inner.maxY;
}

/** 點到線段的距離。 */
export function distToSegment(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

/** 線段是否與矩形相交（含線段完全在矩形內）。Liang–Barsky。 */
export function segmentIntersectsRect(x0: number, y0: number, x1: number, y1: number, r: Bounds): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return clip(-dx, x0 - r.minX) && clip(dx, r.maxX - x0) && clip(-dy, y0 - r.minY) && clip(dy, r.maxY - y0);
}
