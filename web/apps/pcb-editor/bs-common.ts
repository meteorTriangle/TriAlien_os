// Board Setup 各頁共用的型別與小工具（15-G）。
import { kdLabel, type KiDialog } from '@webos/kicad-ui';
import type { SList } from '@webos/eda-core';
import { h } from '../../src/dom';

/** 各頁讀寫的資料：專案（.kicad_pro）、板子 setup／layers／general 的工作複本、自訂規則文字。 */
export interface BsCtx {
  d: KiDialog;
  /** 讀進來的專案（唯讀；新值用 set）。 */
  get(path: string): unknown;
  /** 設定專案路徑的新值（跟原值一樣時不算改過）。 */
  set(path: string, value: unknown): void;
  /** 板子（唯讀）。 */
  root: SList;
  /** setup／layers／general 的工作複本；改了要呼叫 touch。 */
  setup: SList;
  layers: SList;
  general: SList;
  touch(which: 'setup' | 'layers' | 'general'): void;
  /** .kicad_dru 的內容（沒有檔案時 null）。 */
  dru: string | null;
  setDru(text: string): void;
  /** 板子頂層的 (property "名稱" "值")：KiCad 把 Text Variables 也寫進板子（rec-pcb20 textvars）。 */
  setBoardVars(vars: [string, string][]): void;
  /** 層在畫面上的顏色（Zone Hatch Offsets 的色塊；KiCad 用目前的配色）。 */
  layerColor(canon: string): string | undefined;
  /** 板上的網路名稱（Net Classes 的指派預覽）。 */
  netNames: readonly string[];
  /** 頁面之間共用的狀態（例如 Physical Stackup 改了銅層數，Board Editor Layers 與 Zone Hatch Offsets 要跟著變）。 */
  shared: Map<string, unknown>;
  /** 所有頁面 apply 之後再做（疊層模型最後一次寫進 setup／layers／general）；回傳字串＝錯誤訊息。 */
  finally(fn: () => string | void): void;
}

export interface BsPage {
  el: HTMLElement;
  /** KiCad 顯示這頁時對話框的大小（寬×高，含標題列；只會變大）。 */
  size?: readonly [number, number];
  /** 每次切到這頁時。 */
  shown?(): void;
  /** OK：把頁面的值寫進 ctx；回傳字串＝錯誤訊息（對話框不關）。 */
  apply?(): string | void;
  /** 要切到別頁時：回傳字串＝不能離開，對話框上方的提示列顯示這個訊息（Tuning Profiles 的名稱空白，rec-pcb79 tpadd-nc）。 */
  leave?(): string | void;
}

/** 頁面裡的分組標題（KiCad：標題文字＋下面一條分隔線）。 */
export function bsSection(title: string, ...children: (HTMLElement | null)[]): HTMLElement {
  return h('div', { class: 'bs-section' }, h('div', { class: 'bs-section-title' }, title), ...children.filter((c): c is HTMLElement => !!c));
}

/** 標籤＋欄位＋單位一列（formGrid 'auto auto auto' 用）。 */
export function row3(label: string, field: HTMLElement, unit: HTMLElement | string = ''): HTMLElement[] {
  return [kdLabel(label), field, typeof unit === 'string' ? kdLabel(unit) : unit];
}

/** 專案物件裡的數值（不是數字時用預設）。 */
export const numAt = (o: unknown, k: string, d: number): number => {
  const v = (o as Record<string, unknown> | undefined)?.[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
};
export const boolAt = (o: unknown, k: string, d: boolean): boolean => {
  const v = (o as Record<string, unknown> | undefined)?.[k];
  return typeof v === 'boolean' ? v : d;
};
export const objAt = (o: unknown): Record<string, unknown> => (o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {});

/** 長度的文字（表格裡「0.3 mm」那種；KiCad 的格子把單位接在數字後面）。 */
export function lenText(mm: number, units: 'mm' | 'mils' | 'in'): string {
  const v = units === 'mm' ? mm : units === 'mils' ? mm / 0.0254 : mm / 25.4;
  const s = String(Math.round(v * 1e6) / 1e6);
  return `${s} ${units === 'mm' ? 'mm' : units === 'mils' ? 'mils' : 'in'}`;
}

/** 表格裡的長度文字讀回 mm（「0.3 mm」「12mil」「0.3」都可；空白或讀不懂時 null）。 */
export function parseLen(t: string, units: 'mm' | 'mils' | 'in'): number | null {
  const m = /^\s*(-?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*(mm|mils?|in|"|th)?\s*$/.exec(t);
  if (!m) return null;
  const v = Number(m[1]);
  const u = m[2] ?? (units === 'mm' ? 'mm' : units === 'mils' ? 'mil' : 'in');
  return u === 'mm' ? v : u.startsWith('mil') || u === 'th' ? v * 0.0254 : v * 25.4;
}
