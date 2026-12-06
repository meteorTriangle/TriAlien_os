import { describe, expect, it } from 'vitest';
import { parse } from '@webos/eda-core';
import { SList } from '@webos/eda-core';
import { pointHandles } from '../sch-tools/point-edit';
import { SymbolEditor } from './index';
import { attachedPinMoves, normalizeRect, pinInnerEnd } from './point-edit';

// KiCad 10.0.8 的實測（rec-sympoint.sh）：LV25-P 的矩形（-7.62..7.62 × -5.08..5.08）與五隻腳：
// 1、3 在左邊（at -10.16，朝 0°），4 在右邊（at 10.16，朝 180°），5 在上面（at y 7.62，朝 270°），6 在下面（at y -7.62，朝 90°），長度都是 2.54
const rect = (): SList => parse('(rectangle (start 7.62 -5.08) (end -7.62 5.08) (stroke (width 0.254) (type default)) (fill (type background)))') as SList;
const pins = [
  { at: { x: -10.16, y: 2.54 }, angle: 0, length: 2.54 },
  { at: { x: -10.16, y: -2.54 }, angle: 0, length: 2.54 },
  { at: { x: 10.16, y: 0 }, angle: 180, length: 2.54 },
  { at: { x: 0, y: 7.62 }, angle: 270, length: 2.54 },
  { at: { x: 0, y: -7.62 }, angle: 90, length: 2.54 },
];

describe('點編輯器：貼在矩形邊上的腳位（KiCad 10.0.8 實測）', () => {
  it('腳位的內側端點在本體的那一端', () => {
    expect(pinInnerEnd(pins[0]!)).toEqual({ x: -7.62, y: 2.54 });
    expect(pinInnerEnd(pins[2]!)).toEqual({ x: 7.62, y: 0 });
    expect(pinInnerEnd(pins[3]!)).toEqual({ x: 0, y: 5.08 });
    expect(pinInnerEnd(pins[4]!).y).toBeCloseTo(-5.08);
  });

  it('把手編號與 sch-tools 的點編輯器一致：4 下緣、5 右緣、6 上緣、7 左緣', () => {
    const h = pointHandles(rect());
    expect(h[4]!.at).toEqual({ x: 0, y: -5.08 });
    expect(h[5]!.at).toEqual({ x: 7.62, y: 0 });
    expect(h[6]!.at).toEqual({ x: 0, y: 5.08 });
    expect(h[7]!.at).toEqual({ x: -7.62, y: 0 });
  });

  it.each([
    ['右緣向右 2.54：只有腳 4 跟著（實測 at 10.16 → 12.7）', 5, { x: 10.16, y: 0 }, [{ index: 2, dx: 2.54, dy: 0 }]],
    ['上緣向上 2.54：只有腳 5 跟著（實測 7.62 → 10.16）', 6, { x: 0, y: 7.62 }, [{ index: 3, dx: 0, dy: 2.54 }]],
    ['左緣向左 2.54：腳 1、3 跟著（實測 -10.16 → -12.7）', 7, { x: -10.16, y: 0 }, [{ index: 0, dx: -2.54, dy: 0 }, { index: 1, dx: -2.54, dy: 0 }]],
    ['下緣向上 2.54：腳 6 跟著（實測 -7.62 → -5.08）', 4, { x: 0, y: -2.54 }, [{ index: 4, dx: 0, dy: 2.54 }]],
  ])('%s', (_name, id, to, want) => {
    const got = attachedPinMoves(rect(), id, to, pins);
    expect(got).toHaveLength(want.length);
    got.forEach((m, i) => {
      expect(m.index).toBe(want[i]!.index);
      expect(m.dx).toBeCloseTo(want[i]!.dx);
      expect(m.dy).toBeCloseTo(want[i]!.dy);
    });
  });

  it('拖角的把手（0–3）腳位不動（實測）；沒有位移也沒有移動', () => {
    for (const id of [0, 1, 2, 3]) expect(attachedPinMoves(rect(), id, { x: 99, y: 99 }, pins)).toEqual([]);
    expect(attachedPinMoves(rect(), 5, { x: 7.62, y: 3 }, pins)).toEqual([]);
  });

  it('不在該邊上的腳位不動：邊的範圍外、內側端點不在邊上', () => {
    const far = [{ at: { x: 12, y: 9 }, angle: 180, length: 2.54 }, { at: { x: 11, y: 0 }, angle: 180, length: 2.54 }];
    expect(attachedPinMoves(rect(), 5, { x: 10.16, y: 0 }, far)).toEqual([]);
  });

  it('矩形 start／end 寫成 KiCad 的左上、右下', () => {
    const r = rect();
    normalizeRect(r);
    expect(r.child('start')!.argNum(0)).toBe(-7.62);
    expect(r.child('start')!.argNum(1)).toBe(5.08);
    expect(r.child('end')!.argNum(0)).toBe(7.62);
    expect(r.child('end')!.argNum(1)).toBe(-5.08);
  });
});

describe('SymbolEditor.editPoint', () => {
  it('圖形與跟著移動的腳位是同一個復原步驟', () => {
    const ed = SymbolEditor.create();
    ed.addSymbol({ name: 'T', reference: 'U', value: 'T', footprint: '', datasheet: '~', description: '', units: [{ unit: 1, bodyStyle: 1 }] });
    const where = { unit: 1, bodyStyle: 1 };
    const r = ed.addGraphic('T', { kind: 'rectangle', start: { x: -7.62, y: -5.08 }, end: { x: 7.62, y: 5.08 } } as never, where);
    const p = ed.addPin('T', { number: '4', name: 'Q', type: 'output', at: { x: 10.16, y: 0 }, angle: 180, length: 2.54 }, where);
    const before = ed.serialize();
    ed.editPoint(r, (n) => n.child('end')!.items.splice(1, 2, 10.16, 5.08), [{ ref: p, dx: 2.54, dy: 0 }]);
    const pin = ed.items('T').find((i) => i.kind === 'pin');
    expect(pin?.kind === 'pin' && pin.pin.at).toEqual({ x: 12.7, y: 0 });
    expect(ed.items('T').find((i) => i.kind === 'graphic')?.node.child('end')?.argNum(0)).toBe(10.16);
    ed.history.undo();
    expect(ed.serialize()).toBe(before);
  });
});
