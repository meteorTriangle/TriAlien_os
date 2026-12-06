// 浮動面板（D12A-71）：位置限制、停靠判斷與版面讀回。
import { describe, expect, it } from 'vitest';
import { clampFloat, dropSide, parseDockLayout } from './dock';

describe('floating dock panels', () => {
  it('keeps a floating panel inside the window with its title bar visible', () => {
    const view = { w: 1000, h: 700 };
    expect(clampFloat({ x: -50, y: -20, w: 300, h: 200 }, view)).toEqual({ x: 0, y: 0, w: 300, h: 200 });
    expect(clampFloat({ x: 900, y: 690, w: 300, h: 200 }, view)).toEqual({ x: 700, y: 676, w: 300, h: 200 });
    expect(clampFloat({ x: 10, y: 10, w: 20, h: 20 }, view)).toMatchObject({ w: 180, h: 110 });
    expect(clampFloat({ x: 0, y: 0, w: 5000, h: 5000 }, view)).toMatchObject({ w: 1000, h: 700 });
  });

  it('docks when released over or next to a dock area, else stays floating', () => {
    const areas = { left: { left: 0, right: 260 }, right: { left: 760, right: 1000 } };
    expect(dropSide(100, areas, { w: 1000 })).toBe('left');
    expect(dropSide(300, areas, { w: 1000 })).toBe('left'); // 邊緣 48 px 內
    expect(dropSide(500, areas, { w: 1000 })).toBeUndefined();
    expect(dropSide(740, areas, { w: 1000 })).toBe('right');
    // 沒有可見的停靠區：貼近視窗邊緣才停靠
    expect(dropSide(30, { left: undefined, right: undefined }, { w: 1000 })).toBe('left');
    expect(dropSide(980, { left: undefined, right: undefined }, { w: 1000 })).toBe('right');
    expect(dropSide(500, { left: undefined, right: undefined }, { w: 1000 })).toBeUndefined();
  });

  it('reads back a saved floating rectangle and ignores bad ones', () => {
    const raw = JSON.stringify({
      panels: {
        a: { side: 'left', visible: true, float: { x: 10, y: 20, w: 300, h: 240 } },
        b: { side: 'right', visible: true, float: { x: 'x', y: 1, w: 2, h: 3 } },
        c: { side: 'left', visible: false },
      },
    });
    const l = parseDockLayout(raw, ['a', 'b', 'c']);
    expect(l.panels.a).toEqual({ side: 'left', visible: true, float: { x: 10, y: 20, w: 300, h: 240 } });
    expect(l.panels.b).toEqual({ side: 'right', visible: true });
    expect(l.panels.c).toEqual({ side: 'left', visible: false });
  });
});
