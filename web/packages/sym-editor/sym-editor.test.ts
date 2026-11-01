import { describe, expect, it } from 'vitest';
import { SymbolLibDoc, parse, serialize } from '@webos/eda-core';
import { LibrarySet, SymbolEditor, expandLibUri, layoutPins, libraryNameFromFile, lintSymbol, newSymLibTable, parsePinList, readSymLibTable, registerLibrary, type ItemRef } from './index';
import { mcuPinList } from './sample';

const basicLib = (): SymbolEditor => {
  const ed = SymbolEditor.create();
  ed.addSymbol({ name: 'Basic', reference: 'U', value: 'Basic', footprint: 'Package:X', datasheet: '~', description: 'demo', units: [{ unit: 1, bodyStyle: 1 }] });
  return ed;
};

describe('parsePinList', () => {
  it('detects a TSV header and roles', () => {
    const r = parsePinList('Pin\tName\tType\tSide\tUnit\tAlt\n1\tVDD\tpower\tTop\t2\t\n2\tPA0\tio\tleft\t1\tTIM2_CH1|USART2_CTS\n');
    expect(r.header).toBe(true);
    expect(r.delimiter).toBe('tab');
    expect(r.columns).toEqual(['number', 'name', 'type', 'side', 'unit', 'alternates']);
    expect(r.rows).toEqual([
      { number: '1', name: 'VDD', type: 'power_in', side: 'top', unit: 2 },
      { number: '2', name: 'PA0', type: 'bidirectional', side: 'left', unit: 1, alternates: ['TIM2_CH1', 'USART2_CTS'] },
    ]);
  });

  it('auto-detects columns without a header (CSV, quotes)', () => {
    const r = parsePinList('1,"PA0,x",IO,left\n2,GND,power input,bottom\n3,NRST,input,left\n');
    expect(r.header).toBe(false);
    expect(r.delimiter).toBe('comma');
    expect(r.columns).toEqual(['number', 'name', 'type', 'side']);
    expect(r.rows[0]).toMatchObject({ number: '1', name: 'PA0,x', type: 'bidirectional', side: 'left' });
    expect(r.rows[1]).toMatchObject({ type: 'power_in', side: 'bottom' });
  });

  it('handles whitespace text, swapped columns and BGA numbers', () => {
    const r = parsePinList('VDD 12\nGND 13\nPA1 14\n');
    expect(r.columns.slice(0, 2)).toEqual(['name', 'number']);
    expect(r.rows.map((x) => [x.number, x.name])).toEqual([['12', 'VDD'], ['13', 'GND'], ['14', 'PA1']]);
    const b = parsePinList('A1 PA0\nA2 PA1\nB1 GND\n');
    expect(b.rows.map((x) => x.number)).toEqual(['A1', 'A2', 'B1']);
  });

  it('skips bad rows with warnings, ignores comments, enforces maxRows', () => {
    const r = parsePinList('# comment\nnumber,name,type\n,X,input\n1,A,bogus\n');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.type).toBeUndefined();
    expect(r.warnings.length).toBe(2);
    expect(() => parsePinList('1 A\n2 B\n3 C\n', { maxRows: 1 })).toThrow(/too long/);
  });

  it('supports Chinese headers and unit letters', () => {
    const r = parsePinList('腳號\t名稱\t單元\n1\tA\tB\n2\tC\tA\n');
    expect(r.rows.map((x) => x.unit)).toEqual([2, 1]);
  });
});

describe('layoutPins', () => {
  it('places pins on the grid and inside body bounds, groups sides, sizes the body', () => {
    const { text } = mcuPinList({ full: false });
    const { rows } = parsePinList(text);
    const res = layoutPins(rows, { maxPinsPerUnit: 40, powerUnit: true });
    expect(res.units.length).toBeGreaterThan(2);
    let total = 0;
    for (const u of res.units) {
      total += u.pins.length;
      for (const p of u.pins) {
        expect(Math.abs(p.at.x / 1.27 - Math.round(p.at.x / 1.27))).toBeLessThan(1e-6);
        expect(Math.abs(p.at.y / 1.27 - Math.round(p.at.y / 1.27))).toBeLessThan(1e-6);
        if (p.side === 'left') expect(p.at.x).toBeCloseTo(u.rect.start.x - p.length, 6);
        if (p.side === 'right') expect(p.at.x).toBeCloseTo(u.rect.end.x + p.length, 6);
        if (p.side === 'top') expect(p.at.y).toBeCloseTo(u.rect.end.y + p.length, 6);
        if (p.side === 'bottom') expect(p.at.y).toBeCloseTo(u.rect.start.y - p.length, 6);
        if (p.side === 'left' || p.side === 'right') expect(Math.abs(p.at.y)).toBeLessThan(u.rect.end.y);
      }
      // 2.54 mm 格點（預設間距）
      for (const p of u.pins) expect(Math.abs(p.at.y / 2.54 - Math.round(p.at.y / 2.54))).toBeLessThan(1e-6);
    }
    expect(total).toBe(144);
    expect(res.units[res.units.length - 1]!.name).toBe('PWR');
  });

  it('honours explicit sides, spacing 1.27 and natural sort', () => {
    const rows = parsePinList('10 A left\n2 B left\n1 C right\n').rows;
    const res = layoutPins(rows, { spacing: 1.27, sort: 'number' });
    const left = res.units[0]!.pins.filter((p) => p.side === 'left');
    expect(left.map((p) => p.number)).toEqual(['2', '10']);
    expect(left[0]!.at.y - left[1]!.at.y).toBeCloseTo(1.27, 6);
  });

  it('infers sides: power on top, ground at bottom, inputs left, outputs right', () => {
    const rows = parsePinList('1 VDD\n2 GND\n3 NRST\n4 XTAL_OUT\n').rows;
    const sides = Object.fromEntries(layoutPins(rows).units[0]!.pins.map((p) => [p.name, p.side]));
    expect(sides).toEqual({ VDD: 'top', GND: 'bottom', NRST: 'left', XTAL_OUT: 'right' });
  });
});

describe('MCU symbol from a pasted pin list', () => {
  it('builds a 144-pin multi-unit symbol; serializes and re-parses with the same pin set', () => {
    const { text, count } = mcuPinList();
    const ed = SymbolEditor.create();
    const before = ed.serialize();
    const rep = ed.createSymbolFromPinList('STM32X144', text, { footprint: 'Package_QFP:LQFP-144_20x20mm_P0.5mm', datasheet: 'https://example.com/ds.pdf', description: 'demo MCU', keywords: 'arm mcu', fpFilters: ['LQFP*144*'], splitSlash: false });
    expect(rep.pins).toBe(count);
    expect(rep.units).toBe(4);
    expect(rep.header).toBe(true);
    const pins = ed.pins('STM32X144');
    expect(pins).toHaveLength(144);
    expect(new Set(pins.map((p) => p.pin.number)).size).toBe(144);
    expect(ed.units('STM32X144')).toEqual([1, 2, 3, 4]);
    expect(ed.unitName('STM32X144', 4)).toBeUndefined();
    expect(pins.some((p) => p.pin.alternates.length === 2)).toBe(true);
    expect(ed.lint('STM32X144').filter((i) => i.severity === 'error')).toEqual([]);
    expect(ed.footprintFilters('STM32X144')).toEqual(['LQFP*144*']);

    const out = ed.serialize();
    const re = SymbolEditor.parse(out);
    expect(re.pins('STM32X144').map((p) => `${p.ref.unit}:${p.pin.number}:${p.pin.name}:${p.pin.type}`).sort()).toEqual(pins.map((p) => `${p.ref.unit}:${p.pin.number}:${p.pin.name}:${p.pin.type}`).sort());
    expect(re.serialize()).toBe(out);

    ed.undo();
    expect(ed.names()).toEqual([]);
    expect(ed.serialize()).toBe(before);
    ed.redo();
    expect(ed.serialize()).toBe(out);
  });

  it('whitespace list + auto split by pin count and a power unit', () => {
    const ed = SymbolEditor.create();
    const { text } = mcuPinList({ full: false });
    const rep = ed.createSymbolFromPinList('M', text, { maxPinsPerUnit: 40, powerUnit: true, powerUnitName: 'PWR' });
    expect(rep.header).toBe(false);
    expect(rep.pins).toBe(144);
    const units = ed.units('M');
    expect(units.length).toBeGreaterThanOrEqual(4);
    expect(ed.unitName('M', units[units.length - 1]!)).toBe('PWR');
    const powerOnly = ed.pins('M').filter((p) => p.ref.unit === units[units.length - 1]);
    expect(powerOnly.every((p) => p.pin.type === 'power_in')).toBe(true);
  });

  it('importPinList replaces pins/body and can append units; both undoable', () => {
    const ed = basicLib();
    const base = ed.serialize();
    ed.importPinList('Basic', '1 A input\n2 B output\n');
    expect(ed.pins('Basic')).toHaveLength(2);
    const afterFirst = ed.serialize();
    const rep = ed.importPinList('Basic', '1 C input\n2 D output\n3 E io\n', { mode: 'append-units' });
    expect(ed.units('Basic')).toEqual([1, 2]);
    expect(rep.pins).toBe(3);
    expect(ed.pins('Basic')).toHaveLength(5);
    ed.undo();
    expect(ed.serialize()).toBe(afterFirst);
    ed.undo();
    expect(ed.serialize()).toBe(base);
  });

  it('splitSlash turns PA0/WKUP into name + alternates', () => {
    const ed = SymbolEditor.create();
    ed.createSymbolFromPinList('S', '1,PA0/WKUP/TIM2\n2,GND\n', { splitSlash: true });
    const p = ed.pins('S').find((x) => x.pin.number === '1')!;
    expect(p.pin.name).toBe('PA0');
    expect(p.pin.alternates.map((a) => a.name)).toEqual(['WKUP', 'TIM2']);
  });
});

describe('graphics, undo and structure', () => {
  it('adds every graphic kind per unit/body style; undo restores bytes', () => {
    const ed = basicLib();
    const base = ed.serialize();
    ed.history.begin('all');
    const refs: ItemRef[] = [
      ed.addGraphic('Basic', { kind: 'line', from: { x: 0, y: 0 }, to: { x: 5.08, y: 0 } }),
      ed.addGraphic('Basic', { kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }], stroke: { width: 0.1, type: 'dash' } }),
      ed.addGraphic('Basic', { kind: 'rectangle', start: { x: -5.08, y: -5.08 }, end: { x: 5.08, y: 5.08 }, fill: 'outline' }),
      ed.addGraphic('Basic', { kind: 'circle', center: { x: 0, y: 0 }, radius: 2.54 }, { unit: 0, bodyStyle: 1 }),
      ed.addGraphic('Basic', { kind: 'arc', start: { x: 1, y: 0 }, mid: { x: 0, y: 1 }, end: { x: -1, y: 0 } }),
      ed.addGraphic('Basic', { kind: 'bezier', points: [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 0 }] }),
      ed.addGraphic('Basic', { kind: 'text', text: 'Hi "x"', at: { x: 1, y: 1 }, angle: 90, size: 2 }),
    ];
    ed.history.commit();
    expect(refs).toHaveLength(7);
    const kinds = ed.items('Basic').filter((i) => i.kind === 'graphic').map((i) => (i.kind === 'graphic' ? i.graphic.kind : ''));
    expect(kinds.sort()).toEqual(['arc', 'bezier', 'circle', 'polyline', 'polyline', 'rectangle', 'text']);
    const out = ed.serialize();
    expect(serialize(parse(out))).toBe(out);
    expect(out).toContain('(symbol "Basic_0_1"');
    expect(out).toContain('(type dash)');
    ed.undo();
    expect(ed.serialize()).toBe(base);
    ed.redo();
    expect(ed.serialize()).toBe(out);
  });

  it('updates, moves, rotates, mirrors, copies and removes items', () => {
    const ed = basicLib();
    const r = ed.addGraphic('Basic', { kind: 'rectangle', start: { x: 0, y: 0 }, end: { x: 2, y: 4 } });
    const p = ed.addPin('Basic', { number: '1', name: 'A', type: 'input', at: { x: -2.54, y: 1.27 }, angle: 0, length: 2.54 });
    const base = ed.serialize();
    ed.updateGraphic(r, { end: { x: 3, y: 5 }, fill: 'none', stroke: { width: 0.5 } });
    const g = ed.items('Basic').find((i) => i.kind === 'graphic')!;
    expect(g.kind === 'graphic' && g.graphic.kind === 'rectangle' && g.graphic.end).toEqual({ x: 3, y: 5 });
    ed.undo();
    expect(ed.serialize()).toBe(base);

    ed.rotateItems([p], 90, { x: 0, y: 0 });
    let pin = ed.pins('Basic')[0]!.pin;
    expect(pin.angle).toBe(90);
    expect(pin.at.x).toBeCloseTo(-1.27, 6);
    expect(pin.at.y).toBeCloseTo(-2.54, 6);
    ed.undo();
    ed.mirrorItems([p], 'horizontal', 0);
    pin = ed.pins('Basic')[0]!.pin;
    expect(pin.angle).toBe(180);
    expect(pin.at.x).toBe(2.54);
    ed.undo();
    ed.moveItems([p, r], 2.54, -1.27);
    pin = ed.pins('Basic')[0]!.pin;
    expect(pin.at).toEqual({ x: 0, y: 0 });
    ed.undo();

    const copies = ed.copyItems([r], { unit: 2, bodyStyle: 1 });
    expect(copies[0]!.unit).toBe(2);
    expect(ed.units('Basic')).toEqual([1, 2]);
    ed.removeItems([r]);
    expect(ed.items('Basic').filter((i) => i.kind === 'graphic')).toHaveLength(1);
    while (ed.canUndo) ed.undo();
    expect(ed.names()).toEqual([]);
  });

  it('failed operations leave no trace in the document or history', () => {
    const ed = basicLib();
    const base = ed.serialize();
    const depth = ed.history.undoDepth;
    expect(() => ed.addGraphic('Basic', { kind: 'circle', center: { x: 0, y: 0 }, radius: -1 })).toThrow();
    expect(() => ed.addPin('Basic', { number: '1', name: 'A', type: 'bogus' as never })).toThrow();
    expect(() => ed.addUnit('Nope')).toThrow();
    expect(ed.serialize()).toBe(base);
    expect(ed.history.undoDepth).toBe(depth);
  });

  it('manages units, unit names and De Morgan body styles', () => {
    const ed = basicLib();
    ed.addGraphic('Basic', { kind: 'rectangle', start: { x: -2, y: -2 }, end: { x: 2, y: 2 } });
    ed.addPin('Basic', { number: '1', name: 'IN', type: 'input', at: { x: -4, y: 0 } });
    const base = ed.serialize();
    const u2 = ed.addUnit('Basic', { copyFrom: 1, pins: true, unitName: 'B' });
    expect(u2).toBe(2);
    expect(ed.unitName('Basic', 2)).toBe('B');
    expect(ed.pins('Basic')).toHaveLength(2);
    ed.setUnitName('Basic', 1, 'A');
    expect(ed.unitName('Basic', 1)).toBe('A');
    ed.setBodyStyles('Basic', 'demorgan');
    expect(ed.props('Basic').bodyStyles).toBe('demorgan');
    expect(ed.bodyStyleCount('Basic')).toBe(2);
    expect(ed.pins('Basic')).toHaveLength(4);
    expect(ed.lint('Basic').filter((i) => i.severity === 'error' && i.code.startsWith('bodystyle'))).toEqual([]);
    ed.removeUnit('Basic', 1);
    expect(ed.units('Basic')).toEqual([1]);
    expect(ed.serialize()).toContain('"Basic_1_2"');
    ed.setBodyStyles('Basic', 'single');
    expect(ed.serialize()).not.toContain('body_styles');
    while (ed.canUndo) ed.undo();
    expect(ed.names()).toEqual([]);
    ed.redo();
    expect(ed.names()).toEqual(['Basic']);
    void base;
  });
});

describe('pins', () => {
  const pinLib = (): { ed: SymbolEditor; ref: ItemRef } => {
    const ed = basicLib();
    const ref = ed.addPin('Basic', { number: '1', name: 'A', type: 'input', at: { x: -2.54, y: 0 }, angle: 0, length: 2.54, nameSize: 1, numberSize: 0.8 });
    return { ed, ref };
  };

  it('edits name/number/type/style/length/hidden/alternates and keeps the text effects', () => {
    const { ed, ref } = pinLib();
    const base = ed.serialize();
    ed.updatePin(ref, { name: 'CLK', number: '7', type: 'output', style: 'clock', length: 5.08, hidden: true, alternates: [{ name: 'ALT', type: 'input' }] });
    const p = ed.pins('Basic')[0]!.pin;
    expect(p).toMatchObject({ name: 'CLK', number: '7', type: 'output', style: 'clock', length: 5.08, hidden: true, nameSize: 1, numberSize: 0.8 });
    expect(p.alternates).toEqual([{ name: 'ALT', type: 'input', style: 'line' }]);
    const out = ed.serialize();
    expect(out).toMatch(/\(length 5\.08\)\n\t+\(hide yes\)\n\t+\(name "CLK"/);
    const depth = ed.history.undoDepth;
    ed.updatePin(ref, { name: 'CLK', type: 'output', hidden: true, at: { x: -2.54, y: 0 } }); // 沒有變化：不進歷史
    ed.editPins('Basic', [{ ref, patch: { number: '7', unit: 1 } }]);
    expect(ed.history.undoDepth).toBe(depth);
    ed.updatePin(ref, { hidden: false, alternates: [] });
    expect(ed.pins('Basic')[0]!.pin.hidden).toBe(false);
    expect(ed.serialize()).not.toMatch(/\(length[^\n]*\n\t+\(hide/);
    ed.undo();
    ed.undo();
    expect(ed.serialize()).toBe(base);
  });

  it('batch edit: rename, renumber, retype and move to another unit in one undo step', () => {
    const ed = basicLib();
    const refs = [1, 2, 3, 4].map((i) => ed.addPin('Basic', { number: String(i), name: `P${i}`, type: 'passive', at: { x: -2.54, y: -i * 2.54 } }));
    const base = ed.serialize();
    const depth = ed.history.undoDepth;
    expect(ed.renamePins('Basic', refs, { find: 'P', replace: 'IO' })).toBe(4);
    expect(ed.renamePins('Basic', refs, { find: '^IO(\\d)$', replace: 'GPIO$1', regex: true })).toBe(4);
    ed.renumberPins('Basic', refs, { start: 10, step: 2, prefix: 'A' });
    ed.editPins('Basic', refs.slice(2).map((ref) => ({ ref, patch: { unit: 2, type: 'bidirectional' } })));
    expect(ed.pins('Basic').map((p) => `${p.ref.unit}${p.pin.number}${p.pin.name}${p.pin.type}`)).toEqual(['1A10GPIO1passive', '1A12GPIO2passive', '2A14GPIO3bidirectional', '2A16GPIO4bidirectional']);
    expect(ed.history.undoDepth).toBe(depth + 4);
    while (ed.history.undoDepth > depth) ed.undo();
    expect(ed.serialize()).toBe(base);
  });

  it('lints duplicate numbers, off-grid pins, overlap, missing fields, gaps and body-style mismatch', () => {
    const ed = SymbolEditor.create();
    ed.addSymbol({ name: 'Bad', reference: '', value: '', units: [{ unit: 1, bodyStyle: 1 }] });
    ed.addPin('Bad', { number: '1', name: 'A', type: 'input', at: { x: -2.54, y: 0 } });
    ed.addPin('Bad', { number: '1', name: 'B', type: 'input', at: { x: -2.54, y: 2.54 } });
    ed.addPin('Bad', { number: '2', name: 'C', type: 'input', at: { x: -2.54, y: 2.54 } });
    ed.addPin('Bad', { number: '3', name: 'D', type: 'input', at: { x: -2.6, y: 5.08 } });
    ed.addPin('Bad', { number: '9', name: 'E' }, { unit: 3, bodyStyle: 1 });
    const codes = ed.lint('Bad').map((i) => i.code);
    for (const c of ['missing-reference', 'missing-value', 'dup-pin-number', 'pin-off-grid', 'pin-overlap', 'unit-gap']) expect(codes).toContain(c);
    ed.setFlags('Bad', { duplicatePinNumbersAreJumpers: true });
    expect(ed.lint('Bad').find((i) => i.code === 'dup-pin-number')!.severity).toBe('info');
    // 1.27 格點 vs 2.54 格點
    expect(lintSymbol(ed.doc, 'Bad', { grid: 2.54 }).filter((i) => i.code === 'pin-off-grid')).toHaveLength(1);
  });

  it('duplicate pin numbers in different units are independent only when units differ', () => {
    const ed = basicLib();
    ed.addPin('Basic', { number: '1', name: 'A', at: { x: 0, y: 0 } }, { unit: 1, bodyStyle: 1 });
    ed.addPin('Basic', { number: '1', name: 'A', at: { x: 0, y: 0 } }, { unit: 2, bodyStyle: 1 });
    expect(ed.lint('Basic').filter((i) => i.code === 'dup-pin-number')).toEqual([]);
  });
});

describe('symbols, derived, fields', () => {
  it('fields: set/create/hide/move/rename/remove, power flag, flags, pin names, fp filters', () => {
    const ed = basicLib();
    const base = ed.serialize();
    ed.setField('Basic', 'Value', 'NewVal');
    ed.setField('Basic', 'MPN', 'ABC-123');
    ed.patchField('Basic', 'MPN', { hidden: false, at: { x: 1, y: 2 }, size: 2, justify: ['left'] });
    expect(ed.field('Basic', 'MPN')).toMatchObject({ value: 'ABC-123', hidden: false, at: { x: 1, y: 2 }, size: 2, justify: ['left'] });
    ed.renameField('Basic', 'MPN', 'Manufacturer_PN');
    expect(ed.field('Basic', 'Manufacturer_PN')).toBeDefined();
    ed.removeField('Basic', 'Manufacturer_PN');
    expect(() => ed.removeField('Basic', 'Reference')).toThrow(/必備/);
    expect(() => ed.renameField('Basic', 'Value', 'X')).toThrow();
    ed.setKeywords('Basic', 'a b');
    ed.setFootprintFilters('Basic', ['SOIC*', 'SO-*']);
    expect(ed.footprintFilters('Basic')).toEqual(['SOIC*', 'SO-*']);
    ed.setPower('Basic', 'global');
    ed.setFlags('Basic', { inBom: false, onBoard: false });
    ed.setPinNames('Basic', { offset: 1.016, hidden: true });
    ed.setPinNumbersHidden('Basic', true);
    const props = ed.props('Basic');
    expect(props).toMatchObject({ power: 'global', inBom: false, onBoard: false, pinNamesOffset: 1.016, pinNamesHidden: true, pinNumbersHidden: true });
    const out = ed.serialize();
    // 標頭欄位順序與 KiCad 相同
    const order = ['(power global)', '(pin_numbers', '(pin_names', '(exclude_from_sim', '(in_bom no)', '(on_board no)', '(in_pos_files'].map((s) => out.indexOf(s));
    expect(order.every((v) => v > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(serialize(parse(out))).toBe(out);
    const history = ed.history.undoDepth;
    ed.setField('Basic', 'Value', 'NewVal'); // 沒有變化 → 不進歷史
    ed.setFlags('Basic', { inBom: false });
    expect(ed.history.undoDepth).toBe(history);
    const finalText = ed.serialize();
    while (ed.canUndo) ed.undo();
    expect(ed.names()).toEqual([]);
    while (ed.canRedo) ed.redo();
    expect(ed.serialize()).toBe(finalText);
    expect(base).not.toBe(finalText);
  });

  it('copy, rename (updates sub-symbols, Value, extends), derive, flatten and delete rules', () => {
    const ed = basicLib();
    ed.addPin('Basic', { number: '1', name: 'A', type: 'input', at: { x: -2.54, y: 0 } });
    const base = ed.serialize();
    ed.copySymbol('Basic', 'Aaa');
    expect(ed.names()).toEqual(['Aaa', 'Basic']); // 依名稱排序插入
    expect(ed.field('Aaa', 'Value')!.value).toBe('Aaa');
    ed.deriveSymbol('Basic', 'Derived');
    expect(ed.isDerived('Derived')).toBe(true);
    expect(ed.ownerOf('Derived')).toBe('Basic');
    expect(ed.pins('Derived')).toHaveLength(1);
    expect(() => ed.addPin('Derived', { number: '2', name: 'B' })).toThrow(/衍生符號/);
    expect(() => ed.deleteSymbol('Basic')).toThrow(/衍生符號/);
    ed.renameSymbol('Basic', 'Renamed');
    expect(ed.parentOf('Derived')).toBe('Renamed');
    expect(ed.serialize()).toContain('"Renamed_1_1"');
    expect(ed.field('Renamed', 'Value')!.value).toBe('Renamed');
    expect(() => ed.renameSymbol('Renamed', 'Aaa')).toThrow(/exists/);
    expect(() => ed.renameSymbol('Renamed', 'a:b')).toThrow();
    ed.flattenSymbol('Derived');
    expect(ed.isDerived('Derived')).toBe(false);
    expect(ed.serialize()).toContain('"Derived_1_1"');
    expect(ed.pins('Derived')).toHaveLength(1);
    ed.deleteSymbol('Renamed');
    expect(ed.names()).toEqual(['Aaa', 'Derived']);
    ed.deriveSymbol('Aaa', 'Kid');
    ed.deleteSymbol('Aaa', { derived: 'flatten' });
    expect(ed.names()).toEqual(['Derived', 'Kid']);
    expect(ed.isDerived('Kid')).toBe(false);
    const finalText = ed.serialize();
    while (ed.canUndo) ed.undo();
    expect(ed.names()).toEqual([]);
    while (ed.canRedo) ed.redo();
    expect(ed.serialize()).toBe(finalText);
    expect(base).not.toBe(finalText);
  });

  it('lints a derived symbol whose parent is missing', () => {
    const doc = SymbolLibDoc.parse('(kicad_symbol_lib (version 20251024) (generator "x") (symbol "K" (extends "Gone") (property "Reference" "U" (at 0 0 0))))');
    expect(lintSymbol(doc, 'K').map((i) => i.code)).toContain('derived-parent');
  });
});

describe('library management', () => {
  it('copies and moves symbols across libraries (derived symbols are flattened) with undo', () => {
    const set = new LibrarySet();
    const a = set.open('A', basicLib().serialize());
    const b = set.create('B');
    a.deriveSymbol('Basic', 'Kid');
    const baseB = b.serialize();
    expect(set.copySymbol('A', 'Kid', 'B', 'KidCopy')).toBe('KidCopy');
    expect(b.isDerived('KidCopy')).toBe(false);
    expect(b.serialize()).toContain('"KidCopy_1_1"');
    expect(() => set.copySymbol('A', 'Kid', 'B', 'KidCopy')).toThrow(/exists/);
    expect(() => set.moveSymbol('A', 'Basic', 'B')).toThrow(/衍生符號/);
    expect(b.names()).toEqual(['KidCopy']); // 失敗的移動已還原
    expect(set.moveSymbol('A', 'Kid', 'B')).toBe('Kid');
    expect(a.names()).toEqual(['Basic']);
    expect(b.names()).toEqual(['Kid', 'KidCopy']);
    b.undo();
    b.undo();
    expect(b.serialize()).toBe(baseB);
    set.rename('B', 'C');
    expect(set.names()).toEqual(['A', 'C']);
  });

  it('reads and writes sym-lib-table the way KiCad does', () => {
    const text = '(sym_lib_table\n  (version 7)\n  (lib (name "Device")(type "KiCad")(uri "${KICAD10_SYMBOL_DIR}/Device.kicad_sym")(options "")(descr "Passive devices"))\n)\n';
    const t = readSymLibTable(text);
    expect(t.serialize()).toBe(text);
    expect(registerLibrary(t, 'Mine', '${KIPRJMOD}/Mine.kicad_sym', 'my lib')).toBe(true);
    expect(registerLibrary(t, 'Mine', '${KIPRJMOD}/Mine2.kicad_sym')).toBe(false);
    expect(t.find('Mine')!.uri).toBe('${KIPRJMOD}/Mine2.kicad_sym');
    const re = readSymLibTable(t.serialize());
    expect(re.entries().map((e) => e.name)).toEqual(['Device', 'Mine']);
    expect(expandLibUri('${KIPRJMOD}/x.kicad_sym', { KIPRJMOD: '/p' })).toBe('/p/x.kicad_sym');
    expect(expandLibUri('${NOPE}/x', {})).toBe('${NOPE}/x');
    expect(libraryNameFromFile('user:/a/b/My.kicad_sym')).toBe('My');
    expect(() => readSymLibTable('(fp_lib_table (version 7))')).toThrow();
    expect(newSymLibTable([{ name: 'X', uri: 'x.kicad_sym' }]).serialize()).toContain('(lib (name "X")');
  });
});
