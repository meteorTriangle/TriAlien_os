// Footprint Properties 對話框（封裝編輯器版，D14-10，14-D）：General（欄位表、Metadata、Fabrication Attributes）、
// Layers、Clearance Overrides、Pad Connections、3D Models、Embedded Files 六個分頁。
// 版面由 KiCad 10.0.8 錄製（`rec-fpdlg.sh` 的 fpprops）；按 OK 一次寫回整個封裝（一步復原）。
import { SList, Sym, list, newUuid, sym, yesNo, type EdaEditor, type FootprintDoc, type Node } from '@webos/eda-core';
import { CheckCtrl, ChoiceCtrl, KiDialog, TableGrid, TextCtrl, UnitCtrl, formGrid, hbox, kdLabel, notebook, staticBox, vbox, type GridColumn } from '@webos/kicad-ui';
import { round6 } from '../shared/kicad-props';
import { DIALOG_LAYERS } from './item-dialogs';
import { parsePaste, pasteText } from './pad-dialog';
import { FP_TOP_ORDER, writeModels } from '@webos/fp-editor';
import { modelsTab, type ModelsTabDeps } from './fp-models-tab';

export interface FpPropsCtx {
  editor: EdaEditor;
  doc: FootprintDoc;
  /** 錯誤訊息（對話框不關）。 */
  error(msg: string): Promise<void>;
  /** 3D Models 分頁的預覽、瀏覽與路徑設定（14-F）；沒有時只有表格與數值。 */
  models3d?: Omit<ModelsTabDeps, 'shape'>;
}

let lastTab = 0;

const MANDATORY = ['Reference', 'Value', 'Datasheet', 'Description'];
const COMPONENT_TYPES: readonly [string, string | null][] = [
  ['Through hole', 'through_hole'],
  ['SMD', 'smd'],
  ['Unspecified', null],
];
const FAB_FLAGS: readonly [string, string][] = [
  ['Not in schematic', 'board_only'],
  ['Exclude from position files', 'exclude_from_pos_files'],
  ['Exclude from bill of materials', 'exclude_from_bom'],
  ['Do not populate', 'dnp'],
];
// 錄製的選項只有這四個（KiCad 10.0.8 的 Pad connection to zones）
const ZONE_CONNECT: readonly [string, number | null][] = [
  ['Use zone setting', null],
  ['Solid', 2],
  ['Thermal relief', 1],
  ['None', 0],
];
/** KiCad 10 封裝頂層欄位的寫出順序（官方庫實測）。 */
const TOP_ORDER: readonly string[] = FP_TOP_ORDER;
/** `(attr …)` 內的順序（`rec-fpprops.sh` fpp-attr：全部勾選後 KiCad 10.0.8 寫出的順序）。 */
const ATTR_ORDER = ['smd', 'through_hole', 'board_only', 'exclude_from_pos_files', 'exclude_from_bom', 'allow_missing_courtyard', 'dnp', 'allow_soldermask_bridges'];
const MANAGED_ATTRS = ATTR_ORDER;

const layerName = (id: string): string => DIALOG_LAYERS.find((l) => l.value === id)?.label ?? id;
const layerFile = (name: string): string => DIALOG_LAYERS.find((l) => l.label === name)?.value ?? name;
const mm = (v: number): string => `${round6(v)} mm`;
const parseMm = (t: string, f: number): number => {
  const v = Number.parseFloat(t);
  return Number.isFinite(v) ? v : f;
};
const isHidden = (p: SList): boolean => p.child('hide')?.argText(0) === 'yes' || p.flag('hide') || !!p.child('effects')?.flag('hide');

/** `(property …)` → 欄位表的一列：名稱、值、Show、寬、高、線寬、層。 */
function fieldRow(p: SList): string[] {
  const f = p.child('effects')?.child('font');
  const size = f?.child('size');
  return [p.argText(0) ?? '', p.argText(1) ?? '', isHidden(p) ? '' : 'true', mm(size ? size.argNum(1) : 1.27), mm(size ? size.argNum(0) : 1.27), mm(f?.num('thickness', 0) ?? 0), layerName(p.text('layer') ?? 'F.Fab')];
}

const COLS: GridColumn[] = [
  { title: 'Name', width: '100px' },
  { title: 'Value', width: '1fr' },
  { title: 'Show', width: '84px', kind: 'check' },
  { title: 'Width', width: '84px' },
  { title: 'Height', width: '84px' },
  { title: 'Thickness', width: '76px' },
  { title: 'Layer', width: '100px', kind: 'choice', choices: DIALOG_LAYERS.map((l) => l.label) },
];

export async function footprintPropertiesDialog(ctx: FpPropsCtx): Promise<boolean> {
  const { doc } = ctx;
  const root = doc.root;
  const props = root.children('property');
  const d = new KiDialog({
    title: 'Footprint Properties',
    ok: 'OK',
    cancel: 'Cancel',
    className: 'fp-props-dialog',
    onOk: () => {
      if ((name.value ?? '').trim() === '') {
        void ctx.error('Footprint must have a name.');
        return false;
      }
      return true;
    },
  });

  // ── General ──
  const fields = new TableGrid(d, COLS, props.map(fieldRow), {
    buttons: ['add', 'delete'],
    // KiCad 10.0.8（fpp-addfield）：名稱 Field<目前列數>、顯示、1×1 mm、線寬 0.1、F.Silkscreen
    newRow: (rows) => [nextField(rows.map((r) => r[0] ?? ''), rows.length), '', 'true', mm(1), mm(1), mm(0.1), layerName('F.SilkS')],
    canDelete: (i) => i >= MANDATORY.length,
    fixedCell: (i, c) => c === 0 && i < MANDATORY.length,
  });
  const name = new TextCtrl(d, doc.name);
  const descr = new TextCtrl(d, root.text('descr') ?? '');
  const tags = new TextCtrl(d, root.text('tags') ?? '');
  const attrs = (root.child('attr')?.atoms() ?? []).map((a) => (a instanceof Sym ? a.text : String(a)));
  const ctype = new ChoiceCtrl<string>(d, COMPONENT_TYPES.map(([l]) => l), COMPONENT_TYPES.find(([, t]) => t !== null && attrs.includes(t))?.[0] ?? 'Unspecified');
  const flags = FAB_FLAGS.map(([label, token]) => [token, new CheckCtrl(d, label, attrs.includes(token))] as const);
  const general = vbox(
    staticBox('Fields', fields.el),
    hbox(
      staticBox('Metadata', formGrid('auto 1fr', kdLabel('Footprint name:'), name.el, kdLabel('Description:'), descr.el, kdLabel('Keywords:'), tags.el)),
      staticBox('Fabrication Attributes', vbox(hbox(kdLabel('Component type:'), ctype.el), ...flags.map(([, c]) => c.el))),
    ),
  );
  general.classList.add('fp-props-general');

  // ── Layers ──
  const userLayers = DIALOG_LAYERS.filter((l) => !l.value.endsWith('.Cu'));
  const privLayers = new TableGrid(
    d,
    [{ title: 'Layer', width: '1fr', kind: 'choice', choices: userLayers.map((l) => l.label) }],
    (root.child('private_layers')?.atoms() ?? []).map((a) => [layerName(String(a instanceof Sym ? a.text : a))]),
    { buttons: ['add', 'delete'], header: false, newRow: () => [userLayers.find((l) => l.value.startsWith('User.'))?.label ?? 'User.1'] },
  );
  const stackup = new CheckCtrl(d, 'Use custom stackup', false);
  stackup.el.title = '自訂 stackup 尚未支援（14-D）';
  const copperCount = new ChoiceCtrl<string>(d, Array.from({ length: 16 }, (_, i) => String(2 * (i + 1))), '2');
  stackup.disabled = true;
  copperCount.disabled = true;
  const layers = hbox(
    staticBox('Custom Layers', vbox(stackup.el, hbox(kdLabel('Copper layers'), copperCount.el), staticBox('User Layers', kdLabel('')))),
    staticBox('Private Layers', privLayers.el),
  );
  layers.classList.add('fp-props-layers');

  // ── Clearance Overrides ──
  const num = (k: string): number | null => (root.child(k) ? root.num(k) : null);
  const clr = new UnitCtrl(d, num('clearance'), { blank: true });
  const mask = new UnitCtrl(d, num('solder_mask_margin'), { blank: true });
  const bridges = new CheckCtrl(d, 'Allow bridged solder mask apertures between pads', attrs.includes('allow_soldermask_bridges'));
  const paste = new TextCtrl(d, pasteText(num('solder_paste_margin'), num('solder_paste_margin_ratio')));
  const courtyard = new CheckCtrl(d, 'Exempt from courtyard requirement', attrs.includes('allow_missing_courtyard'));
  const clearance = vbox(
    staticBox(
      'Clearances',
      kdLabel('Leave values blank to use netclass values.'),
      formGrid('auto auto auto', kdLabel('Pad clearance:'), clr.el, clr.unitEl, kdLabel('Solder mask expansion:'), mask.el, mask.unitEl),
      bridges.el,
      formGrid('auto auto auto', kdLabel('Solder paste clearance:'), paste.el, kdLabel('')),
      kdLabel('Note: solder mask and paste values are used only for pads on copper layers.'),
    ),
    staticBox('Courtyards', courtyard.el),
  );

  // ── Pad Connections ──
  const zone = new ChoiceCtrl<string>(d, ZONE_CONNECT.map(([l]) => l), ZONE_CONNECT.find(([, v]) => v === num('zone_connect'))?.[0] ?? 'Use zone setting');
  const netTies = new TableGrid(d, [{ title: 'Pad group', width: '1fr' }], (root.child('net_tie_pad_groups')?.atoms() ?? []).map((a) => [String(a)]), {
    buttons: ['add', 'delete'],
    header: false,
    newRow: () => [''],
  });
  const jumpers = new CheckCtrl(d, 'All pads with duplicate numbers are jumpers', root.child('duplicate_pad_numbers_are_jumpers')?.argText(0) === 'yes');
  const jumperGroups = new TableGrid(
    d,
    [{ title: 'Pad group', width: '1fr' }],
    (root.child('jumper_pad_groups')?.lists() ?? []).map((g) => [g.items.map((a) => String(a instanceof Sym ? a.text : a)).join(', ')]),
    { buttons: ['add', 'delete'], header: false, newRow: () => [''] },
  );
  const connections = vbox(
    staticBox('Connection to Copper Zones', hbox(kdLabel('Pad connection to zones:'), zone.el)),
    staticBox('Net Ties', kdLabel('Pad groups allowed to short different nets:'), netTies.el),
    staticBox('Jumpers', jumpers.el, kdLabel('Explicit jumper pad groups:'), jumperGroups.el),
  );
  connections.classList.add('fp-props-connections');

  // ── 3D Models（14-F）；Embedded Files 只列出 ──
  const models = modelsTab(d, root, { shape: doc.shape(), ...ctx.models3d });
  const MODELS_TAB = 4;
  const embedFonts = new CheckCtrl(d, 'Embed fonts', root.child('embedded_fonts')?.argText(0) === 'yes');
  const embedded = vbox(
    new TableGrid(d, [{ title: 'Filename', width: '1fr', kind: 'fixed' }, { title: 'Internal Reference', width: '1fr', kind: 'fixed' }], (root.child('embedded_files')?.children('file') ?? []).map((f) => [f.text('name') ?? '', `kicad-embed://${f.text('name') ?? ''}`]), { buttons: [] }).el,
    embedFonts.el,
  );

  d.body.append(
    notebook(
      [
        { title: 'General', el: general },
        { title: 'Layers', el: layers },
        { title: 'Clearance Overrides', el: clearance },
        { title: 'Pad Connections', el: connections },
        { title: '3D Models', el: models.el },
        { title: 'Embedded Files', el: embedded },
      ],
      {
        initial: lastTab,
        onSelect: (i) => {
          lastTab = i;
          if (i === MODELS_TAB) models.activate();
        },
      },
    ),
  );
  d.initialFocus = name.el;
  // 3D 預覽需要版面已經排好（WebGL 畫布的大小）：對話框出現後才建立
  if (lastTab === MODELS_TAB) requestAnimationFrame(() => models.activate());
  let accepted: boolean;
  try {
    accepted = await d.show();
  } finally {
    models.dispose();
  }
  if (!accepted) return false;
  const modelRefs = models.models();

  const rows = fields.rows;
  ctx.editor.edit('Edit footprint properties', [root], () => {
    // 欄位：刪除、修改、新增（新欄位放在最後一個欄位之後）
    const keep = new Set<SList>();
    rows.forEach((r, i) => {
      let p = i < props.length ? props.find((q) => q.argText(0) === r[0]) ?? props[i] : undefined;
      if (!p || keep.has(p)) {
        p = list('property', r[0] ?? '', r[1] ?? '', list('at', 0, 0, 0), list('layer', layerFile(r[6] ?? 'F.SilkS')), list('uuid', newUuid()), list('effects', list('font', list('size', 1, 1), list('thickness', 0.1))));
        const last = root.children('property').at(-1);
        root.items.splice(last ? root.items.indexOf(last) + 1 : 2, 0, p);
      }
      keep.add(p);
      writeField(p, r, i < MANDATORY.length);
    });
    for (const p of props) if (!keep.has(p)) root.remove(p);
    const nm = (name.value ?? '').trim();
    if (nm && nm !== doc.name) doc.name = nm;
    // 封裝層級欄位依 KiCad 10 的寫出順序插入（官方庫 15,468 個封裝的頂層順序）
    const put = (k: string, args: Node[] | null): void => {
      if (args === null) root.removeChild(k);
      else root.set(k, args, TOP_ORDER.slice(0, TOP_ORDER.indexOf(k)));
    };
    const setText = (k: string, v: string): void => {
      if (v === '' && !root.child(k)) return;
      put(k, [v]);
    };
    setText('descr', descr.value ?? '');
    setText('tags', tags.value ?? '');
    const n = (v: number | null): Node[] | null => (v === null ? null : [round6(v)]);
    const pp = parsePaste(paste.value ?? '');
    put('solder_mask_margin', n(mask.value));
    put('solder_paste_margin', n(pp.pasteMargin));
    put('solder_paste_margin_ratio', pp.pasteRatio === null ? null : [Number(pp.pasteRatio.toFixed(10))]);
    put('clearance', n(clr.value));
    put('zone_connect', n(ZONE_CONNECT.find(([l]) => l === zone.value)?.[1] ?? null));
    const t = COMPONENT_TYPES.find(([l]) => l === ctype.value)?.[1] ?? null;
    const on = new Set<string>([
      ...attrs.filter((x) => !MANAGED_ATTRS.includes(x)),
      ...(t ? [t] : []),
      ...flags.filter(([, c]) => c.value === true).map(([tok]) => tok),
      ...(bridges.value === true ? ['allow_soldermask_bridges'] : []),
      ...(courtyard.value === true ? ['allow_missing_courtyard'] : []),
    ]);
    const order = (x: string): number => (ATTR_ORDER.includes(x) ? ATTR_ORDER.indexOf(x) : ATTR_ORDER.length);
    put('attr', on.size ? [...on].sort((x, y) => order(x) - order(y)).map((x) => sym(x)) : null);
    const priv = privLayers.rows.map((r) => layerFile(r[0] ?? '')).filter((l) => l !== '');
    put('private_layers', priv.length ? [...new Set(priv)] : null);
    const ties = netTies.rows.map((r) => (r[0] ?? '').trim()).filter((g) => g !== '');
    put('net_tie_pad_groups', ties.length ? ties : null);
    if (jumpers.value === true || root.child('duplicate_pad_numbers_are_jumpers')) put('duplicate_pad_numbers_are_jumpers', [yesNo(jumpers.value === true)]);
    const groups = jumperGroups.rows
      .map((r) => (r[0] ?? '').split(',').map((x) => x.trim()).filter((x) => x !== ''))
      .filter((g) => g.length > 0);
    put('jumper_pad_groups', groups.length ? groups.map((g) => new SList(g)) : null);
    if (embedFonts.value === true || root.child('embedded_fonts')) root.set('embedded_fonts', [yesNo(embedFonts.value === true)]);
    writeModels(root, modelRefs);
  });
  return true;
}

/** `Field<n>`，n 從目前的列數起算（KiCad 的 GetUserFieldName(列數)）；已被用掉時往後找（KiCad 這時的行為未錄製）。 */
function nextField(names: readonly string[], start: number): string {
  for (let i = Math.max(1, start); ; i++) if (!names.includes(`Field${i}`)) return `Field${i}`;
}

/** 欄位表的一列寫回 `(property …)`：只改有差的部分。 */
function writeField(p: SList, r: readonly string[], mandatory: boolean): void {
  const [nm = '', value = '', show = '', w = '', h = '', th = '', layer = ''] = r;
  if (!mandatory && nm !== p.argText(0)) p.items[1] = nm;
  if (value !== p.argText(1)) p.items[2] = value;
  if ((show === 'true') === isHidden(p)) {
    if (show === 'true') p.removeChild('hide');
    else p.set('hide', [yesNo(true)], ['layer', 'unlocked', 'at']);
  }
  const lf = layerFile(layer);
  if (lf !== p.text('layer')) p.set('layer', [lf], ['unlocked', 'at']);
  const e = p.child('effects') ?? p.set('effects', [list('font', list('size', 1, 1))]);
  const f = e.child('font') ?? e.set('font', [list('size', 1, 1)]);
  const size = f.child('size');
  const cw = size ? size.argNum(1) : 1.27;
  const ch = size ? size.argNum(0) : 1.27;
  const nw = parseMm(w, cw);
  const nh = parseMm(h, ch);
  if (nw !== cw || nh !== ch) f.set('size', [round6(nh), round6(nw)], ['face']);
  const ct = f.num('thickness', 0);
  const nt = parseMm(th, ct);
  if (nt !== ct) {
    if (nt === 0) f.removeChild('thickness');
    else f.set('thickness', [round6(nt)], ['size']);
  }
}
