// Paste Special 對話框（Edit › Paste Special…，Ctrl+Shift+V）。版面照 KiCad 10.0.8 的錄製（kicad10/dialogs/paste/，D12A-55）：
// Reference Designators 三選一（預設 Assign unique）與 Clear net assignments。
import { CheckCtrl, KiDialog, RadioCtrl, staticBox, vbox } from '@webos/kicad-ui';
import type { PasteMode } from '@webos/sch-tools';

export interface PasteSpecialResult {
  mode: PasteMode;
  clearNets: boolean;
}

export async function openPasteSpecial(): Promise<PasteSpecialResult | null> {
  const d = new KiDialog({ title: 'Paste Special', className: 'sch-paste-dialog' });
  const mode = new RadioCtrl<PasteMode>(d, [
    { value: 'unique', label: 'Assign unique reference designators to pasted symbols' },
    { value: 'keep', label: 'Keep existing reference designators, even if they are duplicated' },
    { value: 'clear', label: 'Clear reference designators on all pasted symbols' },
  ], 'unique');
  const nets = new CheckCtrl(d, 'Clear net assignments', false);
  // KiCad 這個選項清掉的是什麼沒有驗證過；不照猜測實作，先停用
  nets.input.disabled = true;
  nets.el.title = 'Not supported yet';
  d.body.append(vbox(staticBox('Reference Designators', mode.el), nets.el));
  if (!(await d.show())) return null;
  return { mode: mode.value ?? 'unique', clearNets: nets.value === true };
}
