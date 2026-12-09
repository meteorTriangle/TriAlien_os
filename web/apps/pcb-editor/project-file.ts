// `.kicad_pro` 的寫回（15-F2b、15-G）：只把改過的路徑（例如 board.design_settings.rules、net_settings.classes、
// text_variables）在原文裡換掉，其他位元組不動。KiCad 的 JSON：兩格縮排、陣列與物件每個元素一行、物件的鍵依字母排列、
// 空陣列寫 `[]`；浮點數是整數值時寫 `0.0`、整數欄位寫 `2`（pcb16-exsave 的 rules：min_clearance 0.0、min_resolved_spokes 2）。
// 換掉一個值時，每個數字照原文同一個位置的寫法；原文沒有的數字看 INT_KEYS，其他當浮點數。原檔沒有這條路徑時插進父物件
// （依字母順序的位置）；連父物件都沒有就一路建起來。原文讀不懂時才整份重寫。

/** KiCad 寫成整數的鍵（其餘數字寫成浮點數）。 */
const INT_KEYS = new Set([
  'version', 'priority', 'min_resolved_spokes', 'td_curve_segcount', 'dimension_precision', 'dimension_units', 'units_format', 'text_position',
  'arrow_length', 'extension_offset', 'corner_style', 'corner_radius_percentage', 'line_style', 'bus_width', 'wire_width', 'border_display_style',
  'fill_mode', 'pad_connection', 'remove_islands', 'hatch_smoothing_level', 'corner_smoothing', 'pcb_text_size', 'pcb_line_width',
]);

/** 原文的值：物件（鍵 → 子節點）、陣列、或純量的原文字。 */
type Raw = { kind: 'obj'; start: number; end: number; members: Member[] } | { kind: 'arr'; start: number; end: number; items: Raw[] } | { kind: 'lit'; start: number; end: number; text: string };
interface Member {
  key: string;
  keyStart: number;
  value: Raw;
}

const ws = (t: string, i: number): number => {
  while (i < t.length && /\s/.test(t[i]!)) i++;
  return i;
};

function parseRaw(t: string, i: number): Raw {
  i = ws(t, i);
  const c = t[i];
  if (c === '{') {
    const members: Member[] = [];
    let j = ws(t, i + 1);
    if (t[j] === '}') return { kind: 'obj', start: i, end: j + 1, members };
    for (;;) {
      j = ws(t, j);
      const keyStart = j;
      const k = parseRaw(t, j);
      if (k.kind !== 'lit' || !k.text.startsWith('"')) throw new Error('bad key');
      j = ws(t, k.end);
      if (t[j] !== ':') throw new Error('expected :');
      const v = parseRaw(t, j + 1);
      members.push({ key: JSON.parse(k.text) as string, keyStart, value: v });
      j = ws(t, v.end);
      if (t[j] === ',') {
        j++;
        continue;
      }
      if (t[j] === '}') return { kind: 'obj', start: i, end: j + 1, members };
      throw new Error('expected , or }');
    }
  }
  if (c === '[') {
    const items: Raw[] = [];
    let j = ws(t, i + 1);
    if (t[j] === ']') return { kind: 'arr', start: i, end: j + 1, items };
    for (;;) {
      const v = parseRaw(t, j);
      items.push(v);
      j = ws(t, v.end);
      if (t[j] === ',') {
        j++;
        continue;
      }
      if (t[j] === ']') return { kind: 'arr', start: i, end: j + 1, items };
      throw new Error('expected , or ]');
    }
  }
  if (c === '"') {
    let j = i + 1;
    for (; j < t.length && t[j] !== '"'; j++) if (t[j] === '\\') j++;
    if (j >= t.length) throw new Error('unterminated string');
    return { kind: 'lit', start: i, end: j + 1, text: t.slice(i, j + 1) };
  }
  const m = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/.exec(t.slice(i, i + 64));
  if (!m) throw new Error(`unexpected ${c ?? 'end'}`);
  return { kind: 'lit', start: i, end: i + m[0].length, text: m[0] };
}

const sortKeys = (o: Record<string, unknown>): [string, unknown][] => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** 數字的寫法：原文同位置有 → 照它（有沒有小數點）；沒有 → 整數鍵寫整數，其他寫浮點數。 */
function numText(n: number, key: string | undefined, ref: Raw | undefined): string {
  const s = JSON.stringify(n);
  if (!Number.isInteger(n) || /[eE]/.test(s)) return s;
  const refFloat = ref?.kind === 'lit' && /^-?\d/.test(ref.text) ? ref.text.includes('.') : undefined;
  const float = refFloat ?? !(key !== undefined && INT_KEYS.has(key));
  return float ? `${s}.0` : s;
}

/** KiCad 的寫法；`indent` 是值所在那一行的縮排，`ref` 是原文同一位置的值（決定數字寫法）。 */
function format(v: unknown, indent: string, key: string | undefined, ref: Raw | undefined): string {
  if (typeof v === 'number') return numText(v, key, ref);
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  const inner = `${indent}  `;
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    const refItems = ref?.kind === 'arr' ? ref.items : [];
    return `[\n${v.map((x, i) => inner + format(x, inner, key, refItems[i] ?? refItems[0])).join(',\n')}\n${indent}]`;
  }
  const entries = sortKeys(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
  if (!entries.length) return '{}';
  const refMembers = ref?.kind === 'obj' ? ref.members : [];
  return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${format(x, inner, k, refMembers.find((m) => m.key === k)?.value)}`).join(',\n')}\n${indent}}`;
}

const lineIndent = (t: string, pos: number): string => /^[ \t]*/.exec(t.slice(t.lastIndexOf('\n', pos - 1) + 1, pos))![0];

/** 把 `path` 的值換成 `value`（undefined＝刪掉這個鍵）；讀不懂原文時回傳 null。 */
export function setJsonPath(text: string, path: readonly string[], value: unknown): string | null {
  let root: Raw;
  try {
    root = parseRaw(text, 0);
  } catch {
    return null;
  }
  let obj = root;
  for (let d = 0; d < path.length; d++) {
    if (obj.kind !== 'obj') return null;
    const key = path[d]!;
    const m = obj.members.find((x) => x.key === key);
    const last = d === path.length - 1;
    if (m && !last) {
      obj = m.value;
      continue;
    }
    if (m) {
      if (value === undefined) {
        // 刪掉成員與它前面（或後面）的逗號
        const i = obj.members.indexOf(m);
        const from = i > 0 ? obj.members[i - 1]!.value.end : m.keyStart;
        const to = i > 0 ? m.value.end : obj.members[i + 1] ? obj.members[i + 1]!.keyStart : m.value.end;
        return text.slice(0, from) + text.slice(to);
      }
      return text.slice(0, m.value.start) + format(value, lineIndent(text, m.keyStart), key, m.value) + text.slice(m.value.end);
    }
    if (value === undefined) return text;
    // 插入：剩下的路徑建成巢狀物件，放在依字母順序的位置
    let v: unknown = value;
    for (let k = path.length - 1; k > d; k--) v = { [path[k]!]: v };
    const indent = obj.members.length ? lineIndent(text, obj.members[0]!.keyStart) : `${lineIndent(text, obj.start)}  `;
    const body = `${JSON.stringify(key)}: ${format(v, indent, last ? key : undefined, undefined)}`;
    const after = obj.members.find((x) => x.key > key);
    if (after) return `${text.slice(0, after.keyStart)}${body},\n${indent}${text.slice(after.keyStart)}`;
    if (obj.members.length) {
      const end = obj.members[obj.members.length - 1]!.value.end;
      return `${text.slice(0, end)},\n${indent}${body}${text.slice(end)}`;
    }
    return `${text.slice(0, obj.start + 1)}\n${indent}${body}\n${lineIndent(text, obj.start)}${text.slice(obj.end - 1)}`;
  }
  return null;
}

/** 物件裡某條路徑的值。 */
export function getPath(o: unknown, path: readonly string[]): unknown {
  let cur = o;
  for (const k of path) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

/** 設定物件裡某條路徑的值（中間的物件不存在就建；undefined＝刪掉）。 */
export function setPath(o: Record<string, unknown>, path: readonly string[], value: unknown): void {
  let cur = o;
  for (const k of path.slice(0, -1)) {
    const next = cur[k];
    if (!next || typeof next !== 'object' || Array.isArray(next)) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  const last = path[path.length - 1]!;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
}

/** DRC 對話框用的舊寫法（只有鍵名）是 board.design_settings 底下的鍵；其他是從根開始、點分隔的路徑（text_variables 在根）。 */
const LEGACY = new Set(['drc_exclusions', 'rule_severities']);
const toPath = (k: string): string[] => (LEGACY.has(k) ? ['board', 'design_settings', k] : k.split('.'));

/**
 * 專案改過之後要寫出的文字：`original` 是讀進來時的檔案內容（沒有時整份輸出）。
 * `changed` 是改過的路徑（`net_settings.classes` 這種點分隔；drc_exclusions／rule_severities 兩個舊寫法是 board.design_settings 底下的鍵）。
 */
export function projectText(original: string | null, project: unknown, changed: readonly string[]): string {
  if (original) {
    let t: string | null = original;
    for (const k of changed) {
      if (t === null) break;
      const path = toPath(k);
      t = setJsonPath(t, path, getPath(project, path));
    }
    if (t !== null) return t;
  }
  return `${format(project ?? {}, '', undefined, undefined)}\n`;
}

/** 讓 project.board.design_settings 存在並回傳（新板子沒有 .kicad_pro 時）。 */
export function designSettings(project: unknown): Record<string, unknown> {
  const p = project as { board?: { design_settings?: Record<string, unknown> } };
  p.board ??= {};
  p.board.design_settings ??= {};
  return p.board.design_settings;
}
