import { describe, expect, it } from 'vitest';
import { Blob, ParseError, SList, Sym, atomBool, atomNum, atomText, decodeTree, encodeTree, formatNumber, isList, isSym, list, parse, quote, serialize, serializeBytes, serializeInline, serializeNode, sym, transferablesOf } from './index';
import { DEFAULT_MAX_DEPTH } from './parse';

const NL = '\n';
const rt = (s: string): string => serialize(parse(s));

describe('parse', () => {
  it('parses atoms, strings, numbers and nested lists in order', () => {
    const r = parse('(a 1 "x y" (b -2.5 yes) (c))');
    expect(r.head).toBe('a');
    expect(r.items.length).toBe(5);
    expect(r.items[1]).toBe(1);
    expect(r.items[2]).toBe('x y');
    expect((r.items[3] as SList).head).toBe('b');
    expect(r.child('b')!.argNum(0)).toBe(-2.5);
    expect(r.child('b')!.flag('yes')).toBe(true);
    expect(r.child('c')!.length).toBe(1);
  });

  it('keeps the original text of numbers that do not survive a JS round trip', () => {
    const txt = '(n 1.270 -0 1e-3 0.50 007 1.5 0 100 .5 1.)';
    const r = parse(txt);
    const items = r.items.slice(1);
    expect(items[0]).toBeInstanceOf(Sym);
    expect((items[0] as Sym).text).toBe('1.270');
    expect((items[1] as Sym).text).toBe('-0');
    expect((items[2] as Sym).text).toBe('1e-3');
    expect(items[4]).toBeInstanceOf(Sym);
    expect(items[5]).toBe(1.5);
    expect(items[6]).toBe(0);
    expect(items[7]).toBe(100);
    expect(serializeInline(r)).toBe(txt);
  });

  it('decodes and re-encodes string escapes like KiCad', () => {
    const r = parse('(p "a\\"b\\\\c\\nd")');
    expect(r.items[1]).toBe('a"b\\c\nd');
    expect(quote('a"b\\c\nd')).toBe('"a\\"b\\\\c\\nd"');
    expect(serializeInline(r)).toBe('(p "a\\"b\\\\c\\nd")');
  });

  it('handles |data| blobs and strips whitespace', () => {
    const r = parse('(data |AAAA\n  BBBB|)');
    const b = r.items[1] as Blob;
    expect(b).toBeInstanceOf(Blob);
    expect(b.data).toBe('AAAABBBB');
  });

  it('ignores a leading BOM and any whitespace between tokens', () => {
    expect(parse('\ufeff(a\r\n\t b )').length).toBe(2);
  });

  it('reports line and column in ParseError', () => {
    try {
      parse('(a\n  (b\n  c)');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      expect((e as ParseError).line).toBeGreaterThan(0);
      expect(String((e as ParseError).message)).toMatch(/line \d+, col \d+/);
    }
  });

  it('rejects malformed inputs with ParseError only', () => {
    for (const bad of ['', '   ', '(', ')', '(a', '(a))', '(a) (b)', 'abc', '(a "unterminated', '(a |unterminated', '(a "x\\', '"str"']) {
      expect(() => parse(bad), JSON.stringify(bad)).toThrow(ParseError);
    }
  });

  it('enforces the depth limit without recursion', () => {
    const deep = '('.repeat(DEFAULT_MAX_DEPTH + 1) + ')'.repeat(DEFAULT_MAX_DEPTH + 1);
    expect(() => parse(deep)).toThrow(ParseError);
    expect(() => parse('('.repeat(1_000_000))).toThrow(ParseError);
    const ok = '('.repeat(DEFAULT_MAX_DEPTH) + ')'.repeat(DEFAULT_MAX_DEPTH);
    expect(() => parse(ok)).not.toThrow();
    expect(() => parse('((((a))))', { maxDepth: 3 })).toThrow(ParseError);
  });

  it('rejects input larger than maxLength', () => {
    expect(() => parse('(abc)', { maxLength: 3 })).toThrow(/larger/);
  });

  it('survives a 1 MB single string and a 1 MB unquoted token', () => {
    const big = 'x'.repeat(1 << 20);
    const r = parse(`(s "${big}")`);
    expect((r.items[1] as string).length).toBe(1 << 20);
    const r2 = parse(`(s ${big})`);
    expect(atomText(r2.items[1])!.length).toBe(1 << 20);
    const digits = '1'.repeat(1 << 20);
    expect(atomText(parse(`(n ${digits})`).items[1])!.length).toBe(1 << 20);
  });

  it('fast-parses (pts (xy …)) into a compact array and expands lazily', () => {
    const r = parse('(poly (pts (xy 1 2) (xy 3.5 -4)) (x))');
    const pts = r.child('pts')!;
    expect(pts.compactXY).not.toBeNull();
    expect(Array.from(pts.compactXY!)).toEqual([1, 2, 3.5, -4]);
    expect(pts.length).toBe(3);
    expect(pts.compactXY).toBeNull();
    expect((pts.items[2] as SList).argNum(1)).toBe(-4);
  });

  it('falls back to the general path for pts with arcs or odd numbers', () => {
    const r = parse('(poly (pts (xy 1.50 2) (arc (start 0 0) (mid 1 1) (end 2 0))))');
    expect(r.child('pts')!.compactXY).toBeNull();
    expect(r.child('pts')!.children('arc').length).toBe(1);
  });

  it('never throws anything but ParseError on random garbage', () => {
    let seed = 12345;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const alphabet = '()"\\| \n\tabc123.-e+#';
    for (let i = 0; i < 400; i++) {
      let s = '';
      const n = Math.floor(rnd() * 60);
      for (let k = 0; k < n; k++) s += alphabet[Math.floor(rnd() * alphabet.length)];
      try {
        parse(s);
      } catch (e) {
        expect(e).toBeInstanceOf(ParseError);
      }
    }
  });

  it('is fine with every truncation of a realistic file', () => {
    const text = '(kicad_pcb\n\t(version 1)\n\t(net "a\\"b")\n\t(segment\n\t\t(start 1 2)\n\t\t(end 3 4)\n\t)\n)\n';
    for (let i = 0; i < text.length; i++) {
      try {
        parse(text.slice(0, i));
      } catch (e) {
        expect(e).toBeInstanceOf(ParseError);
      }
    }
    expect(() => parse(text)).not.toThrow();
  });
});

describe('serialize', () => {
  it('uses tabs, one child list per line and keeps atom-only lists inline', () => {
    const t = '(kicad_pcb\n\t(version 20260206)\n\t(general\n\t\t(thickness 1.6)\n\t)\n)\n';
    expect(rt(t)).toBe(t);
  });

  it('round-trips the KiCad layout of effects/font and pts', () => {
    const t = [
      '(symbol "A"',
      '\t(property "Reference" "U"',
      '\t\t(at 1 2 0)',
      '\t\t(effects',
      '\t\t\t(font',
      '\t\t\t\t(size 1.27 1.27)',
      '\t\t\t)',
      '\t\t)',
      '\t)',
      '\t(polyline',
      '\t\t(pts',
      '\t\t\t(xy 0 0) (xy 1 1) (xy 2 0)',
      '\t\t)',
      '\t)',
      ')',
      '',
    ].join(NL);
    expect(rt(t)).toBe(t);
  });

  it('keeps flag atoms after a child list on the same line (old layout)', () => {
    const t = '(pin\n\t(length 2.54) hide)\n';
    expect(rt(t)).toBe(t);
    expect(serializeInline(parse(rt(t)))).toBe('(pin (length 2.54) hide)');
  });

  it('re-wraps blobs at 76 columns and round-trips them', () => {
    const data = 'A'.repeat(200);
    const out = serialize(list('f', list('data', new Blob(data))));
    const back = parse(out);
    expect((back.child('data')!.items[1] as Blob).data).toBe(data);
    const lines = out.split('\n').filter((l) => /^\t*[(|]?(data )?\|?A+\|?\)?$/.test(l.replace(/^\t+/, '')) || l.includes('|'));
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.every((l) => l.replace(/^\t+\(?(data )?/, '').replace(/[|)]/g, '').length <= 76)).toBe(true);
  });

  it('omits the trailing newline when the source had none', () => {
    expect(rt('(a (b 1))')).toBe('(a\n\t(b 1)\n)');
    expect(serialize(parse('(a)'), { trailingNewline: true })).toBe('(a)\n');
  });

  it('formatNumber keeps short exact values, cleans float noise to 6 decimals', () => {
    expect(formatNumber(1.5)).toBe('1.5');
    expect(formatNumber(0.1 + 0.2)).toBe('0.3');
    expect(formatNumber(1e-7)).toBe('0');
    expect(formatNumber(-0.0000001)).toBe('0');
    expect(formatNumber(NaN)).toBe('0');
    expect(formatNumber(123456.7890123)).toBe('123456.7890123');
    expect(formatNumber(1 / 3)).toBe('0.333333');
    expect(formatNumber(-0)).toBe('0');
  });

  it('serializeBytes/serializeNode/serializeInline agree with serialize', () => {
    const r = parse('(a (b 1) "é€")\n');
    expect(new TextDecoder().decode(serializeBytes(r))).toBe(serialize(r));
    expect(serializeNode(r.child('b')!, 1)).toBe('(b 1)');
    expect(serializeInline(r)).toBe('(a (b 1) "é€")');
  });

  it('writes a 1 MB string back exactly', () => {
    const big = 'é'.repeat(1 << 19);
    const r = parse(`(s "${big}")`);
    expect(serialize(r)).toBe(`(s "${big}")`);
    expect(serialize(r, { trailingNewline: true })).toBe(`(s "${big}")\n`);
  });
});

describe('SList API', () => {
  const mk = (): SList => parse('(r (a 1) (b 2) (a 3) hide (flag yes) (n no) (e))');

  it('child/children/lists/atoms/arg helpers', () => {
    const r = mk();
    expect(r.child('a')!.argNum(0)).toBe(1);
    expect(r.children('a').map((x) => x.argNum(0))).toEqual([1, 3]);
    expect(r.lists().length).toBe(6);
    expect(r.atoms().map(atomText)).toEqual(['hide']);
    expect(r.arg(0)).toBeInstanceOf(SList);
    expect(r.argText(99)).toBeUndefined();
    expect(r.text('b')).toBe('2');
    expect(r.num('a')).toBe(1);
    expect(r.num('zz', 7)).toBe(7);
    expect(r.has('hide')).toBe(true);
    expect(r.has('zz')).toBe(false);
  });

  it('flag treats yes/no/bare atoms/empty lists', () => {
    const r = mk();
    expect(r.flag('hide')).toBe(true);
    expect(r.flag('flag')).toBe(true);
    expect(r.flag('n', true)).toBe(false);
    expect(r.flag('e')).toBe(true);
    expect(r.flag('missing')).toBe(false);
    expect(r.flag('missing', true)).toBe(true);
  });

  it('set replaces in place or inserts after the given fields', () => {
    const r = mk();
    r.set('a', [10]);
    expect(r.child('a')!.argNum(0)).toBe(10);
    r.set('new', [1], ['b']);
    const heads = r.lists().map((x) => x.head);
    expect(heads.indexOf('new')).toBe(heads.indexOf('b') + 1);
    r.set('tail', [1]);
    expect(r.lists().at(-1)!.head).toBe('tail');
  });

  it('push/remove/removeChild/clone', () => {
    const r = mk();
    const c = r.clone();
    expect(r.removeChild('a')).toBe(true);
    expect(r.children('a').length).toBe(1);
    expect(c.children('a').length).toBe(2);
    expect(r.remove(r.child('b')!)).toBe(true);
    expect(r.remove(sym('nope'))).toBe(false);
    r.push(list('z', 1));
    expect(r.child('z')).toBeDefined();
    expect(serializeInline(c)).toBe(serializeInline(mk()));
  });

  it('clone keeps compact pts and flags independent', () => {
    const r = parse('(p (pts (xy 1 2) (xy 3 4)))');
    const c = r.clone();
    c.child('pts')!.compactXY![0] = 99;
    expect(r.child('pts')!.compactXY![0]).toBe(1);
  });

  it('atom helpers', () => {
    expect(atomText(5)).toBe('5');
    expect(atomText(list('a'))).toBeUndefined();
    expect(atomNum(sym('3.5'))).toBe(3.5);
    expect(atomNum('x')).toBeNaN();
    expect(atomBool(sym('true'))).toBe(true);
    expect(atomBool('false')).toBe(false);
    expect(atomBool(sym('maybe'))).toBeUndefined();
    expect(isList(list('a'))).toBe(true);
    expect(isSym(sym('a'))).toBe(true);
    expect(isSym('a')).toBe(false);
    expect(sym('abc')).toBe(sym('abc'));
  });
});

describe('unknown fields and ordering are preserved', () => {
  const doc = '(root\n\t(version 1)\n\t(a\n\t\t(x 1)\n\t\t(y 2)\n\t)\n\t(b 5)\n)\n';

  it('injected unknown nodes in the middle survive a round trip and keep position', () => {
    const r = parse(doc);
    const a = r.child('a')!;
    a.items.splice(2, 0, list('mystery', 'v', list('inner', 1.5, sym('flag'))));
    r.items.splice(2, 0, list('future_feature', 7));
    const out = serialize(r);
    const back = parse(out);
    expect(back.lists().map((x) => x.head)).toEqual(['version', 'future_feature', 'a', 'b']);
    expect(back.child('a')!.lists().map((x) => x.head)).toEqual(['x', 'mystery', 'y']);
    expect(serializeInline(back)).toBe(serializeInline(r));
  });

  it('typed edits next to unknown fields leave them alone', () => {
    const r = parse('(root (known 1) (unknown (deep "x")) (known2 2))');
    r.set('known', [5]);
    expect(serializeInline(r)).toBe('(root (known 5) (unknown (deep "x")) (known2 2))');
  });
});

describe('binary codec', () => {
  it('round-trips trees including compact pts, blobs, numbers and symbols', () => {
    const src = parse('(r "s" 1.250 2.5 (pts (xy 1 2) (xy 3 4)) (d |QUJD|) (n (m yes)))\n');
    const enc = encodeTree(src);
    expect(enc.ops).toBeInstanceOf(Int32Array);
    expect(transferablesOf(enc).length).toBe(2);
    const back = decodeTree(enc);
    expect(serialize(back)).toBe(serialize(src));
    expect(back.child('pts')!.compactXY).not.toBeNull();
  });

  it('keeps noEol and xyPerLine flags', () => {
    const src = parse('(r (pts\n(xy 1 2)\n(xy 3 4)\n(xy 5 6)))');
    expect(src.noEol).toBe(true);
    const back = decodeTree(encodeTree(src));
    expect(back.noEol).toBe(true);
    expect(serialize(back)).toBe(serialize(src));
  });

  it('rejects corrupt streams', () => {
    expect(() => decodeTree({ ops: new Int32Array([99]), nums: new Float64Array(), strings: [], noEol: false })).toThrow();
    expect(() => decodeTree({ ops: new Int32Array(), nums: new Float64Array(), strings: [], noEol: false })).toThrow();
  });
});
