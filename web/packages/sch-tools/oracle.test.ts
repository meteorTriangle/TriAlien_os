// 以真正的 kicad-cli 驗證 sch-tools。需要 `WEBOS_TEST_KICAD_CLI=<scripts/kicad-cli-docker.sh 的路徑>`（Docker）與官方語料（`KICAD_CORPUS`，預設 ~/kicad-corpus）；
// 沒設定就跳過。目的：把目前與 kicad-cli 的一致程度固定下來（退步會失敗），已知的差異在 docs/fragments/phase13-schematic.md。
import { describe, expect, it } from 'vitest';
import { LibTable, Netlist, ProjectDoc, SchematicDoc, SymbolLibDoc } from '@webos/eda-core';
import { corpusRoot, fs, kicadCli, path, runKicadCli, workDir } from '@webos/eda-core/testing/env';
import {
  DEFAULT_SEVERITIES,
  SchEditor,
  analyzeJunctions,
  applyAnnotation,
  bomToCsv,
  buildBom,
  buildGraph,
  buildScene,
  compareErc,
  ercSettingsFromProject,
  ercToKicadJson,
  exportNetlist,
  exportPdf,
  loadDesign,
  planAnnotation,
  runErc,
  sceneToSvg,
  svgStats,
  symbolPinPositions,
  syncSheetPins,
  type Design,
  type ErcContext,
  type KicadErcJson,
} from './index';

const T = 1_800_000;
const cli = kicadCli();
const corpus = corpusRoot();
const read = (f: string): string => fs.readFileSync(f, 'utf8');
const exists = (f: string): boolean => fs.existsSync(f);

/** 只複製專案頂層的原理圖、專案檔、庫表與庫目錄（不複製電路板與 3D 模型）。 */
function copyProject(src: string, dst: string): void {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    // 庫表指到的目錄要存在，footprint_link_issues 才不會報「庫不存在」；3D 模型目錄不需要
    if (e.isDirectory() && !/3d|shapes/i.test(e.name)) fs.cpSync(path.join(src, e.name), path.join(dst, e.name), { recursive: true });
    else if (e.isFile() && (/\.(kicad_sch|kicad_pro|kicad_sym|kicad_wks)$/.test(e.name) || e.name === 'sym-lib-table' || e.name === 'fp-lib-table')) fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
  }
}

function loadFrom(dir: string, rootFile: string): { design: Design; project?: ProjectDoc; context: ErcContext } {
  const cache = new Map<string, SchematicDoc | undefined>();
  const load = (f: string): SchematicDoc | undefined => {
    if (!cache.has(f)) cache.set(f, exists(path.join(dir, f)) ? SchematicDoc.parse(read(path.join(dir, f))) : undefined);
    return cache.get(f);
  };
  const proPath = path.join(dir, rootFile.replace(/\.kicad_sch$/, '.kicad_pro'));
  const project = exists(proPath) ? ProjectDoc.parse(read(proPath)) : undefined;
  const names = (f: string): Set<string> => (exists(path.join(dir, f)) ? new Set(LibTable.parse(read(path.join(dir, f))).entries().map((e) => e.name)) : new Set());
  return {
    design: loadDesign(load(rootFile)!, load, { rootFile, project }),
    project,
    context: { symLibs: names('sym-lib-table'), fpLibs: names('fp-lib-table'), annotationChecks: false, textVariables: new Map(project?.textVariables() ?? []) },
  };
}

const PROJECTS = [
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
];

/** pin_to_pin 在每個 net 內挑哪個腳位當配對對象由 kicad-cli 的內部順序決定，這裡逐 net 比對「數量」，型別組合另計一致率。 */
const pinToPinStats = (oracle: KicadErcJson, ours: KicadErcJson, netOf: (u: string) => string | undefined): { nets: number; countsEqual: boolean; matched: number; total: number } => {
  const tally = (j: KicadErcJson): Map<string, number> => {
    const m = new Map<string, number>();
    for (const s of j.sheets) for (const v of s.violations) if (v.type === 'pin_to_pin') m.set(`${netOf(v.items[0]!.uuid)}`, (m.get(`${netOf(v.items[0]!.uuid)}`) ?? 0) + 1);
    return m;
  };
  const a = tally(oracle);
  const b = tally(ours);
  const d = compareErc(oracle, ours, { netOfUuid: netOf });
  const st = d.perType.find((t) => t.type === 'pin_to_pin');
  return { nets: a.size, countsEqual: JSON.stringify([...a].sort()) === JSON.stringify([...b].sort()), matched: st?.matched ?? 0, total: st?.oracle ?? 0 };
};

describe.skipIf(!cli || !corpus)('kicad-cli oracle: ERC on 12 official demo projects (project severities and all rules enabled)', () => {
  let p2pMatched = 0;
  let p2pTotal = 0;
  for (const rel of PROJECTS) {
    for (const variant of ['project', 'all'] as const) {
      it(`${rel} [${variant}]`, () => {
        const src = path.join(corpus!, 'demos', rel + '.kicad_sch');
        const name = path.basename(src);
        const dir = workDir(`sch-erc-${variant}-${path.basename(rel)}`);
        copyProject(path.dirname(src), dir);
        if (variant === 'all') {
          const pro = ProjectDoc.parse(read(path.join(dir, name.replace('.kicad_sch', '.kicad_pro'))));
          for (const k of Object.keys(DEFAULT_SEVERITIES)) pro.set(['erc', 'rule_severities', k], 'warning');
          pro.set(['erc', 'erc_exclusions'], []);
          fs.writeFileSync(path.join(dir, name.replace('.kicad_sch', '.kicad_pro')), pro.serialize());
        }
        runKicadCli(dir, ['sch', 'erc', '--severity-all', '--format', 'json', '-o', 'o.json', name]);
        const oracle = JSON.parse(read(path.join(dir, 'o.json'))) as KicadErcJson;

        const { design, project, context } = loadFrom(dir, name);
        const graph = buildGraph(design);
        const ours = ercToKicadJson(runErc(graph, { settings: ercSettingsFromProject(project), context }));
        const byUuid = new Map(graph.items.filter((i) => i.uuid).map((i) => [i.uuid!, i]));
        const netOf = (u: string): string | undefined => {
          const it = byUuid.get(u);
          return it && it.sub >= 0 ? String(graph.subs[it.sub]!.net) : undefined;
        };
        const diff = compareErc(oracle, ours, { netOfUuid: netOf, ignoreTypes: new Set(['pin_to_pin']) });
        expect(diff.onlyOracle.map((x) => x.v.type + ' ' + x.v.description)).toEqual([]);
        expect(diff.onlyOurs.map((x) => x.v.type + ' ' + x.v.description)).toEqual([]);
        const p2p = pinToPinStats(oracle, ours, netOf);
        expect(p2p.countsEqual).toBe(true);
        p2pMatched += p2p.matched;
        p2pTotal += p2p.total;
        // 其餘欄位（嚴重度、位置、所在圖紙、描述）只在不以 net 為單位比對的類型上檢查
        const netLevel = new Set(['pin_not_driven', 'power_pin_not_driven', 'multiple_net_names', 'same_local_global_label', 'pin_to_pin', 'four_way_junction']);
        expect(diff.fieldMismatch.filter((f) => !netLevel.has(f.key.split('|')[0]!))).toEqual([]);
      }, T);
    }
  }
  it('pin_to_pin partner pins: the pair of pin types agrees on at least 80% of the pairs kicad-cli reports', () => {
    expect(p2pTotal).toBeGreaterThan(700);
    expect(p2pMatched / p2pTotal).toBeGreaterThan(0.8);
  });
});

describe.skipIf(!cli || !corpus)('kicad-cli oracle: BOM export is byte-identical (default, grouped, no ranges, custom fields)', () => {
  for (const rel of ['pic_programmer/pic_programmer', 'complex_hierarchy/complex_hierarchy', 'tiny_tapeout/tinytapeout-demo', 'openair-max/One-Air-Max', 'video/video', 'kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213', 'multichannel/multichannel_mixer', 'cm5_minima/CM5_MINIMA_3']) {
    it(rel, () => {
      const src = path.join(corpus!, 'demos', rel + '.kicad_sch');
      const name = path.basename(src);
      const dir = workDir(`sch-bom-${path.basename(rel)}`);
      copyProject(path.dirname(src), dir);
      const { design } = loadFrom(dir, name);
      const variants = [
        { cli: [] as string[], opts: {} },
        { cli: ['--group-by', 'Value,Footprint'], opts: { groupBy: ['Value', 'Footprint'] } },
        { cli: ['--group-by', 'Value,Footprint', '--ref-range-delimiter', ''], opts: { groupBy: ['Value', 'Footprint'], refRangeDelimiter: '' } },
        { cli: ['--group-by', 'Value', '--fields', 'Reference,Value,Datasheet,QUANTITY,ITEM_NUMBER', '--labels', 'Ref,Val,DS,Qty,#', '--exclude-dnp'], opts: { groupBy: ['Value'], fields: ['Reference', 'Value', 'Datasheet', 'QUANTITY', 'ITEM_NUMBER'], labels: ['Ref', 'Val', 'DS', 'Qty', '#'], excludeDnp: true } },
      ];
      variants.forEach((v, i) => {
        runKicadCli(dir, ['sch', 'export', 'bom', ...v.cli, '-o', `b${i}.csv`, name]);
        expect(bomToCsv(buildBom(design, v.opts)).trim()).toBe(read(path.join(dir, `b${i}.csv`)).trim());
      });
    }, T);
  }
});

describe.skipIf(!cli || !corpus)('kicad-cli oracle: SVG export sanity (page size, wires, junctions) on hierarchical projects', () => {
  const pts = (d: string): number[][] => [...d.matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const bbox = (ps: number[][]): number[] => [Math.min(...ps.map((p) => p[0]!)), Math.min(...ps.map((p) => p[1]!)), Math.max(...ps.map((p) => p[0]!)), Math.max(...ps.map((p) => p[1]!))].map((v) => Math.round(v * 1000) / 1000);
  // 不含 tinytapeout：它的導線有自訂顏色，無法用預設的導線顏色辨認
  for (const rel of ['pic_programmer/pic_programmer', 'complex_hierarchy/complex_hierarchy', 'stickhub/StickHub', 'video/video', 'kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213', 'multichannel/multichannel_mixer']) {
    it(rel, () => {
      const src = path.join(corpus!, 'demos', rel + '.kicad_sch');
      const name = path.basename(src);
      const stem = name.replace('.kicad_sch', '');
      const dir = workDir(`sch-svg-${stem}`);
      copyProject(path.dirname(src), dir);
      fs.mkdirSync(path.join(dir, 'svg'), { recursive: true });
      runKicadCli(dir, ['sch', 'export', 'svg', '-o', 'svg', name]);
      const files = fs.readdirSync(path.join(dir, 'svg'), { withFileTypes: true }).map((e) => e.name);
      const { design } = loadFrom(dir, name);
      let checked = 0;
      for (const inst of design.sheets) {
        const last = inst.namePath.split('/').filter(Boolean).pop();
        const f = inst.parent ? `${stem}-${last}.svg` : `${stem}.svg`;
        if (!f || !files.includes(f)) continue;
        const k = read(path.join(dir, 'svg', f));
        const sc = buildScene(inst.doc, { instancePath: inst.instancePath });
        const mine = svgStats(sceneToSvg(sc));
        const kw = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(k)!;
        expect(Math.abs(Number(kw[1]) - mine.width)).toBeLessThan(0.02);
        expect(Math.abs(Number(kw[2]) - mine.height)).toBeLessThan(0.02);
        const wires: number[][][] = [];
        let junctions = 0;
        for (const g of k.matchAll(/<g style="([^"]*)">([\s\S]*?)<\/g>/g)) {
          const stroke = /stroke:(#[0-9A-Fa-f]{6})/.exec(g[1]!)?.[1];
          const fill = /fill:(#[0-9A-Fa-f]{6}|none)/.exec(g[1]!)?.[1];
          if (stroke === '#009600' && fill === 'none') for (const m of g[2]!.matchAll(/<path d="([^"]*)"/g)) wires.push(pts(m[1]!));
          if (fill === '#009600') junctions += (g[2]!.match(/<circle /g) ?? []).length;
        }
        const ours = sc.prims.filter((p) => p.layer === 'wire');
        expect(ours.length).toBe(wires.length);
        if (wires.length > 0) expect(bbox(ours.flatMap((p) => (p.t === 'poly' ? p.pts.map((q) => [q.x, q.y]) : [])))).toEqual(bbox(wires.flat()));
        expect(junctions).toBe(inst.doc.junctions().length);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    }, T);
  }
});

describe.skipIf(!corpus)('junctions on the official corpus (no kicad-cli needed)', () => {
  it('every junction already in an official schematic is required by our rule; required-but-absent stays below 0.5%', () => {
    const files: string[] = [];
    const rec = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) rec(path.join(d, e.name));
        else if (e.name.endsWith('.kicad_sch')) files.push(path.join(d, e.name));
      }
    };
    rec(path.join(corpus!, 'demos'));
    let existing = 0;
    let redundant = 0;
    let required = 0;
    let missing = 0;
    for (const f of files) {
      const a = analyzeJunctions(SchematicDoc.parse(read(f)));
      existing += a.existing.length;
      redundant += a.redundant.length;
      required += a.required.length;
      missing += a.missing.length;
    }
    expect(files.length).toBeGreaterThan(100);
    expect(existing).toBeGreaterThan(4000);
    expect(redundant).toBe(0);
    expect(missing / required).toBeLessThan(0.005);
  }, T);
});

describe.skipIf(!cli || !corpus)('kicad-cli oracle: editing round trip (place, wire, label, auto-junction, annotate, hierarchy) is accepted and connects as expected', () => {
  it('complex_hierarchy edited with SchEditor → kicad-cli ERC / netlist / PDF / SVG / BOM', () => {
    const src = path.join(corpus!, 'demos', 'complex_hierarchy', 'complex_hierarchy.kicad_sch');
    const dir = workDir('sch-edit-complex_hierarchy');
    copyProject(path.dirname(src), dir);
    const name = 'complex_hierarchy.kicad_sch';

    // 編輯前的網表
    runKicadCli(dir, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', 'before.net', name]);
    const before = Netlist.parse(read(path.join(dir, 'before.net')));

    const { design: d0 } = loadFrom(dir, name);
    const root = d0.root;
    const device = SymbolLibDoc.parse(read(path.join(corpus!, 'symbols', 'Device.kicad_sym')));
    const power = SymbolLibDoc.parse(read(path.join(corpus!, 'symbols', 'power.kicad_sym')));
    const R = device.resolve('R')!;
    const bounds = buildScene(root).bounds!;
    const x0 = Math.ceil((bounds.maxX + 30) / 2.54) * 2.54;
    const y0 = 50.8;

    const ed = new SchEditor(root, { projectName: 'complex_hierarchy' });
    const r1 = ed.placeSymbol({ libId: 'Device:R', libSymbol: R, at: { x: x0, y: y0 }, value: '10k' });
    const r2 = ed.placeSymbol({ libId: 'Device:R', at: { x: x0 + 25.4, y: y0 }, value: '10k' });
    const r3 = ed.placeSymbol({ libId: 'Device:R', at: { x: x0 + 12.7, y: y0 + 7.62 }, value: '4k7' });
    const pins = (n: ReturnType<typeof ed.placeSymbol>): Map<string, { x: number; y: number }> => new Map(symbolPinPositions(root, n).map((p) => [p.pin.number, p.at]));
    // R1.2 ── R2.2 之間的導線，R3.1 接在這條線的中間（需要 junction），標籤 WEBOS_NET
    ed.addWirePath([pins(r1).get('2')!, pins(r2).get('2')!]);
    ed.addLabel({ kind: 'local', text: 'WEBOS_NET', at: { x: x0 + 6.35, y: y0 + 3.81 } });
    ed.addNoConnect(pins(r1).get('1')!);
    ed.addNoConnect(pins(r2).get('1')!);
    ed.addNoConnect(pins(r3).get('2')!);
    expect(analyzeJunctions(root).required).toHaveLength(analyzeJunctions(root).existing.length); // 自動補齊
    // 電源符號：GND 接在 R3 之外的一個獨立電阻上
    const r4 = ed.placeSymbol({ libId: 'Device:R', at: { x: x0 + 50.8, y: y0 }, value: '1k' });
    ed.addPower('GND', pins(r4).get('2')!, { libSymbol: power.resolve('GND')! });
    ed.addWirePath([pins(r4).get('1')!, { x: x0 + 50.8, y: y0 - 12.7 }, { x: x0 + 63.5, y: y0 - 12.7 }]);
    ed.addLabel({ kind: 'global', text: 'WEBOS_GLOBAL', at: { x: x0 + 63.5, y: y0 - 12.7 }, shape: 'input' });

    // 階層：新圖紙 Extra，子圖有階層標籤 WEBOS_IN 接到 R5.1；父圖腳位接到全域標籤 WEBOS_GLOBAL
    const sheet = ed.addSheet({ name: 'Extra', file: 'extra.kicad_sch', at: { x: x0, y: y0 + 38.1 }, size: { x: 25.4, y: 12.7 }, createChild: true });
    const child = sheet.child!;
    const childPath = `/${root.uuid}/${sheet.node.text('uuid')}`;
    const ced = new SchEditor(child, { projectName: 'complex_hierarchy', instancePath: childPath });
    const r5 = ced.placeSymbol({ libId: 'Device:R', libSymbol: R, at: { x: 76.2, y: 76.2 }, value: '2k2' });
    const cp = new Map(symbolPinPositions(child, r5).map((p) => [p.pin.number, p.at]));
    ced.addWirePath([cp.get('1')!, { x: 76.2, y: 50.8 }, { x: 50.8, y: 50.8 }]);
    ced.addLabel({ kind: 'hierarchical', text: 'WEBOS_IN', at: { x: 50.8, y: 50.8 }, angle: 180, shape: 'input' });
    ced.addNoConnect(cp.get('2')!);
    syncSheetPins(ed, sheet.node, ced);
    const sp = sheet.node.children('pin')[0]!;
    const spAt = { x: sp.child('at')!.argNum(0), y: sp.child('at')!.argNum(1) };
    ed.addWirePath([spAt, { x: spAt.x - 12.7, y: spAt.y }]);
    ed.addLabel({ kind: 'global', text: 'WEBOS_GLOBAL', at: { x: spAt.x - 12.7, y: spAt.y }, shape: 'output', angle: 180 });

    // 註記：新的 5 個電阻（+ 2 個電源符號）
    const edited = (f: string): SchematicDoc | undefined => (f === 'extra.kicad_sch' ? child : exists(path.join(dir, f)) ? SchematicDoc.parse(read(path.join(dir, f))) : undefined);
    const cache = new Map<string, SchematicDoc | undefined>();
    const load = (f: string): SchematicDoc | undefined => {
      if (!cache.has(f)) cache.set(f, f === 'extra.kicad_sch' ? child : edited(f));
      return cache.get(f);
    };
    const design = loadDesign(root, load, { rootFile: name, projectName: 'complex_hierarchy' });
    const changes = planAnnotation(design);
    expect(changes.filter((c) => c.to.startsWith('R')).map((c) => c.to).sort()).toEqual(['R1', 'R2', 'R3', 'R4', 'R5']);
    applyAnnotation(changes, (doc) => (doc === root ? ed : doc === child ? ced : new SchEditor(doc)));

    // 存檔
    fs.writeFileSync(path.join(dir, name), root.serialize());
    fs.writeFileSync(path.join(dir, 'extra.kicad_sch'), child.serialize());
    expect(SchematicDoc.parse(root.serialize()).serialize()).toBe(root.serialize());

    // kicad-cli：ERC、網表、PDF、SVG、BOM 都接受
    runKicadCli(dir, ['sch', 'erc', '--severity-all', '--format', 'json', '-o', 'erc.json', name]);
    runKicadCli(dir, ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', 'after.net', name]);
    runKicadCli(dir, ['sch', 'export', 'pdf', '-o', 'out.pdf', name]);
    fs.mkdirSync(path.join(dir, 'svg'), { recursive: true });
    runKicadCli(dir, ['sch', 'export', 'svg', '-o', 'svg', name]);
    runKicadCli(dir, ['sch', 'export', 'bom', '--group-by', 'Value,Footprint', '-o', 'bom.csv', name]);
    expect(fs.statSync(path.join(dir, 'out.pdf')).size).toBeGreaterThan(1000);
    const after = Netlist.parse(read(path.join(dir, 'after.net')));

    // 新的連通性（註記依位置排序，所以先查各節點實際得到的參考編號）
    const nets = after.pinMap();
    const ref = (n: ReturnType<typeof ed.placeSymbol>, c: SchEditor = ed): string => c.doc.symbols().find((s) => s.node === n)!.properties.get('Reference')!;
    expect(nets.get('/WEBOS_NET')).toEqual([`${ref(r1)}.2`, `${ref(r2)}.2`, `${ref(r3)}.1`].sort());
    expect(nets.get('WEBOS_GLOBAL')).toEqual([`${ref(r4)}.1`, `${ref(r5, ced)}.1`].sort()); // 全域標籤＋階層腳位＋子圖階層標籤 → 子圖的 R5.1
    expect(nets.get('GND')).toContain(`${ref(r4)}.2`); // 新的 GND 電源符號併入設計原有的 GND 網路
    // 原有的網路都沒有變
    const beforePins = before.pinMap();
    const afterSets = new Set([...nets.values()].map((p) => p.join(',')));
    for (const [n, p] of beforePins) {
      if (n === 'GND') expect(nets.get('GND')).toEqual(expect.arrayContaining(p)); // 只有 GND 多了新的腳位
      else expect(afterSets.has(p.join(','))).toBe(true);
    }
    // BOM 包含新零件
    const bom = read(path.join(dir, 'bom.csv'));
    expect(bom).toContain('"4k7"');
    expect(bom).toContain('"2k2"');

    // 我們的 ERC 與 kicad-cli 對編輯後的圖一致（類型與項目；net 內挑選哪個腳位的項目另計）
    const { design: d1, project, context } = loadFrom(dir, name);
    const graph = buildGraph(d1);
    const ours = ercToKicadJson(runErc(graph, { settings: ercSettingsFromProject(project), context }));
    const oracle = JSON.parse(read(path.join(dir, 'erc.json'))) as KicadErcJson;
    const byUuid = new Map(graph.items.filter((i) => i.uuid).map((i) => [i.uuid!, i]));
    const diff = compareErc(oracle, ours, { netOfUuid: (u) => { const it = byUuid.get(u); return it && it.sub >= 0 ? String(graph.subs[it.sub]!.net) : undefined; }, ignoreTypes: new Set(['pin_to_pin']) });
    expect(diff.onlyOracle.map((x) => x.v.type + ' ' + x.v.description)).toEqual([]);
    expect(diff.onlyOurs.map((x) => x.v.type + ' ' + x.v.description)).toEqual([]);
    // 我們自己的網表輸出與 kicad-cli 的腳位集合相同
    const mine = Netlist.parse(exportNetlist(d1));
    const mineSets = new Set([...mine.pinMap().values()].map((p) => p.join(',')));
    expect([...afterSets].filter((s) => !mineSets.has(s))).toEqual([]);
    // 我們的 PDF／SVG 也能產生
    expect(exportPdf(d1).length).toBeGreaterThan(1000);
  }, T);
});
