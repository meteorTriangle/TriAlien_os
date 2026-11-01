// commit graph 的繪製模型與分頁快取（純邏輯）。lane 與 edges 由伺服器計算，這裡只負責換算成線段與管理分頁。
import type { GraphPage, GraphRow } from './types';

export interface Geometry {
  rowH: number;
  laneW: number;
  /** 圖形區左側留白。 */
  x0: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  /** from≠to 時為 true：以平滑曲線連接兩個欄位。 */
  curve: boolean;
}

export const PALETTE = ['#3b6fd8', '#d9622b', '#2f9e5f', '#a24fd1', '#c9a100', '#1c9fb5', '#d13478', '#6b7385'];

export const colorOf = (i: number) => PALETTE[((i % PALETTE.length) + PALETTE.length) % PALETTE.length];

export const laneX = (lane: number, g: Geometry) => g.x0 + lane * g.laneW + g.laneW / 2;

/** 這一列（頂端 y=top）到下一列之間要畫的線段：從本列圓心高度到下一列圓心高度。 */
export function edgeSegments(row: Pick<GraphRow, 'edges'>, top: number, g: Geometry): Segment[] {
  const y1 = top + g.rowH / 2;
  const y2 = y1 + g.rowH;
  return row.edges.map((e) => ({ x1: laneX(e.from, g), y1, x2: laneX(e.to, g), y2, color: e.color, curve: e.from !== e.to }));
}

/** 圓點的位置與顏色（顏色取自從這個欄位出發的線，沒有時用欄位編號）。 */
export function dotPosition(row: Pick<GraphRow, 'lane' | 'edges'>, top: number, g: Geometry): { x: number; y: number; color: number } {
  const own = row.edges.find((e) => e.from === row.lane);
  return { x: laneX(row.lane, g), y: top + g.rowH / 2, color: own ? own.color : row.lane };
}

/** 可見的列範圍 [first, last)（含上下各 overscan 列）。 */
export function visibleRange(scrollTop: number, viewH: number, rowH: number, total: number, overscan = 2): { first: number; last: number } {
  const first = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const last = Math.min(total, Math.ceil((scrollTop + viewH) / rowH) + overscan);
  return { first, last: Math.max(first, last) };
}

/** 內容座標 y（已加上 scrollTop）對應的列索引；超出範圍回傳 -1。 */
export function hitRow(y: number, rowH: number, total: number): number {
  const i = Math.floor(y / rowH);
  return i >= 0 && i < total ? i : -1;
}

export function maxLaneOf(rows: readonly GraphRow[]): number {
  let m = 0;
  for (const r of rows) {
    m = Math.max(m, r.lane);
    for (const e of r.edges) m = Math.max(m, e.from, e.to);
  }
  return m;
}

export type PageFetcher = (skip: number, limit: number) => Promise<GraphPage>;

/**
 * 分頁快取：以固定頁大小（預設 200）載入，可跳著載入（總數已知時拖曳捲軸直接跳到遠處）。
 * 總數未知時，總列數＝已載入的尾端＋一頁佔位列，使用者捲到佔位列就載入下一頁。
 */
export class GraphStore {
  private pages = new Map<number, GraphRow[]>();
  private inflight = new Set<number>();
  private failed = new Set<number>();
  private gen = 0;
  private known: number | undefined;
  maxLane = 0;
  error: string | null = null;
  /** 資料有變動時呼叫（用來重畫）。 */
  onChange: () => void = () => {};

  constructor(
    private fetchPage: PageFetcher,
    readonly pageSize = 200,
    private maxParallel = 3,
  ) {}

  reset() {
    this.gen++;
    this.pages.clear();
    this.inflight.clear();
    this.failed.clear();
    this.known = undefined;
    this.maxLane = 0;
    this.error = null;
  }

  get loaded(): number {
    let n = 0;
    for (const p of this.pages.values()) n += p.length;
    return n;
  }

  get total(): number {
    if (this.known !== undefined) return this.known;
    let end = 0;
    for (const [i, p] of this.pages) end = Math.max(end, i * this.pageSize + p.length);
    return end + (this.pages.size === 0 && this.error ? 0 : this.pageSize);
  }

  get exact(): boolean {
    return this.known !== undefined;
  }

  rowAt(i: number): GraphRow | undefined {
    return this.pages.get(Math.floor(i / this.pageSize))?.[i % this.pageSize];
  }

  /** 找 sha 在已載入列中的索引。 */
  indexOf(sha: string): number {
    for (const [pi, p] of this.pages) {
      const k = p.findIndex((r) => r.sha === sha);
      if (k >= 0) return pi * this.pageSize + k;
    }
    return -1;
  }

  /** 確保 [first, last) 範圍的頁面已載入（或載入中）。 */
  ensure(first: number, last: number) {
    const from = Math.floor(Math.max(0, first) / this.pageSize);
    const to = Math.floor(Math.max(first, last - 1) / this.pageSize);
    for (let p = from; p <= to; p++) {
      if (this.pages.has(p) || this.inflight.has(p) || this.failed.has(p)) continue;
      if (this.known !== undefined && p * this.pageSize >= this.known) continue;
      if (this.inflight.size >= this.maxParallel) return;
      void this.load(p);
    }
  }

  /** 失敗後重試。 */
  retry() {
    this.failed.clear();
    this.error = null;
    this.onChange();
  }

  private async load(p: number) {
    const gen = this.gen;
    this.inflight.add(p);
    try {
      const page = await this.fetchPage(p * this.pageSize, this.pageSize);
      if (gen !== this.gen) return;
      this.pages.set(p, page.rows);
      for (const r of page.rows) {
        this.maxLane = Math.max(this.maxLane, r.lane);
        for (const e of r.edges) this.maxLane = Math.max(this.maxLane, e.from, e.to);
      }
      if (typeof page.total === 'number') this.known = page.total;
      else if (page.rows.length < this.pageSize) this.known = p * this.pageSize + page.rows.length;
    } catch (e) {
      if (gen !== this.gen) return;
      this.failed.add(p);
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      if (gen === this.gen) {
        this.inflight.delete(p);
        this.onChange();
      }
    }
  }
}

export interface GraphQuery {
  /** all＝所有 ref；head＝目前 HEAD；rev＝從指定 rev 往前；branch:<名稱>。 */
  filter: string;
  rev?: string;
  text: string;
  kind: 'grep' | 'author' | 'pickaxe';
  path?: string;
}

/** /api/git/graph 的查詢參數（不含 skip／limit）。 */
export function graphParams(repo: string, q: GraphQuery): Record<string, string | boolean | undefined> {
  const p: Record<string, string | boolean | undefined> = { repo };
  if (q.filter === 'all') p.all = true;
  else if (q.filter === 'rev') p.rev = q.rev;
  else if (q.filter.startsWith('branch:')) p.rev = q.filter.slice(7);
  const t = q.text.trim();
  if (t) p[q.kind] = t;
  if (q.path) p.path = q.path;
  return p;
}
