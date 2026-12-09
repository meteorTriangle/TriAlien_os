// 手動佈線（15-I，D15-33）和 KiCad 10.0.8 的比對：rec-pcb52／53／54 在 routedemo 板上用 X、滑鼠軌跡、點擊、雙擊、Esc、V、
// PgDn、Backspace、Place Vias 操作後存出的檔（packages/pcb-core/fixtures/route/<實驗>.kicad_pcb）。
// 這裡對 KiCad 存出的未修改板（base.kicad_pcb＝rec-pcb52 settings 實驗的存檔）重播同樣的游標軌跡（xdotool 的像素 →
// 板座標 → 0.5 mm 格點，與錄製腳本的 glide 相同的 8 步），比較板上的走線與過孔（uuid 不比，順序不比：KiCad 依 uuid 排）。
// x2t（先往下經過 U1.3、U1.4 再往右）KiCad 的 Walk around 繞過焊盤後留下三段，繞行是 Phase 16，不比。
import { describe, expect, it } from 'vitest';
import { BoardDoc, EdaEditor, parse, serialize, type SList, type Vec2 } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { DEFAULT_ROUTER_SETTINGS, placeViaOps, routeOps, RouteTool, viaPlacement } from './route-tool';

const FIX = new URL('../../packages/pcb-core/fixtures/route/', import.meta.url).pathname;

/** routedemo.py rules 的專案檔（rec-pcb54）：N1 是 Power 類別、預定義線寬 0.5、過孔 0.8／0.4。 */
const RULES = {
  net_settings: {
    classes: [
      { name: 'Default', clearance: 0.2, track_width: 0.2, via_diameter: 0.6, via_drill: 0.3, priority: 2147483647 },
      { name: 'Power', clearance: 0.3, track_width: 0.4, via_diameter: 0.8, via_drill: 0.4, priority: 0 },
    ],
    netclass_assignments: { N1: 'Power' },
    netclass_patterns: [],
  },
};

/** 錄製腳本的螢幕換算（pcbdraw-lib.sh 的 at()）與 KiCad 的格點吸附。 */
const px = (x: number, y: number): [number, number] => [Math.trunc(660 + (x - 100) * 28.3 + 0.5), Math.trunc(312 + (y - 95) * 28.3 + 0.5)];
const cursor = (x: number, y: number): Vec2 => {
  const [sx, sy] = px(x, y);
  const g = (v: number): number => Math.round(v / 0.5) * 0.5;
  return { x: g(100 + (sx - 660) / 28.3), y: g(95 + (sy - 312) / 28.3) };
};

interface Sim {
  root: SList;
  tool: RouteTool;
  layer(): string;
  /** 移到 (x,y) 按 X。 */
  start(x: number, y: number): void;
  glide(x0: number, y0: number, x1: number, y1: number): void;
  click(x: number, y: number): void;
  dclick(x: number, y: number): void;
  esc(): void;
  via(x: number, y: number): void;
}

function sim(o: { project?: unknown; track?: number; via?: { diameter: number; drill: number } } = {}): Sim {
  const doc = BoardDoc.parse(fs.readFileSync(path.join(FIX, 'base.kicad_pcb'), 'utf8'));
  const editor = new EdaEditor(doc);
  let board = doc.shape();
  let active = 'F.Cu';
  let inTool = false;
  const project = o.project ?? {};
  const tool = new RouteTool({
    board: () => board,
    project: () => project,
    activeLayer: () => active,
    showLayer: (l) => {
      active = l;
    },
    settings: () => DEFAULT_ROUTER_SETTINGS,
    trackWidth: () => o.track ?? null,
    viaSize: () => o.via ?? null,
    commit: (label, fn) => {
      editor.history.transaction(label, () => fn(routeOps(editor, doc.root, label, board.copperLayers)));
      board = doc.shape();
    },
    undo: () => {
      editor.undo();
      board = doc.shape();
    },
    postureRadius: () => 50 / 28.3,
    changed: () => undefined,
  });
  return {
    root: doc.root,
    tool,
    layer: () => active,
    start(x, y) {
      inTool = true;
      if (!tool.routing) tool.begin(cursor(x, y));
    },
    glide(x0, y0, x1, y1) {
      for (let i = 1; i <= 8; i++) tool.move(cursor(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8));
    },
    click(x, y) {
      if (tool.routing) tool.click(cursor(x, y));
      else if (inTool) tool.begin(cursor(x, y));
    },
    dclick(x, y) {
      this.click(x, y);
      this.click(x, y);
      tool.finish();
    },
    esc() {
      if (!tool.cancel()) inTool = false;
    },
    via(x, y) {
      const v = viaPlacement(board, project, cursor(x, y), o.via ?? null);
      editor.history.transaction('Place Via', () => placeViaOps(routeOps(editor, doc.root, 'Place Via', board.copperLayers), board, v));
      board = doc.shape();
    },
  };
}

/** 板上的走線與過孔（去掉 uuid，排序）。 */
function tracks(root: SList): string[] {
  return root
    .lists()
    .filter((n) => n.head === 'segment' || n.head === 'via' || n.head === 'arc')
    .map((n) => serialize(n).replace(/\(uuid "[^"]*"\)/g, '').replace(/\s+/g, ' ').trim())
    .sort();
}

function expected(name: string): string[] {
  return tracks(parse(fs.readFileSync(path.join(FIX, `${name}.kicad_pcb`), 'utf8')));
}

const RUNS: Record<string, { o?: Parameters<typeof sim>[0]; run: (s: Sim) => void }> = {
  // rec-pcb52
  x1: { run: (s) => (s.start(93, 94), s.glide(93, 94, 101, 94), s.glide(101, 94, 110, 94), s.click(110, 94), s.esc(), s.esc()) },
  x2: { run: (s) => (s.start(93, 96), s.glide(93, 96, 110, 100), s.click(110, 100), s.esc(), s.esc()) },
  x2p: { run: (s) => (s.start(93, 96), s.glide(93, 96, 110, 100), s.tool.togglePosture(), s.click(110, 100), s.esc(), s.esc()) },
  x3: { run: (s) => (s.start(93, 100), s.glide(93, 100, 100, 106), s.click(100, 106), s.glide(100, 106, 110, 103), s.click(110, 103), s.esc(), s.esc()) },
  x4: { run: (s) => (s.start(93, 100), s.glide(93, 100, 100, 104), s.dclick(100, 104), s.esc()) },
  x5: { run: (s) => (s.start(93, 100), s.glide(93, 100, 100, 104), s.click(100, 104), s.glide(100, 104, 104, 104), s.esc(), s.esc()) },
  x6: { run: (s) => (s.start(93, 98), s.glide(93, 98, 100, 98), s.tool.toggleVia(), s.glide(100, 98, 106, 107), s.click(106, 107), s.esc(), s.esc()) },
  free: { run: (s) => (s.start(96, 109), s.glide(96, 109, 104, 109), s.dclick(104, 109), s.esc()) },
  via1: { run: (s) => s.via(100, 109) },
  via2: { run: (s) => (s.start(93, 94), s.glide(93, 94, 110, 94), s.click(110, 94), s.esc(), s.esc(), s.via(101, 94)) },
  // rec-pcb53：滑鼠軌跡決定姿態
  f1: { run: (s) => (s.start(96, 106), s.glide(96, 106, 104, 110), s.dclick(104, 110), s.esc()) },
  f2: { run: (s) => (s.start(96, 106), s.glide(96, 106, 99, 109), s.glide(99, 109, 104, 110), s.dclick(104, 110), s.esc()) },
  f3: { run: (s) => (s.start(96, 106), s.glide(96, 106, 99, 106), s.glide(99, 106, 104, 110), s.dclick(104, 110), s.esc()) },
  f4: { run: (s) => (s.start(96, 106), s.glide(96, 106, 96, 108), s.glide(96, 108, 104, 110), s.dclick(104, 110), s.esc()) },
  f5: { run: (s) => (s.start(96, 104), s.glide(96, 104, 103, 110), s.dclick(103, 110), s.esc()) },
  c1: { run: (s) => (s.start(96, 103), s.glide(96, 103, 100, 107), s.click(100, 107), s.glide(100, 107, 108, 105), s.dclick(108, 105), s.esc()) },
  c2: { run: (s) => (s.start(96, 103), s.glide(96, 103, 100, 107), s.click(100, 107), s.glide(100, 107, 103, 107), s.glide(103, 107, 108, 105), s.dclick(108, 105), s.esc()) },
  c3: { run: (s) => (s.start(96, 103), s.glide(96, 103, 100, 103), s.click(100, 103), s.glide(100, 103, 108, 107), s.dclick(108, 107), s.esc()) },
  p1: { run: (s) => (s.start(93, 100), s.glide(93, 100, 96, 103), s.glide(96, 103, 104, 104), s.dclick(104, 104), s.esc()) },
  p2: { run: (s) => (s.start(93, 100), s.glide(93, 100, 93, 101.5), s.glide(93, 101.5, 104, 104), s.dclick(104, 104), s.esc()) },
  lay: { run: (s) => (s.start(96, 106), s.glide(96, 106, 100, 106), s.tool.switchLayer('B.Cu'), s.glide(100, 106, 104, 108), s.dclick(104, 108), s.esc()) },
  // rec-pcb54：網路類別、預定義尺寸、背面焊盤、走線中間、Backspace、PgDn
  pw: { o: { project: RULES }, run: (s) => (s.start(93, 94), s.glide(93, 94, 101, 94), s.click(101, 94), s.esc(), s.esc()) },
  tw: { o: { project: RULES, track: 0.5 }, run: (s) => (s.start(93, 96), s.glide(93, 96, 100, 96), s.click(100, 96), s.esc(), s.esc()) },
  vw: {
    o: { project: RULES, via: { diameter: 0.8, drill: 0.4 } },
    run: (s) => (s.start(93, 98), s.glide(93, 98, 100, 98), s.tool.toggleVia(), s.click(100, 98), s.glide(100, 98, 103, 101), s.esc(), s.esc()),
  },
  bk: { o: { project: RULES }, run: (s) => (s.start(106, 107), s.glide(106, 107, 100, 104), s.dclick(100, 104), s.esc()) },
  mid: { o: { project: RULES }, run: (s) => (s.start(93, 94), s.glide(93, 94, 110, 94), s.click(110, 94), s.esc(), s.start(101, 94), s.glide(101, 94, 104, 91), s.dclick(104, 91), s.esc()) },
  bs: {
    o: { project: RULES },
    run: (s) => (
      s.start(93, 100), s.glide(93, 100, 98, 105), s.click(98, 105), s.glide(98, 105, 104, 105), s.click(104, 105), s.glide(104, 105, 106, 103), s.tool.undoLast(), s.esc(), s.esc()
    ),
  },
  pg: { o: { project: RULES }, run: (s) => (s.start(93, 100), s.glide(93, 100, 99, 100), s.tool.switchLayer('B.Cu'), s.glide(99, 100, 100, 104), s.dclick(100, 104), s.esc()) },
};

describe('手動佈線與 KiCad 10.0.8 的存檔相同（rec-pcb52／53／54）', () => {
  for (const [name, r] of Object.entries(RUNS)) {
    it(name, () => {
      const s = sim(r.o);
      r.run(s);
      const want = expected(name);
      expect(want.length).toBeGreaterThan(0);
      expect(tracks(s.root)).toEqual(want);
    });
  }
});

describe('佈線狀態', () => {
  it('背面焊盤開始時換到 B.Cu（rec-pcb54 bk-mid）', () => {
    const s = sim();
    s.start(106, 107);
    expect(s.layer()).toBe('B.Cu');
  });

  it('V 之後點擊才換層，PgDn 立刻換（rec-pcb52 x6-via、rec-pcb54 vw-after、pg-pgdn）', () => {
    const s = sim();
    s.start(93, 98);
    s.glide(93, 98, 100, 98);
    s.tool.toggleVia();
    expect(s.layer()).toBe('F.Cu');
    s.click(100, 98);
    expect(s.layer()).toBe('B.Cu');
    const t = sim();
    t.start(93, 100);
    t.glide(93, 100, 99, 100);
    t.tool.switchLayer('B.Cu');
    expect(t.layer()).toBe('B.Cu');
  });

  it('訊息面板（rec-pcb52 x1-mid、rec-pcb53 f1-end、rec-pcb54 pw-mid、tw-mid、mid-mid）', () => {
    const s = sim();
    s.start(93, 94);
    s.glide(93, 94, 101, 94);
    expect(s.tool.message()).toEqual([
      ['Routing Track: N1', 'Resolved Netclass: Default'],
      ['Corner Style', '45-degree'],
      ['Mode', 'Walk around'],
      ['Track Width: 0.2000 mm', "(from netclass 'Default')"],
      ['Min Clearance: 0.2000 mm', '(from )'],
    ]);
    const f = sim();
    f.start(96, 106);
    f.glide(96, 106, 104, 110);
    expect(f.tool.message()[0]).toEqual(['Routing Track: ', 'Resolved Netclass: Default']);
    expect(f.tool.message()[4]).toEqual(['Min Clearance: 0.0000 mm', '(from board minimum clearance)']);
    const p = sim({ project: RULES });
    p.start(93, 94);
    expect(p.tool.message().slice(3)).toEqual([
      ['Track Width: 0.4000 mm', "(from netclass 'Power')"],
      ['Min Clearance: 0.3000 mm', "(from netclass 'Power')"],
    ]);
    const t = sim({ project: RULES, track: 0.5 });
    t.start(93, 96);
    expect(t.tool.message()[3]).toEqual(['Track Width: 0.5000 mm', '(from user choice)']);
    const m = sim({ project: RULES });
    m.start(93, 94);
    m.glide(93, 94, 110, 94);
    m.click(110, 94);
    m.esc();
    m.start(101, 94);
    expect(m.tool.message()[3]).toEqual(['Track Width: 0.4000 mm', '(from existing track)']);
  });

  it('飛線從線頭接到最近、還沒接上的同網路焊盤（rec-pcb52 x3-fixed：J1.3）', () => {
    const s = sim();
    s.start(93, 100);
    s.glide(93, 100, 100, 106);
    s.click(100, 106);
    expect(s.tool.preview()?.ratsTo).toEqual({ from: { x: 100, y: 106 }, to: { x: 110, y: 103 } });
  });
});
