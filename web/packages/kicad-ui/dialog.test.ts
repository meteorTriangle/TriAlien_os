import { describe, expect, it } from 'vitest';
import { DialogUndo } from './dialog-undo';
import { evalExpr, fmtEvaluated, fmtLength } from './unit-expr';

/** 在 KiCad 10.0.8 的 Wire & Bus Properties（單位 mils）輸入後按 Tab 讀到的結果（scripts/kicad10-ui/dialogs/behave.sh）。 */
const KICAD_MILS: [string, string | null][] = [
  ['1.27mm*2', '100'],
  ['10+5', '15'],
  ['(1+2)*3', '9'],
  ['0.5mm', '19.68503937'],
  ['5mil', '5'],
  ['5in', '5000'],
  ['5 mm', '196.8503937'],
  [' 7', '7'],
  ['2*(3+4)', '14'],
  ['10-2.5', '7.5'],
  ['+3', '3'],
  ['-5', '-5'],
  ['1in', '1000'],
  ['25.4mm', '1000'],
  ['100mil+1mm', '139.3700787'],
  ['3/2', '1.5'],
  ['1,5', '1.5'],
  ['2"', '2000'],
  // KiCad 不接受、原樣保留的
  ['2^3', null],
  ['5mils', null],
  ['5 mils', null],
  ['10th', null],
  ['1e2', null],
  ['sqrt(4)', null],
  ['50%', null],
  ['1+', null],
  ['1/0', null],
  ['1.5.2', null],
  ['abc', null],
];

describe('KiCad numeric field expressions', () => {
  it.each(KICAD_MILS)('%s', (input, shown) => {
    const v = evalExpr(input, 'mils');
    expect(v === null ? null : fmtEvaluated(v)).toBe(shown);
  });

  it('units follow the field', () => {
    expect(evalExpr('100mil', 'mm')).toBeCloseTo(2.54);
    expect(evalExpr('2', 'in')).toBe(2);
    expect(evalExpr('1mm', 'in')).toBeCloseTo(1 / 25.4);
    // 角度、數量欄位不接受單位
    expect(evalExpr('5mm', 'mm', false)).toBeNull();
    expect(evalExpr('90/2', 'mm', false)).toBe(45);
  });

  it('initial display uses the panel precision', () => {
    expect(fmtLength(2.54, 'mils')).toBe('100');
    expect(fmtLength(0.1524, 'mils')).toBe('6');
    expect(fmtLength(1.27, 'mm')).toBe('1.27');
    expect(fmtLength(0, 'in')).toBe('0');
  });
});

describe('dialog undo (KiCad 10)', () => {
  it('undoes and redoes across controls in order', () => {
    const u = new DialogUndo();
    const state = { label: 'GNET', size: '50', auto: false };
    const setLabel = (v: string) => (state.label = v);
    // 逐字輸入
    u.change('GNET', 'A', setLabel);
    state.label = 'A';
    u.change('A', 'AB', setLabel);
    state.label = 'AB';
    // 數值欄位離開時一步
    u.change('50', '75', (v: string) => (state.size = v));
    state.size = '75';
    u.change(false, true, (v: boolean) => (state.auto = v));
    state.auto = true;
    expect(u.undo()).toBe(true);
    expect(state).toEqual({ label: 'AB', size: '75', auto: false });
    u.undo();
    expect(state.size).toBe('50');
    u.undo();
    expect(state.label).toBe('A');
    u.undo();
    expect(state.label).toBe('GNET');
    expect(u.undo()).toBe(false);
    u.redo();
    u.redo();
    expect(state).toEqual({ label: 'AB', size: '50', auto: false });
    // 新的修改清掉重做
    u.change('50', '60', (v: string) => (state.size = v));
    expect(u.canRedo).toBe(false);
  });

  it('does not record while replaying', () => {
    const u = new DialogUndo();
    let v = 1;
    const set = (x: number) => {
      v = x;
      u.change(0, 99, () => undefined);
    };
    u.change(1, 2, set);
    u.undo();
    expect(v).toBe(1);
    expect(u.canUndo).toBe(false);
    expect(u.canRedo).toBe(true);
  });
});
