// PCB 編輯器的偏好設定（15-H4）：預設值照 KiCad 10.0.8 第一次存的 pcbnew.json（rec-pcb46），座標與十字線照 rec-pcb47。
import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { boardOrigin, defaultPcbPrefs, displayCoords, displayDelta, drawCrosshair, overrideKindFor } from './pcb-prefs';
import { previewBoardText } from './color-preview';

describe('pcb-prefs', () => {
  it('預設值', () => {
    const p = defaultPcbPrefs();
    expect(p).toMatchObject({
      gridStyle: 'dots',
      gridThickness: 1,
      minGridSpacing: 10,
      snapMode: 'always',
      cursor: 'small',
      alwaysCursor: true,
      padNetNames: true,
      trackNetNames: true,
      padNumbers: true,
      padClearance: true,
      rotateStep: 90,
      flip: 'lr',
      escClearsHighlight: true,
      ctrlClick: 'toggle',
      pageLimits: true,
      origin: 'page',
      invertX: false,
      invertY: false,
    });
    expect(p.grids.grids[p.grids.fast1]).toBe(0.5);
  });

  it('Origins & Axes：X 向左、Y 向上時座標與 dx dy 都取負（rec-pcb47 pcbprefs3-axes）', () => {
    const inv = { invertX: true, invertY: true };
    expect(displayCoords({ x: 146.5, y: 83 }, { x: 0, y: 0 }, inv)).toEqual({ x: -146.5, y: -83 });
    expect(displayDelta({ x: 146.5, y: 83 }, inv)).toEqual({ x: -146.5, y: -83 });
    expect(displayCoords({ x: 10, y: 20 }, { x: 4, y: 5 }, { invertX: false, invertY: false })).toEqual({ x: 6, y: 15 });
    const d = BoardDoc.parse('(kicad_pcb (version 20260206) (setup (aux_axis_origin 12 34) (grid_origin 1.5 2.5)))');
    expect(boardOrigin(d.root, 'aux_axis_origin')).toEqual({ x: 12, y: 34 });
    expect(boardOrigin(d.root, 'grid_origin')).toEqual({ x: 1.5, y: 2.5 });
    expect(boardOrigin(BoardDoc.parse('(kicad_pcb (version 20260206))').root, 'grid_origin')).toEqual({ x: 0, y: 0 });
  });

  it('Grid Overrides 的物件類別：同一類才用覆寫', () => {
    expect(overrideKindFor(['segment', 'arc'])).toBe('tracks');
    expect(overrideKindFor(['footprint'])).toBe('footprints');
    expect(overrideKindFor(['via'])).toBe('vias');
    expect(overrideKindFor(['gr_text', 'gr_text_box'])).toBe('text');
    expect(overrideKindFor(['gr_line', 'zone'])).toBe('graphics');
    expect(overrideKindFor(['segment', 'via'])).toBeUndefined();
    expect(overrideKindFor(['group'])).toBeUndefined();
  });

  it('游標十字線：Small 是以吸附點為中心的 80 px（x−40…x+39），中心只畫一次', () => {
    const rects: number[][] = [];
    const c = { save() {}, restore() {}, fillRect: (...a: number[]) => rects.push(a), globalAlpha: 1, fillStyle: '', strokeStyle: '' } as unknown as CanvasRenderingContext2D;
    drawCrosshair(c, 'small', 699.4, 450, 800, 600, '#ffffff');
    expect(rects).toEqual([
      [659, 450, 80, 1],
      [699, 410, 1, 40],
      [699, 451, 1, 39],
    ]);
    rects.length = 0;
    drawCrosshair(c, 'full', 100, 50, 800, 600, '#ffffff');
    expect(rects).toEqual([
      [0, 50, 800, 1],
      [100, 0, 1, 50],
      [100, 51, 1, 549],
    ]);
  });

  it('游標：選取時 50%，工具中不透明（16-0）', () => {
    const alphas: number[] = [];
    const c = { save() {}, restore() {}, fillRect() { alphas.push(c.globalAlpha); }, globalAlpha: 1, fillStyle: '', strokeStyle: '' } as unknown as CanvasRenderingContext2D;
    drawCrosshair(c, 'small', 100, 100, 800, 600, '#ffffff');
    drawCrosshair(c, 'small', 100, 100, 800, 600, '#ffffff', true);
    expect(alphas).toEqual([0.5, 0.5, 0.5, 1, 1, 1]);
  });

  it('Colors 頁的預覽板讀得進來（WebOS 自己的示範板）', () => {
    const d = BoardDoc.parse(previewBoardText());
    const b = d.shape();
    expect(b.footprints.length).toBe(6);
    expect(b.outline.length).toBe(1);
  });
});
