// 疊層的讀寫與 KiCad 的預設疊層（15-G）：答案是 KiCad 10.0.8 存出的 (stackup …)（rec-pcb20 physical、rec-pcb21 cu4／cu6／finish2）。
import { describe, expect, it } from 'vitest';
import { list, parse, serializeNode } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { defaultStackup, readStackup, stackupNode, stackupThickness, writeStackup } from './stackup';

const FIX = new URL('./fixtures/stackup/', import.meta.url).pathname;
const read = (n: string): string => fs.readFileSync(path.join(FIX, `${n}.txt`), 'utf8').trimEnd();
const text = (n: ReturnType<typeof stackupNode>): string => `\t\t${serializeNode(n, 2)}`;
const copper = (n: number): string[] => Array.from({ length: n }, (_, i) => (i === 0 ? 'F.Cu' : i === n - 1 ? 'B.Cu' : `In${i}.Cu`));

describe('stackup', () => {
  it('builds the KiCad default stackup for 2, 4 and 6 copper layers', () => {
    expect(text(stackupNode(defaultStackup(copper(2), 1.6)))).toBe(read('pcb20-physical').replace('(dielectric_constraints yes)', '(dielectric_constraints no)'));
    expect(text(stackupNode(defaultStackup(copper(4), 1.6)))).toBe(read('pcb21-cu4'));
    expect(text(stackupNode(defaultStackup(copper(6), 1.6)))).toBe(read('pcb21-cu6'));
  });

  it('writes the board finish keys like KiCad (edge_connector, edge_plating)', () => {
    const s = defaultStackup(copper(2), 1.6);
    Object.assign(s, { copperFinish: 'ENIG', edgeConnector: 'bevelled', edgePlating: true });
    expect(text(stackupNode(s))).toBe(read('pcb21-finish2'));
  });

  it('round-trips sublayers, locked thickness and colors', () => {
    const src = parse(`(setup (stackup
      (layer "F.Mask" (type "Top Solder Mask") (color "Green") (thickness 0.01))
      (layer "F.Cu" (type "copper") (thickness 0.035))
      (layer "dielectric 1" (type "prepreg") (color "FR4 natural") (thickness 0.06813 locked) (material "R-1551(W)") (epsilon_r 4.3) (loss_tangent 0.02)
        addsublayer (color "FR4 natural") (thickness 0.06813) (material "R-1551(W)") (epsilon_r 4.3) (loss_tangent 0.02))
      (layer "B.Cu" (type "copper") (thickness 0.035))
      (copper_finish "HAL lead-free") (dielectric_constraints yes) (castellated_pads yes)))`);
    const s = readStackup(src)!;
    expect(s.layers[2]!.subs).toHaveLength(2);
    expect(s.layers[2]!.subs[0]).toMatchObject({ thickness: 0.06813, locked: true, material: 'R-1551(W)', epsilonR: 4.3 });
    expect(s).toMatchObject({ copperFinish: 'HAL lead-free', dielectricConstraints: true, castellatedPads: true, edgeConnector: 'no' });
    expect(stackupThickness(s)).toBeCloseTo(0.01 + 0.035 * 2 + 0.06813 * 2, 9);
    const out = list('setup', list('pad_to_mask_clearance', 0));
    writeStackup(out, s);
    expect(out.items[1]).toBeDefined();
    expect(readStackup(out)).toEqual(s);
    expect(serializeNode(out)).toContain('(loss_tangent 0.02) addsublayer');
  });
});
