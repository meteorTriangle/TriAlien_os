// 存檔時的焊盤順序（D14-10）：StrNumCmp 的單元測試，以及官方庫的每個封裝都已經是這個順序。
// 官方庫需要語料（`KICAD_CORPUS`，預設 ~/kicad-corpus）；沒有就跳過。預設取樣，`KICAD_CORPUS_FULL=1` 跑完整 15,468 個。
import { describe, expect, it } from 'vitest';
import { FootprintDoc, SList, parse } from '@webos/eda-core';
import { corpusRoot, fs, path, sample, walk } from '@webos/eda-core/testing/env';
import { comparePads, footprintSaveText, sortForSave, sortPadsForSave, strNumCmp } from './saveorder';

describe('strNumCmp', () => {
  it('compares digit runs numerically', () => {
    expect(strNumCmp('2', '10')).toBe(-1);
    expect(strNumCmp('A2', 'A10')).toBe(-1);
    expect(strNumCmp('10', '9')).toBe(1);
    expect(strNumCmp('1', '1')).toBe(0);
  });
  it('is case sensitive by default and orders a prefix first', () => {
    expect(strNumCmp('a1', 'A1')).toBe(1);
    expect(strNumCmp('a1', 'A1', true)).toBe(0);
    expect(strNumCmp('A', 'AB')).toBe(-1);
    expect(strNumCmp('', '1')).toBe(-1);
  });
  it('treats leading zeros as the same number', () => {
    expect(strNumCmp('01', '1')).toBe(0);
    expect(strNumCmp('1A', '01B')).toBe(-1);
  });
});

describe('sortForSave', () => {
  it('puts graphics (by type, layer, shape, start) before text and pads, ahead of embedded_fonts', () => {
    const d = FootprintDoc.parse(
      '(footprint "X" (layer "F.Cu") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")) (fp_text user "T" (at 0 0 0) (layer "F.Fab")) (fp_rect (start 0 0) (end 1 1) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab")) (embedded_fonts no) (fp_circle (center 0 0) (end 1 0) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS")) (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS")))',
    );
    expect(sortForSave(d.root)).toBe(true);
    expect(d.root.lists().map((x) => x.head)).toEqual(['layer', 'attr', 'fp_line', 'fp_circle', 'fp_rect', 'fp_text', 'pad', 'embedded_fonts']);
    expect(sortForSave(d.root)).toBe(false);
  });
});

describe('sortPadsForSave', () => {
  it('moves pads into number order and keeps other items in place', () => {
    const d = FootprintDoc.parse(
      '(footprint "X" (layer "F.Cu") (fp_line (start 0 0) (end 1 0) (layer "F.SilkS")) (pad "10" smd rect (at 0 0) (size 1 1) (layers "F.Cu")) (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu")) (pad "1" smd rect (at 3 0) (size 1 1) (layers "F.Cu")) (pad "1" smd rect (at 2 0) (size 1 1) (layers "F.Cu")) (embedded_fonts no))',
    );
    expect(sortPadsForSave(d.root)).toBe(true);
    const order = d.root.children('pad').map((p) => `${p.argText(0)}@${p.child('at')!.argNum(0)}`);
    expect(order).toEqual(['1@2', '1@3', '2@1', '10@0']);
    expect((d.root.items[3] as SList).head).toBe('fp_line');
    expect((d.root.items.at(-1) as SList).head).toBe('embedded_fonts');
    expect(sortPadsForSave(d.root)).toBe(false);
  });
});

const root = corpusRoot();

describe.skipIf(!root)('official footprint libraries are already in KiCad save order', () => {
  it('pads of every footprint are sorted by comparePads', () => {
    const files = sample(walk(path.join(root!, 'footprints'), (n) => n.endsWith('.kicad_mod')), 20);
    expect(files.length).toBeGreaterThan(50);
    const bad: string[] = [];
    for (const f of files) {
      const r = parse(fs.readFileSync(f, 'utf8'));
      const pads = r.children('pad');
      for (let i = 1; i < pads.length; i++) {
        if (comparePads(pads[i - 1]!, pads[i]!) > 0) {
          bad.push(`${path.basename(f)}: ${pads[i - 1]!.argText(0)} > ${pads[i]!.argText(0)}`);
          break;
        }
      }
    }
    expect(bad, `${bad.length} of ${files.length} out of order: ${bad.slice(0, 10).join('; ')}`).toEqual([]);
  }, 600_000);

  it('graphics and pads of every footprint are in cmp_drawings / cmp_pads order (save text is the file)', () => {
    const files = sample(walk(path.join(root!, 'footprints'), (n) => n.endsWith('.kicad_mod')), 20);
    const bad: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      if (footprintSaveText(FootprintDoc.parse(text)) !== text) bad.push(path.basename(f));
    }
    expect(bad, `${bad.length} of ${files.length} reordered: ${bad.slice(0, 10).join(', ')}`).toEqual([]);
  }, 600_000);
});
