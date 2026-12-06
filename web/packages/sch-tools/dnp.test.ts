import { describe, expect, it } from 'vitest';
import { DNP_PIN_PAD_MM, boxOfPoints, dimDnpColor, dnpCross, dnpSheetBox, dnpSymbolBox, formatCssColor, parseCssColor, unionBox } from './dnp';

const MIL = 0.0254;

describe('DNP 顏色', () => {
  it('解析與輸出', () => {
    expect(parseCssColor('#840000')).toEqual({ r: 132, g: 0, b: 0, a: 1 });
    expect(parseCssColor('#f00')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseCssColor('rgba(220, 9, 13, 0.851)')).toEqual({ r: 220, g: 9, b: 13, a: 0.851 });
    expect(parseCssColor('none')).toBeUndefined();
    expect(formatCssColor({ r: 220, g: 9, b: 13, a: 0.851 })).toBe('rgba(220, 9, 13, 0.851)');
    expect(formatCssColor({ r: 1, g: 2, b: 3, a: 1 })).toBe('#010203');
  });
  it('變暗：KiCad Default 的本體線（132,0,0）在背景（245,244,239）上實測為 (155,155,152)', () => {
    expect(dimDnpColor('#840000', '#f5f4ef')).toBe('#9b9b98');
  });
  it('none 與無法解析的顏色不變，透明度沿用', () => {
    expect(dimDnpColor('none', '#f5f4ef')).toBe('none');
    expect(dimDnpColor('rgba(0, 0, 0, 0.5)', '#ffffff')).toBe('rgba(127, 127, 127, 0.5)');
  });
});

/** 與錄製的長方形符號相同的建構：本體線寬 10 mil，腳位外框 = 腳位線外擴 10 mil。 */
function box(w: number, h: number, pins: { at: [number, number]; len: number; angle: number }[]) {
  const body = { minX: -w / 2 - 0.127, minY: -h / 2 - 0.127, maxX: w / 2 + 0.127, maxY: h / 2 + 0.127 };
  let all = body as ReturnType<typeof unionBox>;
  for (const p of pins) {
    const r = (p.angle * Math.PI) / 180;
    const a = { x: p.at[0], y: p.at[1] };
    const c = { x: a.x + Math.cos(r) * p.len, y: a.y + Math.sin(r) * p.len };
    all = unionBox(all, boxOfPoints([a, c], DNP_PIN_PAD_MM));
  }
  return dnpSymbolBox(body, all!);
}
const half = (b: { minX: number; maxX: number; minY: number; maxY: number }): [number, number] => [Math.round((b.maxX - b.minX) / 2 / MIL), Math.round((b.maxY - b.minY) / 2 / MIL)];

describe('DNP 的 X 外框（對照 KiCad 10.0.8 錄製的半寬／半高，單位 mil，誤差 ≤ 3）', () => {
  const near = (got: [number, number], want: [number, number]): void => {
    expect(Math.abs(got[0] - want[0])).toBeLessThanOrEqual(3);
    expect(Math.abs(got[1] - want[1])).toBeLessThanOrEqual(3);
  };
  it('沒有腳位：就是本體外框（含線寬一半）', () => {
    near(half(box(5.08, 12.7, [])), [105, 255]);
    near(half(box(25.4, 12.7, [])), [505, 255]);
  });
  it('水平腳位 100 mil', () => near(half(box(5.08, 5.08, [{ at: [-5.08, 0], len: 2.54, angle: 0 }, { at: [5.08, 0], len: 2.54, angle: 180 }])), [168, 123]));
  it('垂直腳位 50／100／200／400 mil', () => {
    const v = (len: number) => box(5.08, 5.08, [{ at: [0, 2.54 + len], len, angle: 270 }, { at: [0, -2.54 - len], len, angle: 90 }]);
    near(half(v(1.27)), [121, 138]);
    near(half(v(2.54)), [136, 168]);
    near(half(v(5.08)), [166, 228]);
    near(half(v(10.16)), [227, 349]);
  });
  it('四邊都有腳位', () => near(half(box(5.08, 5.08, [{ at: [0, 5.08], len: 2.54, angle: 270 }, { at: [0, -5.08], len: 2.54, angle: 90 }, { at: [-5.08, 0], len: 2.54, angle: 0 }, { at: [5.08, 0], len: 2.54, angle: 180 }])), [168, 168]));
  it('左邊兩腳、右邊一腳（p3）', () => near(half(box(10.16, 7.62, [{ at: [-10.16, 2.54], len: 5.08, angle: 0 }, { at: [-10.16, -2.54], len: 5.08, angle: 0 }, { at: [10.16, 0], len: 5.08, angle: 180 }])), [328, 192]));
});

describe('DNP 圖紙與 X', () => {
  it('圖紙：左右外擴 28 mil、上下 57 mil', () => {
    const b = dnpSheetBox({ x: 100, y: 50 }, { x: 40, y: 30 });
    expect(b.minX).toBeCloseTo(100 - 28 * MIL, 2);
    expect(b.maxY).toBeCloseTo(80 + 57 * MIL, 2);
  });
  it('兩條對角線', () => {
    const [a, c] = dnpCross({ minX: 0, minY: 0, maxX: 10, maxY: 4 });
    expect(a).toEqual([{ x: 0, y: 0 }, { x: 10, y: 4 }]);
    expect(c).toEqual([{ x: 0, y: 4 }, { x: 10, y: 0 }]);
  });
});
