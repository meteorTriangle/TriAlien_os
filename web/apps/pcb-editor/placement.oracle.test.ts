// 放置與排列（15-H1）和 KiCad 10.0.8 的比對：rec-pcb27／28／29 在 closeup 板上用右鍵選單、Move Exactly、Position Relative To、
// Create Array、Ctrl+D、L、Alt+S、P 操作後存出的檔（packages/pcb-core/fixtures/edit/place）。這裡對同一塊板
// （fixtures/edit/gui/base.kicad_pcb，KiCad 存出的未修改板）做同樣的運算，照 KiCad 的順序存檔後逐行比對。
// uuid 行不比：KiCad 讀板時替 Datasheet／Description 欄位產生亂數 uuid，複本的 uuid 也是亂數；新複本的存檔位置依 uuid 排序，
// 所以有複本的實驗比較的是頂層物件的集合（每個物件的內容逐行相同），不比順序。
import { describe, expect, it } from 'vitest';
import { BoardDoc, serialize, type SList } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { editCtx, footprintBox, groupIndex, groupLeaves, groupMembers, makeGroup, setGroupLibId, setGroupMembers, setGroupName, normalizeAfterEdit, removeFromGroup, setTrackNet, trackNetChanges, footprintBoxWithText, nm, normalizeLoaded, packLayout, selectionItemBox, sortForSave, transformItem, type EditCtx, type Pickable } from '@webos/pcb-core';
import { ARRAY_DEFAULTS, MOVE_EXACT_DEFAULTS, type ArrayDialogValues } from './placement-dialogs';
import { align, applyArray, applyMoveExact, applyPositionRelative, centerOf, distribute, duplicateNodes, packPlan, setLock, swap, type PlacementHost } from './placement-ui';

const FIX = new URL('../../packages/pcb-core/fixtures/edit/', import.meta.url).pathname;

interface Board {
  root: SList;
  ctx: EditCtx;
  nets: Map<string, number>;
}

function load(): Board {
  const doc = BoardDoc.parse(fs.readFileSync(path.join(FIX, 'gui', 'base.kicad_pcb'), 'utf8'));
  // 網路代碼：錄製時 KiCad 讀的是 pcbdemo.py 產生的板（走線在封裝之前），所以是 N1、N3、GND 的順序；存檔時走線依代碼排序，
  // 移動後網路改變的走線（mxmulti、pack、netpad…）要用這個順序才會排得和 KiCad 一樣
  const nets = new Map([['', 0], ['N1', 1], ['N3', 2], ['GND', 3]]);
  const ctx = editCtx(doc.root);
  normalizeLoaded(doc.root, ctx);
  return { root: doc.root, ctx, nets };
}

const refOf = (n: SList): string | undefined => n.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1);
const fp = (b: Board, ref: string): SList => b.root.children('footprint').find((f) => refOf(f) === ref)!;
const segAt = (b: Board, x: number, y: number): SList => b.root.lists().find((n) => (n.head === 'segment' || n.head === 'via') && n.child(n.head === 'via' ? 'at' : 'start')?.argNum(0) === x && n.child(n.head === 'via' ? 'at' : 'start')?.argNum(1) === y)!;
const segOnly = (b: Board, x: number, y: number): SList => b.root.children('segment').find((n) => n.child('start')?.argNum(0) === x && n.child('start')?.argNum(1) === y)!;
const pick = (node: SList): Pickable => ({ node, kind: node.head === 'footprint' ? 'footprint' : node.head === 'group' ? 'group' : 'track', strokes: [], fills: [], box: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, locked: false }) as Pickable;

function host(b: Board, items: SList[]): PlacementHost {
  const ps = items.map(pick);
  return {
    root: () => b.root,
    ectx: () => b.ctx,
    tops: () => ps,
    leaves: (xs) => [...new Set(xs.flatMap((x) => (x.node.head === 'group' ? groupLeaves(groupIndex(b.root), x.node) : [x.node])))].map(pick),
    groups: () => groupIndex(b.root),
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

/** KiCad 每次修改後依連接重算走線網路（15-H2，net-propagate.ts）：存檔前做一次，等同 App 在每一步之後做。 */
function fixNets(b: Board): void {
  for (const c of trackNetChanges(b.root)) setTrackNet(b.root, c.node, c.net);
}

function saved(b: Board): string {
  fixNets(b);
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
  fixNets(b);
  sortForSave(b.root, b.nets);
  return topSet(serialize(b.root));
};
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
      const copies = duplicateNodes(host(b, [sel(b)])).nodes;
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
      // mxmulti：B1 的焊盤轉到走線上，走線的網路也跟著改（15-H2）
      expect(saved(b), name).toBe(want(name));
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
    // pack（rec-pcb28）：游標在 (100, 100)，參考點 B1 焊盤 2 跟著游標到 (100, 100)；焊盤壓到走線後網路也改了（15-H2）
    const b = load();
    const items = ['P1', 'P2', 'B1'].map((r) => pick(fp(b, r)));
    const plan = packPlan(items, { x: nm(100), y: nm(100) })!;
    items.forEach((it, i) => transformItem(it.node, { k: 'move', d: { x: plan.deltas[i]!.x + nm(100) - plan.anchor.x, y: plan.deltas[i]!.y + nm(100) - plan.anchor.y } }, b.ctx));
    expect(saved(b)).toBe(want('pack'));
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

// ── 群組（15-H2：rec-pcb28 group／group3／ungroup、rec-pcb29 grp*、rec-pcb30 grp*） ──

const uuid = (n: SList): string => n.text('uuid')!;
/** rec 的 grp：點 P2、Shift 點 B1、右鍵 Grouping > Group Items。 */
function grp(b: Board, refs: string[] = ['P2', 'B1']): SList {
  const g = makeGroup(refs.map((r) => uuid(fp(b, r))));
  b.root.push(g);
  return g;
}
const leavesOf = (b: Board, g: SList): Pickable[] => groupLeaves(groupIndex(b.root), g).map(pick);
/** R／F 對群組：繞群組外框的中心（不吸附格點）。 */
function turnGroup(b: Board, g: SList, op: 'rotate' | 'flip'): void {
  const ls = leavesOf(b, g);
  const c = centerOf(ls)!;
  for (const it of ls) {
    transformItem(it.node, op === 'rotate' ? { k: 'rotate', c, deg: 90 } : { k: 'flip', c, dir: 'lr' }, b.ctx);
    normalizeAfterEdit(it.node);
  }
}

describe('groups vs KiCad 10.0.8', () => {
  it('group items, three items, ungroup (rec-pcb28)', () => {
    const b = load();
    grp(b);
    expect(saved(b)).toBe(want('group'));
    const c = load();
    grp(c, ['P1', 'P2', 'B1']);
    expect(saved(c)).toBe(want('group3'));
    const d = load();
    const g = grp(d);
    d.root.items.splice(d.root.items.indexOf(g), 1);
    expect(saved(d)).toBe(want('ungroup'));
  });

  it('move exactly, rotate, flip, lock and delete a group (rec-pcb29, rec-pcb30 grpflip)', () => {
    const b = load();
    const g = grp(b);
    applyMoveExact(host(b, [g]), [pick(g)], { ...MOVE_EXACT_DEFAULTS, a: 2 });
    expect(saved(b), 'grpmove').toBe(want('grpmove'));
    const r = load();
    turnGroup(r, grp(r), 'rotate');
    expect(saved(r), 'grprot').toBe(want('grprot'));
    const f = load();
    turnGroup(f, grp(f), 'flip');
    expect(saved(f), 'grpflip').toBe(want('grpflip'));
    const l = load();
    setLock(host(l, [grp(l)]), 'toggle');
    expect(saved(l), 'grplock').toBe(want('grplock'));
    const x = load();
    const gx = grp(x);
    for (const n of [...groupLeaves(groupIndex(x.root), gx), gx]) x.root.items.splice(x.root.items.indexOf(n), 1);
    expect(saved(x), 'grpdel').toBe(want('grpdel'));
  });

  it('rotating a group of two tracks turns around the group box centre (rec-pcb30 grptrack)', () => {
    const b = load();
    const g = makeGroup([uuid(segOnly(b, 93, 95)), uuid(segOnly(b, 100, 95))]);
    b.root.push(g);
    expect(centerOf(leavesOf(b, g))).toEqual({ x: nm(96.5625), y: nm(97.5) });
    turnGroup(b, g, 'rotate');
    expect(saved(b)).toBe(want('grptrack'));
  });

  it('duplicate a group: copies of the members in a new group (rec-pcb29 grpdup)', () => {
    const b = load();
    const g = grp(b);
    const { nodes, selected } = duplicateNodes(host(b, [g]));
    expect(selected).toHaveLength(1);
    expect(selected[0]!.head).toBe('group');
    for (const n of nodes) transformItem(n, { k: 'move', d: { x: nm(3), y: nm(3) } }, b.ctx);
    const got = savedSet(b);
    const exp = wantSet('grpdup');
    // 群組的成員行有亂數 uuid：比物件，群組只比個數與成員數
    expect(got.filter((x) => !x.startsWith('(group'))).toEqual(exp.filter((x) => !x.startsWith('(group')));
    const groups = b.root.children('group');
    expect(groups.map((x) => groupMembers(x).length)).toEqual([2, 2]);
    const copies = new Set(nodes.filter((n) => n.head === 'footprint').map(uuid));
    expect(groupMembers(selected[0]!).every((u) => copies.has(u))).toBe(true);
  });

  it('remove items from an entered group: a group left with one member goes away (rec-pcb29 grpenter, rec-pcb30 grprem3)', () => {
    const b = load();
    const g = grp(b);
    expect(removeFromGroup(b.root, g, new Set([uuid(fp(b, 'P2'))]))).toBe(false);
    expect(saved(b), 'grpenter').toBe(want('grpenter'));
    const c = load();
    const g3 = grp(c, ['P1', 'P2', 'B1']);
    expect(removeFromGroup(c.root, g3, new Set([uuid(fp(c, 'P2'))]))).toBe(true);
    expect(saved(c), 'grprem3').toBe(want('grprem3'));
  });

  it('group name, library link, adding a footprint, dragging (rec-pcb31)', () => {
    const n = load();
    setGroupName(grp(n), 'G1');
    expect(saved(n), 'grpname').toBe(want('grpname'));
    const l = load();
    setGroupLibId(grp(l), 'L:B');
    expect(saved(l), 'grplib').toBe(want('grplib'));
    const a = load();
    const ga = grp(a);
    setGroupMembers(ga, [...groupMembers(ga), uuid(fp(a, 'P1'))]);
    expect(saved(a), 'grpaddbox').toBe(want('grpaddbox'));
    // 拖曳 (2, 2)：從成員或成員的焊盤拖都是整個群組（grpdrag2、grpdragpad），沒有群組時只動那個封裝（fpdrag）
    for (const name of ['grpdrag2', 'grpdragpad']) {
      const d = load();
      const g = grp(d);
      applyMoveExact(host(d, [g]), [pick(g)], { ...MOVE_EXACT_DEFAULTS, a: 2, b: 2 });
      expect(saved(d), name).toBe(want(name));
    }
    const f = load();
    moveBy(f, [fp(f, 'P2')], 2, 2);
    expect(saved(f), 'fpdrag').toBe(want('fpdrag'));
  });

  it('nested groups: grouping a group with a track, ungrouping the outer one (rec-pcb30 grpnest, grpungnest)', () => {
    const b = load();
    const inner = grp(b);
    const outer = makeGroup([uuid(inner), uuid(segOnly(b, 93, 95))]);
    b.root.push(outer);
    const kicad = BoardDoc.parse(fs.readFileSync(path.join(FIX, 'place', 'grpnest.kicad_pcb'), 'utf8')).root;
    const shape = (root: SList): string[] => {
      const gs = root.children('group');
      const ids = new Map(gs.map((x, i) => [uuid(x), `G${i}`]));
      return gs.map((x) => groupMembers(x).map((u) => (ids.has(u) ? 'group' : u)).sort().join(' ')).sort();
    };
    expect(shape(b.root)).toEqual(shape(kicad));
    b.root.items.splice(b.root.items.indexOf(outer), 1);
    expect(saved(b), 'grpungnest').toBe(want('grpungnest'));
  });
});

// ── 移動後的網路（15-H2：rec-pcb28 netpad／netconf／nettrack、rec-pcb30 net*） ──

/** rec-pcb30 的 PREP：在產生的 closeup 板上多加一條走線（碰到 P1 焊盤的 N1 走線，或沒有網路、端點在 (93.5, 108) 的走線）。 */
const SEG_N1 = '(segment (start 95 106) (end 95 109) (width 0.25) (layer "F.Cu") (net "N1") (uuid "c2000000-0000-0000-0000-000000000001"))';
const SEG_NONE = '(segment (start 90.5 108) (end 93.5 108) (width 0.25) (layer "F.Cu") (uuid "c2000000-0000-0000-0000-000000000002"))';
function loadWith(seg?: string): Board {
  const b = load();
  if (seg) b.root.push(BoardDoc.parse(`(kicad_pcb ${seg})`).root.lists()[0]!);
  return b;
}
const moveBy = (b: Board, ns: SList[], x: number, y: number, rot = 0): void => applyMoveExact(host(b, ns), ns.map(pick), { ...MOVE_EXACT_DEFAULTS, a: x, b: y, rot });

describe('track nets follow the copper they touch, like KiCad 10.0.8', () => {
  it('a moved pad or track takes the pad net; two pad nets change nothing (rec-pcb28)', () => {
    const a = loadWith();
    moveBy(a, [fp(a, 'P1')], 1.5, -10.4);
    expect(saved(a), 'netpad').toBe(want('netpad'));
    const c = loadWith();
    moveBy(c, [fp(c, 'B1')], -8, -6.5, 60);
    expect(saved(c), 'netconf').toBe(want('netconf'));
    const t = loadWith();
    moveBy(t, [segOnly(t, 93, 95)], 0, 11);
    expect(saved(t), 'nettrack').toBe(want('nettrack'));
  });

  it('nets are fixed on load and after unrelated edits; no-net tracks take the pad net; no-net pads change nothing (rec-pcb30)', () => {
    const l = loadWith(SEG_N1);
    expect(saved(l), 'netload').toBe(want('netload'));
    const g = loadWith(SEG_N1);
    moveBy(g, [segAt(g, 107, 95)], 0, 1);
    expect(saved(g), 'netglobal').toBe(want('netglobal'));
    const x = loadWith(SEG_N1);
    moveBy(x, [x.root.children('gr_text')[0]!], 0, 1);
    expect(saved(x), 'netglobaltext').toBe(want('netglobaltext'));
    const n = loadWith(SEG_NONE);
    moveBy(n, [fp(n, 'P1')], -1.5, 2);
    expect(saved(n), 'netnone').toBe(want('netnone'));
    const p = loadWith();
    moveBy(p, [fp(p, 'P2')], -3, -10.8);
    expect(saved(p), 'netpadnone').toBe(want('netpadnone'));
    const ch = loadWith();
    moveBy(ch, [segOnly(ch, 93, 95), segAt(ch, 100, 95), segOnly(ch, 100, 95)], -4, 11);
    expect(saved(ch), 'netchain').toBe(want('netchain'));
  });
});
