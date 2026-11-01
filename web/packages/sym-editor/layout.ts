// 腳位列 → 符號的自動配置：每邊分組、分單元、間距對齊 1.27／2.54 mm 格點、本體矩形自動算大小。純函式。
import { inferPinType, type PinRow } from './pinlist';
import { SIDE_ANGLE, type PinElectricalType, type PinGraphicStyle, type Side, type SymFillKind, type Vec2 } from './types';

export interface LayoutOptions {
  /** 腳間距；預設 2.54（100 mil）。可用 1.27（50 mil，較密）。 */
  spacing?: number;
  pinLength?: number;
  /** 沒有單元欄時，超過這個腳數就自動切成多個單元（平均分配）。 */
  maxPinsPerUnit?: number;
  /** 沒有單元欄時，把電源腳（power_in／power_out）另放一個單元（排在最後）。 */
  powerUnit?: boolean;
  powerUnitName?: string;
  /** 每邊的排序：input＝照貼上順序（預設）、number＝依編號自然排序、name＝依名稱。 */
  sort?: 'input' | 'number' | 'name';
  nameSize?: number;
  numberSize?: number;
  /** 估計的文字寬度（mm／字元），用來決定本體寬度；1.27 mm 字約 1.0。 */
  charWidth?: number;
  pinNamesOffset?: number;
  bodyStroke?: number;
  bodyFill?: SymFillKind;
}

export interface LaidOutPin {
  number: string;
  name: string;
  type: PinElectricalType;
  style: PinGraphicStyle;
  side: Side;
  at: Vec2;
  angle: number;
  length: number;
  hidden: boolean;
  alternates: { name: string; type: PinElectricalType; style: PinGraphicStyle }[];
  nameSize: number;
  numberSize: number;
}

export interface UnitLayout {
  unit: number;
  name?: string;
  pins: LaidOutPin[];
  /** 本體矩形（start＝左下、end＝右上）。 */
  rect: { start: Vec2; end: Vec2 };
}

export interface LayoutResult {
  units: UnitLayout[];
  /** 建議的 Reference／Value 欄位位置（第一個單元的上緣）。 */
  referenceAt: Vec2;
  valueAt: Vec2;
  warnings: string[];
}

export const naturalCompare = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

const GROUND = /^(V?SS[A-Z0-9_]*|[ADP]?GND[A-Z0-9_]*|VEE|EP|EPAD|0V)$/i;
const isPower = (t: PinElectricalType): boolean => t === 'power_in' || t === 'power_out';
const roundUpTo = (v: number, step: number): number => Math.ceil(v / step - 1e-9) * step;
const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** 沒有指定邊時：電源上／地下、輸入左、輸出右，其餘雙向等腳左右平均分配（維持原順序）。 */
function assignSides(rows: { row: PinRow; type: PinElectricalType }[]): Map<PinRow, Side> {
  const out = new Map<PinRow, Side>();
  const rest: PinRow[] = [];
  let left = 0;
  let right = 0;
  for (const { row, type } of rows) {
    if (row.side) {
      out.set(row, row.side);
      if (row.side === 'left') left++;
      if (row.side === 'right') right++;
    } else if (isPower(type)) out.set(row, type === 'power_in' && GROUND.test(row.name.trim()) ? 'bottom' : 'top');
    else if (type === 'input' || type === 'no_connect') {
      out.set(row, 'left');
      left++;
    } else if (type === 'output') {
      out.set(row, 'right');
      right++;
    } else rest.push(row);
  }
  const toLeft = Math.max(0, Math.min(rest.length, Math.round((rest.length + right - left) / 2)));
  rest.forEach((row, i) => out.set(row, i < toLeft ? 'left' : 'right'));
  return out;
}

/** 決定每列所屬的單元：明確的單元欄優先；其餘依 maxPinsPerUnit／powerUnit 自動分配，否則全部放單元 1。 */
function assignUnits(rows: { row: PinRow; type: PinElectricalType }[], opts: LayoutOptions): { unitOf: Map<PinRow, number>; unitNames: Map<number, string> } {
  const unitOf = new Map<PinRow, number>();
  const unitNames = new Map<number, string>();
  const free = rows.filter((r) => r.row.unit === undefined);
  for (const r of rows) if (r.row.unit !== undefined) unitOf.set(r.row, r.row.unit);
  const maxExplicit = Math.max(0, ...rows.map((r) => r.row.unit ?? 0));
  let list = free;
  let powerRows: typeof free = [];
  if (opts.powerUnit) {
    powerRows = free.filter((r) => isPower(r.type));
    list = free.filter((r) => !isPower(r.type));
  }
  const max = opts.maxPinsPerUnit && opts.maxPinsPerUnit > 0 ? opts.maxPinsPerUnit : Infinity;
  const chunks = Math.max(1, Math.ceil(list.length / max));
  const size = Math.max(1, Math.ceil(list.length / chunks));
  // 自動分配從單元 1 開始；與明確指定的單元重疊時併入該單元
  list.forEach((r, i) => unitOf.set(r.row, 1 + Math.floor(i / size)));
  if (powerRows.length > 0) {
    const pu = Math.max(maxExplicit, chunks) + 1;
    for (const r of powerRows) unitOf.set(r.row, pu);
    unitNames.set(pu, opts.powerUnitName ?? 'PWR');
  }
  return { unitOf, unitNames };
}

export function layoutPins(input: readonly PinRow[], opts: LayoutOptions = {}): LayoutResult {
  const warnings: string[] = [];
  const s = opts.spacing ?? 2.54;
  const len = opts.pinLength ?? 2.54;
  const cw = opts.charWidth ?? 1.0;
  const off = opts.pinNamesOffset ?? 0.508;
  const nameSize = opts.nameSize ?? 1.27;
  const numberSize = opts.numberSize ?? 1.27;
  if (s <= 0) throw new Error('spacing must be positive');
  const rows = input.map((row) => ({ row, type: row.type ?? inferPinType(row.name) }));
  const seen = new Map<string, number>();
  for (const { row } of rows) seen.set(`${row.unit ?? 0}:${row.number}`, (seen.get(`${row.unit ?? 0}:${row.number}`) ?? 0) + 1);
  for (const [k, n] of seen) if (n > 1) warnings.push(`腳位編號 ${k.split(':')[1]} 重複 ${n} 次`);

  const { unitOf, unitNames } = assignUnits(rows, opts);
  const unitNumbers = [...new Set(unitOf.values())].sort((a, b) => a - b);
  const units: UnitLayout[] = [];
  for (const u of unitNumbers) {
    const inUnit = rows.filter((r) => unitOf.get(r.row) === u);
    const sides = assignSides(inUnit);
    const bySide: Record<Side, typeof inUnit> = { left: [], right: [], top: [], bottom: [] };
    for (const r of inUnit) bySide[sides.get(r.row)!].push(r);
    if (opts.sort === 'number') for (const k of Object.keys(bySide) as Side[]) bySide[k].sort((a, b) => naturalCompare(a.row.number, b.row.number));
    if (opts.sort === 'name') for (const k of Object.keys(bySide) as Side[]) bySide[k].sort((a, b) => naturalCompare(a.row.name, b.row.name) || naturalCompare(a.row.number, b.row.number));
    const maxChars = (side: Side): number => bySide[side].reduce((m, r) => Math.max(m, r.row.name.length), 0);
    const rowsN = Math.max(bySide.left.length, bySide.right.length);
    const colsN = Math.max(bySide.top.length, bySide.bottom.length);
    const minW = (maxChars('left') + maxChars('right')) * cw + 2 * off + 2 * s;
    const minH = (maxChars('top') + maxChars('bottom')) * cw + 2 * off + 2 * s;
    // 半寬／半高取 s 的整數倍，且每邊從角落往內留一格，腳就一定落在格點上
    const halfW = (roundUpTo(Math.max((colsN + 1) * s, minW, 4 * s), 2 * s)) / 2;
    const halfH = (roundUpTo(Math.max((rowsN + 1) * s, minH, 4 * s), 2 * s)) / 2;
    const pins: LaidOutPin[] = [];
    const place = (side: Side, list: typeof inUnit): void => {
      list.forEach(({ row, type }, i) => {
        let at: Vec2;
        if (side === 'left') at = { x: -(halfW + len), y: halfH - s * (i + 1) };
        else if (side === 'right') at = { x: halfW + len, y: halfH - s * (i + 1) };
        else if (side === 'top') at = { x: -halfW + s * (i + 1), y: halfH + len };
        else at = { x: -halfW + s * (i + 1), y: -(halfH + len) };
        pins.push({
          number: row.number,
          name: row.name,
          type,
          style: row.style ?? 'line',
          side,
          at: { x: r6(at.x), y: r6(at.y) },
          angle: SIDE_ANGLE[side],
          length: len,
          hidden: !!row.hidden,
          alternates: (row.alternates ?? []).map((name) => ({ name, type, style: 'line' as PinGraphicStyle })),
          nameSize,
          numberSize,
        });
      });
    };
    for (const side of ['left', 'right', 'top', 'bottom'] as Side[]) place(side, bySide[side]);
    units.push({ unit: u, name: unitNames.get(u), pins, rect: { start: { x: -halfW, y: -halfH }, end: { x: halfW, y: halfH } } });
  }
  const top = units[0] ? Math.max(...units[0].pins.filter((p) => p.side === 'top').map((p) => p.at.y), units[0].rect.end.y) : 2.54;
  const x0 = units[0] ? units[0].rect.start.x : 0;
  const x1 = units[0] ? units[0].rect.end.x : 0;
  return { units, referenceAt: { x: r6(x0), y: r6(top + 1.27) }, valueAt: { x: r6(Math.max(x0, x1 - 5.08)), y: r6(top + 1.27) }, warnings };
}
