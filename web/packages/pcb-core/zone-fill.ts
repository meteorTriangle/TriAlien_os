// PCB 覆銅填充引擎（Phase 15）：使用 @webos/geom (Clipper2 WASM) 進行外框扣除（不同網路焊盤／過孔／走線間距、高優先權覆銅、挖空區）與孤島移除。
import type { BoardShape, Vec2 } from '@webos/eda-core';
import { area, createGeom, type Path } from '@webos/geom';

export interface FilledZoneResult {
  zoneIndex: number;
  layer: string;
  polygons: Vec2[][];
  areaMm2: number;
}

function circlePoly(c: Vec2, r: number, segs = 16): Path {
  const out: Path = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    out.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r });
  }
  return out;
}

function rectPoly(c: Vec2, w: number, h: number): Path {
  const hw = w / 2;
  const hh = h / 2;
  return [
    { x: c.x - hw, y: c.y - hh },
    { x: c.x + hw, y: c.y - hh },
    { x: c.x + hw, y: c.y + hh },
    { x: c.x - hw, y: c.y + hh },
  ];
}

function trackCapsulePoly(a: Vec2, b: Vec2, halfWidth: number): Path {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-9) return circlePoly(a, halfWidth, 12);
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy * halfWidth;
  const ny = ux * halfWidth;
  return [
    { x: a.x - ux * halfWidth + nx, y: a.y - uy * halfWidth + ny },
    { x: b.x + ux * halfWidth + nx, y: b.y + uy * halfWidth + ny },
    { x: b.x + ux * halfWidth - nx, y: b.y + uy * halfWidth - ny },
    { x: a.x - ux * halfWidth - nx, y: a.y - uy * halfWidth - ny },
  ];
}

/** 填充單一板面所有非 keepout 覆銅區（依 priority 由高到低處理，支援不同網路間距、挖空區與孤島移除）。 */
export async function fillAllZones(
  board: BoardShape,
  opts: { clearanceMm?: number; minIslandAreaMm2?: number } = {},
): Promise<FilledZoneResult[]> {
  const geom = await createGeom();
  const clearance = opts.clearanceMm ?? 0.25;
  const minIsland = opts.minIslandAreaMm2 ?? 0.5;

  const copperZones = board.zones
    .map((z, index) => ({ z, index }))
    .filter((x) => !x.z.keepout && x.z.outline.length >= 3)
    .sort((a, b) => b.z.priority - a.z.priority);

  const keepouts = board.zones.filter((z) => z.keepout && z.outline.length >= 3);
  const results: FilledZoneResult[] = [];

  for (const { z, index } of copperZones) {
    for (const layer of z.layers) {
      let polys: Path[] = [z.outline.map((p) => ({ x: p.x, y: p.y }))];
      const holes: Path[] = [];

      // 1. 扣除 keepout 挖空區
      for (const ko of keepouts) {
        if (ko.layers.includes(layer) || ko.layers.includes('*.Cu')) {
          holes.push(ko.outline.map((p) => ({ x: p.x, y: p.y })));
        }
      }

      // 2. 扣除不同網路的焊盤
      for (const fp of board.footprints) {
        for (const pp of fp.pads) {
          if (pp.pad.net && z.net && pp.pad.net === z.net) continue;
          if (!pp.pad.layers.includes(layer) && !pp.pad.layers.includes('*.Cu')) continue;
          const center = { x: fp.at.x + pp.pad.at.x, y: fp.at.y + pp.pad.at.y };
          holes.push(rectPoly(center, pp.pad.size.x + clearance * 2, pp.pad.size.y + clearance * 2));
        }
      }

      // 3. 扣除不同網路的走線與過孔
      for (const tr of board.tracks) {
        if (tr.layer !== layer) continue;
        if (tr.net && z.net && tr.net === z.net) continue;
        holes.push(trackCapsulePoly(tr.start, tr.end, tr.width / 2 + clearance));
      }
      for (const v of board.vias) {
        if (v.net && z.net && v.net === z.net) continue;
        holes.push(circlePoly(v.at, v.size / 2 + clearance));
      }

      // 4. 扣除更高優先權的覆銅
      for (const other of copperZones) {
        if (other.index === index || other.z.priority <= z.priority) continue;
        if (other.z.layers.includes(layer)) {
          holes.push(other.z.outline.map((p) => ({ x: p.x, y: p.y })));
        }
      }

      if (holes.length > 0) {
        polys = geom.difference(polys, holes);
      }

      // 5. 移除過小的孤島
      const kept = polys.filter((p) => Math.abs(area(p)) >= minIsland);
      const areaMm2 = Math.abs(kept.reduce((s, p) => s + area(p), 0));
      results.push({ zoneIndex: index, layer, polygons: kept, areaMm2 });
    }
  }

  return results;
}
