import { Blob, SList, sym, type Node } from './types';

/**
 * S-expression 樹的扁平二進位編碼，供 Worker 以 Transferable 傳給主執行緒（structured clone 對深樹很慢，也會丟失類別）。
 * `ops` 是 Int32Array 指令流；數字存在 `nums`；字串存在 `strings`（去重）。
 */
export interface EncodedTree {
  ops: Int32Array;
  nums: Float64Array;
  strings: string[];
  noEol: boolean;
}

const OPEN = 0;
const CLOSE = 1;
const STR = 2;
const NUM = 3;
const SYM = 4;
const BLOB = 5;
/** 壓縮的 `pts`：後接 (座標個數, nums 起點)。 */
const PTS = 6;
const PTS_LINE = 7;

export function encodeTree(root: SList): EncodedTree {
  let ops = new Int32Array(1 << 16);
  let n = 0;
  let nums = new Float64Array(1 << 14);
  let nn = 0;
  const strings: string[] = [];
  const strIdx = new Map<string, number>();
  const intern = (s: string): number => {
    let i = strIdx.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      strIdx.set(s, i);
    }
    return i;
  };
  const push = (...v: number[]): void => {
    if (n + v.length > ops.length) {
      const o = new Int32Array(ops.length * 2);
      o.set(ops);
      ops = o;
    }
    for (const x of v) ops[n++] = x;
  };
  const pushNum = (x: number): number => {
    if (nn >= nums.length) {
      const o = new Float64Array(nums.length * 2);
      o.set(nums);
      nums = o;
    }
    nums[nn] = x;
    return nn++;
  };
  // 迭代式走訪（深度受限但不依賴遞迴）
  const stack: { l: SList; i: number }[] = [];
  const enter = (l: SList): void => {
    const xy = l.compactXY;
    if (xy) {
      const start = nn;
      for (let i = 0; i < xy.length; i++) pushNum(xy[i]!);
      push(l.xyPerLine ? PTS_LINE : PTS, xy.length, start);
      return;
    }
    push(OPEN);
    stack.push({ l, i: 0 });
  };
  enter(root);
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    const items = top.l.items;
    if (top.i >= items.length) {
      push(CLOSE);
      stack.pop();
      continue;
    }
    const it = items[top.i++]!;
    if (it instanceof SList) enter(it);
    else if (typeof it === 'string') push(STR, intern(it));
    else if (typeof it === 'number') push(NUM, pushNum(it));
    else if (it instanceof Blob) push(BLOB, intern(it.data));
    else push(SYM, intern(it.text));
  }
  return { ops: ops.slice(0, n), nums: nums.slice(0, nn), strings, noEol: root.noEol === true };
}

export function decodeTree(enc: EncodedTree): SList {
  const { ops, nums, strings } = enc;
  const stack: Node[][] = [];
  let root: SList | undefined;
  const add = (n: Node): void => {
    const top = stack[stack.length - 1];
    if (top) top.push(n);
    else if (n instanceof SList) root = n;
  };
  for (let i = 0; i < ops.length; i++) {
    switch (ops[i]) {
      case OPEN:
        stack.push([]);
        break;
      case CLOSE: {
        const items = stack.pop()!;
        add(new SList(items));
        break;
      }
      case STR:
        add(strings[ops[++i]!]!);
        break;
      case NUM:
        add(nums[ops[++i]!]!);
        break;
      case SYM:
        add(sym(strings[ops[++i]!]!));
        break;
      case BLOB:
        add(new Blob(strings[ops[++i]!]!));
        break;
      case PTS:
      case PTS_LINE: {
        const len = ops[++i]!;
        const start = ops[++i]!;
        const l = SList.fromXY(nums.slice(start, start + len));
        if (ops[i - 2] === PTS_LINE) l.xyPerLine = true;
        add(l);
        break;
      }
      default:
        throw new Error('corrupt encoded tree');
    }
  }
  if (!root) throw new Error('empty encoded tree');
  if (enc.noEol) root.noEol = true;
  return root;
}

/** 可轉移的底層緩衝（給 `withTransfer`）。 */
export const transferablesOf = (e: EncodedTree): Transferable[] => [e.ops.buffer as ArrayBuffer, e.nums.buffer as ArrayBuffer];
