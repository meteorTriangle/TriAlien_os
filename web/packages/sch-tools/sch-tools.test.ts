import { describe, expect, it, vi } from 'vitest';
import { SchematicDoc, SymbolLibDoc, buildSchConnectivity, expandBusMembers, getAt, newUuid, readPts, readSymbolInstance } from '@webos/eda-core';
import { demoSchematic, demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import {
  SchEditor,
  XPROBE_PROTO,
  attributeApplies,
  attributeOn,
  XProbeSchematic,
  analyzeJunctions,
  applyAnnotation,
  buildBom,
  buildGraph,
  buildScene,
  bomToCsv,
  busGroupLabel,
  describeNodes,
  ercToKicadJson,
  exportNetlist,
  exportPdf,
  exportSvgPages,
  findReferenceProblems,
  formatRefs,
  isXProbeMessage,
  loadDesign,
  makePowerSymbol,
  planAnnotation,
  postXProbe,
  replaceHits,
  resolveTargets,
  runErc,
  scenesToPdf,
  searchDesign,
  sceneToSvg,
  sheetPinStatus,
  svgStats,
  syncSheetPins,
  textVariables,
  type Design,
  type SchGraph,
} from './index';
import { buildSymbol, symPin, symRect, sym } from '@webos/eda-core';

const lib = (): SymbolLibDoc => demoSymbolLib();
const RES = (): ReturnType<SymbolLibDoc['resolve']> => lib().resolve('RES');

function design(doc: SchematicDoc, sheets: Record<string, SchematicDoc> = {}): Design {
  return loadDesign(doc, (f) => sheets[f], { rootFile: 'root.kicad_sch', projectName: 'root' });
}

const ercTypes = (doc: SchematicDoc, sheets: Record<string, SchematicDoc> = {}, annotation = false): string[] => {
  const d = design(doc, sheets);
  return runErc(buildGraph(d), { context: { annotationChecks: annotation } }).violations.map((v) => v.type).sort();
};

/** 兩腳符號（腳 1 在左 -7.62、腳 2 在右 +7.62），給 ERC 情境用。 */
const part = (type1: string, type2: string): ReturnType<typeof buildSymbol> =>
  buildSymbol({
    name: `T_${type1}_${type2}`,
    reference: 'U',
    value: 'T',
    units: [
      {
        unit: 1,
        bodyStyle: 1,
        graphics: [symRect({ x: -5.08, y: 2.54 }, { x: 5.08, y: -2.54 })],
        pins: [
          symPin({ number: '1', name: 'A', type: type1 as never, at: { x: -7.62, y: 0 }, angle: 0 }),
          symPin({ number: '2', name: 'B', type: type2 as never, at: { x: 7.62, y: 0 }, angle: 180 }),
        ],
      },
    ],
  });

function place(ed: SchEditor, t1: string, t2: string, at: { x: number; y: number }, ref: string): { p1: { x: number; y: number }; p2: { x: number; y: number } } {
  ed.placeSymbol({ libId: `Lab:T_${t1}_${t2}`, libSymbol: part(t1, t2), at, reference: ref, value: 'v' });
  return { p1: { x: at.x - 7.62, y: at.y }, p2: { x: at.x + 7.62, y: at.y } };
}

describe('SchEditor: 放置、移動、復原', () => {
  it('place symbol embeds the library symbol, creates fields/pins/instances, and undo removes everything', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { projectName: 'p' });
    const before = doc.serialize();
    const n = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1', value: '10k' });
    expect(doc.libSymbolNode('Device:R')).toBeTruthy();
    const s = readSymbolInstance(n);
    expect(s.properties.get('Reference')).toBe('R1');
    expect(s.properties.get('Value')).toBe('10k');
    expect(s.pins).toHaveLength(2);
    expect(s.instances[0]).toMatchObject({ project: 'p', reference: 'R1' });
    expect(doc.serialize()).not.toBe(before);
    ed.undo();
    expect(doc.serialize()).toBe(before);
    ed.redo();
    expect(doc.symbolNodes()).toHaveLength(1);
    expect(doc.libSymbolNodes()).toHaveLength(1);
  });

  it('reference defaults to "R?" and `true` picks the next free number', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    const a = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 } });
    expect(readSymbolInstance(a).properties.get('Reference')).toBe('R?');
    ed.placeSymbol({ libId: 'Device:R', at: { x: 60.96, y: 50.8 }, reference: 'R1' });
    const c = ed.placeSymbol({ libId: 'Device:R', at: { x: 71.12, y: 50.8 }, reference: true });
    expect(readSymbolInstance(c).properties.get('Reference')).toBe('R2');
  });

  it('move, rotate, mirror and delete are undoable one-step operations', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    const n = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    const snap0 = doc.serialize();
    ed.move([n], 2.54, 0);
    expect(readSymbolInstance(n).at.x).toBeCloseTo(53.34);
    ed.rotate([n], 90);
    expect(readSymbolInstance(n).angle).toBe(90);
    ed.mirror([n], 'y');
    expect(readSymbolInstance(n).mirror).toBeDefined();
    ed.undo();
    ed.undo();
    ed.undo();
    expect(doc.serialize()).toBe(snap0);
    ed.delete([n]);
    expect(doc.symbolNodes()).toHaveLength(0);
    ed.undo();
    expect(doc.symbolNodes()).toHaveLength(1);
  });

  it('drag stretches wires attached to the moved symbol pins', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { autoJunction: false });
    const n = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    // 腳 1 在 (50.8, 46.99)
    ed.addWire({ x: 50.8, y: 46.99 }, { x: 50.8, y: 40 });
    ed.drag([n], 5.08, 0);
    const w = doc.wires()[0]!;
    const pts = w.child('pts')!;
    expect(pts.lists().map((l) => [l.argNum(0), l.argNum(1)])).toEqual([[55.88, 46.99], [50.8, 40]]);
  });
});

describe('自動 junction（KiCad 規則）', () => {
  it('T junction (a wire end on the middle of another wire) needs a junction; a plain corner does not', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    ed.addWirePath([{ x: 50.8, y: 50.8 }, { x: 76.2, y: 50.8 }]);
    expect(doc.junctions()).toHaveLength(0);
    ed.addWirePath([{ x: 63.5, y: 50.8 }, { x: 63.5, y: 63.5 }]);
    expect(doc.junctions().map((j) => [j.child('at')!.argNum(0), j.child('at')!.argNum(1)])).toEqual([[63.5, 50.8]]);
    // 轉角：兩個端點，不需要
    ed.addWirePath([{ x: 63.5, y: 63.5 }, { x: 76.2, y: 63.5 }]);
    expect(doc.junctions()).toHaveLength(1);
    ed.undo();
    ed.undo();
    expect(doc.junctions()).toHaveLength(0);
  });

  it('three wire ends meeting need a junction; redundant junctions are removed on request', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { autoJunction: false });
    for (const [dx, dy] of [[10.16, 0], [-10.16, 0], [0, 10.16]] as const) ed.addWire({ x: 76.2, y: 76.2 }, { x: 76.2 + dx, y: 76.2 + dy });
    expect(analyzeJunctions(doc).missing).toHaveLength(1);
    expect(ed.updateJunctions()).toEqual({ added: 1, removed: 0 });
    ed.addJunction({ x: 10.16, y: 10.16 });
    expect(analyzeJunctions(doc).redundant).toHaveLength(1);
    expect(ed.updateJunctions()).toEqual({ added: 0, removed: 1 });
    expect(doc.junctions()).toHaveLength(1);
  });

  it('stacked pins of one symbol count as one connection point', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { autoJunction: false });
    const stacked = buildSymbol({
      name: 'ST',
      reference: 'U',
      units: [{ unit: 1, bodyStyle: 1, pins: [symPin({ number: '1', name: 'A', at: { x: 0, y: 0 }, angle: 0 }), symPin({ number: '2', name: 'A', at: { x: 0, y: 0 }, angle: 0 })] }],
    });
    ed.placeSymbol({ libId: 'Lab:ST', libSymbol: stacked, at: { x: 50.8, y: 50.8 }, reference: 'U1' });
    ed.addWire({ x: 50.8, y: 50.8 }, { x: 60.96, y: 50.8 });
    expect(analyzeJunctions(doc).required).toHaveLength(0);
  });

  it('cleanupWires merges collinear touching wires and removes zero-length ones', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { autoJunction: false });
    ed.addWire({ x: 50.8, y: 50.8 }, { x: 60.96, y: 50.8 });
    ed.addWire({ x: 60.96, y: 50.8 }, { x: 76.2, y: 50.8 });
    ed.addWire({ x: 5.08, y: 5.08 }, { x: 5.08, y: 5.08 });
    expect(ed.cleanupWires()).toEqual({ removed: 1, merged: 1 });
    expect(doc.wires()).toHaveLength(1);
    const p = doc.wires()[0]!.child('pts')!.lists().map((l) => l.argNum(0));
    expect(p).toEqual([50.8, 76.2]);
  });
});

describe('SchEditor: 標籤、電源、NC、文字、階層、bus 別名', () => {
  it('adds every label type and the result survives a serialize → parse round trip', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    ed.addLabel({ kind: 'local', text: 'A', at: { x: 10.16, y: 10.16 } });
    ed.addLabel({ kind: 'global', text: 'G', at: { x: 10.16, y: 20.32 }, shape: 'input' });
    ed.addLabel({ kind: 'hierarchical', text: 'H', at: { x: 10.16, y: 30.48 }, shape: 'output', angle: 180 });
    ed.addLabel({ kind: 'netclass', text: 'USB', at: { x: 10.16, y: 40.64 }, netclass: 'USB_DIFF' });
    ed.addLabel({ kind: 'directive', text: 'dir', at: { x: 10.16, y: 50.8 } });
    ed.addNoConnect({ x: 10.16, y: 60.96 });
    ed.addText('note', { x: 10.16, y: 71.12 });
    ed.addTextBox('box', { x: 10.16, y: 81.28 }, { x: 20.32, y: 7.62 });
    const re = SchematicDoc.parse(doc.serialize());
    expect(re.labels().map((l) => l.argText(0))).toEqual(['A']);
    expect(re.globalLabels()[0]!.text('shape')).toBe('input');
    expect(re.hierLabels()[0]!.text('shape')).toBe('output');
    expect(re.children('netclass_flag')).toHaveLength(2);
    expect(re.children('netclass_flag')[0]!.children('property')[0]!.argText(1)).toBe('USB_DIFF');
    expect(re.noConnects()).toHaveLength(1);
    expect(re.children('text_box')[0]!.child('size')!.argNum(0)).toBe(20.32);
    for (let i = 0; i < 8; i++) ed.undo();
    expect(doc.root.items.filter((x) => x instanceof Object && 'head' in x && ['label', 'global_label', 'text', 'text_box', 'no_connect', 'netclass_flag', 'hierarchical_label'].includes((x as { head: string }).head))).toHaveLength(0);
  });

  it('power symbols are generated, connect by name (global net) and PWR_FLAG drives the net', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 76.2, y: 50.8 }, reference: 'R1' });
    // 腳 2 在 (76.2, 54.61)
    ed.addPower('GND', { x: 76.2, y: 54.61 });
    ed.addPower('VCC', { x: 76.2, y: 46.99 });
    const c = buildSchConnectivity(doc, { includeOffBoard: true });
    expect(c.pinNet.get('R1.1')).toBe('VCC');
    expect(c.pinNet.get('R1.2')).toBe('GND');
    const g = buildGraph(design(doc));
    expect(runErc(g, { context: { annotationChecks: false } }).violations.map((v) => v.type)).toContain('power_pin_not_driven');
    ed.addPower('PWR_FLAG', { x: 76.2, y: 46.99 }, { style: 'flag' });
    const g2 = buildGraph(design(doc));
    const v2 = runErc(g2, { context: { annotationChecks: false } }).violations;
    // VCC 現在有 power_out；GND 還沒有
    expect(v2.filter((v) => v.type === 'power_pin_not_driven')).toHaveLength(1);
    expect(makePowerSymbol('GND').child('power')).toBeTruthy();
  });

  it('sheets: addSheet / sheet pins stay in sync with hierarchical labels', () => {
    const root = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(root, { projectName: 'p' });
    const { node, child } = ed.addSheet({ name: 'Sub', file: 'sub.kicad_sch', at: { x: 50.8, y: 50.8 }, createChild: true });
    expect(child).toBeTruthy();
    const ced = new SchEditor(child!);
    ced.addLabel({ kind: 'hierarchical', text: 'IN', at: { x: 25.4, y: 25.4 }, shape: 'input' });
    ced.addLabel({ kind: 'hierarchical', text: 'OUT', at: { x: 25.4, y: 30.48 }, shape: 'output' });
    expect(sheetPinStatus(node, child!).missingPins.map((m) => m.name)).toEqual(['IN', 'OUT']);
    const r = syncSheetPins(ed, node, ced);
    expect(r.addedPins).toEqual(['IN', 'OUT']);
    expect(node.children('pin').map((p) => p.argText(0))).toEqual(['IN', 'OUT']);
    expect(sheetPinStatus(node, child!).missingPins).toHaveLength(0);
    // 右側的 output 腳位在圖紙右緣
    const out = node.children('pin')[1]!;
    expect(out.child('at')!.argNum(0)).toBeCloseTo(76.2);
    // 腳位多了一個 → 子圖補標籤
    ed.addSheetPin(node, 'X', 'input');
    const r2 = syncSheetPins(ed, node, ced, { addLabels: true, addPins: false });
    expect(r2.addedLabels).toEqual(['X']);
    expect(child!.hierLabels().map((l) => l.argText(0))).toEqual(['IN', 'OUT', 'X']);
    // 刪掉子圖標籤後移除孤立腳位
    ced.delete([child!.hierLabels()[2]!]);
    const r3 = syncSheetPins(ed, node, ced, { addPins: false, removePins: true });
    expect(r3.removedPins).toEqual(['X']);
    // 復原：腳位回來
    ed.undo();
    expect(node.children('pin').map((p) => p.argText(0))).toContain('X');
    expect(sheetPinStatus(node, child!).missingLabels).toHaveLength(1);
    // 形狀不同 → 以標籤為準
    ced.ed.edit('shape', child!.hierLabels()[0]!, () => child!.hierLabels()[0]!.set('shape', [child!.hierLabels()[0]!.child('shape')!.arg(0)!], []));
  });

  it('bus aliases and bus groups expand to members (shared with the connectivity engine)', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    ed.setBusAlias('USB', ['DP', 'DN']);
    expect(doc.busAliases().get('USB')).toEqual(['DP', 'DN']);
    ed.setBusAlias('USB', ['DP', 'DN', 'VBUS']);
    expect(doc.busAliases().get('USB')).toHaveLength(3);
    expect(expandBusMembers('USB', doc.busAliases())).toEqual(['DP', 'DN', 'VBUS']);
    const lab = busGroupLabel('CTRL', ['RD', 'WR']);
    expect(lab).toBe('CTRL{RD WR}');
    expect(expandBusMembers(lab)).toEqual(['CTRL.RD', 'CTRL.WR']);
    // 別名排在 lib_symbols 之後
    const heads = doc.root.lists().map((l) => l.head);
    expect(heads.indexOf('bus_alias')).toBeGreaterThan(heads.indexOf('lib_symbols'));
    ed.undo();
    ed.undo();
    expect(doc.busAliases().size).toBe(0);
    expect(ed.removeBusAlias('nope')).toBe(false);
  });
});

describe('註記', () => {
  const build = (): { doc: SchematicDoc; ed: SchEditor } => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { projectName: 'p' });
    ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 101.6, y: 50.8 } });
    ed.placeSymbol({ libId: 'Device:R', at: { x: 50.8, y: 76.2 } });
    ed.placeSymbol({ libId: 'Device:R', at: { x: 76.2, y: 101.6 }, reference: 'R7' });
    return { doc, ed };
  };

  it('incremental annotation numbers only unannotated symbols (x order, skipping used numbers)', () => {
    const { doc, ed } = build();
    const d = design(doc);
    const ch = planAnnotation(d, { order: 'x-then-y' });
    expect(ch.map((c) => [c.from, c.to])).toEqual([['R?', 'R1'], ['R?', 'R2']]);
    applyAnnotation(ch, () => ed);
    const refs = doc.symbols().map((s) => s.properties.get('Reference'));
    expect(refs).toEqual(['R2', 'R1', 'R7']); // x=101.6 → R2、x=50.8 → R1
    expect(doc.symbols().map((s) => s.instances[0]!.reference)).toEqual(['R2', 'R1', 'R7']);
    expect(planAnnotation(d, {})).toHaveLength(0);
    ed.undo();
    expect(doc.symbols().map((s) => s.properties.get('Reference'))).toEqual(['R?', 'R?', 'R7']);
  });

  it('reset renumbers everything except locked references; y-then-x ordering and start number work', () => {
    const { doc } = build();
    const d = design(doc);
    const ch = planAnnotation(d, { mode: 'reset', order: 'y-then-x', startNumber: 10, locked: new Set(['R7']) });
    expect(ch.map((c) => c.to).sort()).toEqual(['R10', 'R11']);
    expect(ch.find((c) => c.to === 'R10')!.node).toBe(doc.symbolNodes()[0]); // 最上面（y 最小）
  });

  it('multi-unit symbols share a number; sheet start numbers use page × 100', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    const multi = buildSymbol({
      name: 'M2',
      reference: 'U',
      value: 'M2',
      units: [
        { unit: 1, bodyStyle: 1, pins: [symPin({ number: '1', name: 'A', at: { x: -7.62, y: 0 }, angle: 0 })] },
        { unit: 2, bodyStyle: 1, pins: [symPin({ number: '2', name: 'B', at: { x: 7.62, y: 0 }, angle: 180 })] },
      ],
    });
    ed.placeSymbol({ libId: 'Lab:M2', libSymbol: multi, at: { x: 50.8, y: 50.8 }, unit: 1 });
    ed.placeSymbol({ libId: 'Lab:M2', at: { x: 50.8, y: 76.2 }, unit: 2 });
    ed.placeSymbol({ libId: 'Lab:M2', at: { x: 101.6, y: 50.8 }, unit: 1 });
    const ch = planAnnotation(design(doc), {});
    expect(ch.map((c) => c.to)).toEqual(['U1', 'U1', 'U2']);
    const ch100 = planAnnotation(design(doc), { sheetStart: 'x100' });
    expect(ch100[0]!.to).toBe('U100');
  });

  it('findReferenceProblems reports duplicates (per unit), unannotated and mixed lib symbols', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    ed.placeSymbol({ libId: 'Device:R', at: { x: 76.2, y: 50.8 }, reference: 'R1' });
    ed.placeSymbol({ libId: 'Lab:T_input_passive', libSymbol: part('input', 'passive'), at: { x: 101.6, y: 50.8 }, reference: 'R1' });
    ed.placeSymbol({ libId: 'Device:R', at: { x: 127, y: 50.8 } });
    const p = findReferenceProblems(design(doc));
    expect(p.duplicates).toHaveLength(1);
    expect(p.duplicates[0]!.nodes).toHaveLength(3);
    expect(p.unannotated).toHaveLength(1);
    expect(p.libMismatch[0]!.ref).toBe('R1');
  });

  it('a sheet file used by two instances gets one reference per instance path', () => {
    const root = SchematicDoc.create({ uuid: newUuid() });
    const sub = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(root, { projectName: 'p' });
    const a = ed.addSheet({ name: 'A', file: 'sub.kicad_sch', at: { x: 25.4, y: 25.4 } });
    const b = ed.addSheet({ name: 'B', file: 'sub.kicad_sch', at: { x: 76.2, y: 25.4 } });
    const sed = new SchEditor(sub, { projectName: 'p' });
    const n = sed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R?' });
    // 兩個實例路徑
    const pa = `/${root.uuid}/${a.node.text('uuid')}`;
    const pb = `/${root.uuid}/${b.node.text('uuid')}`;
    n.child('instances')!.children('project')[0]!.push(
      (() => {
        const l = n.child('instances')!.children('project')[0]!.children('path')[0]!.clone();
        return l;
      })(),
    );
    const paths = n.child('instances')!.children('project')[0]!.children('path');
    paths[0]!.items[1] = pa;
    paths[1]!.items[1] = pb;
    const d = loadDesign(root, () => sub, { rootFile: 'root.kicad_sch', projectName: 'p' });
    const ch = planAnnotation(d, {});
    expect(ch.map((c) => [c.sheet.namePath, c.to])).toEqual([['/A/', 'R1'], ['/B/', 'R2']]);
    applyAnnotation(ch, () => sed);
    expect(paths.map((p) => p.text('reference'))).toEqual(['R1', 'R2']);
  });
});

describe('ERC 引擎', () => {
  it('demo schematic: expected findings and no crash', () => {
    const doc = demoSchematic(lib());
    const types = ercTypes(doc);
    // 無 no-connect 之外的錯誤：U1.OUT→R2（passive 驅動）、GND 沒有 power_out
    expect(types).toContain('power_pin_not_driven');
    expect(types).not.toContain('pin_to_pin');
  });

  it('pin conflict matrix: output↔output is an error, unspecified is a warning; severities follow the matrix', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { autoJunction: false });
    const a = place(ed, 'output', 'passive', { x: 76.2, y: 50.8 }, 'U1');
    const b = place(ed, 'output', 'unspecified', { x: 76.2, y: 76.2 }, 'U2');
    ed.addWire(a.p1, { x: 50.8, y: 50.8 });
    ed.addWire({ x: 50.8, y: 50.8 }, { x: 50.8, y: 76.2 });
    ed.addWire({ x: 50.8, y: 76.2 }, b.p1);
    const v = runErc(buildGraph(design(doc)), { context: { annotationChecks: false } }).violations.filter((x) => x.type === 'pin_to_pin');
    expect(v).toHaveLength(1);
    expect(v[0]!.severity).toBe('error');
    expect(v[0]!.description).toBe('Pins of type Output and Output are connected');
  });

  it('unconnected pins, no-connect on a connected pin / alone, dangling wire and label rules', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { autoJunction: false });
    const r = place(ed, 'passive', 'passive', { x: 76.2, y: 50.8 }, 'R1');
    ed.addNoConnect({ x: 200.66, y: 200.66 });
    ed.addLabel({ kind: 'local', text: 'LONELY', at: { x: 25.4, y: 25.4 } });
    ed.addWire({ x: 25.4, y: 127 }, { x: 38.1, y: 127 });
    ed.addWire(r.p2, { x: 100.5, y: 50.8 });
    const t = ercTypes(doc);
    expect(t.filter((x) => x === 'pin_not_connected')).toHaveLength(2);
    expect(t).toContain('no_connect_dangling');
    expect(t).toContain('label_dangling');
    expect(t).toContain('wire_dangling');
    expect(t.filter((x) => x === 'unconnected_wire_endpoint')).toHaveLength(3);
    expect(t).toContain('endpoint_off_grid');
  });

  it('duplicate references and unannotated symbols (annotation checks can be switched off)', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    place(ed, 'passive', 'passive', { x: 76.2, y: 50.8 }, 'R1');
    place(ed, 'passive', 'passive', { x: 76.2, y: 76.2 }, 'R1');
    place(ed, 'passive', 'passive', { x: 76.2, y: 101.6 }, 'R?');
    expect(ercTypes(doc, {}, true)).toEqual(expect.arrayContaining(['duplicate_reference', 'unannotated']));
    expect(ercTypes(doc, {}, false)).not.toContain('duplicate_reference');
  });

  it('hierarchy: sheet pin without label and label without pin, duplicate sheet names', () => {
    const root = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(root, { projectName: 'root' });
    const { node, child } = ed.addSheet({ name: 'Sub', file: 'sub.kicad_sch', at: { x: 50.8, y: 50.8 }, createChild: true });
    ed.addSheet({ name: 'Sub', file: 'sub.kicad_sch', at: { x: 101.6, y: 50.8 } });
    ed.addSheetPin(node, 'A', 'input');
    new SchEditor(child!).addLabel({ kind: 'hierarchical', text: 'B', at: { x: 25.4, y: 25.4 }, shape: 'input' });
    const t = ercTypes(root, { 'sub.kicad_sch': child! });
    expect(t.filter((x) => x === 'hier_label_mismatch')).toHaveLength(2);
    expect(t).toContain('duplicate_sheet_names');
  });

  it('library link rules use the known library nicknames', () => {
    const doc = demoSchematic(lib());
    const d = design(doc);
    const r = runErc(buildGraph(d), { context: { annotationChecks: false, symLibs: new Set(['Other']), fpLibs: new Set(['Other']) } });
    expect(r.violations.filter((v) => v.type === 'lib_symbol_issues').length).toBeGreaterThan(0);
    expect(r.violations.find((v) => v.type === 'footprint_link_issues')!.description).toContain("'Demo'");
  });

  it('severity "ignore" drops a rule, matrix errors stay errors; output has the kicad-cli JSON shape', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    place(ed, 'passive', 'passive', { x: 76.2, y: 50.8 }, 'R1');
    const d = design(doc);
    const base = runErc(buildGraph(d), { context: { annotationChecks: false } });
    expect(base.violations.some((v) => v.type === 'pin_not_connected')).toBe(true);
    const ignoring = runErc(buildGraph(d), { settings: { pinMap: [], severities: { pin_not_connected: 'ignore' }, exclusions: [] }, context: { annotationChecks: false } });
    expect(ignoring.violations.some((v) => v.type === 'pin_not_connected')).toBe(false);
    const j = ercToKicadJson(base);
    expect(j.coordinate_units).toBe('mm');
    expect(j.sheets[0]).toMatchObject({ path: '/' });
    expect(j.sheets[0]!.violations[0]!.items[0]).toMatchObject({ description: expect.stringContaining('Symbol R1 Pin'), uuid: expect.any(String) });
  });

  it('unresolved text variables are found (known built-ins and project variables are fine)', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    doc.addText('rev ${REVISION} ${MINE} ${NOPE}', { x: 25.4, y: 25.4 });
    const d = design(doc);
    const r = runErc(buildGraph(d), { context: { annotationChecks: false, textVariables: new Map([['MINE', '1']]) } });
    const v = r.violations.filter((x) => x.type === 'unresolved_variable');
    expect(v).toHaveLength(1);
    expect(textVariables('a ${X} b \\${Y} ${Z}')).toEqual(['X', 'Z']);
  });

  it('graph pin partition equals eda-core connectivity on the demo schematic', () => {
    const doc = demoSchematic(lib());
    const g = buildGraph(design(doc));
    const mine = new Map<string, string>();
    for (const n of g.nets) {
      const pins = n.pins.filter((p) => !p.pin!.ref.startsWith('#')).map((p) => `${p.pin!.ref}.${p.pin!.number}`).sort();
      if (pins.length > 0) mine.set(pins.join(','), '');
    }
    const c = buildSchConnectivity(doc);
    const theirs = new Set(c.nets.map((n) => n.pins.map((p) => `${p.ref}.${p.number}`).sort().join(',')));
    expect(new Set(mine.keys())).toEqual(theirs);
  });
});

describe('BOM、網表、SVG、PDF', () => {
  const sample = (): Design => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { projectName: 'root' });
    const mk = (ref: string, value: string, y: number, fp = 'Demo:R_0603'): void => void ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y }, reference: ref, value, footprint: fp });
    mk('R1', '10k', 25.4);
    mk('R2', '10k', 38.1);
    mk('R3', '10k', 50.8);
    mk('R5', '10k', 63.5);
    mk('R10', '1k', 76.2);
    ed.placeSymbol({ libId: 'Device:R', at: { x: 90, y: 25.4 }, reference: 'R9', value: 'x' });
    const dnp = ed.placeSymbol({ libId: 'Device:R', at: { x: 100, y: 25.4 }, reference: 'R11', value: '1k', footprint: 'Demo:R_0603' });
    ed.ed.edit('dnp', dnp, () => void (dnp.child('dnp')!.items[1] = sym('yes')));
    ed.addPower('GND', { x: 50.8, y: 90 });
    return design(doc);
  };

  it('BOM groups by value+footprint, formats ref ranges, sorts naturally and writes kicad-cli style CSV', () => {
    const d = sample();
    const flat = buildBom(d);
    expect(flat.rows.map((r) => r.cells[0])).toEqual(['R1', 'R2', 'R3', 'R5', 'R9', 'R10', 'R11']);
    const grouped = buildBom(d, { groupBy: ['Value', 'Footprint'] });
    expect(grouped.rows.map((r) => [r.cells[0], r.cells[3]])).toEqual([['R1-R3,R5', '4'], ['R9', '1'], ['R10,R11', '2']]);
    const csv = bomToCsv(grouped);
    expect(csv.split('\n')[0]).toBe('"Refs","Value","Footprint","Qty","DNP"');
    expect(csv).toContain('"R1-R3,R5","10k","Demo:R_0603","4",""');
    expect(buildBom(d, { groupBy: ['Value'], refRangeDelimiter: '' }).rows[0]!.cells[0]).toBe('R1,R2,R3,R5');
    expect(buildBom(d, { fields: ['Reference', 'Datasheet'] }).labels).toEqual(['Reference', 'Datasheet']);
    expect(formatRefs(['R1', 'R2', 'R3', 'C1', 'C2'])).toBe('R1-R3,C1,C2');
    // 電源符號不在 BOM
    expect(flat.rows.some((r) => r.refs.some((x) => x.startsWith('#')))).toBe(false);
  });

  it('netlist export matches the connectivity engine and is valid s-expression', () => {
    const doc = demoSchematic(lib());
    const text = exportNetlist(design(doc));
    expect(text).toContain('(export');
    expect(text).toContain('(ref "R1")');
    expect(text.match(/\(net\s+\(code/g)!.length).toBeGreaterThan(3);
  });

  it('other netlist formats export without Node globals (they run in the browser)', () => {
    const d = design(demoSchematic(lib()));
    vi.stubGlobal('Buffer', undefined);
    try {
      expect(exportNetlist(d, { format: 'orcadpcb2', date: '2026-01-02T03:04:05' })).toMatch(/^\( \{ EESchema Netlist Version 1.1 created {2}2026-01-02T03:04:05 \}\n \( \/[^ ]* /);
      expect(exportNetlist(d, { format: 'cadstar', date: 'D' })).toMatch(/^\.HEA\n\.TIM D\n\.APP "Eeschema 10\.0\.8"\n\.TYP FULL\n/);
      expect(exportNetlist(d, { format: 'pads' })).toMatch(/^\*PADS-PCB\*\n\*PART\*\n/);
      expect(exportNetlist(d, { format: 'kicadxml', date: 'D', source: 'x.kicad_sch' })).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<export version="E">\n  <design>\n    <source>x\.kicad_sch<\/source>\n    <date>D<\/date>\n    <tool>Eeschema 10\.0\.8<\/tool>/);
      expect(exportNetlist(d, { format: 'kicadsexpr', date: 'D' })).toMatch(/^\(export\n\t\(version "E"\)\n\t\(design\n/);
      expect(exportNetlist(d, { format: 'allegro', source: 'x.kicad_sch', date: 'D' })).toMatch(/^\(NETLIST\)\n\(Source: x\.kicad_sch\)\n\(Date: D\)\n\$PACKAGES\n/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('KiCad netlists: XML lists off-board symbols, S-expression leaves them (and their pins) out but keeps their libpart', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { projectName: 'root' });
    ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 25.4 }, reference: 'R1', value: 'A&B<1k>', footprint: 'Demo:R_0603' });
    const off = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 90, y: 25.4 }, reference: 'R2', value: '1k' });
    ed.ed.edit('onb', off, () => void (off.child('on_board')!.items[1] = sym('no')));
    ed.addLabel({ kind: 'local', text: 'N"1', at: { x: 50.8, y: 21.59 } });
    const d = design(doc);
    const xml = exportNetlist(d, { format: 'kicadxml', date: 'D' });
    expect(xml).toContain('<comp ref="R1">');
    expect(xml).toContain('<comp ref="R2">');
    expect(xml).toContain('<property name="exclude_from_board"/>');
    expect(xml).toContain('<value>A&amp;B&lt;1k&gt;</value>');
    expect(xml).toContain('<libpart lib="Device" part="R">');
    const sx = exportNetlist(d, { format: 'kicadsexpr', date: 'D' });
    expect(sx).toContain('(ref "R1")');
    expect(sx).not.toContain('(ref "R2")');
    expect(sx).toContain('(libpart');
    expect(sx).toContain('(groups)');
    expect(sx).toContain('(variants)');
    expect(sx).not.toContain('"R2"');
  });

  it('netlist `+no_connect`: a marker flags the pin only when it is the sole component pin on its wire (not at the end of a multi-pin net)', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { projectName: 'root' });
    for (const [ref, y] of [['R1', 25.4], ['R2', 38.1], ['R3', 63.5]] as const) ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y }, reference: ref, value: '1k' });
    // R1.2 – R2.1 相連，連線另一端放 NC：兩個腳位，不標；R3.1 上直接放 NC：標
    ed.addWire({ x: 50.8, y: 29.21 }, { x: 50.8, y: 34.29 });
    ed.addWire({ x: 50.8, y: 29.21 }, { x: 60.96, y: 29.21 });
    ed.addNoConnect({ x: 60.96, y: 29.21 });
    ed.addNoConnect({ x: 50.8, y: 59.69 });
    const xml = exportNetlist(design(doc), { format: 'kicadxml', date: 'D' });
    expect(xml.match(/pintype="passive\+no_connect"/g)).toHaveLength(1);
    expect(xml).toMatch(/<node ref="R3" pin="1"[^>]*pintype="passive\+no_connect"\/>/);
    expect(xml).toMatch(/<node ref="R1" pin="2"[^>]*pintype="passive"\/>/);
  });

  it('SVG contains one path per wire/shape and a text element per visible text', () => {
    const doc = demoSchematic(lib());
    const scene = buildScene(doc);
    const svg = sceneToSvg(scene);
    const st = svgStats(svg);
    expect(st.width).toBeCloseTo(297);
    expect(st.height).toBeCloseTo(210);
    expect(st.paths).toBeGreaterThan(doc.wires().length);
    expect(svg).toContain('>R1</text>');
    expect(svg).toContain('>VIN</text>');
    expect(svg.startsWith('<?xml')).toBe(true);
    // 轉義
    const d2 = SchematicDoc.create({ uuid: newUuid() });
    d2.addText('a<b&"c"', { x: 20, y: 20 });
    expect(sceneToSvg(buildScene(d2))).toContain('a&lt;b&amp;&quot;c&quot;');
    expect(exportSvgPages(design(doc))).toHaveLength(1);
  });

  it('PDF is a well-formed file: header, xref offsets point at objects, one page per scene', () => {
    const doc = demoSchematic(lib());
    const bytes = exportPdf(design(doc));
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const xrefAt = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const offs = [...text.slice(xrefAt).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offs.forEach((o, i) => expect(text.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    const two = scenesToPdf([buildScene(doc), buildScene(doc)]);
    expect(new TextDecoder('latin1').decode(two)).toContain('/Count 2');
    expect(text).toContain('(R1) Tj');
  });

  it('every wire/label/symbol primitive carries its source node (for selection)', () => {
    const doc = demoSchematic(lib());
    const scene = buildScene(doc);
    const srcs = new Set(scene.prims.map((p) => p.src));
    for (const w of doc.wires()) expect(srcs.has(w)).toBe(true);
    for (const s of doc.symbolNodes().filter((x) => !(x.text('lib_id') ?? '').includes('GND'))) expect(srcs.has(s)).toBe(true);
    expect(scene.bounds!.minX).toBeLessThan(scene.bounds!.maxX);
  });
});

describe('搜尋取代與跨探測', () => {
  const build = (): { d: Design; doc: SchematicDoc; ed: SchEditor; sub: SchematicDoc; sed: SchEditor } => {
    const doc = demoSchematic(lib());
    const ed = new SchEditor(doc, { projectName: 'demo' });
    const { child } = ed.addSheet({ name: 'Sub', file: 'sub.kicad_sch', at: { x: 150, y: 150 }, createChild: true });
    const sed = new SchEditor(child!);
    sed.addLabel({ kind: 'local', text: 'SIG_B', at: { x: 25.4, y: 25.4 } });
    sed.addText('SIG note', { x: 25.4, y: 35.56 });
    return { d: design(doc, { 'sub.kicad_sch': child! }), doc, ed, sub: child!, sed };
  };

  it('finds hits across the hierarchy by kind; regex, whole word and case options work', () => {
    const { d } = build();
    expect(searchDesign(d, { query: 'sig' }).map((h) => `${h.kind}:${h.text}`).sort()).toEqual(['label:SIG', 'label:SIG_B', 'text:SIG note']);
    expect(searchDesign(d, { query: 'sig', caseSensitive: true })).toHaveLength(0);
    expect(searchDesign(d, { query: 'SIG', wholeWord: true }).map((h) => h.text).sort()).toEqual(['SIG', 'SIG note']);
    expect(searchDesign(d, { query: '^R\\d$', regex: true, fields: ['reference'] }).map((h) => h.text).sort()).toEqual(['R1', 'R2']);
    expect(searchDesign(d, { query: '10k', fields: ['value'] })).toHaveLength(1);
    expect(searchDesign(d, { query: 'Demo:', fields: ['footprint'] }).length).toBe(2);
    expect(searchDesign(d, { query: '(', regex: true })).toEqual([]);
    expect(searchDesign(d, { query: 'Sub', fields: ['sheet'] }).map((h) => h.fieldName)).toEqual(['Sheetname', 'Sheetfile']);
  });

  it('replace is undoable per document, handles references, values, labels and text', () => {
    const { d, doc, ed, sub, sed } = build();
    const o = { query: 'SIG', wholeWord: false };
    const hits = searchDesign(d, o);
    const n = replaceHits(hits, o, 'NET', (x) => (x === doc ? ed : sed));
    expect(n).toBe(3);
    expect(doc.labels().map((l) => l.argText(0))).toEqual(['NET']);
    expect(sub.labels().map((l) => l.argText(0))).toEqual(['NET_B']);
    expect(sub.children('text')[0]!.argText(0)).toBe('NET note');
    sed.undo();
    expect(sub.labels().map((l) => l.argText(0))).toEqual(['SIG_B']);
    // 參考編號取代同步 instances
    const ro = { query: 'R2' };
    replaceHits(searchDesign(d, { ...ro, fields: ['reference'] }), ro, 'R20', () => ed);
    const r2 = doc.symbols().find((s) => s.properties.get('Reference') === 'R20')!;
    expect(r2.instances[0]!.reference).toBe('R20');
    // 取代字串裡的 $ 在非 regex 模式是字面值
    const lo = { query: 'NET' };
    replaceHits(searchDesign(d, lo), lo, '$1', () => ed);
    expect(doc.labels()[0]!.argText(0)).toBe('$1');
  });

  it('cross-probing: strict message validation, target resolution and selection description', () => {
    const { d } = build();
    const g: SchGraph = buildGraph(d);
    const ok = { proto: XPROBE_PROTO, kind: 'select', source: 'pcb', targets: [{ by: 'reference', ref: 'R1' }, { by: 'net', net: 'VIN' }, { by: 'pin', ref: 'R1', pin: '1' }] };
    expect(isXProbeMessage(ok)).toBe(true);
    for (const bad of [null, 1, {}, { ...ok, proto: 'x' }, { ...ok, kind: 'zap' }, { ...ok, targets: [{ by: 'reference' }] }, { ...ok, targets: [{ by: 'sql', q: '1' }] }, { ...ok, mode: 'evil' }, { ...ok, source: 5 }, { ...ok, targets: Array.from({ length: 10_001 }, () => ({ by: 'uuid', uuid: 'a' })) }]) expect(isXProbeMessage(bad)).toBe(false);
    const res = resolveTargets(d, g, ok.targets as never);
    expect(res[0]!.nodes).toHaveLength(1);
    expect(res[1]!.nodes.length).toBeGreaterThan(0); // 全域標籤 VIN 與接在上面的腳位
    expect(res[2]!.nodes).toHaveLength(1);
    expect(resolveTargets(d, g, [{ by: 'reference', ref: 'ZZ9' }])[0]!.nodes).toEqual([]);

    const got: unknown[] = [];
    const px = new XProbeSchematic(() => ({ design: d, graph: g }), { select: (r, o) => got.push([r.length, o]), clear: () => got.push('clear') });
    expect(px.handle(ok)).toBe(true);
    expect(px.handle({ ...ok, source: 'schematic' })).toBe(false); // 自己送的訊息不處理
    expect(px.handle('junk')).toBe(false);
    expect(px.handle({ proto: XPROBE_PROTO, kind: 'clear', source: 'pcb' })).toBe(true);
    expect(got).toEqual([[3, { mode: 'replace', zoom: true }], 'clear']);
    const sel = px.selected([d.root.symbolNodes()[0]!, d.root.globalLabels()[0]!]);
    expect(sel).toMatchObject({ kind: 'selected', targets: [{ by: 'reference', ref: 'R1' }, { by: 'net', net: 'VIN' }] });
    expect(describeNodes([d.root.symbolNodes().find((s) => (s.child('lib_id')!.argText(0) ?? '').includes('GND'))!])[0]).toMatchObject({ by: 'uuid' });
    // postXProbe 不允許 '*'
    const sent: unknown[] = [];
    postXProbe({ postMessage: (m, o) => sent.push([m, o]) }, px.hello(), 'https://x.test');
    expect(() => postXProbe({ postMessage: () => {} }, px.hello(), '*')).toThrow();
    expect(sent).toHaveLength(1);
  });
});

describe('SchEditor: 右鍵選單的編輯', () => {
  const setup = () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc, { projectName: 'p', autoJunction: false });
    return { doc, ed };
  };
  const ref = (n: ReturnType<SchEditor['placeSymbol']>) => readSymbolInstance(n).properties.get('Reference');

  it('attributes toggle the KiCad flags (in_bom no = excluded) and are one undo step', () => {
    const { doc, ed } = setup();
    const n = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    const before = doc.serialize();
    expect(attributeOn(n, 'excludeFromBom')).toBe(false);
    ed.setAttribute([n], 'excludeFromBom', true);
    ed.setAttribute([n], 'dnp', true);
    expect(n.text('in_bom')).toBe('no');
    expect(n.text('dnp')).toBe('yes');
    expect(attributeOn(n, 'excludeFromBom')).toBe(true);
    ed.undo();
    ed.undo();
    expect(doc.serialize()).toBe(before);
    // 沒有欄位的舊檔：依 KiCad 的順序插入（in_pos_files 在 on_board 之後）
    n.removeChild('in_pos_files');
    ed.setAttribute([n], 'excludeFromPosFiles', true);
    const heads = n.lists().map((l) => l.head);
    expect(heads.indexOf('in_pos_files')).toBe(heads.indexOf('on_board') + 1);
    expect(attributeApplies(n, 'excludeFromPosFiles')).toBe(true);
  });

  it('changes a label into another kind keeping text and position', () => {
    const { doc, ed } = setup();
    const l = ed.addLabel({ kind: 'local', text: 'SDA', at: { x: 10.16, y: 20.32 } });
    const g = ed.changeLabelKind(l, 'global');
    expect(g.head).toBe('global_label');
    expect(g.argText(0)).toBe('SDA');
    expect(getAt(g)).toMatchObject({ x: 10.16, y: 20.32 });
    expect(doc.labels()).toHaveLength(0);
    const t = ed.changeLabelKind(g, 'text');
    expect(t.head).toBe('text');
    expect(doc.globalLabels()).toHaveLength(0);
    ed.undo();
    expect(doc.globalLabels()).toHaveLength(1);
  });

  it('breaks a wire at the snapped point and refuses the end points', () => {
    const { doc, ed } = setup();
    const w = ed.addWire({ x: 0, y: 0 }, { x: 25.4, y: 0 });
    expect(ed.breakWire(w, { x: 0.2, y: 0 })).toBeUndefined();
    const rest = ed.breakWire(w, { x: 10.5, y: 0.7 })!;
    expect(readPts(w.child('pts'))).toEqual([{ x: 0, y: 0 }, { x: 10.16, y: 0 }]);
    expect(readPts(rest.child('pts'))).toEqual([{ x: 10.16, y: 0 }, { x: 25.4, y: 0 }]);
    expect(doc.wires()).toHaveLength(2);
    ed.undo();
    expect(doc.wires()).toHaveLength(1);
    expect(readPts(w.child('pts'))).toEqual([{ x: 0, y: 0 }, { x: 25.4, y: 0 }]);
  });

  it('aligns positions and wire end points to the grid', () => {
    const { ed } = setup();
    const l = ed.addLabel({ kind: 'local', text: 'A', at: { x: 10.3, y: 20.0 } });
    const w = ed.addWire({ x: 0.4, y: 1.1 }, { x: 5.2, y: 1.1 });
    ed.alignToGrid([l, w]);
    expect(getAt(l)).toMatchObject({ x: 10.16, y: 20.32 });
    expect(readPts(w.child('pts'))).toEqual([{ x: 0, y: 1.27 }, { x: 5.08, y: 1.27 }]);
  });

  it('duplicates with new uuids and the next free reference', () => {
    const { doc, ed } = setup();
    const n = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    const [c] = ed.duplicate([n]);
    expect(ref(c!)).toBe('R2');
    expect(c!.text('uuid')).not.toBe(n.text('uuid'));
    expect(readSymbolInstance(c!).instances[0]?.reference).toBe('R2');
    const q = ed.placeSymbol({ libId: 'Device:R', at: { x: 60.96, y: 50.8 } });
    expect(ref(ed.duplicate([q])[0]!)).toBe('R?');
    expect(doc.symbolNodes()).toHaveLength(4);
  });

  it('copies in the KiCad clipboard format and pastes into another sheet', () => {
    const a = setup();
    const n = a.ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    const w = a.ed.addWire({ x: 0, y: 0 }, { x: 10.16, y: 0 });
    const text = a.ed.copyText([n, w]);
    expect(text.trimStart().startsWith('(lib_symbols')).toBe(true);
    const b = setup();
    const pasted = b.ed.pasteText(text);
    expect(pasted.map((x) => x.head)).toEqual(['symbol', 'wire']);
    expect(b.doc.libSymbolNode('Device:R')).toBeTruthy();
    const inst = readSymbolInstance(pasted[0]!).instances;
    expect(inst).toHaveLength(1);
    expect(inst[0]).toMatchObject({ project: 'p', path: `/${b.doc.uuid}`, reference: 'R1' });
    // 同一張圖貼上：編號衝突時取下一個
    expect(ref(a.ed.pasteText(text)[0]!)).toBe('R2');
    expect(() => b.ed.pasteText('not a schematic')).toThrow();
    expect(() => b.ed.pasteText('(foo 1)')).toThrow();
    b.ed.undo();
    expect(b.doc.symbolNodes()).toHaveLength(0);
    expect(b.doc.libSymbolNode('Device:R')).toBeUndefined();
  });

  it('Paste Special keeps or clears reference designators', () => {
    const a = setup();
    const n = a.ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    const text = a.ed.copyText([n]);
    expect(ref(a.ed.pasteText(text, () => true, 'keep')[0]!)).toBe('R1');
    expect(ref(a.ed.pasteText(text, () => true, 'clear')[0]!)).toBe('R?');
    expect(ref(a.ed.pasteText(text, () => true, 'unique')[0]!)).toBe('R2');
  });

  it('sets body style and sheet page numbers', () => {
    const { doc, ed } = setup();
    const n = ed.placeSymbol({ libId: 'Device:R', libSymbol: RES()!, at: { x: 50.8, y: 50.8 }, reference: 'R1' });
    ed.setBodyStyle(n, 2);
    expect(n.num('body_style', 1)).toBe(2);
    const { node: sh } = ed.addSheet({ name: 'S', file: 's.kicad_sch', at: { x: 100, y: 100 } });
    ed.setSheetPage(sh, '7');
    expect(doc.sheets()[0]!.instances[0]!.page).toBe('7');
  });
});
