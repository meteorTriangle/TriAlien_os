// Drag net collisions（D12A-74）：拖曳時腳位落在其他具名網路上；規格見 drag-collision.ts。
import { describe, expect, it } from 'vitest';
import { SchematicDoc, newUuid, type SList } from '@webos/eda-core';
import { demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import { SchEditor, buildGraph, collisionColors, dragCollisions, loadDesign, symbolPinPositions } from './index';

/** 與錄製（draggen.py）相同：R1 接 NET_A／NET_B，R2 接 NET_C／NET_D，各在腳位外接一段導線與標籤。 */
function scene(label2 = true) {
  const doc = SchematicDoc.create({ uuid: newUuid() });
  const ed = new SchEditor(doc);
  const res = demoSymbolLib().resolve('RES')!;
  const r1 = ed.placeSymbol({ libId: 'Device:R', libSymbol: res, at: { x: 50.8, y: 50.8 }, reference: 'R1', value: '10k' });
  const r2 = ed.placeSymbol({ libId: 'Device:R', libSymbol: res, at: { x: 101.6, y: 50.8 }, reference: 'R2', value: '1k' });
  const hang = (n: SList, names: [string, string] | undefined): void => {
    symbolPinPositions(doc, n).forEach(({ at }, i) => {
      const end = { x: at.x + (i === 0 ? -7.62 : 7.62), y: at.y };
      doc.addWire(at, end);
      if (names) doc.addLabel(names[i]!, end);
    });
  };
  hang(r1, ['NET_A', 'NET_B']);
  hang(r2, label2 ? ['NET_C', 'NET_D'] : undefined);
  const design = loadDesign(doc, () => undefined, { rootFile: 'root.kicad_sch', projectName: 'root' });
  return { doc, r1, r2, graph: buildGraph(design), sheet: design.sheets[0]!.index };
}

describe('Drag net collisions', () => {
  it('R1 拖到 R2 上：兩個腳位各一處碰撞（位置是腳位的新位置）', () => {
    const { r1, r2, graph, sheet, doc } = scene();
    const out = dragCollisions(graph, sheet, new Set([r1]), { x: 50.8, y: 0 });
    const r2pins = symbolPinPositions(doc, r2).map((p) => p.at);
    expect(out).toHaveLength(2);
    for (const p of out) expect(r2pins.some((q) => Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6)).toBe(true);
  });

  it('沒有落在其他網路上：沒有碰撞；位移為 0 也沒有', () => {
    const { r1, graph, sheet } = scene();
    expect(dragCollisions(graph, sheet, new Set([r1]), { x: 25.4, y: 12.7 })).toEqual([]);
    expect(dragCollisions(graph, sheet, new Set([r1]), { x: 0, y: 0 })).toEqual([]);
  });

  it('腳位落在別的網路的導線上也算（不一定在腳位上）', () => {
    const { r1, graph, sheet } = scene();
    // R2 左腳的導線從 x=89.916 到 82.296 附近，把 R1 的右腳（約 x=53）移上去
    const pins = graph.bySheet.get(sheet)!.filter((i) => i.kind === 'pin' && i.pin?.symbolNode === r1);
    const right = pins.reduce((a, b) => (a.at.x > b.at.x ? a : b));
    const wire = graph.bySheet.get(sheet)!.find((i) => i.kind === 'wire' && i.end && Math.abs(i.at.y - right.at.y) < 1e-6 && i.at.x > 70)!;
    const target = { x: (wire.at.x + wire.end!.x) / 2, y: wire.at.y };
    const out = dragCollisions(graph, sheet, new Set([r1]), { x: target.x - right.at.x, y: target.y - right.at.y });
    expect(out).toHaveLength(1);
    expect(out[0]!.x).toBeCloseTo(target.x, 6);
  });

  it('對方沒有名稱（只靠腳位自動命名）不算碰撞', () => {
    const { r1, graph, sheet } = scene(false);
    expect(dragCollisions(graph, sheet, new Set([r1]), { x: 50.8, y: 0 })).toEqual([]);
  });

  it('沒有被拖曳的符號：沒有碰撞', () => {
    const { graph, sheet } = scene();
    expect(dragCollisions(graph, sheet, new Set(), { x: 50.8, y: 0 })).toEqual([]);
  });
});

describe('碰撞圓圈的顏色', () => {
  it('以 Drag net collisions 的色彩：填色 0.08 倍、外圈 0.8 倍透明度（實測 KiCad Default）', () => {
    expect(collisionColors('rgba(230, 9, 13, 0.8)')).toEqual({ fill: 'rgba(230, 9, 13, 0.064)', ring: 'rgba(230, 9, 13, 0.64)' });
    expect(collisionColors('#ff0000')).toEqual({ fill: 'rgba(255, 0, 0, 0.08)', ring: 'rgba(255, 0, 0, 0.8)' });
  });
});
