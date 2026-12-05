import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { runBoardDrc } from './drc';
import { DEFAULT_CONSTRAINTS } from './setup';

describe('pcb-core DRC engine', () => {
  it('detects narrow tracks, small vias, annular ring, clearance, and respects exclusions', () => {
    const doc = BoardDoc.create({ copperLayers: 2 });
    doc.addSegment({ start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, width: 0.1, layer: 'F.Cu', net: 'SIG1' });
    doc.addVia({ at: { x: 2, y: 0.25 }, size: 0.4, drill: 0.3, net: 'SIG2' });
    const board = doc.shape();

    const violations = runBoardDrc(board, DEFAULT_CONSTRAINTS);
    expect(violations.some((v) => v.type === 'track_width' && v.fix?.action === 'widen_track')).toBe(true);
    expect(violations.some((v) => v.type === 'via_diameter')).toBe(true);
    expect(violations.some((v) => v.type === 'annular_ring')).toBe(true);
    expect(violations.some((v) => v.type === 'clearance')).toBe(true);

    const ex = new Set(['track_width:0']);
    const withEx = runBoardDrc(board, DEFAULT_CONSTRAINTS, ex);
    expect(withEx.find((v) => v.id === 'track_width:0')?.excluded).toBe(true);
  });
});
