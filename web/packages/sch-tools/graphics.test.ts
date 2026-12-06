// Place 選單的圖形（D12A-48）：檔案格式依 KiCad 10.0.8 的錄製（kicad10/dialogs/draw/）。
import { describe, expect, it } from 'vitest';
import { SchematicDoc, getAt, newUuid } from '@webos/eda-core';
import { SchEditor, buildScene, imageInfo, imagePixelSize, imagePpi, imageRect } from './index';

/** KiCad 10.0.8 Place Images 存下的 30×20 紅色 PNG（kicad10/dialogs/draw/image.kicad_sch）。 */
const KICAD_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAUAQMAAACgZR+HAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGUExURf8AAP///0EdNBEAAAABYktHRAH/Ai3eAAAAB3RJTUUH6gwFDjc4O7661wAAAAxJREFUCNdjYKA9AAAAZAABV0cjagAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMi0wNVQxNDo1NTo1NiswMDowMPQfC2sAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTItMDVUMTQ6NTU6NTYrMDA6MDCFQrPXAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTEyLTA1VDE0OjU1OjU2KzAwOjAw0leSCAAAAABJRU5ErkJggg==';

const fresh = (): { doc: SchematicDoc; ed: SchEditor } => {
  const doc = SchematicDoc.create({ uuid: newUuid() });
  return { doc, ed: new SchEditor(doc) };
};

describe('圖形的檔案格式', () => {
  it('lines are two-point polylines joined at right angles', () => {
    const { doc, ed } = fresh();
    const out = ed.addLinePath([{ x: 0, y: 0 }, { x: 10.16, y: 5.08 }]);
    expect(out).toHaveLength(2);
    expect(doc.root.children('polyline')).toHaveLength(2);
    expect(doc.serialize()).toMatch(/\(polyline\s+\(pts\s+\(xy 0 0\)\s+\(xy 10\.16 0\)\s*\)\s+\(stroke\s+\(width 0\)\s+\(type default\)\s*\)\s+\(uuid/);
  });

  it('rectangle, circle, arc and bezier match KiCad', () => {
    const { doc, ed } = fresh();
    ed.addRectangle({ x: 1, y: 2 }, { x: 3, y: 4 });
    ed.addCircle({ x: 5, y: 5 }, 2.54);
    ed.addArc({ x: 0, y: 0 }, { x: 1, y: -1 }, { x: 2, y: 0 });
    ed.addBezier([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 0 }]);
    const t = doc.serialize();
    expect(t).toMatch(/\(rectangle\s+\(start 1 2\)\s+\(end 3 4\)\s+\(stroke\s+\(width 0\)\s+\(type default\)\s*\)\s+\(fill\s+\(type none\)\s*\)\s+\(uuid/);
    expect(t).toMatch(/\(circle\s+\(center 5 5\)\s+\(radius 2\.54\)/);
    expect(t).toMatch(/\(arc\s+\(start 0 0\)\s+\(mid 1 -1\)\s+\(end 2 0\)/);
    expect(doc.root.child('bezier')!.child('pts')!.children('xy')).toHaveLength(4);
  });

  it('tables: border, separators, column widths, row heights, uuid, then cells', () => {
    const { doc, ed } = fresh();
    const n = ed.addTable({ x: 10, y: 20 }, [22.86, 22.86], [2.54, 2.54, 2.54]);
    expect(n.items.slice(1).map((c) => (typeof c === 'object' && 'head' in c ? c.head : c))).toEqual(['column_count', 'border', 'separators', 'column_widths', 'row_heights', 'uuid', 'cells']);
    const cells = n.child('cells')!.children('table_cell');
    expect(cells).toHaveLength(6);
    expect(getAt(cells[3]!)).toMatchObject({ x: 32.86, y: 22.54 });
    expect(doc.serialize()).toMatch(/\(table_cell ""\s+\(exclude_from_sim no\)\s+\(at 10 20 0\)\s+\(size 22\.86 2\.54\)\s+\(margins 0\.9525 0\.9525 0\.9525 0\.9525\)\s+\(span 1 1\)\s+\(fill\s+\(type none\)\s*\)\s+\(effects/);
  });

  it('images store base64 PNG in 76-character strings like KiCad', () => {
    const { doc, ed } = fresh();
    ed.addImage({ x: -71.12, y: -22.86 }, KICAD_PNG);
    const data = doc.root.child('image')!.child('data')!.items.slice(1) as string[];
    expect(data.every((s) => s.length <= 76)).toBe(true);
    expect(data.join('')).toBe(KICAD_PNG);
    expect(doc.root.child('image')!.has('scale')).toBe(false);
    // 重新讀入後一樣
    expect(SchematicDoc.parse(doc.serialize()).root.child('image')!.child('data')!.items.slice(1).join('')).toBe(KICAD_PNG);
  });
});

describe('點陣圖大小', () => {
  it('reads PNG dimensions; size is pixels / 300 PPI centred on at', () => {
    expect(imagePixelSize(KICAD_PNG)).toEqual({ w: 30, h: 20 });
    expect(imagePixelSize('AAAA')).toBeUndefined();
    const { doc, ed } = fresh();
    ed.addImage({ x: 10, y: 10 }, KICAD_PNG);
    const r = imageRect(doc.root.child('image')!)!;
    expect(r.w).toBeCloseTo(2.54);
    expect(r.h).toBeCloseTo(20 / 300 * 25.4);
    expect(r.x + r.w / 2).toBeCloseTo(10);
  });
});

/** 只有 IHDR（30×20）與 pHYs 的 PNG 開頭（不含像素資料；只用來讀大小與解析度）。 */
function pngWithPhys(ppm: number): string {
  const be = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  const chunk = (type: string, body: number[]): number[] => [...be(body.length), ...[...type].map((c) => c.charCodeAt(0)), ...body, 0, 0, 0, 0];
  const bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [...be(30), ...be(20), 8, 2, 0, 0, 0]), ...chunk('pHYs', [...be(ppm), ...be(ppm), 1]), ...chunk('IDAT', [0])];
  return btoa(String.fromCharCode(...bytes));
}

describe('點陣圖的解析度與大小（KiCad 10.0.8 實測）', () => {
  it('沒有 pHYs 時是 300 PPI；有 pHYs 時取每公尺像素 × 0.0254 的整數部分（-density 600 → 599）', () => {
    expect(imagePpi(KICAD_PNG)).toBe(300);
    expect(imagePpi(pngWithPhys(23622))).toBe(599);
    expect(imagePpi('AAAA')).toBe(300);
  });

  it('大小以 0.1 µm 的內部單位四捨五入：30×20 px、300 PPI 是 100 × 66.665 mils，縮放 0.5 是 50 × 33.335，600 PPI 的圖是 50.083 × 33.39', () => {
    const { doc, ed } = fresh();
    const n = ed.addImage({ x: 0, y: 0 }, KICAD_PNG);
    const mils = (mm: number): number => Math.round((mm / 0.0254) * 1000) / 1000;
    const a = imageInfo(n)!;
    expect([mils(a.w), mils(a.h), a.ppi]).toEqual([100, 66.665, 300]);
    ed.setImage(n, { scale: 0.5 });
    const b = imageInfo(n)!;
    expect([mils(b.w), mils(b.h)]).toEqual([50, 33.335]);
    ed.setImage(n, { scale: 2 });
    expect(mils(imageInfo(n)!.h)).toBe(133.335);
    const m = ed.addImage({ x: 0, y: 0 }, pngWithPhys(23622));
    const c = imageInfo(m)!;
    expect([mils(c.w), mils(c.h)]).toEqual([50.083, 33.39]);
    expect(doc.root.children('image')).toHaveLength(2);
  });

  it('setImage：scale 1 不寫 scale 節點、位置與資料各自可改，一個復原步驟', () => {
    const { doc, ed } = fresh();
    const n = ed.addImage({ x: 10, y: 20 }, KICAD_PNG);
    ed.setImage(n, { scale: 2, at: { x: -50.8, y: -12.7 } });
    expect(doc.serialize()).toMatch(/\(image\s+\(at -50\.8 -12\.7\)\s+\(scale 2\)\s+\(uuid/);
    ed.setImage(n, { scale: 1 });
    expect(n.child('scale')).toBeUndefined();
    ed.setImage(n, { data: 'A'.repeat(200) });
    expect(n.child('data')?.items.slice(1).map((x) => String(x).length)).toEqual([76, 76, 48]);
    const before = doc.serialize();
    ed.setImage(n, { scale: 3 });
    ed.history.undo();
    expect(doc.serialize()).toBe(before);
  });
});

describe('繪製與變換', () => {
  it('tables draw cell text, the external border and separators, all owned by the table', () => {
    const { doc, ed } = fresh();
    const n = ed.addTable({ x: 0, y: 0 }, [22.86, 22.86], [2.54, 2.54]);
    n.child('cells')!.children('table_cell')[0]!.items[1] = 'Hello';
    const sc = buildScene(doc);
    const mine = sc.prims.filter((p) => p.src === n);
    expect(mine.some((p) => p.t === 'text' && p.text === 'Hello')).toBe(true);
    expect(mine.filter((p) => p.t === 'poly').length).toBeGreaterThanOrEqual(3);
  });

  it('images give a hit rectangle without a visible stroke', () => {
    const { doc, ed } = fresh();
    const n = ed.addImage({ x: 0, y: 0 }, KICAD_PNG);
    const p = buildScene(doc).prims.find((q) => q.src === n)!;
    expect(p).toMatchObject({ t: 'poly', layer: 'image', stroke: 'none' });
  });

  it('rotating a table or image only moves its centre', () => {
    const { ed } = fresh();
    const t = ed.addTable({ x: 0, y: 0 }, [20], [10]);
    ed.rotate([t], 90);
    const cell = t.child('cells')!.child('table_cell')!;
    expect(cell.child('size')!.argNum(0)).toBe(20);
    expect(getAt(cell).angle).toBe(0);
    const im = ed.addImage({ x: 5, y: 0 }, KICAD_PNG);
    ed.move([im], 1, 2);
    expect(getAt(im)).toMatchObject({ x: 6, y: 2 });
  });
});
