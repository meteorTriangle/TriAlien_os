import { describe, expect, it } from 'vitest';
import { History } from '@webos/cmd';
import {
  BoardDoc, EdaDocument, EdaEditor, FORMAT, FootprintDoc, SchematicDoc, SymbolLibDoc, buildPad, buildSymbol, decomposeOrientation, defaultPadLayers, documentFromRoot, effectsNode, fpProperty, fpText, findProperty, getAt, getFontSize,
  getJustify, getPoint, gArc, gCircle, gLine, gPoly, gRect, grText, insertAfter, isHidden, kindOfFilename, kindOfRoot, makePts, movePoint, openDocument, parse, readPts, readProperties, readSymbolInstance, readVersion, renewUuid,
  rotationAbout, setAt, setHeader, setPoint, setPropertyValue, setUuid, standardLayers, strokeNode, symArc, symCircle, symPin, symPolyline, symRect, symText, transformBoardItem, transformCoords, transformNodeAny,
  transformSchItem, translateNode, uuidOf, yesNo, list, sym, serializeInline, isUuid, symbolTransform, parseRoot, ParseError, readSheet, DOC_HEADS, FILE_EXTENSIONS, applyT, newUuid,
} from '../index';
import type { SchSymbolInstance } from '../index';
import { ROOT_UUID, demoBoard, demoFootprint, demoSchematic, demoSymbolLib } from '../testing/fixtures';

const reparse = <T extends EdaDocument>(d: T): string => d.serialize();

describe('base helpers', () => {
  it('points, at, and movement', () => {
    const n = parse('(x (start 1 2) (at 3 4) (at2 5 6 90))');
    expect(getPoint(n, 'start')).toEqual({ x: 1, y: 2 });
    expect(getPoint(n, 'zz')).toBeUndefined();
    expect(getAt(n)).toEqual({ x: 3, y: 4, angle: 0 });
    expect(getAt(n, 'at2').angle).toBe(90);
    expect(getAt(parse('(x)'))).toEqual({ x: 0, y: 0, angle: 0 });
    setPoint(n, 'start', { x: 1.23456789, y: 0 });
    expect(n.child('start')!.argNum(0)).toBe(1.234568);
    setAt(n, { x: 7, y: 8 });
    expect(serializeInline(n.child('at')!)).toBe('(at 7 8)');
    setAt(n, { x: 7, y: 8, angle: 45 });
    expect(serializeInline(n.child('at')!)).toBe('(at 7 8 45)');
    setAt(n, { x: 1, y: 1 });
    expect(serializeInline(n.child('at')!)).toBe('(at 1 1 45)');
    movePoint(n, 'start', 1, 1);
    expect(n.child('start')!.argNum(0)).toBe(2.234568);
    movePoint(n, 'missing', 1, 1);
  });

  it('uuid helpers', () => {
    const n = parse('(x (tstamp "old"))');
    expect(uuidOf(n)).toBe('old');
    setUuid(n, 'new');
    expect(n.child('tstamp')).toBeUndefined();
    expect(uuidOf(n)).toBe('new');
    const id = renewUuid(n);
    expect(isUuid(id)).toBe(true);
    expect(uuidOf(n)).toBe(id);
    const m = parse('(y)');
    expect(isUuid(renewUuid(m))).toBe(true);
  });

  it('node builders and text readers', () => {
    expect(serializeInline(strokeNode(0.2, 'solid', [1, 2, 3, 4]))).toBe('(stroke (width 0.2) (type solid) (color 1 2 3 4))');
    const e = effectsNode({ size: [1, 2], thickness: 0.1, bold: true, italic: true, justify: ['left', 'mirror'], hide: true });
    // KiCad 的順序是 (size 高 寬)：size [1, 2] 是高 1、寬 2
    expect(serializeInline(e.child('font')!.child('size')!)).toBe('(size 1 2)');
    expect(getFontSize(e)).toEqual({ w: 2, h: 1 });
    expect(getJustify(e)).toEqual(['left', 'mirror']);
    expect(isHidden(e)).toBe(true);
    expect(isHidden(undefined)).toBe(false);
    expect(getFontSize(undefined)).toEqual({ w: 1.27, h: 1.27 });
    expect(serializeInline(yesNo(true))).toBe('yes');
    expect(isHidden(parse('(p hide)'))).toBe(true);
    expect(isHidden(parse('(p (effects (font (size 1 1)) (hide yes)))'))).toBe(true);
  });

  it('properties and insertAfter', () => {
    const n = parse('(s (a 1) (property "Reference" "R1") (property "Value" "10k") (z 1))');
    expect([...readProperties(n)]).toEqual([['Reference', 'R1'], ['Value', '10k']]);
    expect(findProperty(n, 'Value')!.argText(1)).toBe('10k');
    setPropertyValue(n, 'Value', '1k', () => list('property'));
    expect(readProperties(n).get('Value')).toBe('1k');
    setPropertyValue(n, 'Footprint', 'F', () => list('property', 'Footprint', ''));
    expect(n.children('property').map((p) => p.argText(0))).toEqual(['Reference', 'Value', 'Footprint']);
    expect(n.lists().at(-1)!.head).toBe('z');
    const m = parse('(s (a 1) (z 1))');
    setPropertyValue(m, 'P', 'v', () => list('property', 'P', ''), ['a']);
    expect(m.lists().map((x) => x.head)).toEqual(['a', 'property', 'z']);
    insertAfter(m, list('q'), ['z']);
    expect(m.lists().at(-1)!.head).toBe('q');
    insertAfter(m, list('r'), ['nothing']);
    expect(m.lists().at(-1)!.head).toBe('r');
  });

  it('header, version, pts', () => {
    const r = list('kicad_sch');
    setHeader(r, 1, 'eeschema', '10.0');
    expect(readVersion(r)).toBe(1);
    expect(r.text('generator')).toBe('eeschema');
    expect(readVersion(list('x'))).toBe(0);
    const pts = makePts([{ x: 1.0000001, y: 2 }, { x: 3, y: 4 }]);
    expect(readPts(pts)).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
    expect(readPts(undefined)).toEqual([]);
    expect(readPts(parse('(pts (xy 1 2) (arc (start 0 0)) (xy 3 4))'))).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
  });
});

describe('graphics builders', () => {
  const s = { layer: 'F.SilkS', width: 0.12, uuid: false } as const;
  it('write KiCad 10 field order', () => {
    expect(serializeInline(gLine('fp_', { x: 0, y: 0 }, { x: 1, y: 1 }, s))).toBe('(fp_line (start 0 0) (end 1 1) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))');
    expect(serializeInline(gRect('gr_', { x: 0, y: 0 }, { x: 1, y: 1 }, { ...s, filled: true }))).toContain('(fill yes)');
    expect(serializeInline(gCircle('fp_', { x: 0, y: 0 }, { x: 1, y: 0 }, s))).toContain('(center 0 0) (end 1 0)');
    expect(serializeInline(gArc('fp_', { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, s))).toContain('(mid 0 1)');
    expect(serializeInline(gPoly('gr_', [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], s))).toContain('(pts (xy 0 0) (xy 1 0) (xy 0 1))');
    expect(uuidOf(gLine('gr_', { x: 0, y: 0 }, { x: 1, y: 0 }, { layer: 'Edge.Cuts' }))).toBeDefined();
    expect(fpText({ text: 'x', at: { x: 0, y: 0 }, layer: 'F.Fab', uuid: false }).head).toBe('fp_text');
    expect(grText({ text: 'x', at: { x: 0, y: 0 }, layer: 'F.SilkS', mirror: true, justify: ['left'] }).child('effects')!.child('justify')!.atoms().length).toBe(2);
    expect(fpProperty('A', 'b', { x: 0, y: 0 }, 'F.Fab', { hide: true, uuid: 'u' }).child('hide')).toBeDefined();
  });
});

describe('document kinds', () => {
  it('detects kinds by root and filename', () => {
    expect(kindOfRoot(parse('(kicad_sch)'))).toBe('sch');
    expect(kindOfRoot(parse('(module "x")'))).toBe('mod');
    expect(kindOfRoot(parse('(other)'))).toBeUndefined();
    expect(kindOfFilename('A.KICAD_PCB')).toBe('pcb');
    expect(kindOfFilename('a.txt')).toBeUndefined();
    for (const k of ['sch', 'sym', 'mod', 'pcb'] as const) expect(kindOfFilename('x' + FILE_EXTENSIONS[k])).toBe(k);
    expect(DOC_HEADS.sym).toBe('kicad_symbol_lib');
  });

  it('openDocument / parse functions dispatch and reject', () => {
    expect(openDocument('(kicad_sch (version 1))')).toBeInstanceOf(SchematicDoc);
    expect(openDocument('(kicad_symbol_lib)')).toBeInstanceOf(SymbolLibDoc);
    expect(openDocument('(footprint "x")')).toBeInstanceOf(FootprintDoc);
    expect(openDocument('(kicad_pcb)')).toBeInstanceOf(BoardDoc);
    expect(() => openDocument('(foo)')).toThrow(ParseError);
    expect(() => SchematicDoc.parse('(kicad_pcb)')).toThrow(/expected kicad_sch/);
    expect(() => parseRoot('(x)', undefined)).toThrow(ParseError);
    expect(documentFromRoot(parse('(kicad_pcb)'))).toBeInstanceOf(BoardDoc);
  });

  it('locked formats and header upgrade', () => {
    expect(FORMAT.sch.version).toBe(20260306);
    const d = SchematicDoc.parse('(kicad_sch (version 20230819) (generator "eeschema") (uuid "u"))');
    expect(d.isOlderThanLocked).toBe(true);
    expect(d.version).toBe(20230819);
    expect(d.generator).toBe('eeschema');
    d.upgradeHeader();
    expect(d.isOlderThanLocked).toBe(false);
    expect(d.generatorVersion).toBe('10.0');
    expect(SchematicDoc.create().isOlderThanLocked).toBe(false);
  });
});

describe('symbol library', () => {
  const lib = demoSymbolLib();

  it('builds symbols in KiCad 10 shape and round-trips', () => {
    const txt = lib.serialize();
    expect(txt.startsWith('(kicad_symbol_lib\n\t(version 20251024)\n\t(generator "kicad_symbol_editor")\n\t(generator_version "10.0")\n')).toBe(true);
    expect(SymbolLibDoc.parse(txt).serialize()).toBe(txt);
    expect(lib.names()).toEqual(['RES', 'IC4', 'GNDPWR']);
    const s = lib.symbol('IC4')!;
    expect(s.pins.map((p) => p.number)).toEqual(['1', '2', '3', '4']);
    expect(s.graphics.some((g) => g.kind === 'rect')).toBe(true);
    expect(lib.symbol('GNDPWR')!.power).toBe('global');
    expect(lib.symbol('nope')).toBeUndefined();
  });

  it('graphic and pin builders', () => {
    expect(symArc({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }).head).toBe('arc');
    expect(symCircle({ x: 0, y: 0 }, 1).child('radius')!.argNum(0)).toBe(1);
    expect(symPolyline([{ x: 0, y: 0 }, { x: 1, y: 1 }]).child('pts')!.compactXY!.length).toBe(4);
    expect(symText('t', { x: 0, y: 0 }).argText(0)).toBe('t');
    expect(symRect({ x: 0, y: 0 }, { x: 1, y: 1 }, 0.1, 'none').child('fill')!.child('type')!.argText(0)).toBe('none');
    const p = symPin({ number: '5', name: 'A', type: 'bidirectional', style: 'clock', at: { x: 0, y: 0 }, hidden: true, alternates: [{ name: 'B', type: 'output' }] });
    expect(p.child('hide')).toBeDefined();
    expect(p.child('alternate')!.argText(0)).toBe('B');
    const spec = buildSymbol({ name: 'X', fields: { MPN: 'abc', __proto__: 'x' }, units: [{ unit: 1, name: 'A', pins: [p] }], keywords: 'k', extends: undefined });
    expect(spec.children('property').map((x) => x.argText(0))).toContain('MPN');
  });

  it('resolves extends (derived symbols) with property override', () => {
    const l = SymbolLibDoc.create();
    l.addSymbol(buildSymbol({ name: 'BASE', value: 'BASE', units: [{ unit: 1, pins: [symPin({ number: '1', name: 'A', at: { x: 0, y: 0 } })], graphics: [symRect({ x: 0, y: 0 }, { x: 1, y: 1 })] }] }));
    const d = buildSymbol({ name: 'DERIVED', extends: 'BASE', value: 'DERIVED' });
    d.children('property').forEach((p) => p.argText(0) !== 'Value' && d.remove(p));
    l.addSymbol(d);
    const r = l.resolve('DERIVED')!;
    expect(r.argText(0)).toBe('DERIVED');
    expect(r.children('symbol').map((x) => x.argText(0))).toEqual(['DERIVED_1_1']);
    expect(readProperties(r).get('Value')).toBe('DERIVED');
    expect(l.symbol('DERIVED')!.pins.length).toBe(1);
    expect(l.resolve('BASE')).not.toBe(l.symbolNode('BASE'));
    l.symbolNode('BASE')!.push(list('extends', 'DERIVED'));
    expect(() => l.resolve('DERIVED')).toThrow(/circular/);
    const bad = SymbolLibDoc.create();
    bad.addSymbol(buildSymbol({ name: 'Y', extends: 'MISSING' }));
    expect(() => bad.resolve('Y')).toThrow(/not found/);
  });

  it('manages symbols: add/remove/rename/duplicate', () => {
    const l = SymbolLibDoc.parse(lib.serialize());
    expect(() => l.addSymbol(buildSymbol({ name: 'RES' }))).toThrow(/exists/);
    expect(l.renameSymbol('RES', 'R2')).toBe(true);
    expect(l.symbolNode('R2')!.children('symbol')[0]!.argText(0)).toBe('R2_0_1');
    expect(() => l.renameSymbol('R2', 'IC4')).toThrow();
    expect(l.renameSymbol('nope', 'x')).toBe(false);
    l.duplicateSymbol('R2', 'R3');
    expect(l.names()).toContain('R3');
    expect(() => l.duplicateSymbol('nope', 'x')).toThrow();
    expect(l.removeSymbol('R3')).toBe(true);
    expect(l.removeSymbol('R3')).toBe(false);
  });
});

describe('footprint document', () => {
  it('creates, edits and extracts a footprint', () => {
    const fp = demoFootprint();
    const txt = fp.serialize();
    expect(FootprintDoc.parse(txt).serialize()).toBe(txt);
    const s = fp.shape();
    expect(s.pads.map((p) => p.number)).toEqual(['1', '2']);
    expect(s.pads[0]).toMatchObject({ type: 'smd', shape: 'roundrect', roundrectRatio: 0.25, layers: ['F.Cu', 'F.Mask', 'F.Paste'] });
    expect(s.attr).toEqual(['smd']);
    expect(s.graphics.map((g) => g.kind).sort()).toEqual(['line', 'rect', 'text']);
    expect(s.models[0]!.path).toContain('R_0603_1608Metric.step');
    expect(s.reference).toBe('REF**');
    expect(s.value).toBe('R_0603');
    fp.name = 'RENAMED';
    expect(fp.name).toBe('RENAMED');
    fp.setProperty('LCSC', 'C1');
    expect(fp.shape().properties.get('LCSC')).toBe('C1');
    fp.setProperty('LCSC', 'C2');
    expect(fp.shape().properties.get('LCSC')).toBe('C2');
    expect(fp.padNodes().length).toBe(2);
    fp.addCircle({ x: 0, y: 0 }, { x: 1, y: 0 }, { layer: 'F.Fab' });
    fp.addArc({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { layer: 'F.Fab' });
    fp.addPoly([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], { layer: 'F.Fab', filled: true });
    expect(fp.shape().graphics.length).toBe(6);
    // 圖形放在 model／embedded_fonts 之前
    const heads = fp.root.lists().map((x) => x.head);
    expect(heads.indexOf('embedded_fonts')).toBeGreaterThan(heads.lastIndexOf('fp_poly'));
  });

  it('pad builder covers shapes, drills and custom primitives', () => {
    expect(defaultPadLayers('smd')).toEqual(['F.Cu', 'F.Mask', 'F.Paste']);
    expect(defaultPadLayers('thru_hole')).toEqual(['*.Cu', '*.Mask']);
    expect(defaultPadLayers('connect')).toEqual(['F.Cu', 'F.Mask']);
    const th = buildPad({ number: '1', type: 'thru_hole', shape: 'oval', at: { x: 0, y: 0 }, size: { x: 2, y: 1 }, drill: { x: 1.2, y: 0.6 }, net: 'N', pinFunction: 'f', pinType: 'passive', maskMargin: 0.1, pasteMargin: -0.1, uuid: false });
    expect(serializeInline(th)).toContain('(drill oval 1.2 0.6)');
    expect(th.child('remove_unused_layers')).toBeDefined();
    const custom = buildPad({ number: '2', type: 'smd', shape: 'custom', at: { x: 1, y: 1 }, angle: 30, size: { x: 0.5, y: 0.5 }, anchor: 'rect', primitives: [gPoly('gr_', [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], { layer: 'F.Cu', width: 0, filled: true, uuid: false })], rectDelta: { x: 0, y: 0 } });
    expect(custom.child('primitives')!.children('gr_poly').length).toBe(1);
    const doc = FootprintDoc.create({ name: 'C' });
    doc.root.push(custom);
    const p = doc.shape().pads[0]!;
    expect(p).toMatchObject({ shape: 'custom', anchor: 'rect', angle: 30 });
    expect(p.primitives!.length).toBe(1);
    const th2 = FootprintDoc.create({ name: 'T' });
    th2.root.push(th);
    expect(th2.shape().pads[0]).toMatchObject({ drill: { oval: true, x: 1.2, y: 0.6 }, net: 'N', pinFunction: 'f' });
  });
});

describe('schematic document', () => {
  it('builds a schematic from scratch and round-trips', () => {
    const lib = demoSymbolLib();
    const sch = demoSchematic(lib);
    const txt = sch.serialize();
    expect(SchematicDoc.parse(txt).serialize()).toBe(txt);
    expect(sch.uuid).toBe(ROOT_UUID);
    expect(sch.paper).toBe('A4');
    expect(sch.symbols().map((s) => s.properties.get('Reference'))).toEqual(['R1', 'U1', 'R2', '#PWR01']);
    expect(sch.libSymbolNodes().map((s) => s.argText(0))).toEqual(['Demo:RES', 'Demo:IC4', 'Demo:GNDPWR']);
    expect(sch.libSymbol('Demo:IC4')!.pins.length).toBe(4);
    expect(sch.wires().length).toBe(9);
    expect(sch.junctions().length).toBe(1);
    expect(sch.noConnects().length).toBe(1);
    expect(sch.labels().length).toBe(1);
    expect(sch.globalLabels().length).toBe(1);
    // 順序：lib_symbols 在最前，tail 在最後
    const heads = sch.root.lists().map((x) => x.head);
    expect(heads.slice(-2)).toEqual(['sheet_instances', 'embedded_fonts']);
    expect(heads.indexOf('lib_symbols')).toBeLessThan(heads.indexOf('symbol'));
    expect(heads.indexOf('junction')).toBeLessThan(heads.indexOf('wire'));
    expect(heads.indexOf('wire')).toBeLessThan(heads.indexOf('label'));
  });

  it('reads symbol instances, instances path and pins', () => {
    const sch = demoSchematic(demoSymbolLib(), 'demo');
    const r1 = sch.symbols()[0]!;
    expect(r1).toMatchObject({ libId: 'Demo:RES', unit: 1, bodyStyle: 1, dnp: false, inBom: true, onBoard: true });
    expect(r1.instances).toEqual([{ project: 'demo', path: `/${ROOT_UUID}`, reference: 'R1', unit: 1 }]);
    expect(r1.pins.map((p) => p.number)).toEqual(['1', '2']);
    expect(sch.symbols()[3]!.inBom).toBe(false);
    const r = readSymbolInstance(parse('(symbol (lib_id "a:b") (at 1 2 90) (mirror y) (convert 2) (in_bom no))'));
    expect(r).toMatchObject({ angle: 90, mirror: 'y', bodyStyle: 2, inBom: false });
    const t: SchSymbolInstance | undefined = undefined;
    void t;
  });

  it('sheets, sheet pins, bus aliases, text and property edits', () => {
    const sch = SchematicDoc.create({ uuid: ROOT_UUID, title: 'T', date: 'd', rev: '1', company: 'c', comments: ['a'] });
    const sh = sch.addSheet({ at: { x: 10, y: 10 }, size: { x: 20, y: 10 }, name: 'S', file: 's.kicad_sch', uuid: 'su' });
    sch.addSheetPin(sh, 'X', 'input', { x: 10, y: 12 }, 180);
    sch.addSheetPin(sh, 'Y', 'output', { x: 30, y: 12 }, 0);
    const info = readSheet(sh);
    expect(info).toMatchObject({ name: 'S', file: 's.kicad_sch', uuid: 'su' });
    expect(info.pins.map((p) => p.name)).toEqual(['X', 'Y']);
    expect(sch.sheets().length).toBe(1);
    sch.addBus({ x: 0, y: 0 }, { x: 5, y: 0 });
    sch.addBusEntry({ x: 5, y: 0 });
    sch.addHierLabel('H', 'bidirectional', { x: 1, y: 1 });
    sch.addText('hello', { x: 0, y: 0 });
    expect(sch.buses().length).toBe(1);
    expect(sch.busEntries().length).toBe(1);
    expect(sch.hierLabels().length).toBe(1);
    const withAlias = SchematicDoc.parse(sch.serialize().replace('\t(sheet_instances', '\t(bus_alias "BUS"\n\t\t(members "A" "B")\n\t)\n\t(sheet_instances'));
    expect([...withAlias.busAliases()]).toEqual([['BUS', ['A', 'B']]]);
    const lib = demoSymbolLib();
    const s = demoSchematic(lib);
    const sn = s.symbolNodes()[0]!;
    s.setSymbolProperty(sn, 'Reference', 'R9');
    s.setSymbolProperty(sn, 'MPN', 'abc');
    expect(s.symbols()[0]!.properties.get('MPN')).toBe('abc');
    expect(s.symbols()[0]!.instances[0]!.reference).toBe('R9');
    expect(s.findByUuid(s.symbols()[0]!.uuid!)).toBe(sn);
    expect(s.findByUuid('missing')).toBeUndefined();
    expect(s.uuidIndex().size).toBeGreaterThan(10);
  });

  it('addLibSymbol is idempotent and creates lib_symbols when missing', () => {
    const lib = demoSymbolLib();
    const d = SchematicDoc.parse('(kicad_sch (version 1) (uuid "u") (paper "A4"))');
    const a = d.addLibSymbol('L:RES', lib.symbolNode('RES')!);
    expect(d.addLibSymbol('L:RES', lib.symbolNode('RES')!)).toBe(a);
    expect(d.root.lists().map((x) => x.head)).toEqual(['version', 'uuid', 'paper', 'lib_symbols']);
    expect(a.argText(0)).toBe('L:RES');
  });

  it('keeps unknown fields and positions when editing known ones', () => {
    const sch = demoSchematic(demoSymbolLib());
    const sn = sch.symbolNodes()[0]!;
    sn.items.splice(3, 0, list('vendor_extension', 'keep', list('inner', 1)));
    sch.root.items.splice(3, 0, list('future_top', 1));
    const ed = new EdaEditor(sch);
    ed.move([sn], 2.54, 0);
    const back = SchematicDoc.parse(sch.serialize());
    expect(back.root.lists()[2]!.head).toBe('future_top');
    expect(back.symbolNodes()[0]!.lists()[2]!.head).toBe('vendor_extension');
    expect(back.symbols()[0]!.at).toEqual({ x: 53.34, y: 50.8 });
  });
});

describe('board document', () => {
  it('standard layers', () => {
    expect(standardLayers(2).map((l) => l.name).slice(0, 2)).toEqual(['F.Cu', 'B.Cu']);
    expect(standardLayers(4).map((l) => l.name).filter((n) => n.endsWith('.Cu'))).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(() => standardLayers(3)).toThrow(RangeError);
    expect(() => standardLayers(0)).toThrow(RangeError);
  });

  it('builds a board from scratch, extracts and round-trips', () => {
    const b = demoBoard(demoFootprint());
    const txt = b.serialize();
    expect(BoardDoc.parse(txt).serialize()).toBe(txt);
    const s = b.shape();
    expect(s.copperLayers).toEqual(['F.Cu', 'B.Cu']);
    expect(s.footprints.map((f) => f.reference)).toEqual(['R1', 'R2', 'R3']);
    expect(s.tracks.length).toBe(3);
    expect(s.vias.length).toBe(1);
    expect(s.zones[0]).toMatchObject({ net: 'GND', layers: ['B.Cu'] });
    expect(s.outline.length).toBe(1);
    expect(s.outline[0]!.length).toBe(4);
    expect(s.bbox.minX).toBeLessThanOrEqual(100);
    expect(b.netNames()).toEqual(['GND', 'SIG']);
    expect(b.netTable()).toEqual([]);
    expect(b.layers().length).toBe(standardLayers(2).length);
    expect(b.footprintNodes().length).toBe(3);
    expect(b.segmentNodes().length).toBe(3);
    expect(b.viaNodes().length).toBe(1);
    expect(b.zoneNodes().length).toBe(1);
  });

  it('placeFootprint converts pad angles to absolute and assigns nets and fresh uuids', () => {
    const fp = demoFootprint();
    const b = BoardDoc.create();
    const n1 = b.placeFootprint(fp.root, { at: { x: 10, y: 10 }, angle: 90, reference: 'R5', value: '2k', nets: new Map([['1', 'A']]), path: '/abc' });
    const s = b.shape().footprints[0]!;
    expect(s.angle).toBe(90);
    expect(s.pads[0]!.pad.angle).toBe(90);
    expect(s.pads[0]!.net).toBe('A');
    expect(s.pads[1]!.net).toBeUndefined();
    expect(s.shape.value).toBe('2k');
    expect(n1.text('path')).toBe('/abc');
    expect(n1.child('version')).toBeUndefined();
    expect(isUuid(n1.text('uuid')!)).toBe(true);
    expect(n1.children('pad').every((p) => isUuid(uuidOf(p)!))).toBe(true);
    // 兩次放置的 uuid 不同
    const n2 = b.placeFootprint(fp.root, { at: { x: 20, y: 10 }, keepUuids: false });
    expect(n2.text('uuid')).not.toBe(n1.text('uuid'));
    // pad 位置：旋轉 90° 後 pad1 在下方
    const g = s.pads[0]!.geometry;
    expect(g.at.x).toBeCloseTo(10, 6);
    expect(g.at.y).toBeCloseTo(10.825, 6);
  });

  it('graphics, arcs, zones and boards with more layers', () => {
    const b = BoardDoc.create({ copperLayers: 4, thickness: 1.2, title: 'x', date: 'd', rev: 'r', company: 'c' });
    b.addLine({ x: 0, y: 0 }, { x: 10, y: 0 }, { layer: 'Edge.Cuts' });
    b.addArc({ x: 10, y: 0 }, { x: 11, y: 1 }, { x: 10, y: 2 }, { layer: 'Edge.Cuts' });
    b.addLine({ x: 10, y: 2 }, { x: 0, y: 2 }, { layer: 'Edge.Cuts' });
    b.addLine({ x: 0, y: 2 }, { x: 0, y: 0 }, { layer: 'Edge.Cuts' });
    b.addCircle({ x: 5, y: 1 }, { x: 5.5, y: 1 }, { layer: 'Edge.Cuts' });
    b.addPoly([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], { layer: 'F.Fab' });
    b.addArcTrack({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }, 0.2, 'F.Cu', 'N');
    b.addZone({ net: 'N', layers: ['F.Cu', 'In1.Cu'], outline: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], connectPads: 'thru_hole_only', priority: 2, name: 'z' });
    const s = b.shape();
    expect(s.thickness).toBe(1.2);
    expect(s.copperLayers).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(s.outline.length).toBe(2);
    expect(s.tracks[0]!.kind).toBe('arc');
    expect(s.zones[0]).toMatchObject({ layers: ['F.Cu', 'In1.Cu'], priority: 2, name: 'z' });
    expect(BoardDoc.parse(b.serialize()).shape().graphics.length).toBe(s.graphics.length);
  });

  it('reads KiCad 9 style numbered nets', () => {
    const b = BoardDoc.parse('(kicad_pcb (version 20241229) (layers (0 "F.Cu" signal) (2 "B.Cu" signal)) (net 0 "") (net 1 "VCC") (segment (start 0 0) (end 1 0) (width 0.2) (layer "F.Cu") (net 1) (uuid "u")) (via (at 0 0) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 1)) (zone (net 1) (net_name "VCC") (layer "F.Cu") (polygon (pts (xy 0 0) (xy 1 0) (xy 1 1)))))');
    expect(b.netTable()).toEqual([{ code: 0, name: '' }, { code: 1, name: 'VCC' }]);
    const s = b.shape();
    expect(s.tracks[0]!.net).toBe('VCC');
    expect(s.vias[0]!.net).toBe('VCC');
    expect(s.zones[0]!.net).toBe('VCC');
  });
});

describe('transform helpers', () => {
  it('translate/transformCoords handle at, start/end and pts', () => {
    const n = parse('(g (start 0 0) (end 1 1) (pts (xy 0 0) (xy 2 0)) (at 5 5 90) (stroke (width 1)))');
    translateNode('pcb', n, 1, 2);
    expect(serializeInline(n)).toBe('(g (start 1 2) (end 2 3) (pts (xy 1 2) (xy 3 2)) (at 6 7 90) (stroke (width 1)))');
    const m = parse('(g (at 1 0 0) (xy 3 3))');
    transformCoords(m, rotationAbout('pcb', 90, { x: 0, y: 0 }));
    expect(m.child('at')!.argNum(0)).toBe(0);
    expect(m.child('at')!.argNum(1)).toBe(-1);
    expect(m.child('at')!.argNum(2)).toBe(90);
  });

  it('rotation of schematic symbols updates angle and mirror with the same pin positions as a direct transform', () => {
    const sch = demoSchematic(demoSymbolLib());
    const node = sch.symbolNodes()[1]!; // IC4 at (101.6, 50.8)
    const before = sch.symbols()[1]!;
    const shape = sch.libSymbol('Demo:IC4')!;
    const pin = shape.pins[0]!;
    const pos = (s: SchSymbolInstance) => applyT(symbolTransform(s.at, s.angle, s.mirror), pin.at);
    const p0 = pos(before);
    const center = { x: 80, y: 40 };
    const t = rotationAbout('sch', 90, center);
    transformSchItem(node, t);
    const after = readSymbolInstance(node);
    expect(after.angle).toBe(90);
    const p1 = pos(after);
    const expected = applyT(t, p0);
    expect(p1.x).toBeCloseTo(expected.x, 6);
    expect(p1.y).toBeCloseTo(expected.y, 6);
    transformSchItem(node, { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 });
    const m = readSymbolInstance(node);
    expect(m.mirror).toBeDefined();
    const e2 = applyT({ a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 }, p1);
    const p2 = pos(m);
    expect(p2.x).toBeCloseTo(e2.x, 6);
    expect(p2.y).toBeCloseTo(e2.y, 6);
    expect(decomposeOrientation({ a: 1, b: 0, c: 0, d: -1, e: 0, f: 0 })).toEqual({ angle: 0, mirror: undefined });
    expect(decomposeOrientation({ a: 0.7, b: 0.7, c: -0.7, d: 0.7, e: 0, f: 0 })).toBeUndefined();
  });

  it('schematic wires, bus entries and sheets', () => {
    const sch = SchematicDoc.create();
    const w = sch.addWire({ x: 0, y: 0 }, { x: 10, y: 0 });
    const e = sch.addBusEntry({ x: 0, y: 0 }, { x: 2.54, y: 2.54 });
    const sh = sch.addSheet({ at: { x: 10, y: 10 }, size: { x: 5, y: 5 }, name: 'n', file: 'f' });
    sch.addSheetPin(sh, 'P', 'input', { x: 10, y: 12 }, 180);
    transformNodeAny('sch', w, rotationAbout('sch', 90, { x: 0, y: 0 }));
    expect(readPts(w.child('pts'))).toEqual([{ x: 0, y: 0 }, { x: 0, y: -10 }]);
    transformNodeAny('sch', e, rotationAbout('sch', 90, { x: 0, y: 0 }));
    expect(e.child('size')!.argNum(0)).toBe(2.54);
    expect(e.child('size')!.argNum(1)).toBe(-2.54);
    transformNodeAny('sch', sh, { a: 1, b: 0, c: 0, d: 1, e: 5, f: 5 });
    expect(sch.sheets()[0]!.at).toEqual({ x: 15, y: 15 });
    expect(sch.sheets()[0]!.pins[0]!.at).toEqual({ x: 15, y: 17 });
  });

  it('footprint rotation changes only the footprint at and absolute child angles', () => {
    const b = demoBoard(demoFootprint());
    const fpn = b.footprintNodes()[0]!;
    const padBefore = fpn.children('pad')[0]!.child('at')!.argNum(0);
    transformBoardItem(fpn, rotationAbout('pcb', 90, { x: 110, y: 110 }));
    expect(getAt(fpn)).toEqual({ x: 110, y: 110, angle: 90 });
    expect(fpn.children('pad')[0]!.child('at')!.argNum(0)).toBe(padBefore);
    expect(getAt(fpn.children('pad')[0]!).angle).toBe(90);
    const sh = b.shape().footprints[0]!;
    expect(sh.pads[0]!.geometry.at.y).toBeCloseTo(110.825, 6);
  });

  it('rotation in symbol libraries is inverted for the y-up coordinates', () => {
    const lib = demoSymbolLib();
    const rect = lib.symbolNode('IC4')!.children('symbol')[0]!.child('rectangle')!;
    const t = rotationAbout('sym', 90, { x: 0, y: 0 });
    expect(applyT(t, { x: 1, y: 0 })).toEqual({ x: 0, y: 1 });
    transformNodeAny('sym', rect, t);
    expect(rect.child('start')!.argNum(0)).toBeCloseTo(-5.08, 6);
    expect(rect.child('start')!.argNum(1)).toBeCloseTo(-5.08, 6);
  });
});

describe('editor + undo/redo', () => {
  it('insert / remove / edit / move / rotate / mirror / setField / setProperty / duplicate with undo and redo', () => {
    const sch = demoSchematic(demoSymbolLib());
    const ed = new EdaEditor(sch, new History());
    const text0 = sch.serialize();
    const n0 = sch.wires().length;
    const w = ed.addTop(sch.wires()[0]!.clone(), ['wire'], []);
    expect(sch.wires().length).toBe(n0 + 1);
    expect(ed.history.undoName).toBe('add wire');
    ed.undo();
    expect(sch.serialize()).toBe(text0);
    ed.redo();
    expect(sch.wires().length).toBe(n0 + 1);
    ed.remove(w);
    expect(sch.wires().length).toBe(n0);
    ed.undo();
    expect(sch.wires().length).toBe(n0 + 1);
    ed.undo();
    ed.undo();
    expect(sch.serialize()).toBe(text0);

    const sn = sch.symbolNodes()[0]!;
    ed.move([sn], 5.08, -2.54);
    expect(sch.symbols()[0]!.at).toEqual({ x: 55.88, y: 48.26 });
    ed.rotate([sn], 90, { x: 55.88, y: 48.26 });
    expect(sch.symbols()[0]!.angle).toBe(90);
    ed.mirrorHorizontal([sn], 55.88);
    ed.mirrorVertical([sn], 48.26);
    ed.setField(sn, 'unit', [2]);
    expect(sn.num('unit')).toBe(2);
    ed.setProperty(sn, 'Value', '22k');
    ed.setProperty(sn, 'Extra', 'x');
    expect(sch.symbols()[0]!.properties.get('Value')).toBe('22k');
    expect(sch.symbols()[0]!.properties.get('Extra')).toBe('x');
    const d = ed.duplicate(sn);
    expect(uuidOf(d)).not.toBe(uuidOf(sn));
    expect(d.children('pin').every((p, i) => uuidOf(p) !== uuidOf(sn.children('pin')[i]!))).toBe(true);
    while (ed.undo());
    expect(sch.serialize()).toBe(text0);
    while (ed.redo());
    expect(sch.symbolNodes().length).toBe(5);
    ed.transform([sn], { a: 1, b: 0, c: 0, d: 1, e: 1, f: 1 });
    expect(ed.history.canUndo).toBe(true);
  });

  it('transactions group commands and rollback restores', () => {
    const b = demoBoard(demoFootprint());
    const ed = new EdaEditor(b);
    const text0 = b.serialize();
    const segs = b.segmentNodes();
    ed.history.transaction('shift', () => {
      ed.move(segs, 1, 1);
      ed.move(b.footprintNodes(), 1, 1);
    });
    expect(ed.history.undoDepth).toBe(1);
    expect(b.shape().footprints[0]!.at).toEqual({ x: 111, y: 111 });
    ed.undo();
    expect(b.serialize()).toBe(text0);
    expect(() =>
      ed.history.transaction('bad', () => {
        ed.move(segs, 5, 5);
        throw new Error('x');
      }),
    ).toThrow('x');
    expect(b.serialize()).toBe(text0);
    ed.edit('custom', segs, () => segs.forEach((s) => s.set('width', [0.5])));
    expect(b.shape().tracks[0]!.width).toBe(0.5);
    ed.undo();
    expect(b.shape().tracks[0]!.width).toBe(0.25);
    ed.remove(segs[0]!);
    ed.insert(list('gr_line'), b.root, 1, 'custom insert');
    expect(ed.history.undoName).toBe('custom insert');
    expect(sym('x').text).toBe('x');
    expect(newUuid().length).toBe(36);
  });
});

void reparse;
void fpText;
