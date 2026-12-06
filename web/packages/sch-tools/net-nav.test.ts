import { describe, expect, it } from 'vitest';
import { SchematicDoc, newUuid } from '@webos/eda-core';
import { demoSchematic, demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import { SchEditor, buildGraph, buildNetNavigator, filterNavNets, loadDesign, matchNetFilter, navSheetPath, type NavNet } from './index';

const mils = (mm: number): string => `${Math.round((mm / 0.0254) * 1e4) / 1e4} mils`;

function nav(doc: SchematicDoc, sheets: Record<string, SchematicDoc> = {}): NavNet[] {
  const d = loadDesign(doc, (f) => sheets[f], { rootFile: 'root.kicad_sch', projectName: 'root' });
  return buildNetNavigator(d, buildGraph(d), mils);
}

describe('Net Navigator tree', () => {
  it('lists nets (labels and pins) with KiCad names, sheet node and item text', () => {
    const nets = nav(demoSchematic(demoSymbolLib()));
    expect(nets.map((n) => n.name)).toEqual(['/SIG', 'GND', 'Net-(U1-OUT)', 'unconnected-(R2-~-Pad2)', 'unconnected-(U1-VCC-Pad4)', 'VIN']);
    const sig = nets[0]!;
    expect(sig.sheets).toHaveLength(1);
    expect(sig.sheets[0]!.path).toBe('Root');
    // 物件依顯示文字排序：Label 在 Symbol 之前；腳位文字沒有座標
    expect(sig.sheets[0]!.items.map((i) => i.text)).toEqual(["Label 'SIG' at (2755.9055 mils, 2400 mils)", "Symbol 'R1' pin '2'", "Symbol 'U1' pin '1'"]);
    expect(nets.find((n) => n.name === 'VIN')!.sheets[0]!.items[0]!.text).toBe("Global label 'VIN' at (2000 mils, 1574.8031 mils)");
    // 電源符號的腳位也列出
    expect(nets.find((n) => n.name === 'GND')!.sheets[0]!.items.map((i) => i.text)).toContain("Symbol '#PWR01' pin '1'");
  });

  it('shows items per sheet instance with Root/Sub paths, sheet pins and hierarchical labels', () => {
    const root = SchematicDoc.create({ uuid: newUuid() });
    const ed = new SchEditor(root, { projectName: 'root' });
    const { node } = ed.addSheet({ name: 'Sub', file: 'sub.kicad_sch', at: { x: 120.65, y: 30.48 } });
    const pin = ed.addSheetPin(node, 'HP', 'input', 'left');
    const at = pin.child('at')!;
    const px = Number(at.arg(0)), py = Number(at.arg(1));
    root.addWire({ x: 90, y: py }, { x: px, y: py });
    root.addLabel('ROOTW', { x: 90, y: py });
    root.addGlobalLabel('GL', 'input', { x: 90, y: 70 }, 0);
    const child = SchematicDoc.create({ uuid: newUuid() });
    child.addHierLabel('HP', 'input', { x: 50.8, y: 40 }, 0);
    child.addWire({ x: 50.8, y: 40 }, { x: 70, y: 40 });
    child.addLabel('LOCAL', { x: 70, y: 40 });
    child.addGlobalLabel('GL', 'input', { x: 50.8, y: 80 }, 0);
    const nets = nav(root, { 'sub.kicad_sch': child });
    const rootw = nets.find((n) => n.name === '/ROOTW')!;
    expect(rootw.sheets.map((s) => s.path)).toEqual(['Root', 'Root/Sub']);
    expect(rootw.sheets[0]!.items.map((i) => i.text)).toContain("Sheet 'Sub' pin 'HP'");
    expect(rootw.sheets[1]!.items.map((i) => i.text)).toContainEqual(expect.stringMatching(/^Hierarchical label 'HP' at \(2000 mils, /));
    const gl = nets.find((n) => n.name === 'GL')!;
    expect(gl.sheets.map((s) => s.path)).toEqual(['Root', 'Root/Sub']);
    expect(navSheetPath('/')).toBe('Root');
    expect(navSheetPath('/A/B/')).toBe('Root/A/B');
  });

  it('skips nets that have no label or pin (plain wires)', () => {
    const doc = SchematicDoc.create({ uuid: newUuid() });
    doc.addWire({ x: 10, y: 10 }, { x: 20, y: 10 });
    expect(nav(doc)).toEqual([]);
  });
});

describe('Net Navigator filter (recorded from KiCad 10.0.8)', () => {
  const nets = ['unconnected-(R3-Pad1)', 'GNET', 'GND', '/NET_A', '/NET_B'];
  const w = (f: string): string[] => nets.filter((n) => matchNetFilter(n, f, 'wildcard'));
  const r = (f: string): string[] => nets.filter((n) => matchNetFilter(n, f, 'regex'));

  it('wildcard mode: plain text is a case-insensitive substring', () => {
    expect(w('net_a')).toEqual(['/NET_A']);
    expect(w('ET_')).toEqual(['/NET_A', '/NET_B']);
    expect(w('gnd')).toEqual(['GND']);
    expect(w('unconnected')).toEqual(['unconnected-(R3-Pad1)']);
    expect(w('/')).toEqual(['/NET_A', '/NET_B']);
    // 空白不修剪
    expect(w('NET_A ')).toEqual([]);
    expect(w(' NET')).toEqual([]);
    // 只比對網路名稱
    expect(w('R1')).toEqual([]);
    expect(w('Root')).toEqual([]);
    expect(w('zzz')).toEqual([]);
  });

  it('wildcard mode: * and ? match the whole name, including the leading "/" of local nets', () => {
    expect(w('*NET_A')).toEqual(['/NET_A']);
    expect(w('NET_A*')).toEqual([]);
    expect(w('N*A')).toEqual([]);
    expect(w('n?t_a')).toEqual([]);
    expect(w('?et_a')).toEqual([]);
    expect(w('*NET*')).toEqual(['GNET', '/NET_A', '/NET_B']);
    expect(w('/NET*')).toEqual(['/NET_A', '/NET_B']);
    expect(w('/NET_?')).toEqual(['/NET_A', '/NET_B']);
    expect(w('GN*')).toEqual(['GNET', 'GND']);
    expect(w('gn*')).toEqual(['GNET', 'GND']);
    expect(w('*_A')).toEqual(['/NET_A']);
    expect(w('G?D')).toEqual(['GND']);
    expect(w('*')).toEqual(nets);
    expect(w('?')).toEqual([]);
  });

  it('wildcard mode escapes regex characters in the pattern', () => {
    expect(matchNetFilter('/D[0..3]', '/D[0..3]', 'wildcard')).toBe(true);
    expect(matchNetFilter('/D[0..3]', '/D[*', 'wildcard')).toBe(true);
    expect(matchNetFilter('/Dx', '/D.*', 'wildcard')).toBe(false);
  });

  it('regex mode: case-insensitive search with anchors', () => {
    expect(r('NET_[AB]')).toEqual(['/NET_A', '/NET_B']);
    expect(r('^/NET')).toEqual(['/NET_A', '/NET_B']);
    expect(r('net_a$')).toEqual(['/NET_A']);
    expect(r('NET.*')).toEqual(['GNET', '/NET_A', '/NET_B']);
    expect(r('NET_A')).toEqual(['/NET_A']);
    expect(r('^GND$')).toEqual(['GND']);
    expect(r('R1')).toEqual([]);
    // 寫錯的正規表示式沒有東西符合
    expect(r('[')).toEqual([]);
  });

  it('an empty filter keeps everything', () => {
    const list: NavNet[] = nets.map((name, net) => ({ name, net, sheets: [] }));
    expect(filterNavNets(list, '', 'regex')).toHaveLength(5);
    expect(filterNavNets(list, 'gn*', 'wildcard').map((n) => n.name)).toEqual(['GNET', 'GND']);
  });
});
