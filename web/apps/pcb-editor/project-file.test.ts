// .kicad_pro 的寫回（15-F2b）：只換 board.design_settings 的 drc_exclusions／rule_severities，其他位元組（KiCad 的 1.0 寫法）不動。
import { describe, expect, it } from 'vitest';
import { projectText } from './project-file';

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

  it('falls back to a full rewrite when the key is missing', () => {
    const out = projectText('{}', { board: { design_settings: { drc_exclusions: [] } } }, ['drc_exclusions']);
    expect(JSON.parse(out)).toEqual({ board: { design_settings: { drc_exclusions: [] } } });
  });
});
