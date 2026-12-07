// 電路板／封裝編輯器的 Appearance 面板（KiCad 10.0.8 實測的結構）：
// Layers 與 Objects 兩個分頁；Layers 每列是 色票、眼睛、名稱，作用層列有箭頭記號；底下有「Layer Display Options」摺疊區
// （Inactive layers 的 Normal／Dim／Hide、Flip board view）；最下面是 Presets 與 Viewports 下拉選單。
// 這個元件只管畫面與事件，狀態（誰可見）由呼叫端的資料決定，改了之後呼叫 `onChange`。
import { el } from './popup';

export interface AppearanceLayerRow {
  id: string;
  name: string;
  color: string;
  alpha?: number;
}
export interface AppearanceObjectRow {
  id: string;
  name: string;
  color?: string;
  opacity?: boolean;
}
export interface AppearanceModel {
  layers: Record<string, boolean>;
  objects: Record<string, boolean>;
  opacity: Record<string, number>;
  inactive: 'normal' | 'dim' | 'hide';
  flip: boolean;
  active: string;
}
export interface PresetEntry {
  name: string;
  /** 使用者存的才能刪除。 */
  user?: boolean;
}
export interface BoardAppearanceOptions {
  layers: readonly AppearanceLayerRow[];
  objects: readonly AppearanceObjectRow[];
  model: AppearanceModel;
  /** `Inner layers` 列放在哪一列之後（KiCad：F.Cu 後面）與它的色票。 */
  innerAfter?: string;
  innerColor?: string;
  presets(): readonly PresetEntry[];
  viewports(): readonly PresetEntry[];
  /** 目前層狀態對應哪個 preset 名稱（沒有 → `---`）。 */
  currentPreset(): string | undefined;
  currentViewport(): string | undefined;
  onChange(): void;
  onActiveLayer(id: string): void;
  onPreset(name: string): void;
  onSavePreset(): void;
  onDeletePreset(): void;
  onViewport(name: string): void;
  onSaveViewport(): void;
  onDeleteViewport(): void;
  /** 點色票（之後接色彩選擇）。 */
  onSwatch?(kind: 'layer' | 'object', id: string): void;
}

const EYE_OPEN = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2.4" fill="currentColor"/></svg>';
const EYE_SHUT = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.35"/><path d="M2 14L14 2" stroke="currentColor" stroke-width="1.2" opacity="0.6"/></svg>';

export class BoardAppearance {
  readonly el = el('div', 'kui-appearance');
  private tab: 'layers' | 'objects' = 'layers';
  private readonly body = el('div', 'kui-app-body');
  private readonly tabs = el('div', 'kui-app-tabs');
  private readonly presetSel = el('select', 'kui-app-select') as HTMLSelectElement;
  private readonly viewSel = el('select', 'kui-app-select') as HTMLSelectElement;
  private optionsOpen = false;

  constructor(private readonly o: BoardAppearanceOptions) {
    for (const [id, label] of [['layers', 'Layers'], ['objects', 'Objects']] as const) {
      const b = el('button', 'kui-app-tab', label);
      b.type = 'button';
      b.dataset.tab = id;
      b.addEventListener('click', () => {
        this.tab = id;
        this.render();
      });
      this.tabs.append(b);
    }
    this.presetSel.addEventListener('change', () => this.pickPreset(this.presetSel, 'preset'));
    this.viewSel.addEventListener('change', () => this.pickPreset(this.viewSel, 'viewport'));
    const presetLabel = el('label', 'kui-app-label', 'Presets (Ctrl+Tab):');
    const viewLabel = el('label', 'kui-app-label', 'Viewports (Shift+Tab):');
    this.el.append(this.tabs, this.body, presetLabel, this.presetSel, viewLabel, this.viewSel);
    this.render();
  }

  /** 狀態在外面被改（例如套用 preset）後重畫。 */
  refresh(): void {
    this.render();
  }

  /** Ctrl+Tab：下一個 preset。 */
  cyclePreset(back = false): void {
    const names = this.o.presets().map((p) => p.name);
    if (names.length === 0) return;
    const cur = this.o.currentPreset();
    const i = cur === undefined ? -1 : names.indexOf(cur);
    this.o.onPreset(names[(i + (back ? -1 : 1) + names.length) % names.length]!);
    this.render();
  }

  cycleViewport(): void {
    const names = this.o.viewports().map((p) => p.name);
    if (names.length === 0) return;
    const cur = this.o.currentViewport();
    this.o.onViewport(names[((cur === undefined ? -1 : names.indexOf(cur)) + 1) % names.length]!);
    this.render();
  }

  private pickPreset(sel: HTMLSelectElement, kind: 'preset' | 'viewport'): void {
    const v = sel.value;
    if (v === '__save') (kind === 'preset' ? this.o.onSavePreset : this.o.onSaveViewport)();
    else if (v === '__delete') (kind === 'preset' ? this.o.onDeletePreset : this.o.onDeleteViewport)();
    else if (v !== '') (kind === 'preset' ? this.o.onPreset : this.o.onViewport)(v);
    this.render();
  }

  private fillSelect(sel: HTMLSelectElement, entries: readonly PresetEntry[], current: string | undefined, save: string, del: string): void {
    sel.replaceChildren();
    const add = (value: string, text: string, disabled = false): void => {
      const op = document.createElement('option');
      op.value = value;
      op.textContent = text;
      op.disabled = disabled;
      sel.append(op);
    };
    for (const e of entries) add(e.name, e.name);
    add('', '---');
    add('__save', save);
    add('__delete', del, !entries.some((e) => e.user));
    sel.value = current ?? '';
  }

  private swatch(color: string, alpha: number | undefined, kind: 'layer' | 'object', id: string): HTMLElement {
    const s = el('span', 'kui-app-swatch');
    s.style.background = color;
    if (alpha !== undefined && alpha < 1) s.style.opacity = String(Math.max(0.35, alpha));
    s.dataset.swatch = id;
    s.addEventListener('click', (e) => {
      e.stopPropagation();
      this.o.onSwatch?.(kind, id);
    });
    return s;
  }

  private eye(on: boolean, set: (v: boolean) => void, label: string): HTMLElement {
    const b = el('button', 'kui-app-eye');
    b.type = 'button';
    b.innerHTML = on ? EYE_OPEN : EYE_SHUT;
    b.setAttribute('aria-label', `${on ? 'Hide' : 'Show'} ${label}`);
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      set(!on);
      this.o.onChange();
      this.render();
    });
    return b;
  }

  private render(): void {
    for (const b of this.tabs.querySelectorAll<HTMLElement>('.kui-app-tab')) b.classList.toggle('selected', b.dataset.tab === this.tab);
    const m = this.o.model;
    this.body.replaceChildren();
    if (this.tab === 'layers') {
      const list = el('div', 'kui-app-list');
      const row = (l: AppearanceLayerRow, active: boolean): HTMLElement => {
        const r = el('div', `kui-app-row${active ? ' active' : ''}`);
        r.dataset.layer = l.id;
        r.append(el('span', 'kui-app-arrow', active ? '▸' : ''), this.swatch(l.color, l.alpha, 'layer', l.id), this.eye(m.layers[l.id] !== false, (v) => (m.layers[l.id] = v), l.name), el('span', 'kui-app-name', l.name));
        if (l.id !== 'Inner') r.addEventListener('click', () => this.o.onActiveLayer(l.id));
        return r;
      };
      for (const l of this.o.layers) {
        list.append(row(l, l.id === m.active));
        if (l.id === (this.o.innerAfter ?? 'F.Cu')) list.append(row({ id: 'Inner', name: 'Inner layers', color: this.o.innerColor ?? '#7fc87f' }, false));
      }
      this.body.append(list, this.options());
    } else {
      const list = el('div', 'kui-app-list');
      for (const ob of this.o.objects) {
        const r = el('div', 'kui-app-row');
        r.dataset.object = ob.id;
        r.append(ob.color ? this.swatch(ob.color, undefined, 'object', ob.id) : el('span', 'kui-app-swatch none'), this.eye(m.objects[ob.id] !== false, (v) => (m.objects[ob.id] = v), ob.name), el('span', 'kui-app-name', ob.name));
        if (ob.opacity) {
          const sl = document.createElement('input');
          sl.type = 'range';
          sl.min = '0';
          sl.max = '100';
          sl.value = String(m.opacity[ob.id] ?? 100);
          sl.className = 'kui-app-slider';
          sl.setAttribute('aria-label', `${ob.name} opacity`);
          sl.addEventListener('input', () => {
            m.opacity[ob.id] = Number(sl.value);
            this.o.onChange();
          });
          r.append(sl);
        }
        list.append(r);
      }
      this.body.append(list);
    }
    this.fillSelect(this.presetSel, this.o.presets(), this.o.currentPreset(), 'Save preset...', 'Delete preset...');
    this.fillSelect(this.viewSel, this.o.viewports(), this.o.currentViewport(), 'Save viewport...', 'Delete viewport...');
  }

  private options(): HTMLElement {
    const m = this.o.model;
    const box = el('div', 'kui-app-options');
    const head = el('button', 'kui-app-optshead', `${this.optionsOpen ? '▾' : '▸'}Layer Display Options`);
    head.type = 'button';
    head.addEventListener('click', () => {
      this.optionsOpen = !this.optionsOpen;
      this.render();
    });
    box.append(head);
    if (this.optionsOpen) {
      const body = el('div', 'kui-app-optsbody');
      body.append(el('div', '', 'Inactive layers (H):'));
      for (const [v, label] of [['normal', 'Normal'], ['dim', 'Dim'], ['hide', 'Hide']] as const) {
        const lab = el('label', 'kui-app-radio');
        const r = document.createElement('input');
        r.type = 'radio';
        r.name = 'kui-app-inactive';
        r.checked = m.inactive === v;
        r.addEventListener('change', () => {
          m.inactive = v;
          this.o.onChange();
        });
        lab.append(r, label);
        body.append(lab);
      }
      const flipLab = el('label', 'kui-app-radio');
      const flip = document.createElement('input');
      flip.type = 'checkbox';
      flip.checked = m.flip;
      flip.addEventListener('change', () => {
        m.flip = flip.checked;
        this.o.onChange();
        this.render();
      });
      flipLab.append(flip, 'Flip board view');
      body.append(document.createElement('hr'), flipLab);
      box.append(body);
    }
    return box;
  }
}
