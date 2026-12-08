// 標註（`(dimension …)`，15-D）：數值的格式、文字的位置與角度、畫面上的線段。
// 規則全由 KiCad 10.0.8 的輸出推得（rec-pcb9 的 dim-*、dimlab.kicad_pcb 經 pcbnew 讀存的結果，與 kicad-cli 的 SVG）：
// - 對齊標註：橫桿 = 兩點各加 height·(−d.y, d.x)（d 是起點→終點的單位向量）；正交標註：orientation 0 是量水平距離，
//   橫桿水平、在 y = 起點 y + height，orientation 1 量垂直距離、橫桿在 x = 起點 x + height。
// - 文字（text_position_mode 0 = outside）：橫桿中點往文字的「上方」移 字高 + 線寬（F.SilkS 1 mm 字、0.1 線寬 → 1.1，
//   User.Drawings 0.15 線寬 → 1.15）；keep_text_aligned 時角度是橫桿的角度折到 (−90, 90]。
// - 延伸線：從量測點往橫桿方向先空 extension_offset，畫到橫桿再超出 extension_height（預設 = 箭頭長 × sin 27.5°）。
// - 箭頭：橫桿兩端各兩條 arrow_length 的線，與橫桿夾 27.5°；outward 時箭頭尖端在兩端、朝外。
// - 中心標註：十字，臂長 = 中心到 end 的距離；半徑標註：中心 → 圓上一點的箭頭、往外 leader_length 的折點、
//   折點水平連到文字，中心另有臂長 = 箭頭長的十字；引線：起點的箭頭、起點 → 折點、折點水平連到文字。
import { Sym, list, sym, type SList, type Vec2 } from '@webos/eda-core';
import { textCorners } from '@webos/fp-editor';
import { kiRound, mm, nm, norm360 } from './kicad-num';

export type DimUnits = 'mm' | 'in' | 'mils';

export interface DimFormat {
  prefix: string;
  suffix: string;
  /** 0 inches、1 mils、2 mm、3 automatic（跟著使用者單位）。 */
  units: number;
  /** 0 `1234`、1 `1234 mm`、2 `1234 (mm)`。 */
  unitsFormat: number;
  precision: number;
  suppressZeroes: boolean;
  override: string | null;
}

export function dimFormat(n: SList): DimFormat {
  const f = n.child('format');
  return {
    prefix: f?.text('prefix') ?? '',
    suffix: f?.text('suffix') ?? '',
    units: f?.child('units')?.argNum(0) ?? 3,
    unitsFormat: f?.child('units_format')?.argNum(0) ?? 0,
    precision: f?.child('precision')?.argNum(0) ?? 4,
    suppressZeroes: f?.child('suppress_zeroes')?.argText(0) === 'yes' || (f?.flag('suppress_zeroes') ?? false),
    override: f?.child('override_value') ? (f.text('override_value') ?? '') : null,
  };
}

const UNIT_TEXT: Record<DimUnits, string> = { mm: 'mm', in: 'in', mils: 'mils' };

/** 數值的位數：0–5 固定；6–9 是「隨單位」（mm 少一位、in 多一位、mils 少兩位，推定自 KiCad 的選單文字）。 */
function digits(p: number, u: DimUnits): number {
  if (p <= 5) return Math.max(0, p);
  const base = p - 6;
  return Math.max(0, u === 'in' ? base + 2 : u === 'mils' ? base : base + 1);
}

/** 量到的長度（mm）照標註的格式轉成文字（前綴、數值、單位、後綴）。 */
export function formatDimension(valueMm: number, f: DimFormat, user: DimUnits = 'mm'): string {
  const u: DimUnits = f.units === 0 ? 'in' : f.units === 1 ? 'mils' : f.units === 2 ? 'mm' : user;
  // 覆寫值也照樣加前後綴與單位（dimlab：override OVR、units_format 1 → `OVR mm`；前綴 <、後綴 > → `<OVR mm>`）
  let s = f.override ?? '';
  if (f.override === null) {
    const v = u === 'in' ? valueMm / 25.4 : u === 'mils' ? valueMm / 0.0254 : valueMm;
    s = v.toFixed(digits(f.precision, u));
    if (f.suppressZeroes && s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
  }
  const unit = f.unitsFormat === 1 ? ` ${UNIT_TEXT[u]}` : f.unitsFormat === 2 ? ` (${UNIT_TEXT[u]})` : '';
  return `${f.prefix}${s}${unit}${f.suffix}`;
}

interface P {
  x: number;
  y: number;
}
const pts = (n: SList): P[] => {
  const h = n.child('pts');
  const xy = h?.compactXY;
  if (xy) return Array.from({ length: xy.length / 2 }, (_, i) => ({ x: nm(xy[2 * i]!), y: nm(xy[2 * i + 1]!) }));
  return (h?.children('xy') ?? []).map((x) => ({ x: nm(x.argNum(0)), y: nm(x.argNum(1)) }));
};
const toMm = (p: P): Vec2 => ({ x: mm(p.x), y: mm(p.y) });
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: P): number => Math.hypot(a.x, a.y);

export type DimType = 'aligned' | 'orthogonal' | 'center' | 'radial' | 'leader';
export const dimType = (n: SList): DimType => (n.child('type')?.argText(0) as DimType | undefined) ?? 'aligned';

/** 對齊／正交標註的橫桿兩端（nm）與量到的距離。 */
function crossbar(n: SList): { a: P; b: P; s: P; e: P; value: number } | null {
  const [s, e] = pts(n);
  if (!s || !e) return null;
  const h = nm(n.child('height')?.argNum(0) ?? 0);
  if (dimType(n) === 'orthogonal') {
    const vertical = (n.child('orientation')?.argNum(0) ?? 0) === 1;
    if (vertical) return { a: { x: s.x + h, y: s.y }, b: { x: s.x + h, y: e.y }, s, e, value: Math.abs(e.y - s.y) };
    return { a: { x: s.x, y: s.y + h }, b: { x: e.x, y: s.y + h }, s, e, value: Math.abs(e.x - s.x) };
  }
  const d = sub(e, s);
  const l = len(d);
  if (l === 0) return { a: s, b: e, s, e, value: 0 };
  const off = { x: kiRound((-d.y / l) * h), y: kiRound((d.x / l) * h) };
  return { a: { x: s.x + off.x, y: s.y + off.y }, b: { x: e.x + off.x, y: e.y + off.y }, s, e, value: l };
}

/** 量到的值（mm）：對齊是兩點距離，正交是單軸距離，半徑是中心到圓上一點。 */
export function dimensionValue(n: SList): number {
  const t = dimType(n);
  if (t === 'aligned' || t === 'orthogonal') return mm(crossbar(n)?.value ?? 0);
  if (t === 'radial') {
    const [c, p] = pts(n);
    return c && p ? mm(len(sub(p, c))) : 0;
  }
  return 0;
}

const fontOf = (t: SList | undefined): { h: number; th: number } => {
  const f = t?.child('effects')?.child('font');
  return { h: f?.child('size')?.argNum(0) ?? 1, th: f?.num('thickness', 0.15) ?? 0.15 };
};

/**
 * KiCad 讀檔與編輯後重算的文字：數值（覆寫值以外），以及對齊／正交標註在 outside、inline 模式下的位置與角度
 * （manual 模式、半徑與引線的文字位置不動）。直接改 `(gr_text …)` 的內容與 `(at …)`。
 */
export function updateDimensionText(n: SList, user: DimUnits = 'mm'): void {
  const t = n.child('gr_text');
  const type = dimType(n);
  if (!t || type === 'center') return;
  if (type !== 'leader') t.items[1] = formatDimension(dimensionValue(n), dimFormat(n), user);
  if (type !== 'aligned' && type !== 'orthogonal') return;
  const mode = n.child('style')?.child('text_position_mode')?.argNum(0) ?? 0;
  const cb = crossbar(n);
  if (!cb) return;
  const at = t.child('at');
  const keep = n.child('style')?.child('keep_text_aligned')?.argText(0) === 'yes';
  const d = sub(cb.b, cb.a);
  let angle = readAngle(at);
  if (keep) angle = textAngle(d);
  // 手動位置：位置不動，Keep aligned 時角度照樣重算（dimlab items-rot90：78.69006753）
  if (mode === 2) {
    if (keep && at) t.set('at', [at.argNum(0), at.argNum(1), angleItem(fileAngle(angle))]);
    return;
  }
  const center = { x: Math.trunc((cb.a.x + cb.b.x) / 2), y: Math.trunc((cb.a.y + cb.b.y) / 2) };
  let pos = center;
  if (mode === 0) {
    const { h, th } = fontOf(t);
    const off = nm(h + th);
    // 位移方向看橫桿（折過的）角度，不看文字角度：文字不跟著對齊時也一樣（dimlab move：直的標註、文字 0°，
    // 文字放在橫桿左邊 1.15 mm）
    const r = (textAngle(d) * Math.PI) / 180;
    pos = { x: center.x + kiRound(-Math.sin(r) * off), y: center.y + kiRound(-Math.cos(r) * off) };
  }
  // 檔案裡的角度是 10 位有效數字（editlab：341.5650512，轉 90° 後 71.56505118）
  t.set('at', [mm(pos.x), mm(pos.y), angleItem(fileAngle(angle))]);
}

const fileAngle = (a: number): number => (Object.is(a, -0) ? -0 : Number(a.toPrecision(10)));
/** `(at x y a)` 的角度；字面 `-0` 讀成 -0。 */
const readAngle = (at: SList | undefined): number => {
  const a = at?.items[3];
  return typeof a === 'number' ? a : a instanceof Sym ? (a.text === '-0' ? -0 : Number(a.text) || 0) : 0;
};
const angleItem = (a: number): number | Sym => (Object.is(a, -0) ? sym('-0') : a);

/** 橫桿的角度（畫面逆時針為正）折到 (−90, 90]。 */
/**
 * 文字角度：橫桿方向折到 [0, 360)，落在 (90, 270] 的減 180（所以會出現負角：dimlab 往左上的對齊標註存
 * -26.56505118；往右上的 editlab 標註是 341.5650512，不折）。
 */
function textAngle(d: P): number {
  let a = norm360((Math.atan2(-d.y, d.x) * 180) / Math.PI);
  if (a > 90 && a <= 270) a -= 180;
  return a;
}

// ─── 畫面 ───

const ARROW_DEG = 27.5;

function rot(v: Vec2, deg: number): Vec2 {
  const r = (deg * Math.PI) / 180;
  return { x: v.x * Math.cos(r) - v.y * Math.sin(r), y: v.x * Math.sin(r) + v.y * Math.cos(r) };
}
const unit = (v: Vec2): Vec2 => {
  const l = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / l, y: v.y / l };
};
const addv = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });

/** 尖端在 `tip`、朝 `dir`（指向尖端的方向）反方向張開的兩條箭頭線。 */
function arrow(tip: Vec2, dir: Vec2, length: number): [Vec2, Vec2][] {
  const back = { x: -dir.x, y: -dir.y };
  return [
    [tip, addv(tip, rot(back, ARROW_DEG), length)],
    [tip, addv(tip, rot(back, -ARROW_DEG), length)],
  ];
}

export interface DimensionDrawing {
  layer: string;
  width: number;
  lines: [Vec2, Vec2][];
  /** 文字節點（gr_text，已含重算後的內容與位置）。 */
  text: SList | null;
}

/** 文字外框的邊（引線、半徑標註的水平線畫到這裡）。 */
function textEdgeX(t: SList, fromX: number): number {
  const at = t.child('at');
  const x = at?.argNum(0) ?? 0;
  const y = at?.argNum(1) ?? 0;
  const { h } = fontOf(t);
  const w = t.child('effects')?.child('font')?.child('size')?.argNum(1) ?? h;
  const c = textCorners(t.argText(0) ?? '', x, y, w, h, at?.argNum(2) ?? 0);
  const xs = c.map((p) => p.x);
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  return fromX <= x ? Math.max(fromX, lo) : Math.min(fromX, hi);
}

export function dimensionDrawing(n: SList): DimensionDrawing {
  const style = n.child('style');
  const width = style?.num('thickness', 0.15) ?? 0.15;
  const arrowLen = style?.num('arrow_length', 1.27) ?? 1.27;
  const extOff = style?.num('extension_offset', 0.5) ?? 0.5;
  const overshoot = style?.num('extension_height', arrowLen * Math.sin((ARROW_DEG * Math.PI) / 180)) ?? 0;
  const inward = style?.child('arrow_direction')?.argText(0) === 'inward';
  const layer = n.text('layer') ?? 'Dwgs.User';
  const text = n.child('gr_text') ?? null;
  const lines: [Vec2, Vec2][] = [];
  const type = dimType(n);
  const P = pts(n).map(toMm);
  if (type === 'aligned' || type === 'orthogonal') {
    const cb = crossbar(n);
    if (!cb) return { layer, width, lines, text };
    const a = toMm(cb.a);
    const b = toMm(cb.b);
    const s = toMm(cb.s);
    const e = toMm(cb.e);
    for (const [p, q] of [
      [s, a],
      [e, b],
    ] as const) {
      const v = { x: q.x - p.x, y: q.y - p.y };
      const l = Math.hypot(v.x, v.y);
      if (l === 0) continue;
      const u = unit(v);
      if (l + overshoot > extOff) lines.push([addv(p, u, extOff), addv(q, u, overshoot)]);
    }
    lines.push([a, b]);
    const d = unit({ x: b.x - a.x, y: b.y - a.y });
    const nd = { x: -d.x, y: -d.y };
    if (inward) lines.push(...arrow(a, d, arrowLen), ...arrow(b, nd, arrowLen));
    else lines.push(...arrow(a, nd, arrowLen), ...arrow(b, d, arrowLen));
  } else if (type === 'center') {
    const [c, e] = P;
    if (c && e) {
      const v = { x: e.x - c.x, y: e.y - c.y };
      const w = { x: -v.y, y: v.x };
      lines.push([addv(c, v, -1), addv(c, v)], [addv(c, w, -1), addv(c, w)]);
    }
  } else if (type === 'radial') {
    const [c, p] = P;
    if (c && p) {
      const L = n.child('leader_length')?.argNum(0) ?? 3.81;
      const u = unit({ x: p.x - c.x, y: p.y - c.y });
      const knee = addv(p, u, L);
      lines.push([addv(c, { x: arrowLen, y: 0 }, -1), addv(c, { x: arrowLen, y: 0 })], [addv(c, { x: 0, y: arrowLen }, -1), addv(c, { x: 0, y: arrowLen })]);
      lines.push([p, knee], ...arrow(p, { x: -u.x, y: -u.y }, arrowLen));
      if (text) lines.push([knee, { x: textEdgeX(text, knee.x), y: knee.y }]);
    }
  } else if (type === 'leader') {
    const [s, knee] = P;
    if (s && knee) {
      lines.push([s, knee], ...arrow(s, unit({ x: s.x - knee.x, y: s.y - knee.y }), arrowLen));
      if (text) lines.push([knee, { x: textEdgeX(text, knee.x), y: knee.y }]);
    }
  }
  return { layer, width, lines: lines.filter(([a, b]) => a.x !== b.x || a.y !== b.y), text };
}

/** 標註畫成的板上圖形節點（gr_line ＋ 文字），給場景用。 */
export function dimensionNodes(n: SList): SList[] {
  const d = dimensionDrawing(n);
  const out = d.lines.map(([a, b]) =>
    list('gr_line', list('start', a.x, a.y), list('end', b.x, b.y), list('stroke', list('width', d.width), list('type', sym('solid'))), list('layer', d.layer)),
  );
  if (d.text) out.push(d.text);
  return out;
}

/**
 * 選取標註時的編輯點（mm）：兩個量測點、橫桿兩端與文字位置（rec-pcb10 pn-dim 的對齊標註；正交標註照同樣規則推定）。
 * 中心、半徑、引線標註沒有錄到，回傳空陣列。
 */
export function dimensionEditPoints(n: SList): Vec2[] {
  const t = dimType(n);
  if (t !== 'aligned' && t !== 'orthogonal') return [];
  const cb = crossbar(n);
  if (!cb) return [];
  const out = [cb.s, cb.e, cb.a, cb.b].map(toMm);
  const at = n.child('gr_text')?.child('at');
  if (at) out.push({ x: at.argNum(0) ?? 0, y: at.argNum(1) ?? 0 });
  return out;
}
