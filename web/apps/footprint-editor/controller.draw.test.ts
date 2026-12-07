// 繪圖工具對照 KiCad 10.0.8（`rec-fpedit3.sh`／`rec-fpedit4.sh`／`rec-fpedit6.sh` 錄的 `d-*`、`hk-*`）：
// 同樣的點擊順序，畫出來的物件要和 KiCad 存下的封裝一致（座標、層、線寬）。
import { readFileSync } from 'node:fs';
import { FootprintDoc } from '@webos/eda-core';
import { DEFAULT_GRAPHIC_DEFAULTS } from '@webos/kicad-ui';
import { describe, expect, it } from 'vitest';
import { canonical, diffCanonical } from '../../packages/fp-editor/edit-oracle-util';
import { FpController, type ControllerEnv, type DrawTool, type TextSpec } from './controller';

const fx = (name: string): string => readFileSync(new URL(`../../packages/fp-editor/fixtures/kicad-edit/${name}.txt`, import.meta.url), 'utf8');

// 錄製用的空封裝 T3（兩個 SMD 焊盤），與 `rec-fpedit3.sh` 的 /tmp/T3.fp 相同
const T3 = `(footprint "lib:T3" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T3" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -6 0) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "3" smd rect (at 0 4) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
)`;

let SCALE = 20;
const W = 600;
const H = 400;

interface Rig {
  doc: FootprintDoc;
  c: FpController;
  click(x: number, y: number): void;
  move(x: number, y: number, shift?: boolean): void;
  /** 按住修飾鍵點一下（座標可以是格點外的任意位置）。 */
  clickMods(x: number, y: number, m: { shift?: boolean; ctrl?: boolean }): void;
  setLayer(l: string): void;
  /** 讓進行中的非同步動作（文字對話框）跑完。 */
  settle(): Promise<void>;
  down(x: number, y: number, mods?: { shift?: boolean }): void;
  up(): void;
}

function rig(opts: { constrain?: boolean; text?: Partial<TextSpec> | null; scale?: number } = {}): Rig {
  SCALE = opts.scale ?? 20;
  const doc = FootprintDoc.parse(T3);
  let layer = 'F.SilkS';
  const env: ControllerEnv = {
    doc: () => doc,
    view: () => ({ cx: 0, cy: 0, scale: SCALE }),
    size: () => ({ w: W, h: H }),
    grid: () => 0.5,
    accepts: () => true,
    changed: () => undefined,
    status: () => undefined,
    activeLayer: () => layer,
    graphicDefaults: () => DEFAULT_GRAPHIC_DEFAULTS,
    constrain: () => opts.constrain ?? true,
    rotateStep: () => 90,
    requestText: async (initial) => (opts.text === null || opts.text === undefined ? null : { ...initial, ...opts.text }),
  };
  const c = new FpController(env);
  const sx = (x: number): number => W / 2 + x * SCALE;
  const sy = (y: number): number => H / 2 + y * SCALE;
  const mods = (shift = false, ctrl = false) => ({ shift, ctrl, alt: false });
  return {
    doc,
    c,
    click: (x, y) => {
      c.pointerMove(sx(x), sy(y), mods());
      c.pointerDown(sx(x), sy(y), mods());
      c.pointerUp();
    },
    move: (x, y, shift = false) => c.pointerMove(sx(x), sy(y), mods(shift)),
    clickMods: (x, y, m) => {
      c.pointerMove(sx(x), sy(y), mods(m.shift, m.ctrl));
      c.pointerDown(sx(x), sy(y), mods(m.shift, m.ctrl));
      c.pointerUp();
    },
    setLayer: (l) => (layer = l),
    settle: () => new Promise((res) => setTimeout(res, 0)),
    down: (x, y, m) => {
      c.pointerMove(sx(x), sy(y), mods(m?.shift));
      c.pointerDown(sx(x), sy(y), mods(m?.shift));
    },
    up: () => c.pointerUp(),
  };
}

function expectLike(r: Rig, result: string): void {
  const diff = diffCanonical(canonical(r.doc.root), canonical(FootprintDoc.parse(fx(result)).root));
  expect(diff, `${result}\n${diff}`).toBeNull();
}

const tool = (r: Rig, t: DrawTool, hotkey = false): void => r.c.startTool(t, hotkey);

describe('line tool', () => {
  it('draws one segment between two clicks (default width per layer)', () => {
    const r = rig();
    tool(r, 'line');
    r.click(-3, 2);
    r.click(3, 2);
    expectLike(r, 'd-line');
  });

  it('chains segments, and a click on the last point ends the chain', () => {
    const r = rig();
    tool(r, 'line');
    r.click(-3, 2);
    r.click(3, 2);
    r.click(3, -2);
    expectLike(r, 'd-line3');
    const r2 = rig();
    tool(r2, 'line');
    r2.click(-3, 2);
    r2.click(3, 2);
    r2.click(3, 2);
    expectLike(r2, 'd-line-dbl');
  });

  it('constrains the end point to H, V or 45°', () => {
    const r = rig();
    tool(r, 'line');
    r.click(-3, 2);
    r.move(1, 3);
    r.click(1, 3);
    expectLike(r, 'd-line-diag');
  });

  // 實測：Shift 沒有作用（d-line-shift 終點仍被鎖成 (1,2)）；Ctrl（含 Ctrl+Shift）是自由游標，不鎖角度也不吸格點
  it('Shift changes nothing (d-line-shift); Ctrl and Ctrl+Shift draw free, ungridded lines (d-line-ctrl, d-line-cs)', () => {
    const sh = rig();
    tool(sh, 'line');
    sh.click(-3, 2);
    sh.clickMods(1, 3, { shift: true });
    expectLike(sh, 'd-line-shift');
    const ct = rig();
    tool(ct, 'line');
    ct.click(-3, 2);
    ct.clickMods(0.9777, 2.988806, { ctrl: true });
    expectLike(ct, 'd-line-ctrl');
    const cs = rig();
    tool(cs, 'line');
    cs.click(-3, 2);
    cs.clickMods(0.9777, 2.988806, { ctrl: true, shift: true });
    expectLike(cs, 'd-line-cs');
  });

  it('starts at the cursor when started from the hotkey', () => {
    const r = rig();
    r.move(0, -2);
    tool(r, 'line', true);
    r.click(3, -2);
    expectLike(r, 'hk-line');
  });

  it.each([
    ['F.Fab', 'd-line-fab'],
    ['F.CrtYd', 'd-line-crtyd'],
    ['F.Cu', 'd-line-cu'],
    ['Edge.Cuts', 'd-line-edge'],
  ])('width comes from the layer class (%s)', (layer, result) => {
    const r = rig();
    r.setLayer(layer);
    tool(r, 'line');
    r.click(-3, 2);
    r.click(3, 2);
    expectLike(r, result);
  });
});

describe('rectangle, circle and arc tools', () => {
  it('rectangle and circle', () => {
    const r = rig();
    tool(r, 'rect');
    r.click(-3, -2);
    r.click(3, 2);
    expectLike(r, 'd-rect');
    const c = rig();
    tool(c, 'circle');
    c.click(0, 0);
    c.click(2, 0);
    expectLike(c, 'd-circle');
    const crtyd = rig();
    crtyd.setLayer('F.CrtYd');
    tool(crtyd, 'rect');
    crtyd.click(-3, -2);
    crtyd.click(3, 2);
    expectLike(crtyd, 'd-rect-crtyd');
  });

  // 實測：矩形 Shift 沒有作用（d-rect-shift）；Ctrl 變正方形（邊長取較長的一邊）而且不吸格點（d-rect-ctrl）
  it('rectangle: Shift changes nothing, Ctrl makes a free square', () => {
    const sh = rig();
    tool(sh, 'rect');
    sh.click(-3, -2);
    sh.clickMods(3, 1, { shift: true });
    expectLike(sh, 'd-rect-shift');
    const ct = rig();
    tool(ct, 'rect');
    ct.click(-3, -2);
    ct.clickMods(2.977787, 0.99, { ctrl: true });
    expectLike(ct, 'd-rect-ctrl');
  });

  it('arc: centre, start, then the end angle (stored clockwise)', () => {
    const a = rig();
    tool(a, 'arc');
    a.click(0, 0);
    a.click(3, 0);
    a.move(0, -3);
    a.click(0, -3);
    expectLike(a, 'd-arc2');
    const b = rig();
    tool(b, 'arc');
    b.click(0, 0);
    b.click(3, 0);
    b.move(-3, 0);
    b.click(-3, 0);
    expectLike(b, 'd-arc3');
  });
});

/** 沿著半徑 3 的圓滑順移動游標（和 `rec-fpedit8.sh` 的 `arcsmooth` 相同：每 5 度一步，角度以螢幕座標、順時針為正）。 */
function arcSmooth(r: Rig, a: number, b: number): void {
  const n = Math.floor(Math.abs(b - a) / 5);
  for (let i = 1; i <= n; i++) {
    const t = ((a + ((b - a) * i) / n) * Math.PI) / 180;
    r.move(3 * Math.cos(t), 3 * Math.sin(t));
  }
}

describe('arc sweep accumulates with smooth cursor movement (a-s*, a-sm*, d-arc4/5/6)', () => {
  const start = (): Rig => {
    const r = rig();
    tool(r, 'arc');
    r.click(0, 0);
    r.click(3, 0);
    return r;
  };
  it.each([
    ['a-s90', [[0, 90]], [0, 3]],
    ['a-sm90', [[0, -90]], [0, -3]],
    ['a-s180', [[0, 180]], [-3, 0]],
    ['a-sm180', [[0, -180]], [-3, 0]],
    ['a-s270', [[0, 270]], [0, -3]],
    ['a-s90back', [[0, 90], [90, -90]], [0, -3]],
    ['a-sm270', [[0, -270]], [0, 3]],
  ] as Array<[string, Array<[number, number]>, [number, number]]>)('%s', (name, legs, end) => {
    const r = start();
    for (const [a, b] of legs) arcSmooth(r, a, b);
    r.click(end[0], end[1]);
    expectLike(r, name);
  });

  // 第九輪：起點在 0°，游標一次跳到某個角度就按下——掃角吸到 45° 的倍數；吸附後 ≥ 90° 走另一側
  it.each([
    ['a-j10', 3, 0.5],
    ['a-j18', 3, 1],
    ['a-j27', 3, 1.5],
    ['a-j34', 3, 2],
    ['a-j45', 2, 2],
    ['a-j63', 1.5, 3],
    ['a-j72', 1, 3],
    ['a-j80', 0.5, 3],
    ['a-jm45', 2, -2],
  ] as Array<[string, number, number]>)('first jump %s', (name, x, y) => {
    const r = start();
    r.move(x, y);
    r.click(x, y);
    expectLike(r, name);
  });

  it('d-arc4/5/6: coarse jumps between quadrants', () => {
    const r4 = start();
    r4.move(0, 3);
    r4.move(-3, 0);
    r4.move(0, -3);
    r4.click(0, -3);
    expectLike(r4, 'd-arc4');
    const r5 = start();
    r5.move(0, 3);
    r5.click(0, 3);
    expectLike(r5, 'd-arc5');
    const r6 = start();
    r6.move(0, 3);
    r6.move(-3, 0);
    r6.click(-3, 0);
    expectLike(r6, 'd-arc6');
  });
});

describe('polygon tool', () => {
  it('double click closes with 45° bend points', () => {
    const r = rig();
    tool(r, 'poly');
    r.click(-3, -2);
    r.click(3, -2);
    r.click(0, 3);
    r.click(0, 3);
    expectLike(r, 'd-poly-dbl');
  });

  it('End closes, and collinear vertices are dropped', () => {
    const r = rig();
    tool(r, 'poly');
    r.click(-3, -2);
    r.click(3, -2);
    r.click(0, 3);
    r.c.closeOutline();
    expectLike(r, 'd-poly-enter');
    const s = rig();
    tool(s, 'poly');
    s.click(-3, -2);
    s.click(3, -2);
    s.click(1, 3);
    s.click(-2, 1);
    s.click(-3, -1);
    s.click(-3, -1);
    expectLike(s, 'd-poly-45');
  });
});

describe('pad tool', () => {
  it('places the default pad and numbers the next free numbers', () => {
    const r = rig();
    tool(r, 'pad');
    r.click(3, 2);
    r.click(4.5, 2);
    expectLike(r, 'd-pad');
  });
});

describe('leaving a tool', () => {
  it('Esc cancels the pending item first, a second Esc leaves the tool', () => {
    const r = rig();
    tool(r, 'line');
    r.click(-3, 2);
    r.c.cancel();
    expect(r.c.activeTool).toBe('line');
    r.c.cancel();
    expect(r.c.activeTool).toBeNull();
  });

  it('every drawn item is its own undo step', () => {
    const r = rig();
    tool(r, 'line');
    r.click(-3, 2);
    r.click(3, 2);
    r.click(3, -2);
    expect(r.doc.root.children('fp_line')).toHaveLength(2);
    r.c.undo();
    expect(r.doc.root.children('fp_line')).toHaveLength(1);
    r.c.undo();
    expect(r.doc.root.children('fp_line')).toHaveLength(0);
  });
});

describe('text tool (dialog on the first click, the text follows the cursor, the next click places it)', () => {
  const place = async (r: Rig, text: string): Promise<void> => {
    tool(r, 'text');
    r.click(2, 2);
    await r.settle();
    expect(text).toBeTruthy();
    r.move(4, 2);
    r.click(5, 2);
    r.c.cancel();
    r.c.cancel();
  };
  it('silk: left/bottom, thickness 0.1, unlocked (Keep upright off)', async () => {
    const r = rig({ text: { text: 'HELLO' } });
    await place(r, 'HELLO');
    expectLike(r, 'd-text3');
  });
  it('copper: 1.5 mm, thickness 0.3 and bold', async () => {
    const r = rig({ text: { text: 'X' } });
    r.setLayer('F.Cu');
    await place(r, 'X');
    expectLike(r, 'd-text-cu');
  });
  it('fab: thickness 0.15, not bold', async () => {
    const r = rig({ text: { text: 'X' } });
    r.setLayer('F.Fab');
    await place(r, 'X');
    expectLike(r, 'd-text-fab2');
  });
  it('hotkey start opens the dialog at once', async () => {
    const r = rig({ text: { text: 'HI' } });
    r.move(2, 2);
    tool(r, 'text', true);
    await r.settle();
    r.move(4, 2);
    r.click(5, 2);
    r.c.cancel();
    r.c.cancel();
    expectLike(r, 'd-text4');
  });
  it('Esc in the dialog creates nothing', async () => {
    const r = rig({ text: null });
    tool(r, 'text');
    r.click(2, 2);
    await r.settle();
    expect(r.doc.root.toString().includes('fp_text user')).toBe(false);
  });
});

describe('tools stay active, Esc only drops the pending item (d-line-esc, d-rect-two, d-line-tool-end)', () => {
  it('line: Esc after a segment forgets the chain, the tool keeps going', () => {
    const r = rig();
    tool(r, 'line');
    r.click(-3, 2);
    r.click(3, 2);
    r.c.cancel();
    expect(r.c.activeTool).toBe('line');
    r.click(0, -2);
    r.click(3, -2);
    r.c.cancel();
    r.c.cancel();
    expectLike(r, 'd-line-esc');
  });
  it('line: a second click on the last point ends the chain, the next click starts a new one', () => {
    const r = rig();
    tool(r, 'line');
    r.click(-3, 2);
    r.click(3, 2);
    r.click(3, 2);
    r.click(0, -2);
    r.click(3, -2);
    r.c.cancel();
    r.c.cancel();
    expectLike(r, 'd-line-tool-end');
  });
  it('rectangle: two rectangles in a row without leaving the tool', () => {
    const r = rig();
    tool(r, 'rect');
    r.click(-3, -2);
    r.click(3, 2);
    r.click(-1, -1);
    r.click(1, 1);
    r.c.cancel();
    r.c.cancel();
    expectLike(r, 'd-rect-two');
  });
  it('pad: numbers skip the ones in use (2, 4, 5 on a footprint with 1 and 3)', () => {
    const r = rig();
    tool(r, 'pad');
    r.click(3, 2);
    r.click(4.5, 2);
    r.click(6, 2);
    r.c.cancel();
    r.c.cancel();
    expectLike(r, 'd-pad3');
  });
});

describe('polygon tool: Esc discards, BackSpace removes the last click, End closes', () => {
  it('Esc drops the unfinished polygon', () => {
    const r = rig();
    tool(r, 'poly');
    r.click(-3, -2);
    r.click(3, -2);
    r.click(3, 2);
    r.c.cancel();
    r.c.cancel();
    expectLike(r, 'd-poly-esc');
  });
  it('BackSpace then a new point, End closes (45° bend after the removed point)', () => {
    const r = rig();
    tool(r, 'poly');
    r.click(-3, -2);
    r.click(3, -2);
    r.click(3, 2);
    r.c.deleteLastPoint();
    r.move(-3, 2);
    r.click(-3, 2);
    r.c.closeOutline();
    r.c.cancel();
    expectLike(r, 'd-poly-bs');
  });
});

// 拖曳移動（rec-fpedit5.sh／rec-fpedit7.sh）：錄製時 44.369 px/mm、原點在畫面 (894.4, 374.1)，游標用整數像素、分 8 步
describe('dragging a selected item (guide lines at H, V, ±45° through the mouse-down point, then the grid)', () => {
  const SC = 44.369;
  const OX = 894.4;
  const OY = 374.1;
  const px = (x: number, y: number): [number, number] => [Math.trunc(OX + SC * x), Math.trunc(OY + SC * y)];
  const world = (p: [number, number]): [number, number] => [(p[0] - OX) / SC, (p[1] - OY) / SC];
  const dragRec = (r: Rig, x1: number, y1: number, x2: number, y2: number): void => {
    const a = px(x1, y1);
    const b = px(x2, y2);
    r.down(...world(a));
    for (let i = 1; i <= 8; i++) r.move(...world([a[0] + Math.trunc(((b[0] - a[0]) * i) / 8), a[1] + Math.trunc(((b[1] - a[1]) * i) / 8)]));
    r.up();
  };
  const run = (start: [number, number], end: [number, number], alsoPad3 = false): Rig => {
    const r = rig({ scale: SC });
    r.click(-6, 0);
    if (alsoPad3) {
      r.down(0, 4, { shift: true });
      r.up();
    }
    dragRec(r, ...start, ...end);
    return r;
  };
  it('45° guide: (3, 2) from the pad centre lands at (-3.5, 2.5)', () => expectLike(run([-6, 0], [-3, 2]), 'ds1'));
  it('horizontal and vertical', () => {
    expectLike(run([-6, 0], [-4, 0]), 'ds2');
    expectLike(run([-6, 0], [-6, 2]), 'ds3');
    expectLike(run([-6, 0], [-5, 0]), 'ds8');
  });
  it('the grab offset inside the pad does not matter when a guide catches the cursor', () => {
    expectLike(run([-5.7, 0.3], [-3, 2]), 'ds4');
    expectLike(run([-6.3, -0.3], [-3, 2]), 'ds5');
    expectLike(run([-6, 0], [-3.3, 2.3]), 'ds6');
  });
  it('too far from every guide: the anchor goes to the snapped cursor', () => {
    expectLike(run([-6, 0], [-2.7, 1.7]), 'ds7');
    expectLike(run([-6.3, 0.3], [-3, 2]), 'drag-sel-edge');
  });
  it('two selected items move together by the same step', () => expectLike(run([-6, 0], [-3, 2], true), 'drag-two'));
  it('dragging an unselected item draws a selection box instead of moving it', () => {
    const r = rig({ scale: SC });
    dragRec(r, -6, 0, -3, 2);
    expectLike(r, 'drag-pad');
  });
});
