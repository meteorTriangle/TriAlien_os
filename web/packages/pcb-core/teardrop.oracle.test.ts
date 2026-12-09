// 淚滴（15-G2）與 KiCad 10.0.8 的產生結果逐一比對。
// 標準答案：fixtures/teardrop/kicad-teardrops.json.gz（scripts/kicad-oracle/tdanswers.cjs 從 rec-pcb22／23／24 的錄製取出）。
// · lab1／lab2：fixtures/teardrop 的兩塊實驗板（tdlab*.notes.txt 是每一格的說明），各種對話框設定
// · demo：KiCad 範例板（KICAD_CORPUS/demos，有語料才跑），對話框預設（Add teardrops with default values）
// 配對：同網路、同層的淚滴以頂點集合的 Hausdorff 距離配對；頂點數相同且距離 < 2 µm 算完全相同。
import { describe, expect, it } from 'vitest';
import { atomText, extractBoard, parse, serialize, SList } from '@webos/eda-core';
import { corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import {
  applyTeardropPlan,
  generateTeardrops,
  planTeardrops,
  TEARDROP_DEFAULTS,
  TEARDROP_DIALOG_DEFAULTS,
  teardropZoneNodes,
  teardropZoneNodesOf,
  type TeardropDialogState,
  type TeardropParams,
  type TeardropZone,
} from './teardrop';

const zlib = (globalThis as unknown as { process: { getBuiltinModule(n: string): unknown } }).process.getBuiltinModule('node:zlib') as {
  gunzipSync(b: Uint8Array): { toString(enc: 'utf8'): string };
};
const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'teardrop');
type KZone = [type: string, net: string, layer: string, priority: number, xy: number[]];
const answers = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'kicad-teardrops.json.gz'))).toString('utf8')) as Record<string, KZone[]>;

interface Scope {
  pth?: boolean;
  smd?: boolean;
  vias?: boolean;
  roundOnly?: boolean;
  params?: Partial<TeardropParams>;
  t2t?: boolean;
}

function run(file: string, s: Scope = {}): { zones: TeardropZone[]; ms: number } {
  const root = parse(fs.readFileSync(file, 'utf8'));
  const proFile = file.replace(/\.kicad_pcb$/, '.kicad_pro');
  const project = fs.existsSync(proFile) ? JSON.parse(fs.readFileSync(proFile, 'utf8')) : undefined;
  const P = { ...TEARDROP_DEFAULTS, ...s.params };
  const inScope = (kind: 'pad' | 'via', n: SList): boolean => {
    if (kind === 'via') return s.vias !== false;
    const type = atomText(n.arg(1));
    if (type === 'smd' ? s.smd === false : s.pth === false) return false;
    return !s.roundOnly || atomText(n.arg(2)) === 'circle';
  };
  const t0 = Date.now();
  const zones = generateTeardrops(extractBoard(root), { project, paramsOf: (k, n) => (inScope(k, n) ? P : null), trackToTrack: s.t2t ? P : null });
  return { zones, ms: Date.now() - t0 };
}

function compare(kicad: KZone[], ours: TeardropZone[]): { exact: number; close: number; bad: number; missing: number; extra: number } {
  const haus = (A: number[][], B: number[][]): number => {
    let m = 0;
    for (const a of A) {
      let b0 = Infinity;
      for (const b of B) b0 = Math.min(b0, Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!));
      m = Math.max(m, b0);
    }
    return m;
  };
  const os = ours.map((o) => ({ ...o, xy: o.pts.map((p) => [p.x, p.y]) }));
  const used = new Set<number>();
  let exact = 0;
  let close = 0;
  let bad = 0;
  let missing = 0;
  for (const [type, net, layer, , flat] of kicad) {
    const poly = Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2]!, flat[i * 2 + 1]!]);
    let best = -1;
    let bd = Infinity;
    os.forEach((o, i) => {
      if (used.has(i) || o.net !== net || o.layer !== layer || o.type !== type) return;
      const d = Math.max(haus(poly, o.xy), haus(o.xy, poly));
      if (d < bd) ((bd = d), (best = i));
    });
    if (best < 0 || bd > 0.05) {
      missing++;
      continue;
    }
    used.add(best);
    if (os[best]!.xy.length === poly.length && bd < 2e-6) exact++;
    else if (bd < 1e-3) close++;
    else bad++;
  }
  return { exact, close, bad, missing, extra: os.length - used.size };
}

// [答案, 輸入, 設定, 至少完全相同的個數, 最多多出的個數]
// lab1 缺的 2 個是接圓弧走線的格子（#24、#25，沒有支援圓弧）；多出的 1 個是 #49（旁邊的過孔已和走線違規：
// KiCad 不做，但範例板 cm5 的差動對同樣情形 KiCad 照做，我們跟範例板，見 D15-23）。
const LAB: [string, string, Scope, number, number][] = [
  ['lab1/def', 'tdlab', {}, 43, 1],
  ['lab1/bestlw', 'tdlab', { params: { bestLengthRatio: 1, bestWidthRatio: 0.5 } }, 41, 1],
  ['lab1/maxlw', 'tdlab', { params: { maxLength: 0.3, maxWidth: 0.5 } }, 40, 1],
  ['lab1/filter', 'tdlab', { params: { filterRatio: 0.5 } }, 41, 1],
  ['lab1/t2t', 'tdlab', { t2t: true }, 47, 1],
  ['lab2/def', 'tdlab2', {}, 20, 0],
  ['lab2/nospan', 'tdlab2', { params: { allowTwoSegments: false } }, 20, 0],
  ['lab2/pthonly', 'tdlab2', { smd: false, vias: false }, 10, 0],
  ['lab2/roundonly', 'tdlab2', { roundOnly: true }, 16, 0],
];

describe('teardrops vs KiCad 10.0.8 (lab boards)', () => {
  for (const [key, lab, scope, minExact, maxExtra] of LAB) {
    it(key, () => {
      const { zones } = run(path.join(FIX, `${lab}.kicad_pcb`), scope);
      const r = compare(answers[key]!, zones);
      console.log(key, JSON.stringify(r));
      expect(r.exact).toBeGreaterThanOrEqual(minExact);
      expect(r.extra).toBeLessThanOrEqual(maxExtra);
    });
  }

  it('curved edges: same teardrops, approximate outline', () => {
    const curved = run(path.join(FIX, 'tdlab.kicad_pcb'), { params: { curved: true } }).zones;
    const straight = run(path.join(FIX, 'tdlab.kicad_pcb')).zones;
    // KiCad：勾 Curved edges 不改變哪些地方有淚滴，只是邊變成曲線（取樣點和我們不同，見 D15-23）
    const nets = (xs: string[]): string => xs.sort().join(' ');
    expect(nets(answers['lab1/curved']!.map((z) => z[1]))).toBe(nets(answers['lab1/def']!.map((z) => z[1])));
    expect(nets(curved.map((z) => z.net))).toBe(nets(straight.map((z) => z.net)));
    expect(curved.every((z) => z.pts.length > 5)).toBe(true);
  });

  it('zone priorities: 30000 + per-layer index', () => {
    const { zones } = run(path.join(FIX, 'tdlab2.kicad_pcb'));
    const nodes = teardropZoneNodes(zones);
    const pri = nodes.map((n, i) => `${zones[i]!.layer} ${n.num('priority')}`).sort();
    expect(pri).toEqual(answers['lab2/def']!.map((z) => `${z[2]} ${z[3]}`).sort());
  });
});

const corpus = corpusRoot();
const DEMOS: [string, string, number][] = [
  ['pic', 'pic_programmer/pic_programmer', 174],
  ['ecc83', 'ecc83/ecc83-pp', 24],
  ['interf', 'interf_u/interf_u', 507],
  ['stick', 'stickhub/StickHub', 268],
  ['multi', 'multichannel/multichannel_mixer', 360],
  ['cm5', 'cm5_minima/CM5_MINIMA_3', 536],
  ['coldfire', 'kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213', 1266],
  ['rb', 'royalblue54L_feather/RoyalBlue54L-Feather', 387],
];

describe.skipIf(!corpus)('teardrops vs KiCad 10.0.8 (demo boards)', () => {
  for (const [key, file, minExact] of DEMOS) {
    it(key, () => {
      const { zones, ms } = run(path.join(corpus!, 'demos', `${file}.kicad_pcb`));
      const r = compare(answers[`demo/${key}`]!, zones);
      console.log(key, answers[`demo/${key}`]!.length, JSON.stringify(r), `${ms} ms`);
      expect(r.exact).toBeGreaterThanOrEqual(minExact);
    }, 120_000);
  }
});

// Set Teardrops（Edit › Edit Teardrops…）的套用：寫入焊盤／過孔的 (teardrops …) 與重新產生的淚滴，
// 與 rec-pcb24 錄到的 KiCad 存檔比對（kicad-blocks.json.gz：[uuid, 區塊, 下一個兄弟節點]）。
const kblocks = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'kicad-blocks.json.gz'))).toString('utf8')) as Record<string, [string, string, string][]>;

function dialogRun(steps: Partial<TeardropDialogState>[]): SList {
  const root = parse(fs.readFileSync(path.join(FIX, 'tdlab2.kicad_pcb'), 'utf8'));
  const project = JSON.parse(fs.readFileSync(path.join(FIX, 'tdlab2.kicad_pro'), 'utf8'));
  for (const s of steps) applyTeardropPlan(root, planTeardrops(root, { ...TEARDROP_DIALOG_DEFAULTS, ...s }, { project }));
  return root;
}

function ourBlocks(root: SList): [string, string, string][] {
  const out: [string, string, string][] = [];
  const one = (n: SList): void => {
    const i = n.items.findIndex((x) => x instanceof SList && x.head === 'teardrops');
    if (i < 0) return;
    const next = n.items[i + 1];
    const flat = serialize(n.items[i] as SList).replace(/\s+/g, ' ').split('( ').join('(').split(' )').join(')').trim();
    out.push([n.text('uuid') ?? '', flat, next instanceof SList ? next.head : '']);
  };
  for (const v of root.children('via')) one(v);
  for (const fp of root.children('footprint')) for (const p of fp.children('pad')) one(p);
  return out;
}

function zonesOf(root: SList): TeardropZone[] {
  return teardropZoneNodesOf(root).map((z) => ({
    type: z.child('attr')!.child('teardrop')!.text('type') as 'padvia',
    net: z.child('net')!.argText(0) ?? '',
    layer: z.text('layer')!,
    pts: z.child('polygon')!.child('pts')!.children('xy').map((q) => ({ x: q.argNum(0), y: q.argNum(1) })),
    anchor: z,
  }));
}

const DIALOG: [string, Partial<TeardropDialogState>[], number][] = [
  ['lab2/def', [{}], 20],
  ['lab2/nospan', [{ action: 'addSpecified', specified: { ...TEARDROP_DIALOG_DEFAULTS.specified, allowTwoSegments: false } }], 20],
  ['lab2/pthonly', [{ smd: false, vias: false }], 10],
  ['lab2/roundonly', [{ roundOnly: true }], 16],
  // 先以預設加上，再只對過孔 Remove teardrops：過孔的區塊與淚滴拿掉，焊盤的留著
  ['lab2/rmvias', [{}, { pth: false, smd: false, action: 'remove' }], 14],
];

describe('Set Teardrops dialog vs KiCad 10.0.8 (tdlab2)', () => {
  for (const [key, steps, minExact] of DIALOG) {
    it(key, () => {
      const root = dialogRun(steps);
      const sort = (b: [string, string, string][]): string[] => b.map((x) => x.join(' | ')).sort();
      expect(sort(ourBlocks(root))).toEqual(sort(kblocks[`blocks:${key}`]!));
      const r = compare(answers[key]!, zonesOf(root));
      console.log('dialog', key, JSON.stringify(r));
      expect(r.exact).toBeGreaterThanOrEqual(minExact);
      expect(r.extra).toBe(0);
    });
  }

  it('Remove all teardrops', () => {
    const root = dialogRun([{}, { action: 'removeAll' }]);
    expect(ourBlocks(root)).toEqual([]);
    expect(teardropZoneNodesOf(root)).toEqual([]);
  });

  it('applying twice gives the same board', () => {
    const once = serialize(dialogRun([{}]));
    expect(serialize(dialogRun([{}, {}]))).toBe(once);
  });
});
