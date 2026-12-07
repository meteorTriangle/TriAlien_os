// 編輯運算對照 KiCad 10.0.8：輸入是 KiCad 存下來的原始封裝（`base`、`b-base`、…），輸出是同一操作在 KiCad 封裝編輯器的結果
// （`scripts/kicad10-ui/dialogs/rec-fpedit*.sh` 錄製，`scripts/kicad10-ui/export-fpedit.py` 整理成固定檔）。
import { readFileSync } from 'node:fs';
import { FootprintDoc } from '@webos/eda-core';
import { describe, expect, it } from 'vitest';
import { canonical, diffCanonical } from './edit-oracle-util';
import { flipItems, flipPivot, mirrorItems, mirrorPivot, rotateItems, selectionPivot } from './edit';
import { listItems, type FpItem } from './items';

const fx = (name: string): string => readFileSync(new URL(`./fixtures/kicad-edit/${name}.txt`, import.meta.url), 'utf8');
const load = (name: string): FootprintDoc => FootprintDoc.parse(fx(name));

type Pick = (it: FpItem) => boolean;
const pad = (n: string): Pick => (it) => it.kind === 'pad' && it.node.argText(0) === n;
const kind = (k: string): Pick => (it) => it.kind === k;
const field = (n: string): Pick => (it) => it.kind === 'field' && it.node.argText(0) === n;
const text = (it: FpItem): boolean => it.kind === 'text';
const all: Pick = () => true;

/** 在 `input` 上選取 `pick` 符合的物件，執行 `op`，與 `result` 錄製檔比對。 */
function check(input: string, result: string, pick: Pick, op: (items: FpItem[]) => void): void {
  const doc = load(input);
  const items = listItems(doc.shape()).filter(pick);
  expect(items.length, 'selection').toBeGreaterThan(0);
  op(items);
  const diff = diffCanonical(canonical(doc.root), canonical(load(result).root));
  expect(diff, `${result}\n${diff}`).toBeNull();
}

describe('rotate matches KiCad 10.0.8 (single item pivots)', () => {
  const ccw = (items: FpItem[]): void => rotateItems(items, 90);
  const cw = (items: FpItem[]): void => rotateItems(items, -90);
  it('pad rotates in place and gains 90°', () => check('base', 'rot-pad1', pad('1'), ccw));
  it('through-hole pad too', () => check('base', 'rot-pad2', pad('2'), ccw));
  it('line pivots about its start point', () => check('base', 'rot-line', kind('line'), ccw));
  it('clockwise line', () => check('base', 'rotcw-line', kind('line'), cw));
  it('rectangle pivots about its center and is normalized', () => check('base', 'rot-rect', kind('rect'), ccw));
  it('circle pivots about its center', () => check('base', 'rot-circle', kind('circle'), ccw));
  it('pad angle adds', () => check('r2-box', 'r2-padA', pad('1'), ccw));
  it('oval pad', () => check('r2-box', 'r2-padC', pad('2'), ccw));
  it('arc pivots about its circumcenter and stays clockwise', () => check('r2-box', 'r2-arc', kind('arc'), ccw));
  it('polygon pivots about its bbox center', () => check('r2-box', 'r2-poly', kind('poly'), ccw));
  it('free text keeps its anchor and gains 90°', () => check('r2-box', 'r2-text', text, ccw));
  it('field keeps its anchor and gains 90°', () => check('r2-box', 'r2-ref', field('Reference'), ccw));
  it('line with a free angle', () => check('r2-box', 'r2-line', kind('line'), ccw));
});

describe('rotate about the selection center', () => {
  it('Ctrl+A on the sample footprint', () => check('base', 'rot-all', all, (items) => rotateItems(items, 90, selectionPivot(items, 0.5))));
});

describe('flip (F) matches KiCad 10.0.8', () => {
  const flip = (items: FpItem[]): void => flipItems(items);
  it('pad: layers swap, angle negates, position stays', () => check('base', 'flip-pad1', pad('1'), flip));
  it('through-hole pad keeps its layers', () => check('base', 'flip-pad2', pad('2'), flip));
  it('line flips about its start and changes layer', () => check('base', 'flip-line', kind('line'), flip));
  it('rotated pad: 30° → 330°', () => check('r2-box', 'f2-padA', pad('1'), flip));
  it('oval pad: 90° → 270°', () => check('r2-box', 'f2-padC', pad('2'), flip));
  it('top-copper-only pad moves to B.Cu', () => check('r2-box', 'f2-padD', pad('3'), flip));
  it('arc flips about its center and stays clockwise', () => check('r2-box', 'f2-arc', kind('arc'), flip));
  it('polygon flips about its first vertex', () => check('r2-box', 'f2-poly', kind('poly'), flip));
  it('free text mirrors and changes layer', () => check('r2-box', 'f2-text', text, flip));
  it('field mirrors and changes layer', () => check('r2-box', 'f2-ref', field('Reference'), flip));
  it('line with a free angle', () => check('r2-box', 'f2-line', kind('line'), flip));
});

describe('mirror matches KiCad 10.0.8', () => {
  const mh = (items: FpItem[]): void => mirrorItems(items, 'x');
  const mv = (items: FpItem[]): void => mirrorItems(items, 'y');
  it('pad in place', () => check('base', 'mirh-pad1', pad('1'), mh));
  it('rotated pad: angle negates for both axes', () => {
    check('r2-box', 'mh2-padA', pad('1'), mh);
    check('r2-box', 'mv2-padA', pad('1'), mv);
  });
  it('arc about its center (left-right and top-bottom)', () => {
    check('r2-box', 'mh2-arc', kind('arc'), mh);
    check('r2-box', 'mv2-arc', kind('arc'), mv);
  });
  it('polygon about its first vertex', () => check('r2-box', 'mv2-poly', kind('poly'), mv));
  it('free text only moves', () => check('r2-box', 'mh2-text', text, mh));
});

describe('angle folding after repeated rotate and flip', () => {
  const ccw = (items: FpItem[]): void => rotateItems(items, 90);
  const cw = (items: FpItem[]): void => rotateItems(items, -90);
  const flip = (items: FpItem[]): void => flipItems(items);
  it('Keep Upright text: two turns come back to 15° (mod 180)', () => check('b-base', 'rr-text', text, (i) => { ccw(i); ccw(i); }));
  it('three turns give 105°', () => check('b-base', 'rrr-text', text, (i) => { ccw(i); ccw(i); ccw(i); }));
  it('clockwise turn gives 105° as well', () => check('b-base', 'cw-text', text, cw));
  it('field: three turns give 90°', () => check('b-base', 'rrr-ref', field('Reference'), (i) => { ccw(i); ccw(i); ccw(i); }));
  it('pad angle folds to [0, 360)', () => {
    check('b-base', 'rr-padA', pad('1'), (i) => { ccw(i); ccw(i); });
    check('b-base', 'cw-padA', pad('1'), cw);
  });
  it('flip then rotate text', () => check('b-base', 'fr-text', text, (i) => { flip(i); ccw(i); }));
  it('flip twice restores text and pad', () => {
    check('b-base', 'ff-text', text, (i) => { flip(i); flip(i); });
    check('b-base', 'ff-padA', pad('1'), (i) => { flip(i); flip(i); });
  });
});

describe('multi-selection (box select) on T2', () => {
  const notField: Pick = (it) => it.kind !== 'field';
  const rot = (items: FpItem[]): void => rotateItems(items, 90, selectionPivot(items, 0.5));
  const flipAll = (items: FpItem[]): void => flipItems(items, flipPivot(items));
  const mh = (items: FpItem[]): void => mirrorItems(items, 'x', mirrorPivot(items, 0.5));
  const mv = (items: FpItem[]): void => mirrorItems(items, 'y', mirrorPivot(items, 0.5));
  it('rotate: box without the fields', () => check('b-base', 'b-rot-box', notField, rot));
  it('rotate: box with the fields', () => check('b-base', 'b-rot-boxall', all, rot));
  it('rotate: Ctrl+A', () => check('b-base', 'b-rot-all', all, rot));
  it('flip: box without the fields', () => check('b-base', 'b-flip-box', notField, flipAll));
  it('flip: box with the fields', () => check('b-base', 'b-flip-boxall', all, flipAll));
  it('mirror left-right', () => {
    check('b-base', 'b-mh-box', notField, mh);
    check('b-base', 'b-mh-boxall', all, mh);
  });
  it('mirror top-bottom', () => {
    check('b-base', 'b-mv-box', notField, mv);
    check('b-base', 'b-mv-boxall', all, mv);
  });
});

describe('multi-selection by clicking pads on T2 (flip pivots on the origin, mirror and rotate on the bounding box)', () => {
  const pads = (...ns: string[]): Pick => (it) => it.kind === 'pad' && ns.includes(it.node.argText(0) ?? '');
  const padsAndText = (...ns: string[]): Pick => (it) => pads(...ns)(it) || it.kind === 'text';
  const flipAll = (items: FpItem[]): void => flipItems(items, flipPivot(items));
  it('flip pads 2+3, 1+3, 1+2 all pivot on x = 0', () => {
    check('b-base', 'fp-p23', pads('2', '3'), flipAll);
    check('b-base', 'fp-p13', pads('1', '3'), flipAll);
    check('b-base', 'fp-p12', pads('1', '2'), flipAll);
  });
  it('flip pads 1+3 and the text', () => check('b-base', 'fp-p13t', padsAndText('1', '3'), flipAll));
  it('mirror left-right on the bounding box centre', () => check('b-base', 'mh-p23', pads('2', '3'), (i) => mirrorItems(i, 'x', mirrorPivot(i, 0.5))));
  it('mirror top-bottom on the bounding box centre', () => check('b-base', 'mv-p23', pads('2', '3'), (i) => mirrorItems(i, 'y', mirrorPivot(i, 0.5))));
  it('rotate on the bounding box centre', () => {
    check('b-base', 'rot-p23', pads('2', '3'), (i) => rotateItems(i, 90, selectionPivot(i, 0.5)));
    check('b-base', 'rot-p13', pads('1', '3'), (i) => rotateItems(i, 90, selectionPivot(i, 0.5)));
  });
});
