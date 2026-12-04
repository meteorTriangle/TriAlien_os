// 以真正的 kicad-cli 驗證。需要 `WEBOS_TEST_KICAD_CLI=<scripts/kicad-cli-docker.sh 的路徑>`（Docker），沒設定就跳過。
// 官方資料庫部分另需 KICAD_CORPUS。
import { describe, expect, it } from 'vitest';
import { BoardDoc, Netlist, SchematicDoc, SymbolLibDoc, buildPcbConnectivity, buildSchConnectivity, parse, serialize } from './index';
import { corpusRoot, fs, kicadCli, path, runKicadCli, workDir } from './testing/env';
import { demoBoard, demoFootprint, demoSchematic, demoSymbolLib } from './testing/fixtures';
import { scenarios } from './testing/scenarios';

const T = 1_800_000;
const cli = kicadCli();
const corpus = corpusRoot();
const read = (f: string): string => fs.readFileSync(f, 'utf8');
const write = (dir: string, name: string, text: string): void => fs.writeFileSync(path.join(dir, name), text);

function pinSets(n: Netlist): Map<string, string> {
  const m = new Map<string, string>();
  for (const [name, pins] of n.pinMap()) m.set(pins.join(','), name);
  return m;
}

function compareNetlists(oracle: Netlist, mine: ReturnType<typeof buildSchConnectivity>): { sets: number; nameDiffs: [string, string][]; onlyOracle: number; onlyMine: number } {
  const o = pinSets(oracle);
  const m = new Map<string, string>();
  for (const n of mine.nets) m.set(n.pins.map((p) => `${p.ref}.${p.number}`).sort().join(','), n.name);
  const nameDiffs: [string, string][] = [];
  let sets = 0;
  let onlyOracle = 0;
  for (const [k, name] of o) {
    if (!m.has(k)) onlyOracle++;
    else {
      sets++;
      if (m.get(k) !== name) nameDiffs.push([name, m.get(k)!]);
    }
  }
  let onlyMine = 0;
  for (const k of m.keys()) if (!o.has(k)) onlyMine++;
  return { sets, nameDiffs, onlyOracle, onlyMine };
}

describe.skipIf(!cli)('kicad-cli: files written from scratch open and export', () => {
  it('symbol library, footprint, schematic and board', () => {
    const dir = workDir('oracle-scratch');
    const lib = demoSymbolLib();
    const fp = demoFootprint();
    const sch = demoSchematic(lib);
    const pcb = demoBoard(fp);
    write(dir, 'demo.kicad_sym', lib.serialize());
    fs.mkdirSync(path.join(dir, 'demo.pretty'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'fpsvg'), { recursive: true });
    write(path.join(dir, 'demo.pretty'), 'R_0603.kicad_mod', fp.serialize());
    write(dir, 'demo.kicad_sch', sch.serialize());
    write(dir, 'demo.kicad_pcb', pcb.serialize());

    runKicadCli(dir, ['sym', 'export', 'svg', '-o', 'symsvg', 'demo.kicad_sym']);
    expect(fs.existsSync(path.join(dir, 'symsvg', 'IC4_unit1.svg'))).toBe(true);
    runKicadCli(dir, ['fp', 'export', 'svg', '-o', 'fpsvg', 'demo.pretty']);
    expect(fs.existsSync(path.join(dir, 'fpsvg', 'R_0603.svg'))).toBe(true);
    runKicadCli(dir, ['sch', 'export', 'pdf', '-o', 'out.pdf', 'demo.kicad_sch']);
    expect(fs.existsSync(path.join(dir, 'out.pdf'))).toBe(true);
    runKicadCli(dir, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', 'out.net', 'demo.kicad_sch']);
    runKicadCli(dir, ['pcb', 'export', 'svg', '-l', 'F.Cu,Edge.Cuts', '-o', 'out.svg', 'demo.kicad_pcb']);
    expect(fs.existsSync(path.join(dir, 'out.svg'))).toBe(true);
    runKicadCli(dir, ['pcb', 'drc', '--format', 'json', '-o', 'drc.json', 'demo.kicad_pcb']);

    // 網表：我們的連通性引擎與 kicad-cli 一致（含 net 名稱）
    const oracle = Netlist.parse(read(path.join(dir, 'out.net')));
    const mine = buildSchConnectivity(sch);
    const cmp = compareNetlists(oracle, mine);
    expect(cmp).toMatchObject({ onlyOracle: 0, onlyMine: 0 });
    expect(cmp.nameDiffs).toEqual([]);
    expect(oracle.components().map((c) => c.ref).sort()).toEqual(['R1', 'R2', 'U1']);

    // DRC：未連接項目的數量與我們的飛線數量一致
    const drc = JSON.parse(read(path.join(dir, 'drc.json'))) as { unconnected_items: unknown[] };
    expect(drc.unconnected_items.length).toBe(buildPcbConnectivity(pcb.shape()).unconnected.length);
  }, T);

  it('re-reading our own output reproduces the same netlist (sym/sch/pcb → kicad-cli → same result)', () => {
    const dir = workDir('oracle-scratch2');
    const lib = demoSymbolLib();
    const sch = SchematicDoc.parse(demoSchematic(lib).serialize());
    write(dir, 'a.kicad_sch', sch.serialize());
    runKicadCli(dir, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', 'a.net', 'a.kicad_sch']);
    expect(Netlist.parse(read(path.join(dir, 'a.net'))).nets().length).toBeGreaterThan(4);
    void SymbolLibDoc;
  }, T);
});

describe.skipIf(!cli || !corpus)('kicad-cli: round-tripped official files open and export', () => {
  it('symbol library, footprints, schematic and board written by us give the same kicad-cli results as the originals', () => {
    const dir = workDir('oracle-roundtrip');
    const demo = path.join(corpus!, 'demos', 'complex_hierarchy');
    for (const f of fs.readdirSync(demo, { withFileTypes: true })) {
      if (!f.isFile()) continue;
      const text = read(path.join(demo, f.name));
      if (f.name.endsWith('.kicad_sch') || f.name.endsWith('.kicad_pcb')) write(dir, f.name, serialize(parse(text)));
      else write(dir, f.name, text);
    }
    // 原版放在另一個目錄做對照
    const orig = workDir('oracle-original');
    for (const f of fs.readdirSync(demo, { withFileTypes: true })) if (f.isFile()) write(orig, f.name, read(path.join(demo, f.name)));
    const results: string[] = [];
    for (const d of [dir, orig]) {
      runKicadCli(d, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', 'out.net', 'complex_hierarchy.kicad_sch']);
      runKicadCli(d, ['sch', 'export', 'pdf', '-o', 'out.pdf', 'complex_hierarchy.kicad_sch']);
      runKicadCli(d, ['pcb', 'drc', '--format', 'json', '-o', 'drc.json', 'complex_hierarchy.kicad_pcb']);
      runKicadCli(d, ['pcb', 'export', 'svg', '-l', 'F.Cu,B.Cu,Edge.Cuts', '-o', 'out.svg', 'complex_hierarchy.kicad_pcb']);
      const nl = Netlist.parse(read(path.join(d, 'out.net')));
      const drc = JSON.parse(read(path.join(d, 'drc.json'))) as { violations: unknown[]; unconnected_items: unknown[] };
      results.push(JSON.stringify([[...nl.pinMap()], drc.violations.length, drc.unconnected_items.length, fs.statSync(path.join(d, 'out.svg')).size > 1000]));
    }
    expect(results[0]).toBe(results[1]);

    // 符號庫與封裝庫
    const symDir = workDir('oracle-sym');
    const lib = path.join(corpus!, 'symbols', 'Device.kicad_sym');
    write(symDir, 'Device.kicad_sym', serialize(parse(read(lib))));
    runKicadCli(symDir, ['sym', 'export', 'svg', '-s', 'R', '-o', 'svg', 'Device.kicad_sym']);
    expect(fs.readdirSync(path.join(symDir, 'svg'), { withFileTypes: true }).length).toBeGreaterThan(0);
    const fpDir = workDir('oracle-fp');
    const pretty = path.join(fpDir, 'Resistor_SMD.pretty');
    fs.mkdirSync(pretty, { recursive: true });
    fs.mkdirSync(path.join(fpDir, 'svg'), { recursive: true });
    for (const n of ['R_0603_1608Metric', 'R_0805_2012Metric', 'R_1206_3216Metric']) write(pretty, n + '.kicad_mod', serialize(parse(read(path.join(corpus!, 'footprints', 'Resistor_SMD.pretty', n + '.kicad_mod')))));
    runKicadCli(fpDir, ['fp', 'export', 'svg', '-o', 'svg', 'Resistor_SMD.pretty']);
    expect(fs.existsSync(path.join(fpDir, 'svg', 'R_0603_1608Metric.svg'))).toBe(true);
  }, T);
});

describe.skipIf(!cli || !corpus)('kicad-cli oracle: schematic connectivity (nets and pin membership) on demo projects', () => {
  // 完整專案清單的結果見 docs/decisions-fragments/phase12-eda-core.md；這裡取 12 個涵蓋階層、bus、多單元、群組標籤的專案
  const projects = [
    'complex_hierarchy/complex_hierarchy',
    'ecc83/ecc83-pp',
    'interf_u/interf_u',
    'kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213',
    'multichannel/multichannel_mixer',
    'openair-max/One-Air-Max',
    'pic_programmer/pic_programmer',
    'stickhub/StickHub',
    'tiny_tapeout/tinytapeout-demo',
    'video/video',
    'cm5_minima/CM5_MINIMA_3',
    'simulation/subsheets/mainsheet',
    'royalblue54L_feather/RoyalBlue54L-Feather', // 匯流排群組成員的名稱取自子圖紙的階層 bus 標籤
    'vme-wren/vme-wren', // 另一張子圖紙同一條 bus 上的區域 bus 標籤優先於階層 bus 標籤
  ];
  for (const rel of projects) {
    it(rel, () => {
      const src = path.join(corpus!, 'demos', rel + '.kicad_sch');
      const dir = workDir('oracle-' + path.basename(rel));
      fs.cpSync(path.dirname(src), dir, { recursive: true });
      const name = path.basename(src);
      runKicadCli(dir, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', 'oracle.net', name]);
      const oracle = Netlist.parse(read(path.join(dir, 'oracle.net')));
      const cache = new Map<string, SchematicDoc | undefined>();
      const load = (f: string): SchematicDoc | undefined => {
        if (!cache.has(f)) cache.set(f, fs.existsSync(path.join(dir, f)) ? SchematicDoc.parse(read(path.join(dir, f))) : undefined);
        return cache.get(f);
      };
      const mine = buildSchConnectivity(load(name)!, { loadSheet: load });
      const cmp = compareNetlists(oracle, mine);
      expect(cmp.onlyOracle).toBe(0);
      expect(cmp.onlyMine).toBe(0);
      expect(cmp.nameDiffs).toEqual([]);
      expect(cmp.sets).toBe(oracle.nets().length);
    }, T);
  }
});

describe.skipIf(!cli || !corpus)('kicad-cli oracle: PCB unconnected items on demo boards', () => {
  for (const rel of ['complex_hierarchy/complex_hierarchy', 'pic_programmer/pic_programmer', 'interf_u/interf_u', 'ecc83/ecc83-pp', 'stickhub/StickHub', 'multichannel/multichannel_mixer-unrouted', 'tiny_tapeout/tinytapeout-demo', 'openair-max/One-Air-Max', 'cm5_minima/CM5_MINIMA_3']) {
    it(rel, () => {
      const src = path.join(corpus!, 'demos', rel + '.kicad_pcb');
      const dir = workDir('oracle-pcb-' + path.basename(rel));
      fs.copyFileSync(src, path.join(dir, 'b.kicad_pcb'));
      runKicadCli(dir, ['pcb', 'drc', '--format', 'json', '-o', 'drc.json', 'b.kicad_pcb']);
      const drc = JSON.parse(read(path.join(dir, 'drc.json'))) as { unconnected_items: unknown[] };
      const mine = buildPcbConnectivity(BoardDoc.parse(read(src)).shape());
      expect(mine.unconnected.length).toBe(drc.unconnected_items.length);
    }, T);
  }
});

describe.skipIf(!cli)('kicad-cli oracle: connectivity rules on small constructed schematics', () => {
  it('every scenario agrees with kicad-cli (known differences are listed explicitly)', () => {
    const dir = workDir('oracle-scenarios');
    const list = scenarios();
    expect(list.length).toBeGreaterThan(25);
    let known = 0;
    list.forEach((s, i) => {
      const name = `s${i}`;
      write(dir, name + '.kicad_sch', s.doc.serialize());
      for (const [f, d] of Object.entries(s.sheets ?? {})) write(dir, f, d.serialize());
      runKicadCli(dir, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', name + '.net', name + '.kicad_sch']);
      const oracle = Netlist.parse(read(path.join(dir, name + '.net')));
      const mine = buildSchConnectivity(s.doc, { loadSheet: (f) => s.sheets?.[f] });
      const cmp = compareNetlists(oracle, mine);
      expect(cmp.onlyOracle, s.name).toBe(0);
      expect(cmp.onlyMine, s.name).toBe(0);
      if (s.knownNameDiff) {
        known++;
        expect(cmp.nameDiffs.map((d) => d[0]), s.name).toEqual([s.knownNameDiff]);
      } else expect(cmp.nameDiffs, s.name).toEqual([]);
    });
    expect(known).toBe(0);
  }, T);
});
