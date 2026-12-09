// 【v10】對話框內的復原／重做（關閉前）。行為取自 KiCad 10.0.8 實測（D12A-41）：
// - Ctrl+Z 復原、Ctrl+Y 或 Ctrl+Shift+Z 重做；跨欄位，依修改的先後。
// - 文字欄位每次輸入算一步（逐字）；數值欄位在離開欄位時算一步；勾選框、選項、顏色每次修改一步。
// - 復原只改值，焦點留在原處。

export interface UndoStep {
  undo(): void;
  redo(): void;
}

export class DialogUndo {
  private done: UndoStep[] = [];
  private undone: UndoStep[] = [];
  private replaying = false;
  /** 每次記錄一步之後（Board Setup 用來在標題加上「*」）。 */
  onRecord: (() => void) | null = null;

  /** 記錄一步。復原／重做進行中（控制項被程式改值時）不記錄。 */
  record(step: UndoStep): void {
    if (this.replaying) return;
    this.done.push(step);
    this.undone = [];
    this.onRecord?.();
  }

  /** 記錄一個值的改變：`set` 把控制項設成指定的值（不觸發記錄）。值相同時不記錄。 */
  change<T>(before: T, after: T, set: (v: T) => void): void {
    if (Object.is(before, after)) return;
    this.record({ undo: () => set(before), redo: () => set(after) });
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  undo(): boolean {
    const s = this.done.pop();
    if (!s) return false;
    this.replay(() => s.undo());
    this.undone.push(s);
    return true;
  }

  redo(): boolean {
    const s = this.undone.pop();
    if (!s) return false;
    this.replay(() => s.redo());
    this.done.push(s);
    return true;
  }

  private replay(fn: () => void): void {
    this.replaying = true;
    try {
      fn();
    } finally {
      this.replaying = false;
    }
  }
}
