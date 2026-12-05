// KiCad 式可停靠面板（wxAUI 的簡化版）：面板停在畫布左側或右側，可關閉（View → Panels 重新開啟）、
// 移到另一側、拖曳邊界調整寬度；同一側的多個面板上下堆疊。版面依編輯器記在 localStorage（讀不到時用預設）。

export type DockSide = 'left' | 'right';

export interface DockPanelSpec {
  id: string;
  title: string;
  el: HTMLElement;
  side: DockSide;
  visible?: boolean;
  /** 高度依內容（Selection Filter），不平分剩餘空間。 */
  fixed?: boolean;
}

interface PanelState {
  spec: DockPanelSpec;
  side: DockSide;
  visible: boolean;
  box: HTMLElement;
}

interface SavedLayout {
  panels: Record<string, { side: DockSide; visible: boolean }>;
  width: Record<DockSide, number>;
}

export const DOCK_MIN_WIDTH = 160;
export const DOCK_MAX_WIDTH = 640;
const DEFAULT_WIDTH = 260;

/** 讀回的版面（不可信）：只接受已知面板、合法的邊與寬度。 */
export function parseDockLayout(raw: string | null, known: readonly string[]): SavedLayout {
  const out: SavedLayout = { panels: {}, width: { left: DEFAULT_WIDTH, right: DEFAULT_WIDTH } };
  let v: unknown;
  try {
    v = JSON.parse(raw ?? 'null');
  } catch {
    return out;
  }
  if (typeof v !== 'object' || v === null) return out;
  const o = v as { panels?: unknown; width?: unknown };
  if (typeof o.panels === 'object' && o.panels !== null) {
    for (const id of known) {
      const p = (o.panels as Record<string, unknown>)[id];
      if (typeof p !== 'object' || p === null) continue;
      const { side, visible } = p as { side?: unknown; visible?: unknown };
      if ((side === 'left' || side === 'right') && typeof visible === 'boolean') out.panels[id] = { side, visible };
    }
  }
  if (typeof o.width === 'object' && o.width !== null) {
    for (const s of ['left', 'right'] as const) {
      const w = (o.width as Record<string, unknown>)[s];
      if (typeof w === 'number' && Number.isFinite(w)) out.width[s] = clampWidth(w);
    }
  }
  return out;
}

export const clampWidth = (w: number): number => Math.round(Math.min(DOCK_MAX_WIDTH, Math.max(DOCK_MIN_WIDTH, w)));

export class Dock {
  /** 放在畫布（與工具列）左右兩側的容器。 */
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  private panels = new Map<string, PanelState>();
  private width: Record<DockSide, number>;
  private listeners = new Set<() => void>();

  constructor(
    private storageKey: string,
    specs: DockPanelSpec[],
  ) {
    const saved = parseDockLayout(this.load(), specs.map((s) => s.id));
    this.width = saved.width;
    this.left = this.area('left');
    this.right = this.area('right');
    for (const spec of specs) {
      const st = saved.panels[spec.id];
      this.panels.set(spec.id, { spec, side: st?.side ?? spec.side, visible: st?.visible ?? spec.visible ?? true, box: this.panelBox(spec) });
    }
    this.layout();
  }

  isVisible(id: string): boolean {
    return this.panels.get(id)?.visible ?? false;
  }

  sideOf(id: string): DockSide | undefined {
    return this.panels.get(id)?.side;
  }

  show(id: string, visible: boolean): void {
    const p = this.panels.get(id);
    if (!p || p.visible === visible) return;
    p.visible = visible;
    this.changed();
  }

  toggle(id: string): void {
    this.show(id, !this.isVisible(id));
  }

  /** 移到另一側（顯示在那一側的最下方）。 */
  moveToOtherSide(id: string): void {
    const p = this.panels.get(id);
    if (!p) return;
    p.side = p.side === 'left' ? 'right' : 'left';
    p.visible = true;
    // 移到 Map 尾端，讓它排在該側最後
    this.panels.delete(id);
    this.panels.set(id, p);
    this.changed();
  }

  setWidth(side: DockSide, w: number): void {
    this.width[side] = clampWidth(w);
    this.applyWidth(side);
    this.save();
    this.emit();
  }

  getWidth(side: DockSide): number {
    return this.width[side];
  }

  /** 面板顯示、位置或寬度改變時通知（App 據此調整畫布大小、更新選單勾選）。 */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    this.layout();
    this.save();
    this.emit();
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }

  private area(side: DockSide): HTMLElement {
    const el = document.createElement('div');
    el.className = `kui-dock ${side}`;
    const stack = document.createElement('div');
    stack.className = 'kui-dock-stack';
    const grip = document.createElement('div');
    grip.className = 'kui-dock-grip';
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-label', side === 'left' ? '調整左側面板寬度' : '調整右側面板寬度');
    grip.tabIndex = 0;
    grip.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      grip.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX;
      const w0 = this.width[side];
      const move = (e: PointerEvent): void => {
        const dx = e.clientX - x0;
        this.width[side] = clampWidth(side === 'left' ? w0 + dx : w0 - dx);
        this.applyWidth(side);
        this.emit();
      };
      const up = (): void => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        this.save();
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    grip.addEventListener('keydown', (ev) => {
      const step = ev.shiftKey ? 40 : 10;
      const grow = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
      const shrink = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
      if (ev.key !== grow && ev.key !== shrink) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.setWidth(side, this.width[side] + (ev.key === grow ? step : -step));
    });
    if (side === 'left') el.append(stack, grip);
    else el.append(grip, stack);
    return el;
  }

  private panelBox(spec: DockPanelSpec): HTMLElement {
    const box = document.createElement('section');
    box.className = spec.fixed ? 'kui-dock-panel fixed' : 'kui-dock-panel';
    box.dataset.panel = spec.id;
    const head = document.createElement('div');
    head.className = 'kui-dock-head';
    const title = document.createElement('span');
    title.className = 'kui-dock-title';
    title.textContent = spec.title;
    const move = document.createElement('button');
    move.type = 'button';
    move.className = 'kui-dock-btn';
    move.textContent = '⇄';
    move.addEventListener('click', () => this.moveToOtherSide(spec.id));
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'kui-dock-btn';
    close.textContent = '✕';
    close.title = `關閉 ${spec.title}（View → Panels 可重新開啟）`;
    close.setAttribute('aria-label', `關閉 ${spec.title}`);
    close.addEventListener('click', () => this.show(spec.id, false));
    head.append(title, move, close);
    const body = document.createElement('div');
    body.className = 'kui-dock-body';
    body.append(spec.el);
    box.append(head, body);
    return box;
  }

  private layout(): void {
    for (const side of ['left', 'right'] as const) {
      const area = side === 'left' ? this.left : this.right;
      const stack = area.querySelector('.kui-dock-stack')!;
      const shown = [...this.panels.values()].filter((p) => p.side === side && p.visible);
      // 依內容高度的面板固定在該側最下方（KiCad 的預設位置）
      stack.replaceChildren(...[...shown.filter((p) => !p.spec.fixed), ...shown.filter((p) => p.spec.fixed)].map((p) => p.box));
      for (const p of shown) {
        const btn = p.box.querySelector('.kui-dock-btn') as HTMLButtonElement;
        const other = side === 'left' ? '右側' : '左側';
        btn.title = `移到${other}`;
        btn.setAttribute('aria-label', `把 ${p.spec.title} 移到${other}`);
      }
      area.hidden = shown.length === 0;
      this.applyWidth(side);
    }
  }

  private applyWidth(side: DockSide): void {
    (side === 'left' ? this.left : this.right).style.width = `${this.width[side]}px`;
  }

  private load(): string | null {
    try {
      return localStorage.getItem(this.storageKey);
    } catch {
      return null;
    }
  }

  private save(): void {
    const panels: SavedLayout['panels'] = {};
    for (const [id, p] of this.panels) panels[id] = { side: p.side, visible: p.visible };
    try {
      localStorage.setItem(this.storageKey, JSON.stringify({ panels, width: this.width }));
    } catch {
      // 無法儲存（隱私模式等）：下次用預設版面
    }
  }
}
