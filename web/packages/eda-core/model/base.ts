import { round6 } from '../units';
import { newUuid } from '../uuid';
import { SList, Sym, atomText, list, sym, type Node } from '../sexpr/types';
import { arcToPolyline } from '../geom/arc';
import type { Vec2 } from '../geom/vec';

/** KiCad 10 鎖定的格式版本與產生器字串（見 docs/DECISIONS.md D12-1）。 */
export const FORMAT = {
  generatorVersion: '10.0',
  sch: { head: 'kicad_sch', version: 20260306, generator: 'eeschema' },
  sym: { head: 'kicad_symbol_lib', version: 20251024, generator: 'kicad_symbol_editor' },
  mod: { head: 'footprint', version: 20260206, generator: 'pcbnew' },
  pcb: { head: 'kicad_pcb', version: 20260206, generator: 'pcbnew' },
  netlist: { version: 'E' },
  libTable: { version: 7 },
} as const;

export interface PointAngle extends Vec2 {
  /** 度；沒有第三個值時為 0。 */
  angle: number;
}

/** 讀 `(name x y)` 為點。 */
export function getPoint(node: SList, name: string): Vec2 | undefined {
  const c = node.child(name);
  if (!c) return undefined;
  return { x: c.argNum(0), y: c.argNum(1) };
}

/** 寫 `(name x y)`；沒有就建立在 `after` 指定欄位之後。 */
export function setPoint(node: SList, name: string, p: Vec2, after: string[] = []): SList {
  return node.set(name, [round6(p.x), round6(p.y)], after);
}

/** 讀 `(at x y [angle])`。 */
export function getAt(node: SList, name = 'at'): PointAngle {
  const c = node.child(name);
  if (!c) return { x: 0, y: 0, angle: 0 };
  const a = c.argNum(2);
  return { x: c.argNum(0), y: c.argNum(1), angle: Number.isNaN(a) ? 0 : a };
}

/**
 * 寫 `(at x y [angle])`。原本有角度欄位就一定寫；原本沒有且角度為 0 時維持兩個值
 * （KiCad 對 pad／pcb 內的 at 在角度為 0 時省略）。
 */
export function setAt(node: SList, at: { x: number; y: number; angle?: number }, name = 'at', after: string[] = []): SList {
  const c = node.child(name);
  const hadAngle = c ? c.length >= 4 : true;
  const angle = at.angle ?? (c && c.length >= 4 ? c.argNum(2) : 0);
  const args: Node[] = [round6(at.x), round6(at.y)];
  if (hadAngle || angle !== 0) args.push(round6(angle));
  return node.set(name, args, after);
}

/** 平移 `(name x y)` 欄位。 */
export function movePoint(node: SList, name: string, dx: number, dy: number): void {
  const c = node.child(name);
  if (!c || c.length < 3) return;
  c.items[1] = round6(c.argNum(0) + dx);
  c.items[2] = round6(c.argNum(1) + dy);
}

/** 讀取節點的 uuid（`(uuid …)`，或 KiCad 7 以前的 `(tstamp …)`），都沒有回傳 undefined。 */
export function uuidOf(node: SList): string | undefined {
  const c = node.child('uuid') ?? node.child('tstamp');
  return c ? atomText(c.arg(0)) : undefined;
}

export function setUuid(node: SList, id: string, after: string[] = []): void {
  const old = node.child('tstamp');
  if (old) node.remove(old);
  node.set('uuid', [id], after);
}

/** 產生新 uuid 並寫入；已存在則替換（用於複製物件）。 */
export function renewUuid(node: SList): string {
  const id = newUuid();
  const c = node.child('uuid');
  if (c) c.items[1] = id;
  else node.push(list('uuid', id));
  return id;
}

/** `(stroke (width w) (type t))` */
export function strokeNode(width: number, type = 'default', color?: [number, number, number, number]): SList {
  const s = list('stroke', list('width', round6(width)), list('type', sym(type)));
  if (color) s.push(list('color', ...color));
  return s;
}

/** `(effects (font (size 高 寬) …) (justify …) (hide yes))`；`size` 是陣列時照 KiCad 的順序 [高, 寬] 寫出。 */
export function effectsNode(opts: { size?: number | [number, number]; thickness?: number; bold?: boolean; italic?: boolean; justify?: string[]; hide?: boolean } = {}): SList {
  const [h, w] = Array.isArray(opts.size) ? opts.size : [opts.size ?? 1.27, opts.size ?? 1.27];
  const font = list('font', list('size', h, w));
  if (opts.thickness !== undefined) font.push(list('thickness', opts.thickness));
  if (opts.bold) font.push(list('bold', sym('yes')));
  if (opts.italic) font.push(list('italic', sym('yes')));
  const e = list('effects', font);
  if (opts.justify && opts.justify.length > 0) e.push(list('justify', ...opts.justify.map((j) => sym(j))));
  if (opts.hide) e.push(list('hide', sym('yes')));
  return e;
}

export const yesNo = (b: boolean): Sym => sym(b ? 'yes' : 'no');

/** 文字／鏡像等：`(justify left bottom mirror)` → ['left','bottom','mirror']。 */
export function getJustify(effects: SList | undefined): string[] {
  const j = effects?.child('justify');
  return j ? j.atoms().map((a) => atomText(a as Node) ?? '') : [];
}

/** 讀 effects 中的字體大小。KiCad 寫 `(size 高 寬)`（kicad-cli 10.0.8 實測：`(size 2 1)` 的字高 2 mm）。 */
export function getFontSize(effects: SList | undefined): { w: number; h: number } {
  const s = effects?.child('font')?.child('size');
  return s ? { w: s.argNum(1) || s.argNum(0), h: s.argNum(0) } : { w: 1.27, h: 1.27 };
}

/** 讀 `(hide yes)` / 舊版 `hide` 旗標。 */
export function isHidden(node: SList | undefined): boolean {
  if (!node) return false;
  return node.flag('hide') || (node.child('effects')?.flag('hide') ?? false);
}

/** 節點在父清單中的插入位置：放在 `after` 任一欄位之後，否則尾端（用於 `uuid` 等固定順序欄位）。 */
export function insertAfter(parent: SList, node: Node, after: string[]): void {
  const items = parent.items;
  let at = -1;
  for (let i = items.length - 1; i >= 1; i--) {
    const it = items[i];
    if (it instanceof SList && after.includes(it.head)) {
      at = i;
      break;
    }
  }
  if (at >= 0) items.splice(at + 1, 0, node);
  else items.push(node);
}

/** 所有 `(property "Name" "Value" …)` → Map（保留第一個同名者）。舊版 `(property Name "v")` 也可讀。 */
export function readProperties(node: SList): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of node.children('property')) {
    const k = p.argText(0);
    if (k !== undefined && !m.has(k)) m.set(k, p.argText(1) ?? '');
  }
  return m;
}

export function findProperty(node: SList, name: string): SList | undefined {
  for (const p of node.children('property')) if (p.argText(0) === name) return p;
  return undefined;
}

/**
 * 設定屬性值；不存在時以 `make()` 建立並加在最後一個 property 之後（沒有則由 `after` 決定位置）。
 * 回傳該 property 節點。
 */
export function setPropertyValue(node: SList, name: string, value: string, make: () => SList, after: string[] = []): SList {
  const p = findProperty(node, name);
  if (p) {
    p.items[2] = value;
    return p;
  }
  const np = make();
  const props = node.children('property');
  if (props.length > 0) {
    const idx = node.items.indexOf(props[props.length - 1]!);
    node.items.splice(idx + 1, 0, np);
  } else insertAfter(node, np, after);
  return np;
}

/** 設定頂層版本／產生器標頭（不存在則建立）。 */
export function setHeader(root: SList, version: number, generator: string, generatorVersion: string): void {
  root.set('version', [version], []);
  const gen = root.set('generator', [sym(generator)], ['version']);
  gen.items[1] = generator;
  root.set('generator_version', [generatorVersion], ['generator']);
}

/** 讀版本號（沒有時為 0）。 */
export function readVersion(root: SList): number {
  const v = root.num('version', 0);
  return v;
}

/**
 * 讀 `(pts (xy x y) …)` 的座標。多邊形的邊可以是圓弧：`(arc (start) (mid) (end))`（KiCad 10 的圓角多邊形），
 * 圓弧取樣成折線接在前一個點後面。
 */
export function readPts(pts: SList | undefined): Vec2[] {
  if (!pts) return [];
  const c = pts.compactXY;
  const out: Vec2[] = [];
  if (c) {
    for (let i = 0; i < c.length; i += 2) out.push({ x: c[i]!, y: c[i + 1]! });
    return out;
  }
  const xy = (n: SList | undefined): Vec2 => ({ x: n?.argNum(0) ?? 0, y: n?.argNum(1) ?? 0 });
  for (const n of pts.items) {
    if (!(n instanceof SList)) continue;
    if (n.head === 'xy') out.push({ x: n.argNum(0), y: n.argNum(1) });
    else if (n.head === 'arc' && n.child('start') && n.child('mid') && n.child('end')) {
      const line = arcToPolyline({ start: xy(n.child('start')), mid: xy(n.child('mid')), end: xy(n.child('end')) }, 0.005);
      for (const q of line) {
        const last = out[out.length - 1];
        if (!last || Math.abs(last.x - q.x) > 1e-9 || Math.abs(last.y - q.y) > 1e-9) out.push(q);
      }
    }
  }
  return out;
}

/** 建立 `(pts (xy x y) …)`（壓縮形式，序列化時 KiCad 版面）。 */
export function makePts(points: readonly Vec2[]): SList {
  const xs = new Float64Array(points.length * 2);
  points.forEach((p, i) => {
    xs[i * 2] = round6(p.x);
    xs[i * 2 + 1] = round6(p.y);
  });
  return SList.fromXY(xs);
}
