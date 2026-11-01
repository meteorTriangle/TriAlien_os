// 選取模型：保留插入順序的集合，加上「主要項目」（最近加入的項目）。

export interface SelectionChange<T> {
  added: T[];
  removed: T[];
}

export class Selection<T> {
  private set = new Set<T>();
  private listeners = new Set<(c: SelectionChange<T>) => void>();
  private primaryItem: T | undefined;

  get size(): number {
    return this.set.size;
  }

  /** 主要項目：最近加入的項目；被移除後退回剩下項目中最後加入的。 */
  get primary(): T | undefined {
    return this.primaryItem;
  }

  has(item: T): boolean {
    return this.set.has(item);
  }

  items(): T[] {
    return [...this.set];
  }

  [Symbol.iterator](): Iterator<T> {
    return this.set[Symbol.iterator]();
  }

  on(fn: (c: SelectionChange<T>) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 只選取一個項目。 */
  select(item: T): void {
    this.replace([item]);
  }

  /** 以 items 取代目前的選取；最後一個成為主要項目。 */
  replace(items: Iterable<T>): void {
    const next = new Set(items);
    const added = [...next].filter((x) => !this.set.has(x));
    const removed = [...this.set].filter((x) => !next.has(x));
    const lastNext = [...next].pop();
    const primaryChanged = lastNext !== this.primaryItem;
    // 保留既有項目的順序，新項目接在後面。
    this.set = new Set([...this.set].filter((x) => next.has(x)).concat(added));
    this.primaryItem = lastNext !== undefined ? lastNext : undefined;
    if (added.length || removed.length || primaryChanged) this.emit({ added, removed });
  }

  add(...items: T[]): void {
    const added: T[] = [];
    for (const x of items) {
      if (this.set.has(x)) continue;
      this.set.add(x);
      added.push(x);
    }
    if (!added.length) return;
    this.primaryItem = added[added.length - 1];
    this.emit({ added, removed: [] });
  }

  remove(...items: T[]): void {
    const removed: T[] = [];
    for (const x of items) if (this.set.delete(x)) removed.push(x);
    if (!removed.length) return;
    if (this.primaryItem !== undefined && !this.set.has(this.primaryItem)) this.primaryItem = [...this.set].pop();
    this.emit({ added: [], removed });
  }

  toggle(item: T): void {
    if (this.set.has(item)) this.remove(item);
    else this.add(item);
  }

  clear(): void {
    if (!this.set.size) return;
    const removed = [...this.set];
    this.set.clear();
    this.primaryItem = undefined;
    this.emit({ added: [], removed });
  }

  private emit(c: SelectionChange<T>) {
    for (const fn of [...this.listeners]) fn(c);
  }
}
