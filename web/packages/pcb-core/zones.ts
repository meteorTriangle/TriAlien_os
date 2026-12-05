// PCB 覆銅、Teardrop、網路檢查器與板面統計（Phase 15）
import type { BoardShape } from '@webos/eda-core';

// ───────────── 覆銅管理器與填充面積估算 ─────────────

export interface ZoneSummary {
  name: string;
  net: string;
  layers: string[];
  priority: number;
  filled: boolean;
  areaMm2: number;
}

export function polygonAreaMm2(pts: readonly { x: number; y: number }[]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    sum += pts[j]!.x * pts[i]!.y - pts[i]!.x * pts[j]!.y;
  }
  return Math.abs(sum) / 2;
}

export function summarizeZones(board: BoardShape): ZoneSummary[] {
  return board.zones.map((z, i) => ({
    name: z.name || `Zone_${i + 1}`,
    net: z.net ?? '',
    layers: z.layers,
    priority: z.priority,
    filled: z.filled.length > 0,
    areaMm2: z.filled.reduce((s, p) => s + polygonAreaMm2(p.pts), 0) || polygonAreaMm2(z.outline),
  }));
}

// ───────────── Teardrop（淚滴）參數 ─────────────

export interface TeardropSpec {
  enabled: boolean;
  bestLengthRatio: number;
  maxLengthMm: number;
  bestWidthRatio: number;
  maxWidthMm: number;
  allowTwoSegments: boolean;
}

export const DEFAULT_TEARDROP: TeardropSpec = {
  enabled: true,
  bestLengthRatio: 0.5,
  maxLengthMm: 1.0,
  bestWidthRatio: 1.0,
  maxWidthMm: 2.0,
  allowTwoSegments: true,
};

export function computeTeardropDims(padDiaMm: number, trackWidthMm: number, spec: TeardropSpec = DEFAULT_TEARDROP): { lengthMm: number; widthMm: number } {
  const lengthMm = Math.min(spec.maxLengthMm, Math.max(trackWidthMm * 0.5, padDiaMm * spec.bestLengthRatio));
  const widthMm = Math.min(spec.maxWidthMm, Math.max(trackWidthMm, padDiaMm * spec.bestWidthRatio));
  return { lengthMm, widthMm };
}

// ───────────── 網路檢查器（Net Inspector） ─────────────

export interface NetStats {
  name: string;
  code: number;
  padCount: number;
  trackLengthMm: number;
  viaCount: number;
}

export function inspectNets(board: BoardShape): NetStats[] {
  const map = new Map<string, NetStats>();
  const ensure = (name: string, code = 0): NetStats => {
    let s = map.get(name);
    if (!s) {
      s = { name, code, padCount: 0, trackLengthMm: 0, viaCount: 0 };
      map.set(name, s);
    }
    return s;
  };
  for (const n of board.nets) ensure(n.name, n.code);
  for (const fp of board.footprints) {
    for (const p of fp.pads) if (p.net) ensure(p.net).padCount++;
  }
  for (const seg of board.tracks) {
    if (seg.net) ensure(seg.net).trackLengthMm += Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
  }
  for (const v of board.vias) {
    if (v.net) ensure(v.net).viaCount++;
  }
  return [...map.values()].sort((a, b) => a.code - b.code || a.name.localeCompare(b.name));
}
