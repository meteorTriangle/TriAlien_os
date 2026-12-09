// Preferences › PCB Editor › Colors 頁右邊的預覽（15-H4）。KiCad 用它自己內建的示範板；這裡是 WebOS 自己畫的一小塊板子
// （不是 KiCad 那塊的複製），涵蓋常見的物件：板框、正反面銅、內層、過孔、通孔與 SMD 焊盤、非鍍通孔、覆銅、絲印、
// 阻焊、錫膏、Fab、Courtyard、User.Drawings 的文字，用選到的主題的 board 色彩畫出來。
import { BoardDoc } from '@webos/eda-core';
import { fitView } from '@webos/fp-editor';
import { boardMargins, boardTextVars, buildBoardScene, compileBoard, drawBoard, pcbPalette } from '@webos/pcb-core';
import type { KiCadColorTheme } from '@webos/kicad-ui';

const LAYERS = `(layers (0 "F.Cu" signal) (4 "In1.Cu" signal) (6 "In2.Cu" signal) (2 "B.Cu" signal)
 (9 "F.Adhes" user "F.Adhesive") (11 "B.Adhes" user "B.Adhesive") (13 "F.Paste" user) (15 "B.Paste" user)
 (5 "F.SilkS" user "F.Silkscreen") (7 "B.SilkS" user "B.Silkscreen") (1 "F.Mask" user) (3 "B.Mask" user)
 (17 "Dwgs.User" user "User.Drawings") (19 "Cmts.User" user "User.Comments") (21 "Eco1.User" user "User.Eco1")
 (23 "Eco2.User" user "User.Eco2") (25 "Edge.Cuts" user) (27 "Margin" user) (31 "F.CrtYd" user "F.Courtyard")
 (29 "B.CrtYd" user "B.Courtyard") (35 "F.Fab" user) (33 "B.Fab" user))`;

let uid = 0;
const u = (): string => `00000000-0000-4000-8000-${String(++uid).padStart(12, '0')}`;
const txt = (layer: string, s: string, x: number, y: number, size: number, extra = ''): string =>
  `(gr_text "${s}" (at ${x} ${y}) (layer "${layer}") (uuid "${u()}") (effects (font (size ${size} ${size}) (thickness ${(size * 0.15).toFixed(2)}))${extra}))`;
const line = (layer: string, x1: number, y1: number, x2: number, y2: number, w: number): string =>
  `(gr_line (start ${x1} ${y1}) (end ${x2} ${y2}) (stroke (width ${w}) (type solid)) (layer "${layer}") (uuid "${u()}"))`;
const seg = (layer: string, net: number, pts: readonly (readonly [number, number])[], w = 0.6): string =>
  pts
    .slice(1)
    .map((p, i) => `(segment (start ${pts[i]![0]} ${pts[i]![1]}) (end ${p[0]} ${p[1]}) (width ${w}) (layer "${layer}") (net ${net}) (uuid "${u()}"))`)
    .join('\n');
const fpLine = (layer: string, x1: number, y1: number, x2: number, y2: number, w: number): string =>
  `(fp_line (start ${x1} ${y1}) (end ${x2} ${y2}) (stroke (width ${w}) (type solid)) (layer "${layer}") (uuid "${u()}"))`;
const fpRect = (layer: string, x1: number, y1: number, x2: number, y2: number, w: number): string =>
  `(fp_rect (start ${x1} ${y1}) (end ${x2} ${y2}) (stroke (width ${w}) (type solid)) (fill no) (layer "${layer}") (uuid "${u()}"))`;
const prop = (name: string, value: string, x: number, y: number, layer: string, hide = false): string =>
  `(property "${name}" "${value}" (at ${x} ${y} 0) (layer "${layer}")${hide ? ' (hide yes)' : ''} (uuid "${u()}") (effects (font (size 1 1) (thickness 0.15))))`;

/** 兩腳的 SMD 元件（0805 大小）。 */
function smd(ref: string, value: string, x: number, y: number, rot: number, n1: [number, string], n2: [number, string]): string {
  const pad = (num: string, px: number, n: [number, string]): string =>
    `(pad "${num}" smd roundrect (at ${px} 0 ${rot}) (size 1.2 1.4) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25) (net ${n[0]} "${n[1]}") (uuid "${u()}"))`;
  return `(footprint "Preview:R_0805" (layer "F.Cu") (uuid "${u()}") (at ${x} ${y} ${rot})
 ${prop('Reference', ref, 0, -1.8, 'F.SilkS')} ${prop('Value', value, 0, 1.8, 'F.Fab')}
 ${fpLine('F.SilkS', -0.3, -1, 0.3, -1, 0.12)} ${fpLine('F.SilkS', -0.3, 1, 0.3, 1, 0.12)}
 ${fpRect('F.Fab', -1, -0.65, 1, 0.65, 0.1)} ${fpRect('F.CrtYd', -1.8, -1.05, 1.8, 1.05, 0.05)}
 ${pad('1', -0.95, n1)} ${pad('2', 0.95, n2)})`;
}

/** 兩腳的通孔接頭。 */
function header(ref: string, x: number, y: number, n1: [number, string], n2: [number, string]): string {
  const pad = (num: string, py: number, shape: string, n: [number, string]): string =>
    `(pad "${num}" thru_hole ${shape} (at 0 ${py}) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask") (net ${n[0]} "${n[1]}") (uuid "${u()}"))`;
  return `(footprint "Preview:Header_1x02" (layer "F.Cu") (uuid "${u()}") (at ${x} ${y})
 ${prop('Reference', ref, -2.6, 1.27, 'F.SilkS')} ${prop('Value', 'CONN', 2.8, 1.27, 'F.Fab', true)}
 ${fpRect('F.SilkS', -1.33, -1.33, 1.33, 3.87, 0.12)} ${fpRect('F.Fab', -1.27, -1.27, 1.27, 3.81, 0.1)}
 ${fpRect('F.CrtYd', -1.8, -1.8, 1.8, 4.35, 0.05)}
 ${pad('1', 0, 'rect', n1)} ${pad('2', 2.54, 'circle', n2)})`;
}

/** 固定孔（非鍍通孔）。 */
const hole = (x: number, y: number): string =>
  `(footprint "Preview:MountingHole" (layer "F.Cu") (uuid "${u()}") (at ${x} ${y})
 ${prop('Reference', 'H1', 0, -2.6, 'F.SilkS', true)} ${prop('Value', 'HOLE', 0, 2.6, 'F.Fab', true)}
 (fp_circle (center 0 0) (end 1.6 0) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd") (uuid "${u()}"))
 (pad "" np_thru_hole circle (at 0 0) (size 2.2 2.2) (drill 2.2) (layers "*.Cu" "*.Mask") (uuid "${u()}")))`;

let cached: string | null = null;

/** 預覽板（44 × 30 mm）。 */
export function previewBoardText(): string {
  if (cached) return cached;
  uid = 0;
  const VCC: [number, string] = [1, 'VCC'];
  const GND: [number, string] = [2, 'GND'];
  const SIG: [number, string] = [3, 'SIG'];
  const OUT: [number, string] = [4, 'OUT'];
  const zonePts = '(xy 3 17) (xy 41 17) (xy 41 27) (xy 3 27)';
  const fillPts = '(xy 3.5 17.5) (xy 40.5 17.5) (xy 40.5 26.5) (xy 3.5 26.5)';
  const items = [
    line('Edge.Cuts', 2, 2, 42, 2, 0.1),
    line('Edge.Cuts', 42, 2, 42, 28, 0.1),
    line('Edge.Cuts', 42, 28, 2, 28, 0.1),
    line('Edge.Cuts', 2, 28, 2, 2, 0.1),
    `(zone (net 2) (net_name "GND") (layer "B.Cu") (uuid "${u()}") (hatch edge 0.5) (connect_pads (clearance 0.5)) (min_thickness 0.25)
      (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon (pts ${zonePts})) (filled_polygon (layer "B.Cu") (pts ${fillPts})))`,
    header('J1', 7, 8, VCC, GND),
    smd('R1', '10k', 17, 8, 0, VCC, SIG),
    smd('R2', '4k7', 17, 13, 0, SIG, GND),
    smd('C1', '100n', 27, 8, 90, SIG, OUT),
    header('J2', 35, 8, OUT, GND),
    hole(37.5, 23.5),
    seg('F.Cu', 1, [[7, 8], [12, 8], [16.05, 8]]),
    seg('F.Cu', 3, [[17.95, 8], [21, 8], [21, 11], [18, 13], [17.95, 13]]),
    seg('F.Cu', 3, [[21, 8], [27, 8], [27, 7.05]]),
    seg('F.Cu', 4, [[27, 8.95], [27, 11], [31, 11], [35, 8]]),
    seg('B.Cu', 2, [[7, 10.54], [7, 20]]),
    seg('In1.Cu', 2, [[16.05, 13], [12, 13], [12, 20]], 0.4),
    `(via (at 12 20) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 2) (uuid "${u()}"))`,
    seg('B.Cu', 2, [[35, 10.54], [35, 20]]),
    txt('F.SilkS', 'WebOS', 22, 22, 2.2),
    txt('B.SilkS', 'BACK', 22, 26, 1.2, ' (justify mirror)'),
    txt('Dwgs.User', 'preview', 8, 25, 1),
  ];
  cached = `(kicad_pcb (version 20260206) (generator "pcbnew") (generator_version "10.0") (general (thickness 1.6)) (paper "A4")
${LAYERS}
(setup (pad_to_mask_clearance 0))
(net 0 "") (net 1 "VCC") (net 2 "GND") (net 3 "SIG") (net 4 "OUT")
${items.join('\n')}
)`;
  return cached;
}

/** 依主題畫預覽；畫布填滿預覽框，框的大小改變時（頁面切換後才看得到時）重畫。 */
export function boardColorPreview(theme: KiCadColorTheme): HTMLElement {
  const cv = document.createElement('canvas');
  cv.className = 'pcb-color-preview';
  const board = theme.board as Record<string, unknown> | undefined;
  const pal = pcbPalette(board);
  let last = '';
  const render = (): void => {
    const r = cv.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    if (w < 10 || h < 10 || `${w}x${h}` === last) return;
    last = `${w}x${h}`;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const c = cv.getContext('2d');
    if (!c) return;
    const d = BoardDoc.parse(previewBoardText());
    const sc = buildBoardScene(d.shape(), {
      palette: pal,
      activeLayer: 'F.Cu',
      root: d.root,
      ...boardMargins(d.root),
      textVars: boardTextVars(d.root),
      objects: { anchors: false },
    });
    const v = fitView(sc.bbox, w, h, 0.08);
    drawBoard(c, compileBoard(sc.prims, () => new Path2D()), v, w, h, dpr, { background: pal.background.hex, grid: { step: 1, color: pal.grid.hex }, boardArea: null });
  };
  new ResizeObserver(render).observe(cv);
  return cv;
}
