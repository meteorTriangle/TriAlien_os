// KiCad 10 的電路板層：檔案中的名稱、Appearance 面板的顯示名稱、色彩主題（`kicad10/colors/*.json` 的 `board`）的鍵，
// 以及封裝編輯器預設的繪製順序（D14-2）。顯示名稱與列順序取自 KiCad 10.0.8 封裝編輯器的 Appearance 面板。

export interface BoardLayer {
  /** 檔案中的層名（`F.Cu`、`F.SilkS`…）。 */
  id: string;
  /** Appearance 面板與下拉選單顯示的名稱。 */
  name: string;
  /** 色彩主題 `board` 區的鍵；銅層用 `copper.f`／`copper.b`／`copper.inN`，`User.N` 用 `user_N`。 */
  theme: string;
  kind: 'copper' | 'tech' | 'user';
}

const U = (n: number): BoardLayer => ({ id: `User.${n}`, name: `User.${n}`, theme: `user_${n}`, kind: 'user' });

/** Appearance 的 Layers 分頁由上而下的順序（內層合併成一列 `Inner layers`，不在這張表）。 */
export const BOARD_LAYERS: readonly BoardLayer[] = [
  { id: 'F.Cu', name: 'F.Cu', theme: 'copper.f', kind: 'copper' },
  { id: 'B.Cu', name: 'B.Cu', theme: 'copper.b', kind: 'copper' },
  { id: 'F.Adhes', name: 'F.Adhesive', theme: 'f_adhes', kind: 'tech' },
  { id: 'B.Adhes', name: 'B.Adhesive', theme: 'b_adhes', kind: 'tech' },
  { id: 'F.Paste', name: 'F.Paste', theme: 'f_paste', kind: 'tech' },
  { id: 'B.Paste', name: 'B.Paste', theme: 'b_paste', kind: 'tech' },
  { id: 'F.SilkS', name: 'F.Silkscreen', theme: 'f_silks', kind: 'tech' },
  { id: 'B.SilkS', name: 'B.Silkscreen', theme: 'b_silks', kind: 'tech' },
  { id: 'F.Mask', name: 'F.Mask', theme: 'f_mask', kind: 'tech' },
  { id: 'B.Mask', name: 'B.Mask', theme: 'b_mask', kind: 'tech' },
  { id: 'Dwgs.User', name: 'User.Drawings', theme: 'dwgs_user', kind: 'user' },
  { id: 'Cmts.User', name: 'User.Comments', theme: 'cmts_user', kind: 'user' },
  { id: 'Eco1.User', name: 'User.Eco1', theme: 'eco1_user', kind: 'user' },
  { id: 'Eco2.User', name: 'User.Eco2', theme: 'eco2_user', kind: 'user' },
  { id: 'Edge.Cuts', name: 'Edge.Cuts', theme: 'edge_cuts', kind: 'tech' },
  { id: 'Margin', name: 'Margin', theme: 'margin', kind: 'tech' },
  { id: 'F.CrtYd', name: 'F.Courtyard', theme: 'f_crtyd', kind: 'tech' },
  { id: 'B.CrtYd', name: 'B.Courtyard', theme: 'b_crtyd', kind: 'tech' },
  { id: 'F.Fab', name: 'F.Fab', theme: 'f_fab', kind: 'tech' },
  { id: 'B.Fab', name: 'B.Fab', theme: 'b_fab', kind: 'tech' },
  ...Array.from({ length: 9 }, (_, i) => U(i + 1)),
];

const BY_ID = new Map(BOARD_LAYERS.map((l) => [l.id, l]));
export const layerInfo = (id: string): BoardLayer | undefined => BY_ID.get(id);
/** 內層 `In1.Cu`…`In30.Cu`。 */
export const isInnerCopper = (id: string): boolean => /^In\d+\.Cu$/.test(id);

/** 由下而上的繪製順序（後面的蓋在前面上）：使用者層最下，背面，正面；遮罩與錫膏在銅層下面（KiCad 實測：焊盤顏色不被遮罩色蓋過）。 */
export const DRAW_ORDER: readonly string[] = [
  ...Array.from({ length: 9 }, (_, i) => `User.${9 - i}`),
  'Margin',
  'Edge.Cuts',
  'Eco2.User',
  'Eco1.User',
  'Cmts.User',
  'Dwgs.User',
  'B.CrtYd',
  'B.Fab',
  'B.Adhes',
  'B.Paste',
  'B.Mask',
  'B.SilkS',
  'B.Cu',
  'F.CrtYd',
  'F.Fab',
  'F.Adhes',
  'F.Paste',
  'F.Mask',
  'F.Cu',
  'F.SilkS',
];

/** `*.Cu`、`F&B.Cu`、`*.Mask`… 展開成封裝編輯器有的層（內層不畫）。 */
export function expandPadLayers(layers: readonly string[]): string[] {
  const out = new Set<string>();
  for (const l of layers) {
    if (l === '*.Cu') {
      out.add('F.Cu');
      out.add('B.Cu');
    } else if (l === 'F&B.Cu') {
      out.add('F.Cu');
      out.add('B.Cu');
    } else if (l === '*.Mask') {
      out.add('F.Mask');
      out.add('B.Mask');
    } else if (l === '*.Paste') {
      out.add('F.Paste');
      out.add('B.Paste');
    } else if (l === '*.SilkS') {
      out.add('F.SilkS');
      out.add('B.SilkS');
    } else if (l === '*.Adhes') {
      out.add('F.Adhes');
      out.add('B.Adhes');
    } else if (l === '*.CrtYd') {
      out.add('F.CrtYd');
      out.add('B.CrtYd');
    } else if (l === '*.Fab') {
      out.add('F.Fab');
      out.add('B.Fab');
    } else if (!isInnerCopper(l)) out.add(l);
  }
  return [...out];
}

/** 色彩字串 `rgb(r, g, b)`／`rgba(r, g, b, a)` → `{ css, alpha }`。 */
export interface LayerColor {
  /** 不含透明度的 `#rrggbb`。 */
  hex: string;
  alpha: number;
}

export function parseBoardColor(s: unknown): LayerColor | undefined {
  if (typeof s !== 'string') return undefined;
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([0-9.]+)\s*)?\)$/i.exec(s.trim());
  if (!m) return undefined;
  const h = (n: string): string => Math.min(255, Number(n)).toString(16).padStart(2, '0');
  return { hex: `#${h(m[1]!)}${h(m[2]!)}${h(m[3]!)}`, alpha: m[4] === undefined ? 1 : Math.min(1, Number(m[4])) };
}

/** 封裝編輯器用的色盤：每層的顏色與背景、格點、軸線等。 */
export interface BoardPalette {
  layers: Record<string, LayerColor>;
  background: LayerColor;
  grid: LayerColor;
  gridAxes: LayerColor;
  anchor: LayerColor;
  points: LayerColor;
  /** 通孔焊盤孔邊的圈（KiCad 10.0.8 實測是 `via_hole`）。 */
  holeRing: LayerColor;
  /** 非鍍通孔的孔（KiCad 10.0.8 實測：pic_programmer 的 P101–P106、U3 的固定孔填滿 `plated_hole` 的青色）。 */
  npthHole: LayerColor;
  /** 內層銅（Appearance 的 `Inner layers` 列的色票，取 `copper.in1`）。 */
  innerCopper: LayerColor;
  /** 焊盤編號文字（實測 `rgb(178, 183, 189)`，主題檔沒有這一項）。 */
  padNumber: LayerColor;
}

const FALLBACK: LayerColor = { hex: '#c2c2c2', alpha: 1 };

/** 由 KiCad 主題檔的 `board` 區建立色盤。 */
export function boardPalette(board: Record<string, unknown> | undefined): BoardPalette {
  const b = board ?? {};
  const pick = (key: string): LayerColor | undefined => {
    if (key.startsWith('copper.')) return parseBoardColor((b.copper as Record<string, unknown> | undefined)?.[key.slice(7)]);
    return parseBoardColor(b[key]);
  };
  const layers: Record<string, LayerColor> = {};
  for (const l of BOARD_LAYERS) layers[l.id] = pick(l.theme) ?? FALLBACK;
  const get = (k: string, d: string): LayerColor => pick(k) ?? { hex: d, alpha: 1 };
  return {
    layers,
    background: get('background', '#001023'),
    grid: get('grid', '#848484'),
    gridAxes: get('grid_axes', '#c2c2c2'),
    anchor: get('anchor', '#ff26e2'),
    points: get('points', '#ff26e2'),
    holeRing: get('via_hole', '#e3b72e'),
    npthHole: get('plated_hole', '#1ac4d2'),
    innerCopper: get('copper.in1', '#7fc87f'),
    padNumber: { hex: '#b2b7bd', alpha: 1 },
  };
}
