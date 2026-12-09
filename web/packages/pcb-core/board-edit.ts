// 電路板的編輯運算（15-C，D15-5）：平移、旋轉、翻面，結果與 KiCad 10.0.8 存出的檔逐位元組相同。
// 規則全部由 `scripts/kicad-oracle/pcb_edit.py`（pcbnew 模組當黑箱）對 closeup／editlab 兩塊板的輸出歸納，
// `board-edit.oracle.test.ts` 逐檔比對。這裡的函式就地修改節點，呼叫端包在 `EdaEditor.edit(...)` 裡取得復原。
//
// 重點：
// - 座標用整數 nm 計算（kicad-num.ts）。
// - 封裝的子物件在 KiCad 記憶體裡是絕對座標；我們存局部座標，所以每次運算走「局部 → 絕對 → 運算 → 局部」，
//   並把絕對座標記在 `AbsCache`，同一個工作階段連續運算時與 KiCad 一樣不會重複捨入。
// - 角度：封裝 (−180, 180]，焊盤 [0, 360)，封裝文字 Keep Upright 時旋轉後折到 [0, 180)，板面文字不折。
// - 翻面：上下（tb）是鏡射 Y；左右（lr）的角度是上下翻面再轉 180°（封裝文字）或直接取負（板面文字，0 寫成 `-0`）。
// - 非 90° 倍數的旋轉會把矩形改成四點多邊形（板面與封裝內都是）。
// - 翻面的覆銅區清掉「已填充」旗標（`(fill yes …)` → `(fill …)`），填充多邊形照樣翻。
// - 標註（dimension）只有平移是精確的；旋轉與翻面時 KiCad 會重算文字位置與數值，這裡只變換點（15-D 再補）。
import { SList, Sym, sym } from '@webos/eda-core';
import { sortPadChildren } from '@webos/fp-editor';
import { updateDimensionText } from './dimension';
import { isCardinal, kiRound, mm, nm, norm180, norm360, readPt, rotAround, rotNm, writePt, type Pt } from './kicad-num';

export type FlipDir = 'tb' | 'lr';

export type BoardOp =
  | { k: 'move'; d: Pt }
  /**
   * `rigid`：封裝文字跟著轉、不做 Keep Upright 的折回（KiCad 的 SetOrientation，Swap 用：rec-pcb28 swap 的 B1 欄位
   * 150° 轉 +120° 後是 270°，R 的旋轉則折回成 90°）。
   */
  | { k: 'rotate'; c: Pt; deg: number; rigid?: boolean }
  | { k: 'flip'; c: Pt; dir: FlipDir };

/** 板的層資訊：銅層的疊構順序（F.Cu、In1…、B.Cu）與每層的編號。 */
export interface BoardLayers {
  copper: string[];
  ids: Map<string, number>;
}

export function boardLayers(root: SList): BoardLayers {
  const ids = new Map<string, number>();
  const inner: string[] = [];
  for (const l of root.child('layers')?.lists() ?? []) {
    const id = Number(l.head);
    const name = l.argText(0);
    if (!name || Number.isNaN(id)) continue;
    ids.set(name, id);
    if (/^In\d+\.Cu$/.test(name)) inner.push(name);
  }
  inner.sort((a, b) => Number(a.slice(2, -3)) - Number(b.slice(2, -3)));
  return { copper: ['F.Cu', ...inner, 'B.Cu'], ids };
}

const TECH: [string, string][] = [
  ['F.Cu', 'B.Cu'], ['F.Adhes', 'B.Adhes'], ['F.Paste', 'B.Paste'], ['F.SilkS', 'B.SilkS'], ['F.Mask', 'B.Mask'], ['F.CrtYd', 'B.CrtYd'], ['F.Fab', 'B.Fab'],
];
const PAIR = new Map<string, string>(TECH.flatMap(([a, b]) => [[a, b], [b, a]] as [string, string][]));

/** 翻面後的層：正反面成對互換，內層 In(k) ↔ In(N+1−k)，其他層不變。 */
export function flipLayer(name: string, L: BoardLayers): string {
  const p = PAIR.get(name);
  if (p) return p;
  const i = L.copper.indexOf(name);
  if (i > 0 && i < L.copper.length - 1) return L.copper[L.copper.length - 1 - i]!;
  return name;
}

/** 封裝子物件的絕對座標（KiCad 記憶體裡的值）：鍵是「封裝位置與角度＋寫出的局部座標」。 */
export class AbsCache {
  private m = new WeakMap<SList, Map<string, Pt[]>>();
  get(holder: SList, key: string): Pt[] | undefined {
    return this.m.get(holder)?.get(key);
  }
  set(holder: SList, key: string, abs: Pt[]): void {
    let e = this.m.get(holder);
    if (!e) this.m.set(holder, (e = new Map()));
    e.set(key, abs);
    if (e.size > 64) e.delete(e.keys().next().value!);
  }
}

/** 圖形弧（gr_arc、fp_arc）在 KiCad 記憶體裡的圓心（絕對 nm）；`key` 是記下時起點／中點／終點的絕對座標，對不上就重算。 */
export interface ArcState {
  c: Pt;
  key: string;
  /** 翻面過：KiCad 不再保存中點，寫檔時由起點、終點、圓心算。 */
  derived: boolean;
}

export interface EditCtx {
  layers: BoardLayers;
  abs: AbsCache;
  arcs: WeakMap<SList, ArcState>;
  /** padstack 焊盤翻面後，焊盤本身的 Zone connection 變成「沒設定」的（見 swapPadstackFront）。 */
  unsetZone: WeakSet<SList>;
}

export const editCtx = (root: SList): EditCtx => ({ layers: boardLayers(root), abs: new AbsCache(), arcs: new WeakMap(), unsetZone: new WeakSet() });

function mapPoint(op: BoardOp, p: Pt): Pt {
  switch (op.k) {
    case 'move':
      return { x: p.x + op.d.x, y: p.y + op.d.y };
    case 'rotate':
      return rotAround(p, op.c, op.deg);
    case 'flip':
      return op.dir === 'tb' ? { x: p.x, y: 2 * op.c.y - p.y } : { x: 2 * op.c.x - p.x, y: p.y };
  }
}

// ─── 座標容器：(start x y)、(at x y a)、(pts (xy …)…) ───

const PT_HEADS = new Set(['start', 'end', 'mid', 'center', 'at']);

/** 節點裡所有座標的容器（`pts` 是一個容器多個點；`pts` 裡的 `(arc (start)(mid)(end))` 也算）。 */
function holders(n: SList, out: SList[] = []): SList[] {
  for (const c of n.lists()) {
    if (PT_HEADS.has(c.head) && c.length >= 3) out.push(c);
    else if (c.head === 'pts') {
      out.push(c);
      for (const a of c.lists()) if (a.head === 'arc') holders(a, out);
    }
  }
  return out;
}

/** `(pts …)` 的頂點（nm）；讀檔時的緊湊格式（compactXY）也算。 */
export const polyPoints = (n: SList): Pt[] => {
  const h = n.child('pts');
  return h ? readHolder(h) : [];
};

function readHolder(h: SList): Pt[] {
  if (h.head !== 'pts') return [readPt(h)];
  const xy = h.compactXY;
  if (xy) {
    const out: Pt[] = [];
    for (let i = 0; i < xy.length; i += 2) out.push({ x: nm(xy[i]!), y: nm(xy[i + 1]!) });
    return out;
  }
  return h.lists().filter((p) => p.head === 'xy').map((p) => readPt(p));
}

function writeHolder(h: SList, pts: Pt[]): void {
  if (h.head !== 'pts') return writePt(h, pts[0]!);
  const xy = h.compactXY;
  if (xy) {
    pts.forEach((p, i) => {
      xy[2 * i] = mm(p.x);
      xy[2 * i + 1] = mm(p.y);
    });
    return;
  }
  let i = 0;
  for (const p of h.lists()) if (p.head === 'xy') writePt(p, pts[i++]!);
}

/** 直接在絕對座標上運算的物件（板面圖形、走線、覆銅…）。 */
function mapHolders(n: SList, op: BoardOp, skip?: (h: SList) => boolean): void {
  for (const h of holders(n)) {
    if (skip?.(h)) continue;
    writeHolder(h, readHolder(h).map((p) => mapPoint(op, p)));
  }
}

// ─── 層與文字 ───

function flipLayerNodes(n: SList, L: BoardLayers, sortZone = false): void {
  const one = n.child('layer');
  if (one && typeof one.items[1] === 'string') one.items[1] = flipLayer(one.items[1], L);
  const many = n.child('layers');
  if (many) {
    const names = many.items.slice(1).map((a) => (typeof a === 'string' ? flipLayer(a, L) : a));
    if (sortZone) names.sort((a, b) => (typeof a === 'string' && typeof b === 'string' ? (L.ids.get(a) ?? 999) - (L.ids.get(b) ?? 999) : 0));
    many.items.splice(1, names.length, ...names);
  }
}

/** 翻面：切換 `(justify … mirror)`（其他對齊不變；新的 justify 放在 font 之後）。 */
function toggleMirror(n: SList): void {
  const eff = n.child('effects');
  if (!eff) return;
  let j = eff.child('justify');
  const atoms = (j?.atoms() ?? []).map(String);
  const out = atoms.includes('mirror') ? atoms.filter((a) => a !== 'mirror') : [...atoms, 'mirror'];
  if (out.length === 0) {
    if (j) eff.remove(j);
    return;
  }
  if (!j) {
    j = new SList([sym('justify')]);
    const font = eff.child('font');
    eff.items.splice(font ? eff.items.indexOf(font) + 1 : eff.items.length, 0, j);
  }
  j.items.length = 1;
  j.items.push(...out.map((a) => sym(a)));
}

/** 翻面會換面的層（正反面成對的層、內層）上的文字才切換鏡像；User 層之類不變（實測）。 */
const changesSide = (n: SList, L: BoardLayers): boolean => {
  const l = n.text('layer');
  return !!l && flipLayer(l, L) !== l;
};

/** 翻面時圖形弧（gr_arc、fp_arc）的起點與終點互換（走線的弧不換，實測）。 */
function swapArcEnds(n: SList): void {
  const s = n.child('start');
  const e = n.child('end');
  if (!s || !e) return;
  const t = s.items.slice(1);
  s.items.splice(1, t.length, ...e.items.slice(1));
  e.items.splice(1, e.items.length - 1, ...t);
}

const atAngle = (at: SList | undefined): number => {
  const a = at?.items[3];
  return typeof a === 'number' ? a : a instanceof Sym ? (a.text === '-0' ? -0 : Number(a.text) || 0) : 0;
};

/** 寫 `(at x y a)` 的角度：`always` 一律寫（文字），否則 0 不寫（封裝、焊盤、過孔）。`-0` 寫成字面。 */
/** [0, 360)，但 -0 保留（KiCad 的 fmod 加 360 寫法；dimlab items-flip-tb：0 → -0）。 */
const kiNorm360 = (a: number): number => {
  const r = a % 360;
  return r < 0 ? r + 360 : r;
};
/** 折到 (−90, 90]（dimlab：116 → -64、176 → -4、304 → -56）。 */
const foldTextAngle = (a: number): number => {
  const r = norm360(a);
  return r > 270 ? r - 360 : r > 90 ? r - 180 : r;
};

function setAngle(at: SList, a: number, always: boolean): void {
  const rest = at.items.slice(4);
  at.items.length = 3;
  if (Object.is(a, -0)) at.items.push(sym('-0'));
  else if (always || a !== 0) at.items.push(a);
  at.items.push(...rest);
}

/** Keep Upright：沒有 `(unlocked yes)` 的封裝文字。 */
const keepsUpright = (n: SList): boolean => n.child('unlocked')?.argText(0) !== 'yes';
const fold180 = (a: number): number => (a >= 180 ? a - 180 : a);

/** 封裝內文字（欄位、fp_text）旋轉後的角度。 */
const fpTextRotated = (n: SList, a: number, deg: number): number => (keepsUpright(n) ? fold180(norm360(a + deg)) : norm360(a + deg));

function fpTextAngle(n: SList, a: number, op: BoardOp): number {
  if (op.k === 'move') return a;
  if (op.k === 'rotate') return op.rigid ? norm360(a + op.deg) : fpTextRotated(n, a, op.deg);
  const tb = norm180(180 - a);
  return op.dir === 'tb' ? tb : fpTextRotated(n, tb, 180);
}

function padAngle(a: number, op: BoardOp): number {
  if (op.k === 'move') return a;
  if (op.k === 'rotate') return norm360(a + op.deg);
  return op.dir === 'tb' ? norm360(-a) : norm360(180 - a);
}

function fpAngle(a: number, op: BoardOp): number {
  if (op.k === 'move') return a;
  if (op.k === 'rotate') return norm180(a + op.deg);
  return op.dir === 'tb' ? norm180(-a) : norm180(180 - a);
}

function grTextAngle(a: number, op: BoardOp): number {
  if (op.k === 'move') return a;
  if (op.k === 'rotate') return norm360(a + op.deg);
  return op.dir === 'tb' ? norm180(180 - a) : -a;
}

// ─── 矩形 → 多邊形 ───

/**
 * 矩形改成四點多邊形，其他子節點保留。沒給 `corners`（mm）時用寫出的 start、(end.x, start.y)、end、(start.x, end.y)
 * ——讀檔時非 90° 倍數角度的封裝就是這樣（實測）。
 */
export function rectToPoly(n: SList, corners?: { x: number; y: number }[]): void {
  const s = n.child('start');
  const e = n.child('end');
  if (!s || !e) return;
  const a = { x: s.argNum(0), y: s.argNum(1) };
  const b = { x: e.argNum(0), y: e.argNum(1) };
  const cs = corners ?? [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
  const pts = new SList([sym('pts'), ...cs.map((p) => new SList([sym('xy'), p.x, p.y]))]);
  const i = n.items.indexOf(s);
  n.items.splice(i, 2, pts);
  if (n.head === 'fp_rect' || n.head === 'gr_rect') n.items[0] = sym(n.head === 'fp_rect' ? 'fp_poly' : 'gr_poly');
}

/** 旋轉非 90° 倍數時矩形變多邊形的四角：以絕對座標整理成左上、右上、右下、左下（實測）。 */
function rectCorners(s: Pt, e: Pt): Pt[] {
  const [a, b] = normalizeRect(s, e);
  return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
}

/** 讀檔時 KiCad 把板面矩形整理成 start 左上、end 右下。 */
/**
 * 互動的旋轉／翻面（R、F）之後 KiCad 把板上矩形整理成左上 → 右下（rec-pcb9 rot-rect：轉 90° 存成
 * (92.25,89.75)–(94.75,94.75)；flip-rect 一樣）。pcbnew Python 的 Rotate／Flip 不整理（editlab 的 items-rot90、
 * items-flip-lr），所以不放在 transformItem 裡，由編輯器在互動運算後呼叫。
 */
export function normalizeAfterEdit(n: SList): void {
  if (n.head !== 'gr_rect') return;
  const s = n.child('start');
  const e = n.child('end');
  if (!s || !e) return;
  const [a, b] = normalizeRect(readPt(s), readPt(e));
  writePt(s, a);
  writePt(e, b);
}

function normalizeRect(s: Pt, e: Pt): [Pt, Pt] {
  return [{ x: Math.min(s.x, e.x), y: Math.min(s.y, e.y) }, { x: Math.max(s.x, e.x), y: Math.max(s.y, e.y) }];
}

// ─── 封裝 ───

interface Frame {
  P: Pt;
  A: number;
}

const frameOf = (fp: SList): Frame => {
  const at = fp.child('at')!;
  return { P: readPt(at), A: atAngle(at) };
};
const toAbs = (l: Pt, f: Frame): Pt => {
  const r = rotNm(l, f.A);
  return { x: f.P.x + r.x, y: f.P.y + r.y };
};
const toLocal = (a: Pt, f: Frame): Pt => rotNm({ x: a.x - f.P.x, y: a.y - f.P.y }, -f.A);
const cacheKey = (f: Frame, pts: Pt[]): string => `${f.P.x},${f.P.y},${f.A}|${pts.map((p) => `${p.x},${p.y}`).join(';')}`;

const FP_SHAPES = new Set(['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve']);
const FP_TEXTS = new Set(['property', 'fp_text']);

/** 封裝子節點裡，座標以封裝為參考的容器（焊盤只有自己的 at；primitives 是焊盤的局部座標，不動）。 */
function fpHolders(c: SList): SList[] {
  if (c.head === 'pad' || FP_TEXTS.has(c.head)) {
    const at = c.child('at');
    return at ? [at] : [];
  }
  if (FP_SHAPES.has(c.head) || c.head === 'fp_text_box') return holders(c);
  if (c.head === 'zone') return [...(c.child('polygon') ? holders(c.child('polygon')!) : []), ...c.children('filled_polygon').flatMap((f) => holders(f))];
  return [];
}

/** 封裝子物件一個點的絕對座標（有記下的就用記下的）。 */
function absPt(h: SList, f: Frame, ctx: EditCtx): Pt {
  const l = readPt(h);
  return ctx.abs.get(h, cacheKey(f, [l]))?.[0] ?? toAbs(l, f);
}

/** 用 KiCad 的方式把封裝的一個子物件從舊框架搬到新框架（中間經過絕對座標的運算 `f`）。 */
function rebase(c: SList, from: Frame, to: Frame, f: (p: Pt) => Pt, ctx: EditCtx): void {
  const absOf = (h: SList): Pt[] => {
    const loc = readHolder(h);
    return ctx.abs.get(h, cacheKey(from, loc)) ?? loc.map((p) => toAbs(p, from));
  };
  for (const h of fpHolders(c)) {
    const abs = absOf(h).map(f);
    const loc = abs.map((p) => toLocal(p, to));
    writeHolder(h, loc);
    ctx.abs.set(h, cacheKey(to, loc), abs);
  }
}

function transformFootprint(fp: SList, op: BoardOp, ctx: EditCtx): void {
  const at = fp.child('at');
  if (!at) return;
  const from = frameOf(fp);
  const to: Frame = { P: mapPoint(op, from.P), A: fpAngle(from.A, op) };
  const f = (p: Pt): Pt => mapPoint(op, p);
  for (const c of fp.lists()) {
    // 下面兩種先在舊框架裡改寫（記下絕對值），再由 rebase 照常搬
    if (c.head === 'fp_rect' && op.k === 'rotate' && !isCardinal(op.deg)) {
      const abs = rectCorners(absPt(c.child('start')!, from, ctx), absPt(c.child('end')!, from, ctx));
      const loc = abs.map((p) => toLocal(p, from));
      rectToPoly(c, loc.map((p) => ({ x: mm(p.x), y: mm(p.y) })));
      ctx.abs.set(c.child('pts')!, cacheKey(from, loc), abs);
    }
    const box = c.head === 'fp_text_box' ? boxAngleAfter(from.A + boxAngle(c), op, true) : null;
    if (box !== null && c.child('start') && op.k === 'rotate' && !isCardinal(op.deg)) {
      const abs = rectCorners(absPt(c.child('start')!, from, ctx), absPt(c.child('end')!, from, ctx));
      const loc = abs.map((p) => toLocal(p, from));
      rectToPoly(c, loc.map(mmPt));
      ctx.abs.set(c.child('pts')!, cacheKey(from, loc), abs);
    }
    if (c.head === 'fp_arc') transformFpArc(c, from, to, op, ctx);
    else rebase(c, from, to, f, ctx);
    if (box !== null) {
      const pts = c.child('pts');
      if (pts && isCardinal(box)) {
        const loc = readHolder(pts);
        const abs = ctx.abs.get(pts, cacheKey(to, loc)) ?? loc.map((p) => toAbs(p, to));
        const [a, b] = boxCorners(abs, box);
        const [la, lb] = [toLocal(a, to), toLocal(b, to)];
        const [hs, he] = polyToRect(c, mmPt(la), mmPt(lb));
        ctx.abs.set(hs, cacheKey(to, [la]), [a]);
        ctx.abs.set(he, cacheKey(to, [lb]), [b]);
      }
      writeBoxAngle(c, (box - to.A) % 360 || 0);
    }
    const cat = c.child('at');
    if (FP_TEXTS.has(c.head) && cat) setAngle(cat, fpTextAngle(c, atAngle(cat), op), true);
    else if (c.head === 'pad' && cat) setAngle(cat, padAngle(atAngle(cat), op), false);
    if (op.k === 'flip') {
      if ((FP_TEXTS.has(c.head) || c.head === 'fp_text_box') && changesSide(c, ctx.layers)) toggleMirror(c);
      if (c.head === 'zone') flipZone(c, ctx.layers);
      else flipLayerNodes(c, ctx.layers);
      if (c.head === 'pad') flipPad(c, ctx);
    }
  }
  writePt(at, to.P);
  setAngle(at, to.A, false);
  if (op.k === 'flip') flipLayerNodes(fp, ctx.layers);
}

/**
 * 讀檔後的整理（KiCad 讀進來就是這個狀態，所以不改也存出這樣）：非 90° 倍數角度的封裝把矩形改成多邊形、
 * 子物件的局部座標走一次「局部 → 絕對 → 局部」；板面矩形整理成左上／右下（封裝內的矩形不整理，實測）。
 */
export function normalizeLoaded(root: SList, ctx: EditCtx): void {
  for (const c of root.lists()) {
    if (c.head === 'footprint') {
      const fr = frameOf(c);
      for (const k of c.children('fp_arc')) rememberArcCenter(k, ctx, fr);
      const card = isCardinal(fr.A);
      if (card) continue;
      for (const k of c.lists()) {
        if (k.head === 'fp_rect' || (k.head === 'fp_text_box' && k.child('start'))) rectToPoly(k);
        rebase(k, fr, fr, (p) => p, ctx);
      }
    } else if (c.head === 'gr_arc') {
      rememberArcCenter(c, ctx, null);
    } else if (c.head === 'gr_rect') {
      const s = c.child('start');
      const e = c.child('end');
      if (!s || !e) continue;
      const [a, b] = normalizeRect(readPt(s), readPt(e));
      writePt(s, a);
      writePt(e, b);
    }
  }
}

// ─── 圖形弧 ───
// KiCad 讀檔時由檔案裡的三點（封裝內是局部座標）算出圓心、四捨五入到 nm，之後圓心跟著平移／旋轉／翻面；
// 中點平常照點運算；翻面後 KiCad 不再保存中點，之後每次寫檔都由起點、終點、圓心算（起點繞圓心轉半個弧角）。

/** 有理數 n/d 四捨五入（遠離 0）成整數。 */
function divRound(n: bigint, d: bigint): number {
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const neg = n < 0n;
  const q = ((neg ? -n : n) * 2n + d) / (2n * d);
  return Number(neg ? -q : q);
}

/**
 * 三點外接圓的圓心，四捨五入到 nm。用整數精確計算：圓心常剛好落在 .5 nm（例如 editlab U7 的弧），
 * 浮點的誤差會讓捨入方向和 KiCad 不同。
 */
function circumcenter(a: Pt, b: Pt, c: Pt): Pt | null {
  const [ax, ay, bx, by, cx, cy] = [a.x, a.y, b.x, b.y, c.x, c.y].map((v) => BigInt(v)) as [bigint, bigint, bigint, bigint, bigint, bigint];
  const d = 2n * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (d === 0n) return null;
  const A = ax * ax + ay * ay;
  const B = bx * bx + by * by;
  const C = cx * cx + cy * cy;
  return { x: divRound(A * (by - cy) + B * (cy - ay) + C * (ay - by), d), y: divRound(A * (cx - bx) + B * (ax - cx) + C * (bx - ax), d) };
}

const arcKey = (p: Pt[]): string => p.map((q) => `${q.x},${q.y}`).join(';');

/** 弧的狀態：記下的（三點沒變時）或由 `pts`（檔案裡的座標）算圓心後經 `toAbs` 轉成絕對座標。 */
function arcState(n: SList, abs: Pt[], ctx: EditCtx, pts: Pt[], toAbsFn: (p: Pt) => Pt): ArcState {
  const st = ctx.arcs.get(n);
  if (st && st.key === arcKey(abs)) return st;
  return { c: toAbsFn(circumcenter(pts[0]!, pts[1]!, pts[2]!) ?? pts[1]!), key: arcKey(abs), derived: false };
}

/** 翻面後的中點：起點繞圓心轉半個弧角，方向取經過 `hint`（照點翻過去的舊中點）的那一側。 */
function arcMid(S: Pt, E: Pt, C: Pt, hint: Pt): Pt {
  const TAU = 2 * Math.PI;
  const mod = (v: number): number => ((v % TAU) + TAU) % TAU;
  const a1 = Math.atan2(S.y - C.y, S.x - C.x);
  const a2 = Math.atan2(E.y - C.y, E.x - C.x);
  const am = Math.atan2(hint.y - C.y, hint.x - C.x);
  let sw = mod(a2 - a1);
  if (mod(am - a1) > sw) sw -= TAU;
  const h = -sw / 2;
  const sn = Math.sin(h);
  const cs = Math.cos(h);
  const v = { x: S.x - C.x, y: S.y - C.y };
  return { x: kiRound(C.x + (v.y * sn + v.x * cs)), y: kiRound(C.y + (v.y * cs - v.x * sn)) };
}

/** 運算後的三點絕對座標與狀態：翻面時起終點互換；翻面過的弧中點由圓心算，其他照點運算。 */
function arcAfter(abs: Pt[], st: ArcState, op: BoardOp): { pts: Pt[]; st: ArcState } {
  const f = (p: Pt): Pt => mapPoint(op, p);
  const c = f(st.c);
  const flip = op.k === 'flip';
  const [S, E] = flip ? [f(abs[2]!), f(abs[0]!)] : [f(abs[0]!), f(abs[2]!)];
  const derived = st.derived || flip;
  const M = derived ? arcMid(S, E, c, f(abs[1]!)) : f(abs[1]!);
  const pts = [S, M, E];
  return { pts, st: { c, key: arcKey(pts), derived } };
}

const ARC_HEADS = ['start', 'mid', 'end'];

function transformBoardArc(n: SList, op: BoardOp, ctx: EditCtx): void {
  const hs = ARC_HEADS.map((h) => n.child(h));
  if (hs.some((h) => !h)) return mapHolders(n, op);
  const abs = hs.map((h) => readPt(h!));
  const r = arcAfter(abs, arcState(n, abs, ctx, abs, (p) => p), op);
  hs.forEach((h, i) => writePt(h!, r.pts[i]!));
  ctx.arcs.set(n, r.st);
}

function transformFpArc(n: SList, from: Frame, to: Frame, op: BoardOp, ctx: EditCtx): void {
  const hs = ARC_HEADS.map((h) => n.child(h));
  if (hs.some((h) => !h)) return rebase(n, from, to, (p) => mapPoint(op, p), ctx);
  const abs = hs.map((h) => absPt(h!, from, ctx));
  const r = arcAfter(abs, arcState(n, abs, ctx, hs.map((h) => readPt(h!)), (p) => toAbs(p, from)), op);
  hs.forEach((h, i) => {
    const l = toLocal(r.pts[i]!, to);
    writePt(h!, l);
    ctx.abs.set(h!, cacheKey(to, [l]), [r.pts[i]!]);
  });
  ctx.arcs.set(n, r.st);
}

/** 讀檔時記下每個圖形弧的圓心（之後局部座標可能被整理，圓心要用檔案原本的三點算）。 */
function rememberArcCenter(n: SList, ctx: EditCtx, fr: Frame | null): void {
  const hs = ARC_HEADS.map((h) => n.child(h));
  if (hs.some((h) => !h)) return;
  const pts = hs.map((h) => readPt(h!));
  const abs = fr ? pts.map((p) => toAbs(p, fr)) : pts;
  ctx.arcs.set(n, arcState(n, abs, ctx, pts, fr ? (p) => toAbs(p, fr) : (p) => p));
}

// ─── 文字框 ───

/** 文字框的 `(angle …)`（封裝內是相對封裝的角度），沒寫是 0。 */
const boxAngle = (n: SList): number => {
  const a = n.child('angle')?.items[1];
  return typeof a === 'number' ? a : a instanceof Sym ? (a.text === '-0' ? -0 : Number(a.text) || 0) : 0;
};

/** 寫 `(angle …)`：0 不寫；位置在 margins（或形狀）之後。 */
function writeBoxAngle(n: SList, a: number): void {
  const c = n.child('angle');
  if (a === 0) {
    if (c) n.remove(c);
    return;
  }
  if (c) {
    c.items[1] = a;
    return;
  }
  const after = n.child('margins') ?? n.child('pts') ?? n.child('end');
  n.items.splice(after ? n.items.indexOf(after) + 1 : n.items.length, 0, new SList([sym('angle'), a]));
}

/**
 * 文字框運算後的絕對角度：旋轉 [0, 360)；上下翻面 180−a 折到 (−180, 180]；左右翻面板面直接取負，
 * 封裝內是上下翻面再轉 180°（與封裝文字相同）。
 */
function boxAngleAfter(t: number, op: BoardOp, inFootprint: boolean): number {
  if (op.k === 'move') return t;
  if (op.k === 'rotate') return norm360(t + op.deg);
  const tb = norm180(180 - t);
  if (op.dir === 'tb') return tb;
  return inFootprint ? norm360(tb + 180) : -t || 0;
}

/**
 * 多邊形的文字框轉回矩形（角度回到 90° 倍數時，實測）：取絕對座標的外框，
 * start 是文字方向上的左上角、end 是右下角。回傳絕對座標的 [start, end]。
 */
function boxCorners(abs: Pt[], t: number): [Pt, Pt] {
  const xs = abs.map((p) => p.x);
  const ys = abs.map((p) => p.y);
  const lo = { x: Math.min(...xs), y: Math.min(...ys) };
  const hi = { x: Math.max(...xs), y: Math.max(...ys) };
  const cs = [lo, { x: hi.x, y: lo.y }, hi, { x: lo.x, y: hi.y }];
  const key = (p: Pt): number => {
    const r = rotNm(p, -t);
    return r.x + r.y;
  };
  const sorted = [...cs].sort((a, b) => key(a) - key(b));
  return [sorted[0]!, sorted[3]!];
}

/** 把 `(pts …)` 換成 `(start …)(end …)`（mm）。 */
function polyToRect(n: SList, s: { x: number; y: number }, e: { x: number; y: number }): [SList, SList] {
  const pts = n.child('pts')!;
  const a = new SList([sym('start'), s.x, s.y]);
  const b = new SList([sym('end'), e.x, e.y]);
  n.items.splice(n.items.indexOf(pts), 1, a, b);
  return [a, b];
}

const mmPt = (p: Pt): { x: number; y: number } => ({ x: mm(p.x), y: mm(p.y) });

function transformBoardTextBox(n: SList, op: BoardOp): void {
  const t2 = boxAngleAfter(boxAngle(n), op, false);
  if (n.child('start') && op.k === 'rotate' && !isCardinal(op.deg)) {
    rectToPoly(n, rectCorners(readPt(n.child('start')!), readPt(n.child('end')!)).map(mmPt));
  }
  mapHolders(n, op);
  const pts = n.child('pts');
  if (pts && isCardinal(t2)) {
    const [a, b] = boxCorners(readHolder(pts), t2);
    polyToRect(n, mmPt(a), mmPt(b));
  }
  writeBoxAngle(n, t2);
}

// ─── 焊盤翻面 ───

/** 焊盤翻面時焊盤自己座標系裡的東西都對 X 軸鏡像（上下、左右翻面都一樣；實測）。 */
const mirrorY = (h: SList): void => writeHolder(h, readHolder(h).map((p) => ({ x: p.x, y: -p.y })));

const CHAMFER_ORDER = ['top_left', 'top_right', 'bottom_left', 'bottom_right'];
const CHAMFER_FLIP: Record<string, string> = { top_left: 'bottom_left', top_right: 'bottom_right', bottom_left: 'top_left', bottom_right: 'top_right' };

/** 一組焊盤形狀（焊盤本身或 padstack 的一層）的鏡像：倒角上下互換、梯形 Y 差值取負、自訂形狀的圖元鏡像（弧的起終點互換）。 */
function mirrorPadShape(n: SList): void {
  const ch = n.child('chamfer');
  if (ch) {
    const set = new Set(ch.atoms().map((a) => CHAMFER_FLIP[String(a)] ?? String(a)));
    ch.items.length = 1;
    ch.items.push(...CHAMFER_ORDER.filter((c) => set.has(c)).map((c) => sym(c)));
  }
  const d = n.child('rect_delta');
  if (d) d.items[2] = -d.argNum(1) || 0;
  for (const g of n.child('primitives')?.lists() ?? []) {
    for (const h of holders(g)) mirrorY(h);
    if (g.head === 'gr_arc') swapArcEnds(g);
  }
}

/** padstack 正內背模式：正面（焊盤本身）與 B.Cu 那層的形狀互換。寫法依封裝編輯器的焊盤格式（PAD_CHILD_ORDER）。 */
const STACK_GEOM = ['size', 'rect_delta', 'roundrect_rratio', 'chamfer_ratio', 'chamfer', 'thermal_bridge_angle', 'zone_connect', 'options', 'primitives'];

function swapPadstackFront(pad: SList, back: SList, ctx: EditCtx): void {
  const shapeOf = (n: SList, isPad: boolean): string => String(isPad ? n.items[3] : (n.child('shape')?.items[1] ?? ''));
  const take = (n: SList): Map<string, SList> => {
    const m = new Map<string, SList>();
    for (const k of STACK_GEOM) {
      const c = n.child(k);
      if (c) {
        m.set(k, c);
        n.remove(c);
      }
    }
    return m;
  };
  const front = { shape: shapeOf(pad, true), kids: take(pad) };
  const rear = { shape: shapeOf(back, false), kids: take(back) };
  // Zone connection 在 KiCad 是「可以沒設定」的值：padstack 的層沒寫就是沒設定；焊盤本身沒寫時是沿用（-1），
  // 除非它是翻面時從沒設定的層換過來的（ctx.unsetZone）。換到層上：有值就寫（-1 也寫）；換到焊盤本身：-1 不寫。
  const fz = front.kids.get('zone_connect');
  const rz = rear.kids.get('zone_connect');
  if (!fz && !ctx.unsetZone.has(pad)) front.kids.set('zone_connect', new SList([sym('zone_connect'), -1]));
  if (rz) ctx.unsetZone.delete(pad);
  else ctx.unsetZone.add(pad);
  if (rz && rz.argNum(0) === -1) rear.kids.delete('zone_connect');
  pad.items[3] = sym(rear.shape);
  for (const [, c] of rear.kids) pad.items.push(c);
  sortPadChildren(pad);
  back.set('shape', [sym(front.shape)]);
  const order = ['shape', ...STACK_GEOM];
  for (const [, c] of front.kids) back.items.push(c);
  const name = back.items[1];
  const rest = back.lists().sort((a, b) => order.indexOf(a.head) - order.indexOf(b.head));
  back.items.length = 0;
  back.items.push(sym('layer'), name!, ...rest);
}

function flipPad(pad: SList, ctx: EditCtx): void {
  const L = ctx.layers;
  const off = pad.child('drill')?.child('offset');
  if (off) mirrorY(off);
  mirrorPadShape(pad);
  const ps = pad.child('padstack');
  if (!ps) return;
  for (const l of ps.children('layer')) {
    mirrorPadShape(l);
    const name = l.argText(0);
    if (name && name !== 'Inner') l.items[1] = flipLayer(name, L);
  }
  const back = ps.children('layer').find((l) => l.argText(0) === 'F.Cu');
  if (back) {
    back.items[1] = 'B.Cu';
    swapPadstackFront(pad, back, ctx);
  }
}

// ─── 覆銅區、過孔 ───

function flipZone(z: SList, L: BoardLayers): void {
  flipLayerNodes(z, L, true);
  for (const f of z.children('filled_polygon')) flipLayerNodes(f, L);
  const fill = z.child('fill');
  const yes = fill?.items.findIndex((a, i) => i > 0 && a instanceof Sym && a.text === 'yes') ?? -1;
  if (fill && yes > 0) fill.items.splice(yes, 1);
}

function flipVia(v: SList, L: BoardLayers): void {
  const ls = v.child('layers');
  if (!ls) return;
  const names = ls.items.slice(1).filter((a): a is string => typeof a === 'string').map((n) => flipLayer(n, L));
  names.sort((a, b) => L.copper.indexOf(a) - L.copper.indexOf(b));
  ls.items.splice(1, names.length, ...names);
}

// ─── 對外 ───

const SHAPES = new Set(['gr_line', 'gr_rect', 'gr_circle', 'gr_arc', 'gr_poly', 'gr_curve', 'gr_bbox']);
/** 可以平移／旋轉／翻面的頂層物件。 */
export const EDITABLE = new Set(['footprint', 'segment', 'arc', 'via', 'zone', 'gr_text', 'gr_text_box', 'dimension', 'target', 'image', 'barcode', 'table', ...SHAPES]);

/** 對一個頂層物件做運算（就地修改；矩形可能改成多邊形）。 */
export function transformItem(n: SList, op: BoardOp, ctx: EditCtx): void {
  const L = ctx.layers;
  switch (n.head) {
    case 'footprint':
      return transformFootprint(n, op, ctx);
    case 'segment':
    case 'arc':
      mapHolders(n, op);
      if (op.k === 'flip') flipLayerNodes(n, L);
      return;
    case 'via':
      mapHolders(n, op);
      if (op.k === 'flip') flipVia(n, L);
      return;
    case 'zone':
      mapHolders(n.child('polygon') ?? new SList(), op);
      for (const f of n.children('filled_polygon')) mapHolders(f, op);
      if (op.k === 'flip') flipZone(n, L);
      return;
    case 'gr_text': {
      const at = n.child('at');
      if (at) {
        writePt(at, mapPoint(op, readPt(at)));
        setAngle(at, grTextAngle(atAngle(at), op), true);
      }
      if (op.k === 'flip') {
        if (changesSide(n, L)) toggleMirror(n);
        flipLayerNodes(n, L);
      }
      return;
    }
    case 'gr_text_box':
      transformBoardTextBox(n, op);
      if (op.k === 'flip') {
        if (changesSide(n, L)) toggleMirror(n);
        flipLayerNodes(n, L);
      }
      return;
    case 'barcode':
      transformBarcode(n, op, L);
      return;
    case 'table':
      transformTable(n, op, L);
      return;
    case 'dimension': {
      mapHolders(n, op);
      const t = n.child('gr_text');
      if (t) {
        const at = t.child('at');
        const a0 = at ? atAngle(at) : 0;
        transformItem(t, op, ctx);
        // 標註文字的角度（editlab、dimlab 實測；對齊／正交標註接著由 updateDimensionText 重算）：
        // 翻面一律 −a（0 → -0、86 → -86、90 → -90）；只有勾 Keep aligned 的半徑標註上下翻面時折到 [0, 360)
        // （86 → 274，-0 保留；只有這一個樣本）。半徑標註勾 Keep aligned 時旋轉後折到 (−90, 90]
        // （86 轉 90° → -4、轉 30° → -64）
        const keep = n.child('style')?.child('keep_text_aligned')?.argText(0) === 'yes';
        const radialKeep = keep && n.child('type')?.argText(0) === 'radial';
        if (at && op.k === 'flip') setAngle(at, op.dir === 'tb' && radialKeep ? kiNorm360(-a0) : -a0, true);
        if (at && op.k === 'rotate' && radialKeep) setAngle(at, foldTextAngle(norm360(a0 + op.deg)), true);
      }
      if (op.k === 'flip') flipLayerNodes(n, L);
      if (op.k !== 'move') adjustDimension(n, op);
      updateDimensionText(n);
      return;
    }
    default:
      if (n.head === 'gr_rect' && op.k === 'rotate' && !isCardinal(op.deg)) {
        rectToPoly(n, rectCorners(readPt(n.child('start')!), readPt(n.child('end')!)).map((p) => ({ x: mm(p.x), y: mm(p.y) })));
      }
      if (n.head === 'gr_arc') {
        transformBoardArc(n, op, ctx);
        if (op.k === 'flip') flipLayerNodes(n, L);
        return;
      }
      if (SHAPES.has(n.head) || n.head === 'target' || n.head === 'image') {
        mapHolders(n, op);
        if (op.k === 'flip') flipLayerNodes(n, L);
      }
  }
}

/**
 * 條碼（15-D2）：中心跟著運算；旋轉加角度（rec-pcb11 bc-rot：0 轉 90° 存 90）；左右翻面只換層、角度不變
 * （bc-flip：F.SilkS → B.SilkS、0 仍是 0；rec-pcb12 bc-rotflip：90 翻面後仍是 90）。背面的條碼畫成「本地先左右鏡射、
 * 再轉」，所以文字仍在同一側。上下翻面沒有量過，當成左右翻面再轉 180°。
 */
function transformBarcode(n: SList, op: BoardOp, L: BoardLayers): void {
  const at = n.child('at');
  if (!at) return;
  writePt(at, mapPoint(op, readPt(at)));
  const a = atAngle(at);
  if (op.k === 'rotate') setAngle(at, norm360(a + op.deg), true);
  if (op.k === 'flip') {
    if (op.dir === 'tb') setAngle(at, norm360(a + 180), true);
    flipLayerNodes(n, L);
  }
}

/**
 * 表格（15-D2）：每一格的 start、end 跟著運算。旋轉：格子加 `(angle)`（rec-pcb11 table-rot：(91,91)–(96,94) 繞中心轉 90°
 * 存成 start (92,95)、end (95,90)、angle 90，angle 在 span 之後）。翻面：表格與每一格換層、文字切換 mirror；
 * 一格的表格 start／end 不變（table-flip），所以每一格翻面後把左右（或上下）兩端換回來，維持 start 在本地的左上。
 */
function transformTable(n: SList, op: BoardOp, L: BoardLayers): void {
  for (const c of n.child('cells')?.children('table_cell') ?? []) {
    const s = c.child('start');
    const e = c.child('end');
    if (!s || !e) continue;
    let ps = mapPoint(op, readPt(s));
    let pe = mapPoint(op, readPt(e));
    if (op.k === 'flip') {
      if (op.dir === 'lr') [ps, pe] = [{ x: pe.x, y: ps.y }, { x: ps.x, y: pe.y }];
      else [ps, pe] = [{ x: ps.x, y: pe.y }, { x: pe.x, y: ps.y }];
    }
    writePt(s, ps);
    writePt(e, pe);
    if (op.k === 'rotate') {
      const a = norm360((c.child('angle')?.argNum(0) ?? 0) + op.deg);
      const ang = c.child('angle');
      if (a === 0) {
        if (ang) c.remove(ang);
      } else c.set('angle', [a], ['end', 'margins', 'span']);
    }
    if (op.k === 'flip') {
      if (changesSide(c, L)) toggleMirror(c);
      flipLayerNodes(c, L);
    }
  }
  if (op.k === 'flip') flipLayerNodes(n, L);
}

/**
 * 標註旋轉、翻面後的 height 與 orientation（15-D，推導見 dimension.ts）：對齊標註翻面時橫桿換到另一側，height 變號；
 * 正交標註轉 ±90° 時量測方向互換，翻面時垂直量測的 height 變號（水平量測不變）。
 */
function adjustDimension(n: SList, op: BoardOp): void {
  const type = n.child('type')?.argText(0) ?? 'aligned';
  const h = n.child('height');
  if (!h || (type !== 'aligned' && type !== 'orthogonal')) return;
  const height = h.argNum(0);
  const neg = (): void => void n.set('height', [mm(-nm(height))]);
  if (type === 'aligned') {
    if (op.k === 'flip') neg();
    return;
  }
  const o = n.child('orientation');
  const vertical = (o?.argNum(0) ?? 0) === 1;
  if (op.k === 'flip') {
    if (op.dir === 'lr' ? vertical : !vertical) neg();
    return;
  }
  if (op.k !== 'rotate') return;
  const q = Math.round(norm360(op.deg) / 90) % 4;
  if (norm360(op.deg) % 90 !== 0 || q === 0) return;
  if (q === 2) return void neg();
  // +90：水平 → 垂直 height 不變、垂直 → 水平 height 變號；−90 相反
  const flipSign = (q === 1) === vertical;
  if (flipSign) neg();
  n.set('orientation', [vertical ? 0 : 1], ['height']);
}

/**
 * 單獨選取封裝裡的焊盤、欄位或文字時的平移與旋轉（D15-6：KiCad 在板上可以單獨移動、旋轉它們；翻面不行）。
 * 點走「局部 → 絕對 → 運算 → 局部」。焊盤角度規則與整個封裝旋轉時相同；文字單獨旋轉時角度只取 0–360，
 * 不像封裝旋轉那樣為 Keep Upright 折回 0–180（pcb_edit.py 的 pad-rot／pad-move／text-rot／text-move 比對：
 * 單獨轉一個 90° 欄位，KiCad 存 180 不是 0）。回傳 false 表示這個運算不適用。
 */
export function transformChild(fp: SList, c: SList, op: BoardOp, ctx: EditCtx): boolean {
  if (op.k === 'flip' || !(c.head === 'pad' || FP_TEXTS.has(c.head))) return false;
  const fr = frameOf(fp);
  rebase(c, fr, fr, (p) => mapPoint(op, p), ctx);
  const cat = c.child('at');
  if (cat && op.k === 'rotate') {
    if (c.head === 'pad') setAngle(cat, padAngle(atAngle(cat), op), false);
    else setAngle(cat, norm360(atAngle(cat) + op.deg), true);
  }
  return true;
}

/** 封裝子物件（焊盤、欄位、文字）的絕對位置（nm）。 */
export function childPosition(fp: SList, c: SList): Pt | undefined {
  const at = c.child('at');
  return at ? toAbs(readPt(at), frameOf(fp)) : undefined;
}

/**
 * 物件的「位置」（nm）：單選旋轉、翻面時的中心（rec-pcb6／7 實測：封裝＝放置點、走線＝起點、弧形走線＝圓心、
 * 過孔＝中心）。其他物件沒量到，圓與弧用圓心、文字用 at，回傳 undefined 的由呼叫端用外框中心。
 */
export function itemPosition(n: SList, ctx?: EditCtx): Pt | undefined {
  switch (n.head) {
    case 'footprint':
    case 'via':
    case 'gr_text':
    case 'target':
    case 'image':
    case 'barcode':
      return n.child('at') ? readPt(n.child('at')!) : undefined;
    case 'table': {
      // 格子外接矩形的中心（rec-pcb11 table-rot：游標在 (93,92)，表格繞 (93.5,92.5) 轉）
      const pts = (n.child('cells')?.children('table_cell') ?? []).flatMap((c) => ['start', 'end'].map((k) => c.child(k)).filter((h): h is SList => !!h).map((h) => readPt(h)));
      if (pts.length === 0) return undefined;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return { x: Math.trunc((Math.min(...xs) + Math.max(...xs)) / 2), y: Math.trunc((Math.min(...ys) + Math.max(...ys)) / 2) };
    }
    case 'segment':
    case 'gr_line':
      return n.child('start') ? readPt(n.child('start')!) : undefined;
    case 'gr_rect': {
      // rec-pcb9 rot-rect：(91,91)–(96,93.5) 轉 90° 變成 (92.25,89.75)–(94.75,94.75)，中心 (93.5, 92.25) 沒有吸格點
      const s = n.child('start');
      const e = n.child('end');
      if (!s || !e) return undefined;
      const a = readPt(s);
      const b = readPt(e);
      return { x: Math.trunc((a.x + b.x) / 2), y: Math.trunc((a.y + b.y) / 2) };
    }
    case 'gr_poly':
    case 'gr_curve': {
      // 點的外框中心（封裝編輯器 D14-3 實測多邊形與貝茲是外框中心；電路板的多邊形見 rec-pcb10 rot-poly）
      const h = n.child('pts');
      const pts = h ? readHolder(h) : [];
      if (pts.length === 0) return undefined;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return { x: Math.trunc((Math.min(...xs) + Math.max(...xs)) / 2), y: Math.trunc((Math.min(...ys) + Math.max(...ys)) / 2) };
    }
    case 'gr_circle':
      return n.child('center') ? readPt(n.child('center')!) : undefined;
    case 'arc':
    case 'gr_arc': {
      const [s, m, e] = ['start', 'mid', 'end'].map((k) => n.child(k));
      if (!s || !m || !e) return undefined;
      const pts = [readPt(s), readPt(m), readPt(e)];
      // 記下的圓心（讀檔時算的，之後跟著運算）優先；三點改過（例如 Properties）就重算
      const st = ctx?.arcs.get(n);
      if (st && st.key === arcKey(pts)) return st.c;
      return circumcenter(pts[0]!, pts[1]!, pts[2]!) ?? undefined;
    }
    default:
      return undefined;
  }
}

/** mm 的運算參數轉 nm（UI 用 mm）。 */
export const opMm = {
  move: (dx: number, dy: number): BoardOp => ({ k: 'move', d: { x: nm(dx), y: nm(dy) } }),
  rotate: (cx: number, cy: number, deg: number): BoardOp => ({ k: 'rotate', c: { x: nm(cx), y: nm(cy) }, deg }),
  flip: (cx: number, cy: number, dir: FlipDir): BoardOp => ({ k: 'flip', c: { x: nm(cx), y: nm(cy) }, dir }),
};

