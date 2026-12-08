// 板上表格的欄寬、列高重排（relayoutTable，Properties 面板的 Column Width／Row Height）。
import { describe, expect, it } from 'vitest';
import { parse, type SList } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { readTable, relayoutTable } from './table';

const DRAW = new URL('./fixtures/edit/draw/', import.meta.url).pathname;
const table = (name: string): SList => parse(fs.readFileSync(path.join(DRAW, `${name}.kicad_pcb`), 'utf8')).child('table')!;
const ends = (t: SList): number[][] => readTable(t).cells.map((c) => [c.start.x, c.start.y, c.end.x, c.end.y]);

describe('relayoutTable', () => {
  it('兩列的表格：第一格左上角不動，其他格依新的欄寬、列高排', () => {
    const t = table('table-wide');
    expect(ends(t)).toEqual([
      [91, 91, 103, 94],
      [91, 94, 103, 97],
    ]);
    relayoutTable(t, [10], [3, 4]);
    expect(ends(t)).toEqual([
      [91, 91, 101, 94],
      [91, 94, 101, 98],
    ]);
    expect(t.child('column_widths')!.items.slice(1).map(Number)).toEqual([10]);
    expect(t.child('row_heights')!.items.slice(1).map(Number)).toEqual([3, 4]);
  });

  it('轉過 90° 的格子沿格子本地方向加長（rec-pcb11 table-rot）', () => {
    const t = table('table-rot');
    expect(ends(t)).toEqual([[92, 95, 95, 90]]);
    relayoutTable(t, [6], [3]);
    expect(ends(t)).toEqual([[92, 95, 95, 89]]);
  });
});
