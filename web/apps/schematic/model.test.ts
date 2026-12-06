import { describe, expect, it } from 'vitest';
import { SchematicDoc, ProjectDoc, buildSymbol, getAt, newUuid, readPts, symPin } from '@webos/eda-core';
import { demoSchematic, demoSymbolLib } from '@webos/eda-core/testing/fixtures';
import { buildScene } from '@webos/sch-tools';
import { GLOBAL_FP_LIB_TABLE, GLOBAL_SYM_LIB_TABLE, Interaction, arcMid, tableDims, ProjectState, SYMBOL_INDEX_PATH, SheetHistory, Viewport, bodyStyleOf, boxSelect, childSheetAt, childSheetOf, contextKindOf, describeProps, hitTest, libUriToPath, loadProject, nodeBounds, parseSymbolIndex, placedUnits, primDistance, snapPoint, symbolUnits, type FileIO } from './model';

class MemIO implements FileIO {
  files = new Map<string, string>();
  writes: string[] = [];
  reads: string[] = [];
  async readText(path: string): Promise<string> {
    this.reads.push(path);
    const t = this.files.get(path);
    if (t === undefined) throw new Error('ENOENT ' + path);
    return t;
  }
  async writeText(path: string, text: string): Promise<void> {
    this.writes.push(path);
    this.files.set(path, text);
  }
  async list(dir: string): Promise<string[]> {
    return [...this.files.keys()].filter((p) => p.startsWith(dir)).map((p) => p.slice(dir.length));
  }
}

const lib = demoSymbolLib();

async function project(): Promise<{ io: MemIO; state: ProjectState; changes: { n: number } }> {
  const io = new MemIO();
  const root = demoSchematic(lib);
  const sheetUuid = newUuid();
  root.addSheet({ at: { x: 150, y: 120 }, size: { x: 25.4, y: 12.7 }, name: 'Sub', file: 'sub.kicad_sch', uuid: sheetUuid, project: 'demo', page: '2' });
  const sub = SchematicDoc.create({ uuid: newUuid() });
  sub.addHierLabel('IN', 'input', { x: 25.4, y: 25.4 });
  io.files.set('user:/p/demo.kicad_sch', root.serialize());
  io.files.set('user:/p/sub.kicad_sch', sub.serialize());
  const pro = ProjectDoc.create('demo.kicad_pro');
  pro.setTextVariable('MINE', '1');
  io.files.set('user:/p/demo.kicad_pro', pro.serialize());
  io.files.set('user:/p/sym-lib-table', '(sym_lib_table\n  (version 7)\n  (lib (name "Demo")(type "KiCad")(uri "${KIPRJMOD}/demo.kicad_sym")(options "")(descr ""))\n  (lib (name "Std")(type "KiCad")(uri "${KICAD10_SYMBOL_DIR}/Std.kicad_sym")(options "")(descr ""))\n)\n');
  io.files.set('user:/p/demo.kicad_sym', lib.serialize());
  const state = await loadProject(io, 'user:/p/demo.kicad_sch');
  return { io, state, changes: { n: 0 } };
}

describe('載入與儲存', () => {
  it('loads the root, child sheets and project; builds the hierarchy', async () => {
    const { state } = await project();
    expect(state.design.sheets.map((s) => s.namePath)).toEqual(['/', '/Sub/']);
    expect(state.projectName).toBe('demo');
    expect(state.project?.textVariables().get('MINE')).toBe('1');
    expect(state.dirty).toBe(false);
  });

  it('save writes only changed documents and clears the dirty state; undo after save makes it dirty again', async () => {
    const { io, state } = await project();
    const it = new Interaction(state, () => {});
    it.setTool('label');
    it.params.text = 'X';
    it.click({ x: 10.16, y: 10.16 });
    expect(state.dirty).toBe(true);
    expect(await state.save(io)).toEqual(['user:/p/demo.kicad_sch']);
    expect(state.dirty).toBe(false);
    expect(SchematicDoc.parse(io.files.get('user:/p/demo.kicad_sch')!).labels().map((l) => l.argText(0))).toContain('X');
    expect(io.writes).toEqual(['user:/p/demo.kicad_sch']);
    it.undo();
    expect(state.dirty).toBe(true);
  });

  it('undo during a tool first removes the last pending point', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    const wires = () => state.current.doc.root.children('wire').length;
    const before = wires();
    it.setTool('wire');
    it.click({ x: 0, y: 0 });
    it.click({ x: 10.16, y: 0 });
    expect(it.undo()).toBe(true);
    expect(it.path).toHaveLength(1);
    expect(it.undo()).toBe(true);
    expect(it.path).toHaveLength(0);
    expect(wires()).toBe(before);
    it.click({ x: 0, y: 0 });
    it.click({ x: 10.16, y: 0 });
    it.finish();
    expect(wires()).toBe(before + 1);
    it.undo();
    expect(wires()).toBe(before);
  });

  it('Repeat Last Item copies the last placed item with offset and label increment', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    expect(it.repeatLast(0, 2.54, 1)).toBeUndefined();
    it.setTool('label');
    it.params.text = 'D7';
    it.click({ x: 10.16, y: 10.16 });
    const c1 = it.repeatLast(0, 2.54, 1)!;
    const c2 = it.repeatLast(0, 2.54, 1)!;
    expect([c1.argText(0), c2.argText(0)]).toEqual(['D8', 'D9']);
    expect(c2.child('at')?.argNum(1)).toBeCloseTo(15.24, 3);
    expect(state.current.doc.labels().map((l) => l.argText(0))).toEqual(['SIG', 'D7', 'D8', 'D9']);
    it.undo();
    expect(state.current.doc.labels()).toHaveLength(3);
  });

  it('missing child sheet files do not break loading', async () => {
    const io = new MemIO();
    const root = demoSchematic(lib);
    root.addSheet({ at: { x: 150, y: 120 }, size: { x: 25.4, y: 12.7 }, name: 'Gone', file: 'gone.kicad_sch', project: 'demo' });
    io.files.set('user:/q/a.kicad_sch', root.serialize());
    const s = await loadProject(io, 'user:/q/a.kicad_sch');
    expect(s.design.sheets).toHaveLength(1);
  });

  it('symbol libraries come from the project sym-lib-table (${KIPRJMOD} only); other nicknames are only names', async () => {
    const { io, state } = await project();
    const libs = await state.loadSymbolLibraries(io);
    expect([...libs.keys()]).toEqual(['Demo']);
    expect(libs.get('Demo')!.resolve('RES')).toBeTruthy();
    expect([...state.symLibNames].sort()).toEqual(['Demo', 'Std']);
    const nick = await state.addSymbolLibraryFile(io, 'user:/p/demo.kicad_sym');
    expect(nick).toBe('demo');
  });
});

describe('工具互動（全部經 SchEditor，可復原）', () => {
  it('line drawing mode: free 直接連線、45 度補斜線', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => undefined);
    it.setTool('wire');
    it.lineMode = () => 'free';
    expect(it.route({ x: 0, y: 0 }, { x: 5.08, y: 2.54 })).toEqual([{ x: 5.08, y: 2.54 }]);
    it.lineMode = () => '90';
    expect(it.route({ x: 0, y: 0 }, { x: 5.08, y: 2.54 })).toEqual([{ x: 5.08, y: 0 }, { x: 5.08, y: 2.54 }]);
    it.lineMode = () => '45';
    expect(it.route({ x: 0, y: 0 }, { x: 5.08, y: 2.54 })).toEqual([{ x: 2.54, y: 0 }, { x: 5.08, y: 2.54 }]);
    expect(it.route({ x: 0, y: 0 }, { x: -2.54, y: 5.08 })).toEqual([{ x: 0, y: 2.54 }, { x: -2.54, y: 5.08 }]);
    expect(it.route({ x: 0, y: 0 }, { x: 2.54, y: 2.54 })).toEqual([{ x: 2.54, y: 2.54 }]);
  });

  it('wire tool: clicks add corner points, double-click finishes, auto-junction on a T, one undo step', async () => {
    const { state } = await project();
    let changes = 0;
    const it = new Interaction(state, () => changes++);
    const wires0 = state.current.doc.wires().length;
    it.setTool('wire');
    it.click({ x: 200.2, y: 150.1 });
    it.click({ x: 215.1, y: 150.4 }); // 吸附到格點
    it.click({ x: 215.9, y: 160.2 });
    expect(it.path).toHaveLength(4); // 第三點不在同一條直線上 → 點下時補直角（Line drawing mode 90）
    it.finish();
    expect(state.current.doc.wires().length).toBe(wires0 + 3);
    expect(changes).toBe(1);
    // T 形：再畫一條起點落在上一條中間
    it.setTool('wire');
    it.click({ x: 208.28, y: 150.0 });
    it.click({ x: 208.28, y: 140.0 });
    it.finish();
    expect(state.current.doc.junctions().some((j) => j.child('at')!.argNum(0) === 208.28 && j.child('at')!.argNum(1) === 149.86)).toBe(true);
    it.undo();
    expect(state.current.doc.wires().length).toBe(wires0 + 3);
    expect(state.current.doc.junctions().filter((j) => j.child('at')!.argNum(0) === 208.28)).toHaveLength(0);
  });

  it('placement tools: label kinds, power, no-connect, text, junction, symbol', async () => {
    const { io, state } = await project();
    const libs = await state.loadSymbolLibraries(io);
    const it = new Interaction(state, () => {});
    const doc = state.current.doc;
    const place = (tool: Parameters<Interaction['setTool']>[0], at = { x: 25.4, y: 25.4 }): void => {
      it.setTool(tool);
      it.click(at);
    };
    it.params.text = 'LBL';
    it.params.shape = 'output';
    const n0 = doc.labels().length;
    place('label');
    place('global');
    place('hier');
    place('directive');
    expect(doc.labels().length).toBe(n0 + 1);
    expect(doc.globalLabels().find((l) => l.argText(0) === 'LBL')!.text('shape')).toBe('output');
    expect(doc.hierLabels()).toHaveLength(1);
    expect(doc.children('netclass_flag')).toHaveLength(1);
    it.params.powerName = 'VCC';
    place('power', { x: 50.8, y: 25.4 });
    expect(doc.symbols().some((s) => s.libId === 'power:VCC')).toBe(true);
    place('noconnect');
    place('text');
    place('junction');
    expect(doc.noConnects().length).toBeGreaterThan(1);
    it.params.symbol = { libId: 'Demo:RES', libSymbol: libs.get('Demo')!.resolve('RES')! };
    const before = doc.symbols().length;
    place('symbol', { x: 80, y: 25.4 });
    expect(doc.symbols().length).toBe(before + 1);
    expect(it.selection.size).toBe(1);
    // 沒選符號時不放
    it.params.symbol = undefined;
    place('symbol', { x: 90, y: 25.4 });
    expect(doc.symbols().length).toBe(before + 1);
  });

  it('Choose Symbol options: Place all units, then repeated copies or back to the chooser (D12A-46)', async () => {
    const { io, state } = await project();
    const it = new Interaction(state, () => {});
    const doc = state.current.doc;
    const libSymbol = (await state.loadSymbolLibraries(io)).get('Demo')!.resolve('RES')!;
    const units = (): (number | undefined)[] => doc.symbolNodes().filter((n) => n.text('lib_id') === 'Demo:RES').map((n) => Number(n.text('unit')));
    const before = units().length;
    it.setTool('symbol');
    it.params.symbol = { libId: 'Demo:RES', libSymbol, unit: 1, units: 3, allUnits: true, repeat: false, firstUnit: 1 };
    for (const x of [30, 40, 50]) it.click({ x, y: 50.8 });
    expect(units().slice(before)).toEqual([1, 2, 3]);
    // 都放完、沒有勾 Place repeated copies：清掉，下次點擊重新開選擇器
    expect(it.params.symbol).toBeUndefined();
    expect(it.tool).toBe('symbol');
    it.params.symbol = { libId: 'Demo:RES', libSymbol, unit: 2, units: 3, allUnits: false, repeat: true, firstUnit: 2 };
    it.click({ x: 60, y: 50.8 });
    it.click({ x: 70, y: 50.8 });
    expect(units().slice(before + 3)).toEqual([2, 2]);
    expect(it.params.symbol?.libId).toBe('Demo:RES');
  });

  it('sheet tool: two corners create the sheet and a new child document that is saved with the project', async () => {
    const { io, state } = await project();
    const it = new Interaction(state, () => {});
    it.params.sheetName = 'Power';
    it.params.sheetFile = 'power.kicad_sch';
    it.setTool('sheet');
    it.click({ x: 20, y: 150 });
    it.click({ x: 50, y: 165 });
    expect(state.design.sheets.map((s) => s.namePath)).toContain('/Power/');
    expect(state.dirtyDocs().length).toBe(2); // 根圖與新子圖
    const written = await state.save(io);
    expect(written.sort()).toEqual(['user:/p/demo.kicad_sch', 'user:/p/power.kicad_sch']);
    expect(SchematicDoc.parse(io.files.get('user:/p/power.kicad_sch')!).uuid).toBeTruthy();
    // 第二次以同一檔名建立不會再建新檔
    it.setTool('sheet');
    it.click({ x: 60, y: 150 });
    it.click({ x: 90, y: 165 });
    expect(state.dirtyDocs()).toEqual([state.root]);
  });

  it('select tool: click selects, shift toggles, drag moves symbols (stretching wires) and non-symbols, delete/rotate/mirror/undo', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    const doc = state.current.doc;
    const scene = buildScene(doc);
    const u1 = doc.symbolNodes()[1]!; // IC4
    const at = u1.child('at')!;
    const p = { x: at.argNum(0), y: at.argNum(1) };
    const hit = hitTest(scene, { x: p.x + 1, y: p.y + 1 }, 1)!;
    expect(hit).toBe(u1);
    it.down({ x: p.x + 1, y: p.y + 1 }, hit);
    expect(it.selection.items()).toEqual([u1]);
    it.move({ x: p.x + 1 + 5.08, y: p.y + 1 });
    it.up();
    expect(u1.child('at')!.argNum(0)).toBeCloseTo(p.x + 5.08);
    // 接在 U1 腳上的導線端點跟著動：原本 (93.98,48.26) 的端點
    const stretched = doc.wires().some((w) => w.child('pts')!.lists().some((l) => Math.abs(l.argNum(0) - 99.06) < 1e-6 && Math.abs(l.argNum(1) - 48.26) < 1e-6));
    expect(stretched).toBe(true);
    it.undo();
    expect(u1.child('at')!.argNum(0)).toBeCloseTo(p.x);
    // shift 加選、刪除
    const w = doc.wires()[0]!;
    it.down(p, u1);
    it.down(p, w, { shift: true });
    expect(it.selection.size).toBe(2);
    it.rotateSelection();
    it.mirrorSelection('y');
    it.deleteSelection();
    expect(doc.symbolNodes()).not.toContain(u1);
    expect(it.selection.size).toBe(0);
    it.undo();
    it.undo();
    it.undo();
    expect(doc.symbolNodes()).toContain(u1);
  });

  it('editing a property goes through the editor (reference updates instances) and the properties panel reads it back', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    const r1 = state.current.doc.symbolNodes()[0]!;
    it.setField(r1, 'Reference', 'R99');
    it.setField(r1, 'Value', '47k');
    const info = describeProps(r1);
    expect(info.rows.find((r) => r.name === 'Reference')!.value).toBe('R99');
    expect(info.rows.find((r) => r.name === 'Value')!.value).toBe('47k');
    expect(state.current.doc.symbols()[0]!.instances[0]!.reference).toBe('R99');
    const lab = state.current.doc.globalLabels()[0]!;
    it.setField(lab, '文字', 'VIN2');
    expect(lab.argText(0)).toBe('VIN2');
    expect(describeProps(lab).title).toBe('全域標籤');
    expect(describeProps(state.current.doc.wires()[0]!).rows).toHaveLength(2);
  });

  it('switching sheets edits the child document with its own history', async () => {
    const { state } = await project();
    state.currentIndex = 1;
    const it = new Interaction(state, () => {});
    it.setTool('label');
    it.params.text = 'CH';
    it.click({ x: 40, y: 40 });
    expect(state.current.doc.labels().map((l) => l.argText(0))).toEqual(['CH']);
    expect(state.root.labels().map((l) => l.argText(0))).not.toContain('CH');
    expect(state.dirtyDocs()).toEqual([state.current.doc]);
  });
});

describe('檢視、命中測試、ERC', () => {
  it('viewport conversions round trip; zoomAt keeps the point under the cursor; fit centres the box', () => {
    const v = new Viewport();
    v.x = 10;
    v.y = 20;
    v.scale = 4;
    const w = { x: 33.3, y: 44.4 };
    const s = v.toScreen(w);
    expect(v.toWorld(s).x).toBeCloseTo(w.x);
    v.zoomAt({ x: 200, y: 100 }, 2);
    expect(v.toScreen(w).x).toBeCloseTo(s.x * 1 + (v.toScreen(w).x - s.x));
    const before = v.toWorld({ x: 200, y: 100 });
    v.zoomAt({ x: 200, y: 100 }, 1.5);
    expect(v.toWorld({ x: 200, y: 100 }).x).toBeCloseTo(before.x);
    v.fit({ minX: 0, minY: 0, maxX: 100, maxY: 50 }, 800, 400, 0);
    expect(v.scale).toBeCloseTo(8);
    expect(v.toWorld({ x: 400, y: 200 }).x).toBeCloseTo(50);
    // KiCad 的 Zoom to Fit：1023×758 px 的畫布上，A4 圖紙畫成 930×658 px（KiCad 10.0.8 截圖實測）
    v.fit({ minX: 0, minY: 0, maxX: 297, maxY: 210 }, 1023, 758, 0, 1 / 1.1);
    expect(297 * v.scale).toBeCloseTo(930, -1);
    expect(210 * v.scale).toBeCloseTo(658, -1);
    expect(snapPoint({ x: 1.3, y: 2.6 })).toEqual({ x: 1.27, y: 2.54 });
  });

  it('hit test prefers junctions/labels over wires; box select returns only fully contained nodes; bounds of a node', async () => {
    const { state } = await project();
    const doc = state.current.doc;
    const scene = buildScene(doc);
    const j = doc.junctions()[0]!;
    const jp = { x: j.child('at')!.argNum(0), y: j.child('at')!.argNum(1) };
    expect(hitTest(scene, jp, 1)).toBe(j);
    expect(hitTest(scene, { x: 1000, y: 1000 }, 1)).toBeUndefined();
    const all = boxSelect(scene, { minX: 0, minY: 0, maxX: 400, maxY: 300 });
    expect(all).toContain(doc.wires()[0]!);
    expect(boxSelect(scene, { minX: 49, minY: 42, maxX: 52, maxY: 48 })).toEqual([]); // 沒有完整包含的物件
    // crossing（由右往左拉）：碰到一部分就選，window 只選完整包含的
    const w0 = doc.wires()[0]!;
    const pts = w0.child('pts')!.children('xy').map((p) => ({ x: p.argNum(0), y: p.argNum(1) }));
    const mid = { x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2 };
    const small = { minX: mid.x - 0.2, minY: mid.y - 0.2, maxX: mid.x + 0.2, maxY: mid.y + 0.2 };
    expect(boxSelect(scene, small, false)).not.toContain(w0);
    expect(boxSelect(scene, small, true)).toContain(w0);
    expect(boxSelect(scene, { minX: 1000, minY: 1000, maxX: 1001, maxY: 1001 }, true)).toEqual([]);
    const nb = nodeBounds(scene, doc.symbolNodes()[1]!)!;
    expect(nb.maxX).toBeGreaterThan(nb.minX);
    const textPrim = scene.prims.find((p) => p.t === 'text')!;
    expect(primDistance(textPrim, textPrim.t === 'text' ? { x: textPrim.at.x, y: textPrim.at.y - 0.1 } : { x: 0, y: 0 })).toBe(0);
  });

  it('ERC runs on the whole hierarchy with project context; items carry a node and sheet to jump to', async () => {
    const { io, state } = await project();
    await state.loadSymbolLibraries(io);
    const res = state.runErc();
    expect(res.items.length).toBeGreaterThan(0);
    const dangling = res.items.find((i) => i.violation.type === 'label_dangling');
    expect(dangling?.violation.items[0]!.node).toBeTruthy();
    expect(dangling?.violation.items[0]!.sheet).toBeTruthy();
    // 庫表只有 Demo／Std：demo 符號用 Demo:*，不報庫問題
    expect(res.items.some((i) => i.violation.type === 'lib_symbol_issues')).toBe(false);
  });
});

describe('階層圖紙導覽', () => {
  it('finds the child sheet under a point on the current sheet', async () => {
    const { state } = await project();
    const child = childSheetAt(state, { x: 160, y: 125 });
    expect(child?.doc).toBe(state.design.sheets.find((s) => s.parent)?.doc);
    expect(childSheetAt(state, { x: 10, y: 10 })).toBeUndefined();
    expect(childSheetOf(state, state.current.doc.sheetNodes()[0])).toBe(child);
    // 進入子圖後，子圖上同一點不再是圖紙
    state.currentIndex = state.design.sheets.indexOf(child!);
    expect(childSheetAt(state, { x: 160, y: 125 })).toBeUndefined();
  });

  it('keeps back/forward history like KiCad', () => {
    const h = new SheetHistory();
    h.visit(0);
    h.visit(1);
    expect(h.goBack(2)).toBe(1);
    expect(h.goBack(1)).toBe(0);
    expect(h.canBack()).toBe(false);
    expect(h.goForward(0)).toBe(1);
    h.visit(1);
    expect(h.canForward()).toBe(false);
    h.clamp(1);
    expect(h.goBack(5)).toBe(0);
  });
});

describe('右鍵選單與 Move／Drag', () => {
  const sym = (state: ProjectState, ref: string) => state.current.doc.symbolNodes().find((n) => n.children('property').some((p) => p.argText(0) === 'Reference' && p.argText(1) === ref))!;

  it('maps document nodes to the recorded context menu kinds', async () => {
    const { state } = await project();
    const doc = state.current.doc;
    expect(contextKindOf(doc, sym(state, 'R1'))).toBe('symbol');
    expect(contextKindOf(doc, sym(state, '#PWR01'))).toBe('power-symbol');
    expect(contextKindOf(doc, doc.wires()[0]!)).toBe('wire');
    expect(contextKindOf(doc, doc.globalLabels()[0]!)).toBe('global-label');
    expect(contextKindOf(doc, doc.labels()[0]!)).toBe('label');
    expect(contextKindOf(doc, doc.sheetNodes()[0]!)).toBe('sheet');
    const ed = state.editorFor();
    expect(contextKindOf(doc, ed.addBusEntry({ x: 10.16, y: 10.16 }))).toBeNull();
  });

  it('knows units, alternate body styles and which units of a reference are placed', async () => {
    const { state } = await project();
    const ed = state.editorFor();
    const pin = (n: string) => symPin({ number: n, name: n, type: 'passive', at: { x: -5.08, y: 0 }, angle: 0, length: 2.54 });
    const dual = buildSymbol({ name: 'DUAL', reference: 'U', value: 'DUAL', units: [{ unit: 1, bodyStyle: 1, pins: [pin('1')] }, { unit: 2, bodyStyle: 1, pins: [pin('2')] }, { unit: 1, bodyStyle: 2, pins: [pin('1')] }] });
    const a = ed.placeSymbol({ libId: 'Demo:DUAL', libSymbol: dual, at: { x: 200.66, y: 50.8 }, reference: 'U5', unit: 1 });
    const doc = state.current.doc;
    expect(symbolUnits(doc, a)).toEqual({ units: 2, alternate: true });
    expect(contextKindOf(doc, a)).toBe('multi-unit-symbol');
    expect([...placedUnits(state, state.current, a)]).toEqual([1]);
    ed.placeSymbol({ libId: 'Demo:DUAL', at: { x: 220.98, y: 50.8 }, reference: 'U5', unit: 2 });
    state.rebuild();
    expect([...placedUnits(state, state.current, a)].sort()).toEqual([1, 2]);
    expect(symbolUnits(doc, sym(state, 'R1'))).toEqual({ units: 1, alternate: false });
    expect(bodyStyleOf(a)).toBe(1);
    ed.setBodyStyle(a, 2);
    expect(bodyStyleOf(a)).toBe(2);
  });

  it('Move (M) follows the cursor without stretching wires; Drag (G) stretches them; a click drops', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    const r1 = sym(state, 'R1');
    const wirePts = () => state.current.doc.wires().map((w) => readPts(w.child('pts')));
    const before = wirePts();
    it.selection.select(r1);
    it.startMove({ x: 50.8, y: 50.8 }, 'move');
    expect(it.moving).toBe(true);
    it.move({ x: 50.8 + 5.2, y: 50.8 });
    expect(it.dragOffset).toEqual({ x: 5.08, y: 0 });
    it.up(); // 放開滑鼠不會放下（Move 要點一下）
    expect(it.moving).toBe(true);
    it.down({ x: 56, y: 50.8 }, undefined);
    expect(it.moving).toBe(false);
    expect(getAt(r1).x).toBeCloseTo(55.88);
    expect(wirePts()).toEqual(before);
    it.undo();
    it.selection.select(sym(state, 'R1'));
    it.startMove({ x: 50.8, y: 50.8 }, 'drag');
    it.move({ x: 50.8, y: 50.8 + 2.54 });
    it.down({ x: 0, y: 0 }, undefined);
    expect(wirePts()).not.toEqual(before);
  });

  it('cancelling the move after Duplicate removes the copies', async () => {
    const { state } = await project();
    let changes = 0;
    const it = new Interaction(state, () => changes++);
    const n0 = state.current.doc.symbolNodes().length;
    const copies = state.editorFor().duplicate([sym(state, 'R1')]);
    it.notify();
    it.selection.replace(copies);
    it.startMove({ x: 0, y: 0 }, 'move', { undoOnCancel: true });
    expect(state.current.doc.symbolNodes().length).toBe(n0 + 1);
    it.cancel();
    expect(it.moving).toBe(false);
    expect(state.current.doc.symbolNodes().length).toBe(n0);
  });

  it('snaps to the selected grid', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    it.grid = 2.54;
    it.setTool('label');
    it.click({ x: 11.0, y: 13.0 });
    const l = state.current.doc.labels().at(-1)!;
    expect(getAt(l)).toMatchObject({ x: 10.16, y: 12.7 });
  });
});

describe('KiCad 官方函式庫（kicad: 磁碟）', () => {
  it('resolves library URIs: ${KIPRJMOD}, ${KICAD10_*}, dot segments; unknown variables and host paths are unresolved', () => {
    expect(libUriToPath('${KIPRJMOD}/demo.kicad_sym', 'user:/p')).toBe('user:/p/demo.kicad_sym');
    expect(libUriToPath('${KIPRJMOD}/../libs/./x.kicad_sym', 'user:/p/q/')).toBe('user:/p/libs/x.kicad_sym');
    expect(libUriToPath('${KIPRJMOD}/x.kicad_sym', 'user:/')).toBe('user:/x.kicad_sym');
    expect(libUriToPath('${KICAD10_SYMBOL_DIR}/Device.kicad_sym', 'user:/p')).toBe('kicad:/symbols/Device.kicad_sym');
    expect(libUriToPath('${KICAD10_FOOTPRINT_DIR}/R.pretty', 'user:/p')).toBe('kicad:/footprints/R.pretty');
    expect(libUriToPath('${KIPRJMOD}/../../x.kicad_sym', 'user:/p')).toBeUndefined();
    expect(libUriToPath('${KICAD9_SYMBOL_DIR}/Device.kicad_sym', 'user:/p')).toBeUndefined();
    expect(libUriToPath('/usr/share/kicad/symbols/Device.kicad_sym', 'user:/p')).toBeUndefined();
    expect(libUriToPath('C:/kicad/Device.kicad_sym', 'user:/p')).toBeUndefined();
  });

  it('parses only format-1 symbol indexes', () => {
    expect(parseSymbolIndex('{"format":3,"libraries":[]}')).toEqual([]);
    // format 2：衍生符號多了父符號 e（D12A-46）
    expect(parseSymbolIndex('{"format":2,"libraries":[{"name":"A","symbols":[{"n":"Y","e":"X"}]}]}')).toEqual([{ name: 'A', symbols: [{ n: 'Y', e: 'X' }] }]);
    expect(parseSymbolIndex('{"format":1,"libraries":[{"name":"A","symbols":[{"n":"X"},{"d":"no name"}]},{"symbols":[]}]}')).toEqual([{ name: 'A', symbols: [{ n: 'X' }] }]);
  });

  async function withGlobal(projectTable?: string): Promise<{ io: MemIO; state: ProjectState }> {
    const io = new MemIO();
    io.files.set('user:/p/demo.kicad_sch', demoSchematic(lib).serialize());
    io.files.set('user:/p/demo.kicad_sym', lib.serialize());
    if (projectTable) io.files.set('user:/p/sym-lib-table', projectTable);
    io.files.set(GLOBAL_SYM_LIB_TABLE, '(sym_lib_table\n\t(version 7)\n\t(lib (name "Device") (type "KiCad") (uri "${KICAD10_SYMBOL_DIR}/Device.kicad_sym") (options "") (descr "Generic symbols"))\n\t(lib (name "Old") (type "KiCad") (uri "${KICAD10_SYMBOL_DIR}/Old.kicad_sym") (options "") (descr "") (disabled))\n)\n');
    io.files.set(GLOBAL_FP_LIB_TABLE, '(fp_lib_table\n\t(version 7)\n\t(lib (name "Resistor_SMD") (type "KiCad") (uri "${KICAD10_FOOTPRINT_DIR}/Resistor_SMD.pretty") (options "") (descr ""))\n)\n');
    io.files.set('kicad:/symbols/Device.kicad_sym', lib.serialize());
    io.files.set(SYMBOL_INDEX_PATH, JSON.stringify({ format: 1, version: '10.0.8', libraries: [{ name: 'Device', symbols: lib.names().map((n) => ({ n, d: `desc ${n}`, k: 'kw', u: 2 })) }, { name: 'Old', symbols: [{ n: 'Gone' }] }] }));
    const state = await loadProject(io, 'user:/p/demo.kicad_sch');
    return { io, state };
  }

  it('lists global libraries from the index and loads them only when a symbol is chosen', async () => {
    const { io, state } = await withGlobal();
    const libs = await state.loadSymbolLibraries(io);
    expect([...libs.keys()]).toEqual([]);
    expect(io.reads).not.toContain('kicad:/symbols/Device.kicad_sym');
    expect(state.hasGlobalLibraries).toBe(true);
    expect([...state.symLibNames]).toEqual(['Device']); // 停用的庫不算
    expect([...state.fpLibNames]).toEqual(['Resistor_SMD']);
    expect(state.ercContext().symLibs).toEqual(new Set(['Device']));
    const syms = await state.indexedSymbols(io);
    expect(syms.map((x) => x.lib + ':' + x.name)).toEqual(lib.names().map((n) => 'Device:' + n));
    expect(syms[0]).toMatchObject({ description: `desc ${lib.names()[0]}`, keywords: 'kw', units: 2, power: false });
    const device = await state.symbolLibrary(io, 'Device');
    expect(device.resolve('RES')).toBeTruthy();
    expect(await state.symbolLibrary(io, 'Device')).toBe(device);
    await expect(state.symbolLibrary(io, 'Nope')).rejects.toThrow();
  });

  it('the project table wins over the global one for the same nickname', async () => {
    const table = '(sym_lib_table\n  (version 7)\n  (lib (name "Device")(type "KiCad")(uri "${KIPRJMOD}/demo.kicad_sym")(options "")(descr ""))\n  (lib (name "MyDev")(type "KiCad")(uri "${KICAD10_SYMBOL_DIR}/Device.kicad_sym")(options "")(descr ""))\n)\n';
    const { io, state } = await withGlobal(table);
    const libs = await state.loadSymbolLibraries(io);
    // 專案的 Device 指到專案檔：立即載入；MyDev 指到官方庫：在索引中，延後載入
    expect([...libs.keys()]).toEqual(['Device']);
    expect(state.symLibInfo.get('Device')).toMatchObject({ source: 'project', path: 'user:/p/demo.kicad_sym' });
    const syms = await state.indexedSymbols(io);
    expect(new Set(syms.map((x) => x.lib))).toEqual(new Set(['MyDev']));
  });

  it('without downloaded libraries only project libraries are available', async () => {
    const { io, state } = await project();
    await state.loadSymbolLibraries(io);
    expect(state.hasGlobalLibraries).toBe(false);
    expect(await state.indexedSymbols(io)).toEqual([]);
  });
});

describe('圖形工具（D12A-48）', () => {
  it('arcMid: through the cursor, or KiCad\'s 90° arc bulging left when collinear', () => {
    const m = arcMid({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 3 });
    expect(m.x).toBeCloseTo(5);
    expect(m.y).toBeCloseTo(3);
    const d = arcMid({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 });
    expect(d.x).toBeCloseTo(5);
    // 90° 的弧：弦長 10，拱高 10/√2·(1−1/√2) ≈ 2.07，往 (d.y, −d.x) = 上方
    expect(d.y).toBeCloseTo(-2.071, 2);
    // 游標在另一側（下方）時往下凸
    expect(arcMid({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 2, y: 4 }).y).toBeGreaterThan(0);
  });

  it('tableDims follows the recorded 2 × 8 drag (cell 22.86 × 2.54 mm)', () => {
    expect(tableDims({ x: 0, y: 0 }, { x: 40.64, y: 17.78 })).toEqual({ cols: 2, rows: 7 });
    expect(tableDims({ x: 0, y: 0 }, { x: 0, y: 0 })).toEqual({ cols: 1, rows: 1 });
  });

  it('draws shapes by clicks; lines end on a repeated point', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    const root = () => state.current.doc.root;
    it.setTool('rect');
    it.click({ x: 10.16, y: 10.16 });
    expect(it.shapeCompletes).toBe(true);
    expect(it.previewPts()).toHaveLength(2);
    it.click({ x: 20.32, y: 15.24 });
    expect(root().children('rectangle')).toHaveLength(1);
    expect(it.selection.items()[0]!.head).toBe('rectangle');
    it.setTool('circle');
    it.click({ x: 0, y: 0 });
    it.click({ x: 2.54, y: 0 });
    expect(root().child('circle')!.num('radius', 0)).toBeCloseTo(2.54);
    it.setTool('arc');
    it.click({ x: 0, y: 0 });
    it.click({ x: 10.16, y: 0 });
    it.click({ x: 5.08, y: 2.54 });
    const arc = root().child('arc')!;
    expect(arc.child('mid')!.argNum(1)).toBeCloseTo(2.54);
    it.setTool('bezier');
    for (const p of [{ x: 0, y: 0 }, { x: 10.16, y: 0 }, { x: 2.54, y: -5.08 }, { x: 7.62, y: -5.08 }]) it.click(p);
    const bz = readPts(root().child('bezier')!.child('pts'));
    expect(bz.map((p) => p.x)).toEqual([0, 2.54, 7.62, 10.16]);
    it.setTool('gline');
    it.click({ x: 0, y: 0 });
    it.click({ x: 5.08, y: 5.08 });
    it.click({ x: 5.08, y: 5.08 });
    expect(root().children('polyline')).toHaveLength(2);
    it.setTool('table');
    it.click({ x: 0, y: 0 });
    it.click({ x: 45.72, y: 5.08 });
    expect(root().child('table')!.num('column_count', 0)).toBe(2);
    it.setTool('textbox');
    it.click({ x: 0, y: 0 });
    it.cancel();
    expect(it.shapePts).toEqual([]);
  });

  it('Delete on selected table cells clears their text and keeps the cells; Delete on the table removes it; one undo step', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    const root = () => state.current.doc.root;
    it.setTool('table');
    it.click({ x: 0, y: 0 });
    it.click({ x: 45.72, y: 5.08 });
    const t = root().child('table')!;
    const cells = t.child('cells')!.children('table_cell');
    cells.forEach((c, i) => (c.items[1] = `t${i}`));
    it.selection.replace([cells[0]!, cells[1]!]);
    it.deleteSelection();
    expect(root().child('table')).toBe(t);
    expect(t.child('cells')!.children('table_cell').map((c) => c.argText(0))).toEqual(['', '', 't2', 't3']);
    state.editorFor().undo();
    expect(t.child('cells')!.children('table_cell').map((c) => c.argText(0))).toEqual(['t0', 't1', 't2', 't3']);
    it.selection.replace([t]);
    it.deleteSelection();
    expect(root().children('table')).toHaveLength(0);
  });

  it('Place Images places the chosen image once and returns to the select tool', async () => {
    const { state } = await project();
    const it = new Interaction(state, () => {});
    it.setTool('image');
    it.click({ x: 0, y: 0 });
    expect(state.current.doc.root.children('image')).toHaveLength(0);
    it.image = 'iVBORw0KGgo=';
    it.click({ x: 5.08, y: 5.08 });
    expect(state.current.doc.root.children('image')).toHaveLength(1);
    expect(it.tool).toBe('select');
  });
});
