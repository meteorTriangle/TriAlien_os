// 電路板／封裝編輯器的 Appearance 面板（KiCad 10.0.8 實測的結構）：
// Layers 與 Objects 兩個分頁；Layers 每列是 色票、眼睛、名稱，作用層列有箭頭記號；底下有「Layer Display Options」摺疊區
// （Inactive layers 的 Normal／Dim／Hide、Flip board view）；最下面是 Presets 與 Viewports 下拉選單。
// 這個元件只管畫面與事件，狀態（誰可見）由呼叫端的資料決定，改了之後呼叫 `onChange`。
import { el } from './popup';

const SWATCH_CHECKER = 'repeating-conic-gradient(#000 0 25%, #252525 0 50%) 0 0 / 8px 8px';
const rgba = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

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
  /** 色彩的透明度（主題的 rgba，例如 Ratsnest 0.349）。 */
  alpha?: number;
  opacity?: boolean;
  /** 沒有眼睛（PCB 編輯器的 Filled Shapes 只有透明度）。 */
  noEye?: boolean;
  /** 這一列前面有分隔線（PCB 編輯器的 Ratsnest 群組）。 */
  separator?: boolean;
}
export interface AppearanceNetRow {
  /** 識別用的名稱（網路：檔案內跳脫過的名稱）。 */
  name: string;
  /** 顯示的名稱（預設 `name`）。 */
  label?: string;
  /** 使用者設的網路顏色（沒有 → 格紋色票）。 */
  color?: string;
  /** 不畫色票（網路類別 Default：rec-pcb 的 Nets 分頁只有 POWER 有格紋色票）。 */
  noSwatch?: boolean;
}
/** Nets 分頁（PCB 編輯器；KiCad 10.0.8 rec-pcb：Nets 清單、Net Classes 清單、Net Display Options 摺疊區）。 */
export interface AppearanceNets {
  nets(): readonly AppearanceNetRow[];
  classes(): readonly AppearanceNetRow[];
  /** 網路／網路類別的眼睛（飛線顯示）。 */
  visible: Record<string, boolean>;
  /** Net colors（rec-pcb5：預設 Ratsnest）。 */
  netColorMode: 'all' | 'ratsnest' | 'none';
  /** Ratsnest display（rec-pcb5：預設 All）。 */
  ratsnestMode: 'all' | 'visible' | 'none';
  /** Nets 標題右邊的按鈕（KiCad：網路的選單）。 */
  onNetsButton?: (anchor: HTMLElement) => void;
  /** Net Classes 標題右邊的扳手（KiCad：開 Board Setup 的 Net Classes）。 */
  onNetClassSettings?: () => void;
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
  /** `Inner layers` 列放在哪一列之後（KiCad：F.Cu 後面）與它的色票；`null` 不顯示（PCB 編輯器列出每個內層）。 */
  innerAfter?: string | null;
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
  /** 有 Nets 分頁（PCB 編輯器）。 */
  nets?: AppearanceNets;
  /** 沒有顏色的物件列與網路列畫成格紋方塊（PCB 編輯器的錄影；封裝編輯器留空）。 */
  checkerSwatch?: boolean;
}

/** 自繪圖示：清單加一個紅點（網路選單）、扳手（網路類別設定）。 */
const NETS_ICON = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M2 3h9M2 6.5h9M2 10h6M2 13.5h6" stroke="currentColor" stroke-width="1.4"/><circle cx="12.5" cy="12" r="3" fill="#d0342c"/></svg>';
const WRENCH_ICON = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M10.8 1.6a3.8 3.8 0 0 0-3.6 5L2 11.8a1.5 1.5 0 0 0 2.2 2.2l5.2-5.2a3.8 3.8 0 0 0 5-3.6l-2.2 2.2-2-.4-.4-2z" fill="#2f6fd0"/></svg>';
const EYE_OPEN = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2.4" fill="currentColor"/></svg>';
const EYE_SHUT = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.35"/><path d="M2 14L14 2" stroke="currentColor" stroke-width="1.2" opacity="0.6"/></svg>';

export class BoardAppearance {
  readonly el = el('div', 'kui-appearance');
  private tab: 'layers' | 'objects' | 'nets' = 'layers';
  private netOptionsOpen = false;
  private readonly body = el('div', 'kui-app-body');
  private readonly tabs = el('div', 'kui-app-tabs');
  private readonly presetSel = el('select', 'kui-app-select') as HTMLSelectElement;
  private readonly viewSel = el('select', 'kui-app-select') as HTMLSelectElement;
  private optionsOpen = false;

  constructor(private readonly o: BoardAppearanceOptions) {
    const tabs: ['layers' | 'objects' | 'nets', string][] = [['layers', 'Layers'], ['objects', 'Objects']];
    if (o.nets) tabs.push(['nets', 'Nets']);
    for (const [id, label] of tabs) {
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
    // 半透明的顏色疊在黑色與 #252525 的 4 px 棋盤格上（KiCad 10.0.8 實測：Ratsnest、F.Mask、F.Paste 的色塊像素反推）
    s.style.background = alpha !== undefined && alpha < 1 ? `linear-gradient(${rgba(color, alpha)}, ${rgba(color, alpha)}), ${SWATCH_CHECKER}` : color;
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
        if (this.o.innerAfter !== null && l.id === (this.o.innerAfter ?? 'F.Cu')) list.append(row({ id: 'Inner', name: 'Inner layers', color: this.o.innerColor ?? '#7fc87f' }, false));
      }
      this.body.append(list, this.options());
    } else if (this.tab === 'nets' && this.o.nets) {
      this.body.append(this.netsTab(this.o.nets));
    } else {
      const list = el('div', 'kui-app-list');
      for (const ob of this.o.objects) {
        if (ob.separator) list.append(el('div', 'kui-app-sep'));
        const r = el('div', 'kui-app-row');
        r.dataset.object = ob.id;
        if (ob.opacity) r.classList.add('slider');
        r.append(ob.color ? this.swatch(ob.color, ob.alpha, 'object', ob.id) : this.emptySwatch(), ob.noEye ? el('span', 'kui-app-eye none') : this.eye(m.objects[ob.id] !== false, (v) => (m.objects[ob.id] = v), ob.name), el('span', 'kui-app-name', ob.name));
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

  private emptySwatch(): HTMLElement {
    return el('span', this.o.checkerSwatch ? 'kui-app-swatch checker' : 'kui-app-swatch none');
  }

  /** Nets 分頁：Nets 清單（色票、眼睛、名稱）、Net Classes 清單、Net Display Options。 */
  private netsTab(n: AppearanceNets): HTMLElement {
    const box = el('div', 'kui-app-nets');
    // 網路列：格紋色票、眼睛、名稱；網路類別列只有眼睛與名稱（rec-pcb4 的截圖）
    const section = (title: string, cls: string, rows: readonly AppearanceNetRow[], key: (name: string) => string, icon: string, act: ((b: HTMLElement) => void) | undefined): HTMLElement => {
      const sec = el('div', `kui-app-netsec ${cls}`);
      const head = el('div', 'kui-app-nethead');
      const btn = el('button', 'kui-app-netbtn');
      btn.type = 'button';
      btn.innerHTML = icon;
      btn.setAttribute('aria-label', `${title} options`);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        act?.(btn);
      });
      head.append(el('span', 'kui-app-name', title), btn);
      sec.append(head);
      const list = el('div', 'kui-app-list');
      for (const r of rows) {
        const row = el('div', 'kui-app-row');
        row.dataset.net = r.name;
        const label = r.label ?? r.name;
        row.append(r.color ? this.swatch(r.color, undefined, 'object', key(r.name)) : r.noSwatch ? el('span', 'kui-app-swatch none') : this.emptySwatch(), this.eye(n.visible[key(r.name)] !== false, (v) => (n.visible[key(r.name)] = v), label), el('span', 'kui-app-name', label));
        list.append(row);
      }
      sec.append(list);
      return sec;
    };
    box.append(
      section('Nets', 'nets', n.nets(), (s) => `net:${s}`, NETS_ICON, n.onNetsButton),
      section('Net Classes', 'classes', n.classes(), (s) => `class:${s}`, WRENCH_ICON, n.onNetClassSettings && (() => n.onNetClassSettings!())),
    );
    const opts = el('div', 'kui-app-options');
    const head = el('button', 'kui-app-optshead', `${this.netOptionsOpen ? '▾' : '▸'}Net Display Options`);
    head.type = 'button';
    head.addEventListener('click', () => {
      this.netOptionsOpen = !this.netOptionsOpen;
      this.render();
    });
    opts.append(head);
    if (this.netOptionsOpen) {
      const body = el('div', 'kui-app-optsbody');
      // 標題一行、選項排成一列（rec-pcb5 的截圖）
      const radios = <T extends string>(label: string, name: string, choices: readonly [T, string][], get: () => T, set: (v: T) => void): void => {
        body.append(el('div', '', label));
        const row = el('div', 'kui-app-radios');
        body.append(row);
        for (const [v, text] of choices) {
          const lab = el('label', 'kui-app-radio');
          const r = document.createElement('input');
          r.type = 'radio';
          r.name = name;
          r.checked = get() === v;
          r.addEventListener('change', () => {
            set(v);
            this.o.onChange();
          });
          lab.append(r, text);
          row.append(lab);
        }
      };
      radios('Net colors:', 'kui-app-netcolors', [['all', 'All'], ['ratsnest', 'Ratsnest'], ['none', 'None']], () => n.netColorMode, (v) => (n.netColorMode = v));
      radios('Ratsnest display:', 'kui-app-ratsnest', [['all', 'All'], ['visible', 'Visible layers'], ['none', 'None']], () => n.ratsnestMode, (v) => (n.ratsnestMode = v));
      opts.append(body);
    }
    box.append(opts);
    return box;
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
      const row = el('div', 'kui-app-radios');
      body.append(row);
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
        row.append(lab);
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
