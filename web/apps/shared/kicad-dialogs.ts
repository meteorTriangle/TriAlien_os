// 原理圖與符號編輯器的屬性對話框共用的部分（KiCad 10.0.8 的錄製，D12A-41、D12A-44）：線型、欄位表的讀寫、
// Formatting 列的字型與切換鈕、並排的框。對話框框架本身在 kicad-ui/dialog.ts。
import { SList, Sym, effectsNode, getAt, isHidden, list, yesNo } from '@webos/eda-core';
import { ComboCtrl, TEXT_ICONS, ToggleCtrl, hbox, lineStyleIcon, type FieldRow, type HAlign, type KiDialog, type VAlign } from '@webos/kicad-ui';
import { LINE_STYLES, readTextStyle, round6, writeTextStyle } from './kicad-props';

export const UNSUPPORTED = '尚未支援';

/** 全部相同時是該值，否則 null（多選時顯示 `-- leave unchanged --`）。 */
export const same = <T>(vals: readonly T[]): T | null => (vals.length > 0 && vals.every((v) => v === vals[0]) ? vals[0]! : null);

// ───────────── 線型 ─────────────

/** KiCad 對話框的線型選項（Wire & Bus 多一個 Default，放在最後）。 */
export const LINE_STYLE_NAMES = ['Solid', 'Dashed', 'Dotted', 'Dash-Dot', 'Dash-Dot-Dot'] as const;
export const WIRE_STYLE_NAMES = [...LINE_STYLE_NAMES, 'Default'] as const;
export type StyleName = (typeof WIRE_STYLE_NAMES)[number];
export type LineStyleName = (typeof LINE_STYLE_NAMES)[number];

export const widthOf = (n: SList): number => n.child('stroke')?.num('width', 0) ?? 0;
export function styleOf(n: SList, fallback: StyleName): StyleName {
  const t = n.child('stroke')?.text('type') ?? 'default';
  if (t === 'default') return fallback;
  return (LINE_STYLES.find(([, f]) => f === t)?.[0] as StyleName | undefined) ?? fallback;
}
export const styleFile = (name: string): string => LINE_STYLES.find(([n]) => n === name)?.[1] ?? 'default';
export const styleIcon = (v: string) => lineStyleIcon(v);

// ───────────── 版面 ─────────────

/** 欄位跨多欄（formGrid 中的 grid-column）。 */
export function span<T extends HTMLElement>(e: T, from: number, to: number): T {
  e.style.gridColumn = `${from} / ${to}`;
  return e;
}

/** 並排的框（上緣對齊、同高，KiCad 的 wxBoxSizer 預設）。 */
export function boxes(...children: (HTMLElement | null)[]): HTMLElement {
  const b = hbox(...children);
  b.classList.add('kd-boxes');
  return b;
}

export function attrBox(box: HTMLElement, cls: string): HTMLElement {
  box.classList.add(cls);
  return box;
}

// ───────────── 欄位表（符號、圖紙、標籤、庫符號） ─────────────

const FIELD_DISPLAY: Record<string, string> = { Intersheetrefs: 'Sheet References' };
const READ_ONLY_FIELDS = new Set(['Intersheetrefs']);

/** `(property …)` → 欄位表的列。`ki_` 開頭的內部欄位（ki_keywords、ki_fp_filters）不列出。 */
export function fieldRows(owner: SList, mandatory: readonly string[]): FieldRow[] {
  const props = owner.children('property').filter((p) => !(p.argText(0) ?? '').startsWith('ki_'));
  return props.map((p) => {
    const name = p.argText(0) ?? '';
    const st = readTextStyle(p);
    return {
      name: FIELD_DISPLAY[name] ?? name,
      value: p.argText(1) ?? '',
      show: !isHidden(p),
      showName: p.flag('show_name'),
      hAlign: st.h,
      vAlign: st.v,
      italic: st.italic,
      bold: st.bold,
      mandatory: mandatory.includes(name),
      readOnly: READ_ONLY_FIELDS.has(name),
      key: p,
    };
  });
}

/** `(hide yes)`：KiCad 9 起寫在 property 下；舊檔在 effects 內（含單獨的 hide 旗標），改的時候搬到新位置。 */
export function setHidden(p: SList, hide: boolean): void {
  const e = p.child('effects');
  if (e) {
    e.removeChild('hide');
    for (let i = e.items.length - 1; i >= 1; i--) {
      const x = e.items[i];
      if (x instanceof Sym && x.text === 'hide') e.items.splice(i, 1);
    }
  }
  if (hide) p.set('hide', [yesNo(true)], ['at']);
  else p.removeChild('hide');
}

/** 欄位表的修改寫回 `(property …)`：值、顯示、名稱顯示、對齊、斜體、粗體；新增、刪除、順序。 */
export function writeFields(owner: SList, before: readonly FieldRow[], after: readonly FieldRow[], setValue?: (p: SList, name: string, value: string) => void): void {
  const keep = new Set(after.map((r) => r.key));
  for (const r of before) if (!keep.has(r.key)) owner.remove(r.key as SList);
  const at = getAt(owner);
  const nodes: SList[] = [];
  for (const r of after) {
    let p = r.key as SList | undefined;
    if (!p) {
      p = list('property', r.name, r.value, list('at', round6(at.x), round6(at.y), 0), effectsNode());
      const last = owner.children('property').at(-1);
      const items = owner.items;
      items.splice(last ? items.indexOf(last) + 1 : items.length, 0, p);
      if (!r.show) setHidden(p, true);
    }
    const old = before.find((b) => b.key === p);
    const fileName = p.argText(0) ?? r.name;
    if (!r.readOnly) {
      if (!r.mandatory && old && r.name !== old.name) p.items[1] = r.name;
      if (old && r.value !== old.value) {
        if (setValue) setValue(p, fileName, r.value);
        else p.items[2] = r.value;
      }
    }
    if (old && r.show !== old.show) setHidden(p, !r.show);
    if (!old || r.showName !== old.showName) {
      if (r.showName) p.set('show_name', [yesNo(true)], ['at', 'hide']);
      else p.removeChild('show_name');
    }
    writeTextStyle(p, { h: r.hAlign, v: r.vAlign, italic: r.italic, bold: r.bold });
    nodes.push(p);
  }
  // 順序照表格
  const idx = owner.items.map((x, i) => (x instanceof SList && x.head === 'property' && nodes.includes(x) ? i : -1)).filter((i) => i >= 0);
  idx.forEach((i, k) => (owner.items[i] = nodes[k]!));
}

export const fieldsChanged = (a: readonly FieldRow[], b: readonly FieldRow[]) => JSON.stringify(a.map(({ key: _k, ...r }) => r)) !== JSON.stringify(b.map(({ key: _k, ...r }) => r)) || a.some((r, i) => r.key !== b[i]?.key);

// ───────────── 文字格式列（字型、粗斜體、對齊、方向） ─────────────

const FONTS = ['Default Font', 'KiCad Font'];

export function fontCombo(d: KiDialog, face: string): ComboCtrl {
  const cur = face || 'Default Font';
  const ctl = new ComboCtrl(d, cur, () => (FONTS.includes(cur) ? FONTS : [...FONTS, cur]));
  ctl.input.el.style.width = '240px';
  return ctl;
}

/** 字型下拉的值 → `writeTextStyle` 的 face（Default Font＝不指定）。 */
export const faceOf = (v: string | null): string | undefined => (v === null ? undefined : v === 'Default Font' ? '' : v);

export function boldItalic(d: KiDialog, bold: boolean, italic: boolean): ToggleCtrl<'bold' | 'italic'> {
  return new ToggleCtrl(
    d,
    [
      { value: 'bold', icon: TEXT_ICONS.bold(), title: 'Bold' },
      { value: 'italic', icon: TEXT_ICONS.italic(), title: 'Italic' },
    ],
    [...(bold ? ['bold' as const] : []), ...(italic ? ['italic' as const] : [])],
    false,
  );
}

export function hAlignToggles(d: KiDialog, cur: HAlign): ToggleCtrl<HAlign> {
  return new ToggleCtrl<HAlign>(
    d,
    [
      { value: 'Left', icon: TEXT_ICONS.alignLeft(), title: 'Align left' },
      { value: 'Center', icon: TEXT_ICONS.alignCenter(), title: 'Align horizontal center' },
      { value: 'Right', icon: TEXT_ICONS.alignRight(), title: 'Align right' },
    ],
    [cur],
    true,
  );
}

export function vAlignToggles(d: KiDialog, cur: VAlign): ToggleCtrl<VAlign> {
  return new ToggleCtrl<VAlign>(
    d,
    [
      { value: 'Top', icon: TEXT_ICONS.valignTop(), title: 'Align top' },
      { value: 'Center', icon: TEXT_ICONS.valignCenter(), title: 'Align vertical center' },
      { value: 'Bottom', icon: TEXT_ICONS.valignBottom(), title: 'Align bottom' },
    ],
    [cur],
    true,
  );
}

/** 文字方向：h＝水平、v＝垂直（KiCad 的 Horizontal／Vertical text）。 */
export function orientToggles(d: KiDialog, vertical: boolean): ToggleCtrl<'h' | 'v'> {
  return new ToggleCtrl<'h' | 'v'>(
    d,
    [
      { value: 'h', icon: TEXT_ICONS.horizontal(), title: 'Horizontal text' },
      { value: 'v', icon: TEXT_ICONS.vertical(), title: 'Vertical text' },
    ],
    [vertical ? 'v' : 'h'],
    true,
  );
}
