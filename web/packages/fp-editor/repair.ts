// Tools › Repair Footprint（D14-11，14-D）：KiCad 10.0.8 的 FOOTPRINT_EDITOR_CONTROL::RepairFootprint 只修一件事——
// 重複的 uuid 換成新的。先後順序決定誰保留原來的 uuid：封裝本身、焊盤、欄位、圖形、區域、群組。
// 有修到時 KiCad 顯示「%d potential problems repaired.」（詳細資料「%d duplicate IDs replaced.」），
// 沒有時「No footprint problems found.」。
import { newUuid, type SList } from '@webos/eda-core';

const GRAPHICS = new Set(['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve', 'fp_text', 'fp_text_box', 'image', 'table', 'dimension', 'barcode', 'point']);

/** 依 KiCad 的處理順序列出帶 uuid 的頂層物件。 */
function itemsInRepairOrder(root: SList): SList[] {
  const kids = root.lists();
  return [
    root,
    ...kids.filter((k) => k.head === 'pad'),
    ...kids.filter((k) => k.head === 'property'),
    ...kids.filter((k) => GRAPHICS.has(k.head)),
    ...kids.filter((k) => k.head === 'zone'),
    ...kids.filter((k) => k.head === 'group'),
  ];
}

/** 找出重複 uuid 的物件（第一個出現的保留）。 */
export function duplicateUuidItems(root: SList): SList[] {
  const seen = new Set<string>();
  const dup: SList[] = [];
  for (const it of itemsInRepairOrder(root)) {
    const u = it.text('uuid');
    if (u === undefined) continue;
    if (seen.has(u)) dup.push(it);
    else seen.add(u);
  }
  return dup;
}

/** 把重複的 uuid 換新；回傳換掉的數目。 */
export function replaceDuplicateUuids(items: readonly SList[], uuid: () => string = newUuid): number {
  let n = 0;
  for (const it of items) {
    const u = it.child('uuid');
    if (!u) continue;
    u.items[1] = uuid();
    n++;
  }
  return n;
}

export function repairMessage(duplicates: number): { text: string; details: string } {
  if (duplicates === 0) return { text: 'No footprint problems found.', details: '' };
  return { text: `${duplicates} potential problems repaired.`, details: `${duplicates} duplicate IDs replaced.` };
}
