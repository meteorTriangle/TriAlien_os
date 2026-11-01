import { describe, expect, it } from 'vitest';
import { langFor, tokenize, type Lang } from './highlight';

const join = (text: string, lang: Lang) =>
  tokenize(text, lang)
    .map((t) => t.text)
    .join('');
const cls = (text: string, lang: Lang, cl: string) =>
  tokenize(text, lang)
    .filter((t) => t.cls === cl)
    .map((t) => t.text);

describe('langFor', () => {
  it('by extension and special names', () => {
    expect(langFor('user:/a/main.go')?.name).toBe('Go');
    expect(langFor('x.TS')?.name).toBe('JavaScript');
    expect(langFor('Makefile')?.name).toBe('Shell');
    expect(langFor('dir.go/Dockerfile')?.name).toBe('Shell');
    expect(langFor('README.md')?.markdown).toBe(true);
    expect(langFor('notes.txt')).toBeNull();
    expect(langFor('noext')).toBeNull();
  });
});

describe('tokenize', () => {
  const go = langFor('a.go')!;
  const js = langFor('a.js')!;
  const html = langFor('a.html')!;
  const md = langFor('a.md')!;
  const sh = langFor('a.sh')!;

  it('tokens always rejoin to the original text', () => {
    const samples: [string, Lang][] = [
      ['package main\n// hi\nfunc main() { s := "a\\"b"; n := 0x1F }\n/* open', go],
      ['const a = `x\n${y}`; // c\nlet b = \'unterminated\nfoo', js],
      ['<div class="a" data-x=\'1\'>text<!-- c --></div><br/><', html],
      ['# Title\n- item `code`\n> quote\n```\ncode\n```\nplain', md],
      ['echo "a" # comment\nx=a#b', sh],
      ['"\\', js],
      ['', js],
      ['\u4e2d\u6587\t\r\n\u{1f600}', go],
    ];
    for (const [text, lang] of samples) expect(join(text, lang)).toBe(text);
  });

  it('classifies keywords, strings, comments, numbers', () => {
    const t = 'func f() { return "x" } // done\nvar n = 42';
    expect(cls(t, go, 'k')).toEqual(['func', 'return', 'var']);
    expect(cls(t, go, 's')).toEqual(['"x"']);
    expect(cls(t, go, 'c')).toEqual(['// done']);
    expect(cls(t, go, 'n')).toEqual(['42']);
  });

  it('does not treat identifiers with digits as numbers', () => {
    expect(cls('abc123 x2', js, 'n')).toEqual([]);
  });

  it('shell # only starts a comment after whitespace', () => {
    expect(cls('x=a#b # c', sh, 'c')).toEqual(['# c']);
  });

  it('markup tags and attributes', () => {
    const toks = tokenize('<a href="x">t</a>', html);
    expect(toks.filter((t) => t.cls === 't').map((t) => t.text)).toEqual(['<a', '>', '</a>']);
    expect(toks.filter((t) => t.cls === 'a').map((t) => t.text)).toEqual(['href']);
    expect(toks.filter((t) => t.cls === 's').map((t) => t.text)).toEqual(['"x"']);
  });

  it('markdown headings, lists and code', () => {
    const t = '# H\n- a `b`\n```\nx\n```';
    expect(cls(t, md, 'h')).toEqual(['# H']);
    expect(cls(t, md, 'k')).toEqual(['-']);
    expect(cls(t, md, 's').join('')).toContain('`b`');
  });

  it('handles large input quickly', () => {
    const big = 'let x = "a"; // c\n'.repeat(4000);
    const t0 = Date.now();
    expect(join(big, js)).toBe(big);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
