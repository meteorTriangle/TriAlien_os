// 換層與層對（16-E，rec-pcb63）：佈線中選層打孔的 Select Layer 小視窗（<、Alt+<、右鍵 Select Layer and Place Micro Via...）、
// Route › Set Layer Pair… 的 Select Copper Layer Pair 對話框、層對預設（專案檔 board.layer_pairs）與 Shift+V 的循環。
import { KiDialog, staticBox, svgPath } from '@webos/kicad-ui';

/** 對話框裡的一層：id（F.Cu…）、顯示的名稱、顏色（Appearance 的層色）。 */
export interface LayerRowInfo {
  id: string;
  name: string;
  color: string;
}

/** 層對預設（Copper Layer Pair Presets 的一列）。 */
export interface LayerPairPreset {
  top: string;
  bottom: string;
  enabled: boolean;
  label: string;
}

export type LayerPair = readonly [string, string];

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** KiCad 10 的銅層 id：F.Cu 0、B.Cu 2、InN.Cu 2N+2（rec-pcb63 preset：In1.Cu 是 4、In2.Cu 是 6）。 */
export function copperLayerId(name: string): number {
  if (name === 'F.Cu') return 0;
  if (name === 'B.Cu') return 2;
  const m = /^In(\d+)\.Cu$/.exec(name);
  return m ? 2 * Number(m[1]) + 2 : -1;
}

export function copperLayerName(id: number): string | null {
  if (id === 0) return 'F.Cu';
  if (id === 2) return 'B.Cu';
  return id >= 4 && id % 2 === 0 ? `In${id / 2 - 1}.Cu` : null;
}

/**
 * 專案檔的層對預設（rec-pcb63 preset：`"layer_pairs": [{"bottomLayer": 6, "enabled": true, "topLayer": 4}, …]`，鍵依字母
 * 排序；Label 有填時多一個 name，presetlbl）。板上沒有的層略過。
 */
export function readLayerPairPresets(project: unknown, copper: readonly string[]): LayerPairPreset[] {
  const raw = (project as { board?: { layer_pairs?: unknown } } | null)?.board?.layer_pairs;
  if (!Array.isArray(raw)) return [];
  const out: LayerPairPreset[] = [];
  for (const p of raw as Record<string, unknown>[]) {
    const top = copperLayerName(Number(p.topLayer));
    const bottom = copperLayerName(Number(p.bottomLayer));
    if (!top || !bottom || !copper.includes(top) || !copper.includes(bottom)) continue;
    out.push({ top, bottom, enabled: p.enabled !== false, label: typeof p.name === 'string' ? p.name : '' });
  }
  return out;
}

export function writeLayerPairPresets(presets: readonly LayerPairPreset[]): Record<string, unknown>[] {
  return presets.map((p) => ({
    bottomLayer: copperLayerId(p.bottom),
    enabled: p.enabled,
    ...(p.label ? { name: p.label } : {}),
    topLayer: copperLayerId(p.top),
  }));
}

/**
 * Shift+V（Cycle Layer Pair Presets）：最外兩層，再依序是啟用的預設；從目前的層對跳到下一個（rec-pcb63 preset：預設
 * In1/In2、F/In2，目前 F/In2 時依序 F/B → In1/In2 → F/In2）。沒有預設時不動（shiftv）。
 */
export function nextLayerPair(cur: LayerPair, presets: readonly LayerPairPreset[], copper: readonly string[]): LayerPair | null {
  const outer: LayerPair = [copper[0]!, copper[copper.length - 1]!];
  const list: LayerPair[] = [outer];
  for (const p of presets) if (p.enabled && !list.some((q) => q[0] === p.top && q[1] === p.bottom)) list.push([p.top, p.bottom]);
  if (list.length < 2) return null;
  const i = list.findIndex((q) => q[0] === cur[0] && q[1] === cur[1]);
  return list[(i + 1) % list.length]!;
}

/** 層對的小圖示（工具列與預設表格）：斜切的平行四邊形，左上是上層的顏色、右下是下層的（rec-pcb63 pair12-after）。 */
export function layerPairIcon(top: string, bottom: string, size = 24): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.classList.add('pcb-pair-icon');
  const poly = (pts: string, fill: string, extra: Record<string, string> = {}): void => {
    const p = document.createElementNS(ns, 'polygon');
    p.setAttribute('points', pts);
    p.setAttribute('fill', fill);
    for (const [k, v] of Object.entries(extra)) p.setAttribute(k, v);
    svg.append(p);
  };
  poly('0,1 13,1 8,23 0,23', top);
  poly('16,1 24,1 24,23 11,23', bottom);
  const line = document.createElementNS(ns, 'line');
  for (const [k, v] of Object.entries({ x1: '14.5', y1: '1', x2: '9.5', y2: '23', stroke: '#fff', 'stroke-width': '2.2' })) line.setAttribute(k, v);
  const dash = document.createElementNS(ns, 'line');
  for (const [k, v] of Object.entries({ x1: '14.5', y1: '1', x2: '9.5', y2: '23', stroke: '#000', 'stroke-width': '0.8', 'stroke-dasharray': '1.5 1.5' })) dash.setAttribute(k, v);
  svg.append(line, dash);
  return svg;
}

/** Select Layer 上次的位置（KiCad 的對話框在同一次開啟中記得位置：rec-pcb63 sel1、sel1t 第二次開在同一個地方）。 */
let selectLayerPos: { left: number; top: number } | null = null;

/** 測試用：回到還沒開過的狀態。 */
export function resetSelectLayerPosition(): void {
  selectLayerPos = null;
}

/**
 * Select Layer（rec-pcb63 sel、selb、selm-dlg）：標題「Select Layer」、一列一層（色塊、名稱、最上層與最下層後面是
 * 「(PgUp)」「(PgDn)」），列高 25；第一次開在游標正中，之後開在上次的位置。點一列就選定；Enter 沒有作用（selret）、Esc 取消。
 * 游標下的那一列反白。
 */
export async function selectLayerDialog(rows: readonly LayerRowInfo[], copper: readonly string[], at: { x: number; y: number } | null): Promise<string | null> {
  let picked: string | null = null;
  const d = new KiDialog({ title: 'Select Layer', className: 'pcb-select-layer', ok: false, cancel: false, onOk: () => picked !== null });
  const list = h('div', 'pcb-layer-list');
  list.setAttribute('role', 'listbox');
  list.tabIndex = 0;
  for (const r of rows) {
    const row = h('div', 'pcb-layer-row');
    row.setAttribute('role', 'option');
    row.dataset.layer = r.id;
    const sw = h('span', 'pcb-layer-swatch');
    sw.style.background = r.color;
    const hint = r.id === copper[0] ? '(PgUp)' : r.id === copper[copper.length - 1] && copper.length > 1 ? '(PgDn)' : '';
    row.append(sw, h('span', 'pcb-layer-name', r.name), h('span', 'pcb-layer-hint', hint));
    row.addEventListener('click', () => {
      picked = r.id;
      d.ok();
    });
    list.append(row);
  }
  d.body.append(list);
  d.initialFocus = list;
  const shown = d.show();
  const box = d.el.getBoundingClientRect();
  const pos = selectLayerPos ?? (at ? { left: Math.round(at.x - box.width / 2), top: Math.round(at.y - box.height / 2) } : null);
  if (pos) {
    d.el.style.margin = '0';
    d.el.style.left = `${Math.max(0, pos.left)}px`;
    d.el.style.top = `${Math.max(0, pos.top)}px`;
    selectLayerPos = pos;
  }
  const ok = await shown;
  return ok ? picked : null;
}

/**
 * Select Copper Layer Pair（Route › Set Layer Pair…，rec-pcb63 pairdlg，625×214）：左邊 Top/Front layer 與 Bottom/Back layer
 * 兩欄銅層（勾選框＋色塊＋名稱，一欄只勾一個），中間的箭頭把這一對加到右邊的 Copper Layer Pair Presets 表格（Ena…、圖示、
 * Layers「In1.Cu / In2.Cu」、Label），表格下面是刪除鈕；Cancel、OK。
 */
export async function layerPairDialog(rows: readonly LayerRowInfo[], pair: LayerPair, presets: readonly LayerPairPreset[]): Promise<{ pair: LayerPair; presets: LayerPairPreset[] } | null> {
  let top = pair[0];
  let bottom = pair[1];
  const list = presets.map((p) => ({ ...p }));
  let sel = -1;
  const color = (id: string): string => rows.find((r) => r.id === id)?.color ?? '#888';
  const name = (id: string): string => rows.find((r) => r.id === id)?.name ?? id;
  const d = new KiDialog({ title: 'Select Copper Layer Pair', className: 'pcb-layer-pair' });

  const column = (title: string, get: () => string, set: (id: string) => void): HTMLElement => {
    const col = h('div', 'pcb-pair-col');
    const body = h('div', 'pcb-pair-layers');
    const boxes: HTMLInputElement[] = [];
    const sync = (): void => boxes.forEach((b) => (b.checked = b.value === get()));
    for (const r of rows) {
      const row = h('label', 'pcb-pair-layer');
      const cb = h('input');
      cb.type = 'checkbox';
      cb.value = r.id;
      cb.addEventListener('change', () => {
        set(r.id);
        sync();
      });
      boxes.push(cb);
      const sw = h('span', 'pcb-layer-swatch');
      sw.style.background = r.color;
      row.append(cb, sw, h('span', 'pcb-layer-name', r.name));
      body.append(row);
    }
    sync();
    col.append(h('div', 'pcb-pair-title', title), body);
    return col;
  };

  const grid = h('div', 'pcb-pair-grid');
  grid.setAttribute('role', 'grid');
  const head = h('div', 'pcb-pair-grow pcb-pair-ghead');
  head.append(h('span', '', 'Ena...'), h('span', ''), h('span', '', 'Layers'), h('span', '', 'Label'));
  const gbody = h('div', 'pcb-pair-gbody');
  // KiCad 開啟時依列數決定表格的高度，之後新增的列要捲動（preset-2 → preset-dlg2）
  gbody.style.height = `${Math.max(1.45, list.length) * 29}px`;
  const render = (): void => {
    gbody.replaceChildren(
      ...list.map((p, i) => {
        const row = h('div', `pcb-pair-grow${i === sel ? ' selected' : ''}`);
        const en = h('input');
        en.type = 'checkbox';
        en.checked = p.enabled;
        en.addEventListener('change', () => (p.enabled = en.checked));
        const enCell = h('span', 'pcb-pair-en');
        enCell.append(en);
        const icon = h('span', 'pcb-pair-ic');
        icon.append(layerPairIcon(color(p.top), color(p.bottom), 22));
        const lbl = h('input', 'pcb-pair-label');
        lbl.type = 'text';
        lbl.value = p.label;
        lbl.addEventListener('input', () => (p.label = lbl.value));
        row.append(enCell, icon, h('span', 'pcb-pair-names', `${name(p.top)} / ${name(p.bottom)}`), lbl);
        row.addEventListener('pointerdown', () => {
          sel = i;
          for (const [k, c] of [...gbody.children].entries()) c.classList.toggle('selected', k === i);
        });
        return row;
      }),
    );
  };
  render();
  const add = h('button', 'kd-ibtn pcb-pair-add');
  add.type = 'button';
  add.title = 'Add';
  add.append(svgPath('M4 12h14M13 6l6 6-6 6', 20));
  add.addEventListener('click', () => {
    list.push({ top, bottom, enabled: true, label: '' });
    render();
  });
  const del = h('button', 'kd-ibtn pcb-pair-del');
  del.type = 'button';
  del.title = 'Delete';
  del.append(svgPath('M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10v6M14 10v6'));
  del.addEventListener('click', () => {
    if (sel < 0 || sel >= list.length) return;
    list.splice(sel, 1);
    sel = Math.min(sel, list.length - 1);
    render();
  });
  const box = staticBox('Copper Layer Pair Presets', grid);
  grid.append(head, gbody);
  const delBar = h('div', 'pcb-pair-delbar');
  delBar.append(del);
  box.append(delBar);
  const main = h('div', 'pcb-pair-main');
  main.append(
    column('Top/Front layer:', () => top, (id) => (top = id)),
    column('Bottom/Back layer:', () => bottom, (id) => (bottom = id)),
    add,
    box,
  );
  d.body.append(main);
  d.initialFocus = main.querySelector('input');
  return (await d.show()) ? { pair: [top, bottom], presets: list } : null;
}
