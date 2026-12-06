// 偏好設定 › Schematic Editor › Field Name Templates：全域的欄位名稱範本（名稱、預設是否顯示、是否為 URL）。
// 版面與操作照 KiCad 10.0.8 的錄製（kicad10/dialogs/preferences/field-name-templates.md）。純邏輯在這裡，頁面是 DOM。
import type { Settings } from '@webos/settings';
import { svgPath } from './dialog';
import { el } from './popup';

export interface FieldTemplate {
  name: string;
  /** 加進符號時預設顯示（Symbol Properties 的 Show）。 */
  visible: boolean;
  /** KiCad 的「URL」欄；只存起來，WebOS 沒有因此改變欄位行為。 */
  url: boolean;
}

/** 新增一列時的預設名稱（KiCad 實測）。 */
export const NEW_TEMPLATE_NAME = 'Untitled Field';

/** 修正壞資料；名稱去掉前後空白，空名稱與重複名稱（後面的）丟掉（KiCad 對這兩種情況的行為未錄製）。 */
export function normalizeFieldTemplates(raw: unknown): FieldTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: FieldTemplate[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 500)) {
    if (typeof r !== 'object' || r === null) continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    if (name === '' || name.length > 200 || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, visible: o.visible === true, url: o.url === true });
  }
  return out;
}

/** 欄位表裡還沒有的範本（名稱完全相同才算已有）。 */
export const missingTemplates = (existing: readonly string[], templates: readonly FieldTemplate[]): FieldTemplate[] => templates.filter((t) => !existing.includes(t.name));

export interface FieldTemplatesStore {
  get(): FieldTemplate[];
  set(v: readonly FieldTemplate[]): void;
}

const stores = new WeakMap<Settings, Map<string, FieldTemplatesStore>>();

export function fieldTemplatesStore(settings: Settings, name = 'kicad.sch.fieldTemplates'): FieldTemplatesStore {
  let m = stores.get(settings);
  if (!m) stores.set(settings, (m = new Map()));
  let s = m.get(name);
  if (!s) {
    const key = settings.define(name, { default: [] as FieldTemplate[], validate: (v: unknown): v is FieldTemplate[] => Array.isArray(v) });
    s = { get: () => normalizeFieldTemplates(settings.get(key)), set: (v) => settings.set(key, normalizeFieldTemplates(v)) };
    m.set(name, s);
  }
  return s;
}

/** 重新排列：把 index 的列往上（-1）或往下（+1）移一格；到頭時不動。回傳新的選取位置。 */
export function moveTemplate(list: FieldTemplate[], index: number, dir: -1 | 1): number {
  const j = index + dir;
  if (index < 0 || index >= list.length || j < 0 || j >= list.length) return index;
  [list[index], list[j]] = [list[j]!, list[index]!];
  return j;
}

export interface FieldTemplatesPage {
  el: HTMLElement;
  value(): FieldTemplate[];
  reset(): void;
}

const btn = (icon: string, title: string, onClick: () => void): HTMLButtonElement => {
  const b = el('button', 'kd-ibtn kui-ftpl-btn');
  b.append(svgPath(icon));
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
};

/** Field Name Templates 頁：標題、三欄表格（Name、Visible、URL）、下方 + ↑ ↓ 🗑。 */
export function fieldTemplatesPage(initial: readonly FieldTemplate[]): FieldTemplatesPage {
  let rows: FieldTemplate[] = initial.map((t) => ({ ...t }));
  let sel = -1;
  /** 正在編輯名稱的列。 */
  let editing = -1;
  const root = el('div', 'kui-ftpl');
  const grid = el('div', 'kui-ftpl-grid');
  grid.setAttribute('role', 'grid');
  const head = el('div', 'kui-ftpl-head');
  head.append(el('span', 'kui-ftpl-name', 'Name'), el('span', 'kui-ftpl-check', 'Visible'), el('span', 'kui-ftpl-check', 'URL'));
  const body = el('div', 'kui-ftpl-body');
  grid.append(head, body);
  const up = btn('M12 19V5M6 11l6-6 6 6', 'Move up', () => move(-1));
  const down = btn('M12 5v14M6 13l6 6 6-6', 'Move down', () => move(1));
  const del = btn('M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10v6M14 10v6', 'Delete', () => remove());
  const bar = el('div', 'kui-ftpl-bar');
  bar.append(btn('M12 5v14M5 12h14', 'Add', () => add()), up, down, el('span', 'kui-ftpl-gap'), del);
  root.append(el('div', 'kui-ftpl-title', 'Global Field Name Templates'), grid, bar);

  function sync(): void {
    up.disabled = sel <= 0;
    down.disabled = sel < 0 || sel >= rows.length - 1;
    del.disabled = sel < 0;
  }

  function checkbox(r: FieldTemplate, key: 'visible' | 'url', i: number): HTMLElement {
    const c = el('span', 'kui-ftpl-check');
    const box = el('input', 'kui-ftpl-box');
    box.type = 'checkbox';
    box.checked = r[key];
    box.setAttribute('aria-label', `${r.name} ${key === 'visible' ? 'Visible' : 'URL'}`);
    box.addEventListener('click', (ev) => ev.stopPropagation());
    box.addEventListener('change', () => {
      r[key] = box.checked;
      sel = i;
      render();
    });
    c.append(box);
    return c;
  }

  function nameCell(r: FieldTemplate, i: number): HTMLElement {
    const cell = el('span', 'kui-ftpl-name');
    if (editing !== i) {
      cell.textContent = r.name;
      cell.addEventListener('dblclick', () => {
        editing = i;
        render();
      });
      return cell;
    }
    const input = el('input', 'kui-ftpl-input');
    input.type = 'text';
    input.value = r.name;
    const done = (commit: boolean): void => {
      if (editing !== i) return;
      editing = -1;
      if (commit && input.value.trim() !== '') r.name = input.value.trim();
      render();
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') done(true);
      else if (ev.key === 'Escape') {
        ev.preventDefault();
        done(false);
      }
    });
    input.addEventListener('blur', () => done(true));
    cell.append(input);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    return cell;
  }

  function render(): void {
    body.replaceChildren();
    rows.forEach((r, i) => {
      const row = el('div', `kui-ftpl-row${i === sel ? ' selected' : ''}`);
      row.setAttribute('role', 'row');
      row.append(nameCell(r, i), checkbox(r, 'visible', i), checkbox(r, 'url', i));
      row.addEventListener('click', () => {
        if (sel === i) return;
        sel = i;
        render();
      });
      body.append(row);
    });
    sync();
  }

  function add(): void {
    rows.push({ name: NEW_TEMPLATE_NAME, visible: false, url: false });
    sel = rows.length - 1;
    editing = sel;
    render();
  }

  function move(dir: -1 | 1): void {
    sel = moveTemplate(rows, sel, dir);
    render();
  }

  function remove(): void {
    if (sel < 0) return;
    rows.splice(sel, 1);
    sel = Math.min(sel, rows.length - 1);
    render();
  }

  render();
  return {
    el: root,
    value: () => normalizeFieldTemplates(rows),
    reset: () => {
      rows = [];
      sel = -1;
      editing = -1;
      render();
    },
  };
}
