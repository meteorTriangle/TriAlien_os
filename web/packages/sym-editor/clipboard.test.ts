import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse, serializeInline } from '@webos/eda-core';
import { SymbolEditor } from './index';

const fixture = (n: string) => readFileSync(new URL(n, import.meta.url), 'utf8');
/** KiCad 的剪貼簿把 `(font (size …))` 寫在同一行，存檔格式則分行；比對內容用一行的標準形式。 */
const canon = (t: string): string => serializeInline(parse(t.trim()));
const blank = (name: string): SymbolEditor => {
  const ed = SymbolEditor.create();
  ed.addSymbol({ name, reference: 'U', value: name, footprint: '', datasheet: '~', description: '', units: [{ unit: 1, bodyStyle: 1 }] });
  return ed;
};

describe('符號編輯器的剪貼簿與 KiCad 10.0.8 互通（scripts/kicad10-ui/dialogs/rec-symclip.sh 錄製）', () => {
  it.each([
    ['rect', 'XRECT', 'rectangle'],
    ['circle', 'XCIRCLE', 'circle'],
    ['arc', 'XARC', 'arc'],
    ['poly', 'XPOLY', 'polyline'],
    ['text', 'XTEXT', 'text'],
  ])('讀得進 KiCad 複製的 %s，再複製出來與 KiCad 的文字內容相同（排版不計）', (file, name, head) => {
    const ed = blank(name);
    const refs = ed.pasteText(name, fixture(`clip-${file}.fixture.txt`), { unit: 1, bodyStyle: 1 });
    expect(refs).toHaveLength(1);
    const [item] = ed.items(name).filter((i) => i.node.head === head);
    expect(item).toBeTruthy();
    expect(canon(ed.copyText(refs))).toBe(canon(fixture(`clip-${file}.fixture.txt`)));
  });

  it('腳位：KiCad 的剪貼簿含隱藏欄位，貼上只取腳位', () => {
    const ed = blank('XPIN');
    const refs = ed.pasteText('XPIN', fixture('clip-pin.fixture.txt'), { unit: 1, bodyStyle: 1 });
    expect(refs).toHaveLength(1);
    const pin = ed.items('XPIN').find((i) => i.kind === 'pin');
    expect(pin?.kind === 'pin' && pin.pin.name).toBe('IN');
    expect(pin?.kind === 'pin' && pin.pin.at).toEqual({ x: -7.62, y: 0 });
    expect(ed.copyText(refs)).toContain('(pin input line');
    expect(ed.copyText(refs)).toContain('(hide yes)');
  });

  it('貼上時外框中心對準指定的位置，整個貼上是一個復原步驟', () => {
    const ed = blank('XRECT');
    const before = ed.serialize();
    const [ref] = ed.pasteText('XRECT', fixture('clip-rect.fixture.txt'), { unit: 1, bodyStyle: 1 }, { x: 10.16, y: 5.08 });
    const item = ed.items('XRECT').find((i) => i.kind === 'graphic' && i.graphic.kind === 'rectangle')!;
    expect(item.node.child('start')?.argNum(0)).toBeCloseTo(7.62);
    expect(item.node.child('start')?.argNum(1)).toBeCloseTo(7.62);
    expect(ref).toBeTruthy();
    ed.history.undo();
    expect(ed.serialize()).toBe(before);
  });

  it('貼到指定單元：項目進入該單元的子符號', () => {
    const ed = SymbolEditor.create();
    ed.addSymbol({ name: 'Two', reference: 'U', value: 'Two', footprint: '', datasheet: '~', description: '', units: [{ unit: 1, bodyStyle: 1 }, { unit: 2, bodyStyle: 1 }] });
    const [ref] = ed.pasteText('Two', fixture('clip-circle.fixture.txt'), { unit: 2, bodyStyle: 1 });
    expect(ref).toMatchObject({ unit: 2, bodyStyle: 1 });
    expect(ed.serialize()).toContain('(symbol "Two_2_1"');
  });

  it('不是 KiCad 符號的文字、沒有圖形的符號都會丟出錯誤，不改動符號庫', () => {
    const ed = blank('Basic');
    const before = ed.serialize();
    expect(() => ed.pasteText('Basic', 'hello world', { unit: 1, bodyStyle: 1 })).toThrow(/不是 KiCad 符號/);
    expect(() => ed.pasteText('Basic', '(symbol "X" (in_bom yes))', { unit: 1, bodyStyle: 1 })).toThrow(/沒有可貼上/);
    expect(() => ed.pasteText('Basic', '(footprint "X")', { unit: 1, bodyStyle: 1 })).toThrow();
    expect(ed.serialize()).toBe(before);
  });

  it('可以貼回含完整符號的 kicad_symbol_lib', () => {
    const src = blank('Src');
    const lib = src.serialize();
    src.addPin('Src', { number: '1', name: 'A', type: 'input', at: { x: 0, y: 0 }, angle: 0, length: 2.54 });
    const ed = blank('Dst');
    const refs = ed.pasteText('Dst', src.serialize(), { unit: 1, bodyStyle: 1 });
    expect(refs).toHaveLength(1);
    expect(lib.length).toBeGreaterThan(0);
  });
});
