// Inspect › Footprint Checker（D14-11，14-D）：版面與文字照 KiCad 10.0.8 的錄製（rec-fpclean.sh 的 ck、rec-fpck.sh、
// rec-fpck2.sh）：標記清單（每個標記一個粗體標題列「Warning: …」／「Error: …」，底下一列一個相關物件）、
// 「Show:」All／Errors／Warnings／Exclusions（一開始 Errors 與 Warnings 有勾）、數量徽章（按過 Run Checks 才出現；
// 0 是綠色，錯誤是紅色，警告是黃色；Exclusions 沒有徽章）、Delete Marker／Delete All Markers、Close／Run Checks。
// 非強制回應的視窗：開著時仍可操作畫布；標記在關掉之後還留在畫布上，直到重跑或刪除。
import type { SList } from '@webos/eda-core';
import type { CheckerMarker } from '@webos/fp-editor';
import { KiDialog, hbox, kdButton, kdLabel } from '@webos/kicad-ui';
import { cleanupItemText } from './cleanup-dialog';

export interface CheckerHost {
  /** 目前畫布上的標記。 */
  markers(): readonly CheckerMarker[];
  /** 重跑檢查（取代全部標記）並回傳新的標記。 */
  run(): readonly CheckerMarker[];
  /** 刪掉一個標記；null 是全部。 */
  remove(m: CheckerMarker | null): void;
  /** 清單中選取的標記（畫布上加亮）。 */
  select(m: CheckerMarker | null): void;
}

const SEVERITY_TEXT = { error: 'Error', warning: 'Warning' } as const;

/** 相關物件那一列的文字：封裝本身「Footprint REF**」、焊盤「Pad 1 on F.Cu」、圖形「Segment on F.Courtyard」（錄製）。 */
export function checkerItemText(n: SList): string {
  if (n.head === 'footprint') {
    const ref = n.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1) ?? '';
    return `Footprint ${ref}`;
  }
  return cleanupItemText(n);
}

let current: KiDialog | null = null;
// 數量徽章在第一次 Run Checks 之後才出現（錄製：剛開啟時沒有徽章）；之後重開仍顯示（推測）
let ran = false;
// Show 的勾選在工作階段內保留（推測，與其他 KiCad 對話框的靜態設定相同）
const show = { error: true, warning: true, exclusion: false };

/** 開啟（已經開著就拿到前面）。 */
export function footprintCheckerDialog(host: CheckerHost): void {
  if (current) {
    current.el.querySelector<HTMLElement>('.kd-default')?.focus();
    return;
  }
  let selected: CheckerMarker | null = null;
  const list = document.createElement('div');
  list.className = 'fp-ck-list';
  list.tabIndex = 0;
  const badges = { error: badge(), warning: badge() };

  const render = (): void => {
    const ms = host.markers().filter((m) => show[m.severity]);
    if (selected && !ms.includes(selected)) select(null);
    list.replaceChildren(
      ...ms.map((m) => {
        const g = document.createElement('div');
        g.className = 'fp-ck-group';
        const head = document.createElement('div');
        head.className = 'fp-ck-head';
        head.textContent = `${SEVERITY_TEXT[m.severity]}: ${m.message}`;
        g.append(head, ...m.items.map((n) => Object.assign(document.createElement('div'), { className: 'fp-ck-row', textContent: checkerItemText(n) })));
        g.classList.toggle('selected', m === selected);
        g.addEventListener('click', (ev) => {
          if ((ev.target as HTMLElement).classList.contains('fp-ck-head') && ev.offsetX < 18) g.classList.toggle('collapsed');
          select(m);
        });
        return g;
      }),
    );
    const all = host.markers();
    for (const k of ['error', 'warning'] as const) {
      const n = all.filter((m) => m.severity === k).length;
      badges[k].hidden = !ran;
      badges[k].textContent = String(n);
      badges[k].className = `fp-ck-badge ${n === 0 ? 'ok' : k}`;
    }
  };
  const select = (m: CheckerMarker | null): void => {
    selected = m;
    for (const g of list.children) g.classList.remove('selected');
    host.select(m);
    if (m) {
      const i = host.markers().filter((x) => show[x.severity]).indexOf(m);
      list.children[i]?.classList.add('selected');
    }
  };

  const d = new KiDialog({
    title: 'Footprint Checker',
    ok: 'Run Checks',
    cancel: 'Close',
    modal: false,
    className: 'fp-ck-dialog',
    footer: [
      kdButton('Delete Marker', () => {
        if (!selected) return;
        const m = selected;
        select(null);
        host.remove(m);
        render();
      }),
      kdButton('Delete All Markers', () => {
        select(null);
        host.remove(null);
        render();
      }),
    ],
    onOk: () => {
      select(null);
      host.run();
      ran = true;
      render();
      return false;
    },
    onCancel: () => {
      host.select(null);
      current = null;
    },
  });
  const all = check('All', show.error && show.warning && show.exclusion);
  const errors = check('Errors', show.error);
  const warnings = check('Warnings', show.warning);
  const exclusions = check('Exclusions', show.exclusion);
  const sync = (): void => {
    show.error = errors.input.checked;
    show.warning = warnings.input.checked;
    show.exclusion = exclusions.input.checked;
    all.input.checked = show.error && show.warning && show.exclusion;
    render();
  };
  all.input.addEventListener('change', () => {
    // 勾 All 三個都勾（錄製 ck-run-all）；取消 All 三個都取消（推測）
    for (const c of [errors, warnings, exclusions]) c.input.checked = all.input.checked;
    sync();
  });
  for (const c of [errors, warnings, exclusions]) c.input.addEventListener('change', sync);
  const showRow = hbox(kdLabel('Show:'), all.el, hbox(errors.el, badges.error), hbox(warnings.el, badges.warning), exclusions.el);
  showRow.classList.add('fp-ck-show');
  d.body.append(list, showRow);
  render();
  current = d;
  void d.show();
}

function check(text: string, value: boolean): { el: HTMLLabelElement; input: HTMLInputElement } {
  const input = Object.assign(document.createElement('input'), { type: 'checkbox', className: 'kd-check', checked: value });
  const el = document.createElement('label');
  el.className = 'kd-checkbox';
  el.append(input, document.createTextNode(text));
  return { el, input };
}

function badge(): HTMLElement {
  const b = document.createElement('span');
  b.className = 'fp-ck-badge';
  b.hidden = true;
  return b;
}

/** 換了文件：關掉對話框（KiCad 換封裝時標記也清掉），徽章回到還沒跑過的狀態。 */
export function closeFootprintChecker(): void {
  current?.cancel();
  ran = false;
}
