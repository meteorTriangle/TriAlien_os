// PCB 的放置與排列（15-H）：鎖定、複製（換新 uuid）、陣列的位置與參考編號、Move Exactly 與 Position Relative To 的換算。
// 規則取自 KiCad 10.0.8 的錄製（scripts/kicad10-ui/dialogs/rec-pcb26／27／28.sh 在 closeup 板上操作後存檔），
// 每條規則的來源寫在函式說明；沒有量到的寫「推定」。
import { SList, atomText, list, newUuid, strokeTextLayoutBox, yesNo, type StrokeTextSpec } from '@webos/eda-core';
import { kiRound, nm, rotAround, rotNm, type Pt } from './kicad-num';
import { itemPosition, normalizeAfterEdit, transformItem, type BoardOp, type EditCtx } from './board-edit';

// ── 鎖定 ──────────────────────────────────────────────────────────────

export const isItemLocked = (n: SList): boolean => n.flag('locked') || n.child('locked')?.argText(0) === 'yes';

/**
 * `(locked yes)` 在各種物件裡的位置（KiCad 10 範例板與 rec-pcb26／28 lock 的存檔）：封裝緊接名稱之後；走線在 width 後；
 * 過孔在 layers 後；板面圖形在 stroke／fill 後、layer 前；覆銅區在 net 後、layer(s) 前；板上文字緊接字串之後。解鎖時拿掉（KiCad 不寫 `(locked no)`），
 * 舊格式的單獨 `locked` 旗標一併拿掉。其他物件（文字、標註、群組…）見 LOCK_AFTER。
 */
const LOCK_AFTER: Readonly<Record<string, readonly string[]>> = {
  segment: ['width'],
  arc: ['width'],
  via: ['layers'],
  zone: ['net', 'net_name'],
  gr_line: ['fill', 'stroke'],
  gr_rect: ['fill', 'stroke'],
  gr_circle: ['fill', 'stroke'],
  gr_arc: ['fill', 'stroke'],
  gr_poly: ['fill', 'stroke'],
  gr_curve: ['fill', 'stroke'],
};

export function setItemLocked(n: SList, on: boolean): void {
  const i = n.items.findIndex((a, k) => k > 0 && !(a instanceof SList) && String(a) === 'locked');
  if (i > 0) n.items.splice(i, 1);
  if (!on) {
    n.removeChild('locked');
    return;
  }
  if (n.child('locked')) return void n.set('locked', [yesNo(true)]);
  const c = list('locked', yesNo(true));
  if (n.head === 'group') {
    // 群組：uuid 之後（rec-pcb29 grplock：(group "" (uuid …) (locked yes) (members …))）
    const u = n.child('uuid');
    n.items.splice(u ? n.items.indexOf(u) + 1 : 2, 0, c);
    return;
  }
  if (n.head === 'footprint' || n.head === 'gr_text') {
    // 名稱、文字（字串）之後（rec-pcb28 lock：封裝與板上文字都是緊接在字串後）
    n.items.splice(2, 0, c);
    return;
  }
  const after = LOCK_AFTER[n.head];
  if (after) {
    n.set('locked', [yesNo(true)], [...after]);
    return;
  }
  // 推定：其他物件放在 layer 之前（沒有 layer 就放在最前面的子節點前）
  const layer = n.items.findIndex((a, k) => k > 0 && a instanceof SList && (a.head === 'layer' || a.head === 'layers'));
  const first = n.items.findIndex((a, k) => k > 0 && a instanceof SList);
  n.items.splice(layer > 0 ? layer : first > 0 ? first : n.items.length, 0, c);
}

// ── 複製 ──────────────────────────────────────────────────────────────

/** 深拷貝並把所有 `(uuid …)` 換新（KiCad 的 Duplicate／陣列：封裝本身與欄位、焊盤、圖形都是新的 uuid，rec-pcb26 dup）。 */
export function cloneWithNewUuids(n: SList): SList {
  const c = n.clone();
  const walk = (x: SList): void => {
    for (const k of x.lists()) {
      if (k.head === 'uuid' || k.head === 'tstamp') k.items.splice(1, k.items.length - 1, newUuid());
      else walk(k);
    }
  };
  walk(c);
  return c;
}

// ── 參考編號 ──────────────────────────────────────────────────────────

export const refOf = (fp: SList): string | undefined => fp.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1);

export function setRef(fp: SList, ref: string): void {
  const p = fp.children('property').find((x) => x.argText(0) === 'Reference');
  if (p) p.items[2] = ref;
}

/** `R12` → { prefix: 'R', num: 12 }；沒有數字（`R?`、`J`）時 num 為 null。 */
export function splitRef(ref: string): { prefix: string; num: number | null } {
  const m = /^(.*?)(\d+)$/.exec(ref);
  return m ? { prefix: m[1]!, num: Number(m[2]) } : { prefix: ref.replace(/\?+$/, ''), num: null };
}

/**
 * 依序配給 `count` 個新的參考編號：同前綴中還沒用過的最小號碼（rec-pcb27 arr：已有 P1、P2，3×2 陣列的新封裝得到 P3…P7；
 * 「最小未用」與「最大＋1」在這些錄製中無法區分，推定前者，與 KiCad 的 annotation 相同）。
 */
export function nextRefs(prefix: string, used: Iterable<string>, count: number): string[] {
  const taken = new Set<number>();
  for (const r of used) {
    const s = splitRef(r);
    if (s.prefix === prefix && s.num !== null) taken.add(s.num);
  }
  const out: string[] = [];
  for (let k = 1; out.length < count; k++) if (!taken.has(k)) out.push(`${prefix}${k}`);
  return out;
}

// ── 陣列 ──────────────────────────────────────────────────────────────

export interface GridArrayOptions {
  nx: number;
  ny: number;
  /** 間距與偏移（mm）。 */
  dx: number;
  dy: number;
  offsetX: number;
  offsetY: number;
  stagger: number;
  /** true：Rows（每列錯開）；false：Columns。 */
  staggerRows: boolean;
  /** Centre on source items（預設）；false 是 Source items remain in place。 */
  centre: boolean;
}

export interface CircularArrayOptions {
  /** 圓心（mm）。 */
  cx: number;
  cy: number;
  fullCircle: boolean;
  clockwise: boolean;
  /** Angle between items（°；Full circle 時不用）。 */
  angle: number;
  count: number;
  firstAngle: number;
  rotateItems: boolean;
}

/** 陣列中第 i 個項目相對於來源的變換：先平移 `d`（nm），再以新位置為中心轉 `rot` 度（只有環狀陣列勾 Rotate items 時不為 0）。 */
export interface ArrayStep {
  d: Pt;
  rot: number;
}

/**
 * 格狀陣列：依列排（第 i 個在第 i % nx 欄、第 ⌊i / nx⌋ 列；rec-pcb27 arr 的 P2…P7 依這個順序）。
 * 位置＝(ix·dx + iy·offsetX, iy·dy + ix·offsetY)，加上錯開：Rows 時第 iy 列再右移 (iy mod stagger)·dx／stagger，Columns 時
 * 第 ix 欄下移 (ix mod stagger)·dy／stagger（偏移與錯開的公式是推定，錄製只量了 0 偏移、stagger 1）。
 * Centre on source items：整組移到以來源為中心（arr：3×2、2.54 → x 99±2.54、y 107±1.27）；推定為所有位置外框的中心。
 */
export function gridArraySteps(o: GridArrayOptions): ArrayStep[] {
  const nx = Math.max(1, Math.trunc(o.nx));
  const ny = Math.max(1, Math.trunc(o.ny));
  const st = Math.max(1, Math.trunc(o.stagger));
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < nx * ny; i++) {
    const ix = i % nx;
    const iy = Math.floor(i / nx);
    let x = ix * o.dx + iy * o.offsetX;
    let y = iy * o.dy + ix * o.offsetY;
    if (st > 1) {
      if (o.staggerRows) x += ((iy % st) * o.dx) / st;
      else y += ((ix % st) * o.dy) / st;
    }
    pts.push({ x, y });
  }
  let cx = 0;
  let cy = 0;
  if (o.centre) {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  }
  return pts.map((p) => ({ d: { x: nm(p.x - cx), y: nm(p.y - cy) }, rot: 0 }));
}

/**
 * 環狀陣列：第 i 個是來源繞圓心轉 firstAngle＋i·step（Full circle 時 step＝360／count）；順時針是 KiCad 角度的負值
 * （rec-pcb27 arrcirc：(99,107) 繞 (99,102) 順時針 60° → (94.669873, 104.5)，120° → (94.669873, 99.5)）。
 * Rotate items 時項目本身也轉同樣的角度（推定，錄製沒有勾）。
 */
export function circularArraySteps(o: CircularArrayOptions, source: Pt): ArrayStep[] {
  const n = Math.max(1, Math.trunc(o.count));
  const step = o.fullCircle ? 360 / n : o.angle;
  const sign = o.clockwise ? -1 : 1;
  const c = { x: nm(o.cx), y: nm(o.cy) };
  const out: ArrayStep[] = [];
  for (let i = 0; i < n; i++) {
    const deg = sign * (o.firstAngle + i * step);
    const p = rotAround(source, c, deg);
    out.push({ d: { x: p.x - source.x, y: p.y - source.y }, rot: o.rotateItems ? deg : 0 });
  }
  return out;
}

// ── Move Exactly、Position Relative To ────────────────────────────────

/** 極座標（距離 mm、角度 °，角度逆時針為正）換成位移（nm）：rec-pcb27 mxpolar 距離 3、角度 30 → (+2.598076, −1.5)。 */
export function polarToDelta(dist: number, deg: number): Pt {
  const r = (deg * Math.PI) / 180;
  return { x: nm(dist * Math.cos(r)) || 0, y: nm(-dist * Math.sin(r)) || 0 };
}

/** 位移換成極座標（切換 Use polar coordinates 時）：角度 atan2(−y, x)，所以 (0, 0) 是 −0（KiCad 顯示「-0」，mxpolar-polar）。 */
export function deltaToPolar(x: number, y: number): { dist: number; deg: number } {
  return { dist: Math.hypot(x, y), deg: (Math.atan2(-y, x) * 180) / Math.PI };
}

/**
 * Move Exactly 的運算：先平移再繞中心旋轉（rec-pcb27 mxrot：P2 (99,107,90) X 1、轉 45° → (100,107,135)，繞平移後的錨點；
 * mxmulti：兩個封裝 X −2、Y 1、轉 90°，結果等於先以選取中心旋轉再平移）。`pivot` 是平移前的旋轉中心。
 */
export function moveExactOps(d: Pt, rot: number, pivot: Pt | undefined, pivotMoves: boolean): BoardOp[] {
  const ops: BoardOp[] = [];
  if (d.x || d.y) ops.push({ k: 'move', d });
  if (rot && pivot) ops.push({ k: 'rotate', c: pivotMoves ? { x: pivot.x + d.x, y: pivot.y + d.y } : pivot, deg: rot });
  return ops;
}


// ── 外框（對齊、分佈、Pack）─────────────────────────────────────────────

/** nm 的外框。 */
export interface NmBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const emptyNmBox = (): NmBox => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const growNm = (b: NmBox, p: Pt, r = 0): void => {
  b.minX = Math.min(b.minX, p.x - r);
  b.minY = Math.min(b.minY, p.y - r);
  b.maxX = Math.max(b.maxX, p.x + r);
  b.maxY = Math.max(b.maxY, p.y + r);
};
const unionNm = (b: NmBox, o: NmBox): void => {
  if (!Number.isFinite(o.minX)) return;
  growNm(b, { x: o.minX, y: o.minY });
  growNm(b, { x: o.maxX, y: o.maxY });
};

const angleOf = (at: SList | undefined): number => (at && at.length > 3 ? at.argNum(2) || 0 : 0);
const ptOf = (h: SList | undefined): Pt | undefined => (h ? { x: nm(h.argNum(0)), y: nm(h.argNum(1)) } : undefined);

/** 局部 → 絕對（nm，KiCad 的捨入）：封裝的子物件在 KiCad 記憶體裡是絕對座標。 */
function absOf(P: Pt, A: number, l: Pt): Pt {
  const r = rotNm(l, A);
  return { x: P.x + r.x, y: P.y + r.y };
}

/** 弧（三點，nm）的外框：兩端與落在弧上的四個極點。 */
function arcBox(s: Pt, m: Pt, e: Pt, r: number, b: NmBox): void {
  growNm(b, s, r);
  growNm(b, e, r);
  const ax = s.x;
  const ay = s.y;
  const bx = m.x;
  const by = m.y;
  const cx = e.x;
  const cy = e.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (!d) return;
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const R = Math.hypot(ax - ux, ay - uy);
  const TAU = 2 * Math.PI;
  const mod = (v: number): number => ((v % TAU) + TAU) % TAU;
  const ang = (q: Pt): number => Math.atan2(q.y - uy, q.x - ux);
  const a0 = ang(s);
  let sw = mod(ang(e) - a0);
  if (mod(ang(m) - a0) > sw) sw -= TAU;
  for (let k = 0; k < 4; k++) {
    const t = (k * Math.PI) / 2;
    const dd = sw >= 0 ? mod(t - a0) : -mod(a0 - t);
    if (Math.abs(dd) <= Math.abs(sw)) growNm(b, { x: Math.round(ux + R * Math.cos(t)), y: Math.round(uy + R * Math.sin(t)) }, r);
  }
}

/** 圖形（板面或封裝內，座標已換成絕對 nm 的函式 `abs`）的外框：端點依線寬（半寬）往外擴（KiCad 的外框是方形擴張）。 */
function shapeBox(c: SList, abs: (l: Pt) => Pt, b: NmBox): void {
  const w = nm(c.child('stroke')?.child('width')?.argNum(0) ?? c.child('width')?.argNum(0) ?? 0) / 2;
  const kind = c.head.replace(/^(fp|gr)_/, '');
  const s = ptOf(c.child('start'));
  const e = ptOf(c.child('end'));
  if (kind === 'line' && s && e) {
    growNm(b, abs(s), w);
    growNm(b, abs(e), w);
  } else if (kind === 'rect' && s && e) {
    for (const q of [s, { x: e.x, y: s.y }, e, { x: s.x, y: e.y }]) growNm(b, abs(q), w);
  } else if (kind === 'circle') {
    const cc = ptOf(c.child('center'));
    if (!cc || !e) return;
    const C = abs(cc);
    const E = abs(e);
    growNm(b, C, Math.round(Math.hypot(E.x - C.x, E.y - C.y)) + w);
  } else if (kind === 'arc') {
    const m = ptOf(c.child('mid'));
    if (s && m && e) arcBox(abs(s), abs(m), abs(e), w, b);
  } else if (kind === 'poly' || kind === 'curve') {
    for (const q of c.child('pts')?.children('xy') ?? []) growNm(b, abs({ x: nm(q.argNum(0)), y: nm(q.argNum(1)) }), w);
  }
}

/**
 * 焊盤的外框（nm）：矩形、圓角矩形、橢圓、圓用解析式（rec-pcb28 alignb：1.2×0.8、圓角比 0.25 的焊盤轉 30° 時
 * 半高 0.573205＝(0.4−0.2)·cos30＋(0.6−0.2)·sin30＋0.2）；梯形與倒角用頂點；自訂形狀推定為外接圓的方框。
 */
function padBox(pad: SList, P: Pt, A: number, b: NmBox): void {
  const at = pad.child('at');
  if (!at) return;
  const pos = absOf(P, A, { x: nm(at.argNum(0)), y: nm(at.argNum(1)) });
  const deg = angleOf(at);
  const size = pad.child('size');
  const w = size?.argNum(0) ?? 0;
  const h = size?.argNum(1) ?? w;
  const off = pad.child('drill')?.child('offset');
  const c = off ? (() => {
    const r = rotNm({ x: nm(off.argNum(0)), y: nm(off.argNum(1)) }, deg);
    return { x: pos.x + r.x, y: pos.y + r.y };
  })() : pos;
  const shape = pad.argText(2) ?? 'rect';
  const t = (deg * Math.PI) / 180;
  const cs = Math.abs(Math.cos(t));
  const sn = Math.abs(Math.sin(t));
  let rr = 0;
  if (shape === 'circle') rr = w / 2;
  else if (shape === 'oval') rr = Math.min(w, h) / 2;
  else if (shape === 'roundrect') rr = Math.min(w, h) * (pad.child('roundrect_rratio')?.argNum(0) ?? 0.25);
  if (shape === 'trapezoid') {
    const d = pad.child('rect_delta');
    const dx = (d?.argNum(0) ?? 0) / 2;
    const dy = (d?.argNum(1) ?? 0) / 2;
    const corners = [
      { x: -w / 2 - dy, y: h / 2 + dx },
      { x: w / 2 + dy, y: h / 2 - dx },
      { x: w / 2 - dy, y: -h / 2 + dx },
      { x: -w / 2 + dy, y: -h / 2 - dx },
    ];
    for (const q of corners) {
      const r = rotNm({ x: nm(q.x), y: nm(q.y) }, deg);
      growNm(b, { x: c.x + r.x, y: c.y + r.y });
    }
    return;
  }
  if (shape === 'custom') {
    growNm(b, c, nm(Math.hypot(w, h) / 2));
    for (const g of pad.child('primitives')?.lists() ?? []) shapeBox(g, (l) => {
      const r = rotNm(l, deg);
      return { x: c.x + r.x, y: c.y + r.y };
    }, b);
    return;
  }
  const hx = (w / 2 - rr) * cs + (h / 2 - rr) * sn + rr;
  const hy = (w / 2 - rr) * sn + (h / 2 - rr) * cs + rr;
  growNm(b, { x: c.x - nm(hx), y: c.y - nm(hy) });
  growNm(b, { x: c.x + nm(hx), y: c.y + nm(hy) });
}

/**
 * 封裝的外框（nm）：圖形（依線寬擴張）與焊盤，**不含**欄位與文字（rec-pcb28 alignt／alignb／alignl／alignr：
 * P2 的上下緣是絲印線 ±2.06、B1 的左緣是絲印線端點 −1.859038、右緣是焊盤 1.512435，參考編號與數值的文字都不算）。
 */
export function footprintBox(fp: SList): NmBox {
  const at = fp.child('at');
  const P = ptOf(at) ?? { x: 0, y: 0 };
  const A = angleOf(at);
  const b = emptyNmBox();
  const abs = (l: Pt): Pt => absOf(P, A, l);
  for (const c of fp.lists()) {
    if (/^fp_(line|rect|circle|arc|poly|curve)$/.test(c.head)) shapeBox(c, abs, b);
    else if (c.head === 'pad') padBox(c, P, A, b);
  }
  if (!Number.isFinite(b.minX)) growNm(b, P);
  return b;
}

/** 封裝欄位與 fp_text 的筆畫字型規格；隱藏的回傳 undefined。`${名稱}` 換成封裝的欄位值（找不到的照字面）。 */
function fpTextSpec(n: SList, fp: SList): StrokeTextSpec | undefined {
  const eff = n.child('effects');
  const hidden = (x: SList | undefined): boolean => !!x && (x.flag('hide') || x.child('hide')?.argText(0) === 'yes');
  if (hidden(n) || hidden(eff)) return undefined;
  const font = eff?.child('font');
  const sz = font?.child('size');
  // (size 高 寬)
  const sy = sz?.argNum(0) ?? 1;
  const sx = sz?.argNum(1) ?? sy;
  const on = (k: string): boolean => !!font && (font.flag(k) || (!!font.child(k) && font.child(k)!.argText(0) !== 'no'));
  const just = (eff?.child('justify')?.atoms() ?? []).map((a) => atomText(a) ?? '');
  const fields = new Map<string, string>();
  for (const p of fp.children('property')) fields.set((p.argText(0) ?? '').toUpperCase(), p.argText(1) ?? '');
  const text = (n.argText(1) ?? '').replace(/\$\{([^}]+)\}/g, (m: string, k: string) => fields.get(k.toUpperCase()) ?? m);
  return {
    text,
    width: sx,
    height: sy,
    thickness: font?.child('thickness')?.argNum(0) ?? sx * 0.15,
    bold: on('bold'),
    italic: on('italic'),
    hJustify: just.includes('left') ? 'left' : just.includes('right') ? 'right' : 'center',
    vJustify: just.includes('top') ? 'top' : just.includes('bottom') ? 'bottom' : 'center',
    mirror: just.includes('mirror'),
  };
}

/**
 * 文字排版外框在板上的範圍（nm，KiCad 的欄位 GetBoundingBox）：外框先在 nm 取整（寬高四捨五入，置中時左／上緣是
 * −⌊寬/2⌋／−⌊高/2⌋，鏡像也一樣），四個角各自轉到文字的絕對角度並四捨五入，再取最小最大（pcbnew 模組量 closeup 板：
 * P1、P2、B1 的 6 個顯示欄位逐 nm 相同；B1 是 30° 的鏡像文字）。
 */
function textBoxNm(spec: StrokeTextSpec, o: Pt, deg: number): NmBox {
  const r = strokeTextLayoutBox(spec);
  const w = kiRound((r.maxX - r.minX) * 1e6);
  const h = kiRound((r.maxY - r.minY) * 1e6);
  const x0 = (spec.hJustify ?? 'center') === 'center' ? -Math.floor(w / 2) : kiRound(r.minX * 1e6);
  const y0 = (spec.vJustify ?? 'center') === 'center' ? -Math.floor(h / 2) : kiRound(r.minY * 1e6);
  const b = emptyNmBox();
  for (const q of [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }]) {
    const v = rotNm(q, deg);
    growNm(b, { x: o.x + v.x, y: o.y + v.y });
  }
  return b;
}

/**
 * 封裝含顯示文字的外框（nm，KiCad 的封裝 GetBoundingBox）：footprintBox 加上顯示的欄位與 fp_text 的外框（textBoxNm）。
 * Move Exactly 多選的「selection center」用這個（rec-pcb27 mxmulti、rec-pcb29 mxp1p2／mxp1via）。fp_text_box 不算（推定）。
 */
export function footprintBoxWithText(fp: SList): NmBox {
  const b = footprintBox(fp);
  const at = fp.child('at');
  const P = ptOf(at) ?? { x: 0, y: 0 };
  const A = angleOf(at);
  for (const c of fp.lists()) {
    if (c.head !== 'property' && c.head !== 'fp_text') continue;
    const spec = fpTextSpec(c, fp);
    const tat = c.child('at');
    if (!spec || !tat) continue;
    unionNm(b, textBoxNm(spec, absOf(P, A, { x: nm(tat.argNum(0)), y: nm(tat.argNum(1)) }), angleOf(tat)));
  }
  return b;
}

/**
 * KiCad 選取外框（GetBoundingBox，nm）：選取中心用。封裝含顯示文字；過孔與直線走線比 itemBox 在右、下多 1 nm；弧形走線
 * 往外擴整個線寬（不是半個）、右下也多 1 nm（pcbnew 模組量 closeup 板：過孔、直線走線完全相同，弧在四邊各差 1 nm）。
 * 其他物件同 itemBox（沒有量）。
 */
export function selectionItemBox(n: SList): NmBox | undefined {
  if (n.head === 'footprint') return footprintBoxWithText(n);
  if (n.head === 'arc') {
    const s = ptOf(n.child('start'));
    const m = ptOf(n.child('mid'));
    const e = ptOf(n.child('end'));
    if (!s || !m || !e) return undefined;
    const b = emptyNmBox();
    arcBox(s, m, e, nm(n.child('width')?.argNum(0) ?? 0), b);
    return { ...b, maxX: b.maxX + 1, maxY: b.maxY + 1 };
  }
  const b = itemBox(n);
  if (b && (n.head === 'via' || n.head === 'segment')) return { ...b, maxX: b.maxX + 1, maxY: b.maxY + 1 };
  return b;
}

/** 頂層物件的外框（nm）：封裝、走線、過孔、板面圖形；其他物件回傳 undefined（呼叫端用畫面圖元的外框）。 */
export function itemBox(n: SList): NmBox | undefined {
  const b = emptyNmBox();
  const id = (l: Pt): Pt => l;
  switch (n.head) {
    case 'footprint':
      return footprintBox(n);
    case 'via': {
      const p = ptOf(n.child('at'));
      if (!p) return undefined;
      growNm(b, p, nm(n.child('size')?.argNum(0) ?? 0) / 2);
      return b;
    }
    case 'segment':
    case 'arc': {
      const w = nm(n.child('width')?.argNum(0) ?? 0) / 2;
      const s = ptOf(n.child('start'));
      const e = ptOf(n.child('end'));
      const m = ptOf(n.child('mid'));
      if (!s || !e) return undefined;
      if (n.head === 'arc' && m) arcBox(s, m, e, w, b);
      else {
        growNm(b, s, w);
        growNm(b, e, w);
      }
      return b;
    }
    default:
      if (/^gr_(line|rect|circle|arc|poly|curve)$/.test(n.head)) {
        shapeBox(n, id, b);
        return Number.isFinite(b.minX) ? b : undefined;
      }
      return undefined;
  }
}

export { unionNm, emptyNmBox };

// ── 對齊與分佈 ─────────────────────────────────────────────────────────

export type AlignKind = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export type DistributeKind = 'hCenters' | 'hGaps' | 'vCenters' | 'vGaps';

/** 外框中心（KiCad 用整數除法，向零截斷：alignhc 的 B1 中心 (106140962+109512435)/2 → 107826698）。 */
const mid = (a: number, b: number): number => Math.trunc((a + b) / 2);

/**
 * 對齊：每個物件的位移（nm）。參考物件是游標下的那一個（`ref`，rec-pcb28 alignt 與 alignt2：在 B1 上按右鍵時 P2 移到 B1 的
 * 上緣，在 P2 上按時 B1 移到 P2 的上緣）。游標下沒有選取的物件時（熱鍵、選單）推定為最外側的邊，置中則用整組外框的中心。
 */
export function alignDeltas(boxes: readonly NmBox[], kind: AlignKind, ref: number | undefined): Pt[] {
  const all = emptyNmBox();
  for (const b of boxes) unionNm(all, b);
  const r = ref !== undefined ? boxes[ref] : undefined;
  let target: number;
  switch (kind) {
    case 'left':
      target = r ? r.minX : all.minX;
      return boxes.map((b) => ({ x: target - b.minX, y: 0 }));
    case 'right':
      target = r ? r.maxX : all.maxX;
      return boxes.map((b) => ({ x: target - b.maxX, y: 0 }));
    case 'centerX':
      target = r ? mid(r.minX, r.maxX) : mid(all.minX, all.maxX);
      return boxes.map((b) => ({ x: target - mid(b.minX, b.maxX), y: 0 }));
    case 'top':
      target = r ? r.minY : all.minY;
      return boxes.map((b) => ({ x: 0, y: target - b.minY }));
    case 'bottom':
      target = r ? r.maxY : all.maxY;
      return boxes.map((b) => ({ x: 0, y: target - b.maxY }));
    case 'centerY':
      target = r ? mid(r.minY, r.maxY) : mid(all.minY, all.maxY);
      return boxes.map((b) => ({ x: 0, y: target - mid(b.minY, b.maxY) }));
  }
}

/**
 * 分佈（三個以上）：排在兩端的兩個不動。by Centers：依中心排序，中心等距（disth：P1 中心 95、B1 107.826698 → P2 中心
 * 101.413349）；with Even Gaps：依起始邊（左緣／上緣）排序，從第一個的起始邊到最後一個的結束邊之間間隙相等，間隙可以是負的
 * （disthg：(15.337435 − 7.281473)／2 → P2 左緣 99.852981；distvg：上緣排序 B1、P2、P1，到 P1 的下緣，間隙 −2.0091025
 * 捨入成 −2.009103 → P2 在 105.124102）。間距與間隙用 KiCad 的四捨五入（遠離零），外框中心是整數除法。
 */
export function distributeDeltas(boxes: readonly NmBox[], kind: DistributeKind): Pt[] {
  const n = boxes.length;
  const out: Pt[] = boxes.map(() => ({ x: 0, y: 0 }));
  if (n < 3) return out;
  const h = kind === 'hCenters' || kind === 'hGaps';
  const lo = (b: NmBox): number => (h ? b.minX : b.minY);
  const hi = (b: NmBox): number => (h ? b.maxX : b.maxY);
  const centre = (b: NmBox): number => mid(lo(b), hi(b));
  const set = (i: number, v: number): void => {
    out[i] = h ? { x: v, y: 0 } : { x: 0, y: v };
  };
  if (kind === 'hCenters' || kind === 'vCenters') {
    const order = boxes.map((_, i) => i).sort((a, b) => centre(boxes[a]!) - centre(boxes[b]!));
    const first = centre(boxes[order[0]!]!);
    const last = centre(boxes[order[n - 1]!]!);
    const step = kiRound((last - first) / (n - 1));
    order.forEach((i, k) => {
      if (k > 0 && k < n - 1) set(i, first + k * step - centre(boxes[i]!));
    });
    return out;
  }
  const order = boxes.map((_, i) => i).sort((a, b) => lo(boxes[a]!) - lo(boxes[b]!));
  const start = lo(boxes[order[0]!]!);
  const end = hi(boxes[order[n - 1]!]!);
  const widths = boxes.reduce((s, b) => s + (hi(b) - lo(b)), 0);
  const gap = kiRound((end - start - widths) / (n - 1));
  let at = start;
  order.forEach((i, k) => {
    const b = boxes[i]!;
    if (k > 0 && k < n - 1) set(i, at - lo(b));
    at += hi(b) - lo(b) + gap;
  });
  return out;
}

// ── Pack and Move ─────────────────────────────────────────────────────

/** Pack 的間距：相鄰兩個封裝外框之間 1 mm（rec-pcb26／28 pack：P2 右緣到 B1 左緣 1.000000）。 */
export const PACK_GAP = 1_000_000;
/** Pack 的尺寸單位：外框加間距後截斷到 0.01 mm（pack：B1 高 2.74923 加 1 mm 後佔 3.74，P1 上緣在 B1 上緣下方 3.74）。 */
const PACK_UNIT = 10_000;

interface PackRect {
  i: number;
  w: number;
  h: number;
}

/** 天際線最低位置優先（同高時靠左）的擺法；回傳每個矩形的左上角（單位格）與使用的高度，寬度不夠時回傳 undefined。 */
function skyline(rects: readonly PackRect[], W: number): { pos: Map<number, Pt>; w: number; h: number } | undefined {
  // 天際線：[x 起點, 寬, 高]
  let sky: [number, number, number][] = [[0, W, 0]];
  const pos = new Map<number, Pt>();
  let used = 0;
  let height = 0;
  for (const r of rects) {
    if (r.w > W) return undefined;
    let best: { x: number; y: number } | undefined;
    for (let s = 0; s < sky.length; s++) {
      const x = sky[s]![0];
      if (x + r.w > W) break;
      let y = 0;
      let need = r.w;
      for (let t = s; t < sky.length && need > 0; t++) {
        y = Math.max(y, sky[t]![2]);
        need -= sky[t]![1];
      }
      if (!best || y < best.y || (y === best.y && x < best.x)) best = { x, y };
    }
    if (!best) return undefined;
    pos.set(r.i, best);
    const top = best.y + r.h;
    // 更新天際線：把 [best.x, best.x + r.w) 換成 top
    const next: [number, number, number][] = [];
    for (const [x, w, hh] of sky) {
      const e = x + w;
      if (e <= best.x || x >= best.x + r.w) next.push([x, w, hh]);
      else {
        if (x < best.x) next.push([x, best.x - x, hh]);
        if (e > best.x + r.w) next.push([best.x + r.w, e - best.x - r.w, hh]);
      }
    }
    next.push([best.x, r.w, top]);
    next.sort((a, b) => a[0] - b[0]);
    sky = [];
    for (const seg of next) {
      const last = sky[sky.length - 1];
      if (last && last[2] === seg[2] && last[0] + last[1] === seg[0]) last[1] += seg[1];
      else sky.push([...seg]);
    }
    used = Math.max(used, best.x + r.w);
    height = Math.max(height, top);
  }
  return { pos, w: used, h: height };
}

/**
 * Pack：把封裝外框排成最接近正方形的一塊（rec-pcb26／28 pack：P2、B1、P1 → P2 在左上，B1 在 P2 右邊頂端對齊，P1 在 B1 下方
 * 左緣對齊；rec-pcb29 packe：P2、P1 並排（5.91×5.12），不是面積較小的上下疊（3.26×7.77））。
 * 每個外框加 1 mm 間距再截斷到 0.01 mm，依面積由大到小，在各種寬度下用天際線（最低優先、再靠左）擺放，取長邊最短
 * （同長邊取面積小）的一種。只有這兩組樣本：排列演算法本身是推定。
 * 回傳每個外框左上角相對於整塊左上角的位置（nm）。
 */
export function packLayout(boxes: readonly NmBox[]): Pt[] {
  const rects: PackRect[] = boxes.map((b, i) => ({
    i,
    w: Math.trunc((b.maxX - b.minX + PACK_GAP) / PACK_UNIT),
    h: Math.trunc((b.maxY - b.minY + PACK_GAP) / PACK_UNIT),
  }));
  const order = [...rects].sort((a, b) => b.w * b.h - a.w * a.h || a.i - b.i);
  const maxW = Math.max(0, ...rects.map((r) => r.w));
  const total = rects.reduce((s, r) => s + r.w, 0);
  // 候選寬度：每個前綴和與子集合和（數量少時），太多時取等距的寬度
  const cands = new Set<number>([maxW, total]);
  if (rects.length <= 12) {
    let sums = new Set<number>([0]);
    for (const r of rects) sums = new Set([...sums, ...[...sums].map((s) => s + r.w)]);
    for (const s of sums) if (s >= maxW) cands.add(s);
  } else {
    for (let k = 0; k <= 64; k++) cands.add(Math.round(maxW + ((total - maxW) * k) / 64));
  }
  let best: { pos: Map<number, Pt>; w: number; h: number } | undefined;
  for (const W of [...cands].sort((a, b) => a - b)) {
    const r = skyline(order, W);
    if (!r) continue;
    const side = Math.max(r.w, r.h);
    const bestSide = best ? Math.max(best.w, best.h) : Infinity;
    if (side < bestSide || (side === bestSide && best && r.w * r.h < best.w * best.h)) best = r;
  }
  return boxes.map((_, i) => {
    const p = best?.pos.get(i) ?? { x: 0, y: 0 };
    return { x: p.x * PACK_UNIT, y: p.y * PACK_UNIT };
  });
}

/** 封裝的吸附點（nm）：放置點與每個焊盤的中心（Pack and Move 開始移動時的參考點候選）。 */
export function footprintAnchors(fp: SList): Pt[] {
  const at = fp.child('at');
  const P = ptOf(at) ?? { x: 0, y: 0 };
  const A = angleOf(at);
  const out: Pt[] = [P];
  for (const pad of fp.children('pad')) {
    const p = ptOf(pad.child('at'));
    if (p) out.push(absOf(P, A, p));
  }
  return out;
}

// ── Swap ──────────────────────────────────────────────────────────────

/** 物件的擺放：位置、角度與面（封裝）。 */
export interface Placement {
  at: Pt;
  deg: number;
  back: boolean;
}

/** 封裝的擺放（位置、角度、是否在背面）。 */
export function footprintPlacement(fp: SList): Placement {
  const at = fp.child('at');
  return { at: ptOf(at) ?? { x: 0, y: 0 }, deg: angleOf(at), back: fp.text('layer') === 'B.Cu' };
}

/** 物件的擺放：封裝用 footprintPlacement，其他物件只有位置（角度 0、正面）。 */
export function itemPlacement(n: SList, ctx: EditCtx): Placement | undefined {
  if (n.head === 'footprint') return footprintPlacement(n);
  const at = itemPosition(n, ctx);
  return at ? { at, deg: 0, back: false } : undefined;
}

/**
 * 把物件放到 `to`：封裝換面時先在原地上下翻面（與 pcbnew 的 Flip TOP_BOTTOM 相同：局部座標 y 反向、文字角度 θ → 180−θ），
 * 再直接設成目標角度（文字不折回，rotate 的 rigid）、移到目標位置。其他物件只換位置（推定）。Swap 與多通道的 Repeat Layout 用。
 */
export function placeItemAt(n: SList, to: Placement, ctx: EditCtx): void {
  if (n.head === 'footprint') {
    let cur = footprintPlacement(n);
    if (cur.back !== to.back) {
      transformItem(n, { k: 'flip', c: cur.at, dir: 'tb' }, ctx);
      normalizeAfterEdit(n);
      cur = footprintPlacement(n);
    }
    const rot = ((((to.deg - cur.deg) % 360) + 540) % 360) - 180;
    if (rot) {
      transformItem(n, { k: 'rotate', c: cur.at, deg: rot, rigid: true }, ctx);
      normalizeAfterEdit(n);
    }
  }
  const from = itemPlacement(n, ctx)?.at;
  if (!from) return;
  const d = { x: to.at.x - from.x, y: to.at.y - from.y };
  if (d.x || d.y) transformItem(n, { k: 'move', d }, ctx);
}
