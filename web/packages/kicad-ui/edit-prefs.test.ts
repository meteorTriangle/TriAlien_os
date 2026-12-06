import { describe, expect, it } from 'vitest';
import { EDIT_DEFAULTS, incrementLabel, normalizeEditPrefs } from './edit-prefs';

describe('標籤遞增', () => {
  it('尾端數字加遞增量並保留前導 0', () => {
    expect(incrementLabel('A1', 1)).toBe('A2');
    expect(incrementLabel('D7', 2)).toBe('D9');
    expect(incrementLabel('A009', 1)).toBe('A010');
    expect(incrementLabel('NET', 1)).toBe('NET');
    expect(incrementLabel('A1', -5)).toBe('A1');
  });
  it('偏好值正規化', () => {
    expect(normalizeEditPrefs(undefined)).toEqual(EDIT_DEFAULTS);
    expect(normalizeEditPrefs({ repeatDx: 'x', repeatDy: 50.4, labelIncrement: 1e9 })).toMatchObject({ repeatDx: 0, repeatDy: 50, labelIncrement: 100 });
  });
});
