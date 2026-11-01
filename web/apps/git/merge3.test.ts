import { describe, expect, it } from 'vitest';
import { diffMatches } from './lcs';
import { conflictIndexes, diff3, hasConflictMarkers, joinLines, merge3, renderLines, renderText, splitLines, unresolvedCount, type Choice } from './merge3';

describe('lcs', () => {
  it('找出共同子序列', () => {
    const a = 'ABCABBA'.split('');
    const b = 'CBABAC'.split('');
    expect(diffMatches(a, b).length).toBe(4);
  });
  it('完全相同／完全不同／空', () => {
    expect(diffMatches([1, 2, 3], [1, 2, 3]).length).toBe(3);
    expect(diffMatches([1, 2], [3, 4])).toEqual([]);
    expect(diffMatches([], [1])).toEqual([]);
  });
  it('配對遞增且確實相等', () => {
    const a = Array.from({ length: 300 }, (_, i) => i % 17);
    const b = Array.from({ length: 280 }, (_, i) => (i * 3) % 17);
    const m = diffMatches(a, b);
    for (let i = 0; i < m.length; i++) {
      expect(a[m[i].a]).toBe(b[m[i].b]);
      if (i) {
        expect(m[i].a).toBeGreaterThan(m[i - 1].a);
        expect(m[i].b).toBeGreaterThan(m[i - 1].b);
      }
    }
  });
  it('差異量超過上限時退化為前後綴', () => {
    const a = Array.from({ length: 50 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 50 }, (_, i) => `b${i}`);
    expect(diffMatches(a, b, undefined, 10)).toEqual([]);
  });
});

describe('merge3 文字', () => {
  it('splitLines／joinLines 保留檔尾換行', () => {
    expect(splitLines('a\nb\n')).toEqual({ lines: ['a', 'b'], eol: true });
    expect(splitLines('a\nb')).toEqual({ lines: ['a', 'b'], eol: false });
    expect(splitLines('')).toEqual({ lines: [], eol: false });
    expect(joinLines(['a', 'b'], true)).toBe('a\nb\n');
  });
});

describe('diff3', () => {
  const L = (s: string) => s.split(' ').filter(Boolean);

  it('只有一邊修改：自動採用', () => {
    const c = diff3(L('a b c'), L('a B c'), L('a b c'));
    expect(c.map((x) => x.kind)).toEqual(['stable', 'ours', 'stable']);
    expect(renderLines(c, new Map())).toEqual(L('a B c'));
    const d = diff3(L('a b c'), L('a b c'), L('a b C'));
    expect(renderLines(d, new Map())).toEqual(L('a b C'));
  });

  it('兩邊修改不同處：都套用，沒有衝突', () => {
    const c = diff3(L('a b c d e'), L('A b c d e'), L('a b c d E'));
    expect(conflictIndexes(c)).toEqual([]);
    expect(renderLines(c, new Map())).toEqual(L('A b c d E'));
  });

  it('兩邊做相同修改：same', () => {
    const c = diff3(L('a b c'), L('a X c'), L('a X c'));
    expect(c.map((x) => x.kind)).toEqual(['stable', 'same', 'stable']);
  });

  it('同處不同修改：衝突，未解決時輸出標記', () => {
    const c = diff3(L('a b c'), L('a X c'), L('a Y c'));
    expect(conflictIndexes(c)).toEqual([1]);
    expect(unresolvedCount(c, new Map())).toBe(1);
    expect(renderLines(c, new Map())).toEqual(['a', '<<<<<<< ours', 'X', '=======', 'Y', '>>>>>>> theirs', 'c']);
  });

  it('逐一解決：ours／theirs／both／both-rev／base', () => {
    const c = diff3(L('a b c'), L('a X c'), L('a Y c'));
    const r = (ch: Choice) => renderLines(c, new Map([[1, ch]]));
    expect(r('ours')).toEqual(L('a X c'));
    expect(r('theirs')).toEqual(L('a Y c'));
    expect(r('both')).toEqual(L('a X Y c'));
    expect(r('both-rev')).toEqual(L('a Y X c'));
    expect(r('base')).toEqual(L('a b c'));
    expect(unresolvedCount(c, new Map([[1, 'ours']]))).toBe(0);
  });

  it('一邊刪除、另一邊修改：衝突', () => {
    const c = diff3(L('a b c'), L('a c'), L('a B c'));
    expect(conflictIndexes(c).length).toBe(1);
    const k = c[conflictIndexes(c)[0]];
    expect(k.ours).toEqual([]);
    expect(k.theirs).toEqual(['B']);
  });

  it('一邊刪除、另一邊沒動：刪除生效', () => {
    expect(renderLines(diff3(L('a b c'), L('a c'), L('a b c')), new Map())).toEqual(L('a c'));
  });

  it('兩邊各自新增（沒有 base）', () => {
    const m = merge3(undefined, 'x\ny\n', 'x\nz\n');
    expect(m.chunks.some((c) => c.kind === 'conflict')).toBe(true);
    const same = merge3(undefined, 'x\n', 'x\n');
    expect(renderText(same, new Map())).toBe('x\n');
  });

  it('多個衝突各自獨立', () => {
    const c = diff3(L('a b c d e'), L('a X c Y e'), L('a P c Q e'));
    expect(conflictIndexes(c).length).toBe(2);
    const [i, j] = conflictIndexes(c);
    expect(renderLines(c, new Map<number, Choice>([[i, 'ours'], [j, 'theirs']]))).toEqual(L('a X c Q e'));
  });

  it('檔尾換行：兩邊不同時採用與 base 不同的那一邊', () => {
    expect(merge3('a\n', 'a\nb\n', 'a\n').eol).toBe(true);
    expect(merge3('a', 'a', 'a\n').eol).toBe(true);
    expect(renderText(merge3('a\nb', 'a\nB', 'a\nb'), new Map())).toBe('a\nB');
  });

  it('大檔案效能：5000 行、少量修改', () => {
    const base = Array.from({ length: 5000 }, (_, i) => `line ${i}`);
    const ours = [...base];
    const theirs = [...base];
    ours[100] = 'ours change';
    theirs[4000] = 'theirs change';
    const t = performance.now();
    const c = diff3(base, ours, theirs);
    expect(performance.now() - t).toBeLessThan(500);
    expect(conflictIndexes(c)).toEqual([]);
  });

  it('hasConflictMarkers', () => {
    expect(hasConflictMarkers('a\n<<<<<<< ours\nb\n')).toBe(true);
    expect(hasConflictMarkers('a\nb\n')).toBe(false);
    expect(hasConflictMarkers('x =======\n')).toBe(false);
  });
});
