// 由差異（FileDiff）與使用者選取的行組出 unified patch，供 POST /api/git/stage-patch 使用。
//
// forward（暫存）：差異是 index→工作目錄，patch 套用到 index（git apply --cached）。
//   選取的新增／刪除照原樣；未選取的刪除變成上下文（index 裡仍保留該行）；未選取的新增整行省略。
// reverse（取消暫存）：差異是 HEAD→index，patch 以 -R 套用到 index。
//   選取的行照原樣；未選取的新增變成上下文（index 裡仍保留）；未選取的刪除整行省略。
import { changeKind, isChange, lineKey } from './diff';
import type { DiffLine, FileDiff, Hunk } from './types';

export interface PatchOptions {
  reverse?: boolean;
  /** 沒有 hunk 的檔案（純改名）：整個檔案都套用。 */
  wholeFile?: boolean;
}

const NO_EOL = /^\\ ?no newline at end of file/i;

/** 路徑含引號、反斜線或控制字元時，用 git 的 C 風格引號（其餘字元，含 UTF-8，原樣輸出）。 */
export function quotePath(prefix: string, p: string): string {
  const full = prefix + p;
  // eslint-disable-next-line no-control-regex
  if (!/["\\\x00-\x1f\x7f]/.test(full)) return full;
  let out = '"';
  for (const ch of full) {
    const code = ch.codePointAt(0) as number;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

interface Emitted {
  kind: 'ctx' | 'add' | 'del' | 'meta';
  text: string;
}

/** 補上必要的相依選取：「檔尾無換行」的行不能單獨被拆開（否則 patch 會描述出不存在的檔案內容）。 */
function withCoupling(file: FileDiff, keys: ReadonlySet<string>, reverse: boolean): Set<string> {
  const out = new Set(keys);
  const conv = reverse ? 'add' : 'del';
  const other = reverse ? 'del' : 'add';
  file.hunks.forEach((h, hi) => {
    h.lines.forEach((l, li) => {
      const next = h.lines[li + 1];
      if (l.t !== conv || !next || next.t !== 'meta' || !NO_EOL.test(next.text) || out.has(lineKey(hi, li))) return;
      let s = li;
      while (s > 0 && isChange(h.lines[s - 1])) s--;
      let e = li;
      while (e + 1 < h.lines.length && (isChange(h.lines[e + 1]) || h.lines[e + 1].t === 'meta')) e++;
      let last = -1;
      for (let k = li + 1; k <= e; k++) if (h.lines[k].t === other && out.has(lineKey(hi, k))) last = k;
      if (last < 0) return;
      out.add(lineKey(hi, li));
      for (let k = s; k <= last; k++) if (h.lines[k].t === other) out.add(lineKey(hi, k));
    });
  });
  return out;
}

/** git 的慣例：長度為 1 時省略 ",1"；長度為 0 時起點是「前一行」（由呼叫端處理）。 */
const range = (start: number, len: number) => (len === 1 ? `${start}` : `${start},${len}`);

const tab = (p: string) => (p.includes(' ') ? '\t' : '');

export function buildPatch(file: FileDiff, selected: ReadonlySet<string>, opts: PatchOptions = {}): string | null {
  if (file.binary) return null;
  const reverse = !!opts.reverse;
  const keys = withCoupling(file, selected, reverse);
  const kind = changeKind(file.status);
  const renamed = !!file.old_path && file.old_path !== file.path;
  const body: string[] = [];
  let delta = 0;
  let everyChangeSelected = true;
  let anyChange = false;
  let convertedToCtx = false;

  file.hunks.forEach((h: Hunk, hi: number) => {
    const out: Emitted[] = [];
    let changes = 0;
    h.lines.forEach((l: DiffLine, li: number) => {
      const sel = keys.has(lineKey(hi, li));
      if (isChange(l)) {
        anyChange = true;
        if (!sel) everyChangeSelected = false;
      }
      if (l.t === 'ctx') out.push({ kind: 'ctx', text: l.text });
      else if (l.t === 'meta') {
        // 註記屬於前一行：前一行被省略時一併省略
        const prev = h.lines[li - 1];
        const kept = !prev || prev.t === 'ctx' || keys.has(lineKey(hi, li - 1)) || prev.t === (reverse ? 'add' : 'del');
        if (kept) out.push({ kind: 'meta', text: l.text });
      } else if (l.t === 'add') {
        if (sel) {
          out.push({ kind: 'add', text: l.text });
          changes++;
        } else if (reverse) {
          out.push({ kind: 'ctx', text: l.text });
          convertedToCtx = true;
        }
      } else if (sel) {
        out.push({ kind: 'del', text: l.text });
        changes++;
      } else if (!reverse) {
        out.push({ kind: 'ctx', text: l.text });
        convertedToCtx = true;
      }
    });
    if (changes === 0) return;
    const ctxN = out.filter((e) => e.kind === 'ctx').length;
    const oldLines = ctxN + out.filter((e) => e.kind === 'del').length;
    const newLines = ctxN + out.filter((e) => e.kind === 'add').length;
    let oldStart: number;
    let newStart: number;
    if (!reverse) {
      const nPos = (h.old_lines > 0 ? h.old_start : h.old_start + 1) + delta;
      oldStart = h.old_start;
      newStart = newLines > 0 ? nPos : nPos - 1;
    } else {
      const oPos = (h.new_lines > 0 ? h.new_start : h.new_start + 1) - delta;
      newStart = h.new_start;
      oldStart = oldLines > 0 ? oPos : oPos - 1;
    }
    delta += newLines - oldLines;
    const section = /^@@ [^@]*@@(.*)$/.exec(h.header)?.[1] ?? '';
    body.push(`@@ -${range(oldStart, oldLines)} +${range(newStart, newLines)} @@${section}`);
    for (const e of out) {
      if (e.kind === 'meta') body.push(NO_EOL.test(e.text) ? '\\ No newline at end of file' : e.text);
      else body.push((e.kind === 'ctx' ? ' ' : e.kind === 'add' ? '+' : '-') + e.text);
    }
  });

  const pureRename = file.hunks.length === 0 && !!opts.wholeFile && (renamed || kind === 'renamed');
  if (body.length === 0 && !pureRename) return null;

  const mode = file.mode ?? '100644';
  const path = file.path;
  const head: string[] = [];
  const useRename = renamed && !convertedToCtx && (everyChangeSelected || !anyChange);
  const isNewForm = !useRename && kind === 'added' && !convertedToCtx;
  const isDelForm = !useRename && kind === 'deleted' && !convertedToCtx;
  if (useRename) {
    const from = file.old_path as string;
    head.push(`diff --git ${quotePath('a/', from)} ${quotePath('b/', path)}`, `rename from ${quotePath('', from)}`, `rename to ${quotePath('', path)}`);
    if (body.length) head.push(`--- ${quotePath('a/', from)}${tab(from)}`, `+++ ${quotePath('b/', path)}${tab(path)}`);
  } else {
    head.push(`diff --git ${quotePath('a/', path)} ${quotePath('b/', path)}`);
    if (isNewForm) head.push(`new file mode ${mode}`, '--- /dev/null', `+++ ${quotePath('b/', path)}${tab(path)}`);
    else if (isDelForm) head.push(`deleted file mode ${mode}`, `--- ${quotePath('a/', path)}${tab(path)}`, '+++ /dev/null');
    else head.push(`--- ${quotePath('a/', path)}${tab(path)}`, `+++ ${quotePath('b/', path)}${tab(path)}`);
  }
  return `${[...head, ...body].join('\n')}\n`;
}

/** 選取整個 hunk 的所有變更行。 */
export function hunkKeys(file: FileDiff, hunk: number): Set<string> {
  const out = new Set<string>();
  file.hunks[hunk]?.lines.forEach((l, li) => isChange(l) && out.add(lineKey(hunk, li)));
  return out;
}

export function allKeys(file: FileDiff): Set<string> {
  const out = new Set<string>();
  file.hunks.forEach((_, hi) => hunkKeys(file, hi).forEach((k) => out.add(k)));
  return out;
}

export const patchForHunk = (file: FileDiff, hunk: number, reverse = false) => buildPatch(file, hunkKeys(file, hunk), { reverse });
export const patchForFile = (file: FileDiff, reverse = false) => buildPatch(file, allKeys(file), { reverse, wholeFile: true });
