// 規則區域（rule_area）：檔案格式、編輯、屬性、點編輯。格式對照 KiCad 10.0.8 存出的檔案（fixtures/rule-area-kicad10.kicad_sch）。
import { describe, expect, it } from 'vitest';
import { SList, SchematicDoc, newUuid, readPts, serializeNode } from '@webos/eda-core';
import { SchEditor, attributeOn, movePoint, pointHandles } from './index';
import { readFileSync } from 'node:fs';

const KICAD = readFileSync(new URL('./fixtures/rule-area-kicad10.kicad_sch', import.meta.url), 'utf8');
const KICAD_PTS = [
  { x: -99.06, y: -50.8 },
  { x: -43.18, y: -50.8 },
  { x: -43.18, y: -8.89 },
  { x: -57.15, y: 5.08 },
  { x: -82.55, y: 5.08 },
  { x: -99.06, y: -11.43 },
];

const fresh = (): { doc: SchematicDoc; ed: SchEditor } => {
  const doc = SchematicDoc.create({ uuid: newUuid() });
  return { doc, ed: new SchEditor(doc) };
};

/** 把 uuid 換成固定值再序列化，方便比對結構。 */
const norm = (n: SList): string => serializeNode(n).replace(/\(uuid "[^"]+"\)/g, '(uuid "X")').replace(/\s+/g, ' ');

describe('規則區域的檔案格式', () => {
  it('與 KiCad 10.0.8 存出的 rule_area 相同（欄位、順序、dash、無填色）', () => {
    const kicad = SchematicDoc.parse(KICAD).children('rule_area')[0]!;
    expect(readPts(kicad.child('polyline')!.child('pts'))).toEqual(KICAD_PTS);
    const { doc, ed } = fresh();
    const n = ed.addRuleArea(KICAD_PTS)!;
    expect(n).toBeTruthy();
    expect(doc.children('rule_area')).toHaveLength(1);
    expect(norm(n)).toBe(norm(kicad));
  });

  it('結尾回到起點的點、重複的點、少於三點', () => {
    const { ed } = fresh();
    const n = ed.addRuleArea([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 10 }, { x: 0, y: 0 }])!;
    expect(readPts(n.child('polyline')!.child('pts'))).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
    expect(ed.addRuleArea([{ x: 0, y: 0 }, { x: 5, y: 5 }])).toBeUndefined();
  });

  it('寫出後再讀回，存檔內容不變（往返）', () => {
    const doc = SchematicDoc.parse(KICAD);
    expect(SchematicDoc.parse(doc.serialize()).serialize()).toBe(doc.serialize());
  });
});

describe('規則區域的編輯', () => {
  const setup = () => {
    const { doc, ed } = fresh();
    const n = ed.addRuleArea([{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }])!;
    return { doc, ed, n };
  };
  const pts = (n: SList) => readPts(n.child('polyline')!.child('pts'));

  it('移動、旋轉、鏡射都作用在多邊形的點，並可復原', () => {
    const { ed, n } = setup();
    ed.move([n], 5.08, -2.54);
    expect(pts(n)[0]).toEqual({ x: 15.08, y: 7.46 });
    ed.undo();
    expect(pts(n)[0]).toEqual({ x: 10, y: 10 });
    ed.mirror([n], 'y', { x: 20, y: 20 });
    expect(pts(n).map((p) => p.x)).toEqual([30, 10, 10, 30]);
    ed.rotate([n], 90, { x: 20, y: 20 });
    expect(pts(n)).toHaveLength(4);
  });

  it('刪除', () => {
    const { doc, ed, n } = setup();
    ed.delete([n]);
    expect(doc.children('rule_area')).toHaveLength(0);
  });

  it('屬性：Exclude from Simulation／BOM／Board、DNP（沒有 Position Files）', () => {
    const { ed, n } = setup();
    expect(attributeOn(n, 'dnp')).toBe(false);
    ed.setAttribute([n], 'dnp', true);
    ed.setAttribute([n], 'excludeFromBom', true);
    ed.setAttribute([n], 'excludeFromPosFiles', true);
    expect(attributeOn(n, 'dnp')).toBe(true);
    expect(n.child('in_bom')?.text('in_bom') ?? n.flag('in_bom', true)).toBe(false);
    expect(n.child('in_pos_files')).toBeUndefined();
    expect(n.items.filter((x) => x instanceof SList).map((x) => (x as SList).head)).toEqual(['exclude_from_sim', 'in_bom', 'on_board', 'dnp', 'polyline']);
  });
});

describe('規則區域的點編輯', () => {
  it('頂點與每一邊（含封閉邊）的中點把手', () => {
    const { ed } = fresh();
    const n = ed.addRuleArea([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }])!;
    const h = pointHandles(n);
    expect(h.filter((x) => x.kind === 'vertex')).toHaveLength(4);
    const edges = h.filter((x) => x.kind === 'edge');
    expect(edges.map((x) => x.at)).toEqual([{ x: 10, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 20 }, { x: 0, y: 10 }]);
  });

  it('拖頂點改點；拖邊的中點在該邊插入新頂點（封閉邊插在最後）', () => {
    const { ed } = fresh();
    const n = ed.addRuleArea([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }])!;
    const pts = () => readPts(n.child('polyline')!.child('pts'));
    movePoint(n, 2, { x: 25, y: 25 });
    expect(pts()[2]).toEqual({ x: 25, y: 25 });
    movePoint(n, 4, { x: 10, y: -5 }); // 第 0 邊（0→1）的中點
    expect(pts()).toHaveLength(5);
    expect(pts()[1]).toEqual({ x: 10, y: -5 });
    const last = pointHandles(n).filter((x) => x.kind === 'edge').pop()!;
    movePoint(n, last.id, { x: -5, y: 10 }); // 封閉邊（最後一點→第一點）
    expect(pts()).toHaveLength(6);
    expect(pts()[5]).toEqual({ x: -5, y: 10 });
  });
});
