import { History, type Command } from '@webos/cmd';
import { SList, list, type Node } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import type { Transform } from '../geom/transform';
import { renewUuid } from './base';
import type { EdaDocument } from './document';
import { mirrorHorizontalAbout, mirrorVerticalAbout, rotationAbout, transformNodeAny, translateNode } from './transform';

/** 把子清單 `parent` 的內容換成 `items` 的深拷貝（保持 `parent` 物件身分不變）。 */
function restore(parent: SList, items: Node[]): void {
  const copy = items.map((n) => (n instanceof SList ? n.clone() : n));
  parent.items.splice(0, parent.items.length, ...copy);
}

const snapshot = (n: SList): Node[] => n.clone().items;

class InsertCommand implements Command {
  private index = -1;
  constructor(
    readonly name: string,
    private parent: SList,
    private node: SList,
    private at: number | undefined,
  ) {}
  do(): void {
    const items = this.parent.items;
    this.index = this.at === undefined || this.at < 0 || this.at > items.length ? items.length : this.at;
    items.splice(this.index, 0, this.node);
  }
  undo(): void {
    const i = this.parent.items.indexOf(this.node);
    if (i >= 0) this.parent.items.splice(i, 1);
  }
}

class RemoveCommand implements Command {
  private entries: { parent: SList; node: SList; index: number }[] = [];
  constructor(
    readonly name: string,
    private targets: { parent: SList; node: SList }[],
  ) {}
  do(): void {
    this.entries = [];
    for (const t of this.targets) {
      const i = t.parent.items.indexOf(t.node);
      if (i < 0) continue;
      t.parent.items.splice(i, 1);
      this.entries.push({ ...t, index: i });
    }
  }
  undo(): void {
    for (let k = this.entries.length - 1; k >= 0; k--) {
      const e = this.entries[k]!;
      e.parent.items.splice(e.index, 0, e.node);
    }
  }
}

/** 對一組節點做「前後快照」的通用命令：`do()` 第一次執行 mutate，之後 redo 直接還原結果。 */
class EditCommand implements Command {
  private before: Node[][] | null = null;
  private after: Node[][] | null = null;
  constructor(
    readonly name: string,
    private targets: SList[],
    private mutate: () => void,
  ) {}
  do(): void {
    if (this.after) {
      this.targets.forEach((t, i) => restore(t, this.after![i]!));
      return;
    }
    this.before = this.targets.map(snapshot);
    this.mutate();
    this.after = this.targets.map(snapshot);
  }
  undo(): void {
    this.targets.forEach((t, i) => restore(t, this.before![i]!));
  }
}

/**
 * 文件編輯器：所有修改都包成 `@webos/cmd` 的 `Command` 經 `History` 執行，因此自動支援復原／重做、交易與合併。
 * 節點是 `SList` 物件；復原會就地還原節點內容，節點物件本身不會被換掉（選取、參考維持有效）。
 */
export class EdaEditor {
  constructor(
    readonly doc: EdaDocument,
    readonly history: History = new History(),
  ) {}

  /** 新增節點到 `parent`（預設為文件根）；`index` 省略時放在尾端。回傳該節點。 */
  insert(node: SList, parent: SList = this.doc.root, index?: number, name = `add ${node.head}`): SList {
    this.history.execute(new InsertCommand(name, parent, node, index));
    return node;
  }

  /** 以文件的標準順序加入頂層物件（例如導線放在其他導線後面）。 */
  addTop(node: SList, order: readonly string[], tail: readonly string[] = []): SList {
    const items = this.doc.root.items;
    const before = items.slice();
    this.doc.insertTop(node, order, tail);
    const index = items.indexOf(node);
    items.splice(0, items.length, ...before);
    return this.insert(node, this.doc.root, index);
  }

  /** 刪除節點（需指定其父節點；省略時在根的直接子項中找）。 */
  remove(nodes: SList | SList[], parent: SList = this.doc.root, name = 'delete'): void {
    const arr = Array.isArray(nodes) ? nodes : [nodes];
    this.history.execute(new RemoveCommand(name, arr.map((node) => ({ parent, node }))));
  }

  /** 對節點做任意修改（`fn` 在命令內執行一次；復原／重做以快照還原）。 */
  edit(name: string, targets: SList | SList[], fn: () => void): void {
    this.history.execute(new EditCommand(name, Array.isArray(targets) ? targets : [targets], fn));
  }

  /** 像 `edit`，但併入最近一個復原步驟（見 History.amend）。 */
  amend(targets: SList | SList[], fn: () => void, name = 'amend'): void {
    this.history.amend(new EditCommand(name, Array.isArray(targets) ? targets : [targets], fn));
  }

  /** 平移一組頂層物件。 */
  move(nodes: SList[], dx: number, dy: number): void {
    this.edit('move', nodes, () => nodes.forEach((n) => translateNode(this.doc.kind, n, dx, dy)));
  }

  /** 以任意仿射變換（文件座標）變換一組物件。 */
  transform(nodes: SList[], t: Transform, name = 'transform'): void {
    this.edit(name, nodes, () => nodes.forEach((n) => transformNodeAny(this.doc.kind, n, t)));
  }

  /** 繞 `center` 旋轉（度，畫面逆時針為正）。 */
  rotate(nodes: SList[], deg: number, center: Vec2): void {
    this.transform(nodes, rotationAbout(this.doc.kind, deg, center), 'rotate');
  }

  mirrorHorizontal(nodes: SList[], cx: number): void {
    this.transform(nodes, mirrorHorizontalAbout(cx), 'mirror');
  }

  mirrorVertical(nodes: SList[], cy: number): void {
    this.transform(nodes, mirrorVerticalAbout(cy), 'mirror');
  }

  /** 設定 `(name a b …)` 子欄位（沒有就建立）。 */
  setField(node: SList, name: string, args: Node[], after: string[] = []): void {
    this.edit(`set ${name}`, node, () => void node.set(name, args, after));
  }

  /** 設定 `(property "名稱" "值" …)` 的值；不存在則以 `make` 建立。 */
  setProperty(node: SList, name: string, value: string, make?: () => SList): void {
    this.edit(`set ${name}`, node, () => {
      const p = node.children('property').find((x) => x.argText(0) === name);
      if (p) p.items[2] = value;
      else node.push(make ? make() : list('property', name, value));
    });
  }

  /** 複製節點並換新 uuid，插入到 `parent`（預設根），回傳複本。 */
  duplicate(node: SList, parent: SList = this.doc.root): SList {
    const c = node.clone();
    const stack: SList[] = [c];
    while (stack.length > 0) {
      const l = stack.pop()!;
      if (l.compactXY) continue;
      if (l.child('uuid')) renewUuid(l);
      for (const x of l.lists()) if (x.head !== 'effects' && x.head !== 'stroke') stack.push(x);
    }
    return this.insert(c, parent, undefined, `duplicate ${node.head}`);
  }

  undo(): boolean {
    return this.history.undo();
  }

  redo(): boolean {
    return this.history.redo();
  }
}
