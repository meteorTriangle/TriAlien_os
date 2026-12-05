import { describe, expect, it } from 'vitest';
import { defaultPrl, parsePrl, serializePrl } from './prl';

describe('.kicad_prl read/write', () => {
  it('round-trips preserving unknown fields', () => {
    const raw = JSON.stringify({
      board: { active_layer: 0, custom_flag: true },
      meta: { filename: 'demo.kicad_prl', version: 5, extra_meta: 'keep' },
      pcbnew: { last_paths: { netlist: '/tmp/a.net' } },
      unknown_top: [1, 2, 3],
    });
    const prl = parsePrl(raw);
    expect(prl.unknown_top).toEqual([1, 2, 3]);
    expect(prl.meta?.extra_meta).toBe('keep');
    const out = parsePrl(serializePrl(prl));
    expect(out).toEqual(prl);
  });

  it('creates default .kicad_prl', () => {
    const d = defaultPrl('test.kicad_prl');
    expect(d.meta?.filename).toBe('test.kicad_prl');
    expect(d.meta?.version).toBe(5);
  });
});
