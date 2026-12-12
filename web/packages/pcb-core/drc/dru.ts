// `.kicad_dru` 自訂規則的解析（15-F）：語法依 KiCad 手冊的 Custom Design Rules。
import { atomText, parse, type SList } from '@webos/eda-core';

export interface DruConstraint {
  type: string;
  min?: number;
  opt?: number;
  max?: number;
  /** 值帶時間單位（ps／fs，16-M）：length／skew 比的是延遲，min／opt／max 換成 ps。 */
  time?: boolean;
  /** disallow 的物件種類（track、via、pad…）。 */
  disallow?: string[];
}

export interface DruRule {
  name: string;
  /** outer／inner／層名；沒有就是全部層。 */
  layer?: string;
  condition: string;
  constraints: DruConstraint[];
  severity?: string;
  /** 在檔案中的順序（後面的優先）。 */
  index: number;
}

/** 長度值：`0.1mm`、`4mil`、`0.01in`、沒有單位是 mm；角度 `45deg` 取數字。 */
export function druValue(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const m = /^\s*(-?[0-9]*\.?[0-9]+(?:e-?[0-9]+)?)\s*(mm|mil|mils|in|um|nm|deg|ps|fs)?\s*$/i.exec(s);
  if (!m) return undefined;
  const v = Number(m[1]);
  switch ((m[2] ?? 'mm').toLowerCase()) {
    case 'mil':
    case 'mils':
      return v * 0.0254;
    case 'in':
      return v * 25.4;
    case 'um':
      return v / 1000;
    case 'nm':
      return v / 1e6;
    case 'fs':
      return v / 1000;
    default:
      return v;
  }
}

/** 長度類的約束（值要帶單位）。 */
const LENGTH_CONSTRAINTS = new Set([
  'clearance', 'courtyard_clearance', 'creepage', 'diff_pair_gap', 'diff_pair_uncoupled', 'edge_clearance', 'hole_clearance', 'hole_size',
  'hole_to_hole', 'length', 'physical_clearance', 'physical_hole_clearance', 'silk_clearance', 'skew', 'text_height', 'text_thickness',
  'thermal_relief_gap', 'thermal_spoke_width', 'track_width', 'annular_width', 'via_diameter', 'zone_connection', 'connection_width',
  'bridged_mask', 'solder_mask_expansion', 'solder_paste_abs_margin', 'min_resolved_spokes_width',
]);

/**
 * 規則檔能不能編譯；不能時回傳原因。KiCad 編譯失敗時 GUI 的 DRC 只顯示「DRC incomplete: could not compile custom design
 * rules.」（rec-pcb18 實驗板 edge），kicad-cli 則整個規則檔都不用（同一塊板的答案全是 Board Setup 的約束）。
 * 那塊板的規則是 `(constraint edge_clearance (min 1))`：長度沒有單位；其他實驗板（dp：`0.5mm`）正常。
 * 這裡只認得兩種失敗：括號不成對、長度約束的值沒有單位（KiCad 其他的編譯錯誤沒有量過）。
 */
export function druCompileError(text: string): string | null {
  const body = text
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  let root: SList;
  try {
    root = parse(`(dru ${body})`);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  for (const r of root.children('rule'))
    for (const c of r.children('constraint')) {
      const type = atomText(c.arg(0) as never) ?? '';
      if (!LENGTH_CONSTRAINTS.has(type)) continue;
      for (const k of ['min', 'opt', 'max']) {
        const v = c.child(k)?.argText(0);
        if (v !== undefined && /^\s*-?[0-9]*\.?[0-9]+(?:e-?[0-9]+)?\s*$/i.test(v)) return `Missing units for '${k}' in rule '${r.argText(0) ?? ''}'.`;
      }
    }
  return null;
}

/** Custom Rules 頁「Check rule syntax」的結果：連結的文字、後面的說明、連結跳到的位置（文字中的偏移）。 */
export interface DruProblem {
  message: string;
  suffix: string;
  offset: number;
}

/**
 * Board Setup › Custom Rules 的語法檢查。KiCad 的訊息（rec-pcb19 bad）：
 * 「ERROR: <連結>Missing units for '1'</連結> (must be mm, in, mil, deg, fs, or ps)」，沒有錯誤時「No errors found.」。
 * 認得的錯誤同 druCompileError（括號不成對、長度沒有單位）；括號的訊息是自己的寫法。
 */
export function druCheck(text: string): DruProblem | null {
  // 註解行換成等長的空白，位置才對得上
  const body = text
    .split('\n')
    .map((l) => (/^\s*#/.test(l) ? ' '.repeat(l.length) : l))
    .join('\n');
  let root: SList;
  try {
    root = parse(`(dru ${body})`);
  } catch (e) {
    const off = typeof (e as { offset?: number }).offset === 'number' ? Math.max(0, Math.min(text.length, (e as { offset: number }).offset - 5)) : 0;
    return { message: e instanceof Error ? e.message : String(e), suffix: '', offset: off };
  }
  for (const r of root.children('rule'))
    for (const c of r.children('constraint')) {
      const type = atomText(c.arg(0) as never) ?? '';
      if (!LENGTH_CONSTRAINTS.has(type)) continue;
      for (const k of ['min', 'opt', 'max']) {
        const v = c.child(k)?.argText(0);
        if (v === undefined || !/^\s*-?[0-9]*\.?[0-9]+(?:e-?[0-9]+)?\s*$/i.test(v)) continue;
        const name = r.argText(0) ?? '';
        const from = Math.max(0, text.indexOf(name));
        const m = new RegExp(`\\(${k}\\s+${v.replace(/[.]/g, '\\.')}\\s*\\)`).exec(text.slice(from));
        const offset = m ? from + m.index + m[0].indexOf(v, k.length + 1) : from;
        return { message: `Missing units for '${v}'`, suffix: '(must be mm, in, mil, deg, fs, or ps)', offset };
      }
    }
  return null;
}

/** 解析規則檔；`#` 開頭的行是註解。編譯不過（druCompileError）時整個檔案都不用，同 kicad-cli。 */
export function parseDru(text: string): DruRule[] {
  if (druCompileError(text)) return [];
  const body = text
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  let root: SList;
  try {
    root = parse(`(dru ${body})`);
  } catch {
    return [];
  }
  const out: DruRule[] = [];
  for (const r of root.children('rule')) {
    const constraints: DruConstraint[] = [];
    for (const c of r.children('constraint')) {
      const k: DruConstraint = { type: atomText(c.arg(0) as never) ?? '' };
      const raw = (h: string): string | undefined => c.child(h)?.argText(0) ?? (c.child(h)?.arg(0) !== undefined ? String(atomText(c.child(h)!.arg(0) as never)) : undefined);
      const v = (h: string): number | undefined => druValue(raw(h));
      if (['min', 'opt', 'max'].some((h) => /[0-9.]\s*[pf]s\s*$/i.test(raw(h) ?? ''))) k.time = true;
      k.min = v('min');
      k.opt = v('opt');
      k.max = v('max');
      if (k.type === 'disallow') k.disallow = c.atoms().slice(1).map((a) => atomText(a as never) ?? '');
      constraints.push(k);
    }
    out.push({ name: r.argText(0) ?? '', layer: r.text('layer'), condition: r.text('condition') ?? '', constraints, severity: r.text('severity'), index: out.length });
  }
  return out;
}
