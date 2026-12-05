// Choose Symbol（A）／Choose Power Symbol（P）對話框（KiCad 的 DIALOG_SYMBOL_CHOOSER，D12A-46）。版面照 KiCad 10.0.8 的錄製
// （kicad10/dialogs/chooser/：882×705；左欄 440：搜尋列＋齒輪、Item／Description 樹、詳細資訊；右欄：符號預覽 300 高、
// 封裝下拉、封裝預覽；下方 Place repeated copies、Place all units）。電源符號版沒有封裝區，詳細資訊橫跨整個寬度。
import { SchematicDoc, type SList } from '@webos/eda-core';
import { SchEditor, buildScene, sceneToSvg } from '@webos/sch-tools';
import { CheckCtrl, KiDialog } from '@webos/kicad-ui';
import { h } from '../../src/dom';
import { bestMatch, buildTree, detailFields, flatten, libIdOf, type ChooserLib, type ChooserSymbol, type FlatRow, type SortMode, type TreeNode } from './chooser-model';

export interface ChooserSource {
  libs: ChooserLib[];
  recent: ChooserSymbol[];
  /** 最近使用的單元（libId → 單元）。 */
  recentUnits?: ReadonlyMap<string, number>;
  placed: ChooserSymbol[];
  /** 載入（必要時下載整個庫）並展開衍生的庫符號；找不到時 undefined。 */
  load(s: ChooserSymbol): Promise<SList | undefined>;
}

export interface ChooserOptions {
  power: boolean;
  source: ChooserSource;
  repeat: boolean;
  allUnits: boolean;
}

export interface ChooserResult {
  sym: ChooserSymbol;
  /** 選了單元列時的單元；選符號列時 undefined。 */
  unit?: number;
  libSymbol?: SList;
  repeat: boolean;
  allUnits: boolean;
}

const ROW_H = 25;

/** GTK 的 edit-find-symbolic（搜尋欄左側的放大鏡）。 */
function magnifier(): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'sch-ch-mag');
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', '6.5');
  c.setAttribute('cy', '6.5');
  c.setAttribute('r', '4.5');
  const l = document.createElementNS(NS, 'line');
  l.setAttribute('x1', '10');
  l.setAttribute('y1', '10');
  l.setAttribute('x2', '14.5');
  l.setAttribute('y2', '14.5');
  for (const e of [c, l]) {
    e.setAttribute('fill', 'none');
    e.setAttribute('stroke', 'currentColor');
    e.setAttribute('stroke-width', '2');
    svg.append(e);
  }
  return svg;
}

/** 符號預覽：只有這個符號的暫時原理圖（Reference 只顯示前綴，與 KiCad 的預覽相同）。 */
export function symbolPreviewSvg(libId: string, libSymbol: SList, unit = 1): string {
  const doc = SchematicDoc.create();
  const ed = new SchEditor(doc, { projectName: 'preview', instancePath: '/' });
  const prefix = libSymbol.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1) ?? 'U';
  ed.placeSymbol({ libId, libSymbol, at: { x: 0, y: 0 }, unit, reference: prefix });
  const scene = buildScene(doc, { frame: false });
  const b = scene.bounds;
  if (!b) return '';
  const m = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.1 + 0.5;
  const vb = `${b.minX - m} ${b.minY - m} ${b.maxX - b.minX + 2 * m} ${b.maxY - b.minY + 2 * m}`;
  return sceneToSvg(scene, { background: 'none' })
    .replace(/^<\?xml[^>]*>\n/, '')
    .replace(/width="[^"]*" height="[^"]*" viewBox="[^"]*"/, `width="100%" height="100%" viewBox="${vb}"`)
    .replace(/<rect x="0" y="0"[^>]*fill="none"\/>\n/, '');
}

export async function chooseSymbol(o: ChooserOptions): Promise<ChooserResult | null> {
  const src = o.source;
  const total = src.libs.reduce((n, l) => n + l.symbols.length, 0);
  let result: ChooserResult | null = null;
  let selected: TreeNode | undefined;
  let sort: SortMode = 'best';
  let roots: TreeNode[] = [];
  let rows: FlatRow[] = [];
  let expanded = new Set<string>();
  let loadToken = 0;
  let loadedSymbol: SList | undefined;

  const d = new KiDialog({
    title: `${o.power ? 'Choose Power Symbol' : 'Choose Symbol'} (${total} items loaded)`,
    className: `sch-chooser${o.power ? ' sch-chooser-power' : ''}`,
    onOk: () => {
      if (!selected?.sym) {
        if (selected && selected.children.length > 0) toggle(selected);
        return false;
      }
      result = { sym: selected.sym, unit: selected.unit, libSymbol: loadedSymbol, repeat: repeat.input.checked, allUnits: allUnits.input.checked };
      return true;
    },
  });
  const repeat = new CheckCtrl(d, 'Place repeated copies', o.repeat);
  const allUnits = new CheckCtrl(d, 'Place all units', o.allUnits);
  d.el.querySelector('.kd-footer')!.append(repeat.el, allUnits.el);

  // ── 搜尋列 ──
  const search = h('input', { type: 'text', class: 'sch-ch-search', 'aria-label': 'Search', spellcheck: false }) as HTMLInputElement;
  const clearBtn = h('button', { type: 'button', class: 'sch-ch-clear', title: 'Clear', tabindex: -1 }, '⌫');
  const gear = h('button', { type: 'button', class: 'sch-ch-gear', title: 'Settings', tabindex: -1 }, '⚙');
  const searchRow = h('div', { class: 'sch-ch-searchrow' }, h('div', { class: 'sch-ch-searchbox' }, magnifier(), search, clearBtn), gear);

  // ── 樹（虛擬捲動） ──
  const spacer = h('div', { class: 'sch-ch-spacer' });
  const viewport = h('div', { class: 'sch-ch-viewport', tabindex: 0 }, spacer);
  const tree = h('div', { class: 'sch-ch-tree' }, h('div', { class: 'sch-ch-head' }, h('span', {}, 'Item'), h('span', {}, 'Description')), viewport);
  const details = h('div', { class: 'sch-ch-details' });

  // ── 預覽 ──
  const preview = h('div', { class: 'sch-ch-preview' });
  const fpSelect = h('select', { class: 'sch-ch-fp', disabled: true }) as HTMLSelectElement;
  const fpPreview = h('div', { class: 'sch-ch-fppreview' });

  const left = h('div', { class: 'sch-ch-left' }, searchRow, tree);
  if (o.power) d.body.append(h('div', { class: 'sch-ch-main' }, h('div', { class: 'sch-ch-top' }, left, h('div', { class: 'sch-ch-right' }, preview)), details));
  else {
    left.append(details);
    d.body.append(h('div', { class: 'sch-ch-main' }, h('div', { class: 'sch-ch-top' }, left, h('div', { class: 'sch-ch-right' }, preview, fpSelect, fpPreview))));
  }
  d.initialFocus = search;

  // ── 繪製 ──
  const paintRows = (): void => {
    const top = viewport.scrollTop;
    const first = Math.max(0, Math.floor(top / ROW_H) - 2);
    const last = Math.min(rows.length, Math.ceil((top + viewport.clientHeight) / ROW_H) + 2);
    spacer.style.height = `${rows.length * ROW_H}px`;
    for (const r of [...spacer.children]) r.remove();
    for (let i = first; i < last; i++) {
      const { node, depth } = rows[i]!;
      const exp = node.children.length > 0 ? h('span', { class: 'sch-ch-exp' }, expanded.has(node.key) ? '⌄' : '›') : h('span', { class: 'sch-ch-exp' });
      exp.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (node.children.length > 0) toggle(node);
      });
      const item = h('span', { class: 'sch-ch-item' }, exp, h('span', { class: node.italic ? 'sch-ch-label italic' : 'sch-ch-label' }, node.label));
      item.style.paddingLeft = `${depth * 38}px`;
      const row = h('div', { class: `sch-ch-row${node === selected ? ' selected' : ''}` }, item, h('span', { class: 'sch-ch-desc' }, node.desc));
      row.style.top = `${i * ROW_H}px`;
      row.addEventListener('click', () => select(node));
      row.addEventListener('dblclick', () => (node.sym ? d.ok() : toggle(node)));
      spacer.append(row);
    }
  };
  viewport.addEventListener('scroll', paintRows);

  const reflow = (): void => {
    rows = flatten(roots, expanded);
    paintRows();
  };

  const scrollTo = (n: TreeNode): void => {
    const i = rows.findIndex((r) => r.node === n);
    if (i < 0) return;
    const y = i * ROW_H;
    if (y < viewport.scrollTop) viewport.scrollTop = y;
    else if (y + ROW_H > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = y + ROW_H - viewport.clientHeight;
  };

  function toggle(n: TreeNode): void {
    if (expanded.has(n.key)) expanded.delete(n.key);
    else expanded.add(n.key);
    reflow();
  }

  const noSymbol = (): void => {
    preview.replaceChildren(h('div', { class: 'sch-ch-none' }, 'No symbol selected'));
    details.replaceChildren();
    fpSelect.replaceChildren(h('option', {}, 'No default footprint'));
    fpPreview.replaceChildren();
  };

  const showDetails = (s: ChooserSymbol, lib: SList | undefined, unit: number): void => {
    const parent = s.extends ? src.libs.find((l) => l.name === s.lib)?.symbols.find((x) => x.name === s.extends) : undefined;
    const parts: (HTMLElement | string)[] = [h('div', { class: 'sch-ch-dname' }, s.name)];
    if (s.extends) parts.push(h('div', { class: 'sch-ch-dfrom' }, `Derived from ${s.extends}${parent?.desc ? ` (${parent.desc})` : ''}`));
    if (s.desc) parts.push(h('div', {}, s.desc));
    if (s.keywords) parts.push(h('div', {}, `Keywords: ${s.keywords}`));
    if (lib) {
      parts.push(h('hr', {}));
      const tbl = h('table', { class: 'sch-ch-fields' });
      for (const f of detailFields(lib, unit)) {
        const v = f.link ? h('a', { href: /^https?:/i.test(f.value) ? f.value : `https://${f.value}`, target: '_blank', rel: 'noopener noreferrer' }, f.value) : f.value;
        tbl.append(h('tr', {}, h('th', {}, f.name), h('td', {}, v)));
      }
      parts.push(tbl);
    }
    details.replaceChildren(...parts);
  };

  const showFootprint = (lib: SList | undefined): void => {
    const fp = lib?.children('property').find((p) => p.argText(0) === 'Footprint')?.argText(1) ?? '';
    fpSelect.replaceChildren(h('option', {}, fp ? `[Default] ${fp}` : 'No default footprint'));
    fpSelect.disabled = !fp;
    fpSelect.title = fp ? '其他符合 Footprint Filters 的封裝尚未支援' : '';
    fpPreview.replaceChildren(h('div', { class: 'sch-ch-fpnote' }, fp ? `${fp}\n（封裝預覽尚未支援）` : 'No footprint specified'));
  };

  function select(n: TreeNode | undefined, scroll = false): void {
    selected = n;
    loadedSymbol = undefined;
    paintRows();
    if (n && scroll) scrollTo(n);
    const s = n?.sym;
    if (!s) return noSymbol();
    const unit = n.unit ?? 1;
    showDetails(s, undefined, unit);
    const token = ++loadToken;
    preview.replaceChildren(h('div', { class: 'sch-ch-none' }, '…'));
    void src
      .load(s)
      .then((lib) => {
        if (token !== loadToken) return;
        loadedSymbol = lib;
        if (!lib) return void preview.replaceChildren(h('div', { class: 'sch-ch-none' }, '找不到符號'));
        const svg = new DOMParser().parseFromString(symbolPreviewSvg(libIdOf(s), lib, unit), 'image/svg+xml').documentElement;
        preview.replaceChildren(document.importNode(svg, true));
        showDetails(s, lib, unit);
        showFootprint(lib);
      })
      .catch((e: unknown) => {
        if (token === loadToken) preview.replaceChildren(h('div', { class: 'sch-ch-none' }, `無法載入：${e instanceof Error ? e.message : String(e)}`));
      });
  }

  const rebuild = (keepSelection = false): void => {
    const q = search.value;
    const prevKey = selected?.key;
    roots = buildTree(src.libs, src.recent, src.placed, q, sort);
    clearBtn.hidden = q === '';
    if (q.trim()) {
      // 搜尋：展開有符合項目的庫，選最符合的符號
      expanded = new Set(roots.map((r) => r.key));
      reflow();
      const keep = keepSelection && prevKey ? rows.find((r) => r.node.key === prevKey)?.node : undefined;
      select(keep ?? bestMatch(roots), true);
    } else {
      if (!keepSelection) expanded = new Set();
      reflow();
      const keep = keepSelection && prevKey ? rows.find((r) => r.node.key === prevKey)?.node : undefined;
      select(keep, true);
    }
  };

  // ── 鍵盤 ──
  const move = (delta: number): void => {
    if (rows.length === 0) return;
    const i = selected ? rows.findIndex((r) => r.node === selected) : -1;
    const j = Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + delta));
    select(rows[j]!.node, true);
  };
  const treeKeys = (ev: KeyboardEvent): boolean => {
    const page = Math.max(1, Math.floor(viewport.clientHeight / ROW_H) - 1);
    if (ev.key === 'ArrowDown') move(1);
    else if (ev.key === 'ArrowUp') move(-1);
    else if (ev.key === 'PageDown') move(page);
    else if (ev.key === 'PageUp') move(-page);
    else return false;
    ev.preventDefault();
    return true;
  };
  search.addEventListener('input', () => rebuild());
  search.addEventListener('keydown', (ev) => void treeKeys(ev));
  viewport.addEventListener('keydown', (ev) => {
    if (treeKeys(ev)) return;
    const n = selected;
    if (!n) return;
    if (ev.key === 'ArrowRight' && n.children.length > 0 && !expanded.has(n.key)) toggle(n);
    else if (ev.key === 'ArrowLeft') {
      if (expanded.has(n.key)) toggle(n);
      else {
        const i = rows.findIndex((r) => r.node === n);
        for (let k = i - 1; k >= 0; k--) if (rows[k]!.depth < rows[i]!.depth) return select(rows[k]!.node, true);
      }
    } else return;
    ev.preventDefault();
  });
  clearBtn.addEventListener('click', () => {
    search.value = '';
    rebuild();
    search.focus();
  });

  // ── 齒輪選單（錄製 gear.md） ──
  let menu: HTMLElement | null = null;
  const closeMenu = (): boolean => {
    if (!menu) return false;
    menu.remove();
    menu = null;
    return true;
  };
  d.addPopup(closeMenu);
  gear.addEventListener('click', () => {
    if (closeMenu()) return;
    const item = (label: string, run: () => void, check?: boolean): HTMLElement => {
      const b = h('button', { type: 'button', class: 'sch-ch-menuitem' }, h('span', { class: 'sch-ch-check' }, check === undefined ? '' : check ? '☑' : '☐'), label);
      b.addEventListener('click', () => {
        closeMenu();
        run();
      });
      return b;
    };
    menu = h(
      'div',
      { class: 'sch-ch-menu' },
      item('Sort by Best Match', () => ((sort = 'best'), rebuild(true)), sort === 'best'),
      item('Sort Alphabetically', () => ((sort = 'alpha'), rebuild(true)), sort === 'alpha'),
      h('hr', {}),
      item('Expand All', () => ((expanded = new Set(roots.map((r) => r.key))), reflow())),
      item('Collapse All', () => ((expanded = new Set()), reflow())),
    );
    searchRow.append(menu);
  });
  d.el.addEventListener('pointerdown', (ev) => {
    if (menu && !menu.contains(ev.target as Node) && ev.target !== gear) closeMenu();
  });

  // ── 開啟：有最近使用的符號時預先選取（KiCad 的 SetPreselectNode） ──
  const done = d.show();
  roots = buildTree(src.libs, src.recent, src.placed, '', sort);
  const pre = roots.find((r) => r.key === '@recent')?.children[0];
  if (pre) {
    expanded.add('@recent');
    const unit = src.recentUnits?.get(libIdOf(pre.sym!));
    if (unit && pre.children.length > 0) expanded.add(pre.key);
    reflow();
    select((unit && pre.children[unit - 1]) || pre, true);
  } else {
    reflow();
    noSymbol();
  }
  clearBtn.hidden = true;
  await done;
  return result;
}
