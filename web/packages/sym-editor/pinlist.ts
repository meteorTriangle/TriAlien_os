// 腳位表文字（TSV／CSV／空白分隔，標題列可有可無）→ 結構化的腳位列。純函式，沒有 DOM 依賴。
import { PIN_STYLES, PIN_TYPES, type PinElectricalType, type PinGraphicStyle, type Side } from './types';

export type ColumnRole = 'number' | 'name' | 'type' | 'side' | 'unit' | 'style' | 'hidden' | 'alternates' | 'ignore';

export interface PinRow {
  number: string;
  name: string;
  type?: PinElectricalType;
  side?: Side;
  unit?: number;
  style?: PinGraphicStyle;
  hidden?: boolean;
  /** 替代功能名稱（型別同本名稱的腳）。 */
  alternates?: string[];
}

export interface PinListOptions {
  delimiter?: 'auto' | 'tab' | 'comma' | 'semicolon' | 'space';
  /** `auto`（預設）：由內容判斷第一列是不是標題。 */
  header?: boolean | 'auto';
  /** 手動指定欄位意義（長度可短於欄數；不足視為 ignore）。 */
  columns?: ColumnRole[];
  /** 列數上限，超過丟錯（防止貼上超大內容）。 */
  maxRows?: number;
}

export interface ParsedPinList {
  rows: PinRow[];
  columns: ColumnRole[];
  header: boolean;
  delimiter: 'tab' | 'comma' | 'semicolon' | 'space';
  warnings: string[];
}

const HEADER_WORDS: Record<Exclude<ColumnRole, 'ignore'>, string[]> = {
  number: ['number', 'num', 'no', 'no.', '#', 'pin', 'pin number', 'pin no', 'pin no.', 'pin#', 'pinnumber', 'pin_number', 'pad', 'ball', 'pin id', 'id', '編號', '腳號', '腳位', '腳位編號'],
  name: ['name', 'pin name', 'pin_name', 'pinname', 'signal', 'signal name', 'function', 'label', '名稱', '腳位名稱', '訊號'],
  type: ['type', 'pin type', 'pin_type', 'electrical type', 'electrical', 'etype', 'io', 'i/o', 'dir', 'direction', '類型', '電氣類型'],
  side: ['side', 'orientation', 'position', 'pos', 'edge', 'location', 'placement', '位置', '方向', '邊'],
  unit: ['unit', 'part', 'gate', 'block', 'group', '單元'],
  style: ['style', 'shape', 'graphic style', 'graphic', '樣式'],
  hidden: ['hide', 'hidden', 'invisible', '隱藏'],
  alternates: ['alt', 'alts', 'alternate', 'alternates', 'alternate function', 'alternate functions', 'af', 'functions', '替代功能'],
};

const TYPE_WORDS: Record<string, PinElectricalType> = {
  input: 'input', in: 'input', inp: 'input',
  output: 'output', out: 'output', outp: 'output',
  bidirectional: 'bidirectional', bidir: 'bidirectional', io: 'bidirectional', 'i/o': 'bidirectional', inout: 'bidirectional', 'in/out': 'bidirectional', bi: 'bidirectional',
  tri_state: 'tri_state', tristate: 'tri_state', 'tri-state': 'tri_state', '3-state': 'tri_state', '3state': 'tri_state', tri: 'tri_state', hiz: 'tri_state',
  passive: 'passive', pas: 'passive', pass: 'passive',
  free: 'free',
  unspecified: 'unspecified', unspec: 'unspecified', unknown: 'unspecified', '?': 'unspecified',
  power_in: 'power_in', 'power in': 'power_in', 'power input': 'power_in', 'power-in': 'power_in', power: 'power_in', pwr: 'power_in', supply: 'power_in', ground: 'power_in', gnd: 'power_in', vcc: 'power_in',
  power_out: 'power_out', 'power out': 'power_out', 'power output': 'power_out', 'power-out': 'power_out',
  open_collector: 'open_collector', 'open collector': 'open_collector', oc: 'open_collector', 'open drain': 'open_collector', od: 'open_collector', 'open-drain': 'open_collector',
  open_emitter: 'open_emitter', 'open emitter': 'open_emitter', oe: 'open_emitter',
  no_connect: 'no_connect', 'no connect': 'no_connect', nc: 'no_connect', 'n/c': 'no_connect', dnc: 'no_connect', 'no-connect': 'no_connect',
};
/** 只有單一字母的縮寫（只在整欄都像類型、且不像邊時才採用）。 */
const TYPE_LETTERS: Record<string, PinElectricalType> = { i: 'input', o: 'output', b: 'bidirectional', p: 'passive', t: 'tri_state', w: 'power_in' };

const SIDE_WORDS: Record<string, Side> = {
  left: 'left', west: 'left', w: 'left', l: 'left',
  right: 'right', east: 'right', e: 'right', r: 'right',
  top: 'top', up: 'top', north: 'top', n: 'top', t: 'top', u: 'top',
  bottom: 'bottom', down: 'bottom', south: 'bottom', s: 'bottom', b: 'bottom', d: 'bottom',
};
const SIDE_STRICT = new Set(['left', 'right', 'top', 'bottom', 'west', 'east', 'north', 'south', 'up', 'down']);

const STYLE_WORDS: Record<string, PinGraphicStyle> = {
  line: 'line', normal: 'line', plain: 'line',
  inverted: 'inverted', invert: 'inverted', inv: 'inverted', dot: 'inverted', bubble: 'inverted',
  clock: 'clock', clk: 'clock',
  inverted_clock: 'inverted_clock', 'inverted clock': 'inverted_clock', invclk: 'inverted_clock',
  input_low: 'input_low', 'input low': 'input_low', 'active low': 'input_low', low: 'input_low',
  clock_low: 'clock_low', 'clock low': 'clock_low',
  output_low: 'output_low', 'output low': 'output_low',
  edge_clock_high: 'edge_clock_high', 'edge clock high': 'edge_clock_high',
  non_logic: 'non_logic', 'non logic': 'non_logic', nonlogic: 'non_logic', x: 'non_logic',
};

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function normalizePinType(s: string, allowLetters = false): PinElectricalType | undefined {
  const k = norm(s);
  if ((PIN_TYPES as readonly string[]).includes(k)) return k as PinElectricalType;
  return TYPE_WORDS[k] ?? (allowLetters ? TYPE_LETTERS[k] : undefined);
}

export function normalizeSide(s: string): Side | undefined {
  return SIDE_WORDS[norm(s)];
}

export function normalizePinStyle(s: string): PinGraphicStyle | undefined {
  const k = norm(s);
  if ((PIN_STYLES as readonly string[]).includes(k)) return k as PinGraphicStyle;
  return STYLE_WORDS[k];
}

const truthy = (s: string): boolean => ['yes', 'y', 'true', '1', 'hide', 'hidden', 'x', '是', '隱藏'].includes(norm(s));

/** 單元欄位：整數，或 A–Z（A=1）。 */
export function parseUnitCell(s: string): number | undefined {
  const t = s.trim();
  if (/^\d{1,3}$/.test(t)) return Number(t);
  if (/^[A-Za-z]$/.test(t)) return t.toUpperCase().charCodeAt(0) - 64;
  return undefined;
}

/** 由名稱推測電氣類型（沒有類型欄時使用）。 */
export function inferPinType(name: string): PinElectricalType {
  const n = name.trim().toUpperCase();
  if (/^(N\.?C\.?|DNC|NC\d*|N\/C|RESERVED)$/.test(n)) return 'no_connect';
  if (/^(V?SS[A-Z0-9_]*|GND[A-Z0-9_]*|[ADP]GND[A-Z0-9_]*|VSS|EP|EPAD|VEE|0V)$/.test(n)) return 'power_in';
  if (/^(V(DD|CC|BAT|REF|CAP|BUS|IN|IO|CORE|LCD|DDA|DDUSB|SSA)|AVDD|AVCC|DVDD|DVCC|PVDD|VREF|VCAP|VBUS|VCORE|VIN|VIO|VBAT|VDD)[A-Z0-9_+\-.]*$/.test(n) || /^V[+-]$/.test(n)) return 'power_in';
  if (/^(~?\{?N?RST\}?|~?\{?RESET\}?|N?RESET|BOOT\d*|XTAL_?IN|OSC_?IN|OSC32_?IN|CLK_?IN|.*_IN)$/.test(n)) return 'input';
  if (/^(XTAL_?OUT|OSC_?OUT|OSC32_?OUT|CLK_?OUT|.*_OUT)$/.test(n)) return 'output';
  if (/^(P[A-Z]?\d|GPIO|IO\d|IO_|PORT|[A-Z]{1,2}\d+(\/|$))/.test(n)) return 'bidirectional';
  return 'passive';
}

/** 一行文字切成欄位；支援雙引號（含 `""` 跳脫）。 */
export function splitLine(line: string, delim: 'tab' | 'comma' | 'semicolon' | 'space'): string[] {
  if (delim === 'space') return line.trim().split(/\s+/).filter((c) => c !== '');
  const sep = delim === 'tab' ? '\t' : delim === 'comma' ? ',' : ';';
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"' && cur === '') q = true;
    else if (c === sep) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

function detectDelimiter(lines: string[]): 'tab' | 'comma' | 'semicolon' | 'space' {
  const head = lines.slice(0, 20);
  if (head.some((l) => l.includes('\t'))) return 'tab';
  const count = (ch: string): number => head.filter((l) => l.includes(ch)).length;
  if (count(',') >= Math.ceil(head.length / 2)) return 'comma';
  if (count(';') >= Math.ceil(head.length / 2)) return 'semicolon';
  return 'space';
}

function roleOfHeader(cell: string): ColumnRole | undefined {
  const k = norm(cell).replace(/[_*]/g, (c) => (c === '_' ? ' ' : ''));
  for (const [role, words] of Object.entries(HEADER_WORDS) as [Exclude<ColumnRole, 'ignore'>, string[]][]) if (words.includes(k)) return role;
  return undefined;
}

function detectRoles(rows: string[][], warnings: string[]): ColumnRole[] {
  const n = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const roles: (ColumnRole | undefined)[] = new Array(n).fill(undefined);
  const col = (i: number): string[] => rows.map((r) => r[i] ?? '').filter((c) => c !== '');
  const frac = (i: number, pred: (c: string) => boolean): number => {
    const c = col(i);
    return c.length === 0 ? 0 : c.filter(pred).length / c.length;
  };
  const find = (pred: (i: number) => boolean): number => {
    for (let i = 0; i < n; i++) if (roles[i] === undefined && pred(i)) return i;
    return -1;
  };
  const typeStrict = find((i) => i >= 1 && frac(i, (c) => normalizePinType(c) !== undefined) >= 0.8);
  if (typeStrict >= 0) roles[typeStrict] = 'type';
  const side = find((i) => i >= 1 && frac(i, (c) => normalizeSide(c) !== undefined) >= 0.8 && (col(i).some((c) => SIDE_STRICT.has(norm(c))) || col(i).every((c) => /^[lrtb]$/i.test(c.trim()))));
  if (side >= 0) roles[side] = 'side';
  if (typeStrict < 0) {
    const t = find((i) => i >= 1 && frac(i, (c) => normalizePinType(c, true) !== undefined) >= 0.8 && !col(i).every((c) => /^\d+$/.test(c)));
    if (t >= 0) roles[t] = 'type';
  }
  const style = find((i) => i >= 2 && frac(i, (c) => normalizePinStyle(c) !== undefined) >= 0.8 && col(i).some((c) => normalizePinStyle(c) !== 'line'));
  if (style >= 0) roles[style] = 'style';
  const rest: number[] = [];
  for (let i = 0; i < n; i++) if (roles[i] === undefined) rest.push(i);
  if (rest.length === 1) {
    roles[rest[0]!] = 'name';
    warnings.push('只有一個欄位：視為腳位名稱，編號由順序產生');
  } else if (rest.length >= 2) {
    let [a, b] = rest as [number, number];
    const allDigits = (i: number): boolean => col(i).length > 0 && col(i).every((c) => /^\d+$/.test(c));
    if (allDigits(b) && !allDigits(a)) [a, b] = [b, a];
    roles[a] = 'number';
    roles[b] = 'name';
    const extra = rest.filter((i) => i !== a && i !== b);
    const u = extra.find((i) => frac(i, (c) => parseUnitCell(c) !== undefined && (parseUnitCell(c) ?? 0) <= 64) === 1 && new Set(col(i)).size <= 26 && col(i).length > 0);
    if (u !== undefined) roles[u] = 'unit';
    for (const i of extra) if (roles[i] === undefined) warnings.push(`第 ${i + 1} 欄無法判斷意義，已忽略（可用標題列或手動指定欄位）`);
  }
  return roles.map((r) => r ?? 'ignore');
}

/** 解析貼上的腳位表。壞列會略過並放進 warnings，不會丟錯（超過 maxRows 例外）。 */
export function parsePinList(text: string, opts: PinListOptions = {}): ParsedPinList {
  const warnings: string[] = [];
  const maxRows = opts.maxRows ?? 20000;
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .filter((l) => l.trim() !== '' && !/^\s*(#\s|#$|\/\/)/.test(l));
  if (lines.length > maxRows + 1) throw new Error(`pin list too long (> ${maxRows} rows)`);
  const delimiter = !opts.delimiter || opts.delimiter === 'auto' ? detectDelimiter(lines) : opts.delimiter;
  const cells = lines.map((l) => splitLine(l, delimiter));
  let header = false;
  let roles: ColumnRole[] | undefined = opts.columns;
  if (cells.length > 0) {
    const first = cells[0]!;
    const recognized = first.map(roleOfHeader);
    const hits = recognized.filter((r) => r !== undefined).length;
    const looksHeader = hits >= 2 || (hits >= 1 && first.length >= 2 && !first.some((c) => /^\d+$/.test(c)));
    header = opts.header === undefined || opts.header === 'auto' ? looksHeader : opts.header;
    if (header) {
      if (!roles) {
        const seen = new Set<ColumnRole>();
        roles = recognized.map((r) => {
          if (r === undefined || seen.has(r)) return 'ignore';
          seen.add(r);
          return r;
        });
        if (!seen.has('number') && !seen.has('name')) roles = undefined;
      }
      cells.shift();
    }
  }
  const finalRoles = roles ?? detectRoles(cells, warnings);
  const at = (role: ColumnRole): number => finalRoles.indexOf(role);
  const [iNum, iName, iType, iSide, iUnit, iStyle, iHide, iAlt] = (['number', 'name', 'type', 'side', 'unit', 'style', 'hidden', 'alternates'] as const).map(at) as [number, number, number, number, number, number, number, number];
  const rows: PinRow[] = [];
  let auto = 0;
  cells.forEach((r, k) => {
    const lineNo = k + 1 + (header ? 1 : 0);
    const get = (i: number): string => (i >= 0 ? (r[i] ?? '').trim() : '');
    let number = get(iNum);
    const name = get(iName);
    if (number === '') {
      if (iNum >= 0 || name === '') {
        warnings.push(`第 ${lineNo} 列沒有腳位編號，已略過`);
        return;
      }
      number = String(++auto);
    }
    const row: PinRow = { number, name };
    const t = get(iType);
    if (t !== '') {
      const v = normalizePinType(t, true);
      if (v) row.type = v;
      else warnings.push(`第 ${lineNo} 列的電氣類型「${t}」無法辨識，改由名稱推測`);
    }
    const sd = get(iSide);
    if (sd !== '') {
      const v = normalizeSide(sd);
      if (v) row.side = v;
      else warnings.push(`第 ${lineNo} 列的邊「${sd}」無法辨識，將自動配置`);
    }
    const un = get(iUnit);
    if (un !== '') {
      const v = parseUnitCell(un);
      if (v !== undefined && v >= 1) row.unit = v;
      else warnings.push(`第 ${lineNo} 列的單元「${un}」無法辨識`);
    }
    const st = get(iStyle);
    if (st !== '') {
      const v = normalizePinStyle(st);
      if (v) row.style = v;
    }
    if (iHide >= 0 && truthy(get(iHide))) row.hidden = true;
    const alt = get(iAlt);
    if (alt !== '') row.alternates = alt.split(/[|;,]/).map((a) => a.trim()).filter((a) => a !== '');
    rows.push(row);
  });
  return { rows, columns: finalRoles, header, delimiter, warnings };
}

function csvCell(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 【v10】將腳位清單匯出為 KiCad 相容的 CSV 腳位表（含標題列，可由 parsePinList 往返匯入）。 */
export function exportPinsCsv(rows: readonly PinRow[]): string {
  const header = ['Number', 'Name', 'Type', 'Side', 'Unit', 'Style', 'Hidden', 'Alternates'].join(',');
  const body = rows.map((r) =>
    [
      r.number,
      r.name,
      r.type ?? 'passive',
      r.side ?? 'left',
      String(r.unit ?? 1),
      r.style ?? 'line',
      r.hidden ? 'yes' : 'no',
      (r.alternates ?? []).join('|'),
    ]
      .map(csvCell)
      .join(','),
  );
  return `${[header, ...body].join('\n')}\n`;
}

