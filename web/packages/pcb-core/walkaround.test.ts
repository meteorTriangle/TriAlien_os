// 繞線第一版（16-B3）：obst 板上繞過焊盤、一排焊盤、走線、過孔、板框；結果要 DRC clean、每段 45° 的倍數，
// 並和 KiCad 10.0.8 存下來的走線（rec-pcb57、58，同一塊板、同一個游標位置）逐點比對。
import { describe, expect, it } from 'vitest';
import { extractBoard, parse, type Vec2 } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { RouteWorld } from './route-world';
import { Walker, hullsOverlap, insideHull, octHull } from './walkaround';

const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'route');
const world = new RouteWorld(
  extractBoard(parse(fs.readFileSync(path.join(DIR, 'base-obst.kicad_pcb'), 'utf8'))),
  JSON.parse(fs.readFileSync(path.join(DIR, 'rules-obst.kicad_pro'), 'utf8')) as unknown,
);
const P = (x: number, y: number): Vec2 => ({ x, y });
const walker = (net: string, width = 0.2, layer = 'F.Cu'): Walker => new Walker({ world, net, layer, width });

/** 每段都是 0°、45°、90° 的倍數。 */
const octilinear = (pts: readonly Vec2[]): boolean =>
  pts.every((p, i) => {
    if (!i) return true;
    const dx = Math.abs(p.x - pts[i - 1]!.x);
    const dy = Math.abs(p.y - pts[i - 1]!.y);
    return dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6;
  });
/** 每段都不碰到別的網路（和 Highlight collisions 用同一個檢查）。 */
const clean = (pts: readonly Vec2[], net: string, width = 0.2, layer = 'F.Cu'): string[] =>
  pts.flatMap((p, i) => (i ? world.segmentHits(pts[i - 1]!, p, width, layer, net).map((h) => `${i}:${h.obstacle.okind}:${h.obstacle.net}:${h.dist.toFixed(3)}`) : []));

describe('八角形', () => {
  it('圓：外切正八角形；矩形：外擴成直角（rec-pcb57 wrow）', () => {
    const owner = {} as never;
    const c = octHull([{ pts: [P(0, 0)], r: 1 }], 0.5, owner);
    expect(c.h.every((h) => Math.abs(h - 1.5) < 1e-12)).toBe(true);
    expect(c.v[0]!.x).toBeCloseTo(1.5);
    expect(c.v[0]!.y).toBeCloseTo(1.5 * Math.tan(Math.PI / 8));
    const r = octHull([{ pts: [P(-1, -0.5), P(1, -0.5), P(1, 0.5), P(-1, 0.5)], r: 0 }], 0.3, owner);
    expect(r.h[0]).toBeCloseTo(1.3);
    expect(r.h[2]).toBeCloseTo(0.8);
    // 斜邊只碰到直角的角點 (1.3, 0.8)
    expect(r.h[1]).toBeCloseTo(2.1 * Math.SQRT1_2);
    expect(r.v[0]!.x).toBeCloseTo(1.3);
    expect(r.v[0]!.y).toBeCloseTo(0.8);
    expect(insideHull(r, P(1.2, 0))).toBe(true);
    expect(insideHull(r, P(1.29, 0.79))).toBe(true);
    expect(insideHull(r, P(1.31, 0.79))).toBe(false);
  });
});

describe('Walker（16-B3）', () => {
  it('單一焊盤：A 往右穿過 P1（Power 0.3），繞過去、到得了游標', () => {
    const r = walker('A').walk([P(92.5, 93), P(106, 93)]);
    expect(r.blocked).toBe(false);
    expect(r.stuck).toBe(false);
    expect(r.path[0]).toEqual(P(92.5, 93));
    expect(r.path[r.path.length - 1]).toEqual(P(106, 93));
    expect(octilinear(r.path)).toBe(true);
    expect(clean(r.path, 'A')).toEqual([]);
    expect(r.path.length).toBeGreaterThan(2);
  });

  it('游標在焊盤裡：停在焊盤的八角形上', () => {
    const r = walker('A').walk([P(92.5, 93), P(102.5, 93)]);
    expect(r.blocked).toBe(true);
    expect(octilinear(r.path)).toBe(true);
    expect(clean(r.path, 'A')).toEqual([]);
    const end = r.path[r.path.length - 1]!;
    // P1 半徑 0.8＋間距 0.3＋線寬一半 0.1
    expect(Math.hypot(end.x - 102.5, end.y - 93)).toBeGreaterThanOrEqual(1.2 - 1e-6);
  });

  it('一排焊盤：B 穿過 U2（X2～X7）', () => {
    const r = walker('B').walk([P(92.5, 102), P(106, 102)]);
    expect(r.blocked).toBe(false);
    expect(r.path[r.path.length - 1]).toEqual(P(106, 102));
    expect(octilinear(r.path)).toBe(true);
    expect(clean(r.path, 'B')).toEqual([]);
  });

  it('走線與過孔：C 穿過 Y 的走線與 Z 的過孔', () => {
    const r = walker('C').walk([P(92.5, 108), P(109, 108)]);
    expect(r.blocked).toBe(false);
    expect(r.path[r.path.length - 1]).toEqual(P(109, 108));
    expect(octilinear(r.path)).toBe(true);
    expect(clean(r.path, 'C')).toEqual([]);
  });

  it('板框：往上拉出板外時停在板框的間距前面', () => {
    const r = walker('A').walk([P(92.5, 93), P(92.5, 89)]);
    expect(r.blocked).toBe(true);
    const end = r.path[r.path.length - 1]!;
    expect(end.x).toBeCloseTo(92.5);
    // 板框 y=90、間距 0.5、線寬一半 0.1
    expect(end.y).toBeCloseTo(90.6);
    expect(clean(r.path, 'A')).toEqual([]);
  });

  it('沒有障礙物時原樣', () => {
    const r = walker('A').walk([P(92.5, 93), P(96, 93), P(97.5, 94.5)]);
    expect(r.path).toEqual([P(92.5, 93), P(96, 93), P(97.5, 94.5)]);
    expect(r.blocked).toBe(false);
  });

  it('兩段 45° 的線頭（先直後斜）穿過 P1 也繞得過去', () => {
    const r = walker('A').walk([P(92.5, 93), P(103, 93), P(106, 96)]);
    expect(r.path[r.path.length - 1]).toEqual(P(106, 96));
    expect(octilinear(r.path)).toBe(true);
    expect(clean(r.path, 'A')).toEqual([]);
  });
});

describe('合成重疊的八角形', () => {
  it('U2 一排焊盤（間距 0.37 < 2×0.3）合成一個矩形；P1 自己一個', () => {
    const w = walker('B');
    const [pad] = w.hullsNear([P(102.5, 101.365)]).filter((h) => insideHull(h, P(102.5, 101.365)));
    expect(pad).toBeDefined();
    const c = w.clusterOf(pad!);
    expect(c.members).toHaveLength(6);
    // x 101.45～103.55、y 98.075～105.925
    expect(c.h[0]).toBeCloseTo(103.55);
    expect(-c.h[4]!).toBeCloseTo(101.45);
    expect(-c.h[6]!).toBeCloseTo(98.075);
    expect(c.h[2]).toBeCloseTo(105.925);
    const wa = walker('A');
    const p1 = wa.hullsNear([P(102.5, 93)]).find((h) => insideHull(h, P(102.5, 93)))!;
    expect(wa.clusterOf(p1)).toBe(p1);
    expect(hullsOverlap(pad!, p1)).toBe(false);
  });
});

/** KiCad 存下來的走線（rec-pcb57 B1、rec-pcb58 B2）：起點、游標、先斜與否 → 點。 */
const KICAD: [string, string, Vec2, Vec2, boolean, number[][]][] = [
  ['wpad', 'A', P(92.5, 93), P(106, 93), false, [[92.5, 93], [93.7, 91.8], [104.8, 91.8], [106, 93]]],
  ['wpadin', 'A', P(92.5, 93), P(102.5, 93), false, [[92.5, 93], [101.3, 93]]],
  ['wdiag', 'A', P(92.5, 93), P(106, 96.5), true, [[92.5, 93], [96, 96.5], [106, 96.5]]],
  ['wrow', 'B', P(92.5, 102), P(106, 102), false, [[92.5, 102], [96.425, 98.075], [103.55, 98.075], [106, 100.525], [106, 102]]],
  ['wtrk', 'C', P(92.5, 108), P(103, 108), false, [[92.5, 108], [94.4, 106.1], [101.1, 106.1], [103, 108]]],
  ['wvia', 'C', P(92.5, 108), P(109, 108), false, [[92.5, 108], [94.4, 106.1], [107.1, 106.1], [109, 108]]],
  ['wback', 'A', P(92.5, 93), P(99, 93), false, [[92.5, 93], [99, 93]]],
  ['woffd', 'A', P(92.5, 93), P(106, 93.5), false, [[92.5, 93], [93.7, 94.2], [105.3, 94.2], [106, 93.5]]],
  ['woffu', 'A', P(92.5, 93), P(106, 92.5), false, [[92.5, 93], [93.7, 91.8], [105.3, 91.8], [106, 92.5]]],
  ['wedge', 'A', P(92.5, 93), P(92.5, 89), false, [[92.5, 93], [92.5, 90.6]]],
  ['wedge2', 'A', P(92.5, 93), P(97, 90), false, [[92.5, 93], [94.6, 93], [97, 90.6]]],
  ['wdead', 'B', P(92.5, 102), P(102.5, 102), false, [[92.5, 102], [101.45, 102]]],
  ['whist', 'B', P(92.5, 102), P(108, 102), false, [[92.5, 102], [96.425, 98.075], [104.075, 98.075], [108, 102]]],
];

describe('和 KiCad 比對（rec-pcb57、58）', () => {
  for (const [name, net, from, to, diag, want] of KICAD)
    it(name, () => {
      const r = walker(net).walkHead(from, to, diag);
      expect(r.path.map((p) => [+p.x.toFixed(4), +p.y.toFixed(4)])).toEqual(want);
      expect(clean(r.path, net)).toEqual([]);
    });
});
