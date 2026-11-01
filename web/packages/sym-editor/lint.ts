// 符號驗證（lint）：回傳問題清單，不修改文件。
import { SymbolLibDoc, extractSymbol, type SList, type SymPin } from '@webos/eda-core';
import { parseSubName, subsOf } from './subsym';
import type { LintIssue } from './types';

const GRID_EPS = 1e-3;
const compat = (a: number, b: number): boolean => a === 0 || b === 0 || a === b;
const offGrid = (v: number, grid: number): boolean => Math.abs(v / grid - Math.round(v / grid)) * grid > GRID_EPS;

export interface LintOptions {
  /** 連線格點（mm）；KiCad 預設 1.27（50 mil）。 */
  grid?: number;
}

export function lintSymbol(doc: SymbolLibDoc, name: string, opts: LintOptions = {}): LintIssue[] {
  const grid = opts.grid ?? 1.27;
  const out: LintIssue[] = [];
  const add = (severity: LintIssue['severity'], code: string, message: string, extra: Partial<LintIssue> = {}): void => void out.push({ severity, code, message, symbol: name, ...extra });
  const own = doc.symbolNode(name);
  if (!own) return out;

  let resolved: SList | undefined;
  try {
    resolved = doc.resolve(name);
  } catch (e) {
    add('error', 'derived-parent', e instanceof Error ? e.message : String(e));
    return out;
  }
  if (!resolved) return out;

  const props = new Map<string, string>();
  for (const p of resolved.children('property')) if (!props.has(p.argText(0) ?? '')) props.set(p.argText(0) ?? '', p.argText(1) ?? '');
  const ref = props.get('Reference');
  if (ref === undefined || ref.trim() === '') add('error', 'missing-reference', '缺少 Reference（參考編號前綴）');
  const value = props.get('Value');
  if (value === undefined || value.trim() === '') add('error', 'missing-value', '缺少 Value');
  for (const f of ['Footprint', 'Datasheet', 'Description']) if (!props.has(f)) add('warning', 'missing-field', `缺少必備欄位 ${f}`);
  const isPower = resolved.has('power');
  if (isPower && ref !== undefined && ref !== '' && !ref.startsWith('#')) add('warning', 'power-reference', `電源符號的 Reference 應以 # 開頭（目前「${ref}」）`);

  const ownerNode = (() => {
    let cur: SList = own;
    const seen = new Set<SList>();
    while (cur.text('extends') !== undefined && !seen.has(cur)) {
      seen.add(cur);
      cur = doc.symbolNode(cur.text('extends')!) ?? cur;
      if (seen.has(cur)) break;
    }
    return cur;
  })();
  const ownerName = ownerNode.argText(0) ?? name;

  for (const s of ownerNode.children('symbol')) {
    const sn = s.argText(0) ?? '';
    if (!parseSubName(ownerName, sn)) add('error', 'bad-subsymbol-name', `子符號名稱「${sn}」不符合 ${ownerName}_<單元>_<body style>`);
  }
  const subs = subsOf(ownerNode);
  const shape = extractSymbol(resolved);
  const pins = shape.pins;
  const jumpers = resolved.flag('duplicate_pin_numbers_are_jumpers', false);

  if (pins.length === 0) add('warning', 'no-pins', '符號沒有任何腳位');

  const where = (p: SymPin) => ({ unit: p.unit, bodyStyle: p.bodyStyle, pin: p.number, at: { x: p.at.x, y: p.at.y } });
  for (const p of pins) {
    if (p.number.trim() === '') add('error', 'pin-number-empty', `腳位「${p.name}」沒有編號`, where(p));
    if (offGrid(p.at.x, grid) || offGrid(p.at.y, grid)) add('warning', 'pin-off-grid', `腳位 ${p.number}（${p.name}）不在 ${grid} mm 格點上：(${p.at.x}, ${p.at.y})`, where(p));
  }

  const seen = new Set<string>();
  for (let i = 0; i < pins.length; i++) {
    for (let j = i + 1; j < pins.length; j++) {
      const a = pins[i]!;
      const b = pins[j]!;
      if (!compat(a.unit, b.unit) || !compat(a.bodyStyle, b.bodyStyle)) continue;
      if (a.number === b.number && a.number !== '') {
        const key = `${a.unit}/${a.bodyStyle}/${a.number}`;
        if (seen.has(key)) continue;
        seen.add(key);
        add(jumpers ? 'info' : 'error', 'dup-pin-number', `單元 ${a.unit || '共用'} 內腳位編號 ${a.number} 重複（${a.name}、${b.name}）${jumpers ? '；已啟用「重複編號視為跳線」' : ''}`, where(a));
      } else if (Math.abs(a.at.x - b.at.x) < GRID_EPS && Math.abs(a.at.y - b.at.y) < GRID_EPS) {
        add('warning', 'pin-overlap', `腳位 ${a.number} 與 ${b.number} 位置重疊 (${a.at.x}, ${a.at.y})`, where(a));
      }
    }
  }

  const unitNums = [...new Set(subs.filter((s) => s.unit > 0).map((s) => s.unit))].sort((a, b) => a - b);
  const maxUnit = unitNums.length ? unitNums[unitNums.length - 1]! : 1;
  for (let u = 1; u <= maxUnit; u++) if (!unitNums.includes(u) && unitNums.length > 0) add('error', 'unit-gap', `單元編號不連續：缺少單元 ${u}`, { unit: u });
  if (maxUnit > 1) for (const u of unitNums) if (!pins.some((p) => p.unit === u || p.unit === 0)) add('warning', 'unit-no-pins', `單元 ${u} 沒有任何腳位`, { unit: u });

  const bsNode = ownerNode.child('body_styles');
  const declared = bsNode !== undefined;
  const maxStyle = subs.reduce((m, s) => Math.max(m, s.bodyStyle), 1);
  if (declared && maxStyle < 2) add('warning', 'bodystyle-missing', '宣告了 body_styles，但沒有 body style 2 的內容');
  if (!declared && maxStyle >= 2) add('warning', 'bodystyle-undeclared', '有 body style 2 的內容，但缺少 (body_styles demorgan) 宣告');
  if (maxStyle >= 2) {
    for (const u of unitNums) {
      const set = (style: number): string => pins.filter((p) => compat(p.unit, u) && (p.bodyStyle === 0 || p.bodyStyle === style)).map((p) => p.number).sort().join(',');
      if (set(1) !== set(2)) add('error', 'bodystyle-pin-mismatch', `單元 ${u} 的 body style 1 與 2 腳位集合不同`, { unit: u });
    }
  }
  return out;
}
