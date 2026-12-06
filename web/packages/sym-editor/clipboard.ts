// 符號編輯器的剪貼簿：格式與 KiCad 10.0.8 相同（錄製 scripts/kicad10-ui/dialogs/rec-symclip.sh）——
// 一個只含選取項目的符號 `(symbol "名稱" (exclude_from_sim no) … (symbol "名稱_單元_樣式" 項目…) (embedded_fonts no))`，
// 可以貼到桌面版 KiCad 的符號編輯器，也能貼進來自 KiCad 的內容。
import { SList, atomText, list, parse, serializeNode, sym, type Node } from '@webos/eda-core';
import type { Vec2 } from './types';

/** 可以複製貼上的項目（符號內的腳位與圖形）。 */
export const CLIP_ITEM_HEADS: ReadonlySet<string> = new Set(['pin', 'rectangle', 'circle', 'arc', 'polyline', 'bezier', 'text', 'text_box']);

export interface ClipGroup {
  unit: number;
  bodyStyle: number;
  nodes: SList[];
}

const yes = (head: string, v: 'yes' | 'no') => list(head, sym(v));

/** KiCad 複製圖形時附上的隱藏欄位（錄製：Reference／Value 在符號上下各 5.08，其餘三欄值為空）。 */
function hiddenField(name: string, value: string, y: number): SList {
  const p = list('property', name, value);
  p.items.push(list('at', 0, y, 0), yes('show_name', 'no'), yes('do_not_autoplace', 'no'), yes('hide', 'yes'));
  p.items.push(list('effects', list('font', list('size', 1.27, 1.27))));
  return p;
}

/** 產生剪貼簿文字：與 KiCad 只選到圖形時相同，符號本身的屬性旗標加五個隱藏欄位，貼上時這些欄位會被略過。 */
export function symClipboardText(symbolName: string, groups: ClipGroup[], reference = 'U'): string {
  const root = list('symbol', symbolName);
  root.items.push(yes('exclude_from_sim', 'no'), yes('in_bom', 'yes'), yes('on_board', 'yes'), yes('in_pos_files', 'yes'), yes('duplicate_pin_numbers_are_jumpers', 'no'));
  root.items.push(hiddenField('Reference', reference, 5.08), hiddenField('Value', symbolName, -5.08));
  for (const f of ['Footprint', 'Datasheet', 'Description']) root.items.push(hiddenField(f, '', -5.08));
  for (const g of groups) {
    const sub = list('symbol', `${symbolName}_${g.unit}_${g.bodyStyle}`);
    for (const n of g.nodes) sub.items.push(n.clone());
    root.items.push(sub);
  }
  root.items.push(yes('embedded_fonts', 'no'));
  return serializeNode(root) + '\n';
}

/** 解析剪貼簿文字取出所有項目（複製品）；接受 `(symbol …)` 或含 `(symbol …)` 的 `(kicad_symbol_lib …)`。 */
export function parseSymClipboard(text: string): SList[] {
  let root: SList;
  try {
    root = parse(text.trim());
  } catch {
    throw new Error('剪貼簿的內容不是 KiCad 符號');
  }
  const syms = root.head === 'symbol' ? [root] : root.head === 'kicad_symbol_lib' ? root.children('symbol') : [];
  const items: SList[] = [];
  for (const s of syms) {
    for (const sub of s.children('symbol')) for (const it of sub.items) if (it instanceof SList && CLIP_ITEM_HEADS.has(it.head)) items.push(it.clone());
  }
  if (items.length === 0) throw new Error('剪貼簿裡沒有可貼上的符號圖形或腳位');
  return items;
}

const xy = (n: Node | undefined): Vec2 | null => {
  if (!(n instanceof SList)) return null;
  const x = Number(atomText(n.arg(0)));
  const y = Number(atomText(n.arg(1)));
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
};

/** 項目的特徵點（用來估外框中心）。 */
function points(n: SList): Vec2[] {
  const out: Vec2[] = [];
  const add = (p: Vec2 | null): void => void (p && out.push(p));
  switch (n.head) {
    case 'pin':
    case 'text':
    case 'text_box':
      add(xy(n.child('at')));
      break;
    case 'rectangle':
    case 'arc':
      add(xy(n.child('start')));
      add(xy(n.child('mid')));
      add(xy(n.child('end')));
      break;
    case 'circle': {
      const c = xy(n.child('center'));
      const r = Number(atomText(n.child('radius')?.arg(0)));
      if (c && Number.isFinite(r)) out.push({ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r });
      break;
    }
    case 'polyline':
    case 'bezier':
      for (const p of n.child('pts')?.children('xy') ?? []) add(xy(p));
      break;
  }
  return out;
}

/** 一組項目的外框中心；沒有可用的點時 null。 */
export function itemsCentre(nodes: SList[]): Vec2 | null {
  const pts = nodes.flatMap(points);
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}
