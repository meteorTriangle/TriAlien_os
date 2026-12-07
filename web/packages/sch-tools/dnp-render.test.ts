// DNP 的繪製（D12A-74）：變暗的顏色與 X 標記；幾何與顏色的規格見 dnp.ts。
import { afterEach, describe, expect, it } from 'vitest';
import { SchematicDoc, newUuid } from '@webos/eda-core';
import { demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import { COLORS, SchEditor, applyPalette, buildScene, resetPalette } from './index';
import { DNP_STROKE_MM } from './dnp';

const setup = (dnp: boolean) => {
  const doc = SchematicDoc.create({ uuid: newUuid() });
  const ed = new SchEditor(doc);
  const n = ed.placeSymbol({ libId: 'Device:R', libSymbol: demoSymbolLib().resolve('RES')!, at: { x: 50.8, y: 50.8 }, reference: 'R1', value: '10k' });
  if (dnp) ed.setAttribute([n], 'dnp', true);
  return { doc, ed, n };
};

afterEach(() => resetPalette());

describe('DNP 符號', () => {
  it('沒有 DNP：不加 X，顏色是色盤的顏色', () => {
    const { doc, n } = setup(false);
    const prims = buildScene(doc).prims.filter((p) => p.src === n);
    expect(prims.some((p) => p.t === 'poly' && p.stroke === COLORS.dnp)).toBe(false);
    expect(prims.some((p) => p.t === 'poly' && p.stroke === COLORS.body)).toBe(true);
  });

  it('DNP：本體、腳位與欄位變暗，另加兩條不可選取的 X（DNP markers 的顏色、18 mil）', () => {
    const { doc, n } = setup(true);
    const sc = buildScene(doc);
    const own = sc.prims.filter((p) => p.src === n);
    expect(own.length).toBeGreaterThan(0);
    for (const p of own) {
      const c = p.t === 'text' ? p.color : p.stroke;
      expect(c).not.toBe(COLORS.body);
      expect(c).not.toBe(COLORS.reference);
    }
    const x = sc.prims.filter((p) => p.t === 'poly' && p.stroke === COLORS.dnp);
    expect(x).toHaveLength(2);
    for (const p of x) {
      expect(p.src).toBeUndefined();
      expect(p.t === 'poly' && p.width).toBeCloseTo(DNP_STROKE_MM, 4);
    }
    // KiCad Default 的 body（#840000）在背景（#f5f4ef）上變成 #9b9b98
    expect(own.some((p) => p.t === 'poly' && p.stroke === '#9b9b98')).toBe(true);
  });

  it('X 在符號本體之外（腳位只放大到 KiCad 的比例，不一定蓋住腳尖）', () => {
    const { doc, n } = setup(true);
    const sc = buildScene(doc);
    const own = sc.prims.filter((p) => p.src === n && p.t === 'poly' && p.layer === 'symbol' && p.stroke !== COLORS.dnp);
    const xs = own.flatMap((p) => (p.t === 'poly' ? p.pts.map((q) => q.x) : []));
    const ys = own.flatMap((p) => (p.t === 'poly' ? p.pts.map((q) => q.y) : []));
    const [a, b] = sc.prims.filter((p) => p.t === 'poly' && p.stroke === COLORS.dnp) as { pts: { x: number; y: number }[] }[];
    for (const [p, q] of [[a!.pts[0]!, a!.pts[1]!], [b!.pts[0]!, b!.pts[1]!]]) {
      expect(Math.min(p!.x, q!.x)).toBeLessThanOrEqual(Math.min(...xs));
      expect(Math.max(p!.x, q!.x)).toBeGreaterThanOrEqual(Math.max(...xs));
      expect(Math.min(p!.y, q!.y)).toBeLessThanOrEqual(Math.min(...ys));
      expect(Math.max(p!.y, q!.y)).toBeGreaterThanOrEqual(Math.max(...ys));
    }
  });

  it('依色盤：DNP 顏色與背景改變後，變暗與 X 跟著變', () => {
    const { doc, n } = setup(true);
    applyPalette({ dnp: '#00ff00', background: '#000000' });
    const sc = buildScene(doc);
    expect(sc.prims.filter((p) => p.t === 'poly' && p.stroke === '#00ff00')).toHaveLength(2);
    // #840000 的明度灰 66 與黑色各一半 = 33
    expect(sc.prims.some((p) => p.src === n && p.t === 'poly' && p.stroke === '#212121')).toBe(true);
  });
});

describe('DNP 圖紙', () => {
  it('圖紙的框、欄位變暗並加兩條 X', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(doc);
    const { node } = ed.addSheet({ name: 'Sub', file: 'sub.kicad_sch', at: { x: 50.8, y: 50.8 }, createChild: true });
    ed.setAttribute([node], 'dnp', true);
    const sc = buildScene(doc);
    const x = sc.prims.filter((p) => p.t === 'poly' && p.stroke === COLORS.dnp);
    expect(x).toHaveLength(2);
    const frame = sc.prims.find((p) => p.src === node && p.layer === 'sheet' && p.t === 'poly')!;
    expect(frame.t === 'poly' && frame.stroke).not.toBe(COLORS.sheet);
  });
});

describe('規則區域（Colors › Rule areas）', () => {
  const RA = `(kicad_sch (version 20260306) (generator "eeschema") (generator_version "10.0") (uuid "11111111-2222-4333-8444-555555555555") (paper "A4")
	(rule_area (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no)
		(polyline (pts (xy 10 10) (xy 50 10) (xy 50 40) (xy 20 40)) (stroke (width 0) (type dash)) (fill (type none)) (uuid "ac2eaf10-69a9-4757-854a-aa861cbc4dde"))))`;
  const scene = () => buildScene(SchematicDoc.parse(RA));

  it('畫成封閉的虛線多邊形，顏色是 Rule areas 的色彩，線寬 0 時用預設線寬', () => {
    const p = scene().prims.find((q) => q.t === 'poly' && q.dash === 'dash');
    expect(p).toBeTruthy();
    expect(p!.t === 'poly' && p!.closed).toBe(true);
    expect(p!.t === 'poly' && p!.pts).toHaveLength(4);
    expect(p!.t === 'poly' && p!.stroke).toBe(COLORS.ruleArea);
    expect(p!.t === 'poly' && p!.width).toBeCloseTo(0.1524, 4);
  });

  it('改色盤後跟著變；選取的對象是 rule_area 節點', () => {
    applyPalette({ ruleArea: '#123456' });
    const p = scene().prims.find((q) => q.t === 'poly' && q.dash === 'dash')!;
    expect(p.t === 'poly' && p.stroke).toBe('#123456');
    expect(p.src?.head).toBe('rule_area');
  });
});
