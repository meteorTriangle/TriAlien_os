// Preferences › Footprint Editor › User Layer Names（KiCad 10.0.8：kicad10/dialogs/preferences/fp-layernames.txt、rec-pcb51 row9）。
// 上面「User layers:」下拉 0–9（預設 4）決定封裝編輯器有幾個 User.N 層（圖層清單、作用層下拉）；下面的表格（Layer／Name）給
// 這些層取名，封裝編輯器的圖層清單顯示名稱。表格預設是空的，按鈕只有 ＋ 與刪除。
import type { Settings } from '@webos/settings';
import { el } from './popup';
import type { PrefsPageSpec } from './preferences';

export interface UserLayerName {
  /** `User.1`…`User.9`。 */
  layer: string;
  name: string;
}

export interface UserLayersPrefs {
  /** 0–9。 */
  count: number;
  names: UserLayerName[];
}

export const DEFAULT_USER_LAYERS: UserLayersPrefs = { count: 4, names: [] };
export const MAX_USER_LAYERS = 9;

const isUserLayer = (s: unknown): s is string => typeof s === 'string' && /^User\.[1-9]$/.test(s);

export function normalizeUserLayers(raw: unknown): UserLayersPrefs {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const n = Number(o.count);
  const count = Number.isInteger(n) && n >= 0 && n <= MAX_USER_LAYERS ? n : DEFAULT_USER_LAYERS.count;
  const names: UserLayerName[] = [];
  if (Array.isArray(o.names)) {
    for (const r of o.names as unknown[]) {
      const x = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      if (isUserLayer(x.layer)) names.push({ layer: x.layer, name: typeof x.name === 'string' ? x.name : '' });
    }
  }
  return { count, names };
}

/** 封裝編輯器可用的使用者層（User.1…User.count）。 */
export const userLayerIds = (p: UserLayersPrefs): string[] => Array.from({ length: p.count }, (_, i) => `User.${i + 1}`);

/** 層的顯示名稱：表格裡有非空的名字時用它，否則 undefined（用預設名稱）。最後一列優先（推定：重複時後面的蓋前面的）。 */
export function userLayerName(p: UserLayersPrefs, layer: string): string | undefined {
  let out: string | undefined;
  for (const r of p.names) if (r.layer === layer && r.name.trim() !== '') out = r.name.trim();
  return out;
}

export interface UserLayersStore {
  get(): UserLayersPrefs;
  set(v: UserLayersPrefs): void;
}

const stores = new WeakMap<Settings, UserLayersStore>();

/** 設定 key `kicad.fp.userLayers`（每個 Settings 只定義一次：編輯器自己的頁面與共用頁面都會要）。 */
export function userLayersStore(settings: Settings): UserLayersStore {
  let s = stores.get(settings);
  if (!s) {
    const key = settings.define('kicad.fp.userLayers', { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = {
      get: () => normalizeUserLayers(settings.get(key)),
      set: (v) => settings.set(key, JSON.parse(JSON.stringify(normalizeUserLayers(v))) as Record<string, unknown>),
    };
    stores.set(settings, s);
  }
  return s;
}

export function userLayersPage(initial: UserLayersPrefs): { el: HTMLElement; value(): UserLayersPrefs; reset(): void } {
  let st = normalizeUserLayers(initial);
  let sel = -1;
  const root = el('div', 'kui-ulayers');
  const countSel = el('select', 'kd-choice kui-ulayers-count') as HTMLSelectElement;
  countSel.name = 'count';
  countSel.setAttribute('aria-label', 'User layers');
  for (let i = 0; i <= MAX_USER_LAYERS; i++) countSel.append(Object.assign(el('option', '', String(i)), { value: String(i) }));
  countSel.addEventListener('change', () => {
    st.count = Number(countSel.value);
    render();
  });
  const top = el('label', 'kui-ulayers-top');
  top.append(el('span', '', 'User layers:'), countSel);
  const table = el('div', 'kui-ulayers-table');
  table.setAttribute('role', 'grid');
  const head = el('div', 'kui-ulayers-head');
  head.append(el('span', '', 'Layer'), el('span', '', 'Name'));
  const body = el('div', 'kui-ulayers-body');
  table.append(head, body);
  const btn = (title: string, glyph: string, fn: () => void): HTMLButtonElement => {
    const b = el('button', 'kui-btn kui-grids-btn', glyph) as HTMLButtonElement;
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    return b;
  };
  const bar = el('div', 'kui-ulayers-bar');
  bar.append(
    // 新的一列用還沒取名的第一個 User 層（KiCad 加列時的預設沒有錄，推定）
    btn('Add layer name', '+', () => {
      const used = new Set(st.names.map((r) => r.layer));
      const layer = Array.from({ length: MAX_USER_LAYERS }, (_, i) => `User.${i + 1}`).find((l) => !used.has(l)) ?? 'User.1';
      st.names.push({ layer, name: '' });
      sel = st.names.length - 1;
      render();
      (body.querySelector(`.kui-ulayers-row:nth-child(${sel + 1}) input`) as HTMLInputElement | null)?.focus();
    }),
    btn('Delete layer name', '✕', () => {
      if (sel < 0 || sel >= st.names.length) return;
      st.names.splice(sel, 1);
      sel = Math.min(sel, st.names.length - 1);
      render();
    }),
  );
  root.append(top, el('div', 'kui-prefs-section', 'User Layer Names'), table, bar);

  const render = (): void => {
    countSel.value = String(st.count);
    body.replaceChildren(
      ...st.names.map((r, i) => {
        const row = el('div', `kui-ulayers-row${i === sel ? ' selected' : ''}`);
        const ls = el('select', '') as HTMLSelectElement;
        ls.name = `names.${i}.layer`;
        for (let k = 1; k <= MAX_USER_LAYERS; k++) ls.append(Object.assign(el('option', '', `User.${k}`), { value: `User.${k}` }));
        ls.value = r.layer;
        ls.addEventListener('change', () => (r.layer = ls.value));
        const name = el('input', '') as HTMLInputElement;
        name.type = 'text';
        name.name = `names.${i}.name`;
        name.value = r.name;
        name.addEventListener('input', () => (r.name = name.value));
        row.addEventListener('pointerdown', () => {
          if (sel === i) return;
          sel = i;
          for (const x of body.children) x.classList.toggle('selected', x === row);
        });
        row.append(ls, name);
        return row;
      }),
    );
  };
  render();
  return {
    el: root,
    value: () => normalizeUserLayers(st),
    reset: () => {
      st = normalizeUserLayers(DEFAULT_USER_LAYERS);
      sel = -1;
      render();
    },
  };
}

export function userLayersPageSpec(store: UserLayersStore): PrefsPageSpec {
  return {
    create() {
      const p = userLayersPage(store.get());
      return { el: p.el, reset: p.reset, commit: () => store.set(p.value()) };
    },
  };
}
