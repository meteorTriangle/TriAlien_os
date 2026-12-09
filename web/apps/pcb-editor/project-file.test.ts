// .kicad_pro 的寫回（15-F2b）：只換 board.design_settings 的 drc_exclusions／rule_severities，其他位元組（KiCad 的 1.0 寫法）不動。
import { describe, expect, it } from 'vitest';
import { projectText, setJsonPath } from './project-file';

const ORIGINAL = `{
  "board": {
    "design_settings": {
      "defaults": {
        "board_outline_line_width": 1.0
      },
      "drc_exclusions": [],
      "rule_severities": {
        "clearance": "error",
        "shorting_items": "error"
      }
    }
  },
  "erc": {
    "rule_severities": {
      "bus_definition_conflict": "error"
    }
  }
}
`;

describe('projectText', () => {
  it('replaces drc_exclusions with KiCad indentation and keeps the rest byte for byte', () => {
    const p = JSON.parse(ORIGINAL);
    p.board.design_settings.drc_exclusions = [['clearance|1|2|a|b', 'note']];
    const out = projectText(ORIGINAL, p, ['drc_exclusions']);
    expect(out).toBe(ORIGINAL.replace('"drc_exclusions": [],', '"drc_exclusions": [\n        [\n          "clearance|1|2|a|b",\n          "note"\n        ]\n      ],'));
    expect(out).toContain('"board_outline_line_width": 1.0');
  });

  it('writes rule_severities sorted and leaves the ERC severities alone', () => {
    const p = JSON.parse(ORIGINAL);
    p.board.design_settings.rule_severities.shorting_items = 'warning';
    p.board.design_settings.rule_severities.annular_width = 'ignore';
    const out = projectText(ORIGINAL, p, ['rule_severities']);
    expect(out).toContain('"rule_severities": {\n        "annular_width": "ignore",\n        "clearance": "error",\n        "shorting_items": "warning"\n      }');
    expect(out).toContain('"bus_definition_conflict": "error"');
  });

  it('inserts a missing path in sorted position, building parents', () => {
    const p = JSON.parse(ORIGINAL);
    p.board.design_settings.rules = { min_clearance: 0, min_resolved_spokes: 2, max_error: 0.005 };
    const out = projectText(ORIGINAL, p, ['board.design_settings.rules']);
    expect(out).toContain('      "rule_severities": {');
    expect(out).toContain('      "rules": {\n        "max_error": 0.005,\n        "min_clearance": 0.0,\n        "min_resolved_spokes": 2\n      }\n    }');
    expect(JSON.parse(out).board.design_settings.rules.min_resolved_spokes).toBe(2);
    const tv = projectText(ORIGINAL, { ...p, text_variables: { MYVAR: 'hello' } }, ['text_variables']);
    expect(tv.endsWith('  },\n  "text_variables": {\n    "MYVAR": "hello"\n  }\n}\n')).toBe(true);
  });

  it('keeps the original number style of a replaced value (1.0 stays 1.0, 2 stays 2)', () => {
    const t = '{\n  "a": {\n    "w": [\n      0.0,\n      0.25\n    ],\n    "n": 3\n  }\n}\n';
    expect(setJsonPath(t, ['a', 'w'], [0, 1, 0.3])).toBe('{\n  "a": {\n    "w": [\n      0.0,\n      1.0,\n      0.3\n    ],\n    "n": 3\n  }\n}\n');
    expect(setJsonPath(t, ['a', 'n'], 4)).toContain('"n": 4\n');
  });

  it('deletes a member and its comma', () => {
    const t = '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n';
    expect(setJsonPath(t, ['b'], undefined)).toBe('{\n  "a": 1,\n  "c": 3\n}\n');
    expect(setJsonPath(t, ['a'], undefined)).toBe('{\n  "b": 2,\n  "c": 3\n}\n');
    expect(setJsonPath(t, ['c'], undefined)).toBe('{\n  "a": 1,\n  "b": 2\n}\n');
    expect(setJsonPath('{ "x": ', ['x'], 1)).toBeNull();
  });

  it('builds the whole path in an empty file', () => {
    const out = projectText('{}', { board: { design_settings: { drc_exclusions: [] } } }, ['drc_exclusions']);
    expect(JSON.parse(out)).toEqual({ board: { design_settings: { drc_exclusions: [] } } });
  });
});
