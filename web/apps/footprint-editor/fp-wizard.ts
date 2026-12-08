// File › Create Footprint…（14-E，D14-13）：Footprint Wizard 視窗與 Footprint Generators 對話框。
// 版面與行為照 KiCad 10.0.8 的錄製（scripts/kicad10-ui/dialogs/rec-fpwiz.sh、rec-fpwiz2.sh）：
// - 開啟時先出現 Footprint Generators（分頁 Available Footprint Generators／Messages；列號、Name、Description；
//   左下 Update Python Modules，右下 Cancel、OK）；選了精靈，視窗標題變成 `Footprint Wizard [SOIC]`，沒選是
//   `Footprint Wizard [no wizard selected]`。
// - 工具列：Select wizard｜Reset｜Previous page、Next page｜Redraw、Zoom in、Zoom out、Zoom to fit｜Export。
// - 左上：參數頁清單＋參數表（Parameter／Value／Units；bool 是勾選框）；左下：建構訊息（與 KiCad 逐字相同，
//   見 fpwizards/framework.ts 的 runWizard）；右邊：封裝預覽、訊息面板（REF**／值、Board Side、Rotation、Status、
//   Footprint、3D-Shape、Doc、Keywords）與狀態列。
// - 改一個值按 Enter 就重建並縮放到整個封裝；參數有錯時訊息窗列出錯誤、預覽是空的。
// - Export 把封裝送到封裝編輯器（標題 `*SOIC-8 [Unsaved]`）並關閉精靈視窗。
// 精靈是重寫成 TypeScript 的內建精靈（沒有 Python），所以 Update Python Modules 停用、Messages 分頁說明這點。
import { FootprintDoc, type SList } from '@webos/eda-core';
import { buildScene, drawFootprint, fitView, kicadZoom, screenToWorld, zoomAt, type BoardPalette, type Scene, type View } from '@webos/fp-editor';
import { Params, WIZARDS, prepareWizards, runWizard, type FootprintWizard, type ParamDef, type WizardResult } from '@webos/fp-editor/fpwizards';
import { KiDialog, MessagePanel, iconElement, kdButton, notebook, type MessageField } from '@webos/kicad-ui';
import { clear, h } from '../../src/dom';

export interface WizardFrameDeps {
  palette: BoardPalette;
  /** 匯出到封裝編輯器；回傳 false（例如使用者沒有離開未存的封裝）時精靈視窗不關。 */
  exportFootprint(fp: SList): Promise<boolean>;
}

/** 預覽的格點（mm；KiCad 狀態列的 grid 0.5000）。 */
const GRID = 0.5;

/** Footprint Generators：選精靈；取消時 null。 */
export async function chooseGenerator(list: readonly FootprintWizard[], current: FootprintWizard | null): Promise<FootprintWizard | null> {
  let sel = Math.max(0, current ? list.indexOf(current) : 0);
  const rows: HTMLTableRowElement[] = [];
  const mark = (): void => rows.forEach((r, i) => r.classList.toggle('selected', i === sel));
  const d = new KiDialog({
    title: 'Footprint Generators',
    className: 'fpw-gen',
    footer: [kdButton('Update Python Modules', () => undefined, 'The footprint generators are built in (no Python modules to reload).')],
  });
  const body = h('tbody');
  list.forEach((w, i) => {
    const r = h('tr', { 'data-row': i }, h('th', {}, String(i + 1)), h('td', {}, w.name), h('td', {}, w.description));
    r.addEventListener('click', () => {
      sel = i;
      mark();
    });
    r.addEventListener('dblclick', () => {
      sel = i;
      d.ok();
    });
    rows.push(r);
    body.append(r);
  });
  const table = h('table', { class: 'fpw-gen-grid', tabindex: 0 }, h('thead', {}, h('tr', {}, h('th'), h('th', {}, 'Name'), h('th', {}, 'Description'))), body);
  table.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    sel = Math.min(list.length - 1, Math.max(0, sel + (ev.key === 'ArrowDown' ? 1 : -1)));
    mark();
    rows[sel]?.scrollIntoView({ block: 'nearest' });
  });
  mark();
  const msgs = h(
    'div',
    { class: 'fpw-gen-msgs' },
    h('div', {}, 'Search paths:'),
    h('div', { class: 'fpw-gen-text' }, '(built-in footprint generators)'),
    h('div', {}, 'Not loadable python scripts:'),
    h('div', { class: 'fpw-gen-text' }, ''),
    kdButton('Show Trace', () => undefined, 'No script errors to show.'),
  );
  d.body.append(notebook([{ title: 'Available Footprint Generators', el: h('div', { class: 'fpw-gen-scroll' }, table) }, { title: 'Messages', el: msgs }]));
  d.initialFocus = table;
  return (await d.show()) ? (list[sel] ?? null) : null;
}

/** 訊息面板（rec-fpwiz2 soic／err 截圖）。 */
export function wizardMessageRows(r: WizardResult | null): MessageField[] {
  if (!r) return [];
  const doc = new FootprintDoc(r.footprint);
  const s = doc.shape();
  const head: MessageField[] = r.ok ? [[s.reference, s.value], ['Board Side', 'Front']] : [['', '']];
  return [...head, ['Rotation', '0'], ['Status: ', 'Attributes: '], [`Footprint: ${r.ok ? doc.name : ''}`, '3D-Shape: <none>'], ['Doc: ', 'Keywords: ']];
}

class WizardFrame {
  readonly dlg: KiDialog;
  private wizard: FootprintWizard | null = null;
  private params: Params | null = null;
  private page = 0;
  private result: WizardResult | null = null;
  private scene: Scene | null = null;
  private view: View = { scale: 40, cx: 0, cy: 0 };
  private readonly pages = h('tbody');
  private readonly grid = h('tbody');
  private readonly messages = h('div', { class: 'fpw-messages', role: 'log' });
  private readonly canvas = h('canvas', { class: 'fpw-canvas' });
  private readonly host = h('div', { class: 'fpw-view' }, this.canvas);
  private readonly msgPanel = new MessagePanel();
  private readonly status = { z: h('span'), xy: h('span'), d: h('span'), grid: h('span', {}, `grid ${GRID.toFixed(4)}`), units: h('span', {}, 'mm') };
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private ro: ResizeObserver | null = null;
  private cursor = { x: 0, y: 0 };
  private exporting = false;

  constructor(private deps: WizardFrameDeps) {
    // 視窗沒有 OK：Enter 不關視窗
    this.dlg = new KiDialog({ title: 'Footprint Wizard [no wizard selected]', ok: false, cancel: false, className: 'fpw-frame', onOk: () => false });
    const tb = h('div', { class: 'fpw-toolbar', role: 'toolbar' });
    const tool = (id: string, label: string, run: () => void): void => {
      const b = h('button', { type: 'button', class: 'fpw-tool', title: label, 'aria-label': label }, iconElement(id, label));
      b.addEventListener('click', run);
      this.buttons.set(id, b);
      tb.append(b);
    };
    const sep = (): void => void tb.append(h('span', { class: 'fpw-sep' }));
    tool('pcbnew.ModuleEditor.createFootprint', 'Select wizard script to run', () => void this.select());
    tool('pcbnew.FootprintWizard.resetWizardPrms', 'Reset wizard parameters to default', () => this.reset());
    sep();
    tool('pcbnew.FootprintWizard.previousPage', 'Select previous parameters page', () => this.showPage(this.page - 1));
    tool('pcbnew.FootprintWizard.nextPage', 'Select next parameters page', () => this.showPage(this.page + 1));
    sep();
    tool('common.Control.zoomRedraw', 'Redraw view', () => this.draw());
    tool('common.Control.zoomInCenter', 'Zoom in', () => this.zoom(1.3));
    tool('common.Control.zoomOutCenter', 'Zoom out', () => this.zoom(1 / 1.3));
    tool('common.Control.zoomFitScreen', 'Fit footprint', () => this.fit());
    sep();
    tool('pcbnew.FootprintWizard.exportFootprint', 'Export footprint to editor', () => void this.export());

    const left = h(
      'div',
      { class: 'fpw-left' },
      h('div', { class: 'fpw-caption' }, 'Parameters'),
      h(
        'div',
        { class: 'fpw-params' },
        h('div', { class: 'fpw-pages-wrap' }, h('table', { class: 'fpw-pages' }, this.pages)),
        h('div', { class: 'fpw-grid-wrap' }, h('table', { class: 'fpw-grid' }, h('thead', {}, h('tr', {}, h('th', {}, 'Parameter'), h('th', {}, 'Value'), h('th', {}, 'Units'))), this.grid)),
      ),
      this.messages,
    );
    const sb = this.status;
    const statusBar = h('div', { class: 'fpw-status' }, sb.z, sb.xy, sb.d, sb.grid, sb.units);
    this.dlg.body.append(tb, h('div', { class: 'fpw-main' }, left, this.host), this.msgPanel.el, statusBar);
    this.msgPanel.el.classList.add('fpw-msgpanel');
    this.bindCanvas();
    this.updateStatus();
    this.updateButtons();
  }

  async open(): Promise<void> {
    const shown = this.dlg.show();
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.host);
    await this.select();
    await shown;
    this.ro.disconnect();
  }

  private setTitle(): void {
    const t = this.dlg.el.querySelector('.kd-title');
    if (t) t.textContent = `Footprint Wizard [${this.wizard ? this.wizard.name : 'no wizard selected'}]`;
  }

  private async select(): Promise<void> {
    const w = await chooseGenerator(WIZARDS, this.wizard);
    if (!w) return;
    await prepareWizards([w]);
    this.wizard = w;
    this.params = new Params(w.params);
    this.page = 0;
    this.setTitle();
    this.rebuild();
  }

  private reset(): void {
    if (!this.wizard) return;
    this.params = new Params(this.wizard.params);
    this.rebuild();
  }

  /** 依目前的參數重建封裝與畫面，縮放到整個封裝（KiCad 每次重建都重新縮放：err 截圖 Z 274.60）。 */
  private rebuild(): void {
    if (!this.wizard || !this.params) return;
    this.result = runWizard(this.wizard, this.params);
    this.messages.textContent = this.result.messages;
    this.scene = buildScene(new FootprintDoc(this.result.footprint).shape(), { palette: this.deps.palette });
    this.msgPanel.set(wizardMessageRows(this.result));
    this.showPage(this.page);
    this.fit();
  }

  private showPage(i: number): void {
    const p = this.params;
    clear(this.pages);
    clear(this.grid);
    if (!p) return this.updateButtons();
    const names = p.pages();
    this.page = Math.min(names.length - 1, Math.max(0, i));
    names.forEach((n, k) => {
      const r = h('tr', { class: k === this.page ? 'selected' : '' }, h('td', {}, n));
      r.addEventListener('click', () => this.showPage(k));
      this.pages.append(r);
    });
    for (const d of p.defs) if (d.page === names[this.page]) this.grid.append(this.row(d));
    this.updateButtons();
  }

  private row(d: ParamDef): HTMLTableRowElement {
    const p = this.params!;
    const errs = p.errorsOf(d.page, d.name);
    const cell = h('td', { class: 'fpw-value' });
    if (d.type === 'bool') {
      const cb = h('input', { type: 'checkbox', 'aria-label': d.name });
      cb.checked = p.bool(d.page, d.name);
      cb.addEventListener('change', () => {
        p.set(d.page, d.name, cb.checked ? '1' : '0');
        this.rebuild();
      });
      cell.append(cb);
    } else {
      cell.textContent = p.raw(d.page, d.name);
      cell.tabIndex = 0;
      const edit = (): void => {
        if (cell.querySelector('input')) return;
        const inp = h('input', { type: 'text', class: 'fpw-edit', 'aria-label': d.name });
        inp.value = p.raw(d.page, d.name);
        let done = false;
        const finish = (commit: boolean): void => {
          if (done) return;
          done = true;
          const v = inp.value;
          inp.remove();
          cell.textContent = commit ? v.trim() : p.raw(d.page, d.name);
          if (commit && v.trim() !== p.raw(d.page, d.name)) {
            p.set(d.page, d.name, v);
            this.rebuild();
          }
        };
        // Enter／Esc 只結束這一格的編輯，不交給視窗（KiDialog 的 Enter 是 OK、Esc 是關閉）
        inp.addEventListener('keydown', (ev) => {
          if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
          ev.preventDefault();
          ev.stopPropagation();
          finish(ev.key === 'Enter');
          cell.focus();
        });
        inp.addEventListener('blur', () => finish(true));
        cell.textContent = '';
        cell.append(inp);
        inp.focus();
        inp.select();
      };
      cell.addEventListener('click', edit);
      cell.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === 'F2') {
          ev.preventDefault();
          edit();
        }
      });
    }
    const r = h('tr', { class: errs.length ? 'error' : '' }, h('td', {}, d.name), cell, h('td', {}, d.type));
    const tip = [d.hint, ...errs].filter(Boolean).join('\n');
    if (tip) r.title = tip;
    return r;
  }

  private updateButtons(): void {
    const n = this.params?.pages().length ?? 0;
    const set = (id: string, on: boolean): void => {
      const b = this.buttons.get(id);
      if (b) b.disabled = !on;
    };
    set('pcbnew.FootprintWizard.resetWizardPrms', !!this.wizard);
    set('pcbnew.FootprintWizard.previousPage', this.page > 0);
    set('pcbnew.FootprintWizard.nextPage', this.page < n - 1);
    set('pcbnew.FootprintWizard.exportFootprint', !!this.result?.ok);
  }

  private async export(): Promise<void> {
    if (!this.result?.ok || this.exporting) return;
    this.exporting = true;
    try {
      if (await this.deps.exportFootprint(this.result.footprint)) this.dlg.cancel();
    } finally {
      this.exporting = false;
    }
  }

  // ── 預覽 ──

  private size(): { w: number; h: number } {
    const r = this.host.getBoundingClientRect();
    return { w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)) };
  }

  private fit(): void {
    const { w, h: hh } = this.size();
    this.view = fitView(this.scene?.bbox, w, hh, 0.1);
    this.draw();
  }

  private zoom(f: number): void {
    const { w, h: hh } = this.size();
    this.view = zoomAt(this.view, w, hh, { x: w / 2, y: hh / 2 }, f);
    this.draw();
  }

  private draw(): void {
    const { w, h: hh } = this.size();
    const dpr = window.devicePixelRatio || 1;
    const c = this.canvas;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hh * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${hh}px`;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    drawFootprint(ctx, this.scene ?? { prims: [], bbox: undefined }, this.view, w, hh, dpr, { palette: this.deps.palette, grid: GRID, showAxes: true });
    this.updateStatus();
  }

  private updateStatus(): void {
    const s = this.status;
    s.z.textContent = `Z ${kicadZoom(this.view.scale).toFixed(2)}`;
    s.xy.textContent = `X ${this.cursor.x.toFixed(4)}  Y ${this.cursor.y.toFixed(4)}`;
    s.d.textContent = `dx ${this.cursor.x.toFixed(4)}  dy ${this.cursor.y.toFixed(4)}  dist ${Math.hypot(this.cursor.x, this.cursor.y).toFixed(4)}`;
  }

  private bindCanvas(): void {
    const c = this.canvas;
    const at = (ev: MouseEvent): { x: number; y: number } => {
      const r = c.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    c.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const { w, h: hh } = this.size();
      this.view = zoomAt(this.view, w, hh, at(ev), ev.deltaY < 0 ? 1.2 : 1 / 1.2);
      this.draw();
    });
    let pan: { x: number; y: number; v: View } | null = null;
    c.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 1 && ev.button !== 2) return;
      ev.preventDefault();
      c.setPointerCapture(ev.pointerId);
      pan = { ...at(ev), v: this.view };
    });
    c.addEventListener('pointermove', (ev) => {
      const p = at(ev);
      if (pan) {
        this.view = { ...pan.v, cx: pan.v.cx - (p.x - pan.x) / pan.v.scale, cy: pan.v.cy - (p.y - pan.y) / pan.v.scale };
        this.draw();
      }
      const { w, h: hh } = this.size();
      const q = screenToWorld(this.view, w, hh, p);
      // 游標座標貼齊格點（KiCad 狀態列顯示貼齊後的游標）
      this.cursor = { x: Math.round(q.x / GRID) * GRID, y: Math.round(q.y / GRID) * GRID };
      this.updateStatus();
    });
    const end = (): void => void (pan = null);
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('contextmenu', (ev) => ev.preventDefault());
  }
}

/** File › Create Footprint…：開精靈視窗（先選精靈），Export 時交給 deps.exportFootprint。 */
export async function openFootprintWizard(deps: WizardFrameDeps): Promise<void> {
  await new WizardFrame(deps).open();
}
