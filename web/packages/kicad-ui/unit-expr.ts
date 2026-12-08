// KiCad 數值欄位（UNIT_BINDER）的算式與顯示。行為取自 KiCad 10.0.8 實測（scripts/kicad10-ui/dialogs/behave.sh，D12A-41）：
// - 離開欄位或按 Enter 時計算；支援 + - * / 與括號、正負號，小數點可以用 . 或 ,（`1,5` → 1.5）。
// - 數字後面可以接單位 mm、mil、in、"（中間可以有空格），沒有單位的數字用目前單位；結果以目前單位顯示，不帶單位文字。
// - 不接受的寫法（`2^3`、`1e2`、`mils`、`th`、`sqrt(4)`、`50%`、除以 0、`1.5.2`）原樣保留，數值視為無效。
// - 結果最多 10 位有效數字（`0.5mm` 在 mils 下 → `19.68503937`）。
import type { LengthUnits } from './property-grid';

/** 每單位多少 mm。 */
export const MM_PER: Record<LengthUnits, number> = { mm: 1, mils: 0.0254, in: 25.4 };

/** 欄位旁邊的單位文字（KiCad：mils、mm、in）。 */
export const UNIT_LABEL: Record<LengthUnits, string> = { mm: 'mm', mils: 'mils', in: 'in' };

const SUFFIX: Record<string, LengthUnits> = { mm: 'mm', mil: 'mils', in: 'in', '"': 'in' };

/**
 * 計算 KiCad 數值欄位的算式。`units` 是欄位目前的單位（沒有單位的數字用它）；`length` 為 false 時（角度、數量）不接受單位。
 * 回傳以 `units` 表示的值；無法計算時 null。
 */
export function evalExpr(text: string, units: LengthUnits, length = true): number | null {
  const src = text;
  let i = 0;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i]!)) i++;
  };
  const fail = (): never => {
    throw new SyntaxError(src);
  };
  const number = (): number => {
    ws();
    const m = /^(\d+(?:[.,]\d*)?|[.,]\d+)/.exec(src.slice(i));
    if (!m) fail();
    i += m![0].length;
    const v = Number(m![0].replace(',', '.'));
    // 單位緊接在數字後（可以隔空白）；`mils` 這種較長的字不是單位
    const save = i;
    ws();
    const u = /^(mm|mil|in|")(?![a-zA-Z])/.exec(src.slice(i));
    if (u) {
      if (!length) fail();
      i += u[0].length;
      return (v * MM_PER[SUFFIX[u[1]!]!]) / MM_PER[units];
    }
    i = save;
    return v;
  };
  const factor = (): number => {
    ws();
    const c = src[i];
    if (c === '+' || c === '-') {
      i++;
      const v = factor();
      return c === '-' ? -v : v;
    }
    if (c === '(') {
      i++;
      const v = sum();
      ws();
      if (src[i] !== ')') fail();
      i++;
      return v;
    }
    return number();
  };
  const product = (): number => {
    let v = factor();
    for (;;) {
      ws();
      const c = src[i];
      if (c !== '*' && c !== '/') return v;
      i++;
      const r = factor();
      if (c === '/' && r === 0) fail();
      v = c === '*' ? v * r : v / r;
    }
  };
  const sum = (): number => {
    let v = product();
    for (;;) {
      ws();
      const c = src[i];
      if (c !== '+' && c !== '-') return v;
      i++;
      const r = product();
      v = c === '+' ? v + r : v - r;
    }
  };
  try {
    const v = sum();
    ws();
    if (i !== src.length || !Number.isFinite(v)) return null;
    return v;
  } catch {
    return null;
  }
}

/** 算式計算後的顯示：最多 10 位有效數字，去掉多餘的 0。 */
export function fmtEvaluated(v: number): string {
  if (v === 0) return '0';
  return String(Number(v.toPrecision(10)));
}

/** 開啟對話框時的顯示（與 Properties 面板相同的位數：mils 2 位、mm 4 位、in 5 位小數），不帶單位文字。 */
const LENGTH_DIGITS: Record<LengthUnits, number> = { mm: 4, mils: 2, in: 5 };

/**
 * 長度欄位顯示的小數位數（每個 App 在自己的 iframe 裡設一次）。電路板與封裝編輯器的內部單位是 nm，
 * mm 顯示到 6 位（rec-pcb10 dim-orth-dlg 的 Extension line overshoot 是 0.58642）。
 */
export function setLengthDigits(d: Partial<Record<LengthUnits, number>>): void {
  Object.assign(LENGTH_DIGITS, d);
}

export function fmtLength(mm: number, units: LengthUnits): string {
  const digits = LENGTH_DIGITS[units];
  const f = 10 ** digits;
  const v = Math.round((mm / MM_PER[units]) * f) / f;
  return String(Object.is(v, -0) ? 0 : v);
}
