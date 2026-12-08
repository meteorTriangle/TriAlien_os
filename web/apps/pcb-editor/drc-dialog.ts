// Inspect › Design Rules Checker（15-F2b）：照 KiCad 10.0.8 的對話框（rec-pcb13～17）。
// · 非強制回應的視窗 712×540：上面「Refill all zones before performing DRC」與齒輪選單（Report All Errors for Each Track／
//   Cross-probe Selected Items／Center on Cross-probe）；四個分頁 Violations (N)／Unconnected Items (N)／
//   Schematic Parity (not run)／Ignored Tests (N)；執行前分頁沒有數字，Delete All Markers 之後也回到沒有數字（標題後留一個空白）。
// · 違規清單是樹：粗體的「Error: 標題 (說明)」下面是各個物件；排除的寫成「Excluded error: …」排在最後，註解是最後一個子列。
//   先列 error 再列 warning，同一級照檢查的順序。分頁的數字是目前篩選後列出的筆數。
// · Show: All／Errors／Warnings／Exclusions，後三個旁邊是數量徽章（紅、黃、灰；0 時不顯示），數量含兩個分頁。
//   All 勾起來＝三個都勾，取消＝只留 Errors；逐一勾滿三個時 All 不會自己勾上（rec-pcb15 的 tabs-no-errors、excl-show）。
// · 右鍵：Exclude this violation／Exclude with comment...／Change severity to Warning (Error) for all '…' violations／
//   Ignore all '…' violations／Edit violation severities...（排除過的換成取消排除）。
// · 點違規：在畫布上選取它的物件並（Center on Cross-probe）把畫面移到標記；點物件列只選那個物件；雙擊：關掉對話框。
// · 下面 Delete Marker／Delete All Markers、Close、Run DRC（預設鈕），狀態列「Completed in 0.51 s」。
import { CheckCtrl, ContextMenu, KiDialog, TextCtrl, kdButton, linkButton, type ActionManager, type MenuEntry } from '@webos/kicad-ui';
import type { DrcItem, DrcViolation } from '@webos/pcb-core';
import { h } from '../../src/dom';

export interface DrcResults {
  violations: DrcViolation[];
  unconnected: DrcViolation[];
  ignored: { key: string; description: string }[];
  ms: number;
}

export interface DrcRunProgress {
  phase: 'refill' | 'tests';
  f: number;
}

export interface DrcHost {
  actions: ActionManager;
  results(): DrcResults | null;
  run(o: { refill: boolean; allTrackErrors: boolean }, progress: (p: DrcRunProgress) => void, signal: AbortSignal): Promise<void>;
  /** 自訂規則（.kicad_dru）編譯不過的原因；null＝可以執行。 */
  ruleError(): string | null;
  /** 「Show design rules.」：打開 Board Setup 的自訂規則。 */
  showRules(): void;
  crossProbe(v: DrcViolation, item: DrcItem | null, center: boolean): void;
  /** 排除（comment 是註解，空字串＝沒有）或取消排除（null）。 */
  exclude(v: DrcViolation, comment: string | null): void;
  setSeverity(type: string, sev: 'error' | 'warning' | 'ignore'): void;
  editSeverities(): void;
  /** 刪除標記；null＝全部。 */
  deleteMarkers(vs: DrcViolation[] | null): void;
  /** Save…：報告只含 Show 勾選的嚴重度（KiCad 的 Report includes 那一行）。 */
  saveReport(include: { errors: boolean; warnings: boolean; exclusions: boolean }): void;
  closed(): void;
}

interface DrcPrefs {
  refill: boolean;
  allTrackErrors: boolean;
  crossProbe: boolean;
  center: boolean;
  errors: boolean;
  warnings: boolean;
  exclusions: boolean;
  /** 「All」本身：只有按 All 打勾才成立，逐一勾滿三項不會自動勾上（rec-pcb15 excl-show）；任一項取消就清掉。 */
  all: boolean;
}

const PREFS_KEY = 'webos.pcb-editor.drc';
const DEFAULT_PREFS: DrcPrefs = { refill: true, allTrackErrors: false, crossProbe: true, center: true, errors: true, warnings: true, exclusions: false, all: false };

function loadPrefs(): DrcPrefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<DrcPrefs>) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** 違規的標題列文字（KiCad：`Error: …`、`Warning: …`、`Excluded error: …`）。 */
export function violationLabel(v: DrcViolation): string {
  const sev = v.severity === 'error' ? 'error' : 'warning';
  return `${v.excluded ? `Excluded ${sev}` : sev === 'error' ? 'Error' : 'Warning'}: ${v.description}`;
}

/** 清單的順序：未排除的 error、warning，再來是排除的；同一級保持檢查的順序。 */
export function displayOrder(list: readonly DrcViolation[]): DrcViolation[] {
  const rank = (v: DrcViolation): number => (v.excluded ? 2 : 0) + (v.severity === 'warning' ? 1 : 0);
  return list.map((v, i) => ({ v, i })).sort((a, b) => rank(a.v) - rank(b.v) || a.i - b.i).map((x) => x.v);
}

interface Row {
  v: DrcViolation;
  /** -1：違規列；-2：註解列；其他：第幾個物件。 */
  item: number;
}

const TAB_VIOLATIONS = 0;
const TAB_UNCONNECTED = 1;
const TAB_PARITY = 2;
const TAB_IGNORED = 3;

export class DrcDialog {
  private dlg: KiDialog | null = null;
  private prefs = loadPrefs();
  /** Delete Marker、Delete All Markers、Save…（規則編譯失敗時停用）。 */
  private resultButtons: HTMLButtonElement[] = [];
  private tab = TAB_VIOLATIONS;
  private sel: { v: DrcViolation; item: number } | null = null;
  private collapsed = new WeakSet<DrcViolation>();
  private running: AbortController | null = null;
  private menu: ContextMenu | null = null;
  // 元件
  private tabBtns: HTMLButtonElement[] = [];
  private pages: HTMLElement[] = [];
  private trees: HTMLElement[] = [];
  private ignoredList!: HTMLElement;
  private results!: HTMLElement;
  private runningBox!: HTMLElement;
  private progress!: HTMLElement;
  private progressMsg!: HTMLElement;
  private status!: HTMLElement;
  private shows: { all: CheckCtrl; errors: CheckCtrl; warnings: CheckCtrl; exclusions: CheckCtrl } | null = null;
  private badges: { errors: HTMLElement; warnings: HTMLElement; exclusions: HTMLElement } | null = null;
  private runBtn: HTMLButtonElement | null = null;

  constructor(private host: DrcHost) {}

  get isOpen(): boolean {
    return this.dlg !== null;
  }

  /** 打開（已開著就拿到前面）。 */
  open(): void {
    if (this.dlg) {
      this.trees[this.tab]?.focus();
      return;
    }
    const d = new KiDialog({
      title: 'Design Rules Checker',
      modal: false,
      className: 'drc-dialog',
      cancel: 'Close',
      ok: 'Run DRC',
      onOk: () => {
        void this.run();
        return false;
      },
      onCancel: () => this.onClosed(),
      footer: (this.resultButtons = [kdButton('Delete Marker', () => this.deleteSelected()), kdButton('Delete All Markers', () => this.deleteAll())]),
    });
    this.dlg = d;
    this.build(d);
    // 狀態列（KiCad 對話框最下面的「Completed in 0.51 s」）
    this.status = h('div', { class: 'drc-status' });
    d.el.append(this.status);
    this.runBtn = [...d.el.querySelectorAll<HTMLButtonElement>('.kd-buttons .kd-btn')].find((b) => b.textContent === 'Run DRC') ?? null;
    d.initialFocus = this.runBtn;
    void d.show();
    // 非強制回應的 <dialog> 不會自己垂直置中：照 KiCad 放在視窗中央（之後可拖曳）
    const r = d.el.getBoundingClientRect();
    d.el.style.margin = '0';
    d.el.style.left = `${Math.max(0, Math.round((window.innerWidth - r.width) / 2))}px`;
    d.el.style.top = `${Math.max(0, Math.round((window.innerHeight - r.height) / 2))}px`;
    this.refresh();
  }

  close(): void {
    this.dlg?.cancel();
  }

  private onClosed(): void {
    this.running?.abort();
    this.running = null;
    this.menu?.close();
    this.dlg = null;
    this.shows = null;
    this.badges = null;
    this.host.closed();
  }

  private savePrefs(): void {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {
      /* 無痕模式等：不記住 */
    }
  }

  private build(d: KiDialog): void {
    const refill = new CheckCtrl(d, 'Refill all zones before performing DRC', this.prefs.refill);
    refill.onChange((v) => {
      this.prefs.refill = v;
      this.savePrefs();
    });
    const gear = h('button', { type: 'button', class: 'drc-gear', title: 'Options', 'aria-label': 'Options' });
    gear.append(gearIcon());
    gear.addEventListener('click', () => {
      const r = gear.getBoundingClientRect();
      this.openGearMenu(r.left, r.bottom);
    });
    const top = h('div', { class: 'drc-top' }, refill.el, gear);

    // 分頁
    const titles = ['Violations', 'Unconnected Items', 'Schematic Parity', 'Ignored Tests'];
    const tabs = h('div', { class: 'kd-tabs', role: 'tablist' });
    this.tabBtns = titles.map((t, i) => {
      const b = h('button', { type: 'button', class: 'kd-tab', role: 'tab' }, t);
      b.addEventListener('click', () => this.selectTab(i));
      tabs.append(b);
      return b;
    });
    this.trees = [0, 1, 2].map((i) => {
      const t = h('div', { class: 'drc-tree', role: 'tree', tabindex: 0, 'data-tab': String(i) });
      t.addEventListener('keydown', (e) => this.treeKey(e));
      t.addEventListener('contextmenu', (e) => e.preventDefault());
      return t;
    });
    this.ignoredList = h('div', { class: 'drc-ignored' });
    const editIgnored = linkButton('Edit ignored tests', () => this.host.editSeverities());
    editIgnored.classList.add('drc-edit-ignored');
    this.pages = [
      h('div', { class: 'drc-page' }, this.trees[0]!),
      h('div', { class: 'drc-page' }, this.trees[1]!),
      h('div', { class: 'drc-page' }, this.trees[2]!),
      h('div', { class: 'drc-page drc-page-ignored' }, this.ignoredList, editIgnored),
    ];
    this.results = h('div', { class: 'kd-notebook drc-notebook' }, tabs, h('div', { class: 'drc-pages' }, ...this.pages));
    // 執行中：KiCad 換成只有「Tests Running...」一個分頁、下面是進度條
    this.progress = h('div', { class: 'drc-progress-bar' });
    this.progressMsg = h('div', { class: 'drc-progress-msg' });
    this.runningBox = h(
      'div',
      { class: 'kd-notebook drc-notebook drc-running', hidden: true },
      h('div', { class: 'kd-tabs' }, h('button', { type: 'button', class: 'kd-tab selected' }, 'Tests Running...')),
      h('div', { class: 'drc-pages' }, h('div', { class: 'drc-page drc-run-page' }, this.progressMsg, h('div', { class: 'drc-progress' }, this.progress))),
    );

    // Show:
    const all = new CheckCtrl(d, 'All', this.prefs.all && this.prefs.errors && this.prefs.warnings && this.prefs.exclusions);
    const errors = new CheckCtrl(d, 'Errors', this.prefs.errors);
    const warnings = new CheckCtrl(d, 'Warnings', this.prefs.warnings);
    const exclusions = new CheckCtrl(d, 'Exclusions', this.prefs.exclusions);
    this.shows = { all, errors, warnings, exclusions };
    this.badges = { errors: h('span', { class: 'drc-badge drc-badge-error' }), warnings: h('span', { class: 'drc-badge drc-badge-warning' }), exclusions: h('span', { class: 'drc-badge drc-badge-excl' }) };
    // KiCad：勾 All＝三項全勾；取消 All＝只剩 Errors（rec-pcb15 tabs-show-all → tabs-no-errors）
    all.onChange((v) => {
      this.prefs.all = v;
      this.prefs.errors = true;
      this.prefs.warnings = this.prefs.exclusions = v;
      this.filterChanged();
    });
    const one = (k: 'errors' | 'warnings' | 'exclusions') => (v: boolean) => {
      this.prefs[k] = v;
      if (!v) this.prefs.all = false;
      this.filterChanged();
    };
    errors.onChange(one('errors'));
    warnings.onChange(one('warnings'));
    exclusions.onChange(one('exclusions'));
    const save = kdButton('Save…', () => this.host.saveReport({ errors: this.prefs.errors, warnings: this.prefs.warnings, exclusions: this.prefs.exclusions }));
    this.resultButtons.push(save);
    const show = h(
      'div',
      { class: 'drc-show' },
      h('span', { class: 'drc-show-label' }, 'Show:'),
      all.el,
      h('span', { class: 'drc-sev' }, errors.el, this.badges.errors),
      h('span', { class: 'drc-sev' }, warnings.el, this.badges.warnings),
      h('span', { class: 'drc-sev' }, exclusions.el, this.badges.exclusions),
      h('span', { class: 'grow' }),
      save,
    );
    d.body.append(top, this.results, this.runningBox, show);
  }

  private filterChanged(): void {
    const s = this.shows;
    if (s) {
      s.all.input.checked = this.prefs.all && this.prefs.errors && this.prefs.warnings && this.prefs.exclusions;
      s.errors.input.checked = this.prefs.errors;
      s.warnings.input.checked = this.prefs.warnings;
      s.exclusions.input.checked = this.prefs.exclusions;
    }
    this.savePrefs();
    this.refresh();
  }

  private openGearMenu(x: number, y: number): void {
    const items: MenuEntry[] = [
      { type: 'item', label: 'Report All Errors for Each Track', key: '', checkable: true },
      { type: 'separator' },
      { type: 'item', label: 'Cross-probe Selected Items', key: '', checkable: true },
      { type: 'item', label: 'Center on Cross-probe', key: '', checkable: true },
    ];
    const flip = (k: 'allTrackErrors' | 'crossProbe' | 'center') => () => {
      this.prefs[k] = !this.prefs[k];
      this.savePrefs();
    };
    this.contextMenu().open(items, x, y, {
      'Report All Errors for Each Track': { run: flip('allTrackErrors'), checked: this.prefs.allTrackErrors },
      'Cross-probe Selected Items': { run: flip('crossProbe'), checked: this.prefs.crossProbe },
      'Center on Cross-probe': { run: flip('center'), checked: this.prefs.center },
    });
  }

  private contextMenu(): ContextMenu {
    this.menu ??= new ContextMenu(this.host.actions, {});
    return this.menu;
  }

  private selectTab(i: number): void {
    this.tab = i;
    this.tabBtns.forEach((b, j) => {
      b.classList.toggle('selected', i === j);
      b.setAttribute('aria-selected', String(i === j));
    });
    this.pages.forEach((p, j) => (p.hidden = i !== j));
  }

  private shown(v: DrcViolation): boolean {
    if (v.excluded) return this.prefs.exclusions;
    return v.severity === 'error' ? this.prefs.errors : this.prefs.warnings;
  }

  private listOf(tab: number): DrcViolation[] {
    const r = this.host.results();
    if (!r) return [];
    if (tab === TAB_VIOLATIONS) return displayOrder(r.violations).filter((v) => this.shown(v));
    if (tab === TAB_UNCONNECTED) return displayOrder(r.unconnected).filter((v) => this.shown(v));
    return [];
  }

  /** 結果或篩選變了：重畫分頁標題、樹、徽章。 */
  refresh(): void {
    if (!this.dlg) return;
    const r = this.host.results();
    const lists = [this.listOf(TAB_VIOLATIONS), this.listOf(TAB_UNCONNECTED)];
    // KiCad：還沒跑過時分頁沒有數字；Delete All Markers 之後是「Violations 」（標題後留一個空白）
    const n = (i: number): string => (r ? ` (${lists[i]!.length})` : this.cleared ? ' ' : '');
    this.tabBtns[TAB_VIOLATIONS]!.textContent = `Violations${n(0)}`;
    this.tabBtns[TAB_UNCONNECTED]!.textContent = `Unconnected Items${n(1)}`;
    this.tabBtns[TAB_PARITY]!.textContent = r ? 'Schematic Parity (not run)' : this.cleared ? 'Schematic Parity ' : 'Schematic Parity';
    this.tabBtns[TAB_IGNORED]!.textContent = r ? `Ignored Tests (${r.ignored.length})` : this.cleared ? 'Ignored Tests ' : 'Ignored Tests';
    this.selectTab(this.tab);
    if (this.sel && !lists.some((l) => l.includes(this.sel!.v))) this.sel = null;
    for (const i of [TAB_VIOLATIONS, TAB_UNCONNECTED]) this.renderTree(this.trees[i]!, lists[i]!);
    this.trees[TAB_PARITY]!.replaceChildren();
    this.ignoredList.replaceChildren(...(r?.ignored ?? []).map((c) => h('div', { class: 'drc-ignored-row' }, `• ${c.description}`)));
    // 徽章：兩個分頁合計（未排除的 error、warning；排除的）
    const all = r ? [...r.violations, ...r.unconnected] : [];
    const count = { errors: all.filter((v) => !v.excluded && v.severity === 'error').length, warnings: all.filter((v) => !v.excluded && v.severity === 'warning').length, exclusions: all.filter((v) => v.excluded).length };
    if (this.badges)
      for (const k of ['errors', 'warnings', 'exclusions'] as const) {
        this.badges[k].textContent = String(count[k]);
        this.badges[k].hidden = !r || count[k] === 0;
      }
    this.status.textContent = r ? `Completed in ${(r.ms / 1000).toFixed(2)} s` : '';
  }

  /** Delete All Markers 之後（分頁標題留空白）。 */
  private cleared = false;

  private renderTree(tree: HTMLElement, list: readonly DrcViolation[]): void {
    const rows: HTMLElement[] = [];
    for (const v of list) {
      const open = !this.collapsed.has(v);
      rows.push(this.row({ v, item: -1 }, violationLabel(v), open));
      if (!open) continue;
      v.items.forEach((it, k) => rows.push(this.row({ v, item: k }, it.description)));
      if (v.excluded && v.comment) rows.push(this.row({ v, item: -2 }, v.comment));
    }
    tree.replaceChildren(...rows);
  }

  private row(r: Row, text: string, open?: boolean): HTMLElement {
    const top = r.item === -1;
    const el = h('div', { class: `drc-row${top ? ' drc-group' : ' drc-child'}${r.v.excluded ? ' excluded' : ''}`, role: 'treeitem' });
    if (top) {
      const chev = h('span', { class: `drc-chev${open ? ' open' : ''}` });
      chev.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.collapsed.has(r.v)) this.collapsed.delete(r.v);
        else this.collapsed.add(r.v);
        this.refresh();
      });
      el.append(chev);
      el.setAttribute('aria-expanded', String(!!open));
    }
    el.append(h('span', { class: 'drc-text' }, text));
    const isSel = this.sel?.v === r.v && this.sel.item === r.item;
    if (isSel) el.classList.add('selected');
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      this.select(r, e.button === 0);
    });
    el.addEventListener('dblclick', () => {
      // KiCad：雙擊違規或物件會關掉對話框（rec-pcb14 mw-dclick），畫面停在選取的物件
      this.close();
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.openRowMenu(r, e.clientX, e.clientY);
    });
    return el;
  }

  /** 選一列；`probe` 時在畫布上選取並置中（KiCad 的 Cross-probe）。 */
  private select(r: Row, probe: boolean): void {
    this.sel = { v: r.v, item: r.item === -2 ? -1 : r.item };
    for (const t of this.trees) t.querySelectorAll('.drc-row.selected').forEach((x) => x.classList.remove('selected'));
    this.refresh();
    this.scrollToSelection();
    if (probe && this.prefs.crossProbe) this.host.crossProbe(r.v, r.item >= 0 ? r.v.items[r.item]! : null, this.prefs.center);
  }

  private scrollToSelection(): void {
    this.trees[this.tab]?.querySelector('.drc-row.selected')?.scrollIntoView({ block: 'nearest' });
  }

  /** 畫布上點標記、或 Inspect › Next／Previous Marker：選這筆違規（需要時切分頁與篩選）。 */
  selectViolation(v: DrcViolation, probe = true): void {
    const r = this.host.results();
    if (!r) return;
    const tab = r.unconnected.includes(v) ? TAB_UNCONNECTED : TAB_VIOLATIONS;
    this.selectTab(tab);
    this.select({ v, item: -1 }, probe);
  }

  /** 目前選取的違規。 */
  get selected(): DrcViolation | null {
    return this.sel?.v ?? null;
  }

  /** 依目前分頁與篩選的順序，下一筆／上一筆違規（Inspect › Next／Previous Marker）。 */
  step(dir: 1 | -1): DrcViolation | null {
    const lists = [...this.listOf(TAB_VIOLATIONS), ...this.listOf(TAB_UNCONNECTED)];
    if (!lists.length) return null;
    const i = this.sel ? lists.indexOf(this.sel.v) : -1;
    const next = lists[i < 0 ? (dir > 0 ? 0 : lists.length - 1) : (i + dir + lists.length) % lists.length]!;
    this.selectViolation(next);
    return next;
  }

  private treeKey(e: KeyboardEvent): void {
    const list = this.listOf(this.tab);
    const rows: Row[] = [];
    for (const v of list) {
      rows.push({ v, item: -1 });
      if (!this.collapsed.has(v)) v.items.forEach((_, k) => rows.push({ v, item: k }));
    }
    const i = this.sel ? rows.findIndex((r) => r.v === this.sel!.v && r.item === this.sel!.item) : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const j = Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
      if (rows[j]) this.select(rows[j]!, true);
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.sel && this.sel.item === -1) {
      e.preventDefault();
      if (e.key === 'ArrowLeft') this.collapsed.add(this.sel.v);
      else this.collapsed.delete(this.sel.v);
      this.refresh();
    } else if (e.key === 'Delete' && this.sel) {
      e.preventDefault();
      this.deleteSelected();
    }
  }

  private openRowMenu(r: Row, x: number, y: number): void {
    const v = r.v;
    const kind = baseTitle(v);
    const items: MenuEntry[] = [];
    const dyn: Record<string, { run(): void; enabled?: boolean }> = {};
    const add = (label: string, run: () => void): void => {
      items.push({ type: 'item', label, key: '', checkable: false });
      dyn[label.replace(/(\.\.\.|…)$/, '').trim()] = { run };
    };
    if (v.excluded) {
      add('Remove exclusion for this violation', () => this.host.exclude(v, null));
      add('Edit exclusion comment...', () => void this.askComment(v.comment ?? '').then((c) => c !== null && this.host.exclude(v, c)));
    } else {
      add('Exclude this violation', () => this.excludeKeepPlace(v, ''));
      add('Exclude with comment...', () => void this.askComment('').then((c) => c !== null && this.excludeKeepPlace(v, c)));
    }
    items.push({ type: 'separator' });
    if (v.severity === 'error') add(`Change severity to Warning for all '${kind}' violations`, () => this.host.setSeverity(v.type, 'warning'));
    else add(`Change severity to Error for all '${kind}' violations`, () => this.host.setSeverity(v.type, 'error'));
    add(`Ignore all '${kind}' violations`, () => this.host.setSeverity(v.type, 'ignore'));
    items.push({ type: 'separator' });
    add('Edit violation severities...', () => this.host.editSeverities());
    this.contextMenu().open(items, x, y, dyn);
  }

  /** 「Exclusion Comment」對話框（rec-pcb15：722×123，一行文字欄、Cancel／OK）。 */
  private async askComment(initial: string): Promise<string | null> {
    const d = new KiDialog({ title: 'Exclusion Comment', className: 'drc-comment-dialog' });
    const t = new TextCtrl(d, initial);
    d.body.append(t.el);
    const ok = await d.show();
    return ok ? (t.value ?? '') : null;
  }

  /** 排除後那筆從清單消失（沒勾 Exclusions）時改選原位置的下一筆（rec-pcb15 excl-after：選取移到下一筆違規）。 */
  private excludeKeepPlace(v: DrcViolation, comment: string): void {
    const before = [...this.listOf(TAB_VIOLATIONS), ...this.listOf(TAB_UNCONNECTED)];
    const i = before.indexOf(v);
    const wasSel = this.sel?.v === v;
    this.host.exclude(v, comment);
    const rest = [...this.listOf(TAB_VIOLATIONS), ...this.listOf(TAB_UNCONNECTED)];
    if (!wasSel || i < 0 || rest.includes(v)) return;
    const next = rest[Math.min(i, rest.length - 1)];
    this.sel = next ? { v: next, item: -1 } : null;
    this.refresh();
  }

  private deleteSelected(): void {
    const v = this.sel?.v;
    if (!v) return;
    const list = [...this.listOf(TAB_VIOLATIONS), ...this.listOf(TAB_UNCONNECTED)];
    const i = list.indexOf(v);
    this.host.deleteMarkers([v]);
    // KiCad：刪掉後選下一筆（rec-pcb16 del-one：選取移到下一筆違規）
    const rest = [...this.listOf(TAB_VIOLATIONS), ...this.listOf(TAB_UNCONNECTED)];
    const next = rest[Math.min(i, rest.length - 1)];
    this.sel = next ? { v: next, item: -1 } : null;
    this.refresh();
  }

  private deleteAll(): void {
    this.host.deleteMarkers(null);
    this.sel = null;
    this.cleared = true;
    this.refresh();
  }

  private async run(): Promise<void> {
    if (this.running || !this.dlg) return;
    const ac = new AbortController();
    this.running = ac;
    this.results.hidden = true;
    this.runningBox.hidden = false;
    if (this.runBtn) this.runBtn.disabled = true;
    this.status.textContent = '';
    // 規則檔編譯不過：KiCad 不跑，Tests Running 頁只顯示訊息與連結（rec-pcb18 edge），結果與標記清掉、Save／Delete 停用
    if (this.host.ruleError()) {
      this.running = null;
      this.host.deleteMarkers(null);
      this.sel = null;
      this.progressMsg.replaceChildren('DRC incomplete: could not compile custom design rules.  ', linkButton('Show design rules.', () => this.host.showRules()));
      this.progress.parentElement!.hidden = true;
      if (this.runBtn) this.runBtn.disabled = false;
      for (const b of this.resultButtons) b.disabled = true;
      return;
    }
    this.progress.parentElement!.hidden = false;
    for (const b of this.resultButtons) b.disabled = false;
    this.setProgress({ phase: this.prefs.refill ? 'refill' : 'tests', f: 0 });
    try {
      await this.host.run({ refill: this.prefs.refill, allTrackErrors: this.prefs.allTrackErrors }, (p) => this.setProgress(p), ac.signal);
      this.cleared = false;
      this.sel = null;
    } catch (e) {
      if (!ac.signal.aborted) this.status.textContent = `DRC failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      if (this.running === ac) this.running = null;
      if (this.dlg) {
        this.results.hidden = false;
        this.runningBox.hidden = true;
        if (this.runBtn) this.runBtn.disabled = false;
        this.selectTab(TAB_VIOLATIONS);
        const st = this.status.textContent;
        this.refresh();
        if (st && st.startsWith('DRC failed')) this.status.textContent = st;
      }
    }
  }

  private setProgress(p: DrcRunProgress): void {
    this.progress.style.width = `${Math.round(p.f * 100)}%`;
    this.progressMsg.textContent = p.phase === 'refill' ? 'Refilling all zones...' : 'Running DRC tests...';
  }
}

/** 違規的種類標題（描述括號前的部分；右鍵選單「… for all '標題' violations」用）。 */
function baseTitle(v: DrcViolation): string {
  const i = v.description.indexOf(' (');
  return i > 0 ? v.description.slice(0, i) : v.description;
}

/** 齒輪（自己畫的：八齒的輪、中心孔）。 */
function gearIcon(): SVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  // 外緣：8 個齒（每齒 22.5° 寬），內緣半徑 7.2、齒頂 10；中心孔半徑 3.2（evenodd 挖空）
  const pts: string[] = [];
  for (let k = 0; k < 8; k++) {
    const a0 = (k * Math.PI) / 4;
    for (const [da, r] of [[-0.3, 7.4], [-0.2, 10], [0.2, 10], [0.3, 7.4]] as const) {
      const a = a0 + da;
      pts.push(`${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`);
    }
  }
  p.setAttribute('d', `M${pts.join('L')}Z M15.2 12a3.2 3.2 0 1 0-6.4 0a3.2 3.2 0 1 0 6.4 0Z`);
  p.setAttribute('fill', 'currentColor');
  p.setAttribute('fill-rule', 'evenodd');
  svg.append(p);
  return svg;
}
