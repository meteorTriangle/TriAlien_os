import { describe, expect, it } from 'vitest';
import { parse } from '@webos/eda-core';
import { movePoint, pointHandles } from './point-edit';

const n = (s: string) => parse(s);

describe('點編輯器', () => {
  it('線與折線的頂點', () => {
    const w = n('(wire (pts (xy 0 0) (xy 10 0) (xy 10 10)))');
    expect(pointHandles(w).map((h) => h.at)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
    movePoint(w, 1, { x: 12.7, y: 2.54 });
    expect(pointHandles(w)[1]!.at).toEqual({ x: 12.7, y: 2.54 });
  });

  it('矩形的角與邊（拖過對角會翻轉）', () => {
    const r = n('(rectangle (start 0 0) (end 10 5))');
    expect(pointHandles(r)).toHaveLength(8);
    movePoint(r, 2, { x: 20, y: 8 });
    expect(r.child('end')!.argNum(0)).toBe(20);
    expect(r.child('end')!.argNum(1)).toBe(8);
    movePoint(r, 5, { x: 30, y: 0 }); // 右邊只動 x
    expect(r.child('end')!.argNum(0)).toBe(30);
    expect(r.child('end')!.argNum(1)).toBe(8);
    movePoint(r, 0, { x: 40, y: -2 }); // 左上角拖到右邊：x 翻轉
    expect(r.child('start')!.argNum(0)).toBe(30);
    expect(r.child('end')!.argNum(0)).toBe(40);
    expect(r.child('start')!.argNum(1)).toBe(-2);
  });

  it('圓的圓心與半徑', () => {
    const c = n('(circle (center 5 5) (radius 2))');
    movePoint(c, 1, { x: 5, y: 10 });
    expect(c.num('radius', 0)).toBe(5);
    movePoint(c, 0, { x: 7, y: 7 });
    expect(pointHandles(c)[0]!.at).toEqual({ x: 7, y: 7 });
  });

  it('弧的三點與其他物件沒有把手', () => {
    const a = n('(arc (start 0 0) (mid 1 1) (end 2 0))');
    movePoint(a, 1, { x: 1, y: 2 });
    expect(pointHandles(a).map((h) => h.at.y)).toEqual([0, 2, 0]);
    expect(pointHandles(n('(label "x" (at 0 0 0))'))).toEqual([]);
  });
});
