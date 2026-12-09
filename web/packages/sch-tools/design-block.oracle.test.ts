// 原理圖設計區塊（13B，D15-32）和 KiCad 10.0.8 的比對：fixtures/design-block 是 rec-sdb1／rec-sdb2 讓 KiCad 存出的
// 區塊檔與放置後的圖。
// - 存成區塊：Save Current Sheet（Root）、Save Selection（blk1、blk3）、存完後選取包成連結群組（src-linked）。
// - 放置：放置後的圖拿掉放上去的物件當起點，放同一個區塊、游標在同一點，比對頂層物件（新產生的 uuid 遮掉）。
// - Place as sheet 的子圖、群組的 Delete／Ungroup。
import { describe, expect, it } from 'vitest';
import { SchematicDoc, groupLibId, groupMembers, makeGroup, parse, serialize, type SList, type Vec2 } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { SchEditor, blockAnchor, blockSheetDoc } from './ops';

const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'design-block');
const read = (name: string): string => fs.readFileSync(path.join(FIX, name), 'utf8');

const ITEMS = ['symbol', 'wire', 'label', 'group', 'sheet'];
const uuidOf = (n: SList): string => n.text('uuid') ?? '';

/** 文字裡出現的所有 uuid。 */
const uuidsIn = (text: string): Set<string> => new Set(text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []);

/** 頂層物件的文字，`known` 以外的 uuid（放置時新產生的）換成 `*`，排序後比較（KiCad 同類物件依 uuid 排序存檔）。 */
function itemTexts(text: string, known: Set<string>): string[] {
  return parse(text)
    .lists()
    .filter((n) => ITEMS.includes(n.head))
    .map((n) => serialize(n).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (u) => (known.has(u) ? u : '*')))
    .sort();
}

/** 放置後的 KiCad 圖拿掉放上去的物件（`placed` 的 uuid 與連到區塊的群組），`noLib` 時嵌入的符號庫也拿掉：放置前的圖。 */
function before(text: string, placed: Set<string>, noLib: boolean): SchematicDoc {
  const doc = SchematicDoc.parse(text);
  for (const n of doc.root.lists()) if ((ITEMS.includes(n.head) && placed.has(uuidOf(n))) || (n.head === 'group' && groupLibId(n))) doc.root.remove(n);
  if (noLib) doc.root.child('lib_symbols')!.items.splice(1);
  return doc;
}

/** 放置區塊並把錨點移到游標（KiCad 放下時游標所在的格點）。回傳放上去的物件。 */
function place(doc: SchematicDoc, block: string, name: string, cursor: Vec2, keepAnnotations: boolean): SList[] {
  const ed = new SchEditor(doc, { projectName: projectOf(doc), instancePath: `/${doc.uuid}` });
  const res = ed.placeBlock(block, { keepAnnotations, group: { name, libId: `TestBlocks:${name}` } });
  const items = res.nodes.filter((n) => n.head !== 'group');
  const a = blockAnchor(doc, items)!;
  ed.move(items, Math.round((cursor.x - a.x) * 1e4) / 1e4, Math.round((cursor.y - a.y) * 1e4) / 1e4);
  return res.nodes;
}

/** 測試用的專案名稱：KiCad 存出的圖第一個符號實例的專案（沒有符號時 dst）。 */
const projectOf = (doc: SchematicDoc): string => (doc.uuid === 'e9071779-f417-494b-9501-e8ec8cb2d6da' ? 'dst2' : 'dst');

const uuidsOfTop = (text: string, heads = ITEMS): Set<string> =>
  new Set(
    parse(text)
      .lists()
      .filter((n) => heads.includes(n.head))
      .map(uuidOf),
  );

describe('存成區塊（rec-sdb1、rec-sdb2）', () => {
  it('Save Current Sheet as Design Block：區塊檔就是這張圖的存檔（Root，標頭 uuid 照原圖）', () => {
    const doc = SchematicDoc.parse(read('src-linked.kicad_sch'));
    for (const g of doc.root.children('group')) doc.root.remove(g);
    expect(doc.serialize()).toBe(read('Root.kicad_sch'));
  });

  it('Save Selection as Design Block：只留選到的 R1 與它用到的符號庫，標頭 uuid 換新（blk1）', () => {
    const doc = SchematicDoc.parse(read('Root.kicad_sch'));
    const r1 = doc.root.children('symbol').find((s) => s.children('property').some((p) => p.argText(0) === 'Reference' && p.argText(1) === 'R1'))!;
    const out = new SchEditor(doc).selectionBlockText([r1]);
    const mask = (t: string): string => t.replace(/^(\t\(uuid ")[^"]*"/m, '$1*"');
    expect(mask(out)).toBe(mask(read('blk1.kicad_sch')));
    expect(/^\t\(uuid "([^"]*)"/m.exec(out)![1]).not.toBe(doc.uuid);
  });

  it('存完選取後選取包成連結到區塊的群組（src-linked：blk3＝R2、blk1＝R1）', () => {
    const doc = SchematicDoc.parse(read('Root.kicad_sch'));
    const ed = new SchEditor(doc, { projectName: 'src' });
    const byRef = (r: string): SList => doc.root.children('symbol').find((s) => s.children('property').some((p) => p.argText(0) === 'Reference' && p.argText(1) === r))!;
    ed.linkSelectionToBlock([byRef('R2')], 'blk3', 'TestBlocks:blk3');
    ed.linkSelectionToBlock([byRef('R1')], 'blk1', 'TestBlocks:blk1');
    const known = uuidsIn(read('Root.kicad_sch'));
    expect(itemTexts(doc.serialize(), known)).toEqual(itemTexts(read('src-linked.kicad_sch'), known));
  });

  it('只選了一個群組時不再包一層（rec-sdb1 blk2-src）', () => {
    const doc = SchematicDoc.parse(read('src-linked.kicad_sch'));
    const g = doc.root.children('group')[0]!;
    expect(new SchEditor(doc).linkSelectionToBlock([g], 'blk2', 'TestBlocks:blk2')).toBeUndefined();
  });
});

describe('放置區塊（rec-sdb2）', () => {
  it('single：空圖放 blk3（R2）→ 重新編號成 R1、uuid 照區塊、一個物件也包成群組 blk3', () => {
    const kicad = read('sdb2-single.kicad_sch');
    const doc = before(kicad, uuidsOfTop(read('blk3.kicad_sch')), true);
    place(doc, read('blk3.kicad_sch'), 'blk3', { x: 125.73, y: 99.06 }, false);
    const known = uuidsIn(read('blk3.kicad_sch'));
    for (const u of uuidsIn(serialize(doc.root))) known.add(u);
    known.delete(doc.root.children('group')[0]!.text('uuid')!);
    expect(itemTexts(doc.serialize(), known)).toEqual(itemTexts(kicad, known));
    expect(serialize(doc.root.child('lib_symbols')!)).toBe(serialize(parse(kicad).child('lib_symbols')!));
  });

  it('repeat：同一張圖再放一份 blk3 → uuid 換新、編號 R2、群組名稱 blk31', () => {
    const doc = SchematicDoc.parse(read('sdb2-single.kicad_sch'));
    const known = uuidsIn(read('sdb2-single.kicad_sch'));
    // KiCad 的 repeat 是另一次執行，第一份的群組 uuid 和 single 的不同
    known.delete(doc.root.children('group')[0]!.text('uuid')!);
    place(doc, read('blk3.kicad_sch'), 'blk3', { x: 171.45, y: 121.92 }, false);
    expect(itemTexts(doc.serialize(), known)).toEqual(itemTexts(read('sdb2-repeat.kicad_sch'), known));
  });

  for (const [name, keep] of [
    ['conflict', false],
    ['conflictkeep', true],
  ] as const)
    it(`${name}：已有 R1 的另一個專案放 Root → ${keep ? '編號照區塊（R1 重複）' : 'R1、R2 變成 R2、R3'}，src 的實例照留、加上 dst2 的實例`, () => {
      const kicad = read(`sdb2-${name}.kicad_sch`);
      const doc = before(kicad, uuidsOfTop(read('Root.kicad_sch')), false);
      const known = uuidsIn(serialize(doc.root));
      for (const u of uuidsIn(read('Root.kicad_sch'))) known.add(u);
      place(doc, read('Root.kicad_sch'), 'Root', { x: 125.73, y: 99.06 }, keep);
      expect(itemTexts(doc.serialize(), known)).toEqual(itemTexts(kicad, known));
    });
});

describe('Place as sheet（rec-sdb1 sheet）', () => {
  it('子圖是區塊檔，符號實例改成這個專案並加上子圖的路徑', () => {
    const out = blockSheetDoc(read('sdb1-blk2.kicad_sch'), 'dst', '/6dade012-3bc6-4f9a-ae08-f6c0e11d2660/7e0843d8-f710-425f-b097-50c47c33437e');
    const kicad = read('sdb1-sheet-child-blk2.kicad_sch');
    const known = uuidsIn(kicad);
    expect(out.uuid).toBe(SchematicDoc.parse(kicad).uuid);
    expect(itemTexts(out.serialize(), known)).toEqual(itemTexts(kicad, known));
  });

  it('父圖的圖紙包成只有它一個成員的群組（名稱與 lib_id 是區塊）', () => {
    const g = parse(read('sdb1-sheet.kicad_sch')).children('group')[0]!;
    const sheet = parse(read('sdb1-sheet.kicad_sch')).children('sheet')[0]!;
    expect([g.argText(0), groupLibId(g), groupMembers(g)]).toEqual(['blk2', 'TestBlocks:blk2', [uuidOf(sheet)]]);
  });
});

describe('群組（rec-sdb2 group）', () => {
  /** 放下 Root（含群組）的 dst：Ungroup 之後的圖再包回群組。 */
  const grouped = (): { doc: SchematicDoc; ed: SchEditor; g: SList } => {
    const doc = SchematicDoc.parse(read('sdb2-group-ungroup.kicad_sch'));
    const ed = new SchEditor(doc, { projectName: 'dst' });
    const members = doc.root.lists().filter((n) => ['symbol', 'label'].includes(n.head) || (n.head === 'wire' && uuidsOfTop(read('Root.kicad_sch')).has(uuidOf(n))));
    const g = makeGroup(members.map(uuidOf), 'Root');
    doc.root.push(g);
    return { doc, ed, g };
  };

  it('Ungroup Items：只拿掉群組，成員留著', () => {
    const { doc, ed, g } = grouped();
    ed.ungroup([g]);
    const known = uuidsIn(read('sdb2-group-ungroup.kicad_sch'));
    expect(itemTexts(doc.serialize(), known)).toEqual(itemTexts(read('sdb2-group-ungroup.kicad_sch'), known));
  });

  it('Delete 選到的群組：成員一起刪掉', () => {
    const { doc, ed, g } = grouped();
    ed.delete([g]);
    const known = uuidsIn(read('sdb2-group-delete.kicad_sch'));
    expect(itemTexts(doc.serialize(), known)).toEqual(itemTexts(read('sdb2-group-delete.kicad_sch'), known));
  });
});
