// Tools › Cleanup Tracks & Vias… 的對話框（16-G，rec-pcb65 cln：722×556）：左邊 Actions 七個勾選框（預設都不勾）、
// 右邊 Filter Items（net、net class、layer 三個篩選與 Selected items only）、下面「Changes to be applied:」清單；
// 按鈕 Cancel 與 Build Changes（預設按鈕，Enter），Build 之後換成 Update PCB（cl0-list）。勾選框的狀態 KiCad 會記住。
import { KiDialog, staticBox } from '@webos/kicad-ui';
import type { CleanupChange, CleanupOptions } from './track-cleanup';

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface CleanupDialogInput {
  options: CleanupOptions;
  /** 下拉的內容：網路、網路類別、銅層（id 與顯示名稱、層色）。 */
  nets: readonly string[];
  netclasses: readonly string[];
  layers: readonly { id: string; name: string; color: string }[];
  /** Build Changes：照目前的選項算出清單。 */
  build(o: CleanupOptions): CleanupChange[];
}

/** 開對話框；Update PCB 回傳選項（呼叫端照它清理），取消回傳 null。選項不論哪種結束都存回 input.options。 */
export async function cleanupTracksDialog(input: CleanupDialogInput): Promise<CleanupOptions | null> {
  const o: CleanupOptions = { ...input.options };
  let built = false;
  const d = new KiDialog({
    title: 'Cleanup Tracks and Vias',
    className: 'pcb-cleanup',
    ok: 'Build Changes',
    onOk: () => {
      if (built) return true;
      build();
      return false;
    },
  });
  const okBtn = (): HTMLButtonElement | null => d.el.querySelector<HTMLButtonElement>('.kd-default');
  const list = h('div', 'pcb-cleanup-list');
  list.setAttribute('role', 'tree');
  list.tabIndex = 0;
  // 選項改了之後清單作廢、按鈕回到 Build Changes（推定）
  const invalidate = (): void => {
    if (!built) return;
    built = false;
    list.replaceChildren();
    const b = okBtn();
    if (b) b.textContent = 'Build Changes';
  };
  const check = (text: string, get: () => boolean, set: (v: boolean) => void): HTMLLabelElement => {
    const l = h('label', 'pcb-cleanup-check');
    const cb = h('input');
    cb.type = 'checkbox';
    cb.checked = get();
    cb.addEventListener('change', () => {
      set(cb.checked);
      invalidate();
    });
    l.append(cb, h('span', '', text));
    return l;
  };
  const actions = staticBox(
    'Actions',
    check('Refill zones before and after cleanup', () => o.refillZones, (v) => (o.refillZones = v)),
    h('div', 'pcb-cleanup-gap'),
    check('Delete tracks connecting different nets', () => o.shorts, (v) => (o.shorts = v)),
    h('div', 'pcb-cleanup-gap'),
    check('Delete redundant vias', () => o.redundantVias, (v) => (o.redundantVias = v)),
    check('Delete vias connected on only one layer', () => o.oneLayerVias, (v) => (o.oneLayerVias = v)),
    h('div', 'pcb-cleanup-gap'),
    check('Merge co-linear tracks', () => o.merge, (v) => (o.merge = v)),
    check('Delete tracks unconnected at one end', () => o.dangling, (v) => (o.dangling = v)),
    check('Delete tracks fully inside pads', () => o.insidePads, (v) => (o.insidePads = v)),
  );
  // 篩選：勾選框＋下拉；勾著時才用下拉的值
  let netOn = o.net !== null;
  let classOn = o.netclass !== null;
  let layerOn = o.layer !== null;
  const select = (values: readonly { id: string; name: string; color?: string }[], cur: string | null): HTMLSelectElement => {
    const s = h('select', 'pcb-cleanup-combo');
    for (const v of values) {
      const opt = h('option', '', v.name);
      opt.value = v.id;
      s.append(opt);
    }
    if (cur !== null) s.value = cur;
    s.addEventListener('change', invalidate);
    return s;
  };
  const netSel = select([{ id: '', name: '' }, ...input.nets.map((n) => ({ id: n, name: n }))], o.net);
  // 網路類別的下拉一開始是空的（cln）
  const classSel = select([{ id: '', name: '' }, ...input.netclasses.map((n) => ({ id: n, name: n }))], o.netclass);
  const layerSel = select(input.layers, o.layer ?? input.layers[0]?.id ?? null);
  const swatch = h('span', 'pcb-layer-swatch');
  const syncSwatch = (): void => {
    swatch.style.background = input.layers.find((l) => l.id === layerSel.value)?.color ?? 'transparent';
  };
  layerSel.addEventListener('change', syncSwatch);
  syncSwatch();
  const layerWrap = h('span', 'pcb-cleanup-layer');
  layerWrap.append(swatch, layerSel);
  const filterRow = (c: HTMLElement, ctl: HTMLElement): HTMLElement => {
    const r = h('div', 'pcb-cleanup-frow');
    r.append(c, ctl);
    return r;
  };
  const filters = staticBox(
    'Filter Items',
    filterRow(check('Filter items by net:', () => netOn, (v) => (netOn = v)), netSel),
    filterRow(check('Filter items by net class:', () => classOn, (v) => (classOn = v)), classSel),
    filterRow(check('Filter items by layer:', () => layerOn, (v) => (layerOn = v)), layerWrap),
    h('div', 'pcb-cleanup-gap'),
    check('Selected items only', () => o.selectedOnly, (v) => (o.selectedOnly = v)),
  );
  const top = h('div', 'pcb-cleanup-top');
  top.append(actions, filters);
  const read = (): CleanupOptions => ({
    ...o,
    net: netOn ? netSel.value : null,
    netclass: classOn ? classSel.value || null : null,
    layer: layerOn ? layerSel.value : null,
  });

  /** 清單：每一組一個可收合的標題列、底下是物件；開啟時選第一列（cl0-list）。 */
  const build = (): void => {
    const changes = input.build(read());
    let selRow: HTMLElement | null = null;
    const pick = (r: HTMLElement): void => {
      selRow?.classList.remove('selected');
      selRow = r;
      r.classList.add('selected');
    };
    list.replaceChildren(
      ...changes.map((c) => {
        const g = h('div', 'pcb-cleanup-group');
        g.setAttribute('role', 'treeitem');
        g.setAttribute('aria-expanded', 'true');
        const head = h('div', 'pcb-cleanup-row pcb-cleanup-head');
        const tw = h('span', 'pcb-cleanup-twist', '⌄');
        head.append(tw, h('span', '', c.title));
        const kids = h('div', 'pcb-cleanup-kids');
        kids.setAttribute('role', 'group');
        for (const t of c.items) {
          const r = h('div', 'pcb-cleanup-row pcb-cleanup-item', t);
          r.setAttribute('role', 'treeitem');
          r.addEventListener('pointerdown', () => pick(r));
          kids.append(r);
        }
        tw.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          const open = kids.hidden;
          kids.hidden = !open;
          g.setAttribute('aria-expanded', String(open));
          tw.textContent = open ? '⌄' : '›';
        });
        head.addEventListener('pointerdown', () => pick(head));
        g.append(head, kids);
        return g;
      }),
    );
    const first = list.querySelector<HTMLElement>('.pcb-cleanup-head');
    if (first) pick(first);
    built = true;
    const b = okBtn();
    if (b) b.textContent = 'Update PCB';
  };

  d.body.append(top, h('div', 'pcb-cleanup-caption', 'Changes to be applied:'), list);
  d.initialFocus = okBtn();
  const ok = await d.show();
  Object.assign(input.options, read());
  return ok ? read() : null;
}
