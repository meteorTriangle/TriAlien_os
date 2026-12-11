// 拖曳走線的幾何（16-H，rec-pcb67／68）。整條錄製的存檔比對在 route.oracle.test.ts，這裡是個別的規則。
import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { RouteWorld, Walker } from '@webos/pcb-core';
import { DragSession, dragSegment45, dragStart, optimizeEntire } from './track-drag';
import { ROUTE_FIXTURES } from './testing/route-replay';

const board = () => BoardDoc.parse(fs.readFileSync(path.join(ROUTE_FIXTURES, 'base-routed-drag.kicad_pcb'), 'utf8')).shape();
const N1 = [
  { x: 93, y: 94 },
  { x: 98, y: 94 },
  { x: 103, y: 94 },
  { x: 110, y: 94 },
];

describe('拖曳走線（16-H）', () => {
  it('D 拖一段：共線的鄰段用 45° 往內接；拖太遠時這段消失、接在交點（dseg、dbig）', () => {
    expect(dragSegment45(N1, 1, { x: 100, y: 94 }, { x: 100, y: 92 })).toEqual([N1[0], N1[1], { x: 100, y: 92 }, { x: 101, y: 92 }, N1[2], N1[3]]);
    // 游標斜著走：只看法線方向（dsegx）
    expect(dragSegment45(N1, 1, { x: 100, y: 94 }, { x: 101.5, y: 92 })).toEqual(dragSegment45(N1, 1, { x: 100, y: 94 }, { x: 100, y: 92 }));
    expect(dragSegment45(N1, 1, { x: 100, y: 94 }, { x: 100, y: 91 })).toEqual([N1[0], N1[1], { x: 100.5, y: 91.5 }, N1[2], N1[3]]);
  });

  it('G 拖一段是拖比較近的端點，近的是線的最後一點時拖起點（gseg1、gsegn、gsegp、gseg）', () => {
    const b = board();
    const v = (x: number, y: number) => {
      const s = dragStart(b, { x, y }, 'free', 'F.Cu');
      return s?.kind === 'corner' ? s.line.pts[s.vertex] : null;
    };
    expect(v(100, 94)).toEqual({ x: 98, y: 94 });
    expect(v(102, 94)).toEqual({ x: 103, y: 94 });
    expect(v(94, 94)).toEqual({ x: 93, y: 94 });
    expect(v(104, 103)).toEqual({ x: 96, y: 103 });
    // D 在段中間是拖段，在轉角上是拖轉角，在過孔上是拖過孔
    expect(dragStart(b, { x: 100, y: 94 }, '45', 'F.Cu')?.kind).toBe('segment');
    expect(dragStart(b, { x: 106, y: 96 }, '45', 'F.Cu')?.kind).toBe('corner');
    expect(dragStart(b, { x: 99, y: 100 }, '45', 'F.Cu')?.kind).toBe('via');
  });

  it('沒有動就不算改了；拖曳中藏掉整條舊線', () => {
    const b = board();
    const s = new DragSession(dragStart(b, { x: 100, y: 94 }, '45', 'F.Cu')!, { mode: '45' });
    expect(s.changed).toBe(false);
    expect(s.hidden.size).toBe(3);
    s.update({ x: 100, y: 92 });
    expect(s.changed).toBe(true);
  });

  it('Optimize entire track being dragged：從後面往前合併轉角，轉角留在線上（dcornoe、dsegoe）', () => {
    const pts = [
      { x: 93, y: 96 },
      { x: 103, y: 96 },
      { x: 105, y: 98 },
      { x: 108, y: 98 },
      { x: 110, y: 100 },
    ];
    expect(optimizeEntire(pts, [{ x: 105, y: 98 }])).toEqual([pts[0], pts[1], { x: 107, y: 100 }, pts[4]]);
    const seg = [N1[0]!, N1[1]!, { x: 100, y: 92 }, { x: 101, y: 92 }, N1[2]!, N1[3]!];
    expect(optimizeEntire(seg, [seg[2]!, seg[3]!])).toEqual([N1[0], { x: 95, y: 92 }, { x: 108, y: 92 }, N1[3]]);
  });

  it('拖曳的繞行只合沿邊碰到的八角形（dobst2：上緣是 N3 走線的 97.6，不是重疊的 U1.3 焊盤的 97.3）', () => {
    const b = board();
    const world = new RouteWorld(b, {});
    const path = [
      { x: 93, y: 96 },
      { x: 96.5, y: 99.5 },
      { x: 109.5, y: 99.5 },
      { x: 110, y: 100 },
    ];
    const opts = { world, net: 'N2', layer: 'F.Cu', width: 0.2 };
    const touch = new Walker({ ...opts, cluster: 'touch' }).walk(path, { smooth: false }).path;
    expect(touch[1]!.y).toBeCloseTo(97.6, 6);
    expect(touch[2]!.x).toBeCloseTo(97.448529, 5);
    const overlap = new Walker(opts).walk(path, { smooth: false }).path;
    expect(overlap[1]!.y).toBeCloseTo(97.3, 6);
  });
});
