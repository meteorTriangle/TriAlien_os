// 差異相關的純函式：解析 unified diff、字詞層級差異、並排配對、折疊、導覽與行選取。
import { diffMatches } from './lcs';
import type { DiffLine, FileDiff, Hunk } from './types';

// ---- 狀態字串 ----

export type ChangeKind = 'added' | 'deleted' | 'renamed' | 'copied' | 'typechange' | 'modified' | 'unknown';

/** API 的 status 可能是單字元（A／M／D／R）或英文單字；統一成 ChangeKind。 */
export function changeKind(status: string | undefined): ChangeKind {
  const s = (status ?? '').toLowerCase();
  if (s === 'a' || s === 'added' || s === 'new' || s === 'add') return 'added';
  if (s === 'd' || s === 'deleted' || s === 'delete' || s === 'removed') return 'deleted';
  if (s === 'r' || s.startsWith('renamed') || s === 'rename') return 'renamed';
  if (s === 'c' || s === 'copied') return 'copied';
  if (s === 't' || s === 'typechange') return 'typechange';
  if (s === 'm' || s === 'modified' || s === 'modify') return 'modified';
  return 'unknown';
}

export const KIND_TEXT: Record<ChangeKind, string> = {
  added: '新增',
  deleted: '刪除',
  renamed: '改名',
  copied: '複製',
  typechange: '類型變更',
  modified: '修改',
  unknown: '',
};

export function fileLabel(f: Pick<FileDiff, 'path' | 'old_path'>): string {
  return f.old_path && f.old_path !== f.path ? `${f.old_path} → ${f.path}` : f.path;
}

// ---- unified diff 解析（測試與備援用；正常情況由伺服器回傳結構化的 diff） ----

/** 還原 git 的 C 風格引號路徑（"a\tb"、"\344\270\255"）。 */
export function unquotePath(s: string): string {
  if (!(s.startsWith('"') && s.endsWith('"') && s.length >= 2)) return s;
  const body = s.slice(1, -1);
  const bytes: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') {
      bytes.push(...enc.encode(c));
      continue;
    }
    const n = body[++i];
    if (n >= '0' && n <= '7') {
      let oct = n;
      while (oct.length < 3 && body[i + 1] >= '0' && body[i + 1] <= '7') oct += body[++i];
      bytes.push(parseInt(oct, 8) & 0xff);
    } else {
      const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', a: '\x07', b: '\b', f: '\f', v: '\v' };
      bytes.push(...enc.encode(map[n] ?? n));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function stripPrefix(p: string): string {
  const u = unquotePath(p.replace(/\t.*$/, ''));
  return /^[ab]\//.test(u) ? u.slice(2) : u;
}

export function parseUnified(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  let cur: FileDiff | null = null;
  let hunk: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  let isNew = false;
  let isDel = false;
  let renameFrom = '';
  let renameTo = '';
  const finish = () => {
    if (!cur) return;
    if (isNew) cur.status = 'added';
    else if (isDel) cur.status = 'deleted';
    else if (renameFrom && renameTo) {
      cur.status = 'renamed';
      cur.old_path = renameFrom;
      cur.path = renameTo;
    }
    cur = null;
  };
  for (const ln of lines) {
    if (ln.startsWith('diff --git ')) {
      finish();
      const rest = ln.slice(11);
      const half = (rest.length - 1) / 2;
      let path: string;
      if (Number.isInteger(half) && rest[half] === ' ' && rest.slice(0, half).slice(2) === rest.slice(half + 1).slice(2)) path = stripPrefix(rest.slice(half + 1));
      else {
        const m = /^(?:"(?:[^"\\]|\\.)*"|\S+) (.+)$/.exec(rest);
        path = stripPrefix(m ? m[1] : rest);
      }
      cur = { path, status: 'modified', additions: 0, deletions: 0, hunks: [] };
      files.push(cur);
      hunk = null;
      isNew = isDel = false;
      renameFrom = renameTo = '';
      continue;
    }
    if (!cur) continue;
    if (!hunk) {
      if (ln.startsWith('new file mode')) isNew = true;
      else if (ln.startsWith('deleted file mode')) isDel = true;
      else if (ln.startsWith('rename from ')) renameFrom = unquotePath(ln.slice(12));
      else if (ln.startsWith('rename to ')) renameTo = unquotePath(ln.slice(10));
      else if (ln.startsWith('Binary files ') || ln.startsWith('GIT binary patch')) cur.binary = true;
      else if (ln.startsWith('+++ ')) {
        if (!ln.startsWith('+++ /dev/null')) cur.path = stripPrefix(ln.slice(4));
      } else if (ln.startsWith('--- ')) {
        if (!ln.startsWith('--- /dev/null') && isDel) cur.path = stripPrefix(ln.slice(4));
      }
    }
    const hm = HUNK_RE.exec(ln);
    if (hm) {
      hunk = {
        header: ln,
        old_start: Number(hm[1]),
        old_lines: hm[2] === undefined ? 1 : Number(hm[2]),
        new_start: Number(hm[3]),
        new_lines: hm[4] === undefined ? 1 : Number(hm[4]),
        lines: [],
      };
      oldNo = hunk.old_start;
      newNo = hunk.new_start;
      cur.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const c = ln[0];
    if (c === '+') {
      hunk.lines.push({ t: 'add', n: newNo++, text: ln.slice(1) });
      cur.additions++;
    } else if (c === '-') {
      hunk.lines.push({ t: 'del', o: oldNo++, text: ln.slice(1) });
      cur.deletions++;
    } else if (c === '\\') hunk.lines.push({ t: 'meta', text: ln });
    else if (c === ' ' || ln === '') hunk.lines.push({ t: 'ctx', o: oldNo++, n: newNo++, text: ln.slice(1) });
  }
  finish();
  return files;
}

// ---- 字詞層級差異 ----

export interface Seg {
  text: string;
  changed: boolean;
}

const TOKEN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const MAX_TOKENS = 1200;

export function tokenize(s: string): string[] {
  return s.match(TOKEN_RE) ?? [];
}

function toSegs(tokens: string[], keep: Set<number>): Seg[] {
  const out: Seg[] = [];
  tokens.forEach((t, i) => {
    const changed = !keep.has(i);
    const last = out[out.length - 1];
    if (last && last.changed === changed) last.text += t;
    else out.push({ text: t, changed });
  });
  return out;
}

/** 舊／新兩行的字詞差異；行太長或幾乎完全不同時回傳 null（整行標示即可）。 */
export function wordDiff(oldText: string, newText: string): { old: Seg[]; new: Seg[] } | null {
  const a = tokenize(oldText);
  const b = tokenize(newText);
  if (a.length === 0 || b.length === 0 || a.length > MAX_TOKENS || b.length > MAX_TOKENS) return null;
  const ms = diffMatches(a, b);
  const ka = new Set(ms.map((m) => m.a));
  const kb = new Set(ms.map((m) => m.b));
  const matchedLen = ms.reduce((n, m) => n + a[m.a].length, 0);
  if (matchedLen < Math.max(oldText.length, newText.length) * 0.3) return null;
  return { old: toSegs(a, ka), new: toSegs(b, kb) };
}

// ---- 並排配對 ----

export interface SideRow {
  left?: DiffLine;
  right?: DiffLine;
  /** 「\ No newline at end of file」之類的註記列。 */
  meta?: DiffLine;
  /** 配對成功的修改列（可做字詞差異）。 */
  paired?: boolean;
}

/** 把 hunk 的行排成左右兩欄：連續的刪除與新增依序配對。 */
export function sideRows(lines: readonly DiffLine[]): SideRow[] {
  const rows: SideRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.t === 'ctx') {
      rows.push({ left: l, right: l });
      i++;
    } else if (l.t === 'meta') {
      rows.push({ meta: l });
      i++;
    } else {
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      const metas: DiffLine[] = [];
      while (i < lines.length && (lines[i].t === 'del' || (lines[i].t === 'meta' && adds.length === 0))) {
        (lines[i].t === 'del' ? dels : metas).push(lines[i]);
        i++;
      }
      while (i < lines.length && (lines[i].t === 'add' || lines[i].t === 'meta')) {
        (lines[i].t === 'add' ? adds : metas).push(lines[i]);
        i++;
      }
      const n = Math.max(dels.length, adds.length);
      for (let k = 0; k < n; k++) rows.push({ left: dels[k], right: adds[k], paired: !!dels[k] && !!adds[k] });
      for (const m of metas) rows.push({ meta: m });
    }
  }
  return rows;
}

/** 刪除行與其配對的新增行（雙向），用於 inline 檢視的字詞差異。 */
export function pairMap(lines: readonly DiffLine[]): Map<DiffLine, DiffLine> {
  const map = new Map<DiffLine, DiffLine>();
  for (const r of sideRows(lines)) {
    if (r.paired && r.left && r.right) {
      map.set(r.left, r.right);
      map.set(r.right, r.left);
    }
  }
  return map;
}

// ---- 折疊 ----

export type FoldItem = { kind: 'line'; index: number } | { kind: 'fold'; from: number; to: number };

/** 連續的未變更行超過 keep*2+slack 時，只保留前後各 keep 行，中間折疊成 fold（from..to 含頭不含尾）。 */
export function foldContext(lines: readonly DiffLine[], keep = 3, slack = 2): FoldItem[] {
  const out: FoldItem[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].t !== 'ctx') {
      out.push({ kind: 'line', index: i });
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].t === 'ctx') j++;
    const run = j - i;
    const headKeep = i === 0 ? 0 : keep;
    const tailKeep = j === lines.length ? 0 : keep;
    if (run > headKeep + tailKeep + slack) {
      for (let k = i; k < i + headKeep; k++) out.push({ kind: 'line', index: k });
      out.push({ kind: 'fold', from: i + headKeep, to: j - tailKeep });
      for (let k = j - tailKeep; k < j; k++) out.push({ kind: 'line', index: k });
    } else {
      for (let k = i; k < j; k++) out.push({ kind: 'line', index: k });
    }
    i = j;
  }
  return out;
}

/** hunk 之前被隱藏的未變更行數（以舊檔行號計）。 */
export function hiddenBefore(file: FileDiff, hunkIndex: number): number {
  const h = file.hunks[hunkIndex];
  if (!h) return 0;
  const start = (x: Hunk) => (x.old_lines === 0 ? x.old_start + 1 : x.old_start);
  if (hunkIndex === 0) return Math.max(0, start(h) - 1);
  const p = file.hunks[hunkIndex - 1];
  return Math.max(0, start(h) - (start(p) + p.old_lines));
}

// ---- 導覽 ----

export interface NavTarget {
  file: number;
  hunk: number;
}

export function navTargets(files: readonly FileDiff[]): NavTarget[] {
  const out: NavTarget[] = [];
  files.forEach((f, fi) => {
    if (f.hunks.length === 0) out.push({ file: fi, hunk: -1 });
    f.hunks.forEach((_, hi) => out.push({ file: fi, hunk: hi }));
  });
  return out;
}

/** 下一個（dir=1）或上一個（dir=-1）hunk；到頭時繞回另一端。cur 為 null 時從頭／尾開始。 */
export function stepHunk(targets: readonly NavTarget[], cur: NavTarget | null, dir: 1 | -1): NavTarget | null {
  if (targets.length === 0) return null;
  if (!cur) return dir === 1 ? targets[0] : targets[targets.length - 1];
  const i = targets.findIndex((t) => t.file === cur.file && t.hunk === cur.hunk);
  if (i < 0) return targets[0];
  return targets[(i + dir + targets.length) % targets.length];
}

/** 下一個／上一個檔案（回傳檔案索引）。 */
export function stepFile(count: number, cur: number, dir: 1 | -1): number {
  if (count === 0) return -1;
  return (cur + dir + count) % count;
}

// ---- 行選取 ----

export const lineKey = (hunk: number, line: number) => `${hunk}:${line}`;

export function isChange(l: DiffLine): boolean {
  return l.t === 'add' || l.t === 'del';
}

export function changedKeys(file: FileDiff, hunk?: number): string[] {
  const out: string[] = [];
  file.hunks.forEach((h, hi) => {
    if (hunk !== undefined && hi !== hunk) return;
    h.lines.forEach((l, li) => isChange(l) && out.push(lineKey(hi, li)));
  });
  return out;
}

/** 在同一個 hunk 內選取 a..b（含）之間的所有變更行。 */
export function rangeKeys(h: Hunk, hunk: number, a: number, b: number): string[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const out: string[] = [];
  for (let i = lo; i <= hi; i++) if (isChange(h.lines[i])) out.push(lineKey(hunk, i));
  return out;
}

export function diffTotals(files: readonly FileDiff[]): { files: number; additions: number; deletions: number } {
  return { files: files.length, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) };
}

export function lineCount(f: FileDiff): number {
  return f.hunks.reduce((n, h) => n + h.lines.length, 0);
}

/** 未追蹤的新檔案沒有後端 diff：由檔案內容組出「全部是新增」的差異，讓使用者也能行級暫存。 */
export function addedFileDiff(path: string, text: string): FileDiff {
  const eol = text.endsWith('\n');
  const lines = text === '' ? [] : (eol ? text.slice(0, -1) : text).split('\n');
  const dl: DiffLine[] = lines.map((t, i) => ({ t: 'add', n: i + 1, text: t }));
  if (lines.length && !eol) dl.push({ t: 'meta', text: '\\ No newline at end of file' });
  return {
    path,
    status: 'added',
    additions: lines.length,
    deletions: 0,
    hunks: lines.length ? [{ header: `@@ -0,0 +1${lines.length === 1 ? '' : `,${lines.length}`} @@`, old_start: 0, old_lines: 0, new_start: 1, new_lines: lines.length, lines: dl }] : [],
  };
}
