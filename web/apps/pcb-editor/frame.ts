// PCB 編輯器框架的純資料（15-B）：Appearance 的層列與物件列、作用層下拉、Track／Via 下拉、訊息面板。
// 文字與順序都來自 KiCad 10.0.8 的錄製（rec-pcb.sh、rec-pcb4.sh：pic_programmer、video、microwave、closeup）。
import type { BoardShape, LayerDef, SList } from '@webos/eda-core';
import type { Prim } from '@webos/fp-editor';
import { DEFAULT_DRAWING_SHEET, layoutDrawingSheet } from '@webos/sch-tools/drawing-sheet';
import { PAPER_CHOICES } from '@webos/sch-tools/page';

/** 非銅層在 Appearance 與作用層下拉中的順序（錄到的 Layers 分頁：Adhesive、Paste、Silkscreen、Mask、User.*、Edge.Cuts…）。 */
const TECH_ORDER = ['F.Adhes', 'B.Adhes', 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'F.Mask', 'B.Mask', 'Dwgs.User', 'Cmts.User', 'Eco1.User', 'Eco2.User', 'Edge.Cuts', 'Margin', 'F.CrtYd', 'B.CrtYd', 'F.Fab', 'B.Fab'];
/** 沒有使用者名稱時 KiCad 10 顯示的名稱。 */
const DEFAULT_NAMES: Readonly<Record<string, string>> = {
  'F.Adhes': 'F.Adhesive',
  'B.Adhes': 'B.Adhesive',
  'F.SilkS': 'F.Silkscreen',
  'B.SilkS': 'B.Silkscreen',
  'Dwgs.User': 'User.Drawings',
  'Cmts.User': 'User.Comments',
  'Eco1.User': 'User.Eco1',
  'Eco2.User': 'User.Eco2',
  'F.CrtYd': 'F.Courtyard',
  'B.CrtYd': 'B.Courtyard',
};

export interface PcbLayerRow {
  id: string;
  name: string;
}

export const layerDisplayName = (l: LayerDef): string => l.userName || DEFAULT_NAMES[l.name] || l.name;

/** 板子啟用的層：銅層（F、內層、B），再依 KiCad 的順序列非銅層，最後 User.1…。 */
export function pcbLayerRows(board: Pick<BoardShape, 'layers' | 'copperLayers'>): PcbLayerRow[] {
  const byName = new Map(board.layers.map((l) => [l.name, l]));
  const row = (n: string): PcbLayerRow => ({ id: n, name: byName.has(n) ? layerDisplayName(byName.get(n)!) : DEFAULT_NAMES[n] ?? n });
  const copper = board.copperLayers.map(row);
  const tech = TECH_ORDER.filter((n) => byName.has(n)).map(row);
  const user = board.layers
    .filter((l) => /^User\.\d+$/.test(l.name))
    .sort((a, b) => Number(a.name.slice(5)) - Number(b.name.slice(5)))
    .map((l) => row(l.name));
  return [...copper, ...tech, ...user];
}

/** 作用層下拉的文字：正面銅層加「 (PgUp)」、背面銅層加「 (PgDn)」（錄到的 `top_copper (PgUp)`、`B.Cu (PgDn)`）。 */
export function layerSelectorLabel(row: PcbLayerRow, copperLayers: readonly string[]): string {
  if (row.id === copperLayers[0]) return `${row.name} (PgUp)`;
  if (row.id === copperLayers[copperLayers.length - 1] && copperLayers.length > 1) return `${row.name} (PgDn)`;
  return row.name;
}

export interface PcbObjectRow {
  id: string;
  name: string;
  /** 有不透明度滑桿（與預設值）。 */
  opacity?: number;
  /** 色票取自色彩主題的這個鍵（`board.<key>`）；沒有＝空的方格。 */
  theme?: string;
  noEye?: boolean;
  separator?: boolean;
}

/** Objects 分頁（rec-pcb 的 video：Zones、Images 預設 60，其餘 100；Filled Shapes 沒有眼睛；Ratsnest 前面空一段）。 */
export const PCB_OBJECT_ROWS: readonly PcbObjectRow[] = [
  { id: 'tracks', name: 'Tracks', opacity: 1 },
  { id: 'vias', name: 'Vias', opacity: 1 },
  { id: 'pads', name: 'Pads', opacity: 1 },
  { id: 'zones', name: 'Zones', opacity: 0.6 },
  { id: 'shapes', name: 'Filled Shapes', opacity: 1, noEye: true },
  { id: 'images', name: 'Images', opacity: 0.6 },
  { id: 'footprintsFront', name: 'Footprints Front' },
  { id: 'footprintsBack', name: 'Footprints Back' },
  { id: 'values', name: 'Values' },
  { id: 'references', name: 'References' },
  { id: 'footprintText', name: 'Footprint Text' },
  { id: 'ratsnest', name: 'Ratsnest', theme: 'ratsnest', separator: true },
  { id: 'drcWarnings', name: 'DRC Warnings', theme: 'drc_warning' },
  { id: 'drcErrors', name: 'DRC Errors', theme: 'drc_error' },
  { id: 'drcExclusions', name: 'DRC Exclusions', theme: 'drc_exclusion' },
  { id: 'anchors', name: 'Anchors', theme: 'anchor' },
  { id: 'points', name: 'Points', theme: 'points' },
  { id: 'lockedShadow', name: 'Locked Item Shadow', theme: 'locked_shadow' },
  { id: 'collidingCourtyards', name: 'Colliding Courtyards', theme: 'conflicts_shadow' },
  { id: 'boardAreaShadow', name: 'Board Area Shadow', theme: 'outline_area' },
  { id: 'drawingSheet', name: 'Drawing Sheet', theme: 'worksheet' },
  { id: 'grid', name: 'Grid', theme: 'grid' },
];

/** 專案檔（`.kicad_pro`）的 board.design_settings 中與下拉選單有關的部分。 */
export interface PredefinedSizes {
  trackWidths: number[];
  vias: { diameter: number; drill: number }[];
}

export function predefinedSizes(project: unknown): PredefinedSizes {
  const ds = ((project as { board?: { design_settings?: Record<string, unknown> } } | undefined)?.board?.design_settings ?? {}) as Record<string, unknown>;
  const tw = Array.isArray(ds.track_widths) ? ds.track_widths.filter((v): v is number => typeof v === 'number') : [];
  const vd = Array.isArray(ds.via_dimensions) ? (ds.via_dimensions as { diameter?: unknown; drill?: unknown }[]).map((v) => ({ diameter: Number(v.diameter) || 0, drill: Number(v.drill) || 0 })) : [];
  return { trackWidths: tw, vias: vd };
}

const mils = (mm: number): string => (mm / 0.0254).toFixed(2);

/**
 * Track 下拉：第一筆是「use netclass width」，接著專案的預設線寬（清單第 0 筆是目前網路類別的值，不列出），
 * 最後分隔線與「Edit Pre-defined Sizes...」（pic_programmer：[0.5, 0.4, 0.5] → 0.400、0.500）。
 */
export function trackWidthChoices(s: PredefinedSizes): string[] {
  return ['Track: use netclass width', ...s.trackWidths.slice(1).map((w) => `Track: ${w.toFixed(3)} mm (${mils(w)} mils)`), '---', 'Edit Pre-defined Sizes...'];
}

/** Via 下拉：同上（rec-pcb4：`Via: 0.600 / 0.300 mm (23.62 / 11.81 mils)`）。 */
export function viaChoices(s: PredefinedSizes): string[] {
  return ['Via: use netclass sizes', ...s.vias.slice(1).map(viaLabel), '---', 'Edit Pre-defined Sizes...'];
}

export function viaLabel(v: { diameter: number; drill: number }): string {
  return `Via: ${v.diameter.toFixed(3)} / ${v.drill.toFixed(3)} mm (${mils(v.diameter)} / ${mils(v.drill)} mils)`;
}

/**
 * 沒有選取時的訊息面板：Pads、Vias、Track Segments、Nets、Unrouted。
 * Track Segments 含弧形走線；Nets 不算沒有網路的 0 號（microwave：8 個焊盤都沒網路 → Nets 0）。
 */
export function boardMessage(board: BoardShape, unrouted: number): [string, string][] {
  const pads = board.footprints.reduce((n, f) => n + f.pads.length, 0);
  const nets = new Set<string>();
  for (const f of board.footprints) for (const p of f.pads) if (p.net) nets.add(p.net);
  for (const t of board.tracks) if (t.net) nets.add(t.net);
  for (const v of board.vias) if (v.net) nets.add(v.net);
  for (const z of board.zones) if (z.net) nets.add(z.net);
  return [
    ['Pads', String(pads)],
    ['Vias', String(board.vias.length)],
    ['Track Segments', String(board.tracks.length)],
    ['Nets', String(nets.size)],
    ['Unrouted', String(unrouted)],
  ];
}

/** 板子的紙張（mm，`(paper "A4")`、`(paper "A4" portrait)`、`(paper "User" w h)`；不認識時 A4 橫向）。 */
export function boardPaper(root: SList | undefined): [number, number] {
  const p = root?.child('paper');
  const name = p?.argText(0) ?? 'A4';
  if (name === 'User') return [p?.argNum(1) || 297, p?.argNum(2) || 210];
  const size = PAPER_CHOICES.find((c) => c.value === name)?.size ?? [297, 210];
  return p?.argText(1) === 'portrait' ? [size[1], size[0]] : [size[0], size[1]];
}

/**
 * 圖框（Objects › Drawing Sheet）：內建的預設圖框依紙張展開成線與文字，畫在板子物件下面
 * （rec-pcb：pic_programmer 的畫面上方看得到欄號 2–5、右下角是標題欄）。
 * 變數：標題欄、紙張、檔名、圖紙 `/`、頁碼 1/1。
 */
export function drawingSheetPrims(
  root: SList | undefined,
  fileName: string,
  textVars: ReadonlyMap<string, string>,
  color: { hex: string; alpha: number },
  pageLimits?: { hex: string; alpha: number },
): Prim[] {
  const vars: Record<string, string> = {
    ...Object.fromEntries(textVars),
    PAPER: root?.child('paper')?.argText(0) ?? 'A4',
    FILENAME: fileName,
    SHEETPATH: '/',
    SHEETNAME: '',
    '#': '1',
    '##': '1',
    KICAD_VERSION: 'WebOS EDA',
  };
  const out: Prim[] = [];
  const [pw, ph] = boardPaper(root);
  // 紙張邊界（Show page limits，預設開；rec-pcb：video 的畫面上方 y=0 的灰線，`page_limits` 的顏色）
  if (pageLimits) out.push({ kind: 'poly', layer: 'worksheet', color: pageLimits.hex, alpha: pageLimits.alpha, pts: [{ x: 0, y: 0 }, { x: pw, y: 0 }, { x: pw, y: ph }, { x: 0, y: ph }], width: 0, fill: false, closed: true });
  for (const it of layoutDrawingSheet(DEFAULT_DRAWING_SHEET, [pw, ph], vars)) {
    if (it.t === 'line') out.push({ kind: 'poly', layer: 'worksheet', color: color.hex, alpha: color.alpha, pts: [it.a, it.b], width: it.width, fill: false, closed: false });
    else
      it.text.split('\n').forEach((line, i) => {
        if (line === '') return;
        const justify = [...(it.h === 'center' ? [] : [it.h]), ...(it.v === 'center' ? [] : [it.v])];
        out.push({ kind: 'text', layer: 'worksheet', color: color.hex, alpha: color.alpha, text: line, at: { x: it.at.x, y: it.at.y + i * it.size * 1.5 }, angle: it.angle, w: it.size, h: it.size, thickness: it.size * 0.1, bold: it.bold, italic: it.italic, mirror: false, justify, knockout: false });
      });
  }
  return out;
}
