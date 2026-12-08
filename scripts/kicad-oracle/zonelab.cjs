#!/usr/bin/env node
// 15-E 覆銅填充的實驗板：每一格是一個覆銅區加上一兩個物件（過孔、走線、焊盤、文字、圖形、其他覆銅、板框），
// 格子之間相隔夠遠、互不影響。KiCad 10.0.8 的 pcbnew 模組（zonefill.py）重新填充後，逐格比對我們的填充，
// 從輸出歸納 KiCad 的規則（不讀 KiCad 的原始碼）。
// 用法：zonelab.cjs <spec.json> <輸出目錄>：寫出 <輸出目錄>/in.kicad_pcb 與 in.kicad_pro。
// spec：{ "project": { "max_error", "min_clearance", "edge_clearance", "hole_clearance", "classes": [{name, clearance}],
//         "rules": {其他 design_settings.rules 欄位}, "severities": {rule_severities}（15-F 的 DRC 實驗）,
//         "patterns": [{netclass, pattern}], "assignments": {net: [netclass]} }（classes 也可給 track_width、diff_pair_gap、diff_pair_width）,
//       "dru": "in.kicad_dru 的內容（可省略）", "cells": [cell, …] }
// cell（zone 可省略；座標都是格子內的本地座標，格子原點在 (20 + 欄 × 40, 20 + 列 × 40)，每列 8 格）：
//   zone: { net, layer, clearance, min_thickness, thermal_gap, thermal_bridge_width, connect: "yes"|"no"|"thru_hole_only"
//           （省略＝thermal）, island_removal_mode, island_area_min, smoothing: "chamfer"|"fillet", radius, priority,
//           outline: [[x,y]…]（省略＝0..20 的正方形）, keepout: true（禁止覆銅的規則區）, hatch: {thickness, gap, orientation, smoothing_level?, smoothing_value?, border?: "hatch_thickness"|"min_thickness", min_hole_area?}（配 mode: "hatch"）, extra: "…" }
//   zones: [ 其他覆銅（同上格式），在 zone 之後 ]
//   items: [ { via: {at, size, drill, net, layers?} } | { track: {a, b, width, net, layer?} }
//            | { arc: {a, m, b, width, net, layer?} }
//            | { pad: {at, angle?, type: smd|thru_hole|np_thru_hole, shape, size, drill?, net?, rratio?, layers?, extra?} }
//            | { text: {at, text, size?（數字或 [w,h]）, thickness?, layer?, angle?, justify?（如 "left bottom mirror"）, font?（字型名，TrueType）, bold?, italic?} } | { gr: "原始 S 運算式（本地座標用 {x},{y} 不支援，直接寫絕對）" }
//            | { edge: [[x,y]…]（板框內的挖空，Edge.Cuts 多邊形） }
//            | { fp: { at, attr?, extra?（封裝層級的 S 運算式，例如 " (clearance 0.3)"）, pads: [pad（at 相對封裝原點，可給 number）…] } }（多個焊盤同一個封裝）
//            | { rawfp: "完整的 (footprint …) 文字（絕對座標，原樣寫入）" } ]
'use strict';
const fs = require('fs');
const path = require('path');

const [specFile, outDir] = process.argv.slice(2);
if (!specFile || !outDir) {
  console.error('usage: zonelab.cjs <spec.json> <out-dir>');
  process.exit(2);
}
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
const BASE = path.join(__dirname, '../../web/packages/pcb-core/fixtures/closeup.kicad_pcb');
const base = fs.readFileSync(BASE, 'utf8').split('\n');
const head = base.slice(0, base.findIndex((l) => l.startsWith('\t(footprint'))).join('\n');

let uid = 0;
// UUID 要是合法十六進位，否則 KiCad 載入時重新產生（比對就配不上）：非 a–f 的種類字母換成數字
const hexKind = (k) => (/^[0-9a-f]$/.test(k) ? k : String('ghijklmnopqrstuvwxyz'.indexOf(k) % 10));
const u = (kind) => `(uuid "${hexKind(kind)}0000000-0000-4000-8000-${String(++uid).padStart(12, '0')}")`;
const n = (v) => Number(v.toFixed(6)).toString();
const out = [];
const nets = new Set();
const cols = 8;
const pitch = 40;

function zoneText(z, ox, oy, idx) {
  if (z.net) nets.add(z.net);
  const pts = (z.outline ?? [[0, 0], [20, 0], [20, 20], [0, 20]]).map(([x, y]) => `(xy ${n(ox + x)} ${n(oy + y)})`).join(' ');
  const connect = z.connect ? ` ${z.connect}` : '';
  const fill = [
    z.keepout ? '' : 'yes',
    z.mode === 'hatch' ? '(mode hatch)' : '',
    `(thermal_gap ${z.thermal_gap ?? 0.5})`,
    `(thermal_bridge_width ${z.thermal_bridge_width ?? 0.5})`,
    z.smoothing ? `(smoothing ${z.smoothing})` : '',
    z.radius !== undefined ? `(radius ${z.radius})` : '',
    `(island_removal_mode ${z.island_removal_mode ?? 0})`,
    z.island_area_min !== undefined ? `(island_area_min ${z.island_area_min})` : '',
    z.hatch ? `(hatch_thickness ${z.hatch.thickness}) (hatch_gap ${z.hatch.gap}) (hatch_orientation ${z.hatch.orientation ?? 0})` +
      (z.hatch.smoothing_level !== undefined ? ` (hatch_smoothing_level ${z.hatch.smoothing_level})` : '') +
      (z.hatch.smoothing_value !== undefined ? ` (hatch_smoothing_value ${z.hatch.smoothing_value})` : '') +
      (z.hatch.border ? ` (hatch_border_algorithm ${z.hatch.border})` : '') +
      (z.hatch.min_hole_area !== undefined ? ` (hatch_min_hole_area ${z.hatch.min_hole_area})` : '') : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `\t(zone (net "${z.net ?? ''}") (layer "${z.layer ?? 'F.Cu'}") (uuid "${String(idx).padStart(8, '0')}-0000-4000-8000-000000000000") (name "cell${idx}")
\t\t(hatch edge 0.5)${z.priority ? ` (priority ${z.priority})` : ''}
\t\t(connect_pads${connect} (clearance ${z.clearance ?? 0.5}))
\t\t(min_thickness ${z.min_thickness ?? 0.25})${z.keepout ? ' (keepout (tracks allowed) (vias allowed) (pads allowed) (copperpour not_allowed) (footprints allowed))' : ''}${z.extra ?? ''}
\t\t(fill ${fill})
\t\t(polygon (pts ${pts}))
\t)`;
}

let fp = 0;
function padText(p, ox, oy) {
  if (p.net) nets.add(p.net);
  const ang = p.angle ?? 0;
  const at = `(at ${n(ox + p.at[0])} ${n(oy + p.at[1])}${ang ? ` ${ang}` : ''})`;
  const type = p.type ?? 'smd';
  const layers = p.layers ?? (type === 'smd' ? ['F.Cu', 'F.Mask', 'F.Paste'] : ['*.Cu', '*.Mask']);
  const drill = p.drill === undefined ? '' : Array.isArray(p.drill) ? ` (drill oval ${p.drill[0]} ${p.drill[1]})` : ` (drill ${p.drill})`;
  const rr = p.rratio !== undefined ? ` (roundrect_rratio ${p.rratio})` : '';
  const net = p.net ? ` (net "${p.net}")` : '';
  fp++;
  return `\t(footprint "LAB:F${fp}" (layer "F.Cu") ${u('f')} ${at}
\t\t(property "Reference" "U${fp}" (at 0 -3 ${ang}) (layer "F.SilkS") ${u('r')} (effects (font (size 1 1) (thickness 0.15))))
\t\t(property "Value" "V" (at 0 3 ${ang}) (layer "F.Fab") ${u('v')} (effects (font (size 1 1) (thickness 0.15))))
\t\t(attr ${type === 'smd' ? 'smd' : 'through_hole'})
\t\t(pad "${p.number ?? '1'}" ${type} ${p.shape ?? 'rect'} (at 0 0${ang ? ` ${ang}` : ''}) (size ${p.size[0]} ${p.size[1]})${drill} (layers ${layers.map((l) => `"${l}"`).join(' ')})${rr}${net}${p.extra ?? ''} ${u('p')})
\t)`;
}

// 多個焊盤放在同一個封裝裡（同一個封裝、可同編號，例如散熱孔陣列）：pads 的 at 是相對封裝原點
function fpText(F, ox, oy) {
  fp++;
  const pads = F.pads.map((p) => {
    if (p.net) nets.add(p.net);
    const type = p.type ?? 'smd';
    const layers = p.layers ?? (type === 'smd' ? ['F.Cu', 'F.Mask', 'F.Paste'] : ['*.Cu', '*.Mask']);
    const drill = p.drill === undefined ? '' : Array.isArray(p.drill) ? ` (drill oval ${p.drill[0]} ${p.drill[1]})` : ` (drill ${p.drill})`;
    const rr = p.rratio !== undefined ? ` (roundrect_rratio ${p.rratio})` : '';
    return `\t\t(pad "${p.number ?? '1'}" ${type} ${p.shape ?? 'rect'} (at ${n(p.at[0])} ${n(p.at[1])}) (size ${p.size[0]} ${p.size[1]})${drill} (layers ${layers.map((l) => `"${l}"`).join(' ')})${rr}${p.net ? ` (net "${p.net}")` : ''}${p.extra ?? ''} ${u('p')})`;
  });
  return `\t(footprint "LAB:F${fp}" (layer "F.Cu") ${u('f')} (at ${n(ox + F.at[0])} ${n(oy + F.at[1])})
\t\t(property "Reference" "U${fp}" (at 0 -3) (layer "F.SilkS") ${u('r')} (effects (font (size 1 1) (thickness 0.15))))
\t\t(property "Value" "V" (at 0 3) (layer "F.Fab") ${u('v')} (effects (font (size 1 1) (thickness 0.15))))
\t\t(attr ${F.attr ?? 'through_hole'})${F.extra ?? ''}
${pads.join('\n')}
\t)`;
}

spec.cells.forEach((cell, i) => {
  const ox = 20 + (i % cols) * pitch;
  const oy = 20 + Math.floor(i / cols) * pitch;
  if (cell.zone) out.push(zoneText(cell.zone, ox, oy, i));
  (cell.zones ?? []).forEach((z, k) => out.push(zoneText(z, ox, oy, 1000 + i * 10 + k)));
  for (const it of cell.items ?? []) {
    if (it.via) {
      const v = it.via;
      if (v.net) nets.add(v.net);
      out.push(`\t(via (at ${n(ox + v.at[0])} ${n(oy + v.at[1])}) (size ${v.size}) (drill ${v.drill}) (layers ${(v.layers ?? ['F.Cu', 'B.Cu']).map((l) => `"${l}"`).join(' ')})${v.extra ?? ''}${v.net ? ` (net "${v.net}")` : ''} ${u('a')})`);
    } else if (it.track) {
      const t = it.track;
      if (t.net) nets.add(t.net);
      out.push(`\t(segment (start ${n(ox + t.a[0])} ${n(oy + t.a[1])}) (end ${n(ox + t.b[0])} ${n(oy + t.b[1])}) (width ${t.width}) (layer "${t.layer ?? 'F.Cu'}")${t.net ? ` (net "${t.net}")` : ''} ${u('b')})`);
    } else if (it.arc) {
      const t = it.arc;
      if (t.net) nets.add(t.net);
      out.push(`\t(arc (start ${n(ox + t.a[0])} ${n(oy + t.a[1])}) (mid ${n(ox + t.m[0])} ${n(oy + t.m[1])}) (end ${n(ox + t.b[0])} ${n(oy + t.b[1])}) (width ${t.width}) (layer "${t.layer ?? 'F.Cu'}")${t.net ? ` (net "${t.net}")` : ''} ${u('c')})`);
    } else if (it.pad) out.push(padText(it.pad, ox, oy));
    else if (it.fp) out.push(fpText(it.fp, ox, oy));
    else if (it.text) {
      const t = it.text;
      const sz = Array.isArray(t.size) ? t.size : [t.size ?? 1.5, t.size ?? 1.5];
      out.push(`\t(gr_text "${t.text}" (at ${n(ox + t.at[0])} ${n(oy + t.at[1])}${t.angle ? ` ${t.angle}` : ''}) (layer "${t.layer ?? 'F.Cu'}") ${u('d')} (effects (font${t.font ? ` (face "${t.font}")` : ''} (size ${sz[1]} ${sz[0]}) (thickness ${t.thickness ?? 0.3})${t.bold ? ' (bold yes)' : ''}${t.italic ? ' (italic yes)' : ''})${t.justify ? ` (justify ${t.justify})` : ''}))`);
    } else if (it.gr) out.push(`\t${it.gr.replace(/\{X(-?[\d.]+)\}/g, (_, v) => n(ox + Number(v))).replace(/\{Y(-?[\d.]+)\}/g, (_, v) => n(oy + Number(v)))} ${u('e')})`);
    else if (it.rawfp) out.push(it.rawfp);
    else if (it.edge) out.push(`\t(gr_poly (pts ${it.edge.map(([x, y]) => `(xy ${n(ox + x)} ${n(oy + y)})`).join(' ')}) (stroke (width 0.05) (type solid)) (fill no) (layer "Edge.Cuts") ${u('g')})`);
  }
});

// 板框：包住所有格子
const rows = Math.ceil(spec.cells.length / cols);
const W = 20 + Math.min(cols, spec.cells.length) * pitch;
const H = 20 + rows * pitch;
out.push(`\t(gr_rect (start 5 5) (end ${W} ${H}) (stroke (width 0.05) (type solid)) (fill no) (layer "Edge.Cuts") ${u('h')})`);

fs.mkdirSync(outDir, { recursive: true });
const headFixed = head.replace(/\(4 "In1.Cu" signal\)\n\t\t\(6 "In2.Cu" signal\)\n/, '');
fs.writeFileSync(path.join(outDir, 'in.kicad_pcb'), `${headFixed}\n${out.join('\n')}\n\t(embedded_fonts no)\n)\n`);
const p = spec.project ?? {};
const pro = {
  board: {
    design_settings: {
      rules: {
        max_error: p.max_error ?? 0.005,
        min_clearance: p.min_clearance ?? 0,
        min_copper_edge_clearance: p.edge_clearance ?? 0,
        min_hole_clearance: p.hole_clearance ?? 0,
        min_connection: 0,
        min_resolved_spokes: p.min_resolved_spokes ?? 2,
        ...(p.rules ?? {}),
      },
      ...(p.severities ? { rule_severities: p.severities } : {}),
    },
  },
  meta: { filename: 'in.kicad_pro', version: 3 },
  net_settings: {
    classes: (p.classes ?? [{ name: 'Default', clearance: 0.2 }]).map((c, k) => ({
      name: c.name,
      clearance: c.clearance,
      track_width: c.track_width ?? 0.25,
      via_diameter: 0.8,
      via_drill: 0.4,
      priority: c.name === 'Default' ? 2147483647 : k,
      schematic_color: 'rgba(0, 0, 0, 0.000)',
      pcb_color: 'rgba(0, 0, 0, 0.000)',
      wire_width: 6,
      bus_width: 12,
      line_style: 0,
      diff_pair_gap: c.diff_pair_gap ?? 0.25,
      diff_pair_via_gap: 0.25,
      diff_pair_width: c.diff_pair_width ?? 0.2,
      microvia_diameter: 0.3,
      microvia_drill: 0.1,
    })),
    meta: { version: 4 },
    netclass_patterns: p.patterns ?? [],
    ...(p.assignments ? { netclass_assignments: p.assignments } : {}),
  },
};
fs.writeFileSync(path.join(outDir, 'in.kicad_pro'), JSON.stringify(pro, null, 2));
if (spec.dru) fs.writeFileSync(path.join(outDir, 'in.kicad_dru'), spec.dru);
console.log(`${spec.cells.length} cells, nets ${[...nets].join(' ')}`);
