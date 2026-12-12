// PCB 編輯器的 Net Inspector 面板（View → Panels → Net Inspector；15-G3，D15-24），依 KiCad 10.0.8 的錄製（rec-pcb25）：
// · 停在畫布下方（左右工具列之間），標題列「Net Inspector」與關閉鈕；上面是 Filter 搜尋框與齒輪按鈕
//   （Configure netlist inspector），下面是可排序、可調欄寬的表格。
// · 欄位：Name、Netclass、Total Length、Via Count、Via Length、Track Length、Die Length、Pad Count、每個銅層（用使用者層名）；
//   名稱靠左（留 22 px 的展開鈕空間），其他欄置中；預設依 Name 排序；按欄位標題換排序（同值保持名稱順序）。
// · 齒輪選單：Filter by Net Name／Netclass、Group by Netclass（「Netclass: X」群組列，數值是群組內顯示中的網路的和）、
//   Add Custom Group...、Remove Selected／All Custom Groups、Show Zero Pad Nets、Show Unconnected Nets、
//   Show Time Domain Details（長度欄改成延遲，兩位小數加 ps；網路沒有時域設定檔時 0.00 ps；16-M、rec-pcb80）、Save Net Inspector Report...、Show / Hide Columns。
// · 欄位標題右鍵：Auto-fit Column、Auto-fit All Columns、各欄的顯示勾選；列右鍵：Highlight Selected Net、
//   Clear Net Highlighting、Rename Selected Net...、Delete Selected Net、Add Net...、Remove Selected Custom Group。
// 沒有錄到的部分（自訂群組、改名／刪除／新增網路的對話框）依 KiCad 的選單文字自行設計，見 D15-24。
import {
  NET_INSPECTOR_FILTER_DEFAULTS,
  netInspectorReport,
  netInspectorVisible,
  netLengthText,
  netNameCompare,
  type NetInspectorData,
  type NetInspectorFilter,
  type NetInspectorRow,
} from '@webos/pcb-core';
import { ContextMenu, type ActionManager, type DynamicItem, type MenuEntry } from '@webos/kicad-ui';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export type NiUnits = 'mm' | 'in' | 'mils';

export interface NetInspectorHost {
  actions: ActionManager;
  /** 目前的資料（板子改了要重新計算時由 App 負責）。 */
  data(): NetInspectorData;
  units(): NiUnits;
  highlighted(): string | null;
  /** 高亮某網路（檔案內的名稱）；null＝清除。 */
  highlight(raw: string | null): void;
  rename(raw: string): void;
  remove(raw: string): void;
  addNet(): void;
  saveReport(text: string): void;
  /** 輸入自訂群組的樣式（null＝取消）。 */
  askGroup(): Promise<string | null>;
  close(): void;
}

interface Prefs {
  byName: boolean;
  byNetclass: boolean;
  groupByNetclass: boolean;
  showZeroPad: boolean;
  showUnconnected: boolean;
  timeDomain: boolean;
  hidden: string[];
  widths: Record<string, number>;
  sort: { col: string; dir: 1 | -1 };
  groups: string[];
  height: number;
  /** 面板開著（KiCad 預設關）。 */
  open: boolean;
}

const PREFS_KEY = 'webos.pcb-editor.netinspector';
const DEFAULT_PREFS: Prefs = {
  byName: true,
  byNetclass: true,
  groupByNetclass: false,
  showZeroPad: false,
  showUnconnected: false,
  timeDomain: false,
  hidden: [],
  widths: {},
  sort: { col: 'name', dir: 1 },
  groups: [],
  height: 216,
  open: false,
};

/** KiCad 1400×900 時的欄寬（rec-pcb25 open）。 */
const WIDTH: Record<string, number> = { name: 174, netclass: 159, total: 113, viaCount: 78, viaLength: 113, track: 113, die: 113, padCount: 80 };
const LAYER_WIDTH = 113;
const ROW_H = 23;

interface Col {
  id: string;
  title: string;
  /** 可以隱藏（Name 不行）。 */
  hideable: boolean;
  num: (r: Agg) => number;
  text: (r: Agg) => string;
  count?: boolean;
}

/** 一列的數值（網路或群組的和）。 */
interface Agg {
  total: number;
  viaCount: number;
  viaLength: number;
  track: number;
  die: number;
  padCount: number;
  layers: Record<string, number>;
}

type Line = { kind: 'net'; row: NetInspectorRow; agg: Agg; depth: number } | { kind: 'group'; id: string; label: string; agg: Agg; open: boolean; custom: boolean };

/** Show Time Domain Details：長度欄改成延遲（ps，rec-pcb80 ni-td；欄名不變）。refresh 開始時設定。 */
let timeDomain = false;
const aggOf = (r: NetInspectorRow): Agg => {
  const d = r.delay;
  if (timeDomain) return { total: d?.total ?? 0, viaCount: r.viaCount, viaLength: d?.via ?? 0, track: d?.track ?? 0, die: d?.die ?? 0, padCount: r.padCount, layers: d?.layers ?? {} };
  return { total: r.totalLength, viaCount: r.viaCount, viaLength: r.viaLength, track: r.trackLength, die: r.dieLength, padCount: r.padCount, layers: r.layers };
};
function sumAgg(rows: readonly NetInspectorRow[]): Agg {
  const a: Agg = { total: 0, viaCount: 0, viaLength: 0, track: 0, die: 0, padCount: 0, layers: {} };
  for (const r0 of rows) {
    const r = aggOf(r0);
    a.total += r.total;
    a.viaCount += r.viaCount;
    a.viaLength += r.viaLength;
    a.track += r.track;
    a.die += r.die;
    a.padCount += r.padCount;
    for (const [l, v] of Object.entries(r.layers)) a.layers[l] = (a.layers[l] ?? 0) + v;
  }
  return a;
}

/** 自訂群組的樣式：萬用字元（`*`、`?`）或正規表示式，整個名稱符合（與網路類別樣式相同）。 */
function groupTest(pattern: string): (name: string) => boolean {
  const wild = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  let re: RegExp | undefined;
  try {
    re = new RegExp(`^(?:${pattern})$`, 'i');
  } catch {
    re = undefined;
  }
  return (n) => wild.test(n) || !!re?.test(n);
}

const SVG = 'http://www.w3.org/2000/svg';
function icon(d: string, size: number): SVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}
// 放大鏡與齒輪（自繪，16×16）
const ICON_FIND = 'M6.5 1.5a5 5 0 1 0 3.04 8.97l3.74 3.74 1.06-1.06-3.74-3.74A5 5 0 0 0 6.5 1.5zm0 1.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z';
const ICON_GEAR =
  'M7 1h2l.35 1.9c.5.15.96.35 1.38.62l1.6-1.1 1.4 1.4-1.1 1.6c.27.42.47.88.62 1.38L15 7v2l-1.9.35c-.15.5-.35.96-.62 1.38l1.1 1.6-1.4 1.4-1.6-1.1c-.42.27-.88.47-1.38.62L9 15H7l-.35-1.9a5 5 0 0 1-1.38-.62l-1.6 1.1-1.4-1.4 1.1-1.6A5 5 0 0 1 2.75 9.2L1 9V7l1.9-.35c.15-.5.35-.96.62-1.38l-1.1-1.6 1.4-1.4 1.6 1.1c.42-.27.88-.47 1.38-.62zM8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z';

export class NetInspectorPane {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly gear: HTMLButtonElement;
  private readonly head: HTMLElement;
  private readonly scroller: HTMLElement;
  private readonly body: HTMLElement;
  private readonly spacer: HTMLElement;
  private prefs: Prefs;
  private lines: Line[] = [];
  private cols: Col[] = [];
  /** 選取的列：網路用檔案內名稱，群組用 `group:<id>`。 */
  private selected: string | null = null;
  private openGroups = new Set<string>();
  private menu: ContextMenu | null = null;
  private dirty = true;
  private timer = 0;

  constructor(private readonly host: NetInspectorHost) {
    this.prefs = this.loadPrefs();
    this.el = el('section', 'ni-pane');
    this.el.dataset.panel = 'net-inspector';
    this.el.style.height = `${this.prefs.height}px`;
    this.el.hidden = !this.prefs.open;
    const grip = el('div', 'ni-grip');
    grip.addEventListener('pointerdown', (ev) => this.resizeStart(ev));
    const cap = el('div', 'kui-dock-head ni-caption');
    const close = el('button', 'kui-dock-btn', '✕');
    close.type = 'button';
    close.title = '關閉 Net Inspector（View → Panels 可重新開啟）';
    close.addEventListener('click', () => host.close());
    cap.append(el('span', 'kui-dock-title', 'Net Inspector'), close);

    const bar = el('div', 'ni-bar');
    const search = el('label', 'ni-search');
    search.append(icon(ICON_FIND, 16));
    this.input = el('input', 'ni-filter') as HTMLInputElement;
    this.input.type = 'search';
    this.input.placeholder = 'Filter';
    this.input.addEventListener('input', () => this.refresh());
    this.input.addEventListener('keydown', (ev) => ev.stopPropagation());
    search.append(this.input);
    this.gear = el('button', 'ni-gear') as HTMLButtonElement;
    this.gear.type = 'button';
    this.gear.title = 'Configure netlist inspector';
    this.gear.append(icon(ICON_GEAR, 18));
    this.gear.addEventListener('click', () => {
      const r = this.gear.getBoundingClientRect();
      this.openGearMenu(r.left, r.bottom);
    });
    bar.append(search, this.gear);

    this.scroller = el('div', 'ni-scroll');
    this.scroller.tabIndex = 0;
    this.head = el('div', 'ni-head');
    this.body = el('div', 'ni-body');
    this.spacer = el('div', 'ni-spacer');
    this.body.append(this.spacer);
    this.scroller.append(this.head, this.body);
    this.scroller.addEventListener('scroll', () => this.paintRows());
    this.scroller.addEventListener('keydown', (ev) => this.key(ev));
    this.head.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const th = (ev.target as Element).closest<HTMLElement>('.ni-th');
      this.openHeaderMenu(th?.dataset.col ?? null, ev.clientX, ev.clientY);
    });
    this.body.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const tr = (ev.target as Element).closest<HTMLElement>('.ni-tr');
      if (tr) this.select(tr.dataset.key ?? null);
      this.openRowMenu(ev.clientX, ev.clientY);
    });
    this.body.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const tr = (ev.target as Element).closest<HTMLElement>('.ni-tr');
      if (!tr) return;
      if ((ev.target as Element).closest('.ni-expander')) {
        this.toggleGroup(tr.dataset.key!.slice(6));
        return;
      }
      this.select(tr.dataset.key ?? null);
    });
    this.body.addEventListener('dblclick', (ev) => {
      const tr = (ev.target as Element).closest<HTMLElement>('.ni-tr');
      const key = tr?.dataset.key;
      if (key?.startsWith('group:')) this.toggleGroup(key.slice(6));
    });
    new ResizeObserver(() => this.paintRows()).observe(this.scroller);
    this.el.append(grip, cap, bar, this.scroller);
  }

  // ───────────── 設定 ─────────────

  private loadPrefs(): Prefs {
    try {
      const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<Prefs> | null;
      return { ...DEFAULT_PREFS, ...(v ?? {}) };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  private savePrefs(): void {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {
      /* 存不了就算了 */
    }
  }

  private set<K extends keyof Prefs>(k: K, v: Prefs[K]): void {
    this.prefs[k] = v;
    this.savePrefs();
    this.refresh();
  }

  private filter(): NetInspectorFilter {
    const p = this.prefs;
    return { ...NET_INSPECTOR_FILTER_DEFAULTS, text: this.input.value, byName: p.byName, byNetclass: p.byNetclass, showZeroPad: p.showZeroPad, showUnconnected: p.showUnconnected };
  }

  // ───────────── 內容 ─────────────

  /**
   * 板子改了：看得到時稍後重算（連續編輯只算一次；vme-wren 這種 1800 個網路的板要算約 1 秒），看不到時等打開再算。
   */
  invalidate(): void {
    this.dirty = true;
    clearTimeout(this.timer);
    if (this.el.isConnected && !this.el.hidden) this.timer = window.setTimeout(() => this.dirty && this.refresh(), 250);
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  /** 只重畫列（高亮的網路改了）。 */
  repaint(): void {
    this.paintRows();
  }

  /** 開／關面板（記住狀態）。 */
  show(on: boolean): void {
    this.el.hidden = !on;
    this.prefs.open = on;
    this.savePrefs();
    if (on && this.dirty) this.refresh();
  }

  refresh(): void {
    this.dirty = false;
    const data = this.host.data();
    const u = this.host.units();
    const td = this.prefs.timeDomain;
    timeDomain = td;
    const len = (v: number): string => (td ? `${v.toFixed(2)} ps` : netLengthText(v, u));
    const all: Col[] = [
      { id: 'name', title: 'Name', hideable: false, num: () => 0, text: () => '' },
      { id: 'netclass', title: 'Netclass', hideable: true, num: () => 0, text: () => '' },
      { id: 'total', title: 'Total Length', hideable: true, num: (r) => r.total, text: (r) => len(r.total) },
      { id: 'viaCount', title: 'Via Count', hideable: true, num: (r) => r.viaCount, text: (r) => String(r.viaCount), count: true },
      { id: 'viaLength', title: 'Via Length', hideable: true, num: (r) => r.viaLength, text: (r) => len(r.viaLength) },
      { id: 'track', title: 'Track Length', hideable: true, num: (r) => r.track, text: (r) => len(r.track) },
      { id: 'die', title: 'Die Length', hideable: true, num: (r) => r.die, text: (r) => len(r.die) },
      { id: 'padCount', title: 'Pad Count', hideable: true, num: (r) => r.padCount, text: (r) => String(r.padCount), count: true },
      ...data.layers.map((l) => ({ id: `layer:${l.name}`, title: l.title, hideable: true, num: (r: Agg) => r.layers[l.name] ?? 0, text: (r: Agg) => len(r.layers[l.name] ?? 0) })),
    ];
    this.cols = all.filter((c) => !this.prefs.hidden.includes(c.id));

    // 篩選、排序（同值保持名稱順序）
    const f = this.filter();
    let rows = data.rows.filter((r) => netInspectorVisible(r, f));
    rows = [...rows].sort((a, b) => netNameCompare(a.name, b.name));
    const { col, dir } = this.prefs.sort;
    const sc = all.find((c) => c.id === col);
    if (sc && col !== 'name') {
      const key = col === 'netclass' ? null : sc;
      rows = rows
        .map((r, i) => ({ r, i }))
        .sort((a, b) => {
          const d = key ? key.num(aggOf(a.r)) - key.num(aggOf(b.r)) : netNameCompare(a.r.netclass, b.r.netclass);
          return dir * d || a.i - b.i;
        })
        .map((x) => x.r);
    } else if (dir < 0) rows.reverse();

    // 群組：自訂群組先，再依網路類別
    const lines: Line[] = [];
    const used = new Set<NetInspectorRow>();
    for (const g of this.prefs.groups) {
      const t = groupTest(g);
      const members = rows.filter((r) => !used.has(r) && t(r.name));
      members.forEach((r) => used.add(r));
      this.pushGroup(lines, `custom:${g}`, g, members, true);
    }
    const rest = rows.filter((r) => !used.has(r));
    if (this.prefs.groupByNetclass) {
      const classes = [...new Set(rest.map((r) => r.netclass))].sort(netNameCompare);
      if (dir < 0 && col === 'netclass') classes.reverse();
      for (const c of classes)
        this.pushGroup(
          lines,
          `class:${c}`,
          `Netclass: ${c}`,
          rest.filter((r) => r.netclass === c),
          false,
        );
    } else for (const r of rest) lines.push({ kind: 'net', row: r, agg: aggOf(r), depth: 0 });
    this.lines = lines;
    this.paintHead();
    this.paintRows(true);
  }

  private pushGroup(lines: Line[], id: string, label: string, members: NetInspectorRow[], custom: boolean): void {
    const open = this.openGroups.has(id);
    lines.push({ kind: 'group', id, label, agg: sumAgg(members), open, custom });
    if (open) for (const r of members) lines.push({ kind: 'net', row: r, agg: aggOf(r), depth: 1 });
  }

  private width(c: Col): number {
    return this.prefs.widths[c.id] ?? WIDTH[c.id] ?? LAYER_WIDTH;
  }

  private paintHead(): void {
    const ths = this.cols.map((c) => {
      const th = el('div', `ni-th${c.id === 'name' ? ' ni-left' : ''}`);
      th.dataset.col = c.id;
      th.style.width = `${this.width(c)}px`;
      const t = el('span', 'ni-th-text', c.title);
      th.append(t);
      if (this.prefs.sort.col === c.id) {
        th.classList.add('sorted');
        th.append(el('span', 'ni-sort', this.prefs.sort.dir > 0 ? '⌄' : '⌃'));
      }
      th.addEventListener('click', (ev) => {
        if ((ev.target as Element).closest('.ni-resize')) return;
        const s = this.prefs.sort;
        this.set('sort', { col: c.id, dir: s.col === c.id ? ((-s.dir) as 1 | -1) : 1 });
      });
      const rz = el('div', 'ni-resize');
      rz.addEventListener('pointerdown', (ev) => this.resizeCol(c, th, ev));
      th.append(rz);
      return th;
    });
    this.head.replaceChildren(...ths);
    const total = this.cols.reduce((s, c) => s + this.width(c), 0);
    this.head.style.width = `${total}px`;
    this.body.style.width = `${total}px`;
  }

  /** 只畫看得到的列（vme-wren 有上千個網路）。 */
  private paintRows(force = false): void {
    if (this.dirty && !force) return;
    const n = this.lines.length;
    this.spacer.style.height = `${n * ROW_H}px`;
    const top = Math.max(0, this.scroller.scrollTop - this.head.offsetHeight);
    const h = this.scroller.clientHeight || 400;
    const i0 = Math.max(0, Math.floor(top / ROW_H) - 5);
    const i1 = Math.min(n, Math.ceil((top + h) / ROW_H) + 5);
    const hi = this.host.highlighted();
    const frag: HTMLElement[] = [];
    for (let i = i0; i < i1; i++) {
      const ln = this.lines[i]!;
      const key = ln.kind === 'net' ? ln.row.raw : `group:${ln.id}`;
      const tr = el('div', `ni-tr${key === this.selected ? ' selected' : ''}${ln.kind === 'group' ? ' ni-group' : ''}${ln.kind === 'net' && ln.row.raw === hi ? ' ni-hi' : ''}`);
      tr.dataset.key = key;
      tr.style.top = `${i * ROW_H}px`;
      for (const c of this.cols) {
        const td = el('div', `ni-td${c.id === 'name' || c.id === 'netclass' ? ' ni-left' : ''}`);
        td.style.width = `${this.width(c)}px`;
        if (c.id === 'name') {
          const indent = el('span', 'ni-indent');
          indent.style.width = `${(ln.kind === 'net' ? ln.depth : 0) * 16 + 22}px`;
          if (ln.kind === 'group') {
            const ex = el('span', 'ni-expander', ln.open ? '⌄' : '›');
            indent.append(ex);
          }
          td.append(indent, el('span', 'ni-cell-text', ln.kind === 'net' ? ln.row.name : ln.label));
        } else if (c.id === 'netclass') td.textContent = ln.kind === 'net' ? ln.row.netclass : '';
        else td.textContent = c.text(ln.agg);
        tr.append(td);
      }
      frag.push(tr);
    }
    this.body.replaceChildren(this.spacer, ...frag);
  }

  // ───────────── 互動 ─────────────

  private select(key: string | null): void {
    this.selected = key;
    for (const tr of this.body.querySelectorAll('.ni-tr')) tr.classList.toggle('selected', (tr as HTMLElement).dataset.key === key);
    this.scroller.focus({ preventScroll: true });
  }

  private selectedNet(): NetInspectorRow | null {
    const ln = this.lines.find((l) => l.kind === 'net' && l.row.raw === this.selected);
    return ln?.kind === 'net' ? ln.row : null;
  }

  private selectedCustomGroup(): string | null {
    const ln = this.lines.find((l) => l.kind === 'group' && `group:${l.id}` === this.selected);
    return ln?.kind === 'group' && ln.custom ? ln.id.slice(7) : null;
  }

  private toggleGroup(id: string): void {
    if (this.openGroups.has(id)) this.openGroups.delete(id);
    else this.openGroups.add(id);
    this.refresh();
  }

  private key(ev: KeyboardEvent): void {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    ev.stopPropagation();
    const keys = this.lines.map((l) => (l.kind === 'net' ? l.row.raw : `group:${l.id}`));
    const i = this.selected ? keys.indexOf(this.selected) : -1;
    const j = Math.max(0, Math.min(keys.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)));
    if (!keys[j]) return;
    this.select(keys[j]!);
    const y = j * ROW_H;
    const head = this.head.offsetHeight;
    if (y < this.scroller.scrollTop) this.scroller.scrollTop = y;
    else if (y + ROW_H + head > this.scroller.scrollTop + this.scroller.clientHeight) this.scroller.scrollTop = y + ROW_H + head - this.scroller.clientHeight;
    this.paintRows();
  }

  private resizeStart(ev: PointerEvent): void {
    const y = ev.clientY;
    const h0 = this.el.getBoundingClientRect().height;
    const move = (m: PointerEvent): void => {
      this.prefs.height = Math.max(110, Math.min(700, h0 + y - m.clientY));
      this.el.style.height = `${this.prefs.height}px`;
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      this.savePrefs();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    ev.preventDefault();
  }

  private resizeCol(c: Col, th: HTMLElement, ev: PointerEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    const x = ev.clientX;
    const w0 = this.width(c);
    const move = (m: PointerEvent): void => {
      this.prefs.widths[c.id] = Math.max(30, w0 + m.clientX - x);
      th.style.width = `${this.prefs.widths[c.id]}px`;
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      this.savePrefs();
      this.paintHead();
      this.paintRows();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /** Auto-fit：依標題與所有列的文字寬度。 */
  private autoFit(ids: readonly string[]): void {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const font = getComputedStyle(this.scroller).font;
    for (const id of ids) {
      const c = this.cols.find((x) => x.id === id);
      if (!c) continue;
      ctx.font = font;
      let w = ctx.measureText(c.title).width + 28;
      for (const ln of this.lines) {
        const t = c.id === 'name' ? (ln.kind === 'net' ? ln.row.name : ln.label) : c.id === 'netclass' ? (ln.kind === 'net' ? ln.row.netclass : '') : c.text(ln.agg);
        w = Math.max(w, ctx.measureText(t).width + (c.id === 'name' ? 22 + (ln.kind === 'net' ? ln.depth * 16 : 0) : 0) + 12);
      }
      this.prefs.widths[id] = Math.ceil(w);
    }
    this.savePrefs();
    this.paintHead();
    this.paintRows();
  }

  // ───────────── 選單 ─────────────

  private contextMenu(): ContextMenu {
    this.menu ??= new ContextMenu(this.host.actions, {});
    return this.menu;
  }

  /** Show / Hide Columns 的項目（齒輪子選單與標題右鍵共用）。 */
  private columnItems(): { items: MenuEntry[]; dyn: Record<string, DynamicItem> } {
    const fixed: [string, string][] = [
      ['netclass', 'Netclass'],
      ['total', 'Total Length'],
      ['viaCount', 'Via Count'],
      ['viaLength', 'Via Length'],
      ['track', 'Track Length'],
      ['die', 'Die Length'],
      ['padCount', 'Pad Count'],
    ];
    // 層名的底線在 KiCad（GTK）的選單上被當成助記符吃掉：top_layer 顯示成 toplayer（rec-pcb25 gear、hdrctx）
    const layers: [string, string][] = this.host.data().layers.map((l) => [`layer:${l.name}`, l.title.replace(/_(_?)/g, '$1')]);
    const items: MenuEntry[] = [];
    const dyn: Record<string, DynamicItem> = {};
    const add = ([id, label]: [string, string]): void => {
      items.push({ type: 'item', label, key: '', checkable: true });
      const hidden = this.prefs.hidden.includes(id);
      dyn[label] = { checked: !hidden, run: () => this.set('hidden', hidden ? this.prefs.hidden.filter((x) => x !== id) : [...this.prefs.hidden, id]) };
    };
    fixed.forEach(add);
    items.push({ type: 'separator' });
    layers.forEach(add);
    return { items, dyn };
  }

  private openGearMenu(x: number, y: number): void {
    const p = this.prefs;
    const hasCustom = p.groups.length > 0;
    const cols = this.columnItems();
    const items: MenuEntry[] = [
      { type: 'item', label: 'Filter by Net Name', key: '', checkable: true },
      { type: 'item', label: 'Filter by Netclass', key: '', checkable: true },
      { type: 'separator' },
      { type: 'item', label: 'Group by Netclass', key: '', checkable: true },
      { type: 'separator' },
      { type: 'item', label: 'Add Custom Group...', key: '', checkable: false },
      { type: 'item', label: 'Remove Selected Custom Group', key: '', checkable: false },
      { type: 'item', label: 'Remove All Custom Groups', key: '', checkable: false },
      { type: 'separator' },
      { type: 'item', label: 'Show Zero Pad Nets', key: '', checkable: true },
      { type: 'item', label: 'Show Unconnected Nets', key: '', checkable: true },
      { type: 'separator' },
      { type: 'item', label: 'Show Time Domain Details', key: '', checkable: true },
      { type: 'separator' },
      { type: 'item', label: 'Save Net Inspector Report...', key: '', checkable: false },
      { type: 'separator' },
      { type: 'menu', label: 'Show / Hide Columns', items: cols.items },
    ];
    const dyn: Record<string, DynamicItem> = {
      'Filter by Net Name': { checked: p.byName, run: () => this.set('byName', !p.byName) },
      'Filter by Netclass': { checked: p.byNetclass, run: () => this.set('byNetclass', !p.byNetclass) },
      'Group by Netclass': { checked: p.groupByNetclass, run: () => this.set('groupByNetclass', !p.groupByNetclass) },
      'Add Custom Group': { run: () => void this.addGroup() },
      'Remove Selected Custom Group': { enabled: !!this.selectedCustomGroup(), run: () => this.removeGroup(this.selectedCustomGroup()) },
      'Remove All Custom Groups': { enabled: hasCustom, run: () => this.set('groups', []) },
      'Show Zero Pad Nets': { checked: p.showZeroPad, run: () => this.set('showZeroPad', !p.showZeroPad) },
      'Show Unconnected Nets': { checked: p.showUnconnected, run: () => this.set('showUnconnected', !p.showUnconnected) },
      'Show Time Domain Details': { checked: p.timeDomain, run: () => this.set('timeDomain', !p.timeDomain) },
      'Save Net Inspector Report': { run: () => this.host.saveReport(netInspectorReport(this.host.data(), (r) => netInspectorVisible(r, this.filter()), this.host.units(), this.prefs.timeDomain)) },
    };
    for (const [k, v] of Object.entries(cols.dyn)) dyn[`Show / Hide Columns/${k}`] = v;
    this.contextMenu().open(items, x, y, dyn);
  }

  private openHeaderMenu(colId: string | null, x: number, y: number): void {
    const cols = this.columnItems();
    const items: MenuEntry[] = [{ type: 'item', label: 'Auto-fit Column', key: '', checkable: false }, { type: 'item', label: 'Auto-fit All Columns', key: '', checkable: false }, { type: 'separator' }, ...cols.items];
    const dyn: Record<string, DynamicItem> = {
      'Auto-fit Column': { enabled: !!colId, run: () => colId && this.autoFit([colId]) },
      'Auto-fit All Columns': { run: () => this.autoFit(this.cols.map((c) => c.id)) },
    };
    Object.assign(dyn, cols.dyn);
    this.contextMenu().open(items, x, y, dyn);
  }

  private openRowMenu(x: number, y: number): void {
    const net = this.selectedNet();
    const items: MenuEntry[] = [
      { type: 'item', label: 'Highlight Selected Net', key: '', checkable: false },
      { type: 'item', label: 'Clear Net Highlighting', key: '', checkable: false },
      { type: 'separator' },
      { type: 'item', label: 'Rename Selected Net...', key: '', checkable: false },
      { type: 'item', label: 'Delete Selected Net', key: '', checkable: false },
      { type: 'separator' },
      { type: 'item', label: 'Add Net...', key: '', checkable: false },
      { type: 'separator' },
      { type: 'item', label: 'Remove Selected Custom Group', key: '', checkable: false },
    ];
    const custom = this.selectedCustomGroup();
    this.contextMenu().open(items, x, y, {
      'Highlight Selected Net': { enabled: !!net, run: () => net && (this.host.highlight(net.raw), this.paintRows()) },
      'Clear Net Highlighting': { enabled: this.host.highlighted() !== null, run: () => (this.host.highlight(null), this.paintRows()) },
      'Rename Selected Net': { enabled: !!net, run: () => net && this.host.rename(net.raw) },
      'Delete Selected Net': { enabled: !!net, run: () => net && this.host.remove(net.raw) },
      'Add Net': { run: () => this.host.addNet() },
      'Remove Selected Custom Group': { enabled: !!custom, run: () => this.removeGroup(custom) },
    });
  }

  private async addGroup(): Promise<void> {
    const g = (await this.host.askGroup())?.trim();
    if (!g || this.prefs.groups.includes(g)) return;
    this.openGroups.add(`custom:${g}`);
    this.set('groups', [...this.prefs.groups, g]);
  }

  private removeGroup(g: string | null): void {
    if (!g) return;
    this.set(
      'groups',
      this.prefs.groups.filter((x) => x !== g),
    );
  }
}
