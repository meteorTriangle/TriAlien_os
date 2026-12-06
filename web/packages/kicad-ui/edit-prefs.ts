// 原理圖的 Editing Options 偏好（目前只有 Repeated Items 三項；預設值照 KiCad 10.0.8 的錄製：水平 0 mils、垂直 100 mils、標籤遞增 1）。
import type { Settings } from '@webos/settings';
import { defaultsOf, formStore, normalizeForm, type FormStore, type FormValues } from './form-page';
import { SCH_EDITING_SPEC } from './prefs-specs';

export interface EditPrefs {
  /** 重複放置的位移（mils）；正 Y 往下。 */
  repeatDx: number;
  repeatDy: number;
  /** 重複放置標籤時，文字尾端數字的遞增量。 */
  labelIncrement: number;
  /** 畫線模式：free＝任意角度、90＝水平／垂直、45＝再加 45 度。 */
  lineMode: 'free' | '90' | '45';
  /** 弧的編輯模式（Ctrl+Space 循環）。 */
  arcMode: 'center' | 'endpoints' | 'radius';
  dragIsDrag: boolean;
  autoStartWires: boolean;
  autoAnnotate: boolean;
  /** 新圖紙的邊框／背景色（''＝無）。 */
  sheetBorder: string;
  sheetBackground: string;
}

export const EDIT_DEFAULTS = defaultsOf(SCH_EDITING_SPEC) as unknown as EditPrefs;

export function normalizeEditPrefs(raw: unknown): EditPrefs {
  return normalizeForm(SCH_EDITING_SPEC, raw) as unknown as EditPrefs;
}

export interface EditPrefsStore {
  get(): EditPrefs;
  set(v: Partial<EditPrefs>): void;
  /** 整頁的原始值（含沒有對應功能的選項）。 */
  raw: FormStore;
}

export function editPrefsStore(settings: Settings): EditPrefsStore {
  const raw = formStore(settings, 'kicad.sch.editing', SCH_EDITING_SPEC);
  return { raw, get: () => raw.get() as unknown as EditPrefs, set: (v) => raw.set({ ...raw.get(), ...(v as FormValues) }) };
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
