import { describe, expect, it } from 'vitest';
import { parse, type SList } from '@webos/eda-core';
import { footprintChecks } from './checker';

// 與 scripts/kicad10-ui/dialogs/rec-fpck.sh、rec-fpck2.sh 錄製時的測試封裝相同；預期值是 KiCad 10.0.8 Footprint Checker
// 按 Run Checks 後清單的標題列與子列（子列的文字在 apps/footprint-editor/checker-dialog.ts 的 checkerItemText）
const HEAD = `(property "Reference" "REF**" (at 0 -4 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 4 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))`;
const CY = `(fp_rect (start -4 -2.5) (end 4 2.5) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))`;
const fp = (body: string): SList => parse(`(footprint "lib:T" (layer "F.Cu") ${HEAD} ${body})`);
const smd = (n: string, x: number, y = 0, layers = '"F.Cu" "F.Mask" "F.Paste"'): string => `(pad "${n}" smd rect (at ${x} ${y}) (size 1.6 1.2) (layers ${layers}))`;
const th = (n: string, x: number): string => `(pad "${n}" thru_hole circle (at ${x} 0) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))`;

const CASES: Record<string, string> = {
  // ck-run：rec-fpclean.sh 的測試封裝
  'ck-run': `(attr through_hole) ${smd('1', -4)}
    (pad "2" smd roundrect (at 4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
    (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
    (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
    (fp_rect (start -4.5 -1.5) (end -3.5 -0.2) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu"))
    (fp_line (start 4 0) (end 6 0) (stroke (width 0.3) (type solid)) (layer "F.Cu"))`,
  'ck-ok': `(attr smd) ${smd('1', -2)} ${smd('2', 2)} (fp_rect (start -3.2 -1) (end 3.2 1) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))`,
  'ck-dup': `(attr smd) ${smd('1', -2)} ${smd('1', 2)} (pad "" smd rect (at 0 1.5) (size 1 0.8) (layers "F.Cu" "F.Mask" "F.Paste")) ${CY}`,
  'ck-short': `(attr smd) ${smd('1', -0.5)} ${smd('2', 0.5)} ${CY}`,
  'ck-open': `(attr smd) ${smd('1', -2)} ${smd('2', 2, 0, '"F.Mask"')}
    (fp_line (start -4 -2.5) (end 4 -2.5) (stroke (width 0.05) (type solid)) (layer "F.CrtYd"))
    (fp_line (start 4 -2.5) (end 4 2.5) (stroke (width 0.05) (type solid)) (layer "F.CrtYd"))
    (fp_line (start 4 2.5) (end -4 2.5) (stroke (width 0.05) (type solid)) (layer "F.CrtYd"))`,
  'ck-smdth': `(attr smd) ${smd('1', -2)} ${th('2', 2)} ${CY}`,
  'ck-th': `(attr through_hole) (pad "1" thru_hole rect (at -2 0) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask")) ${th('2', 2)} ${CY}`,
  'ck-noattr': `${smd('1', -2)} ${smd('2', 2)} ${CY}`,
};

const RECORDED: Record<string, string[]> = {
  'ck-run': [
    'Warning: Footprint has no courtyard defined | footprint',
    "Warning: Footprint component type doesn't match footprint pads (expected 'SMD'; actual 'Through hole') | footprint",
  ],
  'ck-ok': [],
  'ck-dup': [],
  'ck-short': ['Error: Items shorting two nets | pad 1, pad 2'],
  'ck-open': ['Error: Footprint has malformed courtyard (not a closed shape) | fp_line, fp_line', 'Warning: Footprint has no courtyard defined | footprint'],
  'ck-smdth': ["Warning: Footprint component type doesn't match footprint pads (expected 'Through hole'; actual 'SMD') | footprint"],
  'ck-th': [],
  'ck-noattr': [],
};

const item = (n: SList): string => (n.head === 'pad' ? `pad ${n.argText(0)}` : n.head);

describe('Footprint Checker（KiCad 10.0.8 錄製 ck-*）', () => {
  for (const [name, body] of Object.entries(CASES)) {
    it(name, () => {
      const got = footprintChecks(fp(body)).map((m) => `${m.severity === 'error' ? 'Error' : 'Warning'}: ${m.message} | ${m.items.map(item).join(', ')}`);
      expect(got).toEqual(RECORDED[name]);
    });
  }

  it('malformed courtyard lists the segments with open ends', () => {
    const r = fp(CASES['ck-open']!);
    const [m] = footprintChecks(r);
    const lines = r.children('fp_line');
    expect(m!.items).toEqual([lines[0], lines[2]]);
    expect(m!.at).toEqual({ x: -4, y: -2.5 });
  });

  it('pads in a net tie group and same-numbered pads do not short', () => {
    const tie = fp(`(attr smd) ${smd('1', -0.5)} ${smd('2', 0.5)} ${CY} (net_tie_pad_groups "1,2")`);
    expect(footprintChecks(tie)).toEqual([]);
    const same = fp(`(attr smd) ${smd('1', -0.5)} ${smd('1', 0.5)} ${CY}`);
    expect(footprintChecks(same)).toEqual([]);
  });

  it('courtyard ends within 0.02 mm count as joined (rec-fpck4.sh、rec-fpck5.sh ck-g1～g7)', () => {
    const box = (layer: string, gap: number): string =>
      [
        `(fp_line (start ${-4 + gap} 2.5) (end 4 2.5) (layer "${layer}"))`,
        `(fp_line (start 4 2.5) (end 4 -2.5) (layer "${layer}"))`,
        `(fp_line (start 4 -2.5) (end -4 -2.5) (layer "${layer}"))`,
        `(fp_line (start -4 -2.5) (end -4 2.5) (layer "${layer}"))`,
      ].join(' ');
    const run = (f: number, b: number): string[] =>
      footprintChecks(fp(`(attr smd) ${smd('1', -2)} ${smd('2', 2)} ${box('F.CrtYd', f)} ${box('B.CrtYd', b)}`)).map((m) => `${m.code} ${m.items.map((n) => (n.head === 'footprint' ? 'footprint' : n.child('layer')?.argText(0))).join(',')}`);
    // KiCad：g1 0.008／0.0099、g2 0.0101／0.012、g3 0.015／0.02 沒有標記
    for (const [f, b] of [[0.008, 0.0099], [0.0101, 0.012], [0.015, 0.02]] as const) expect(run(f, b)).toEqual([]);
    // g5 0.022／0.024、g6 0.0249／0.0251、g7 0.026／0.028、g4 0.03／0.05：兩面各一個 Error、警告一次
    for (const [f, b] of [[0.022, 0.024], [0.0249, 0.0251], [0.026, 0.028], [0.03, 0.05]] as const)
      expect(run(f, b)).toEqual(['malformed_courtyard F.CrtYd,F.CrtYd', 'malformed_courtyard B.CrtYd,B.CrtYd', 'missing_courtyard footprint']);
  });

  it('pads on different copper sides do not short', () => {
    const r = fp(`(attr smd) ${smd('1', -0.5)} ${smd('2', 0.5, 0, '"B.Cu" "B.Mask"')} ${CY}`);
    expect(footprintChecks(r)).toEqual([]);
  });
});
