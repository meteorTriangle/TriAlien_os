// 設計區塊（15-H3b）和 KiCad 10.0.8 的比對：fixtures/design-block 是 rec-pcb41～44 讓 KiCad 存出的區塊檔與放置後的板子。
// - 存成區塊：KiCad 存出的整塊板（blk2）讀進來，存整塊板／只存 P1（Save Selection）／存群組成員（Save to Linked），逐字比對。
// - 放置：放置後的板子拿掉新的物件當起點，放同一個區塊到同一個游標位置，比對頂層物件（uuid 不比，KiCad 每次放置都重新產生）。
// - 說明檔：.json 的格式（沒有欄位、有欄位）。
import { describe, expect, it } from 'vitest';
import { BoardDoc, parse, serialize, type SList } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { editCtx, normalizeLoaded, transformItem } from './board-edit';
import { APPLY_COUNT_MISMATCH, applyBlockLayout, blockAnchor, blockBoardText, blockCopies, blockItems, blockJson, parseBlockJson } from './design-block';
import { groupIndex, groupLeaves, groupLibId } from './groups';
import { setTrackNet, trackNetChanges } from './net-propagate';
import { netCodes, sortForSave } from './save-order';

const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'design-block');
const read = (name: string): string => fs.readFileSync(path.join(FIX, name), 'utf8');

/** 編輯器讀檔後的狀態（setBoard：整理、走線網路）。 */
function load(text: string): SList {
  const doc = BoardDoc.parse(text);
  normalizeLoaded(doc.root, editCtx(doc.root));
  for (const c of trackNetChanges(doc.root)) setTrackNet(doc.root, c.node, c.net);
  return doc.root;
}

const uuidOf = (n: SList): string => n.text('uuid') ?? '';

/** 封裝欄位（property）的 uuid 換成同一個字：存選取時 KiCad 給欄位新的 uuid，每次不同。 */
const maskFieldUuids = (text: string): string => text.replace(/(\(property "[^"]*" "[^"]*"\n(?:\t+[^\n]*\n)*?\t+\(uuid ")[^"]*"/g, '$1*"');
const ORIGINAL = /^c1000000-/;

/** 頂層物件的文字（拿掉 uuid 與群組成員的行），排序後比較：放置的物件 uuid 每次不同，存檔順序也跟著 uuid 變。 */
function itemTexts(text: string): string[] {
  const root = parse(text);
  return root
    .lists()
    .filter((n) => ['footprint', 'segment', 'arc', 'via', 'zone', 'group', 'gr_rect', 'gr_text', 'gr_line'].includes(n.head))
    .map((n) => {
      const c = n.clone();
      if (c.head === 'group') {
        const m = c.child('members');
        if (m) m.items.splice(1, m.items.length - 1, String(m.items.length - 1));
      }
      return serialize(c).split('\n').filter((l) => !/\(uuid "/.test(l)).join('\n');
    })
    .sort();
}

describe('存成區塊（rec-pcb41／42）', () => {
  it('Save Board as Design Block：區塊檔就是整塊板的存檔（blk2）', () => {
    const root = load(read('blk2.kicad_pcb'));
    expect(blockBoardText(root, blockItems(root), netCodes(root))).toBe(read('blk2.kicad_pcb'));
  });

  it('Save Selection as Design Block：只選 P1，表頭與板子相同、只留 P1（blk1）', () => {
    const root = load(read('blk2.kicad_pcb'));
    const p1 = root.children('footprint').find((f) => uuidOf(f) === 'c1000000-0000-0000-0000-000000000010')!;
    const out = blockBoardText(root, blockItems(root, [p1]), netCodes(root), [], true);
    expect(maskFieldUuids(out)).toBe(maskFieldUuids(read('blk1.kicad_pcb')));
    // 只有欄位換新：P1 的 4 個欄位
    expect(out.match(/\(uuid "[^"]*"/g)!.filter((u) => read('blk2.kicad_pcb').includes(u))).toHaveLength(3);
  });

  it('Save Selection as Design Block：P1 與微孔兩個物件（blk3，rec-pcb43）', () => {
    const root = load(read('savesel-blk3-board.kicad_pcb'));
    const g = root.children('group').find((x) => groupLibId(x) === 'TestBlocks:blk3')!;
    // 存區塊之後選取才變成群組：存的是群組的成員，不含群組本身
    const members = groupLeaves(groupIndex(root), g);
    expect(maskFieldUuids(blockBoardText(root, blockItems(root, members), netCodes(root), [g], true))).toBe(maskFieldUuids(read('blk3.kicad_pcb')));
  });

  it('Save to Linked Design Block：群組右移 3 mm 後存回，寫的是成員與子群組、不含群組本身', () => {
    const root = load(read('pcb42-placemulti.kicad_pcb'));
    const g = root.children('group').find((x) => groupLibId(x) === 'TestBlocks:blk2')!;
    const ctx = editCtx(root);
    for (const n of groupLeaves(groupIndex(root), g)) transformItem(n, { k: 'move', d: { x: 3e6, y: 0 } }, ctx);
    expect(maskFieldUuids(blockBoardText(root, blockItems(root, [g]), netCodes(root), [g], true))).toBe(maskFieldUuids(read('savelinked-blk2.kicad_pcb')));
  });
});

describe('說明檔（.json）', () => {
  it('沒有欄位：fields 是 {}，結尾沒有換行', () => {
    expect(blockJson({ description: 'Block blk1', keywords: 'kw1 kw2', fields: [] })).toBe(read('blk1.json'));
    expect(blockJson({ description: '', keywords: '', fields: [] })).toBe(read('blk3.json'));
  });
  it('有欄位（rec-pcb42 bprops：Keywords 改成 kw1 kw3、加欄位 F1）', () => {
    const m = parseBlockJson(read('bprops-blk1.json'));
    expect(m).toEqual({ description: 'Block blk1', keywords: 'kw1 kw3', fields: [['F1', '']] });
    expect(blockJson(m)).toBe(read('bprops-blk1.json'));
  });
});

/** 放置：起點是 `after` 拿掉不在 `keep` 的物件，放 `block` 到游標 `at`（mm，已在格點上），存檔後比對。 */
function placeAndCompare(after: string, block: string, at: { x: number; y: number }, opts: { asGroup: boolean; libId: string; name: string }, keep: (n: SList) => boolean): void {
  const root = load(read(after));
  for (const n of root.lists().filter((x) => uuidOf(x) && !keep(x) && x.head !== 'zone_fill')) root.items.splice(root.items.indexOf(n), 1);
  const nets = netCodes(root);
  const copies = blockCopies(parse(read(block)), opts);
  const a = blockAnchor(copies.nodes)!;
  const ctx = editCtx(root);
  for (const n of copies.nodes) {
    root.push(n);
    if (n.head !== 'group') transformItem(n, { k: 'move', d: { x: Math.round(at.x * 1e6) - a.x, y: Math.round(at.y * 1e6) - a.y } }, ctx);
  }
  const out = root.clone();
  sortForSave(out, nets);
  expect(itemTexts(serialize(out))).toEqual(itemTexts(read(after)));
}

describe('放置（rec-pcb41／42）', () => {
  it('一個封裝的區塊：放置點在游標上，沒有群組（blk1 放在 (97, 92.5)）', () => {
    placeAndCompare('pcb41-place.kicad_pcb', 'blk1.kicad_pcb', { x: 97, y: 92.5 }, { asGroup: true, libId: 'TestBlocks:blk1', name: 'blk1' }, (n) => ORIGINAL.test(uuidOf(n)));
  });

  it('整塊板的區塊：外框左上角 (90, 90) 在游標 (97, 92.5)，包成連結到 blk2 的群組，子群組 blk1 也複製', () => {
    placeAndCompare('pcb42-placemulti.kicad_pcb', 'blk2.kicad_pcb', { x: 97, y: 92.5 }, { asGroup: true, libId: 'TestBlocks:blk2', name: 'blk2' }, (n) => ORIGINAL.test(uuidOf(n)));
  });

  it('Place as group 不勾：沒有 blk2 群組，子群組 blk1 照樣複製', () => {
    placeAndCompare('pcb42-placemultinogrp.kicad_pcb', 'blk2.kicad_pcb', { x: 97, y: 92.5 }, { asGroup: false, libId: 'TestBlocks:blk2', name: 'blk2' }, (n) => ORIGINAL.test(uuidOf(n)));
  });

  it('兩個物件的區塊：比較左的 P1 的放置點在游標上（blk3 放在 (100, 100)，rec-pcb44）', () => {
    placeAndCompare('pcb44-anchor.kicad_pcb', 'blk3.kicad_pcb', { x: 100, y: 100 }, { asGroup: true, libId: 'TestBlocks:blk3', name: 'blk3' }, (n) => ORIGINAL.test(uuidOf(n)));
  });

  it('參考點：外框最左的物件的位置', () => {
    const anchor = (f: string) => blockAnchor(blockCopies(parse(read(f)), { asGroup: true, libId: '', name: '' }).nodes);
    expect(anchor('blk1.kicad_pcb')).toEqual({ x: 95e6, y: 106e6 });
    expect(anchor('blk2.kicad_pcb')).toEqual({ x: 90e6, y: 90e6 });
    expect(anchor('blk3.kicad_pcb')).toEqual({ x: 95e6, y: 106e6 });
  });
});

/** 頂層物件逐一序列化：`known` 以外的 uuid（KiCad 新產生的）換成同一個字，群組成員排序，物件排序（新物件的存檔位置跟著 uuid 變）。 */
function maskedItems(text: string, known: Set<string>): string[] {
  const mask = (s: string): string => s.replace(/"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/g, (m, u: string) => (known.has(u) ? m : '"*"'));
  return parse(text)
    .lists()
    .map((n) => {
      const c = n.clone();
      const m = c.child('members');
      if (m) m.items.splice(1, m.items.length - 1, ...m.items.slice(1).map((x) => mask(`"${String(x)}"`)).sort());
      return mask(serialize(c));
    })
    .sort();
}

describe('Apply Design Block Layout（rec-pcb45）', () => {
  const apply = (name: string, block: string): void => {
    const before = read(`pcb45-${name}-before.kicad_pcb`);
    const root = load(before);
    const g = root.children('group').find((x) => groupLibId(x))!;
    const ctx = editCtx(root);
    const ops = {
      insert: (n: SList) => root.push(n),
      remove: (n: SList) => root.items.splice(root.items.indexOf(n), 1),
      edit: (_n: SList, fn: () => void) => fn(),
    };
    expect(applyBlockLayout(root, g, parse(read(block)), ctx, ops)).toBeUndefined();
    const out = root.clone();
    sortForSave(out, netCodes(root));
    const known = new Set(before.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g));
    const after = maskedItems(read(`pcb45-${name}.kicad_pcb`), known);
    expect(maskedItems(before, known)).not.toEqual(after);
    expect(maskedItems(serialize(out), known)).toEqual(after);
  };
  it('apply1：P1 移到 (102, 101) 轉 90°：微孔照 P1 轉到 (91, 89)，P1 的焊盤與欄位角度照區塊', () => apply('apply1', 'blk3.kicad_pcb'));
  it('apply2：只移微孔：換成區塊的新複本 (112, 89)', () => apply('apply2', 'blk3.kicad_pcb'));
  it('apply3：P1 平移：微孔到 (114, 90)，群組外框裡原板的盲孔、微孔、走線都刪掉', () => apply('apply3', 'blk3.kicad_pcb'));
  it('apply4：兩個封裝：基準是 P1，P2 移到 (104, 101)', () => apply('apply4', 'blk4.kicad_pcb'));
  it('子群組裡的封裝不算：Component count mismatch（rec-pcb44 apply）', () => {
    const root = load(read('pcb42-placemulti.kicad_pcb'));
    const g = root.children('group').find((x) => groupLibId(x) === 'TestBlocks:blk2')!;
    const ops = { insert: () => {}, remove: () => {}, edit: () => {} };
    expect(applyBlockLayout(root, g, parse(read('blk2.kicad_pcb')), editCtx(root), ops)).toBe(APPLY_COUNT_MISMATCH);
  });
});
