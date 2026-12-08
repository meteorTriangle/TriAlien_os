// 繪圖工具與 KiCad 10.0.8 的比對（15-D）：rec-pcb9／rec-pcb10 在 closeup 板上用 KiCad 畫的東西（fixtures/edit/draw），
// 這裡用同一組點擊驅動 ShapeDrawTool 與區域、文字的節點產生函式，加到同一塊板（gui/base.kicad_pcb）後照 KiCad 的順序
// 存檔，逐行比對（uuid 行除外：每次錄製 pcbdemo.py 會換掉部分 uuid）。
import { describe, expect, it } from 'vitest';
import { parse, serialize, sym, type SList, type Vec2 } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { editCtx, flipPivot, itemPosition, netCodes, normalizeAfterEdit, normalizeLoaded, sortForSave, transformItem, type BoardOp, type DimType, type Pickable } from '@webos/pcb-core';
import { layerClassOf } from '../shared/draw';
import { boardDefaults } from './board-defaults';
import { newTextBoxSpec, newTextSpec, textBoxNode, textNode } from './board-text';
import { ShapeDrawTool, type LineMode, type ShapeTool } from './draw-tool';
import { newDimension } from './dim-tool';
import { newZoneSpec, zoneNode, type ZoneKind } from './zone-dialogs';

const FIX = new URL('../../packages/pcb-core/fixtures/edit/', import.meta.url).pathname;
const base = fs.readFileSync(path.join(FIX, 'gui', 'base.kicad_pcb'), 'utf8');
const defaults = boardDefaults(undefined);
const snap = (p: Vec2): Vec2 => ({ x: Math.round(p.x / 0.5) * 0.5, y: Math.round(p.y / 0.5) * 0.5 });

type Step = ['click' | 'move' | 'dbl', number, number] | ['end'] | ['esc'];

function board(): { root: SList; nets: Map<string, number> } {
  const root = parse(base);
  const nets = netCodes(root);
  normalizeLoaded(root, editCtx(root));
  return { root, nets };
}

/** 用繪圖工具在 `layer` 上照 `steps` 點擊，回傳加了新物件的板。 */
function draw(tool: ShapeTool, layer: string, steps: Step[], mode: LineMode = 'free', onClose?: (pts: Vec2[]) => SList[]): { root: SList; nets: Map<string, number>; added: SList[] } {
  const b = board();
  const added: SList[] = [];
  const t = new ShapeDrawTool({
    activeLayer: () => layer,
    snap,
    lineWidth: (l) => defaults.classes[layerClassOf(l)].lineWidth,
    lineMode: () => mode,
    add: (nodes) => {
      for (const n of nodes) b.root.push(n);
      added.push(...nodes);
    },
    changed: () => undefined,
    closePoly: onClose ? (pts) => ({ nodes: onClose(pts), label: 'Add Zone' }) : undefined,
  });
  t.start(tool);
  const m = { shift: false, ctrl: false };
  for (const s of steps) {
    if (s[0] === 'click') t.click({ x: s[1], y: s[2] }, m);
    else if (s[0] === 'move') t.move({ x: s[1], y: s[2] }, m);
    else if (s[0] === 'dbl') {
      t.click({ x: s[1], y: s[2] }, m);
      t.dblclick({ x: s[1], y: s[2] }, m);
    } else if (s[0] === 'end') t.finish();
    else t.cancel();
  }
  return { ...b, added };
}

const strip = (s: string): string =>
  s
    .split('\n')
    .filter((l) => !l.includes('(uuid '))
    .join('\n');

function saved(root: SList, nets: Map<string, number>): string {
  sortForSave(root, nets);
  return serialize(root);
}

const baseUuids = new Set(parse(base).lists().map((n) => n.child('uuid')?.argText(0)));

/** 新物件拿 KiCad 那一份的 uuid（同類物件存檔時依 uuid 排序，位置才會一樣）：內容（去掉 uuid）相同的配對。 */
function adoptUuids(root: SList, kicad: SList): void {
  const fresh = kicad.lists().filter((n) => n.child('uuid') && !baseUuids.has(n.child('uuid')!.argText(0)));
  const key = (n: SList): string => strip(serialize(n));
  const copy = (a: SList, b: SList): void => {
    const ua = a.child('uuid');
    const ub = b.child('uuid');
    if (ua && ub) ua.items[1] = ub.items[1]!;
    const la = a.lists();
    const lb = b.lists();
    for (let i = 0; i < Math.min(la.length, lb.length); i++) if (la[i]!.head === lb[i]!.head) copy(la[i]!, lb[i]!);
  };
  for (const n of root.lists()) {
    const u = n.child('uuid')?.argText(0);
    if (!u || baseUuids.has(u) || fresh.length === 0) continue;
    const i = fresh.findIndex((f) => f.head === n.head && key(f) === key(n));
    if (i >= 0) copy(n, fresh.splice(i, 1)[0]!);
  }
}

function expectLike(name: string, root: SList, nets: Map<string, number>): void {
  const raw = fs.readFileSync(path.join(FIX, 'draw', `${name}.kicad_pcb`), 'utf8');
  adoptUuids(root, parse(raw));
  const want = strip(raw);
  const got = strip(saved(root, nets));
  if (got !== want) {
    const a = got.split('\n');
    const b = want.split('\n');
    const i = a.findIndex((l, k) => l !== b[k]);
    expect(a.slice(Math.max(0, i - 3), i + 6).join('\n')).toBe(b.slice(Math.max(0, i - 3), i + 6).join('\n'));
  }
}

const L = (x0: number, y0: number, x1: number, y1: number): Step[] => [
  ['click', x0, y0],
  ['click', x1, y1],
  ['esc'],
];

describe('繪圖工具存出的檔與 KiCad 相同（rec-pcb9）', () => {
  const cases: [string, ShapeTool, string, Step[]][] = [
    ['ln-cu', 'line', 'F.Cu', L(91, 91, 96, 91)],
    ['ln-silk', 'line', 'F.SilkS', L(91, 91, 96, 91)],
    ['ln-edge', 'line', 'Edge.Cuts', L(91, 91, 96, 91)],
    ['ln-dwgs', 'line', 'Dwgs.User', L(91, 91, 96, 93)],
    ['ln-chain', 'line', 'F.SilkS', [['click', 91, 91], ['click', 96, 91], ['click', 96, 93.5], ['esc']]],
    ['arc', 'arc', 'F.SilkS', [['click', 93, 92.5], ['click', 95, 92.5], ['move', 93, 90.5], ['click', 93, 90.5]]],
    ['rect', 'rect', 'F.SilkS', [['click', 91, 91], ['move', 96, 93.5], ['click', 96, 93.5]]],
    ['rect-cu', 'rect', 'F.Cu', [['click', 91, 91], ['click', 96, 93.5]]],
    ['circle', 'circle', 'F.SilkS', [['click', 93, 92], ['click', 94.5, 92]]],
    ['bezier', 'bezier', 'F.SilkS', [['click', 91, 93], ['click', 96, 93], ['move', 92, 91], ['click', 92, 91], ['move', 95, 91], ['click', 95, 91]]],
  ];
  for (const [name, tool, layer, steps] of cases) {
    it(name, () => {
      const { root, nets } = draw(tool, layer, steps);
      expectLike(name, root, nets);
    });
  }

  // 單選後按 R／F：矩形以中心、線以起點為中心（board-edit.ts itemPosition）
  const pivotCases: [string, ShapeTool, Step[], 'rotate' | 'flip'][] = [
    ['rot-rect', 'rect', [['click', 91, 91], ['click', 96, 93.5]], 'rotate'],
    ['rot-line', 'line', L(91, 91, 96, 93), 'rotate'],
    ['flip-rect', 'rect', [['click', 91, 91], ['click', 96, 93.5]], 'flip'],
  ];
  for (const [name, tool, steps, k] of pivotCases) {
    it(name, () => {
      const { root, nets, added } = draw(tool, 'F.SilkS', steps);
      const n = added[0]!;
      const ctx = editCtx(root);
      const c = itemPosition(n, ctx)!;
      const op: BoardOp = k === 'rotate' ? { k: 'rotate', c, deg: 90 } : { k: 'flip', c, dir: 'lr' };
      transformItem(n, op, ctx);
      normalizeAfterEdit(n);
      expectLike(name, root, nets);
    });
  }
});

describe('多邊形的收尾、翻面與旋轉（rec-pcb10）', () => {
  const tri: Step[] = [['click', 91, 91], ['click', 96, 91]];
  const cases: [string, string, Step[]][] = [
    ['poly-dbl', 'F.SilkS', [...tri, ['dbl', 94, 93.5]]],
    ['poly-end', 'F.SilkS', [...tri, ['click', 94, 93.5], ['end']]],
    ['poly-first', 'F.SilkS', [...tri, ['click', 94, 93.5], ['click', 91, 91]]],
    ['poly-cu', 'F.Cu', [...tri, ['dbl', 94, 93.5]]],
  ];
  for (const [name, layer, steps] of cases) {
    it(name, () => {
      const { root, nets } = draw('poly', layer, steps);
      expectLike(name, root, nets);
    });
  }
  it('rot-poly（外框中心）', () => {
    const { root, nets, added } = draw('poly', 'F.SilkS', [...tri, ['dbl', 94, 93.5]]);
    const ctx = editCtx(root);
    transformItem(added[0]!, { k: 'rotate', c: itemPosition(added[0]!, ctx)!, deg: 90 }, ctx);
    expectLike('rot-poly', root, nets);
  });
  it('flip-poly（第一個頂點）', () => {
    const { root, nets, added } = draw('poly', 'F.SilkS', [...tri, ['dbl', 94, 93.5]]);
    const ctx = editCtx(root);
    const it0: Pickable = { node: added[0]!, kind: 'shape', strokes: [], fills: [], box: { minX: 91, minY: 91, maxX: 96, maxY: 93.5 }, locked: false };
    transformItem(added[0]!, { k: 'flip', c: flipPivot([it0], ctx)!, dir: 'lr' }, ctx);
    expectLike('flip-poly', root, nets);
  });
});

describe('銅層圖形的網路、鎖定（rec-pcb10：對話框按 OK 後線型 default 存成 solid）', () => {
  /** 對話框寫回：線型 solid、網路與鎖定（main.ts 的 BoardShapeOptions.apply 同一套）。 */
  const edit = (n: SList, net: string, locked: boolean): void => {
    n.child('stroke')!.set('type', [sym('solid')], ['width']);
    if (net) n.set('net', [net], ['layer']);
    if (locked) n.set('locked', [sym('yes')], ['fill', 'stroke']);
  };
  const cases: [string, ShapeTool, string, Step[], string, boolean][] = [
    ['ln-net', 'line', 'F.Cu', L(91, 91, 96, 91), 'GND', false],
    ['ln-lock', 'line', 'F.SilkS', L(91, 91, 96, 91), '', true],
    ['rect-lock', 'rect', 'F.SilkS', [['click', 91, 91], ['click', 96, 93.5]], '', true],
    ['circle-lock', 'circle', 'F.SilkS', [['click', 93, 92], ['click', 94.5, 92]], '', true],
  ];
  for (const [name, tool, layer, steps, net, locked] of cases) {
    it(name, () => {
      const { root, nets, added } = draw(tool, layer, steps);
      edit(added[0]!, net, locked);
      expectLike(name, root, nets);
    });
  }
});

describe('文字（rec-pcb10 text／text-cu／text-b：預設靠左下、背面鏡射、銅層 1.5 mm 粗體）', () => {
  const cases: [string, string, string][] = [
    ['text', 'F.SilkS', 'HELLO'],
    ['text-cu', 'F.Cu', 'CU'],
    ['text-b', 'B.Cu', 'BK'],
    ['text-2line', 'F.SilkS', 'AB\nCD'],
    ['text-hk', 'F.SilkS', 'HK'],
  ];
  for (const [name, layer, text] of cases) {
    it(name, () => {
      const { root, nets } = board();
      const at = name === 'text-hk' ? { x: 94, y: 92.5 } : { x: 93, y: 92 };
      root.push(textNode({ ...newTextSpec(layer, at, defaults), text }));
      expectLike(name, root, nets);
    });
  }
});

describe('文字方塊（rec-pcb10 tbox／tbox-cu：邊距 1.0025，框比文字矮時往下長到最小高度）', () => {
  const cases: [string, string, string][] = [
    ['tbox', 'F.SilkS', 'TB'],
    ['tbox-cu', 'F.Cu', 'CU'],
  ];
  for (const [name, layer, text] of cases) {
    it(name, () => {
      const { root, nets } = board();
      root.push(textBoxNode({ ...newTextBoxSpec(layer, defaults), text }, { x: 91, y: 91 }, { x: 96, y: 93.5 }));
      expectLike(name, root, nets);
    });
  }
});

describe('標註（rec-pcb9 dim-*、leader）', () => {
  const cases: [string, DimType, string, Vec2, Vec2, Vec2 | undefined][] = [
    ['dim-orth', 'orthogonal', 'F.SilkS', { x: 91, y: 93 }, { x: 96, y: 92 }, { x: 96, y: 91 }],
    ['dim-al', 'aligned', 'F.SilkS', { x: 91, y: 93 }, { x: 96, y: 93 }, { x: 96, y: 91.5 }],
    ['dim-al-dwgs', 'aligned', 'Dwgs.User', { x: 91, y: 93 }, { x: 96, y: 93 }, { x: 96, y: 91.5 }],
    ['dim-ctr', 'center', 'F.SilkS', { x: 93, y: 92 }, { x: 94.5, y: 92 }, undefined],
  ];
  for (const [name, type, layer, a, b, c] of cases) {
    it(name, () => {
      const { root, nets } = board();
      root.push(newDimension(type, layer, defaults, a, b, c));
      expectLike(name, root, nets);
    });
  }
  it('dim-rad（先畫一個圓）', () => {
    const { root, nets } = draw('circle', 'F.SilkS', [['click', 93, 92], ['click', 94.5, 92]]);
    root.push(newDimension('radial', 'F.SilkS', defaults, { x: 94.5, y: 92 }, { x: 96.5, y: 91 }));
    expectLike('dim-rad', root, nets);
  });
  it('leader（文字欄打 LEAD，游標在開頭）', () => {
    const { root, nets } = board();
    const n = newDimension('leader', 'F.SilkS', defaults, { x: 92, y: 93 }, { x: 95, y: 91 });
    n.child('format')!.set('override_value', ['LEADLeader']);
    n.child('gr_text')!.items[1] = 'LEADLeader';
    root.push(n);
    expectLike('leader', root, nets);
  });
});

describe('覆銅區、規則區域、非銅區（rec-pcb9 zone／zone-gnd／zone-silk／rule）', () => {
  const rect: Step[] = [['click', 91, 91], ['click', 96, 91], ['click', 96, 93.5], ['dbl', 91, 93.5]];
  const cases: [string, ZoneKind, string][] = [
    ['zone', 'copper', 'F.Cu'],
    ['zone-gnd', 'copper', 'B.Cu'],
    ['zone-silk', 'noncopper', 'F.SilkS'],
    ['rule', 'rule', 'F.Cu'],
    ['zone-net', 'copper', 'F.Cu'],
    ['zone-2l', 'copper', 'F.Cu'],
  ];
  for (const [name, kind, layer] of cases) {
    it(name, () => {
      const b = board();
      const spec = newZoneSpec(kind, layer, b.root);
      // rec-pcb10 zone-net：對話框選 GND；zone-2l：多勾 B.Cu
      if (name === 'zone-net') spec.net = 'GND';
      if (name === 'zone-2l') spec.layers = ['F.Cu', 'B.Cu'];
      const { root, nets } = draw('poly', layer, rect, 'free', (pts) => [zoneNode(spec, pts)]);
      expectLike(name, root, nets);
    });
  }
});

describe('板上的點（rec-pcb9 point）', () => {
  it('point', async () => {
    const { pointNode } = await import('./board-items');
    const { root, nets } = board();
    root.push(pointNode({ x: 93, y: 92 }, 'F.SilkS'));
    expectLike('point', root, nets);
  });
});


// 條碼與表格（15-D2）：rec-pcb9 barcode／table（預設值）、rec-pcb11 bc-*／table-*、rec-pcb12 bc-rotflip、table-dy5／wide。
describe('條碼與表格存出的檔與 KiCad 相同（rec-pcb9／pcb11／pcb12）', () => {
  const bc = async (over: Record<string, unknown>): Promise<SList> => {
    const { barcodeNode } = await import('./board-items');
    return barcodeNode({ at: { x: 93, y: 92 }, angle: 0, layer: 'F.SilkS', w: 10, h: 6, text: 'AB12', textHeight: 1, kind: 'qr', ecc: 'L', hide: false, knockout: false, ...over });
  };
  const ops: Record<string, ('rotate' | 'flip')[]> = { 'bc-rot': ['rotate'], 'bc-flip': ['flip'], 'bc-rotflip': ['rotate', 'flip'], 'table-rot': ['rotate'], 'table-flip': ['flip'] };
  const apply = (root: SList, n: SList, name: string): void => {
    for (const k of ops[name] ?? []) {
      const ctx = editCtx(root);
      const c = itemPosition(n, ctx)!;
      const op: BoardOp = k === 'rotate' ? { k: 'rotate', c, deg: 90 } : { k: 'flip', c, dir: 'lr' };
      transformItem(n, op, ctx);
      normalizeAfterEdit(n);
    }
  };
  const barcodes: [string, Record<string, unknown>][] = [
    ['barcode', { w: 40, h: 40, text: '' }],
    ['bc-rect', {}],
    ['bc-128', { kind: 'code128', h: 4 }],
    ['bc-rot', {}],
    ['bc-flip', {}],
    ['bc-rotflip', {}],
  ];
  for (const [name, over] of barcodes) {
    it(name, async () => {
      const { root, nets } = board();
      const n = await bc(over);
      root.push(n);
      apply(root, n, name);
      expectLike(name, root, nets);
    });
  }

  // 兩點（照錄製的點擊、鎖 0.5 格點）→ tableSizeFromDrag → tableNode（Table Properties 直接按 OK）。
  const tables: [string, Vec2, Vec2][] = [
    ['table', { x: 91, y: 91 }, { x: 96, y: 93.5 }],
    ['table-big', { x: 91, y: 91 }, { x: 97.3, y: 93.2 }],
    ['table-small', { x: 91, y: 91 }, { x: 92, y: 91.5 }],
    ['table-tall', { x: 91, y: 91 }, { x: 93, y: 94 }],
    ['table-up', { x: 96, y: 93.5 }, { x: 91, y: 91 }],
    ['table-dy5', { x: 91, y: 91 }, { x: 93, y: 96 }],
    ['table-wide', { x: 91, y: 91 }, { x: 103, y: 97 }],
    ['table-text', { x: 91, y: 91 }, { x: 96, y: 93.5 }],
    ['table-rot', { x: 91, y: 91 }, { x: 96, y: 93.5 }],
    ['table-flip', { x: 91, y: 91 }, { x: 96, y: 93.5 }],
  ];
  for (const [name, a, b] of tables) {
    it(name, async () => {
      const { tableNode, tableSizeFromDrag } = await import('./board-items');
      const { applyTableSpec, readTableSpec, applyCellSpec, readCellSpec } = await import('./table-dialogs');
      const { root, nets } = board();
      const p = snap(a);
      const { widths, heights } = tableSizeFromDrag(p, snap(b));
      const n = tableNode(p, widths, heights, 'F.SilkS');
      applyTableSpec(n, readTableSpec(n));
      root.push(n);
      if (name === 'table-text') {
        const cell = n.child('cells')!.lists()[0]!;
        applyCellSpec(cell, { ...readCellSpec(cell), text: 'T1' });
      }
      apply(root, n, name);
      expectLike(name, root, nets);
    });
  }
});
