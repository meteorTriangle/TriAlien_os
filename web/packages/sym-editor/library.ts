// 符號庫管理：多庫集合、跨庫複製／移動、`sym-lib-table` 讀寫（格式與 KiCad 相同）。
import { LibTable, type LibEntry } from '@webos/eda-core';
import { SymbolEditor, renameInPlace, validSymbolName } from './editor';

export class LibrarySet {
  private libs = new Map<string, SymbolEditor>();

  names(): string[] {
    return [...this.libs.keys()];
  }

  has(name: string): boolean {
    return this.libs.has(name);
  }

  get(name: string): SymbolEditor {
    const l = this.libs.get(name);
    if (!l) throw new Error(`library "${name}" not open`);
    return l;
  }

  open(name: string, text: string): SymbolEditor {
    if (this.libs.has(name)) throw new Error(`library "${name}" already open`);
    const ed = SymbolEditor.parse(text);
    this.libs.set(name, ed);
    return ed;
  }

  /** 加入已存在的編輯器（共用它的復原歷史）。 */
  adopt(name: string, ed: SymbolEditor): SymbolEditor {
    if (this.libs.has(name)) throw new Error(`library "${name}" already open`);
    this.libs.set(name, ed);
    return ed;
  }

  create(name: string): SymbolEditor {
    if (this.libs.has(name)) throw new Error(`library "${name}" already open`);
    const ed = SymbolEditor.create();
    this.libs.set(name, ed);
    return ed;
  }

  close(name: string): void {
    this.libs.delete(name);
  }

  rename(from: string, to: string): void {
    if (this.libs.has(to)) throw new Error(`library "${to}" already open`);
    this.get(from);
    const next = new Map<string, SymbolEditor>();
    for (const [k, v] of this.libs) next.set(k === from ? to : k, v);
    this.libs = next;
  }

  /** 跨庫複製符號；衍生符號會展開成獨立符號（目的庫不一定有父符號）。回傳新名稱。 */
  copySymbol(srcLib: string, symbol: string, dstLib: string, newName?: string): string {
    const src = this.get(srcLib);
    const dst = this.get(dstLib);
    const node = src.exportSymbol(symbol);
    const to = newName ?? symbol;
    const err = validSymbolName(to);
    if (err) throw new Error(err);
    if (to !== symbol) renameInPlace(node, symbol, to);
    return dst.insertSymbolNode(node);
  }

  /** 跨庫移動：先複製到目的庫，再從來源庫刪除；來源有衍生符號時拒絕（目的庫的新增會復原）。 */
  moveSymbol(srcLib: string, symbol: string, dstLib: string, newName?: string): string {
    if (srcLib === dstLib) throw new Error('source and destination are the same library');
    const name = this.copySymbol(srcLib, symbol, dstLib, newName);
    try {
      this.get(srcLib).deleteSymbol(symbol);
    } catch (e) {
      this.get(dstLib).undo();
      throw e;
    }
    return name;
  }
}

/** 讀 `sym-lib-table`；不是符號庫表丟錯。 */
export function readSymLibTable(text: string): LibTable {
  const t = LibTable.parse(text);
  if (t.kind !== 'sym') throw new Error('not a sym-lib-table');
  return t;
}

export const newSymLibTable = (entries: Partial<LibEntry>[] = []): LibTable => LibTable.create('sym', entries);

/** 展開 `${VAR}`；找不到的變數保留原樣。 */
export function expandLibUri(uri: string, vars: Record<string, string>): string {
  return uri.replace(/\$\{([A-Za-z0-9_]+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k]! : m));
}

/** 檔名（或路徑）→ 庫名（去掉 `.kicad_sym`）。 */
export function libraryNameFromFile(file: string): string {
  const base = file.slice(file.lastIndexOf('/') + 1);
  return base.replace(/\.kicad_sym$/i, '');
}

/** 加入（或更新 URI 的）庫表項目，回傳是否為新增。 */
export function registerLibrary(table: LibTable, name: string, uri: string, descr = ''): boolean {
  if (table.find(name)) {
    table.update(name, { uri, descr });
    return false;
  }
  table.add({ name, uri, descr, type: 'KiCad' });
  return true;
}
