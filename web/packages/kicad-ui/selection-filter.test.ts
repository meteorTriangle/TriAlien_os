import { describe, expect, it } from 'vitest';
import { FilterState, SCH_FILTER_LAYOUT, SYM_FILTER_LAYOUT } from './selection-filter';

describe('selection filter', () => {
  it('lists the same entries as KiCad for each editor', () => {
    expect(new FilterState(SCH_FILTER_LAYOUT).keys).toHaveLength(9);
    expect(new FilterState(SYM_FILTER_LAYOUT).keys).toEqual(['pins', 'text', 'graphics', 'other']);
  });

  it('toggles single types and all items, and restores saved state', () => {
    const f = new FilterState(SCH_FILTER_LAYOUT);
    expect(f.all).toBe(true);
    f.set('wires', false);
    expect(f.all).toBe(false);
    expect(f.allows('wires')).toBe(false);
    expect(new FilterState(SCH_FILTER_LAYOUT, f.serialize()).allows('wires')).toBe(false);
    f.set('all', false);
    expect(f.keys.some((k) => f.allows(k))).toBe(false);
    f.set('all', true);
    expect(f.all).toBe(true);
  });

  it('ignores malformed saved values', () => {
    for (const s of ['{', '{"wires":false}', '["nope", 3]']) expect(new FilterState(SCH_FILTER_LAYOUT, s).all).toBe(true);
  });
});
