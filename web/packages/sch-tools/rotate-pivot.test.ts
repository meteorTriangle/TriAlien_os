// 單一圖形物件旋轉（R）、鏡射（X＝左右、Y＝上下）的樞紐。期望值是 KiCad 10.0.8 的實測存檔：
// `scripts/kicad10-ui/dialogs/rec-rotate.sh`、`rec-rotate2.sh`（每種物件一份原理圖，全選後按鍵、存檔）。
import { describe, expect, it } from 'vitest';
import { SList, SchematicDoc, readPts } from '@webos/eda-core';
import { SchEditor } from './index';

const HEAD = '(kicad_sch (version 20260306) (generator "eeschema") (uuid "11111111-1111-1111-1111-111111111111") (paper "A4") (lib_symbols)';
const TAIL = '(sheet_instances (path "/" (page "1"))))';
const S = '(stroke (width 0) (type default))';
const F = '(fill (type none))';

type P = [number, number];
interface Case {
  name: string;
  body: string;
  /** 'r' 旋轉 90° 逆時針；'x'＝Mirror Horizontally；'y'＝Mirror Vertically。 */
  expect: { r?: P[]; x?: P[]; y?: P[] };
}

// 期望值依序是節點內的點：導線／折線／規則區域＝各個 xy；矩形＝start、end；圓＝center；弧＝start、mid、end。
const CASES: Case[] = [
  { name: '導線（水平）', body: `(wire (pts (xy 80 100) (xy 120 100)) ${S})`, expect: { r: [[120, 140], [120, 100]], x: [[80, 100], [40, 100]], y: [[80, 100], [120, 100]] } },
  { name: '導線（垂直）', body: `(wire (pts (xy 100 80) (xy 100 120)) ${S})`, expect: { r: [[60, 120], [100, 120]], x: [[100, 80], [100, 120]], y: [[100, 80], [100, 40]] } },
  { name: '導線（方向相反）', body: `(wire (pts (xy 120 100) (xy 80 100)) ${S})`, expect: { r: [[80, 60], [80, 100]], x: [[120, 100], [160, 100]], y: [[120, 100], [80, 100]] } },
  { name: '導線（長）', body: `(wire (pts (xy 70 100) (xy 130 100)) ${S})`, expect: { r: [[130, 160], [130, 100]], x: [[70, 100], [10, 100]], y: [[70, 100], [130, 100]] } },
  { name: '匯流排', body: `(bus (pts (xy 80 100) (xy 120 100)) ${S})`, expect: { r: [[120, 140], [120, 100]], x: [[80, 100], [40, 100]], y: [[80, 100], [120, 100]] } },
  { name: '兩點折線（＝SCH_LINE）', body: `(polyline (pts (xy 80 100) (xy 120 90)) ${S})`, expect: { r: [[130, 130], [120, 90]], x: [[80, 100], [40, 90]], y: [[80, 100], [120, 110]] } },
  { name: '三點折線', body: `(polyline (pts (xy 80 100) (xy 120 90) (xy 110 110)) ${S})`, expect: { r: [[100, 119.39], [90, 79.39], [110, 89.39]], x: [[80, 100], [40, 90], [50, 110]], y: [[80, 100], [120, 110], [110, 90]] } },
  {
    name: '規則區域',
    body: `(rule_area (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (polyline (pts (xy 100 100) (xy 140 100) (xy 120 130)) (stroke (width 0) (type dash)) ${F}))`,
    expect: { r: [[105.08, 134.95], [105.08, 94.95], [135.08, 114.95]], x: [[100, 100], [60, 100], [80, 130]], y: [[100, 100], [140, 100], [120, 70]] },
  },
  { name: '矩形', body: `(rectangle (start 90.17 95.25) (end 110.49 105.41) ${S} ${F})`, expect: { r: [[95.25, 90.17], [105.41, 110.49]], x: [[69.85, 95.25], [90.17, 105.41]], y: [[90.17, 85.09], [110.49, 95.25]] } },
  { name: '圓', body: `(circle (center 100 100) (radius 10) ${S} ${F})`, expect: { r: [[100, 99.39]], x: [[100, 100]], y: [[100, 100]] } },
  // 弧：鏡射後 KiCad 把 start 與 end 對調（維持原本的轉向）
  { name: '弧', body: `(arc (start 100 90) (mid 110 100) (end 100 110) ${S} ${F})`, expect: { r: [[95.08, 104.47], [105.08, 94.47], [115.08, 104.47]], x: [[100, 110], [90, 100], [100, 90]], y: [[100, 90], [110, 100], [100, 110]] } },
];

function pointsOf(n: SList): P[] {
  const poly = n.head === 'rule_area' ? n.child('polyline')! : n;
  const pts = poly.child('pts');
  if (pts) return readPts(pts).map((p) => [p.x, p.y]);
  const at = (name: string): P => [Number(n.child(name)!.items[1]), Number(n.child(name)!.items[2])];
  if (n.head === 'rectangle') return [at('start'), at('end')];
  if (n.head === 'circle') return [at('center')];
  return [at('start'), at('mid'), at('end')];
}

function run(c: Case, key: 'r' | 'x' | 'y'): P[] {
  const doc = SchematicDoc.parse(`${HEAD}\n${c.body}\n${TAIL}`);
  const ed = new SchEditor(doc);
  const n = doc.root.child(c.body.slice(1, c.body.indexOf(' ')))!;
  if (key === 'r') ed.rotate([n], 90);
  else if (key === 'x') ed.mirror([n], 'y'); // X 鍵＝Mirror Horizontally＝App 的 mirrorSelection('y')
  else ed.mirror([n], 'x');
  return pointsOf(n);
}

describe('單一圖形物件的旋轉／鏡射樞紐（KiCad 10.0.8 實測）', () => {
  for (const c of CASES) {
    for (const key of ['r', 'x', 'y'] as const) {
      it(`${c.name}：${key === 'r' ? 'R 旋轉' : key === 'x' ? 'X 左右鏡射' : 'Y 上下鏡射'}`, () => {
        const got = run(c, key);
        const want = c.expect[key]!;
        expect(got).toHaveLength(want.length);
        got.forEach((p, i) => {
          expect(p[0]).toBeCloseTo(want[i]![0], 3);
          expect(p[1]).toBeCloseTo(want[i]![1], 3);
        });
      });
    }
  }

  it('多個物件：樞紐是選取外框中心，對齊 0.635 mm 半格（T 形兩條導線）', () => {
    const doc = SchematicDoc.parse(`${HEAD}\n(wire (pts (xy 80 100) (xy 120 100)) ${S})\n(wire (pts (xy 100 80) (xy 100 100)) ${S})\n${TAIL}`);
    const ed = new SchEditor(doc);
    ed.rotate(doc.wires(), 90);
    // KiCad：外框中心 (100, 90) → 半格 (99.695, 90.17)；原本在 (100,100) 的交點轉到 (109.525, 89.865)
    const pts = doc.wires().flatMap((w) => readPts(w.child('pts')!));
    expect(pts.some((p) => Math.abs(p.x - 109.525) < 1e-3 && Math.abs(p.y - 89.865) < 1e-3)).toBe(true);
  });
});
