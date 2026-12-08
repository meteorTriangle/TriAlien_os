// KiCad 式可停靠面板（wxAUI 的簡化版）：面板停在畫布左側或右側，可關閉（View → Panels 重新開啟）、
// 移到另一側、拖曳邊界調整寬度；同一側的多個面板上下堆疊，面板之間的分隔條可以上下拖曳分配高度
// （wxAUI 的 sash；比例依面板記住）。拖曳面板標題列可以拉出來變成浮動面板
// （可移動、調整大小，雙擊標題列或拖回左右兩側貼邊處就停靠回去）。版面依編輯器記在 localStorage（讀不到時用預設）。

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

/** 浮動面板的位置與大小（視窗座標，px）。 */
export interface FloatRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PanelState {
  spec: DockPanelSpec;
  side: DockSide;
  visible: boolean;
  box: HTMLElement;
  /** 有值＝浮動中。 */
  float?: FloatRect;
  /** 與同一側其他面板分配高度的比例（flex-grow）。 */
  weight: number;
  /** 依內容高度的面板被使用者拖曳分隔條後的固定高度（px）；沒有值＝依內容。 */
  height?: number;
}

interface SavedLayout {
  panels: Record<string, { side: DockSide; visible: boolean; float?: FloatRect; weight?: number; height?: number }>;
  width: Record<DockSide, number>;
}

export const FLOAT_MIN = { w: 180, h: 110 };

/** 把浮動面板的矩形限制在視窗內（至少留標題列在畫面上）、大小不小於最小值。 */
export function clampFloat(r: FloatRect, view: { w: number; h: number }): FloatRect {
  const w = Math.round(Math.min(Math.max(r.w, FLOAT_MIN.w), Math.max(view.w, FLOAT_MIN.w)));
  const h = Math.round(Math.min(Math.max(r.h, FLOAT_MIN.h), Math.max(view.h, FLOAT_MIN.h)));
  const x = Math.round(Math.min(Math.max(r.x, 0), Math.max(view.w - w, 0)));
  const y = Math.round(Math.min(Math.max(r.y, 0), Math.max(view.h - 24, 0)));
  return { x, y, w, h };
}

/** 放開浮動面板時指標在哪：進入或貼近某一側的停靠區（`edge` px 內）就回傳那一側，否則 undefined（維持浮動）。 */
export function dropSide(x: number, areas: Record<DockSide, { left: number; right: number } | undefined>, view: { w: number }, edge = 48): DockSide | undefined {
  for (const side of ['left', 'right'] as const) {
    const a = areas[side];
    if (a ? x >= a.left - edge && x <= a.right + edge : side === 'left' ? x <= edge : x >= view.w - edge) return side;
  }
  return undefined;
}

export const DOCK_MIN_WIDTH = 160;
export const DOCK_MAX_WIDTH = 640;
const DEFAULT_WIDTH = 260;
/** 拖曳後的固定高度上限（px；讀回的設定不可信）。 */
const MAX_FIXED_HEIGHT = 2000;

/** 讀回的版面（不可信）：只接受已知面板、合法的邊與寬度；沒記錄的寬度用 `defaults`（各編輯器的預設）。 */
export function parseDockLayout(raw: string | null, known: readonly string[], defaults: Partial<Record<DockSide, number>> = {}): SavedLayout {
  const out: SavedLayout = { panels: {}, width: { left: clampWidth(defaults.left ?? DEFAULT_WIDTH), right: clampWidth(defaults.right ?? DEFAULT_WIDTH) } };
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
      const { side, visible, float } = p as { side?: unknown; visible?: unknown; float?: unknown };
      if ((side === 'left' || side === 'right') && typeof visible === 'boolean') {
        out.panels[id] = { side, visible };
        const f = float as Partial<Record<keyof FloatRect, unknown>> | undefined;
        if (typeof f === 'object' && f !== null && [f.x, f.y, f.w, f.h].every((n) => typeof n === 'number' && Number.isFinite(n))) out.panels[id]!.float = { x: f.x as number, y: f.y as number, w: f.w as number, h: f.h as number };
        const w = (p as { weight?: unknown }).weight;
        if (typeof w === 'number' && Number.isFinite(w) && w > 0) out.panels[id]!.weight = clampWeight(w);
        const h = (p as { height?: unknown }).height;
        if (typeof h === 'number' && Number.isFinite(h)) out.panels[id]!.height = clampFixedHeight(h);
      }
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

/** 面板高度比例的範圍（讀回的設定不可信）。 */
export const clampWeight = (w: number): number => Math.round(Math.min(50, Math.max(0.02, w)) * 1000) / 1000;

/** 面板最小高度（px；與 CSS 的 .kui-dock-panel min-height 相同）。 */
export const DOCK_MIN_PANEL_HEIGHT = 80;

export const clampFixedHeight = (h: number): number => Math.round(Math.min(MAX_FIXED_HEIGHT, Math.max(DOCK_MIN_PANEL_HEIGHT, h)));

/**
 * 拖曳可伸縮面板與其下方依內容高度面板（Selection Filter）之間的分隔條：下面的面板高度 `hb`，
 * 上面所有可伸縮面板合計 `flexTotal`（共 `flexCount` 個），指標移動 `dy`。下面的面板改用固定高度，
 * 可伸縮面板依比例分剩下的空間，各自不小於 `min`。回傳新的固定高度。
 */
export function fixedSashHeight(hb: number, flexTotal: number, flexCount: number, dy: number, min = DOCK_MIN_PANEL_HEIGHT): number {
  const hi = Math.max(hb, hb + flexTotal - min * flexCount);
  return Math.round(Math.min(Math.max(hb - dy, Math.min(min, hb)), hi));
}

/**
 * 拖曳兩個相鄰面板之間的分隔條：上面的面板高度 `ha`、下面的 `hb`（px），比例 `wa`、`wb`，指標移動 `dy`。
 * 兩者的總高度與總比例不變，各自不小於 `min`；回傳新的比例。
 */
export function sashWeights(ha: number, hb: number, wa: number, wb: number, dy: number, min = DOCK_MIN_PANEL_HEIGHT): [number, number] {
  const total = ha + hb;
  const lo = Math.min(min, total / 2);
  const na = Math.min(Math.max(ha + dy, lo), total - lo);
  const sum = wa + wb;
  return [clampWeight((sum * na) / total), clampWeight((sum * (total - na)) / total)];
}

export class Dock {
  /** 放在畫布（與工具列）左右兩側的容器。 */
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  private panels = new Map<string, PanelState>();
  /** 浮動面板所在的圖層（固定在視窗上）。 */
  private readonly floating: HTMLElement;
  private width: Record<DockSide, number>;
  private listeners = new Set<() => void>();

  constructor(
    private storageKey: string,
    specs: DockPanelSpec[],
    /** 各側的預設寬度（px；KiCad 各編輯器不同，例如原理圖編輯器左側 302）。 */
    opts: { width?: Partial<Record<DockSide, number>> } = {},
  ) {
    const saved = parseDockLayout(this.load(), specs.map((s) => s.id), opts.width);
    this.width = saved.width;
    this.left = this.area('left');
    this.right = this.area('right');
    this.floating = document.createElement('div');
    this.floating.className = 'kui-dock-floats';
    document.body.append(this.floating);
    for (const spec of specs) {
      const st = saved.panels[spec.id];
      this.panels.set(spec.id, { spec, side: st?.side ?? spec.side, visible: st?.visible ?? spec.visible ?? true, box: this.panelBox(spec), float: st?.float, weight: st?.weight ?? 1, height: spec.fixed ? st?.height : undefined });
    }
    for (const p of this.panels.values()) this.watchResize(p);
    this.layout();
    window.addEventListener('resize', () => this.layout());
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

  isFloating(id: string): boolean {
    return !!this.panels.get(id)?.float;
  }

  /** 浮動面板停靠回 `side`（沒給就是它上次停靠的那一側）；沒有浮動時什麼都不做。 */
  dock(id: string, side?: DockSide): void {
    const p = this.panels.get(id);
    if (!p?.float) return;
    p.float = undefined;
    if (side) p.side = side;
    this.panels.delete(id);
    this.panels.set(id, p);
    this.changed();
  }

  /** 移到另一側（顯示在那一側的最下方）；浮動中的面板改為停靠回原來那一側。 */
  moveToOtherSide(id: string): void {
    const p = this.panels.get(id);
    if (!p) return;
    if (p.float) return this.dock(id);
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
    head.title = '拖曳標題列可拉出浮動面板；雙擊在浮動與停靠之間切換';
    const title = document.createElement('span');
    title.className = 'kui-dock-title';
    title.textContent = spec.title;
    const move = document.createElement('button');
    move.type = 'button';
    move.className = 'kui-dock-btn';
    move.textContent = '⇄';
    move.addEventListener('click', () => this.moveToOtherSide(spec.id));
    head.addEventListener('pointerdown', (ev) => this.dragStart(spec.id, ev));
    head.addEventListener('dblclick', (ev) => {
      if ((ev.target as Element).closest('button')) return;
      const p = this.panels.get(spec.id);
      if (p?.float) this.dock(spec.id);
      else if (p) this.floatPanel(spec.id);
    });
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
      const shown = [...this.panels.values()].filter((p) => p.side === side && p.visible && !p.float);
      // 依內容高度的面板固定在該側最下方（KiCad 的預設位置）；可伸縮的相鄰面板之間放分隔條
      // 依內容高度的面板上方也有分隔條（KiCad 可以把 Selection Filter 拉高），拖曳後改用固定高度
      const flex = shown.filter((p) => !p.spec.fixed);
      const nodes: HTMLElement[] = [];
      flex.forEach((p, i) => {
        if (i > 0) nodes.push(this.sash(flex[i - 1]!, p));
        p.box.style.flexGrow = String(p.weight);
        nodes.push(p.box);
      });
      for (const p of shown.filter((q) => q.spec.fixed)) {
        if (flex.length) nodes.push(this.fixedSash(flex, p));
        nodes.push(p.box);
      }
      stack.replaceChildren(...nodes);
      for (const p of shown) {
        const btn = p.box.querySelector('.kui-dock-btn') as HTMLButtonElement;
        const other = side === 'left' ? '右側' : '左側';
        btn.title = `移到${other}`;
        btn.setAttribute('aria-label', `把 ${p.spec.title} 移到${other}`);
        this.setBoxFloating(p, false);
      }
      area.hidden = shown.length === 0;
      this.applyWidth(side);
    }
    const floats = [...this.panels.values()].filter((p) => p.float && p.visible);
    for (const p of floats) {
      p.float = clampFloat(p.float!, { w: window.innerWidth, h: window.innerHeight });
      this.setBoxFloating(p, true);
    }
    this.floating.replaceChildren(...floats.map((p) => p.box));
  }

  /** 兩個相鄰面板之間的分隔條：上下拖曳（或聚焦後按 ↑ ↓，Shift 一次 40 px）分配兩者的高度。 */
  private sash(a: PanelState, b: PanelState): HTMLElement {
    const el = document.createElement('div');
    el.className = 'kui-dock-sash';
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-orientation', 'horizontal');
    el.setAttribute('aria-label', `調整 ${a.spec.title} 與 ${b.spec.title} 的高度`);
    el.tabIndex = 0;
    const apply = (dy: number, ha: number, hb: number, wa: number, wb: number): void => {
      [a.weight, b.weight] = sashWeights(ha, hb, wa, wb, dy);
      a.box.style.flexGrow = String(a.weight);
      b.box.style.flexGrow = String(b.weight);
    };
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      el.classList.add('active');
      const y0 = ev.clientY;
      const ha = a.box.getBoundingClientRect().height;
      const hb = b.box.getBoundingClientRect().height;
      const wa = a.weight;
      const wb = b.weight;
      const move = (e: PointerEvent): void => apply(e.clientY - y0, ha, hb, wa, wb);
      const up = (): void => {
        el.classList.remove('active');
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        this.save();
        this.emit();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
    el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
      ev.preventDefault();
      ev.stopPropagation();
      const step = (ev.shiftKey ? 40 : 10) * (ev.key === 'ArrowUp' ? -1 : 1);
      apply(step, a.box.getBoundingClientRect().height, b.box.getBoundingClientRect().height, a.weight, b.weight);
      this.save();
      this.emit();
    });
    return el;
  }

  /** 可伸縮面板與下方依內容高度面板之間的分隔條：拖曳（或 ↑ ↓）改變下方面板的高度；雙擊恢復依內容。 */
  private fixedSash(flex: PanelState[], b: PanelState): HTMLElement {
    const el = document.createElement('div');
    el.className = 'kui-dock-sash';
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-orientation', 'horizontal');
    el.setAttribute('aria-label', `調整 ${b.spec.title} 的高度`);
    el.tabIndex = 0;
    const flexTotal = (): number => flex.reduce((t, p) => t + p.box.getBoundingClientRect().height, 0);
    const apply = (h: number): void => {
      b.height = h;
      b.box.style.height = `${h}px`;
    };
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      el.classList.add('active');
      const y0 = ev.clientY;
      const hb = b.box.getBoundingClientRect().height;
      const ft = flexTotal();
      const move = (e: PointerEvent): void => apply(fixedSashHeight(hb, ft, flex.length, e.clientY - y0));
      const up = (): void => {
        el.classList.remove('active');
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        this.save();
        this.emit();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
    el.addEventListener('dblclick', () => {
      b.height = undefined;
      b.box.style.height = '';
      this.save();
      this.emit();
    });
    el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
      ev.preventDefault();
      ev.stopPropagation();
      const step = (ev.shiftKey ? 40 : 10) * (ev.key === 'ArrowUp' ? -1 : 1);
      apply(fixedSashHeight(b.box.getBoundingClientRect().height, flexTotal(), flex.length, step));
      this.save();
      this.emit();
    });
    return el;
  }

  /** 浮動面板被使用者拉大縮小（CSS resize）時記下新的大小。 */
  private watchResize(p: PanelState): void {
    if (typeof ResizeObserver === 'undefined') return;
    new ResizeObserver(() => {
      const f = p.float;
      if (!f || !p.box.classList.contains('floating')) return;
      const w = Math.round(p.box.offsetWidth);
      const h = Math.round(p.box.offsetHeight);
      if (w === f.w && h === f.h) return;
      f.w = w;
      f.h = h;
      this.save();
    }).observe(p.box);
  }

  /** 浮動與停靠的外觀切換：位置與大小用 CSSOM 設定（CSP 不允許 style 屬性）。 */
  private setBoxFloating(p: PanelState, on: boolean): void {
    const box = p.box;
    box.classList.toggle('floating', on);
    const btn = box.querySelector('.kui-dock-btn') as HTMLButtonElement;
    if (on) {
      const f = p.float!;
      box.style.left = `${f.x}px`;
      box.style.top = `${f.y}px`;
      box.style.width = `${f.w}px`;
      box.style.height = `${f.h}px`;
      box.style.flexGrow = '';
      btn.title = `停靠回${p.side === 'left' ? '左側' : '右側'}`;
      btn.setAttribute('aria-label', `把 ${p.spec.title} 停靠回${p.side === 'left' ? '左側' : '右側'}`);
    } else {
      for (const k of ['left', 'top', 'width', 'height'] as const) box.style[k] = '';
      box.style.flexGrow = p.spec.fixed ? '' : String(p.weight);
      if (p.spec.fixed && p.height) box.style.height = `${p.height}px`;
    }
  }

  /** 讓面板浮動（位置與大小沿用目前在畫面上的樣子）。 */
  floatPanel(id: string): void {
    const p = this.panels.get(id);
    if (!p || p.float) return;
    const r = p.box.getBoundingClientRect();
    p.visible = true;
    p.float = { x: r.left + 24, y: r.top + 24, w: Math.max(r.width, 240), h: Math.min(Math.max(r.height, 160), 480) };
    this.changed();
  }

  /** 按在標題列上拖曳：移動超過 6 px 才開始（拉出停靠區就變浮動），放開時貼近左右兩側的停靠區就停靠。 */
  private dragStart(id: string, ev: PointerEvent): void {
    const p = this.panels.get(id);
    if (!p || ev.button !== 0 || (ev.target as Element).closest('button')) return;
    const start = p.float ? { ...p.float } : (() => {
      const r = p.box.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: Math.min(Math.max(r.height, 160), 480) };
    })();
    const x0 = ev.clientX;
    const y0 = ev.clientY;
    let moved = false;
    // 面板在拖曳中會從停靠區搬到浮動圖層（DOM 搬移會讓標題列失去指標擷取），所以監聽整個視窗
    const move = (e: PointerEvent): void => {
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      p.float = clampFloat({ ...start, x: start.x + dx, y: start.y + dy }, { w: window.innerWidth, h: window.innerHeight });
      p.visible = true;
      if (!p.box.classList.contains('floating')) this.layout();
      else this.setBoxFloating(p, true);
      this.emit();
    };
    const up = (e: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!moved) return;
      const rect = (a: HTMLElement) => (a.hidden ? undefined : { left: a.getBoundingClientRect().left, right: a.getBoundingClientRect().right });
      const side = dropSide(e.clientX, { left: rect(this.left), right: rect(this.right) }, { w: window.innerWidth });
      if (side) this.dock(id, side);
      else this.changed();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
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
    for (const [id, p] of this.panels) panels[id] = { side: p.side, visible: p.visible, ...(p.float ? { float: p.float } : {}), ...(p.weight !== 1 ? { weight: p.weight } : {}), ...(p.height ? { height: p.height } : {}) };
    try {
      localStorage.setItem(this.storageKey, JSON.stringify({ panels, width: this.width }));
    } catch {
      // 無法儲存（隱私模式等）：下次用預設版面
    }
  }
}
