// SVG 比對的共用工具（測試用，不從 index 匯出）：解析 kicad-cli 匯出的 SVG、把場景圖元彙整成同樣的外框。
// 封裝（scene.oracle.test.ts）與電路板（pcb-core/scene.oracle.test.ts）的比對共用。
import { padOutline } from '@webos/eda-core';
import { arcPoints } from './canvas';
import type { Prim } from './scene';

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
export const empty = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
export const add = (b: Box, x: number, y: number): void => {
  b.minX = Math.min(b.minX, x);
  b.minY = Math.min(b.minY, y);
  b.maxX = Math.max(b.maxX, x);
  b.maxY = Math.max(b.maxY, y);
};
export const union = (a: Box, b: Box): Box => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) });
export const isEmpty = (b: Box): boolean => !Number.isFinite(b.minX);

/** SVG 圓弧（端點參數式）轉成取樣點；KiCad 只寫絕對座標的 `M`、`L`、`A`、`Z`。 */
function svgArcPoints(x1: number, y1: number, rx: number, ry: number, large: boolean, sweep: boolean, x2: number, y2: number): [number, number][] {
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  let r = rx;
  const d2 = dx * dx + dy * dy;
  if (d2 > r * r) r = Math.sqrt(d2);
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (r * r - d2) / d2));
  const cx = (x1 + x2) / 2 + k * dy;
  const cy = (y1 + y2) / 2 - k * dx;
  const a1 = Math.atan2(y1 - cy, x1 - cx);
  let da = Math.atan2(y2 - cy, x2 - cx) - a1;
  if (sweep && da < 0) da += 2 * Math.PI;
  if (!sweep && da > 0) da -= 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(da) / 0.05));
  const out: [number, number][] = [];
  for (let i = 1; i <= n; i++) out.push([cx + r * Math.cos(a1 + (da * i) / n), cy + r * Math.sin(a1 + (da * i) / n)]);
  return out;
}

/** 路徑字串的所有頂點（弧線取樣）。 */
export function coords(d: string): [number, number][] {
  const out: [number, number][] = [];
  let cx = 0;
  let cy = 0;
  for (const m of d.matchAll(/([MLAZ])([^MLAZ]*)/g)) {
    const n = (m[2] ?? '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    if (m[1] === 'M' || m[1] === 'L') {
      for (let i = 0; i + 1 < n.length; i += 2) {
        cx = n[i]!;
        cy = n[i + 1]!;
        out.push([cx, cy]);
      }
    } else if (m[1] === 'A') {
      for (let i = 0; i + 6 < n.length; i += 7) {
        const x2 = n[i + 5]!;
        const y2 = n[i + 6]!;
        out.push(...svgArcPoints(cx, cy, n[i]!, n[i + 1]!, n[i + 3] === 1, n[i + 4] === 1, x2, y2));
        cx = x2;
        cy = y2;
      }
    }
  }
  return out;
}

export interface Geo {
  /** 色彩鍵 → 所有幾何（填色多邊形、圓、有寬度的線，含線寬一半）的外框聯集。 */
  union: Map<string, Box>;
  /** 色彩鍵 → 填色多邊形與圓的各別外框（用來逐個比對簡單焊盤）。 */
  elements: Map<string, Box[]>;
}
export interface Svg extends Geo {
  texts: { text: string; x: number; y: number; length: number; size: number }[];
}

export const grow = (m: Map<string, Box>, key: string, b: Box): void => void m.set(key, m.has(key) ? union(m.get(key)!, b) : b);
const pushEl = (m: Map<string, Box[]>, key: string, b: Box): void => void (m.get(key) ?? m.set(key, []).get(key)!).push(b);
export const expand = (b: Box, d: number): Box => ({ minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d });

export function parseSvg(svg: string): Svg {
  const un = new Map<string, Box>();
  const el = new Map<string, Box[]>();
  const texts: Svg['texts'] = [];
  // 去掉文字筆畫群組（`<g class="stroked-text">…</g>`），改記錄 `<text>` 的錨點
  const noText = svg.replace(/<g class="stroked-text">[\s\S]*?<\/g>/g, '');
  for (const m of noText.matchAll(/<text x="([^"]+)" y="([^"]+)"\s*textLength="([^"]+)" font-size="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g)) {
    texts.push({ x: Number(m[1]), y: Number(m[2]), length: Number(m[3]), size: Number(m[4]), text: m[5]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') });
  }
  const body = noText.replace(/<text[\s\S]*?<\/text>/g, '');
  // 群組是巢狀的（旋轉的文字會多包一層 `<g transform=…>`），所以用堆疊還原外層的樣式
  let strokeColor = '';
  let strokeW = 0;
  let groupFill = '';
  const stack: [string, number, string][] = [];
  for (const m of body.matchAll(/<g\b([^>]*)>|<path\b([^>]*?)\/>|<circle\b([^>]*?)\/>|<\/g>/g)) {
    const tag = m[0];
    if (tag.startsWith('<g')) {
      stack.push([strokeColor, strokeW, groupFill]);
      const gs = m[1] ?? '';
      if (/style=/.test(gs)) {
        const sc = /stroke:(#[0-9A-Fa-f]{6})/.exec(gs);
        strokeColor = sc && /fill:none/.test(gs) ? sc[1]!.toUpperCase() : '';
        strokeW = Number(/stroke-width:([0-9.]+)/.exec(gs)?.[1] ?? 0);
        const gf = /fill:(#[0-9A-Fa-f]{6}); fill-opacity:([0-9.]+);\s*stroke:none;(?!fill-rule)/.exec(gs);
        groupFill = gf ? gf[1]!.toUpperCase() : '';
      }
    } else if (tag === '</g>') {
      [strokeColor, strokeW, groupFill] = stack.pop() ?? ['', 0, ''];
    } else if (tag.startsWith('<path')) {
      const attrs = m[2] ?? '';
      const style = /style="([^"]*)"/.exec(attrs)?.[1] ?? '';
      const d = /\bd="([^"]*)"/.exec(attrs)?.[1] ?? '';
      const fill = /fill:(#[0-9A-Fa-f]{6}); fill-opacity:([0-9.]+)/.exec(style);
      const stroke = /stroke:(#[0-9A-Fa-f]{6})/.exec(style);
      const pts = coords(d);
      if (pts.length === 0) continue;
      const b = empty();
      for (const [x, y] of pts) add(b, x, y);
      if (fill && /stroke:none/.test(style)) {
        const key = fill[1]!.toUpperCase();
        // 同色的多個封閉輪廓可能寫在同一個 path 裡（`M … Z M … Z`）；孔洞是被包含的子輪廓，只留最外面的
        const subs = d.split(/(?=M)/).map((sd) => {
          const sb = empty();
          for (const [x, y] of coords(sd)) add(sb, x, y);
          return sb;
        }).filter((sb) => !isEmpty(sb));
        const outer = subs.filter((a, i) => !subs.some((c, j) => j !== i && c.minX <= a.minX + 1e-6 && c.minY <= a.minY + 1e-6 && c.maxX >= a.maxX - 1e-6 && c.maxY >= a.maxY - 1e-6 && (c.maxX - c.minX) * (c.maxY - c.minY) > (a.maxX - a.minX) * (a.maxY - a.minY) + 1e-9));
        for (const ob of outer) {
          if (Math.max(ob.maxX - ob.minX, ob.maxY - ob.minY) < 0.05) continue; // 零長度的線（點）
          pushEl(el, key, ob);
          grow(un, key, ob);
        }
      } else {
        const w = Number(/stroke-width:([0-9.]+)/.exec(style)?.[1] ?? strokeW);
        const key = (stroke ? stroke[1]! : strokeColor).toUpperCase();
        if (key === '') continue;
        grow(un, key, expand(b, w / 2));
        // 有填色又有描邊的封閉輪廓（fp_rect / fp_poly 的 fill yes 且線寬 > 0）：外框不含描邊，與我們的填色圖元對照
        if (fill && stroke && Math.max(b.maxX - b.minX, b.maxY - b.minY) >= 0.05) pushEl(el, fill[1]!.toUpperCase(), b);
      }
    } else if (tag.startsWith('<circle')) {
      const a = m[3] ?? '';
      const cx = Number(/cx="([^"]+)"/.exec(a)?.[1]);
      const cy = Number(/cy="([^"]+)"/.exec(a)?.[1]);
      const r = Number(/\br="([^"]+)"/.exec(a)?.[1]);
      if (!Number.isFinite(cx)) continue;
      const b = { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r };
      if (groupFill !== '') {
        pushEl(el, groupFill, b);
        grow(un, groupFill, b);
      } else if (strokeColor !== '') grow(un, strokeColor, expand(b, strokeW / 2));
    }
  }
  return { union: un, elements: el, texts };
}

/** SVG 繪圖器對有寬度的線不套透明度（橢圓焊盤的阻焊是不透明的），所以只用顏色當鍵。 */
export const colorKey = (p: { color: string }): string => p.color.toUpperCase();
const SIMPLE = new Set(['rect', 'roundrect', 'circle']);

/** 我們的場景：與 SVG 同樣的兩種彙整。 */
export function ours(prims: Prim[]): Geo & { simple: boolean } {
  const un = new Map<string, Box>();
  const el = new Map<string, Box[]>();
  let simple = true;
  for (const p of prims) {
    if (p.kind === 'pad') {
      if (!SIMPLE.has(p.geom.shape) || p.pad.type === 'np_thru_hole') simple = false;
      const b = empty();
      for (const poly of padOutline(p.geom)) for (const q of poly) add(b, q.x, q.y);
      pushEl(el, colorKey(p), b);
      grow(un, colorKey(p), b);
    } else if (p.kind === 'hole') {
      const rad = (p.angle * Math.PI) / 180;
      const hw = (p.w * Math.abs(Math.cos(rad)) + p.h * Math.abs(Math.sin(rad))) / 2;
      const hh = (p.w * Math.abs(Math.sin(rad)) + p.h * Math.abs(Math.cos(rad))) / 2;
      const b = { minX: p.at.x - hw, minY: p.at.y - hh, maxX: p.at.x + hw, maxY: p.at.y + hh };
      grow(un, p.ring ? '#FFFFFF' : '#000000', b);
    } else if (p.kind === 'poly' || p.kind === 'circle' || p.kind === 'arc') {
      const b = empty();
      if (p.kind === 'poly') for (const q of p.pts) add(b, q.x, q.y);
      else if (p.kind === 'circle') {
        add(b, p.c.x - p.r, p.c.y - p.r);
        add(b, p.c.x + p.r, p.c.y + p.r);
      } else {
        for (const q of arcPoints(p.arc.start, p.arc.mid, p.arc.end)) add(b, q.x, q.y);
      }
      // SVG 繪圖器的特例：半徑小於線寬一半的空心圓會被畫成半徑 r＋w/2 的圓再描邊 w（外緣 r＋w，SLA704XM 的 r=0.01、w=0.12 → 0.13）；
      // 圖形本身的範圍是 r＋w/2，編輯器畫的是後者，所以只在比對時模擬繪圖器
      grow(un, colorKey(p), expand(b, p.kind === 'circle' && !p.fill && p.r < p.width / 2 - 1e-6 ? p.width : p.width / 2));
      if ((p.kind === 'poly' || p.kind === 'circle') && p.fill) {
        const fk = colorKey(p);
        // SVG 的填色圓是 `<circle r=半徑+線寬/2>`（描邊併進半徑）；多邊形則是不含描邊的路徑
        const eb = p.kind === 'circle' ? expand(b, p.width / 2) : b;
        pushEl(el, fk, eb);
        grow(un, fk, eb);
      }
    }
  }
  return { union: un, elements: el, simple };
}

export const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
