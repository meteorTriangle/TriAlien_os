// 點陣圖的屬性面板與縮放檢查（KiCad 10.0.8 實測，scripts/kicad10-ui/dialogs/rec-imageprops*.sh，D12A-68）。
import { describe, expect, it } from 'vitest';
import { SchematicDoc, getAt, newUuid } from '@webos/eda-core';
import { SchEditor, imageInfo } from '@webos/sch-tools';
import type { PropGroup, PropRow } from '@webos/kicad-ui';
import { checkScale, parseScale, setImageSize, setScale, setTransformOffset, transformOffset } from './image-props';
import { propTitle, selectionProps, type PropContext } from './props';
import { dialogKind } from './dialogs';
import { messageFields } from './msg-panel';

/** KiCad 10.0.8 存下的 30×20 紅色 PNG（kicad10/dialogs/draw/image.kicad_sch）。 */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAUAQMAAACgZR+HAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGUExURf8AAP///0EdNBEAAAABYktHRAH/Ai3e';

function setup() {
  const doc = SchematicDoc.create({ uuid: newUuid() });
  const ed = new SchEditor(doc);
  // KiCad 錄製的圖：中心在 (-71.12, -22.86) mm ＝ (-2800, -900) mils
  const n = ed.addImage({ x: -71.12, y: -22.86 }, PNG);
  let changes = 0;
  const ctx: PropContext = { ed, doc, changed: () => changes++ };
  return { doc, ed, n, ctx, changes: () => changes };
}
const rows = (groups: PropGroup[]): Record<string, PropRow> => Object.fromEntries(groups.flatMap((g) => g.rows).map((r) => [r.name, r]));
const mils = (mm: number): number => Math.round((mm / 0.0254) * 1000) / 1000;

describe('Properties 面板的 Bitmap', () => {
  it('標題與分組照 KiCad：Basic Properties（Position X／Y）、Image Properties（Scale、Transform Offset X／Y、Width、Height）', () => {
    const { n, ctx } = setup();
    const p = selectionProps([n], ctx);
    expect(p.title).toBe('Bitmap');
    expect(propTitle(n)).toBe('Bitmap');
    expect(p.groups.map((g) => [g.name, g.rows.map((r) => r.name)])).toEqual([
      ['Basic Properties', ['Position X', 'Position Y']],
      ['Image Properties', ['Scale', 'Transform Offset X', 'Transform Offset Y', 'Width', 'Height']],
    ]);
    const r = rows(p.groups);
    expect([r['Position X']!.value, r['Position Y']!.value]).toEqual([-71.12, -22.86]);
    expect(r['Scale']).toMatchObject({ type: 'text', value: '1' });
    expect(mils(r['Width']!.value as number)).toBe(100);
    expect(mils(r['Height']!.value as number)).toBe(66.665);
  });

  it('Width 200 mils → Scale 2，位置（中心）不變；Scale 0.5 → 50 × 33.335 mils', () => {
    const { doc, n, ctx } = setup();
    rows(selectionProps([n], ctx).groups)['Width']!.set!(5.08);
    expect(n.num('scale', 1)).toBe(2);
    expect(getAt(n)).toMatchObject({ x: -71.12, y: -22.86 });
    expect(doc.serialize()).toMatch(/\(at -71\.12 -22\.86\)\s+\(scale 2\)/);
    rows(selectionProps([n], ctx).groups)['Scale']!.set!('0.5');
    const info = imageInfo(n)!;
    expect([mils(info.w), mils(info.h)]).toEqual([50, 33.335]);
  });

  it('Transform Offset：偏移 100 mils 後縮放到 0.5，位置 -2800 → -2750、偏移 50 mils，檔案只存位置（KiCad 實測）', () => {
    const { doc, n, ctx } = setup();
    rows(selectionProps([n], ctx).groups)['Transform Offset X']!.set!(2.54);
    expect(mils(getAt(n).x)).toBe(-2700);
    expect(mils(transformOffset(n).x)).toBe(100);
    rows(selectionProps([n], ctx).groups)['Scale']!.set!('0.5');
    expect(mils(getAt(n).x)).toBe(-2750);
    expect(mils(transformOffset(n).x)).toBe(50);
    expect(doc.serialize()).not.toMatch(/offset/);
    // 位置被別的操作改掉（復原、移動）就歸零
    ctx.ed.undo();
    expect(transformOffset(n)).toEqual({ x: 0, y: 0 });
  });

  it('面板不做對話框的大小檢查，只擋掉零、負數與不是數字；對話框（strict）才檢查太小', () => {
    const { n, ctx } = setup();
    rows(selectionProps([n], ctx).groups)['Scale']!.set!('0');
    rows(selectionProps([n], ctx).groups)['Scale']!.set!('abc');
    rows(selectionProps([n], ctx).groups)['Scale']!.set!('-2');
    expect(n.num('scale', 1)).toBe(1);
    expect(setScale(ctx.ed, n, 0.5, true)).toMatch(/too small/);
    expect(n.num('scale', 1)).toBe(1);
    expect(setImageSize(ctx.ed, n, 'w', 0)).toMatch(/positive/);
    expect(setScale(ctx.ed, n, 0.5)).toBeNull();
    expect(n.num('scale', 1)).toBe(0.5);
    setTransformOffset(ctx.ed, n, 'y', 0);
    expect(getAt(n).y).toBe(-22.86);
  });

  it('可以單獨開 Image Properties 對話框；兩張圖一起選不行', () => {
    const { doc, ed, n } = setup();
    expect(dialogKind([n])).toBe('image');
    expect(dialogKind([n, ed.addImage({ x: 0, y: 0 }, PNG)])).toBeNull();
    expect(doc.root.children('image')).toHaveLength(2);
  });
});

describe('訊息面板與縮放檢查', () => {
  it('訊息面板：Bitmap、PPI、Scale（6 位小數）、Width、Height', () => {
    const { n, doc } = setup();
    const f = messageFields(n, { sheet: { doc } as never, projectName: 'p', graph: () => ({}) as never, length: (mm) => `${Math.round(mm / 0.0254)} mils` });
    expect(f).toEqual([['Bitmap', ''], ['PPI', '300'], ['Scale', '1.000000'], ['Width', '100 mils'], ['Height', '67 mils']]);
  });

  it('輸入不是數字、0 都當作 0；負數是另一個訊息（KiCad 實測）', () => {
    const { n } = setup();
    const info = imageInfo(n)!;
    expect(parseScale('abc')).toBe(0);
    expect(parseScale(' 2.5 ')).toBe(2.5);
    expect(checkScale(info, parseScale('0'))).toEqual({ kind: 'error', message: 'This scale results in an image which is too small (0.00 mm or 0.0 mil).' });
    expect(checkScale(info, -1)).toEqual({ kind: 'error', message: 'Scale must be a positive number.' });
    expect(checkScale(info, 1)).toEqual({ kind: 'ok', message: '' });
  });

  // scripts/kicad10-ui/dialogs/rec-imageprops4.sh：同一張 30×20 px、300 PPI 的圖，對每個 Scale 按 OK 的結果
  it.each([
    ['0.01', 'This scale results in an image which is too small (0.00 mm or 0.0 mil).'],
    ['0.04', 'This scale results in an image which is too small (0.00 mm or 0.0 mil).'],
    ['0.05', 'This scale results in an image which is too small (0.08 mm or 3.3 mil).'],
    ['0.1', 'This scale results in an image which is too small (0.17 mm or 6.7 mil).'],
    ['0.15', 'This scale results in an image which is too small (0.25 mm or 10.0 mil).'],
    ['0.2', 'This scale results in an image which is too small (0.34 mm or 13.3 mil).'],
    ['0.3', 'This scale results in an image which is too small (0.51 mm or 20.0 mil).'],
    ['0.4', 'This scale results in an image which is too small (0.68 mm or 26.7 mil).'],
    ['0.5', 'This scale results in an image which is too small (0.85 mm or 33.3 mil).'],
    ['0.6', 'This scale results in an image which is too small (1.02 mm or 40.0 mil).'],
    ['0.7', 'This scale results in an image which is too small (1.19 mm or 46.7 mil).'],
  ])('Scale %s 的錯誤訊息與 KiCad 相同', (scale, message) => {
    const { n } = setup();
    expect(checkScale(imageInfo(n)!, parseScale(scale))).toEqual({ kind: 'error', message });
  });

  it.each(['0.75', '0.8', '0.85', '0.9', '0.95', '1', '2', '100', '150', '190', '200'])('Scale %s 直接通過', (scale) => {
    const { n } = setup();
    expect(checkScale(imageInfo(n)!, parseScale(scale)).kind).toBe('ok');
  });

  it.each([
    ['210', 'This scale results in an image which is very large (533.4 mm or 21.00 in). Are you sure?'],
    ['300', 'This scale results in an image which is very large (762.0 mm or 30.00 in). Are you sure?'],
    ['500', 'This scale results in an image which is very large (1270.0 mm or 50.00 in). Are you sure?'],
    ['1000', 'This scale results in an image which is very large (2540.0 mm or 100.00 in). Are you sure?'],
    ['100000', 'This scale results in an image which is very large (254000.0 mm or 10000.00 in). Are you sure?'],
  ])('Scale %s 要確認', (scale, message) => {
    const { n } = setup();
    expect(checkScale(imageInfo(n)!, parseScale(scale))).toEqual({ kind: 'confirm', message });
  });
});
