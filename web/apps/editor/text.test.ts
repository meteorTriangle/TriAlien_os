import { describe, expect, it } from 'vitest';
import { decode, detectEOL, detectIndent, encode, findNext, fromLF, indentLines, leadingWhitespace, lineCol, replaceAll, toLF } from './text';

const buf = (bytes: number[]) => new Uint8Array(bytes).buffer;

describe('EOL', () => {
  it('detect / convert', () => {
    expect(detectEOL('a\nb\n')).toBe('\n');
    expect(detectEOL('a\r\nb\r\nc\n')).toBe('\r\n');
    expect(detectEOL('')).toBe('\n');
    expect(toLF('a\r\nb\r\n')).toBe('a\nb\n');
    expect(fromLF('a\nb', '\r\n')).toBe('a\r\nb');
    expect(fromLF('a\nb', '\n')).toBe('a\nb');
  });
});

describe('decode / encode', () => {
  it('utf-8 text', () => {
    const d = decode(new TextEncoder().encode('中文 ok').buffer as ArrayBuffer);
    expect(d).toEqual({ text: '中文 ok', bom: false, binary: false });
  });

  it('keeps BOM flag and strips it from text', () => {
    const d = decode(buf([0xef, 0xbb, 0xbf, 0x61]));
    expect(d).toEqual({ text: 'a', bom: true, binary: false });
    expect(encode('a\nb', '\r\n', true)).toBe('\uFEFFa\r\nb');
  });

  it('flags invalid utf-8 and NUL as binary', () => {
    expect(decode(buf([0xff, 0xfe, 0x00])).binary).toBe(true);
    expect(decode(buf([0x61, 0x00, 0x62])).binary).toBe(true);
    expect(decode(buf([])).binary).toBe(false);
  });
});

describe('detectIndent', () => {
  it('tabs, spaces and defaults', () => {
    expect(detectIndent('a\n\tb\n\tc\n')).toBe('\t');
    expect(detectIndent('a\n    b\n        c\n    d\n')).toBe('    ');
    expect(detectIndent('a\n  b\n    c\n')).toBe('  ');
    expect(detectIndent('', 'main.go')).toBe('\t');
    expect(detectIndent('', 'Makefile')).toBe('\t');
    expect(detectIndent('', 'a.ts')).toBe('  ');
  });
});

describe('indentLines', () => {
  it('indents all touched lines', () => {
    const v = 'a\nb\nc';
    const e = indentLines(v, 0, 3, '  ', false); // a 與 b
    expect(v.slice(0, e.from) + e.text + v.slice(e.to)).toBe('  a\n  b\nc');
    expect([e.selStart, e.selEnd]).toEqual([2, 7]);
  });

  it('selection ending at line start excludes that line', () => {
    const v = 'a\nb\nc';
    const e = indentLines(v, 0, 2, '\t', false);
    expect(v.slice(0, e.from) + e.text + v.slice(e.to)).toBe('\ta\nb\nc');
  });

  it('outdents tabs and spaces, never below zero', () => {
    const v = '\ta\n    b\nc';
    const e = indentLines(v, 0, v.length, '\t', true);
    expect(v.slice(0, e.from) + e.text + v.slice(e.to)).toBe('a\nb\nc');
    expect(e.selStart).toBe(0);
    expect(e.selEnd).toBeGreaterThanOrEqual(0);
    const w = '  x';
    const e2 = indentLines(w, 1, 1, '    ', true);
    expect(e2.text).toBe('x');
    expect(e2.selStart).toBe(0);
  });
});

describe('cursor helpers', () => {
  it('leadingWhitespace / lineCol', () => {
    expect(leadingWhitespace('a\n  \tb', 6)).toBe('  \t');
    expect(leadingWhitespace('x', 1)).toBe('');
    expect(lineCol('ab\ncd', 0)).toEqual({ line: 1, col: 1 });
    expect(lineCol('ab\ncd', 4)).toEqual({ line: 2, col: 2 });
    expect(lineCol('ab\n', 3)).toEqual({ line: 2, col: 1 });
  });
});

describe('find / replace', () => {
  it('findNext wraps and is case-insensitive by default', () => {
    const v = 'Foo bar foo';
    expect(findNext(v, 'foo', 0)).toBe(0);
    expect(findNext(v, 'foo', 1)).toBe(8);
    expect(findNext(v, 'foo', 9)).toBe(0);
    expect(findNext(v, 'foo', 1, { caseSensitive: true })).toBe(8);
    expect(findNext(v, 'foo', 8, { backward: true })).toBe(0);
    expect(findNext(v, 'foo', 0, { backward: true })).toBe(8);
    expect(findNext(v, 'zzz', 0)).toBe(-1);
    expect(findNext(v, '', 0)).toBe(-1);
  });

  it('treats the query literally (no regex injection)', () => {
    expect(findNext('a.b axb', '.', 0)).toBe(1);
    expect(findNext('(a+)+$', '(a+)+$', 0)).toBe(0);
    expect(replaceAll('a.b.c', '.', '-')).toEqual({ text: 'a-b-c', count: 2 });
  });

  it('replacement text is literal ($& is not expanded)', () => {
    expect(replaceAll('x y x', 'x', '$&$&')).toEqual({ text: '$&$& y $&$&', count: 2 });
    expect(replaceAll('Aa', 'a', 'b', true)).toEqual({ text: 'Ab', count: 1 });
    expect(replaceAll('abc', '', 'z')).toEqual({ text: 'abc', count: 0 });
  });
});
