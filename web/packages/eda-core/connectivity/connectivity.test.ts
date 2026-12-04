import { describe, expect, it } from 'vitest';
import {
  BoardDoc, SchematicDoc, UnionFind, buildPcbConnectivity, buildSchConnectivity, connectivityToNetlist, escapeNet, expandBusMembers, unescapeLabel, unitLetters, Netlist,
} from '../index';
import { ROOT_UUID, demoBoard, demoFootprint, demoSchematic, demoSymbolLib } from '../testing/fixtures';

const lib = demoSymbolLib();
const R = lib.resolve('RES')!;
const mk = (): SchematicDoc => SchematicDoc.create({ uuid: ROOT_UUID });
const addR = (d: SchematicDoc, x: number, y: number, ref: string, extra: Partial<Parameters<SchematicDoc['addSymbol']>[0]> = {}): void => void d.addSymbol({ libId: 'D:RES', libSymbol: R, at: { x, y }, reference: ref, project: 'p', ...extra });
const netOf = (r: ReturnType<typeof buildSchConnectivity>, pin: string): string | undefined => r.pinNet.get(pin);

describe('union-find', () => {
  it('unions and finds', () => {
    const u = new UnionFind(6);
    u.union(0, 1);
    u.union(2, 3);
    u.union(1, 3);
    expect(u.same(0, 2)).toBe(true);
    expect(u.same(0, 4)).toBe(false);
    u.union(0, 3);
    expect(u.find(5)).toBe(5);
  });
});

describe('bus label expansion and escaping', () => {
  it('vectors, groups, aliases', () => {
    expect(expandBusMembers('D[0..3]')).toEqual(['D0', 'D1', 'D2', 'D3']);
    expect(expandBusMembers('D[3..1]')).toEqual(['D1', 'D2', 'D3']);
    expect(expandBusMembers('{A B[0..1]}')).toEqual(['A', 'B0', 'B1']);
    expect(expandBusMembers('I2C{SCL, SDA}')).toEqual(['I2C.SCL', 'I2C.SDA']);
    expect(expandBusMembers('SWD{~{RESET}, IO}')).toEqual(['SWD.~{RESET}', 'SWD.IO']);
    expect(expandBusMembers('X_{CAM}{SCL SDA}')).toEqual(['X_{CAM}.SCL', 'X_{CAM}.SDA']);
    expect(expandBusMembers('ALIAS', new Map([['ALIAS', ['P', 'Q[0..1]']]]))).toEqual(['P', 'Q0', 'Q1']);
    expect(expandBusMembers('PLAIN')).toBeUndefined();
    expect(expandBusMembers('~{RESET}')).toBeUndefined();
    expect(expandBusMembers('X[0..99999]')).toBeUndefined();
  });
  it('escape helpers and unit letters', () => {
    expect(escapeNet('a/b')).toBe('a{slash}b');
    expect(unescapeLabel('a{slash}b{dblquote}{lt}{gt}{backslash}{colon}')).toBe('a/b"<>\\:');
    expect(unescapeLabel('plain')).toBe('plain');
    expect(unitLetters(1)).toBe('A');
    expect(unitLetters(26)).toBe('Z');
    expect(unitLetters(27)).toBe('AA');
  });
});

describe('schematic connectivity', () => {
  it('demo schematic: label names, global labels, power symbols, auto names, no-connect', () => {
    const r = buildSchConnectivity(demoSchematic(lib));
    expect(netOf(r, 'R1.1')).toBe('VIN');
    expect(netOf(r, 'R1.2')).toBe('/SIG');
    expect(netOf(r, 'U1.1')).toBe('/SIG');
    expect(netOf(r, 'U1.2')).toBe('Net-(U1-OUT)');
    expect(netOf(r, 'R2.1')).toBe('Net-(U1-OUT)');
    expect(netOf(r, 'U1.3')).toBe('GND');
    expect(netOf(r, 'U1.4')).toBe('unconnected-(U1-VCC-Pad4)');
    expect(netOf(r, 'R2.2')).toBe('unconnected-(R2-~-Pad2)'); // `~` 是一般的腳位名稱
    expect(r.nets.find((n) => n.name === 'VIN')!.auto).toBe(false);
    expect(r.nets.find((n) => n.name === 'Net-(U1-OUT)')!.auto).toBe(true);
    expect(r.components.map((c) => c.ref)).toEqual(['R1', 'U1', 'R2']);
    expect(r.nets.map((n) => n.code)).toEqual(r.nets.map((_, i) => i + 1));
    expect(r.sheetInstances).toBe(1);
    const nl = connectivityToNetlist(r, 'demo.kicad_sch');
    expect(Netlist.parse(nl.serialize()).pinMap().get('/SIG')).toEqual(['R1.2', 'U1.1']);
  });

  it('only wire ends connect: T junctions and pins in the middle of a wire do not (kicad-cli behaviour)', () => {
    const d = mk();
    addR(d, 50, 50, 'R1');
    addR(d, 70, 50, 'R2');
    d.addWire({ x: 40, y: 40 }, { x: 70, y: 40 });
    d.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d.addWire({ x: 70, y: 46.19 }, { x: 70, y: 40 });
    const r = buildSchConnectivity(d);
    expect(netOf(r, 'R1.1')).not.toBe(netOf(r, 'R2.1'));
    d.addJunction({ x: 50, y: 40 });
    expect(netOf(buildSchConnectivity(d), 'R1.1')).toBe(netOf(buildSchConnectivity(d), 'R2.1'));
  });

  it('labels with the same text connect on a sheet; local differs from global; case matters', () => {
    const d = mk();
    addR(d, 50, 50, 'R1');
    addR(d, 70, 50, 'R2');
    addR(d, 90, 50, 'R3');
    for (const [x, name] of [[50, 'A'], [70, 'A'], [90, 'a']] as const) {
      d.addWire({ x, y: 46.19 }, { x, y: 40 });
      d.addLabel(name, { x, y: 40 });
    }
    const r = buildSchConnectivity(d);
    expect(netOf(r, 'R1.1')).toBe('/A');
    expect(netOf(r, 'R2.1')).toBe('/A');
    expect(netOf(r, 'R3.1')).toBe('/a');
  });

  it('a local label joins a global label of the same name on the same sheet; {slash} is unescaped', () => {
    const d = mk();
    addR(d, 50, 50, 'R1');
    addR(d, 70, 50, 'R2');
    d.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d.addWire({ x: 70, y: 46.19 }, { x: 70, y: 40 });
    d.addLabel('X{slash}Y', { x: 50, y: 40 });
    d.addGlobalLabel('X/Y', 'input', { x: 70, y: 40 });
    const r = buildSchConnectivity(d);
    expect(netOf(r, 'R1.1')).toBe('X{slash}Y');
    expect(netOf(r, 'R2.1')).toBe('X{slash}Y');
  });

  it('rotation and mirror put pins where kicad-cli does', () => {
    const cases: [number, 'x' | 'y' | undefined, Record<string, string>][] = [
      [0, undefined, { UP: 'R1.1', DOWN: 'R1.2' }],
      [90, undefined, { LEFT: 'R1.1', RIGHT: 'R1.2' }],
      [180, undefined, { DOWN: 'R1.1', UP: 'R1.2' }],
      [270, undefined, { LEFT: 'R1.2', RIGHT: 'R1.1' }],
      [90, 'x', { LEFT: 'R1.1', RIGHT: 'R1.2' }],
      [90, 'y', { LEFT: 'R1.2', RIGHT: 'R1.1' }],
      [0, 'x', { DOWN: 'R1.1', UP: 'R1.2' }],
    ];
    for (const [angle, mirror, expected] of cases) {
      const d = mk();
      addR(d, 100, 100, 'R1', { angle, mirror });
      d.addGlobalLabel('UP', 'input', { x: 100, y: 96.19 });
      d.addGlobalLabel('DOWN', 'input', { x: 100, y: 103.81 });
      d.addGlobalLabel('LEFT', 'input', { x: 96.19, y: 100 });
      d.addGlobalLabel('RIGHT', 'input', { x: 103.81, y: 100 });
      const r = buildSchConnectivity(d);
      for (const [net, pin] of Object.entries(expected)) expect(netOf(r, pin), `${angle}/${mirror}: ${net}`).toBe(net);
    }
  });

  it('power symbols name the net; local power is scoped to its sheet (prefix) while global is not', () => {
    const gnd = lib.resolve('GNDPWR')!;
    const d = mk();
    addR(d, 50, 50, 'R1');
    d.addWire({ x: 50, y: 53.81 }, { x: 50, y: 60 });
    d.addSymbol({ libId: 'Demo:GNDPWR', libSymbol: gnd, at: { x: 50, y: 60 }, reference: '#PWR1', project: 'p' });
    expect(netOf(buildSchConnectivity(d), 'R1.2')).toBe('GND');
    const localDef = gnd.clone();
    localDef.child('power')!.items[1] = sym('local');
    const d2 = mk();
    addR(d2, 50, 50, 'R1');
    d2.addWire({ x: 50, y: 53.81 }, { x: 50, y: 60 });
    d2.addSymbol({ libId: 'Demo:GNDLOC', libSymbol: localDef, at: { x: 50, y: 60 }, reference: '#PWR2', project: 'p', value: 'VLOC' });
    expect(netOf(buildSchConnectivity(d2), 'R1.2')).toBe('/VLOC');
  });

  it('hierarchy: sheet pins connect to hierarchical labels; names follow driver priority and depth', () => {
    const child = SchematicDoc.create({ uuid: '33333333-3333-4333-8333-333333333333' });
    const root = mk();
    addR(root, 50, 50, 'R1');
    root.addWire({ x: 50, y: 46.19 }, { x: 50, y: 30 });
    root.addWire({ x: 50, y: 30 }, { x: 90, y: 30 });
    const sh = root.addSheet({ at: { x: 90, y: 20 }, size: { x: 30, y: 20 }, name: 'child', file: 'child.kicad_sch', uuid: '22222222-2222-4222-8222-222222222222', project: 'p', path: `/${ROOT_UUID}` });
    root.addSheetPin(sh, 'X', 'input', { x: 90, y: 30 }, 180);
    child.addSymbol({ libId: 'D:RES', libSymbol: R, at: { x: 150, y: 50 }, reference: 'R2', project: 'p', path: `/${ROOT_UUID}/22222222-2222-4222-8222-222222222222` });
    child.addWire({ x: 150, y: 46.19 }, { x: 150, y: 30 });
    child.addWire({ x: 150, y: 30 }, { x: 130, y: 30 });
    child.addHierLabel('X', 'input', { x: 130, y: 30 });
    const load = (f: string): SchematicDoc | undefined => (f === 'child.kicad_sch' ? child : undefined);
    let r = buildSchConnectivity(root, { loadSheet: load });
    expect(netOf(r, 'R1.1')).toBe('/child/X');
    expect(netOf(r, 'R2.1')).toBe('/child/X');
    expect(r.sheetInstances).toBe(2);
    child.addLabel('FOO', { x: 140, y: 30 });
    r = buildSchConnectivity(root, { loadSheet: load });
    expect(netOf(r, 'R1.1')).toBe('/child/FOO');
    root.addLabel('BAR', { x: 60, y: 30 });
    r = buildSchConnectivity(root, { loadSheet: load });
    expect(netOf(r, 'R2.1')).toBe('/BAR');
    r = buildSchConnectivity(root, { loadSheet: () => undefined });
    expect(r.warnings).toEqual(['sheet file not found: child.kicad_sch']);
    expect(netOf(r, 'R2.1')).toBeUndefined();
  });

  it('guards against recursive sheets and excessive depth', () => {
    const d = mk();
    d.addSheet({ at: { x: 10, y: 10 }, size: { x: 10, y: 10 }, name: 'self', file: 'self.kicad_sch', uuid: 'aaaaaaaa-0000-4000-8000-000000000001' });
    const r = buildSchConnectivity(d, { loadSheet: () => d });
    expect(r.warnings.some((w) => w.includes('recursive'))).toBe(true);
    const a = SchematicDoc.create({ uuid: 'a' });
    const b = SchematicDoc.create({ uuid: 'b' });
    a.addSheet({ at: { x: 0, y: 0 }, size: { x: 1, y: 1 }, name: 'b', file: 'b', uuid: 'u1' });
    b.addSheet({ at: { x: 0, y: 0 }, size: { x: 1, y: 1 }, name: 'a', file: 'a', uuid: 'u2' });
    const r2 = buildSchConnectivity(a, { loadSheet: (f) => (f === 'b' ? b : a), maxSheetDepth: 5 });
    expect(r2.warnings.length).toBeGreaterThan(0);
  });

  it('buses: member nets connect by name; bus entries and vector pairing', () => {
    const d = mk();
    addR(d, 50, 50, 'R1');
    addR(d, 120, 50, 'R2');
    d.addWire({ x: 50, y: 46.19 }, { x: 50, y: 35 });
    d.addBusEntry({ x: 50, y: 35 }, { x: 2.54, y: -2.54 });
    d.addWire({ x: 120, y: 46.19 }, { x: 120, y: 35 });
    d.addBusEntry({ x: 120, y: 35 }, { x: -2.54, y: -2.54 });
    d.addBus({ x: 52.54, y: 32.46 }, { x: 117.46, y: 32.46 });
    d.addLabel('D0', { x: 50, y: 40 });
    d.addLabel('D0', { x: 120, y: 40 });
    d.addLabel('D[0..3]', { x: 80, y: 32.46 });
    const r = buildSchConnectivity(d);
    expect(netOf(r, 'R1.1')).toBe('/D0');
    expect(netOf(r, 'R2.1')).toBe('/D0');
  });

  it('off-board symbols are excluded unless requested', () => {
    const d = mk();
    addR(d, 50, 50, 'R1');
    d.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d.addLabel('A', { x: 50, y: 40 });
    d.symbolNodes()[0]!.child('on_board')!.items[1] = sym('no');
    expect(netOf(buildSchConnectivity(d), 'R1.1')).toBeUndefined();
    expect(buildSchConnectivity(d).components.length).toBe(0);
    expect(netOf(buildSchConnectivity(d, { includeOffBoard: true }), 'R1.1')).toBe('/A');
  });

  it('missing library symbols produce a warning, not an exception', () => {
    const d = mk();
    d.root.items.splice(d.root.items.length - 2, 0, SchematicDoc.parse('(kicad_sch (symbol (lib_id "x:y") (at 1 1 0) (unit 1)))').symbolNodes()[0]!);
    const r = buildSchConnectivity(d);
    expect(r.warnings[0]).toMatch(/not found/);
  });
});

describe('pcb connectivity', () => {
  it('finds copper islands and ratsnest edges on the demo board', () => {
    const b = demoBoard(demoFootprint());
    const c = buildPcbConnectivity(b.shape());
    // SIG: R1.1 + track + R2.1 → 一個島；R3.1 另一個島；GND: R1.2 + track + via + track + R2.2 一個島、R3.2 一個島
    expect(c.byNet.get('SIG')!.length).toBe(2);
    expect(c.byNet.get('GND')!.length).toBe(2);
    expect(c.unconnected.map((e) => e.net).sort()).toEqual(['GND', 'SIG']);
    expect(c.padIsland.get('R1.1')).toBe(c.padIsland.get('R2.1'));
    expect(c.padIsland.get('R1.1')).not.toBe(c.padIsland.get('R3.1'));
    const sig = c.unconnected.find((e) => e.net === 'SIG')!;
    expect([sig.from.id, sig.to.id].sort()).toEqual(['R3.1', sig.from.id === 'R3.1' ? sig.to.id : sig.from.id].sort());
    expect(sig.length).toBeGreaterThan(1);
    expect(c.stats).toMatchObject({ nets: 2, unconnected: 2 });
  });

  it('a filled zone on another layer joins pads through a via; unfilled zones do not', () => {
    const b = demoBoard(demoFootprint());
    const zone = b.zoneNodes()[0]!;
    zone.children('filled_polygon').forEach((f) => zone.remove(f));
    let c = buildPcbConnectivity(b.shape());
    expect(c.byNet.get('GND')!.length).toBe(2);
    // 加上填充：覆蓋 R3 的 GND 焊盤與通孔
    const fill = BoardDoc.parse('(kicad_pcb (zone (net "GND") (layer "B.Cu") (filled_polygon (layer "B.Cu") (pts (xy 105 105) (xy 125 105) (xy 125 118) (xy 105 118)))))').zoneNodes()[0]!.child('filled_polygon')!;
    zone.push(fill);
    c = buildPcbConnectivity(b.shape());
    // R3 的 pad 是 SMD（F.Cu），B.Cu 的填充只透過通孔連到 R1/R2 的 GND 島；R3.2 仍然分離
    expect(c.byNet.get('GND')!.length).toBe(2);
    const via = b.viaNodes()[0]!;
    expect(via).toBeDefined();
    // 把 R3 的 GND 焊盤改成通孔 → 與填充相連
    const r3 = b.footprintNodes()[2]!;
    const p2 = r3.children('pad')[1]!;
    p2.child('layers')!.items.splice(1, p2.child('layers')!.length - 1, '*.Cu', '*.Mask');
    c = buildPcbConnectivity(b.shape());
    expect(c.byNet.get('GND')!.length).toBe(1);
  });

  it('tracks connect by touching; different nets and non-copper items are ignored; arcs and blind vias work', () => {
    const b = BoardDoc.create({ copperLayers: 4 });
    b.addSegment({ start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, width: 0.2, layer: 'F.Cu', net: 'N' });
    b.addSegment({ start: { x: 5.05, y: 0 }, end: { x: 10, y: 0 }, width: 0.2, layer: 'F.Cu', net: 'N' }); // 線寬重疊 → 相連
    b.addSegment({ start: { x: 10.5, y: 0 }, end: { x: 15, y: 0 }, width: 0.2, layer: 'F.Cu', net: 'N' }); // 斷開
    b.addSegment({ start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, width: 0.2, layer: 'B.Cu', net: 'N' }); // 另一層、無過孔
    b.addSegment({ start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, width: 0.2, layer: 'F.Cu', net: 'M' }); // 不同 net
    b.addSegment({ start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, width: 0.2, layer: 'F.Cu' }); // 無 net
    b.addArcTrack({ x: 15, y: 0 }, { x: 16, y: 1 }, { x: 15, y: 2 }, 0.2, 'F.Cu', 'N');
    const c = buildPcbConnectivity(b.shape());
    expect(c.byNet.get('N')!.length).toBe(3); // [seg1+seg2], [seg3+arc], [B.Cu seg]
    expect(c.byNet.get('M')!.length).toBe(1);
    expect(c.islands.reduce((a, i) => a + i.items.length, 0)).toBe(6);
    // 通孔連接 F.Cu 與 B.Cu
    b.addVia({ at: { x: 2.5, y: 0 }, size: 0.8, drill: 0.4, net: 'N' });
    expect(buildPcbConnectivity(b.shape()).byNet.get('N')!.length).toBe(2);
    // 盲孔只涵蓋 F.Cu–In1.Cu
    const b2 = BoardDoc.create({ copperLayers: 4 });
    b2.addSegment({ start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, width: 0.2, layer: 'F.Cu', net: 'N' });
    b2.addSegment({ start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, width: 0.2, layer: 'In2.Cu', net: 'N' });
    const v = b2.addVia({ at: { x: 1, y: 0 }, size: 0.5, drill: 0.2, layers: ['F.Cu', 'In1.Cu'], net: 'N' });
    v.items.splice(1, 0, sym('blind'));
    expect(buildPcbConnectivity(b2.shape()).byNet.get('N')!.length).toBe(2);
  });

  it('ratsnest nodes include pad-less islands (track-only) and carry item uuids', () => {
    const b = BoardDoc.create();
    b.placeFootprint(demoFootprint().root, { at: { x: 0, y: 0 }, reference: 'R1', nets: { '1': 'N' } });
    b.placeFootprint(demoFootprint().root, { at: { x: 20, y: 0 }, reference: 'R2', nets: { '1': 'N' } });
    b.addSegment({ start: { x: 9, y: 5 }, end: { x: 11, y: 5 }, width: 0.2, layer: 'F.Cu', net: 'N' });
    const c = buildPcbConnectivity(b.shape());
    // 三個島（兩個焊盤、一段孤立走線）→ 兩條飛線，其中有一端是走線
    expect(c.byNet.get('N')!.length).toBe(3);
    expect(c.unconnected.length).toBe(2);
    const ends = c.unconnected.flatMap((e) => [e.from, e.to]);
    expect(ends.some((e) => !/^R\d\./.test(e.id) && e.uuid === e.id)).toBe(true);
    for (const e of ends) expect(e.at).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  });

  it('each filled polygon of a zone is its own copper island, per layer and per polygon', () => {
    const b = BoardDoc.parse(`(kicad_pcb
      (layers (0 "F.Cu" signal) (2 "B.Cu" signal))
      (zone (net "G") (layers "F.Cu" "B.Cu")
        (filled_polygon (layer "F.Cu") (pts (xy 0 0) (xy 10 0) (xy 10 10) (xy 0 10)))
        (filled_polygon (layer "F.Cu") (pts (xy 20 0) (xy 30 0) (xy 30 10) (xy 20 10)))
        (filled_polygon (layer "B.Cu") (pts (xy 0 0) (xy 10 0) (xy 10 10) (xy 0 10)))))`);
    let c = buildPcbConnectivity(b.shape());
    expect(c.byNet.get('G')!.length).toBe(3);
    expect(c.islands.flatMap((i) => i.items).map((i) => i.fill).sort()).toEqual([0, 1, 2]);
    // 只由單一塊填充構成、沒有焊盤的島是「刻意保留的銅區孤島」，KiCad 不給飛線
    expect(c.unconnected.length).toBe(0);
    // 過孔把 F.Cu 與 B.Cu 的第一塊接起來，走線碰到 F.Cu 第二塊 → 兩個島都不再是單一填充 → 一條飛線
    b.addVia({ at: { x: 5, y: 5 }, size: 0.6, drill: 0.3, net: 'G' });
    b.addSegment({ start: { x: 25, y: 5 }, end: { x: 27, y: 5 }, width: 0.2, layer: 'F.Cu', net: 'G' });
    c = buildPcbConnectivity(b.shape());
    expect(c.byNet.get('G')!.length).toBe(2);
    expect(c.unconnected.length).toBe(1);
  });

  it('board copper graphics with a net (gr_rect / gr_poly / gr_line, KiCad 7+) conduct like tracks', () => {
    const board = (gr: string): ReturnType<typeof buildPcbConnectivity> =>
      buildPcbConnectivity(
        BoardDoc.parse(`(kicad_pcb (net 0 "") (net 1 "S")
          (segment (start 0 0) (end 2 0) (width 0.2) (layer "F.Cu") (net 1) (uuid "a"))
          (segment (start 0 5) (end 2 5) (width 0.2) (layer "F.Cu") (net 1) (uuid "b"))
          ${gr})`).shape(),
      );
    expect(board('').unconnected.length).toBe(1);
    // 填滿的矩形同時蓋住兩段走線的端點 → 相連
    const rect = board('(gr_rect (start 1 -1) (end 3 6) (stroke (width 0.1) (type solid)) (fill yes) (layer "F.Cu") (net 1) (uuid "r"))');
    expect(rect.byNet.get('S')!.length).toBe(1);
    expect(rect.islands[0]!.items.map((i) => i.kind).sort()).toEqual(['shape', 'track', 'track']);
    // 沒有填滿的矩形只有外框；外框碰不到走線 → 三個島（矩形本身也是沒有焊盤的節點，與孤立走線相同）
    const open = board('(gr_rect (start 2.3 -1) (end 3 6) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Cu") (net 1))');
    expect(open.byNet.get('S')!.length).toBe(3);
    expect(open.unconnected.length).toBe(2);
    // 有線寬的線段、多邊形
    expect(board('(gr_line (start 2 0) (end 2 5) (stroke (width 0.3) (type solid)) (layer "F.Cu") (net 1))').unconnected.length).toBe(0);
    expect(board('(gr_poly (pts (xy 1.9 -0.5) (xy 2.5 -0.5) (xy 2.5 5.5) (xy 1.9 5.5)) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu") (net 1))').unconnected.length).toBe(0);
    // 不同層、沒有 net、非銅層的圖形不參與
    expect(board('(gr_line (start 2 0) (end 2 5) (stroke (width 0.3) (type solid)) (layer "B.Cu") (net 1))').byNet.get('S')!.length).toBe(3);
    expect(board('(gr_line (start 2 0) (end 2 5) (stroke (width 0.3) (type solid)) (layer "F.Cu"))').unconnected.length).toBe(1);
    expect(board('(gr_line (start 2 0) (end 2 5) (stroke (width 0.3) (type solid)) (layer "F.SilkS") (net 1))').unconnected.length).toBe(1);
  });

  it('empty boards and nets with many islands', () => {
    expect(buildPcbConnectivity(BoardDoc.create().shape()).stats).toEqual({ items: 0, nets: 0, islands: 0, unconnected: 0 });
    const b = BoardDoc.create();
    for (let i = 0; i < 6; i++) b.placeFootprint(demoFootprint().root, { at: { x: 10 * i, y: 0 }, reference: `R${i}`, nets: { '1': 'N' } });
    const c = buildPcbConnectivity(b.shape());
    expect(c.byNet.get('N')!.length).toBe(6);
    expect(c.unconnected.length).toBe(5);
    expect(new Set(c.unconnected.flatMap((e) => [e.from.id, e.to.id])).size).toBe(6);
  });
});
import { sym } from '../index';
