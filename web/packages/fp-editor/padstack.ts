// 封裝編輯器進階功能（Phase 14 / PARITY §4.5）：
// Padstack（各層不同尺寸/形狀）、Net Tie 焊盤組、【v10】跳線焊盤組、【v10】內層與私有層物件檢查、自動 Courtyard、封裝檢查器與函式庫比對。
import { FootprintDoc, SList, list, sym, type FootprintShape, type Pad } from '@webos/eda-core';

// ───────────── Padstack（各層不同焊盤形狀/尺寸） ─────────────

export interface PadstackLayerDef {
  layer: string;
  shape: 'circle' | 'rect' | 'oval' | 'roundrect' | 'trapezoid';
  size: { x: number; y: number };
  offset?: { x: number; y: number };
}

export function buildPadstackNode(padNumber: string, at: { x: number; y: number }, layers: readonly PadstackLayerDef[]): SList {
  const layerNodes = layers.map((l) => {
    const n = list('layer', l.layer, list('shape', sym(l.shape)), list('size', l.size.x, l.size.y));
    if (l.offset) n.push(list('offset', l.offset.x, l.offset.y));
    return n;
  });
  return list('padstack', padNumber, list('at', at.x, at.y), ...layerNodes);
}

// ───────────── Net Tie 與【v10】跳線焊盤組 ─────────────

export function setNetTiePadGroups(doc: FootprintDoc, groups: readonly string[]): void {
  for (const old of doc.root.children('net_tie_pad_groups')) doc.root.remove(old);
  if (groups.length > 0) doc.root.push(list('net_tie_pad_groups', ...groups));
}

export function getNetTiePadGroups(doc: FootprintDoc): string[] {
  return doc.root.child('net_tie_pad_groups')?.items.slice(1).filter((x): x is string => typeof x === 'string') ?? [];
}

export function setJumperPadGroups(doc: FootprintDoc, groups: readonly (readonly string[])[]): void {
  for (const old of doc.root.children('jumper_pad_groups')) doc.root.remove(old);
  if (groups.length > 0) {
    doc.root.push(list('jumper_pad_groups', ...groups.map((g) => list('group', ...g))));
  }
}

export function getJumperPadGroups(doc: FootprintDoc): string[][] {
  const node = doc.root.child('jumper_pad_groups');
  if (!node) return [];
  return node.children('group').map((g) => g.items.slice(1).filter((x): x is string => typeof x === 'string'));
}

// ───────────── 自動 Courtyard（包覆全部焊盤 + 幾何圖形外框） ─────────────

export function generateCourtyard(doc: FootprintDoc, marginMm = 0.25, layer = 'F.CrtYd'): { minX: number; minY: number; maxX: number; maxY: number } {
  const s = doc.shape();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const p of s.pads) {
    expand(p.at.x - p.size.x / 2, p.at.y - p.size.y / 2);
    expand(p.at.x + p.size.x / 2, p.at.y + p.size.y / 2);
  }
  for (const g of s.graphics) {
    if (g.layer === layer) continue;
    if (g.kind === 'line' || g.kind === 'rect') {
      expand(g.start.x, g.start.y);
      expand(g.end.x, g.end.y);
    } else if (g.kind === 'circle') {
      const r = Math.hypot(g.end.x - g.center.x, g.end.y - g.center.y);
      expand(g.center.x - r, g.center.y - r);
      expand(g.center.x + r, g.center.y + r);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = -1;
    minY = -1;
    maxX = 1;
    maxY = 1;
  }
  const box = { minX: minX - marginMm, minY: minY - marginMm, maxX: maxX + marginMm, maxY: maxY + marginMm };
  doc.addRect({ x: box.minX, y: box.minY }, { x: box.maxX, y: box.maxY }, { layer, width: 0.05 });
  return box;
}

// ───────────── 封裝檢查器（Footprint Checker）與函式庫比對 ─────────────

export interface FootprintIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export function isInnerOrPrivateLayer(layer: string): boolean {
  return /^In\d+\.Cu$/.test(layer) || /^User\.\w+$/.test(layer);
}

export function checkFootprint(doc: FootprintDoc): FootprintIssue[] {
  const s = doc.shape();
  const issues: FootprintIssue[] = [];
  if (!s.graphics.some((g) => g.layer === 'F.CrtYd' || g.layer === 'B.CrtYd')) {
    issues.push({ severity: 'warning', code: 'missing_courtyard', message: 'Footprint has no courtyard (F.CrtYd / B.CrtYd).' });
  }
  const seen = new Set<string>();
  for (const p of s.pads) {
    if (!p.number && p.type !== 'np_thru_hole') {
      issues.push({ severity: 'warning', code: 'unnumbered_pad', message: `Pad at (${p.at.x}, ${p.at.y}) has empty pad number.` });
    }
    if (p.number && seen.has(p.number)) {
      issues.push({ severity: 'warning', code: 'duplicate_pad', message: `Duplicate pad number "${p.number}".` });
    }
    if (p.number) seen.add(p.number);
    if ((p.type === 'thru_hole' || p.type === 'np_thru_hole') && (!p.drill || p.drill.x <= 0)) {
      issues.push({ severity: 'error', code: 'missing_drill', message: `Through-hole pad "${p.number}" has no valid drill.` });
    }
  }
  return issues;
}

export interface FootprintDiff {
  padCountA: number;
  padCountB: number;
  addedPads: string[];
  removedPads: string[];
  movedPads: string[];
  equal: boolean;
}

export function diffFootprint(a: FootprintShape, b: FootprintShape): FootprintDiff {
  const mapA = new Map<string, Pad>(a.pads.map((p) => [p.number, p]));
  const mapB = new Map<string, Pad>(b.pads.map((p) => [p.number, p]));
  const addedPads: string[] = [];
  const removedPads: string[] = [];
  const movedPads: string[] = [];
  for (const [k, pb] of mapB) {
    const pa = mapA.get(k);
    if (!pa) addedPads.push(k);
    else if (Math.hypot(pa.at.x - pb.at.x, pa.at.y - pb.at.y) > 0.001 || Math.hypot(pa.size.x - pb.size.x, pa.size.y - pb.size.y) > 0.001) {
      movedPads.push(k);
    }
  }
  for (const k of mapA.keys()) if (!mapB.has(k)) removedPads.push(k);
  return {
    padCountA: a.pads.length,
    padCountB: b.pads.length,
    addedPads,
    removedPads,
    movedPads,
    equal: addedPads.length === 0 && removedPads.length === 0 && movedPads.length === 0 && a.pads.length === b.pads.length,
  };
}
