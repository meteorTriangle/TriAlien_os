// 選取與 GUI 編輯（15-C，D15-6）：和 KiCad 10.0.8 在 PCB 編輯器裡實際點選、框選、按 R／Shift+R／F／Del、改 Properties 後
// 存出的檔比對（rec-pcb6.sh、rec-pcb7.sh、rec-pcb8.sh，closeup 板，1400×900、Zoom 7.91、格點 0.5 mm）。
// fixtures/edit/gui/base.kicad_pcb 是 KiCad 存出的未修改板；其他檔是各操作後 KiCad 存出的。
// 比對時拿掉 uuid 行：KiCad 讀這塊板時替 Datasheet／Description 欄位產生亂數 uuid，復原（Ctrl+Z）也會換掉封裝欄位的 uuid。
import { describe, expect, it } from 'vitest';
import { BoardDoc, serialize, type SList } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { editCtx, normalizeLoaded, transformItem, type BoardOp, type EditCtx } from './board-edit';
import { buildPickIndex, flipPivot, pickAt, pickBox, rotatePivot, type PickIndex, type Pickable } from './board-select';
import { mm, nm } from './kicad-num';
import { netCodes, sortForSave } from './save-order';
import { buildBoardScene, pcbPalette } from './scene';

const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'edit', 'gui');
const pal = pcbPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);
const GRID = 0.5;

/** 錄影的螢幕座標 → 板座標（Home 後 Zoom 7.91：28.3 px/mm，(660, 312) 是 (100, 95)）。 */
const board = (sx: number, sy: number): { x: number; y: number } => ({ x: 100 + (sx - 660) / 28.3, y: 95 + (sy - 312) / 28.3 });
const TOL = 4 / 28.3;

interface Loaded {
  doc: BoardDoc;
  root: SList;
  ctx: EditCtx;
  nets: Map<string, number>;
  picks: PickIndex;
}

function load(): Loaded {
  const doc = BoardDoc.parse(fs.readFileSync(path.join(DIR, 'base.kicad_pcb'), 'utf8'));
  const nets = netCodes(doc.root);
  const ctx = editCtx(doc.root);
  normalizeLoaded(doc.root, ctx);
  const scene = buildBoardScene(doc.shape(), { palette: pal, root: doc.root });
  return { doc, root: doc.root, ctx, nets, picks: buildPickIndex(scene.prims, doc.root) };
}

const click = (b: Loaded, sx: number, sy: number): Pickable => {
  const hit = pickAt(b.picks, board(sx, sy), TOL, () => true)[0];
  if (!hit) throw new Error(`nothing at ${sx},${sy}`);
  return hit;
};

const noUuid = (t: string): string =>
  t
    .split('\n')
    .filter((l) => !/^\s*\(uuid "/.test(l))
    .join('\n');

function saved(b: Loaded): string {
  sortForSave(b.root, b.nets);
  return noUuid(serialize(b.root));
}
const want = (name: string): string => noUuid(fs.readFileSync(path.join(DIR, `${name}.kicad_pcb`), 'utf8'));

const apply = (b: Loaded, items: Pickable[], op: BoardOp): void => items.forEach((it) => transformItem(it.node, op, b.ctx));

describe('board selection vs KiCad 10.0.8 (rec-pcb6/7/8)', () => {
  it('click picks what KiCad selected: silk line → footprint, text → field, pad → pad, track, via', () => {
    const b = load();
    const fp = click(b, 598, 650);
    expect(fp.kind).toBe('footprint');
    expect(fp.node.children('property')[0]!.argText(1)).toBe('P2');
    const ref = click(b, 518, 580);
    expect([ref.kind, ref.node.argText(1)]).toEqual(['field', 'P1']);
    const pad = click(b, 518, 623);
    expect([pad.kind, pad.node.argText(0)]).toEqual(['pad', '1']);
    expect(click(b, 540, 312).node.text('layer')).toBe('F.Cu');
    expect(click(b, 660, 312).kind).toBe('via');
    expect(click(b, 872, 537).node.children('property')[0]!.argText(1)).toBe('B1');
  });

  it('box selection: left→right only inside, right→left anything touching', () => {
    const b = load();
    const box = (x1: number, y1: number, x2: number, y2: number) => {
      const a = board(x1, y1);
      const c = board(x2, y2);
      return { minX: Math.min(a.x, c.x), minY: Math.min(a.y, c.y), maxX: Math.max(a.x, c.x), maxY: Math.max(a.y, c.y) };
    };
    // rec-pcb8：框只橫切 B.Cu 走線的中段
    const cross = box(700, 400, 620, 370);
    expect(pickBox(b.picks, cross, false, () => true)).toEqual([]);
    expect(pickBox(b.picks, cross, true, () => true).map((p) => [p.kind, p.node.text('layer')])).toEqual([['track', 'B.Cu']]);
    // rec-pcb6：框住過孔（100, 95）
    expect(pickBox(b.picks, box(640, 290, 690, 335), false, () => true).map((p) => p.kind)).toEqual(['via']);
  });

  it('pivots: single item uses its position, several use the bounding box centre (snapped to grid when rotating)', () => {
    const b = load();
    const pt = (p: { x: number; y: number } | undefined) => p && [mm(p.x), mm(p.y)];
    expect(pt(rotatePivot([click(b, 598, 650)], GRID, b.ctx))).toEqual([99, 107]);
    expect(pt(rotatePivot([click(b, 540, 312)], GRID, b.ctx))).toEqual([93, 95]);
    expect(pt(rotatePivot([click(b, 533, 524)], GRID, b.ctx))).toEqual([95.5, 100]);
    expect(pt(rotatePivot([click(b, 540, 312), click(b, 773, 380)], GRID, b.ctx))).toEqual([98.5, 97]);
    expect(pt(rotatePivot([click(b, 533, 524), click(b, 773, 369)], GRID, b.ctx))).toEqual([98.5, 99]);
    expect(pt(flipPivot([click(b, 540, 312), click(b, 773, 369)], b.ctx))![0]).toBe(98.4875);
  });
});

describe('board GUI edits vs KiCad 10.0.8 saves (rec-pcb6/7)', () => {
  const rot = (b: Loaded, items: Pickable[], deg: number): void => apply(b, items, { k: 'rotate', c: rotatePivot(items, GRID, b.ctx)!, deg });
  const flip = (b: Loaded, items: Pickable[]): void => apply(b, items, { k: 'flip', c: flipPivot(items, b.ctx)!, dir: 'lr' });
  const cases: Record<string, (b: Loaded) => void> = {
    'rot-fp': (b) => rot(b, [click(b, 598, 650)], 90),
    'rot-b1': (b) => rot(b, [click(b, 872, 537)], 90),
    flip: (b) => flip(b, [click(b, 872, 537)]),
    rotcw: (b) => rot(b, [click(b, 540, 312), click(b, 773, 380)], -90),
    'rot-pair': (b) => rot(b, [click(b, 533, 524), click(b, 773, 369)], 90),
    'rot-arc': (b) => rot(b, [click(b, 533, 524)], 90),
    'rot-track': (b) => rot(b, [click(b, 540, 312)], 90),
    'flip-pair': (b) => flip(b, [click(b, 540, 312), click(b, 773, 369)]),
    delete: (b) => void b.root.remove(click(b, 660, 410).node),
    // M：錨點 (99, 107) 跟著吸附格點的游標到 (100, 108)
    move: (b) => apply(b, [click(b, 598, 650)], { k: 'move', d: { x: nm(1), y: nm(1) } }),
    width: (b) => {
      const t = click(b, 540, 312).node;
      t.child('width')!.items[1] = 0.4;
    },
  };
  for (const [name, run] of Object.entries(cases)) {
    it(name, () => {
      const b = load();
      run(b);
      const got = saved(b);
      const w = want(name);
      if (got !== w) {
        const x = got.split('\n');
        const y = w.split('\n');
        const i = x.findIndex((l, k) => l !== y[k]);
        expect.fail(`${name} differs at line ${i + 1}:\n ours:  ${x.slice(Math.max(0, i - 2), i + 3).join('\n        ')}\n kicad: ${y.slice(Math.max(0, i - 2), i + 3).join('\n        ')}`);
      }
    });
  }
});
