import { describe, expect, it } from 'vitest';
import { defaultStackup, parseCustomRules, serializeCustomRules } from './setup';

describe('pcb-core Board Setup & Custom Rules', () => {
  it('round-trips KiCad custom DRC rules (.kicad_dru)', () => {
    const src = serializeCustomRules([
      { name: 'HV_Creepage', condition: "A.NetClass == 'HV'", constraintKind: 'creepage', minMm: 2.5 },
      { name: 'USB_Diff', layer: 'F.Cu', condition: "A.NetName == 'USB*'", constraintKind: 'diff_pair_gap', minMm: 0.15, optMm: 0.2 },
    ]);
    const parsed = parseCustomRules(src);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ name: 'HV_Creepage', constraintKind: 'creepage', minMm: 2.5 });
    expect(parsed[1]).toMatchObject({ name: 'USB_Diff', layer: 'F.Cu', constraintKind: 'diff_pair_gap', minMm: 0.15, optMm: 0.2 });
  });

  it('builds 2-layer and 4-layer dielectric stackups', () => {
    const s2 = defaultStackup(2, 1.6);
    expect(s2.filter((l) => l.type === 'copper')).toHaveLength(2);
    const s4 = defaultStackup(4, 1.6);
    expect(s4.filter((l) => l.type === 'copper')).toHaveLength(4);
  });
});
