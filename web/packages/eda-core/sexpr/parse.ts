import { Blob, SList, ParseError, sym, type Node } from './types';

export interface ParseOptions {
  /** 最大巢狀深度（預設 200）。超過會丟 `ParseError`，避免惡意輸入。 */
  maxDepth?: number;
  /** 輸入字元數上限（預設 400,000,000）。 */
  maxLength?: number;
}

export const DEFAULT_MAX_LENGTH = 400_000_000;

export const DEFAULT_MAX_DEPTH = 200;

function lineCol(text: string, offset: number): [number, number] {
  let line = 1;
  let last = -1;
  const lim = Math.min(offset, text.length);
  let i = text.indexOf('\n');
  while (i !== -1 && i < lim) {
    line++;
    last = i;
    i = text.indexOf('\n', i + 1);
  }
  return [line, offset - last];
}

function fail(text: string, offset: number, msg: string): never {
  const [l, c] = lineCol(text, offset);
  throw new ParseError(msg, l, c, offset);
}

let numEnd = 0;
let ptsPerLine = false;
/** `(pts (xy a b)` 後面第一個分隔就換行 → 每個 xy 各佔一行 */
const PTS_PER_LINE = /^\(pts\s+\(xy [^()]*\)[ \t]*\r?\n/;

/**
 * 從 `i` 起掃描「可以原樣還原的數字」：`-?\d+(\.\d*[1-9])?`，最多 15 位有效數字，後面必須接空白／括號／結尾。
 * 成功回傳數值並設定 `numEnd`；否則回傳 NaN（呼叫端改存 `Sym` 保留原文）。
 */
function scanNumber(text: string, i: number, n: number): number {
  let p = i;
  let neg = false;
  let c = text.charCodeAt(p);
  if (c === 45) {
    neg = true;
    c = text.charCodeAt(++p);
  }
  if (c < 48 || c > 57) return NaN;
  const intStart = p;
  let mant = 0;
  let digits = 0;
  while (c >= 48 && c <= 57) {
    mant = mant * 10 + (c - 48);
    digits++;
    c = text.charCodeAt(++p);
  }
  if (digits > 1 && text.charCodeAt(intStart) === 48) return NaN;
  let frac = 0;
  if (c === 46) {
    c = text.charCodeAt(++p);
    if (c < 48 || c > 57) return NaN;
    let lastZero = false;
    while (c >= 48 && c <= 57) {
      mant = mant * 10 + (c - 48);
      lastZero = c === 48;
      digits++;
      frac++;
      c = text.charCodeAt(++p);
    }
    if (lastZero) return NaN;
  }
  if (p < n && c > 32 && c !== 40 && c !== 41 && c !== 34) return NaN;
  if (digits > 15) return NaN;
  let v = frac === 0 ? mant : mant / POW10[frac]!;
  if (neg) {
    if (v === 0) return NaN;
    v = -v;
  } else if (v !== 0 && v < 1e-6) return NaN;
  if (neg && -v < 1e-6) return NaN;
  numEnd = p;
  return v;
}

const POW10 = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15];

function decodeEscapes(raw: string, text: string, at: number): string {
  let out = '';
  let last = 0;
  let i = raw.indexOf('\\');
  while (i !== -1) {
    out += raw.slice(last, i);
    const c = raw[i + 1];
    if (c === undefined) fail(text, at + i, 'bad escape at end of string');
    if (c === 'n') out += '\n';
    else if (c === 'r') out += '\r';
    else if (c === 't') out += '\t';
    else if (c === '\\' || c === '"') out += c;
    else out += '\\' + c;
    last = i + 2;
    i = raw.indexOf('\\', last);
  }
  return out + raw.slice(last);
}

/**
 * 解析單一根清單（KiCad 檔案、`sym-lib-table`、網表都是單一根）。
 * 失敗丟 `ParseError`（含 line/col）。迭代式，不會因深度而 stack overflow。
 */
export function parse(text: string, opts: ParseOptions = {}): SList {
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const n = text.length;
  if (n > (opts.maxLength ?? DEFAULT_MAX_LENGTH)) fail(text, 0, `input larger than ${opts.maxLength ?? DEFAULT_MAX_LENGTH} characters`);
  const stack: Node[][] = [];
  const starts: number[] = [];
  let cur: Node[] | null = null;
  let root: SList | null = null;
  let i = 0;
  if (n > 0 && text.charCodeAt(0) === 0xfeff) i = 1;

  while (i < n) {
    const c = text.charCodeAt(i);
    if (c <= 32) {
      i++;
      continue;
    }
    if (c === 40) {
      if (root !== null) fail(text, i, 'unexpected content after the root list');
      if ((cur === null ? 1 : stack.length + 2) > maxDepth) fail(text, i, `nesting deeper than ${maxDepth}`);
      // 快速路徑：(pts (xy x y) (xy x y) …)
      if (text.charCodeAt(i + 1) === 112 && text.charCodeAt(i + 2) === 116 && text.charCodeAt(i + 3) === 115) {
        const r = parsePts(text, i + 4, n);
        if (r !== null) {
          const l = SList.fromXY(r.xy);
          if (ptsPerLine) l.xyPerLine = true;
          i = r.end;
          if (cur === null) root = l;
          else cur.push(l);
          continue;
        }
      }
      if (cur !== null) stack.push(cur);
      starts.push(i);
      cur = [];
      i++;
      continue;
    }
    if (c === 41) {
      if (cur === null) fail(text, i, 'unbalanced ")"');
      const l = new SList(cur);
      const st = starts.pop()!;
      if (cur.length > 3 && l.head === 'pts' && PTS_PER_LINE.test(text.slice(st, st + 400))) l.xyPerLine = true;
      cur = stack.pop() ?? null;
      if (cur === null) root = l;
      else cur.push(l);
      i++;
      continue;
    }
    if (cur === null) fail(text, i, 'expected "(" at the start of the file');
    if (c === 34) {
      let j = i + 1;
      let esc = false;
      for (;;) {
        if (j >= n) fail(text, i, 'unterminated string');
        const d = text.charCodeAt(j);
        if (d === 34) break;
        if (d === 92) {
          esc = true;
          j++;
        }
        j++;
      }
      const raw = text.slice(i + 1, j);
      cur.push(esc ? decodeEscapes(raw, text, i + 1) : raw);
      i = j + 1;
      continue;
    }
    if (c === 124) {
      const j = text.indexOf('|', i + 1);
      if (j < 0) fail(text, i, 'unterminated |data| block');
      cur.push(new Blob(text.slice(i + 1, j).replace(/\s+/g, '')));
      i = j + 1;
      continue;
    }
    // 無引號 token
    const v = scanNumber(text, i, n);
    if (v === v) {
      cur.push(v);
      i = numEnd;
      continue;
    }
    let j = i + 1;
    for (; j < n; j++) {
      const d = text.charCodeAt(j);
      if (d <= 32 || d === 40 || d === 41 || d === 34) break;
    }
    cur.push(sym(text.slice(i, j)));
    i = j;
  }
  if (cur !== null) fail(text, starts[starts.length - 1] ?? 0, `unbalanced "(" — ${starts.length} list(s) not closed (unexpected end of file)`);
  if (root === null) fail(text, 0, 'empty input');
  if (text.charCodeAt(n - 1) !== 10) root.noEol = true;
  return root;
}

let xyBuf = new Float64Array(1024);

/** 嘗試以快速路徑解析 `(pts` 之後的內容；只要有一點不符（不是 `(xy 數字 數字)`）就回傳 null 讓一般路徑處理。 */
function parsePts(text: string, i: number, n: number): { xy: Float64Array; end: number } | null {
  let c = text.charCodeAt(i);
  if (c > 32 && c !== 41) return null;
  let cnt = 0;
  ptsPerLine = false;
  for (;;) {
    while (i < n && text.charCodeAt(i) <= 32) {
      if (cnt === 2 && text.charCodeAt(i) === 10) ptsPerLine = true;
      i++;
    }
    c = text.charCodeAt(i);
    if (c === 41) {
      return { xy: xyBuf.slice(0, cnt), end: i + 1 };
    }
    if (c !== 40 || text.charCodeAt(i + 1) !== 120 || text.charCodeAt(i + 2) !== 121 || text.charCodeAt(i + 3) !== 32) return null;
    i += 4;
    while (text.charCodeAt(i) === 32) i++;
    const x = scanNumber(text, i, n);
    if (x !== x) return null;
    i = numEnd;
    if (text.charCodeAt(i) !== 32) return null;
    while (text.charCodeAt(i) === 32) i++;
    const y = scanNumber(text, i, n);
    if (y !== y) return null;
    i = numEnd;
    if (text.charCodeAt(i) !== 41) return null;
    i++;
    if (cnt + 2 > xyBuf.length) {
      const nb = new Float64Array(xyBuf.length * 2);
      nb.set(xyBuf);
      xyBuf = nb;
    }
    xyBuf[cnt++] = x;
    xyBuf[cnt++] = y;
  }
}
