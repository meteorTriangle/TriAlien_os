// 以真正的 kicad-cli 與官方語料驗證符號編輯引擎。
// - kicad-cli：需要環境變數 `WEBOS_TEST_KICAD_CLI=<scripts/kicad-cli-docker.sh 的絕對路徑>`（Docker），沒設定就跳過。
// - 官方語料：KICAD_CORPUS（預設 ~/kicad-corpus），不存在就跳過；KICAD_CORPUS_FULL=1 測全部。
import { describe, expect, it } from 'vitest';
import { SymbolLibDoc, parse, serialize } from '@webos/eda-core';
import { CORPUS_FULL, corpusRoot, fs, kicadCli, path, runKicadCli, sample, walk } from '../eda-core/testing/env';
import { SymbolEditor, type ItemRef } from './index';
import { mcuPinList } from './sample';

const cli = kicadCli();
const corpus = corpusRoot();
const T = 1_800_000;

/** 測試暫存目錄（web/node_modules/.cache 下，不用 /tmp）。 */
function workDir(name: string): string {
  const dir = path.join(path.resolve('.'), 'node_modules', '.cache', 'sym-editor-test', name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const pinSet = (text: string, name?: string): string[] => {
  const ed = SymbolEditor.parse(text);
  const names = name ? [name] : ed.names();
  return names.flatMap((n) => ed.pins(n).map((p) => `${n}|${p.ref.unit}|${p.ref.bodyStyle}|${p.pin.number}|${p.pin.name}|${p.pin.type}|${p.pin.at.x}|${p.pin.at.y}|${p.pin.angle}`)).sort();
};

describe.skipIf(!cli)('kicad-cli accepts symbol libraries produced by the editor', () => {
  it('144-pin multi-unit MCU from a pasted pin list: export svg, upgrade, round-trip', () => {
    const dir = workDir('mcu');
    const { text, count } = mcuPinList({ pins: 144 });
    const ed = SymbolEditor.create();
    const report = ed.createSymbolFromPinList('STM32X144', text, { footprint: 'Package_QFP:LQFP-144_20x20mm_P0.5mm', datasheet: 'https://example.com/ds.pdf', description: 'demo 144-pin MCU', keywords: 'arm mcu', fpFilters: ['LQFP*144*'] });
    expect(report.pins).toBe(count);
    expect(report.units).toBe(4);
    const out = ed.serialize();
    fs.writeFileSync(path.join(dir, 'mcu.kicad_sym'), out);

    // 1. 匯出 SVG：每個單元一張，所有腳位名稱與編號都要出現
    runKicadCli(dir, ['sym', 'export', 'svg', '--include-hidden-pins', '-o', 'svg', 'mcu.kicad_sym']);
    const svgs = fs.readdirSync(path.join(dir, 'svg'), { withFileTypes: true }).map((e) => e.name).filter((n) => n.endsWith('.svg')).sort();
    expect(svgs.length).toBe(4);
    let pinTexts = 0;
    for (const f of svgs) {
      const svg = fs.readFileSync(path.join(dir, 'svg', f), 'utf8');
      // 每隻腳 = 名稱 + 編號兩個文字；KiCad 把文字畫成群組（stroke 字型）或 <text>
      pinTexts += (svg.match(/<g class="stroked-text"|<text\b/g) ?? []).length;
    }
    // 144 腳各有名稱與編號（另有 Reference／Value 欄位文字）
    expect(pinTexts).toBeGreaterThanOrEqual(count * 2);

    // 2. 升級（以 --force 強制重存）：退出碼為 0，並且輸出可由我們的解析器讀回，腳位集合相同
    runKicadCli(dir, ['sym', 'upgrade', '--force', '-o', 'upgraded.kicad_sym', 'mcu.kicad_sym']);
    const up = fs.readFileSync(path.join(dir, 'upgraded.kicad_sym'), 'utf8');
    expect(up.length).toBeGreaterThan(1000);
    const mine = pinSet(out);
    const theirs = pinSet(up);
    expect(mine).toHaveLength(count);
    expect(theirs).toEqual(mine);
    // KiCad 重存的結果再經我們讀寫：位元組不變
    expect(SymbolLibDoc.parse(up).serialize()).toBe(up);
    // KiCad 重存後沒有遺失單元或欄位
    const re = SymbolEditor.parse(up);
    expect(re.units('STM32X144')).toEqual([1, 2, 3, 4]);
    expect(re.field('STM32X144', 'Footprint')!.value).toBe('Package_QFP:LQFP-144_20x20mm_P0.5mm');
    expect(re.footprintFilters('STM32X144')).toEqual(['LQFP*144*']);
    // 腳位替代功能保留
    expect(re.pins('STM32X144').filter((p) => p.pin.alternates.length === 2).length).toBeGreaterThan(50);
  }, T);

  it('edits (move pin, change type, add unit, De Morgan, derived, fields) are accepted by kicad-cli', () => {
    const dir = workDir('edits');
    const ed = SymbolEditor.create();
    ed.createSymbolFromPinList('Chip', '1 VDD power\n2 GND power\n3 IN input\n4 OUT output\n5 IO io\n6 NC nc\n', { reference: 'U', value: 'Chip', footprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm' });
    const pins = ed.pins('Chip');
    const byNum = (n: string): ItemRef => pins.find((p) => p.pin.number === n)!.ref;
    ed.updatePin(byNum('3'), { at: { x: -10.16, y: 5.08 } }); // 移動
    ed.updatePin(byNum('4'), { type: 'tri_state', style: 'inverted', name: '~{OE}' }); // 改類型／名稱
    ed.updatePin(byNum('5'), { hidden: true });
    ed.rotateItems([byNum('6')], 90, { x: 0, y: 0 });
    ed.addGraphic('Chip', { kind: 'arc', start: { x: 0, y: 0 }, mid: { x: 1.27, y: 1.27 }, end: { x: 2.54, y: 0 } });
    ed.addGraphic('Chip', { kind: 'bezier', points: [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 0 }] });
    ed.addGraphic('Chip', { kind: 'text', text: 'label', at: { x: 0, y: 7.62 }, size: 1 });
    ed.addGraphic('Chip', { kind: 'circle', center: { x: 0, y: 0 }, radius: 1.27, fill: 'outline' }, { unit: 0, bodyStyle: 1 });
    const u2 = ed.addUnit('Chip', { copyFrom: 1, pins: false, unitName: 'B' });
    ed.addPin('Chip', { number: '7', name: 'EXTRA', type: 'passive', at: { x: -7.62, y: 0 }, angle: 0, length: 2.54 }, { unit: u2, bodyStyle: 1 });
    ed.setFlags('Chip', { inBom: false });
    ed.setField('Chip', 'MPN', 'X-1');
    ed.setFootprintFilters('Chip', ['SOIC*']);
    ed.deriveSymbol('Chip', 'ChipDerived');
    ed.setField('ChipDerived', 'Description', 'derived variant');
    ed.copySymbol('Chip', 'Chip2');
    ed.setBodyStyles('Chip2', 'demorgan');
    ed.renameSymbol('Chip2', 'AAChip2');
    const power = 'PWR_FLAG_X';
    ed.addSymbol({ name: power, reference: '#PWR', value: power, power: 'global', units: [{ unit: 1, bodyStyle: 1 }] });
    ed.addPin(power, { number: '1', name: power, type: 'power_out', at: { x: 0, y: 0 }, angle: 90, length: 0 });
    fs.writeFileSync(path.join(dir, 'edits.kicad_sym'), ed.serialize());

    runKicadCli(dir, ['sym', 'export', 'svg', '-o', 'svg', 'edits.kicad_sym']);
    const svgs = fs.readdirSync(path.join(dir, 'svg'), { withFileTypes: true }).map((e) => e.name);
    for (const f of ['Chip_unit1.svg', 'Chip_unit2.svg', 'AAChip2_unit1.svg', 'ChipDerived_unit1.svg']) expect(svgs, f).toContain(f);
    runKicadCli(dir, ['sym', 'upgrade', '--force', '-o', 'up.kicad_sym', 'edits.kicad_sym']);
    const up = fs.readFileSync(path.join(dir, 'up.kicad_sym'), 'utf8');
    // KiCad 重存後仍有相同符號、腳位（含改過的類型與位置）
    const re = SymbolEditor.parse(up);
    // KiCad 重存時衍生符號排在最後，所以比較排序後的名稱
    expect([...re.names()].sort()).toEqual([...ed.names()].sort());
    expect(pinSet(up)).toEqual(pinSet(ed.serialize()));
    const p4 = re.pins('Chip').find((p) => p.pin.number === '4')!.pin;
    expect(p4).toMatchObject({ type: 'tri_state', style: 'inverted', name: '~{OE}' });
    expect(re.pins('Chip').find((p) => p.pin.number === '3')!.pin.at).toEqual({ x: -10.16, y: 5.08 });
    expect(re.pins('Chip').find((p) => p.pin.number === '5')!.pin.hidden).toBe(true);
    expect(re.unitName('Chip', 2)).toBe('B');
    expect(re.props('Chip').inBom).toBe(false);
    expect(re.props('AAChip2').bodyStyles).toBe('demorgan');
    expect(re.parentOf('ChipDerived')).toBe('Chip');
    expect(re.field('ChipDerived', 'Description')!.value).toBe('derived variant');
    expect(re.field('Chip', 'MPN')!.value).toBe('X-1');
    // 我們的結構沒有 lint 錯誤
    expect(ed.lint().filter((i) => i.severity === 'error')).toEqual([]);
  }, T);

  it('a corpus library edited by the editor is still accepted by kicad-cli', () => {
    if (!corpus) return;
    const dir = workDir('corpus-edit');
    const src = fs.readFileSync(path.join(corpus, 'symbols', 'Timer.kicad_sym'), 'utf8');
    const ed = SymbolEditor.parse(src);
    const name = ed.names().find((n) => !ed.isDerived(n) && ed.pins(n).length >= 4)!;
    const pins = ed.pins(name);
    ed.updatePin(pins[0]!.ref, { at: { x: pins[0]!.pin.at.x, y: pins[0]!.pin.at.y + 2.54 } }); // 移動腳位
    ed.updatePin(pins[1]!.ref, { type: 'tri_state' }); // 改類型
    // 新增單元：KiCad 重存時會丟掉完全空白的單元，所以單元內至少要有一隻腳
    const unit = ed.addUnit(name, { copyFrom: 1, pins: false });
    ed.addPin(name, { number: '99', name: 'NEW', type: 'passive', at: { x: 0, y: 0 }, angle: 0, length: 2.54 }, { unit, bodyStyle: 1 });
    ed.setField(name, 'MyField', 'v');
    fs.writeFileSync(path.join(dir, 'Timer.kicad_sym'), ed.serialize());
    runKicadCli(dir, ['sym', 'export', 'svg', '-s', name, '-o', 'svg', 'Timer.kicad_sym']);
    expect(fs.readdirSync(path.join(dir, 'svg'), { withFileTypes: true }).length).toBeGreaterThanOrEqual(2);
    runKicadCli(dir, ['sym', 'upgrade', '--force', '-o', 'up.kicad_sym', 'Timer.kicad_sym']);
    const re = SymbolEditor.parse(fs.readFileSync(path.join(dir, 'up.kicad_sym'), 'utf8'));
    expect(re.pins(name).map((p) => p.pin.number).sort()).toEqual(ed.pins(name).map((p) => p.pin.number).sort());
    expect(re.unitCount(name)).toBe(ed.unitCount(name));
    expect(re.pins(name).find((p) => p.pin.number === pins[1]!.pin.number)!.pin.type).toBe('tri_state');
  }, T);
});

describe.skipIf(!corpus)('official symbol libraries: load, no-op edit and save', () => {
  const files = corpus ? sample(walk(path.join(corpus, 'symbols'), (n) => n.endsWith('.kicad_sym')), 8) : [];

  it(`byte-identical load/save, no-op setters and edit+undo (${files.length} libraries)`, () => {
    expect(files.length).toBeGreaterThan(0);
    let identical = 0;
    let tokenEqual = 0;
    const notIdentical: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      const ed = SymbolEditor.parse(text);
      const saved = ed.serialize();
      if (saved === text) identical++;
      else {
        notIdentical.push(path.basename(f));
        // 至少 token 樹相同：重新解析再序列化是穩定的，且符號與腳位集合一樣
        expect(serialize(parse(saved))).toBe(saved);
        expect(pinSet(saved)).toEqual(pinSet(text));
        tokenEqual++;
      }
      // 沒有變化的修改不進歷史、內容不變
      const names = ed.names();
      const first = names.find((n) => !ed.isDerived(n)) ?? names[0];
      if (first === undefined) continue;
      const props = ed.props(first);
      ed.setFlags(first, { inBom: props.inBom, onBoard: props.onBoard });
      ed.setPower(first, props.power);
      ed.setPinNames(first, {});
      const val = ed.field(first, 'Value');
      if (val) ed.setField(first, 'Value', val.value);
      expect(ed.history.undoDepth).toBe(0);
      expect(ed.serialize()).toBe(saved);
      // 編輯後復原 → 與原本逐位元組相同
      const pins = ed.pins(first);
      if (pins[0]) ed.updatePin(pins[0].ref, { name: pins[0].pin.name + 'X' });
      ed.setField(first, 'Value', 'Changed');
      ed.addUnit(first);
      ed.setBodyStyles(first, 'demorgan');
      ed.copySymbol(first, first + '_COPY');
      ed.renameSymbol(first, first + '_REN');
      while (ed.canUndo) ed.undo();
      expect(ed.serialize()).toBe(saved);
    }
    // eda-core 的語料測試已經涵蓋位元組一致率；這裡只要求編輯引擎不降低它
    expect(identical + tokenEqual).toBe(files.length);
    if (!CORPUS_FULL) expect(identical / files.length).toBeGreaterThan(0.9);
    expect(notIdentical).toEqual([]);
  }, T);

  it('every symbol in sampled libraries lints without crashing and derived chains resolve', () => {
    for (const f of files.slice(0, 6)) {
      const ed = SymbolEditor.parse(fs.readFileSync(f, 'utf8'));
      for (const n of ed.names().slice(0, 60)) {
        const owner = ed.ownerOf(n);
        expect(ed.has(owner)).toBe(true);
        ed.lint(n);
        ed.items(n);
        ed.fields(n);
      }
    }
  }, T);
});
