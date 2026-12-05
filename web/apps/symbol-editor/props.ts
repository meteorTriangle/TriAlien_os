// 符號編輯器的 Properties 面板內容（KiCad 10.0.8 的 Symbol Editor）：沒有選取時是符號本身（Symbol），
// 選取時是 Pin、Graphic（矩形、圓、弧、多邊形）、Text、Text Box。欄位與順序照 KiCad 的截圖。不依賴 DOM。
//
// KiCad 內部的 Y 軸朝下：庫檔（Y 朝上）的座標在面板上顯示為 -y（矩形 (start -2.54 2.54) 顯示 Start Y -100 mils），
// 弧的起點、終點也因此對調。
import { SList, Sym, sym, type Vec2 } from '@webos/eda-core';
import type { PropGroup } from '@webos/kicad-ui';
import type { GraphicSpec, ItemInfo, PinElectricalType, PinGraphicStyle, SymbolEditor } from '@webos/sym-editor';
import { colorNode, colorOf, mergeRowGroups, roRow as ro, round6, rowMaker, strokeRows, textRows, type Row, type RowGroup } from '../shared/kicad-props';

export interface SymPropContext {
  e: SymbolEditor;
  /** 目前的符號。 */
  name: string;
  /** 修改之後通知（重畫、更新面板）。 */
  changed(): void;
}

/** KiCad 面板標題列的物件種類。 */
export function itemTitle(i: ItemInfo): string {
  if (i.kind === 'pin') return 'Pin';
  if (i.kind === 'textbox') return 'Text Box';
  return i.graphic.kind === 'text' ? 'Text' : 'Graphic';
}

/** 面板的標題與分組：沒有選取＝符號本身；多選＝每個物件都有的欄位。 */
export function symSelectionProps(sel: readonly ItemInfo[], ctx: SymPropContext): { title: string; groups: PropGroup[] } {
  if (sel.length === 0) return ctx.name && ctx.e.has(ctx.name) ? { title: 'Symbol', groups: symbolGroups(ctx) } : { title: 'No objects selected', groups: [] };
  if (sel.length === 1) return { title: itemTitle(sel[0]!), groups: itemGroups(sel[0]!, ctx, ctx.changed) };
  return {
    title: `${sel.length} objects selected`,
    groups: mergeRowGroups(sel.map((i) => itemGroups(i, ctx, () => undefined)), (name, fn) => ctx.e.history.transaction(name, fn), ctx.changed),
  };
}

// ───────────── 符號本身 ─────────────

const DEFAULT_PIN_NAME_OFFSET = 0.508;

function symbolGroups(ctx: SymPropContext): RowGroup[] {
  const { e, name } = ctx;
  const row = rowMaker(ctx.changed);
  const p = e.props(name);
  const field = (f: string) => e.field(name, f)?.value ?? '';
  const fieldRow = (label: string, f = label) => row(label, 'text', field(f), (v) => e.setField(name, f, String(v)));
  const units = e.unitCount(name);
  return [
    { name: 'Fields', rows: [fieldRow('Reference'), fieldRow('Value'), fieldRow('Footprint'), fieldRow('Datasheet'), fieldRow('Keywords', 'ki_keywords')] },
    {
      name: 'Symbol Definition',
      rows: [
        row('Define as Power Symbol', 'bool', p.power !== 'none', (v) => e.setPower(name, v ? (p.power === 'local' ? 'local' : 'global') : 'none')),
        row('Define as Local Power Symbol', 'bool', p.power === 'local', (v) => e.setPower(name, v ? 'local' : p.power === 'none' ? 'none' : 'global')),
      ],
    },
    {
      name: 'Pin Display',
      rows: [
        row('Show Pin Number', 'bool', !p.pinNumbersHidden, (v) => e.setPinNumbersHidden(name, !v)),
        row('Show Pin Name', 'bool', !p.pinNamesHidden, (v) => e.setPinNames(name, { hidden: !v })),
        row('Pin Name Position Offset', 'length', p.pinNamesOffset, (v) => e.setPinNames(name, { offset: round6(Math.max(0, Number(v))) })),
        // KiCad：偏移為 0 時腳位名稱放在腳位上方（外面）
        row('Place Pin Names Inside', 'bool', p.pinNamesOffset > 0, (v) => e.setPinNames(name, { offset: v ? DEFAULT_PIN_NAME_OFFSET : 0 })),
      ],
    },
    {
      name: 'Attributes',
      rows: [
        row('Exclude from Simulation', 'bool', p.excludeFromSim, (v) => e.setFlags(name, { excludeFromSim: !!v })),
        row('Exclude from Board', 'bool', !p.onBoard, (v) => e.setFlags(name, { onBoard: !v })),
        row('Exclude from Bill of Materials', 'bool', !p.inBom, (v) => e.setFlags(name, { inBom: !v })),
        row('Exclude from Position Files', 'bool', !p.inPosFiles, (v) => e.setFlags(name, { inPosFiles: !v })),
      ],
    },
    {
      name: 'Units and Body Styles',
      rows: [
        row('Number of Symbol Units', 'int', units, (v) => setUnitCount(e, name, Math.max(1, Math.min(64, Math.round(Number(v)))))),
        ro('Units are Interchangeable', 'bool', true),
      ],
    },
  ];
}

/** KiCad 的 Number of Symbol Units：增加空白單元或刪掉最後的單元（一個復原步驟）。 */
function setUnitCount(e: SymbolEditor, name: string, n: number): void {
  e.history.transaction('set unit count', () => {
    while (e.unitCount(name) < n) e.addUnit(name);
    while (e.unitCount(name) > n) e.removeUnit(name, e.unitCount(name));
  });
}

// ───────────── 項目 ─────────────

/** 電氣類型：檔案 ↔ KiCad 面板文字。 */
export const PIN_TYPE_NAMES: readonly [PinElectricalType, string][] = [
  ['input', 'Input'],
  ['output', 'Output'],
  ['bidirectional', 'Bidirectional'],
  ['tri_state', 'Tri-state'],
  ['passive', 'Passive'],
  ['free', 'Free'],
  ['unspecified', 'Unspecified'],
  ['power_in', 'Power input'],
  ['power_out', 'Power output'],
  ['open_collector', 'Open collector'],
  ['open_emitter', 'Open emitter'],
  ['no_connect', 'Unconnected'],
];

export const PIN_STYLE_NAMES: readonly [PinGraphicStyle, string][] = [
  ['line', 'Line'],
  ['inverted', 'Inverted'],
  ['clock', 'Clock'],
  ['inverted_clock', 'Inverted clock'],
  ['input_low', 'Input low'],
  ['clock_low', 'Clock low'],
  ['output_low', 'Output low'],
  ['edge_clock_high', 'Falling edge clock'],
  ['non_logic', 'NonLogic'],
];

/** 腳位方向：檔案的角度（Y 朝上）↔ KiCad 面板文字（腳從連接點往哪個方向延伸）。 */
const PIN_ORIENTATIONS: readonly [number, string][] = [
  [0, 'Right'],
  [180, 'Left'],
  [90, 'Up'],
  [270, 'Down'],
];

const isPrivate = (node: SList) => node.items.some((x, i) => i > 0 && x instanceof Sym && x.text === 'private');
const nameOf = <T extends string>(list: readonly [T, string][], v: T) => list.find(([k]) => k === v)?.[1] ?? v;
const keyOf = <T extends string>(list: readonly [T, string][], label: string) => list.find(([, n]) => n === label)?.[0];

function itemGroups(i: ItemInfo, ctx: SymPropContext, changed: () => void): RowGroup[] {
  const { e } = ctx;
  const row = rowMaker(changed);
  const edit = (label: string, fn: () => void) => e.editItem(i.ref, label, () => fn());
  const privateRow = ro('Private', 'bool', isPrivate(i.node));
  if (i.kind === 'pin') {
    const p = i.pin;
    const upd = (patch: Parameters<SymbolEditor['updatePin']>[1]) => e.updatePin(i.ref, patch);
    const angle = ((Math.round(p.angle) % 360) + 360) % 360;
    return [
      {
        name: 'Basic Properties',
        rows: [
          privateRow,
          row('Pin Name', 'text', p.name, (v) => upd({ name: String(v) })),
          row('Pin Number', 'text', p.number, (v) => upd({ number: String(v) })),
          row('Electrical Type', 'choice', nameOf(PIN_TYPE_NAMES, p.type), (v) => upd({ type: keyOf(PIN_TYPE_NAMES, String(v)) ?? p.type }), { choices: PIN_TYPE_NAMES.map(([, n]) => n) }),
          row('Graphic Style', 'choice', nameOf(PIN_STYLE_NAMES, p.style), (v) => upd({ style: keyOf(PIN_STYLE_NAMES, String(v)) ?? p.style }), { choices: PIN_STYLE_NAMES.map(([, n]) => n) }),
          row('Position X', 'length', p.at.x, (v) => upd({ at: { x: Number(v), y: p.at.y } })),
          row('Position Y', 'length', -p.at.y, (v) => upd({ at: { x: p.at.x, y: -Number(v) } })),
          row('Orientation', 'choice', PIN_ORIENTATIONS.find(([a]) => a === angle)?.[1] ?? String(angle), (v) => upd({ angle: PIN_ORIENTATIONS.find(([, n]) => n === v)?.[0] ?? p.angle }), { choices: PIN_ORIENTATIONS.map(([, n]) => n) }),
          row('Length', 'length', p.length, (v) => upd({ length: Math.max(0, Number(v)) })),
          row('Name Text Size', 'length', p.nameSize, (v) => upd({ nameSize: Math.max(0.001, Number(v)) })),
          row('Number Text Size', 'length', p.numberSize, (v) => upd({ numberSize: Math.max(0.001, Number(v)) })),
          row('Visible', 'bool', !p.hidden, (v) => upd({ hidden: !v })),
        ],
      },
    ];
  }
  if (i.kind === 'textbox') {
    const m = i.node.child('margins');
    const margin = (k: number) => (m ? m.argNum(k) : 0.9525);
    const setMargin = (k: number, v: number) =>
      edit('set margins', () => {
        const cur = [0, 1, 2, 3].map(margin);
        cur[k] = round6(Math.max(0, v));
        i.node.set('margins', cur, ['size', 'at']);
      });
    return [
      { name: 'Basic Properties', rows: [privateRow] },
      { name: 'Margins', rows: ['Margin Left', 'Margin Top', 'Margin Right', 'Margin Bottom'].map((n, k) => row(n, 'length', margin(k), (v) => setMargin(k, Number(v)))) },
      { name: 'Text Properties', rows: textRows(i.node, row, edit, { text: { value: i.text, set: (v) => edit('edit text', () => void (i.node.items[1] = v)) }, hyperlink: true }) },
    ];
  }
  const g = i.graphic;
  const upd = (patch: Parameters<SymbolEditor['updateGraphic']>[1]) => e.updateGraphic(i.ref, patch);
  if (g.kind === 'text') {
    return [
      { name: 'Basic Properties', rows: [privateRow] },
      { name: 'Text Properties', rows: textRows(i.node, row, edit, { text: { value: g.text, set: (v) => upd({ text: v }) }, hyperlink: true }) },
    ];
  }
  return [
    { name: 'Basic Properties', rows: [privateRow] },
    { name: 'Shape Properties', rows: shapeRows(g, i, row, edit, upd) },
  ];
}

const SHAPE_NAMES: Record<string, string> = { rectangle: 'Rectangle', circle: 'Circle', arc: 'Arc', polyline: 'Polygon', line: 'Polygon', bezier: 'Bezier' };

/** 填色樣式：檔案的 `(fill (type …))` ↔ KiCad 的 Fill／Fill Mode。 */
const FILL_MODES: readonly [string, string][] = [
  ['none', 'None'],
  ['outline', 'Body outline color'],
  ['background', 'Body background color'],
  ['color', 'Fill color'],
];
const HATCH: Record<string, string> = { hatch: 'Hatch', reverse_hatch: 'Reverse Hatch', cross_hatch: 'Cross-hatch' };

function shapeRows(
  g: Exclude<GraphicSpec, { kind: 'text' }>,
  i: ItemInfo,
  row: ReturnType<typeof rowMaker>,
  edit: (label: string, fn: () => void) => void,
  upd: (patch: Parameters<SymbolEditor['updateGraphic']>[1]) => void,
): Row[] {
  const node = i.node;
  const len = (name: string, v: number, set: (v: number) => void) => row(name, 'length', v, (x) => set(Number(x)));
  const rows: Row[] = [ro('Shape', 'text', SHAPE_NAMES[g.kind] ?? g.kind)];
  const flip = (p: Vec2): Vec2 => ({ x: p.x, y: -p.y });
  if (g.kind === 'rectangle') {
    const s = flip(g.start);
    const en = flip(g.end);
    const setS = (p: Vec2) => upd({ start: flip(p) });
    const setE = (p: Vec2) => upd({ end: flip(p) });
    const sx = Math.sign(en.x - s.x) || 1;
    const sy = Math.sign(en.y - s.y) || 1;
    rows.push(
      len('Start X', s.x, (v) => setS({ x: v, y: s.y })),
      len('Start Y', s.y, (v) => setS({ x: s.x, y: v })),
      len('End X', en.x, (v) => setE({ x: v, y: en.y })),
      len('End Y', en.y, (v) => setE({ x: en.x, y: v })),
      len('Width', Math.abs(en.x - s.x), (v) => setE({ x: s.x + sx * Math.abs(v), y: en.y })),
      len('Height', Math.abs(en.y - s.y), (v) => setE({ x: en.x, y: s.y + sy * Math.abs(v) })),
      ro('Corner Radius', 'length', node.num('radius', 0)),
    );
  } else if (g.kind === 'circle') {
    const c = flip(g.center);
    rows.push(
      len('Center X', c.x, (v) => upd({ center: flip({ x: v, y: c.y }) })),
      len('Center Y', c.y, (v) => upd({ center: flip({ x: c.x, y: v }) })),
      len('Radius', g.radius, (v) => upd({ radius: Math.max(0.001, v) })),
    );
  } else if (g.kind === 'arc') {
    // Y 軸翻轉後弧的方向相反：KiCad 的起點是檔案的終點
    const s = flip(g.end);
    const en = flip(g.start);
    rows.push(
      len('Start X', s.x, (v) => upd({ end: flip({ x: v, y: s.y }) })),
      len('Start Y', s.y, (v) => upd({ end: flip({ x: s.x, y: v }) })),
      len('End X', en.x, (v) => upd({ start: flip({ x: v, y: en.y }) })),
      len('End Y', en.y, (v) => upd({ start: flip({ x: en.x, y: v }) })),
    );
  }
  rows.push(...strokeRows(node, row, edit, { styleName: 'Line Style', colorName: 'Line Color', order: 'width-first', defaultStyle: 'Solid' }));
  const fill = node.child('fill');
  const type = fill?.text('type') ?? 'none';
  if (g.kind === 'arc') {
    const sweep = arcSweep(g.start, g.mid, g.end);
    rows.push(row('Angle', 'angle', sweep, (v) => upd(arcWithSweep(g.start, g.mid, g.end, Number(v)))));
  } else {
    const fillText = type === 'none' ? 'None' : (HATCH[type] ?? 'Solid');
    rows.push(
      row('Fill', 'choice', fillText, (v) => edit('set fill', () => setFill(node, v === 'None' ? 'none' : v === 'Solid' ? (type === 'none' || HATCH[type] ? 'outline' : type) : (Object.keys(HATCH).find((k) => HATCH[k] === v) ?? 'none'))), {
        choices: ['None', 'Solid', ...(HATCH[type] ? [HATCH[type]!] : [])],
      }),
      row('Fill Color', 'color', colorOf(fill), (v) => edit('set fill color', () => {
        setFill(node, 'color');
        node.child('fill')!.set('color', colorNode(String(v)).items.slice(1), ['type']);
      })),
    );
  }
  rows.push(row('Fill Mode', 'choice', FILL_MODES.find(([k]) => k === type)?.[1] ?? 'None', (v) => edit('set fill mode', () => setFill(node, FILL_MODES.find(([, n]) => n === v)?.[0] ?? 'none')), { choices: FILL_MODES.map(([, n]) => n) }));
  return rows;
}

function setFill(node: SList, type: string): void {
  const f = node.child('fill') ?? node.set('fill', [], ['stroke']);
  f.set('type', [sym(type)]);
}

/** 弧的掃過角度（度，0–360；KiCad 面板顯示正值）。 */
export function arcSweep(s: Vec2, m: Vec2, e: Vec2): number {
  const c = circleCenter(s, m, e);
  if (!c) return 0;
  const a = (p: Vec2) => Math.atan2(p.y - c.y, p.x - c.x);
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const total = norm(a(e) - a(s));
  // 中點在起點到終點的逆時針路徑上＝逆時針弧
  const ccw = norm(a(m) - a(s)) <= total;
  return round6(((ccw ? total : 2 * Math.PI - total) * 180) / Math.PI);
}

/** 改變弧的角度：起點與圓心不變，終點與中點沿原方向重算。 */
function arcWithSweep(s: Vec2, m: Vec2, e: Vec2, deg: number): { mid: Vec2; end: Vec2 } {
  const c = circleCenter(s, m, e);
  const d = Math.max(0.01, Math.min(359.99, Math.abs(deg)));
  if (!c) return { mid: m, end: e };
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const a0 = Math.atan2(s.y - c.y, s.x - c.x);
  const ccw = norm(Math.atan2(m.y - c.y, m.x - c.x) - a0) <= norm(Math.atan2(e.y - c.y, e.x - c.x) - a0);
  const r = Math.hypot(s.x - c.x, s.y - c.y);
  const at = (t: number): Vec2 => ({ x: round6(c.x + r * Math.cos(a0 + (ccw ? t : -t))), y: round6(c.y + r * Math.sin(a0 + (ccw ? t : -t))) });
  const rad = (d * Math.PI) / 180;
  return { mid: at(rad / 2), end: at(rad) };
}

function circleCenter(a: Vec2, b: Vec2, c: Vec2): Vec2 | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const sq = (p: Vec2) => p.x * p.x + p.y * p.y;
  return {
    x: (sq(a) * (b.y - c.y) + sq(b) * (c.y - a.y) + sq(c) * (a.y - b.y)) / d,
    y: (sq(a) * (c.x - b.x) + sq(b) * (a.x - c.x) + sq(c) * (b.x - a.x)) / d,
  };
}
