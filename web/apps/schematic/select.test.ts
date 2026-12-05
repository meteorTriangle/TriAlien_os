import { describe, expect, it } from 'vitest';
import { SchematicDoc } from '@webos/eda-core';
import { ambiguousHits, buildScene, clarifyLabel, filterKeyOf, hitCandidates, hitTest } from './model';

const doc = SchematicDoc.parse(`(kicad_sch (version 20250114) (generator "eeschema") (uuid "11111111-1111-1111-1111-111111111111") (paper "A4")
(wire (pts (xy 50 50) (xy 70 50)) (stroke (width 0) (type default)) (uuid "a1"))
(wire (pts (xy 60 40) (xy 60 60)) (stroke (width 0) (type default)) (uuid "a2"))
(label "NET" (at 80 50 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "a3")))`);
const scene = buildScene(doc);

describe('selection candidates', () => {
  it('reports crossing wires as ambiguous but not a single wire', () => {
    expect(ambiguousHits(hitCandidates(scene, { x: 60, y: 50 }, 1))).toHaveLength(2);
    expect(ambiguousHits(hitCandidates(scene, { x: 52, y: 50 }, 1))).toHaveLength(1);
  });

  it('skips filtered types', () => {
    const noWires = (n: Parameters<typeof filterKeyOf>[0]): boolean => filterKeyOf(n) !== 'wires';
    expect(hitTest(scene, { x: 52, y: 50 }, 1, noWires)).toBeUndefined();
    expect(filterKeyOf(hitTest(scene, { x: 80.5, y: 49.5 }, 1, noWires)!)).toBe('labels');
  });

  it('names entries for the Clarify Selection menu', () => {
    const [w] = doc.wires();
    expect(clarifyLabel(w!)).toBe('Wire (50, 50) – (70, 50)');
    expect(clarifyLabel(doc.labels()[0]!)).toBe("Label 'NET'");
  });
});
