// PCB 電路板設定（Board Setup）的早期原型：調校設定檔（v10）、設計規則約束、自訂規則解析與圖形化規則編輯器資料模型（疊層改在 stackup.ts，15-G）。
import { parse, SList } from '@webos/eda-core';

export interface TuningProfile {
  name: string;
  layer: string;
  trackWidthMm: number;
  diffPairGapMm?: number;
  meanderSpacingMm: number;
  meanderAmplitudeMm: number;
  propagationSpeedMmPerNs: number;
}

export interface DesignConstraints {
  minClearanceMm: number;
  minTrackWidthMm: number;
  minViaDiaMm: number;
  minViaDrillMm: number;
  minAnnularRingMm: number;
  minHoleToHoleMm: number;
  minSilkClearanceMm: number;
  minCreepageMm?: number;
}

export const DEFAULT_CONSTRAINTS: DesignConstraints = {
  minClearanceMm: 0.2,
  minTrackWidthMm: 0.2,
  minViaDiaMm: 0.6,
  minViaDrillMm: 0.3,
  // KiCad 10.0.8 沒設定時的值（rec-pcb6：過孔的訊息面板 `Min Annular Width: 0.1000 mm (from board setup constraints)`）
  minAnnularRingMm: 0.1,
  minHoleToHoleMm: 0.25,
  minSilkClearanceMm: 0.1,
  minCreepageMm: 0.5,
};

export interface CustomRule {
  name: string;
  condition: string;
  constraintKind: 'clearance' | 'track_width' | 'via_diameter' | 'via_drill' | 'creepage' | 'diff_pair_gap';
  minMm?: number;
  optMm?: number;
  maxMm?: number;
  layer?: string;
}

/** 解析 KiCad `.kicad_dru` 自訂規則文字（與圖形化規則編輯器互通）。 */
export function parseCustomRules(text: string): CustomRule[] {
  const cleaned = text
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')
    .trim();
  if (!cleaned) return [];
  const wrapped = `(dru ${cleaned})`;
  const root = parse(wrapped);
  const out: CustomRule[] = [];
  for (const r of root.children('rule')) {
    const name = r.argText(0) ?? 'unnamed';
    const cond = r.text('condition') ?? 'all';
    const cNode = r.child('constraint');
    const kind = (cNode?.argText(0) ?? 'clearance') as CustomRule['constraintKind'];
    const minNode = cNode?.child('min');
    const optNode = cNode?.child('opt');
    const maxNode = cNode?.child('max');
    const parseMm = (n?: SList): number | undefined => {
      const raw = n?.argText(0);
      if (!raw) return undefined;
      const m = /^([0-9.]+)\s*(mm|mil|in)?$/i.exec(raw.trim());
      if (!m) return undefined;
      const v = Number(m[1]);
      if (m[2]?.toLowerCase() === 'mil') return v * 0.0254;
      if (m[2]?.toLowerCase() === 'in') return v * 25.4;
      return v;
    };
    out.push({
      name,
      condition: cond,
      constraintKind: kind,
      minMm: parseMm(minNode),
      optMm: parseMm(optNode),
      maxMm: parseMm(maxNode),
      layer: r.text('layer'),
    });
  }
  return out;
}

export function serializeCustomRules(rules: readonly CustomRule[]): string {
  const lines = ['(version 1)', ''];
  for (const r of rules) {
    lines.push(`(rule "${r.name}"`);
    if (r.layer) lines.push(`  (layer "${r.layer}")`);
    lines.push(`  (condition "${r.condition}")`);
    const parts: string[] = [r.constraintKind];
    if (r.minMm !== undefined) parts.push(`(min ${r.minMm}mm)`);
    if (r.optMm !== undefined) parts.push(`(opt ${r.optMm}mm)`);
    if (r.maxMm !== undefined) parts.push(`(max ${r.maxMm}mm)`);
    lines.push(`  (constraint ${parts.join(' ')})`);
    lines.push(')');
  }
  return `${lines.join('\n')}\n`;
}
