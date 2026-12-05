// Place 選單的圖形（D12A-48）：檔案格式依 KiCad 10.0.8 的錄製（kicad10/dialogs/draw/）。
import { describe, expect, it } from 'vitest';
import { SchematicDoc, getAt, newUuid } from '@webos/eda-core';
import { SchEditor, buildScene, imagePixelSize, imageRect } from './index';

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
