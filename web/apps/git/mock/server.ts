// 開發與瀏覽器測試用的 mock 後端：依 docs/GIT_API.md 的合約，以記憶體內的假資料提供 /api/git/*、
// 最小的 /api/fs/* 與 /api/jobs/*，以及一個最小的 WebSocket（/ws，只推送 job 與 git.sync 事件）。
//
// 執行：node apps/git/mock/server.ts（Node 24 內建型別剝除）；環境變數：
//   MOCK_PORT=3057            監聽埠
//   MOCK_DELAY=0              每個請求的人工延遲（毫秒）
//   MOCK_UNAVAILABLE=0        前 N 個 /api/git/* 請求回 503 unavailable（測試「服務啟動中」）
//   MOCK_SYNC_NEW_MS=8000     同步 repo 在建立後多久「收到」第一個新 commit
//   MOCK_NO_TOTAL=1           graph 回應不含 total（測試未知總數的分頁）
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

type Files = Record<string, string>;

interface Commit {
  sha: string;
  parents: string[];
  author: { name: string; email: string };
  time: number;
  subject: string;
  body: string;
  files?: Files;
}

interface Repo {
  path: string;
  kind: 'normal' | 'big' | 'unsafe' | 'plain';
  commits: Map<string, Commit>;
  /** 由新到舊的拓撲順序（子孫在前）。 */
  order: string[];
  branches: Map<string, string>;
  remoteBranches: Map<string, string>;
  tags: Map<string, { sha: string; annotated: boolean; message?: string; time: number }>;
  head: { branch: string | null; sha: string };
  index: Files;
  work: Files;
  stashes: { message: string; work: Files; index: Files; time: number }[];
  state: null | 'merge' | 'rebase' | 'cherry-pick' | 'revert';
  mergeHead?: string;
  conflicts: Record<string, { base?: string; ours: string; theirs: string }>;
  remotes: { name: string; url: string }[];
  ignore: string;
  lanes: Map<string, GraphRow[]>;
}

interface GraphEdge {
  from: number;
  to: number;
  color: number;
}

interface GraphRow {
  sha: string;
  parents: string[];
  author: { name: string; email: string };
  time: string;
  subject: string;
  refs: { name: string; type: string }[];
  lane: number;
  edges: GraphEdge[];
}

class ApiErr extends Error {
  status: number;
  code: string;
  detail?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

const env = process.env;
const PORT = Number(env.MOCK_PORT ?? 3057);
const DELAY = Number(env.MOCK_DELAY ?? 0);
let unavailableLeft = Number(env.MOCK_UNAVAILABLE ?? 0);
const SYNC_NEW_MS = Number(env.MOCK_SYNC_NEW_MS ?? 8000);
const NO_TOTAL = env.MOCK_NO_TOTAL === '1';

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');
const now = () => Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

// ---- repo 與 commit ----

const repos = new Map<string, Repo>();

function newRepo(path: string, kind: Repo['kind'] = 'normal'): Repo {
  const r: Repo = {
    path,
    kind,
    commits: new Map(),
    order: [],
    branches: new Map(),
    remoteBranches: new Map(),
    tags: new Map(),
    head: { branch: 'main', sha: '' },
    index: {},
    work: {},
    stashes: [],
    state: null,
    conflicts: {},
    remotes: [],
    ignore: '',
    lanes: new Map(),
  };
  repos.set(path, r);
  return r;
}

const AUTHORS = [
  { name: 'Alice Chen', email: 'alice@example.com' },
  { name: '王小明', email: 'ming@example.com' },
  { name: 'Bob Lee', email: 'bob@example.com' },
  { name: 'Carol', email: 'carol@example.com' },
];

function treeOf(r: Repo, sha: string): Files {
  const c = r.commits.get(sha);
  if (!c) return {};
  if (r.kind === 'big') {
    const n = Number(c.body || '0');
    return { 'README.md': '# big repo\n', 'counter.txt': `${n}\n` };
  }
  return c.files ?? {};
}

function addCommit(r: Repo, parents: string[], subject: string, files: Files | undefined, o: { author?: { name: string; email: string }; time?: number; body?: string } = {}): Commit {
  const time = o.time ?? now();
  const author = o.author ?? AUTHORS[r.order.length % AUTHORS.length];
  const sha = sha1(`${r.path}|${r.commits.size}|${parents.join(',')}|${subject}|${time}`);
  const c: Commit = { sha, parents, author, time, subject, body: o.body ?? '', files };
  r.commits.set(sha, c);
  r.order.unshift(sha);
  r.lanes.clear();
  return c;
}

const headTree = (r: Repo): Files => (r.head.sha ? treeOf(r, r.head.sha) : {});

function checkoutTree(r: Repo, sha: string) {
  const t = treeOf(r, sha);
  r.index = { ...t };
  r.work = { ...t };
}

// ---- 圖形（lane 與 edges 由伺服器計算） ----

function refLabelsFor(r: Repo): Map<string, { name: string; type: string }[]> {
  const m = new Map<string, { name: string; type: string }[]>();
  const add = (sha: string, ref: { name: string; type: string }) => {
    const l = m.get(sha) ?? [];
    l.push(ref);
    m.set(sha, l);
  };
  if (r.head.sha) add(r.head.sha, { name: 'HEAD', type: 'head' });
  for (const [n, s] of r.branches) add(s, { name: n, type: 'branch' });
  for (const [n, s] of r.remoteBranches) add(s, { name: n, type: 'remote' });
  for (const [n, t] of r.tags) add(t.sha, { name: n, type: 'tag' });
  return m;
}

function buildRows(r: Repo, shas: string[]): GraphRow[] {
  const labels = refLabelsFor(r);
  const inList = new Set(shas);
  let lanes: (string | null)[] = [];
  let ids: number[] = [];
  let nextId = 0;
  const lane: number[] = [];
  const before: (string | null)[][] = [];
  const after: (string | null)[][] = [];
  const afterIds: number[][] = [];
  const extra: { to: number }[][] = shas.map(() => []);
  shas.forEach((sha, i) => {
    const c = r.commits.get(sha) as Commit;
    before.push(lanes.slice());
    let li = lanes.indexOf(sha);
    if (li < 0) {
      li = lanes.indexOf(null);
      if (li < 0) {
        li = lanes.length;
        lanes.push(null);
        ids.push(-1);
      }
      ids[li] = nextId++;
    }
    lane.push(li);
    const next = lanes.slice();
    const nextIds = ids.slice();
    lanes.forEach((x, k) => {
      if (x === sha) next[k] = null;
    });
    c.parents
      .filter((p) => inList.has(p))
      .forEach((p, pi) => {
        const existing = next.indexOf(p);
        if (existing >= 0) {
          extra[i].push({ to: existing });
          return;
        }
        if (pi === 0) {
          next[li] = p;
          return;
        }
        let s = next.indexOf(null);
        if (s < 0) {
          s = next.length;
          next.push(null);
          nextIds.push(-1);
        }
        next[s] = p;
        nextIds[s] = nextId++;
      });
    after.push(next);
    afterIds.push(nextIds);
    lanes = next;
    ids = nextIds;
    while (lanes.length && lanes[lanes.length - 1] === null) {
      lanes.pop();
      ids.pop();
    }
  });
  return shas.map((sha, i) => {
    const c = r.commits.get(sha) as Commit;
    const nextSha = shas[i + 1];
    const target = (x: string | null, k: number) => (nextSha !== undefined && x === nextSha ? lane[i + 1] : k);
    const edges: GraphEdge[] = [];
    after[i].forEach((x, k) => {
      if (x === null) return;
      const born = before[i][k] !== x;
      edges.push({ from: born ? lane[i] : k, to: target(x, k), color: afterIds[i][k] % 8 });
    });
    for (const e of extra[i]) edges.push({ from: lane[i], to: target(after[i][e.to], e.to), color: afterIds[i][e.to] % 8 });
    return { sha, parents: c.parents, author: c.author, time: iso(c.time), subject: c.subject, refs: labels.get(sha) ?? [], lane: lane[i], edges };
  });
}

function reachable(r: Repo, from: string): Set<string> {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const s = stack.pop() as string;
    if (seen.has(s)) continue;
    seen.add(s);
    for (const p of r.commits.get(s)?.parents ?? []) stack.push(p);
  }
  return seen;
}

function resolveRev(r: Repo, rev: string): { sha: string; type: 'commit' | 'tag'; ref?: string } {
  if (rev === 'HEAD' || rev === '') {
    if (!r.head.sha) throw new ApiErr(404, 'not_found', 'HEAD 沒有 commit');
    return { sha: r.head.sha, type: 'commit' };
  }
  const m = /^(.*?)(?:~(\d+))?$/.exec(rev) as RegExpExecArray;
  const base = m[1].replace(/\^\{commit\}$/, '');
  let sha: string | undefined;
  let ref: string | undefined;
  let type: 'commit' | 'tag' = 'commit';
  if (base === 'HEAD') sha = r.head.sha;
  else if (r.branches.has(base)) (sha = r.branches.get(base), (ref = `refs/heads/${base}`));
  else if (r.tags.has(base)) {
    const t = r.tags.get(base) as { sha: string; annotated: boolean };
    sha = t.sha;
    ref = `refs/tags/${base}`;
    type = t.annotated && base === rev ? 'tag' : 'commit';
  } else if (r.remoteBranches.has(base)) (sha = r.remoteBranches.get(base), (ref = `refs/remotes/${base}`));
  else if (/^[0-9a-f]{4,40}$/i.test(base)) {
    const hits = r.order.filter((x) => x.startsWith(base.toLowerCase()));
    if (hits.length === 1) sha = hits[0];
    else if (hits.length > 1) throw new ApiErr(400, 'bad_request', `縮寫 SHA「${base}」不明確`);
  }
  if (!sha) throw new ApiErr(404, 'not_found', `找不到 rev「${rev}」`);
  let cur: string = sha;
  for (let i = Number(m[2] ?? 0); i > 0; i--) {
    const parent: string | undefined = r.commits.get(cur)?.parents[0];
    if (!parent) throw new ApiErr(404, 'not_found', `rev「${rev}」超出歷史`);
    cur = parent;
  }
  return { sha: cur, type, ref };
}

// ---- 行差異（供 diff 端點與 blame 使用） ----

interface Line {
  t: string;
  nl: boolean;
}

function splitLines(s: string): Line[] {
  if (s === '') return [];
  const parts = s.split('\n');
  const endsNl = s.endsWith('\n');
  if (endsNl) parts.pop();
  return parts.map((t, i) => ({ t, nl: i < parts.length - 1 || endsNl }));
}

type Op = { k: 'ctx' | 'del' | 'add'; a?: number; b?: number };

function lineOps(a: Line[], b: Line[], ws: boolean): Op[] {
  const key = (l: Line) => (ws ? l.t.replace(/\s+/g, '') : l.t) + (l.nl ? '' : '\u0001');
  const ka = a.map(key);
  const kb = b.map(key);
  let pre = 0;
  while (pre < ka.length && pre < kb.length && ka[pre] === kb[pre]) pre++;
  let suf = 0;
  while (suf < ka.length - pre && suf < kb.length - pre && ka[ka.length - 1 - suf] === kb[kb.length - 1 - suf]) suf++;
  const n = ka.length - pre - suf;
  const m = kb.length - pre - suf;
  const ops: Op[] = [];
  for (let i = 0; i < pre; i++) ops.push({ k: 'ctx', a: i, b: i });
  if (n * m > 6_000_000) {
    for (let i = 0; i < n; i++) ops.push({ k: 'del', a: pre + i });
    for (let j = 0; j < m; j++) ops.push({ k: 'add', b: pre + j });
  } else {
    const w = m + 1;
    const dp = new Int32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = ka[pre + i] === kb[pre + j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && ka[pre + i] === kb[pre + j]) {
        ops.push({ k: 'ctx', a: pre + i, b: pre + j });
        i++;
        j++;
      } else if (i < n && (j >= m || dp[(i + 1) * w + j] >= dp[i * w + j + 1])) {
        ops.push({ k: 'del', a: pre + i });
        i++;
      } else {
        ops.push({ k: 'add', b: pre + j });
        j++;
      }
    }
  }
  for (let i = suf; i > 0; i--) ops.push({ k: 'ctx', a: ka.length - i, b: kb.length - i });
  return ops;
}

interface DLine {
  t: 'ctx' | 'add' | 'del' | 'meta';
  o?: number;
  n?: number;
  text: string;
}

interface DHunk {
  header: string;
  old_start: number;
  old_lines: number;
  new_start: number;
  new_lines: number;
  lines: DLine[];
}

interface DFile {
  path: string;
  old_path?: string;
  status: string;
  binary: boolean;
  additions: number;
  deletions: number;
  hunks: DHunk[];
}

const isBin = (s: string | undefined) => !!s && s.includes('\u0000');

function fileDiff(path: string, oldS: string | undefined, newS: string | undefined, context: number, ws: boolean): DFile | null {
  if (oldS === newS) return null;
  const status = oldS === undefined ? 'A' : newS === undefined ? 'D' : 'M';
  const f: DFile = { path, status, binary: false, additions: 0, deletions: 0, hunks: [] };
  if (isBin(oldS) || isBin(newS)) {
    f.binary = true;
    return f;
  }
  const a = splitLines(oldS ?? '');
  const b = splitLines(newS ?? '');
  const ops = lineOps(a, b, ws);
  const changed: number[] = [];
  ops.forEach((o, i) => o.k !== 'ctx' && changed.push(i));
  if (changed.length === 0) return ws ? null : f;
  // 把相距不超過 2*context 的變更合併成同一個 hunk
  const groups: [number, number][] = [];
  for (const c of changed) {
    const last = groups[groups.length - 1];
    if (last && c - last[1] <= 2 * context + 1) last[1] = c;
    else groups.push([c, c]);
  }
  for (const [s, e] of groups) {
    const from = Math.max(0, s - context);
    const to = Math.min(ops.length - 1, e + context);
    const lines: DLine[] = [];
    let oStart = 0;
    let nStart = 0;
    let oLines = 0;
    let nLines = 0;
    let first = true;
    for (let i = from; i <= to; i++) {
      const o = ops[i];
      if (first) {
        oStart = o.a !== undefined ? o.a + 1 : (ops.slice(0, i).filter((x) => x.a !== undefined).length);
        nStart = o.b !== undefined ? o.b + 1 : (ops.slice(0, i).filter((x) => x.b !== undefined).length);
        first = false;
      }
      if (o.k === 'ctx') {
        const l = b[o.b as number];
        lines.push({ t: 'ctx', o: (o.a as number) + 1, n: (o.b as number) + 1, text: l.t });
        oLines++;
        nLines++;
        if (!l.nl) lines.push({ t: 'meta', text: '\\ No newline at end of file' });
      } else if (o.k === 'del') {
        const l = a[o.a as number];
        lines.push({ t: 'del', o: (o.a as number) + 1, text: l.t });
        oLines++;
        f.deletions++;
        if (!l.nl) lines.push({ t: 'meta', text: '\\ No newline at end of file' });
      } else {
        const l = b[o.b as number];
        lines.push({ t: 'add', n: (o.b as number) + 1, text: l.t });
        nLines++;
        f.additions++;
        if (!l.nl) lines.push({ t: 'meta', text: '\\ No newline at end of file' });
      }
    }
    const hs = (s0: number, len: number) => (len === 1 ? `${s0}` : `${s0},${len}`);
    f.hunks.push({
      header: `@@ -${hs(oLines === 0 ? oStart : oStart, oLines)} +${hs(nStart, nLines)} @@`,
      old_start: oStart,
      old_lines: oLines,
      new_start: nStart,
      new_lines: nLines,
      lines,
    });
  }
  return f;
}

function treeDiff(oldF: Files, newF: Files, context: number, ws: boolean, only?: string): DFile[] {
  const paths = [...new Set([...Object.keys(oldF), ...Object.keys(newF)])].filter((p) => !only || p === only).sort();
  const out: DFile[] = [];
  for (const p of paths) {
    const d = fileDiff(p, oldF[p], newF[p], context, ws);
    if (d) out.push(d);
  }
  return out;
}

// ---- 套用 patch（stage-patch）：嚴格檢查位置與行數，與 git apply 一樣不容忍位移 ----

function unq(s: string): string {
  s = s.replace(/\t.*$/, '');
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      s = JSON.parse(s.replace(/\\([0-7]{3})/g, (_m, o: string) => `\\u00${parseInt(o, 8).toString(16).padStart(2, '0')}`)) as string;
    } catch {
      s = s.slice(1, -1);
    }
  }
  return s.replace(/^[ab]\//, '');
}

function applyPatch(files: Files, patch: string, reverse: boolean) {
  if (patch.length > 4 << 20) throw new ApiErr(413, 'too_large', 'patch 太大');
  const sections = patch.split(/^(?=diff --git )/m).filter((s) => s.startsWith('diff --git '));
  if (!sections.length) throw new ApiErr(400, 'bad_request', '不是有效的 patch');
  for (const sec of sections) {
    const lines = sec.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    let isNew = false;
    let isDel = false;
    let from = '';
    let to = '';
    let path = '';
    let i = 1;
    for (; i < lines.length && !lines[i].startsWith('@@'); i++) {
      const l = lines[i];
      if (l.startsWith('new file mode')) isNew = true;
      else if (l.startsWith('deleted file mode')) isDel = true;
      else if (l.startsWith('rename from ')) from = unq(`a/${l.slice(12)}`);
      else if (l.startsWith('rename to ')) to = unq(`b/${l.slice(10)}`);
      else if (l.startsWith('+++ ') && !l.startsWith('+++ /dev/null')) path = unq(l.slice(4));
      else if (l.startsWith('--- ') && !l.startsWith('--- /dev/null') && !path) path = unq(l.slice(4));
    }
    if (reverse) [isNew, isDel] = [isDel, isNew];
    if (reverse) [from, to] = [to, from];
    const source = from || path;
    const target = to || path;
    if (!target) throw new ApiErr(400, 'bad_request', 'patch 沒有路徑');
    if (target.includes('..') || target.startsWith('/')) throw new ApiErr(400, 'bad_request', 'patch 路徑不合法');
    if (isNew && files[target] !== undefined) throw new ApiErr(422, 'git_failed', `error: ${target}: already exists in index`);
    if (!isNew && files[source] === undefined) throw new ApiErr(422, 'git_failed', `error: ${source}: does not exist in index`);
    const orig = splitLines(isNew ? '' : (files[source] as string));
    const out: Line[] = [];
    let cursor = 0;
    for (; i < lines.length; ) {
      const hm = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]);
      if (!hm) throw new ApiErr(400, 'bad_request', `無法解析 hunk：${lines[i]}`);
      i++;
      let os = Number(hm[1]);
      let ol = hm[2] === undefined ? 1 : Number(hm[2]);
      let nl = hm[4] === undefined ? 1 : Number(hm[4]);
      const body: string[] = [];
      for (; i < lines.length && !lines[i].startsWith('@@'); i++) body.push(lines[i]);
      if (reverse) {
        [ol, nl] = [nl, ol];
        os = Number(hm[3]);
        for (let k = 0; k < body.length; k++) {
          if (body[k][0] === '+') body[k] = `-${body[k].slice(1)}`;
          else if (body[k][0] === '-') body[k] = `+${body[k].slice(1)}`;
        }
      }
      const idx = ol > 0 ? os - 1 : os;
      if (idx < cursor || idx > orig.length) throw new ApiErr(422, 'git_failed', `error: patch failed: ${source}:${os}`);
      while (cursor < idx) out.push(orig[cursor++]);
      let oc = 0;
      let nc = 0;
      let prev: 'ctx' | 'add' | 'del' | '' = '';
      for (const l of body) {
        const c = l[0];
        const t = l.slice(1);
        if (c === ' ' || c === '-') {
          const o = orig[cursor];
          if (!o || o.t !== t) throw new ApiErr(422, 'git_failed', `error: patch failed: ${source}:${os}（內容不符）`);
          cursor++;
          oc++;
          if (c === ' ') {
            out.push({ ...o });
            nc++;
            prev = 'ctx';
          } else prev = 'del';
        } else if (c === '+') {
          out.push({ t, nl: true });
          nc++;
          prev = 'add';
        } else if (c === '\\') {
          if (prev === 'add' || prev === 'ctx') out[out.length - 1].nl = false;
          if (prev === 'del' || prev === 'ctx') {
            const o = orig[cursor - 1];
            if (o && o.nl) throw new ApiErr(422, 'git_failed', `error: patch failed: ${source}:${os}（檔尾換行不符）`);
          }
        } else if (l === '') {
          throw new ApiErr(400, 'bad_request', 'patch 含有空行（可能被截斷）');
        }
      }
      if (oc !== ol || nc !== nl) throw new ApiErr(422, 'git_failed', `error: corrupt patch at ${source}:${os}（hunk 行數與標頭不符）`);
    }
    while (cursor < orig.length) out.push(orig[cursor++]);
    // 上下文行若在 patch 中標示為檔尾無換行而原檔有換行（或相反）會在上面檢查；這裡只組出結果
    const result = out.map((l) => l.t + (l.nl ? '\n' : '')).join('');
    if (isDel) {
      if (result !== '') throw new ApiErr(422, 'git_failed', `error: ${target}: 刪除的檔案內容不符`);
      delete files[source];
    } else {
      if (from && source !== target) delete files[source];
      files[target] = result;
    }
  }
}

// ---- 假資料 ----

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG = Buffer.from(PNG_B64, 'base64').toString('latin1');
const PDF = '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n\u0000';
const BIN_EXT = new Set(['png', 'pdf', 'bin']);
const extOf = (p: string) => p.slice(p.lastIndexOf('.') + 1).toLowerCase();

function mainC(variant: number): string {
  const body = [
    '#include <stdio.h>',
    '#include "util.h"',
    '',
    '// LED blink demo',
    `static int period = ${variant >= 2 ? 250 : 500};`,
    '',
    'int main(void) {',
    '    init_board();',
    '    for (;;) {',
    '        led_on();',
    '        delay_ms(period);',
    '        led_off();',
    '        delay_ms(period);',
    '    }',
    '    return 0;',
    '}',
    '',
  ];
  for (let i = 0; i < 18; i++) body.push(`// filler line ${i + 1}`);
  body.push('', 'void report(void) {', '    printf("done\\n");', '}', '');
  return body.join('\n');
}

function buildDemo() {
  const r = newRepo('user:/projects/demo');
  r.remotes = [{ name: 'origin', url: 'https://github.com/example/demo.git' }];
  let t = Date.UTC(2026, 0, 5, 9, 0, 0);
  const tick = () => (t += 7 * 3600_000);
  const A = AUTHORS;
  const base: Files = { 'README.md': '# Demo\n\nBlink demo project.\n', 'src/main.c': mainC(0), 'src/util.c': 'void delay_ms(int ms) {}\n', 'docs/notes.txt': 'line one\nline two\nline three\n', '.gitignore': '*.o\nbuild/\n', 'eol.txt': 'a\nb' };
  const c1 = addCommit(r, [], 'Initial commit', base, { author: A[0], time: tick() });
  const c2 = addCommit(r, [c1.sha], 'Add blink loop', { ...base, 'src/main.c': mainC(1) }, { author: A[1], time: tick() });
  r.tags.set('v0.9', { sha: c2.sha, annotated: false, time: c2.time });
  const c3 = addCommit(r, [c2.sha], 'Add util helpers', { ...c2.files, 'src/util.c': 'void delay_ms(int ms) {}\nvoid led_on(void) {}\nvoid led_off(void) {}\n' }, { author: A[0], time: tick() });
  const f1 = addCommit(r, [c3.sha], 'Blink: use timer', { ...c3.files, 'src/util.c': `${c3.files?.['src/util.c']}void timer_init(void) {}\n` }, { author: A[2], time: tick() });
  const f2 = addCommit(r, [f1.sha], 'Blink: tune period', { ...f1.files, 'src/main.c': mainC(2) }, { author: A[2], time: tick() });
  const c4 = addCommit(r, [c3.sha], 'Update docs', { ...c3.files, 'docs/notes.txt': 'line one\nline TWO (main)\nline three\n' }, { author: A[3], time: tick() });
  const c5 = addCommit(r, [c4.sha, f2.sha], "Merge branch 'feature/blink'", { ...c4.files, 'src/util.c': f1.files?.['src/util.c'] as string, 'src/main.c': mainC(2) }, { author: A[0], time: tick() });
  r.tags.set('v1.0', { sha: c5.sha, annotated: true, message: 'Release 1.0\n\n第一個正式版本。', time: c5.time });
  const c6 = addCommit(r, [c5.sha], 'Add logo and manual', { ...c5.files, 'logo.png': PNG, 'manual.pdf': PDF, 'large.txt': Array.from({ length: 260000 }, (_, i) => `line ${i}`).join('\n') + '\n' }, { author: A[1], time: tick() });
  const d1 = addCommit(r, [c6.sha], 'Dev: rewrite notes', { ...c6.files, 'docs/notes.txt': 'line one\nline TWO (dev)\nline three\n' }, { author: A[2], time: tick() });
  const evil = '<img src=x onerror=window.__xss=1>';
  const c7 = addCommit(r, [c6.sha], `README: ${evil} <b>bold</b> test`, { ...c6.files, [`evil${evil}.txt`]: '<script>window.__xss=2</script>\n', 'README.md': `# Demo ${evil}\n\nBlink demo project.\n` }, { author: A[3], time: tick(), body: `Body with <script>window.__xss=3</script> and ${evil}\n\n- item` });
  r.tags.set('v1.1', { sha: c7.sha, annotated: false, time: c7.time });
  r.branches.set('main', c7.sha);
  r.branches.set('feature/blink', f2.sha);
  r.branches.set('dev', d1.sha);
  r.remoteBranches.set('origin/main', c5.sha);
  r.head = { branch: 'main', sha: c7.sha };
  checkoutTree(r, c7.sha);
  r.work['src/main.c'] = mainC(2).replace('int main(void) {', 'int main(int argc, char **argv) {').replace('// filler line 15', '// filler line 15 (edited)').replace('static int period = 250;', 'static int period = 100;');
  r.work['eol.txt'] = 'a\nb\nc\n';
  r.work['notes.md'] = 'untracked 1\nuntracked 2\nuntracked 3\n';
  r.work['docs/notes.txt'] = 'line one\nline TWO (main)\nline three\nline four\n';
  r.ignore = '*.o\nbuild/\n';
}

function buildConflict() {
  const r = newRepo('user:/projects/conflict');
  let t = Date.UTC(2026, 1, 1, 9, 0, 0);
  const tick = () => (t += 3600_000);
  const baseTxt = 'header\nalpha\nbeta\ngamma\ndelta\nepsilon\nzeta\neta\ntheta\nend\n';
  const c1 = addCommit(r, [], 'base', { 'app.txt': baseTxt, 'other.txt': 'x\n' }, { time: tick() });
  const oursTxt = baseTxt.replace('beta', 'beta-main').replace('theta', 'theta-main');
  const theirsTxt = baseTxt.replace('beta', 'beta-topic').replace('delta', 'delta-topic');
  const c2 = addCommit(r, [c1.sha], 'main change', { 'app.txt': oursTxt, 'other.txt': 'x\n' }, { time: tick() });
  const t1 = addCommit(r, [c1.sha], 'topic change', { 'app.txt': theirsTxt, 'other.txt': 'x\ny\n' }, { time: tick() });
  r.branches.set('main', c2.sha);
  r.branches.set('topic', t1.sha);
  r.head = { branch: 'main', sha: c2.sha };
  checkoutTree(r, c2.sha);
  r.state = 'merge';
  r.mergeHead = t1.sha;
  r.conflicts['app.txt'] = { base: baseTxt, ours: oursTxt, theirs: theirsTxt };
  r.work['app.txt'] = conflictMarkers(baseTxt, oursTxt, theirsTxt);
  r.work['other.txt'] = 'x\ny\n';
  r.index['other.txt'] = 'x\ny\n';
}

function conflictMarkers(_base: string, ours: string, theirs: string): string {
  return `<<<<<<< HEAD\n${ours}=======\n${theirs}>>>>>>> topic\n`;
}

function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** 一萬個 commit 的合成歷史：主線加上許多短命分支與合併，以及少數沒有合併的長期分支。 */
function buildBig(n = 10000) {
  const r = newRepo('user:/projects/big', 'big');
  const rnd = mulberry(42);
  const words = ['fix', 'add', 'update', 'refactor', 'remove', 'tune', 'improve', 'rename', 'document', 'test'];
  const things = ['parser', 'driver', 'config', 'cache', 'logger', 'router', 'timer', 'scheduler', 'allocator', 'UI'];
  let t = Date.UTC(2024, 0, 1);
  const created: Commit[] = [];
  const mk = (parents: string[], subject: string): Commit => {
    t += 60_000 + Math.floor(rnd() * 3600_000);
    const author = AUTHORS[Math.floor(rnd() * AUTHORS.length)];
    const sha = sha1(`big|${created.length}|${parents.join(',')}|${subject}`);
    const c: Commit = { sha, parents, author, time: t, subject, body: String(created.length) };
    created.push(c);
    r.commits.set(sha, c);
    return c;
  };
  const subject = () => `${words[Math.floor(rnd() * words.length)]} ${things[Math.floor(rnd() * things.length)]} #${Math.floor(rnd() * 900) + 100}`;
  let main = mk([], 'Initial commit');
  let branchNo = 0;
  const open: [string, string][] = [];
  while (created.length < n) {
    if (created.length > 50 && rnd() < 0.12) {
      const forkFrom = created[created.length - 1 - Math.floor(rnd() * 5)];
      let tip = forkFrom;
      const len = 2 + Math.floor(rnd() * 6);
      for (let j = 0; j < len && created.length < n - 1; j++) tip = mk([tip.sha], subject());
      if (rnd() < 0.88 || open.length >= 12) main = mk([main.sha, tip.sha], `Merge branch 'topic-${++branchNo}'`);
      else open.push([`feature/long-${++branchNo}`, tip.sha]);
    } else main = mk([main.sha], subject());
  }
  r.order = created.map((c) => c.sha).reverse();
  r.branches.set('main', main.sha);
  for (const [name, sha] of open) r.branches.set(name, sha);
  for (let i = 1000, k = 1; i < created.length; i += 1000, k++) r.tags.set(`v${k}.0`, { sha: created[i].sha, annotated: k % 2 === 0, message: `Release ${k}.0`, time: created[i].time });
  r.head = { branch: 'main', sha: main.sha };
  r.index = { ...treeOf(r, main.sha) };
  r.work = { ...r.index };
  r.remotes = [{ name: 'origin', url: 'https://example.com/big.git' }];
}

function buildMisc() {
  const u = newRepo('user:/projects/unsafe', 'unsafe');
  u.head = { branch: 'main', sha: '' };
  newRepo('user:/projects/plain', 'plain');
}

buildDemo();
buildConflict();
buildBig();
buildMisc();

function makeSyncRepo(dest: string, url: string): Repo {
  const r = newRepo(dest);
  r.remotes = [{ name: 'origin', url }];
  let t = now() - 5 * 86400_000;
  const tick = () => (t += 3600_000);
  const c1 = addCommit(r, [], 'Initial commit', { 'README.md': '# Upstream\n' }, { time: tick() });
  const c2 = addCommit(r, [c1.sha], 'Add core module', { 'README.md': '# Upstream\n', 'core.c': 'int core(void) { return 1; }\n' }, { time: tick() });
  r.tags.set('v0.1', { sha: c2.sha, annotated: false, time: c2.time });
  r.branches.set('main', c2.sha);
  r.remoteBranches.set('origin/main', c2.sha);
  r.head = { branch: 'main', sha: c2.sha };
  checkoutTree(r, c2.sha);
  return r;
}

// ---- 事件通道（最小的 WebSocket）與背景任務 ----

const sockets = new Set<{ write(b: unknown): void; destroyed?: boolean }>();

function wsFrame(text: string): unknown {
  const payload = Buffer.from(text);
  const len = payload.length;
  let header: unknown;
  if (len < 126) header = Buffer.from([0x81, len]);
  else if (len < 65536) {
    header = Buffer.alloc(4);
    (header as { [i: number]: number })[0] = 0x81;
    (header as { [i: number]: number })[1] = 126;
    (header as { writeUInt16BE(v: number, o: number): void }).writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    (header as { [i: number]: number })[0] = 0x81;
    (header as { [i: number]: number })[1] = 127;
    (header as { writeUInt32BE(v: number, o: number): void }).writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

function broadcast(msg: unknown) {
  const f = wsFrame(JSON.stringify(msg));
  for (const s of sockets) {
    if (s.destroyed) sockets.delete(s);
    else s.write(f);
  }
}

interface Job {
  id: string;
  type: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
  progress: number;
  message?: string;
  result?: unknown;
  error?: string;
}

const jobs = new Map<string, Job>();

function emitJob(j: Job) {
  broadcast({ type: 'job', job: { ...j } });
}

/** 以假進度推進一個背景任務（約 1.2 秒），最後 succeed（或失敗）。 */
function startJob(type: string, result: () => unknown, o: { fail?: string; steps?: string[] } = {}): string {
  const id = `job-${randomBytes(4).toString('hex')}`;
  const j: Job = { id, type, state: 'queued', progress: 0 };
  jobs.set(id, j);
  const steps = o.steps ?? ['連線中', '接收物件', '解析差異', '更新參照'];
  let k = 0;
  emitJob(j);
  const timer = setInterval(() => {
    if (j.state === 'canceled') {
      clearInterval(timer);
      return;
    }
    if (k < steps.length) {
      j.state = 'running';
      j.progress = (k + 1) / (steps.length + 1);
      j.message = steps[k++];
      emitJob(j);
      return;
    }
    clearInterval(timer);
    if (o.fail) {
      j.state = 'failed';
      j.error = o.fail;
    } else {
      try {
        j.result = result();
        j.state = 'succeeded';
        j.progress = 1;
      } catch (e) {
        j.state = 'failed';
        j.error = e instanceof Error ? e.message : String(e);
      }
    }
    emitJob(j);
  }, 300);
  return id;
}

// ---- 同步 ----

interface Sync {
  id: string;
  name: string;
  url: string;
  dest: string;
  mode: 'mirror' | 'track';
  branch?: string;
  interval_seconds: number;
  credential_id?: string;
  auto_pull: boolean;
  webhook: boolean;
  paused: boolean;
  state: 'cloning' | 'idle' | 'syncing' | 'error' | 'diverged';
  last_checked?: string;
  last_synced?: string;
  last_error?: string;
  head?: string;
  remote_head?: string;
  ahead: number;
  behind: number;
  created: string;
  history: { time: string; trigger: string; old_head?: string; new_head?: string; new_commits?: number; result: string; message?: string }[];
  counter: number;
  timer?: unknown;
}

const syncs = new Map<string, Sync>();

const publicSync = (s: Sync) => {
  const { history: _h, counter: _c, timer: _t, ...rest } = s;
  void _h;
  void _c;
  void _t;
  return rest;
};

function emitSync(s: Sync, extra: Record<string, unknown> = {}) {
  broadcast({ type: 'git.sync', sync: { id: s.id, name: s.name, state: s.state, ...extra } });
}

function scheduleNewCommit(s: Sync, ms: number) {
  s.timer = setTimeout(() => {
    if (!syncs.has(s.id)) return;
    if (!s.paused && s.state === 'idle') receiveNewCommit(s, 'poll');
    scheduleNewCommit(s, 25000);
  }, ms);
}

/** 模擬遠端出現了新 commit（並偶爾有新標籤），同步後推送 git.sync 事件。 */
function receiveNewCommit(s: Sync, trigger: string) {
  const r = repos.get(s.dest);
  if (!r) return;
  const old = r.head.sha;
  s.state = 'syncing';
  emitSync(s);
  setTimeout(() => {
    s.counter++;
    const files = { ...treeOf(r, old), 'CHANGELOG.md': `# Changelog\n\n${Array.from({ length: s.counter }, (_, i) => `- change ${i + 1}`).join('\n')}\n` };
    const c = addCommit(r, [old], `Upstream change #${s.counter}`, files, { author: AUTHORS[s.counter % AUTHORS.length] });
    r.branches.set(r.head.branch ?? 'main', c.sha);
    r.remoteBranches.set(`origin/${r.head.branch ?? 'main'}`, c.sha);
    r.head.sha = c.sha;
    if (s.counter % 2 === 0) r.tags.set(`v0.${s.counter + 1}`, { sha: c.sha, annotated: false, time: c.time });
    checkoutTree(r, c.sha);
    s.head = c.sha;
    s.remote_head = c.sha;
    s.state = 'idle';
    s.last_checked = iso(now());
    s.last_synced = s.last_checked;
    s.history.unshift({ time: s.last_checked, trigger, old_head: old, new_head: c.sha, new_commits: 1, result: 'updated' });
    emitSync(s, { old_head: old, new_head: c.sha, new_commits: 1 });
  }, 700);
}

// ---- 其他假資料 ----

interface Cred {
  id: string;
  label: string;
  kind: 'https-token' | 'ssh-key';
  host?: string;
  username?: string;
  fingerprint?: string;
  public_key?: string;
  created: string;
}

const creds: Cred[] = [{ id: 'cred-1', label: 'GitHub token', kind: 'https-token', host: 'github.com', username: 'x-access-token', created: iso(now() - 86400_000) }];
let identity = { name: 'Mock User', email: 'mock@webos.local' };

// ---- API ----

type Q = Record<string, string>;
type Body = Record<string, unknown>;

interface Out {
  status?: number;
  json?: unknown;
  raw?: { type: string; data: unknown; headers?: Record<string, string> };
}

const bad = (m: string) => new ApiErr(400, 'bad_request', m);
const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || v === '') throw bad(`缺少 ${name}`);
  return v;
};
const strs = (v: unknown, name: string): string[] => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw bad(`${name} 必須是字串陣列`);
  return v as string[];
};

function getRepo(path: string | undefined): Repo {
  if (!path) throw bad('缺少 repo');
  const r = repos.get(path);
  if (!r) throw new ApiErr(404, 'not_found', `找不到資料夾 ${path}`);
  if (r.kind === 'unsafe') throw new ApiErr(409, 'unsafe_repo', 'repo 含有不安全的設定', { file: '.git/config', key: 'core.fsmonitor', value: '/home/evil/run.sh', reason: '會在 git 執行時啟動 repo 內指定的程式' });
  if (r.kind === 'plain') throw new ApiErr(409, 'not_a_repo', '這個資料夾不是 Git repo');
  return r;
}

const NONE = '.';

function status(r: Repo) {
  const head = headTree(r);
  const paths = [...new Set([...Object.keys(head), ...Object.keys(r.index), ...Object.keys(r.work)])].sort();
  const ignored = r.ignore.split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#'));
  const isIgnored = (p: string) => ignored.some((g) => (g.endsWith('/') ? p.startsWith(g) : g.startsWith('*') ? p.endsWith(g.slice(1)) : p === g));
  const files: { path: string; orig_path?: string; index: string; worktree: string; conflicted: boolean }[] = [];
  for (const p of paths) {
    if (r.conflicts[p]) {
      files.push({ path: p, index: 'U', worktree: 'U', conflicted: true });
      continue;
    }
    const h = head[p];
    const i = r.index[p];
    const w = r.work[p];
    if (i === undefined && w !== undefined && h === undefined) {
      if (!isIgnored(p)) files.push({ path: p, index: '?', worktree: '?', conflicted: false });
      continue;
    }
    const ic = h === undefined ? (i === undefined ? NONE : 'A') : i === undefined ? 'D' : h !== i ? 'M' : NONE;
    const wc = i === undefined ? (w === undefined ? NONE : '?') : w === undefined ? 'D' : i !== w ? 'M' : NONE;
    if (ic !== NONE || wc !== NONE) files.push({ path: p, index: ic, worktree: wc, conflicted: false });
  }
  const upstream = r.head.branch && r.remoteBranches.has(`origin/${r.head.branch}`) ? `origin/${r.head.branch}` : undefined;
  const counts = upstream ? aheadBehind(r, r.head.sha, r.remoteBranches.get(upstream) as string) : { ahead: 0, behind: 0 };
  return { branch: r.head.branch ?? '', head: r.head.sha, detached: r.head.branch === null, upstream, ahead: counts.ahead, behind: counts.behind, state: r.state, files };
}

function aheadBehind(r: Repo, a: string, b: string) {
  if (r.kind === 'big') return { ahead: 0, behind: 0 };
  const ra = reachable(r, a);
  const rb = reachable(r, b);
  return { ahead: [...ra].filter((x) => !rb.has(x)).length, behind: [...rb].filter((x) => !ra.has(x)).length };
}

function refsOf(r: Repo) {
  return {
    head: r.head.sha,
    branches: [...r.branches].map(([name, sha]) => {
      const up = r.remoteBranches.has(`origin/${name}`) ? `origin/${name}` : undefined;
      const ab = up ? aheadBehind(r, sha, r.remoteBranches.get(up) as string) : { ahead: 0, behind: 0 };
      const c = r.commits.get(sha);
      return { name, sha, upstream: up, ahead: ab.ahead, behind: ab.behind, current: r.head.branch === name, subject: c?.subject, time: c ? iso(c.time) : undefined };
    }),
    remote_branches: [...r.remoteBranches].map(([name, sha]) => ({ name, sha })),
    tags: [...r.tags].map(([name, t]) => ({ name, sha: t.sha, target: t.sha, annotated: t.annotated, message: t.message, tagger: t.annotated ? identity.name : undefined, time: iso(t.time) })),
    stashes: r.stashes.map((s, index) => ({ index, message: s.message, time: iso(s.time) })),
  };
}

function rowsFor(r: Repo, q: Q): GraphRow[] {
  const key = JSON.stringify([q.all, q.rev, q.author, q.grep, q.pickaxe, q.path]);
  const hit = r.lanes.get(key);
  if (hit) return hit;
  let shas = r.order;
  if (q.all !== '1') {
    const start = q.rev ? resolveRev(r, q.rev).sha : r.head.sha;
    if (!start) shas = [];
    else {
      const set = reachable(r, start);
      shas = shas.filter((s) => set.has(s));
    }
  }
  const g = q.grep?.toLowerCase();
  const au = q.author?.toLowerCase();
  if (g) shas = shas.filter((s) => `${r.commits.get(s)?.subject}\n${r.commits.get(s)?.body}`.toLowerCase().includes(g));
  if (au) shas = shas.filter((s) => `${r.commits.get(s)?.author.name} ${r.commits.get(s)?.author.email}`.toLowerCase().includes(au));
  if (q.pickaxe) shas = shas.filter((s) => pickaxeHit(r, s, q.pickaxe as string));
  if (q.path) shas = shas.filter((s) => touches(r, s, q.path as string));
  const rows = buildRows(r, shas);
  r.lanes.set(key, rows);
  return rows;
}

function touches(r: Repo, sha: string, path: string): boolean {
  const c = r.commits.get(sha) as Commit;
  const p = c.parents[0];
  return treeOf(r, sha)[path] !== (p ? treeOf(r, p)[path] : undefined);
}

function pickaxeHit(r: Repo, sha: string, needle: string): boolean {
  const c = r.commits.get(sha) as Commit;
  const a = c.parents[0] ? treeOf(r, c.parents[0]) : {};
  const b = treeOf(r, sha);
  const count = (s: string | undefined) => (s ? s.split(needle).length - 1 : 0);
  return Object.keys({ ...a, ...b }).some((p) => count(a[p]) !== count(b[p]));
}

function commitDetail(r: Repo, rev: string) {
  const { sha } = resolveRev(r, rev);
  const c = r.commits.get(sha) as Commit;
  const parentTree = c.parents[0] ? treeOf(r, c.parents[0]) : {};
  const files = treeDiff(parentTree, treeOf(r, sha), 3, false);
  const labels = refLabelsFor(r).get(sha) ?? [];
  const person = { name: c.author.name, email: c.author.email, time: iso(c.time) };
  return {
    sha,
    parents: c.parents,
    author: person,
    committer: { ...person, name: c.author.name },
    message: c.body ? `${c.subject}\n\n${c.body}` : c.subject,
    refs: labels,
    files: files.map((f) => ({ path: f.path, status: f.status, additions: f.additions, deletions: f.deletions, binary: f.binary })),
    stats: { files: files.length, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) },
  };
}

function diffEndpoint(r: Repo, q: Q) {
  const context = q.context ? Number(q.context) : 3;
  const ws = q.ignore_ws === '1';
  const conflicted = new Set(Object.keys(r.conflicts));
  const drop = (f: Files) => Object.fromEntries(Object.entries(f).filter(([k]) => !conflicted.has(k)));
  let a: Files;
  let b: Files;
  switch (q.mode) {
    case 'worktree':
      a = drop(r.index);
      b = drop(Object.fromEntries(Object.entries(r.work).filter(([k]) => k in r.index)));
      break;
    case 'staged':
      a = drop(headTree(r));
      b = drop(r.index);
      break;
    case 'commit': {
      const { sha } = resolveRev(r, str(q.rev, 'rev'));
      const p = r.commits.get(sha)?.parents[0];
      a = p ? treeOf(r, p) : {};
      b = treeOf(r, sha);
      break;
    }
    case 'range':
      a = treeOf(r, resolveRev(r, str(q.base, 'base')).sha);
      b = treeOf(r, resolveRev(r, str(q.rev ?? 'HEAD', 'rev')).sha);
      break;
    default:
      throw bad('mode 不合法');
  }
  const files = treeDiff(a, b, context, ws, q.path);
  const total = files.reduce((n, f) => n + f.hunks.reduce((m, h) => m + h.lines.length, 0), 0);
  if (total <= 30000) return { files, truncated: false };
  // 太大時只保留小檔案的內容（與真正的後端一樣標示 truncated）
  return { files: files.map((f) => (f.hunks.reduce((m, h) => m + h.lines.length, 0) > 3000 ? { ...f, hunks: [] } : f)), truncated: true };
}

function treeEntries(r: Repo, rev: string, path: string) {
  const { sha } = resolveRev(r, rev || 'HEAD');
  const files = treeOf(r, sha);
  const prefix = path ? `${path.replace(/\/+$/, '')}/` : '';
  const dirs = new Set<string>();
  const entries: { name: string; type: string; mode: string; size?: number; sha: string }[] = [];
  let any = false;
  for (const [p, content] of Object.entries(files)) {
    if (!p.startsWith(prefix)) continue;
    any = true;
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash >= 0) {
      const d = rest.slice(0, slash);
      if (!dirs.has(d)) {
        dirs.add(d);
        entries.push({ name: d, type: 'tree', mode: '040000', sha: sha1(`${prefix}${d}`) });
      }
    } else entries.push({ name: rest, type: 'blob', mode: '100644', size: content.length, sha: sha1(content) });
  }
  if (!any && path) {
    if (files[path] !== undefined) throw bad('這是檔案，不是資料夾');
    throw new ApiErr(404, 'not_found', `路徑「${path}」不存在`);
  }
  return { rev_sha: sha, path, entries };
}

function blame(r: Repo, rev: string, path: string) {
  const start = resolveRev(r, rev || 'HEAD').sha;
  const content = treeOf(r, start)[path];
  if (content === undefined) throw new ApiErr(404, 'not_found', `路徑「${path}」不存在`);
  const lines = splitLines(content);
  const attr: (string | undefined)[] = lines.map(() => undefined);
  let map: (number | undefined)[] = lines.map((_, i) => i);
  let cur = start;
  for (let depth = 0; depth < 400 && map.some((x) => x !== undefined); depth++) {
    const c = r.commits.get(cur) as Commit;
    const p = c.parents[0];
    const curLines = splitLines(treeOf(r, cur)[path] ?? '');
    const prevLines = p ? splitLines(treeOf(r, p)[path] ?? '') : [];
    const c2p = new Map<number, number>();
    for (const op of lineOps(prevLines, curLines, false)) if (op.k === 'ctx') c2p.set(op.b as number, op.a as number);
    map = map.map((m, k) => {
      if (m === undefined) return undefined;
      const pi = c2p.get(m);
      if (pi === undefined) {
        attr[k] = cur;
        return undefined;
      }
      return pi;
    });
    if (!p) break;
    cur = p;
  }
  const commits: Record<string, { author: string; time: string; subject: string }> = {};
  const out = lines.map((l, i) => {
    const sha = attr[i] ?? cur;
    const c = r.commits.get(sha) as Commit;
    commits[sha] = { author: c.author.name, time: iso(c.time), subject: c.subject };
    return { n: i + 1, sha, author: c.author.name, time: iso(c.time), subject: c.subject, text: l.t };
  });
  return { lines: out, commits };
}

function search(r: Repo, q: Q) {
  const needle = str(q.q, 'q');
  const limit = Math.min(Number(q.limit ?? 100), 500);
  const results: { sha: string; subject: string; author: string; time: string; path?: string; line?: number; text?: string }[] = [];
  const low = needle.toLowerCase();
  const info = (sha: string) => {
    const c = r.commits.get(sha) as Commit;
    return { sha, subject: c.subject, author: c.author.name, time: iso(c.time) };
  };
  if (q.type === 'content') {
    const sha = resolveRev(r, q.rev || 'HEAD').sha;
    for (const [p, content] of Object.entries(treeOf(r, sha))) {
      if (content.includes('\u0000')) continue;
      content.split('\n').forEach((t, i) => results.length < limit && t.toLowerCase().includes(low) && results.push({ ...info(sha), path: p, line: i + 1, text: t }));
    }
    return { results };
  }
  const start = q.rev ? resolveRev(r, q.rev).sha : r.head.sha;
  const set = start ? reachable(r, start) : new Set<string>();
  for (const sha of r.order) {
    if (results.length >= limit) break;
    if (!set.has(sha)) continue;
    const c = r.commits.get(sha) as Commit;
    const hit = q.type === 'author' ? `${c.author.name} ${c.author.email}`.toLowerCase().includes(low) : q.type === 'pickaxe' ? pickaxeHit(r, sha, needle) : `${c.subject}\n${c.body}`.toLowerCase().includes(low);
    if (hit) results.push(info(sha));
  }
  return { results };
}

// ---- 變更操作 ----

const trackedDirty = (r: Repo) => {
  const head = headTree(r);
  return Object.keys({ ...head, ...r.index }).some((p) => (head[p] !== undefined || r.index[p] !== undefined) && (r.work[p] !== head[p] || r.index[p] !== head[p]));
};

function switchTo(r: Repo, sha: string, branch: string | null) {
  const untracked = Object.fromEntries(Object.entries(r.work).filter(([p]) => !(p in r.index) && !(p in headTree(r))));
  r.head = { branch, sha };
  const t = treeOf(r, sha);
  r.index = { ...t };
  r.work = { ...t, ...untracked };
}

function mergeBase(r: Repo, a: string, b: string): string | undefined {
  const anc = reachable(r, a);
  const queue = [b];
  const seen = new Set<string>();
  while (queue.length) {
    const s = queue.shift() as string;
    if (seen.has(s)) continue;
    seen.add(s);
    if (anc.has(s)) return s;
    queue.push(...(r.commits.get(s)?.parents ?? []));
  }
  return undefined;
}

function moveBranch(r: Repo, sha: string) {
  if (r.head.branch) r.branches.set(r.head.branch, sha);
  r.head.sha = sha;
}

function doMerge(r: Repo, rev: string, mode: string, message: string | undefined) {
  if (r.state) throw bad('已有進行中的操作，請先繼續或中止');
  if (trackedDirty(r)) throw new ApiErr(409, 'dirty', '工作目錄有未提交的變更，合併會覆蓋它們', { files: Object.keys(status(r).files) });
  const target = resolveRev(r, rev).sha;
  if (target === r.head.sha || reachable(r, r.head.sha).has(target)) return;
  if (reachable(r, target).has(r.head.sha) && mode !== 'no-ff') {
    switchTo(r, target, r.head.branch);
    if (r.head.branch) r.branches.set(r.head.branch, target);
    return;
  }
  if (mode === 'ff-only') throw new ApiErr(422, 'git_failed', 'Not possible to fast-forward, aborting.', { stderr: 'fatal: Not possible to fast-forward, aborting.' });
  const base = mergeBase(r, r.head.sha, target);
  const baseT = base ? treeOf(r, base) : {};
  const ours = headTree(r);
  const theirs = treeOf(r, target);
  const merged: Files = {};
  const conflicts: Record<string, { base?: string; ours: string; theirs: string }> = {};
  for (const p of new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(baseT)])) {
    const o = ours[p];
    const t = theirs[p];
    const b = baseT[p];
    const v = o === t ? o : o === b ? t : t === b ? o : null;
    if (v === null) {
      conflicts[p] = { base: b, ours: o ?? '', theirs: t ?? '' };
      merged[p] = o ?? '';
    } else if (v !== undefined) merged[p] = v;
  }
  if (Object.keys(conflicts).length) {
    r.state = 'merge';
    r.mergeHead = target;
    r.conflicts = conflicts;
    r.index = { ...merged };
    r.work = { ...merged };
    for (const [p, c] of Object.entries(conflicts)) r.work[p] = conflictMarkers(c.base ?? '', c.ours, c.theirs);
    throw new ApiErr(409, 'conflict', '合併發生衝突', { files: Object.keys(conflicts) });
  }
  const c = addCommit(r, [r.head.sha, target], message || `Merge ${rev}`, merged, { author: { name: identity.name, email: identity.email } });
  moveBranch(r, c.sha);
  switchTo(r, c.sha, r.head.branch);
}

function doCommit(r: Repo, body: Body) {
  const amend = body.amend === true;
  let message = typeof body.message === 'string' ? body.message.trim() : '';
  if (body.sign_off === true) message += `\n\nSigned-off-by: ${identity.name} <${identity.email}>`;
  if (Object.keys(r.conflicts).length) throw new ApiErr(409, 'conflict', '還有未解決的衝突', { files: Object.keys(r.conflicts) });
  const head = headTree(r);
  const changed = Object.keys({ ...head, ...r.index }).some((p) => head[p] !== r.index[p]);
  if (!changed && !amend && !r.state) throw new ApiErr(422, 'git_failed', 'nothing to commit', { stderr: 'nothing to commit, working tree clean' });
  if (!message && !amend) throw bad('缺少提交訊息');
  const [subject, ...rest] = (message || (r.commits.get(r.head.sha)?.subject ?? '')).split('\n');
  const old = r.commits.get(r.head.sha);
  const parents = amend && old ? old.parents : [...(r.head.sha ? [r.head.sha] : []), ...(r.state === 'merge' && r.mergeHead ? [r.mergeHead] : [])];
  const c = addCommit(r, parents, subject, { ...r.index }, { author: { name: identity.name, email: identity.email }, body: rest.join('\n').trim() });
  if (amend && old) {
    r.order = r.order.filter((s) => s !== old.sha);
    r.commits.delete(old.sha);
  }
  if (!r.head.branch && !r.head.sha) r.head.branch = 'main';
  moveBranch(r, c.sha);
  r.state = null;
  r.mergeHead = undefined;
  r.conflicts = {};
}

function applyCommitChange(r: Repo, sha: string, invert: boolean, label: string) {
  const c = r.commits.get(sha) as Commit;
  const parentT = c.parents[0] ? treeOf(r, c.parents[0]) : {};
  const t = treeOf(r, sha);
  const [from, to] = invert ? [t, parentT] : [parentT, t];
  for (const p of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (from[p] === to[p]) continue;
    if (to[p] === undefined) {
      delete r.index[p];
      delete r.work[p];
    } else {
      r.index[p] = to[p];
      r.work[p] = to[p];
    }
  }
  const n = addCommit(r, [r.head.sha], `${label} ${c.subject}`, { ...r.index }, { author: { name: identity.name, email: identity.email } });
  moveBranch(r, n.sha);
}

function mutate(r: Repo, path: string, body: Body) {
  r.lanes.clear();
  switch (path) {
    case 'stage':
      for (const p of strs(body.paths, 'paths')) {
        if (r.work[p] === undefined) delete r.index[p];
        else r.index[p] = r.work[p];
      }
      return {};
    case 'unstage':
      for (const p of strs(body.paths, 'paths')) {
        const h = headTree(r)[p];
        if (h === undefined) delete r.index[p];
        else r.index[p] = h;
      }
      return {};
    case 'discard':
      if (body.confirm !== true) throw bad('discard 需要 confirm:true');
      for (const p of strs(body.paths, 'paths')) {
        if (r.index[p] === undefined) delete r.work[p];
        else r.work[p] = r.index[p];
      }
      return {};
    case 'stage-patch': {
      const idx = { ...r.index };
      applyPatch(idx, str(body.patch, 'patch'), body.reverse === true);
      r.index = idx;
      return {};
    }
    case 'commit':
      doCommit(r, body);
      return {};
    case 'checkout': {
      const force = body.force === true;
      if (body.create === true) {
        const name = str(body.ref, 'ref');
        const start = resolveRev(r, typeof body.start === 'string' ? body.start : 'HEAD').sha;
        if (r.branches.has(name)) throw bad(`分支 ${name} 已存在`);
        r.branches.set(name, start);
        switchTo(r, start, name);
        return {};
      }
      let sha: string;
      let branch: string | null = null;
      if (typeof body.ref === 'string') {
        if (!r.branches.has(body.ref)) throw new ApiErr(404, 'not_found', `沒有分支 ${body.ref}`);
        sha = r.branches.get(body.ref) as string;
        branch = body.ref;
      } else if (typeof body.tag === 'string') sha = resolveRev(r, body.tag).sha;
      else sha = resolveRev(r, str(body.sha, 'sha')).sha;
      if (trackedDirty(r) && sha !== r.head.sha && !force) {
        const same = Object.keys({ ...treeOf(r, sha), ...headTree(r) }).every((p) => treeOf(r, sha)[p] === headTree(r)[p]);
        if (!same) throw new ApiErr(409, 'dirty', '工作目錄有會被覆寫的變更', { files: Object.keys(status(r).files) });
      }
      if (force) {
        r.index = { ...headTree(r) };
        r.work = { ...r.work, ...headTree(r) };
      }
      switchTo(r, sha, branch);
      return {};
    }
    case 'branch/create': {
      const name = str(body.name, 'name');
      if (r.branches.has(name)) throw bad(`分支 ${name} 已存在`);
      const start = resolveRev(r, typeof body.start === 'string' ? body.start : 'HEAD').sha;
      r.branches.set(name, start);
      if (body.checkout === true) switchTo(r, start, name);
      return {};
    }
    case 'branch/delete': {
      const name = str(body.name, 'name');
      if (r.head.branch === name) throw bad('不能刪除目前的分支');
      const sha = r.branches.get(name);
      if (!sha) throw new ApiErr(404, 'not_found', `沒有分支 ${name}`);
      if (body.force !== true && !reachable(r, r.head.sha).has(sha)) throw new ApiErr(422, 'git_failed', `error: The branch '${name}' is not fully merged.`, { stderr: `error: The branch '${name}' is not fully merged.` });
      r.branches.delete(name);
      return {};
    }
    case 'branch/rename': {
      const old = str(body.old, 'old');
      const n = str(body.new, 'new');
      const sha = r.branches.get(old);
      if (!sha) throw new ApiErr(404, 'not_found', `沒有分支 ${old}`);
      r.branches.delete(old);
      r.branches.set(n, sha);
      if (r.head.branch === old) r.head.branch = n;
      return {};
    }
    case 'tag/create': {
      const name = str(body.name, 'name');
      if (r.tags.has(name)) throw bad(`標籤 ${name} 已存在`);
      const sha = resolveRev(r, typeof body.rev === 'string' ? body.rev : 'HEAD').sha;
      const message = typeof body.message === 'string' && body.message ? body.message : undefined;
      r.tags.set(name, { sha, annotated: !!message, message, time: now() });
      return {};
    }
    case 'tag/delete':
      if (!r.tags.delete(str(body.name, 'name'))) throw new ApiErr(404, 'not_found', '沒有這個標籤');
      return {};
    case 'merge':
      doMerge(r, str(body.rev, 'rev'), typeof body.mode === 'string' ? body.mode : 'ff', typeof body.message === 'string' ? body.message : undefined);
      return {};
    case 'rebase':
      throw new ApiErr(422, 'git_failed', 'mock 伺服器沒有實作 rebase', { stderr: 'mock: rebase not implemented' });
    case 'cherry-pick':
      for (const rev of strs(body.revs, 'revs')) applyCommitChange(r, resolveRev(r, rev).sha, false, 'Cherry-pick:');
      return {};
    case 'revert':
      applyCommitChange(r, resolveRev(r, str(body.rev, 'rev')).sha, true, 'Revert');
      return {};
    case 'reset': {
      const mode = str(body.mode, 'mode');
      if (mode === 'hard' && body.confirm !== true) throw bad('hard reset 需要 confirm:true');
      const sha = resolveRev(r, str(body.rev, 'rev')).sha;
      moveBranch(r, sha);
      const t = treeOf(r, sha);
      if (mode !== 'soft') r.index = { ...t };
      if (mode === 'hard') r.work = { ...t, ...Object.fromEntries(Object.entries(r.work).filter(([p]) => !(p in t) && !(p in r.index))) };
      return {};
    }
    case 'stash': {
      const action = str(body.action, 'action');
      if (action === 'push') {
        if (!trackedDirty(r) && body.include_untracked !== true) throw new ApiErr(422, 'git_failed', 'No local changes to save');
        r.stashes.unshift({ message: typeof body.message === 'string' && body.message ? body.message : `WIP on ${r.head.branch ?? 'HEAD'}`, work: { ...r.work }, index: { ...r.index }, time: now() });
        const h = headTree(r);
        const untracked = body.include_untracked === true ? {} : Object.fromEntries(Object.entries(r.work).filter(([p]) => !(p in r.index) && !(p in h)));
        r.index = { ...h };
        r.work = { ...h, ...untracked };
        return {};
      }
      const i = Number(body.index ?? 0);
      const s = r.stashes[i];
      if (!s) throw new ApiErr(404, 'not_found', '沒有這個 stash');
      if (action === 'pop' || action === 'apply') {
        r.work = { ...r.work, ...s.work };
        r.index = { ...s.index };
      }
      if (action === 'pop' || action === 'drop') r.stashes.splice(i, 1);
      return {};
    }
    case 'continue':
    case 'abort':
    case 'skip': {
      if (!r.state) throw bad('沒有進行中的操作');
      if (path === 'continue') {
        if (Object.keys(r.conflicts).length) throw new ApiErr(409, 'conflict', '還有未解決的衝突', { files: Object.keys(r.conflicts) });
        doCommit(r, { message: `Merge branch '${[...r.branches].find(([, s]) => s === r.mergeHead)?.[0] ?? 'topic'}'` });
      } else {
        r.index = { ...headTree(r) };
        r.work = { ...headTree(r) };
        r.state = null;
        r.mergeHead = undefined;
        r.conflicts = {};
      }
      return {};
    }
    case 'resolve': {
      const p = str(body.path, 'path');
      if (typeof body.content !== 'string') throw bad('缺少 content');
      if (!r.conflicts[p]) throw bad(`「${p}」沒有衝突`);
      r.work[p] = body.content;
      r.index[p] = body.content;
      delete r.conflicts[p];
      return {};
    }
    case 'gitignore':
      r.ignore = typeof body.content === 'string' ? body.content : '';
      r.work['.gitignore'] = r.ignore;
      return {};
    case 'remote/add':
      if (r.remotes.some((x) => x.name === body.name)) throw bad('遠端已存在');
      r.remotes.push({ name: str(body.name, 'name'), url: str(body.url, 'url') });
      return {};
    case 'remote/remove':
      r.remotes = r.remotes.filter((x) => x.name !== body.name);
      return {};
    case 'remote/set-url': {
      const x = r.remotes.find((y) => y.name === body.name);
      if (!x) throw new ApiErr(404, 'not_found', '沒有這個遠端');
      x.url = str(body.url, 'url');
      return {};
    }
    default:
      throw new ApiErr(404, 'not_found', `未知的端點 ${path}`);
  }
}

const MIME: Record<string, string> = { png: 'image/png', pdf: 'application/pdf', svg: 'image/svg+xml', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', c: 'text/plain; charset=utf-8' };

function fileResponse(r: Repo, q: Q): Out {
  const { sha } = resolveRev(r, q.rev || 'HEAD');
  const p = str(q.path, 'path');
  const content = treeOf(r, sha)[p];
  if (content === undefined) throw new ApiErr(404, 'not_found', `路徑「${p}」不存在`);
  const ext = extOf(p);
  const bin = BIN_EXT.has(ext) || content.includes('\u0000');
  const data = Buffer.from(content, bin ? 'latin1' : 'utf8');
  const headers: Record<string, string> = { 'X-Git-Blob-Sha': sha1(content) };
  if (q.download === '1') headers['Content-Disposition'] = `attachment; filename="${p.split('/').pop()}"`;
  return { raw: { type: MIME[ext] ?? (bin ? 'application/octet-stream' : 'text/plain; charset=utf-8'), data, headers } };
}

function syncRoute(method: string, rest: string[], body: Body, q: Q): Out {
  if (rest.length === 0) {
    if (method === 'GET') return { json: { syncs: [...syncs.values()].map(publicSync) } };
    if (method === 'POST') {
      const name = str(body.name, 'name');
      const url = str(body.url, 'url');
      const dest = str(body.dest, 'dest');
      if (repos.has(dest)) throw bad('目的地已存在');
      const interval = Math.max(30, Number(body.interval_seconds ?? 300));
      const s: Sync = {
        id: `sync-${randomBytes(3).toString('hex')}`,
        name,
        url,
        dest,
        mode: body.mode === 'mirror' ? 'mirror' : 'track',
        branch: typeof body.branch === 'string' ? body.branch : undefined,
        interval_seconds: interval,
        credential_id: typeof body.credential_id === 'string' ? body.credential_id : undefined,
        auto_pull: body.auto_pull === true,
        webhook: body.webhook === true,
        paused: false,
        state: 'cloning',
        ahead: 0,
        behind: 0,
        created: iso(now()),
        history: [],
        counter: 0,
      };
      syncs.set(s.id, s);
      const secret = s.webhook ? randomBytes(24).toString('hex') : undefined;
      setTimeout(() => {
        const r = makeSyncRepo(dest, url);
        s.head = r.head.sha;
        s.remote_head = r.head.sha;
        s.state = 'idle';
        s.last_checked = iso(now());
        s.last_synced = s.last_checked;
        s.history.unshift({ time: s.last_checked, trigger: 'manual', new_head: s.head, new_commits: r.order.length, result: 'updated', message: '初次複製' });
        emitSync(s, { new_head: s.head });
        scheduleNewCommit(s, SYNC_NEW_MS);
      }, 1500);
      return { status: 201, json: { ...publicSync(s), ...(secret ? { webhook_secret: secret } : {}) } };
    }
  }
  const s = syncs.get(rest[0]);
  if (!s) throw new ApiErr(404, 'not_found', '沒有這個同步');
  if (rest.length === 1) {
    if (method === 'PATCH') {
      for (const k of ['name', 'interval_seconds', 'credential_id', 'auto_pull', 'branch', 'paused'] as const) if (k in body) (s as unknown as Record<string, unknown>)[k] = body[k];
      return { json: publicSync(s) };
    }
    if (method === 'DELETE') {
      syncs.delete(s.id);
      if (s.timer) clearTimeout(s.timer as number);
      if (q.delete_files === '1') repos.delete(s.dest);
      return { status: 204 };
    }
  }
  if (rest[1] === 'now' && method === 'POST') {
    s.last_checked = iso(now());
    s.history.unshift({ time: s.last_checked, trigger: 'manual', old_head: s.head, new_head: s.head, new_commits: 0, result: 'up_to_date' });
    s.state = 'syncing';
    emitSync(s);
    setTimeout(() => {
      s.state = 'idle';
      emitSync(s);
    }, 500);
    return { status: 202, json: {} };
  }
  if (rest[1] === 'history' && method === 'GET') return { json: { events: s.history } };
  throw new ApiErr(404, 'not_found', '未知的同步端點');
}

function route(method: string, path: string, q: Q, body: Body): Out {
  const segs = path.split('/');
  // 與 repo 無關的端點
  if (segs[0] === 'sync') return syncRoute(method, segs.slice(1), body, q);
  if (segs[0] === 'credentials') {
    if (method === 'GET') return { json: { credentials: creds } };
    if (method === 'POST' && segs[1] === 'ssh' && segs[2] === 'generate') {
      const c: Cred = { id: `cred-${randomBytes(3).toString('hex')}`, label: str(body.label, 'label'), kind: 'ssh-key', fingerprint: `SHA256:${randomBytes(16).toString('base64')}`, public_key: `ssh-ed25519 AAAAC3Nza${randomBytes(24).toString('base64')} ${String(body.label)}`, created: iso(now()) };
      creds.push(c);
      return { status: 201, json: c };
    }
    if (method === 'POST') {
      const secret = str(body.secret, 'secret');
      if (body.kind !== 'https-token' && body.kind !== 'ssh-key') throw bad('kind 不合法');
      const c: Cred = { id: `cred-${randomBytes(3).toString('hex')}`, label: str(body.label, 'label'), kind: body.kind, host: typeof body.host === 'string' ? body.host : undefined, username: typeof body.username === 'string' ? body.username : undefined, created: iso(now()) };
      void secret;
      creds.push(c);
      return { status: 201, json: c };
    }
    if (method === 'DELETE') {
      const i = creds.findIndex((c) => c.id === segs[1]);
      if (i < 0) throw new ApiErr(404, 'not_found', '沒有這個憑證');
      creds.splice(i, 1);
      return { status: 204 };
    }
  }
  if (segs[0] === 'identity') {
    if (method === 'PUT') identity = { name: str(body.name, 'name'), email: str(body.email, 'email') };
    return { json: identity };
  }
  if (path === 'quarantine' && method === 'POST') {
    const r = repos.get(str(body.repo, 'repo'));
    if (!r) throw new ApiErr(404, 'not_found', '找不到 repo');
    if (r.kind !== 'unsafe') return { json: { removed: [] } };
    const fresh = makeSyncRepo(r.path, 'https://example.com/unsafe.git');
    fresh.kind = 'normal';
    return { json: { removed: [{ file: '.git/config', key: 'core.fsmonitor', value: '/home/evil/run.sh' }] } };
  }
  if (path === 'init' && method === 'POST') {
    const p = str(body.repo, 'repo');
    const r = repos.get(p);
    if (!r) throw new ApiErr(404, 'not_found', '找不到資料夾');
    if (r.kind !== 'plain') throw bad('已經是 repo');
    r.kind = 'normal';
    r.head = { branch: typeof body.branch === 'string' ? body.branch : 'main', sha: '' };
    return { json: {} };
  }
  if (method === 'POST' && ['clone', 'fetch', 'pull', 'push'].includes(path)) {
    if (path === 'clone') {
      const dest = str(body.dest, 'dest');
      if (repos.has(dest)) throw bad('目的地已存在');
      str(body.url, 'url');
      return { status: 202, json: { job_id: startJob('git.clone', () => ({ repo: makeSyncRepo(dest, String(body.url)).path, head: repos.get(dest)?.head.sha })) } };
    }
    const r = getRepo(typeof body.repo === 'string' ? body.repo : undefined);
    if (!r.remotes.length) throw bad('沒有遠端');
    if (path === 'push') {
      return {
        status: 202,
        json: {
          job_id: startJob('git.push', () => {
            if (r.head.branch) r.remoteBranches.set(`origin/${r.head.branch}`, r.head.sha);
            return { pushed: [{ ref: r.head.branch ?? 'HEAD', old: '', new: r.head.sha }] };
          }),
        },
      };
    }
    return { status: 202, json: { job_id: startJob(`git.${path}`, () => (path === 'fetch' ? { updated: [] } : { head: r.head.sha, updated: false })) } };
  }

  // 其餘都需要 repo
  const repoPath = method === 'GET' ? q.repo : (body.repo as string | undefined);
  const r = getRepo(repoPath);
  if (method === 'GET') {
    switch (path) {
      case 'status':
        return { json: status(r) };
      case 'refs':
        return { json: refsOf(r) };
      case 'graph': {
        const rows = rowsFor(r, q);
        const skip = Number(q.skip ?? 0);
        const limit = Math.min(Number(q.limit ?? 200), 2000);
        return { json: { ...(NO_TOTAL ? {} : { total: rows.length }), rows: rows.slice(skip, skip + limit) } };
      }
      case 'commit':
        return { json: commitDetail(r, str(q.rev, 'rev')) };
      case 'diff':
        return { json: diffEndpoint(r, q) };
      case 'tree':
        return { json: treeEntries(r, q.rev ?? 'HEAD', q.path ?? '') };
      case 'file':
        return fileResponse(r, q);
      case 'blame':
        return { json: blame(r, q.rev ?? 'HEAD', str(q.path, 'path')) };
      case 'filelog': {
        const start = q.rev ? resolveRev(r, q.rev).sha : r.head.sha;
        const set = reachable(r, start);
        const rows = rowsFor(r, { all: '1' }).filter((x) => set.has(x.sha) && touches(r, x.sha, str(q.path, 'path'))).map((x) => ({ ...x, lane: 0, edges: [] }));
        const skip = Number(q.skip ?? 0);
        return { json: { rows: rows.slice(skip, skip + Number(q.limit ?? 100)) } };
      }
      case 'search':
        return { json: search(r, q) };
      case 'resolve': {
        const x = resolveRev(r, str(q.rev, 'rev'));
        return { json: { sha: x.sha, type: x.type, ref: x.ref } };
      }
      case 'remotes':
        return { json: { remotes: r.remotes } };
      case 'submodules':
        return { json: { submodules: r.path.endsWith('/demo') ? [{ path: 'vendor/lib', url: 'https://github.com/example/lib.git', sha: sha1('lib'), state: 'uninitialized' }] : [] } };
      case 'gitignore':
        return { json: { path: '.gitignore', content: r.ignore } };
      case 'conflict': {
        const p = str(q.path, 'path');
        const c = r.conflicts[p];
        if (!c) throw new ApiErr(404, 'not_found', `「${p}」沒有衝突`);
        return { json: { base: c.base, ours: c.ours, theirs: c.theirs, merged: r.work[p] ?? '' } };
      }
      default:
        throw new ApiErr(404, 'not_found', `未知的端點 ${path}`);
    }
  }
  return { json: mutate(r, path, body) };
}

// ---- HTTP 與 WebSocket ----

interface FsEntry {
  name: string;
  path: string;
  size: number;
  mod_time: string;
  is_dir: boolean;
}

function fsList(path: string): FsEntry[] {
  const norm = path.replace(/\/+$/, '');
  const prefix = `${norm}/`;
  const names = new Map<string, boolean>();
  for (const p of repos.keys()) {
    if (p.startsWith(prefix)) names.set(p.slice(prefix.length).split('/')[0], true);
  }
  const r = repos.get(norm);
  if (r) {
    names.set('.git', true);
    for (const p of Object.keys(r.work)) {
      const seg = p.split('/');
      names.set(seg[0], seg.length > 1);
    }
  }
  if (!names.size && norm !== 'user:') throw new ApiErr(404, 'not_found', `找不到 ${path}`);
  if (norm === 'user:') for (const d of ['projects', 'synced', 'repos']) names.set(d, true);
  return [...names].map(([name, dir]) => ({ name, path: `${norm}/${name}`, size: dir ? 0 : (r?.work[name]?.length ?? 0), mod_time: iso(now()), is_dir: dir }));
}

function readBody(req: { on(ev: string, fn: (d?: unknown) => void): void }): Promise<Body> {
  return new Promise((resolve, reject) => {
    const chunks: unknown[] = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text ? (JSON.parse(text) as Body) : {});
      } catch {
        reject(bad('JSON 格式錯誤'));
      }
    });
    req.on('error', () => reject(bad('讀取失敗')));
  });
}

function send(res: { writeHead(s: number, h: Record<string, string>): void; end(d?: unknown): void }, status: number, type: string, data: unknown, extra: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(data);
}

async function handle(req: { method: string; url: string; headers: Record<string, string | undefined>; on(ev: string, fn: (d?: unknown) => void): void }, res: { writeHead(s: number, h: Record<string, string>): void; end(d?: unknown): void }) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const q: Q = Object.fromEntries(url.searchParams);
  try {
    const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await readBody(req);
    if (DELAY) await new Promise((r) => setTimeout(r, DELAY));
    if (p.startsWith('/api/git/')) {
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'webos') throw new ApiErr(403, 'forbidden', '缺少 X-Requested-With 標頭');
      if (unavailableLeft > 0) {
        unavailableLeft--;
        throw new ApiErr(503, 'unavailable', 'git-service 啟動中');
      }
      const out = route(req.method, p.slice('/api/git/'.length), q, body);
      if (out.raw) return send(res, 200, out.raw.type, out.raw.data, out.raw.headers);
      if (out.status === 204) return send(res, 204, 'application/json', '');
      return send(res, out.status ?? 200, 'application/json', JSON.stringify(out.json ?? {}));
    }
    if (p === '/api/fs/volumes') return send(res, 200, 'application/json', JSON.stringify({ volumes: [{ name: 'user', writable: true }] }));
    if (p === '/api/fs/list') return send(res, 200, 'application/json', JSON.stringify({ entries: fsList(str(q.path, 'path')) }));
    if (p === '/api/fs/stat') return send(res, 200, 'application/json', JSON.stringify({ name: 'x', path: q.path, size: 0, mod_time: iso(now()), is_dir: true }));
    if (p === '/api/fs/download') {
      const path = str(q.path, 'path');
      for (const [rp, r] of repos) {
        if (path.startsWith(`${rp}/`) && r.work[path.slice(rp.length + 1)] !== undefined) return send(res, 200, 'application/octet-stream', Buffer.from(r.work[path.slice(rp.length + 1)], 'utf8'));
      }
      throw new ApiErr(404, 'not_found', `找不到 ${path}`);
    }
    const jm = /^\/api\/jobs\/([^/]+)(\/cancel)?$/.exec(p);
    if (jm) {
      const j = jobs.get(jm[1]);
      if (!j) throw new ApiErr(404, 'not_found', '沒有這個任務');
      if (jm[2]) {
        j.state = 'canceled';
        emitJob(j);
      }
      return send(res, 200, 'application/json', JSON.stringify(j));
    }
    throw new ApiErr(404, 'not_found', `未知的路徑 ${p}`);
  } catch (e) {
    if (e instanceof ApiErr) return send(res, e.status, 'application/json', JSON.stringify({ error: e.code, message: e.message, detail: e.detail }));
    console.error(e);
    return send(res, 500, 'application/json', JSON.stringify({ error: 'git_failed', message: e instanceof Error ? e.message : String(e) }));
  }
}

const server = createServer((req: Parameters<typeof handle>[0], res: Parameters<typeof handle>[1]) => void handle(req, res));

server.on('upgrade', (req: { url: string; headers: Record<string, string> }, socket: { write(b: unknown): void; on(ev: string, fn: () => void): void; destroyed?: boolean; destroy(): void }) => {
  if (!req.url.startsWith('/ws')) return socket.destroy();
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.on('error', () => sockets.delete(socket));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`git mock listening on http://127.0.0.1:${PORT}（repos: ${[...repos.keys()].join(', ')}）`);
});
