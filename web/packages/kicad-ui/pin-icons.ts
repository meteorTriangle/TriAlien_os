// Pin Properties 下拉選單左側的小圖示（KiCad 的 pintype_*、pinshape_*、pinorient_*）：自繪的近似圖形，
// 腳從左邊的連接點往右延伸到符號本體。
const SVG = 'http://www.w3.org/2000/svg';

/** 由多段 path 組成；`fill` 的段落是實心的。 */
function icon(parts: readonly (string | { d: string; fill: true })[]): SVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', '16');
  s.setAttribute('height', '16');
  s.setAttribute('aria-hidden', 'true');
  for (const part of parts) {
    const p = document.createElementNS(SVG, 'path');
    const d = typeof part === 'string' ? part : part.d;
    p.setAttribute('d', d);
    p.setAttribute('fill', typeof part === 'string' ? 'none' : 'currentColor');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '2');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    s.append(p);
  }
  return s;
}

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

/** 電氣類型（檔案的關鍵字）。 */
const TYPE: Record<string, readonly (string | { d: string; fill: true })[]> = {
  input: ['M3 12h11', 'M10 8l4 4-4 4', 'M19 5v14'],
  output: ['M5 5v14', 'M5 12h14', 'M15 8l4 4-4 4'],
  bidirectional: ['M3 12h18', 'M7 8l-4 4 4 4', 'M17 8l4 4-4 4'],
  tri_state: ['M3 12h6', 'M9 6l8 6-8 6z', 'M17 12h4'],
  passive: ['M3 12h18'],
  free: ['M3 12h6', 'M15 12h6', 'M11 12h2'],
  unspecified: ['M3 12h5', 'M16 12h5', 'M8 8h8v8H8z'],
  power_in: ['M3 12h9', { d: 'M12 7l7 5-7 5z', fill: true }],
  power_out: ['M21 12h-9', { d: 'M12 7l-7 5 7 5z', fill: true }],
  open_collector: ['M3 12h4', 'M17 12h4', 'M12 7l5 5-5 5-5-5z', 'M7 19h10'],
  open_emitter: ['M3 12h4', 'M17 12h4', 'M12 7l5 5-5 5-5-5z', 'M7 5h10'],
  no_connect: ['M3 12h10', 'M15 8l6 8', 'M21 8l-6 8'],
};

/** 圖形樣式。 */
const STYLE: Record<string, readonly (string | { d: string; fill: true })[]> = {
  line: ['M3 12h16', 'M19 5v14'],
  inverted: ['M3 12h10', circle(15.5, 12, 2.5), 'M19 5v14'],
  clock: ['M3 12h16', 'M19 5v14', 'M19 9l3 3-3 3'],
  inverted_clock: ['M3 12h10', circle(15.5, 12, 2.5), 'M19 5v14', 'M19 9l3 3-3 3'],
  input_low: ['M3 12h16', 'M19 5v14', 'M11 12l8-5v5'],
  clock_low: ['M3 12h16', 'M19 5v14', 'M19 9l3 3-3 3', 'M11 12l8-5v5'],
  output_low: ['M3 12h16', 'M19 5v14', 'M11 7l8 5'],
  edge_clock_high: ['M3 12h16', 'M19 5v14', 'M19 9l-3 3 3 3'],
  non_logic: ['M3 12h16', 'M19 5v14', 'M12 9l4 6', 'M16 9l-4 6'],
};

/** 方向：連接點（小圓）到腳的另一端。 */
const ORIENT: Record<string, readonly string[]> = {
  Right: [circle(5, 12, 2.5), 'M7.5 12H21'],
  Left: [circle(19, 12, 2.5), 'M16.5 12H3'],
  Up: [circle(12, 19, 2.5), 'M12 16.5V3'],
  Down: [circle(12, 5, 2.5), 'M12 7.5V21'],
};

export const PIN_ICONS = {
  type: (k: string): SVGElement | null => (TYPE[k] ? icon(TYPE[k]!) : null),
  style: (k: string): SVGElement | null => (STYLE[k] ? icon(STYLE[k]!) : null),
  orientation: (label: string): SVGElement | null => (ORIENT[label] ? icon(ORIENT[label]!) : null),
};
