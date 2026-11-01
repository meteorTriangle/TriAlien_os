// 示範用的資料模型：大量線段、R-tree 索引、選取，以及可復原的操作（刪除、移動）。純邏輯，可在 Node 測試。
import { Selection, History, type Command } from '@webos/cmd';
import { RTree, distToSegment, segmentIntersectsRect, type Bounds, type RItem } from '@webos/gl2d';

export const WORLD = { w: 10000, h: 6000 };
/** 座標一律取 1/8 的倍數，Float64 運算（加減整數或 1/8 倍數）因此是精確的，復原後狀態逐位元相同。 */
const GRID = 8;

/** 可重現的亂數（LCG）。 */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export class SegmentStore {
  readonly x0: Float64Array;
  readonly y0: Float64Array;
  readonly x1: Float64Array;
  readonly y1: Float64Array;
  readonly alive: Uint8Array;
  /** 顏色群組 0–2。 */
  readonly group: Uint8Array;
  liveCount: number;

  constructor(readonly n: number) {
    this.x0 = new Float64Array(n);
    this.y0 = new Float64Array(n);
    this.x1 = new Float64Array(n);
    this.y1 = new Float64Array(n);
    this.alive = new Uint8Array(n).fill(1);
    this.group = new Uint8Array(n);
    this.liveCount = n;
  }

  /** 產生 n 條隨機線段：長度 8–60、方向隨機，分成 3 個顏色群組。 */
  static generate(n: number, seed = 1, world = WORLD): SegmentStore {
    const r = rng(seed);
    const s = new SegmentStore(n);
    const q = (v: number) => Math.round(v * GRID) / GRID;
    for (let i = 0; i < n; i++) {
      const x = r() * world.w;
      const y = r() * world.h;
      const len = 8 + r() * 52;
      const a = r() * Math.PI * 2;
      s.x0[i] = q(x);
      s.y0[i] = q(y);
      s.x1[i] = q(x + Math.cos(a) * len);
      s.y1[i] = q(y + Math.sin(a) * len);
      s.group[i] = Math.floor(r() * 3);
    }
    return s;
  }

  setAlive(id: number, alive: boolean) {
    const v = alive ? 1 : 0;
    if (this.alive[id] === v) return;
    this.alive[id] = v;
    this.liveCount += alive ? 1 : -1;
  }

  box(id: number): Bounds {
    return { minX: Math.min(this.x0[id], this.x1[id]), minY: Math.min(this.y0[id], this.y1[id]), maxX: Math.max(this.x0[id], this.x1[id]), maxY: Math.max(this.y0[id], this.y1[id]) };
  }

  /** 狀態指紋：包含存活旗標與座標。座標是 1/8 的倍數，加總在 Float64 內精確，所以相同狀態必得相同值。 */
  checksum(): number {
    let sum = 0;
    for (let i = 0; i < this.n; i++) {
      if (!this.alive[i]) continue;
      sum += this.x0[i] + 3 * this.y0[i] + 7 * this.x1[i] + 11 * this.y1[i] + i;
    }
    return sum;
  }

  /** 把存活的線段（x0,y0,x1,y1…）複製成緊密的陣列，用來丟給 Worker。 */
  liveCoords(limit = Infinity): Float64Array {
    const m = Math.min(this.liveCount, limit);
    const out = new Float64Array(m * 4);
    let k = 0;
    for (let i = 0; i < this.n && k < m; i++) {
      if (!this.alive[i]) continue;
      out[4 * k] = this.x0[i];
      out[4 * k + 1] = this.y0[i];
      out[4 * k + 2] = this.x1[i];
      out[4 * k + 3] = this.y1[i];
      k++;
    }
    return out;
  }
}

/** 以 R-tree 索引存活的線段；支援點選與框選。 */
export class SegmentIndex {
  readonly tree = new RTree<number>(16);
  private items: RItem<number>[] = [];

  constructor(private store: SegmentStore) {
    this.items = Array.from({ length: store.n }, (_, i) => ({ ...store.box(i), data: i }));
    this.tree.bulkLoad(this.items.filter((_, i) => store.alive[i] === 1));
  }

  /** 從索引移除（線段被刪除前或移動前呼叫）。 */
  remove(ids: Iterable<number>) {
    for (const id of ids) this.tree.remove(this.items[id]);
  }

  /** 依目前座標重新建立項目並插入（線段復活或移動後呼叫）。 */
  insert(ids: Iterable<number>) {
    for (const id of ids) {
      const it = { ...this.store.box(id), data: id };
      this.items[id] = it;
      this.tree.insert(it);
    }
  }

  /** 距離 (x, y) 不超過 tol 的最近線段；沒有時回傳 -1。 */
  pick(x: number, y: number, tol: number): number {
    let best = -1;
    let bestD = tol;
    const s = this.store;
    for (const it of this.tree.searchPoint(x, y, tol)) {
      const id = it.data;
      const d = distToSegment(x, y, s.x0[id], s.y0[id], s.x1[id], s.y1[id]);
      if (d <= bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }

  /** 與矩形相交的線段。 */
  boxQuery(r: Bounds): number[] {
    const s = this.store;
    return this.tree
      .searchRect(r)
      .map((it) => it.data)
      .filter((id) => segmentIntersectsRect(s.x0[id], s.y0[id], s.x1[id], s.y1[id], r));
  }
}

export interface ModelEvents {
  /** 線段資料改變（需要重建繪圖批次）。 */
  onGeometry(): void;
}

class DeleteCmd implements Command {
  name: string;

  constructor(
    private m: DemoModel,
    private ids: number[],
  ) {
    this.name = `刪除 ${ids.length} 條線段`;
  }

  do() {
    this.m.index.remove(this.ids);
    for (const id of this.ids) this.m.store.setAlive(id, false);
    this.m.selection.remove(...this.ids);
    this.m.changed();
  }

  undo() {
    for (const id of this.ids) this.m.store.setAlive(id, true);
    this.m.index.insert(this.ids);
    this.m.selection.replace(this.ids);
    this.m.changed();
  }
}

class MoveCmd implements Command {
  name: string;

  constructor(
    private m: DemoModel,
    readonly ids: number[],
    private dx: number,
    private dy: number,
  ) {
    this.name = `移動 ${ids.length} 條線段`;
  }

  private shift(dx: number, dy: number) {
    const s = this.m.store;
    this.m.index.remove(this.ids);
    for (const id of this.ids) {
      s.x0[id] += dx;
      s.x1[id] += dx;
      s.y0[id] += dy;
      s.y1[id] += dy;
    }
    this.m.index.insert(this.ids);
    this.m.changed();
  }

  do() {
    this.shift(this.dx, this.dy);
  }

  undo() {
    this.shift(-this.dx, -this.dy);
  }

  /** 連續對同一組線段的移動（例如按住方向鍵）合成一個復原步驟。next 已經執行過，這裡只累加位移。 */
  merge(next: Command): boolean {
    if (!(next instanceof MoveCmd) || next.ids.length !== this.ids.length || !next.ids.every((id, i) => id === this.ids[i])) return false;
    this.dx += next.dx;
    this.dy += next.dy;
    return true;
  }
}

export class DemoModel {
  store: SegmentStore;
  index: SegmentIndex;
  readonly selection = new Selection<number>();
  readonly history = new History();
  private listeners = new Set<() => void>();

  constructor(n: number, seed = 1) {
    this.store = SegmentStore.generate(n, seed);
    this.index = new SegmentIndex(this.store);
  }

  /** 線段資料改變時通知（繪圖層重建批次）。 */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 命令內部使用。 */
  changed() {
    for (const fn of [...this.listeners]) fn();
  }

  /** 以新資料重新開始（清除歷史與選取）。 */
  reset(n: number, seed = 1) {
    this.store = SegmentStore.generate(n, seed);
    this.index = new SegmentIndex(this.store);
    this.selection.clear();
    this.history.clear();
    this.changed();
  }

  deleteSelected(): boolean {
    const ids = this.selection.items().sort((a, b) => a - b);
    if (!ids.length) return false;
    this.history.execute(new DeleteCmd(this, ids));
    return true;
  }

  /** 移動選取的線段。ids 省略時使用目前選取。 */
  moveSelected(dx: number, dy: number, ids = this.selection.items().sort((a, b) => a - b)): boolean {
    if (!ids.length) return false;
    this.history.execute(new MoveCmd(this, ids, dx, dy));
    return true;
  }

  /** 刪除指定的線段（壓力測試用）。 */
  deleteIds(ids: number[]): boolean {
    const live = ids.filter((id) => this.store.alive[id] === 1);
    if (!live.length) return false;
    this.history.execute(new DeleteCmd(this, live));
    return true;
  }

  selectBox(r: Bounds, additive = false): number {
    const ids = this.index.boxQuery(r);
    if (additive) this.selection.add(...ids.filter((id) => !this.selection.has(id)));
    else this.selection.replace(ids);
    return ids.length;
  }

  selectAt(x: number, y: number, tol: number, toggle = false): number {
    const id = this.index.pick(x, y, tol);
    if (id < 0) {
      if (!toggle) this.selection.clear();
      return -1;
    }
    if (toggle) this.selection.toggle(id);
    else this.selection.select(id);
    return id;
  }

  selectAll() {
    const ids: number[] = [];
    for (let i = 0; i < this.store.n; i++) if (this.store.alive[i]) ids.push(i);
    this.selection.replace(ids);
  }
}
