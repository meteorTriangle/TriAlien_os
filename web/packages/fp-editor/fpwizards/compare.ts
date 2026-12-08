// 比對精靈產生的封裝與 KiCad 的輸出（測試用）：去掉 uuid、項目依內容排序（同鍵項目在 KiCad 依 uuid 排，
// 無法重現），數值容許 2.5 nm（KiCad 的精靈以浮點 mm 換算 nm 時截尾，會出現 5.259999 這類值；
// 座標經過幾次截尾的累積誤差最多 2 nm，例如 Touch Slider 6 段的 22.055554 與精確值 22.0555556）。
import { SList, Sym, parse, type Node } from '@webos/eda-core';

const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;

function asNum(n: Node): number | null {
  if (typeof n === 'number') return n;
  if (n instanceof Sym && NUM.test(n.text)) return Number(n.text);
  return null;
}

function strip(n: Node): Node {
  if (!(n instanceof SList)) return n;
  const out = new SList([]);
  for (const c of n.items) {
    if (c instanceof SList && (c.head === 'uuid' || c.head === 'tstamp')) continue;
    out.items.push(strip(c));
  }
  return out;
}

/** 排序用的鍵：數值取到 0.0001 mm。 */
function sortKey(n: Node): string {
  if (n instanceof SList) return '(' + n.items.map(sortKey).join(' ') + ')';
  const v = asNum(n);
  if (v !== null) return (Math.round(v * 1e4) / 1e4).toFixed(4);
  return n instanceof Sym ? n.text : JSON.stringify(n);
}

function show(n: Node): string {
  if (n instanceof SList) return '(' + n.items.map(show).join(' ') + ')';
  return n instanceof Sym ? n.text : typeof n === 'number' ? String(n) : JSON.stringify(n);
}

/** 兩個節點相同（數值容許 tol）時回傳 null，否則回傳第一個差異的說明。 */
export function diffNode(a: Node, b: Node, tol = 2.5e-6, path = ''): string | null {
  const na = asNum(a);
  const nb = asNum(b);
  if (na !== null && nb !== null) return Math.abs(na - nb) <= tol ? null : `${path}: ${na} ≠ ${nb}`;
  if (a instanceof SList && b instanceof SList) {
    if (a.items.length !== b.items.length) return `${path}/${a.head}: ${show(a)}\n      ≠ ${show(b)}`;
    for (let i = 0; i < a.items.length; i++) {
      const d = diffNode(a.items[i]!, b.items[i]!, tol, `${path}/${a.head}`);
      if (d) return d.includes('≠ (') ? d : `${d}\n      in ${show(a).slice(0, 300)}`;
    }
    return null;
  }
  const sa = a instanceof Sym ? a.text : a;
  const sb = b instanceof Sym ? b.text : b;
  return sa === sb ? null : `${path}: ${show(a)} ≠ ${show(b)}`;
}

/** 封裝的頂層項目（去 uuid、排序）。 */
export function footprintItems(root: SList): SList[] {
  const s = strip(root) as SList;
  return (s.items.slice(2).filter((x) => x instanceof SList) as SList[]).sort((x, y) => (sortKey(x) < sortKey(y) ? -1 : sortKey(x) > sortKey(y) ? 1 : 0));
}

type Pt = [number, number];

/** 自訂焊盤的 gr_poly 多邊形（焊盤座標）。 */
function padPolys(pad: SList): Pt[][] {
  const prims = pad.items.find((x): x is SList => x instanceof SList && x.head === 'primitives');
  if (!prims) return [];
  const out: Pt[][] = [];
  for (const g of prims.items) {
    if (!(g instanceof SList) || g.head !== 'gr_poly') continue;
    const pts = g.items.find((x): x is SList => x instanceof SList && x.head === 'pts');
    if (!pts) continue;
    out.push(pts.items.filter((x): x is SList => x instanceof SList && x.head === 'xy').map((x) => [asNum(x.items[1]!)!, asNum(x.items[2]!)!]));
  }
  return out;
}

/** 點到多邊形邊界（多個多邊形）的最短距離。 */
function distToPolys(p: Pt, polys: Pt[][]): number {
  let best = Infinity;
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
    }
  }
  return best;
}

/** 兩組多邊形的外形差（雙向：每個頂點到另一組邊界的最遠距離）。 */
export function polysDistance(a: Pt[][], b: Pt[][]): number {
  let d = 0;
  for (const poly of a) for (const p of poly) d = Math.max(d, distToPolys(p, b));
  for (const poly of b) for (const p of poly) d = Math.max(d, distToPolys(p, a));
  return d;
}

/** 拿掉自訂焊盤的多邊形，換成空的 (primitives)；回傳焊盤編號 → 多邊形。 */
function splitCustomPads(items: SList[]): { items: SList[]; polys: Map<string, Pt[][]> } {
  const polys = new Map<string, Pt[][]>();
  const out = items.map((it) => {
    if (it.head !== 'pad' || !it.items.some((x) => x instanceof SList && x.head === 'primitives')) return it;
    polys.set(show(it.items[1]!), padPolys(it));
    return new SList(it.items.map((x) => (x instanceof SList && x.head === 'primitives' ? new SList([new Sym('primitives')]) : x)));
  });
  return { items: out, polys };
}

export interface CompareOptions {
  /** 自訂焊盤的多邊形只比外形（mm）：KiCad 的多邊形運算與我們的頂點不會逐點相同（ScrollWheel）。 */
  customPadTol?: number;
}

/** 我們的封裝與 KiCad 的文字比較；回傳差異清單（最多 max 項）。 */
export function compareFootprint(ours: SList, kicadText: string, max = 6, opts: CompareOptions = {}): string[] {
  const k = parse(kicadText);
  const out: string[] = [];
  const nameA = ours.items[1];
  const nameB = k.items[1];
  if (diffNode(nameA!, nameB!)) out.push(`name: ${show(nameA!)} ≠ ${show(nameB!)}`);
  let a = footprintItems(ours);
  let b = footprintItems(k);
  if (opts.customPadTol !== undefined) {
    const sa = splitCustomPads(a);
    const sb = splitCustomPads(b);
    a = sa.items;
    b = sb.items;
    for (const [num, pa] of sa.polys) {
      const pb = sb.polys.get(num);
      if (!pb) continue;
      if (pa.length !== pb.length) out.push(`pad ${num}：多邊形 ${pa.length} 個 ≠ KiCad ${pb.length} 個`);
      else {
        const d = polysDistance(pa, pb);
        if (d > opts.customPadTol) out.push(`pad ${num}：外形差 ${d.toFixed(4)} mm > ${opts.customPadTol}`);
      }
    }
  }
  // 依頭分組比數量，再逐項比
  const heads = new Set([...a, ...b].map((x) => x.head));
  for (const h of heads) {
    const xa = a.filter((x) => x.head === h);
    const xb = b.filter((x) => x.head === h);
    if (xa.length !== xb.length) out.push(`${h}: ${xa.length} 個 ≠ KiCad ${xb.length} 個`);
    const used = new Set<number>();
    for (const x of xa) {
      // 找 KiCad 那邊相符的項目（容許誤差）；找不到時報與鍵最接近者的差異
      let hit = -1;
      for (let j = 0; j < xb.length; j++) {
        if (!used.has(j) && !diffNode(x, xb[j]!)) {
          hit = j;
          break;
        }
      }
      if (hit >= 0) {
        used.add(hit);
        continue;
      }
      const kx = sortKey(x);
      let best = -1;
      for (let j = 0; j < xb.length; j++) if (!used.has(j) && (best < 0 || sortKey(xb[j]!) <= kx)) best = j;
      out.push(best >= 0 ? `多出／不同：${diffNode(x, xb[best]!)}` : `多出：${show(x).slice(0, 300)}`);
      if (out.length >= max) return out;
    }
    for (let j = 0; j < xb.length; j++) {
      if (used.has(j)) continue;
      if (xa.length === xb.length) continue; // 已在上面報過差異
      out.push(`缺少：${show(xb[j]!).slice(0, 300)}`);
      if (out.length >= max) return out;
    }
    if (out.length >= max) return out;
  }
  return out;
}
