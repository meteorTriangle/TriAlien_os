import type { ParseOptions } from './sexpr/parse';
import { parse } from './sexpr/parse';
import { ParseError, type SList } from './sexpr/types';
import { BoardDoc } from './model/board';
import { kindOfRoot, type DocKind } from './model/document';
import { FootprintDoc } from './model/footprint';
import { SchematicDoc } from './model/schematic';
import { SymbolLibDoc } from './model/symbol';

export type AnyDocument = SchematicDoc | SymbolLibDoc | FootprintDoc | BoardDoc;

/** 解析並依內容種類回傳對應的文件物件（`.kicad_sch`／`.kicad_sym`／`.kicad_mod`／`.kicad_pcb`）。 */
export function openDocument(text: string, opts?: ParseOptions): AnyDocument {
  return documentFromRoot(parse(text, opts));
}

/** 已解析（或由 Worker 解碼）的根節點 → 文件物件。 */
export function documentFromRoot(root: SList): AnyDocument {
  const kind: DocKind | undefined = kindOfRoot(root);
  switch (kind) {
    case 'sch':
      return new SchematicDoc(root);
    case 'sym':
      return new SymbolLibDoc(root);
    case 'mod':
      return new FootprintDoc(root);
    case 'pcb':
      return new BoardDoc(root);
    default:
      throw new ParseError(`not a KiCad document (head "${root.head}")`, 1, 1, 0);
  }
}
