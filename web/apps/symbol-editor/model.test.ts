import { describe, expect, it } from 'vitest';
import { SymbolEditor, type ItemInfo } from '@webos/sym-editor';
import { Drafter, TOOL_ACTIONS, buildScene, cellPatch, filterRows, fitView, graphicOps, hitTest, itemsInRect, nextPinNumber, pan, pinRows, sameRef, sceneBBox, sideFor, sideLabel, snap, sortRows, toScreen, toWorld, visibleItems, zoomAt } from './model';

const style = { width: 0.254, fill: 'background' as const };

function demo(): { ed: SymbolEditor; items: () => ItemInfo[] } {
  const ed = SymbolEditor.create();
  ed.addSymbol({ name: 'D', reference: 'U', value: 'D' });
  ed.addGraphic('D', { kind: 'rectangle', start: { x: -5.08, y: -5.08 }, end: { x: 5.08, y: 5.08 } }, { unit: 1, bodyStyle: 1 });
  ed.addGraphic('D', { kind: 'circle', center: { x: 0, y: 0 }, radius: 2.54, fill: 'none' }, { unit: 0, bodyStyle: 1 });
  ed.addGraphic('D', { kind: 'arc', start: { x: 3.81, y: 0 }, mid: { x: 0, y: 3.81 }, end: { x: -3.81, y: 0 } }, { unit: 1, bodyStyle: 1 });
  ed.addPin('D', { number: '1', name: 'A', type: 'input', at: { x: -7.62, y: 2.54 }, angle: 0, length: 2.54 });
  ed.addPin('D', { number: '2', name: 'B', type: 'output', at: { x: 7.62, y: 2.54 }, angle: 180, length: 2.54, style: 'inverted' });
  ed.addPin('D', { number: '10', name: 'C', type: 'passive', at: { x: 0, y: -7.62 }, angle: 90, length: 2.54, hidden: true });
  ed.addPin('D', { number: '3', name: 'U2', type: 'passive', at: { x: -7.62, y: 0 } }, { unit: 2, bodyStyle: 1 });
  return { ed, items: () => ed.items('D') };
}

describe('view', () => {
  it('converts between world and screen (y flipped) and zooms about a point', () => {
    const v = { cx: 10, cy: 5, scale: 8, w: 800, h: 600 };
    expect(toScreen(v, { x: 10, y: 5 })).toEqual({ x: 400, y: 300 });
    expect(toScreen(v, { x: 11, y: 6 })).toEqual({ x: 408, y: 292 });
    const p = { x: 123, y: 456 };
    const w = toWorld(v, p);
    expect(toScreen(v, w).x).toBeCloseTo(p.x, 9);
    expect(toScreen(v, w).y).toBeCloseTo(p.y, 9);
    const before = toWorld(v, { x: 200, y: 150 });
    const z = zoomAt(v, { x: 200, y: 150 }, 2);
    expect(z.scale).toBe(16);
    const after = toWorld(z, { x: 200, y: 150 });
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(zoomAt(v, { x: 0, y: 0 }, 1e9).scale).toBe(400);
    const pd = pan(v, 80, -80);
    expect(pd.cx).toBeCloseTo(0, 9);
    expect(pd.cy).toBeCloseTo(-5, 9);
  });

  it('fits a bounding box and snaps to grid', () => {
    const f = fitView({ minX: -10, minY: -5, maxX: 10, maxY: 5 }, 800, 600);
    expect(f.cx).toBe(0);
    expect(f.cy).toBe(0);
    expect(f.scale).toBeGreaterThan(10);
    expect(fitView({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }, 800, 600).scale).toBe(12);
    // 電源符號大小的外框不會放大到比 12.7 mm 見方的範圍還大
    expect(fitView({ minX: -0.5, minY: 0, maxX: 0.5, maxY: 2 }, 800, 600).scale).toBeCloseTo((600 - 96) / 12.7, 6);
    expect(snap({ x: 1.3, y: -2.6 }, 1.27)).toEqual({ x: 1.27, y: -2.54 });
    expect(snap({ x: 1.3, y: 2 }, 0)).toEqual({ x: 1.3, y: 2 });
  });
});

describe('scene and hit testing', () => {
  it('shows shared and current unit/body style items only', () => {
    const { items } = demo();
    expect(visibleItems(items(), 1, 1).filter((i) => i.kind === 'pin')).toHaveLength(3);
    expect(visibleItems(items(), 2, 1).filter((i) => i.kind === 'pin')).toHaveLength(1);
    expect(visibleItems(items(), 2, 1).some((i) => i.kind === 'graphic' && i.graphic.kind === 'circle')).toBe(true);
    expect(visibleItems(items(), 1, 2)).toHaveLength(0); // body style 2 沒有任何內容
  });

  it('builds draw ops: bodies first, pins with names/numbers, bubbles, hidden pins on request', () => {
    const { items } = demo();
    const list = visibleItems(items(), 1, 1);
    const ops = buildScene(list, { nameOffset: 0.508, hidePinNames: false, hidePinNumbers: false, showHiddenPins: true });
    const firstPin = ops.findIndex((o) => o.op === 'path' && o.role === 'pin');
    const lastBody = ops.map((o) => o.op === 'path' && o.role === 'body').lastIndexOf(true);
    expect(firstPin).toBeGreaterThan(lastBody);
    const texts = ops.filter((o) => o.op === 'text').map((o) => (o.op === 'text' ? o.text : ''));
    expect(texts.sort()).toEqual(['1', '10', '2', 'A', 'B', 'C']);
    expect(ops.filter((o) => o.op === 'circle').length).toBe(2); // 圓 ＋ 反相腳的圓圈
    const noHidden = buildScene(list, { nameOffset: 0.508, hidePinNames: true, hidePinNumbers: true, showHiddenPins: false });
    expect(noHidden.some((o) => o.op === 'text')).toBe(false);
    const line = ops.find((o) => o.op === 'path' && o.role === 'pin' && o.pts.length === 2 && o.pts[0]!.x === -7.62 && o.pts[0]!.y === 2.54);
    expect(line && line.op === 'path' && line.pts[1]).toEqual({ x: -5.08, y: 2.54 }); // 腳從連線端畫到本體端
    const vertical = ops.find((o) => o.op === 'text' && o.text === 'C');
    expect(vertical && vertical.op === 'text' && vertical.rot).toBe(90);
    expect(graphicOps({ kind: 'rectangle', start: { x: 0, y: 0 }, end: { x: 1, y: 2 }, fill: 'background' })[0]).toMatchObject({ closed: true, fill: 'background' });
    const bb = sceneBBox(list);
    expect(bb.minX).toBeCloseTo(-7.62, 6);
    expect(bb.maxY).toBeCloseTo(5.08, 6);
  });

  it('hit-tests pins, edges, filled interiors, circles and arcs', () => {
    const { items } = demo();
    const list = visibleItems(items(), 1, 1);
    const pin = hitTest(list, { x: -6.35, y: 2.54 }, 0.5);
    expect(pin?.kind === 'pin' && pin.pin.number).toBe('1');
    const rect = hitTest(list, { x: 5.08, y: -3 }, 0.3);
    expect(rect?.kind === 'graphic' && rect.graphic.kind).toBe('rectangle');
    // 填色矩形內部也能點到；但有線的圓（未填）內部點不到
    expect(hitTest(list, { x: -4, y: -4 }, 0.3)?.kind).toBe('graphic');
    const arc = hitTest(list, { x: 0, y: 3.81 }, 0.2);
    expect(arc?.kind === 'graphic' && arc.graphic.kind).toBe('arc');
    expect(hitTest(list, { x: 50, y: 50 }, 1)).toBeUndefined();
    const hit = itemsInRect(list, { x: -9, y: -9 }, { x: 9, y: 9 });
    expect(hit).toHaveLength(list.length);
    expect(itemsInRect(list, { x: -9, y: 1 }, { x: -5, y: 4 }).map((i) => i.kind === 'pin' && i.pin.number)).toEqual(['1']);
    // 由右往左拉（crossing）：碰到一部分就選；由左往右只選完整包含的
    const small = [{ x: -4, y: 2 }, { x: -4.1, y: 2.1 }];
    expect(itemsInRect(list, small[0]!, { x: -3.9, y: 2.2 }).length).toBeLessThan(itemsInRect(list, { x: -3.9, y: 2.2 }, small[0]!).length + 1);
    expect(itemsInRect(list, { x: -3.9, y: 2.2 }, small[0]!).length).toBeGreaterThan(0);
    expect(itemsInRect(list, small[0]!, { x: -3.9, y: 2.2 })).toEqual([]);
    expect(sameRef(list[0]!.ref, list[0]!.ref)).toBe(true);
  });
});

describe('drawing tools', () => {
  it('collects clicks into graphics', () => {
    const d = new Drafter();
    d.setTool('line');
    expect(d.click({ x: 0, y: 0 }, style)).toBeUndefined();
    expect(d.active).toBe(true);
    expect(d.preview({ x: 2, y: 2 }, style)).toMatchObject({ kind: 'line' });
    expect(d.click({ x: 2.54, y: 0 }, style)).toMatchObject({ kind: 'line', from: { x: 0, y: 0 }, to: { x: 2.54, y: 0 } });
    expect(d.active).toBe(false);

    d.setTool('rectangle');
    d.click({ x: 0, y: 0 }, style);
    expect(d.click({ x: 0, y: 5 }, style)).toBeUndefined(); // 零寬度不建立
    d.setTool('rectangle');
    d.click({ x: 0, y: 0 }, style);
    expect(d.click({ x: 5, y: 5 }, style)).toMatchObject({ kind: 'rectangle', fill: 'background' });

    d.setTool('circle');
    d.click({ x: 1, y: 1 }, style);
    expect(d.click({ x: 4, y: 5 }, style)).toMatchObject({ kind: 'circle', radius: 5 });

    d.setTool('arc');
    d.click({ x: 1, y: 0 }, style);
    d.click({ x: 0, y: 1 }, style);
    expect(d.click({ x: -1, y: 0 }, style)).toMatchObject({ kind: 'arc' });
    d.setTool('arc');
    d.click({ x: 0, y: 0 }, style);
    d.click({ x: 1, y: 0 }, style);
    expect(d.click({ x: 2, y: 0 }, style)).toBeUndefined(); // 三點共線

    d.setTool('bezier');
    for (const p of [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 2 }]) expect(d.click(p, style)).toBeUndefined();
    expect(d.preview({ x: 3, y: 0 }, style)).toMatchObject({ kind: 'bezier' });
    expect(d.click({ x: 3, y: 0 }, style)).toMatchObject({ kind: 'bezier' });

    d.setTool('polyline');
    d.click({ x: 0, y: 0 }, style);
    d.click({ x: 0, y: 0 }, style); // 重複點被忽略
    d.click({ x: 1, y: 1 }, style);
    d.click({ x: 2, y: 0 }, style);
    expect(d.points).toHaveLength(3);
    expect(d.finish(style)).toMatchObject({ kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }] });
    d.click({ x: 0, y: 0 }, style);
    expect(d.finish(style)).toBeUndefined(); // 少於 2 點
    d.cancel();

    d.setTool('text');
    expect(d.click({ x: 3, y: 3 }, style)).toMatchObject({ kind: 'text', at: { x: 3, y: 3 } });
    d.setTool('select');
    expect(d.click({ x: 3, y: 3 }, style)).toBeUndefined();
  });

  it('Draw Polygons closes the shape and fills it with the background colour by default', () => {
    const d = new Drafter();
    d.setTool('polygon');
    for (const p of [{ x: 0, y: 0 }, { x: 5, y: 0 }]) expect(d.click(p, style)).toBeUndefined();
    expect(d.finish(style)).toBeUndefined(); // 兩點不成多邊形
    d.setTool('polygon');
    for (const p of [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }]) d.click(p, style);
    expect(d.finish(style)).toEqual({ kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 0 }], stroke: { width: style.width }, fill: 'background' });
    expect(TOOL_ACTIONS.map(([t]) => t)).toContain('polygon');
  });

  it('draws into the engine end to end and undoes', () => {
    const ed = SymbolEditor.create();
    ed.addSymbol({ name: 'E', value: 'E' });
    const base = ed.serialize();
    const d = new Drafter();
    d.setTool('rectangle');
    d.click({ x: -5.08, y: -5.08 }, style);
    const rect = d.click({ x: 5.08, y: 5.08 }, style)!;
    const rref = ed.addGraphic('E', rect, { unit: 1, bodyStyle: 1 });
    const body = sceneBBox(ed.items('E'));
    expect(sideFor({ x: -8, y: 0 }, body)).toBe('left');
    expect(sideFor({ x: 8, y: 1 }, body)).toBe('right');
    expect(sideFor({ x: 0.5, y: 8 }, body)).toBe('top');
    expect(sideFor({ x: 0, y: -9 }, body)).toBe('bottom');
    expect(nextPinNumber(ed.items('E'))).toBe('1');
    ed.addPin('E', { number: nextPinNumber(ed.items('E')), name: '', type: 'passive', at: { x: -7.62, y: 0 }, angle: 0, length: 2.54 });
    expect(nextPinNumber(ed.items('E'))).toBe('2');
    expect(ed.items('E').some((i) => sameRef(i.ref, rref))).toBe(true);
    ed.undo();
    ed.undo();
    expect(ed.serialize()).toBe(base);
  });
});

describe('pin table model', () => {
  it('builds rows, sorts naturally, filters and validates cell edits', () => {
    const { ed, items } = demo();
    const rows = pinRows(items());
    expect(rows).toHaveLength(4);
    expect(sortRows(rows, 'number', 1).map((r) => r.number)).toEqual(['1', '2', '3', '10']);
    expect(sortRows(rows, 'number', -1).map((r) => r.number)).toEqual(['10', '3', '2', '1']);
    expect(sortRows(rows, 'unit', 1)[3]!.unit).toBe(2);
    expect(sortRows(rows, 'hidden', -1)[0]!.number).toBe('10');
    expect(filterRows(rows, 'input').map((r) => r.number)).toEqual(['1']);
    expect(filterRows(rows, ' ')).toHaveLength(4);
    const r1 = rows.find((r) => r.number === '1')!;
    expect(r1.side).toBe('left');
    expect(sideLabel(270)).toBe('top');
    expect(sideLabel(45)).toBe('45°');

    expect(cellPatch(r1, 'number', ' ')).toEqual({ error: '編號不可為空' });
    expect(cellPatch(r1, 'type', 'bogus')).toHaveProperty('error');
    expect(cellPatch(r1, 'style', 'clock')).toEqual({ patch: { style: 'clock' } });
    expect(cellPatch(r1, 'side', 'top')).toEqual({ patch: { angle: 270 } });
    expect(cellPatch(r1, 'side', '-90')).toEqual({ patch: { angle: 270 } });
    expect(cellPatch(r1, 'side', 'up')).toHaveProperty('error');
    expect(cellPatch(r1, 'length', '-1')).toHaveProperty('error');
    expect(cellPatch(r1, 'length', '5.08')).toEqual({ patch: { length: 5.08 } });
    expect(cellPatch(r1, 'unit', '2.5')).toHaveProperty('error');
    expect(cellPatch(r1, 'unit', '2')).toEqual({ patch: { unit: 2 } });
    expect(cellPatch(r1, 'hidden', 'yes')).toEqual({ patch: { hidden: true } });
    expect(cellPatch(r1, 'alt', 'X| Y')).toEqual({ patch: { alternates: [{ name: 'X', type: 'input', style: undefined }, { name: 'Y', type: 'input', style: undefined }] } });

    // 用格子編輯 → 引擎 → 再從引擎讀回
    const base = ed.serialize();
    const edits = ['name', 'type', 'side', 'unit'].map((col, i) => {
      const res = cellPatch(r1, col as never, ['CLK', 'output', 'bottom', '2'][i]!);
      if ('error' in res) throw new Error(res.error);
      return res.patch;
    });
    ed.editPins('D', [{ ref: r1.ref, patch: Object.assign({}, ...edits) }]);
    const after = pinRows(items()).find((r) => r.name === 'CLK')!;
    expect(after).toMatchObject({ type: 'output', side: 'bottom', unit: 2 });
    ed.undo();
    expect(ed.serialize()).toBe(base);
  });
});
