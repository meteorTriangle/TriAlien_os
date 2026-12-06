import { describe, expect, it } from 'vitest';
import { circumcircle, editArc, type Arc3 } from './arc-edit';

// 圓心 (0,0)、半徑 10 的四分之一弧：起點 0°、終點 90°
const R = 10;
const q = (a: number) => ({ x: R * Math.cos(a), y: R * Math.sin(a) });
const arc: Arc3 = { start: q(0), mid: q(Math.PI / 4), end: q(Math.PI / 2) };
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);

describe('arc edit modes', () => {
  it('三點定圓', () => {
    const c = circumcircle(arc.start, arc.mid, arc.end)!;
    near(c.c, { x: 0, y: 0 });
    expect(c.r).toBeCloseTo(R, 6);
    expect(circumcircle({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 })).toBeUndefined();
  });
  it('center：圓心不動，拖起點改變半徑，其餘兩點沿半徑縮放', () => {
    const r = editArc(arc, 'start', { x: 20, y: 0 }, 'center');
    const c = circumcircle(r.start, r.mid, r.end)!;
    near(c.c, { x: 0, y: 0 });
    expect(c.r).toBeCloseTo(20, 6);
    near(r.start, { x: 20, y: 0 });
    near(r.end, { x: 0, y: 20 });
  });
  it('radius：圓心與半徑不動，端點被投影到圓周上，中點留在弧中間', () => {
    const r = editArc(arc, 'end', { x: -30, y: 0 }, 'radius');
    const c = circumcircle(r.start, r.mid, r.end)!;
    near(c.c, { x: 0, y: 0 });
    expect(c.r).toBeCloseTo(R, 6);
    near(r.end, { x: -10, y: 0 });
    near(r.start, arc.start);
    // 掃過 180°（0° → 180°），中點在 90°
    near(r.mid, { x: 0, y: 10 });
  });
  it('endpoints：拖中點兩端不動；拖終點時起點與它的切線方向不動', () => {
    const m = editArc(arc, 'mid', { x: 10, y: 10 }, 'endpoints');
    near(m.start, arc.start);
    near(m.end, arc.end);
    const r = editArc(arc, 'end', { x: 5, y: 5 }, 'endpoints');
    near(r.start, arc.start);
    near(r.end, { x: 5, y: 5 });
    // 起點 (10,0) 的切線方向是 y 軸：新圓心在 x 軸上（與起點同一水平線）
    const c = circumcircle(r.start, r.mid, r.end)!;
    expect(c.c.y).toBeCloseTo(0, 6);
    expect(Math.hypot(c.c.x - r.start.x, c.c.y - r.start.y)).toBeCloseTo(c.r, 6);
  });
});

import { SList, list } from '@webos/eda-core';
import { movePoint, pointHandles } from './point-edit';

describe('polyline midpoint insertion', () => {
  const poly = (): SList => list('polyline', list('pts', list('xy', 0, 0), list('xy', 10, 0), list('xy', 10, 10)));
  it('折線每一段有中點把手，拖曳時插入新頂點', () => {
    const n = poly();
    const hs = pointHandles(n);
    expect(hs.filter((h) => h.kind === 'vertex')).toHaveLength(3);
    const mids = hs.filter((h) => h.kind === 'edge');
    expect(mids.map((h) => h.at)).toEqual([{ x: 5, y: 0 }, { x: 10, y: 5 }]);
    movePoint(n, mids[1]!.id, { x: 15, y: 5 });
    expect(n.child('pts')!.children('xy').map((p) => [p.argNum(0), p.argNum(1)])).toEqual([[0, 0], [10, 0], [15, 5], [10, 10]]);
  });
});
