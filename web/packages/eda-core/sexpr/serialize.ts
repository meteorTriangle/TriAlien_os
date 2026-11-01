import { Blob, SList, Sym, type Node } from './types';

export interface SerializeOptions {
  /** 縮排字元（KiCad 用 Tab）。 */
  indent?: string;
  /** 結尾是否加換行（預設 true，除非解析時原檔沒有結尾換行）。 */
  trailingNewline?: boolean;
}

/** 一行 xy 座標累積到此欄寬（縮排每層算 1 欄）就換行。由實測 KiCad 輸出歸納。 */
export const XY_WRAP_COLUMN = 99;
/** 純原子清單（layers／members／pins…）累積到此欄寬就換行。 */
export const ATOM_WRAP_COLUMN = 72;
/** |...| 資料區塊每行字元數。 */
export const BLOB_LINE = 76;

const NEEDS_ESCAPE = /["\\\n\r]/;

export function quote(s: string): string {
  if (!NEEDS_ESCAPE.test(s)) return '"' + s + '"';
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"') out += '\\"';
    else if (c === '\\') out += '\\\\';
    else if (c === '\n') out += '\\n';
    else if (c === '\r') out += '\\r';
    else out += c;
  }
  return out + '"';
}

/** 數字轉文字：與 KiCad 相同，最多 6 位小數且不補零；JS 的科學記號／浮點誤差殘渣會被修正。 */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const s = String(n);
  if (s.length <= 17 && !s.includes('e')) return s;
  const f = n.toFixed(6);
  let end = f.length;
  while (f.charCodeAt(end - 1) === 48) end--;
  if (f.charCodeAt(end - 1) === 46) end--;
  const r = f.slice(0, end);
  return r === '-0' ? '0' : r;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 直接寫入位元組緩衝（避免大量小字串造成的 GC 壓力）。 */
class Writer {
  buf = new Uint8Array(1 << 16);
  pos = 0;
  indent: string;
  constructor(indent: string) {
    this.indent = indent;
  }
  private grow(extra: number): void {
    let n = this.buf.length * 2;
    while (n < this.pos + extra) n *= 2;
    const nb = new Uint8Array(n);
    nb.set(this.buf.subarray(0, this.pos));
    this.buf = nb;
  }
  add(s: string): void {
    const len = s.length;
    if (this.pos + len * 3 > this.buf.length) this.grow(len * 3);
    const buf = this.buf;
    let p = this.pos;
    for (let i = 0; i < len; i++) {
      const c = s.charCodeAt(i);
      if (c < 128) buf[p++] = c;
      else {
        p += encoder.encodeInto(s.slice(i), buf.subarray(p)).written;
        break;
      }
    }
    this.pos = p;
  }
  /** 換行並縮排到 `depth` 層。 */
  nl(depth: number): void {
    if (this.indent === '\t') {
      if (this.pos + depth + 1 > this.buf.length) this.grow(depth + 1);
      const buf = this.buf;
      buf[this.pos++] = 10;
      for (let i = 0; i < depth; i++) buf[this.pos++] = 9;
    } else this.add('\n' + this.indent.repeat(depth));
  }
  bytes(): Uint8Array {
    return this.buf.subarray(0, this.pos);
  }
  finish(): string {
    return decoder.decode(this.bytes());
  }
}

function atomStr(n: Exclude<Node, SList | Blob>): string {
  if (typeof n === 'string') return quote(n);
  if (typeof n === 'number') return formatNumber(n);
  return n.text;
}

function writeBlob(w: Writer, b: Blob, depth: number): boolean {
  w.add('|');
  const d = b.data;
  for (let i = 0; i < d.length; i += BLOB_LINE) {
    if (i > 0) w.nl(depth + 1);
    w.add(d.slice(i, i + BLOB_LINE));
  }
  w.add('|');
  return d.length > BLOB_LINE;
}

function writeAtom(w: Writer, n: Exclude<Node, SList | Blob>): void {
  w.add(atomStr(n));
}

function writeCompactXY(w: Writer, xs: Float64Array, depth: number, perLine: boolean): void {
  let line = 0;
  for (let k = 0; k < xs.length; k += 2) {
    const s = '(xy ' + formatNumber(xs[k]!) + ' ' + formatNumber(xs[k + 1]!) + ')';
    if (k === 0 || perLine || line + depth + 1 >= XY_WRAP_COLUMN) {
      w.nl(depth + 1);
      line = s.length;
    } else {
      w.add(' ');
      line += 1 + s.length;
    }
    w.add(s);
  }
}

function isXYItem(n: Node): boolean {
  if (!(n instanceof SList)) return false;
  const it = n.items;
  return it.length === 3 && n.head === 'xy' && typeof it[1] === 'number' && typeof it[2] === 'number';
}

/** (pts …)：連續的 (xy) 排成一行並換行；其他元素（arc）各自一行。 */
function writePtsItems(w: Writer, items: Node[], depth: number, perLine: boolean): void {
  let line = -1;
  for (let k = 1; k < items.length; k++) {
    const it = items[k]!;
    if (isXYItem(it)) {
      const xy = (it as SList).items;
      const s = '(xy ' + formatNumber(xy[1] as number) + ' ' + formatNumber(xy[2] as number) + ')';
      if (line < 0 || perLine || line + depth + 1 >= XY_WRAP_COLUMN) {
        w.nl(depth + 1);
        line = s.length;
      } else {
        w.add(' ');
        line += 1 + s.length;
      }
      w.add(s);
    } else {
      line = -1;
      w.nl(depth + 1);
      writeAny(w, it, depth + 1);
    }
  }
}

function writeAny(w: Writer, it: Node, depth: number): void {
  if (it instanceof SList) writeList(w, it, depth);
  else if (it instanceof Blob) writeBlob(w, it, depth);
  else writeAtom(w, it);
}

function writeList(w: Writer, l: SList, depth: number): void {
  const xs = l.compactXY;
  if (xs) {
    w.add('(pts');
    if (xs.length > 0) {
      writeCompactXY(w, xs, depth, l.xyPerLine === true);
      w.nl(depth);
    }
    w.add(')');
    return;
  }
  const items = l.items;
  const n = items.length;
  let firstList = -1;
  for (let i = 0; i < n; i++) {
    if (items[i] instanceof SList) {
      firstList = i;
      break;
    }
  }
  w.add('(');
  const lead = firstList < 0 ? n : firstList;
  let col = depth + 1;
  let wrapped = false;
  for (let i = 0; i < lead; i++) {
    const it = items[i]!;
    if (it instanceof Blob) {
      if (i > 0) w.add(' ');
      if (writeBlob(w, it, depth)) wrapped = true;
      col = depth + 1;
      continue;
    }
    const txt = atomStr(it as Exclude<Node, SList | Blob>);
    if (i > 0) {
      if (col >= ATOM_WRAP_COLUMN) {
        w.nl(depth + 1);
        col = depth + 1;
        wrapped = true;
      } else {
        w.add(' ');
        col++;
      }
    }
    w.add(txt);
    col += txt.length;
  }
  if (firstList < 0) {
    if (wrapped) w.nl(depth);
    w.add(')');
    return;
  }
  if (lead === 1 && items[0] instanceof Sym && items[0].text === 'pts') {
    writePtsItems(w, items, depth, l.xyPerLine === true);
    w.nl(depth);
    w.add(')');
    return;
  }
  for (let i = firstList; i < n; i++) {
    const it = items[i]!;
    if (it instanceof SList || it instanceof Blob) {
      w.nl(depth + 1);
      writeAny(w, it, depth + 1);
    } else {
      // 舊版 KiCad 的旗標原子（`(length 2.54) hide`）接在前一個子清單同一行
      w.add(' ');
      writeAtom(w, it);
    }
  }
  if (items[n - 1] instanceof SList) w.nl(depth);
  w.add(')');
}

function run(root: Node, depth: number, opts: SerializeOptions, eol: boolean): Writer {
  const w = new Writer(opts.indent ?? '\t');
  writeAny(w, root, depth);
  if (eol) w.add('\n');
  return w;
}

/** 以 KiCad 的版面規則輸出。 */
export function serialize(root: SList, opts: SerializeOptions = {}): string {
  return run(root, 0, opts, opts.trailingNewline ?? !root.noEol).finish();
}

/** 同 `serialize`，但直接回傳 UTF-8 位元組（Worker 回傳時可轉移其 buffer）。 */
export function serializeBytes(root: SList, opts: SerializeOptions = {}): Uint8Array {
  return run(root, 0, opts, opts.trailingNewline ?? !root.noEol).bytes();
}

/** 輸出單一節點（不含結尾換行），`depth` 為起始縮排層數。 */
export function serializeNode(node: Node, depth = 0, opts: SerializeOptions = {}): string {
  return run(node, depth, opts, false).finish();
}

/** 輸出成單行：`(a b (c d))`（`sym-lib-table` 之類逐行清單用）。 */
export function serializeInline(node: Node): string {
  if (node instanceof SList) {
    const parts: string[] = [];
    for (const it of node.items) parts.push(serializeInline(it));
    return '(' + parts.join(' ') + ')';
  }
  if (node instanceof Blob) return '|' + node.data + '|';
  return atomStr(node);
}
