// 場景：圖層（顯示／隱藏、整層透明度、疊放順序）＋各種圖元批次。
import { ArcBatch, CircleBatch, LineBatch, TextBatch, TriBatch, type StrokeOptions, type WidthUnit } from './batch';
import type { GlyphAtlas } from './text';
import { boundsUnion, type Bounds } from './view';

export interface LayerOptions {
  visible?: boolean;
  /** 整層透明度 0–1（與各圖元顏色的 alpha 相乘）。 */
  alpha?: number;
  /** 疊放順序；數字大的在上面。預設為建立順序。 */
  order?: number;
}

export class Layer {
  visible: boolean;
  alpha: number;
  order: number;
  readonly lines: LineBatch[] = [];
  readonly arcs: ArcBatch[] = [];
  readonly circles: CircleBatch[] = [];
  readonly polygons: TriBatch[] = [];
  readonly texts: TextBatch[] = [];

  constructor(
    readonly id: string,
    opts: LayerOptions & { order: number },
  ) {
    this.visible = opts.visible ?? true;
    this.alpha = Math.max(0, Math.min(1, opts.alpha ?? 1));
    this.order = opts.order;
  }

  addLines(opts?: StrokeOptions, capacity?: number): LineBatch {
    const b = new LineBatch(opts, capacity);
    this.lines.push(b);
    return b;
  }

  addArcs(opts?: StrokeOptions): ArcBatch {
    const b = new ArcBatch(opts);
    this.arcs.push(b);
    return b;
  }

  addCircles(): CircleBatch {
    const b = new CircleBatch();
    this.circles.push(b);
    return b;
  }

  addPolygons(): TriBatch {
    const b = new TriBatch();
    this.polygons.push(b);
    return b;
  }

  addText(atlas: GlyphAtlas, sizeUnit: WidthUnit = 'world'): TextBatch {
    const b = new TextBatch(atlas, sizeUnit);
    this.texts.push(b);
    return b;
  }

  clear(): void {
    for (const b of [...this.lines, ...this.arcs, ...this.circles, ...this.polygons, ...this.texts]) b.clear();
  }

  bounds(): Bounds | null {
    let r: Bounds | null = null;
    for (const b of [...this.lines, ...this.arcs, ...this.circles, ...this.polygons, ...this.texts]) r = boundsUnion(r, b.bounds());
    return r;
  }
}

export class Scene {
  private map = new Map<string, Layer>();
  private seq = 0;

  /** 取得圖層；不存在時建立（opts 只在建立時使用）。 */
  layer(id: string, opts: LayerOptions = {}): Layer {
    let l = this.map.get(id);
    if (!l) {
      l = new Layer(id, { ...opts, order: opts.order ?? this.seq });
      this.seq++;
      this.map.set(id, l);
    }
    return l;
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  remove(id: string): boolean {
    return this.map.delete(id);
  }

  /** 由下往上的圖層（順序相同時依建立順序）。 */
  ordered(): Layer[] {
    return [...this.map.values()].sort((a, b) => a.order - b.order);
  }

  /** 所有可見圖層的外框；沒有圖元時為 null。 */
  bounds(visibleOnly = true): Bounds | null {
    let r: Bounds | null = null;
    for (const l of this.map.values()) if (!visibleOnly || l.visible) r = boundsUnion(r, l.bounds());
    return r;
  }
}
