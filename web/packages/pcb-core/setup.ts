// PCB 電路板設定（Board Setup）：實體疊層（含介電與阻抗）、調校設定檔（v10）、設計規則約束、自訂規則解析與圖形化規則編輯器資料模型。
import { parse, SList } from '@webos/eda-core';

export interface StackupLayer {
  name: string;
  type: 'copper' | 'core' | 'prepreg' | 'Top Solder Mask' | 'Bottom Solder Mask' | 'Top Silk Screen' | 'Bottom Silk Screen';
  thicknessMm: number;
  material?: string;
  epsilonR?: number;
  lossTangent?: number;
  impedanceOhms?: number;
}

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

export function defaultStackup(copperLayers = 2, totalThicknessMm = 1.6): StackupLayer[] {
  if (copperLayers === 2) {
    return [
      { name: 'Top Silk Screen', type: 'Top Silk Screen', thicknessMm: 0.01 },
      { name: 'Top Solder Mask', type: 'Top Solder Mask', thicknessMm: 0.01 },
      { name: 'F.Cu', type: 'copper', thicknessMm: 0.035 },
      { name: 'dielectric 1', type: 'core', thicknessMm: totalThicknessMm - 0.07, material: 'FR4', epsilonR: 4.5, lossTangent: 0.02 },
      { name: 'B.Cu', type: 'copper', thicknessMm: 0.035 },
      { name: 'Bottom Solder Mask', type: 'Bottom Solder Mask', thicknessMm: 0.01 },
      { name: 'Bottom Silk Screen', type: 'Bottom Silk Screen', thicknessMm: 0.01 },
    ];
  }
  const out: StackupLayer[] = [
    { name: 'Top Silk Screen', type: 'Top Silk Screen', thicknessMm: 0.01 },
    { name: 'Top Solder Mask', type: 'Top Solder Mask', thicknessMm: 0.01 },
    { name: 'F.Cu', type: 'copper', thicknessMm: 0.035 },
  ];
  const dieThick = (totalThicknessMm - copperLayers * 0.035) / (copperLayers - 1);
  for (let i = 1; i <= copperLayers - 2; i++) {
    out.push({ name: `dielectric ${i}`, type: i % 2 === 1 ? 'prepreg' : 'core', thicknessMm: dieThick, material: 'FR4', epsilonR: 4.5, lossTangent: 0.02 });
    out.push({ name: `In${i}.Cu`, type: 'copper', thicknessMm: 0.035 });
  }
  out.push({ name: `dielectric ${copperLayers - 1}`, type: 'prepreg', thicknessMm: dieThick, material: 'FR4', epsilonR: 4.5, lossTangent: 0.02 });
  out.push({ name: 'B.Cu', type: 'copper', thicknessMm: 0.035 });
  out.push({ name: 'Bottom Solder Mask', type: 'Bottom Solder Mask', thicknessMm: 0.01 });
  out.push({ name: 'Bottom Silk Screen', type: 'Bottom Silk Screen', thicknessMm: 0.01 });
  return out;
}
