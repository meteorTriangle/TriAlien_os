// 宣告式的偏好設定頁：以欄位清單描述版面（區段標題、勾選、單選、下拉、數值、色彩、說明文字），
// 同一份描述產生頁面、預設值、正規化與設定儲存。Display Options／Editing Options 頁（原理圖與符號編輯器）都用它，
// 欄位的標題與預設值照 KiCad 10.0.8 的錄製（kicad10/dialogs/preferences/*display*.txt、*editing*.txt）。
import type { Settings } from '@webos/settings';
import { el } from './popup';

export type FormValue = boolean | number | string;
export type FormValues = Record<string, FormValue>;

interface Common {
  key: string;
  label: string;
  /** 這個選項在 WebOS 沒有對應功能時的原因：控制項停用並以它當提示，值仍照存。 */
  disabled?: string;
}

export type FieldSpec =
  | (Common & { kind: 'check'; default: boolean })
  /** `inline`：選項排成一列；`side`：標題在左、選項在右（PCB Editing Options 的「Ctrl:」）。 */
  | (Common & { kind: 'radio'; default: string; options: readonly { value: string; label: string }[]; inline?: boolean; side?: boolean })
  /** `stacked`：標題在上、下拉在下一列（PCB Editing Options 的 Arc editing mode）；`unit`：下拉後面的單位文字。 */
  | (Common & { kind: 'select'; default: string; options: readonly { value: string; label: string }[]; stacked?: boolean; unit?: string })
  | (Common & { kind: 'number'; default: number; min: number; max: number; unit?: string; int?: boolean })
  | (Common & { kind: 'color'; default: string })
  | (Common & { kind: 'text'; default: string; width?: number })
  | { kind: 'info'; key?: undefined; label: string; rows?: readonly (readonly [string, string])[] }
  /** 按鈕（Maintenance 頁）：按下時呼叫 `handlers[action]`，回傳字串就顯示在頁面頂端的訊息列。 */
  | { kind: 'button'; key?: undefined; label: string; action: string; disabled?: string };

export interface SectionSpec {
  title?: string;
  /** 下拉、數值與文字欄的標題排成一欄、控制項左緣對齊，單位在第三欄（KiCad 的 Grid Display 區段）。 */
  aligned?: boolean;
  fields: readonly FieldSpec[];
}

/** columns 的每一個元素是一欄，由上而下排列區段。 */
export interface FormSpec {
  columns: readonly (readonly SectionSpec[])[];
}

const fieldsOf = (spec: FormSpec): FieldSpec[] => spec.columns.flatMap((c) => c.flatMap((s) => [...s.fields]));

export function defaultsOf(spec: FormSpec): FormValues {
  const out: FormValues = {};
  for (const f of fieldsOf(spec)) if (f.key !== undefined) out[f.key] = f.default;
  return out;
}

/** 依欄位型別修正：壞資料用預設值，數值夾在範圍內，選項必須在清單中。 */
export function normalizeForm(spec: FormSpec, raw: unknown): FormValues {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out = defaultsOf(spec);
  for (const f of fieldsOf(spec)) {
    if (f.key === undefined) continue;
    const v = o[f.key];
    switch (f.kind) {
      case 'check':
        if (typeof v === 'boolean') out[f.key] = v;
        break;
      case 'radio':
      case 'select':
        if (typeof v === 'string' && f.options.some((x) => x.value === v)) out[f.key] = v;
        break;
      case 'number':
        if (typeof v === 'number' && Number.isFinite(v)) out[f.key] = Math.min(f.max, Math.max(f.min, f.int ? Math.round(v) : v));
        break;
      case 'color':
        if (typeof v === 'string' && (v === '' || /^#[0-9a-f]{6}$/i.test(v))) out[f.key] = v;
        break;
      case 'text':
        if (typeof v === 'string') out[f.key] = v;
        break;
    }
  }
  return out;
}

export interface FormStore {
  get(): FormValues;
  set(v: FormValues): void;
}

const stores = new WeakMap<Settings, Map<string, FormStore>>();

/** 以設定 key 存放整頁的值（同一個設定物件、同一個 key 只定義一次）。 */
export function formStore(settings: Settings, key: string, spec: FormSpec): FormStore {
  let m = stores.get(settings);
  if (!m) stores.set(settings, (m = new Map()));
  let s = m.get(key);
  if (!s) {
    const k = settings.define(key, { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = { get: () => normalizeForm(spec, settings.get(k)), set: (v) => settings.set(k, { ...normalizeForm(spec, v) }) };
    m.set(key, s);
  }
  return s;
}

export function formPage(spec: FormSpec, initial: FormValues, handlers: Readonly<Record<string, () => string | void>> = {}): { el: HTMLElement; value(): FormValues; reset(): void } {
  const values = normalizeForm(spec, initial);
  const root = el('div', 'kui-form');
  const infobar = el('div', 'kui-form-infobar');
  infobar.hidden = true;
  const setters = new Map<string, (v: FormValue) => void>();
  const wrap = (f: FieldSpec, ctl: HTMLElement): void => {
    if (f.kind !== 'info' && f.disabled && f.kind !== 'button') {
      ctl.title = f.disabled;
      ctl.classList.add('kui-form-off');
      for (const i of ctl.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')) i.disabled = true;
    }
  };
  const build = (f: FieldSpec): HTMLElement => {
    switch (f.kind) {
      case 'check': {
        const r = el('label', 'kui-form-row kui-form-check');
        const i = el('input', '') as HTMLInputElement;
        i.type = 'checkbox';
        i.name = f.key;
        i.addEventListener('change', () => (values[f.key] = i.checked));
        setters.set(f.key, (v) => (i.checked = v === true));
        r.append(i, el('span', '', f.label));
        wrap(f, r);
        return r;
      }
      case 'radio': {
        const g = el('div', `kui-form-radio${f.inline ? ' inline' : ''}${f.side ? ' side' : ''}`);
        g.setAttribute('role', 'radiogroup');
        const inputs: HTMLInputElement[] = [];
        if (f.label) g.append(el('span', 'kui-form-lead', f.label));
        for (const o of f.options) {
          const l = el('label', 'kui-form-row');
          const i = el('input', '') as HTMLInputElement;
          i.type = 'radio';
          i.name = f.key;
          i.value = o.value;
          i.addEventListener('change', () => i.checked && (values[f.key] = o.value));
          inputs.push(i);
          l.append(i, el('span', '', o.label));
          g.append(l);
        }
        setters.set(f.key, (v) => inputs.forEach((i) => (i.checked = i.value === v)));
        wrap(f, g);
        return g;
      }
      case 'select': {
        const r = el('label', `kui-form-row${f.stacked ? ' stacked' : ''}`);
        const s = el('select', 'kd-choice') as HTMLSelectElement;
        s.name = f.key;
        for (const o of f.options) s.append(Object.assign(el('option', '', o.label), { value: o.value }));
        s.addEventListener('change', () => (values[f.key] = s.value));
        setters.set(f.key, (v) => (s.value = String(v)));
        r.append(el('span', 'kui-form-lead', f.label), s);
        if (f.unit) r.append(el('span', '', f.unit));
        wrap(f, r);
        return r;
      }
      case 'number': {
        const r = el('label', 'kui-form-row');
        const i = el('input', 'kui-form-num') as HTMLInputElement;
        i.type = 'number';
        i.name = f.key;
        i.min = String(f.min);
        i.max = String(f.max);
        if (!f.int) i.step = 'any';
        i.addEventListener('input', () => {
          if (Number.isFinite(i.valueAsNumber)) values[f.key] = i.valueAsNumber;
        });
        i.addEventListener('change', () => {
          values[f.key] = normalizeForm({ columns: [[{ fields: [f] }]] }, { [f.key]: i.valueAsNumber })[f.key]!;
          i.value = String(values[f.key]);
        });
        setters.set(f.key, (v) => (i.value = String(v)));
        r.append(el('span', 'kui-form-lead', f.label), i);
        if (f.unit) r.append(el('span', '', f.unit));
        wrap(f, r);
        return r;
      }
      case 'text': {
        const r = el('label', 'kui-form-row');
        const i = el('input', 'kui-form-text') as HTMLInputElement;
        i.type = 'text';
        i.name = f.key;
        i.spellcheck = false;
        if (f.width) i.style.width = `${f.width}px`;
        i.addEventListener('input', () => (values[f.key] = i.value));
        setters.set(f.key, (v) => (i.value = String(v)));
        r.append(el('span', 'kui-form-lead', f.label), i);
        wrap(f, r);
        return r;
      }
      case 'color': {
        const r = el('label', 'kui-form-row');
        const c = el('input', '') as HTMLInputElement;
        c.type = 'color';
        c.name = f.key;
        const none = el('input', '') as HTMLInputElement;
        none.type = 'checkbox';
        none.name = `${f.key}-none`;
        const sync = (): void => {
          values[f.key] = none.checked ? '' : c.value;
          c.disabled = none.checked;
        };
        c.addEventListener('input', sync);
        none.addEventListener('change', sync);
        setters.set(f.key, (v) => {
          none.checked = v === '';
          if (v !== '') c.value = String(v);
          c.disabled = none.checked;
        });
        r.append(el('span', 'kui-form-lead', f.label), c, none, el('span', '', 'None'));
        wrap(f, r);
        return r;
      }
      case 'button': {
        const b = el('button', 'kui-btn kui-form-button', f.label) as HTMLButtonElement;
        b.type = 'button';
        if (f.disabled) {
          b.disabled = true;
          b.title = f.disabled;
        } else {
          b.addEventListener('click', () => {
            const msg = handlers[f.action]?.();
            if (typeof msg === 'string') {
              infobar.textContent = msg;
              infobar.hidden = false;
            }
          });
        }
        return b;
      }
      case 'info': {
        const d = el('div', 'kui-form-info');
        d.append(el('div', 'kui-form-note', f.label));
        for (const [a, b] of f.rows ?? []) {
          const r = el('div', 'kui-form-inforow');
          r.append(el('span', 'kui-form-lead', a), el('span', '', b));
          d.append(r);
        }
        return d;
      }
    }
    return el('div', '');
  };
  for (const col of spec.columns) {
    const c = el('div', 'kui-form-col');
    for (const s of col) {
      const sec = el('div', `kui-form-section${s.aligned ? ' aligned' : ''}`);
      if (s.title) sec.append(el('div', 'kui-prefs-section', s.title));
      for (const f of s.fields) sec.append(build(f));
      c.append(sec);
    }
    root.append(c);
  }
  const fill = (v: FormValues): void => {
    for (const [k, set] of setters) set(v[k]!);
  };
  fill(values);
  const host = el('div', 'kui-form-host');
  host.append(infobar, root);
  return {
    el: host,
    value: () => normalizeForm(spec, values),
    reset: () => {
      const d = defaultsOf(spec);
      Object.assign(values, d);
      fill(d);
    },
  };
}
