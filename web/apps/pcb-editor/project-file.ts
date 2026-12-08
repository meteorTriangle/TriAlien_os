// `.kicad_pro` 的寫回（15-F2b）：DRC 的排除與嚴重度改的是 board.design_settings 的 drc_exclusions 與 rule_severities。
// KiCad 存的 JSON 有 `1.0` 這種寫法（JSON.parse 之後分不出來），整份重寫會改到別的欄位，所以只換掉這兩個值的文字，
// 其他位元組不動（縮排照原檔：KiCad 是兩格，陣列與物件每個元素一行）。原檔沒有這個鍵時才整份重寫。

/** 文字中 `"key": ` 後面那個 JSON 值的範圍（第一個出現的；跳過字串內容）。 */
function valueSpan(text: string, key: string, from = 0, to = text.length): { start: number; end: number; indent: string } | null {
  const k = text.indexOf(`"${key}":`, from);
  if (k < 0 || k >= to) return null;
  let i = k + key.length + 3;
  while (text[i] === ' ') i++;
  const open = text[i];
  if (open !== '[' && open !== '{') return null;
  const lineStart = text.lastIndexOf('\n', k) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart, k))![0];
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (c === '"') {
      for (j++; j < text.length && text[j] !== '"'; j++) if (text[j] === '\\') j++;
    } else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) return { start: i, end: j + 1, indent };
    }
  }
  return null;
}

/** 值換成新的 JSON（縮排接在鍵那一行後面）。 */
function replaceValue(text: string, key: string, value: unknown): string | null {
  // 只在 board.design_settings 裡找（erc 也有 rule_severities）
  const ds = valueSpan(text, 'design_settings');
  if (!ds) return null;
  const s = valueSpan(text, key, ds.start, ds.end);
  if (!s) return null;
  // KiCad 的物件鍵依字母排列（rule_severities 新加的鍵也排進去）
  const sorted = value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : value;
  const body = JSON.stringify(sorted, null, 2).split('\n').join(`\n${s.indent}`);
  return text.slice(0, s.start) + body + text.slice(s.end);
}

/**
 * 專案改過之後要寫出的文字：`original` 是讀進來時的檔案內容（沒有時整份輸出）。
 * `changed` 是改過的 design_settings 鍵（目前是 drc_exclusions、rule_severities）。
 */
export function projectText(original: string | null, project: unknown, changed: readonly string[]): string {
  const ds = (project as { board?: { design_settings?: Record<string, unknown> } } | undefined)?.board?.design_settings ?? {};
  if (original) {
    let t: string | null = original;
    for (const k of changed) {
      if (!t) break;
      t = replaceValue(t, k, ds[k]);
    }
    if (t) return t;
  }
  return `${JSON.stringify(project ?? {}, null, 2)}\n`;
}

/** 讓 project.board.design_settings 存在並回傳（新板子沒有 .kicad_pro 時）。 */
export function designSettings(project: unknown): Record<string, unknown> {
  const p = project as { board?: { design_settings?: Record<string, unknown> } };
  p.board ??= {};
  p.board.design_settings ??= {};
  return p.board.design_settings;
}
