import { ParseError } from '../sexpr/types';

/**
 * 保序的 JSON：物件是 `Map`（保留 key 順序，也不會有原型污染；一般 JS 物件會把整數 key 重新排序）。
 * 數字：能由 `String(n)` 原樣還原的存成 `number`，否則存成 `JsonNumber`（保留原文，如 `1.0`、`1e-3`）。
 */
export type JsonValue = null | boolean | number | string | JsonNumber | JsonValue[] | JsonObject;
export type JsonObject = Map<string, JsonValue>;

export class JsonNumber {
  constructor(
    readonly raw: string,
    readonly value: number,
  ) {}
}

export interface JsonParseOptions {
  /** 最大巢狀深度，預設 64。 */
  maxDepth?: number;
}

export const isJsonObject = (v: unknown): v is JsonObject => v instanceof Map;

/** 取得數值（`number` 或 `JsonNumber`）。 */
export function jsonNum(v: JsonValue | undefined): number | undefined {
  if (typeof v === 'number') return v;
  if (v instanceof JsonNumber) return v.value;
  return undefined;
}

function fail(text: string, pos: number, msg: string): never {
  let line = 1;
  let last = -1;
  for (let i = text.indexOf('\n'); i !== -1 && i < pos; i = text.indexOf('\n', i + 1)) {
    line++;
    last = i;
  }
  throw new ParseError(msg, line, pos - last, pos);
}

const NUM_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** 解析 JSON（`.kicad_pro` 等）。拒絕 `__proto__` key、過深巢狀與 JSON 語法錯誤，一律丟 `ParseError`。 */
export function parseJson(text: string, opts: JsonParseOptions = {}): JsonValue {
  const maxDepth = opts.maxDepth ?? 64;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;

  const ws = (): void => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) i++;
      else break;
    }
  };

  const str = (): string => {
    const start = i;
    i++;
    let out = '';
    let seg = i;
    for (;;) {
      if (i >= n) fail(text, start, 'unterminated string');
      const c = text.charCodeAt(i);
      if (c === 34) break;
      if (c < 32) fail(text, i, 'control character in string');
      if (c === 92) {
        out += text.slice(seg, i);
        const e = text[i + 1];
        i += 2;
        if (e === 'n') out += '\n';
        else if (e === 't') out += '\t';
        else if (e === 'r') out += '\r';
        else if (e === 'b') out += '\b';
        else if (e === 'f') out += '\f';
        else if (e === '"' || e === '\\' || e === '/') out += e;
        else if (e === 'u') {
          const h = text.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(h)) fail(text, i, 'bad \\u escape');
          out += String.fromCharCode(parseInt(h, 16));
          i += 4;
        } else fail(text, i - 2, 'bad escape');
        seg = i;
        continue;
      }
      i++;
    }
    out += text.slice(seg, i);
    i++;
    return out;
  };

  const value = (depth: number): JsonValue => {
    ws();
    if (i >= n) fail(text, i, 'unexpected end of input');
    const c = text.charCodeAt(i);
    if (c === 123 || c === 91) {
      if (depth >= maxDepth) fail(text, i, `nesting deeper than ${maxDepth}`);
      if (c === 123) {
        const obj: JsonObject = new Map();
        i++;
        ws();
        if (text.charCodeAt(i) === 125) {
          i++;
          return obj;
        }
        for (;;) {
          ws();
          if (text.charCodeAt(i) !== 34) fail(text, i, 'expected string key');
          const kpos = i;
          const k = str();
          if (k === '__proto__') fail(text, kpos, 'forbidden key "__proto__"');
          ws();
          if (text.charCodeAt(i) !== 58) fail(text, i, 'expected ":"');
          i++;
          obj.set(k, value(depth + 1));
          ws();
          const d = text.charCodeAt(i);
          i++;
          if (d === 44) continue;
          if (d === 125) return obj;
          fail(text, i - 1, 'expected "," or "}"');
        }
      }
      const arr: JsonValue[] = [];
      i++;
      ws();
      if (text.charCodeAt(i) === 93) {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        const d = text.charCodeAt(i);
        i++;
        if (d === 44) continue;
        if (d === 93) return arr;
        fail(text, i - 1, 'expected "," or "]"');
      }
    }
    if (c === 34) return str();
    if (text.startsWith('true', i)) return ((i += 4), true);
    if (text.startsWith('false', i)) return ((i += 5), false);
    if (text.startsWith('null', i)) return ((i += 4), null);
    NUM_RE.lastIndex = i;
    const m = NUM_RE.exec(text);
    if (!m) fail(text, i, 'unexpected character');
    i += m[0].length;
    const v = Number(m[0]);
    return String(v) === m[0] ? v : new JsonNumber(m[0], v);
  };

  const root = value(0);
  ws();
  if (i < n) fail(text, i, 'unexpected content after JSON value');
  return root;
}

const q = (s: string): string => JSON.stringify(s);

export interface JsonWriteOptions {
  /** 縮排空白數，預設 2（nlohmann::json::dump(2)，KiCad 的 `.kicad_pro` 格式）。 */
  indent?: number;
  trailingNewline?: boolean;
}

/** 以 KiCad（nlohmann）的版面輸出：每個元素一行、`"key": value`、空容器 `[]` / `{}`。 */
export function serializeJson(v: JsonValue, opts: JsonWriteOptions = {}): string {
  const indent = opts.indent ?? 2;
  const out: string[] = [];
  const w = (x: JsonValue, depth: number): void => {
    if (x === null) out.push('null');
    else if (typeof x === 'boolean') out.push(x ? 'true' : 'false');
    else if (typeof x === 'number') out.push(Number.isFinite(x) ? String(x) : 'null');
    else if (typeof x === 'string') out.push(q(x));
    else if (x instanceof JsonNumber) out.push(x.raw);
    else if (Array.isArray(x)) {
      if (x.length === 0) return void out.push('[]');
      const pad = ' '.repeat(indent * (depth + 1));
      out.push('[\n');
      x.forEach((e, k) => {
        out.push(pad);
        w(e, depth + 1);
        out.push(k < x.length - 1 ? ',\n' : '\n');
      });
      out.push(' '.repeat(indent * depth) + ']');
    } else {
      if (x.size === 0) return void out.push('{}');
      const pad = ' '.repeat(indent * (depth + 1));
      out.push('{\n');
      let k = 0;
      for (const [key, e] of x) {
        out.push(pad + q(key) + ': ');
        w(e, depth + 1);
        out.push(++k < x.size ? ',\n' : '\n');
      }
      out.push(' '.repeat(indent * depth) + '}');
    }
  };
  w(v, 0);
  if (opts.trailingNewline ?? true) out.push('\n');
  return out.join('');
}

/** 沿路徑讀取：`jsonGet(root, 'meta', 'version')`；路徑上任何一處不是物件就回傳 undefined。 */
export function jsonGet(root: JsonValue | undefined, ...path: string[]): JsonValue | undefined {
  let cur: JsonValue | undefined = root;
  for (const k of path) {
    if (!(cur instanceof Map)) return undefined;
    cur = cur.get(k);
  }
  return cur;
}

/** 沿路徑寫入，缺少的中間物件自動建立（保留既有 key 順序，新 key 加在尾端）。`__proto__` 會丟 `TypeError`。 */
export function jsonSet(root: JsonObject, path: string[], value: JsonValue): void {
  if (path.length === 0) throw new TypeError('empty path');
  if (path.includes('__proto__')) throw new TypeError('forbidden key "__proto__"');
  let cur = root;
  for (let k = 0; k < path.length - 1; k++) {
    let next = cur.get(path[k]!);
    if (!(next instanceof Map)) {
      next = new Map();
      cur.set(path[k]!, next);
    }
    cur = next;
  }
  cur.set(path[path.length - 1]!, value);
}

/** 把一般 JS 值（物件／陣列／純量）轉成 `JsonValue`；拒絕 `__proto__`。 */
export function toJson(v: unknown): JsonValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') return v;
  if (v instanceof JsonNumber) return v;
  if (Array.isArray(v)) return v.map(toJson);
  if (v instanceof Map) return new Map([...v].map(([k, e]) => [String(k), toJson(e)]));
  if (typeof v === 'object') {
    const m: JsonObject = new Map();
    for (const k of Object.keys(v)) {
      if (k === '__proto__') throw new TypeError('forbidden key "__proto__"');
      m.set(k, toJson((v as Record<string, unknown>)[k]));
    }
    return m;
  }
  throw new TypeError(`cannot convert ${typeof v} to JSON`);
}

/** 轉成一般 JS 值（物件為 null-prototype）。數字轉成 `number`。 */
export function fromJson(v: JsonValue): unknown {
  if (v instanceof JsonNumber) return v.value;
  if (Array.isArray(v)) return v.map(fromJson);
  if (v instanceof Map) {
    const o = Object.create(null) as Record<string, unknown>;
    for (const [k, e] of v) o[k] = fromJson(e);
    return o;
  }
  return v;
}
