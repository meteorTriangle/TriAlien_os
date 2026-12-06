import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { SchematicDoc, parse } from '@webos/eda-core';
import { SchEditor } from './ops';

const fixture = (n: string) => readFileSync(new URL(n, import.meta.url), 'utf8');

describe('與 KiCad 10.0.8 剪貼簿互通', () => {
  it('讀得進 KiCad 複製出的文字（scripts/kicad10-ui/dialogs/rec-clip.sh 錄製）', () => {
    const ed = new SchEditor(SchematicDoc.create(), { projectName: 'symbol' });
    const nodes = ed.pasteText(fixture('clip-kicad.fixture.txt'));
    expect(nodes.map((n) => n.head)).toEqual(['symbol']);
    expect(ed.doc.libSymbolNode('Device:R')).toBeTruthy();
  });

  it('複製只寫出頂層物件：欄位（property）等巢狀節點會讓 KiCad 整個貼上中止，要排除', () => {
    const ed = new SchEditor(SchematicDoc.create(), { projectName: 'symbol' });
    const [sym] = ed.pasteText(fixture('clip-kicad.fixture.txt'));
    const field = sym!.child('property')!;
    const text = ed.copyText([sym!, field]);
    const heads = parse(`(c ${text})`).lists().map((n) => n.head);
    expect(heads).toEqual(['lib_symbols', 'symbol']);
  });

  it('KiCad 的圖紙剪貼簿格式讀得進來（子圖檔案存在時）', () => {
    const ed = new SchEditor(SchematicDoc.create(), { projectName: 'sheet' });
    const nodes = ed.pasteText(fixture('clip-kicad-sheet.fixture.txt'));
    expect(nodes.map((n) => n.head)).toEqual(['sheet']);
  });
});
