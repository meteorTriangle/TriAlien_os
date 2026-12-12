// Phase 16 驗收（16-N）：在 KiCad 範例板上把一些網路的走線拿掉，用互動佈線工具照原本的轉角佈回去（testing/reroute.ts），
// 覆銅重填後 DRC 要和原板一樣（沒有新的違規、沒有沒接上的），每次移動游標的佈線計算 p95 < 50 ms。Walk around 的八角形比 DRC
// 保守，到不了原本轉角的點改用 Highlight collisions 放（沒有碰撞才放，見 reroute.ts 的 fallbacks）。三個案例：
// · dense：video 的兩顆 160 腳 QFP（U10、U11）周圍的兩焊盤網路（4 層、過孔換層）；
// · escape：cm5_minima 的 CM5 連接器（Module301／302，0.4 mm 間距）逃逸到 In2.Cu 等內層再出來的網路；
// · diff：cm5_minima 的 MIPI DPHY 五對差分對（6 開始、過孔對、接進 0.4 mm 的連接器）。
// 另外在 cm5_minima 上調校（單線、差分對、延遲目標）：變長、DRC 和原板一樣（蛇形不碰到旁邊的東西）、每次移動 p95 < 50 ms。
// 語料在 KICAD_CORPUS（預設 ~/kicad-corpus）；沒有時略過。N16_OUT=<目錄> 時把佈好的板子寫出來（給 kicad-cli 與瀏覽器）。
import { describe, expect, it } from 'vitest';
import { extractBoard, parse, serialize, type SList, type Track } from '@webos/eda-core';
import { corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import { applyZoneFills, drcToKicadJson, fillZones, runDrc, zoneFillProject, type KicadDrcJson } from '@webos/pcb-core';
import { DEFAULT_ROUTER_SETTINGS } from './route-tool';
import { RouteReplay } from './testing/route-replay';
import { netPath, pairPath, reroute, rerouteDiff, stripNets, tuneNets, withTuningProfile, type NetPath, type PairPath, type RerouteResult } from './testing/reroute';

const ROOT = corpusRoot();
const board = (rel: string): { text: string; project: unknown } | null => {
  const f = ROOT ? path.join(ROOT, 'demos', rel) : '';
  if (!ROOT || !fs.existsSync(`${f}.kicad_pcb`)) return null;
  return { text: fs.readFileSync(`${f}.kicad_pcb`, 'utf8'), project: JSON.parse(fs.readFileSync(`${f}.kicad_pro`, 'utf8')) as unknown };
};

/** 覆銅重填後的 DRC（kicad-cli 的 --refill-zones；原板與佈好的板子用同一套填充比）。 */
async function drc(root: SList, project: unknown): Promise<KicadDrcJson> {
  applyZoneFills(await fillZones(root, zoneFillProject(project)));
  return drcToKicadJson(await runDrc(root, { project }));
}

/** 每種違規的數量（含沒接上的）。 */
function counts(j: KicadDrcJson): Record<string, number> {
  const m: Record<string, number> = {};
  for (const v of [...j.violations, ...j.unconnected_items]) m[v.type] = (m[v.type] ?? 0) + 1;
  return m;
}

/** 牽涉到這些網路的違規（描述裡的 [網路]）。 */
function involving(j: KicadDrcJson, nets: ReadonlySet<string>): string[] {
  return [...j.violations, ...j.unconnected_items].filter((v) => v.items.some((i) => [...nets].some((n) => i.description.includes(`[${n}]`)))).map((v) => `${v.type}: ${v.description} ${v.items.map((i) => i.description).join(' | ')}`);
}

function stats(xs: number[]): { n: number; median: number; p95: number; max: number } {
  const all = [...xs].sort((a, b) => a - b);
  return { n: all.length, median: all[all.length >> 1] ?? 0, p95: all[Math.floor(all.length * 0.95)] ?? 0, max: all[all.length - 1] ?? 0 };
}

const lengthOf = (root: SList, net: string): number => extractBoard(root).tracks.filter((t) => t.net === net).reduce((s, t) => s + Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y), 0);

/** 兩塊板子上這個網路的走線逐段比對，回傳對不上的段（a 有 b 沒有記 -，反之記 +）。 */
function trackDiff(a: ReturnType<typeof extractBoard>, b: ReturnType<typeof extractBoard>, net: string): string[] {
  const near = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y) < 3e-6;
  const fmt = (t: Track) => `${t.layer} ${t.start.x},${t.start.y} ${t.end.x},${t.end.y}`;
  const rest = b.tracks.filter((t) => t.net === net);
  const out: string[] = [];
  for (const t of a.tracks.filter((t) => t.net === net)) {
    const i = rest.findIndex((u) => u.layer === t.layer && ((near(u.start, t.start) && near(u.end, t.end)) || (near(u.start, t.end) && near(u.end, t.start))));
    if (i < 0) out.push(`- ${fmt(t)}`);
    else rest.splice(i, 1);
  }
  return [...out, ...rest.map((t) => `+ ${fmt(t)}`)];
}

async function accept(name: string, b: { text: string; project: unknown }, nets: Set<string>, route: (stripped: string) => { root: SList; results: RerouteResult[] }): Promise<void> {
  const { root, results } = route(stripNets(b.text, nets));
  if (process.env.N16_OUT) fs.writeFileSync(path.join(process.env.N16_OUT, `${name}.kicad_pcb`), serialize(root));
  expect(results.filter((r) => !r.finished).map((r) => r.net), '沒佈完的').toEqual([]);
  const before = await drc(parse(b.text), b.project);
  const after = await drc(root, b.project);
  expect(involving(after, nets), '牽涉到重佈網路的違規').toEqual(involving(before, nets));
  expect(counts(after)).toEqual(counts(before));
  const s = stats(results.flatMap((r) => r.moves));
  const c = stats(results.flatMap((r) => r.clicks));
  const fb = results.flatMap((r) => r.fallbacks.map((f) => `${r.net} @ ${f}`));
  console.log(
    `${name}: ${results.length} 條、${s.n} 次移動，佈線計算 median ${s.median.toFixed(1)} ms、p95 ${s.p95.toFixed(1)} ms、max ${s.max.toFixed(1)} ms；` +
      `${c.n} 次點擊 median ${c.median.toFixed(1)} ms、p95 ${c.p95.toFixed(1)} ms、max ${c.max.toFixed(1)} ms；改用 Highlight collisions 放的點 ${fb.length ? fb.join('、') : '無'}`,
  );
  expect(s.p95).toBeLessThan(50);
}

describe.skipIf(!ROOT)('16-N 驗收：在範例板上重佈', () => {
  it('dense：video 的 QFP（U10、U11）周圍', async () => {
    const b = board('video/video');
    if (!b) return;
    const sh = extractBoard(parse(b.text));
    const touch = new Set(sh.footprints.filter((f) => f.reference === 'U10' || f.reference === 'U11').flatMap((f) => f.pads.map((p) => p.net).filter((n): n is string => !!n)));
    const paths = [...touch].sort().map((n) => netPath(sh, n)).filter((p): p is NetPath => typeof p !== 'string');
    expect(paths.length).toBeGreaterThanOrEqual(20);
    const nets = new Set(paths.map((p) => p.net));
    await accept('dense', b, nets, (stripped) => {
      const { replay, results } = reroute(stripped, b.project, paths);
      return { root: replay.root, results };
    });
  }, 600_000);

  it('escape：cm5_minima 的 CM5 連接器逃逸到內層', async () => {
    const b = board('cm5_minima/CM5_MINIMA_3');
    if (!b) return;
    const sh = extractBoard(parse(b.text));
    const mod = new Set(sh.footprints.filter((f) => f.reference.startsWith('Module30')).flatMap((f) => f.pads.map((p) => p.net).filter((n): n is string => !!n)));
    const paths = [...mod]
      .filter((n) => !/_[PN]$/.test(n))
      .sort()
      .map((n) => netPath(sh, n))
      .filter((p): p is NetPath => typeof p !== 'string' && p.points.some((x) => x.via));
    expect(paths.length).toBeGreaterThanOrEqual(15);
    expect(paths.some((p) => p.points.some((x) => x.via && /^In/.test(x.via.to)))).toBe(true);
    await accept('escape', b, new Set(paths.map((p) => p.net)), (stripped) => {
      const { replay, results } = reroute(stripped, b.project, paths);
      return { root: replay.root, results };
    });
  }, 600_000);

  it('diff：cm5_minima 的 DPHY 五對差分對（長度和原本的相同）', async () => {
    const b = board('cm5_minima/CM5_MINIMA_3');
    if (!b) return;
    const sh = extractBoard(parse(b.text));
    const pairs = ['D0', 'D1', 'D2', 'D3', 'C'].map((k) => pairPath(sh, `/CM5/DPHY0_P.${k}_P`, `/CM5/DPHY0_P.${k}_N`, 'J802')).filter((p): p is PairPath => typeof p !== 'string');
    expect(pairs.length).toBe(5);
    const nets = new Set(pairs.flatMap((p) => [p.p.net, p.n.net]));
    let out: SList | null = null;
    await accept('diff', b, nets, (stripped) => {
      const r = new RouteReplay(stripped, b.project, { ...DEFAULT_ROUTER_SETTINGS });
      r.snap = false;
      const results = rerouteDiff(r, pairs);
      out = r.root;
      return { root: r.root, results };
    });
    for (const p of pairs) for (const x of [p.p, p.n]) expect(lengthOf(out!, x.net)).toBeCloseTo(x.length, 3);
    // 逐段和原板相同（端點不分方向、容許 3 nm）：轉角不多分一段、過孔前不留 1 nm 的小段
    for (const net of nets) expect(trackDiff(extractBoard(parse(b.text)), extractBoard(out!), net), net).toEqual([]);
  }, 600_000);

  it('tune：cm5_minima 上的單線、差分對與延遲目標調校', async () => {
    const b = board('cm5_minima/CM5_MINIMA_3');
    if (!b) return;
    const sh = extractBoard(parse(b.text));
    const project = withTuningProfile(b.project, sh.copperLayers);
    const len = (n: string): number => sh.tracks.filter((t) => t.net === n).reduce((s, t) => s + Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y), 0);
    const r = new RouteReplay(b.text, project, { ...DEFAULT_ROUTER_SETTINGS });
    r.snap = false;
    // 延遲目標放最後（單線的設定會留著 Target Delay）；CC1、CAM_GPIO1 旁邊太擠放不下（振幅上限比最小振幅小），不放蛇形
    const res = tuneNets(r, [
      { net: '/CC2', key: '7', target: +(len('/CC2') + 2).toFixed(1) },
      { net: '/CM5/CAM_GPIO0', key: '7', target: +(len('/CM5/CAM_GPIO0') + 2).toFixed(1) },
      { net: '/CC1', key: '7', target: +(len('/CC1') + 2).toFixed(1) },
      { net: '/CM5/DPHY0_P.D3_P', key: '8', target: +(len('/CM5/DPHY0_P.D3_P') + 1.5).toFixed(1) },
      { net: '/CM5/DPHY0_P.C_P', key: '8', target: +(len('/CM5/DPHY0_P.C_P') + 1.5).toFixed(1) },
      { net: '/CM5/MISO_GPIO19', key: '7', target: Math.round(len('/CM5/MISO_GPIO19') * 6.3 + 15), delay: true },
    ]);
    const grew = res.filter((x) => x.after > x.before + 0.5).map((x) => x.net);
    expect(grew).toEqual(['/CC2', '/CM5/CAM_GPIO0', '/CM5/DPHY0_P.D3_P', '/CM5/DPHY0_P.C_P', '/CM5/MISO_GPIO19']);
    const nets = new Set(res.flatMap((x) => (x.net.endsWith('_P') ? [x.net, `${x.net.slice(0, -1)}N`] : [x.net])));
    const before = await drc(parse(b.text), project);
    const after = await drc(r.root, project);
    expect(involving(after, nets), '牽涉到調校網路的違規').toEqual(involving(before, nets));
    expect(counts(after)).toEqual(counts(before));
    const s = stats(res.flatMap((x) => x.moves));
    console.log(`tune: ${res.length} 條、${s.n} 次移動，調校計算 median ${s.median.toFixed(1)} ms、p95 ${s.p95.toFixed(1)} ms、max ${s.max.toFixed(1)} ms；變長 ${grew.length} 條`);
    expect(s.p95).toBeLessThan(50);
  }, 600_000);
});
