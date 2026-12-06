// 頁面設定（KiCad 的 Page Settings）：紙張大小、方向、標題欄位。對話框的版面照 KiCad 10.0.8 的錄製（D12A-53）。
// 檔案格式：`(paper "A4")`、`(paper "A4" portrait)`、`(paper "User" 寬 高)`；`(title_block (title ..) (date ..) (rev ..) (company ..) (comment n ..))`。
import { SList, list, sym, type SchematicDoc } from '@webos/eda-core';

export interface PaperChoice {
  value: string;
  label: string;
  /** 橫向的寬、高（mm）；User 沒有固定值。 */
  size?: [number, number];
}

/** 與 KiCad 對話框的 Size 下拉選單相同的項目與順序（中間的空白項是分隔線）。 */
export const PAPER_CHOICES: PaperChoice[] = [
  { value: 'A5', label: 'A5 148 x 210mm', size: [210, 148] },
  { value: 'A4', label: 'A4 210 x 297mm', size: [297, 210] },
  { value: 'A3', label: 'A3 297 x 420mm', size: [420, 297] },
  { value: 'A2', label: 'A2 420 x 594mm', size: [594, 420] },
  { value: 'A1', label: 'A1 594 x 841mm', size: [841, 594] },
  { value: 'A0', label: 'A0 841 x 1189mm', size: [1189, 841] },
  { value: 'A', label: 'A 8.5 x 11in', size: [279.4, 215.9] },
  { value: 'B', label: 'B 11 x 17in', size: [431.8, 279.4] },
  { value: 'C', label: 'C 17 x 22in', size: [558.8, 431.8] },
  { value: 'D', label: 'D 22 x 34in', size: [863.6, 558.8] },
  { value: 'E', label: 'E 34 x 44in', size: [1117.6, 863.6] },
  { value: 'User', label: 'User (Custom)' },
  { value: 'USLetter', label: 'US Letter 8.5 x 11in', size: [279.4, 215.9] },
  { value: 'USLegal', label: 'US Legal 8.5 x 14in', size: [355.6, 215.9] },
  { value: 'USLedger', label: 'US Ledger 11 x 17in', size: [431.8, 279.4] },
];

export interface PageInfo {
  paper: string;
  portrait: boolean;
  /** User 紙張的寬、高（mm，橫向）。 */
  userW: number;
  userH: number;
  title: string;
  date: string;
  rev: string;
  company: string;
  /** Comment1～9。 */
  comments: string[];
}

export const MILS_PER_MM = 1000 / 25.4;

export function readPage(doc: SchematicDoc): PageInfo {
  const p = doc.root.child('paper');
  const tb = doc.root.child('title_block');
  const comments = Array<string>(9).fill('');
  for (const c of tb?.children('comment') ?? []) {
    const i = c.argNum(0);
    if (i >= 1 && i <= 9) comments[i - 1] = c.argText(1) ?? '';
  }
  const paper = p?.argText(0) ?? 'A4';
  return {
    paper,
    portrait: p?.argText(1) === 'portrait',
    userW: paper === 'User' ? p?.argNum(1) || 297 : 297,
    userH: paper === 'User' ? p?.argNum(2) || 210 : 210,
    title: tb?.text('title') ?? '',
    date: tb?.text('date') ?? '',
    rev: tb?.text('rev') ?? '',
    company: tb?.text('company') ?? '',
    comments,
  };
}

/** 把 `info` 寫回節點（呼叫端要放在復原步驟內）。`only` 指定時只寫那些欄位（Export to other sheets）。 */
export function writePage(doc: SchematicDoc, info: PageInfo, only?: ReadonlySet<string>): void {
  const want = (k: string) => !only || only.has(k);
  const root = doc.root;
  if (want('paper')) {
    const paper = list('paper', info.paper);
    if (info.paper === 'User') paper.items.push(round(info.userW), round(info.userH));
    else if (info.portrait) paper.items.push(sym('portrait'));
    const old = root.child('paper');
    if (old) root.items.splice(root.items.indexOf(old), 1, paper);
    else root.items.splice(Math.min(root.items.length, 1 + (root.child('uuid') ? root.items.indexOf(root.child('uuid')!) : 0)), 0, paper);
  }
  const tb = root.child('title_block');
  const keys = ['title', 'date', 'rev', 'company', ...info.comments.map((_, i) => `comment${i + 1}`)];
  if (!keys.some(want)) return;
  const prev = tb ? readPage(doc) : null;
  const val = (k: string, v: string, old: string | undefined) => (want(k) ? v : (old ?? ''));
  const merged: PageInfo = {
    ...info,
    title: val('title', info.title, prev?.title),
    date: val('date', info.date, prev?.date),
    rev: val('rev', info.rev, prev?.rev),
    company: val('company', info.company, prev?.company),
    comments: info.comments.map((c, i) => val(`comment${i + 1}`, c, prev?.comments[i])),
  };
  const next = new SList([sym('title_block')]);
  // 不認識的子項保留在原處之後
  const known = new Set(['title', 'date', 'rev', 'company', 'comment']);
  if (merged.title) next.items.push(list('title', merged.title));
  if (merged.date) next.items.push(list('date', merged.date));
  if (merged.rev) next.items.push(list('rev', merged.rev));
  if (merged.company) next.items.push(list('company', merged.company));
  merged.comments.forEach((c, i) => c && next.items.push(list('comment', i + 1, c)));
  for (const c of tb?.items.slice(1) ?? []) if (!(c instanceof SList && known.has(c.head))) next.items.push(c);
  if (tb) root.items.splice(root.items.indexOf(tb), 1, next);
  else {
    const at = root.child('paper');
    root.items.splice(at ? root.items.indexOf(at) + 1 : root.items.length, 0, next);
  }
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;
