// 封裝編輯器的 Properties 面板與訊息面板內容（D14-3，KiCad 10.0.8 的 Footprint Editor）。
// 版面（分組、列名、順序、預設值）由 `scripts/kicad10-ui/dialogs/rec-fpedit3.sh`、`rec-fpedit4.sh` 錄到的截圖抄錄
// （wxPropertyGrid 不在 AT-SPI 裡），記錄在 `kicad-ui/kicad10/panels/properties.md`；不依賴 DOM。
//
// - 沒有選取：面板是封裝本身（Footprint），訊息面板是封裝名稱、庫、焊盤數、Doc、Keywords。
// - 單選：焊盤（Pad）、圖形（Segment／Rectangle／Circle／Arc／Polygon／Curve）、文字（Text，含 Reference、Value）。
// - 多選：只留每個物件都有的列（同分組、同名稱），值不同顯示 `<...>`；修改套用到全部，一步復原。
import { SList, Sym, getAt, list, setAt, sym, yesNo, type EdaEditor, type FootprintDoc } from '@webos/eda-core';
import { BOARD_LAYERS, layerInfo, padArea, type FpItem } from '@webos/fp-editor';
import type { PropGroup } from '@webos/kicad-ui';
import { LINE_STYLES, mergeRowGroups, roRow as ro, round6, rowMaker, setStroke, type Row, type RowGroup } from '../shared/kicad-props';

export interface FpPropContext {
  editor: EdaEditor;
  doc: FootprintDoc;
  /** 庫名（沒有庫時空字串）。 */
  libName: string;
  /** 修改之後通知（重畫、更新面板）。 */
  changed(): void;
}

/** 面板顯示用的層名（`F.SilkS` → `F.Silkscreen`）。 */
export const layerLabel = (id: string): string => layerInfo(id)?.name ?? id;
export const layerId = (label: string): string => BOARD_LAYERS.find((l) => l.name === label)?.id ?? label;

/** 面板上方標題：選取物件的種類；沒有選取時是封裝本身。 */
export function itemTitle(it: FpItem): string {
  switch (it.kind) {
    case 'pad':
      return 'Pad';
    case 'line':
      return 'Segment';
    case 'rect':
      return 'Rectangle';
    case 'circle':
      return 'Circle';
    case 'arc':
      return 'Arc';
    case 'poly':
      return 'Polygon';
    case 'bezier':
      return 'Curve';
    case 'textbox':
      return 'Text Box';
    default:
      return 'Text';
  }
}

type Edit = (label: string, fn: () => void) => void;
/** 唯讀的 choice 列（帶選項清單，用於尚未支援編輯的列）。 */
const roc = (name: string, value: string, choices: readonly string[]): Row => ({ name, type: 'choice', value, readOnly: true, choices });
type Maker = ReturnType<typeof rowMaker>;

/** 面板的標題與分組：沒有選取＝封裝；多選＝每個物件都有的欄位。 */
export function fpSelectionProps(sel: readonly FpItem[], ctx: FpPropContext): { title: string; groups: PropGroup[] } {
  if (sel.length === 0) return { title: 'Footprint', groups: footprintGroups(ctx) };
  if (sel.length === 1) {
    const it = sel[0]!;
    const edit: Edit = (label, fn) => ctx.editor.edit(label, [it.node], fn);
    return { title: itemTitle(it), groups: itemGroups(it, rowMaker(ctx.changed), edit) };
  }
  const lists = sel.map((it) => itemGroups(it, rowMaker(() => undefined), (_l, fn) => fn()));
  return {
    title: `${sel.length} objects selected`,
    groups: mergeRowGroups(lists, (name, fn) => ctx.editor.edit(name, sel.map((i) => i.node), fn), ctx.changed),
  };
}

// ───────────── 封裝本身 ─────────────

const ATTR_ROWS: readonly [string, string][] = [
  ['Not in Schematic', 'board_only'],
  ['Exclude From Position Files', 'exclude_from_pos_files'],
  ['Exclude From Bill of Materials', 'exclude_from_bom'],
  ['Do not Populate', 'dnp'],
];

/** 封裝名稱去掉庫前綴（板子裡的封裝存成 `lib:name`，庫檔案裡只有 `name`）。 */
const bareName = (n: string): string => n.slice(n.indexOf(':') + 1);
/** Library Link 欄：`庫:名稱`；沒有庫（新封裝）時只有名稱。 */
const libLink = (ctx: FpPropContext): string => {
  const n = ctx.doc.shape().name;
  return n.includes(':') || !ctx.libName ? n : `${ctx.libName}:${n}`;
};

/** `(zone_connect n)` ↔ 面板文字（下拉清單實測 10.0.8，封裝與焊盤相同）。 */
const ZONE_CONNECT: readonly [string, number | undefined][] = [
  ['Inherited', undefined],
  ['None', 0],
  ['Thermal reliefs', 1],
  ['Solid', 2],
  ['Thermal reliefs for PTH', 3],
];

function footprintGroups(ctx: FpPropContext): RowGroup[] {
  const { doc } = ctx;
  const root = doc.root;
  const s = doc.shape();
  const row = rowMaker(ctx.changed);
  const edit: Edit = (label, fn) => ctx.editor.edit(label, [root], fn);
  const propNode = (name: string): SList | undefined => root.children('property').find((p) => p.argText(0) === name);
  const setField = (name: string, v: string): void =>
    edit(`set ${name}`, () => {
      const p = propNode(name);
      if (p) p.items[2] = v;
    });
  const fieldRow = (name: string): Row => (propNode(name) ? row(name, 'text', propNode(name)!.argText(1) ?? '', (v) => setField(name, String(v))) : ro(name, 'text', ''));
  const has = (a: string): boolean => s.attr.includes(a);
  const setAttr = (token: string, on: boolean): void =>
    edit('set attribute', () => {
      const cur = (root.child('attr')?.atoms() ?? []).map((a) => (a instanceof Sym ? a.text : String(a)));
      const next = on ? [...new Set([...cur, token])] : cur.filter((x) => x !== token);
      if (next.length) root.set('attr', next.map((x) => sym(x)), ['tags', 'property', 'path']);
      else root.removeChild('attr');
    });
  const num = (k: string): number | null => (root.child(k) ? root.num(k) : null);
  const setNum = (k: string, v: number | null, after: string[]): void =>
    edit(`set ${k}`, () => {
      if (v === null || Number.isNaN(v)) root.removeChild(k);
      else root.set(k, [round6(v)], after);
    });
  const OV_AFTER = ['attr', 'tags', 'property', 'path', 'solder_mask_margin', 'solder_paste_margin', 'solder_paste_margin_ratio', 'clearance'];
  const zone = num('zone_connect');
  const extra = [...s.properties.keys()].filter((k) => !['Reference', 'Value', 'Datasheet', 'Description'].includes(k));
  return [
    { name: 'Basic Properties', rows: [ro('Position X', 'length', round6(s.at.x)), ro('Position Y', 'length', round6(s.at.y))] },
    { name: 'Fields', rows: [fieldRow('Reference'), fieldRow('Value'), fieldRow('Datasheet'), fieldRow('Description'), ...extra.map(fieldRow)] },
    {
      name: 'Footprint Properties',
      rows: [
        ro('Library Link', 'text', libLink(ctx)),
        row('Library Description', 'text', s.descr, (v) => edit('set description', () => void root.set('descr', [String(v)], ['layer']))),
        row('Keywords', 'text', s.tags, (v) => edit('set keywords', () => void root.set('tags', [String(v)], ['layer', 'descr']))),
      ],
    },
    { name: 'Attributes', rows: ATTR_ROWS.map(([label, token]) => row(label, 'bool', has(token), (v) => setAttr(token, !!v))) },
    {
      name: 'Overrides',
      rows: [
        row('Exempt From Courtyard Requirement', 'bool', has('allow_missing_courtyard'), (v) => setAttr('allow_missing_courtyard', !!v)),
        row('Clearance Override', 'length', num('clearance'), (v) => setNum('clearance', Number(v), OV_AFTER.slice(0, 7))),
        row('Solderpaste Margin Override', 'length', num('solder_paste_margin'), (v) => setNum('solder_paste_margin', Number(v), OV_AFTER.slice(0, 5))),
        row('Solderpaste Margin Ratio Override', 'text', num('solder_paste_margin_ratio') === null ? '' : String(num('solder_paste_margin_ratio')), (v) => setNum('solder_paste_margin_ratio', v === '' ? null : Number(v), OV_AFTER.slice(0, 6))),
        row(
          'Zone Connection Style',
          'choice',
          ZONE_CONNECT.find(([, n]) => n === (zone ?? undefined))?.[0] ?? 'Inherited',
          (v) => setNum('zone_connect', ZONE_CONNECT.find(([n]) => n === v)?.[1] ?? null, OV_AFTER),
          { choices: ZONE_CONNECT.map(([n]) => n) },
        ),
      ],
    },
  ];
}

// ───────────── 物件 ─────────────

export function itemGroups(it: FpItem, row: Maker, edit: Edit): RowGroup[] {
  if (it.kind === 'pad') return padGroups(it, row, edit);
  if (it.kind === 'text' || it.kind === 'field' || it.kind === 'textbox') return textGroups(it, row, edit);
  return shapeGroups(it, row, edit);
}

/** Layer 下拉（實測順序）：`Inner layers` 在 F.Cu 與 B.Cu 之間，沒有 User.1–9。 */
const LAYER_CHOICES = ['F.Cu', 'Inner layers', 'B.Cu', 'F.Adhesive', 'B.Adhesive', 'F.Paste', 'B.Paste', 'F.Silkscreen', 'B.Silkscreen', 'F.Mask', 'B.Mask', 'User.Drawings', 'User.Comments', 'User.Eco1', 'User.Eco2', 'Edge.Cuts', 'Margin', 'F.Courtyard', 'B.Courtyard', 'F.Fab', 'B.Fab'];

const layerRow = (it: FpItem, row: Maker, edit: Edit): Row =>
  row('Layer', 'choice', layerLabel(it.layer), (v) => edit('set layer', () => void it.node.set('layer', [layerId(String(v))], ['at', 'start', 'mid', 'end', 'center', 'pts', 'size', 'stroke', 'fill'])), {
    choices: LAYER_CHOICES,
  });

/** 以「檔案值 ↔ 面板文字」表建立 choice 列。 */
function choiceTable(table: readonly [string, string][], v: string): string {
  return table.find(([k]) => k === v)?.[1] ?? v;
}

// 焊盤（Pad）
const PAD_TYPES: readonly [string, string][] = [
  ['thru_hole', 'Through-hole'],
  ['smd', 'SMD'],
  ['connect', 'Edge connector'],
  ['np_thru_hole', 'NPTH, mechanical'],
];
/** Pad Shape 的下拉（實測）；「Chamfered rectangle」在檔案裡是 `roundrect` 加 `chamfer`，自訂形狀依錨點分兩種。 */
const PAD_SHAPES: readonly string[] = ['Circle', 'Rectangle', 'Oval', 'Trapezoid', 'Rounded rectangle', 'Chamfered rectangle', 'Custom (circular base)', 'Custom (rectangular base)'];
const FAB_PROPS: readonly [string, string | null][] = [
  ['None', null],
  ['BGA pad', 'pad_prop_bga'],
  ['Fiducial, global to board', 'pad_prop_fiducial_glob'],
  ['Fiducial, local to footprint', 'pad_prop_fiducial_loc'],
  ['Test point pad', 'pad_prop_testpoint'],
  ['Heatsink pad', 'pad_prop_heatsink'],
  ['Castellated pad', 'pad_prop_castellated'],
  ['Mechanical pad', 'pad_prop_mechanical'],
  ['Press-fit pad', 'pad_prop_pressfit'],
];
const COPPER_LAYER_MODES = ['All copper layers', 'Connected layers only', 'Front, back and connected layers', 'Start and end layers only'];
const BACKDRILL_MODES = ['No backdrill', 'Backdrill bottom', 'Backdrill top', 'Backdrill both'];
const POST_MACHINING = ['Not post-machined', 'Counterbore', 'Countersink'];

/** 檔案的焊盤形狀 → 面板文字。 */
function padShapeLabel(n: SList): string {
  const shape = n.argText(2) ?? '';
  switch (shape) {
    case 'circle':
      return 'Circle';
    case 'rect':
      return 'Rectangle';
    case 'oval':
      return 'Oval';
    case 'trapezoid':
      return 'Trapezoid';
    case 'roundrect':
      return n.child('chamfer') || n.child('chamfer_ratio') ? 'Chamfered rectangle' : 'Rounded rectangle';
    case 'custom':
      return n.child('options')?.text('anchor') === 'circle' ? 'Custom (circular base)' : 'Custom (rectangular base)';
    default:
      return shape;
  }
}

function padGroups(it: FpItem, row: Maker, edit: Edit): RowGroup[] {
  const n = it.node;
  const p = it.pad!;
  const at = getAt(n);
  const size = n.child('size');
  const drill = n.child('drill');
  const oval = drill?.flag('oval') || drill?.atoms().some((a) => a instanceof Sym && a.text === 'oval');
  const isSmd = p.type === 'smd';
  const isNpth = p.type === 'np_thru_hole';
  const isCircle = p.shape === 'circle';
  const isRound = p.shape === 'roundrect';
  const setSize = (i: 0 | 1, v: number): void =>
    edit('set pad size', () => {
      const w = size?.argNum(0) ?? 1;
      const h = size?.argNum(1) ?? w;
      n.set('size', [round6(i === 0 ? v : w), round6(i === 1 ? v : h)], ['at', 'locked']);
    });
  const setDrill = (i: 0 | 1, v: number): void =>
    edit('set hole size', () => {
      const d = n.child('drill');
      if (!d) return;
      const nums = d.atoms().filter((a) => typeof a === 'number') as number[];
      const isOval = d.atoms().some((a) => a instanceof Sym && a.text === 'oval');
      const x = nums[0] ?? 0;
      const y = nums[1] ?? x;
      const nx = i === 0 ? v : x;
      const ny = i === 1 ? v : y;
      const head: (Sym | number)[] = isOval ? [sym('oval'), round6(nx), round6(ny)] : [round6(nx)];
      const off = d.child('offset');
      d.items.splice(1, d.items.length - 1, ...head, ...(off ? [off] : []));
    });
  const optNum = (k: string): number | null => (n.child(k) ? n.num(k) : null);
  const setOpt = (k: string, v: number | null, after: string[]): void =>
    edit(`set ${k}`, () => {
      if (v === null || Number.isNaN(v)) n.removeChild(k);
      else n.set(k, [round6(v)], after);
    });
  const td = n.child('teardrops');
  const tdNum = (k: string, d: number): number => td?.num(k, d) ?? d;
  const tdFlag = (k: string, d: boolean): boolean => (td?.child(k) ? td.flag(k, d) : d);
  const setTd = (k: string, v: SList | number | boolean): void =>
    edit('set teardrop', () => {
      const t = n.child('teardrops') ?? n.set('teardrops', [], ['zone_connect', 'thermal_gap', 'thermal_bridge_angle', 'thermal_width', 'clearance', 'primitives']);
      t.set(k, [typeof v === 'boolean' ? yesNo(v) : (v as number)], []);
    });
  const OPT_AFTER = ['at', 'size', 'drill', 'layers', 'roundrect_rratio', 'chamfer_ratio', 'chamfer', 'net', 'pinfunction', 'pintype', 'die_length', 'die_delay'];
  const zone = optNum('zone_connect');
  return [
    {
      name: 'Basic Properties',
      rows: [
        row('Position X', 'length', round6(at.x), (v) => edit('set position', () => setAt(n, { x: Number(v), y: at.y }))),
        row('Position Y', 'length', round6(at.y), (v) => edit('set position', () => setAt(n, { x: at.x, y: Number(v) }))),
        row('Orientation', 'angle', round6(at.angle), (v) => edit('set orientation', () => setAt(n, { x: at.x, y: at.y, angle: Number(v) }))),
      ],
    },
    {
      name: 'Pad Properties',
      rows: [
        row('Pad Type', 'choice', choiceTable(PAD_TYPES, p.type), (v) => edit('set pad type', () => setPadType(n, PAD_TYPES.find(([, l]) => l === v)?.[0] ?? p.type)), { choices: PAD_TYPES.map(([, l]) => l) }),
        row('Pad Shape', 'choice', padShapeLabel(n), (v) => edit('set pad shape', () => setPadShape(n, String(v))), { choices: PAD_SHAPES }),
        // NPTH 沒有焊盤編號（實測）
        ...(isNpth ? [] : [row('Pad Number', 'text', p.number, (v) => edit('set pad number', () => void (n.items[1] = String(v))))]),
        row('Size X', 'length', round6(p.size.x), (v) => setSize(0, Math.max(0, Number(v)))),
        // 圓形焊盤只有 Size X（直徑）
        ...(isCircle ? [] : [row('Size Y', 'length', round6(p.size.y), (v) => setSize(1, Math.max(0, Number(v))))]),
        ...(isRound
          ? [
              row('Corner Radius Ratio', 'text', String(round6(optNum('roundrect_rratio') ?? 0.25)), (v) => setOpt('roundrect_rratio', Math.min(0.5, Math.max(0, Number(v))), ['layers', 'remove_unused_layers'])),
              row('Corner Radius Size', 'length', round6((optNum('roundrect_rratio') ?? 0.25) * Math.min(p.size.x, p.size.y)), (v) =>
                setOpt('roundrect_rratio', Math.min(0.5, Math.max(0, Number(v) / (Math.min(p.size.x, p.size.y) || 1))), ['layers', 'remove_unused_layers'])),
            ]
          : []),
        isSmd ? ro('Hole Shape', 'choice', 'Round') : row('Hole Shape', 'choice', oval ? 'Oblong' : 'Round', (v) => edit('set hole shape', () => setHoleShape(n, v === 'Oblong')), { choices: ['Round', 'Oblong'] }),
        isSmd ? ro('Hole Size X', 'length', 0) : row('Hole Size X', 'length', round6(p.drill?.x ?? 0), (v) => setDrill(0, Math.max(0, Number(v)))),
        ...(!isSmd && oval ? [row('Hole Size Y', 'length', round6(p.drill?.y ?? 0), (v) => setDrill(1, Math.max(0, Number(v))))] : []),
        row('Fabrication Property', 'choice', FAB_PROPS.find(([, t]) => t !== null && n.children('property').some((q) => q.argText(0) === t))?.[0] ?? 'None', (v) =>
          edit('set fabrication property', () => {
            for (const [, t] of FAB_PROPS) if (t) for (const q of n.children('property')) if (q.argText(0) === t) n.remove(q);
            const t = FAB_PROPS.find(([l]) => l === v)?.[1];
            if (t) n.set('property', [sym(t)], ['layers', 'roundrect_rratio', 'chamfer_ratio', 'chamfer', 'remove_unused_layers', 'keep_end_layers']);
          }), { choices: FAB_PROPS.map(([l]) => l) }),
        roc('Copper Layers', COPPER_LAYER_MODES[0]!, COPPER_LAYER_MODES),
        ...(isNpth
          ? []
          : [
              row('Pad To Die Length', 'length', optNum('die_length') ?? 0, (v) => setOpt('die_length', Number(v) || null, OPT_AFTER.slice(0, 11))),
              row('Pad To Die Delay', 'text', `${optNum('die_delay') ?? 0} ps`, (v) => setOpt('die_delay', Number.parseFloat(String(v)) || null, OPT_AFTER)),
            ]),
      ],
    },
    // 通孔焊盤（長圓孔）沒有 Post-machining 分組（實測：SMD 與圓孔有、長圓孔沒有）
    ...(oval ? [] : [{ name: 'Post-machining Properties', rows: [roc('Top Post-machining', POST_MACHINING[0]!, POST_MACHINING), roc('Bottom Post-machining', POST_MACHINING[0]!, POST_MACHINING)] }]),
    { name: 'Backdrill Properties', rows: [roc('Backdrill Mode', BACKDRILL_MODES[0]!, BACKDRILL_MODES)] },
    {
      name: 'Overrides',
      rows: [
        row('Clearance Override', 'length', optNum('clearance'), (v) => setOpt('clearance', String(v) === '' ? null : Number(v), ['at', 'size', 'drill', 'layers', 'net', 'pinfunction', 'pintype', 'die_length', 'die_delay', 'solder_mask_margin'])),
        row('Soldermask Margin Override', 'length', optNum('solder_mask_margin'), (v) => setOpt('solder_mask_margin', String(v) === '' ? null : Number(v), OPT_AFTER)),
        row('Solderpaste Margin Override', 'length', optNum('solder_paste_margin'), (v) => setOpt('solder_paste_margin', String(v) === '' ? null : Number(v), [...OPT_AFTER, 'solder_mask_margin'])),
        row('Solderpaste Margin Ratio Override', 'text', optNum('solder_paste_margin_ratio') === null ? '' : String(optNum('solder_paste_margin_ratio')), (v) =>
          setOpt('solder_paste_margin_ratio', String(v) === '' ? null : Number(v), [...OPT_AFTER, 'solder_mask_margin', 'solder_paste_margin'])),
        row('Zone Connection Style', 'choice', ZONE_CONNECT.find(([, z]) => z === (zone ?? undefined))?.[0] ?? 'Inherited', (v) =>
          setOpt('zone_connect', ZONE_CONNECT.find(([l]) => l === v)?.[1] ?? null, [...OPT_AFTER, 'solder_mask_margin', 'solder_paste_margin', 'solder_paste_margin_ratio', 'clearance']), { choices: ZONE_CONNECT.map(([l]) => l) }),
        row('Thermal Relief Spoke Width', 'length', optNum('thermal_width'), (v) => setOpt('thermal_width', String(v) === '' ? null : Number(v), [...OPT_AFTER, 'zone_connect', 'thermal_bridge_angle'])),
        row('Thermal Relief Spoke Angle', 'angle', optNum('thermal_bridge_angle') ?? (isCircle ? 45 : 90), (v) => setOpt('thermal_bridge_angle', Number(v), [...OPT_AFTER, 'zone_connect'])),
        row('Thermal Relief Gap', 'length', optNum('thermal_gap'), (v) => setOpt('thermal_gap', String(v) === '' ? null : Number(v), [...OPT_AFTER, 'zone_connect', 'thermal_bridge_angle', 'thermal_width'])),
      ],
    },
    {
      name: 'Teardrops',
      rows: [
        row('Enable Teardrops', 'bool', tdFlag('enabled', false), (v) => setTd('enabled', !!v)),
        row('Best Length Ratio', 'text', String(tdNum('best_length_ratio', 0.5)), (v) => setTd('best_length_ratio', Number(v))),
        row('Max Length', 'length', tdNum('max_length', 1), (v) => setTd('max_length', Number(v))),
        row('Best Width Ratio', 'text', String(tdNum('best_width_ratio', 1)), (v) => setTd('best_width_ratio', Number(v))),
        row('Max Width', 'length', tdNum('max_width', 2), (v) => setTd('max_width', Number(v))),
        row('Curved Teardrops', 'bool', tdFlag('curved_edges', false), (v) => setTd('curved_edges', !!v)),
        row('Prefer Zone Connections', 'bool', tdFlag('prefer_zone_connections', true), (v) => setTd('prefer_zone_connections', !!v)),
        row('Allow Teardrops To Span Two Tracks', 'bool', tdFlag('allow_two_segments', true), (v) => setTd('allow_two_segments', !!v)),
        row('Max Width Ratio', 'text', String(tdNum('filter_ratio', 0.9)), (v) => setTd('filter_ratio', Number(v))),
      ],
    },
  ];
}

/** 焊盤類型：換成 SMD／通孔時層與鑽孔跟著調整（SMD 單面三層、通孔 `*.Cu *.Mask`、NPTH 同通孔）。 */
function setPadType(n: SList, type: string): void {
  const head = n.items[2];
  if (head instanceof Sym) n.items[2] = sym(type);
  const smd = type === 'smd' || type === 'connect';
  n.set('layers', smd ? ['F.Cu', 'F.Mask', 'F.Paste'] : ['*.Cu', '*.Mask'], ['at', 'size', 'drill']);
  if (smd) n.removeChild('drill');
  else if (!n.child('drill')) n.set('drill', [0.8], ['size']);
}

function setPadShape(n: SList, label: string): void {
  const head = n.items[3];
  const file = ({ Circle: 'circle', Rectangle: 'rect', Oval: 'oval', Trapezoid: 'trapezoid', 'Rounded rectangle': 'roundrect', 'Chamfered rectangle': 'roundrect', 'Custom (circular base)': 'custom', 'Custom (rectangular base)': 'custom' } as Record<string, string>)[label] ?? 'rect';
  if (head instanceof Sym) n.items[3] = sym(file);
  if (file === 'roundrect') {
    if (label === 'Rounded rectangle') {
      n.removeChild('chamfer');
      n.removeChild('chamfer_ratio');
      if (!n.child('roundrect_rratio')) n.set('roundrect_rratio', [0.25], ['layers']);
    } else {
      if (!n.child('chamfer_ratio')) n.set('chamfer_ratio', [0.2], ['layers', 'roundrect_rratio']);
      if (!n.child('chamfer')) n.set('chamfer', [sym('top_left'), sym('top_right'), sym('bottom_left'), sym('bottom_right')], ['chamfer_ratio']);
      if (!n.child('roundrect_rratio')) n.set('roundrect_rratio', [0], ['layers']);
    }
  } else {
    n.removeChild('roundrect_rratio');
    n.removeChild('chamfer');
    n.removeChild('chamfer_ratio');
  }
  if (file === 'custom') {
    const opts = n.child('options') ?? n.set('options', [], ['layers', 'roundrect_rratio', 'chamfer_ratio']);
    opts.set('anchor', [sym(label === 'Custom (circular base)' ? 'circle' : 'rect')], ['clearance']);
    if (!opts.child('clearance')) opts.items.splice(1, 0, list('clearance', sym('outline')));
  }
}

function setHoleShape(n: SList, oblong: boolean): void {
  const d = n.child('drill');
  if (!d) return;
  const nums = d.atoms().filter((a) => typeof a === 'number') as number[];
  const x = nums[0] ?? 0.8;
  const y = nums[1] ?? x;
  const off = d.child('offset');
  d.items.splice(1, d.items.length - 1, ...(oblong ? [sym('oval'), x, y] : [x]), ...(off ? [off] : []));
}

// 圖形（Segment／Rectangle／Circle／Arc／Polygon／Curve）
const FILL_CHOICES = ['None', 'Solid', 'Hatch', 'Reverse Hatch', 'Cross-hatch'];
const FILL_FILE = ['no', 'yes', 'hatch', 'reverse_hatch', 'cross_hatch'];

/** 圖形的列（PCB 編輯器共用：`layer` 換成板子的 Layer 列，再加 Locked、Net、Technical Layers）。 */
export function shapeGroups(it: FpItem, row: Maker, edit: Edit, layer: Row = layerRow(it, row, edit)): RowGroup[] {
  const n = it.node;
  const pt = (name: string): { x: number; y: number } => ({ x: n.child(name)?.argNum(0) ?? 0, y: n.child(name)?.argNum(1) ?? 0 });
  const setPt = (name: string, p: { x: number; y: number }): void => {
    const c = n.child(name);
    if (c) {
      c.items[1] = round6(p.x);
      c.items[2] = round6(p.y);
    }
  };
  const ptRows = (label: string, name: string): Row[] => [
    row(`${label} X`, 'length', round6(pt(name).x), (v) => edit(`set ${name}`, () => setPt(name, { x: Number(v), y: pt(name).y }))),
    row(`${label} Y`, 'length', round6(pt(name).y), (v) => edit(`set ${name}`, () => setPt(name, { x: pt(name).x, y: Number(v) }))),
  ];
  const stroke = n.child('stroke');
  const style = stroke?.text('type') ?? 'solid';
  const width = row('Line Width', 'length', stroke?.num('width', 0) ?? 0, (v) => edit('set line width', () => setStroke(n, 'width', round6(Math.max(0, Number(v))))));
  const lineStyle = row(
    'Line Style',
    'choice',
    LINE_STYLES.find(([, f]) => f === (style === 'default' ? 'solid' : style))?.[0] ?? 'Solid',
    (v) => edit('set line style', () => setStroke(n, 'type', LINE_STYLES.find(([l]) => l === v)?.[1] ?? 'solid')),
    { choices: LINE_STYLES.filter(([, f]) => f !== 'default').map(([l]) => l) },
  );
  // `(fill yes|no|hatch|reverse_hatch|cross_hatch)`（KiCad 10）；舊格式 `(fill (type solid))`
  const fillType = n.child('fill')?.text('type') ?? n.child('fill')?.argText(0) ?? 'no';
  const fillName = fillType === 'yes' || fillType === 'solid' ? 'Solid' : (FILL_CHOICES[FILL_FILE.indexOf(fillType)] ?? 'None');
  const fill = row('Fill', 'choice', fillName, (v) => edit('set fill', () => void n.set('fill', [sym(FILL_FILE[FILL_CHOICES.indexOf(String(v))] ?? 'no')], ['stroke', 'pts', 'center', 'end'])), { choices: FILL_CHOICES });
  const shapeName = itemTitle(it) === 'Segment' ? 'Segment' : itemTitle(it);
  const basic: RowGroup = { name: 'Basic Properties', rows: [layer] };
  const head = ro('Shape', 'text', shapeName);
  let rows: Row[];
  switch (it.kind) {
    case 'line':
      rows = [head, ...ptRows('Start', 'start'), ...ptRows('End', 'end'), width, lineStyle];
      break;
    case 'rect': {
      const a = pt('start');
      const b = pt('end');
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      rows = [
        head,
        ...ptRows('Start', 'start'),
        ...ptRows('End', 'end'),
        row('Width', 'length', round6(w), (v) => edit('set width', () => setPt('end', { x: a.x + (b.x >= a.x ? 1 : -1) * Math.max(0, Number(v)), y: b.y }))),
        row('Height', 'length', round6(h), (v) => edit('set height', () => setPt('end', { x: b.x, y: a.y + (b.y >= a.y ? 1 : -1) * Math.max(0, Number(v)) }))),
        ro('Corner Radius', 'length', n.num('corner_radius', 0)),
        width,
        lineStyle,
        fill,
      ];
      break;
    }
    case 'circle': {
      const c = pt('center');
      const e = pt('end');
      const r = Math.hypot(e.x - c.x, e.y - c.y);
      rows = [
        head,
        ...ptRows('Center', 'center'),
        row('Radius', 'length', round6(r), (v) => edit('set radius', () => setPt('end', { x: c.x + Math.max(0, Number(v)), y: c.y }))),
        width,
        lineStyle,
        fill,
      ];
      break;
    }
    case 'arc': {
      const sweep = arcAngle(it);
      rows = [head, ...ptRows('Start', 'start'), ...ptRows('End', 'end'), width, lineStyle, ro('Angle', 'angle', sweep)];
      break;
    }
    case 'poly': {
      // 位置＝第一個頂點（實測：頂點 (-2,3)… 的多邊形顯示 Position -2、3），改它是整個多邊形平移
      const xy = polyPoints(n);
      const first = xy[0] ?? { x: 0, y: 0 };
      const move = (dx: number, dy: number): void =>
        edit('move polygon', () => {
          for (const q of n.child('pts')?.lists() ?? []) {
            q.items[1] = round6(q.argNum(0) + dx);
            q.items[2] = round6(q.argNum(1) + dy);
          }
        });
      basic.rows.unshift(
        row('Position X', 'length', round6(first.x), (v) => move(Number(v) - first.x, 0)),
        row('Position Y', 'length', round6(first.y), (v) => move(0, Number(v) - first.y)),
      );
      rows = [head, width, lineStyle, fill];
      break;
    }
    case 'bezier': {
      // 曲線：起點是第一個控制點，終點是第四個（實測：(4.5,-4.5)→(7,-4)）
      const xy = polyPoints(n);
      const a = xy[0] ?? { x: 0, y: 0 };
      const b = xy[xy.length - 1] ?? a;
      const setEnd = (which: 'first' | 'last', axis: 'x' | 'y', v: number): void =>
        edit('set curve point', () => {
          const q = which === 'first' ? n.child('pts')?.lists()[0] : n.child('pts')?.lists().at(-1);
          if (q) q.items[axis === 'x' ? 1 : 2] = round6(v);
        });
      rows = [
        ro('Shape', 'text', 'Bezier'),
        row('Start X', 'length', round6(a.x), (v) => setEnd('first', 'x', Number(v))),
        row('Start Y', 'length', round6(a.y), (v) => setEnd('first', 'y', Number(v))),
        row('End X', 'length', round6(b.x), (v) => setEnd('last', 'x', Number(v))),
        row('End Y', 'length', round6(b.y), (v) => setEnd('last', 'y', Number(v))),
        width,
        lineStyle,
      ];
      break;
    }
    default:
      rows = [head, width, lineStyle];
  }
  return [basic, { name: 'Shape Properties', rows }];
}

/** `(pts (xy x y)…)` 的頂點。 */
function polyPoints(n: SList): { x: number; y: number }[] {
  return (n.child('pts')?.lists() ?? []).map((q) => ({ x: q.argNum(0), y: q.argNum(1) }));
}

/** 弧的圓心角（度，正值）。 */
function arcAngle(it: FpItem): number {
  const n = it.node;
  const g = (k: string): [number, number] => [n.child(k)?.argNum(0) ?? 0, n.child(k)?.argNum(1) ?? 0];
  const [sx, sy] = g('start');
  const [mx, my] = g('mid');
  const [ex, ey] = g('end');
  const d = 2 * (sx * (my - ey) + mx * (ey - sy) + ex * (sy - my));
  if (Math.abs(d) < 1e-12) return 0;
  const ux = ((sx * sx + sy * sy) * (my - ey) + (mx * mx + my * my) * (ey - sy) + (ex * ex + ey * ey) * (sy - my)) / d;
  const uy = ((sx * sx + sy * sy) * (ex - mx) + (mx * mx + my * my) * (sx - ex) + (ex * ex + ey * ey) * (mx - sx)) / d;
  const a0 = Math.atan2(sy - uy, sx - ux);
  const a1 = Math.atan2(my - uy, mx - ux);
  const a2 = Math.atan2(ey - uy, ex - ux);
  const wrap = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccw = wrap(a1 - a0) < wrap(a2 - a0);
  const sweep = ccw ? wrap(a2 - a0) : 2 * Math.PI - wrap(a2 - a0);
  return Math.round(((sweep * 180) / Math.PI) * 1e4) / 1e4;
}

/** Font 下拉（實測 10.0.8：KiCad 內建筆畫字型加上系統字型）。 */
const FONT_CHOICES = ['KiCad Font', 'C059', 'D050000L', 'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Droid Sans Fallback', 'Nimbus Mono PS', 'Nimbus Roman', 'Nimbus Sans', 'Nimbus Sans Narrow', 'Noto Mono', 'Noto Sans Mono', 'P052', 'Standard Symbols PS', 'URW Bookman', 'URW Gothic', 'Z003'];

// 文字（自由文字 fp_text、欄位 property）
function textGroups(it: FpItem, row: Maker, edit: Edit): RowGroup[] {
  const n = it.node;
  const isField = it.kind === 'field';
  const at = getAt(n);
  const effects = (): { e: SList; f: SList } => {
    const e = n.child('effects') ?? n.set('effects', [list('font', list('size', 1, 1))], ['at', 'layer', 'uuid', 'hide']);
    const f = e.child('font') ?? e.set('font', [list('size', 1, 1)]);
    return { e, f };
  };
  const font = n.child('effects')?.child('font');
  const size = font?.child('size');
  // (size 高 寬)
  const h = size?.argNum(0) ?? 1;
  const w = size?.argNum(1) ?? 1;
  const thickness = font?.num('thickness', 0) ?? 0;
  const justify = (n.child('effects')?.child('justify')?.atoms() ?? []).map((a) => (a instanceof Sym ? a.text : String(a)));
  const hasHide = n.flag('hide') || n.child('effects')?.flag('hide');
  const textValue = isField ? (n.argText(1) ?? '') : (n.argText(1) ?? '');
  const setText = (v: string): void =>
    edit('set text', () => {
      n.items[2] = v;
    });
  const setFontFlag = (k: 'bold' | 'italic', v: boolean): void =>
    edit(`set ${k}`, () => {
      const { f } = effects();
      if (v) f.set(k, [yesNo(true)], ['size', 'thickness']);
      else f.removeChild(k);
    });
  const setJ = (axis: 'h' | 'v', value: string): void =>
    edit('set justification', () => {
      const { e } = effects();
      const cur = e.child('justify')?.atoms().map((a) => (a instanceof Sym ? a.text : String(a))) ?? [];
      const hh = axis === 'h' ? value : (cur.find((x) => x === 'left' || x === 'right') ?? '');
      const vv = axis === 'v' ? value : (cur.find((x) => x === 'top' || x === 'bottom') ?? '');
      const rest = cur.filter((x) => !['left', 'right', 'top', 'bottom'].includes(x));
      const all = [hh, vv, ...rest].filter(Boolean);
      if (all.length) e.set('justify', all.map((x) => sym(x)), ['font']);
      else e.removeChild('justify');
    });
  const setMirror = (v: boolean): void =>
    edit('set mirrored', () => {
      const { e } = effects();
      const cur = e.child('justify')?.atoms().map((a) => (a instanceof Sym ? a.text : String(a))) ?? [];
      const rest = cur.filter((x) => x !== 'mirror');
      const all = v ? [...rest, 'mirror'] : rest;
      if (all.length) e.set('justify', all.map((x) => sym(x)), ['font']);
      else e.removeChild('justify');
    });
  const setSize = (axis: 'w' | 'h', v: number): void =>
    edit('set text size', () => {
      const { f } = effects();
      f.set('size', [round6(axis === 'h' ? v : h), round6(axis === 'w' ? v : w)], []);
    });
  const hJ = justify.includes('left') ? 'Left' : justify.includes('right') ? 'Right' : 'Center';
  const vJ = justify.includes('top') ? 'Top' : justify.includes('bottom') ? 'Bottom' : 'Center';
  const unlocked = n.child('at')?.atoms().some((a) => a instanceof Sym && a.text === 'unlocked') ?? false;
  const setKeepUpright = (v: boolean): void =>
    edit('set keep upright', () => {
      const a = n.child('at');
      if (!a) return;
      const without = a.items.filter((x) => !(x instanceof Sym && x.text === 'unlocked'));
      a.items.splice(0, a.items.length, ...without, ...(v ? [] : [sym('unlocked')]));
    });
  const knockout = n.child('effects')?.flag('knockout') ?? false;
  const rows: Row[] = [
    row('Text', 'text', textValue, (v) => setText(String(v))),
    row('Font', 'choice', font?.text('face') ?? 'KiCad Font', (v) => edit('set font', () => {
      const { f } = effects();
      if (v === 'KiCad Font') f.removeChild('face');
      else if (f.child('face')) f.set('face', [String(v)]);
      else f.items.splice(1, 0, list('face', String(v)));
    }), { choices: FONT_CHOICES }),
    row('Auto Thickness', 'bool', thickness === 0, (v) =>
      edit('set thickness', () => {
        const { f } = effects();
        if (v) f.removeChild('thickness');
        else f.set('thickness', [round6(Math.min(w, h) / (f.flag('bold') ? 5 : 8))], ['size']);
      })),
    row('Thickness', 'length', thickness || round6(Math.min(w, h) / 8), (v) =>
      edit('set thickness', () => void effects().f.set('thickness', [round6(Math.max(0, Number(v)))], ['size'])), thickness === 0 ? { readOnly: true } : {}),
    row('Italic', 'bool', font?.flag('italic') ?? false, (v) => setFontFlag('italic', !!v)),
    row('Bold', 'bool', font?.flag('bold') ?? false, (v) => setFontFlag('bold', !!v)),
    row('Mirrored', 'bool', justify.includes('mirror'), (v) => setMirror(!!v)),
    ...(isField
      ? [row('Visible', 'bool', !hasHide, (v) => edit('set visible', () => {
          const { e } = effects();
          n.removeChild('hide');
          if (v) e.removeChild('hide');
          else e.set('hide', [yesNo(true)], ['font', 'justify']);
        }))]
      : []),
    row('Width', 'length', round6(w), (v) => setSize('w', Math.max(0.001, Number(v)))),
    row('Height', 'length', round6(h), (v) => setSize('h', Math.max(0.001, Number(v)))),
    row('Horizontal Justification', 'choice', hJ, (v) => setJ('h', v === 'Left' ? 'left' : v === 'Right' ? 'right' : ''), { choices: ['Left', 'Center', 'Right'] }),
    row('Vertical Justification', 'choice', vJ, (v) => setJ('v', v === 'Top' ? 'top' : v === 'Bottom' ? 'bottom' : ''), { choices: ['Top', 'Center', 'Bottom'] }),
    row('Knockout', 'bool', knockout, (v) =>
      edit('set knockout', () => {
        const { e } = effects();
        if (v) e.set('knockout', [yesNo(true)], ['font', 'justify']);
        else e.removeChild('knockout');
      })),
    row('Keep Upright', 'bool', !unlocked, (v) => setKeepUpright(!!v)),
  ];
  return [
    {
      name: 'Basic Properties',
      rows: [
        row('Position X', 'length', round6(at.x), (v) => edit('set position', () => setAt(n, { x: Number(v), y: at.y, angle: at.angle }))),
        row('Position Y', 'length', round6(at.y), (v) => edit('set position', () => setAt(n, { x: at.x, y: Number(v), angle: at.angle }))),
        layerRow(it, row, edit),
        row('Orientation', 'angle', round6(at.angle), (v) => edit('set orientation', () => setAt(n, { x: at.x, y: at.y, angle: Number(v) }))),
      ],
    },
    { name: 'Text Properties', rows },
  ];
}

// ───────────── 訊息面板 ─────────────

export type MsgRow = [string, string];

const mm4 = (v: number): string => `${v.toFixed(4)} mm`;

/** 訊息面板列（底部）：沒有選取＝封裝資訊；單選＝該物件；多選＝選取摘要。 */
export function fpMessageRows(sel: readonly FpItem[], ctx: FpPropContext): MsgRow[] {
  const s = ctx.doc.shape();
  if (sel.length === 0) {
    return [[s.reference, s.value], ['Library', ctx.libName], ['Footprint Name', bareName(s.name)], ['Pads', String(s.pads.length)], [`Doc: ${s.descr}`, `Keywords: ${s.tags}`]];
  }
  if (sel.length === 1) return itemMessage(sel[0]!);
  return multiMessage(sel);
}

/**
 * 圖形的訊息面板列。`layerName`：層的顯示名稱；`defaultStyle`：檔案寫 `(type default)` 時顯示的線型
 * （封裝編輯器顯示 Solid；PCB 編輯器實測顯示 Default，rec-pcb10 pn-line）。圖形以外的物件傳回 null。
 */
export function shapeMessage(it: FpItem, layerName: (id: string) => string = layerLabel, defaultStyle = 'Solid'): MsgRow[] | null {
  const n = it.node;
  const pt = (k: string): { x: number; y: number } => ({ x: n.child(k)?.argNum(0) ?? 0, y: n.child(k)?.argNum(1) ?? 0 });
  const stroke = n.child('stroke');
  const type = stroke?.text('type') ?? 'solid';
  const lineStyle = type === 'default' ? defaultStyle : (LINE_STYLES.find(([, f]) => f === type)?.[0] ?? 'Solid');
  const tail: MsgRow[] = [['Line Style', lineStyle], ['Line Width', mm4(stroke?.num('width', 0) ?? 0)], ['Layer', layerName(it.layer)]];
  switch (it.kind) {
    case 'line': {
      const a = pt('start');
      const b = pt('end');
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const ang = (Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI;
      return [['Type', 'Drawing'], ['Shape', 'Segment'], ['Length', mm4(len)], ['Angle', `${(Object.is(ang, -0) ? 0 : ang).toFixed(1)}°`], ...tail];
    }
    case 'rect': {
      const a = pt('start');
      const b = pt('end');
      return [['Type', 'Drawing'], ['Shape', 'Rectangle'], ['Width', mm4(Math.abs(b.x - a.x))], ['Height', mm4(Math.abs(b.y - a.y))], ...tail];
    }
    case 'circle': {
      const c = pt('center');
      const e = pt('end');
      return [['Type', 'Drawing'], ['Shape', 'Circle'], ['Radius', mm4(Math.hypot(e.x - c.x, e.y - c.y))], ...tail];
    }
    case 'arc': {
      const ang = arcAngle(it);
      const s = pt('start');
      const m = pt('mid');
      const e = pt('end');
      const r = circumradius(s, m, e);
      return [['Type', 'Drawing'], ['Shape', 'Arc'], ['Length', mm4((ang * Math.PI * r) / 180)], ['Angle', `${ang.toFixed(1)}°`], ['Radius', mm4(r)], ...tail];
    }
    case 'poly':
      return [['Type', 'Drawing'], ['Shape', 'Polygon'], ['Points', String(polyPoints(n).length)], ...tail];
    case 'bezier':
      return [['Type', 'Drawing'], ['Shape', 'Curve'], ['Length', mm4(bezierLength(polyPoints(n)))], ...tail];
    default:
      return null;
  }
}

function itemMessage(it: FpItem): MsgRow[] {
  const n = it.node;
  const shape = shapeMessage(it);
  if (shape) return shape;
  switch (it.kind) {
    case 'pad': {
      const p = it.pad!;
      const at = getAt(n);
      const shape = padMsgShape(n);
      const smd = p.type === 'smd';
      const round = p.shape === 'circle';
      const rows: MsgRow[] = [['Pad', p.number]];
      if (smd) rows.push(['Layer', layerLabel(it.layer)], ['Area', fmtArea(padArea(p))]);
      rows.push([shape, padTypeShort(p.type)]);
      if (round) rows.push(['Diameter', mm4(p.size.x)]);
      else rows.push(['Width', mm4(p.size.x)], ['Height', mm4(p.size.y)]);
      rows.push(['Rotation', fmtAngle(at.angle)]);
      if (!smd && p.drill) rows.push(p.drill.oval ? ['Hole X / Y', `${mm4(p.drill.x)} / ${mm4(p.drill.y)}`] : ['Hole', mm4(p.drill.x)]);
      return rows;
    }
    default: {
      const font = n.child('effects')?.child('font');
      const size = font?.child('size');
      const at = getAt(n);
      const j = (n.child('effects')?.child('justify')?.atoms() ?? []).map((a) => (a instanceof Sym ? a.text : String(a)));
      const type = it.kind === 'field' ? (n.argText(0) === 'Reference' ? 'Reference' : n.argText(0) === 'Value' ? 'Value' : 'Field') : 'Text';
      return [
        ['Text', n.argText(1) ?? ''],
        ['Type', type],
        ['Layer', layerLabel(it.layer)],
        ['Mirror', j.includes('mirror') ? 'Yes' : 'No'],
        ['Angle', fmtAngle(at.angle)],
        ['Font', font?.text('face') ?? 'Default'],
        ['Text Thickness', mm4(font?.num('thickness', 0) || Math.min(size?.argNum(0) ?? 1, size?.argNum(1) ?? 1) / 8)],
        ['Width', mm4(size?.argNum(1) ?? 1)],
        ['Height', mm4(size?.argNum(0) ?? 1)],
      ];
    }
  }
}

/** 面積：三位小數，末位是 0 就省略（實測：1.00、1.50、1.837、2.109、11.385 mm²）。 */
const fmtArea = (v: number): string => {
  const t = v.toFixed(3);
  return `${t.endsWith('0') ? t.slice(0, -1) : t} mm²`;
};

const fmtAngle = (a: number): string => String(Math.round(a * 1e4) / 1e4);

/** 訊息面板的焊盤形狀文字（實測：Rectangle、Oval；其餘沿用面板的名稱，自訂形狀與倒角矩形未實測）。 */
const padMsgShape = (n: SList): string => {
  const l = padShapeLabel(n);
  return l.startsWith('Custom') ? 'Custom shape' : l;
};

/** 訊息面板的焊盤類型縮寫（SMD、PTH、NPTH、Edge）。 */
function padTypeShort(t: string): string {
  return t === 'smd' ? 'SMD' : t === 'thru_hole' ? 'PTH' : t === 'np_thru_hole' ? 'NPTH' : 'Edge';
}

function circumradius(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }): number {
  const la = Math.hypot(b.x - c.x, b.y - c.y);
  const lb = Math.hypot(a.x - c.x, a.y - c.y);
  const lc = Math.hypot(a.x - b.x, a.y - b.y);
  const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
  return area2 < 1e-12 ? 0 : (la * lb * lc) / (2 * area2);
}

/** 訊息面板的類別（KiCad 依物件的 C++ 類別分組：焊盤、圖形、文字、欄位）。 */
const msgClass = (it: FpItem): string => (it.kind === 'pad' ? 'pad' : it.kind === 'field' ? 'field' : it.kind === 'text' ? 'text' : 'shape');

/**
 * 多選的摘要（實測 10.0.8）：全是同一類（焊盤、圖形、文字）時是 `<最後一個物件的名稱> | <數量>`（兩個焊盤 `Pad | 2`；
 * 矩形加圓 `Circle | 2`；直線加曲線 `Curve | 2`）；混合時是 `Selected Items | 2 (Pad: 1, Rectangle: 1)`。
 * 實測還有 `Selected 2D Area`／`Total Area`／`Length` 幾列（面積是各圖層、含線寬的算法，數值沒有重現），這裡不顯示。
 */
function multiMessage(sel: readonly FpItem[]): MsgRow[] {
  if (new Set(sel.map(msgClass)).size === 1) return [[itemTitle(sel[sel.length - 1]!), String(sel.length)]];
  // 依（類別、名稱）分組，依第一次出現的順序：欄位文字與自由文字是不同類別，各自一項（`Text: 1, Text: 1`）
  const groups = new Map<string, [string, number]>();
  for (const it of sel) {
    const key = `${msgClass(it)}:${itemTitle(it)}`;
    const g = groups.get(key) ?? [itemTitle(it), 0];
    g[1] += 1;
    groups.set(key, g);
  }
  const summary = [...groups.values()].map(([k, c]) => `${k}: ${c}`).join(', ');
  return [['Selected Items', `${sel.length} (${summary})`]];
}

/** KiCad 把曲線折成折線再量長度（實測 (4.5,-4.5)…(7,-4) 的曲線是 3.9081 mm，等分 23 段是 3.9082；精確值 3.9095）。 */
const BEZIER_SEGMENTS = 23;

/** 三次貝茲曲線（四個控制點）的長度（折線近似）。 */
function bezierLength(pts: readonly { x: number; y: number }[]): number {
  if (pts.length < 4) return 0;
  const [p0, p1, p2, p3] = pts as [Pt, Pt, Pt, Pt];
  let prev = p0;
  let len = 0;
  for (let i = 1; i <= BEZIER_SEGMENTS; i++) {
    const t = i / BEZIER_SEGMENTS;
    const u = 1 - t;
    const q = {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
    len += Math.hypot(q.x - prev.x, q.y - prev.y);
    prev = q;
  }
  return len;
}
type Pt = { x: number; y: number };
