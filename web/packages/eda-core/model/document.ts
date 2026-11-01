import { parse, type ParseOptions } from '../sexpr/parse';
import { serialize, serializeBytes } from '../sexpr/serialize';
import { ParseError, SList, type Node } from '../sexpr/types';
import { FORMAT, uuidOf } from './base';

export type DocKind = 'sch' | 'sym' | 'mod' | 'pcb';

export const DOC_HEADS: Record<DocKind, string> = { sch: 'kicad_sch', sym: 'kicad_symbol_lib', mod: 'footprint', pcb: 'kicad_pcb' };
export const FILE_EXTENSIONS: Record<DocKind, string> = { sch: '.kicad_sch', sym: '.kicad_sym', mod: '.kicad_mod', pcb: '.kicad_pcb' };

/** 依開頭詞判斷文件種類；舊版封裝（`module`）也視為 mod。 */
export function kindOfRoot(root: SList): DocKind | undefined {
  const h = root.head;
  if (h === 'module') return 'mod';
  return (Object.keys(DOC_HEADS) as DocKind[]).find((k) => DOC_HEADS[k] === h);
}

/** 依副檔名判斷文件種類（不分大小寫）。 */
export function kindOfFilename(name: string): DocKind | undefined {
  const n = name.toLowerCase();
  return (Object.keys(FILE_EXTENSIONS) as DocKind[]).find((k) => n.endsWith(FILE_EXTENSIONS[k]));
}

/**
 * 所有 KiCad S-expression 文件的共同基底。`root` 是唯一的資料來源；
 * 型別化讀取／建立函式都直接操作這棵樹，所以未知欄位與順序天然保留。
 */
export class EdaDocument {
  constructor(
    readonly kind: DocKind,
    readonly root: SList,
  ) {}

  get version(): number {
    return this.root.num('version', 0);
  }

  get generator(): string {
    return this.root.text('generator') ?? '';
  }

  get generatorVersion(): string {
    return this.root.text('generator_version') ?? '';
  }

  /** 檔案版本低於本套件鎖定的版本（讀取沒問題；寫回時版本號保持不變，除非呼叫 `upgradeHeader()`）。 */
  get isOlderThanLocked(): boolean {
    return this.version < FORMAT[this.kind].version;
  }

  /** 只改標頭版本與產生器為鎖定值（不轉換內容；僅在確認內容相容時使用，例如全新建立的文件）。 */
  upgradeHeader(): void {
    const f = FORMAT[this.kind];
    this.root.set('version', [f.version], []);
    const g = this.root.set('generator', [f.generator], ['version']);
    g.items[1] = f.generator;
    const gv = this.root.set('generator_version', [FORMAT.generatorVersion], ['generator']);
    gv.items[1] = FORMAT.generatorVersion;
  }

  serialize(): string {
    return serialize(this.root);
  }

  serializeBytes(): Uint8Array {
    return serializeBytes(this.root);
  }

  /** 全樹中 `(uuid …)` → 節點。只掃「物件」層級（有 uuid 子清單者），不展開 `pts`。 */
  uuidIndex(): Map<string, SList> {
    const m = new Map<string, SList>();
    const stack: SList[] = [this.root];
    while (stack.length > 0) {
      const l = stack.pop()!;
      if (l.compactXY) continue;
      const u = uuidOf(l);
      if (u !== undefined && l !== this.root) m.set(u, l);
      for (const c of l.items) if (c instanceof SList && c.head !== 'effects' && c.head !== 'stroke') stack.push(c);
    }
    return m;
  }

  findByUuid(uuid: string): SList | undefined {
    return this.uuidIndex().get(uuid);
  }

  /** 取得頂層子清單。 */
  children(head: string): SList[] {
    return this.root.children(head);
  }

  /** 把 `node` 插在最後一個同開頭詞的頂層項目之後；沒有同類時依 `order` 排序位置，再不然放在 `tailHeads` 之前。 */
  insertTop(node: SList, order: readonly string[], tailHeads: readonly string[] = []): void {
    const items = this.root.items;
    let at = -1;
    for (let i = items.length - 1; i >= 1; i--) {
      const it = items[i];
      if (it instanceof SList && it.head === node.head) {
        at = i + 1;
        break;
      }
    }
    if (at < 0) {
      // 放在第一個「排序較後」的既有項目之前
      const rank = order.indexOf(node.head);
      if (rank >= 0) {
        for (let i = 1; i < items.length; i++) {
          const it = items[i];
          if (it instanceof SList && order.indexOf(it.head) > rank) {
            at = i;
            break;
          }
        }
      }
    }
    if (at < 0) {
      const first = items.findIndex((it, i) => i > 0 && it instanceof SList && tailHeads.includes(it.head));
      at = first >= 0 ? first : items.length;
    }
    items.splice(at, 0, node);
  }

  removeTop(node: Node): boolean {
    return this.root.remove(node);
  }
}

export function parseRoot(text: string, expected: DocKind | undefined, opts?: ParseOptions): SList {
  const root = parse(text, opts);
  const k = kindOfRoot(root);
  if (k === undefined) throw new ParseError(`not a KiCad document (head "${root.head}")`, 1, 1, 0);
  if (expected !== undefined && k !== expected) throw new ParseError(`expected ${DOC_HEADS[expected]} but found "${root.head}"`, 1, 1, 0);
  return root;
}
