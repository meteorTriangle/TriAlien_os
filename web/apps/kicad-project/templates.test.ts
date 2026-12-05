import { describe, expect, it } from 'vitest';
import { PROJECT_TEMPLATES, generateProjectFiles } from './templates';

describe('project templates', () => {
  it('generates valid .kicad_pro, .kicad_sch, .kicad_pcb, .kicad_prl', () => {
    expect(PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(2);
    const files = generateProjectFiles('my_board', 'four-layer');
    expect(Object.keys(files).sort()).toEqual([
      'my_board.kicad_pcb',
      'my_board.kicad_prl',
      'my_board.kicad_pro',
      'my_board.kicad_sch',
    ]);
    expect(files['my_board.kicad_pcb']).toContain('In1.Cu');
    expect(files['my_board.kicad_sch']).toContain('(kicad_sch');
    expect(JSON.parse(files['my_board.kicad_pro']).meta.filename).toBe('my_board.kicad_pro');
  });
});
