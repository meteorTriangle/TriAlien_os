import { describe, expect, it } from 'vitest';
import { changeKind, fileLabel, foldContext, hiddenBefore, navTargets, pairMap, parseUnified, rangeKeys, sideRows, stepFile, stepHunk, tokenize, unquotePath, wordDiff } from './diff';
import type { DiffLine } from './types';

const SAMPLE = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 111..222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,4 +1,4 @@ function f()',
  ' one',
  '-two',
  '+TWO',
  ' three',
  ' four',
  '@@ -20,2 +20,3 @@',
  ' x',
  '+inserted',
  ' y',
  'diff --git a/img.png b/img.png',
  'index 1..2 100644',
  'Binary files a/img.png and b/img.png differ',
  'diff --git a/old.txt b/new.txt',
  'similarity index 100%',
  'rename from old.txt',
  'rename to new.txt',
  'diff --git a/e.txt b/e.txt',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/e.txt',
  '@@ -0,0 +1,2 @@',
  '+a',
  '+b',
  '\\ No newline at end of file',
  '',
].join('\n');

describe('parseUnified', () => {
  const files = parseUnified(SAMPLE);
  it('檔案、hunk、行號與統計', () => {
    expect(files.map((f) => f.path)).toEqual(['src/a.ts', 'img.png', 'new.txt', 'e.txt']);
    const a = files[0];
    expect(a.additions).toBe(2);
    expect(a.deletions).toBe(1);
    expect(a.hunks.length).toBe(2);
    expect(a.hunks[0].lines.map((l) => [l.t, l.o, l.n])).toEqual([
      ['ctx', 1, 1],
      ['del', 2, undefined],
      ['add', undefined, 2],
      ['ctx', 3, 3],
      ['ctx', 4, 4],
    ]);
    expect(a.hunks[1].new_lines).toBe(3);
  });
  it('二進位、改名、新增、檔尾無換行', () => {
    expect(files[1].binary).toBe(true);
    expect(files[2].status).toBe('renamed');
    expect(files[2].old_path).toBe('old.txt');
    expect(files[3].status).toBe('added');
    expect(files[3].hunks[0].lines.at(-1)).toEqual({ t: 'meta', text: '\\ No newline at end of file' });
  });
  it('引號路徑', () => {
    expect(unquotePath('"a\\tb"')).toBe('a\tb');
    expect(unquotePath('"\\344\\270\\255.txt"')).toBe('中.txt');
    expect(unquotePath('plain')).toBe('plain');
    const f = parseUnified('diff --git "a/q\\"x" "b/q\\"x"\n--- "a/q\\"x"\n+++ "b/q\\"x"\n@@ -1 +1 @@\n-a\n+b\n')[0];
    expect(f.path).toBe('q"x');
  });
  it('changeKind／fileLabel', () => {
    expect(changeKind('A')).toBe('added');
    expect(changeKind('renamed')).toBe('renamed');
    expect(changeKind('M')).toBe('modified');
    expect(changeKind('weird')).toBe('unknown');
    expect(fileLabel(files[2])).toBe('old.txt → new.txt');
  });
});

describe('字詞差異', () => {
  it('標示變動的字詞', () => {
    const d = wordDiff('const total = a + b;', 'const total = a + c;');
    expect(d).not.toBeNull();
    expect(d!.old.filter((s) => s.changed).map((s) => s.text)).toEqual(['b']);
    expect(d!.new.filter((s) => s.changed).map((s) => s.text)).toEqual(['c']);
    expect(d!.old.map((s) => s.text).join('')).toBe('const total = a + b;');
  });
  it('CJK 逐字、幾乎完全不同時回傳 null', () => {
    expect(tokenize('你好 world')).toEqual(['你', '好', ' ', 'world']);
    const d = wordDiff('我喜歡蘋果', '我喜歡香蕉');
    expect(d!.new.filter((s) => s.changed).map((s) => s.text)).toEqual(['香蕉']);
    expect(wordDiff('abcdefghij', 'zyxwvutsrq')).toBeNull();
  });
  it('太長的行不做字詞差異', () => {
    expect(wordDiff('a '.repeat(2000), 'b '.repeat(2000))).toBeNull();
  });
});

describe('並排與配對', () => {
  const lines: DiffLine[] = [
    { t: 'ctx', o: 1, n: 1, text: 'c' },
    { t: 'del', o: 2, text: 'd1' },
    { t: 'del', o: 3, text: 'd2' },
    { t: 'add', n: 2, text: 'a1' },
    { t: 'ctx', o: 4, n: 3, text: 'e' },
    { t: 'add', n: 4, text: 'only' },
  ];
  it('刪除與新增依序配對，多出來的留空', () => {
    const rows = sideRows(lines);
    expect(rows.map((r) => [r.left?.text, r.right?.text])).toEqual([
      ['c', 'c'],
      ['d1', 'a1'],
      ['d2', undefined],
      ['e', 'e'],
      [undefined, 'only'],
    ]);
    expect(rows[1].paired).toBe(true);
    expect(rows[2].paired).toBe(false);
  });
  it('pairMap 雙向', () => {
    const m = pairMap(lines);
    expect(m.get(lines[1])).toBe(lines[3]);
    expect(m.get(lines[3])).toBe(lines[1]);
    expect(m.has(lines[2])).toBe(false);
  });
});

describe('折疊', () => {
  const ctx = (n: number): DiffLine[] => Array.from({ length: n }, (_, i) => ({ t: 'ctx', o: i + 1, n: i + 1, text: `c${i}` }));
  it('長的未變更區段折疊成前後各 3 行', () => {
    const lines: DiffLine[] = [...ctx(30), { t: 'add', n: 31, text: 'x' }, ...ctx(30)];
    const items = foldContext(lines, 3);
    const folds = items.filter((i) => i.kind === 'fold');
    expect(folds.length).toBe(2);
    expect(items.filter((i) => i.kind === 'line').length).toBe(3 + 1 + 3);
    expect(folds[0]).toEqual({ kind: 'fold', from: 0, to: 27 });
  });
  it('短區段不折疊', () => {
    const lines: DiffLine[] = [...ctx(3), { t: 'add', n: 4, text: 'x' }, ...ctx(3)];
    expect(foldContext(lines, 3).every((i) => i.kind === 'line')).toBe(true);
  });
  it('hiddenBefore：hunk 之間被略過的行', () => {
    const f = parseUnified(SAMPLE)[0];
    expect(hiddenBefore(f, 0)).toBe(0);
    expect(hiddenBefore(f, 1)).toBe(20 - 5);
  });
});

describe('導覽', () => {
  const files = parseUnified(SAMPLE);
  const t = navTargets(files);
  it('hunk 目標含沒有 hunk 的檔案', () => {
    expect(t.map((x) => `${x.file}:${x.hunk}`)).toEqual(['0:0', '0:1', '1:-1', '2:-1', '3:0']);
  });
  it('下一個／上一個並繞回', () => {
    expect(stepHunk(t, null, 1)).toEqual({ file: 0, hunk: 0 });
    expect(stepHunk(t, null, -1)).toEqual({ file: 3, hunk: 0 });
    expect(stepHunk(t, { file: 3, hunk: 0 }, 1)).toEqual({ file: 0, hunk: 0 });
    expect(stepHunk(t, { file: 0, hunk: 0 }, -1)).toEqual({ file: 3, hunk: 0 });
    expect(stepFile(4, 3, 1)).toBe(0);
    expect(stepFile(4, 0, -1)).toBe(3);
    expect(stepFile(0, 0, 1)).toBe(-1);
  });
  it('rangeKeys 只含變更行', () => {
    const h = files[0].hunks[0];
    expect(rangeKeys(h, 0, 0, 4)).toEqual(['0:1', '0:2']);
    expect(rangeKeys(h, 0, 2, 0)).toEqual(['0:1', '0:2']);
  });
});

describe('未追蹤檔案的差異與路徑工具', () => {
  it('addedFileDiff：全部是新增行；檔尾無換行會加註記；空檔案沒有 hunk', async () => {
    const { addedFileDiff } = await import('./diff');
    const f = addedFileDiff('n.txt', 'a\nb\n');
    expect(f.hunks[0].header).toBe('@@ -0,0 +1,2 @@');
    expect(f.hunks[0].lines.map((l) => l.t)).toEqual(['add', 'add']);
    const g = addedFileDiff('n.txt', 'x');
    expect(g.hunks[0].header).toBe('@@ -0,0 +1 @@');
    expect(g.hunks[0].lines.at(-1)).toEqual({ t: 'meta', text: '\\ No newline at end of file' });
    expect(addedFileDiff('e.txt', '').hunks).toEqual([]);
  });

  it('fileKindOf／pathCrumbs／parentPath', async () => {
    const m = await import('./model');
    expect(m.fileKindOf('a/b/logo.PNG')).toBe('image');
    expect(m.fileKindOf('manual.pdf')).toBe('pdf');
    expect(m.fileKindOf('src/main.c')).toBe('text');
    expect(m.pathCrumbs('a/b/c.txt').map((c) => c.path)).toEqual(['', 'a', 'a/b', 'a/b/c.txt']);
    expect(m.parentPath('a/b/c.txt')).toBe('a/b');
    expect(m.parentPath('c.txt')).toBe('');
  });
});
