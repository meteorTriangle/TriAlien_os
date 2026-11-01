// 編輯器的純文字工具（換行、縮排、編碼偵測）。

export type EOL = '\n' | '\r\n';

export function detectEOL(text: string): EOL {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1 - crlf;
  return crlf > lf ? '\r\n' : '\n';
}

/** 編輯時一律使用 \n；儲存時再依原檔換行轉回。 */
export function toLF(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function fromLF(text: string, eol: EOL): string {
  return eol === '\n' ? text : text.replace(/\n/g, '\r\n');
}

export interface Decoded {
  text: string;
  bom: boolean;
  /** 不是有效的 UTF-8 或含 NUL：只能唯讀檢視。 */
  binary: boolean;
}

export function decode(buf: ArrayBuffer): Decoded {
  const bytes = new Uint8Array(buf);
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = bom ? bytes.subarray(3) : bytes;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    return { text, bom, binary: text.includes('\0') };
  } catch {
    return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(body), bom, binary: true };
  }
}

export function encode(text: string, eol: EOL, bom: boolean): string {
  return (bom ? '\uFEFF' : '') + fromLF(text, eol);
}

/** 依內容猜測縮排單位；沒有線索時依檔案類型決定。 */
export function detectIndent(text: string, path = ''): string {
  let tabs = 0;
  let spaces = 0;
  const widths = new Map<number, number>();
  let prev = 0;
  for (const line of text.split('\n', 5000)) {
    if (line.trim() === '') continue;
    if (line.startsWith('\t')) {
      tabs++;
      continue;
    }
    const m = /^ +/.exec(line);
    const w = m ? m[0].length : 0;
    if (w > 0) spaces++;
    const d = Math.abs(w - prev);
    if (d >= 2 && d <= 8) widths.set(d, (widths.get(d) ?? 0) + 1);
    prev = w;
  }
  if (tabs > spaces) return '\t';
  if (spaces > 0) {
    let best = 2;
    let bestN = -1;
    for (const [w, c] of widths) if (c > bestN || (c === bestN && w < best)) [best, bestN] = [w, c];
    return ' '.repeat(best);
  }
  return /\.go$|(^|\/)(GNU)?[Mm]akefile$|\.mk$/.test(path) ? '\t' : '  ';
}

export interface Edit {
  from: number;
  to: number;
  text: string;
  selStart: number;
  selEnd: number;
}

function lineRange(value: string, start: number, end: number): [number, number] {
  const from = value.lastIndexOf('\n', start - 1) + 1;
  // 選取範圍結束在行首時不包含那一行
  const e = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const nl = value.indexOf('\n', e);
  return [from, nl < 0 ? value.length : nl];
}

/** 把選取範圍涵蓋的每一行縮排或取消縮排。 */
export function indentLines(value: string, start: number, end: number, unit: string, outdent: boolean): Edit {
  const [from, to] = lineRange(value, start, end);
  const lines = value.slice(from, to).split('\n');
  let firstDelta = 0;
  let total = 0;
  const outLines = lines.map((line, i) => {
    let d: number;
    let out: string;
    if (!outdent) {
      out = unit + line;
      d = unit.length;
    } else {
      let k = 0;
      if (line.startsWith('\t')) k = 1;
      else {
        // 縮排單位是 Tab 時，空白縮排最多移除 4 個
        const max = unit === '\t' ? 4 : unit.length;
        while (k < max && k < line.length && line[k] === ' ') k++;
      }
      out = line.slice(k);
      d = -k;
    }
    if (i === 0) firstDelta = d;
    total += d;
    return out;
  });
  return {
    from,
    to,
    text: outLines.join('\n'),
    selStart: Math.max(from, start + firstDelta),
    selEnd: Math.max(from, end + total),
  };
}

/** 游標所在行開頭的空白。 */
export function leadingWhitespace(value: string, pos: number): string {
  const from = value.lastIndexOf('\n', pos - 1) + 1;
  return /^[ \t]*/.exec(value.slice(from, pos))![0];
}

/** 1 起算的行與欄。 */
export function lineCol(value: string, pos: number): { line: number; col: number } {
  let line = 1;
  let last = -1;
  for (let i = value.indexOf('\n'); i >= 0 && i < pos; i = value.indexOf('\n', i + 1)) {
    line++;
    last = i;
  }
  return { line, col: pos - last };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 從 from 開始找下一個（或上一個）符合的位置；找不到時從頭（尾）繞回。 */
export function findNext(value: string, query: string, from: number, opts: { backward?: boolean; caseSensitive?: boolean } = {}): number {
  if (!query) return -1;
  const re = new RegExp(escapeRe(query), opts.caseSensitive ? 'g' : 'gi');
  if (opts.backward) {
    let before = -1;
    let last = -1;
    for (let m = re.exec(value); m; m = re.exec(value)) {
      if (m.index < from) before = m.index;
      last = m.index;
      re.lastIndex = m.index + 1;
    }
    return before >= 0 ? before : last;
  }
  re.lastIndex = Math.max(0, from);
  const m = re.exec(value);
  if (m) return m.index;
  re.lastIndex = 0;
  return re.exec(value)?.index ?? -1;
}

export function replaceAll(value: string, query: string, repl: string, caseSensitive = false): { text: string; count: number } {
  if (!query) return { text: value, count: 0 };
  const re = new RegExp(escapeRe(query), caseSensitive ? 'g' : 'gi');
  let count = 0;
  const text = value.replace(re, () => {
    count++;
    return repl;
  });
  return { text, count };
}
