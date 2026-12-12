// Board Setup › Design Rules › Tuning Profiles（16-M）。版面照 KiCad 10.0.8（rec-pcb79 tpadd／tp1／tp2）：
// · 每個設定檔一個分頁（標題是名稱；名稱空白時是「Profile 」），分頁下面 + 🗑（新增、刪除目前的設定檔）。
// · 分頁內：Name、Type（Single／Differential）、Target impedance（ohms）；Enable time domain tuning（新設定檔是勾的）；
//   Track Propagation 表：Signal Layer｜Top Reference｜Bottom Reference｜Track Width｜（Differential 時 Diff Pair Gap）｜Unit Delay，
//   下面 + 🗑；Via Propagation：Global unit delay（ps/cm）；Via delay overrides 表：Signal Layer From｜Signal Layer To｜
//   Via Layer From｜Via Layer To｜Delay，下面 + 🗑。
// · 新的一列：Track 表的訊號層是還沒用過的第一個銅層（由上到下），上下參考層是它上、下的銅層（最外層那邊是 <None>）、
//   寬度／延遲 0（tp1：F.Cu／<None>／B.Cu／0 mm／0 ps/cm；tp2 第二列 B.Cu／F.Cu／<None>）；Via 表是 F.Cu／B.Cu／F.Cu／B.Cu／0 ps。
// · 名稱空白時不能離開這頁也不能按 OK：上方提示列「Tuning profile must have a name」（tpadd-nc）。
// · 存檔照 tuning-profile.ts（.kicad_pro 的 tuning_profiles）。
// 沒有做的：Track Width 格子裡依目標阻抗計算線寬的按鈕（KiCad 用疊層的阻抗計算，見 DECISIONS D16-13）。
import { CheckCtrl, ChoiceCtrl, TableGrid, TextCtrl, kdLabel, type GridColumn } from '@webos/kicad-ui';
import { readTuningProfiles, tuningProfileJson, type TuningProfileDef } from '@webos/pcb-core';
import { h } from '../../src/dom';
import { lenText, parseLen, type BsCtx, type BsPage } from './bs-common';
import { stackModel } from './bs-stackup';

const NONE = '<None>';
export const NAME_ERROR = 'Tuning profile must have a name';

/** 格子裡的數字（「70 ps/cm」「5 ps」「70」都可）。 */
const numOf = (t: string): number => {
  const v = Number.parseFloat(t);
  return Number.isFinite(v) ? v : 0;
};
const fmt = (v: number): string => String(Math.round(v * 1e6) / 1e6);

interface Editor {
  el: HTMLElement;
  tab: HTMLButtonElement;
  name: TextCtrl;
  type: ChoiceCtrl<'Single' | 'Differential'>;
  imp: TextCtrl;
  td: CheckCtrl;
  tracks: () => TableGrid;
  viaDelay: TextCtrl;
  vias: TableGrid;
}

export function tuningProfilesPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const units = d.units();
  const copper = (): string[] => stackModel(ctx).copper().map((r) => r.canon);
  const editors: Editor[] = [];
  let cur = -1;
  const tabs = h('div', { class: 'kd-tabs bs-tp-tabs', role: 'tablist' });
  const holder = h('div', { class: 'bs-tp-pages' });

  const select = (i: number): void => {
    cur = i;
    editors.forEach((e, j) => {
      e.el.hidden = j !== i;
      e.tab.classList.toggle('selected', j === i);
      e.tab.setAttribute('aria-selected', String(j === i));
    });
  };
  const tabTitle = (e: Pick<Editor, 'name'>): string => e.name.el.value.trim() || 'Profile ';

  function makeEditor(p: TuningProfileDef): Editor {
    const name = new TextCtrl(d, p.name, { cls: 'bs-tp-name' });
    const type = new ChoiceCtrl<'Single' | 'Differential'>(d, ['Single', 'Differential'], p.type === 1 ? 'Differential' : 'Single');
    const imp = new TextCtrl(d, fmt(p.targetImpedance), { cls: 'bs-tp-imp' });
    const td = new CheckCtrl(d, 'Enable time domain tuning', p.timeDomain);
    const tab = h('button', { type: 'button', class: 'kd-tab', role: 'tab' }, '') as HTMLButtonElement;
    // 表的列：訊號層、上參考、下參考、線寬、間距、延遲（間距欄在 Single 時藏起來）
    let rows: string[][] = p.layers.map((e) => [e.signal, e.top || NONE, e.bottom || NONE, lenText(e.width, units), lenText(e.gap, units), `${fmt(e.delay * 10)} ps/cm`]);
    const layerCol = (title: string, refs: boolean): GridColumn => ({ title, width: '1fr', kind: 'choice', choices: refs ? [NONE, ...copper()] : copper() });
    const trackBox = h('div', { class: 'bs-tp-grid' });
    let grid: TableGrid;
    const buildGrid = (): void => {
      if (grid) rows = grid.rows;
      const diff = type.value === 'Differential';
      grid = new TableGrid(
        d,
        [
          layerCol('Signal Layer', false),
          layerCol('Top Reference', true),
          layerCol('Bottom Reference', true),
          { title: 'Track Width', width: '1fr' },
          diff ? { title: 'Diff Pair Gap', width: '1fr' } : { title: '', width: '0', kind: 'hidden' },
          { title: 'Unit Delay', width: '1fr' },
        ],
        rows,
        { buttons: ['add', 'delete'], cls: 'bs-tp-tracks', newRow: (rs) => newTrackRow(rs) },
      );
      trackBox.replaceChildren(grid.el);
    };
    const newTrackRow = (rs: readonly (readonly string[])[]): string[] => {
      const cu = copper();
      const used = new Set(rs.map((r) => r[0]));
      const i = Math.max(0, cu.findIndex((c) => !used.has(c)));
      return [cu[i] ?? 'F.Cu', cu[i - 1] ?? NONE, cu[i + 1] ?? NONE, lenText(0, units), lenText(0, units), '0 ps/cm'];
    };
    buildGrid();
    type.select.addEventListener('change', buildGrid);
    const viaDelay = new TextCtrl(d, fmt(p.viaDelay * 10), { cls: 'bs-tp-via' });
    const viaCols: GridColumn[] = ['Signal Layer From', 'Signal Layer To', 'Via Layer From', 'Via Layer To'].map((t) => layerCol(t, false));
    const vias = new TableGrid(
      d,
      [...viaCols, { title: 'Delay', width: '1fr' }],
      p.overrides.map((o) => [o.sigFrom, o.sigTo, o.viaFrom, o.viaTo, `${fmt(o.delay)} ps`]),
      {
        buttons: ['add', 'delete'],
        cls: 'bs-tp-vias',
        newRow: () => {
          const cu = copper();
          const a = cu[0] ?? 'F.Cu';
          const b = cu[cu.length - 1] ?? 'B.Cu';
          return [a, b, a, b, '0 ps'];
        },
      },
    );
    const el = h(
      'div',
      { class: 'bs-tp-page' },
      h('div', { class: 'bs-tp-head' }, kdLabel('Name:'), name.el, h('span', { class: 'kd-fbar-fill' }), kdLabel('Type:'), type.el, h('span', { class: 'kd-fbar-fill' }), kdLabel('Target impedance:'), imp.el, kdLabel('ohms')),
      td.el,
      h('div', { class: 'bs-sep' }),
      h('div', { class: 'bs-tp-title' }, 'Track Propagation'),
      trackBox,
      h('div', { class: 'bs-tp-sash' }),
      h('div', { class: 'bs-tp-viahead' }, h('span', { class: 'bs-tp-title' }, 'Via Propagation'), h('span', { class: 'kd-fbar-fill' }), kdLabel('Global unit delay:'), viaDelay.el, kdLabel('ps/cm')),
      h('div', { class: 'bs-tp-title' }, 'Via delay overrides:'),
      vias.el,
    );
    const e: Editor = { el, tab, name, type, imp, td, tracks: () => grid, viaDelay, vias };
    tab.textContent = tabTitle(e);
    name.el.addEventListener('input', () => (tab.textContent = tabTitle(e)));
    tab.addEventListener('click', () => select(editors.indexOf(e)));
    return e;
  }

  const attach = (e: Editor, at: number): void => {
    editors.splice(at, 0, e);
    tabs.insertBefore(e.tab, tabs.children[at] ?? null);
    holder.insertBefore(e.el, holder.children[at] ?? null);
  };
  const detach = (e: Editor): void => {
    editors.splice(editors.indexOf(e), 1);
    e.tab.remove();
    e.el.remove();
  };

  for (const p of readTuningProfiles({ tuning_profiles: ctx.get('tuning_profiles') })) attach(makeEditor(p), editors.length);
  select(editors.length ? 0 : -1);

  const blank = (): TuningProfileDef => ({ name: '', type: 0, targetImpedance: 0, timeDomain: true, layers: [], viaDelay: 0, overrides: [] });
  const add = iconBtn('Add', 'M12 5v14M5 12h14', () => {
    const e = makeEditor(blank());
    const at = editors.length;
    const before = cur;
    attach(e, at);
    select(at);
    e.name.el.focus();
    d.undo.record({
      undo: () => {
        detach(e);
        select(Math.min(before, editors.length - 1));
      },
      redo: () => {
        attach(e, at);
        select(at);
      },
    });
  });
  const del = iconBtn('Delete', 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10v6M14 10v6', () => {
    const e = editors[cur];
    if (!e) return;
    const at = cur;
    detach(e);
    select(Math.min(at, editors.length - 1));
    d.undo.record({
      undo: () => {
        attach(e, at);
        select(at);
      },
      redo: () => {
        detach(e);
        select(Math.min(at, editors.length - 1));
      },
    });
  });

  const read = (e: Editor): TuningProfileDef => {
    const diff = e.type.value === 'Differential';
    const ref = (s: string | undefined): string => (!s || s === NONE ? '' : s);
    return {
      name: e.name.el.value.trim(),
      type: diff ? 1 : 0,
      targetImpedance: numOf(e.imp.el.value),
      timeDomain: e.td.input.checked,
      layers: e.tracks().rows.map((r) => ({
        signal: r[0] ?? 'F.Cu',
        top: ref(r[1]),
        bottom: ref(r[2]),
        width: parseLen(r[3] ?? '', units) ?? 0,
        gap: parseLen(r[4] ?? '', units) ?? 0,
        delay: numOf(r[5] ?? '') / 10,
      })),
      viaDelay: numOf(e.viaDelay.el.value) / 10,
      overrides: e.vias.rows.map((r) => ({ sigFrom: r[0] ?? '', sigTo: r[1] ?? '', viaFrom: r[2] ?? '', viaTo: r[3] ?? '', delay: numOf(r[4] ?? '') })),
    };
  };
  // Net Classes 頁的 Tuning Profile 選單跟著這裡的名稱
  ctx.shared.set('tuningProfileNames', () => editors.map((e) => e.name.el.value.trim()).filter(Boolean));
  const check = (): string | void => {
    const bad = editors.findIndex((e) => !e.name.el.value.trim());
    if (bad >= 0) {
      select(bad);
      return NAME_ERROR;
    }
  };

  return {
    el: h('div', { class: 'bs-page bs-fill bs-tprofiles' }, h('div', { class: 'bs-tp-book' }, tabs, holder), h('div', { class: 'kd-fbar' }, add, h('span', { class: 'kd-fbar-gap' }), del)),
    leave: check,
    apply() {
      const err = check();
      if (err) return err;
      const list = editors.map((e) => tuningProfileJson(read(e)));
      // 沒有改過時不寫（原本沒有 tuning_profiles 的專案不會多出空的清單）
      const before = readTuningProfiles({ tuning_profiles: ctx.get('tuning_profiles') }).map(tuningProfileJson);
      if (JSON.stringify(before) !== JSON.stringify(list)) ctx.set('tuning_profiles', { meta: { version: 0 }, tuning_profiles_impedance_geometric: list });
    },
  };
}

function iconBtn(title: string, path: string, run: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'kd-ibtn', title, 'aria-label': title }) as HTMLButtonElement;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2');
  svg.append(p);
  b.append(svg);
  b.addEventListener('click', run);
  return b;
}

