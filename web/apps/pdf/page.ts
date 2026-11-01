// 單一頁面的檢視：畫布、文字層、連結層。繪製時先畫到新的畫布再替換，縮放時不會閃白。
import { h } from '../../src/dom';
import { CSS_UNITS, normalizeRotation, outputScale } from './model';
import { pdfjs, type PDFDocument, type PDFPage, type PDFViewport } from './engine';

export interface LinkTarget {
  url?: string;
  dest?: string | unknown[];
}

export interface PageHost {
  doc: PDFDocument;
  zoom(): number;
  rotation(): number;
  onLink(t: LinkTarget): void;
  onTextLayer(view: PageView): void;
}

export type RenderState = 'empty' | 'rendering' | 'done';

export class PageView {
  readonly el: HTMLDivElement;
  state: RenderState = 'empty';
  /** 這一頁目前已繪製完成的 zoom／rotation（用來判斷是否需要重繪）。 */
  drawnKey = '';
  /** 文字層（搜尋標示用）。 */
  textLayer: InstanceType<typeof pdfjs.TextLayer> | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private textDiv: HTMLDivElement | null = null;
  private linkDiv: HTMLDivElement | null = null;
  private page: PDFPage | null = null;
  private task: { cancel(): void } | null = null;
  private generation = 0;
  private label: HTMLElement;

  constructor(
    readonly index: number,
    private host: PageHost,
  ) {
    this.label = h('div', { class: 'page-label' }, String(index + 1));
    this.el = h('div', { class: 'page', 'data-page': String(index + 1) }, this.label);
  }

  setSize(w: number, h: number) {
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    this.el.style.setProperty('--total-scale-factor', String(this.host.zoom() * CSS_UNITS));
    // 已畫好的畫布先拉伸到新尺寸，等重繪完成再替換。
    if (this.canvas) {
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
    }
  }

  /** 載入頁面物件（只取一次）。 */
  async load(): Promise<PDFPage> {
    this.page ??= await this.host.doc.getPage(this.index + 1);
    return this.page;
  }

  /** 繪製；已是最新就略過。zoom／rotation 改變後會重繪。 */
  async render(): Promise<void> {
    const key = `${this.host.zoom()}|${this.host.rotation()}`;
    if (this.state === 'done' && this.drawnKey === key) return;
    if (this.state === 'rendering') this.cancel();
    const gen = ++this.generation;
    this.state = 'rendering';
    try {
      const page = await this.load();
      const rotation = normalizeRotation(page.rotate + this.host.rotation());
      const viewport = page.getViewport({ scale: this.host.zoom() * CSS_UNITS, rotation });
      const cssW = Math.floor(viewport.width);
      const cssH = Math.floor(viewport.height);
      const scale = outputScale(cssW, cssH, devicePixelRatio || 1);

      const canvas = h('canvas', { class: 'page-canvas' });
      canvas.width = Math.max(1, Math.floor(cssW * scale));
      canvas.height = Math.max(1, Math.floor(cssH * scale));
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      const task = page.render({ canvas, viewport, transform: [scale, 0, 0, scale, 0, 0], background: 'rgb(255,255,255)' });
      this.task = task;
      await task.promise;
      if (gen !== this.generation) return;
      this.swapCanvas(canvas);

      const [textDiv, link] = await Promise.all([this.buildTextLayer(page, viewport, gen), this.buildLinks(page, viewport)]);
      if (gen !== this.generation) return;
      this.textDiv?.remove();
      this.linkDiv?.remove();
      this.textDiv = textDiv;
      this.linkDiv = link;
      this.el.append(textDiv, link);
      this.el.style.setProperty('--total-scale-factor', String(viewport.scale));
      this.label.hidden = true;
      this.drawnKey = key;
      this.state = 'done';
      this.host.onTextLayer(this);
    } catch (e) {
      if (gen !== this.generation) return;
      this.state = 'empty';
      if ((e as { name?: string } | null)?.name !== 'RenderingCancelledException') {
        this.label.hidden = false;
        this.label.textContent = `第 ${this.index + 1} 頁無法顯示`;
        this.label.classList.add('error');
      }
    }
  }

  private swapCanvas(next: HTMLCanvasElement) {
    this.canvas?.remove();
    this.canvas = next;
    this.el.prepend(next);
  }

  private async buildTextLayer(page: PDFPage, viewport: PDFViewport, gen: number): Promise<HTMLDivElement> {
    const div = h('div', { class: 'textLayer' });
    const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: div, viewport });
    await layer.render();
    if (gen === this.generation) this.textLayer = layer;
    return div;
  }

  private async buildLinks(page: PDFPage, viewport: PDFViewport): Promise<HTMLDivElement> {
    const div = h('div', { class: 'linkLayer' });
    const annotations = (await page.getAnnotations({ intent: 'display' })) as { subtype?: string; rect?: number[]; url?: string; unsafeUrl?: string; dest?: string | unknown[] }[];
    for (const a of annotations) {
      if (a.subtype !== 'Link' || !a.rect || (!a.url && !a.unsafeUrl && !a.dest)) continue;
      const [rx1, ry1, rx2, ry2] = a.rect as [number, number, number, number];
      const [x1, y1] = viewport.convertToViewportPoint(rx1, ry1) as [number, number];
      const [x2, y2] = viewport.convertToViewportPoint(rx2, ry2) as [number, number];
      const target: LinkTarget = a.dest ? { dest: a.dest } : { url: a.url ?? a.unsafeUrl };
      const link = h('a', {
        class: 'pdf-link',
        href: '#',
        role: 'link',
        'aria-label': target.url ?? '前往目的地',
        onclick: (ev: MouseEvent) => {
          ev.preventDefault();
          this.host.onLink(target);
        },
      });
      link.style.left = `${Math.min(x1, x2)}px`;
      link.style.top = `${Math.min(y1, y2)}px`;
      link.style.width = `${Math.abs(x2 - x1)}px`;
      link.style.height = `${Math.abs(y2 - y1)}px`;
      div.append(link);
    }
    return div;
  }

  cancel() {
    this.generation++;
    try {
      this.task?.cancel();
    } catch {
      // 已完成
    }
    this.task = null;
  }

  /** 釋放畫布與文字層（離開視野的頁面），保留佔位以維持版面。 */
  release() {
    this.cancel();
    if (this.state === 'empty' && !this.canvas) return;
    this.canvas?.remove();
    this.canvas = null;
    this.textDiv?.remove();
    this.linkDiv?.remove();
    this.textDiv = this.linkDiv = null;
    this.textLayer = null;
    this.page?.cleanup();
    this.state = 'empty';
    this.drawnKey = '';
    this.label.hidden = false;
    this.label.classList.remove('error');
    this.label.textContent = String(this.index + 1);
  }

  get hasCanvas(): boolean {
    return this.canvas !== null;
  }
}
