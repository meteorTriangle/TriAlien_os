import { describe, expect, it } from 'vitest';
import { SchematicDoc, serialize } from '@webos/eda-core';
import { PAPER_CHOICES, readPage, writePage } from './page';
import { paperSize } from './render';

describe('頁面設定', () => {
  it('讀取與寫回紙張、標題欄', () => {
    const doc = SchematicDoc.create({ paper: 'A4', title: 'T', comments: ['a', 'b'] });
    const p = readPage(doc);
    expect(p).toMatchObject({ paper: 'A4', portrait: false, title: 'T' });
    expect(p.comments.slice(0, 3)).toEqual(['a', 'b', '']);
    writePage(doc, { ...p, paper: 'A3', portrait: true, rev: '2', comments: [...p.comments.slice(0, 1), '', 'c', ...p.comments.slice(3)] });
    const text = serialize(doc.root);
    expect(text).toContain('(paper "A3" portrait)');
    expect(text).toContain('(rev "2")');
    expect(text).toContain('(comment 3 "c")');
    expect(text).not.toContain('(comment 2 ');
    expect(paperSize(doc)).toEqual([297, 420]);
  });

  it('User 尺寸與沒有標題欄的檔案', () => {
    const doc = SchematicDoc.create({ paper: 'A4' });
    writePage(doc, { ...readPage(doc), paper: 'User', userW: 400, userH: 300, company: 'X' });
    expect(readPage(doc)).toMatchObject({ paper: 'User', userW: 400, userH: 300, company: 'X' });
    expect(paperSize(doc)).toEqual([400, 300]);
  });

  it('Export to other sheets 只寫選到的欄位', () => {
    const doc = SchematicDoc.create({ paper: 'A4', title: 'old', rev: '1' });
    writePage(doc, { ...readPage(doc), paper: 'A0', title: 'new', rev: '9' }, new Set(['title']));
    expect(readPage(doc)).toMatchObject({ paper: 'A4', title: 'new', rev: '1' });
  });

  it('下拉項目順序與 KiCad 相同', () => {
    expect(PAPER_CHOICES.map((c) => c.value).join()).toBe('A5,A4,A3,A2,A1,A0,A,B,C,D,E,User,USLetter,USLegal,USLedger');
  });
});
