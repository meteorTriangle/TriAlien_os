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
import { lengthChecks } from './check-length';
import { KICAD_TYPE_CAP } from './compare';
import { applyExclusions, readExclusions } from './exclusions';

export interface DrcOptions {
  /** `.kicad_pro` 的 JSON。 */
  project?: unknown;
  /** `.kicad_dru` 的文字。 */
  dru?: string;
  source?: string;
  date?: string;
  /** 每做完一項檢查呼叫一次（DRC 對話框的進度條）。 */
  progress?: (done: number, total: number) => void;
  /** 取消（對話框關閉或重新執行）。 */
  signal?: AbortSignal;
  /** Report All Errors for Each Track（kicad-cli --all-track-errors）：每條走線的每個間距違規都報。 */
  allTrackErrors?: boolean;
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
  /** Report All Errors for Each Track。 */
  allTrackErrors: boolean;
  /** 回報一筆違規；`detail` 是標題後面括號裡的說明（沒有就只有標題）。 */
  report(type: string, items: (SList | DrcItem)[], opts?: { detail?: string; suffix?: string; marker?: Vec2; layer?: string; rule?: string }): void;
  /** 這種類型是否要檢查（ignore 的不跑）。 */
  enabled(type: string): boolean;
  /** 一次 DRC 內共用的資料（例如銅層的幾何索引），第一次用到才建立。 */
  memo<T>(key: string, make: () => T): T;
}

export type DrcCheck = (ctx: DrcContext) => void;

/** 不受上限的類型（推定：KiCad 的銅箔間距測試不在每筆之間檢查上限；其他的只看過停在 199 或沒超過的）。 */
const UNLIMITED = new Set(['clearance', 'shorting_items', 'unconnected_items']);

// 違規在報告裡的先後：KiCad 10 的各項檢查有一部分並行執行，分組的先後在大板子上不完全固定；這裡用 42 份 kicad-cli
// 報告裡最常見的順序（DECISIONS D15-21）：外框 → 環寬 → 銅箔間距（clearance／shorting／交叉，同組交錯）→ 庭院 → 板邊 →
// 防焊橋接 → 連線（懸空、孤島）→ 長度與寬度 → 區域與焊盤堆疊 → 鑽孔 → 絲印板邊 → 孔位 → 文字 → 封裝庫 → 絲印重疊
const TYPE_ORDER: string[][] = [
  ['invalid_outline'],
  ['annular_width'],
  ['clearance', 'shorting_items', 'tracks_crossing'],
  ['courtyards_overlap', 'pth_inside_courtyard', 'npth_inside_courtyard', 'missing_courtyard', 'malformed_courtyard', 'footprint_type_mismatch'],
  ['copper_edge_clearance'],
  ['solder_mask_bridge'],
  ['track_dangling', 'via_dangling', 'isolated_copper', 'starved_thermal'],
  ['length_out_of_range', 'skew_out_of_range', 'connection_width', 'track_width', 'via_diameter'],
  ['zones_intersect', 'padstack', 'padstack_invalid'],
  ['drill_out_of_range', 'microvia_drill_out_of_range'],
  ['silk_edge_clearance'],
  ['holes_co_located', 'hole_to_hole'],
  ['text_thickness', 'text_height'],
  ['lib_footprint_issues', 'lib_footprint_mismatch'],
  ['silk_overlap', 'silk_over_copper', 'nonmirrored_text_on_back_layer', 'mirrored_text_on_front_layer'],
];
const TYPE_RANK = new Map(TYPE_ORDER.flatMap((g, i) => g.map((t) => [t, i] as const)));
const TYPE_RANK_LAST = TYPE_ORDER.length;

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
    allTrackErrors: !!opts.allTrackErrors,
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
      const v: DrcViolation = { type, severity: sev, description, items: its, marker, layer: o.layer, excluded: false };
      if (o.rule) v.rule = o.rule;
      (type === 'unconnected_items' ? unconnected : violations).push(v);
    },
  };
  const timing = typeof process !== 'undefined' && process.env?.WEBOS_DRC_TIMING;
  const checks = [...itemChecks, ...connectionChecks, ...clearanceChecks, ...edgeCheckList, ...courtyardChecks, ...lengthChecks];
  for (const [i, check] of checks.entries()) {
    opts.signal?.throwIfAborted();
    opts.progress?.(i, checks.length);
    const t0 = Date.now();
    check(ctx);
    if (timing) console.log(`${check.name} ${Date.now() - t0} ms`);
  }
  applyExclusions(exclusions, [...violations, ...unconnected]);
  // 報告與對話框的順序照 KiCad 的檢查項目分組（同組內保持發現順序）
  const ranked = violations.map((v, i) => ({ v, i, r: TYPE_RANK.get(v.type) ?? TYPE_RANK_LAST }));
  ranked.sort((a, b) => a.r - b.r || a.i - b.i);
  return {
    source: opts.source ?? '',
    date: opts.date ?? new Date().toISOString().slice(0, 19),
    violations: ranked.map((x) => x.v),
    unconnected,
    ignored: severities.ignored(),
  };
}
