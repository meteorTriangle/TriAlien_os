// Edit 選單裡較小的對話框（D14-10，14-D）：Renumber Pads 的 Pad Enumeration Settings、Grid Origin。
// 版面依 KiCad 10.0.8 錄製（rec-fpdlg.sh 的 renumber、gridorigin）。
import { KiDialog, SpinCtrl, TextCtrl, UnitCtrl, formGrid, kdLabel, vbox } from '@webos/kicad-ui';

export interface EnumSettings {
  prefix: string;
  first: number;
  step: number;
}

/** 上次的設定（KiCad 在同一個工作階段記得）。 */
let lastEnum: EnumSettings = { prefix: '', first: 1, step: 1 };

/** Edit › Renumber Pads…：「Pad Enumeration Settings」，按 OK 後開始逐一點焊盤。 */
export async function padEnumerationDialog(): Promise<EnumSettings | null> {
  const d = new KiDialog({ title: 'Pad Enumeration Settings', ok: 'OK', cancel: 'Cancel', className: 'fp-enum-dialog' });
  const prefix = new TextCtrl(d, lastEnum.prefix);
  const first = new SpinCtrl(d, lastEnum.first, 0, 999999);
  const step = new SpinCtrl(d, lastEnum.step, 1, 999999);
  d.body.append(
    vbox(
      kdLabel('Pad names are restricted to 4 characters (including number).'),
      formGrid('auto 1fr', kdLabel('Pad name prefix:'), prefix.el, kdLabel('First pad number:'), first.el, kdLabel('Numbering step:'), step.el),
    ),
  );
  d.initialFocus = prefix.el;
  if (!(await d.show())) return null;
  lastEnum = { prefix: prefix.value ?? '', first: first.value, step: Math.max(1, step.value) };
  return lastEnum;
}

/** Edit › Grid Origin…：X／Y；Reset 把兩個欄位歸零（不關對話框）。 */
export async function gridOriginDialog(origin: { x: number; y: number }): Promise<{ x: number; y: number } | null> {
  let x: UnitCtrl | null = null;
  let y: UnitCtrl | null = null;
  const d = new KiDialog({
    title: 'Grid Origin',
    ok: 'OK',
    cancel: 'Cancel',
    className: 'fp-gridorigin-dialog',
    extraButtons: [
      {
        label: 'Reset',
        onClick: () => {
          x?.setValue(0);
          y?.setValue(0);
        },
      },
    ],
  });
  x = new UnitCtrl(d, origin.x);
  y = new UnitCtrl(d, origin.y);
  d.body.append(formGrid('auto 1fr auto', kdLabel('X:'), x.el, x.unitEl, kdLabel('Y:'), y.el, y.unitEl));
  if (!(await d.show())) return null;
  return { x: x.value ?? 0, y: y.value ?? 0 };
}
