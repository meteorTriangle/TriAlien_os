// 轉角模式（16-C，rec-pcb61）：90° 的兩段、弧形轉角的切線長與半徑、存檔的弧（逐 nm 對照 KiCad 10.0.8 存下來的值）。
import { describe, expect, it } from 'vitest';
import { CORNER_TEXT, cornerPath, nextCornerMode, path90, roundPath, segsPolyline, type HeadSeg } from './corner';
import { PostureTracer } from './route';

const P = (x: number, y: number): { x: number; y: number } => ({ x, y });
const fmt = (s: HeadSeg): string =>
  s.mid ? `arc ${s.a.x},${s.a.y} ${s.mid.x},${s.mid.y} ${s.b.x},${s.b.y}` : `seg ${+s.a.x.toFixed(6)},${+s.a.y.toFixed(6)} ${+s.b.x.toFixed(6)},${+s.b.y.toFixed(6)}`;
const arc45 = (a: { x: number; y: number }, b: { x: number; y: number }, diag = false): string[] =>
  roundPath(cornerPath(a, b, 'rounded45', { diagonalFirst: diag, horizontalFirst: true }), true).map(fmt);

describe('轉角模式', () => {
  it('Ctrl+/ 的順序與訊息面板的文字（rec-pcb61 cyc-0～5）', () => {
    const seen = ['mitred45' as const];
    for (let i = 0; i < 4; i++) seen.push(nextCornerMode(seen[seen.length - 1]!) as never);
    expect(seen.map((m) => CORNER_TEXT[m])).toEqual(['45-degree', '45-degree rounded', '90-degree', '90-degree rounded', '45-degree']);
  });

  it('90°：兩段水平／垂直', () => {
    expect(path90(P(96, 106), P(104, 110), true)).toEqual([P(96, 106), P(104, 106), P(104, 110)]);
    expect(path90(P(96, 106), P(104, 110), false)).toEqual([P(96, 106), P(96, 110), P(104, 110)]);
    expect(path90(P(96, 106), P(104, 106), false)).toEqual([P(96, 106), P(104, 106)]);
  });

  it('90° 的姿態：預設先走長的軸（a90、a90b），軌跡先往下就先垂直（m90t），/ 換另一個（m90p）', () => {
    const t = new PostureTracer();
    t.reset(P(96, 106), false, false);
    expect(t.horizontalFirst(P(104, 110))).toBe(true);
    expect(t.horizontalFirst(P(99, 110))).toBe(false);
    t.add(P(96, 108), 1.77);
    expect(t.horizontalFirst(P(104, 110))).toBe(false);
    const u = new PostureTracer();
    u.reset(P(96, 106), false, false);
    u.toggle(true, P(104, 110));
    expect(u.horizontalFirst(P(104, 110))).toBe(false);
  });

  it('弧 45：切線長取較短的那段，存檔的點和 KiCad 相同', () => {
    // cyc：直 4、斜 5.657 → 弧從起點開始
    expect(arc45(P(96, 106), P(104, 110))).toEqual(['arc 96,106 99.695518,106.735084 102.828427,108.828427', 'seg 102.828427,108.828427 104,110']);
    // a45c：直 7、斜 1.414 → 弧結束在終點
    expect(arc45(P(96, 103), P(104, 104))).toEqual(['seg 96,103 101.585786,103', 'arc 101.585786,103 102.892349,103.259892 104,104']);
    // acl 第二段（從 (101,107) 先斜到 (108,105)）
    expect(arc45(P(101, 107), P(108, 105), true)).toEqual(['arc 101,107 103.215301,105.519783 105.828427,105', 'seg 105.828427,105 108,105']);
    // apad：KiCad 的中點 x 是 105.569397（差 1 nm）
    const ap = roundPath(cornerPath(P(93, 96), P(110, 100), 'rounded45', { diagonalFirst: false, horizontalFirst: true }), true);
    expect(ap.map(fmt)[0]).toBe('seg 93,96 100.343146,96');
    expect(Math.abs(ap[1]!.mid!.x - 105.569397)).toBeLessThan(1.5e-6);
    expect(ap[1]!.mid!.y).toBe(97.039566);
  });

  it('弧 90：半徑＝較短的那段（a90、a90c）', () => {
    const a90 = (a: { x: number; y: number }, b: { x: number; y: number }): string[] => roundPath(path90(a, b, true), true).map(fmt);
    expect(a90(P(96, 106), P(104, 110))).toEqual(['seg 96,106 100,106', 'arc 100,106 102.828427,107.171573 104,110']);
    expect(a90(P(96, 103), P(104, 104))).toEqual(['seg 96,103 103,103', 'arc 103,103 103.707107,103.292893 104,104']);
  });

  it('沒有轉角、直線模式：原樣的段；畫圖用的折線包含弧上的點', () => {
    expect(roundPath([P(0, 0), P(5, 0)], true).map(fmt)).toEqual(['seg 0,0 5,0']);
    expect(roundPath([P(0, 0), P(4, 0), P(6, 2)], false).map(fmt)).toEqual(['seg 0,0 4,0', 'seg 4,0 6,2']);
    const segs = roundPath(cornerPath(P(96, 106), P(104, 110), 'rounded45', { diagonalFirst: false, horizontalFirst: true }), true);
    const pl = segsPolyline(segs, P(96, 106));
    expect(pl.length).toBeGreaterThan(5);
    expect(pl[pl.length - 1]).toEqual(P(104, 110));
  });
});
