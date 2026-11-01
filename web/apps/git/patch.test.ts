import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changedKeys, lineKey, parseUnified } from './diff';
import { allKeys, buildPatch, hunkKeys, patchForFile, patchForHunk, quotePath } from './patch';
import type { FileDiff } from './types';

const file = (over: Partial<FileDiff> & Pick<FileDiff, 'hunks'>): FileDiff => ({ path: 'f.txt', status: 'modified', additions: 0, deletions: 0, ...over });

describe('buildPatch（合成案例）', () => {
  const two = parseUnified(['diff --git a/f.txt b/f.txt', '--- a/f.txt', '+++ b/f.txt', '@@ -1,3 +1,3 @@', ' a', '-b', '+B', ' c', ''].join('\n'))[0];

  it('整個 hunk：與原 diff 相同', () => {
    expect(patchForHunk(two, 0)).toBe(['diff --git a/f.txt b/f.txt', '--- a/f.txt', '+++ b/f.txt', '@@ -1,3 +1,3 @@', ' a', '-b', '+B', ' c', ''].join('\n'));
  });

  it('只選新增：未選的刪除變上下文', () => {
    const p = buildPatch(two, new Set([lineKey(0, 2)]));
    expect(p).toContain('@@ -1,3 +1,4 @@\n a\n b\n+B\n c\n');
  });

  it('只選刪除：未選的新增省略', () => {
    const p = buildPatch(two, new Set([lineKey(0, 1)]));
    expect(p).toContain('@@ -1,3 +1,2 @@\n a\n-b\n c\n');
  });

  it('reverse：只選新增 → 未選的刪除省略；只選刪除 → 未選的新增變上下文', () => {
    expect(buildPatch(two, new Set([lineKey(0, 2)]), { reverse: true })).toContain('@@ -1,2 +1,3 @@\n a\n+B\n c\n');
    expect(buildPatch(two, new Set([lineKey(0, 1)]), { reverse: true })).toContain('@@ -1,4 +1,3 @@\n a\n-b\n B\n c\n');
  });

  it('沒有選取任何行 → null；二進位 → null', () => {
    expect(buildPatch(two, new Set())).toBeNull();
    expect(buildPatch(file({ binary: true, hunks: [] }), new Set(), { wholeFile: true })).toBeNull();
  });

  it('後面的 hunk 的新起點會依前面 hunk 的選取調整', () => {
    const f = parseUnified(
      ['diff --git a/f.txt b/f.txt', '--- a/f.txt', '+++ b/f.txt', '@@ -1,2 +1,3 @@', ' a', '+x', ' b', '@@ -10,2 +11,2 @@', ' j', '-k', '+K', ''].join('\n'),
    )[0];
    // 不選第一個 hunk 的新增：第二個 hunk 的新起點要回到 10（沒有位移）
    const p = buildPatch(f, hunkKeys(f, 1)) as string;
    expect(p).toContain('@@ -10,2 +10,2 @@');
    const q = buildPatch(f, allKeys(f)) as string;
    expect(q).toContain('@@ -10,2 +11,2 @@');
  });

  it('「檔尾無換行」註記跟著它的行；被省略的行連註記一起省略', () => {
    const f = parseUnified(
      ['diff --git a/f.txt b/f.txt', '--- a/f.txt', '+++ b/f.txt', '@@ -1,2 +1,2 @@', ' a', '-b', '\\ No newline at end of file', '+b', ''].join('\n'),
    )[0];
    expect(buildPatch(f, new Set([lineKey(0, 1)]))).toContain('-b\n\\ No newline at end of file\n');
    const onlyAdd = buildPatch(f, new Set([lineKey(0, 3)])) as string;
    // 相依：選新增就必須連同有註記的刪除一起
    expect(onlyAdd).toContain('-b\n\\ No newline at end of file\n+b\n');
  });

  it('新增檔案：新檔案形式；部分選取仍是新檔案', () => {
    const f = parseUnified(['diff --git a/n.txt b/n.txt', 'new file mode 100644', '--- /dev/null', '+++ b/n.txt', '@@ -0,0 +1,3 @@', '+1', '+2', '+3', ''].join('\n'))[0];
    expect(f.status).toBe('added');
    expect(patchForFile(f)).toBe('diff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,3 @@\n+1\n+2\n+3\n');
    expect(buildPatch(f, new Set([lineKey(0, 0), lineKey(0, 2)]))).toContain('@@ -0,0 +1,2 @@\n+1\n+3\n');
  });

  it('刪除檔案：全選是刪除形式；部分選取變成修改（保留其餘行）', () => {
    const f = parseUnified(['diff --git a/d.txt b/d.txt', 'deleted file mode 100644', '--- a/d.txt', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-1', '-2', ''].join('\n'))[0];
    expect(f.path).toBe('d.txt');
    expect(patchForFile(f)).toContain('deleted file mode 100644\n--- a/d.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-1\n-2\n');
    const part = buildPatch(f, new Set([lineKey(0, 0)])) as string;
    expect(part).not.toContain('deleted file mode');
    expect(part).toContain('--- a/d.txt\n+++ b/d.txt\n@@ -1,2 +1 @@\n-1\n 2\n');
  });

  it('改名：全選用 rename 形式；純改名需 wholeFile；部分選取保留改名（修改形式）', () => {
    const f = file({ path: 'new.txt', old_path: 'old.txt', status: 'renamed', hunks: [] });
    expect(buildPatch(f, new Set())).toBeNull();
    expect(patchForFile(f)).toBe('diff --git a/old.txt b/new.txt\nrename from old.txt\nrename to new.txt\n');
    const g = parseUnified(
      ['diff --git a/old.txt b/new.txt', 'similarity index 80%', 'rename from old.txt', 'rename to new.txt', '--- a/old.txt', '+++ b/new.txt', '@@ -1,3 +1,3 @@', ' a', '-b', '+B', ' c', ''].join('\n'),
    )[0];
    expect(g.status).toBe('renamed');
    expect(patchForFile(g)).toContain('rename from old.txt');
    const part = buildPatch(g, new Set([lineKey(0, 2)])) as string;
    expect(part).not.toContain('rename');
    expect(part).toContain('--- a/new.txt\n+++ b/new.txt');
  });

  it('路徑引號與空白', () => {
    expect(quotePath('a/', 'x y.txt')).toBe('a/x y.txt');
    expect(quotePath('a/', 'q"t\\n\tz')).toBe('"a/q\\"t\\\\n\\tz"');
    expect(quotePath('b/', '中文.txt')).toBe('b/中文.txt');
  });

  it('changedKeys 只含新增／刪除行', () => {
    expect(changedKeys(two)).toEqual([lineKey(0, 1), lineKey(0, 2)]);
  });
});

// ---- 以真正的 git 驗證：建立 repo → git diff → parse → 組 patch → git apply --cached ----

const haveGit = spawnSync('git', ['--version']).status === 0;
let root = '';
let n = 0;

function git(cwd: string, args: string[], input?: string) {
  return spawnSync('git', args, { cwd, input, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
}

function repo(files: Record<string, string>): string {
  const dir = `${root}/r${n++}`;
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q', '-b', 'main']);
  for (const [p, c] of Object.entries(files)) {
    if (p.includes('/')) mkdirSync(`${dir}/${p.slice(0, p.lastIndexOf('/'))}`, { recursive: true });
    writeFileSync(`${dir}/${p}`, c);
  }
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'init']);
  return dir;
}

const index = (dir: string, p: string) => git(dir, ['show', `:${p}`]).stdout;

describe.skipIf(!haveGit)('buildPatch 與真正的 git apply', () => {
  beforeAll(() => {
    root = mkdtempSync(`${process.cwd()}/scratch/gitrt-`);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const stage = (dir: string, f: FileDiff, keys: Set<string>) => {
    const patch = buildPatch(f, keys) as string;
    // 先嚴格檢查（不使用 --recount，行數必須完全正確），再實際套用
    const strict = git(dir, ['apply', '--cached', '--check', '-'], patch);
    const r = git(dir, ['apply', '--cached', '-'], patch);
    return { patch, r, strict };
  };
  const worktreeDiff = (dir: string) => parseUnified(git(dir, ['diff', '-U1']).stdout);

  it('多個 hunk 的部分選取：後面的 hunk 位移正確', () => {
    const old = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join('\n') + '\n';
    const dir = repo({ 'f.txt': old });
    const lines = old.trimEnd().split('\n');
    lines.splice(2, 0, 'ins1', 'ins2'); // 第一處：新增兩行
    lines[17 + 2] = 'CHANGED'; // 第二處：修改
    writeFileSync(`${dir}/f.txt`, lines.join('\n') + '\n');
    const f = worktreeDiff(dir)[0];
    expect(f.hunks.length).toBe(2);
    // 只選第二個 hunk，以及第一個 hunk 的第一個新增
    const keys = new Set([...hunkKeys(f, 1), lineKey(0, f.hunks[0].lines.findIndex((l) => l.t === 'add'))]);
    const { r, strict } = stage(dir, f, keys);
    expect(strict.status, strict.stderr).toBe(0);
    expect(r.status, r.stderr).toBe(0);
    const expected = old.trimEnd().split('\n');
    expected.splice(2, 0, 'ins1');
    expected[17 + 1] = 'CHANGED';
    expect(index(dir, 'f.txt')).toBe(expected.join('\n') + '\n');
  });

  it('只選新增／只選刪除', () => {
    const dir = repo({ 'f.txt': 'a\nb\nc\nd\ne\n' });
    writeFileSync(`${dir}/f.txt`, 'a\nB\nc\nd\nE\n');
    const f = worktreeDiff(dir)[0];
    const adds = f.hunks[0].lines.map((l, i) => ({ l, i })).filter((x) => x.l.t === 'add');
    const s = stage(dir, f, new Set([lineKey(0, adds[0].i)]));
    expect(s.strict.status, s.strict.stderr).toBe(0);
    expect(s.r.status, s.r.stderr).toBe(0);
    expect(index(dir, 'f.txt')).toBe('a\nb\nB\nc\nd\ne\n');
  });

  it('檔尾無換行：新增一行在無換行的行之後（需要相依選取）', () => {
    const dir = repo({ 'f.txt': 'x\ny' });
    writeFileSync(`${dir}/f.txt`, 'x\ny\nz\n');
    const f = worktreeDiff(dir)[0];
    const zi = f.hunks[0].lines.findIndex((l) => l.t === 'add' && l.text === 'z');
    const { patch, strict, r } = stage(dir, f, new Set([lineKey(0, zi)]));
    expect(strict.status, `${strict.stderr}\n${patch}`).toBe(0);
    expect(r.status, r.stderr).toBe(0);
    expect(index(dir, 'f.txt')).toBe('x\ny\nz\n');
  });

  it('檔尾無換行：移除檔尾換行的修改', () => {
    const dir = repo({ 'f.txt': 'x\ny\n' });
    writeFileSync(`${dir}/f.txt`, 'x\ny');
    const f = worktreeDiff(dir)[0];
    const all = allKeys(f);
    const { patch, strict, r } = stage(dir, f, all);
    expect(strict.status, `${strict.stderr}\n${patch}`).toBe(0);
    expect(r.status, r.stderr).toBe(0);
    expect(index(dir, 'f.txt')).toBe('x\ny');
  });

  it('新增檔案（未追蹤）：部分選取後 index 只含選取的行', () => {
    const dir = repo({ 'keep.txt': 'k\n' });
    writeFileSync(`${dir}/new.txt`, '1\n2\n3\n');
    const out = git(dir, ['diff', '--no-index', '--', '/dev/null', 'new.txt']).stdout;
    const f = parseUnified(out)[0];
    expect(f.status).toBe('added');
    expect(f.path).toBe('new.txt');
    const { patch, strict, r } = stage(dir, f, new Set([lineKey(0, 0), lineKey(0, 2)]));
    expect(strict.status, `${strict.stderr}\n${patch}`).toBe(0);
    expect(r.status, r.stderr).toBe(0);
    expect(index(dir, 'new.txt')).toBe('1\n3\n');
  });

  it('刪除檔案：全選刪除；部分選取保留其餘行', () => {
    const dir = repo({ 'd.txt': '1\n2\n3\n' });
    rmSync(`${dir}/d.txt`);
    const f = worktreeDiff(dir)[0];
    expect(f.status).toBe('deleted');
    const part = stage(dir, f, new Set([lineKey(0, 0)]));
    expect(part.strict.status, `${part.strict.stderr}\n${part.patch}`).toBe(0);
    expect(part.r.status, part.r.stderr).toBe(0);
    expect(index(dir, 'd.txt')).toBe('2\n3\n');
    const dir2 = repo({ 'd.txt': '1\n2\n3\n' });
    rmSync(`${dir2}/d.txt`);
    const f2 = worktreeDiff(dir2)[0];
    const all = stage(dir2, f2, allKeys(f2));
    expect(all.strict.status, all.strict.stderr).toBe(0);
    expect(all.r.status, all.r.stderr).toBe(0);
    expect(git(dir2, ['ls-files']).stdout).toBe('');
  });

  it('路徑含空白與中文', () => {
    const dir = repo({ 'a b/中文 檔.txt': '1\n2\n3\n' });
    writeFileSync(`${dir}/a b/中文 檔.txt`, '1\nTWO\n3\n');
    git(dir, ['config', 'core.quotepath', 'false']);
    const f = worktreeDiff(dir)[0];
    expect(f.path).toBe('a b/中文 檔.txt');
    const { patch, strict, r } = stage(dir, f, allKeys(f));
    expect(strict.status, `${strict.stderr}\n${patch}`).toBe(0);
    expect(r.status, r.stderr).toBe(0);
    expect(index(dir, 'a b/中文 檔.txt')).toBe('1\nTWO\n3\n');
  });

  it('reverse：取消暫存部分行', () => {
    const dir = repo({ 'f.txt': 'a\nb\nc\nd\ne\nf\ng\n' });
    writeFileSync(`${dir}/f.txt`, 'a\nB\nc\nd\ne\nF\ng\n');
    git(dir, ['add', 'f.txt']);
    const f = parseUnified(git(dir, ['diff', '--cached', '-U1']).stdout)[0];
    expect(f.hunks.length).toBe(2);
    // 取消暫存第二個 hunk，以及第一個 hunk 只有刪除（b）那一行
    const delB = f.hunks[0].lines.findIndex((l) => l.t === 'del');
    const keys = new Set([...hunkKeys(f, 1), lineKey(0, delB)]);
    const patch = buildPatch(f, keys, { reverse: true }) as string;
    const chk = git(dir, ['apply', '--cached', '-R', '--check', '-'], patch);
    expect(chk.status, `${chk.stderr}\n${patch}`).toBe(0);
    const ap = git(dir, ['apply', '--cached', '-R', '-'], patch);
    expect(ap.status, ap.stderr).toBe(0);
    expect(index(dir, 'f.txt')).toBe('a\nb\nB\nc\nd\ne\nf\ng\n');
  });

  it('reverse：整個新增檔案取消暫存；改名（含修改）取消暫存', () => {
    const dir = repo({ 'old.txt': '1\n2\n3\n4\n5\n' });
    writeFileSync(`${dir}/added.txt`, 'x\ny\n');
    git(dir, ['mv', 'old.txt', 'new.txt']);
    writeFileSync(`${dir}/new.txt`, '1\n2\nTHREE\n4\n5\n');
    git(dir, ['add', '-A']);
    const files = parseUnified(git(dir, ['diff', '--cached', '-M', '-U1']).stdout);
    const added = files.find((f) => f.path === 'added.txt') as FileDiff;
    const ren = files.find((f) => f.status === 'renamed') as FileDiff;
    expect(ren.old_path).toBe('old.txt');
    const p1 = patchForFile(added, true) as string;
    expect(git(dir, ['apply', '--cached', '-R', '-'], p1).status).toBe(0);
    expect(git(dir, ['ls-files']).stdout).not.toContain('added.txt');
    const p2 = patchForFile(ren, true) as string;
    const a2 = git(dir, ['apply', '--cached', '-R', '-'], p2);
    expect(a2.status, `${a2.stderr}\n${p2}`).toBe(0);
    expect(git(dir, ['ls-files']).stdout).toBe('old.txt\n');
    expect(index(dir, 'old.txt')).toBe('1\n2\n3\n4\n5\n');
  });

  it('reverse：改名並修改，只取消暫存部分行 → 仍是改名', () => {
    const dir = repo({ 'old.txt': '1\n2\n3\n4\n5\n6\n7\n8\n' });
    git(dir, ['mv', 'old.txt', 'new.txt']);
    writeFileSync(`${dir}/new.txt`, '1\nTWO\n3\n4\n5\n6\nSEVEN\n8\n');
    git(dir, ['add', '-A']);
    const ren = parseUnified(git(dir, ['diff', '--cached', '-M', '-U1']).stdout)[0];
    expect(ren.status).toBe('renamed');
    expect(ren.hunks.length).toBe(2);
    const patch = buildPatch(ren, hunkKeys(ren, 1), { reverse: true }) as string;
    const ap = git(dir, ['apply', '--cached', '-R', '-'], patch);
    expect(ap.status, `${ap.stderr}\n${patch}`).toBe(0);
    expect(index(dir, 'new.txt')).toBe('1\nTWO\n3\n4\n5\n6\n7\n8\n');
    expect(git(dir, ['ls-files']).stdout).toBe('new.txt\n');
  });
});
