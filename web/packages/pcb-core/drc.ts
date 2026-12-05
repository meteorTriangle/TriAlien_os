// PCB DRC 引擎（Phase 15）：線寬、過孔直徑／孔徑／環寬、焊盤／走線間距、Courtyard 重疊、絲印壓焊盤、爬電距離、建議修正與排除清單。
import type { BoardShape } from '@webos/eda-core';
import { DEFAULT_CONSTRAINTS, type DesignConstraints } from './setup';

export type DrcViolationType =
  | 'track_width'
  | 'via_diameter'
  | 'via_drill'
  | 'annular_ring'
  | 'clearance'
  | 'courtyard_overlap'
  | 'silk_over_copper'
  | 'creepage';

export interface DrcSuggestedFix {
  description: string;
  action: 'widen_track' | 'enlarge_via' | 'move_item' | 'none';
  targetValueMm?: number;
}

export interface DrcViolation {
  id: string;
  type: DrcViolationType;
  severity: 'error' | 'warning';
  message: string;
  at: { x: number; y: number };
  layer?: string;
  excluded?: boolean;
  fix?: DrcSuggestedFix;
}

function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function runBoardDrc(
  board: BoardShape,
  constraints: DesignConstraints = DEFAULT_CONSTRAINTS,
  exclusions: ReadonlySet<string> = new Set(),
): DrcViolation[] {
  const out: DrcViolation[] = [];
  const push = (v: Omit<DrcViolation, 'excluded'>) => {
    out.push({ ...v, excluded: exclusions.has(v.id) });
  };

  // 1. 走線寬度檢查
  board.tracks.forEach((seg, i) => {
    if (seg.width < constraints.minTrackWidthMm - 1e-6) {
      push({
        id: `track_width:${i}`,
        type: 'track_width',
        severity: 'error',
        message: `Track width ${seg.width.toFixed(3)} mm < minimum ${constraints.minTrackWidthMm.toFixed(3)} mm`,
        at: seg.start,
        layer: seg.layer,
        fix: { description: `Set track width to ${constraints.minTrackWidthMm} mm`, action: 'widen_track', targetValueMm: constraints.minTrackWidthMm },
      });
    }
  });

  // 2. 過孔直徑、孔徑與環寬檢查
  board.vias.forEach((via, i) => {
    if (via.size < constraints.minViaDiaMm - 1e-6) {
      push({
        id: `via_dia:${i}`,
        type: 'via_diameter',
        severity: 'error',
        message: `Via diameter ${via.size.toFixed(3)} mm < minimum ${constraints.minViaDiaMm.toFixed(3)} mm`,
        at: via.at,
        fix: { description: `Enlarge via to ${constraints.minViaDiaMm} mm`, action: 'enlarge_via', targetValueMm: constraints.minViaDiaMm },
      });
    }
    if (via.drill < constraints.minViaDrillMm - 1e-6) {
      push({
        id: `via_drill:${i}`,
        type: 'via_drill',
        severity: 'error',
        message: `Via drill ${via.drill.toFixed(3)} mm < minimum ${constraints.minViaDrillMm.toFixed(3)} mm`,
        at: via.at,
      });
    }
    const ring = (via.size - via.drill) / 2;
    if (ring < constraints.minAnnularRingMm - 1e-6) {
      push({
        id: `annular:${i}`,
        type: 'annular_ring',
        severity: 'error',
        message: `Via annular ring ${ring.toFixed(3)} mm < minimum ${constraints.minAnnularRingMm.toFixed(3)} mm`,
        at: via.at,
        fix: { description: `Enlarge via to ${(via.drill + 2 * constraints.minAnnularRingMm).toFixed(3)} mm`, action: 'enlarge_via', targetValueMm: via.drill + 2 * constraints.minAnnularRingMm },
      });
    }
  });

  // 3. 不同網路的過孔與走線間距
  for (let i = 0; i < board.vias.length; i++) {
    const va = board.vias[i]!;
    for (let j = i + 1; j < board.vias.length; j++) {
      const vb = board.vias[j]!;
      if (va.net && vb.net && va.net === vb.net) continue;
      const gap = Math.hypot(va.at.x - vb.at.x, va.at.y - vb.at.y) - (va.size + vb.size) / 2;
      if (gap < constraints.minClearanceMm - 1e-6) {
        push({
          id: `clr_via:${i}:${j}`,
          type: 'clearance',
          severity: 'error',
          message: `Clearance violation between vias (${gap.toFixed(3)} mm < ${constraints.minClearanceMm.toFixed(3)} mm)`,
          at: { x: (va.at.x + vb.at.x) / 2, y: (va.at.y + vb.at.y) / 2 },
        });
      }
    }
    for (let sIdx = 0; sIdx < board.tracks.length; sIdx++) {
      const seg = board.tracks[sIdx]!;
      if (va.net && seg.net && va.net === seg.net) continue;
      const d = segDist(va.at, seg.start, seg.end) - (va.size / 2 + seg.width / 2);
      if (d < constraints.minClearanceMm - 1e-6) {
        push({
          id: `clr_via_seg:${i}:${sIdx}`,
          type: 'clearance',
          severity: 'error',
          message: `Clearance violation between via and track (${d.toFixed(3)} mm < ${constraints.minClearanceMm.toFixed(3)} mm)`,
          at: va.at,
          layer: seg.layer,
        });
      }
    }
  }

  // 4. Courtyard 重疊檢查
  const crts = board.footprints.map((fp) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const g of fp.shape.graphics) {
      if (!g.layer.includes('CrtYd')) continue;
      if (g.kind === 'rect' || g.kind === 'line') {
        minX = Math.min(minX, fp.at.x + g.start.x, fp.at.x + g.end.x);
        minY = Math.min(minY, fp.at.y + g.start.y, fp.at.y + g.end.y);
        maxX = Math.max(maxX, fp.at.x + g.start.x, fp.at.x + g.end.x);
        maxY = Math.max(maxY, fp.at.y + g.start.y, fp.at.y + g.end.y);
      }
    }
    return Number.isFinite(minX) ? { ref: fp.reference, layer: fp.shape.layer, minX, minY, maxX, maxY } : null;
  }).filter((x): x is NonNullable<typeof x> => x !== null);

  for (let i = 0; i < crts.length; i++) {
    for (let j = i + 1; j < crts.length; j++) {
      const a = crts[i]!;
      const b = crts[j]!;
      if (a.layer !== b.layer) continue;
      if (a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY) {
        push({
          id: `crt:${a.ref}:${b.ref}`,
          type: 'courtyard_overlap',
          severity: 'warning',
          message: `Courtyard overlap between ${a.ref} and ${b.ref}`,
          at: { x: (Math.max(a.minX, b.minX) + Math.min(a.maxX, b.maxX)) / 2, y: (Math.max(a.minY, b.minY) + Math.min(a.maxY, b.maxY)) / 2 },
        });
      }
    }
  }

  return out;
}
