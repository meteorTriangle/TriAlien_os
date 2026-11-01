import { describe, expect, it } from 'vitest';
import type { FileInfo } from '../../src/api';
import { Selection, clipKey, filterHidden, isWithin, parseClip, planTransfer, sortEntries } from './model';

const f = (name: string, is_dir = false, size = 0, mod_time = '2025-01-01T00:00:00Z'): FileInfo =>
  ({ name, path: `user:/${name}`, is_dir, size, mod_time, mode: 0o644 }) as unknown as FileInfo;

describe('sortEntries', () => {
  const list = [f('b10.txt', false, 5), f('B2.txt', false, 50), f('zdir', true), f('adir', true), f('a.txt', false, 5, '2025-02-01T00:00:00Z')];

  it('folders first, natural name order', () => {
    expect(sortEntries(list, { key: 'name', desc: false }).map((x) => x.name)).toEqual(['adir', 'zdir', 'a.txt', 'B2.txt', 'b10.txt']);
  });

  it('desc keeps folders first', () => {
    expect(sortEntries(list, { key: 'name', desc: true }).map((x) => x.name)).toEqual(['zdir', 'adir', 'b10.txt', 'B2.txt', 'a.txt']);
  });

  it('size and mtime with name tie-break', () => {
    expect(sortEntries(list, { key: 'size', desc: false }).map((x) => x.name).slice(2)).toEqual(['a.txt', 'b10.txt', 'B2.txt']);
    expect(sortEntries(list, { key: 'mtime', desc: true }).map((x) => x.name)[2]).toBe('a.txt');
  });

  it('does not mutate input', () => {
    const copy = [...list];
    sortEntries(list, { key: 'size', desc: true });
    expect(list).toEqual(copy);
  });

  it('filterHidden', () => {
    const l = [f('.git', true), f('a')];
    expect(filterHidden(l, false).map((x) => x.name)).toEqual(['a']);
    expect(filterHidden(l, true)).toHaveLength(2);
  });
});

describe('Selection', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];

  it('click / ctrl / shift', () => {
    const s = new Selection();
    s.click(order, 'b');
    expect([...s.selected]).toEqual(['b']);
    s.click(order, 'd', { shift: true });
    expect(s.ordered(order)).toEqual(['b', 'c', 'd']);
    s.click(order, 'a', { ctrl: true });
    expect(s.ordered(order)).toEqual(['a', 'b', 'c', 'd']);
    s.click(order, 'c', { ctrl: true });
    expect(s.ordered(order)).toEqual(['a', 'b', 'd']);
    s.click(order, 'e');
    expect(s.ordered(order)).toEqual(['e']);
  });

  it('move with arrows', () => {
    const s = new Selection();
    expect(s.move(order, 1)).toBe('a');
    expect(s.move(order, 1)).toBe('b');
    expect(s.move(order, 1, true)).toBe('c');
    expect(s.ordered(order)).toEqual(['b', 'c']);
    expect(s.move(order, 100)).toBe('e');
    expect(s.move([], 1)).toBeNull();
    const t = new Selection();
    expect(t.move(order, -1)).toBe('e');
  });

  it('selectAll / retain / clear', () => {
    const s = new Selection();
    s.click(order, 'c');
    s.selectAll(order);
    expect(s.selected.size).toBe(5);
    s.retain(['a', 'b']);
    expect(s.ordered(order)).toEqual(['a', 'b']);
    expect(s.anchor).toBeNull();
    s.clear();
    expect(s.selected.size).toBe(0);
  });
});

describe('clipboard', () => {
  it('clipKey is per user', () => {
    expect(clipKey('u1')).not.toBe(clipKey('u2'));
  });

  it('parseClip validates untrusted data', () => {
    expect(parseClip({ op: 'copy', paths: ['user:/a'] })).toEqual({ op: 'copy', paths: ['user:/a'] });
    expect(parseClip({ op: 'cut', paths: ['user:/a', 'user:/b'] })?.op).toBe('cut');
    for (const bad of [
      null,
      'x',
      42,
      { op: 'delete', paths: ['user:/a'] },
      { op: 'copy', paths: [] },
      { op: 'copy', paths: 'user:/a' },
      { op: 'copy', paths: [1] },
      { op: 'copy', paths: [''] },
      { op: 'copy', paths: ['x'.repeat(4097)] },
      { op: 'copy', paths: Array(10001).fill('user:/a') },
    ]) {
      expect(parseClip(bad), JSON.stringify(bad)?.slice(0, 40)).toBeNull();
    }
  });
});

describe('planTransfer', () => {
  it('isWithin', () => {
    expect(isWithin('user:/a/b', 'user:/a')).toBe(true);
    expect(isWithin('user:/a', 'user:/a')).toBe(true);
    expect(isWithin('user:/ab', 'user:/a')).toBe(false);
    expect(isWithin('user:/x', 'user:/')).toBe(true);
  });

  it('copies with auto rename, never overwrites', () => {
    const r = planTransfer(['user:/a/x.txt', 'user:/b/x.txt'], 'user:/c', ['x.txt'], 'copy');
    expect(r.steps).toEqual([
      { src: 'user:/a/x.txt', dst: 'user:/c/x (2).txt' },
      { src: 'user:/b/x.txt', dst: 'user:/c/x (3).txt' },
    ]);
    expect(r.skipped).toEqual([]);
  });

  it('copy into same folder makes a duplicate', () => {
    const r = planTransfer(['user:/a/x.txt'], 'user:/a', ['x.txt'], 'copy');
    expect(r.steps).toEqual([{ src: 'user:/a/x.txt', dst: 'user:/a/x (2).txt' }]);
  });

  it('skips moves into the same parent and into itself', () => {
    const r = planTransfer(['user:/a/x.txt', 'user:/d', 'user:/e'], 'user:/a', ['x.txt'], 'move');
    expect(r.skipped).toEqual(['user:/a/x.txt']);
    expect(r.steps.map((s) => s.dst)).toEqual(['user:/a/d', 'user:/a/e']);
    const self = planTransfer(['user:/a'], 'user:/a/sub', [], 'copy');
    expect(self.steps).toEqual([]);
    expect(self.skipped).toEqual(['user:/a']);
  });

  it('works from the volume root', () => {
    expect(planTransfer(['user:/x'], 'user:/', ['x'], 'copy').steps).toEqual([{ src: 'user:/x', dst: 'user:/x (2)' }]);
    expect(planTransfer(['user:/x'], 'user:/', ['x'], 'move').skipped).toEqual(['user:/x']);
  });
});
