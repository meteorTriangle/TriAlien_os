// 浮動面板（D12A-71）：位置限制、停靠判斷與版面讀回。
import { describe, expect, it } from 'vitest';
import { clampFloat, dropSide, fixedSashHeight, parseDockLayout, sashWeights } from './dock';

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

describe('dock sashes between stacked panels', () => {
  it('moves height from one panel to the other, keeping totals and the minimum height', () => {
    // 兩個 200 px 的面板、比例 1:1，往下拖 50 px → 250:150
    expect(sashWeights(200, 200, 1, 1, 50)).toEqual([1.25, 0.75]);
    // 往上拖過頭：上面的面板停在最小高度 80 px
    expect(sashWeights(200, 200, 1, 1, -500)).toEqual([0.4, 1.6]);
    // 總比例不變（另一組比例）
    const [a, b] = sashWeights(300, 100, 3, 1, -100);
    expect(a + b).toBeCloseTo(4, 6);
    expect(a).toBeCloseTo(2, 6);
    // 兩個面板合起來不到兩倍最小高度：各佔一半
    expect(sashWeights(60, 60, 1, 1, 30)).toEqual([1, 1]);
  });

  it('reads back saved panel weights and ignores bad ones', () => {
    const raw = JSON.stringify({ panels: { a: { side: 'left', visible: true, weight: 2.5 }, b: { side: 'left', visible: true, weight: -1 }, c: { side: 'left', visible: true, weight: 1e9 } } });
    const l = parseDockLayout(raw, ['a', 'b', 'c']);
    expect(l.panels.a).toEqual({ side: 'left', visible: true, weight: 2.5 });
    expect(l.panels.b).toEqual({ side: 'left', visible: true });
    expect(l.panels.c).toEqual({ side: 'left', visible: true, weight: 50 });
  });

  it('grows the content-sized panel below (Selection Filter) from the sash above it', () => {
    // KiCad 錄製 schpanes-3：Selection Filter 115 px，分隔條往上拖 100 → 215
    expect(fixedSashHeight(115, 482 + 100, 2, -100)).toBe(215);
    // 往上拖過頭：上面兩個可伸縮面板各留最小高度 80 px
    expect(fixedSashHeight(115, 400, 2, -1000)).toBe(115 + 400 - 160);
    // 往下拖：縮到最小高度為止（內容本來就比最小高度矮時不再縮）
    expect(fixedSashHeight(115, 400, 2, 1000)).toBe(80);
    expect(fixedSashHeight(60, 400, 2, 50)).toBe(60);
    // 可伸縮面板已經在最小高度：不能再長高
    expect(fixedSashHeight(115, 160, 2, -50)).toBe(115);
  });

  it('reads back the dragged height of a content-sized panel and per-editor default widths', () => {
    const raw = JSON.stringify({ panels: { a: { side: 'left', visible: true, height: 215 }, b: { side: 'left', visible: true, height: 3 }, c: { side: 'left', visible: true, height: 'x' } } });
    const l = parseDockLayout(raw, ['a', 'b', 'c'], { left: 302 });
    expect(l.panels.a).toEqual({ side: 'left', visible: true, height: 215 });
    expect(l.panels.b).toEqual({ side: 'left', visible: true, height: 80 });
    expect(l.panels.c).toEqual({ side: 'left', visible: true });
    expect(l.width).toEqual({ left: 302, right: 260 });
    // 記錄的寬度優先於預設
    expect(parseDockLayout(JSON.stringify({ panels: {}, width: { left: 400 } }), [], { left: 302 }).width.left).toBe(400);
  });
});
