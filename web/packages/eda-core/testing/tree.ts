import { Blob, SList, Sym, type Node } from '../sexpr/types';

/** 兩棵 S-expression 樹是否 token 相等（迭代式，不受深度限制）。 */
export function sameTree(a: Node, b: Node): boolean {
  const stack: [Node, Node][] = [[a, b]];
  while (stack.length > 0) {
    const [x, y] = stack.pop()!;
    if (x instanceof SList) {
      if (!(y instanceof SList)) return false;
      const xi = x.items;
      const yi = y.items;
      if (xi.length !== yi.length) return false;
      for (let i = 0; i < xi.length; i++) stack.push([xi[i]!, yi[i]!]);
    } else if (x instanceof Sym) {
      if (!(y instanceof Sym) || x.text !== y.text) return false;
    } else if (x instanceof Blob) {
      if (!(y instanceof Blob) || x.data !== y.data) return false;
    } else if (!Object.is(x, y)) return false;
  }
  return true;
}
