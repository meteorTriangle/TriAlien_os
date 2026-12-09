// Set Teardrops（Edit › Edit Teardrops…）：KiCad 10.0.8 的版面（rec-pcb22／23／24，708×724）。
// · Scope：PTH pads、SMD pads、Vias、Track to track
// · Filter Items：網路、網路類別、層（勾了才篩），Round pads only、Existing teardrops only、Selected items only
// · Action：Remove teardrops／Remove all teardrops／Add teardrops with default values for shape（旁邊是
//   「Edit default values in Board Setup」）／Add teardrops with specified values:（選它時下面的欄位才能用；
//   三個勾選框是三態，初始「不確定」＝保持原值；欄位初始「-- leave unchanged --」）
// · 按鈕：Apply（套用，視窗留著）｜Close｜Apply and Close
// 套用的內容由 pcb-core 的 planTeardrops 決定（與 KiCad 存檔逐一比對，見 teardrop.oracle.test.ts）。
import { CheckCtrl, ChoiceCtrl, ComboCtrl, KiDialog, RadioCtrl, UnitCtrl, formGrid, kdLabel as label, linkButton, staticBox, vbox, type LengthUnits } from '@webos/kicad-ui';
import type { TeardropDialogState } from '@webos/pcb-core';
import { h } from '../../src/dom';
import { layerChoice, NO_NET } from '../shared/shape-dialog';
import { teardropDiagram } from './bs-rules';

export interface TeardropDialogInput {
  /** 上次的設定（同一次執行中記住；KiCad 是否記住沒有錄到）。 */
  state: TeardropDialogState;
  nets: readonly string[];
  netclasses: readonly string[];
  copperLayers: readonly string[];
  layerColor?(layer: string): string;
  units: () => LengthUnits;
  /** 執行動作（一個復原步驟）。 */
  apply(st: TeardropDialogState): void;
  /** 「Edit default values in Board Setup」：開 Board Setup 的 Teardrops 頁。 */
  editDefaults(): Promise<void>;
}

type Action = TeardropDialogState['action'];

/** 開對話框；關閉時回傳最後的設定（給下次開啟用）。 */
export async function teardropDialog(input: TeardropDialogInput): Promise<TeardropDialogState> {
  const st0 = input.state;
  const d = new KiDialog({
    title: 'Set Teardrops',
    units: input.units,
    ok: 'Apply and Close',
    cancel: 'Close',
    className: 'td-dialog',
    extraButtons: [{ label: 'Apply', onClick: () => (d.commitAll(), input.apply(read())) }],
    onOk: () => input.apply(read()),
  });

  // Scope
  const pth = new CheckCtrl(d, 'PTH pads', st0.pth);
  const smd = new CheckCtrl(d, 'SMD pads', st0.smd);
  const vias = new CheckCtrl(d, 'Vias', st0.vias);
  const t2t = new CheckCtrl(d, 'Track to track', st0.trackToTrack);
  t2t.el.classList.add('td-t2t');

  // Filter Items（篩選的值在沒勾時也可以先選）
  const netOn = new CheckCtrl(d, 'Filter items by net:', st0.net !== null);
  const net = new ComboCtrl(d, st0.net === null || st0.net === '' ? NO_NET : st0.net, () => [NO_NET, ...input.nets]);
  const classOn = new CheckCtrl(d, 'Filter items by net class:', st0.netclass !== null);
  const classes = input.netclasses.length ? input.netclasses : ['Default'];
  const netclass = new ChoiceCtrl<string>(d, classes, st0.netclass && classes.includes(st0.netclass) ? st0.netclass : classes[0]!);
  // KiCad 一開始沒有選任何類別（空白）
  if (st0.netclass === null) netclass.select.selectedIndex = -1;
  const layerOn = new CheckCtrl(d, 'Filter items by layer:', st0.layer !== null);
  const layers = input.copperLayers.map((l) => ({ value: l, label: l }));
  const firstLayer = st0.layer && input.copperLayers.includes(st0.layer) ? st0.layer : input.copperLayers[0] ?? 'F.Cu';
  const layer = layerChoice(d, firstLayer, { layerColor: input.layerColor, layers });
  const roundOnly = new CheckCtrl(d, 'Round pads only', st0.roundOnly);
  const existingOnly = new CheckCtrl(d, 'Existing teardrops only', st0.existingOnly);
  const selectedOnly = new CheckCtrl(d, 'Selected items only', st0.selectedOnly);

  // Action
  const action = new RadioCtrl<Action>(
    d,
    [
      { value: 'remove', label: 'Remove teardrops' },
      { value: 'removeAll', label: 'Remove all teardrops' },
      { value: 'addDefault', label: 'Add teardrops with default values for shape' },
      { value: 'addSpecified', label: 'Add teardrops with specified values:' },
    ],
    st0.action,
  );
  action.el.classList.add('td-actions');
  const editLink = linkButton('Edit default values in Board Setup', () => void input.editDefaults());
  editLink.classList.add('td-edit-defaults');
  // 連結和「Add teardrops with default values for shape」同一列
  const rows = [...action.el.children] as HTMLElement[];
  rows[2]!.after(editLink);

  const sp = st0.specified;
  const preferZone = new CheckCtrl(d, 'Prefer zone connection', sp.preferZone);
  const twoSeg = new CheckCtrl(d, 'Allow teardrops to span two track segments', sp.allowTwoSegments);
  const pct = (v: number | null): UnitCtrl => new UnitCtrl(d, v, { kind: 'number' });
  const filter = pct(sp.filterRatio);
  const bestL = pct(sp.bestLength);
  const maxL = new UnitCtrl(d, sp.maxLength);
  const bestW = pct(sp.bestWidth);
  const maxW = new UnitCtrl(d, sp.maxWidth);
  const curved = new CheckCtrl(d, 'Curved edges', sp.curved);
  const ofD = (): HTMLElement => h('span', { class: 'kd-units td-ofd' }, '%(', h('i', {}, 'd'), ' )');
  const pctUnit = h('span', { class: 'kd-units' }, '%');
  const hintEl = h('span', { class: 'kd-label td-hint' }, '(as a percentage of pad/via minor dimension)');
  const labels = ['Track width limit:', 'Best length (L):', 'Maximum length (L):', 'Best width (W):', 'Maximum width (W):'].map((t) => label(t));
  const ofDL = ofD();
  const ofDW = ofD();
  const diagram = h('div', { class: 'td-diagram' });
  diagram.append(teardropDiagram(0, true));
  const specified = h(
    'div',
    { class: 'td-specified' },
    vbox(preferZone.el, twoSeg.el, diagram),
    vbox(
      h('div', { class: 'td-limit' }, labels[0]!, filter.el, pctUnit),
      hintEl,
      formGrid('auto auto auto', labels[1]!, bestL.el, ofDL, labels[2]!, maxL.el, maxL.unitEl, labels[3]!, bestW.el, ofDW, labels[4]!, maxW.el, maxW.unitEl),
      curved.el,
    ),
  );
  const syncAction = (): void => {
    const on = action.value === 'addSpecified';
    for (const c of [preferZone, twoSeg, filter, bestL, maxL, bestW, maxW, curved]) c.disabled = !on;
    for (const e of [...labels, pctUnit, hintEl, ofDL, ofDW, diagram]) e.classList.toggle('disabled', !on);
  };
  action.onChange(syncAction);
  syncAction();

  d.body.append(
    h(
      'div',
      { class: 'td-top' },
      staticBox('Scope', vbox(pth.el, smd.el, vias.el, t2t.el)),
      staticBox(
        'Filter Items',
        formGrid('auto 1fr', netOn.el, net.el, classOn.el, netclass.el, layerOn.el, layer.el),
        vbox(roundOnly.el, existingOnly.el, selectedOnly.el),
      ),
    ),
    staticBox('Action', action.el, specified),
  );
  d.initialFocus = pth.input;

  function read(): TeardropDialogState {
    const n = net.value ?? '';
    return {
      pth: pth.value === true,
      smd: smd.value === true,
      vias: vias.value === true,
      trackToTrack: t2t.value === true,
      net: netOn.value ? (n === NO_NET ? '' : n) : null,
      netclass: classOn.value ? netclass.value ?? '' : null,
      layer: layerOn.value ? layer.value : null,
      roundOnly: roundOnly.value === true,
      existingOnly: existingOnly.value === true,
      selectedOnly: selectedOnly.value === true,
      action: action.value ?? 'addDefault',
      specified: {
        preferZone: preferZone.value,
        allowTwoSegments: twoSeg.value,
        filterRatio: filter.value,
        bestLength: bestL.value,
        maxLength: maxL.value,
        bestWidth: bestW.value,
        maxWidth: maxW.value,
        curved: curved.value,
      },
    };
  }

  await d.show();
  return read();
}
