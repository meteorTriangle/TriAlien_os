// 電路板畫布的編譯（D15-4）：批次、順序、格子分批、視窗裁切與填色方向。
import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { fs } from '@webos/eda-core/testing/env';
import type { Prim } from '@webos/fp-editor';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { boxesIntersect, compileBoard, visibleBox, type PathSink } from './board-canvas';
import { buildBoardScene, pcbPalette } from './scene';

/** 記錄呼叫的假路徑。 */
class Rec implements PathSink {
  ops: string[] = [];
  moveTo(x: number, y: number): void {
    this.ops.push(`M${x},${y}`);
  }
  lineTo(x: number, y: number): void {
    this.ops.push(`L${x},${y}`);
  }
  closePath(): void {
    this.ops.push('Z');
  }
  arc(x: number, y: number, r: number): void {
    this.ops.push(`A${x},${y},${r}`);
  }
  ellipse(x: number, y: number, rx: number, ry: number): void {
    this.ops.push(`E${x},${y},${rx},${ry}`);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.ops.push(`R${x},${y},${w},${h}`);
  }
  roundRect(x: number, y: number, w: number, h: number, r: number): void {
    this.ops.push(`RR${x},${y},${w},${h},${r}`);
  }
}

const pal = pcbPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);
const board = BoardDoc.parse(fs.readFileSync(new URL('./fixtures/closeup.kicad_pcb', import.meta.url).pathname, 'utf8')).shape();

describe('board canvas compiler', () => {
  it('keeps every primitive, in draw order, with fewer batches than primitives', () => {
    const scene = buildBoardScene(board, { palette: pal });
    const c = compileBoard(scene.prims, () => new Rec());
    expect(c.prims).toBe(scene.prims.length);
    const drawn = c.items.reduce((n, it) => n + (it.kind === 'text' ? 1 : it.count), 0);
    // 有寬度的填色多邊形、填色圓同時進填色與描邊兩批，所以批次計數 ≥ 圖元數
    expect(drawn).toBeGreaterThanOrEqual(scene.prims.length);
    expect(c.items.length).toBeLessThan(scene.prims.length);
    // 圖層的先後：每一段第一次出現的位置照場景的順序
    const firstScene = [...new Set(scene.prims.map((p) => p.layer))];
    const firstItems = [...new Set(c.items.map((it) => it.layer.replace(/:ring$/, '')))];
    expect(firstItems).toEqual(firstScene);
  });

  it('draws all via rings before the via holes (parts sorted, then batched)', () => {
    const scene = buildBoardScene(board, { palette: pal, padClearance: false });
    const vias = compileBoard(scene.prims, () => new Rec()).items.filter((it) => it.layer === 'via' && it.kind === 'path');
    const holeAt = vias.findIndex((it) => it.kind === 'path' && it.color === pal.viaHole.hex);
    const ringAt = vias.findIndex((it) => it.kind === 'path' && it.color === pal.layers['F.Cu']!.hex);
    expect(ringAt).toBeGreaterThanOrEqual(0);
    expect(holeAt).toBeGreaterThan(ringAt);
  });

  it('splits batches by tile so the viewport can skip them', () => {
    const line = (x: number): Prim => ({ kind: 'poly', layer: 'F.Cu', color: '#c83434', alpha: 1, pts: [{ x, y: 0 }, { x: x + 1, y: 0 }], width: 0.2, fill: false, closed: false });
    const c = compileBoard([line(0), line(2), line(50), line(52)], () => new Rec(), 10);
    expect(c.items.length).toBe(2);
    expect(c.items.map((it) => (it.kind === 'path' ? it.count : 0))).toEqual([2, 2]);
    const vis = visibleBox({ scale: 10, cx: 0, cy: 0 }, 200, 100);
    expect(vis).toEqual({ minX: -10, maxX: 10, minY: -5, maxY: 5 });
    expect(c.items.filter((it) => boxesIntersect(it.box, vis)).length).toBe(1);
  });

  it('turns filled rings the same way so overlapping shapes in one path do not cancel', () => {
    const sq = (pts: [number, number][]): Prim => ({ kind: 'poly', layer: 'F.Cu', color: '#c83434', alpha: 0.6, pts: pts.map(([x, y]) => ({ x, y })), width: 0, fill: true, closed: true });
    const cw = sq([[0, 0], [1, 0], [1, 1], [0, 1]]);
    const ccw = sq([[0, 0], [0, 1], [1, 1], [1, 0]]);
    const c = compileBoard([cw, ccw], () => new Rec());
    const ops = (c.items[0] as unknown as { path: Rec }).path.ops;
    expect(ops.slice(0, 5)).toEqual(['M0,0', 'L1,0', 'L1,1', 'L0,1', 'Z']);
    expect(ops.slice(5, 10)).toEqual(['M1,0', 'L1,1', 'L0,1', 'L0,0', 'Z']);
  });

  it('uses native shapes for axis-aligned pads and starts every circle with a move', () => {
    const scene = buildBoardScene(board, { palette: pal, padClearance: false });
    const ops = compileBoard(scene.prims, () => new Rec())
      .items.flatMap((it) => (it.kind === 'path' ? (it.path as Rec).ops : []));
    expect(ops.some((o) => o.startsWith('R') || o.startsWith('RR'))).toBe(true);
    ops.forEach((o, i) => o.startsWith('A') && expect(ops[i - 1]!.startsWith('M')).toBe(true));
  });
});
