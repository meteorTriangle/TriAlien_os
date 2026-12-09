// 原理圖與符號編輯器的 Properties 面板共用：列的建立、多選合併（KiCad 以欄位名稱取交集）、顏色、線型、文字屬性。
// 欄位名稱與順序照 KiCad 10.0.8 的截圖（wxPropertyGrid 不在 AT-SPI 裡）。不依賴 DOM。
import { SList, Sym, list, sym, yesNo } from '@webos/eda-core';
import type { PropGroup, PropRow, PropValue } from '@webos/kicad-ui';

/** 列：`rawSet` 只改文件（不通知），`set` 改完通知面板與畫面。 */
export interface Row extends PropRow {
  rawSet?(v: PropValue): void;
}

export interface RowGroup {
  name: string;
  rows: Row[];
}

/** 建立可編輯（有 `rawSet`）或唯讀（沒有）的列；`changed` 在每次修改後呼叫。 */
export function rowMaker(changed: () => void) {
  return (name: string, type: PropRow['type'], value: PropValue | null, rawSet?: (v: PropValue) => void, extra: Partial<PropRow> = {}): Row => ({
    name,
    type,
    value,
    ...extra,
    rawSet,
    set: rawSet
      ? (v) => {
          rawSet(v);
          changed();
        }
      : undefined,
  });
}

export const roRow = (name: string, type: PropRow['type'], value: PropValue | null): Row => ({ name, type, value, readOnly: true });

/**
 * 多選：KiCad 只顯示每個物件都有的欄位（同分組、同名稱、同型別），值不同的顯示 <...>；
 * 修改套用到全部物件，`tx` 把它們合成一個復原步驟。
 */
export function mergeRowGroups(lists: RowGroup[][], tx: (name: string, fn: () => void) => void, changed: () => void): PropGroup[] {
  const [first, ...rest] = lists;
  const out: PropGroup[] = [];
  for (const g of first ?? []) {
    const rows: PropRow[] = [];
    for (const r of g.rows) {
      const others = rest.map((l) => l.find((x) => x.name === g.name)?.rows.find((x) => x.name === r.name && x.type === r.type));
      if (others.some((o) => !o)) continue;
      const all = [r, ...(others as Row[])];
      const choices = r.choices && all.every((o) => (o.choices ?? []).join('\n') === r.choices!.join('\n')) ? r.choices : undefined;
      if (r.type === 'choice' && !choices) continue;
      rows.push({
        name: r.name,
        type: r.type,
        value: all.every((o) => o.value === r.value) ? r.value : null,
        readOnly: all.some((o) => o.readOnly || !o.rawSet),
        choices,
        ...(r.coord ? { coord: r.coord } : {}),
        set: (v) => {
          tx(`set ${r.name}`, () => {
            for (const o of all) o.rawSet?.(v);
          });
          changed();
        },
      });
    }
    if (rows.length) out.push({ name: g.name, rows });
  }
  return out;
}

// ───────────── 顏色 ─────────────

/** `(… (color r g b a))` → `#rrggbbaa`；沒有或全 0（KiCad 的預設）回傳 ''（面板畫棋盤格）。 */
export function colorOf(node: SList | undefined): string {
  const c = node?.child('color');
  if (!c) return '';
  const [r, g, b, a] = [0, 1, 2, 3].map((i) => c.argNum(i));
  if (!r && !g && !b && !a) return '';
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${hex(r!)}${hex(g!)}${hex(b!)}${hex((Number.isNaN(a!) ? 1 : a!) * 255)}`;
}

/** `#rrggbb[aa]` → `(color r g b a)`（a 為 0–1）。 */
export function colorNode(v: string): SList {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(v);
  if (!m) return list('color', 0, 0, 0, 0);
  const n = (i: number) => parseInt(m[i]!, 16);
  return list('color', n(1), n(2), n(3), Math.round(((m[4] ? n(4) : 255) / 255) * 10000) / 10000);
}

// ───────────── 線 ─────────────

/** KiCad 的線型（LINE_STYLE）：面板文字 ↔ 檔案的 `(type …)`。 */
export const LINE_STYLES: readonly [string, string][] = [
  ['Default', 'default'],
  ['Solid', 'solid'],
  ['Dashed', 'dash'],
  ['Dotted', 'dot'],
  ['Dash-Dot', 'dash_dot'],
  ['Dash-Dot-Dot', 'dash_dot_dot'],
];

/** `(stroke (width) (type) (color))` 的一個子欄位（沒有 stroke 就建立）。 */
export function setStroke(node: SList, field: 'width' | 'type' | 'color', v: SList | number | string): void {
  let s = node.child('stroke');
  if (!s) s = node.set('stroke', [list('width', 0), list('type', sym('default'))], ['pts', 'at', 'size', 'start', 'mid', 'end', 'center', 'radius']);
  if (field === 'color') s.set('color', (v as SList).items.slice(1), ['width', 'type']);
  else if (field === 'type') s.set('type', [sym(String(v))], ['width']);
  else s.set('width', [v as number]);
}

/**
 * Line Width／Line Style（或 Wire Style）／Color 三列。`defaultStyle`：檔案寫 default 時面板顯示的線型
 * （圖形線、符號圖形是 Solid）。
 */
export function strokeRows(
  node: SList,
  row: ReturnType<typeof rowMaker>,
  edit: (label: string, fn: () => void) => void,
  o: { styleName: string; colorName?: string; order: 'style-first' | 'width-first'; defaultStyle?: string; defaultWidth?: number },
): Row[] {
  const stroke = node.child('stroke');
  const style = stroke?.text('type') ?? 'default';
  const styleText = style === 'default' && o.defaultStyle ? o.defaultStyle : (LINE_STYLES.find(([, f]) => f === style)?.[0] ?? 'Default');
  const styleRow = row(o.styleName, 'choice', styleText, (v) => edit('set line style', () => setStroke(node, 'type', LINE_STYLES.find(([n]) => n === v)?.[1] ?? 'default')), { choices: LINE_STYLES.map(([n]) => n) });
  const widthRow = row('Line Width', 'length', stroke?.num('width', 0) || (o.defaultWidth ?? 0), (v) => edit('set line width', () => setStroke(node, 'width', round6(Math.max(0, Number(v))))));
  const colorRow = row(o.colorName ?? 'Color', 'color', colorOf(stroke), (v) => edit('set line color', () => setStroke(node, 'color', colorNode(String(v)))));
  return o.order === 'style-first' ? [styleRow, widthRow, colorRow] : [widthRow, styleRow, colorRow];
}

// ───────────── 文字 ─────────────

const H_JUSTIFY: readonly [string, string][] = [
  ['Left', 'left'],
  ['Center', ''],
  ['Right', 'right'],
];
const V_JUSTIFY: readonly [string, string][] = [
  ['Top', 'top'],
  ['Center', ''],
  ['Bottom', 'bottom'],
];

const atomStr = (a: unknown) => String(a instanceof Sym ? a.text : a);

/** `(effects …)` 與其中的 `(font …)`（沒有就建立）。 */
export function effectsOf(node: SList): { e: SList; f: SList } {
  const e = node.child('effects') ?? node.set('effects', [list('font', list('size', 1.27, 1.27))], ['at', 'size', 'margins', 'fill', 'stroke', 'fields_autoplaced', 'exclude_from_sim']);
  const f = e.child('font') ?? e.set('font', [list('size', 1.27, 1.27)]);
  return { e, f };
}

/** `(justify …)` 換掉水平或垂直的部分（保留 mirror）。 */
export function setJustify(effects: SList, axis: 'h' | 'v', value: string): void {
  const cur = effects.child('justify')?.atoms().map(atomStr) ?? [];
  const h = axis === 'h' ? value : (cur.find((x) => x === 'left' || x === 'right') ?? '');
  const v = axis === 'v' ? value : (cur.find((x) => x === 'top' || x === 'bottom') ?? '');
  const rest = cur.filter((x) => !['left', 'right', 'top', 'bottom'].includes(x));
  const all = [h, v, ...rest].filter(Boolean);
  if (all.length) effects.set('justify', all.map((x) => sym(x)), ['font']);
  else effects.removeChild('justify');
}

export interface TextRowOptions {
  /** 第一列 Text（文字內容）；undefined 表示沒有這一列（方向標籤）。 */
  text?: { value: string; set(v: string): void };
  /** 方向標籤只有 Font、Auto Thickness、Color、Text Size。 */
  minimal?: boolean;
  /** Hyperlink 列（文字、文字框）。 */
  hyperlink?: boolean;
  /** Color 放在對齊之前（符號編輯器的欄位）或之後（KiCad 預設：之後）。 */
  colorBeforeJustify?: boolean;
}

/**
 * KiCad 的 Text Properties：Text、Font、Auto Thickness、Italic、Bold、Horizontal／Vertical Justification、
 * Color、(Hyperlink)、Text Size。`edit` 執行一次可復原的修改。
 */
export function textRows(node: SList, row: ReturnType<typeof rowMaker>, edit: (label: string, fn: () => void) => void, o: TextRowOptions = {}): Row[] {
  const effects = node.child('effects');
  const font = effects?.child('font');
  const size = font?.child('size');
  const textSize = size ? size.argNum(1) : 1.27;
  const justify = effects?.child('justify')?.atoms().map(atomStr) ?? [];
  const face = font?.text('face');
  const thickness = font?.num('thickness', 0) ?? 0;
  const flag = (name: string) => font?.flag(name) ?? false;
  const eff = (label: string, fn: (e: SList, f: SList) => void) =>
    edit(label, () => {
      const { e, f } = effectsOf(node);
      fn(e, f);
    });
  const setFlag = (name: 'bold' | 'italic', v: boolean) =>
    eff(`set ${name}`, (_e, f) => {
      if (v) f.set(name, [yesNo(true)], ['size', 'thickness', 'face']);
      else f.removeChild(name);
    });
  const rows: Row[] = [];
  if (o.text) rows.push(row('Text', 'text', o.text.value, (v) => o.text!.set(String(v))));
  rows.push(
    row('Font', 'choice', face ?? 'Default Font', (v) => eff('set font', (_e, f) => {
      if (v === 'Default Font') f.removeChild('face');
      else if (f.child('face')) f.set('face', [String(v)]);
      else f.items.splice(1, 0, list('face', String(v))); // KiCad 把 face 寫在 size 前面
    }), { choices: face ? ['Default Font', face] : ['Default Font'] }),
    row('Auto Thickness', 'bool', thickness === 0, (v) => eff('set thickness', (_e, f) => {
      // KiCad：取消自動時以目前字高算出筆寬（一般 1/8、粗體 1/5）
      if (v) f.removeChild('thickness');
      else f.set('thickness', [round6(textSize / (f.flag('bold') ? 5 : 8))], ['size', 'face']);
    })),
  );
  const colorRow = row('Color', 'color', colorOf(font), (v) => eff('set color', (_e, f) => {
    const c = colorNode(String(v));
    if (c.items.slice(1).every((x) => x === 0)) f.removeChild('color');
    else f.set('color', c.items.slice(1), ['size', 'thickness', 'bold', 'italic', 'face']);
  }));
  if (!o.minimal) {
    rows.push(row('Italic', 'bool', flag('italic'), (v) => setFlag('italic', !!v)), row('Bold', 'bool', flag('bold'), (v) => setFlag('bold', !!v)));
    if (o.colorBeforeJustify) rows.push(colorRow);
    rows.push(
      row('Horizontal Justification', 'choice', H_JUSTIFY.find(([, j]) => j && justify.includes(j))?.[0] ?? 'Center', (v) =>
        eff('set justification', (e) => setJustify(e, 'h', H_JUSTIFY.find(([n]) => n === v)?.[1] ?? '')), { choices: H_JUSTIFY.map(([n]) => n) }),
      row('Vertical Justification', 'choice', V_JUSTIFY.find(([, j]) => j && justify.includes(j))?.[0] ?? 'Center', (v) =>
        eff('set justification', (e) => setJustify(e, 'v', V_JUSTIFY.find(([n]) => n === v)?.[1] ?? '')), { choices: V_JUSTIFY.map(([n]) => n) }),
    );
  }
  if (o.minimal || !o.colorBeforeJustify) rows.push(colorRow);
  if (o.hyperlink) {
    rows.push(row('Hyperlink', 'text', effects?.text('href') ?? '', (v) => eff('set hyperlink', (e) => {
      if (v) e.set('href', [String(v)], ['font', 'justify']);
      else e.removeChild('href');
    })));
  }
  rows.push(row('Text Size', 'length', textSize, (v) => eff('set text size', (_e, f) => {
    const n = Math.max(0.001, Number(v));
    f.set('size', [round6(n), round6(n)]);
  })));
  return rows;
}

export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

// ───────────── 文字樣式（對話框用：一次讀出、只寫回改過的部分） ─────────────

export interface TextStyle {
  /** 字型名稱；'' 是 Default Font。 */
  face: string;
  bold: boolean;
  italic: boolean;
  /** 字高（mm）。 */
  size: number;
  h: 'Left' | 'Center' | 'Right';
  v: 'Top' | 'Center' | 'Bottom';
  /** `#rrggbbaa`；'' 是預設。 */
  color: string;
  href: string;
  /** 筆寬（mm）；0 是自動。 */
  thickness: number;
}

export function readTextStyle(node: SList): TextStyle {
  const effects = node.child('effects');
  const font = effects?.child('font');
  const size = font?.child('size');
  const justify = effects?.child('justify')?.atoms().map(atomStr) ?? [];
  return {
    face: font?.text('face') ?? '',
    bold: font?.flag('bold') ?? false,
    italic: font?.flag('italic') ?? false,
    size: size ? size.argNum(1) : 1.27,
    h: justify.includes('left') ? 'Left' : justify.includes('right') ? 'Right' : 'Center',
    v: justify.includes('top') ? 'Top' : justify.includes('bottom') ? 'Bottom' : 'Center',
    color: colorOf(font),
    href: effects?.text('href') ?? '',
    thickness: font?.num('thickness', 0) ?? 0,
  };
}

/** 只寫回 `p` 中與目前不同的部分（沒改的欄位保持檔案原樣）。 */
export function writeTextStyle(node: SList, p: Partial<TextStyle>): void {
  const cur = readTextStyle(node);
  const diff = (k: keyof TextStyle) => p[k] !== undefined && p[k] !== cur[k];
  if (!(Object.keys(p) as (keyof TextStyle)[]).some(diff)) return;
  const { e, f } = effectsOf(node);
  if (diff('face')) {
    if (!p.face) f.removeChild('face');
    else if (f.child('face')) f.set('face', [p.face]);
    else f.items.splice(1, 0, list('face', p.face));
  }
  if (diff('size')) f.set('size', [round6(p.size!), round6(p.size!)]);
  if (diff('thickness')) {
    if (!p.thickness) f.removeChild('thickness');
    else f.set('thickness', [round6(p.thickness)], ['size', 'face']);
  }
  for (const k of ['bold', 'italic'] as const) {
    if (!diff(k)) continue;
    if (p[k]) f.set(k, [yesNo(true)], ['size', 'thickness', 'face']);
    else f.removeChild(k);
  }
  if (diff('color')) {
    const c = colorNode(p.color!);
    if (c.items.slice(1).every((x) => x === 0)) f.removeChild('color');
    else f.set('color', c.items.slice(1), ['size', 'thickness', 'bold', 'italic', 'face']);
  }
  if (diff('h')) setJustify(e, 'h', { Left: 'left', Center: '', Right: 'right' }[p.h!]);
  if (diff('v')) setJustify(e, 'v', { Top: 'top', Center: '', Bottom: 'bottom' }[p.v!]);
  if (diff('href')) {
    if (p.href) e.set('href', [p.href], ['font', 'justify']);
    else e.removeChild('href');
  }
}
