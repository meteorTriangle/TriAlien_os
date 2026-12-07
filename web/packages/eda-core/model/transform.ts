import { SList, sym } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { applyT, applyTVec, compose, mirrorXT, mirrorYT, rotateT, transformAngle, translateT, type Transform } from '../geom/transform';
import { round6 } from '../units';
import { getAt } from './base';
import type { DocKind } from './document';
import { symbolTransform } from '../extract/symbol';

const COORD_HEADS = new Set(['start', 'end', 'mid', 'center', 'xy']);
const SKIP = new Set(['effects', 'stroke', 'fill', 'font', 'lib_symbols', 'instances']);

function mapPoint(l: SList, t: Transform): void {
  const p = applyT(t, { x: l.argNum(0), y: l.argNum(1) });
  l.items[1] = round6(p.x);
  l.items[2] = round6(p.y);
}

function mapAt(l: SList, t: Transform, withAngle: boolean): void {
  const p = applyT(t, { x: l.argNum(0), y: l.argNum(1) });
  l.items[1] = round6(p.x);
  l.items[2] = round6(p.y);
  if (withAngle && l.length >= 4) l.items[3] = round6(transformAngle(t, l.argNum(2)));
}

/** 就地變換節點樹內的所有絕對座標（`at`、`start`、`end`、`mid`、`center`、`xy`、`pts`）。 */
export function transformCoords(node: SList, t: Transform, opts: { rotateAt?: boolean; skip?: ReadonlySet<string> } = {}): void {
  const skip = opts.skip ?? SKIP;
  const rotateAt = opts.rotateAt ?? true;
  const stack: SList[] = [node];
  while (stack.length > 0) {
    const l = stack.pop()!;
    const xs = l.compactXY;
    if (xs) {
      for (let i = 0; i < xs.length; i += 2) {
        const p = applyT(t, { x: xs[i]!, y: xs[i + 1]! });
        xs[i] = round6(p.x);
        xs[i + 1] = round6(p.y);
      }
      continue;
    }
    for (const c of l.items) {
      if (!(c instanceof SList) || skip.has(c.head)) continue;
      if (COORD_HEADS.has(c.head) && c.length >= 3) mapPoint(c, t);
      else if (c.head === 'at' && c.length >= 3) mapAt(c, t, rotateAt);
      else stack.push(c);
    }
  }
}

/** 由線性部分判斷 (角度, 鏡射) 以符合 KiCad 的符號方向表示；找不到（非 90° 倍數）回傳 undefined。 */
export function decomposeOrientation(m: Transform): { angle: number; mirror?: 'x' | 'y' } | undefined {
  const o = { x: 0, y: 0 };
  for (const mirror of [undefined, 'x', 'y'] as const) {
    for (const angle of [0, 90, 180, 270]) {
      const s = symbolTransform(o, angle, mirror);
      if ([s.a, s.b, s.c, s.d].every((v, i) => Math.abs(v - [m.a, m.b, m.c, m.d][i]!) < 1e-6)) return { angle, mirror };
    }
  }
  return undefined;
}

/** 套用一個原理圖物件（符號、導線、標籤…）的變換；`t` 為原理圖座標（y 向下）的仿射變換。 */
export function transformSchItem(node: SList, t: Transform): void {
  if (node.head === 'symbol') {
    const at = getAt(node);
    const mir = node.child('mirror')?.argText(0) as 'x' | 'y' | undefined;
    const cur = symbolTransform({ x: 0, y: 0 }, at.angle, mir);
    const lin: Transform = { ...compose({ ...t, e: 0, f: 0 }, cur), e: 0, f: 0 };
    const o = decomposeOrientation(lin);
    const p = applyT(t, { x: at.x, y: at.y });
    const atNode = node.child('at')!;
    atNode.items[1] = round6(p.x);
    atNode.items[2] = round6(p.y);
    if (o) {
      atNode.items.length = 3;
      atNode.items.push(o.angle);
      const m = node.child('mirror');
      if (o.mirror && m) m.items[1] = sym(o.mirror);
      else if (o.mirror) node.items.splice(node.items.indexOf(atNode) + 1, 0, new SList([sym('mirror'), sym(o.mirror)]));
      else if (m) node.removeChild('mirror');
    }
    for (const prop of node.children('property')) {
      const a = prop.child('at');
      if (a) {
        const q = applyT(t, { x: a.argNum(0), y: a.argNum(1) });
        a.items[1] = round6(q.x);
        a.items[2] = round6(q.y);
      }
    }
    return;
  }
  if (node.head === 'bus_entry') {
    const a = getAt(node);
    const p = applyT(t, { x: a.x, y: a.y });
    const sz = node.child('size');
    const v = sz ? applyTVec(t, { x: sz.argNum(0), y: sz.argNum(1) }) : { x: 0, y: 0 };
    node.child('at')!.items.splice(1, 2, round6(p.x), round6(p.y));
    sz?.items.splice(1, 2, round6(v.x), round6(v.y));
    return;
  }
  if (node.head === 'image' || node.head === 'table') {
    // 點陣圖與表格不旋轉／鏡射（WebOS 不支援），只依中心點的移動平移
    const c = node.head === 'image' ? getAt(node) : tableCenter(node);
    const p = applyT(t, { x: c.x, y: c.y });
    transformCoords(node, { a: 1, b: 0, c: 0, d: 1, e: p.x - c.x, f: p.y - c.y }, { rotateAt: false });
    return;
  }
  if (node.head === 'sheet') {
    const a = getAt(node);
    const p = applyT(t, { x: a.x, y: a.y });
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    transformCoords(node, { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy }, { rotateAt: false });
    return;
  }
  transformCoords(node, t);
  // KiCad 10.0.8 實測（`rec-rotate.sh`）：變換後矩形的 start 一律是左上角、end 是右下角（`Normalize()`）；
  // 鏡射（行列式為負）後弧的 start 與 end 對調，維持原本的轉向。
  if (node.head === 'rectangle') normalizeRectangle(node);
  else if (node.head === 'arc' && t.a * t.d - t.b * t.c < 0) swapArcEnds(node);
}

function normalizeRectangle(node: SList): void {
  const s = node.child('start');
  const e = node.child('end');
  if (!s || !e) return;
  const x0 = s.argNum(0);
  const y0 = s.argNum(1);
  const x1 = e.argNum(0);
  const y1 = e.argNum(1);
  s.items[1] = Math.min(x0, x1);
  s.items[2] = Math.min(y0, y1);
  e.items[1] = Math.max(x0, x1);
  e.items[2] = Math.max(y0, y1);
}

function swapArcEnds(node: SList): void {
  const s = node.child('start');
  const e = node.child('end');
  if (!s || !e) return;
  const x = s.items[1]!;
  const y = s.items[2]!;
  s.items[1] = e.items[1]!;
  s.items[2] = e.items[2]!;
  e.items[1] = x;
  e.items[2] = y;
}

/** 表格的中心：第一格的 `at` 加上欄寬、列高總和的一半。 */
function tableCenter(node: SList): Vec2 {
  const a = node.child('cells')?.child('table_cell');
  const at = a ? getAt(a) : { x: 0, y: 0 };
  const sum = (h: string): number => {
    const l = node.child(h);
    let s = 0;
    for (let i = 0; l && i < l.length - 1; i++) s += l.argNum(i);
    return s;
  };
  return { x: at.x + sum('column_widths') / 2, y: at.y + sum('row_heights') / 2 };
}

/** 板上物件（`kicad_pcb`）：封裝只改自己的 `at`（內部座標是相對的），其他物件變換所有座標。 */
export function transformBoardItem(node: SList, t: Transform): void {
  if (node.head === 'footprint' || node.head === 'module') {
    const a = getAt(node);
    const p = applyT(t, { x: a.x, y: a.y });
    const newAngle = transformAngle(t, a.angle);
    const delta = newAngle - a.angle;
    const at = node.child('at')!;
    at.items.length = 1;
    at.items.push(round6(p.x), round6(p.y));
    if (newAngle !== 0 || a.angle !== 0) at.items.push(round6(((newAngle % 360) + 360) % 360));
    // 檔案內焊盤與文字的角度是絕對角度，要跟著封裝旋轉
    for (const c of node.lists()) {
      if (c.head !== 'pad' && c.head !== 'property' && c.head !== 'fp_text') continue;
      const ca = c.child('at');
      if (!ca) continue;
      const cur = getAt(c);
      const hasAngle = ca.length >= 4;
      const next = (((cur.angle + delta) % 360) + 360) % 360;
      if (hasAngle || next !== 0) {
        ca.items.length = 3;
        ca.items.push(round6(next));
      }
    }
    return;
  }
  transformCoords(node, t, { skip: new Set(['effects', 'stroke', 'fill', 'font']) });
}

/** 平移（原理圖／電路板／封裝／符號通用）。 */
export function translateNode(kind: DocKind, node: SList, dx: number, dy: number): void {
  transformNodeAny(kind, node, translateT(dx, dy));
}

/** 依文件種類套用變換。 */
export function transformNodeAny(kind: DocKind, node: SList, t: Transform): void {
  if (kind === 'sch') transformSchItem(node, t);
  else if (kind === 'pcb') transformBoardItem(node, t);
  else transformCoords(node, t, { skip: new Set(['effects', 'stroke', 'fill', 'font', 'primitives']) });
}

/**
 * 繞 `center` 旋轉 `deg` 度（畫面上逆時針為正）的變換，以文件座標表示。
 * 符號庫（`sym`）的座標 y 向上，所以旋轉方向要反過來。
 */
export function rotationAbout(kind: DocKind, deg: number, center: Vec2): Transform {
  const d = kind === 'sym' ? -deg : deg;
  return compose(translateT(center.x, center.y), compose(rotateT(d), translateT(-center.x, -center.y)));
}

/** 左右鏡射（x → 2cx − x）。 */
export const mirrorHorizontalAbout = (cx: number): Transform => mirrorXT(cx);
/** 上下鏡射（y → 2cy − y）。 */
export const mirrorVerticalAbout = (cy: number): Transform => mirrorYT(cy);

