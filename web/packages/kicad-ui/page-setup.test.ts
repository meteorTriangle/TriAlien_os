import { describe, expect, it } from 'vitest';
import { PAPER_PRESETS, expandTextVars } from './page-setup';

describe('page-setup & text vars', () => {
  it('expands ${VAR} recursively with cycle guard and preserves unknown vars', () => {
    const vars = {
      PROJECT: 'TriAlien',
      TITLE: '${PROJECT} Mainboard',
      LOOP_A: '${LOOP_B}',
      LOOP_B: '${LOOP_A}',
    };
    expect(expandTextVars('Board: ${TITLE} (${UNKNOWN})', vars)).toBe('Board: TriAlien Mainboard (${UNKNOWN})');
    expect(expandTextVars('${LOOP_A}', vars)).toMatch(/^\$\{LOOP_[AB]\}$/);
    expect(PAPER_PRESETS.find((p) => p.name === 'A4')).toEqual({ name: 'A4', widthMm: 297, heightMm: 210 });
  });
});
