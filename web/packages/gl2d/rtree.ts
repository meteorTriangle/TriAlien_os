// R-tree：STR 批次載入、插入、移除，以及點（含容差）與矩形查詢。用於點選與框選。
import type { Bounds } from './view';

export interface RItem<T = unknown> extends Bounds {
  data: T;
}

interface Node<T> {
  children: (Node<T> | RItem<T>)[];
  leaf: boolean;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const newNode = <T>(children: (Node<T> | RItem<T>)[], leaf: boolean): Node<T> => {
  const n: Node<T> = { children, leaf, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  recalc(n);
  return n;
};

function recalc<T>(n: Node<T>) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of n.children) {
    if (c.minX < minX) minX = c.minX;
    if (c.minY < minY) minY = c.minY;
    if (c.maxX > maxX) maxX = c.maxX;
    if (c.maxY > maxY) maxY = c.maxY;
  }
  n.minX = minX;
  n.minY = minY;
  n.maxX = maxX;
  n.maxY = maxY;
}

const area = (b: Bounds) => (b.maxX - b.minX) * (b.maxY - b.minY);
const margin = (b: Bounds) => b.maxX - b.minX + (b.maxY - b.minY);
const intersects = (a: Bounds, b: Bounds) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
const contains = (a: Bounds, b: Bounds) => a.minX <= b.minX && a.maxX >= b.maxX && a.minY <= b.minY && a.maxY >= b.maxY;
const extend = (a: Bounds, b: Bounds) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) });
const enlargement = (a: Bounds, b: Bounds) => area(extend(a, b)) - area(a);

function overlapArea(a: Bounds, b: Bounds) {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return w > 0 && h > 0 ? w * h : 0;
}

function boundsOfRange<T>(list: (Node<T> | RItem<T>)[], from: number, to: number): Bounds {
  const b: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (let i = from; i < to; i++) {
    const c = list[i];
    if (c.minX < b.minX) b.minX = c.minX;
    if (c.minY < b.minY) b.minY = c.minY;
    if (c.maxX > b.maxX) b.maxX = c.maxX;
    if (c.maxY > b.maxY) b.maxY = c.maxY;
  }
  return b;
}

export class RTree<T = unknown> {
  private root: Node<T> = newNode<T>([], true);
  private count = 0;
  private readonly max: number;
  private readonly min: number;

  /** maxEntries：每個節點最多幾個子項（預設 9）；最少為其 40%。 */
  constructor(maxEntries = 9) {
    this.max = Math.max(4, maxEntries);
    this.min = Math.max(2, Math.ceil(this.max * 0.4));
  }

  get size(): number {
    return this.count;
  }

  /** 整棵樹的外框；空樹為 null。 */
  bounds(): Bounds | null {
    return this.count === 0 ? null : { minX: this.root.minX, minY: this.root.minY, maxX: this.root.maxX, maxY: this.root.maxY };
  }

  clear(): void {
    this.root = newNode<T>([], true);
    this.count = 0;
  }

  /** 以 STR（Sort-Tile-Recursive）批次建立；會取代目前內容。 */
  bulkLoad(items: RItem<T>[]): void {
    this.clear();
    if (items.length === 0) return;
    this.count = items.length;
    let level: (Node<T> | RItem<T>)[] = items.slice();
    let leaf = true;
    do {
      level = this.packLevel(level, leaf);
      leaf = false;
    } while (level.length > 1);
    this.root = level[0] as Node<T>;
  }

  /** 把一層元素依 STR 打包成上一層節點。 */
  private packLevel(entries: (Node<T> | RItem<T>)[], leaf: boolean): Node<T>[] {
    const M = this.max;
    const nodeCount = Math.ceil(entries.length / M);
    const slabs = Math.ceil(Math.sqrt(nodeCount));
    const slabSize = slabs * M;
    const cx = (e: Bounds) => e.minX + e.maxX;
    const cy = (e: Bounds) => e.minY + e.maxY;
    entries.sort((a, b) => cx(a) - cx(b));
    const out: Node<T>[] = [];
    for (let i = 0; i < entries.length; i += slabSize) {
      const slab = entries.slice(i, i + slabSize).sort((a, b) => cy(a) - cy(b));
      for (let j = 0; j < slab.length; j += M) out.push(newNode(slab.slice(j, j + M), leaf));
    }
    return out;
  }

  insert(item: RItem<T>): void {
    this.insertAt(item, this.height() - 1);
    this.count++;
  }

  /** 移除項目（以參考相等判斷，或用 equals）。找不到時回傳 false。 */
  remove(item: RItem<T>, equals: (a: RItem<T>, b: RItem<T>) => boolean = (a, b) => a === b): boolean {
    const path: Node<T>[] = [];
    const idx: number[] = [];
    const found = this.findPath(this.root, item, equals, path, idx);
    if (!found) return false;
    const leaf = path[path.length - 1];
    leaf.children.splice(idx[idx.length - 1], 1);
    this.count--;
    // 往上整理：子項過少的節點整個拆掉，其中的項目重新插入。
    const orphans: RItem<T>[] = [];
    for (let i = path.length - 1; i >= 0; i--) {
      const n = path[i];
      if (i > 0 && n.children.length < this.min) {
        const parent = path[i - 1];
        parent.children.splice(parent.children.indexOf(n), 1);
        this.collect(n, orphans);
      } else recalc(n);
    }
    while (!this.root.leaf && this.root.children.length === 1) this.root = this.root.children[0] as Node<T>;
    if (!this.root.leaf && this.root.children.length === 0) this.root = newNode<T>([], true);
    for (const o of orphans) this.insertAt(o, this.height() - 1);
    return true;
  }

  /** 與矩形相交的所有項目。 */
  searchRect(r: Bounds): RItem<T>[] {
    const out: RItem<T>[] = [];
    if (this.count === 0) return out;
    const stack: Node<T>[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      for (const c of n.children) {
        if (!intersects(r, c)) continue;
        if (n.leaf) out.push(c as RItem<T>);
        else stack.push(c as Node<T>);
      }
    }
    return out;
  }

  /** 完全落在矩形內的項目（框選「完全包含」）。 */
  searchContained(r: Bounds): RItem<T>[] {
    return this.searchRect(r).filter((it) => contains(r, it));
  }

  /** 外框包含該點（外擴 tolerance）的項目；精確的距離判斷由呼叫端用 filter 處理。 */
  searchPoint(x: number, y: number, tolerance = 0, filter?: (item: RItem<T>) => boolean): RItem<T>[] {
    const hits = this.searchRect({ minX: x - tolerance, minY: y - tolerance, maxX: x + tolerance, maxY: y + tolerance });
    return filter ? hits.filter(filter) : hits;
  }

  all(): RItem<T>[] {
    const out: RItem<T>[] = [];
    if (this.count > 0) this.collect(this.root, out);
    return out;
  }

  private height(): number {
    let h = 1;
    for (let n = this.root; !n.leaf; n = n.children[0] as Node<T>) h++;
    return h;
  }

  private collect(n: Node<T>, out: RItem<T>[]) {
    const stack: Node<T>[] = [n];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur.leaf) for (const c of cur.children) out.push(c as RItem<T>);
      else for (const c of cur.children) stack.push(c as Node<T>);
    }
  }

  private findPath(n: Node<T>, item: RItem<T>, equals: (a: RItem<T>, b: RItem<T>) => boolean, path: Node<T>[], idx: number[]): boolean {
    path.push(n);
    for (let i = 0; i < n.children.length; i++) {
      const c = n.children[i];
      if (n.leaf) {
        if (equals(c as RItem<T>, item)) {
          idx.push(i);
          return true;
        }
      } else if (contains(c, item) && this.findPath(c as Node<T>, item, equals, path, idx)) return true;
    }
    path.pop();
    return false;
  }

  /** 在指定層級（葉節點為 height-1）插入項目。 */
  private insertAt(item: RItem<T>, level: number): void {
    const path: Node<T>[] = [this.root];
    let n = this.root;
    for (let depth = 0; !n.leaf && depth < level; depth++) {
      let best: Node<T> | null = null;
      let bestEnl = Infinity;
      let bestArea = Infinity;
      for (const c of n.children as Node<T>[]) {
        const a = area(c);
        const e = enlargement(c, item);
        if (e < bestEnl || (e === bestEnl && a < bestArea)) {
          best = c;
          bestEnl = e;
          bestArea = a;
        }
      }
      n = best!;
      path.push(n);
    }
    n.children.push(item);
    // 往上擴張外框；子項過多就分裂。
    for (let i = path.length - 1; i >= 0; i--) {
      const cur = path[i];
      cur.minX = Math.min(cur.minX, item.minX);
      cur.minY = Math.min(cur.minY, item.minY);
      cur.maxX = Math.max(cur.maxX, item.maxX);
      cur.maxY = Math.max(cur.maxY, item.maxY);
      if (cur.children.length <= this.max) continue;
      const sibling = this.split(cur);
      if (i === 0) {
        this.root = newNode<T>([cur, sibling], false);
      } else {
        path[i - 1].children.push(sibling);
      }
    }
  }

  /** R*-tree 風格的分裂：選邊界總和最小的軸，再選重疊最小的分割點。回傳新的兄弟節點。 */
  private split(n: Node<T>): Node<T> {
    const M = n.children.length;
    const m = this.min;
    const byX = (a: Bounds, b: Bounds) => a.minX - b.minX || a.maxX - b.maxX;
    const byY = (a: Bounds, b: Bounds) => a.minY - b.minY || a.maxY - b.maxY;
    const axisMargin = (cmp: (a: Bounds, b: Bounds) => number) => {
      n.children.sort(cmp);
      let s = 0;
      for (let i = m; i <= M - m; i++) s += margin(boundsOfRange(n.children, 0, i)) + margin(boundsOfRange(n.children, i, M));
      return s;
    };
    const marginX = axisMargin(byX);
    const marginY = axisMargin(byY);
    n.children.sort(marginX < marginY ? byX : byY);
    let bestI = m;
    let bestOverlap = Infinity;
    let bestArea = Infinity;
    for (let i = m; i <= M - m; i++) {
      const b1 = boundsOfRange(n.children, 0, i);
      const b2 = boundsOfRange(n.children, i, M);
      const o = overlapArea(b1, b2);
      const a = area(b1) + area(b2);
      if (o < bestOverlap || (o === bestOverlap && a < bestArea)) {
        bestOverlap = o;
        bestArea = a;
        bestI = i;
      }
    }
    const moved = n.children.splice(bestI, M - bestI);
    recalc(n);
    return newNode(moved, n.leaf);
  }
}
