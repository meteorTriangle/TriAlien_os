// KiCad 頁面設定與文字變數（${…}）展開（Phase 12A）

export interface PaperPreset {
  name: string;
  widthMm: number;
  heightMm: number;
}

export const PAPER_PRESETS: readonly PaperPreset[] = [
  { name: 'A4', widthMm: 297, heightMm: 210 },
  { name: 'A3', widthMm: 420, heightMm: 297 },
  { name: 'A2', widthMm: 594, heightMm: 420 },
  { name: 'A1', widthMm: 841, heightMm: 594 },
  { name: 'A0', widthMm: 1189, heightMm: 841 },
  { name: 'USLetter', widthMm: 279.4, heightMm: 215.9 },
  { name: 'USLegal', widthMm: 355.6, heightMm: 215.9 },
  { name: 'USLedger', widthMm: 431.8, heightMm: 279.4 },
];

export interface TitleBlockInfo {
  paper: string;
  portrait: boolean;
  title: string;
  date: string;
  rev: string;
  company: string;
  comment1: string;
  comment2: string;
  comment3: string;
  comment4: string;
}

/** 展開 KiCad 的 `${VAR}` 文字變數（最多 8 層，避免循環參考；未定義的變數原樣保留）。 */
export function expandTextVars(text: string, vars: Readonly<Record<string, string>>): string {
  let cur = text;
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    const next = cur.replace(/\$\{([A-Za-z0-9_.:-]+)\}/g, (full, name: string) => {
      if (Object.prototype.hasOwnProperty.call(vars, name)) {
        changed = true;
        return vars[name]!;
      }
      return full;
    });
    cur = next;
    if (!changed) break;
  }
  return cur;
}
