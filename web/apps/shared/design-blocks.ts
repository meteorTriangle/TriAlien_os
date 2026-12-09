// PCB 與原理圖編輯器的 Design Blocks 面板與對話框（PCB 15-H3b D15-28；原理圖 13B D15-32；class 名稱沿用 pcb-db-*）。版面取自 KiCad 10.0.8 的錄製（rec-pcb37～43）：
// 面板停在 Appearance 右邊、寬 300 px，標題列「Design Blocks」；上半是搜尋列＋函式庫樹（第一列 `-- Recently Used --`）
// 與說明區（粗體名稱、說明、`Keywords: …`、分隔線、欄位），下半是預覽（板子的深色畫布，縮放到整個區塊），
// 最下面的勾選框：PCB 是 Place repeated copies ☐／Place as group ☑／Keep annotations ☐，原理圖在 Place as group 之後
// 多一個 Place as sheet ☐（rec-sdb1 panel）。
// 搜尋、齒輪選單、樹的行為與封裝編輯器的 Libraries 面板相同（LibraryPanel）。
import { KiDialog, TableGrid, formGrid, kdLabel as label, staticBox } from '@webos/kicad-ui';
import type { BlockMeta, DbContentExt, DesignBlockLibraries } from '@webos/eda-core';
import { h } from '../../src/dom';
import { LibraryPanel } from './libpanel';
import type { FpNode } from './libtree';
import './design-blocks.css';

export const RECENT_LIB = '-- Recently Used --';

export interface PlaceOptions {
  repeat: boolean;
  group: boolean;
  /** 原理圖才有：放成階層圖紙。 */
  sheet?: boolean;
  keepAnnotations: boolean;
}

export interface DesignBlockPaneHost {
  libs: DesignBlockLibraries;
  pinned(): ReadonlySet<string>;
  /** 最近放置的區塊（新的在前）。 */
  recent(): readonly { lib: string; name: string }[];
  place(lib: string, name: string): void;
  contextMenu(ev: MouseEvent, node: FpNode | undefined): void;
  /** 預覽：把區塊的板子畫在畫布上（undefined 時清空）。 */
  preview(canvas: HTMLCanvasElement, boardText: string | undefined): void;
  close(): void;
  options: PlaceOptions;
  saveOptions(o: PlaceOptions): void;
  /** 區塊的內容檔（預覽用）：PCB 是 .kicad_pcb（預設）、原理圖是 .kicad_sch。 */
  ext?: DbContentExt;
  /** 面板自己畫標題列（預設；原理圖放在 Dock 裡，標題列由 Dock 畫）。 */
  caption?: boolean;
}

/** 區塊在樹裡的鍵（`庫:名稱`）→ 真正的庫與名稱；Recently Used 底下的項目指回原本的庫。 */
export interface BlockRef {
  lib: string;
  name: string;
}

export class DesignBlockPane {
  readonly el: HTMLElement;
  readonly panel: LibraryPanel;
  private readonly desc: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private previewKey: string | undefined;
  private previewSeq = 0;

  constructor(private readonly host: DesignBlockPaneHost) {
    this.panel = new LibraryPanel({
      libs: () => [
        { name: RECENT_LIB, desc: '', items: host.recent().map((r) => this.recentItem(r)) },
        ...host.libs.libraries().map((l) => ({ name: l.name, desc: l.descr, items: host.libs.cached(l.name)?.map((b) => ({ name: b.name, desc: b.description, tags: b.keywords })) })),
      ],
      load: async (name) => void (name === RECENT_LIB ? undefined : await host.libs.items(name)),
      pinned: () => host.pinned(),
      topLib: RECENT_LIB,
      onOpen: (lib, name) => {
        const r = this.resolve(lib, name);
        if (r) host.place(r.lib, r.name);
      },
      onContextMenu: (ev, node) => host.contextMenu(ev, node),
      current: () => undefined,
      onSelect: (node) => void this.show(node),
    });
    this.desc = h('div', { class: 'pcb-db-desc' });
    this.canvas = h('canvas', { class: 'pcb-db-canvas' }) as HTMLCanvasElement;
    new ResizeObserver(() => this.redrawPreview()).observe(this.canvas);
    const close = h('button', { type: 'button', class: 'kui-dock-btn', title: '關閉 Design Blocks（View → Panels 可重新開啟）' }, '✕');
    close.addEventListener('click', () => host.close());
    const boxes = h('div', { class: 'pcb-db-opts' });
    const o = host.options;
    const mk = (text: string, key: keyof PlaceOptions): HTMLElement => {
      const c = h('input', { type: 'checkbox', class: 'kd-check' }) as HTMLInputElement;
      c.checked = o[key] === true;
      c.addEventListener('change', () => {
        o[key] = c.checked;
        host.saveOptions(o);
      });
      return h('label', { class: 'kd-checkbox' }, c, text);
    };
    boxes.append(mk('Place repeated copies', 'repeat'), mk('Place as group', 'group'));
    if (o.sheet !== undefined) boxes.append(mk('Place as sheet', 'sheet'));
    boxes.append(mk('Keep annotations', 'keepAnnotations'));
    this.el = h(
      'div',
      { class: host.caption === false ? 'pcb-db-pane pcb-db-docked' : 'pcb-db-pane' },
      host.caption === false ? null : h('div', { class: 'kui-dock-head pcb-db-caption' }, h('span', { class: 'kui-dock-title' }, 'Design Blocks'), close),
      h('div', { class: 'pcb-db-top' }, this.panel.el, this.desc),
      h('div', { class: 'pcb-db-preview' }, this.canvas),
      boxes,
    );
  }

  /** 面板下方三個勾選框的狀態。 */
  get options(): PlaceOptions {
    return this.host.options;
  }

  private recentItem(r: BlockRef): { name: string; desc: string; tags: string } {
    const b = this.host.libs.cached(r.lib)?.find((x) => x.name === r.name);
    return { name: r.name, desc: b?.description ?? '', tags: b?.keywords ?? '' };
  }

  /** 樹裡的（庫、名稱）→ 區塊；Recently Used 底下的指回原本的庫。 */
  resolve(lib: string, name: string): BlockRef | undefined {
    if (lib !== RECENT_LIB) return { lib, name };
    return this.host.recent().find((r) => r.name === name);
  }

  /** 選取的區塊（樹裡選的是區塊時）。 */
  selectedBlock(): BlockRef | undefined {
    const n = this.panel.selectedNode();
    return n?.kind === 'fp' ? this.resolve(n.lib, n.label) : undefined;
  }

  /** 選取列所在的庫（Recently Used 不算）。 */
  selectedLib(): string | undefined {
    const n = this.panel.selectedNode();
    if (!n) return undefined;
    if (n.kind === 'fp') return this.resolve(n.lib, n.label)?.lib;
    return n.key === RECENT_LIB ? undefined : n.key;
  }

  async reload(): Promise<void> {
    await this.host.libs.load();
    this.panel.refresh();
  }

  /** 庫的內容改了（存檔、刪除、改名）之後重讀並選到 `select`。 */
  async refreshLib(lib: string, select?: string): Promise<void> {
    await this.host.libs.items(lib, true);
    this.previewKey = undefined;
    this.panel.refresh();
    if (select) this.panel.reveal(lib, select);
    void this.show(this.panel.selectedNode());
  }

  private async show(node: FpNode | undefined): Promise<void> {
    const d = this.desc;
    d.replaceChildren();
    const r = node?.kind === 'fp' ? this.resolve(node.lib, node.label) : undefined;
    if (r) {
      const b = (await this.host.libs.items(r.lib)).find((x) => x.name === r.name);
      d.append(h('div', { class: 'pcb-db-name' }, r.name));
      if (b?.description) d.append(h('div', {}, b.description));
      if (b?.keywords) d.append(h('div', {}, `Keywords: ${b.keywords}`));
      d.append(h('hr', {}));
      if (b?.fields.length) d.append(h('table', { class: 'pcb-db-fields' }, ...b.fields.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v)))));
    } else if (node?.kind === 'lib' && node.key !== RECENT_LIB) {
      d.append(h('div', { class: 'pcb-db-name' }, node.label));
      if (node.desc) d.append(h('div', {}, node.desc));
    }
    const key = r ? `${r.lib}:${r.name}` : undefined;
    if (key === this.previewKey) return;
    this.previewKey = key;
    const seq = ++this.previewSeq;
    const text = r ? await this.host.libs.read(r.lib, r.name, this.host.ext ?? '.kicad_pcb').catch(() => undefined) : undefined;
    if (seq === this.previewSeq) {
      this.previewText = text;
      this.redrawPreview();
    }
  }

  private previewText: string | undefined;

  private redrawPreview(): void {
    this.host.preview(this.canvas, this.previewText);
  }
}

// ── 對話框 ──────────────────────────────────────────────────────────────

/**
 * Design Block Properties（rec-pcb41 savesel-dlg、rec-pcb42 bprops-dlg：406×444）：Default Fields（Name｜Value 表格、+ ↑ ↓ 🗑）、
 * Name:（新區塊預設是板名）、Keywords:、Description:（多行）。回傳新的名稱與說明；取消時 undefined。
 */
/**
 * Design Block Properties。`lockName`：名稱只顯示不能改（rec-sdb2 upsheet-after：原理圖的 Update Design Block from
 * Current Sheet 確認覆蓋後開這個對話框，Name 是唯讀的）。
 */
export async function designBlockPropertiesDialog(init: { name: string } & BlockMeta, validate?: (name: string) => string | undefined, lockName = false): Promise<({ name: string } & BlockMeta) | undefined> {
  const err = h('div', { class: 'kd-lt-error', hidden: true });
  const d = new KiDialog({
    title: 'Design Block Properties',
    className: 'pcb-db-props',
    onOk: () => {
      const msg = validate?.(name.value.trim());
      if (msg) {
        err.textContent = msg;
        err.hidden = false;
        return false;
      }
      return true;
    },
  });
  const grid = new TableGrid(d, [
    { title: 'Name', width: '1fr', kind: 'text' },
    { title: 'Value', width: '1fr', kind: 'text' },
  ], init.fields, { buttons: ['add', 'up', 'down', 'delete'], newRow: () => ['', ''] });
  const name = h('input', { type: 'text', class: 'kd-text', spellcheck: false, value: init.name }) as HTMLInputElement;
  name.readOnly = lockName;
  const keywords = h('input', { type: 'text', class: 'kd-text', spellcheck: false, value: init.keywords }) as HTMLInputElement;
  const descr = h('textarea', { class: 'kd-text multiline', spellcheck: false }) as HTMLTextAreaElement;
  descr.value = init.description;
  d.body.append(
    staticBox('Default Fields', grid.el),
    formGrid('auto 1fr', label('Name:'), name, label('Keywords:'), keywords, label('Description:'), descr),
    err,
  );
  // KiCad 開啟時焦點在欄位表格上（rec-pcb41 savesel-dlg、rec-pcb42 bprops：Default Fields 的表格 [focused]）
  const table = grid.el.querySelector<HTMLElement>('.kd-tgrid');
  if (table) {
    table.tabIndex = 0;
    d.initialFocus = table;
  }
  if (!(await d.show())) return undefined;
  return { name: name.value.trim(), keywords: keywords.value, description: descr.value, fields: grid.rows.filter((r) => (r[0] ?? '').trim()).map((r): [string, string] => [r[0]!.trim(), r[1] ?? '']) };
}

/** KiCad 的 Confirmation（警告圖示、粗體第一行、第二行、Cancel／Overwrite）：rec-pcb41 已存在的區塊、rec-pcb42 savelinked。 */
export function overwriteDialog(first: string, second: string): Promise<boolean> {
  const d = new KiDialog({ title: 'Confirmation', ok: 'Overwrite', cancel: 'Cancel', className: 'pcb-db-msg' });
  d.body.append(h('div', { class: 'pcb-db-msgrow' }, h('span', { class: 'pcb-db-warn' }, '⚠'), h('div', {}, h('div', { class: 'pcb-db-msg1' }, first), h('div', { class: 'pcb-db-msg2' }, second))));
  return d.show();
}

/** GTK 的 Question 訊息框（Yes／No 平分寬度，Yes 有焦點）：rec-pcb42 bdelete-dlg。 */
export function questionDialog(text: string): Promise<boolean> {
  const d = new KiDialog({ title: 'Question', ok: 'Yes', cancel: 'No', className: 'pcb-db-msg pcb-db-question' });
  d.body.append(h('div', { class: 'pcb-db-msg2' }, text));
  return d.show();
}

export function errorMessage(text: string): Promise<boolean> {
  const d = new KiDialog({ title: 'Error', ok: 'OK', cancel: false, className: 'pcb-db-msg' });
  d.body.append(h('div', { class: 'pcb-db-msg2' }, text));
  return d.show();
}

/**
 * Apply Design Block Layout 的報告（rec-pcb44 apply-dlg：720×472，白底的 HTML 區、只有 OK）：
 * 「Applied design block layout to N of M group(s).」，有失敗時空一行再列「The following groups could not be processed:」
 * 與「• **群組**: 原因」。
 */
export function applyReportDialog(applied: number, total: number, fails: [string, string][]): Promise<boolean> {
  const d = new KiDialog({ title: 'Apply Design Block Layout', ok: 'OK', cancel: false, className: 'pcb-db-report' });
  const html = h('div', { class: 'pcb-db-report-html' }, h('p', {}, `Applied design block layout to ${applied} of ${total} group(s).`));
  if (fails.length) html.append(h('p', {}, 'The following groups could not be processed:'), h('ul', {}, ...fails.map(([g, why]) => h('li', {}, h('b', {}, g), `: ${why}`))));
  d.body.append(html);
  return d.show();
}
