// 測試用的極簡假 DOM（vitest 環境是 node，沒有安裝 jsdom）。只實作 src/dom.ts 的 h() 與本 App 的繪製函式用到的部分；
// innerHTML／outerHTML／insertAdjacentHTML 一律丟出錯誤，用來證明繪製程式碼從不把內容當 HTML 解析。

export class FakeText {
  readonly nodeType = 3;
  constructor(public data: string) {}
  get textContent() {
    return this.data;
  }
}

export class FakeEl {
  readonly nodeType = 1;
  readonly children: (FakeEl | FakeText)[] = [];
  readonly attrs = new Map<string, string>();
  readonly listeners = new Map<string, unknown[]>();
  className = '';
  parent: FakeEl | null = null;

  constructor(readonly tag: string) {}

  append(...nodes: (FakeEl | FakeText | string)[]) {
    for (const n of nodes) {
      const node = typeof n === 'string' ? new FakeText(n) : n;
      if (node instanceof FakeEl) node.parent = this;
      this.children.push(node);
    }
  }

  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get firstElementChild() {
    return (this.children.find((c) => c instanceof FakeEl) as FakeEl | undefined) ?? null;
  }

  get childElementCount() {
    return this.children.filter((c) => c instanceof FakeEl).length;
  }

  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }

  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }

  addEventListener(type: string, fn: unknown) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }

  get textContent(): string {
    return this.children.map((c) => c.textContent).join('');
  }

  set textContent(v: string) {
    this.children.length = 0;
    if (v) this.children.push(new FakeText(v));
  }

  set innerHTML(_v: string) {
    throw new Error('innerHTML is forbidden');
  }

  set outerHTML(_v: string) {
    throw new Error('outerHTML is forbidden');
  }

  insertAdjacentHTML() {
    throw new Error('insertAdjacentHTML is forbidden');
  }
}

export function installFakeDom() {
  (globalThis as unknown as { document: unknown }).document = {
    createElement: (tag: string) => new FakeEl(tag),
    createTextNode: (s: string) => new FakeText(s),
  };
}

/** 找出所有指定標籤的元素。 */
export function findAll(root: FakeEl | FakeText, pred: (e: FakeEl) => boolean, out: FakeEl[] = []): FakeEl[] {
  if (root instanceof FakeEl) {
    if (pred(root)) out.push(root);
    for (const c of root.children) findAll(c, pred, out);
  }
  return out;
}

/** 整棵樹出現過的元素標籤名稱。 */
export function tagsIn(root: FakeEl): Set<string> {
  return new Set(findAll(root, () => true).map((e) => e.tag));
}
