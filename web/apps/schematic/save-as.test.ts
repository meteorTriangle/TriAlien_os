import { describe, expect, it } from 'vitest';
import { SchematicDoc } from '@webos/eda-core';
import { isInside, planSaveAs, relativePath, resolveRel, serializeWithSheetFiles } from './save-as';

describe('Sheetfile 路徑', () => {
  it('以資料夾解析相對路徑，處理 . 與 ..，不能超出磁碟區', () => {
    expect(resolveRel('user:/proj', 'a.kicad_sch')).toBe('user:/proj/a.kicad_sch');
    expect(resolveRel('user:/proj/', '../ext/a.kicad_sch')).toBe('user:/ext/a.kicad_sch');
    expect(resolveRel('user:/proj', './sub/../a.kicad_sch')).toBe('user:/proj/a.kicad_sch');
    expect(resolveRel('user:/proj', '../../x.kicad_sch')).toBeNull();
    expect(resolveRel('user:/proj', 'other:/x/y.kicad_sch')).toBe('other:/x/y.kicad_sch');
    expect(resolveRel('user:/proj', '/etc/x.kicad_sch')).toBeNull();
    expect(resolveRel('user:/', 'a.kicad_sch')).toBe('user:/a.kicad_sch');
  });

  it('isInside／relativePath', () => {
    expect(isInside('user:/proj', 'user:/proj/a.kicad_sch')).toBe(true);
    expect(isInside('user:/proj', 'user:/proj/sub/a.kicad_sch')).toBe(true);
    expect(isInside('user:/proj', 'user:/ext/a.kicad_sch')).toBe(false);
    expect(isInside('user:/proj', 'user:/project2/a.kicad_sch')).toBe(false);
    expect(relativePath('user:/save', 'user:/proj/local_sub.kicad_sch')).toBe('../proj/local_sub.kicad_sch');
    expect(relativePath('user:/proj/new', 'user:/proj/sub/a.kicad_sch')).toBe('../sub/a.kicad_sch');
    expect(relativePath('user:/proj', 'user:/proj/sub/a.kicad_sch')).toBe('sub/a.kicad_sch');
    expect(relativePath('user:/a', 'other:/b/c.kicad_sch')).toBe('other:/b/c.kicad_sch');
  });
});

// 與 KiCad 10.0.8 的錄製（saveas-all／internal／none.txt）一致：根圖在 /proj，兩個子圖——../ext/ampli_ht.kicad_sch（專案外）、local_sub.kicad_sch（專案內），另存到 /save
const files = [
  { file: '../ext/ampli_ht.kicad_sch', path: 'user:/ext/ampli_ht.kicad_sch' },
  { file: 'local_sub.kicad_sch', path: 'user:/proj/local_sub.kicad_sch' },
];

describe('另存計畫（KiCad 10.0.8 錄製）', () => {
  it('Copy all subsheets：兩張都複製，專案外的攤平成檔名', () => {
    const p = planSaveAs('user:/proj', 'user:/save', files, 'all');
    expect(p.copies).toEqual([
      { from: '../ext/ampli_ht.kicad_sch', file: 'ampli_ht.kicad_sch', to: 'user:/save/ampli_ht.kicad_sch' },
      { from: 'local_sub.kicad_sch', file: 'local_sub.kicad_sch', to: 'user:/save/local_sub.kicad_sch' },
    ]);
    expect([...p.renames]).toEqual([['../ext/ampli_ht.kicad_sch', 'ampli_ht.kicad_sch']]);
  });

  it('Copy internal subsheets only：只複製專案內的，專案外的仍指向原檔（相對路徑重新計算）', () => {
    const p = planSaveAs('user:/proj', 'user:/save', files, 'internal');
    expect(p.copies.map((c) => c.to)).toEqual(['user:/save/local_sub.kicad_sch']);
    expect([...p.renames]).toEqual([]);
    const deep = planSaveAs('user:/proj', 'user:/a/b/save', files, 'internal');
    expect([...deep.renames]).toEqual([['../ext/ampli_ht.kicad_sch', '../../../ext/ampli_ht.kicad_sch']]);
  });

  it('Do not copy subsheets：都不複製，專案內的改成回到原資料夾的相對路徑', () => {
    const p = planSaveAs('user:/proj', 'user:/save', files, 'none');
    expect(p.copies).toEqual([]);
    expect([...p.renames]).toEqual([['local_sub.kicad_sch', '../proj/local_sub.kicad_sch']]);
  });

  it('另存在同一個資料夾：none 不必改任何路徑', () => {
    expect([...planSaveAs('user:/proj', 'user:/proj', files, 'none').renames]).toEqual([]);
  });

  it('all：專案外的子圖與專案內的同名時加後綴，不覆蓋', () => {
    const p = planSaveAs('user:/proj', 'user:/save', [{ file: '../x/local_sub.kicad_sch', path: 'user:/x/local_sub.kicad_sch' }, files[1]!], 'all');
    expect(p.copies.map((c) => c.file)).toEqual(['local_sub_1.kicad_sch', 'local_sub.kicad_sch']);
  });
});

describe('改寫 Sheetfile', () => {
  const sheet = (file: string) => `(kicad_sch (version 20250114) (generator "eeschema") (uuid "00000000-0000-0000-0000-000000000001") (paper "A4")
  (sheet (at 10 10) (size 20 10) (uuid "00000000-0000-0000-0000-000000000002")
    (property "Sheetname" "S" (at 10 9 0))
    (property "Sheetfile" "${file}" (at 10 21 0)))
  (sheet_instances (path "/" (page "1"))))`;

  it('只改被列入的檔名；沒有要改時輸出原文件，不改動來源文件', () => {
    const doc = SchematicDoc.parse(sheet('local_sub.kicad_sch'));
    const out = serializeWithSheetFiles(doc, new Map([['local_sub.kicad_sch', '../proj/local_sub.kicad_sch']]));
    expect(out).toContain('"../proj/local_sub.kicad_sch"');
    expect(doc.serialize()).toContain('"local_sub.kicad_sch"');
    expect(serializeWithSheetFiles(doc, new Map([['other.kicad_sch', 'x']]))).toBe(doc.serialize());
  });
});

describe('專案外的子圖可以載入', () => {
  it('Sheetfile 含 .. 時以根圖資料夾解析；讀不到或超出磁碟區的當作找不到', async () => {
    const { loadProject } = await import('./model');
    const root = `(kicad_sch (version 20250114) (generator "eeschema") (uuid "00000000-0000-0000-0000-000000000001") (paper "A4")
  (sheet (at 10 10) (size 20 10) (uuid "00000000-0000-0000-0000-000000000002") (property "Sheetname" "E" (at 10 9 0)) (property "Sheetfile" "../ext/e.kicad_sch" (at 10 21 0)))
  (sheet (at 40 10) (size 20 10) (uuid "00000000-0000-0000-0000-000000000003") (property "Sheetname" "X" (at 40 9 0)) (property "Sheetfile" "../../x.kicad_sch" (at 40 21 0)))
  (sheet_instances (path "/" (page "1"))))`;
    const child = `(kicad_sch (version 20250114) (generator "eeschema") (uuid "00000000-0000-0000-0000-000000000009") (paper "A4"))`;
    const read: string[] = [];
    const io = {
      readText: async (p: string) => {
        read.push(p);
        if (p === 'user:/proj/a.kicad_sch') return root;
        if (p === 'user:/ext/e.kicad_sch') return child;
        throw new Error('no such file');
      },
      writeText: async () => {},
      list: async () => [],
    };
    const s = await loadProject(io, 'user:/proj/a.kicad_sch');
    expect([...s.byFile.keys()]).toEqual(['../ext/e.kicad_sch']);
    expect(s.paths.get(s.byFile.get('../ext/e.kicad_sch')!)).toBe('user:/ext/e.kicad_sch');
    expect(read.some((p) => p.includes('..'))).toBe(false);
  });
});
