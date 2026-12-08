// 電路板上單選物件的編輯點（rec-pcb10 的 pn-* 截圖）。圖形與封裝編輯器相同（`editHandles`）；
// 覆銅：每個角是方塊、每邊中點是實心圓（pn-zone）；標註：見 `dimensionEditPoints`（pn-dim）。
// 走線沒有編輯點（rec-pcb4 track）；文字、文字框、點、封裝沒有錄到，不畫。拖曳編輯點改形狀還沒做（只畫）。
import type { SList } from '@webos/eda-core';
import { editHandles, outlineHandles, type EditHandles } from '@webos/fp-editor';
import { dimensionEditPoints, mm, polyPoints, type Pt } from '@webos/pcb-core';
import { shapeItem } from './props';

const toMm = (p: Pt): { x: number; y: number } => ({ x: mm(p.x), y: mm(p.y) });

export function boardEditHandles(n: SList): EditHandles | null {
  switch (n.head) {
    case 'gr_line':
    case 'gr_rect':
    case 'gr_circle':
    case 'gr_arc':
      return editHandles(shapeItem(n));
    case 'gr_poly':
      // 讀檔時的緊湊座標（compactXY）也要讀得到，所以不走 editHandles 的 xy 子節點
      return outlineHandles(polyPoints(n).map(toMm), 'circle');
    case 'gr_curve':
      return { points: polyPoints(n).map((p) => ({ at: toMm(p), kind: 'square' as const })), guides: [] };
    case 'zone': {
      const poly = n.child('polygon');
      return poly ? outlineHandles(polyPoints(poly).map(toMm), 'circle') : null;
    }
    case 'dimension': {
      const pts = dimensionEditPoints(n);
      return pts.length ? { points: pts.map((at) => ({ at, kind: 'square' as const })), guides: [] } : null;
    }
    default:
      return null;
  }
}
