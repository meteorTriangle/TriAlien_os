// 三方合併（diff3，以行為單位）。純函式，供衝突解決器使用。
import { diffMatches } from './lcs';

export interface SplitText {
  lines: string[];
  /** 最後一行是否以換行結尾。 */
  eol: boolean;
}

export function splitLines(s: string): SplitText {
  if (s === '') return { lines: [], eol: false };
  const eol = s.endsWith('\n');
  const body = eol ? s.slice(0, -1) : s;
  return { lines: body.split('\n'), eol };
}

export function joinLines(lines: readonly string[], eol: boolean): string {
  if (lines.length === 0) return '';
  return lines.join('\n') + (eol ? '\n' : '');
}

export type ChunkKind = 'stable' | 'ours' | 'theirs' | 'same' | 'conflict';

export interface Chunk {
  kind: ChunkKind;
  base: string[];
  ours: string[];
  theirs: string[];
}

export type Choice = 'ours' | 'theirs' | 'both' | 'both-rev' | 'base';

const eqArr = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 以 base 為基準比對 ours／theirs，切成穩定區塊、單邊修改、雙邊相同修改與衝突。 */
export function diff3(base: readonly string[], ours: readonly string[], theirs: readonly string[]): Chunk[] {
  const toO = new Map<number, number>();
  for (const m of diffMatches(base, ours)) toO.set(m.a, m.b);
  const toT = new Map<number, number>();
  for (const m of diffMatches(base, theirs)) toT.set(m.a, m.b);

  const chunks: Chunk[] = [];
  const push = (c: Chunk) => {
    const last = chunks[chunks.length - 1];
    if (c.kind === 'stable' && last?.kind === 'stable') {
      last.base.push(...c.base);
      last.ours.push(...c.ours);
      last.theirs.push(...c.theirs);
    } else chunks.push(c);
  };
  const region = (b0: number, b1: number, o0: number, o1: number, t0: number, t1: number) => {
    const bs = base.slice(b0, b1);
    const os = ours.slice(o0, o1);
    const ts = theirs.slice(t0, t1);
    if (bs.length === 0 && os.length === 0 && ts.length === 0) return;
    let kind: ChunkKind;
    const oSame = eqArr(os, bs);
    const tSame = eqArr(ts, bs);
    if (oSame && tSame) kind = 'stable';
    else if (oSame) kind = 'theirs';
    else if (tSame) kind = 'ours';
    else if (eqArr(os, ts)) kind = 'same';
    else kind = 'conflict';
    push({ kind, base: bs, ours: os, theirs: ts });
  };

  let bi = 0;
  let oi = 0;
  let ti = 0;
  for (let i = 0; i <= base.length; i++) {
    const o = i === base.length ? ours.length : toO.get(i);
    const t = i === base.length ? theirs.length : toT.get(i);
    if (o === undefined || t === undefined) continue;
    region(bi, i, oi, o, ti, t);
    if (i < base.length) push({ kind: 'stable', base: [base[i]], ours: [ours[o]], theirs: [theirs[t]] });
    bi = i + 1;
    oi = o + 1;
    ti = t + 1;
  }
  return chunks;
}

export function conflictIndexes(chunks: readonly Chunk[]): number[] {
  const out: number[] = [];
  chunks.forEach((c, i) => c.kind === 'conflict' && out.push(i));
  return out;
}

export function pick(c: Chunk, choice: Choice): string[] {
  switch (choice) {
    case 'ours':
      return c.ours;
    case 'theirs':
      return c.theirs;
    case 'both':
      return [...c.ours, ...c.theirs];
    case 'both-rev':
      return [...c.theirs, ...c.ours];
    case 'base':
      return c.base;
  }
}

/** 依各衝突的選擇組出結果行；未選擇的衝突以標準衝突標記輸出。 */
export function renderLines(chunks: readonly Chunk[], choices: ReadonlyMap<number, Choice>, labels = { ours: 'ours', theirs: 'theirs' }): string[] {
  const out: string[] = [];
  chunks.forEach((c, i) => {
    if (c.kind === 'stable' || c.kind === 'ours' || c.kind === 'same') out.push(...c.ours);
    else if (c.kind === 'theirs') out.push(...c.theirs);
    else {
      const ch = choices.get(i);
      if (ch) out.push(...pick(c, ch));
      else out.push(`<<<<<<< ${labels.ours}`, ...c.ours, '=======', ...c.theirs, `>>>>>>> ${labels.theirs}`);
    }
  });
  return out;
}

export function unresolvedCount(chunks: readonly Chunk[], choices: ReadonlyMap<number, Choice>): number {
  return conflictIndexes(chunks).filter((i) => !choices.has(i)).length;
}

export interface Merge3 {
  chunks: Chunk[];
  eol: boolean;
}

/** 文字層級的入口。base 缺少（兩邊各自新增）時以空內容為基準。 */
export function merge3(base: string | undefined, ours: string, theirs: string): Merge3 {
  const b = splitLines(base ?? '');
  const o = splitLines(ours);
  const t = splitLines(theirs);
  let eol = o.eol;
  if (o.eol !== t.eol) eol = o.eol === b.eol ? t.eol : o.eol;
  return { chunks: diff3(b.lines, o.lines, t.lines), eol };
}

export function renderText(m: Merge3, choices: ReadonlyMap<number, Choice>): string {
  return joinLines(renderLines(m.chunks, choices), m.eol);
}

/** 結果文字是否還含有衝突標記行（送出前提醒用）。 */
export function hasConflictMarkers(text: string): boolean {
  return /^(<<<<<<<|=======|>>>>>>>)( |$)/m.test(text);
}
