import { describe, expect, it } from 'vitest';
import { SchematicDoc } from '@webos/eda-core';
import { embedFontsOn, embedRef, embeddedSize, listEmbedded, removeEmbedded, setEmbedFonts } from './embedded-files';

const SAMPLE = `(kicad_sch (version 20250114) (generator "eeschema") (uuid "11111111-1111-1111-1111-111111111111") (paper "A4")
 (lib_symbols) (sheet_instances (path "/" (page "1"))) (embedded_fonts no)
 (embedded_files
  (file (name "a.step") (type model) (data |AAAAAAAA
   AAAA|) (checksum "AB"))
  (file (name "b.pdf") (type datasheet) (checksum "CD"))))
`;

describe('內嵌檔案', () => {
  it('列出、刪除，最後一個刪除時移除 embedded_files', () => {
    const doc = SchematicDoc.parse(SAMPLE);
    const files = listEmbedded(doc.root);
    expect(files.map((f) => [f.name, f.type])).toEqual([['a.step', 'model'], ['b.pdf', 'datasheet']]);
    expect(embeddedSize(files[0]!)).toBe(9);
    expect(embedRef('a.step')).toBe('kicad-embed://a.step');
    expect(removeEmbedded(doc.root, 'a.step')).toBe(true);
    expect(removeEmbedded(doc.root, 'zzz')).toBe(false);
    expect(removeEmbedded(doc.root, 'b.pdf')).toBe(true);
    expect(doc.root.child('embedded_files')).toBeUndefined();
  });

  it('Embed fonts 切換 embedded_fonts', () => {
    const doc = SchematicDoc.parse(SAMPLE);
    expect(embedFontsOn(doc.root)).toBe(false);
    setEmbedFonts(doc.root, true);
    expect(embedFontsOn(doc.root)).toBe(true);
  });
});
