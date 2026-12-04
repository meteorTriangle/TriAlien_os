import type { SchematicDoc as SchDoc } from '../model/schematic';
import { SchematicDoc } from '../model/schematic';
import { demoSymbolLib, ROOT_UUID } from './fixtures';

/** 小型原理圖情境：用來和 kicad-cli 的網表逐一比對連通性規則（由 oracle.test.ts 使用）。 */
export interface Scenario {
  name: string;
  doc: SchDoc;
  /** 子圖紙檔案（檔名 → 文件）。 */
  sheets?: Record<string, SchDoc>;
  /** 已知與 kicad-cli 的差異（net 名稱）；腳位歸屬必須一致。 */
  knownNameDiff?: string;
}

const SHEET = '22222222-2222-4222-8222-222222222222';
const CHILD = '33333333-3333-4333-8333-333333333333';
const prj = 'exp';

export function scenarios(): Scenario[] {
  const lib = demoSymbolLib();
  const R = lib.resolve('RES')!;
  const GND = lib.resolve('GNDPWR')!;
  const mk = (uuid = ROOT_UUID): SchDoc => SchematicDoc.create({ uuid });
  const addR = (d: SchDoc, x: number, y: number, ref: string, o: { angle?: number; mirror?: 'x' | 'y'; path?: string } = {}): void => void d.addSymbol({ libId: 'D:RES', libSymbol: R, at: { x, y }, reference: ref, project: prj, ...o });
  const out: Scenario[] = [];

  {
    const d = mk();
    addR(d, 50, 50, 'R1');
    addR(d, 70, 50, 'R2');
    d.addWire({ x: 40, y: 40 }, { x: 70, y: 40 });
    d.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d.addWire({ x: 70, y: 46.19 }, { x: 70, y: 40 });
    out.push({ name: 'wire end on the middle of another wire does not connect', doc: d });
    const d2 = mk();
    addR(d2, 50, 50, 'R1');
    addR(d2, 70, 50, 'R2');
    d2.addWire({ x: 50, y: 46.19 }, { x: 90, y: 46.19 });
    out.push({ name: 'pin in the middle of a wire does not connect', doc: d2 });
    const d3 = mk();
    addR(d3, 50, 50, 'R1');
    addR(d3, 70, 50, 'R2');
    d3.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d3.addWire({ x: 70, y: 46.19 }, { x: 70, y: 40 });
    d3.addLabel('A', { x: 50, y: 43 });
    d3.addLabel('A', { x: 70, y: 43 });
    out.push({ name: 'labels in the middle of wires connect by name', doc: d3 });
    const d4 = mk();
    addR(d4, 50, 50, 'R1');
    addR(d4, 70, 50, 'R2');
    d4.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d4.addWire({ x: 70, y: 46.19 }, { x: 70, y: 40 });
    d4.addLabel('NET', { x: 50, y: 40 });
    d4.addGlobalLabel('NET', 'input', { x: 70, y: 40 });
    out.push({ name: 'local label joins a global label with the same name on the sheet', doc: d4 });
    const d5 = mk();
    addR(d5, 50, 50, 'R1');
    addR(d5, 80, 50, 'R2');
    d5.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d5.addWire({ x: 80, y: 46.19 }, { x: 80, y: 40 });
    d5.addLabel('GND', { x: 50, y: 40 });
    d5.addSymbol({ libId: 'power:GNDPWR', libSymbol: GND, at: { x: 80, y: 40 }, reference: '#PWR01', project: prj, angle: 180 });
    out.push({ name: 'local label joins a power symbol of the same name', doc: d5 });
    const d6 = mk();
    addR(d6, 50, 50, 'R1');
    addR(d6, 80, 50, 'R2');
    d6.addWire({ x: 50, y: 46.19 }, { x: 50, y: 40 });
    d6.addWire({ x: 80, y: 46.19 }, { x: 80, y: 40 });
    d6.addLabel('NET', { x: 50, y: 40 });
    d6.addLabel('net', { x: 80, y: 40 });
    out.push({ name: 'label names are case sensitive', doc: d6 });
  }

  for (const [angle, mirror] of [[0, undefined], [90, undefined], [180, undefined], [270, undefined], [0, 'x'], [0, 'y'], [90, 'x'], [90, 'y'], [270, 'x'], [270, 'y']] as const) {
    const d = mk();
    addR(d, 100, 100, 'R1', { angle, mirror });
    d.addGlobalLabel('UP', 'input', { x: 100, y: 96.19 });
    d.addGlobalLabel('DOWN', 'input', { x: 100, y: 103.81 });
    d.addGlobalLabel('LEFT', 'input', { x: 96.19, y: 100 });
    d.addGlobalLabel('RIGHT', 'input', { x: 103.81, y: 100 });
    out.push({ name: `symbol rotation ${angle} mirror ${mirror ?? 'none'}`, doc: d });
  }

  const hier = (o: { rootLabel?: string; childLabel?: string; childGlobal?: string }): Scenario['doc'] & { __sheets?: Record<string, SchDoc> } => {
    const d = mk();
    const c = mk(CHILD);
    addR(d, 50, 50, 'R1');
    d.addWire({ x: 50, y: 46.19 }, { x: 50, y: 30 });
    d.addWire({ x: 50, y: 30 }, { x: 90, y: 30 });
    const sh = d.addSheet({ at: { x: 90, y: 20 }, size: { x: 30, y: 20 }, name: 'child', file: 'child.kicad_sch', uuid: SHEET, project: prj, path: `/${ROOT_UUID}` });
    d.addSheetPin(sh, 'X', 'input', { x: 90, y: 30 }, 180);
    if (o.rootLabel) d.addLabel(o.rootLabel, { x: 60, y: 30 });
    addR(c, 150, 50, 'R2', { path: `/${ROOT_UUID}/${SHEET}` });
    c.addWire({ x: 150, y: 46.19 }, { x: 150, y: 30 });
    c.addWire({ x: 150, y: 30 }, { x: 130, y: 30 });
    c.addHierLabel('X', 'input', { x: 130, y: 30 });
    if (o.childLabel) c.addLabel(o.childLabel, { x: 140, y: 30 });
    if (o.childGlobal) c.addGlobalLabel(o.childGlobal, 'input', { x: 150, y: 38 });
    return Object.assign(d, { __sheets: { 'child.kicad_sch': c } });
  };
  for (const [name, o] of [['sheet pin + hier label only', {}], ['child local label beats sheet pin', { childLabel: 'FOO' }], ['root label beats hier label', { rootLabel: 'BAR' }], ['root label vs child label: root wins (hierarchical link)', { rootLabel: 'BAR', childLabel: 'FOO' }], ['child global label names the net', { childGlobal: 'GG' }], ['root label with the same text as the hier label', { rootLabel: 'X' }]] as const) {
    const d = hier(o);
    out.push({ name: `hierarchy: ${name}`, doc: d, sheets: d.__sheets });
  }

  const bus = (o: { rootBusLabel?: string; rootWireLabel?: string; childWireLabel?: string }): Scenario['doc'] & { __sheets?: Record<string, SchDoc> } => {
    const d = mk();
    const c = mk(CHILD);
    addR(d, 50, 50, 'R1');
    d.addWire({ x: 50, y: 46.19 }, { x: 50, y: 35 });
    d.addBusEntry({ x: 50, y: 35 }, { x: 2.54, y: -2.54 });
    d.addBus({ x: 52.54, y: 32.46 }, { x: 90, y: 32.46 });
    if (o.rootBusLabel) d.addLabel(o.rootBusLabel, { x: 70, y: 32.46 });
    if (o.rootWireLabel) d.addLabel(o.rootWireLabel, { x: 50, y: 40 });
    const sh = d.addSheet({ at: { x: 90, y: 20 }, size: { x: 30, y: 20 }, name: 'child', file: 'child.kicad_sch', uuid: SHEET, project: prj, path: `/${ROOT_UUID}` });
    d.addSheetPin(sh, 'D[0..1]', 'input', { x: 90, y: 32.46 }, 180);
    addR(c, 150, 50, 'R2', { path: `/${ROOT_UUID}/${SHEET}` });
    c.addWire({ x: 150, y: 46.19 }, { x: 150, y: 35 });
    c.addBusEntry({ x: 150, y: 35 }, { x: -2.54, y: -2.54 });
    c.addBus({ x: 147.46, y: 32.46 }, { x: 130, y: 32.46 });
    c.addHierLabel('D[0..1]', 'input', { x: 130, y: 32.46 });
    if (o.childWireLabel) c.addLabel(o.childWireLabel, { x: 150, y: 40 });
    return Object.assign(d, { __sheets: { 'child.kicad_sch': c } });
  };
  const busCases: [string, { rootBusLabel?: string; rootWireLabel?: string; childWireLabel?: string }, string | undefined][] = [
    ['labels everywhere', { rootBusLabel: 'D[0..1]', rootWireLabel: 'D0', childWireLabel: 'D0' }, undefined],
    ['child wire label only', { childWireLabel: 'D0' }, undefined],
    ['root only', { rootWireLabel: 'D0', rootBusLabel: 'D[0..1]' }, undefined],
    ['root bus label, child wire label', { rootBusLabel: 'D[0..1]', childWireLabel: 'D0' }, undefined],
    // 上層的 bus 只有 sheet pin：成員名稱來自子圖紙的階層 bus 標籤，並覆蓋上層同名的區域標籤（kicad-cli 取 /child/D0）
    ['no bus label, same wire label on both sides', { rootWireLabel: 'D0', childWireLabel: 'D0' }, undefined],
    ['no bus label, root wire label only', { rootWireLabel: 'D0' }, undefined],
  ];
  for (const [name, o, known] of busCases) {
    const d = bus(o);
    out.push({ name: `bus: ${name}`, doc: d, sheets: d.__sheets, knownNameDiff: known });
  }
  return out;
}
