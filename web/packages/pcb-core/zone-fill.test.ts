// 覆銅填充對 KiCad 10.0.8 的比對（PLAN 15-E 驗收：填充面積誤差 < 0.1%）。答案是 pcbnew 模組重新填充的結果
// （scripts/kicad-oracle/zonefill.py），只取每個 zone 每層的面積與塊數（fixtures/zonefill/kicad-areas.json）：
// · lab*：scripts/kicad-oracle/zonelab.cjs 由 lab*.spec.json 產生的實驗板（每格一個覆銅區加一兩個物件，D15-12～）；
// · closeup 與 KiCad 範例專案的板（KICAD_CORPUS/demos，有語料才跑；大板要 KICAD_CORPUS_FULL=1）。
import { describe, expect, it } from 'vitest';
import { BoardDoc, parse, readLayers, serialize, type SList } from '@webos/eda-core';
import { CORPUS_FULL, corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import { createGeom, type Path } from '@webos/geom';
import { applyZoneFills, fillZones, fracture, unfillZone, zoneFillProject, zoneNodes } from './zone-fill';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const FIX = path.join(HERE, 'fixtures/zonefill');
type Answer = [number, Record<string, [number, number]>][];
const answers = JSON.parse(fs.readFileSync(path.join(FIX, 'kicad-areas.json'), 'utf8')) as Record<string, Answer>;

interface Row {
  zone: number;
  layer: string;
  k: number;
  o: number;
  kn: number;
  on: number;
}

async function compare(root: SList, pro: unknown, answer: Answer): Promise<{ k: number; o: number; rows: Row[] }> {
  const fills = await fillZones(root, zoneFillProject(pro));
  // fill.json 的 zone 序號＝檔案裡頂層 zone 的順序；層名是使用者名稱（pic_programmer 的 bottom_layer）
  const top = root.lists().filter((c) => c.head === 'zone');
  const user = new Map(readLayers(root).map((l) => [l.userName ?? l.name, l.name] as const));
  const rows: Row[] = [];
  let k = 0;
  let o = 0;
  for (const [zone, layers] of answer) {
    const oz = fills.find((f) => f.zone === top[zone]);
    for (const [ln, [area, n]] of Object.entries(layers)) {
      const ol = oz?.layers.find((l) => l.layer === (user.get(ln) ?? ln));
      rows.push({ zone, layer: ln, k: area, o: ol?.area ?? 0, kn: n, on: ol?.polys.length ?? 0 });
      k += area;
      o += ol?.area ?? 0;
    }
  }
  return { k, o, rows };
}

const fmt = (r: Row): string => `#${r.zone} ${r.layer}: KiCad ${r.k.toFixed(4)} (${r.kn}) ours ${r.o.toFixed(4)} (${r.on})`;

describe('zone fill vs KiCad 10.0.8: lab boards', () => {
  const labs = Object.keys(answers).filter((k) => k.startsWith('lab'));
  for (const lab of labs) {
    it(lab, async () => {
      const root = parse(fs.readFileSync(path.join(FIX, `${lab}.kicad_pcb`), 'utf8'));
      const pro = JSON.parse(fs.readFileSync(path.join(FIX, `${lab}.kicad_pro`), 'utf8'));
      const { k, o, rows } = await compare(root, pro, answers[lab]!);
      expect(Math.abs(o - k) / k).toBeLessThan(1e-4);
      // 每一格：塊數相同、面積差 < 0.1%（或 < 0.005 mm²）
      const bad = rows.filter((r) => r.kn !== r.on || Math.abs(r.o - r.k) > Math.max(1e-3 * r.k, 0.005)).map(fmt);
      expect(bad).toEqual([]);
    });
  }
});

describe('zone fill vs KiCad 10.0.8: example boards', () => {
  it('closeup (fixtures/closeup.kicad_pcb)', async () => {
    const root = parse(fs.readFileSync(path.join(HERE, 'fixtures/closeup.kicad_pcb'), 'utf8'));
    const { k, o } = await compare(root, undefined, answers.closeup!);
    expect(Math.abs(o - k) / k).toBeLessThan(1e-4);
  });

  const root = corpusRoot();
  const HEAVY = ['CM5_MINIMA_3', 'kit-dev-coldfire', 'RoyalBlue54L', 'tinytapeout-demo', 'video/video'];
  const boards = Object.keys(answers).filter((k) => k.startsWith('demos/') && (CORPUS_FULL || !HEAVY.some((h) => k.includes(h))));
  for (const b of boards) {
    const file = root ? path.join(root, `${b}.kicad_pcb`) : '';
    it.skipIf(!root || !fs.existsSync(file))(b, async () => {
      const pro = file.replace(/\.kicad_pcb$/, '.kicad_pro');
      const { k, o, rows } = await compare(parse(fs.readFileSync(file, 'utf8')), fs.existsSync(pro) ? JSON.parse(fs.readFileSync(pro, 'utf8')) : undefined, answers[b]!);
      // 整塊板 < 0.1%（PLAN 驗收）；10 mm² 以上的 zone 各自 < 0.5%（小 zone 與淚滴的殘差記在 KICAD10_STATUS）
      expect(Math.abs(o - k) / k).toBeLessThan(1e-3);
      const bad = rows.filter((r) => r.k >= 10 && Math.abs(r.o - r.k) > 5e-3 * r.k).map(fmt);
      expect(bad).toEqual([]);
    });
  }
});

describe('zone fill: writing back', () => {
  it('applyZoneFills writes filled_polygon like KiCad (lab3) and unfillZone removes it', async () => {
    const root = parse(fs.readFileSync(path.join(FIX, 'lab3.kicad_pcb'), 'utf8'));
    const pro = JSON.parse(fs.readFileSync(path.join(FIX, 'lab3.kicad_pro'), 'utf8'));
    const kicad = parse(fs.readFileSync(path.join(FIX, 'lab3.filled.kicad_pcb'), 'utf8'));
    const fills = await fillZones(root, zoneFillProject(pro));
    applyZoneFills(fills);
    const geom = await createGeom({ precision: 6 });
    const polys = (z: SList): Path[] =>
      z.children('filled_polygon').map((f) => f.child('pts')!.children('xy').map((p) => ({ x: p.argNum(0)!, y: p.argNum(1)! })));
    const ours = zoneNodes(root);
    const theirs = zoneNodes(kicad);
    expect(ours).toHaveLength(theirs.length);
    ours.forEach((z, i) => {
      const a = polys(z);
      const b = polys(theirs[i]!);
      expect(a.length).toBe(b.length);
      expect(z.child('fill')?.argText(0)).toBe('yes');
      // 與 KiCad 的 filled_polygon 幾乎重合（XOR 面積 < 0.01%）
      const area = Math.abs(geom.area(geom.union(b, [], 'nonzero')));
      expect(Math.abs(geom.area(geom.xor(a, b, 'nonzero')))).toBeLessThan(1e-4 * area);
    });
    // 寫回的文字可以再讀回來
    expect(zoneNodes(parse(serialize(root))).map((z) => z.children('filled_polygon').length)).toEqual(ours.map((z) => z.children('filled_polygon').length));
    for (const z of ours) unfillZone(z);
    for (const z of ours) {
      expect(z.children('filled_polygon')).toEqual([]);
      expect(z.child('fill')?.argText(0)).not.toBe('yes');
    }
  });

  it('fracture joins holes into one outline of the same area', async () => {
    const doc = BoardDoc.create({ copperLayers: 2 });
    doc.addZone({ net: 'GND', layers: ['F.Cu'], priority: 0, outline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    doc.addVia({ at: { x: 10, y: 10 }, size: 1, drill: 0.5, net: 'VCC' });
    doc.addVia({ at: { x: 5, y: 5 }, size: 1, drill: 0.5, net: 'GND' });
    const fills = await fillZones(doc.root, zoneFillProject());
    expect(fills).toHaveLength(1);
    const layer = fills[0]!.layers[0]!;
    expect(layer.polys).toHaveLength(1);
    // 不同網路的過孔挖一個洞（半徑 0.5 + 間距 0.5，以弧誤差 0.005 近似）；同網路的過孔不挖
    expect(layer.polys[0]!.holes).toHaveLength(1);
    expect(layer.area).toBeGreaterThan(400 - Math.PI * 1.01 * 1.01);
    expect(layer.area).toBeLessThan(400 - Math.PI * 0.99 * 0.99);
    const ring = fracture(layer.polys[0]!);
    let s = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j]!.x * ring[i]!.y - ring[i]!.x * ring[j]!.y;
    expect(Math.abs(s / 2)).toBeCloseTo(layer.area, 3);
  });
});
