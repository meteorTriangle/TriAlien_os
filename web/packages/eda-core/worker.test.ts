import { describe, expect, it } from 'vitest';
import { createFakeWorkerFactory } from '@webos/worker/testing';
import { EdaWorker } from './worker-client';
import { edaTasks } from './worker-tasks';
import { BoardDoc, FootprintDoc, SchematicDoc, serialize, parse } from './index';
import { demoBoard, demoFootprint, demoSchematic, demoSymbolLib } from './testing/fixtures';

const unwrap = (r: unknown): any => (r as { value: unknown }).value ?? r;

describe('worker tasks (pure)', () => {
  const text = demoBoard(demoFootprint()).serialize();

  it('eda.parse returns an encoded tree that decodes to the same document', async () => {
    const r = unwrap(edaTasks['eda.parse']({ text }));
    expect(r).toMatchObject({ kind: 'pcb', head: 'kicad_pcb', version: 20260206 });
    expect(r.ms).toBeGreaterThanOrEqual(0);
    const bytes = new TextEncoder().encode(text);
    const r2 = unwrap(edaTasks['eda.parse']({ bytes }));
    expect(r2.tree.ops.length).toBe(r.tree.ops.length);
    const out = unwrap(edaTasks['eda.serialize']({ tree: r.tree }));
    expect(new TextDecoder().decode(out.bytes)).toBe(text);
    expect(() => edaTasks['eda.parse']({ text: '(' })).toThrow();
  });

  it('eda.roundtrip reports identity and timings', () => {
    const r = edaTasks['eda.roundtrip']({ text });
    expect(r.identical).toBe(true);
    expect(r.bytes).toBe(new TextEncoder().encode(text).length);
    expect(r.parseMs).toBeGreaterThanOrEqual(0);
    const tweaked = edaTasks['eda.roundtrip']({ text: '(a   b)' });
    expect(tweaked.identical).toBe(false);
  });

  it('eda.board summarizes a board with connectivity', () => {
    const r = edaTasks['eda.board']({ text });
    expect(r.counts).toMatchObject({ footprints: 3, pads: 6, tracks: 3, vias: 1, zones: 1 });
    expect(r.connectivity.unconnected).toBe(2);
    expect(r.unconnected.map((u) => u.net).sort()).toEqual(['GND', 'SIG']);
    expect(r.layers.length).toBeGreaterThan(10);
    expect(r.outline).toBe(1);
    const t = edaTasks['eda.board']({ bytes: new TextEncoder().encode(text), tolerance: 0.5 });
    expect(t.connectivity.unconnected).toBeLessThanOrEqual(r.connectivity.unconnected);
  });

  it('eda.schConnectivity resolves sheets from the supplied files only', () => {
    const lib = demoSymbolLib();
    const sch = demoSchematic(lib);
    const r = edaTasks['eda.schConnectivity']({ text: sch.serialize() });
    expect(r.pinNet.find(([k]) => k === 'R1.1')![1]).toBe('VIN');
    expect(r.nets.length).toBeGreaterThan(4);
    const withSheet = SchematicDoc.parse(sch.serialize());
    withSheet.addSheet({ at: { x: 200, y: 20 }, size: { x: 20, y: 20 }, name: 's', file: '__proto__' });
    const r2 = edaTasks['eda.schConnectivity']({ text: withSheet.serialize(), sheets: {} });
    expect(r2.warnings.length).toBeGreaterThan(0);
    expect(edaTasks['eda.schConnectivity']({ text: withSheet.serialize(), sheets: { __proto__: 'x' } as never }).warnings.length).toBeGreaterThan(0);
  });

  it('eda.netlist converts netlist text to plain data', () => {
    const lib = demoSymbolLib();
    const net = edaTasks['eda.schConnectivity']({ text: demoSchematic(lib).serialize() });
    expect(net.nets.length).toBeGreaterThan(0);
    const nl = edaTasks['eda.netlist']({ text: '(export (version "E") (components (comp (ref "R1") (value "1k") (footprint "F"))) (nets (net (code "1") (name "N") (node (ref "R1") (pin "1")))))' });
    expect(nl.components).toEqual([{ ref: 'R1', value: '1k', footprint: 'F' }]);
    expect(nl.nets[0]!.nodes[0]).toMatchObject({ ref: 'R1', pin: '1' });
  });
});

describe('EdaWorker client (fake worker thread)', () => {
  const factory = createFakeWorkerFactory({ handlers: edaTasks });

  it('parses to typed documents, serializes and runs board/sch tasks', async () => {
    const w = new EdaWorker({ factory });
    try {
      const fp = demoFootprint();
      const doc = await w.parse(fp.serialize());
      expect(doc).toBeInstanceOf(FootprintDoc);
      expect(doc.serialize()).toBe(fp.serialize());
      const bytes = new TextEncoder().encode(demoBoard(fp).serialize());
      const board = await w.parse(bytes.buffer as ArrayBuffer, { transfer: false });
      expect(board).toBeInstanceOf(BoardDoc);
      const { root, info } = await w.parseRoot(fp.serialize());
      expect(info.kind).toBe('mod');
      const out = await w.serialize(root);
      expect(new TextDecoder().decode(out)).toBe(serialize(parse(fp.serialize())));
      const summary = await w.board(new TextDecoder().decode(bytes));
      expect(summary.counts.footprints).toBe(3);
      const nets = await w.schConnectivity(demoSchematic(demoSymbolLib()).serialize());
      expect(nets.pinNet.length).toBeGreaterThan(5);
      await expect(w.parse('(broken')).rejects.toThrow(/unbalanced|unexpected|closed/);
    } finally {
      w.dispose();
    }
    await expect(w.parse('(a)')).rejects.toThrow(/disposed/);
  });
});
