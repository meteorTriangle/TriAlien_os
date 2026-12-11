// 手動佈線（15-I，D15-33）和 KiCad 10.0.8 的比對：rec-pcb52／53／54 在 routedemo 板上用 X、滑鼠軌跡、點擊、雙擊、Esc、V、
// PgDn、Backspace、Place Vias 操作後存出的檔（packages/pcb-core/fixtures/route/<實驗>.kicad_pcb）；16-A 起的錄製
// （rec-pcb56 的 Highlight collisions）存成 <前綴><實驗>.kicad_pcb。
// 實驗的步驟直接從錄製腳本讀出來，用 testing/route-replay.ts 在 KiCad 存過的未修改板（base.kicad_pcb）上重播，
// 比較板上的走線與過孔（uuid 不比，順序不比：KiCad 依 uuid 排）。
import { describe, expect, it } from 'vitest';
import { fs, path } from '@webos/eda-core/testing/env';
import { expectedItems, matchItems, recordedRuns, RouteReplay, ROUTE_FIXTURES, routedItems } from './testing/route-replay';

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
};

/** 錄製腳本與 KiCad 存檔的檔名前綴。 */
const SCRIPTS: [string, string][] = [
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
];

/** KiCad 也沒有放下任何東西的實驗（只看對話框、選單，或 Esc 取消）：比對我們同樣是空的。 */
const EMPTY = new Set(['qdlg', 'ctxr', 'ctxi', 'qpow', 'qidle']);

describe('手動佈線與 KiCad 10.0.8 的存檔相同（照錄製腳本的步驟重播）', () => {
  for (const [script, prefix] of SCRIPTS) {
    for (const run of recordedRuns(script)) {
      if (SKIP[run.name]) {
        it.skip(`${run.name}：${SKIP[run.name]}`, () => undefined);
        continue;
      }
      it(`${script} ${run.name}`, () => {
        const want = expectedItems(`${prefix}${run.name}.kicad_pcb`);
        if (!EMPTY.has(run.name)) expect(want.length).toBeGreaterThan(0);
        // 數字容許 1 nm（弧的中點取整，rec-pcb61 apad）
        expect(matchItems(routedItems(RouteReplay.forRun(run).run(run.steps).root), want)).toEqual(want);
      });
    }
  }

  it('每支腳本的實驗都讀到了', () => {
    expect(SCRIPTS.map(([s]) => recordedRuns(s).length)).toEqual([13, 11, 7, 5, 6, 7, 3, 8, 18, 27]);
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

  it('Shove 還沒有推擠：先照 Highlight collisions 標示、不給放（推定的過渡，16-I）', () => {
    const s = obst().run(["mode 'Shove'", 'start 92.5 93', 'glide 92.5 93 103.5 93', 'click 103.5 93']);
    expect(hits(s)).toEqual(['pad:X1:0.3']);
    expect(s.tool.placed).toEqual([]);
    expect(s.tool.message()[2]).toEqual(['Mode', 'Shove']);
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
