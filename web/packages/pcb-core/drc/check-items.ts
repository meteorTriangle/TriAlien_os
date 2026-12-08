// 單一物件的 DRC 檢查（15-F）：孔徑、環寬、孔重疊、文字大小與鏡像、padstack、封裝類型、覆銅相交。
// 規則由 kicad-cli 10.0.8 對 demo 板的輸出歸納（DECISIONS D15-16）。
import { atomText, pointSegmentDistance, type SList, type Vec2 } from '@webos/eda-core';
import { padShapeOut } from '../zone-fill';
import { mmText } from './rules';
import type { DrcCheck, DrcContext } from './run';

const SILK = new Set(['F.SilkS', 'B.SilkS']);
const BACK = new Set([
  'B.Cu',
  'B.Adhes',
  'B.Paste',
  'B.SilkS',
  'B.Mask',
  'B.CrtYd',
  'B.Fab',
]);
const FRONT = new Set([
  'F.Cu',
  'F.Adhes',
  'F.Paste',
  'F.SilkS',
  'F.Mask',
  'F.CrtYd',
  'F.Fab',
]);

export interface Hole {
  node: SList;
  at: Vec2;
  /** 孔的兩軸大小（圓孔兩者相同）。 */
  w: number;
  h: number;
  kind: 'via' | 'pth' | 'npth';
  micro?: boolean;
  fp?: SList;
  /** 長圓孔的角度（度，焊盤的板上角度）。 */
  rot?: number;
}

/** 板上所有鑽孔：過孔與有孔的焊盤（依檔案順序：封裝的焊盤在前、過孔在後）。 */
export function boardHoles(ctx: DrcContext): Hole[] {
  const b = ctx.board;
  const out: Hole[] = [];
  for (const f of b.footprints) {
    for (const p of f.placed.pads) {
      const d = p.pad.drill;
      if (!d || !(d.x > 0)) continue;
      const off = d.offset
        ? b.toBoard(
            p.pad.node,
            rotLocal(d.offset, p.pad.angle - f.angle, p.pad.at),
          )
        : p.geometry.at;
      out.push({
        node: p.pad.node,
        at: off,
        w: d.x,
        h: d.oval ? d.y || d.x : d.x,
        kind: p.pad.type === 'np_thru_hole' ? 'npth' : 'pth',
        fp: f.node,
        rot: p.geometry.rotation,
      });
    }
  }
  for (const v of b.shape.vias)
    out.push({
      node: v.node,
      at: v.at,
      w: v.drill,
      h: v.drill,
      kind: 'via',
      micro: v.type === 'micro',
    });
  return out;
}

/** 焊盤本地的鑽孔偏移：先依焊盤自己的角度轉，再加上焊盤位置（封裝本地座標）。 */
function rotLocal(off: Vec2, padAngle: number, at: Vec2): Vec2 {
  const a = (-padAngle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: at.x + off.x * c - off.y * s, y: at.y + off.x * s + off.y * c };
}

const drill: DrcCheck = (ctx) => {
  const r = ctx.rules;
  for (const h of boardHoles(ctx)) {
    if (h.kind === 'npth') continue;
    const size = Math.min(h.w, h.h);
    if (h.micro) {
      if (
        ctx.enabled('microvia_drill_out_of_range') &&
        size < r.microviaDrill - 1e-9
      )
        ctx.report('microvia_drill_out_of_range', [h.node], {
          detail: `board setup constraints min hole ${mmText(r.microviaDrill)}; actual ${mmText(size)}`,
        });
      continue;
    }
    // 自訂規則的 hole_size（vme-wren 的 clearance_under_fpga：FPGA 下的過孔 0.2 mm）優先於 Board Setup
    const lo = ctx.engine.resolve('hole_size', 'min', h.node);
    const min = lo ? lo.value : r.minHole;
    if (size < min - 1e-9)
      ctx.report('drill_out_of_range', [h.node], {
        detail: `${lo ? `rule '${lo.rule.name}'` : 'board setup constraints'} min hole ${mmText(min)}; actual ${mmText(size)}`,
        // 過孔：報告的規則行是過孔網路提供 via_drill 的網路類別（kicad-cli：One-Air-Max「Rule: netclass 'Default'」、
        // RoyalBlue54L 的 USB 差動對「Rule: netclass 'USB_DIFF'」），描述仍寫 board setup constraints
        rule: !lo && h.kind === 'via' ? `netclass '${ctx.engine.netclasses.field(ctx.board.netOf(h.node) || undefined, 'viaDrill')?.cls.name ?? 'Default'}'` : undefined,
      });
    const hi = ctx.engine.resolve('hole_size', 'max', h.node);
    if (hi && Math.max(h.w, h.h) > hi.value + 1e-9)
      ctx.report('drill_out_of_range', [h.node], {
        detail: `rule '${hi.rule.name}' max hole ${mmText(hi.value)}; actual ${mmText(Math.max(h.w, h.h))}`,
      });
  }
};

const annular: DrcCheck = (ctx) => {
  const r = ctx.rules;
  if (!(r.viaAnnular > 0)) return;
  for (const v of ctx.board.shape.vias) {
    const w = (v.size - v.drill) / 2;
    if (w < r.viaAnnular - 1e-9)
      ctx.report('annular_width', [v.node], {
        detail: `board setup constraints min annular width ${mmText(r.viaAnnular)}; actual ${mmText(Math.max(0, w))}`,
      });
  }
  // 焊盤（annular 實驗，D15-17）：圓、長圓、矩形、圓角矩形＝(短邊 − 孔) / 2；倒角的用外形多邊形到孔的最短距離；
  // 同一封裝裡同編號、孔又重疊的焊盤（RoyalBlue J2 的兩個 pad 1）KiCad 報 0.0000（兩個都報）。自訂、梯形不檢查。
  for (const f of ctx.board.footprints) {
    const pads = f.placed.pads.filter((p) => p.pad.type === 'thru_hole' && p.pad.drill && p.copperLayers.length > 0);
    for (const p of pads) {
      const g = p.geometry;
      const d = p.pad.drill!;
      const hr = Math.min(d.x, d.oval ? d.y || d.x : d.x) / 2;
      let w: number;
      const dup = pads.some((q) => q !== p && q.pad.number === p.pad.number && Math.hypot(q.geometry.at.x - g.at.x, q.geometry.at.y - g.at.y) < hr + Math.min(q.pad.drill!.x, q.pad.drill!.y || q.pad.drill!.x) / 2);
      const chamfered = g.shape === 'roundrect' && p.pad.node.num('chamfer_ratio', 0) > 0 && !!p.pad.node.child('chamfer')?.atoms().length;
      if (dup) w = 0;
      else if (chamfered) {
        let m = Infinity;
        for (const poly of padShapeOut(p, 0, 0.005, ctx.geom)) for (let i = 0; i < poly.length; i++) m = Math.min(m, pointSegmentDistance(g.at, poly[i]!, poly[(i + 1) % poly.length]!));
        w = m - hr;
      } else if (g.shape === 'circle' || g.shape === 'oval' || g.shape === 'rect' || g.shape === 'roundrect') w = (Math.min(g.size.x, g.size.y) - 2 * hr) / 2;
      else continue;
      if (w < r.viaAnnular - 1e-9)
        ctx.report('annular_width', [p.pad.node], {
          detail: `board setup constraints min annular width ${mmText(r.viaAnnular)}; actual ${mmText(Math.max(0, w))}`,
        });
    }
  }
};

const coLocated: DrcCheck = (ctx) => {
  if (!ctx.enabled('holes_co_located')) return;
  const hs = boardHoles(ctx);
  const key = (p: Vec2): string =>
    `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)}`;
  const seen = new Map<string, Hole[]>();
  for (const h of hs) {
    const k = key(h.at);
    const prev = seen.get(k) ?? [];
    for (const o of prev) ctx.report('holes_co_located', [o.node, h.node]);
    prev.push(h);
    seen.set(k, prev);
  }
};

interface TextInfo {
  node: SList;
  layer: string;
  height: number;
  thickness: number;
  mirrored: boolean;
  truetype: boolean;
}

/** 看得到的文字（封裝欄位與文字、板上文字）。 */
function boardTexts(ctx: DrcContext): TextInfo[] {
  const out: TextInfo[] = [];
  const add = (n: SList): void => {
    const layer = n.text('layer');
    if (!layer) return;
    const eff = n.child('effects');
    if (
      n.flag('hide') ||
      eff?.flag('hide') ||
      n.argText(2) === 'hide' ||
      atomText(n.arg(n.length - 2)) === 'hide'
    )
      return;
    const font = eff?.child('font');
    const size = font?.child('size');
    // (size 高 寬)：第一個值是字高（tinytapeout 的 (size 0.8 0.7) 不算太矮）
    const height = size?.argNum(0) ?? 1;
    const width = size?.argNum(1) ?? height;
    const thickness = font?.num('thickness', NaN);
    const bold = font?.flag('bold') ?? false;
    // 粗細上限是 min(字高, 字寬)/4（cm5 的 0.001 字 0.15 粗報 0.0003、microwave 的 0.0762 字 0.2032 粗報 0.0191）
    const t = Math.min(
      Number.isFinite(thickness) ? thickness! : bold ? width / 5 : height / 8,
      Math.min(height, width) / 4,
    );
    const mirrored =
      eff
        ?.child('justify')
        ?.atoms()
        .some((a) => atomText(a as never) === 'mirror') ?? false;
    out.push({
      node: n,
      layer,
      height,
      thickness: t,
      mirrored,
      truetype: font?.child('face') !== undefined,
    });
  };
  for (const c of ctx.board.root.lists()) {
    if (c.head === 'gr_text') add(c);
    if (c.head === 'footprint' || c.head === 'module') {
      for (const k of c.lists())
        if (k.head === 'property' || k.head === 'fp_text') add(k);
    }
  }
  return out;
}

const texts: DrcCheck = (ctx) => {
  const r = ctx.rules;
  for (const t of boardTexts(ctx)) {
    if (SILK.has(t.layer)) {
      // 同一段文字先報 thickness 再報 height（kicad-cli 報告：microwave、tinytapeout、CM5 都是這個順序）
      if (
        ctx.enabled('text_thickness') &&
        !t.truetype &&
        t.thickness < r.textThickness - 1e-9
      )
        ctx.report('text_thickness', [t.node], {
          detail: `board setup constraints silk text thickness min thickness ${mmText(r.textThickness)}; actual ${mmText(t.thickness)}`,
        });
      if (ctx.enabled('text_height') && t.height < r.textHeight - 1e-9)
        ctx.report('text_height', [t.node], {
          detail: `board setup constraints silk text height min height ${mmText(r.textHeight)}; actual ${mmText(t.height)}`,
        });
    }
    if (BACK.has(t.layer) && !t.mirrored)
      ctx.report('nonmirrored_text_on_back_layer', [t.node]);
    if (FRONT.has(t.layer) && t.mirrored)
      ctx.report('mirrored_text_on_front_layer', [t.node]);
  }
};

const padstack: DrcCheck = (ctx) => {
  for (const f of ctx.board.footprints) {
    for (const p of f.placed.pads) {
      const pad = p.pad;
      if (pad.type === 'thru_hole' && pad.drill && pad.shape !== 'custom') {
        const dx = pad.drill.x;
        const dy = pad.drill.oval ? pad.drill.y || dx : dx;
        if (dx >= pad.size.x - 1e-9 && dy >= pad.size.y - 1e-9)
          ctx.report('padstack', [pad.node], {
            detail: 'PTH pad hole leaves no copper',
          });
      }
      const margin = pad.node.num('solder_paste_margin', NaN);
      if (
        Number.isFinite(margin) &&
        margin < 0 &&
        pad.layers.some((l) => l.endsWith('.Paste'))
      ) {
        // 判斷是邊長＋margin ≤ 0（vme-wren：1.27 的焊盤 −1.27 有報、1 的焊盤 −0.51 沒報），不是兩邊各縮 margin
        if (pad.size.x + margin <= 1e-9 || pad.size.y + margin <= 1e-9)
          ctx.report('padstack', [pad.node], {
            detail:
              'negative solder paste margin is larger than pad; no solder paste mask will be generated',
          });
      }
      if (
        pad.shape === 'custom' &&
        pad.primitives &&
        pad.primitives.length > 0
      ) {
        if (padShapeOut(p, 0, 0.005, ctx.geom).length > 1)
          ctx.report('padstack_invalid', [pad.node], {
            detail: 'custom pad shape must resolve to a single polygon',
          });
      }
    }
  }
};

const fpType: DrcCheck = (ctx) => {
  if (!ctx.enabled('footprint_type_mismatch')) return;
  for (const f of ctx.board.footprints) {
    const attr = f.placed.shape.attr;
    const tht = f.placed.pads.some((p) => p.pad.type === 'thru_hole');
    const smd = f.placed.pads.some((p) => p.pad.type === 'smd');
    // expected 是焊盤推論出的類型、actual 是封裝的屬性（tinytapeout J15：attr smd 但有通孔的固定腳）
    if (attr.includes('through_hole') && !tht && smd)
      ctx.report('footprint_type_mismatch', [f.node], {
        detail: "expected 'SMD'; actual 'Through hole'",
      });
    else if (attr.includes('smd') && tht)
      ctx.report('footprint_type_mismatch', [f.node], {
        detail: "expected 'Through hole'; actual 'SMD'",
      });
  }
};

const zonesIntersect: DrcCheck = (ctx) => {
  if (!ctx.enabled('zones_intersect')) return;
  const geom = ctx.geom;
  const zs = ctx.board.shape.zones.filter(
    (z) => !z.keepout && z.outline.length >= 3,
  );
  const bb = zs.map((z) => {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const p of z.outline)
      ((x0 = Math.min(x0, p.x)),
        (x1 = Math.max(x1, p.x)),
        (y0 = Math.min(y0, p.y)),
        (y1 = Math.max(y1, p.y)));
    return [x0, y0, x1, y1] as const;
  });
  for (let i = 0; i < zs.length; i++) {
    for (let j = i + 1; j < zs.length; j++) {
      const a = zs[i]!;
      const b = zs[j]!;
      if (a.priority !== b.priority) continue;
      const p = bb[i]!;
      const q = bb[j]!;
      if (p[0] > q[2] || q[0] > p[2] || p[1] > q[3] || q[1] > p[3]) continue;
      const common = a.layers.filter(
        (l) => l.endsWith('.Cu') && b.layers.includes(l),
      );
      if (common.length === 0) continue;
      const x = geom.intersect([a.outline], [b.outline], 'nonzero');
      if (x.length === 0) continue;
      ctx.report('zones_intersect', [a.node, b.node], {
        detail: 'intersecting zones must have distinct priorities',
      });
    }
  }
};

export const itemChecks: DrcCheck[] = [
  drill,
  annular,
  coLocated,
  texts,
  padstack,
  fpType,
  zonesIntersect,
];
