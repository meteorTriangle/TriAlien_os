// DRC 的執行（15-F）：建立模型、依序跑各項檢查、套用嚴重度與排除清單，產生與 kicad-cli 相同結構的報告。
import { SList, type Vec2 } from '@webos/eda-core';
import { createGeom, type Geom } from '@webos/geom';
import { DrcBoard } from './model';
import { RuleEngine } from './engine';
import { boardRules, type BoardRules } from './rules';
import { drcSeverities, drcTitle, type DrcSeverities } from './settings';
import type { DrcItem, DrcReport, DrcViolation } from './types';
import { itemChecks } from './check-items';
import { connectionChecks } from './check-connect';
import { clearanceChecks } from './check-clearance';
import { edgeCheckList } from './check-edge';
import { courtyardChecks } from './check-courtyard';
import { KICAD_TYPE_CAP } from './compare';

export interface DrcOptions {
  /** `.kicad_pro` 的 JSON。 */
  project?: unknown;
  /** `.kicad_dru` 的文字。 */
  dru?: string;
  source?: string;
  date?: string;
}

export interface DrcContext {
  board: DrcBoard;
  geom: Geom;
  /** 1 nm 精度的 Geom（封裝外框的 0.005 mm 內縮比較要分得出 0.00999 與 0.01）。 */
  geomFine: Geom;
  engine: RuleEngine;
  rules: BoardRules;
  severities: DrcSeverities;
  project: unknown;
  /** 回報一筆違規；`detail` 是標題後面括號裡的說明（沒有就只有標題）。 */
  report(type: string, items: (SList | DrcItem)[], opts?: { detail?: string; suffix?: string; marker?: Vec2; layer?: string }): void;
  /** 這種類型是否要檢查（ignore 的不跑）。 */
  enabled(type: string): boolean;
  /** 一次 DRC 內共用的資料（例如銅層的幾何索引），第一次用到才建立。 */
  memo<T>(key: string, make: () => T): T;
}

export type DrcCheck = (ctx: DrcContext) => void;

/** 不受上限的類型（推定：KiCad 的銅箔間距測試不在每筆之間檢查上限；其他的只看過停在 199 或沒超過的）。 */
const UNLIMITED = new Set(['clearance', 'shorting_items', 'unconnected_items']);

interface Exclusion {
  type: string;
  uuids: string[];
  pos: Vec2;
  comment: string;
}

function readExclusions(project: unknown): Exclusion[] {
  const ex = (project as { board?: { design_settings?: { drc_exclusions?: unknown[] } } } | undefined)?.board?.design_settings?.drc_exclusions ?? [];
  const out: Exclusion[] = [];
  for (const e of ex) {
    const [key, comment] = Array.isArray(e) ? (e as [string, string]) : [String(e), ''];
    const f = String(key).split('|');
    if (f.length < 4) continue;
    const uuids = f.slice(3).filter((u) => u && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(u));
    out.push({ type: f[0]!, pos: { x: Number(f[1]) / 1e6, y: Number(f[2]) / 1e6 }, uuids, comment: comment ?? '' });
  }
  return out;
}

export async function runDrc(root: SList, opts: DrcOptions = {}): Promise<DrcReport> {
  const board = new DrcBoard(root);
  const geom = await createGeom();
  const geomFine = await createGeom({ precision: 6 });
  const severities = drcSeverities(opts.project);
  const rules = boardRules(opts.project);
  const exclusions = readExclusions(opts.project);
  const violations: DrcViolation[] = [];
  const unconnected: DrcViolation[] = [];
  const memo = new Map<string, unknown>();
  const count = new Map<string, number>();
  const ctx: DrcContext = {
    board,
    geom,
    geomFine,
    engine: new RuleEngine(board, opts.project, opts.dru),
    rules,
    severities,
    project: opts.project,
    enabled: (t) => severities.of(t) !== 'ignore',
    memo<T>(key: string, make: () => T): T {
      if (!memo.has(key)) memo.set(key, make());
      return memo.get(key) as T;
    },
    report(type, items, o = {}) {
      const sev = severities.of(type);
      if (sev === 'ignore') return;
      // 每種類型最多 199 筆，超過的不報（One-Air-Max drill_out_of_range、jetson lib_footprint_issues、vme silk_overlap
      // 都停在 199，保留的是檔案順序最前面的）；銅箔間距不受限（jetson clearance 357 筆）
      const n = (count.get(type) ?? 0) + 1;
      count.set(type, n);
      if (n > KICAD_TYPE_CAP && !UNLIMITED.has(type)) return;
      const its = items.map((i) => (i instanceof SList ? board.item(i) : i));
      let description = drcTitle(type);
      if (o.detail !== undefined) description += ` (${o.detail})`;
      if (o.suffix) description += o.suffix;
      const marker = o.marker ?? its[0]?.pos ?? { x: 0, y: 0 };
      const uu = its.map((i) => i.uuid).sort();
      const ex = exclusions.find((e) => e.type === type && e.uuids.length === uu.length && e.uuids.slice().sort().every((u, k) => u === uu[k]));
      const v: DrcViolation = { type, severity: sev, description, items: its, marker, layer: o.layer, excluded: !!ex };
      if (ex) v.comment = ex.comment;
      (type === 'unconnected_items' ? unconnected : violations).push(v);
    },
  };
  const timing = typeof process !== 'undefined' && process.env?.WEBOS_DRC_TIMING;
  for (const check of [...itemChecks, ...connectionChecks, ...clearanceChecks, ...edgeCheckList, ...courtyardChecks]) {
    const t0 = Date.now();
    check(ctx);
    if (timing) console.log(`${check.name} ${Date.now() - t0} ms`);
  }
  return { source: opts.source ?? '', date: opts.date ?? new Date().toISOString().slice(0, 19), violations, unconnected, ignored: severities.ignored() };
}
