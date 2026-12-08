// Pad Properties 寫回格式對 KiCad 10.0.8 錄製（D14-10）：rec-fppad.sh／rec-fppad2.sh 在 KiCad 的 Pad Properties
// 改一個欄位後按 OK、存檔，fixtures/pad-dialog/*.json 是存出來的全部焊盤（去掉 uuid）。這裡對同一個起始封裝
// 用 readPad → 改同一個欄位 → writePad，再依存檔順序排好，焊盤要和 KiCad 存出來的逐字相同。
import { describe, expect, it } from 'vitest';
import { SList, parse, serialize } from '@webos/eda-core';
import { applyKind, applyPadstackMode, applyShape, FAB_PROPERTIES, padErrors, padWarnings, readPad, writePad, type PadProps } from './padprops';
import { comparePads } from './saveorder';
import rec1 from './fixtures/pad-dialog/rec-fppad.json';
import rec2 from './fixtures/pad-dialog/rec-fppad2.json';
import rec3 from './fixtures/pad-dialog/rec-fppad3.json';
import recStack from './fixtures/pad-dialog/rec-fpstack.json';

type Case = { pad: number; edit: (p: PadProps) => PadProps | void; errors?: string[] };

const FIX1 = [
  '(pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))',
  '(pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))',
];
const FIX2 = [...FIX1, '(pad "3" smd roundrect (at -4 3) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))'];

const CASES1: Record<string, Case> = {
  'pad-num': { pad: 0, edit: (p) => void (p.number = 'A1') },
  'pad-size': { pad: 0, edit: (p) => void ((p.sizeX = 2.5), (p.sizeY = 1)) },
  'pad-angle': { pad: 0, edit: (p) => void (p.angle = 45) },
  'pad-sh-circle': { pad: 0, edit: (p) => applyShape(p, 'circle') },
  'pad-sh-oval': { pad: 0, edit: (p) => applyShape(p, 'oval') },
  'pad-sh-rr': { pad: 0, edit: (p) => applyShape(p, 'roundrect') },
  'pad-sh-rr30': { pad: 0, edit: (p) => ({ ...applyShape(p, 'roundrect'), rratio: 0.3 }) },
  'pad-sh-rrmm': { pad: 0, edit: (p) => ({ ...applyShape(p, 'roundrect'), rratio: 0.2 / Math.min(p.sizeX, p.sizeY) }) },
  'pad-sh-ch': { pad: 0, edit: (p) => applyShape(p, 'chamfered') },
  'pad-sh-chr': { pad: 0, edit: (p) => applyShape(p, 'chamfered_round') },
  'pad-sh-trap': { pad: 0, edit: (p) => applyShape(p, 'trapezoid') },
  'pad-sh-cc': { pad: 0, edit: (p) => applyShape(p, 'custom_circle') },
  'pad-sh-cr': { pad: 0, edit: (p) => applyShape(p, 'custom_rect') },
  'pad-ty-conn': { pad: 0, edit: (p) => applyKind(p, 'connect') },
  'pad-ty-ap': { pad: 0, edit: (p) => applyKind(p, 'aperture') },
  'pad-ty-smd': { pad: 1, edit: (p) => applyKind(p, 'smd') },
  'pad-lay': { pad: 0, edit: (p) => void (p.tech = [...p.tech.filter((l) => l !== 'F.Paste'), 'F.SilkS', 'Eco1.User']) },
  'pad-zc-solid': { pad: 0, edit: (p) => void (p.zoneConnect = 2) },
  'pad-zc-none': { pad: 0, edit: (p) => void (p.zoneConnect = 0) },
  'pad-zc-th': { pad: 1, edit: (p) => void ((p.zoneConnect = 1), (p.thermalGap = 0.3), (p.thermalWidth = 0.4), (p.thermalAngle = 45)) },
  'pad-knock': { pad: 0, edit: (p) => void (p.hullKnockout = true) },
  'pad-td': { pad: 0, edit: (p) => void (p.teardrops = { ...p.teardrops, enabled: true }) },
  'pad-td2': { pad: 0, edit: (p) => void (p.teardrops = { ...p.teardrops, preferZone: false, curved: true, maxLength: 1.5 }) },
  'pad-clr': { pad: 0, edit: (p) => void ((p.clearance = 0.2), (p.maskMargin = 0.05), (p.pasteMargin = -0.03)) },
  'pad-paste-pct': { pad: 0, edit: (p) => void (p.pasteRatio = -0.1) },
  'pad-paste-both': { pad: 0, edit: (p) => void ((p.pasteMargin = -0.02), (p.pasteRatio = -0.05)) },
  'pad-pm-top': { pad: 1, edit: (p) => void (p.postTop = { kind: 'countersink', size: 1.2, angle: 90 }) },
  'pad-bd-bot': { pad: 1, edit: (p) => void (p.backdrillBottom = 1) },
};

// 錯誤清單的文字照 rec-fppad3 的截圖（pad-size-err2-err.png：錯誤之後是錯誤造成的警告）
const SIZE_ERR = ['Error: (Pad must have a positive size)', 'Warning: (negative solder paste margin is larger than pad; no solder paste mask will be generated)'];

const CASES2: Record<string, Case> = {
  'pad-pos2': { pad: 0, edit: (p) => void ((p.x = -3.5), (p.y = 0.25)) },
  'pad-ty-pth2': { pad: 0, edit: (p) => ({ ...applyKind(p, 'thru_hole'), drillX: 0.8, drillY: 0.8 }) },
  'pad-ty-npth2': { pad: 0, edit: (p) => ({ ...applyKind(p, 'np_thru_hole'), drillX: 1, drillY: 1 }) },
  'pad-rr-chr': { pad: 2, edit: (p) => applyShape(p, 'chamfered_round') },
  'pad-rr-ch': { pad: 2, edit: (p) => applyShape(p, 'chamfered') },
  'pad-paste-neg': { pad: 0, edit: (p) => void (p.pasteMargin = -0.03) },
  'pad-paste-pct2': { pad: 0, edit: (p) => void (p.pasteRatio = -0.1) },
  'pad-ty-pth-err': { pad: 0, edit: (p) => applyKind(p, 'thru_hole'), errors: ['Error: Through hole pad has no hole.'] },
  'pad-size-err': { pad: 0, edit: (p) => void (p.sizeX = 0), errors: SIZE_ERR },
};

const canon = (t: string): string => serialize(parse(t));

function run(fix: string[], c: Case): { pads: string[]; errors: string[]; warnings: string[] } {
  const pads = fix.map((t) => parse(t));
  const p = readPad(pads[c.pad]!);
  const r = c.edit(p) ?? p;
  // KiCad 載入時就把每個焊盤正規化（例如通孔加 remove_unused_layers）；沒改的焊盤也用 readPad／writePad 走一次
  pads.forEach((n, i) => writePad(n, i === c.pad ? r : readPad(n)));
  pads.sort(comparePads);
  return { pads: pads.map((n: SList) => serialize(n)), errors: padErrors(r), warnings: padWarnings(r) };
}

function check(fix: string[], cases: Record<string, Case>, rec: Record<string, { pads: string[]; errors?: string[] }>) {
  if (!Object.keys(cases).some((k) => rec[k])) it.skip('no recordings yet', () => undefined);
  for (const [name, c] of Object.entries(cases)) {
    const r = rec[name];
    if (!r) continue;
    it(name, () => {
      const got = run(fix, c);
      if (c.errors) {
        // 錯誤對話框的內容是 HTML，讀不到文字（訊息以截圖核對）；KiCad 不關 Pad Properties，焊盤不變
        expect([...got.errors, ...got.warnings]).toEqual(c.errors);
        expect(run(fix, { pad: c.pad, edit: () => undefined }).pads).toEqual(r.pads.map(canon));
      } else expect(got.pads).toEqual(r.pads.map(canon));
    });
  }
}

describe('Pad Properties write-back matches KiCad 10.0.8 (rec-fppad.sh)', () => check(FIX1, CASES1, rec1));
// rec-fppad3.sh：rec-fppad.sh 裡錄製腳本沒有真的改到欄位的實驗（KiCad 存出來沒變）重錄
const CASES3: Record<string, Case> = {
  'pad-cu-b2': { pad: 0, edit: (p) => void (p.copper = ['B.Cu']) },
  'pad-fab1b': { pad: 0, edit: (p) => void (p.fab = FAB_PROPERTIES[1]![0]) },
  'pad-fab2b': { pad: 0, edit: (p) => void (p.fab = FAB_PROPERTIES[2]![0]) },
  'pad-fab-hs': { pad: 0, edit: (p) => void (p.fab = FAB_PROPERTIES[5]![0]) },
  'pad-hole2': { pad: 1, edit: (p) => void ((p.drillX = 1), (p.drillY = 1)) },
  'pad-hole-ob2': { pad: 1, edit: (p) => void ((p.holeOblong = true), (p.drillX = 1.2), (p.drillY = 0.6)) },
  // 圓形焊盤的「Offset shape from hole」是停用的（我們的對話框也停用）：錄製腳本的勾選沒有作用，KiCad 存出來沒有 offset
  'pad-offset2': { pad: 1, edit: () => undefined },
  'pad-die2': { pad: 0, edit: (p) => void (p.dieLength = 1.5) },
  'pad-delay2': { pad: 0, edit: (p) => void (p.dieDelay = 12) },
  'pad-circ-rect': { pad: 1, edit: (p) => applyShape(p, 'rect') },
  'pad-th-ends': { pad: 1, edit: (p) => void (p.unused = 'ends') },
  'pad-th-conn': { pad: 1, edit: (p) => void (p.unused = 'remove') },
  'pad-size-err2': { pad: 0, edit: (p) => void (p.sizeX = 0), errors: SIZE_ERR },
  'pad-ty-pth-err2': { pad: 0, edit: (p) => applyKind(p, 'thru_hole'), errors: ['Error: Through hole pad has no hole.'] },
  'pad-pm-fab': { pad: 1, edit: (p) => void ((p.fab = 'pad_prop_castellated'), (p.postTop = { kind: 'countersink', size: 1.2, angle: 82 })) },
  'pad-pm-cb': { pad: 1, edit: (p) => void (p.postTop = { kind: 'counterbore', size: 1.2, angle: 82 }) },
  'pad-pm-bot': { pad: 1, edit: (p) => void (p.postBottom = { kind: 'countersink', size: 1.1, angle: 82 }) },
  'pad-bd-top': { pad: 1, edit: (p) => void (p.backdrillTop = 1) },
  'pad-bd-both': { pad: 1, edit: (p) => void ((p.backdrillTop = 1), (p.backdrillBottom = 1.1)) },
};

// rec-fpstack.sh：Padstack mode（焊盤 2：通孔圓形 1.6、孔 0.8）
const FIX_STACK = [
  ...FIX1,
  '(pad "3" smd custom (at 0 -2) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste") (options (clearance outline) (anchor rect)) (primitives (gr_poly (pts (xy 0.5 -0.5) (xy 1.5 0) (xy 0.5 0.5)) (width 0) (fill yes)) (gr_circle (center -0.5 0) (end -0.1 0) (width 0) (fill yes))))',
];
/** 對話框改一層：其他層的形狀與 F.Cu 一樣走 applyShape，spoke angle 的連動作用在對話框唯一的 spoke 欄位（焊盤本身）。 */
const editLayer = (p: PadProps, name: string, f: (q: PadProps) => PadProps): PadProps => {
  const i = p.stackLayers.findIndex((l) => l.layer === name);
  const l = p.stackLayers[i]!;
  const q = f({ ...p, shape: l.shape, sizeX: l.sizeX, sizeY: l.sizeY, rratio: l.rratio, chamferRatio: l.chamferRatio, chamfer: l.chamfer, delta: l.delta, deltaAxis: l.deltaAxis });
  const layers = [...p.stackLayers];
  layers[i] = { ...l, shape: q.shape, sizeX: q.sizeX, sizeY: q.sizeY, rratio: q.rratio, chamferRatio: q.chamferRatio, chamfer: q.chamfer, delta: q.delta, deltaAxis: q.deltaAxis, edited: true, ...(p.padstackMode === 'custom' ? { zoneConnect: null } : {}) };
  return { ...p, thermalAngle: q.thermalAngle, stackLayers: layers };
};
const CASES_STACK: Record<string, Case> = {
  'st-fib0': { pad: 1, edit: (p) => applyPadstackMode(p, 'front_inner_back') },
  'st-fib': {
    pad: 1,
    edit: (p) => {
      let q = applyPadstackMode(p, 'front_inner_back');
      q = editLayer(q, 'Inner', (x) => ({ ...applyShape(x, 'rect'), sizeX: 1.2 }));
      return editLayer(q, 'B.Cu', (x) => applyShape(x, 'roundrect'));
    },
  },
  'st-cust0': { pad: 1, edit: (p) => applyPadstackMode(p, 'custom') },
  'st-cust': { pad: 1, edit: (p) => editLayer(applyPadstackMode(p, 'custom'), 'B.Cu', (x) => ({ ...x, sizeX: 2, sizeY: 2 })) },
};

describe('Pad Properties write-back matches KiCad 10.0.8 (rec-fppad2.sh)', () => check(FIX2, CASES2, rec2));
describe('Pad Properties write-back matches KiCad 10.0.8 (rec-fppad3.sh)', () => check(FIX1, CASES3, rec3));
describe('Padstack mode write-back matches KiCad 10.0.8 (rec-fpstack.sh)', () => check(FIX_STACK, CASES_STACK, recStack));

describe('Pad Properties Warnings (rec-fppad3 screenshots pad-cu-b2, pad-th-none)', () => {
  it('SMD copper on B.Cu with F.Mask; plated hole with no copper', () => {
    const smd = readPad(parse(FIX1[0]!));
    expect(padErrors({ ...smd, copper: ['B.Cu'] })).toEqual([]);
    expect(padWarnings({ ...smd, copper: ['B.Cu'] })).toEqual(['Warning: (SMD pad has copper and mask layers on different sides of the board)']);
    const th = readPad(parse(FIX1[1]!));
    expect(padWarnings({ ...th, copper: [] })).toEqual(['Warning: (plated through holes normally have a copper pad on at least one outer layer)']);
    expect(padWarnings(th)).toEqual([]);
    expect(padWarnings(smd)).toEqual([]);
  });
});
