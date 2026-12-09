// Preferences › Toolbars 頁（【v10】可自訂工具列）。版面照 KiCad 10.0.8 的錄製（kicad10/dialogs/preferences/sch-toolbars*.txt）：
// 「Customize toolbars」勾選後才能編輯；Toolbar 下拉（Left／Right／Top main）、目前的工具列內容（圖示＋名稱，群組可展開，
// 分隔線與間隔以文字列顯示）、Insert Separator、上移／下移／刪除；右邊是動作清單（Filter actions）與中間的 ← 按鈕（把動作加到工具列）。
import type { Settings } from '@webos/settings';
import { KICAD10_ACTIONS } from './hotkeys';
import { iconElement } from './icons';
import { actionLabel } from './labels';
import { el } from './popup';
import type { ToolbarItem } from './toolbar-data';

/** 'Top auxiliary' 只有 PCB 編輯器有（rec-pcb2 pcbprefs-toolbars-on：Left／Right／Top main／Top auxiliary）。 */
export type ToolbarName = 'Left' | 'Right' | 'Top main' | 'Top auxiliary';
export const TOOLBAR_NAMES: readonly ToolbarName[] = ['Left', 'Right', 'Top main', 'Top auxiliary'];

export interface ToolbarDefaults {
  Left: readonly ToolbarItem[];
  Right: readonly ToolbarItem[];
  'Top main': readonly ToolbarItem[];
  'Top auxiliary'?: readonly ToolbarItem[];
}

export interface ToolbarPrefs {
  custom: boolean;
  Left: ToolbarItem[];
  Right: ToolbarItem[];
  'Top main': ToolbarItem[];
  'Top auxiliary'?: ToolbarItem[];
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 這個編輯器有的工具列（Toolbar 下拉選單的項目）。 */
export const toolbarNames = (d: ToolbarDefaults): ToolbarName[] => TOOLBAR_NAMES.filter((n) => d[n] !== undefined);

export function defaultToolbarPrefs(d: ToolbarDefaults): ToolbarPrefs {
  const out: ToolbarPrefs = { custom: false, Left: clone([...d.Left]), Right: clone([...d.Right]), 'Top main': clone([...d['Top main']]) };
  if (d['Top auxiliary']) out['Top auxiliary'] = clone([...d['Top auxiliary']]);
  return out;
}

const isTool = (v: unknown): v is { type: 'TOOL'; name: string } => typeof v === 'object' && v !== null && (v as { type?: unknown }).type === 'TOOL' && typeof (v as { name?: unknown }).name === 'string';

function validItem(v: unknown): ToolbarItem | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  switch (o.type) {
    case 'SEPARATOR':
      return { type: 'SEPARATOR' };
    case 'SPACER':
      return typeof o.size === 'number' ? { type: 'SPACER', size: o.size } : { type: 'SPACER' };
    case 'TOOL':
      return isTool(o) ? { type: 'TOOL', name: o.name } : null;
    case 'CONTROL':
      return typeof o.name === 'string' ? { type: 'CONTROL', name: o.name } : null;
    case 'TB_GROUP': {
      if (typeof o.group_name !== 'string' || !Array.isArray(o.group_items)) return null;
      const items = o.group_items.filter(isTool).map((g) => ({ type: 'TOOL' as const, name: g.name }));
      return items.length ? { type: 'TB_GROUP', group_name: o.group_name, group_items: items } : null;
    }
    default:
      return null;
  }
}

/** 壞資料回到預設；只保留格式正確的項目。 */
export function normalizeToolbarPrefs(raw: unknown, d: ToolbarDefaults): ToolbarPrefs {
  const base = defaultToolbarPrefs(d);
  if (typeof raw !== 'object' || raw === null) return base;
  const o = raw as Record<string, unknown>;
  const out = { ...base, custom: o.custom === true };
  for (const n of toolbarNames(d)) {
    const list = o[n];
    if (Array.isArray(list)) {
      const items = list.map(validItem).filter((x): x is ToolbarItem => x !== null);
      if (items.length === list.length) out[n] = items;
    }
  }
  return out;
}

/** 實際使用的工具列內容：沒有勾選自訂時是預設。 */
export function effectiveToolbar(p: ToolbarPrefs, name: ToolbarName, d: ToolbarDefaults): ToolbarItem[] {
  return clone([...((p.custom ? p[name] : undefined) ?? d[name] ?? [])]);
}

export interface ToolbarPrefsStore {
  get(): ToolbarPrefs;
  set(v: ToolbarPrefs): void;
}

const stores = new WeakMap<Settings, Map<string, ToolbarPrefsStore>>();

/** `key` 例如 `kicad.sch.toolbars`；同一個設定物件、同一個 key 只定義一次。 */
export function toolbarPrefsStore(settings: Settings, key: string, d: ToolbarDefaults): ToolbarPrefsStore {
  let m = stores.get(settings);
  if (!m) stores.set(settings, (m = new Map()));
  let s = m.get(key);
  if (!s) {
    const k = settings.define(key, { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = { get: () => normalizeToolbarPrefs(settings.get(k), d), set: (v) => settings.set(k, clone(v) as unknown as Record<string, unknown>) };
    m.set(key, s);
  }
  return s;
}

// ───────────── 編輯操作（純函式，供頁面與測試使用） ─────────────

/** 選取位置：`[i]`＝第 i 個項目、`[i, j]`＝第 i 個群組中的第 j 個。 */
export type Sel = readonly [number] | readonly [number, number];

export const sepItem = (): ToolbarItem => ({ type: 'SEPARATOR' });
export const toolItem = (name: string): { type: 'TOOL'; name: string } => ({ type: 'TOOL', name });

/** 在選取項目之後插入（沒有選取時加在最後）。工具插到群組成員之後會進入該群組。回傳新清單與新項目的位置。 */
export function insertAfter(items: readonly ToolbarItem[], sel: Sel | null, item: ToolbarItem): { items: ToolbarItem[]; sel: Sel } {
  const out = clone([...items]);
  if (sel && sel.length === 2 && item.type === 'TOOL') {
    const g = out[sel[0]];
    if (g?.type === 'TB_GROUP') {
      g.group_items.splice(sel[1] + 1, 0, { type: 'TOOL', name: item.name });
      return { items: out, sel: [sel[0], sel[1] + 1] };
    }
  }
  const at = sel ? sel[0] + 1 : out.length;
  out.splice(at, 0, item);
  return { items: out, sel: [at] };
}

export function moveSel(items: readonly ToolbarItem[], sel: Sel, dir: -1 | 1): { items: ToolbarItem[]; sel: Sel } {
  const out = clone([...items]);
  if (sel.length === 2) {
    const g = out[sel[0]];
    if (g?.type !== 'TB_GROUP') return { items: out, sel };
    const to = sel[1] + dir;
    if (to < 0 || to >= g.group_items.length) return { items: out, sel };
    [g.group_items[sel[1]], g.group_items[to]] = [g.group_items[to]!, g.group_items[sel[1]]!];
    return { items: out, sel: [sel[0], to] };
  }
  const to = sel[0] + dir;
  if (to < 0 || to >= out.length) return { items: out, sel };
  [out[sel[0]], out[to]] = [out[to]!, out[sel[0]]!];
  return { items: out, sel: [to] };
}

/** 刪除選取項目；群組變空時一併刪除。回傳新清單與刪除後應選取的位置（沒有項目時 null）。 */
export function deleteSel(items: readonly ToolbarItem[], sel: Sel): { items: ToolbarItem[]; sel: Sel | null } {
  const out = clone([...items]);
  if (sel.length === 2) {
    const g = out[sel[0]];
    if (g?.type === 'TB_GROUP') {
      g.group_items.splice(sel[1], 1);
      if (g.group_items.length) return { items: out, sel: [sel[0], Math.min(sel[1], g.group_items.length - 1)] };
    }
  }
  out.splice(sel[0], 1);
  return { items: out, sel: out.length ? [Math.min(sel[0], out.length - 1)] : null };
}

/** 動作清單（右邊）：KiCad 快捷鍵清單中有名稱的動作，依名稱排序、同名的只留第一個。 */
export function toolbarActionChoices(): { id: string; label: string }[] {
  const seen = new Set<string>();
  const out: { id: string; label: string }[] = [];
  for (const a of KICAD10_ACTIONS) {
    if (!a.label || seen.has(a.label)) continue;
    seen.add(a.label);
    out.push({ id: a.id, label: a.label });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}

export interface ToolbarsPageOptions {
  defaults: ToolbarDefaults;
  initial: ToolbarPrefs;
  /** 可以加到工具列的動作（預設是全部有名稱的 KiCad 動作）。 */
  choices?: readonly { id: string; label: string }[];
}

const sameSel = (a: Sel | null, b: Sel): boolean => !!a && a.length === b.length && a[0] === b[0] && (a.length === 1 || a[1] === (b as readonly [number, number])[1]);

export function toolbarsPage(o: ToolbarsPageOptions): { el: HTMLElement; value(): ToolbarPrefs; reset(): void } {
  let st = clone(o.initial);
  let which: ToolbarName = 'Left';
  let sel: Sel | null = null;
  let chosen = '';
  const choices = o.choices ?? toolbarActionChoices();
  const root = el('div', 'kui-tbp');

  const custom = el('input', '') as HTMLInputElement;
  custom.type = 'checkbox';
  custom.name = 'customize';
  const customRow = el('label', 'kui-tbp-custom');
  customRow.append(custom, el('span', '', 'Customize toolbars'));
  const combo = el('select', 'kd-choice') as HTMLSelectElement;
  combo.setAttribute('aria-label', 'Toolbar');
  for (const n of toolbarNames(o.defaults)) combo.append(Object.assign(el('option', '', n), { value: n }));
  const barRow = el('div', 'kui-tbp-bar');
  barRow.append(el('span', '', 'Toolbar:'), combo);
  const list = el('div', 'kui-tbp-list');
  list.setAttribute('role', 'tree');
  const filter = el('input', 'kd-text') as HTMLInputElement;
  filter.placeholder = 'Filter actions';
  const alist = el('div', 'kui-tbp-actions');
  alist.setAttribute('role', 'listbox');

  const btn = (title: string, glyph: string, fn: () => void): HTMLButtonElement => {
    const b = el('button', 'kui-btn kui-tbp-btn', glyph);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    return b;
  };
  const items = (): ToolbarItem[] => st[which] ?? [];
  const set = (r: { items: ToolbarItem[]; sel: Sel | null }): void => {
    st[which] = r.items;
    sel = r.sel;
    render();
  };
  const insert = (item: ToolbarItem): void => set(insertAfter(items(), sel, item));
  const add = btn('Add selected action to toolbar', '←', () => chosen && insert(toolItem(chosen)));
  add.classList.add('kui-tbp-add');
  const sepBtn = btn('Insert Separator', 'Insert Separator', () => insert(sepItem()));
  const up = btn('Move up', '↑', () => sel && set(moveSel(items(), sel, -1)));
  const down = btn('Move down', '↓', () => sel && set(moveSel(items(), sel, 1)));
  const del = btn('Delete', '✕', () => sel && set(deleteSel(items(), sel)));
  const tools = el('div', 'kui-tbp-tools');
  tools.append(sepBtn, up, down, del);

  const row = (cls: string, s: Sel, ...kids: (Node | string)[]): HTMLElement => {
    const r = el('div', `kui-tbp-item ${cls}${sameSel(sel, s) ? ' selected' : ''}`);
    r.setAttribute('role', 'treeitem');
    r.append(...kids);
    r.addEventListener('click', () => {
      sel = s;
      render();
    });
    return r;
  };
  const toolRow = (name: string, s: Sel, cls: string): HTMLElement => row(cls, s, iconElement(name, actionLabel(name)), el('span', 'kui-tbp-label', actionLabel(name)));

  const render = (): void => {
    custom.checked = st.custom;
    for (const c of [combo, filter, add, sepBtn, up, down, del]) c.disabled = !st.custom;
    root.classList.toggle('disabled', !st.custom);
    list.replaceChildren();
    items().forEach((it, i) => {
      if (it.type === 'SEPARATOR') list.append(row('plain', [i], 'Separator'));
      else if (it.type === 'SPACER') list.append(row('plain', [i], 'Spacer'));
      else if (it.type === 'CONTROL') list.append(row('plain', [i], it.name));
      else if (it.type === 'TOOL') list.append(toolRow(it.name, [i], ''));
      else {
        list.append(row('group', [i], el('span', 'kui-tbp-twisty', '▾'), el('span', 'kui-tbp-label', it.group_name)));
        it.group_items.forEach((g, j) => list.append(toolRow(g.name, [i, j], 'child')));
      }
    });
    const q = filter.value.trim().toLowerCase();
    alist.replaceChildren(
      ...choices
        .filter((c) => !q || c.label.toLowerCase().includes(q))
        .map((c) => {
          const r = el('div', `kui-tbp-choice${c.id === chosen ? ' selected' : ''}`);
          r.setAttribute('role', 'option');
          r.dataset.action = c.id;
          r.append(iconElement(c.id, c.label), el('span', 'kui-tbp-label', c.label));
          r.addEventListener('click', () => {
            chosen = c.id;
            render();
          });
          r.addEventListener('dblclick', () => st.custom && insert(toolItem(c.id)));
          return r;
        }),
    );
  };

  custom.addEventListener('change', () => {
    st.custom = custom.checked;
    render();
  });
  combo.addEventListener('change', () => {
    which = combo.value as ToolbarName;
    sel = null;
    render();
  });
  filter.addEventListener('input', render);
  const left = el('div', 'kui-tbp-left');
  left.append(barRow, list, tools);
  const mid = el('div', 'kui-tbp-mid');
  mid.append(add);
  const right = el('div', 'kui-tbp-right');
  right.append(filter, alist);
  const body = el('div', 'kui-tbp-body');
  body.append(left, mid, right);
  root.append(customRow, body);
  render();
  return {
    el: root,
    value: () => clone(st),
    reset: () => {
      st = defaultToolbarPrefs(o.defaults);
      sel = null;
      render();
    },
  };
}
