// 多通道（15-H3）的兩個對話框：Generate Multichannel Rule Areas（612×541）與 Repeat Multichannel Layout（522×443）。
// 版面照 KiCad 10.0.8 的控制項樹（rec-pcb35 gentabs-sheets／-cc／-groups、rep-dlg；rec-pcb36 repick-dlg）。
import { CheckCtrl, ChoiceCtrl, KiDialog, TableGrid, kdLabel, notebook } from '@webos/kicad-ui';
import { REPEAT_DEFAULTS, type McSource, type RepeatOptions } from '@webos/pcb-core';

// ── Generate Multichannel Rule Areas ──────────────────────────────────

export interface GenerateDialogData {
  sheets: { path: string; file: string }[];
  classes: string[];
  groups: string[];
}

export interface GenerateDialogValues {
  sources: McSource[];
  replace: boolean;
  group: boolean;
}

/**
 * 三頁：Sheets（Generate｜Sheet Path｜Sheet Name）、Component Classes（Generate｜Component Class）、Groups（Generate｜Name）；
 * 下方 Replace existing placement rule areas、Group footprints with their placement rule areas（Groups 頁時停用：gentabs-groups），
 * 都預設不勾、列也都不勾（gentabs-sheets）。產生的是目前這一頁勾選的列（推定）。
 */
export async function generateRuleAreasDialog(data: GenerateDialogData): Promise<GenerateDialogValues | null> {
  let result: GenerateDialogValues | null = null;
  let page = 0;
  const d: KiDialog = new KiDialog({
    title: 'Generate Multichannel Rule Areas',
    className: 'pcb-mc-generate',
    onOk: () => {
      const pick = (g: TableGrid, kind: McSource['kind'], col: number): McSource[] =>
        g.rows.filter((r) => r[0] === 'true').map((r) => ({ kind, name: r[col]! }));
      const sources = page === 0 ? pick(sheets, 'sheet', 1) : page === 1 ? pick(classes, 'class', 1) : pick(groups, 'group', 1);
      result = { sources, replace: replace.input.checked, group: page !== 2 && group.input.checked };
    },
  });
  const sheets = new TableGrid(
    d,
    [
      { title: 'Generate', width: '72px', kind: 'check' },
      { title: 'Sheet Path', width: '78px', kind: 'fixed' },
      { title: 'Sheet Name', width: '207px', kind: 'fixed' },
    ],
    data.sheets.map((s) => ['', s.path, s.file]),
    { cls: 'pcb-mc-grid' },
  );
  const classes = new TableGrid(
    d,
    [
      { title: 'Generate', width: '72px', kind: 'check' },
      { title: 'Component Class', width: '1fr', kind: 'fixed' },
    ],
    data.classes.map((c) => ['', c]),
    { cls: 'pcb-mc-grid' },
  );
  const groups = new TableGrid(
    d,
    [
      { title: 'Generate', width: '72px', kind: 'check' },
      { title: 'Name', width: '1fr', kind: 'fixed' },
    ],
    data.groups.map((g) => ['', g]),
    { cls: 'pcb-mc-grid' },
  );
  const replace = new CheckCtrl(d, 'Replace existing placement rule areas', false);
  const group = new CheckCtrl(d, 'Group footprints with their placement rule areas', false);
  const book = notebook(
    [
      { title: 'Sheets', el: sheets.el },
      { title: 'Component Classes', el: classes.el },
      { title: 'Groups', el: groups.el },
    ],
    {
      onSelect: (i) => {
        page = i;
        group.disabled = i === 2;
      },
    },
  );
  d.body.append(book, replace.el, group.el);
  // 開啟時焦點在表格第一格（勾選框，gentabs-sheets 只有焦點框）
  d.initialFocus = sheets.el.querySelector<HTMLElement>('.kd-fcheck');
  return (await d.show()) ? result : null;
}

// ── Repeat Multichannel Layout ────────────────────────────────────────

export interface RepeatTargetRow {
  name: string;
  /** Status 欄（rec-pcb35 rep-dlg：三個目標都是 OK）。 */
  status: string;
  details: string;
}

export interface RepeatDialogData {
  refName: string;
  /** Anchor footprint 下拉的選項：參考區的參考編號，字串排序（rep-dlg：C10、C11…C13、C5…C9、IC2、J1、R10…）。 */
  refs: string[];
  targets: RepeatTargetRow[];
}

export interface RepeatDialogValues extends RepeatOptions {
  /** 勾選的目標（targets 的索引）。 */
  targets: number[];
}

// 同一個工作階段記住選項（目標清單每次重新列出）
let repeatState: RepeatOptions = { ...REPEAT_DEFAULTS };

/**
 * Reference rule area: 名稱；Anchor footprint: 下拉（第一個是空白，預設空白）；Target areas: 表格（Copy｜Target Rule Area｜Status｜
 * Details，預設全勾）；Copy footprint placement ☑、Copy routing ☑、　Restrict to routing connected within the area ☐（縮排，跟著
 * Copy routing 啟用，推定）、Copy other items ☑；空一段後 Group items with their target rule areas ☐、Include locked items ☑。
 */
export async function repeatLayoutDialog(data: RepeatDialogData): Promise<RepeatDialogValues | null> {
  let result: RepeatDialogValues | null = null;
  const s = repeatState;
  const d: KiDialog = new KiDialog({
    title: 'Repeat Multichannel Layout',
    className: 'pcb-mc-repeat',
    onOk: () => {
      const v: RepeatOptions = {
        anchor: anchor.value ?? '',
        copyPlacement: !!place.value,
        copyRouting: !!routing.value,
        connectedOnly: !!connected.value,
        copyOther: !!other.value,
        groupItems: !!grp.value,
        includeLocked: !!locked.value,
      };
      repeatState = { ...v, anchor: '' };
      result = { ...v, targets: grid.rows.flatMap((r, i) => (r[0] === 'true' ? [i] : [])) };
    },
  });
  const anchor = new ChoiceCtrl<string>(d, [{ value: '', label: '' }, ...data.refs.map((r) => ({ value: r, label: r }))], '');
  const grid = new TableGrid(
    d,
    [
      { title: 'Copy', width: '41px', kind: 'check' },
      { title: 'Target Rule Area', width: '332px', kind: 'fixed' },
      { title: 'Status', width: '55px', kind: 'fixed' },
      { title: 'Details', width: '55px', kind: 'fixed' },
    ],
    data.targets.map((t) => ['true', t.name, t.status, t.details]),
    { cls: 'pcb-mc-grid pcb-mc-targets' },
  );
  const place = new CheckCtrl(d, 'Copy footprint placement', s.copyPlacement);
  const routing = new CheckCtrl(d, 'Copy routing', s.copyRouting);
  const connected = new CheckCtrl(d, 'Restrict to routing connected within the area', s.connectedOnly);
  const other = new CheckCtrl(d, 'Copy other items', s.copyOther);
  const grp = new CheckCtrl(d, 'Group items with their target rule areas', s.groupItems);
  const locked = new CheckCtrl(d, 'Include locked items', s.includeLocked);
  connected.el.classList.add('pcb-mc-indent');
  connected.disabled = !s.copyRouting;
  routing.onChange((v) => (connected.disabled = !v));
  grp.el.classList.add('pcb-mc-gap');
  // 標籤欄：Reference rule area: 在 x 11、Anchor footprint: 縮排到 x 26，值都從 x 149 開始（rep-dlg）
  const head = document.createElement('div');
  head.className = 'pcb-mc-head';
  const anchorLabel = kdLabel('Anchor footprint:');
  anchorLabel.classList.add('pcb-mc-anchor-label');
  head.append(kdLabel('Reference rule area:'), kdLabel(data.refName), anchorLabel, anchor.el);
  d.body.append(head, kdLabel('Target areas:'), grid.el, place.el, routing.el, connected.el, other.el, grp.el, locked.el);
  d.initialFocus = grid.el.querySelector<HTMLElement>('.kd-fcheck');
  return (await d.show()) ? result : null;
}
