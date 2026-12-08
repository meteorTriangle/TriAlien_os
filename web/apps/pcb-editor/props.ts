// PCB 編輯器選取物件的 Properties 列與訊息面板（15-C，D15-6）。欄位名稱、分組與順序照 KiCad 10.0.8 的截圖
// （rec-pcb4 的走線、過孔、焊盤；rec-pcb6 的封裝、欄位文字；rec-pcb7 的 Width 修改）。wxPropertyGrid 不在 AT-SPI 裡，
// 所以只錄到畫面上看得到的列；KiCad 下面還有的列（例如過孔的 Teardrops 其餘欄位）沒有列出。
// 可編輯的列寫回檔案的方式：數值四捨五入到 nm；`(locked yes)` 的位置照語料庫（走線在 width 後、封裝在名稱後），
// 過孔的位置沒看過，放在 layers 後（推定）。
import { SList, sym, yesNo, type BoardShape } from '@webos/eda-core';
import { childPosition, itemPosition, mm, nm, opMm, transformChild, transformItem, type EditCtx, type Pickable } from '@webos/pcb-core';
import { rowMaker, roRow, type Row, type RowGroup } from '../shared/kicad-props';

export interface PropsHost {
  root: SList;
  board: BoardShape;
  ctx: EditCtx;
  /** 板層的顯示名稱（F.SilkS → F.Silkscreen）。 */
  layerName(id: string): string;
  copperLayers: readonly string[];
  /** 把修改包成一個復原步驟（`targets` 是頂層節點），改完重建畫面。 */
  edit(name: string, targets: SList[], fn: () => void): void;
  /** 設計規則（Default 網路類別）。 */
  rules: { clearance: number; trackWidth: number; minTrackWidth: number; minAnnular: number };
}

const r6 = (v: number): number => mm(nm(v));
const isLocked = (n: SList): boolean => n.flag('locked') || n.child('locked')?.argText(0) === 'yes';

/** `(locked yes)`：解鎖時拿掉（KiCad 不寫 `(locked no)`）；舊格式的單獨 `locked` 旗標一併處理。 */
function setLocked(n: SList, v: boolean, after: string[]): void {
  const i = n.items.findIndex((a, k) => k > 0 && !(a instanceof SList) && String(a) === 'locked');
  if (i > 0) n.items.splice(i, 1);
  if (v) n.set('locked', [yesNo(true)], after);
  else n.removeChild('locked');
}

const num = (n: SList, head: string, i = 0): number => n.child(head)?.argNum(i) ?? NaN;
const setNum = (n: SList, head: string, i: number, v: number): void => {
  const c = n.child(head);
  if (c) c.items[1 + i] = r6(v);
};

/** 頂層節點：封裝子物件屬於封裝。 */
const top = (it: Pickable): SList => it.fp ?? it.node;

function locationRows(it: Pickable, host: PropsHost, row: ReturnType<typeof rowMaker>): Row[] {
  const p = it.fp ? childPosition(it.fp, it.node) : itemPosition(it.node, host.ctx);
  const at = p ? { x: mm(p.x), y: mm(p.y) } : { x: 0, y: 0 };
  const moveTo = (x: number, y: number): void => {
    const d = opMm.move(r6(x - at.x), r6(y - at.y));
    host.edit('move', [top(it)], () => {
      if (it.fp) transformChild(it.fp, it.node, d, host.ctx);
      else transformItem(it.node, d, host.ctx);
    });
  };
  return [row('Position X', 'length', at.x, (v) => moveTo(Number(v), at.y)), row('Position Y', 'length', at.y, (v) => moveTo(at.x, Number(v)))];
}

/** 改角度：繞自己的位置轉差值（與 KiCad 的 Orientation 欄位相同的結果，推定）。 */
function rotateTo(it: Pickable, host: PropsHost, from: number, to: number): void {
  const p = it.fp ? childPosition(it.fp, it.node) : itemPosition(it.node, host.ctx);
  if (!p) return;
  const op = { k: 'rotate' as const, c: p, deg: to - from };
  host.edit('rotate', [top(it)], () => {
    if (it.fp) transformChild(it.fp, it.node, op, host.ctx);
    else transformItem(it.node, op, host.ctx);
  });
}

const noop = (): void => undefined;

function trackRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void) => () => host.edit(name, [n], fn);
  const L = n.text('layer') ?? '';
  const pt = (head: string, i: number, name: string): Row => row(name, 'length', num(n, head, i), n.head === 'segment' ? (v) => set(`set ${name}`, () => setNum(n, head, i, Number(v)))() : undefined);
  const mask = n.child('solder_mask_margin');
  return [
    {
      name: 'Basic Properties',
      rows: [
        row('Locked', 'bool', isLocked(n), (v) => set('set Locked', () => setLocked(n, v === true, ['width']))()),
        row('Layer', 'choice', host.layerName(L), (v) => {
          const id = host.copperLayers.find((l) => host.layerName(l) === v);
          if (id) set('set Layer', () => void n.set('layer', [id], ['width', 'locked']))();
        }, { choices: host.copperLayers.map((l) => host.layerName(l)) }),
        roRow('Net', 'text', n.text('net') ?? ''),
        row('Width', 'length', num(n, 'width'), (v) => (Number(v) > 0 ? set('set Width', () => setNum(n, 'width', 0, Number(v)))() : undefined)),
        pt('start', 0, 'Start X'),
        pt('start', 1, 'Start Y'),
        pt('end', 0, 'End X'),
        pt('end', 1, 'End Y'),
      ],
    },
    {
      name: 'Technical Layers',
      rows: [roRow('Soldermask', 'bool', n.child('solder_mask')?.argText(0) === 'yes'), roRow('Soldermask Margin', 'text', mask ? `${mask.argNum(0)} mm` : '')],
    },
  ];
}

const VIA_TYPE: Record<string, string> = { blind: 'Blind', buried: 'Buried', micro: 'Micro' };
const viaType = (n: SList): string => {
  for (const k of Object.keys(VIA_TYPE)) if (n.items.some((a, i) => i > 0 && !(a instanceof SList) && String(a) === k)) return k;
  return 'through';
};

function viaRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void) => () => host.edit(name, [n], fn);
  const layers = n.child('layers')?.atoms().map(String) ?? ['F.Cu', 'B.Cu'];
  const stack = 'From board stackup';
  return [
    {
      name: 'Basic Properties',
      rows: [
        ...locationRows(it, host, row),
        row('Locked', 'bool', isLocked(n), (v) => set('set Locked', () => setLocked(n, v === true, ['layers']))()),
        roRow('Net', 'text', n.text('net') ?? ''),
        roRow('Automatically Update Via Nets', 'bool', n.child('free')?.argText(0) !== 'yes'),
      ],
    },
    {
      name: 'Via Properties',
      rows: [
        row('Diameter', 'length', num(n, 'size'), (v) => (Number(v) > 0 ? set('set Diameter', () => setNum(n, 'size', 0, Number(v)))() : undefined)),
        row('Hole', 'length', num(n, 'drill'), (v) => (Number(v) > 0 ? set('set Hole', () => setNum(n, 'drill', 0, Number(v)))() : undefined)),
        roRow('Layer Top', 'text', host.layerName(layers[0] ?? 'F.Cu')),
        roRow('Layer Bottom', 'text', host.layerName(layers[1] ?? 'B.Cu')),
        roRow('Via Type', 'text', VIA_TYPE[viaType(n)] ?? 'Through'),
        ...['Front tenting', 'Back tenting', 'Front covering', 'Back covering', 'Front plugging', 'Back plugging', 'Capping', 'Filling'].map((k) => roRow(k, 'text', stack)),
      ],
    },
    { name: 'Backdrill', rows: [roRow('Backdrill Mode', 'text', 'No backdrill')] },
    { name: 'Post-machining', rows: [roRow('Front Post-machining', 'text', 'Not post-machined'), roRow('Back Post-machining', 'text', 'Not post-machined')] },
  ];
}

const PAD_SHAPE: Record<string, string> = { rect: 'Rectangle', circle: 'Circle', oval: 'Oval', roundrect: 'Rounded rectangle', trapezoid: 'Trapezoid', custom: 'Custom' };
const PAD_TYPE: Record<string, string> = { smd: 'SMD', thru_hole: 'Through-hole', np_thru_hole: 'NPTH, mechanical', connect: 'Edge Connector' };

const padShapeName = (n: SList): string => {
  const s = n.argText(2) ?? '';
  if (s === 'roundrect' && n.child('chamfer')) return 'Chamfered rectangle';
  return PAD_SHAPE[s] ?? s;
};

function padRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const fp = it.fp!;
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void) => () => host.edit(name, [fp], fn);
  const angle = n.child('at')?.argNum(2) || 0;
  const drill = n.child('drill');
  const opt = (head: string): string => (n.child(head) ? `${n.num(head)} mm` : '');
  return [
    {
      name: 'Basic Properties',
      rows: [...locationRows(it, host, row), roRow('Net', 'text', n.text('net') ?? ''), row('Orientation', 'angle', angle, (v) => rotateTo(it, host, angle, Number(v)))],
    },
    {
      name: 'Pad Properties',
      rows: [
        roRow('Pad Type', 'text', PAD_TYPE[n.argText(1) ?? ''] ?? ''),
        roRow('Pad Shape', 'text', padShapeName(n)),
        row('Pad Number', 'text', n.argText(0) ?? '', (v) => set('set Pad Number', () => void (n.items[1] = String(v)))()),
        roRow('Pin Name', 'text', n.text('pinfunction') ?? ''),
        roRow('Pin Type', 'text', n.text('pintype') ?? ''),
        row('Size X', 'length', num(n, 'size', 0), (v) => (Number(v) > 0 ? set('set Size X', () => setNum(n, 'size', 0, Number(v)))() : undefined)),
        row('Size Y', 'length', num(n, 'size', 1), (v) => (Number(v) > 0 ? set('set Size Y', () => setNum(n, 'size', 1, Number(v)))() : undefined)),
        roRow('Hole Shape', 'text', drill?.items.some((a) => String(a) === 'oval') ? 'Oblong' : 'Round'),
        roRow('Hole Size X', 'length', drill ? drill.argNum(drill.items.some((a) => String(a) === 'oval') ? 1 : 0) || 0 : 0),
        roRow('Fabrication Property', 'text', 'None'),
        roRow('Copper Layers', 'text', 'All copper layers'),
        roRow('Pad To Die Length', 'length', n.num('die_length', 0)),
        roRow('Pad To Die Delay', 'text', '0 ps'),
      ],
    },
    { name: 'Post-machining Properties', rows: [roRow('Top Post-machining', 'text', 'Not post-machined'), roRow('Bottom Post-machining', 'text', 'Not post-machined')] },
    { name: 'Backdrill Properties', rows: [roRow('Backdrill Mode', 'text', 'No backdrill')] },
    {
      name: 'Overrides',
      rows: [
        roRow('Clearance Override', 'text', opt('clearance')),
        roRow('Soldermask Margin Override', 'text', opt('solder_mask_margin')),
        roRow('Solderpaste Margin Override', 'text', opt('solder_paste_margin')),
        roRow('Solderpaste Margin Ratio Override', 'text', n.child('solder_paste_margin_ratio') ? `${n.num('solder_paste_margin_ratio') * 100}%` : ''),
        roRow('Zone Connection Style', 'text', 'Inherited'),
      ],
    },
  ];
}

/** 文字屬性（欄位、fp_text、gr_text）。 */
function textRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const t = top(it);
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void) => () => host.edit(name, [t], fn);
  const eff = n.child('effects');
  const font = eff?.child('font');
  const size = font?.child('size');
  const just = (eff?.child('justify')?.atoms() ?? []).map(String);
  const angle = n.child('at')?.argNum(2) || 0;
  const isField = n.head === 'property';
  const text = isField ? n.argText(1) ?? '' : n.head === 'fp_text' ? n.argText(1) ?? '' : n.argText(0) ?? '';
  const textIdx = isField || n.head === 'fp_text' ? 2 : 1;
  const hidden = n.child('hide')?.argText(0) === 'yes' || n.flag('hide');
  const ensureFont = (): SList => {
    const e = n.child('effects') ?? n.set('effects', [], ['uuid', 'layer']);
    return e.child('font') ?? e.set('font', [], []);
  };
  const setFontFlag = (k: 'bold' | 'italic', v: boolean): void => {
    const f = ensureFont();
    if (v) f.set(k, [yesNo(true)], ['size', 'thickness']);
    else f.removeChild(k);
  };
  const setJustify = (h: string | null, vv: string | null): void => {
    const e = n.child('effects') ?? n.set('effects', [], []);
    const cur = (e.child('justify')?.atoms() ?? []).map(String);
    const hor = h ?? cur.find((x) => x === 'left' || x === 'right') ?? '';
    const ver = vv ?? cur.find((x) => x === 'top' || x === 'bottom') ?? '';
    const next = [hor, ver, cur.includes('mirror') ? 'mirror' : ''].filter((x) => x && x !== 'center');
    if (next.length) e.set('justify', next.map((x) => sym(x)), ['font']);
    else e.removeChild('justify');
  };
  const hj = just.includes('left') ? 'Left' : just.includes('right') ? 'Right' : 'Center';
  const vj = just.includes('top') ? 'Top' : just.includes('bottom') ? 'Bottom' : 'Center';
  return [
    {
      name: 'Basic Properties',
      rows: [
        ...locationRows(it, host, row),
        roRow('Layer', 'text', host.layerName(n.text('layer') ?? '')),
        roRow('Locked', 'bool', isLocked(n)),
        row('Orientation', 'angle', angle, (v) => rotateTo(it, host, angle, Number(v))),
      ],
    },
    {
      name: 'Text Properties',
      rows: [
        row('Text', 'text', text, (v) => set('set Text', () => void (n.items[textIdx] = String(v)))()),
        roRow('Font', 'text', 'KiCad Font'),
        roRow('Auto Thickness', 'bool', false),
        row('Thickness', 'length', font?.num('thickness', 0.15) ?? 0.15, (v) => (Number(v) > 0 ? set('set Thickness', () => void ensureFont().set('thickness', [r6(Number(v))], ['size']))() : undefined)),
        row('Italic', 'bool', font?.flag('italic') ?? false, (v) => set('set Italic', () => setFontFlag('italic', v === true))()),
        row('Bold', 'bool', font?.flag('bold') ?? false, (v) => set('set Bold', () => setFontFlag('bold', v === true))()),
        roRow('Mirrored', 'bool', just.includes('mirror')),
        row('Visible', 'bool', !hidden, isField ? (v) => set('set Visible', () => (v ? n.removeChild('hide') : void n.set('hide', [yesNo(true)], ['layer', 'unlocked'])))() : undefined),
        // (size 高 寬)：Width 是第二個數字
        row('Width', 'length', size?.argNum(1) ?? 1, (v) => (Number(v) > 0 ? set('set Width', () => void ensureFont().set('size', [r6(size?.argNum(0) ?? 1), r6(Number(v))], []))() : undefined)),
        row('Height', 'length', size?.argNum(0) ?? 1, (v) => (Number(v) > 0 ? set('set Height', () => void ensureFont().set('size', [r6(Number(v)), r6(size?.argNum(1) ?? 1)], []))() : undefined)),
        row('Horizontal Justification', 'choice', hj, (v) => set('set Horizontal Justification', () => setJustify(String(v).toLowerCase(), null))(), { choices: ['Left', 'Center', 'Right'] }),
        row('Vertical Justification', 'choice', vj, (v) => set('set Vertical Justification', () => setJustify(null, String(v).toLowerCase()))(), { choices: ['Top', 'Center', 'Bottom'] }),
        roRow('Knockout', 'bool', n.child('layer')?.flag('knockout') ?? false),
        ...(it.fp ? [roRow('Keep Upright', 'bool', n.child('unlocked')?.argText(0) !== 'yes')] : []),
      ],
    },
  ];
}

const fieldOf = (fp: SList, name: string): SList | undefined => fp.children('property').find((p) => p.argText(0) === name);

function footprintRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void) => () => host.edit(name, [n], fn);
  const angle = n.child('at')?.argNum(2) || 0;
  const attr = (n.child('attr')?.atoms() ?? []).map(String);
  const field = (name: string): Row =>
    row(name, 'text', fieldOf(n, name)?.argText(1) ?? '', (v) => set(`set ${name}`, () => {
      const f = fieldOf(n, name);
      if (f) f.items[2] = String(v);
    })());
  const setAttr = (k: string, v: boolean): void => {
    const cur = (n.child('attr')?.atoms() ?? []).map(String).filter((x) => x !== k);
    const next = v ? [...cur, k] : cur;
    // KiCad 的順序：類型（smd／through_hole）在前，旗標依 board_only、exclude_from_pos_files、exclude_from_bom、allow_missing_courtyard、dnp
    const ORDER = ['smd', 'through_hole', 'board_only', 'exclude_from_pos_files', 'exclude_from_bom', 'allow_soldermask_bridges', 'allow_missing_courtyard', 'dnp'];
    next.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    if (next.length) n.set('attr', next.map((x) => sym(x)), ['property']);
    else n.removeChild('attr');
  };
  const flagRow = (name: string, k: string): Row => row(name, 'bool', attr.includes(k), (v) => set(`set ${name}`, () => setAttr(k, v === true))());
  const opt = (head: string): string => (n.child(head) ? `${n.num(head)} mm` : '');
  return [
    {
      name: 'Basic Properties',
      rows: [
        ...locationRows(it, host, row),
        row('Locked', 'bool', isLocked(n), (v) => set('set Locked', () => {
          setLocked(n, v === true, []);
          // 封裝的 (locked yes) 緊接在名稱之後
          const c = n.child('locked');
          if (c) {
            n.items.splice(n.items.indexOf(c), 1);
            n.items.splice(2, 0, c);
          }
        })()),
        roRow('Layer', 'text', host.layerName(n.text('layer') ?? 'F.Cu')),
        row('Orientation', 'angle', angle, (v) => rotateTo(it, host, angle, Number(v))),
      ],
    },
    { name: 'Fields', rows: [field('Reference'), field('Value'), field('Datasheet'), field('Description')] },
    {
      name: 'Footprint Properties',
      rows: [
        roRow('Library Link', 'text', n.argText(0) ?? ''),
        row('Library Description', 'text', n.text('descr') ?? '', (v) => set('set Library Description', () => (String(v) ? void n.set('descr', [String(v)], ['property']) : void n.removeChild('descr')))()),
        row('Keywords', 'text', n.text('tags') ?? '', (v) => set('set Keywords', () => (String(v) ? void n.set('tags', [String(v)], ['descr', 'property']) : void n.removeChild('tags')))()),
        roRow('Component Class', 'text', n.text('component_class') ?? ''),
      ],
    },
    {
      name: 'Attributes',
      rows: [flagRow('Not in Schematic', 'board_only'), flagRow('Exclude From Position Files', 'exclude_from_pos_files'), flagRow('Exclude From Bill of Materials', 'exclude_from_bom'), flagRow('Do not Populate', 'dnp')],
    },
    {
      name: 'Overrides',
      rows: [
        flagRow('Exempt From Courtyard Requirement', 'allow_missing_courtyard'),
        roRow('Clearance Override', 'text', opt('clearance')),
        roRow('Solderpaste Margin Override', 'text', opt('solder_paste_margin')),
        roRow('Solderpaste Margin Ratio Override', 'text', n.child('solder_paste_margin_ratio') ? `${n.num('solder_paste_margin_ratio') * 100}%` : ''),
        roRow('Zone Connection Style', 'text', 'Inherited'),
      ],
    },
  ];
}

/** Properties 面板上方那一行（KiCad：物件種類）。 */
export function kindTitle(it: Pickable): string {
  switch (it.kind) {
    case 'footprint':
      return 'Footprint';
    case 'pad':
      return 'Pad';
    case 'field':
    case 'fptext':
    case 'text':
      return 'Text';
    case 'textbox':
      return 'Text Box';
    case 'track':
      return 'Track';
    case 'arc':
      return 'Arc';
    case 'via':
      return 'Via';
    case 'zone':
      return it.node.child('keepout') ? 'Rule Area' : 'Zone';
    case 'shape':
      return 'Graphic Shape';
    case 'dimension':
      return 'Dimension';
    default:
      return 'Item';
  }
}

export function rowsFor(it: Pickable, host: PropsHost): RowGroup[] {
  switch (it.kind) {
    case 'track':
    case 'arc':
      return trackRows(it, host);
    case 'via':
      return viaRows(it, host);
    case 'pad':
      return padRows(it, host);
    case 'field':
    case 'fptext':
    case 'text':
      return it.node.head === 'fp_text_box' ? [] : textRows(it, host);
    case 'footprint':
      return footprintRows(it, host);
    default:
      return [{ name: 'Basic Properties', rows: [roRow('Layer', 'text', host.layerName(it.node.text('layer') ?? '')), roRow('Locked', 'bool', it.locked)] }];
  }
}

// ───────────── 訊息面板 ─────────────

const f4 = (v: number): string => `${v.toFixed(4)} mm`;
const deg = (a: number): string => String(Math.round(a * 10) / 10);

/** 走線的 Copper Area、Routed Length 沒做（KiCad 的值與多邊形化、疊構厚度有關，還沒量）。 */
export function messageFor(it: Pickable, host: PropsHost): [string, string][] {
  const n = it.node;
  const net = n.text('net') ?? '';
  const ruleClr: [string, string] = [`Min Clearance: ${f4(host.rules.clearance)}`, '(from )'];
  switch (it.kind) {
    case 'track':
    case 'arc': {
      const s = { x: num(n, 'start'), y: num(n, 'start', 1) };
      const e = { x: num(n, 'end'), y: num(n, 'end', 1) };
      return [
        ['Type', it.kind === 'arc' ? 'Track (arc)' : 'Track'],
        ['Net', net],
        ['Resolved Netclass', 'Default'],
        ['Layer', host.layerName(n.text('layer') ?? '')],
        ['Width', f4(num(n, 'width'))],
        ['Segment Length', f4(Math.hypot(e.x - s.x, e.y - s.y))],
        ruleClr,
        [`Width Constraints: min ${f4(host.rules.minTrackWidth)}; opt ${f4(host.rules.trackWidth)}`, "(from netclass 'Default')"],
      ];
    }
    case 'via': {
      const layers = n.child('layers')?.atoms().map(String) ?? ['F.Cu', 'B.Cu'];
      const t = viaType(n);
      return [
        ['Type', `${t === 'through' ? 'Through' : VIA_TYPE[t]} Via`],
        ['Net', net],
        ['Resolved Netclass', 'Default'],
        ['Layer', `${host.layerName(layers[0] ?? '')} - ${host.layerName(layers[1] ?? '')}`],
        ['Diameter', f4(num(n, 'size'))],
        ['Hole', f4(num(n, 'drill'))],
        ruleClr,
        [`Min Annular Width: ${f4(host.rules.minAnnular)}`, '(from board setup constraints)'],
      ];
    }
    case 'pad': {
      const fp = it.fp!;
      const fa = fp.child('at')?.argNum(2) || 0;
      const pa = n.child('at')?.argNum(2) || 0;
      const rel = ((pa - fa) % 360 + 360) % 360;
      const layers = (n.child('layers')?.atoms() ?? []).map(String);
      const cu = layers.find((l) => l.endsWith('.Cu')) ?? '';
      return [
        ['Footprint', fieldOf(fp, 'Reference')?.argText(1) ?? ''],
        ['Pad', n.argText(0) ?? ''],
        ['Net', net],
        ['Resolved Netclass', 'Default'],
        ...(n.argText(1) === 'smd' ? ([['Layer', host.layerName(cu)]] as [string, string][]) : []),
        [padShapeName(n), n.argText(1) === 'smd' ? 'SMD' : n.argText(1) === 'np_thru_hole' ? 'NPTH' : 'PTH'],
        ['Width', f4(num(n, 'size'))],
        ['Height', f4(num(n, 'size', 1))],
        ['Rotation', fa ? `${deg(rel)}(+ ${deg(fa)})` : deg(rel)],
        ...(n.child('drill') ? ([['Hole', f4(n.child('drill')!.argNum(0) || 0)]] as [string, string][]) : []),
      ];
    }
    case 'field':
    case 'fptext':
    case 'text': {
      const eff = n.child('effects');
      const font = eff?.child('font');
      const size = font?.child('size');
      const just = (eff?.child('justify')?.atoms() ?? []).map(String);
      const text = n.head === 'gr_text' ? n.argText(0) ?? '' : n.argText(1) ?? '';
      const out: [string, string][] = [];
      if (it.fp) out.push(['Footprint', fieldOf(it.fp, 'Reference')?.argText(1) ?? '']);
      out.push(
        ['Text', text],
        ...(n.head === 'property' ? ([['Type', n.argText(0) ?? '']] as [string, string][]) : []),
        ['Layer', host.layerName(n.text('layer') ?? '')],
        ['Mirror', just.includes('mirror') ? 'Yes' : 'No'],
        ['Angle', deg(n.child('at')?.argNum(2) || 0)],
        ['Font', 'Default'],
        ['Text Thickness', f4(font?.num('thickness', 0.15) ?? 0.15)],
        ['Width', f4(size?.argNum(1) ?? 1)],
        ['Height', f4(size?.argNum(0) ?? 1)],
      );
      return out;
    }
    case 'footprint': {
      const attr = (n.child('attr')?.atoms() ?? []).map(String);
      const model = n.child('model')?.argText(0);
      return [
        [fieldOf(n, 'Reference')?.argText(1) ?? '', fieldOf(n, 'Value')?.argText(1) ?? ''],
        ['Board Side', n.text('layer') === 'B.Cu' ? 'Back (Flipped)' : 'Front'],
        ['Rotation', deg(n.child('at')?.argNum(2) || 0)],
        [`Status: ${isLocked(n) ? 'Locked' : ''}`, `Attributes: ${attr.includes('board_only') ? 'Not in schematic' : ''}`],
        [`Footprint: ${n.argText(0) ?? ''}`, `3D-Shape: ${model ?? '<none>'}`],
        [`Doc: ${n.text('descr') ?? ''}`, `Keywords: ${n.text('tags') ?? ''}`],
      ];
    }
    default:
      return [['Type', kindTitle(it)], ['Layer', host.layerName(n.text('layer') ?? '')]];
  }
}
