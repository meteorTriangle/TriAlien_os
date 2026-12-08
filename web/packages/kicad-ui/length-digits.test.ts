import { afterEach, describe, expect, it } from 'vitest';
import { kicadLengthFormat } from './property-grid';
import { fmtLength, setLengthDigits } from './unit-expr';

// 電路板與封裝編輯器（內部單位 nm）的 mm 顯示到 6 位：rec-pcb10 的 Properties 面板與 Dimension Properties
// 都把 extension_height 0.58642 原樣顯示（D15-9）。其他編輯器維持 4 位。
describe('length digits', () => {
  afterEach(() => setLengthDigits({ mm: 4 }));

  it('dialog fields round to 4 mm digits by default and to 6 after setLengthDigits', () => {
    expect(fmtLength(0.58642, 'mm')).toBe('0.5864');
    setLengthDigits({ mm: 6 });
    expect(fmtLength(0.58642, 'mm')).toBe('0.58642');
    expect(fmtLength(1.0000004, 'mm')).toBe('1');
    expect(fmtLength(-0.0000004, 'mm')).toBe('0');
  });

  it('property grid uses the per-unit digits it is given', () => {
    const four = kicadLengthFormat(() => 'mm');
    const six = kicadLengthFormat(() => 'mm', { mm: 6 });
    expect(four.formatLength!(0.58642)).toBe('0.5864 mm');
    expect(six.formatLength!(0.58642)).toBe('0.58642 mm');
    expect(six.parseLength!('0.58642')).toBeCloseTo(0.58642, 9);
  });
});
