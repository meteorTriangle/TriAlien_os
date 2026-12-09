import { describe, expect, it } from 'vitest';
import { CompositeCommand, History, Selection, type Command } from './index';

/** 對一個數字陣列狀態的測試命令。 */
function makeModel() {
  const state = { list: [] as number[], n: 0 };
  const push = (v: number): Command => ({
    name: `push ${v}`,
    do: () => void state.list.push(v),
    undo: () => void state.list.pop(),
  });
  const add = (d: number): Command & { d: number } => ({
    name: 'add',
    d,
    do() {
      state.n += this.d;
    },
    undo() {
      state.n -= this.d;
    },
    merge(next) {
      if (next.name !== 'add') return false;
      this.d += (next as unknown as { d: number }).d;
      return true;
    },
  });
  return { state, push, add };
}

describe('History', () => {
  it('amends the last undo step instead of adding one', () => {
    const { state, push } = makeModel();
    const h = new History();
    h.execute(push(1));
    h.transaction('two', () => {
      h.execute(push(2));
      h.execute(push(3));
    });
    h.amend(push(4));
    expect(state.list).toEqual([1, 2, 3, 4]);
    expect(h.undoDepth).toBe(2);
    expect(h.undoName).toBe('two');
    h.undo();
    expect(state.list).toEqual([1]);
    h.redo();
    expect(state.list).toEqual([1, 2, 3, 4]);
    // 剛復原時沒有可併入的步驟：照一般命令記錄
    h.undo();
    h.amend(push(5));
    expect(state.list).toEqual([1, 5]);
    expect(h.undoDepth).toBe(2);
  });

  it('executes, undoes and redoes', () => {
    const { state, push } = makeModel();
    const h = new History();
    expect(h.canUndo).toBe(false);
    h.execute(push(1));
    h.execute(push(2));
    expect(state.list).toEqual([1, 2]);
    expect(h.undoName).toBe('push 2');
    expect(h.undo()).toBe(true);
    expect(state.list).toEqual([1]);
    expect(h.canRedo).toBe(true);
    expect(h.redoName).toBe('push 2');
    expect(h.redo()).toBe(true);
    expect(state.list).toEqual([1, 2]);
    expect(h.redo()).toBe(false);
    h.undo();
    h.undo();
    expect(h.undo()).toBe(false);
    expect(state.list).toEqual([]);
  });

  it('a new command clears the redo stack', () => {
    const { state, push } = makeModel();
    const h = new History();
    h.execute(push(1));
    h.undo();
    h.execute(push(2));
    expect(h.canRedo).toBe(false);
    expect(state.list).toEqual([2]);
  });

  it('1000 undo and 1000 redo steps restore the exact state', () => {
    const { state, push } = makeModel();
    const h = new History();
    const snapshots: string[] = [JSON.stringify(state.list)];
    for (let i = 0; i < 1000; i++) {
      h.execute(push(i));
      snapshots.push(JSON.stringify(state.list));
    }
    expect(h.undoDepth).toBe(1000);
    for (let i = 999; i >= 0; i--) {
      expect(h.undo()).toBe(true);
      expect(JSON.stringify(state.list)).toBe(snapshots[i]);
    }
    expect(h.canUndo).toBe(false);
    for (let i = 1; i <= 1000; i++) {
      expect(h.redo()).toBe(true);
      expect(JSON.stringify(state.list)).toBe(snapshots[i]);
    }
    expect(h.canRedo).toBe(false);
  });

  it('bounded depth drops the oldest steps', () => {
    const { state, push } = makeModel();
    const h = new History({ limit: 3 });
    for (let i = 0; i < 5; i++) h.execute(push(i));
    expect(h.undoDepth).toBe(3);
    while (h.undo());
    expect(state.list).toEqual([0, 1]);
    expect(() => new History({ limit: 0 })).toThrow(RangeError);
  });

  it('does not record a command whose do() throws', () => {
    const h = new History();
    expect(() =>
      h.execute({
        name: 'bad',
        do: () => {
          throw new Error('boom');
        },
        undo: () => {},
      }),
    ).toThrow('boom');
    expect(h.canUndo).toBe(false);
  });

  it('emits change events and supports unsubscribe', () => {
    const { push } = makeModel();
    const h = new History();
    const seen: string[] = [];
    const off = h.on((e) => seen.push(e.type));
    h.execute(push(1));
    h.undo();
    h.redo();
    h.markSaved();
    h.clear();
    off();
    h.execute(push(2));
    expect(seen).toEqual(['execute', 'undo', 'redo', 'save', 'clear']);
  });

  describe('transactions', () => {
    it('groups commands into one undo step', () => {
      const { state, push } = makeModel();
      const h = new History();
      h.begin('batch');
      h.execute(push(1));
      h.execute(push(2));
      h.execute(push(3));
      expect(h.canUndo).toBe(false);
      h.commit();
      expect(h.undoDepth).toBe(1);
      expect(h.undoName).toBe('batch');
      h.undo();
      expect(state.list).toEqual([]);
      h.redo();
      expect(state.list).toEqual([1, 2, 3]);
    });

    it('rollback restores the exact state and leaves no step', () => {
      const { state, push } = makeModel();
      const h = new History();
      h.execute(push(0));
      h.begin();
      h.execute(push(1));
      h.execute(push(2));
      h.rollback();
      expect(state.list).toEqual([0]);
      expect(h.undoDepth).toBe(1);
      expect(h.inTransaction).toBe(false);
    });

    it('supports nesting; an inner rollback keeps the outer commands', () => {
      const { state, push } = makeModel();
      const h = new History();
      h.begin('outer');
      h.execute(push(1));
      h.begin('inner');
      h.execute(push(2));
      h.rollback();
      h.begin('inner2');
      h.execute(push(3));
      h.commit();
      h.commit();
      expect(state.list).toEqual([1, 3]);
      expect(h.undoDepth).toBe(1);
      h.undo();
      expect(state.list).toEqual([]);
    });

    it('transaction() rolls back when the callback throws', () => {
      const { state, push } = makeModel();
      const h = new History();
      expect(() =>
        h.transaction('t', () => {
          h.execute(push(1));
          throw new Error('x');
        }),
      ).toThrow('x');
      expect(state.list).toEqual([]);
      expect(h.canUndo).toBe(false);
      expect(h.transaction('ok', () => (h.execute(push(5)), 42))).toBe(42);
      expect(h.undoDepth).toBe(1);
    });

    it('an empty transaction records nothing; misuse throws', () => {
      const h = new History();
      h.begin();
      h.commit();
      expect(h.undoDepth).toBe(0);
      expect(() => h.commit()).toThrow();
      expect(() => h.rollback()).toThrow();
      h.begin();
      expect(() => h.undo()).toThrow();
      expect(() => h.redo()).toThrow();
    });

    it('a single-command transaction keeps the command itself', () => {
      const { push } = makeModel();
      const h = new History();
      h.begin('one');
      h.execute(push(1));
      h.commit();
      expect(h.undoName).toBe('push 1');
    });
  });

  describe('coalescing', () => {
    it('merges consecutive mergeable commands into one step', () => {
      const { state, add } = makeModel();
      const h = new History();
      h.execute(add(1));
      h.execute(add(2));
      h.execute(add(3));
      expect(state.n).toBe(6);
      expect(h.undoDepth).toBe(1);
      h.undo();
      expect(state.n).toBe(0);
      h.redo();
      expect(state.n).toBe(6);
    });

    it('does not merge after undo, after markSaved, or with a different command', () => {
      const { state, add, push } = makeModel();
      const h = new History();
      h.execute(add(1));
      h.markSaved();
      h.execute(add(2));
      expect(h.undoDepth).toBe(2);
      expect(h.dirty).toBe(true);
      h.undo();
      h.execute(add(5));
      expect(h.undoDepth).toBe(2);
      h.execute(push(9));
      expect(h.undoDepth).toBe(3);
      expect(state.n).toBe(6);
    });
  });

  describe('dirty tracking', () => {
    it('follows undo/redo relative to the saved point', () => {
      const { push } = makeModel();
      const h = new History();
      expect(h.dirty).toBe(false);
      h.execute(push(1));
      expect(h.dirty).toBe(true);
      h.markSaved();
      expect(h.dirty).toBe(false);
      h.execute(push(2));
      expect(h.dirty).toBe(true);
      h.undo();
      expect(h.dirty).toBe(false);
      h.undo();
      expect(h.dirty).toBe(true);
      h.redo();
      expect(h.dirty).toBe(false);
    });

    it('stays dirty once the saved state is unreachable', () => {
      const { push } = makeModel();
      const h = new History();
      h.execute(push(1));
      h.execute(push(2));
      h.markSaved();
      h.undo();
      h.undo();
      h.execute(push(3)); // 儲存點在被丟棄的重做區
      h.execute(push(4));
      expect(h.dirty).toBe(true);
      const h2 = new History({ limit: 2 });
      h2.markSaved();
      h2.execute(push(1));
      h2.execute(push(2));
      h2.execute(push(3)); // 最舊的步驟被丟棄，無法回到空狀態
      h2.undo();
      h2.undo();
      expect(h2.dirty).toBe(true);
    });
  });

  it('CompositeCommand undoes in reverse order', () => {
    const order: string[] = [];
    const mk = (n: string): Command => ({ name: n, do: () => void order.push(`do ${n}`), undo: () => void order.push(`undo ${n}`) });
    const c = new CompositeCommand('c', [mk('a'), mk('b')]);
    c.do();
    c.undo();
    expect(order).toEqual(['do a', 'do b', 'undo b', 'undo a']);
  });
});

describe('Selection', () => {
  it('select / add / remove / toggle / clear with a primary item', () => {
    const s = new Selection<string>();
    expect(s.primary).toBeUndefined();
    s.add('a', 'b');
    expect(s.items()).toEqual(['a', 'b']);
    expect(s.primary).toBe('b');
    s.toggle('c');
    expect(s.primary).toBe('c');
    s.toggle('c');
    expect(s.has('c')).toBe(false);
    expect(s.primary).toBe('b');
    s.remove('b');
    expect(s.primary).toBe('a');
    s.select('z');
    expect(s.items()).toEqual(['z']);
    expect([...s]).toEqual(['z']);
    s.clear();
    expect(s.size).toBe(0);
    expect(s.primary).toBeUndefined();
  });

  it('replace reports added and removed items and keeps order', () => {
    const s = new Selection<number>();
    const events: { added: number[]; removed: number[] }[] = [];
    s.on((c) => events.push(c));
    s.replace([1, 2, 3]);
    s.replace([3, 4]);
    expect(s.items()).toEqual([3, 4]);
    expect(s.primary).toBe(4);
    expect(events).toEqual([
      { added: [1, 2, 3], removed: [] },
      { added: [4], removed: [1, 2] },
    ]);
  });

  it('does not emit when nothing changes, and unsubscribes', () => {
    const s = new Selection<number>();
    let n = 0;
    const off = s.on(() => n++);
    s.clear();
    s.add();
    s.remove(1);
    s.replace([]);
    expect(n).toBe(0);
    s.add(1);
    s.add(1);
    expect(n).toBe(1);
    off();
    s.add(2);
    expect(n).toBe(1);
  });
});
