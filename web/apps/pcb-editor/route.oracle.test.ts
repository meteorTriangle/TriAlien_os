// 手動佈線（15-I，D15-33）和 KiCad 10.0.8 的比對：rec-pcb52／53／54 在 routedemo 板上用 X、滑鼠軌跡、點擊、雙擊、Esc、V、
// PgDn、Backspace、Place Vias 操作後存出的檔（packages/pcb-core/fixtures/route/<實驗>.kicad_pcb）；16-A 起的錄製
// （rec-pcb56 的 Highlight collisions）存成 <前綴><實驗>.kicad_pcb。
// 實驗的步驟直接從錄製腳本讀出來，用 testing/route-replay.ts 在 KiCad 存過的未修改板（base.kicad_pcb）上重播，
// 比較板上的走線與過孔（uuid 不比，順序不比：KiCad 依 uuid 排）。
import { describe, expect, it } from 'vitest';
import { fs, path } from '@webos/eda-core/testing/env';
import { expectedItems, matchItems, matchItemsLoose, recordedRuns, RouteReplay, ROUTE_FIXTURES, routedItems, tuningItems } from './testing/route-replay';
import { nextLayerPair, readLayerPairPresets, writeLayerPairPresets } from './layer-pair';
import { BoardDoc, parse } from '@webos/eda-core';
import { cleanupPlan, cleanupOptionsFrom } from './track-cleanup';
import { fmtArea, trackStats, tracksArea, tracksLength } from './copper-area';
import { defaultStackup } from '@webos/pcb-core';

/** 不能重播或不比的實驗。 */
const SKIP: Record<string, string> = {
  x2t: 'KiCad 留下三段 (93,96)→(95.5,96)→(99.5,100)→(110,100)，我們是兩段先直；規則還不清楚（rec-pcb60，D16-2）',
  x2hl: 'Highlight collisions 時 KiCad 先斜（先往下再往右的軌跡），我們從焊盤出發不看軌跡、先直（rec-pcb60，D16-2）',
  rats: '移動封裝，不是佈線（瀏覽器實測）',
  settings: '只開設定對話框',
  m90: 'KiCad 那次沒有存到檔（存檔時 Ctrl+S 沒有作用，畫面上走線已經放下），同樣的結果見 m90p／keep',
  a45: 'KiCad 一邊滑一邊算的弧：起點留一段 0.047 mm 的連接線、弧的切線長 3.953（我們 4，cyc 先滑到終點再換模式時 KiCad 也是 4），D16-3',
  a45p: '同 a45（/ 在弧形模式沒有作用）',
  a45b: '同 a45：起點的 0.047 mm 連接線',
  a90b: '同 a45：先垂直時起點留一段 0.033 mm 的連接線、整條往右偏 0.0005',
  acl: '點擊後再滑：KiCad 先留下 1 mm 的水平段（第一步游標的位置），之後的弧從那裡開始（我們從點擊處開始），D16-3',
  sstop: 'P3 被推到焊盤 Y：KiCad 從 (97.8,99.303) 斜到 98.6 再斜回 97.7（來源不明），我們沿焊盤外擴的矩形繞（間距一樣），D16-9',
  sv100: '沒有網路的線頭吸到 Q 的端點 (99,95.5) 推它：KiCad 把 Q 的端點移到 (99.284,95.402)、八角形大 0.002，我們推擠時線的端點固定不動，結果不同，D16-9',
  sv105: '同 sv100（線頭經過 Q 的端點），D16-9',
};

/** 錄製腳本與 KiCad 存檔的檔名前綴。 */
const SCRIPTS: [string, string, number?][] = [
  ['rec-pcb52.sh', ''],
  ['rec-pcb53.sh', ''],
  ['rec-pcb54.sh', ''],
  ['rec-pcb56.sh', 'pcb56-'],
  ['rec-pcb57.sh', 'pcb57-'],
  ['rec-pcb58.sh', 'pcb58-'],
  ['rec-pcb59.sh', 'pcb59-'],
  ['rec-pcb60.sh', 'pcb60-'],
  ['rec-pcb61.sh', 'pcb61-'],
  ['rec-pcb62.sh', 'pcb62-'],
  ['rec-pcb63.sh', 'pcb63-'],
  ['rec-pcb64.sh', 'pcb64-'],
  ['rec-pcb65.sh', 'pcb65-'],
  ['rec-pcb67.sh', 'pcb67-'],
  ['rec-pcb68.sh', 'pcb68-'],
  // 推擠（16-I）：KiCad 的八角形頂點是整數 nm 算的（斜的段還要取整縮放），斜邊的頂點和我們差 1～3 nm（D16-9）
  ['rec-pcb69.sh', 'pcb69-', 4e-6],
  ['rec-pcb70.sh', 'pcb70-', 4e-6],
  // 差分對（16-J）：KiCad 的出焊盤、直接收的點有 1 nm 的取整（D16-10）
  ['rec-pcb71.sh', 'pcb71-', 2e-6],
  ['rec-pcb72.sh', 'pcb72-', 2e-6],
];

/** KiCad 也沒有放下任何東西的實驗（只看對話框、選單，或 Esc 取消）：比對我們同樣是空的。 */
const EMPTY = new Set(['qdlg', 'ctxr', 'ctxi', 'qpow', 'qidle', ...'pairdlg plusi preset presetlbl sel1 selb seli sel selm selpos shiftv sixopen rsfp rsrat rsnone rsendfp ctrle0 fin3 unfp dhl dctx dnone dnodp dcust'.split(' ')]);

describe('手動佈線與 KiCad 10.0.8 的存檔相同（照錄製腳本的步驟重播）', () => {
  for (const [script, prefix, tol] of SCRIPTS) {
    for (const run of recordedRuns(script)) {
      if (SKIP[run.name]) {
        it.skip(`${run.name}：${SKIP[run.name]}`, () => undefined);
        continue;
      }
      it(`${script} ${run.name}`, () => {
        const want = expectedItems(`${prefix}${run.name}.kicad_pcb`);
        if (!EMPTY.has(run.name)) expect(want.length).toBeGreaterThan(0);
        // 數字容許 1 nm（弧的中點取整，rec-pcb61 apad）
        expect(matchItems(routedItems(RouteReplay.forRun(run).run(run.steps).root), want, tol)).toEqual(want);
      });
    }
  }

  it('每支腳本的實驗都讀到了', () => {
    expect(SCRIPTS.map(([s]) => recordedRuns(s).length)).toEqual([13, 11, 7, 5, 6, 7, 3, 8, 18, 27, 41, 20, 30, 24, 4, 9, 6, 14, 7]);
  });
});

// 調長（16-K，rec-pcb73／74／75）：KiCad 量弧長時每個弧多算約 1e-5，振幅比我們小 2～4e-5、蛇形之間還差 10～25 nm
// （D16-11），走線比對容許 6e-5、不靠排序；tuning pattern 的欄位也比（last_tuning_length 容許 1e-3）。
const TUNE_SCRIPTS: [string, string][] = [
  ['rec-pcb73.sh', 'pcb73-'],
  ['rec-pcb74.sh', 'pcb74-'],
  ['rec-pcb75.sh', 'pcb75-'],
];

describe('調長與 KiCad 10.0.8 的存檔相同（16-K，照錄製腳本的步驟重播）', () => {
  for (const [script, prefix] of TUNE_SCRIPTS) {
    for (const run of recordedRuns(script)) {
      it(`${script} ${run.name}`, () => {
        const file = `${prefix}${run.name}.kicad_pcb`;
        const want = expectedItems(file);
        const s = RouteReplay.forRun(run).run(run.steps);
        expect(matchItemsLoose(routedItems(s.root), want, 6e-5)).toEqual(want);
        const wantT = tuningItems(parse(fs.readFileSync(path.join(ROUTE_FIXTURES, file), 'utf8')));
        expect(matchItemsLoose(tuningItems(s.root), wantT, 6e-5, 1e-3)).toEqual(wantT);
      });
    }
  }

  it('每支腳本的實驗都讀到了', () => {
    expect(TUNE_SCRIPTS.map(([s]) => recordedRuns(s).length)).toEqual([3, 10, 9]);
  });
});

const PAIR_TUNE_SCRIPTS: [string, string][] = [
  ['rec-pcb76.sh', 'pcb76-'],
  ['rec-pcb77.sh', 'pcb77-'],
  ['rec-pcb78.sh', 'pcb78-'],
];
// rec-pcb78 skw：M_N 線寬改 0.3 的偏移調校，KiCad 的結果看不出規則，不比；rec-pcb77 dpm 另外比（docs/DECISIONS.md D16-12）
const PAIR_TUNE_SKIP = new Set(['rec-pcb78.sh skw', 'rec-pcb77.sh dpm']);
/** 走線、弧的所有 y 座標。 */
const ysOf = (item: string): number[] => [...item.matchAll(/\((?:start|mid|end) [-\d.]+ ([-\d.]+)\)/g)].map((m) => Number(m[1]));

describe('差分對長度與偏移調校與 KiCad 10.0.8 的存檔相同（16-L，照錄製腳本的步驟重播）', () => {
  for (const [script, prefix] of PAIR_TUNE_SCRIPTS) {
    for (const run of recordedRuns(script)) {
      if (PAIR_TUNE_SKIP.has(`${script} ${run.name}`)) continue;
      it(`${script} ${run.name}`, () => {
        const file = `${prefix}${run.name}.kicad_pcb`;
        const want = expectedItems(file);
        const s = RouteReplay.forRun(run).run(run.steps);
        expect(matchItemsLoose(routedItems(s.root), want, 6e-5)).toEqual(want);
        const wantT = tuningItems(parse(fs.readFileSync(path.join(ROUTE_FIXTURES, file), 'utf8')));
        expect(matchItemsLoose(tuningItems(s.root), wantT, 6e-5, 1e-3)).toEqual(wantT);
      });
    }
  }

  it('rec-pcb77.sh dpm：往板框那側停在 0.65、個數與 tuning pattern 相同；另一側的振幅 KiCad 每個不一樣（我們一樣），不比', () => {
    const run = recordedRuns('rec-pcb77.sh').find((r) => r.name === 'dpm')!;
    const want = expectedItems('pcb77-dpm.kicad_pcb');
    const s = RouteReplay.forRun(run).run(run.steps);
    const got = routedItems(s.root);
    expect(got.length).toBe(want.length);
    // M_P 在 y 110.275：碰到上面那側（y < 110.275）的段是振幅不一樣的地方
    const lower = (xs: string[]): string[] => xs.filter((x) => ysOf(x).every((y) => y >= 110.275 - 1e-9));
    expect(lower(want).length).toBeGreaterThan(20);
    expect(matchItemsLoose(lower(got), lower(want), 6e-5)).toEqual(lower(want));
    const wantT = tuningItems(parse(fs.readFileSync(path.join(ROUTE_FIXTURES, 'pcb77-dpm.kicad_pcb'), 'utf8')));
    expect(matchItemsLoose(tuningItems(s.root), wantT, 6e-5, 1e-3)).toEqual(wantT);
  });

  it('rec-pcb76.sh dpl1：8 在不是差分對的線上不提亮、沒有小框，點了也不開始；在 K_P 上兩條都亮', () => {
    const run = recordedRuns('rec-pcb76.sh').find((r) => r.name === 'dpl1')!;
    const s = RouteReplay.forRun(run).run(['move 95 93.5', 'key 8', 'move 95 94']);
    expect(s.tune.hover).toBeNull();
    expect(s.tune.nets()).toEqual([]);
    s.run(['click 95 94']);
    expect(s.tune.tuning).toBe(false);
    s.run(['move 97 106.775']);
    expect(s.tune.nets().sort()).toEqual(['K_N', 'K_P']);
  });

  it('每支腳本的實驗都讀到了', () => {
    expect(PAIR_TUNE_SCRIPTS.map(([s]) => recordedRuns(s).length)).toEqual([5, 13, 5]);
  });
});

// 時域調校（16-M，rec-pcb80）：設定檔 FAST（F.Cu 7 ps/mm）指定給 Default，Ctrl+L 選 Target Delay；存檔多了 is_time_domain、
// target_delay（∓0.1 ps），target_length 是換算後的長度（目前長度＋trunc((目標−目前延遲)/7 ps/mm)，nm）。ni／niv 只看網路檢查器。
const TIME_RUNS = ['t7', 't7s', 'k8', 'm9'];
describe('時域調校與 KiCad 10.0.8 的存檔相同（16-M，照錄製腳本的步驟重播）', () => {
  for (const run of recordedRuns('rec-pcb80.sh').filter((r) => TIME_RUNS.includes(r.name))) {
    it(`rec-pcb80.sh ${run.name}`, () => {
      const file = `pcb80-${run.name}.kicad_pcb`;
      const want = expectedItems(file);
      const s = RouteReplay.forRun(run).run(run.steps);
      expect(matchItemsLoose(routedItems(s.root), want, 6e-5)).toEqual(want);
      const wantT = tuningItems(parse(fs.readFileSync(path.join(ROUTE_FIXTURES, file), 'utf8')));
      expect(matchItemsLoose(tuningItems(s.root), wantT, 6e-5, 1e-3)).toEqual(wantT);
    });
  }

  it('t7：游標下、拉蛇形中的小框是延遲（current delay，ps；min／max 是目標 ∓ 0.1）', () => {
    const run = recordedRuns('rec-pcb80.sh').find((r) => r.name === 't7')!;
    const s = RouteReplay.forRun(run).run(['move 95 94', 'key 7', 'td 200 519', 'move 95 94']);
    expect(s.tune.popup()).toEqual({ label: 'current delay', length: 140, min: 199.9, max: 200.1, unit: 'ps' });
    s.run(['tc 95 94', 'glide 95 94 110 94']);
    const p = s.tune.popup()!;
    expect(p.label).toBe('current delay');
    expect(Math.abs(p.length - 200)).toBeLessThan(0.1);
  });

  it('每個實驗都讀到了', () => {
    expect(recordedRuns('rec-pcb80.sh').map((r) => r.name)).toEqual(['ni', 't7', 't7s', 'k8', 'm9', 'niv']);
  });
});

const base = (): string => fs.readFileSync(path.join(ROUTE_FIXTURES, 'base.kicad_pcb'), 'utf8');
const rules = (): unknown => JSON.parse(fs.readFileSync(path.join(ROUTE_FIXTURES, 'rules.kicad_pro'), 'utf8'));
const sim = (o: { rules?: boolean } = {}): RouteReplay => new RouteReplay(base(), o.rules ? rules() : {});

const obst = (): RouteReplay =>
  new RouteReplay(
    fs.readFileSync(path.join(ROUTE_FIXTURES, 'base-obst.kicad_pcb'), 'utf8'),
    JSON.parse(fs.readFileSync(path.join(ROUTE_FIXTURES, 'rules-obst.kicad_pro'), 'utf8')),
  );
const hits = (s: RouteReplay): string[] => s.tool.collisions.map((c) => `${c.obstacle.okind}:${c.obstacle.net}:${c.need}`);

describe('碰撞（16-A，rec-pcb56）', () => {
  it('穿過 P1：標示它、要求 Power 的 0.3；Min Clearance 仍是自己的類別（hlpad-mid）', () => {
    const s = obst().run(["mode 'Highlight collisions'", 'start 92.5 93', 'glide 92.5 93 103.5 93']);
    expect(hits(s)).toEqual(['pad:X1:0.3']);
    expect(s.tool.message()).toEqual([
      ['Routing Track: A', 'Resolved Netclass: Default'],
      ['Corner Style', '45-degree'],
      ['Mode', 'Highlight collisions'],
      ['Track Width: 0.2000 mm', "(from netclass 'Default')"],
      ['Min Clearance: 0.2000 mm', "(from netclass 'Default')"],
    ]);
    const pv = s.tool.preview()!;
    expect(pv.hits.map((h) => [h.pieces.length, h.need])).toEqual([[1, 0.3]]);
    // 點擊不固定，線頭還在（hlpad-click）
    s.run(['click 103.5 93']);
    expect(s.tool.routing).toBe(true);
    expect(s.tool.placed).toEqual([]);
  });

  it('走線：穿過 Y、往 Z 的過孔靠近時 Y 仍標示（hltrk-mid、hltrk-via）', () => {
    const s = obst().run(["mode 'Highlight collisions'", 'start 92.5 108', 'glide 92.5 108 101.5 108']);
    expect(hits(s)).toEqual(['track:Y:0.2']);
    s.run(['click 101.5 108', 'glide 101.5 108 105 108']);
    expect(hits(s)).toEqual(['track:Y:0.2']);
  });

  it('在焊盤之間的間隙：沒有碰撞，點擊會固定（hlnear-in）', () => {
    const s = obst().run(["mode 'Highlight collisions'", 'start 92.5 102', 'glide 92.5 102 101 102', 'glide 101 102 101.5 102']);
    expect(hits(s)).toEqual([]);
  });

  it('Allow DRC violations：照樣標示，點擊放下（hlallow-mid）', () => {
    const s = obst().run(["mode 'Highlight collisions' 'Allow DRC violations'", 'start 92.5 93', 'glide 92.5 93 103.5 93']);
    expect(hits(s)).toEqual(['pad:X1:0.3']);
    s.run(['click 103.5 93']);
    expect(s.tool.placed.length).toBe(1);
  });

  it('Free angle mode：一條直線到游標，Corner Style 是 Free-angle（hlfree-mid）', () => {
    const s = obst().run(["mode 'Highlight collisions' 'Free angle mode'", 'start 92.5 93', 'glide 92.5 93 97 91.5']);
    expect(s.tool.preview()!.head).toEqual([
      { x: 92.5, y: 93 },
      { x: 97, y: 91.5 },
    ]);
    expect(s.tool.message()[1]).toEqual(['Corner Style', 'Free-angle']);
  });

  it('Shove：線頭先繞過焊盤（固定物不推），沒有碰撞、可以放（16-I）', () => {
    const s = obst().run(["mode 'Shove'", 'start 92.5 93', 'glide 92.5 93 103.5 93']);
    expect(pts(s)).toEqual([[92.5, 93], [93.7, 91.8], [102.9971, 91.8], [103.7, 92.5029], [103.7, 93]]);
    expect(hits(s)).toEqual([]);
    expect(s.tool.lastShove?.ok).toBe(true);
    expect(s.tool.message()[2]).toEqual(['Mode', 'Shove']);
    s.run(['click 103.5 93']);
    expect(s.tool.placed.length).toBe(4);
  });
});

const pts = (s: RouteReplay): number[][] => s.tool.preview()!.head.map((p) => [+p.x.toFixed(4), +p.y.toFixed(4)]);

describe('Walk around（16-B4，rec-pcb57、58）', () => {
  it('線頭即時繞過 P1、沒有碰撞；點擊固定三段（wpad）', () => {
    const s = obst().run(['start 92.5 93', 'glide 92.5 93 106 93']);
    expect(pts(s)).toEqual([[92.5, 93], [93.7, 91.8], [104.8, 91.8], [106, 93]]);
    expect(hits(s)).toEqual([]);
    expect(s.tool.blocked).toBe(false);
    expect(s.tool.message()[2]).toEqual(['Mode', 'Walk around']);
    s.run(['click 106 93']);
    expect(s.tool.placed.length).toBe(3);
    expect(s.tool.routing).toBe(true);
  });

  it('游標在 P1 裡：線頭停在前面，點擊固定到那裡（wpadin）', () => {
    const s = obst().run(['start 92.5 93', 'glide 92.5 93 102.5 93']);
    expect(pts(s)).toEqual([[92.5, 93], [101.3, 93]]);
    expect(s.tool.blocked).toBe(true);
    s.run(['click 102.5 93']);
    expect(s.tool.placed.length).toBe(1);
  });

  it('移動一次的耗時記在 lastWalkMs', () => {
    const s = obst().run(['start 92.5 102', 'glide 92.5 102 106 102']);
    expect(s.tool.lastWalkMs).toBeGreaterThan(0);
    expect(s.tool.lastWalkMs).toBeLessThan(50);
  });
});

describe('轉角模式（16-C，rec-pcb61）', () => {
  it('訊息面板的 Corner Style 跟著模式；選取工具時按鍵沒有作用（pre）', () => {
    const s = sim().run(['key ctrl+alt+w', 'start 96 106', 'glide 96 106 104 110']);
    expect(s.tool.message()[1]).toEqual(['Corner Style', '45-degree']);
    s.run(['key ctrl+shift+w']);
    expect(s.tool.message()[1]).toEqual(['Corner Style', '45-degree rounded']);
    s.run(['key alt+w']);
    expect(s.tool.message()[1]).toEqual(['Corner Style', '90-degree rounded']);
    s.run(['key ctrl+slash']);
    expect(s.tool.message()[1]).toEqual(['Corner Style', '45-degree']);
  });

  it('弧形模式的線頭：畫出來是弧上的點，終點是游標；/ 沒有作用（a45p）', () => {
    const s = sim().run(['start 96 106', 'key ctrl+shift+w', 'glide 96 106 104 110']);
    const before = s.tool.preview()!.head;
    expect(before.length).toBeGreaterThan(5);
    expect(before[before.length - 1]).toEqual({ x: 104, y: 110 });
    s.run(['key slash']);
    expect(s.tool.preview()!.head).toEqual(before);
  });

  it('90° 繞不過去時沒有線頭、點擊不放（w90）；弧 45 繞過 P1 不整理、不加弧（warc）', () => {
    const s = obst().run(['start 92.5 93', 'key ctrl+alt+w', 'glide 92.5 93 106 93']);
    expect(s.tool.preview()!.head).toEqual([{ x: 92.5, y: 93 }]);
    expect(s.tool.blocked).toBe(true);
    s.run(['click 106 93']);
    expect(s.tool.placed).toEqual([]);
    const a = obst().run(['start 92.5 93', 'key ctrl+shift+w', 'glide 92.5 93 106 93']);
    expect(pts(a)).toEqual([[92.5, 93], [101.3, 93], [101.3, 92.5029], [102.0029, 91.8], [102.9971, 91.8], [103.7, 92.5029], [103.7, 93], [106, 93]]);
  });
});

describe('佈線狀態', () => {
  it('背面焊盤開始時換到 B.Cu（rec-pcb54 bk-mid）', () => {
    const s = sim().run(['start 106 107']);
    expect(s.active).toBe('B.Cu');
  });

  it('V 之後點擊才換層，PgDn 立刻換（rec-pcb52 x6-via、rec-pcb54 vw-after、pg-pgdn）', () => {
    const s = sim().run(['start 93 98', 'glide 93 98 100 98', 'key v']);
    expect(s.active).toBe('F.Cu');
    s.run(['click 100 98']);
    expect(s.active).toBe('B.Cu');
    const t = sim().run(['start 93 100', 'glide 93 100 99 100', 'key Next']);
    expect(t.active).toBe('B.Cu');
  });

  it('訊息面板（rec-pcb52 x1-mid、rec-pcb53 f1-end、rec-pcb54 pw-mid、tw-mid、mid-mid）', () => {
    const s = sim().run(['start 93 94', 'glide 93 94 101 94']);
    expect(s.tool.message()).toEqual([
      ['Routing Track: N1', 'Resolved Netclass: Default'],
      ['Corner Style', '45-degree'],
      ['Mode', 'Walk around'],
      ['Track Width: 0.2000 mm', "(from netclass 'Default')"],
      ['Min Clearance: 0.2000 mm', '(from )'],
    ]);
    const f = sim().run(['start 96 106', 'glide 96 106 104 110']);
    expect(f.tool.message()[0]).toEqual(['Routing Track: ', 'Resolved Netclass: Default']);
    expect(f.tool.message()[4]).toEqual(['Min Clearance: 0.0000 mm', '(from board minimum clearance)']);
    const p = sim({ rules: true }).run(['start 93 94']);
    expect(p.tool.message().slice(3)).toEqual([
      ['Track Width: 0.4000 mm', "(from netclass 'Power')"],
      ['Min Clearance: 0.3000 mm', "(from netclass 'Power')"],
    ]);
    const t = sim({ rules: true }).run(['key w', 'start 93 96']);
    expect(t.tool.message()[3]).toEqual(['Track Width: 0.5000 mm', '(from user choice)']);
    const m = sim({ rules: true }).run(['start 93 94', 'glide 93 94 110 94', 'click 110 94', 'key Escape', 'start 101 94']);
    expect(m.tool.message()[3]).toEqual(['Track Width: 0.4000 mm', '(from existing track)']);
  });

  it('飛線從線頭接到最近、還沒接上的同網路焊盤（rec-pcb52 x3-fixed：J1.3）', () => {
    const s = sim().run(['start 93 100', 'glide 93 100 100 106', 'click 100 106']);
    expect(s.tool.preview()?.ratsTo).toEqual({ from: { x: 100, y: 106 }, to: { x: 110, y: 103 } });
  });
});

describe('線寬與過孔尺寸（16-D，rec-pcb62）', () => {
  const sizes = (): RouteReplay => new RouteReplay(base(), JSON.parse(fs.readFileSync(path.join(ROUTE_FIXTURES, 'rules-sizes.kicad_pro'), 'utf8')));

  it('W／Shift+W、\'／\\ 到頭繞回 0＝網路類別（wcyc、wback、vcyc）', () => {
    const s = sizes().run(['key w', 'key w', 'key w']);
    expect(s.trackIdx).toBe(3);
    s.run(['key w']);
    expect(s.trackIdx).toBe(0);
    s.run(['key shift+w']);
    expect(s.trackIdx).toBe(3);
    const v = sizes().run(['key apostrophe', 'key apostrophe', 'key apostrophe']);
    expect(v.viaIdx).toBe(0);
    v.run(['key backslash']);
    expect(v.viaIdx).toBe(2);
  });

  it('佈線中第一下 W 不換，之後才換；每次佈線都一樣；過孔沒有（wroute、wr3、wtwice、vr）', () => {
    const s = sizes().run(['start 93 96', 'glide 93 96 100 96', 'key w']);
    expect(s.trackIdx).toBe(0);
    expect(s.tool.message()[3]).toEqual(['Track Width: 0.2000 mm', "(from netclass 'Default')"]);
    s.run(['key w']);
    expect(s.trackIdx).toBe(1);
    expect(s.tool.message()[3]).toEqual(['Track Width: 0.2500 mm', '(from user choice)']);
    s.run(['dclick 100 96', 'key Escape', 'start 96 108', 'glide 96 108 100 108', 'key w']);
    expect(s.trackIdx).toBe(1);
    const v = sizes().run(['start 96 106', 'glide 96 106 100 106', 'key apostrophe']);
    expect(v.viaIdx).toBe(1);
  });

  it('從既有走線開始：Automatically select track width 按著時用它的寬度，關掉時用下拉的（wauto-1、wnoauto-1）', () => {
    const a = sizes().run(['key w', 'start 96 106', 'glide 96 106 100 106', 'dclick 100 106', 'key w', 'start 100 106', 'glide 100 106 104 106']);
    expect(a.tool.message().slice(3)).toEqual([
      ['Track Width: 0.2500 mm', '(from existing track)'],
      ['Min Clearance: 0.2000 mm', "(from netclass 'Default')"],
    ]);
    const n = sizes();
    n.autoWidth = false;
    n.run(['key w', 'start 96 106', 'glide 96 106 100 106', 'dclick 100 106', 'key w', 'start 100 106', 'glide 100 106 104 106']);
    expect(n.tool.message()[3]).toEqual(['Track Width: 0.5000 mm', '(from user choice)']);
  });

  it('Q 設 0.33：線寬與過孔都改用自訂的，來源是 user choice（qset-after）', () => {
    const s = sizes().run(['start 96 106', 'glide 96 106 100 106', 'key q', 'key ctrl+a', 'typ 0.33', 'key Return']);
    expect(s.useCustom).toBe(true);
    expect(s.tool.message()[3]).toEqual(['Track Width: 0.3300 mm', '(from user choice)']);
    const c = sizes().run(['start 96 106', 'glide 96 106 100 106', 'key q', 'key Escape']);
    expect(c.useCustom).toBe(false);
    expect(c.tool.routing).toBe(true);
  });

  it('Q 的初值是上次設的自訂值，和目前的線寬、下拉無關（qpow、qidle、qvia-dlg2）', () => {
    const p = sizes().run(['start 93 94', 'glide 93 94 100 94', 'key q']);
    expect(p.tool.message()[3]).toEqual(['Track Width: 0.4000 mm', "(from netclass 'Power')"]);
    p.run(['key Escape']);
    expect(p.custom).toEqual({ track: 0.2, viaDiameter: 0.5, viaDrill: 0.3 });
    const v = sizes().run(['start 96 106', 'glide 96 106 100 106', 'key q', 'key ctrl+a', 'typ 0.33', 'key Tab', 'key ctrl+a', 'typ 0.9', 'key Tab', 'key ctrl+a', 'typ 0.45', 'key Return']);
    expect(v.custom).toEqual({ track: 0.33, viaDiameter: 0.9, viaDrill: 0.45 });
  });
});

describe('過孔種類、換層、層對（16-E，rec-pcb63）', () => {
  const quad = (six = false): RouteReplay =>
    new RouteReplay(
      fs.readFileSync(path.join(ROUTE_FIXTURES, six ? 'base-six.kicad_pcb' : 'base-quad.kicad_pcb'), 'utf8'),
      JSON.parse(fs.readFileSync(path.join(ROUTE_FIXTURES, 'rules-quad.kicad_pro'), 'utf8')),
    );
  const steps = (s: RouteReplay, ks: string[]): string[] => ks.map((k) => (s.run([`key ${k}`]), s.active));

  it('待命時 +／− 依疊層順序換作用層、到頭繞回；PgDn／PgUp 是最下、最上層（plusi、sixopen）', () => {
    expect(steps(quad(), ['plus', 'plus', 'plus', 'plus', 'minus', 'minus'])).toEqual(['In1.Cu', 'In2.Cu', 'B.Cu', 'F.Cu', 'B.Cu', 'In2.Cu']);
    expect(steps(quad(true), ['plus', 'plus', 'plus', 'plus', 'plus', 'plus', 'Next', 'Prior'])).toEqual(['In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'B.Cu', 'F.Cu', 'B.Cu', 'F.Cu']);
  });

  it('佈線中 + 立刻換工具列的層；V、Alt+Shift+V、Ctrl+V、選層打孔要等放下才換（plusr-1、blind-v、micro-v、selc-after）', () => {
    const go = ['start 92.5 95', 'glide 92.5 95 100 95'];
    expect(quad().run([...go, 'key plus']).active).toBe('In1.Cu');
    for (const k of ['v', 'alt+shift+v', 'ctrl+v']) expect(quad().run([...go, `key ${k}`]).active, k).toBe('F.Cu');
    const s = quad().run([...go, 'key less', 'dlgclick 65 97']);
    expect(s.active).toBe('F.Cu');
    expect(s.tool.pendingVia).toEqual({ to: 'In2.Cu', type: 'through' });
  });

  it('Select Layer：通孔列出全部銅層，盲埋孔與微孔不列目前這一層（sel、selb、selm-dlg、sel1、sel1t）', () => {
    const go = ['start 92.5 95', 'glide 92.5 95 100 95'];
    expect(quad().run([...go, 'key less']).selectList).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(quad().run([...go, 'key alt+less']).selectList).toEqual(['In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(quad().run([...go, "ctxdo selm 'Select Layer and Place Micro Via...'"]).selectList).toEqual(['In1.Cu', 'In2.Cu', 'B.Cu']);
    const in1 = ['key plus', 'start 112.5 100', 'glide 112.5 100 106 100'];
    expect(quad().run([...in1, 'key alt+less']).selectList).toEqual(['F.Cu', 'In2.Cu', 'B.Cu']);
    expect(quad().run([...in1, 'key less']).selectList).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    // 待命時按 < 沒有對話框（seli）
    expect(quad().run(['key less']).selectList).toBeNull();
  });

  it('層對預設存在專案檔 board.layer_pairs，鍵和 KiCad 相同（preset、presetlbl）', () => {
    const p = quad().run(recordedRuns('rec-pcb63.sh').find((r) => r.name === 'preset')!.steps);
    expect(writeLayerPairPresets(p.presets)).toEqual([
      { bottomLayer: 6, enabled: true, topLayer: 4 },
      { bottomLayer: 6, enabled: true, topLayer: 0 },
    ]);
    const l = quad().run(recordedRuns('rec-pcb63.sh').find((r) => r.name === 'presetlbl')!.steps);
    expect(writeLayerPairPresets(l.presets)).toEqual([
      { bottomLayer: 6, enabled: true, name: 'inner', topLayer: 4 },
      { bottomLayer: 6, enabled: true, topLayer: 0 },
    ]);
    expect(readLayerPairPresets({ board: { layer_pairs: writeLayerPairPresets(l.presets) } }, ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'])).toEqual(l.presets);
  });

  it('Shift+V：最外兩層再接啟用的預設，依序循環；沒有預設時不動（preset-sv1～3、shiftv）', () => {
    const run = recordedRuns('rec-pcb63.sh').find((r) => r.name === 'preset')!;
    const at = run.steps.indexOf('frame preset-after');
    const s = quad().run(run.steps.slice(0, at));
    expect(s.currentPair()).toEqual(['F.Cu', 'In2.Cu']);
    const seq = [1, 2, 3].map(() => (s.run(['key shift+v']), s.currentPair().join('/')));
    expect(seq).toEqual(['F.Cu/B.Cu', 'In1.Cu/In2.Cu', 'F.Cu/In2.Cu']);
    const n = quad().run(['key shift+v']);
    expect(n.pair).toBeNull();
    expect(nextLayerPair(['F.Cu', 'B.Cu'], [{ top: 'In1.Cu', bottom: 'In2.Cu', enabled: false, label: '' }], ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'])).toBeNull();
  });
});

describe('從選取開始佈線、從另一端、嘗試完成（16-F，rec-pcb64）', () => {
  const runOf = (name: string) => recordedRuns('rec-pcb64.sh').find((r) => r.name === name)!;
  /** 照實驗的步驟做到 frame <到> 為止。 */
  const upTo = (name: string, frame: string): RouteReplay => {
    const run = runOf(name);
    const at = run.steps.indexOf(`frame ${frame}`);
    expect(at).toBeGreaterThan(0);
    return RouteReplay.forRun(run).run(run.steps.slice(0, at));
  };

  it('Shift+X 選封裝：從 1 號焊盤依序佈，F 完成一條就接下一個；Esc 一次回到選取工具（rsfp-0、rsfpf-1／2、rsfp-1）', () => {
    expect(upTo('rsfp', 'rsfp-0').tool.net).toBe('N1');
    const f = upTo('rsfpf', 'rsfpf-1');
    expect([f.mode, f.tool.net]).toEqual(['track', 'N2']);
    f.run(['key f']);
    expect(f.tool.net).toBe('N3');
    const e = upTo('rsfp', 'rsfp-1');
    expect([e.mode, e.tool.routing]).toEqual(['select', false]);
  });

  it('Shift+E：從飛線另一端（J1.1）開始，游標跳到選的焊盤（rsendfp-0）', () => {
    const s = upTo('rsendfp', 'rsendfp-0');
    expect(s.tool.net).toBe('N1');
    expect(s.at).toEqual({ x: 93, y: 94 });
    expect(s.tool.preview()!.head[0]).toEqual({ x: 110, y: 94 });
  });

  it('F 失敗（目標在別層）：線頭畫到目標、游標跳過去，還在佈線，沒有放東西（fin3-0、rsfpf-3）', () => {
    const s = upTo('fin3', 'fin3-0');
    expect(s.tool.routing).toBe(true);
    expect(s.at).toEqual({ x: 106, y: 107 });
    const head = s.tool.preview()!.head;
    expect(head[head.length - 1]).toEqual({ x: 106, y: 107 });
    expect(routedItems(s.root)).toEqual([]);
  });

  it('Shift+F 停在第一條失敗的，讓人接手（sffp-0：N3 要換層，N4 沒有試）', () => {
    const s = upTo('sffp', 'sffp-0');
    expect([s.mode, s.tool.net]).toEqual(['track', 'N3']);
    expect(routedItems(s.root).some((t) => t.includes('"N4"'))).toBe(false);
  });

  it('Ctrl+E：已固定的段留著，從 J1.1 重新開始，佈完回到選取工具（ctrle-0、ctrle-2）', () => {
    const s = upTo('ctrle', 'ctrle-0');
    expect(s.tool.preview()!.head[0]).toEqual({ x: 110, y: 94 });
    expect(routedItems(s.root)).toHaveLength(1);
    const end = upTo('ctrle', 'ctrle-2');
    expect([end.mode, end.tool.routing]).toEqual(['select', false]);
  });
});

describe('選取連線、取消佈線、切斷走線、清理走線（16-G，rec-pcb65／66）', () => {
  const board = (file: string): string => fs.readFileSync(path.join(ROUTE_FIXTURES, file), 'utf8');
  const routed = (): RouteReplay => new RouteReplay(board('base-routed.kicad_pcb'));
  /** 選取的走線與過孔：「N3 93,98>97,98」「N3 V103,104」。 */
  const picked = (s: RouteReplay): string[] =>
    s.selection.map(({ node: n }) => {
      const net = n.child('net')?.argText(0) ?? '';
      if (n.head === 'via') return `${net} V${n.child('at')!.argNum(0)},${n.child('at')!.argNum(1)}`;
      const p = (k: string): string => `${n.child(k)!.argNum(0)},${n.child(k)!.argNum(1)}`;
      return `${net} ${p('start')}>${p('end')}`;
    });

  it('U 三段：走線串到過孔停、經過過孔到焊盤停、之後不再變多（uvia1-u、uvia2-u）', () => {
    const s = routed().run(['click 95 98']);
    expect(picked(s)).toEqual(['N3 93,98>97,98']);
    s.run(['key u']);
    expect(picked(s)).toEqual(['N3 93,98>97,98', 'N3 97,98>103,104']);
    s.run(['key u']);
    expect(picked(s).sort()).toEqual(['N3 103,104>106,107', 'N3 93,98>97,98', 'N3 97,98>103,104', 'N3 V103,104']);
    s.run(['key u']);
    expect(picked(s)).toHaveLength(4);
  });

  it('點在焊盤中心、走線的起點上選的是走線（upad-sel）', () => {
    expect(picked(routed().run(['click 93 98']))).toEqual(['N3 93,98>97,98']);
  });

  it('Break Track：原本的 uuid 留給後一段，前一段是新的（brk）', () => {
    const s = routed().run(["ctxdo brk 'Break Track' 101 94"]);
    const segs = s.root.children('segment').filter((n) => n.child('net')?.argText(0) === 'N1');
    const old = segs.find((n) => n.child('uuid')?.argText(0) === 'c2000000-0000-0000-0000-000000000023')!;
    expect([old.child('start')!.argNum(0), old.child('end')!.argNum(0)]).toEqual([101, 103]);
    expect(segs).toHaveLength(4);
  });

  // Build Changes 的清單：KiCad 讀的是 routedemo 產生的檔（物件順序和 KiCad 存檔後不同），清單照那個順序
  const preview = (flags: string): string[] => {
    const b = BoardDoc.parse(board('routedemo-routed-dirty.kicad_pcb')).shape();
    return cleanupPlan(b, cleanupOptionsFrom(flags.split(' ').map(Number)), [], undefined, true).changes.flatMap((c) => [c.title, ...c.items.map((t) => `  ${t}`)]);
  };
  const DUP = ['Remove duplicate track', '  Track [N1] on F.Cu, length 5.0000 mm'];
  const SHORTS = ['N1] on F.Cu, length 7.0000', 'N3] on F.Cu, length 8.4853', 'N4] on F.Cu, length 14.0000', 'N2] on F.Cu, length 2.0000'].flatMap((t) => ['Remove track shorting two nets', `  Track [${t} mm`]);

  it('沒勾任何選項也刪重複的走線（cl0-list）；短路的四條依板上的順序（clnets-list）', () => {
    expect(preview('0 0 0 0 0 0 0 0 0')).toEqual(DUP);
    expect(preview('0 1 0 0 0 0 0 0 0')).toEqual([...DUP, ...SHORTS]);
  });

  it('合併列出兩組，第二組的 …34 還是 5 mm（clmerge-list）', () => {
    const five = '  Track [N1] on F.Cu, length 5.0000 mm';
    expect(preview('0 0 0 0 1 0 0 0 0')).toEqual([...DUP, 'Merge co-linear tracks', five, five, 'Merge co-linear tracks', five, '  Track [N1] on F.Cu, length 7.0000 mm']);
  });

  it('全勾：預覽不連鎖，順序是重複、過孔、合併、短路、焊盤裡、懸空、只接到一層（rec-pcb66 clscroll）', () => {
    const five = '  Track [N1] on F.Cu, length 5.0000 mm';
    expect(preview('0 1 1 1 1 1 1 0 0')).toEqual([
      ...DUP,
      'Remove redundant via',
      '  Via [N3] on F.Cu - B.Cu',
      'Merge co-linear tracks',
      five,
      five,
      ...SHORTS,
      'Remove track inside pad',
      '  Track [N4] on F.Cu, length 0.6000 mm',
      'Remove track not connected at both ends',
      '  Track [N2] on F.Cu, length 2.0000 mm',
      'Remove via connected on less than 2 layers',
      '  Via [N4] on F.Cu - B.Cu',
    ]);
  });

  it('多選走線的長度與面積、單一走線的 Routed Length 與 Copper Area 和 KiCad 的訊息面板相同', () => {
    const b = BoardDoc.parse(board('base-routed.kicad_pcb')).shape();
    const net = (n: string) => b.tracks.filter((t) => t.net === n);
    // useg-u1：N1 三段共線；uvia1-u：N3 的兩段 F 面（45° 轉角）
    expect([tracksLength(net('N1')).toFixed(4), fmtArea(tracksArea(net('N1')))]).toEqual(['17.0000', '3.429 mm²']);
    const f3 = net('N3').filter((t) => t.layer === 'F.Cu');
    expect([tracksLength(f3).toFixed(4), fmtArea(tracksArea(f3))]).toEqual(['12.4853', '2.526 mm²']);
    // upad-sel：N3 第一段，整條加過孔（預設疊層 1.58）
    const stack = defaultStackup(b.copperLayers, 1.6, () => true);
    const s3 = trackStats(b, f3.find((t) => t.start.x === 93)!.node, stack)!;
    expect([s3.routed.toFixed(4), fmtArea(s3.area)]).toEqual(['18.3079', '0.829 mm²']);
    // clsel-list：dirty 板 N4 的長段（同網路三段，含焊盤裡的短段）
    const d = BoardDoc.parse(board('base-routed-dirty.kicad_pcb')).shape();
    const s4 = trackStats(d, d.tracks.find((t) => t.net === 'N4' && t.start.x === 96)!.node, stack)!;
    expect([s4.routed.toFixed(4), fmtArea(s4.area)]).toEqual(['18.8426', '2.829 mm²']);
  });

  it('Selected items only：清單只列選取的，Update PCB 什麼都沒刪（clsel-list、clsel）', () => {
    const b = BoardDoc.parse(board('base-routed-dirty.kicad_pcb')).shape();
    const n4 = b.tracks.find((t) => t.net === 'N4' && t.start.x === 96 && t.end.x === 110)!;
    const opts = cleanupOptionsFrom([0, 1, 1, 1, 1, 1, 1, 0, 1]);
    expect(cleanupPlan(b, opts, [{ node: n4.node }], undefined, true).changes).toEqual([{ title: 'Remove track shorting two nets', items: ['Track [N4] on F.Cu, length 14.0000 mm'] }]);
    expect(routedItems(new RouteReplay(board('base-routed-dirty.kicad_pcb')).run(recordedRuns('rec-pcb65.sh').find((r) => r.name === 'clsel')!.steps).root)).toEqual(routedItems(BoardDoc.parse(board('base-routed-dirty.kicad_pcb')).root));
  });
});
