import { describe, expect, it } from 'vitest';
import { DEFAULT_DRAWING_SHEET, layoutDrawingSheet, substituteVars, type SheetItem } from './drawing-sheet';

const A4: [number, number] = [297.002, 210.007];
const items = layoutDrawingSheet(DEFAULT_DRAWING_SHEET, A4, { TITLE: 'TTT', ISSUE_DATE: 'DDD', '#': '1', '##': '3', PAPER: 'A4' });
const lines = items.filter((i): i is Extract<SheetItem, { t: 'line' }> => i.t === 'line');
const texts = items.filter((i): i is Extract<SheetItem, { t: 'text' }> => i.t === 'text');
const hasLine = (x1: number, y1: number, x2: number, y2: number): boolean =>
  lines.some((l) => [l.a.x - x1, l.a.y - y1, l.b.x - x2, l.b.y - y2].every((d) => Math.abs(d) < 0.02));

describe('drawing sheet', () => {
  // 數值為 kicad-cli 10.0.8 匯出的空白 A4 SVG 中的線段
  it('places the default frame like kicad-cli', () => {
    for (const x of [60, 110, 160, 210, 260]) expect(hasLine(x, 10, x, 12)).toBe(true);
    for (const y of [60, 110, 160]) expect(hasLine(10, y, 12, y)).toBe(true);
    expect(hasLine(177.002, 194.507, 285.002, 194.507)).toBe(true);
    expect(hasLine(177.002, 181.507, 285.002, 181.507)).toBe(true);
    expect(hasLine(197.002, 191.507, 197.002, 194.507)).toBe(true);
    expect(hasLine(261.002, 191.507, 261.002, 198.007)).toBe(true);
  });

  it('labels the reference grid and stops at the margins', () => {
    const top = texts.filter((t) => Math.abs(t.at.y - 11) < 0.02).map((t) => t.text);
    expect(top).toEqual(['1', '2', '3', '4', '5', '6']);
    const left = texts.filter((t) => Math.abs(t.at.x - 11) < 0.02).map((t) => t.text);
    expect(left).toEqual(['A', 'B', 'C', 'D']);
  });

  it('fills in title block variables', () => {
    const t = texts.map((x) => x.text);
    expect(t).toContain('Title: TTT');
    expect(t).toContain('Date: DDD');
    expect(t).toContain('Id: 1/3');
    expect(t).toContain('Size: A4');
  });

  it('honours page options and rejects other files', () => {
    const wks = '(kicad_wks (setup) (tbtext "first" (pos 5 5) (option page1only)) (tbtext "later" (pos 5 9) (option notonpage1)))';
    expect(layoutDrawingSheet(wks, A4, {}, 1).map((i) => (i as { text: string }).text)).toEqual(['first']);
    expect(layoutDrawingSheet(wks, A4, {}, 2).map((i) => (i as { text: string }).text)).toEqual(['later']);
    expect(() => layoutDrawingSheet('(kicad_sch)', A4, {})).toThrow();
  });

  it('expands nested variables without looping forever', () => {
    expect(substituteVars('${A} ${NOPE}', { A: '${B}', B: 'x' })).toBe('x ${NOPE}');
    expect(substituteVars('${A}', { A: '${A}' })).toBe('${A}');
  });
});
