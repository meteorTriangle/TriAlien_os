// 官方 KiCad 10.0.8 資料庫（不在 repo 內）的往返與連通性測試。
// 環境變數：KICAD_CORPUS（預設 ~/kicad-corpus）；KICAD_CORPUS_FULL=1 跑全部檔案（含 70/84 MB 的電路板）。
import { describe, expect, it } from 'vitest';
import { BoardDoc, FootprintDoc, LibTable, Netlist, ParseError, ProjectDoc, SchematicDoc, SymbolLibDoc, buildPcbConnectivity, buildSchConnectivity, openDocument, parse, serialize } from './index';
import { CORPUS_FULL, corpusRoot, fs, path, sample, walk } from './testing/env';
import { sameTree } from './testing/tree';

const root = corpusRoot();
const T = 1_800_000;
const read = (f: string): string => fs.readFileSync(f, 'utf8');
const size = (f: string): number => fs.statSync(f).size;
/** 預設跳過超大檔（>8 MB）；完整模式全部測。 */
const sizeOk = (f: string): boolean => CORPUS_FULL || size(f) <= 8e6;

interface Stat {
  files: number;
  identical: number;
  tokenEqual: number;
  parseErrors: number;
}
function roundTripAll(files: string[]): Stat {
  const s: Stat = { files: 0, identical: 0, tokenEqual: 0, parseErrors: 0 };
  for (const f of files) {
    const text = read(f);
    s.files++;
    let tree;
    try {
      tree = parse(text);
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      s.parseErrors++;
      continue;
    }
    const out = serialize(tree);
    if (out === text) {
      s.identical++;
      s.tokenEqual++;
    } else if (sameTree(tree, parse(out))) s.tokenEqual++;
    else expect.fail(`token tree differs after round trip: ${f}`);
  }
  return s;
}

describe.skipIf(!root)(`KiCad corpus (${CORPUS_FULL ? 'FULL' : 'sampled'})`, () => {
  const symbols = root ? walk(path.join(root, 'symbols'), (n) => n.endsWith('.kicad_sym')) : [];
  const footprints = root ? walk(path.join(root, 'footprints'), (n) => n.endsWith('.kicad_mod')) : [];
  const demoAll = root ? walk(path.join(root, 'demos'), () => true) : [];
  const templateAll = root ? walk(path.join(root, 'template'), () => true) : [];
  const all = [...demoAll, ...templateAll];
  const ext = (e: string): string[] => all.filter((f) => f.endsWith(e));

  it('symbol libraries round-trip (token-equal; mostly byte-identical)', () => {
    const s = roundTripAll(sample(symbols, 5));
    expect(s.parseErrors).toBe(0);
    expect(s.tokenEqual).toBe(s.files);
    expect(s.identical / s.files).toBeGreaterThan(0.95);
  }, T);

  it('footprint libraries round-trip', () => {
    const files = sample(footprints, 80);
    const s = roundTripAll(files);
    expect(s.tokenEqual + s.parseErrors).toBe(s.files);
    expect(s.identical / s.files).toBeGreaterThan(0.95);
  }, T);

  it('demo and template schematics round-trip', () => {
    const s = roundTripAll(sample(ext('.kicad_sch'), 2));
    expect(s.parseErrors).toBe(0);
    expect(s.tokenEqual).toBe(s.files);
    expect(s.identical / s.files).toBeGreaterThan(0.9);
  }, T);

  it('demo boards round-trip', () => {
    const files = ext('.kicad_pcb').filter(sizeOk);
    expect(files.length).toBeGreaterThan(5);
    const s = roundTripAll(files);
    expect(s.parseErrors).toBe(0);
    expect(s.tokenEqual).toBe(s.files);
  }, T);

  it('project files (.kicad_pro), lib tables and netlists round-trip byte-identically', () => {
    const pros = ext('.kicad_pro');
    expect(pros.length).toBeGreaterThan(10);
    let identical = 0;
    for (const f of pros) {
      const text = read(f);
      if (ProjectDoc.parse(text).serialize() === text) identical++;
    }
    expect(identical / pros.length).toBeGreaterThan(0.95);
    const tables = all.filter((f) => /(sym|fp)-lib-table$/.test(f));
    expect(tables.length).toBeGreaterThan(5);
    for (const f of tables) expect(LibTable.parse(read(f)).serialize(), f).toBe(read(f));
    for (const f of all.filter((x) => x.endsWith('.net'))) expect(Netlist.parse(read(f)).serialize()).toBe(read(f));
  }, T);

  it('every document opens as a typed document and extraction does not throw', () => {
    for (const f of sample(symbols, 10)) {
      const lib = SymbolLibDoc.parse(read(f));
      for (const n of lib.names().slice(0, 40)) expect(lib.symbol(n)!.name).toBe(n);
    }
    for (const f of sample(footprints, 150)) {
      const doc = openDocument(read(f));
      if (doc instanceof FootprintDoc) expect(doc.shape().pads.length).toBeGreaterThanOrEqual(0);
    }
    for (const f of ext('.kicad_pcb').filter((x) => size(x) < 4e6)) {
      const b = BoardDoc.parse(read(f));
      const sh = b.shape();
      expect(sh.layers.length).toBeGreaterThan(0);
      expect(sh.bbox.maxX).toBeGreaterThanOrEqual(sh.bbox.minX);
    }
  }, T);

  it('uuids are unique within each schematic and PCB connectivity runs on routed boards', () => {
    for (const f of sample(demoAll.filter((x) => x.endsWith('.kicad_sch')), 6)) {
      const d = SchematicDoc.parse(read(f));
      expect(d.uuidIndex().size).toBeGreaterThan(0);
    }
    for (const rel of ['complex_hierarchy/complex_hierarchy.kicad_pcb', 'pic_programmer/pic_programmer.kicad_pcb', 'interf_u/interf_u.kicad_pcb', 'stickhub/StickHub.kicad_pcb']) {
      const f = path.join(root!, 'demos', rel);
      const c = buildPcbConnectivity(BoardDoc.parse(read(f)).shape());
      // 已完成佈線的範例板：每個 net 恰好一個含焊盤的島
      expect(c.stats.unconnected, rel).toBe(0);
    }
  }, T);

  it('schematic connectivity succeeds on every demo project without warnings about missing files', () => {
    const roots = demoAll.filter((f) => f.endsWith('.kicad_pro')).map((f) => f.replace(/\.kicad_pro$/, '.kicad_sch')).filter((f) => fs.existsSync(f));
    expect(roots.length).toBeGreaterThan(10);
    for (const f of sample(roots, 3)) {
      const dir = path.dirname(f);
      const cache = new Map<string, SchematicDoc | undefined>();
      const load = (name: string): SchematicDoc | undefined => {
        if (!cache.has(name)) {
          const p = path.join(dir, name);
          cache.set(name, fs.existsSync(p) ? SchematicDoc.parse(read(p)) : undefined);
        }
        return cache.get(name);
      };
      const r = buildSchConnectivity(load(path.basename(f))!, { loadSheet: load });
      expect(r.nets.length, f).toBeGreaterThan(0);
      expect(r.warnings.filter((w) => w.startsWith('sheet file')), f).toEqual([]);
    }
  }, T);

  it('truncated real files only ever raise ParseError', () => {
    const f = symbols.find((x) => x.endsWith('Device.kicad_sym'))!;
    const text = read(f).slice(0, 60_000);
    for (let i = 1; i < text.length; i += 997) {
      try {
        parse(text.slice(0, i));
      } catch (e) {
        expect(e).toBeInstanceOf(ParseError);
      }
    }
    const fpText = read(footprints[0]!);
    for (let i = 0; i < fpText.length; i += 7) {
      try {
        parse(fpText.slice(0, i));
      } catch (e) {
        expect(e).toBeInstanceOf(ParseError);
      }
    }
  }, T);
});
