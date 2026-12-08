// Tools › Cleanup Graphics…（D14-11，14-D）：版面與文字照 KiCad 10.0.8 的錄製（rec-fpclean.sh 的 cl-dlg、cl-*-dlg）：
// 三個核取方塊（一開始都沒勾）、Net Tie 說明、「Changes to be applied:」的樹狀清單（每種動作一個粗體群組，
// 底下一列一個物件）、Cancel／Update Footprint。勾選改變時立刻重算清單（不改檔）。
import { SList } from '@webos/eda-core';
import { CLEANUP_TEXT, cleanupGraphics, layerInfo, type CleanupItem, type CleanupOptions } from '@webos/fp-editor';
import { CheckCtrl, KiDialog, kdLabel, vbox } from '@webos/kicad-ui';

const KIND_NAME: Record<string, string> = {
  fp_line: 'Segment',
  fp_rect: 'Rectangle',
  fp_circle: 'Circle',
  fp_arc: 'Arc',
  fp_poly: 'Polygon',
  fp_curve: 'Bezier Curve',
};

const layerName = (id: string): string => layerInfo(id)?.name ?? id;

/** 清單一列的文字：圖形「Segment on F.Silkscreen」、銅層的加上網路「Rectangle [<no net>] on F.Cu」、焊盤「Pad 1 on F.Cu」。 */
export function cleanupItemText(n: SList): string {
  if (n.head === 'pad') {
    const layers = (n.child('layers')?.atoms() ?? []).map(String);
    const cu = layers.some((l) => l === '*.Cu' || l === 'F&B.Cu') ? 'F.Cu' : (layers.find((l) => l.endsWith('.Cu')) ?? layers[0] ?? '');
    return `Pad ${n.argText(0) ?? ''} on ${layerName(cu)}`;
  }
  const layer = n.child('layer')?.argText(0) ?? '';
  const net = layer.endsWith('.Cu') ? ` [${n.child('net')?.argText(0) || '<no net>'}]` : '';
  return `${KIND_NAME[n.head] ?? n.head}${net} on ${layerName(layer)}`;
}

/** 變更清單（群組照清單順序，每個項目一個群組）。 */
function renderItems(host: HTMLElement, items: readonly CleanupItem[]): void {
  host.replaceChildren(
    ...items.map((it) => {
      const g = document.createElement('div');
      g.className = 'fp-clean-group';
      const head = document.createElement('div');
      head.className = 'fp-clean-head';
      head.textContent = CLEANUP_TEXT[it.code];
      g.append(head, ...it.items.map((n) => Object.assign(document.createElement('div'), { className: 'fp-clean-row', textContent: cleanupItemText(n) })));
      head.addEventListener('click', () => g.classList.toggle('collapsed'));
      return g;
    }),
  );
}

/** 開對話框；按 Update Footprint 回傳選項（呼叫端照選項真的改），取消回傳 null。 */
export async function cleanupGraphicsDialog(root: SList): Promise<CleanupOptions | null> {
  const d = new KiDialog({ title: 'Cleanup Graphics', ok: 'Update Footprint', cancel: 'Cancel', className: 'fp-clean-dialog' });
  const rects = new CheckCtrl(d, 'Merge lines into rectangles', false);
  const redundant = new CheckCtrl(d, 'Delete redundant graphics', false);
  const pads = new CheckCtrl(d, 'Merge overlapping graphics into pads', false);
  const note = kdLabel('(Pads which appear in a Net Tie pad group will not be considered for merging.)');
  note.classList.add('fp-clean-note');
  const list = document.createElement('div');
  list.className = 'fp-clean-list';
  const opts = (): CleanupOptions => ({ mergeRects: rects.value === true, deleteRedundant: redundant.value === true, mergePads: pads.value === true });
  const refresh = (): void => renderItems(list, cleanupGraphics(root.clone(), opts()));
  for (const c of [rects, redundant, pads]) c.onChange(refresh);
  d.body.append(vbox(rects.el, redundant.el, pads.el, note, kdLabel('Changes to be applied:'), list));
  d.initialFocus = rects.input;
  refresh();
  if (!(await d.show())) return null;
  return opts();
}
