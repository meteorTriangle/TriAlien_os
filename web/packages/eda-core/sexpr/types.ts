/**
 * S-expression 樹。設計重點：
 * - 帶引號字串 → JS `string`；可原樣還原的數字 → JS `number`；其餘無引號 token → `Sym`；`|...|` 資料區塊 → `Blob`。
 * - 清單 → `SList`（`items[0]` 通常是 `Sym` 開頭詞）。順序、未知欄位全部保留。
 * - `(pts (xy x y)...)` 在解析時壓成 Float64Array（見 `SList.xy`），存取 `items` 時才展開，省記憶體。
 */

/** 無引號的 token（關鍵字、`yes`/`no`、十六進位、無法原樣還原的數字文字…）。 */
export class Sym {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  toString(): string {
    return this.text;
  }
}

/** `|...|` 包住的多行資料（內嵌檔案的 base64）。`data` 已移除空白與換行。 */
export class Blob {
  data: string;
  constructor(data: string) {
    this.data = data;
  }
}

export type Node = SList | Sym | Blob | string | number;
export type Atom = Sym | Blob | string | number;

const symCache = new Map<string, Sym>();

/** 取得（可能共用的）`Sym`。 */
export function sym(text: string): Sym {
  let s = symCache.get(text);
  if (s === undefined) {
    s = new Sym(text);
    if (text.length <= 32 && symCache.size < 8192) symCache.set(text, s);
  }
  return s;
}

export function isList(n: unknown): n is SList {
  return n instanceof SList;
}
export function isSym(n: unknown): n is Sym {
  return n instanceof Sym;
}

/** 取得節點的文字值（Sym.text、字串本身、數字轉字串），其他回傳 undefined。 */
export function atomText(n: Node | undefined): string | undefined {
  if (typeof n === 'string') return n;
  if (typeof n === 'number') return String(n);
  if (n instanceof Sym) return n.text;
  return undefined;
}

/** 取得節點的數值（number、可解析的 Sym 文字），否則 NaN。 */
export function atomNum(n: Node | undefined): number {
  if (typeof n === 'number') return n;
  if (n instanceof Sym) return Number(n.text);
  return NaN;
}

/** `yes`/`no`/`true`/`false`（Sym 或字串）轉布林；其他回傳 undefined。 */
export function atomBool(n: Node | undefined): boolean | undefined {
  const t = n instanceof Sym ? n.text : typeof n === 'string' ? n : undefined;
  if (t === 'yes' || t === 'true') return true;
  if (t === 'no' || t === 'false') return false;
  return undefined;
}

export class SList {
  private _items: Node[] | null;
  private _xy: Float64Array | null;
  /** 根節點專用：原檔結尾沒有換行（KiCad 8 以前的 .kicad_sch）。序列化時照原樣。 */
  noEol?: boolean;
  /** `pts` 專用：原檔每個 `(xy)` 各佔一行（kicad-footprint-generator 的輸出）；序列化時照原樣。 */
  xyPerLine?: boolean;

  /** @param items 含開頭詞：`new SList([sym('at'), 1, 2])`。 */
  constructor(items: Node[] = []) {
    this._items = items;
    this._xy = null;
  }

  /** 由壓縮座標建立 `(pts (xy x y)…)`（解析器使用；`xy` 長度為偶數）。 */
  static fromXY(xy: Float64Array): SList {
    const l = new SList(undefined);
    l._items = null;
    l._xy = xy;
    return l;
  }

  /** 全部子節點（含開頭詞）。可直接修改陣列；壓縮的 pts 會在此展開。 */
  get items(): Node[] {
    if (this._items === null) {
      const xy = this._xy!;
      const items: Node[] = [sym('pts')];
      const xyHead = sym('xy');
      for (let i = 0; i < xy.length; i += 2) items.push(new SList([xyHead, xy[i], xy[i + 1]]));
      this._items = items;
      this._xy = null;
    }
    return this._items;
  }

  /** 若為尚未展開的 pts，回傳座標陣列 [x0,y0,x1,y1,…]（唯讀）。 */
  get compactXY(): Float64Array | null {
    return this._xy;
  }

  /** 開頭詞文字；沒有開頭詞回傳 ''。 */
  get head(): string {
    if (this._items === null) return 'pts';
    const h = this._items[0];
    return h instanceof Sym ? h.text : typeof h === 'string' ? h : typeof h === 'number' ? String(h) : '';
  }

  get length(): number {
    return this.items.length;
  }

  /** 第一個開頭詞為 `name` 的子清單。 */
  child(name: string): SList | undefined {
    const items = this.items;
    for (let i = 1; i < items.length; i++) {
      const c = items[i];
      if (c instanceof SList && c.head === name) return c;
    }
    return undefined;
  }

  /** 所有開頭詞為 `name` 的子清單（依序）。 */
  children(name: string): SList[] {
    const out: SList[] = [];
    const items = this.items;
    for (let i = 1; i < items.length; i++) {
      const c = items[i];
      if (c instanceof SList && c.head === name) out.push(c);
    }
    return out;
  }

  /** 所有子清單（略過原子）。 */
  lists(): SList[] {
    const out: SList[] = [];
    const items = this.items;
    for (let i = 1; i < items.length; i++) {
      const c = items[i];
      if (c instanceof SList) out.push(c);
    }
    return out;
  }

  /** 開頭詞之後的原子（略過子清單）。 */
  atoms(): Atom[] {
    const out: Atom[] = [];
    const items = this.items;
    for (let i = 1; i < items.length; i++) {
      const c = items[i];
      if (!(c instanceof SList)) out.push(c);
    }
    return out;
  }

  /** 第 `idx` 個參數（開頭詞之後，從 0 算）。 */
  arg(idx: number): Node | undefined {
    return this.items[idx + 1];
  }

  argText(idx: number): string | undefined {
    return atomText(this.arg(idx));
  }

  argNum(idx: number): number {
    return atomNum(this.arg(idx));
  }

  /** `(name value)` 的第一個參數文字。 */
  text(name: string): string | undefined {
    return this.child(name)?.argText(0);
  }

  /** `(name 1.5)` 的數值；沒有則回傳 `fallback`。 */
  num(name: string, fallback = NaN): number {
    const c = this.child(name);
    if (!c) return fallback;
    const v = c.argNum(0);
    return Number.isNaN(v) ? fallback : v;
  }

  /**
   * 布林欄位：`(name yes)`、`(name no)`；舊格式的單獨旗標 `name`（原子）也算 true；
   * `(name)` 無參數視為 true。找不到回傳 `fallback`。
   */
  flag(name: string, fallback = false): boolean {
    const c = this.child(name);
    if (c) {
      if (c.length === 1) return true;
      return atomBool(c.arg(0)) ?? fallback;
    }
    const items = this.items;
    for (let i = 1; i < items.length; i++) {
      const a = items[i];
      if (a instanceof Sym && a.text === name) return true;
    }
    return fallback;
  }

  has(name: string): boolean {
    return this.child(name) !== undefined || this.items.some((a, i) => i > 0 && a instanceof Sym && a.text === name);
  }

  /** 在尾端加入子節點。 */
  push(...nodes: Node[]): this {
    this.items.push(...nodes);
    return this;
  }

  /** 移除第一個符合的子清單，回傳是否有移除。 */
  removeChild(name: string): boolean {
    const items = this.items;
    for (let i = 1; i < items.length; i++) {
      const c = items[i];
      if (c instanceof SList && c.head === name) {
        items.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  /** 移除指定節點（以參考比對）。 */
  remove(node: Node): boolean {
    const i = this.items.indexOf(node);
    if (i < 0) return false;
    this.items.splice(i, 1);
    return true;
  }

  /**
   * 設定 `(name a b …)`：存在則替換其參數並保留位置，不存在則插在 `after` 指定的最後一個既有欄位之後
   * （都沒有就加在尾端）。回傳該子清單。
   */
  set(name: string, args: Node[], after: string[] = []): SList {
    const existing = this.child(name);
    if (existing) {
      existing.items.length = 1;
      existing.items.push(...args);
      return existing;
    }
    const c = new SList([sym(name), ...args]);
    const items = this.items;
    let at = -1;
    for (const a of after) {
      for (let i = items.length - 1; i >= 1; i--) {
        const it = items[i];
        if (it instanceof SList && it.head === a) {
          if (i > at) at = i;
          break;
        }
      }
    }
    if (at >= 0) items.splice(at + 1, 0, c);
    else items.push(c);
    return c;
  }

  /** 深拷貝。 */
  clone(): SList {
    if (this._xy) {
      const c = SList.fromXY(this._xy.slice());
      if (this.xyPerLine) c.xyPerLine = true;
      return c;
    }
    const out: Node[] = new Array(this._items!.length);
    const src = this._items!;
    for (let i = 0; i < src.length; i++) {
      const n = src[i]!;
      out[i] = n instanceof SList ? n.clone() : n instanceof Blob ? new Blob(n.data) : n;
    }
    const c = new SList(out);
    if (this.xyPerLine) c.xyPerLine = true;
    return c;
  }
}

/** 快速建立清單：`list('at', 1, 2)`，開頭詞字串自動轉成 `Sym`；其餘字串維持帶引號字串，用 `sym()` 建立無引號原子。 */
export function list(head: string, ...args: Node[]): SList {
  return new SList([sym(head), ...args]);
}

/** 解析失敗時丟出的唯一錯誤型別，含行／欄（從 1 起算）與位移。 */
export class ParseError extends Error {
  readonly line: number;
  readonly col: number;
  readonly offset: number;
  constructor(message: string, line: number, col: number, offset: number) {
    super(`${message} (line ${line}, col ${col})`);
    this.name = 'ParseError';
    this.line = line;
    this.col = col;
    this.offset = offset;
  }
}

/** 舊名稱（相容）。 */
export { ParseError as SexprError };
