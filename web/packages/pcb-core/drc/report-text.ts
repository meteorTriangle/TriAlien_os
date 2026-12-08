// DRC 報告的文字格式（.rpt，15-F2b）：與 `kicad-cli pcb drc`（預設格式）相同的版面：
//   ** Drc report for <板檔名> ** / ** Created on <本地時間> ** / ** Report includes: Errors, Warnings, Exclusions **
//   （DRC 對話框的 Save… 只列 Show 勾選的嚴重度，數量與清單也只算那些：rec-pcb17 的 pcb17-report.rpt 是
//   「Report includes: Errors, Warnings」，其餘與 kicad-cli 的輸出逐字相同）
//   ** Found N DRC violations ** 後面每筆：`[類型]: 描述`、`    <規則>; <嚴重度>`、每個物件 `    @(x mm, y mm): 描述`（4 位小數）
//   ** Found N unconnected pads **（同樣的寫法）、** Found 0 Footprint errors **、** Ignored checks **（`    - 標題`）、** End of Report **
// 規則那一行見 drcRuleLine。
import { DRC_INCLUDE_ALL, drcIncluded, type DrcInclude, type DrcReport, type DrcViolation } from './types';

const f4 = (n: number): string => (Math.abs(n) < 5e-5 ? 0 : n).toFixed(4);

// 規則行（kicad-cli 10.0.8 的 42 份報告歸納，DECISIONS D15-21）：
//   描述括號以 netclass 'X'（或 netclass 'X' (diff pair)）開頭 → Rule: netclass 'X'…；rule 'name' → Rule: name；
//   Board Setup 的限制各有固定名稱（下表）；其餘（板子最小值、焊盤／封裝／區域的覆寫、沒有規則的檢查）→ Local override
const SETUP_RULE: Record<string, string> = {
  annular_width: 'board setup constraints',
  hole_to_hole: 'board setup constraints',
  connection_width: 'board setup constraints',
  copper_edge_clearance: 'board setup constraints edge',
  courtyards_overlap: 'board setup constraints courtyard',
  silk_edge_clearance: 'board setup constraints silk',
  silk_overlap: 'board setup constraints silk',
  solder_mask_bridge: 'board setup solder mask min width',
  text_height: 'board setup constraints silk text height',
  text_thickness: 'board setup constraints silk text thickness',
};

export function drcRuleLine(v: DrcViolation): string {
  if (v.rule) return `Rule: ${v.rule}`;
  const src = /\((.*)\)$/.exec(v.description)?.[1] ?? '';
  const nc = /^netclass '[^']*'(?: \(diff pair\))?/.exec(src);
  if (nc) return `Rule: ${nc[0]}`;
  const named = /^rule '(.*?)' /.exec(src);
  if (named) return `Rule: ${named[1]}`;
  const setup = SETUP_RULE[v.type];
  return setup ? `Rule: ${setup}` : 'Local override';
}

function violationText(v: DrcViolation): string[] {
  const sev = v.excluded ? `${v.severity} (excluded)` : v.severity;
  const out = [`[${v.type}]: ${v.description}`, `    ${drcRuleLine(v)}; ${sev}`];
  for (const it of v.items) out.push(`    @(${f4(it.pos.x)} mm, ${f4(it.pos.y)} mm): ${it.description}`);
  return out;
}

export function drcReportText(r: DrcReport, inc: DrcInclude = DRC_INCLUDE_ALL): string {
  const vs = r.violations.filter((v) => drcIncluded(v, inc));
  const us = r.unconnected.filter((v) => drcIncluded(v, inc));
  const names = [inc.errors && 'Errors', inc.warnings && 'Warnings', inc.exclusions && 'Exclusions'].filter(Boolean).join(', ');
  const lines = [
    `** Drc report for ${r.source} **`,
    `** Created on ${r.date} **`,
    `** Report includes: ${names} **`,
    '',
    `** Found ${vs.length} DRC violations **`,
    ...vs.flatMap(violationText),
    '',
    `** Found ${us.length} unconnected pads **`,
    ...us.flatMap(violationText),
    '',
    '** Found 0 Footprint errors **',
    '',
    '** Ignored checks **',
    ...r.ignored.map((c) => `    - ${c.description}`),
    '',
    '** End of Report **',
  ];
  return `${lines.join('\n')}\n`;
}
