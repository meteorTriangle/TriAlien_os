// Inspect › Footprint Checker 的檢查（D14-11，14-D）。只依 KiCad 10.0.8 的錄製結果（rec-fpck.sh、rec-fpck2.sh 的
// 標記清單）寫成，訊息逐字相同：
//   ck-run    屬性 through_hole、只有 SMD 焊盤、沒有 courtyard →
//             Warning「Footprint has no courtyard defined」、Warning「Footprint component type doesn't match footprint pads
//             (expected 'SMD'; actual 'Through hole')」，兩個的相關物件都是「Footprint REF**」
//   ck-open   F.CrtYd 是三段沒有封閉的線 → Error「Footprint has malformed courtyard (not a closed shape)」（相關物件：
//             兩端沒接上的兩段線），同時也有「no courtyard defined」
//   ck-short  兩個不同編號的焊盤銅箔重疊 → Error「Items shorting two nets」（相關物件：兩個焊盤）
//   ck-dup／ck-ok／ck-th 都沒有標記：重複編號、空白編號、沒有銅層的焊盤、蓋到焊盤的銅箔圖形、重複的線都不檢查。
//   ck-g1～g7（rec-fpck4.sh、rec-fpck5.sh）：courtyard 線段端點差 0.02 mm 以內算接上、0.022 mm 起是 malformed；
//             F 與 B 各報一個 Error，「no courtyard defined」只報一次，順序 F、B、警告。
//   官方庫（rec-fpck3.sh）：JAE MM70 的 17 組短路逐組相同、Harwin G125（SMD＋通孔固定腳）型別不符、CR1225 沒有
//             courtyard、Keystone 1058（弧與線差 0.006 mm）沒有標記。
// 錄製沒有涵蓋、照推測寫的：標記在畫布上的位置、短路與型別不符之間的順序、門檻落在 [0.020, 0.022) mm 的哪裡、
// 「重疊」是否包含只碰到邊（這裡要有面積才算）、Net Tie 群組內的焊盤不算短路。
import { SList, padOutline, readPad, type Vec2 } from '@webos/eda-core';
import { polygonsOverlap } from './padedit';

export type CheckerSeverity = 'error' | 'warning';

export interface CheckerMarker {
  severity: CheckerSeverity;
  code: 'malformed_courtyard' | 'missing_courtyard' | 'footprint_type_mismatch' | 'shorting_items';
  message: string;
  /** 相關物件（清單裡的子列）：封裝本身（根節點）、焊盤或圖形節點。 */
  items: SList[];
  /** 標記在封裝座標中的位置。 */
  at: Vec2;
}

/** 線段端點相接的容許誤差（mm）：錄製 0.02 算接上、0.022 不算（ck-g3、ck-g5）。 */
const JOIN = 0.02;
const CLOSED = new Set(['fp_rect', 'fp_circle', 'fp_poly']);
const OPEN = new Set(['fp_line', 'fp_arc', 'fp_curve']);

const xy = (n: SList | undefined): Vec2 => ({ x: n?.argNum(0) ?? 0, y: n?.argNum(1) ?? 0 });

/** 一層 courtyard 沒接上的端點所在的圖形；空陣列表示封閉（或沒有圖形）。 */
function openEnds(shapes: readonly SList[]): { node: SList; at: Vec2 }[] {
  const ends: { node: SList; at: Vec2 }[] = [];
  for (const s of shapes) if (OPEN.has(s.head)) ends.push({ node: s, at: xy(s.child('start')) }, { node: s, at: xy(s.child('end')) });
  // 接上＝另一個圖形有端點在容許誤差內（同一個圖形自己的兩端不算，零長度的線仍是開口）
  return ends.filter((e) => !ends.some((o) => o.node !== e.node && Math.hypot(o.at.x - e.at.x, o.at.y - e.at.y) <= JOIN + 1e-9));
}

/** Net Tie 群組裡的焊盤編號。 */
function netTiePads(root: SList): Set<string> {
  const out = new Set<string>();
  for (const g of root.children('net_tie_pad_groups'))
    for (const a of g.items.slice(1)) for (const n of String(a).split(/[\s,]+/)) if (n) out.add(n);
  return out;
}

/** 焊盤的外層銅層（`*.Cu`、`F&B.Cu` 展開成 F.Cu／B.Cu）。 */
function padCopper(pad: SList): Set<string> {
  const out = new Set<string>();
  for (const l of (pad.child('layers')?.atoms() ?? []).map(String)) {
    if (l === '*.Cu' || l === 'F&B.Cu') {
      out.add('F.Cu');
      out.add('B.Cu');
    } else if (/^(F|B|In\d+)\.Cu$/.test(l)) out.add(l);
  }
  return out;
}

/** 焊盤銅箔的外形（封裝座標；自訂形狀是錨點加每個基本圖形）。 */
const padPolygons = (pad: SList): Vec2[][] => {
  const p = readPad(pad);
  return padOutline({ ...p, rotation: p.angle });
};

/** 封裝型別（屬性 smd／through_hole）的顯示文字。 */
const TYPE_TEXT = { smd: 'SMD', through_hole: 'Through hole' } as const;

/** 跑一次全部的檢查。 */
export function footprintChecks(root: SList): CheckerMarker[] {
  const out: CheckerMarker[] = [];
  const origin: Vec2 = { x: 0, y: 0 };
  // ── Courtyard：每一面的線要接成封閉的形狀；兩面都沒有（封閉的）courtyard 時警告
  let haveCourtyard = false;
  for (const layer of ['F.CrtYd', 'B.CrtYd']) {
    const shapes = root.lists().filter((n) => (CLOSED.has(n.head) || OPEN.has(n.head)) && n.child('layer')?.argText(0) === layer);
    if (shapes.length === 0) continue;
    const ends = openEnds(shapes);
    if (ends.length > 0) {
      const items = [...new Set(ends.map((e) => e.node))];
      out.push({ severity: 'error', code: 'malformed_courtyard', message: 'Footprint has malformed courtyard (not a closed shape)', items, at: ends[0]!.at });
    } else haveCourtyard = true;
  }
  if (!haveCourtyard) out.push({ severity: 'warning', code: 'missing_courtyard', message: 'Footprint has no courtyard defined', items: [root], at: origin });
  // ── 封裝型別與焊盤不符
  const attr = root.child('attr')?.atoms().map(String) ?? [];
  const actual = attr.includes('smd') ? 'smd' : attr.includes('through_hole') ? 'through_hole' : null;
  const pads = root.children('pad');
  const expected = pads.some((p) => p.argText(1) === 'thru_hole') ? 'through_hole' : pads.some((p) => p.argText(1) === 'smd') ? 'smd' : null;
  if (actual && expected && actual !== expected) {
    out.push({
      severity: 'warning',
      code: 'footprint_type_mismatch',
      message: `Footprint component type doesn't match footprint pads (expected '${TYPE_TEXT[expected]}'; actual '${TYPE_TEXT[actual]}')`,
      items: [root],
      at: origin,
    });
  }
  // ── 不同編號的焊盤銅箔重疊
  const tied = netTiePads(root);
  const copper = pads
    .filter((p) => p.argText(1) !== 'np_thru_hole')
    .map((node, index) => {
      const polys = padPolygons(node);
      const xs = polys.flat().map((q) => q.x);
      const ys = polys.flat().map((q) => q.y);
      return { node, index, num: node.argText(0) ?? '', layers: padCopper(node), polys, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    });
  // 依左緣排序後掃描：外框（要有面積的）重疊才做多邊形測試；BGA 有上千個焊盤，不能兩兩比
  const byX = [...copper].sort((a, b) => a.minX - b.minX);
  const pairs: [(typeof copper)[number], (typeof copper)[number]][] = [];
  for (let i = 0; i < byX.length; i++)
    for (let j = i + 1; j < byX.length && byX[j]!.minX < byX[i]!.maxX; j++) {
      const [a, b] = byX[i]!.index < byX[j]!.index ? [byX[i]!, byX[j]!] : [byX[j]!, byX[i]!];
      if (a.minY >= b.maxY || b.minY >= a.maxY) continue;
      if (a.num === b.num || (tied.has(a.num) && tied.has(b.num))) continue;
      if (![...a.layers].some((l) => b.layers.has(l))) continue;
      if (!a.polys.some((pa) => b.polys.some((pb) => polygonsOverlap(pa, pb)))) continue;
      pairs.push([a, b]);
    }
  pairs.sort((p, q) => p[0].index - q[0].index || p[1].index - q[1].index);
  for (const [a, b] of pairs) {
    const pa = xy(a.node.child('at'));
    const pb = xy(b.node.child('at'));
    out.push({ severity: 'error', code: 'shorting_items', message: 'Items shorting two nets', items: [a.node, b.node], at: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 } });
  }
  return out;
}
