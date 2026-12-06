import { describe, expect, it } from 'vitest';
import { LibTable, Netlist, ProjectDoc, JsonNumber, fromJson, isJsonObject, jsonGet, jsonNum, jsonSet, parseJson, parseLibTable, parseNetlist, serializeJson, toJson } from './index';
import { ParseError } from '../sexpr/types';
import { parse } from '../sexpr/parse';
import { serializeInline } from '../sexpr/serialize';

describe('json (.kicad_pro)', () => {
  const text = '{\n  "b": 1,\n  "a": [\n    1.0,\n    "x",\n    null,\n    true\n  ],\n  "2": {},\n  "1": [],\n  "n": -0,\n  "e": 1e-3\n}\n';

  it('round-trips byte-identically, preserving key order (even integer-like keys) and number text', () => {
    const v = parseJson(text);
    expect(isJsonObject(v)).toBe(true);
    expect([...(v as Map<string, unknown>).keys()]).toEqual(['b', 'a', '2', '1', 'n', 'e']);
    expect(serializeJson(v)).toBe(text);
  });

  it('numbers: plain numbers stay numbers, odd text becomes JsonNumber', () => {
    const a = jsonGet(parseJson(text), 'a') as unknown[];
    expect(a[0]).toBeInstanceOf(JsonNumber);
    expect(jsonNum(a[0] as never)).toBe(1);
    expect(jsonNum(jsonGet(parseJson(text), 'b'))).toBe(1);
    expect(jsonNum('x')).toBeUndefined();
  });

  it('rejects __proto__ keys, deep nesting and syntax errors with ParseError', () => {
    expect(() => parseJson('{"__proto__": {}}')).toThrow(ParseError);
    expect(() => parseJson('['.repeat(100) + ']'.repeat(100))).toThrow(/nesting/);
    expect(() => parseJson('{"a":1', {})).toThrow(ParseError);
    for (const bad of ['', '{', '{"a"}', '[1,]x', '{"a":1} x', '"\u0001"', '"\\q"', '"\\u12"', 'nul', '{1:2}', '[1 2]']) expect(() => parseJson(bad), bad).toThrow(ParseError);
  });

  it('survives a 1 MB string and does not pollute prototypes', () => {
    const big = 'x'.repeat(1 << 20);
    const v = parseJson(JSON.stringify({ k: big, constructor: { prototype: { polluted: 1 } } }));
    expect((jsonGet(v, 'k') as string).length).toBe(1 << 20);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(() => jsonSet(v as never, ['a', '__proto__'], 1)).toThrow(TypeError);
    expect(() => toJson(JSON.parse('{"__proto__": 1}'))).toThrow(TypeError); // JSON.parse 建立的是自有屬性，一樣拒絕
    expect(() => toJson(Object.fromEntries([['__proto__', 1]]))).toThrow(TypeError);
  });

  it('jsonGet/jsonSet/toJson/fromJson', () => {
    const root = parseJson('{"a":{"b":1}}') as Map<string, never>;
    expect(jsonGet(root, 'a', 'b')).toBe(1);
    expect(jsonGet(root, 'a', 'x', 'y')).toBeUndefined();
    jsonSet(root, ['a', 'c', 'd'], 'v');
    jsonSet(root, ['z'], toJson([1, { q: null }, new Map([['m', 2]])]));
    expect(serializeJson(root, { trailingNewline: false })).toContain('\n      "d": "v"');
    const plain = fromJson(root) as Record<string, unknown>;
    expect(Object.getPrototypeOf(plain)).toBeNull();
    expect(() => jsonSet(root, [], 1)).toThrow();
    expect(() => toJson(Symbol('x'))).toThrow(TypeError);
  });

  it('ProjectDoc keeps unknown keys and can be created from scratch', () => {
    const p = ProjectDoc.create('x.kicad_pro');
    expect(p.filename).toBe('x.kicad_pro');
    expect(p.version).toBe(3);
    p.setTextVariable('REV', 'A');
    p.set(['custom_vendor', 'flag'], true);
    p.set(['sheets'], [['uuid-1', 'Root'], ['uuid-2', 'Sub']]);
    const back = ProjectDoc.parse(p.serialize());
    expect(back.textVariables().get('REV')).toBe('A');
    expect(back.sheets()).toEqual([{ uuid: 'uuid-1', name: 'Root' }, { uuid: 'uuid-2', name: 'Sub' }]);
    expect(back.get('custom_vendor', 'flag')).toBe(true);
    expect(back.delete('custom_vendor', 'flag')).toBe(true);
    expect(back.delete('nope', 'x')).toBe(false);
    expect(() => ProjectDoc.parse('[1]')).toThrow(ParseError);
  });
});

describe('lib tables', () => {
  const native = '(sym_lib_table\n  (version 7)\n  (lib (name "A")(type "KiCad")(uri "${KIPRJMOD}/a.kicad_sym")(options "")(descr "x"))\n)\n';
  const spaced = '(fp_lib_table\n\t(version 7)\n\t(lib (name "B") (type "KiCad") (uri "u") (options "") (descr "") (disabled))\n)\n';

  it('round-trips both layout styles byte-identically', () => {
    expect(parseLibTable(native).serialize()).toBe(native);
    expect(parseLibTable(spaced).serialize()).toBe(spaced);
  });

  it('reads, adds, updates and removes entries while keeping unknown fields', () => {
    const t = LibTable.parse(spaced);
    expect(t.kind).toBe('fp');
    expect(t.version).toBe(7);
    expect(t.entries()[0]).toMatchObject({ name: 'B', disabled: true, hidden: false });
    t.add({ name: 'C', uri: '${KIPRJMOD}/c.pretty', descr: 'd', hidden: true });
    expect(() => t.add({ name: 'C' })).toThrow();
    expect(() => t.add({})).toThrow();
    expect(t.find('C')).toMatchObject({ type: 'KiCad', uri: '${KIPRJMOD}/c.pretty', hidden: true });
    expect(t.update('B', { uri: 'new', disabled: false })).toBe(true);
    expect(t.update('zz', {})).toBe(false);
    expect(t.find('B')).toMatchObject({ uri: 'new', disabled: false });
    expect(t.remove('C')).toBe(true);
    expect(t.remove('C')).toBe(false);
    expect(t.entries().map((e) => e.name)).toEqual(['B']);
    t.root.child('lib')!.push(parse('(extra_field "keep")'));
    expect(parseLibTable(t.serialize()).root.child('lib')!.child('extra_field')!.argText(0)).toBe('keep');
  });

  it('creates tables from scratch and rejects other documents', () => {
    const t = LibTable.create('sym', [{ name: 'X', uri: 'x.kicad_sym' }]);
    expect(t.serialize()).toBe('(sym_lib_table\n  (version 7)\n  (lib (name "X")(type "KiCad")(uri "x.kicad_sym")(options "")(descr ""))\n)\n');
    expect(() => LibTable.parse('(foo)')).toThrow(ParseError);
  });
});

describe('netlist', () => {
  const sample = Netlist.create({
    source: '/x.kicad_sch',
    date: 'd',
    tool: 'eda-core',
    components: [{ ref: 'R1', value: '10k', footprint: 'F:R', libsource: { lib: 'Device', part: 'R', description: '' }, sheetpath: { names: '/', tstamps: '/' }, tstamps: ['u1'], fields: new Map([['Footprint', 'F:R'], ['Datasheet', '']]), properties: new Map([['Sheetname', 'Root']]) }],
    nets: [{ name: '/A', class: 'Default', nodes: [{ ref: 'R1', pin: '1', pinfunction: '~_1', pintype: 'passive' }, { ref: 'R2', pin: '2' }] }, { name: 'GND', nodes: [{ ref: 'R1', pin: '2' }] }],
  });

  it('creates, serializes, parses and reads typed views', () => {
    const txt = sample.serialize();
    expect(txt.startsWith('(export\n\t(version "E")')).toBe(true);
    const n = parseNetlist(txt);
    expect(n.version).toBe('E');
    expect(n.source).toBe('/x.kicad_sch');
    expect(n.serialize()).toBe(txt);
    const c = n.components()[0]!;
    expect(c).toMatchObject({ ref: 'R1', value: '10k', footprint: 'F:R', libsource: { lib: 'Device', part: 'R' }, sheetpath: { names: '/' }, tstamps: ['u1'] });
    expect(c.fields.get('Footprint')).toBe('F:R');
    expect(c.fields.get('Datasheet')).toBe('');
    expect(c.properties.get('Sheetname')).toBe('Root');
    const nets = n.nets();
    expect(nets.map((x) => [x.code, x.name, x.class])).toEqual([[1, '/A', 'Default'], [2, 'GND', undefined]]);
    expect(nets[0]!.nodes[0]).toEqual({ ref: 'R1', pin: '1', pinfunction: '~_1', pintype: 'passive' });
    expect([...n.pinMap()]).toEqual([['/A', ['R1.1', 'R2.2']], ['GND', ['R1.2']]]);
  });

  it('preserves unknown fields on parse → serialize', () => {
    const txt = sample.serialize().replace('\t(components', '\t(future\n\t\t(thing 1)\n\t)\n\t(components');
    const n = Netlist.parse(txt);
    expect(serializeInline(n.root.child('future')!)).toBe('(future (thing 1))');
    expect(n.serialize()).toBe(txt);
  });

  it('rejects non-netlists', () => {
    expect(() => Netlist.parse('(kicad_sch)')).toThrow(ParseError);
  });
});

import { LibTable as LibTableForSet } from './libtable';
describe('LibTable.setEntries', () => {
  it('重排、新增、刪除並保留未知欄位', () => {
    const t = LibTableForSet.parse('(sym_lib_table\n  (version 7)\n  (lib (name "a")(type "KiCad")(uri "x")(options "")(descr "")(extra 1))\n  (lib (name "b")(type "KiCad")(uri "y")(options "")(descr ""))\n)\n');
    const [a, b] = t.entries();
    t.setEntries([b!, { ...a!, descr: 'new', disabled: true }, { name: 'c', type: 'KiCad', uri: 'z', options: '', descr: '', disabled: false, hidden: false }]);
    expect(t.entries().map((e) => e.name)).toEqual(['b', 'a', 'c']);
    const s = t.serialize();
    expect(s).toContain('(extra 1)');
    expect(s).toContain('(descr "new")');
    expect(t.find('a')?.disabled).toBe(true);
    t.setEntries([a!]);
    expect(t.entries()).toHaveLength(1);
    expect(() => t.setEntries([a!, a!])).toThrow();
  });
});

describe('design block lib table', () => {
  it('以 design_block_lib_table 建立並可往返', () => {
    const t = LibTable.create('dblock', [{ name: 'blocks', uri: '${KIPRJMOD}/blocks.kicad_blocks' }]);
    const text = t.serialize();
    expect(text).toContain('(design_block_lib_table');
    const back = LibTable.parse(text);
    expect(back.kind).toBe('dblock');
    expect(back.entries().map((e) => e.name)).toEqual(['blocks']);
  });
});
