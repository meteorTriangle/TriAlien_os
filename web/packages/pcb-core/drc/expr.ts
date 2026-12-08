// 自訂規則的條件式（15-F）：語法依 KiCad 手冊（A／B 兩個物件的屬性與函式、==、!=、<、>、&&、||、!、括號；
// 字串比較不分大小寫、可用 * 與 ? 萬用字元；數字可帶單位）。
import { druValue } from './dru';

export type ExprValue = string | number | boolean | undefined;

/** 條件式裡的物件（A、B）。 */
export interface ExprObject {
  /** 屬性（名稱已正規化：小寫、去掉空白與底線）。 */
  prop(name: string): ExprValue;
  /** 函式（名稱小寫）。 */
  call(fn: string, args: string[]): ExprValue;
}

type Tok = { k: 'str' | 'num' | 'id' | 'op'; v: string };

function lex(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j++;
      out.push({ k: 'str', v: s.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
      out.push({ k: 'op', v: two });
      i += 2;
      continue;
    }
    if ('()<>!,.'.includes(c)) {
      // 數字的小數點
      if (c === '.' && /[0-9]/.test(s[i + 1] ?? '') && (out.length === 0 || out[out.length - 1]!.k === 'op')) {
        const m = /^\.[0-9]+[a-z]*/i.exec(s.slice(i))!;
        out.push({ k: 'num', v: m[0] });
        i += m[0].length;
        continue;
      }
      out.push({ k: 'op', v: c });
      i++;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9]*\.?[0-9]+(?:e-?[0-9]+)?[a-z]*/i.exec(s.slice(i))!;
      out.push({ k: 'num', v: m[0] });
      i += m[0].length;
      continue;
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (m) {
      out.push({ k: 'id', v: m[0] });
      i += m[0].length;
      continue;
    }
    i++;
  }
  return out;
}

type Node =
  | { t: 'lit'; v: ExprValue }
  | { t: 'prop'; obj: string; name: string }
  | { t: 'call'; obj: string; fn: string; args: string[] }
  | { t: 'not'; a: Node }
  | { t: 'bin'; op: string; a: Node; b: Node };

function parseExpr(toks: Tok[]): Node {
  let p = 0;
  const peek = (): Tok | undefined => toks[p];
  const eat = (v: string): boolean => {
    if (toks[p]?.k === 'op' && toks[p]!.v === v) {
      p++;
      return true;
    }
    return false;
  };
  const primary = (): Node => {
    const t = toks[p++];
    if (!t) return { t: 'lit', v: undefined };
    if (t.k === 'op' && t.v === '(') {
      const e = or();
      eat(')');
      return e;
    }
    if (t.k === 'op' && t.v === '!') return { t: 'not', a: primary() };
    if (t.k === 'str') return { t: 'lit', v: t.v };
    if (t.k === 'num') return { t: 'lit', v: druValue(t.v) ?? Number.parseFloat(t.v) };
    if (t.k === 'id') {
      if (eat('.')) {
        const name = toks[p++]?.v ?? '';
        if (eat('(')) {
          const args: string[] = [];
          while (peek() && !eat(')')) {
            const a = toks[p++]!;
            if (a.k !== 'op') args.push(a.v);
          }
          return { t: 'call', obj: t.v, fn: name.toLowerCase(), args };
        }
        return { t: 'prop', obj: t.v, name: name.toLowerCase().replace(/[_\s]/g, '') };
      }
      if (/^true$/i.test(t.v)) return { t: 'lit', v: true };
      if (/^false$/i.test(t.v)) return { t: 'lit', v: false };
      return { t: 'lit', v: t.v };
    }
    return { t: 'lit', v: undefined };
  };
  const not = (): Node => (eat('!') ? { t: 'not', a: not() } : cmp());
  const cmp = (): Node => {
    const a = primary();
    const t = peek();
    if (t?.k === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(t.v)) {
      p++;
      return { t: 'bin', op: t.v, a, b: primary() };
    }
    return a;
  };
  const and = (): Node => {
    let a = not();
    while (eat('&&')) a = { t: 'bin', op: '&&', a, b: not() };
    return a;
  };
  const or = (): Node => {
    let a = and();
    while (eat('||')) a = { t: 'bin', op: '||', a, b: and() };
    return a;
  };
  return or();
}

/** 萬用字元比較（預設不分大小寫；netclass 樣式要分）。 */
export function wildcardMatch(pattern: string, s: string, caseSensitive = false): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, caseSensitive ? '' : 'i');
  return re.test(s);
}

function eq(a: ExprValue, b: ExprValue): boolean {
  if (typeof a === 'number' || typeof b === 'number') {
    const x = typeof a === 'number' ? a : druValue(String(a));
    const y = typeof b === 'number' ? b : druValue(String(b));
    return x !== undefined && y !== undefined && Math.abs(x - y) < 1e-9;
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return truthy(a) === truthy(b);
  if (a === undefined || b === undefined) return a === b;
  // 右邊的字串可以是萬用字元；左邊是萬用字元時也比（KiCad 兩邊都試）
  return wildcardMatch(String(b), String(a)) || wildcardMatch(String(a), String(b));
}

const truthy = (v: ExprValue): boolean => (typeof v === 'string' ? v !== '' && v.toLowerCase() !== 'false' : !!v);

const cache = new Map<string, Node>();

/** 計算條件式；空的條件為真。 */
export function evalCondition(cond: string, objs: { A?: ExprObject; B?: ExprObject; L?: ExprObject }): boolean {
  if (!cond.trim()) return true;
  let n = cache.get(cond);
  if (!n) cache.set(cond, (n = parseExpr(lex(cond))));
  return truthy(evalNode(n, objs));
}

function evalNode(n: Node, o: { A?: ExprObject; B?: ExprObject; L?: ExprObject }): ExprValue {
  switch (n.t) {
    case 'lit':
      return n.v;
    case 'prop':
      return (o[n.obj as 'A' | 'B' | 'L'] as ExprObject | undefined)?.prop(n.name);
    case 'call':
      return (o[n.obj as 'A' | 'B' | 'L'] as ExprObject | undefined)?.call(n.fn, n.args);
    case 'not':
      return !truthy(evalNode(n.a, o));
    case 'bin': {
      if (n.op === '&&') return truthy(evalNode(n.a, o)) && truthy(evalNode(n.b, o));
      if (n.op === '||') return truthy(evalNode(n.a, o)) || truthy(evalNode(n.b, o));
      const a = evalNode(n.a, o);
      const b = evalNode(n.b, o);
      if (n.op === '==') return eq(a, b);
      if (n.op === '!=') return !eq(a, b);
      const x = typeof a === 'number' ? a : druValue(String(a));
      const y = typeof b === 'number' ? b : druValue(String(b));
      if (x === undefined || y === undefined) return false;
      return n.op === '<' ? x < y : n.op === '>' ? x > y : n.op === '<=' ? x <= y : x >= y;
    }
  }
}
