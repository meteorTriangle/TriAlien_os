// 放置與排列（15-H1）和 KiCad 10.0.8 的比對：rec-pcb27／28／29 在 closeup 板上用右鍵選單、Move Exactly、Position Relative To、
// Create Array、Ctrl+D、L、Alt+S、P 操作後存出的檔（packages/pcb-core/fixtures/edit/place）。這裡對同一塊板
// （fixtures/edit/gui/base.kicad_pcb，KiCad 存出的未修改板）做同樣的運算，照 KiCad 的順序存檔後逐行比對。
// uuid 行不比：KiCad 讀板時替 Datasheet／Description 欄位產生亂數 uuid，複本的 uuid 也是亂數；新複本的存檔位置依 uuid 排序，
// 所以有複本的實驗比較的是頂層物件的集合（每個物件的內容逐行相同），不比順序。
import { describe, expect, it } from 'vitest';
import { BoardDoc, serialize, type SList } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { editCtx, footprintBox, footprintBoxWithText, netCodes, nm, normalizeLoaded, packLayout, selectionItemBox, sortForSave, transformItem, type EditCtx, type Pickable } from '@webos/pcb-core';
import { ARRAY_DEFAULTS, MOVE_EXACT_DEFAULTS, type ArrayDialogValues } from './placement-dialogs';
import { align, applyArray, applyMoveExact, applyPositionRelative, distribute, duplicateNodes, packPlan, setLock, swap, type PlacementHost } from './placement-ui';

const FIX = new URL('../../packages/pcb-core/fixtures/edit/', import.meta.url).pathname;

interface Board {
  root: SList;
  ctx: EditCtx;
  nets: Map<string, number>;
}

function load(): Board {
  const doc = BoardDoc.parse(fs.readFileSync(path.join(FIX, 'gui', 'base.kicad_pcb'), 'utf8'));
  const nets = netCodes(doc.root);
  const ctx = editCtx(doc.root);
  normalizeLoaded(doc.root, ctx);
  return { root: doc.root, ctx, nets };
}

const refOf = (n: SList): string | undefined => n.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1);
const fp = (b: Board, ref: string): SList => b.root.children('footprint').find((f) => refOf(f) === ref)!;
const segAt = (b: Board, x: number, y: number): SList => b.root.lists().find((n) => (n.head === 'segment' || n.head === 'via') && n.child(n.head === 'via' ? 'at' : 'start')?.argNum(0) === x && n.child(n.head === 'via' ? 'at' : 'start')?.argNum(1) === y)!;
const segOnly = (b: Board, x: number, y: number): SList => b.root.children('segment').find((n) => n.child('start')?.argNum(0) === x && n.child('start')?.argNum(1) === y)!;
const pick = (node: SList): Pickable => ({ node, kind: node.head === 'footprint' ? 'footprint' : 'track', strokes: [], fills: [], box: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, locked: false }) as Pickable;

function host(b: Board, items: SList[]): PlacementHost {
  const ps = items.map(pick);
  return {
    root: () => b.root,
    ectx: () => b.ctx,
    tops: () => ps,
    pickOf: (n) => pick(n),
    setSelection: () => undefined,
    units: () => 'mm',
    edit: (_name, _targets, fn) => fn(),
    transaction: (_name, fn) => fn({ insert: (nodes) => nodes.forEach((n) => b.root.push(n)), edit: (_n, f) => f() }),
    localOrigin: () => ({ x: 0, y: 0 }),
    status: () => undefined,
    pickItem: async () => null,
    pickPoint: async () => null,
    describe: () => '',
  };
}

const noUuid = (t: string): string =>
  t
    .split('\n')
    .filter((l) => !/^\s*\(uuid "/.test(l))
    .join('\n');

function saved(b: Board): string {
  sortForSave(b.root, b.nets);
  return noUuid(serialize(b.root));
}
const want = (name: string): string => noUuid(fs.readFileSync(path.join(FIX, 'place', `${name}.kicad_pcb`), 'utf8'));

/** 頂層物件逐一序列化（不含 uuid 行）後排序：有亂數 uuid 的複本時比較集合。 */
function topSet(text: string): string[] {
  const doc = BoardDoc.parse(text);
  return doc.root.lists().map((n) => noUuid(serialize(n))).sort();
}
const savedSet = (b: Board): string[] => {
  sortForSave(b.root, b.nets);
  return topSet(serialize(b.root));
};
const footprintsOf = (xs: string[]): string[] => xs.filter((x) => x.startsWith('(footprint'));
const wantSet = (name: string): string[] => topSet(fs.readFileSync(path.join(FIX, 'place', `${name}.kicad_pcb`), 'utf8'));

describe('align and distribute vs KiCad 10.0.8 (rec-pcb28)', () => {
  // two：點 P2、Shift 點 B1；three：框選 P1、P2、B1。參考物件是右鍵時游標下的物件
  const cases: [string, 'top' | 'bottom' | 'left' | 'right' | 'centerX' | 'centerY', string[], string][] = [
    ['alignt', 'top', ['P2', 'B1'], 'B1'],
    ['alignt2', 'top', ['P2', 'B1'], 'P2'],
    ['alignb', 'bottom', ['P2', 'B1'], 'B1'],
    ['alignl', 'left', ['P2', 'B1'], 'B1'],
    ['alignr', 'right', ['P2', 'B1'], 'B1'],
    ['alignhc', 'centerX', ['P2', 'B1'], 'B1'],
    ['alignvc', 'centerY', ['P2', 'B1'], 'B1'],
    ['alignl3', 'left', ['P1', 'P2', 'B1'], 'P1'],
  ];
  for (const [name, kind, refs, under] of cases) {
    it(name, () => {
      const b = load();
      const h = host(b, refs.map((r) => fp(b, r)));
      const items = h.tops();
      align(h, kind, items[refs.indexOf(under)]);
      expect(saved(b)).toBe(want(name));
    });
  }
  for (const [name, kind] of [
    ['disth', 'hCenters'],
    ['disthg', 'hGaps'],
    ['distv', 'vCenters'],
    ['distvg', 'vGaps'],
  ] as const) {
    it(name, () => {
      const b = load();
      distribute(host(b, ['P1', 'P2', 'B1'].map((r) => fp(b, r))), kind);
      expect(saved(b)).toBe(want(name));
    });
  }
});

describe('lock, duplicate, swap vs KiCad 10.0.8 (rec-pcb28)', () => {
  it('lock: footprint, track, micro via, board text, zone (L on each)', () => {
    const b = load();
    const text = b.root.children('gr_text')[0]!;
    const zone = b.root.children('zone')[0]!;
    for (const n of [fp(b, 'P2'), segAt(b, 93, 95), segAt(b, 107, 95), text, zone]) setLock(host(b, [n]), 'toggle');
    expect(saved(b)).toBe(want('lock'));
  });

  it('duplicate a footprint and a track, then move the copy with the cursor', () => {
    for (const [name, sel, d] of [
      ['dup', (b: Board) => fp(b, 'P2'), { x: 3, y: 3 }],
      ['duptrack', (b: Board) => segAt(b, 93, 95), { x: 0, y: 2 }],
    ] as const) {
      const b = load();
      const copies = duplicateNodes(host(b, [sel(b)]));
      for (const c of copies) transformItem(c, { k: 'move', d: { x: nm(d.x), y: nm(d.y) } }, b.ctx);
      expect(savedSet(b), name).toEqual(wantSet(name));
    }
  });

  it('swap two and three footprints: position, angle and side move together', () => {
    const b = load();
    swap(host(b, [fp(b, 'P2'), fp(b, 'B1')]));
    expect(saved(b)).toBe(want('swap'));
    const c = load();
    swap(host(c, [fp(c, 'P1'), fp(c, 'P2'), fp(c, 'B1')]));
    expect(saved(c)).toBe(want('swap3'));
  });
});

describe('Move Exactly, Position Relative To, Create Array vs KiCad 10.0.8 (rec-pcb27)', () => {
  it('move exactly: cartesian, rotate around the moved anchor, polar, a track', () => {
    for (const [name, sel, v] of [
      ['mx', (b: Board) => fp(b, 'P2'), { a: 2.5, b: -1.5 }],
      ['mxrot', (b: Board) => fp(b, 'P2'), { a: 1, b: 0, rot: 45 }],
      ['mxpolar', (b: Board) => fp(b, 'P2'), { a: 3, b: 30, polar: true }],
      ['mxtrack', (b: Board) => segAt(b, 93, 95), { a: 1, b: 2 }],
    ] as const) {
      const b = load();
      const n = sel(b);
      applyMoveExact(host(b, [n]), [pick(n)], { ...MOVE_EXACT_DEFAULTS, ...v });
      expect(saved(b), name).toBe(want(name));
    }
  });

  it('move exactly with several items rotates around the selection centre (footprints with their shown fields)', () => {
    // rec-pcb27 mxmulti（再平移 −2, 1）、rec-pcb29 mxvias／mxtrk2／mxp1p2／mxp1via（只轉 90°）
    for (const [name, sel, v] of [
      ['mxmulti', (b: Board) => [fp(b, 'P2'), fp(b, 'B1')], { a: -2, b: 1, rot: 90 }],
      ['mxvias', (b: Board) => [segAt(b, 100, 95), segAt(b, 107, 95)], { rot: 90 }],
      ['mxtrk2', (b: Board) => [segOnly(b, 93, 95), segOnly(b, 100, 95)], { rot: 90 }],
      ['mxp1p2', (b: Board) => [fp(b, 'P1'), fp(b, 'P2')], { rot: 90 }],
      ['mxp1via', (b: Board) => [fp(b, 'P1'), segAt(b, 100, 95)], { rot: 90 }],
    ] as const) {
      const b = load();
      const ns = sel(b);
      applyMoveExact(host(b, ns), ns.map(pick), { ...MOVE_EXACT_DEFAULTS, ...v });
      // mxmulti：B1 的焊盤轉到走線上，KiCad 也改了走線的網路（15-H2），只比封裝
      if (name === 'mxmulti') expect(footprintsOf(savedSet(b)), name).toEqual(footprintsOf(wantSet(name)));
      else expect(saved(b), name).toBe(want(name));
    }
  });

  it('selection boxes equal KiCad GetBoundingBox (pcbnew module on the same board)', () => {
    const b = load();
    const box = (x: { minX: number; minY: number; maxX: number; maxY: number } | undefined): number[] => (x ? [x.minX, x.minY, x.maxX, x.maxY] : []);
    expect(box(footprintBoxWithText(fp(b, 'P1')))).toEqual([93327381, 103651750, 96672619, 108348250]);
    expect(box(footprintBoxWithText(fp(b, 'P2')))).toEqual([95951750, 104940000, 102048250, 109060000]);
    expect(box(footprintBoxWithText(fp(b, 'B1')))).toEqual([105722216, 101155952, 111102571, 107320238]);
    expect(box(selectionItemBox(segOnly(b, 93, 95)))).toEqual([92875000, 94875000, 100125001, 95125001]);
    expect(box(selectionItemBox(segAt(b, 100, 95)))).toEqual([99600000, 94600000, 100400001, 95400001]);
    expect(box(selectionItemBox(segOnly(b, 100, 95)))).toEqual([99750000, 94750000, 100250001, 100250001]);
    // 弧：KiCad (92699999, 99699999, 98300002, 102800002)，四邊各差 1 nm
    expect(box(selectionItemBox(b.root.children('arc')[0]!))).toEqual([92700000, 99700000, 98300001, 102800001]);
  });

  it('position relative to an item (polar) and to the grid origin (cartesian)', () => {
    const b = load();
    applyPositionRelative(host(b, [fp(b, 'P2')]), [pick(fp(b, 'P2'))], { ref: { kind: 'item', label: 'Footprint B1', x: 108, y: 104 }, a: 3, b: 90, polar: true });
    expect(saved(b)).toBe(want('pr'));
    const c = load();
    applyPositionRelative(host(c, [fp(c, 'P2')]), [pick(fp(c, 'P2'))], { ref: { kind: 'grid' }, a: 100, b: 100, polar: false });
    expect(saved(c)).toBe(want('prgrid'));
  });

  it('grid and circular arrays: the original goes to the last place, references fill in order', () => {
    const grid = (g: Partial<ArrayDialogValues['grid']>, extra: Partial<ArrayDialogValues> = {}): ArrayDialogValues => ({ ...structuredClone(ARRAY_DEFAULTS), ...extra, grid: { ...ARRAY_DEFAULTS.grid, ...g } });
    for (const [name, sel, v] of [
      ['arr', (b: Board) => fp(b, 'P2'), grid({ nx: 3, ny: 2 })],
      ['arrkeep', (b: Board) => fp(b, 'P2'), grid({ nx: 2, ny: 1, dx: 5, centre: false }, { keepRefs: true })],
      ['arrcirc', (b: Board) => fp(b, 'P2'), { ...structuredClone(ARRAY_DEFAULTS), circular: true, circ: { ...ARRAY_DEFAULTS.circ, cx: 99, cy: 102, count: 3, angle: 60 } }],
      ['arrtrack', (b: Board) => segAt(b, 93, 95), grid({ nx: 1, ny: 3, dy: 1 })],
    ] as const) {
      const b = load();
      const n = sel(b);
      applyArray(host(b, [n]), [pick(n)], v);
      expect(savedSet(b), name).toEqual(wantSet(name));
    }
  });
});

describe('Pack and Move vs KiCad 10.0.8 (rec-pcb26/28/29 pack)', () => {
  it('packs at the top-left of the selection; the move starts from the anchor nearest the cursor', () => {
    // packb／packe（rec-pcb29）：P 之後游標沒動就放下，KiCad 已把游標移到參考點，所以結果就是排好的位置
    for (const [name, refs, cursor, anchor] of [
      ['packb', ['P1', 'P2', 'B1'], { x: 96, y: 108 }, { x: 98.26, y: 106.888975 }],
      ['packb', ['B1', 'P1', 'P2'], { x: 110.5, y: 92.5 }, { x: 100.160063, y: 103.5 }],
      ['packe', ['P2', 'P1'], { x: 110.5, y: 92.5 }, undefined],
    ] as const) {
      const b = load();
      const items = refs.map((r) => pick(fp(b, r)));
      const plan = packPlan(items, { x: nm(cursor.x), y: nm(cursor.y) })!;
      if (anchor) expect(plan.anchor, name).toEqual({ x: nm(anchor.x), y: nm(anchor.y) });
      items.forEach((it, i) => transformItem(it.node, { k: 'move', d: plan.deltas[i]! }, b.ctx));
      expect(saved(b), name).toBe(want(name));
    }
    // pack（rec-pcb28）：游標在 (100, 100)，參考點 B1 焊盤 2 跟著游標到 (100, 100)。KiCad 的存檔裡焊盤壓到走線後網路也改了
    // （15-H2），這裡只比封裝
    const b = load();
    const items = ['P1', 'P2', 'B1'].map((r) => pick(fp(b, r)));
    const plan = packPlan(items, { x: nm(100), y: nm(100) })!;
    items.forEach((it, i) => transformItem(it.node, { k: 'move', d: { x: plan.deltas[i]!.x + nm(100) - plan.anchor.x, y: plan.deltas[i]!.y + nm(100) - plan.anchor.y } }, b.ctx));
    expect(footprintsOf(savedSet(b))).toEqual(footprintsOf(wantSet('pack')));
  });

  it('packs P2, B1 and P1 into the same arrangement (relative footprint boxes)', () => {
    const b = load();
    const rel = packLayout(['P1', 'P2', 'B1'].map((r) => footprintBox(fp(b, r))));
    // KiCad 的結果：讀存檔後的封裝外框，相對於 P2 的左上角
    const doc = BoardDoc.parse(fs.readFileSync(path.join(FIX, 'place', 'pack.kicad_pcb'), 'utf8'));
    const boxes = ['P1', 'P2', 'B1'].map((r) => footprintBox(doc.root.children('footprint').find((f) => refOf(f) === r)!));
    const o = boxes[1]!;
    const kicad = boxes.map((x) => ({ x: x.minX - o.minX, y: x.minY - o.minY }));
    const ours = rel.map((p) => ({ x: p.x - rel[1]!.x, y: p.y - rel[1]!.y }));
    expect(ours).toEqual(kicad);
  });
});
