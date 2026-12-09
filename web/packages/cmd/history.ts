// 命令／交易／復原重做。純邏輯，不依賴 DOM。

export interface Command {
  name: string;
  do(): void;
  undo(): void;
  /**
   * 嘗試把緊接在後面執行的命令 `next` 併入自己（例如連續輸入、拖曳）。
   * 回傳 true 表示已併入：這個命令的 do/undo 現在涵蓋兩者，`next` 不會進入歷史。
   */
  merge?(next: Command): boolean;
}

export type HistoryEventType = 'execute' | 'undo' | 'redo' | 'commit' | 'rollback' | 'clear' | 'save';

export interface HistoryEvent {
  type: HistoryEventType;
  command?: Command;
}

export interface HistoryOptions {
  /** 復原步數上限，超過時丟棄最舊的步驟；預設 10000。 */
  limit?: number;
}

export const DEFAULT_HISTORY_LIMIT = 10000;

/** 把多個命令包成一個復原步驟。 */
export class CompositeCommand implements Command {
  constructor(
    public name: string,
    readonly commands: Command[],
  ) {}

  do() {
    for (const c of this.commands) c.do();
  }

  undo() {
    for (let i = this.commands.length - 1; i >= 0; i--) this.commands[i].undo();
  }
}

interface Tx {
  name: string;
  commands: Command[];
}

export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private txs: Tx[] = [];
  private listeners = new Set<(ev: HistoryEvent) => void>();
  private limit: number;
  /** 上次儲存時的 undoStack 長度；null 表示已無法回到儲存時的狀態。 */
  private savedAt: number | null = 0;
  /** undoStack 頂端是否可以併入下一個命令（只有剛執行完、沒有被復原或儲存過時才可以）。 */
  private mergeable = false;

  constructor(opts: HistoryOptions = {}) {
    const limit = opts.limit ?? DEFAULT_HISTORY_LIMIT;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('history limit must be a positive integer');
    this.limit = limit;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0 && this.txs.length === 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0 && this.txs.length === 0;
  }

  get undoName(): string | undefined {
    return this.undoStack[this.undoStack.length - 1]?.name;
  }

  get redoName(): string | undefined {
    return this.redoStack[this.redoStack.length - 1]?.name;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get redoDepth(): number {
    return this.redoStack.length;
  }

  get inTransaction(): boolean {
    return this.txs.length > 0;
  }

  /** 自上次 markSaved() 之後是否有變更。 */
  get dirty(): boolean {
    return this.savedAt === null || this.savedAt !== this.undoStack.length || this.txs.length > 0;
  }

  on(fn: (ev: HistoryEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 執行命令並記錄。`do()` 丟出錯誤時不會記錄，錯誤會往外丟。 */
  execute(cmd: Command): void {
    cmd.do();
    const tx = this.txs[this.txs.length - 1];
    if (tx) {
      const last = tx.commands[tx.commands.length - 1];
      if (!last?.merge?.(cmd)) tx.commands.push(cmd);
      this.emit({ type: 'execute', command: cmd });
      return;
    }
    this.clearRedo();
    const top = this.undoStack[this.undoStack.length - 1];
    if (this.mergeable && top?.merge?.(cmd)) {
      this.emit({ type: 'execute', command: cmd });
      return;
    }
    this.push(cmd);
    this.mergeable = true;
    this.emit({ type: 'execute', command: cmd });
  }

  /**
   * 執行命令並併入最近一個復原步驟（不另成一步）：例如編輯之後自動跟著的連帶修改（PCB 移動後重算走線網路）。
   * 交易中時加入交易；沒有可併入的步驟（剛復原、清除過）時照一般命令記錄。
   */
  amend(cmd: Command): void {
    const tx = this.txs[this.txs.length - 1];
    const top = this.undoStack[this.undoStack.length - 1];
    if (tx || !top || this.redoStack.length) return this.execute(cmd);
    cmd.do();
    this.undoStack[this.undoStack.length - 1] = top instanceof CompositeCommand ? new CompositeCommand(top.name, [...top.commands, cmd]) : new CompositeCommand(top.name, [top, cmd]);
    this.mergeable = false;
    this.emit({ type: 'execute', command: cmd });
  }

  /** 開始交易；交易中執行的命令在 commit() 時合成一個復原步驟。可以巢狀。 */
  begin(name = 'transaction'): void {
    this.txs.push({ name, commands: [] });
  }

  /** 結束交易。沒有任何命令時不會產生復原步驟。 */
  commit(): void {
    const tx = this.txs.pop();
    if (!tx) throw new Error('no open transaction');
    if (tx.commands.length === 0) return;
    const cmd = tx.commands.length === 1 ? tx.commands[0] : new CompositeCommand(tx.name, tx.commands);
    const parent = this.txs[this.txs.length - 1];
    if (parent) {
      parent.commands.push(cmd);
    } else {
      this.clearRedo();
      this.push(cmd);
      this.mergeable = false;
    }
    this.emit({ type: 'commit', command: cmd });
  }

  /** 放棄交易：以相反順序復原交易中已執行的命令。 */
  rollback(): void {
    const tx = this.txs.pop();
    if (!tx) throw new Error('no open transaction');
    for (let i = tx.commands.length - 1; i >= 0; i--) tx.commands[i].undo();
    this.emit({ type: 'rollback' });
  }

  /** 在一個交易中執行 fn；fn 丟出錯誤時回滾並重新丟出。 */
  transaction<T>(name: string, fn: () => T): T {
    this.begin(name);
    let r: T;
    try {
      r = fn();
    } catch (e) {
      this.rollback();
      throw e;
    }
    this.commit();
    return r;
  }

  undo(): boolean {
    if (this.txs.length > 0) throw new Error('cannot undo inside a transaction');
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    try {
      cmd.undo();
    } catch (e) {
      this.undoStack.push(cmd);
      throw e;
    }
    this.redoStack.push(cmd);
    this.mergeable = false;
    this.emit({ type: 'undo', command: cmd });
    return true;
  }

  redo(): boolean {
    if (this.txs.length > 0) throw new Error('cannot redo inside a transaction');
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    try {
      cmd.do();
    } catch (e) {
      this.redoStack.push(cmd);
      throw e;
    }
    this.undoStack.push(cmd);
    this.mergeable = false;
    this.emit({ type: 'redo', command: cmd });
    return true;
  }

  /** 標記目前狀態為「已儲存」；之後的 dirty 與此比較。 */
  markSaved(): void {
    this.savedAt = this.undoStack.length;
    this.mergeable = false;
    this.emit({ type: 'save' });
  }

  /** 目前狀態視為「未儲存」（還沒有檔案的新文件：KiCad 的 New Footprint 一開始標題就有 `*`），直到下次 markSaved()。 */
  markUnsaved(): void {
    this.savedAt = null;
    this.mergeable = false;
    this.emit({ type: 'save' });
  }

  /** 清除所有歷史（不復原任何命令）；目前狀態視為已儲存。 */
  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.txs = [];
    this.savedAt = 0;
    this.mergeable = false;
    this.emit({ type: 'clear' });
  }

  private push(cmd: Command) {
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.limit) {
      this.undoStack.shift();
      if (this.savedAt !== null) this.savedAt = this.savedAt > 0 ? this.savedAt - 1 : null;
    }
  }

  private clearRedo() {
    if (this.redoStack.length === 0) return;
    // 儲存點在被丟棄的重做區中：永遠無法回到那個狀態。
    if (this.savedAt !== null && this.savedAt > this.undoStack.length) this.savedAt = null;
    this.redoStack = [];
  }

  private emit(ev: HistoryEvent) {
    for (const fn of [...this.listeners]) fn(ev);
  }
}
