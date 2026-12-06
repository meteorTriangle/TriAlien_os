// 原理圖的 Editing Options 偏好（目前只有 Repeated Items 三項；預設值照 KiCad 10.0.8 的錄製：水平 0 mils、垂直 100 mils、標籤遞增 1）。
import type { Settings } from '@webos/settings';
import { el } from './popup';

export interface EditPrefs {
  /** 重複放置的位移（mils）；正 Y 往下。 */
  repeatDx: number;
  repeatDy: number;
  /** 重複放置標籤時，文字尾端數字的遞增量。 */
  labelIncrement: number;
}

export const EDIT_DEFAULTS: EditPrefs = { repeatDx: 0, repeatDy: 100, labelIncrement: 1 };

export function normalizeEditPrefs(raw: unknown): EditPrefs {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const num = (k: keyof EditPrefs, lo: number, hi: number): number => {
    const x = o[k];
    return typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : EDIT_DEFAULTS[k];
  };
  return { repeatDx: num('repeatDx', -100000, 100000), repeatDy: num('repeatDy', -100000, 100000), labelIncrement: num('labelIncrement', -100, 100) };
}

export interface EditPrefsStore {
  get(): EditPrefs;
  set(v: EditPrefs): void;
}

const stores = new WeakMap<Settings, EditPrefsStore>();

export function editPrefsStore(settings: Settings): EditPrefsStore {
  let s = stores.get(settings);
  if (!s) {
    const key = settings.define('kicad.sch.editing', { default: {} as Record<string, unknown>, validate: (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) });
    s = { get: () => normalizeEditPrefs(settings.get(key)), set: (v) => settings.set(key, { ...normalizeEditPrefs(v) }) };
    stores.set(settings, s);
  }
  return s;
}

/**
 * 把標籤文字尾端的數字加上 `by`（KiCad 的 IncrementLabelMember）：`A1`→`A2`、`D7`→`D8`；結尾沒有數字時不變。
 * 數字寬度保留前導 0（`A009`→`A010`）；結果小於 0 時不變。
 */
export function incrementLabel(text: string, by: number): string {
  const m = /^(.*?)(\d+)$/.exec(text);
  if (!m) return text;
  const n = Number(m[2]) + by;
  if (n < 0) return text;
  return m[1]! + String(n).padStart(m[2]!.length, '0');
}

/** Editing Options 頁（目前只有 Repeated Items）。 */
export function editingOptionsPage(initial: EditPrefs): { el: HTMLElement; value(): EditPrefs; reset(): void } {
  const root = el('div', 'kui-prefs-form');
  const num = (name: string) => {
    const i = el('input', '') as HTMLInputElement;
    i.type = 'number';
    i.name = name;
    return i;
  };
  const dx = num('repeatDx');
  const dy = num('repeatDy');
  const inc = num('labelIncrement');
  const field = (label: string, input: HTMLInputElement, unit = '') => {
    const r = el('label', 'kui-prefs-row');
    r.append(el('span', 'kui-prefs-label-col', label), input, el('span', '', unit));
    return r;
  };
  const fill = (v: EditPrefs) => {
    dx.value = String(v.repeatDx);
    dy.value = String(v.repeatDy);
    inc.value = String(v.labelIncrement);
  };
  root.append(
    el('div', 'kui-prefs-section', 'Repeated Items'),
    field('Horizontal pitch:', dx, 'mils'),
    field('Vertical pitch:', dy, 'mils'),
    field('Label increment:', inc),
    el('div', 'kui-prefs-note', 'Other Editing Options are not available yet.'),
  );
  fill(initial);
  return { el: root, value: () => normalizeEditPrefs({ repeatDx: dx.valueAsNumber, repeatDy: dy.valueAsNumber, labelIncrement: inc.valueAsNumber }), reset: () => fill(EDIT_DEFAULTS) };
}
