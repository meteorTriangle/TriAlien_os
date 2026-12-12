// PCB 編輯器選取物件的 Properties 列與訊息面板（15-C，D15-6）。欄位名稱、分組與順序照 KiCad 10.0.8 的截圖
// （rec-pcb4 的走線、過孔、焊盤；rec-pcb6 的封裝、欄位文字；rec-pcb7 的 Width 修改）。wxPropertyGrid 不在 AT-SPI 裡，
// 所以只錄到畫面上看得到的列；KiCad 下面還有的列（例如過孔的 Teardrops 其餘欄位）沒有列出。
// 可編輯的列寫回檔案的方式：數值四捨五入到 nm；`(locked yes)` 的位置照語料庫（走線在 width 後、封裝在名稱後），
// 過孔的位置沒看過，放在 layers 後（推定）。
import { readPattern, SKEW_UNSET_MAX, TUNE_MODE_LABEL, TUNE_TOLERANCE, type PatternInfo, type TuneSettings } from './length-tune';
import { SList, sym, yesNo, type BoardShape } from '@webos/eda-core';
import { childPosition, groupMembers, groupName, relayoutTable, setGroupName, dimFormat, dimType, dimensionValue, formatDimension, itemPosition, mm, nm, opMm, polyPoints, transformChild, transformItem, updateDimensionText, type EditCtx, type Pickable, type Pt } from '@webos/pcb-core';
import type { FpItem } from '@webos/fp-editor';
import { shapeGroups, shapeMessage } from '../footprint-editor/props';
import { LINE_STYLES, rowMaker, roRow, type Row, type RowGroup } from '../shared/kicad-props';
import { ARROWS, PRECISION, UNITS } from './dim-dialog';
import { applyCellSpec, readCellSpec, type CellSpec } from './table-dialogs';
import { ISLANDS, PADS, applyZone, zoneKindOf, zoneSpecOf, type ZoneSpec } from './zone-dialogs';
import { fmtArea } from './copper-area';

export interface PropsHost {
  root: SList;
  board: BoardShape;
  ctx: EditCtx;
  /** 板層的顯示名稱（F.SilkS → F.Silkscreen）。 */
  layerName(id: string): string;
  copperLayers: readonly string[];
  /** 板子啟用的所有層（Layer 下拉的選項）。 */
  layers: readonly string[];
  /** 層的顯示顏色（Layer 列的色塊）。 */
  layerColor?(id: string): string | undefined;
  /** 把修改包成一個復原步驟（`targets` 是頂層節點），改完重建畫面。 */
  edit(name: string, targets: SList[], fn: () => void): void;
  /** 設計規則（Default 網路類別）。 */
  rules: { clearance: number; trackWidth: number; minTrackWidth: number; minAnnular: number };
  /** 走線的 Routed Length 與 Copper Area（16-G，copper-area.ts）。 */
  trackStats?(node: SList): { routed: number; area: number } | null;
  /** tuning pattern 成員的網路（照名稱排序）與各自的走線長度（16-K／16-L，訊息面板的 Routed Length(s)、Net）。 */
  tuningLengths?(node: SList): [string, number][];
  /** 改 tuning pattern 的設定後重新產生蛇形（16-K，Properties 面板的 Pattern Properties）。 */
  tuningEdit?(node: SList, info: PatternInfo): void;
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

function locationRows(it: Pickable, host: PropsHost, row: ReturnType<typeof rowMaker>, pos?: Pt): Row[] {
  const p = pos ?? (it.fp ? childPosition(it.fp, it.node) : itemPosition(it.node, host.ctx));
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
        // 板上文字（gr_text）沒有 Visible 列（rec-pcb10 pn-text）
        ...(n.head === 'gr_text' ? [] : [row('Visible', 'bool', !hidden, isField ? (v) => set('set Visible', () => (v ? n.removeChild('hide') : void n.set('hide', [yesNo(true)], ['layer', 'unlocked'])))() : undefined)]),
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

/** 板上圖形 → 封裝編輯器的圖形種類（兩邊的 Properties 列相同，KiCad 共用 PCB_SHAPE）。 */
const SHAPE_KIND: Record<string, FpItem['kind']> = { line: 'line', rect: 'rect', circle: 'circle', arc: 'arc', poly: 'poly', curve: 'bezier' };
export const shapeItem = (n: SList): FpItem => ({ kind: SHAPE_KIND[n.head.replace(/^(gr|fp)_/, '')] ?? 'line', node: n, layer: n.text('layer') ?? '', locked: isLocked(n) });

/**
 * 圖形（rec-pcb10 pn-line／pn-line-cu／pn-rect／pn-circle／pn-arc）：Basic Properties 是 Locked、（銅層才有）Net、Layer；
 * 銅層多一組 Technical Layers（Soldermask、Soldermask Margin）；Shape Properties 與封裝編輯器相同。
 * `(locked yes)` 寫在 stroke／fill 之後、layer 之前，`(net …)` 在 layer 之後（rec-pcb10 ln-lock、ln-net）。
 */
function shapeRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const edit = (label: string, fn: () => void): void => host.edit(label, [top(it)], fn);
  const L = n.text('layer') ?? '';
  const layer = row('Layer', 'choice', host.layerName(L), (v) => {
    const id = host.layers.find((l) => host.layerName(l) === v);
    if (id && id !== L)
      edit('set Layer', () => {
        n.set('layer', [id], ['locked', 'fill', 'stroke', 'pts', 'end', 'center', 'mid', 'start']);
        if (!id.endsWith('.Cu')) n.removeChild('net');
      });
  }, { choices: host.layers.map((l) => host.layerName(l)) });
  const groups = it.fp ? shapeGroups(shapeItem(n), row, edit) : shapeGroups(shapeItem(n), row, edit, layer);
  if (it.fp) return groups;
  const basic = groups[0]!;
  const i = basic.rows.indexOf(layer);
  const cu = L.endsWith('.Cu');
  const lock = row('Locked', 'bool', isLocked(n), (v) => edit('set Locked', () => (v === true ? void n.set('locked', [yesNo(true)], ['fill', 'stroke']) : n.removeChild('locked'))));
  basic.rows.splice(i, 0, lock, ...(cu ? [roRow('Net', 'text', n.text('net') ?? '')] : []));
  if (cu) {
    const mask = n.child('solder_mask_margin');
    groups.splice(1, 0, {
      name: 'Technical Layers',
      rows: [roRow('Soldermask', 'bool', n.child('solder_mask')?.argText(0) === 'yes'), roRow('Soldermask Margin', 'text', mask ? `${mask.argNum(0)} mm` : '')],
    });
  }
  return groups;
}

/**
 * 覆銅區（rec-pcb10 pn-zone）：沒有 Layer 列；Basic Properties（Locked、Net、Priority、Name）、Fill Style、Electrical。
 * 實心填滿時 Hatch 幾列與 Minimum Island Area（Remove Islands 不是 Below area limit 時）灰掉。修改經 `applyZone`
 * 寫回（與 Properties 對話框相同；填滿設定改了就拿掉 `(fill yes)`）。規則區域與非銅區沒有錄到面板，用預設的列。
 */
function zoneRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const s = zoneSpecOf(n);
  const row = rowMaker(noop);
  const upd = (label: string, f: (r: ZoneSpec) => void): void =>
    host.edit(label, [n], () => {
      const r: ZoneSpec = { ...s, layers: [...s.layers], keepout: { ...s.keepout } };
      f(r);
      applyZone(n, s, r);
    });
  type NumKey = 'clearance' | 'minWidth' | 'thermalGap' | 'spokeWidth';
  const len = (name: string, k: NumKey): Row => row(name, 'length', s[k], (v) => (Number(v) >= 0 ? upd(`set ${name}`, (r) => void (r[k] = r6(Number(v)))) : undefined));
  const hatch = s.fillMode === 'hatch';
  const opt = (name: string, type: 'length' | 'angle' | 'text' | 'int', v: string | number): Row => (hatch ? row(name, type, v, undefined) : roRow(name, type, v));
  const pad = PADS.find((p) => p.value === s.pads)?.label ?? 'Thermal reliefs';
  const isl = ISLANDS.find((x) => x.value === String(s.islands))?.label ?? 'Always';
  return [
    {
      name: 'Basic Properties',
      rows: [
        row('Locked', 'bool', s.locked, (v) => upd('set Locked', (r) => void (r.locked = v === true))),
        roRow('Net', 'text', s.net),
        row('Priority', 'int', s.priority, (v) => (Number(v) >= 0 ? upd('set Priority', (r) => void (r.priority = Math.round(Number(v)))) : undefined)),
        row('Name', 'text', s.name, (v) => upd('set Name', (r) => void (r.name = String(v)))),
      ],
    },
    {
      name: 'Fill Style',
      rows: [
        row('Fill Mode', 'choice', hatch ? 'Hatch pattern' : 'Solid fill', (v) => upd('set Fill Mode', (r) => void (r.fillMode = v === 'Hatch pattern' ? 'hatch' : 'solid')), { choices: ['Solid fill', 'Hatch pattern'] }),
        opt('Hatch Orientation', 'angle', s.hatchOrientation),
        opt('Hatch Width', 'length', s.hatchWidth),
        opt('Hatch Gap', 'length', s.hatchGap),
        opt('Hatch Minimum Hole Ratio', 'text', String(0.15)),
        opt('Smoothing Effort', 'int', s.hatchSmoothLevel),
        opt('Smoothing Amount', 'text', String(s.hatchSmoothValue)),
        row('Remove Islands', 'choice', isl, (v) => upd('set Remove Islands', (r) => void (r.islands = Number(ISLANDS.find((x) => x.label === v)?.value ?? 0) as 0 | 1 | 2)), { choices: ISLANDS.map((x) => x.label) }),
        s.islands === 2 ? row('Minimum Island Area', 'text', `${s.islandMin} mm²`, undefined) : roRow('Minimum Island Area', 'text', `${s.islandMin} mm²`),
      ],
    },
    {
      name: 'Electrical',
      rows: [
        len('Clearance', 'clearance'),
        len('Minimum Width', 'minWidth'),
        row('Pad Connections', 'choice', pad, (v) => upd('set Pad Connections', (r) => void (r.pads = PADS.find((p) => p.label === v)?.value ?? 'thermal')), { choices: PADS.map((p) => p.label) }),
        len('Thermal Relief Gap', 'thermalGap'),
        len('Thermal Relief Spoke Width', 'spokeWidth'),
      ],
    },
  ];
}

const PL_TYPES = [
  { kind: 'sheet', label: 'Sheet Name' },
  { kind: 'class', label: 'Component Class' },
  { kind: 'group', label: 'Group' },
] as const;

/**
 * 規則區（rec-pcb36 repgrp-area：選取 auto-placement-area-/CH1/）：Basic Properties（Locked、Name）、Keepout（Keep Out Tracks／Vias／
 * Pads／Zone Fills／Footprints）、Placement（Enable、Source Type「Sheet Name」、Source Name）；沒有 Layer 列。Source Type 的另外兩個
 * 字樣（Component Class、Group）沒有錄到（推定）。修改經 `applyZone` 寫回，和 Rule Area Properties 對話框相同。
 */
function ruleAreaRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const s = zoneSpecOf(n);
  const row = rowMaker(noop);
  const upd = (label: string, f: (r: ZoneSpec) => void): void =>
    host.edit(label, [n], () => {
      const r: ZoneSpec = { ...s, layers: [...s.layers], keepout: { ...s.keepout } };
      f(r);
      applyZone(n, s, r);
    });
  const ko = (name: string, k: keyof ZoneSpec['keepout']): Row => row(name, 'bool', s.keepout[k], (v) => upd(`set ${name}`, (r) => void (r.keepout[k] = v === true)));
  return [
    {
      name: 'Basic Properties',
      rows: [
        row('Locked', 'bool', s.locked, (v) => upd('set Locked', (r) => void (r.locked = v === true))),
        row('Name', 'text', s.name, (v) => upd('set Name', (r) => void (r.name = String(v)))),
      ],
    },
    {
      name: 'Keepout',
      rows: [ko('Keep Out Tracks', 'tracks'), ko('Keep Out Vias', 'vias'), ko('Keep Out Pads', 'pads'), ko('Keep Out Zone Fills', 'copperpour'), ko('Keep Out Footprints', 'footprints')],
    },
    {
      name: 'Placement',
      rows: [
        row('Enable', 'bool', s.placement, (v) => upd('set Enable', (r) => void (r.placement = v === true))),
        row('Source Type', 'choice', PL_TYPES.find((t) => t.kind === s.placementKind)!.label, (v) => upd('set Source Type', (r) => void (r.placementKind = PL_TYPES.find((t) => t.label === v)?.kind ?? 'sheet')), {
          choices: PL_TYPES.map((t) => t.label),
        }),
        row('Source Name', 'text', s.sheetname, (v) => upd('set Source Name', (r) => void (r.sheetname = String(v)))),
      ],
    },
  ];
}

/** 板上的點（rec-pcb10 pn-point）：Position X／Y、Layer、Locked、Size；沒有 Properties 對話框（E 沒反應）。 */
function pointRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void): void => host.edit(name, [n], fn);
  const at = { x: num(n, 'at'), y: num(n, 'at', 1) };
  const L = n.text('layer') ?? '';
  return [
    {
      name: 'Basic Properties',
      rows: [
        row('Position X', 'length', at.x, (v) => set('set Position X', () => setNum(n, 'at', 0, Number(v)))),
        row('Position Y', 'length', at.y, (v) => set('set Position Y', () => setNum(n, 'at', 1, Number(v)))),
        row('Layer', 'choice', host.layerName(L), (v) => {
          const id = host.layers.find((l) => host.layerName(l) === v);
          if (id && id !== L) set('set Layer', () => void n.set('layer', [id], ['size', 'at']));
        }, { choices: host.layers.map((l) => host.layerName(l)) }),
        roRow('Locked', 'bool', isLocked(n)),
        row('Size', 'length', n.num('size', 1), (v) => (Number(v) > 0 ? set('set Size', () => void n.set('size', [r6(Number(v))], ['at'])) : undefined)),
      ],
    },
  ];
}

/** 群組（rec-pcb29 grpsel-p2）：Basic Properties（Locked）與 Group Properties（Name）。 */
function groupRows(it: Pickable, host: PropsHost): RowGroup[] {
  const g = it.node;
  const row = rowMaker(noop);
  return [
    { name: 'Basic Properties', rows: [roRow('Locked', 'bool', isLocked(g))] },
    {
      name: 'Group Properties',
      rows: [
        row('Name', 'text', groupName(g), (v) => {
          const s = String(v ?? '');
          if (s !== groupName(g)) host.edit('set Name', [g], () => setGroupName(g, s));
        }),
      ],
    },
  ];
}

/** 條碼的 Barcode Type 與 Error Correction 在 Properties 面板顯示的名稱（rec-pcb11 pn-bc-rect／pn-bc-128）。 */
const BARCODE_TYPE: Record<string, string> = { qr: 'QR_CODE', microqr: 'MICRO_QR_CODE', datamatrix: 'DATA_MATRIX', code128: 'CODE_128', code39: 'CODE_39' };
const BARCODE_ECC: Record<string, string> = { L: 'L (Low)', M: 'M (Medium)', Q: 'Q (Quartile)', H: 'H (High)' };

/**
 * 條碼（rec-pcb11 pn-bc-rect）：Basic Properties（Position X／Y、Layer、Locked）與 Barcode Properties（Text、Show Text、
 * Text Size、Width、Height、Orientation、Barcode Type、Error Correction、Knockout）。Error Correction 只有 QR 與
 * Micro QR 有（pn-bc-128 沒有這一列）。MICRO_QR_CODE 等其他名稱是照 QR_CODE、CODE_128 推的。
 */
function barcodeRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void): void => host.edit(name, [n], fn);
  const L = n.text('layer') ?? '';
  const type = n.text('type') ?? 'qr';
  const yesOf = (k: string): boolean => n.child(k)?.argText(0) === 'yes';
  const flag = (k: string, v: boolean): void => set(`set ${k}`, () => void n.set(k, [yesNo(v)]));
  const angle = n.child('at')?.argNum(2) || 0;
  const typeNames = Object.values(BARCODE_TYPE);
  const rows: Row[] = [
    row('Text', 'text', n.text('text') ?? '', (v) => set('set Text', () => void n.set('text', [String(v)]))),
    row('Show Text', 'bool', !yesOf('hide'), (v) => flag('hide', !v)),
    row('Text Size', 'length', n.num('text_height', 1), (v) => (Number(v) > 0 ? set('set Text Size', () => void n.set('text_height', [r6(Number(v))])) : undefined)),
    row('Width', 'length', num(n, 'size'), (v) => (Number(v) > 0 ? set('set Width', () => setNum(n, 'size', 0, Number(v))) : undefined)),
    row('Height', 'length', num(n, 'size', 1), (v) => (Number(v) > 0 ? set('set Height', () => setNum(n, 'size', 1, Number(v))) : undefined)),
    row('Orientation', 'text', deg(angle), (v) => Number.isFinite(Number(v)) && rotateTo(it, host, angle, Number(v))),
    row('Barcode Type', 'choice', BARCODE_TYPE[type] ?? type.toUpperCase(), (v) => {
      const k = Object.keys(BARCODE_TYPE).find((x) => BARCODE_TYPE[x] === v);
      if (!k || k === type) return;
      set('set Barcode Type', () => {
        n.set('type', [sym(k)], ['text_height']);
        if (k === 'qr' || k === 'microqr') {
          if (!n.child('ecc_level')) n.set('ecc_level', [sym('L')], ['type']);
        } else n.removeChild('ecc_level');
      });
    }, { choices: typeNames }),
  ];
  if (type === 'qr' || type === 'microqr') {
    const e = n.text('ecc_level') ?? 'L';
    rows.push(row('Error Correction', 'choice', BARCODE_ECC[e] ?? e, (v) => {
      const k = Object.keys(BARCODE_ECC).find((x) => BARCODE_ECC[x] === v);
      if (k && k !== e) set('set Error Correction', () => void n.set('ecc_level', [sym(k)], ['type']));
    }, { choices: Object.values(BARCODE_ECC) }));
  }
  rows.push(row('Knockout', 'bool', yesOf('knockout'), (v) => flag('knockout', v === true)));
  return [
    {
      name: 'Basic Properties',
      rows: [
        ...locationRows(it, host, row),
        row('Layer', 'choice', host.layerName(L), (v) => {
          const id = host.layers.find((l) => host.layerName(l) === v);
          if (id && id !== L) set('set Layer', () => void n.set('layer', [id], ['at']));
        }, { choices: host.layers.map((l) => host.layerName(l)) }),
        roRow('Locked', 'bool', isLocked(n)),
      ],
    },
    { name: 'Barcode Properties', rows },
  ];
}

/**
 * 表格（rec-pcb11 table-big-prev、table-rot-after）：Basic Properties（Position X／Y＝第一格的 start、Layer、Locked、
 * Start X／Y）與 Table Properties（External Border、Header Border、Border Width／Style／Color、Row Separators、
 * Cell Separators、Separators Width／Style／Color）。顏色列只顯示（電路板的表格線沒有顏色）。
 */
function tableRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const first = n.child('cells')?.children('table_cell')[0];
  const start = { x: first ? num(first, 'start') : 0, y: first ? num(first, 'start', 1) : 0 };
  const L = n.text('layer') ?? '';
  const border = n.child('border');
  const sep = n.child('separators');
  const yn = (p: SList | undefined, k: string): boolean => (p?.child(k)?.argText(0) ?? 'yes') !== 'no';
  const sw = (p: SList | undefined): number => p?.child('stroke')?.child('width')?.argNum(0) ?? 0.1;
  const st = (p: SList | undefined): string => LINE_STYLES.find(([, f]) => f === (p?.child('stroke')?.child('type')?.argText(0) ?? 'solid'))?.[0] ?? 'Solid';
  const set = (name: string, fn: () => void): void => host.edit(name, [n], fn);
  const setFlag = (p: 'border' | 'separators', k: string, v: boolean): void => set(`set ${k}`, () => void n.child(p)?.set(k, [yesNo(v)]));
  const moveTo = (x: number, y: number): void => {
    const d = opMm.move(r6(x - start.x), r6(y - start.y));
    set('move', () => transformItem(n, d, host.ctx));
  };
  const styles = LINE_STYLES.filter(([, f]) => f !== 'default').map(([l]) => l);
  const setStyle = (p: 'border' | 'separators', v: unknown): void => {
    const f = LINE_STYLES.find(([l]) => l === v)?.[1];
    if (f) set('set Style', () => void n.child(p)?.child('stroke')?.set('type', [sym(f)], ['width']));
  };
  const setWidth = (p: 'border' | 'separators', v: unknown): void => {
    if (Number(v) >= 0) set('set Width', () => void n.child(p)?.child('stroke')?.set('width', [r6(Number(v))]));
  };
  return [
    {
      name: 'Basic Properties',
      rows: [
        row('Position X', 'length', start.x, (v) => moveTo(Number(v), start.y)),
        row('Position Y', 'length', start.y, (v) => moveTo(start.x, Number(v))),
        row('Layer', 'choice', host.layerName(L), (v) => {
          const id = host.layers.find((l) => host.layerName(l) === v);
          if (!id || id === L) return;
          set('set Layer', () => {
            n.set('layer', [id]);
            for (const c of n.child('cells')?.children('table_cell') ?? []) if (c.child('layer')) c.set('layer', [id]);
          });
        }, { choices: host.layers.map((l) => host.layerName(l)) }),
        roRow('Locked', 'bool', isLocked(n)),
        row('Start X', 'length', start.x, (v) => moveTo(Number(v), start.y)),
        row('Start Y', 'length', start.y, (v) => moveTo(start.x, Number(v))),
      ],
    },
    {
      name: 'Table Properties',
      rows: [
        row('External Border', 'bool', yn(border, 'external'), (v) => setFlag('border', 'external', v === true)),
        row('Header Border', 'bool', yn(border, 'header'), (v) => setFlag('border', 'header', v === true)),
        row('Border Width', 'length', sw(border), (v) => setWidth('border', v)),
        row('Border Style', 'choice', st(border), (v) => setStyle('border', v), { choices: styles }),
        roRow('Border Color', 'color', ''),
        row('Row Separators', 'bool', yn(sep, 'rows'), (v) => setFlag('separators', 'rows', v === true)),
        row('Cell Separators', 'bool', yn(sep, 'cols'), (v) => setFlag('separators', 'cols', v === true)),
        row('Separators Width', 'length', sw(sep), (v) => setWidth('separators', v)),
        row('Separators Style', 'choice', st(sep), (v) => setStyle('separators', v), { choices: styles }),
        roRow('Separators Color', 'color', ''),
      ],
    },
  ];
}

/**
 * 表格的格子（rec-pcb11 pn-table-edge）：Basic Properties（Locked）、Table（Column Width、Row Height）、Text Properties
 * （Text、Font、Auto Thickness、Thickness、Italic、Bold、Mirrored、Width、Height、Horizontal／Vertical Justification）、
 * Margins（Left、Top、Right、Bottom）。欄寬列高改了之後重排整張表格還沒做，先唯讀。
 */
function tableCellRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const row = rowMaker(noop);
  const t = host.root.children('table').find((x) => x.child('cells')?.children('table_cell').includes(n));
  const set = (name: string, fn: () => void): void => host.edit(name, [t ?? n], fn);
  const eff = n.child('effects');
  const font = eff?.child('font');
  const size = font?.child('size');
  const just = (eff?.child('justify')?.atoms() ?? []).map(String);
  const thick = font?.child('thickness')?.argNum(0);
  const h = size?.argNum(0) ?? 1.27;
  const m = n.child('margins');
  const mg = (i: number): number => m?.argNum(i) ?? 1.0025;
  const setMargin = (i: number, v: unknown): void => {
    if (!(Number(v) >= 0)) return;
    set('set Margin', () => {
      const cur = [0, 1, 2, 3].map(mg);
      cur[i] = r6(Number(v));
      n.set('margins', cur, ['end']);
    });
  };
  const s = { x: num(n, 'start'), y: num(n, 'start', 1) };
  const e = { x: num(n, 'end'), y: num(n, 'end', 1) };
  const a = (((n.child('angle')?.argNum(0) ?? 0) % 180) + 180) % 180;
  const w = a === 90 ? Math.abs(e.y - s.y) : Math.abs(e.x - s.x);
  const ht = a === 90 ? Math.abs(e.x - s.x) : Math.abs(e.y - s.y);
  const H = ['Left', 'Center', 'Right'];
  const V = ['Top', 'Center', 'Bottom'];
  // 字的格式改動都走 Table Cell Properties 的寫回（applyCellSpec），存出的欄位順序與對話框相同
  const spec = (patch: Partial<CellSpec>, name: string): void => set(name, () => applyCellSpec(n, { ...readCellSpec(n), ...patch }));
  const cols = Math.max(1, t?.child('column_count')?.argNum(0) ?? 1);
  const idx = t?.child('cells')?.children('table_cell').indexOf(n) ?? 0;
  const resize = (which: 'column_widths' | 'row_heights', v: unknown): void => {
    if (!t || !(Number(v) > 0)) return;
    const ws = (t.child('column_widths')?.items.slice(1) ?? []).map(Number);
    const hs = (t.child('row_heights')?.items.slice(1) ?? []).map(Number);
    if (which === 'column_widths') ws[idx % cols] = Number(v);
    else hs[Math.floor(idx / cols)] = Number(v);
    set(which === 'column_widths' ? 'set Column Width' : 'set Row Height', () => relayoutTable(t, ws, hs));
  };
  const positive = (v: unknown, f: (x: number) => void): void => void (Number(v) > 0 && f(Number(v)));
  return [
    { name: 'Basic Properties', rows: [roRow('Locked', 'bool', isLocked(n))] },
    { name: 'Table', rows: [row('Column Width', 'length', w, (v) => resize('column_widths', v)), row('Row Height', 'length', ht, (v) => resize('row_heights', v))] },
    {
      name: 'Text Properties',
      rows: [
        row('Text', 'text', n.argText(0) ?? '', (v) => set('set Text', () => void (n.items[1] = String(v)))),
        roRow('Font', 'text', font?.child('face')?.argText(0) ?? 'KiCad Font'),
        row('Auto Thickness', 'bool', thick === undefined, (v) => spec({ thickness: v === true ? null : h / 8 }, 'set Auto Thickness')),
        row('Thickness', 'length', thick ?? h / 8, (v) => positive(v, (x) => spec({ thickness: x }, 'set Thickness'))),
        row('Italic', 'bool', !!font?.child('italic'), (v) => spec({ italic: v === true }, 'set Italic')),
        row('Bold', 'bool', !!font?.child('bold'), (v) => spec({ bold: v === true }, 'set Bold')),
        roRow('Mirrored', 'bool', just.includes('mirror')),
        row('Width', 'length', size?.argNum(1) ?? h, (v) => positive(v, (x) => spec({ width: x }, 'set Width'))),
        row('Height', 'length', h, (v) => positive(v, (x) => spec({ height: x }, 'set Height'))),
        row('Horizontal Justification', 'choice', just.includes('right') ? H[2]! : just.includes('center') ? H[1]! : H[0]!, (v) => spec({ halign: String(v).toLowerCase() as CellSpec['halign'] }, 'set Horizontal Justification'), { choices: H }),
        row('Vertical Justification', 'choice', just.includes('top') ? V[0]! : just.includes('bottom') ? V[2]! : V[1]!, (v) => spec({ valign: String(v).toLowerCase() as CellSpec['valign'] }, 'set Vertical Justification'), { choices: V }),
      ],
    },
    {
      name: 'Margins',
      rows: [
        row('Margin Left', 'length', mg(0), (v) => setMargin(0, v)),
        row('Margin Top', 'length', mg(1), (v) => setMargin(1, v)),
        row('Margin Right', 'length', mg(2), (v) => setMargin(2, v)),
        row('Margin Bottom', 'length', mg(3), (v) => setMargin(3, v)),
      ],
    },
  ];
}

/** Properties 面板的 Units Format（實測 `1234.0`；另兩個照對話框的選項推定）。 */
const DIM_UFMT = ['1234.0', '1234.0 mm', '1234.0 (mm)'];

/**
 * 標註（rec-pcb10 pn-dim，對齊標註）：Basic Properties（Position＝第一點、Layer、Locked）、Dimension Properties、
 * Text Properties。其他種類沒有錄到面板：正交、半徑標註用同一組（半徑沒有 Crossbar Height），中心標註、引線只有
 * Basic 與 Text。修改後重算文字（`updateDimensionText`）。Locked 在標註裡的位置沒看過，先唯讀。
 */
function dimRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const type = dimType(n);
  const row = rowMaker(noop);
  const set = (name: string, fn: () => void): void =>
    host.edit(name, [n], () => {
      fn();
      updateDimensionText(n);
    });
  const f = dimFormat(n);
  const st = n.child('style');
  const t = n.child('gr_text');
  const font = t?.child('effects')?.child('font');
  const size = font?.child('size');
  const fmt = (k: string, v: Parameters<SList['set']>[1][number], after: string[]): void => void n.child('format')?.set(k, [v], after);
  const sty = (k: string, v: number, after: string[]): void => void n.child('style')?.set(k, [r6(v)], after);
  const L = n.text('layer') ?? '';
  // 面板的 Position 是第一個點（rec-pcb10 pn-dim：91, 93）；旋轉中心沒量到，仍走 itemPosition
  const basic: Row[] = [
    ...locationRows(it, host, row, polyPoints(n)[0]),
    row('Layer', 'choice', host.layerName(L), (v) => {
      const id = host.layers.find((l) => host.layerName(l) === v);
      if (id && id !== L)
        set('set Layer', () => {
          n.set('layer', [id]);
          t?.set('layer', [id]);
        });
    }, { choices: host.layers.map((l) => host.layerName(l)) }),
    roRow('Locked', 'bool', isLocked(n)),
  ];
  const fontRow = (k: 'bold' | 'italic', name: string): Row =>
    row(name, 'bool', font?.flag(k) || font?.child(k)?.argText(0) === 'yes', (v) =>
      set(`set ${name}`, () => {
        const fo = t?.child('effects')?.child('font');
        if (!fo) return;
        if (v === true) fo.set(k, [yesNo(true)], ['size', 'thickness']);
        else fo.removeChild(k);
      }),
    );
  const setSize = (i: 0 | 1, v: number): void => {
    const s0 = t?.child('effects')?.child('font')?.child('size');
    if (s0 && v > 0) s0.items[1 + i] = r6(v);
  };
  const just = (t?.child('effects')?.child('justify')?.atoms() ?? []).map(String);
  const text: Row[] = [
    roRow('Font', 'text', font?.text('face') ?? 'KiCad Font'),
    roRow('Auto Thickness', 'bool', false),
    row('Thickness', 'length', font?.num('thickness', 0.15) ?? 0.15, (v) => (Number(v) > 0 ? set('set Thickness', () => void t?.child('effects')?.child('font')?.set('thickness', [r6(Number(v))], ['size'])) : undefined)),
    fontRow('italic', 'Italic'),
    fontRow('bold', 'Bold'),
    roRow('Mirrored', 'bool', just.includes('mirror')),
    row('Width', 'length', size?.argNum(1) ?? 1, (v) => set('set Width', () => setSize(1, Number(v)))),
    row('Height', 'length', size?.argNum(0) ?? 1, (v) => set('set Height', () => setSize(0, Number(v)))),
    roRow('Horizontal Justification', 'text', just.includes('left') ? 'Left' : just.includes('right') ? 'Right' : 'Center'),
    roRow('Keep Upright', 'bool', false),
  ];
  // 正交標註（rec-pcb10 pn-dim-orth）多三列：Text Position、Keep Aligned with Dimension、Orientation（對齊時灰掉）；
  // 對齊標註（pn-dim）沒有。寫回位置照 Dimension Properties 對話框（style 裡 text_position_mode 在 arrow_length 後、
  // keep_text_aligned 在 extension_offset 後）。
  if (type === 'orthogonal') {
    const mode = st?.num('text_position_mode', 0) ?? 0;
    const keep = st?.child('keep_text_aligned')?.argText(0) === 'yes';
    const tAt = t?.child('at');
    const angle = tAt?.argNum(2) ?? 0;
    text.push(
      row('Text Position', 'choice', DIM_POSITION[mode] ?? 'Outside', (v) => set('set Text Position', () => void n.child('style')?.set('text_position_mode', [Math.max(0, DIM_POSITION.indexOf(String(v)))], ['arrow_length'])), { choices: DIM_POSITION }),
      row('Keep Aligned with Dimension', 'bool', keep, (v) => set('set Keep Aligned', () => void n.child('style')?.set('keep_text_aligned', [yesNo(v === true)], ['extension_offset']))),
      keep ? roRow('Orientation', 'angle', angle) : row('Orientation', 'angle', angle, (v) => set('set Orientation', () => tAt && void (tAt.items[3] = r6(Number(v))))),
    );
  }
  text.push(roRow('Color', 'color', ''));
  if (type === 'center' || type === 'leader') return [{ name: 'Basic Properties', rows: basic }, { name: 'Text Properties', rows: text }];
  const dim: Row[] = [
    row('Prefix', 'text', f.prefix, (v) => set('set Prefix', () => fmt('prefix', String(v), []))),
    row('Suffix', 'text', f.suffix, (v) => set('set Suffix', () => fmt('suffix', String(v), ['prefix']))),
    row('Override Text', 'text', f.override ?? '', (v) =>
      set('set Override Text', () => {
        if (String(v)) fmt('override_value', String(v), ['suppress_zeroes', 'precision']);
        else n.child('format')?.removeChild('override_value');
      }),
    ),
    row('Units', 'choice', UNITS[f.units] ?? 'Automatic', (v) => set('set Units', () => fmt('units', Math.max(0, UNITS.indexOf(String(v))), ['suffix'])), { choices: UNITS }),
    row('Units Format', 'choice', DIM_UFMT[f.unitsFormat] ?? DIM_UFMT[0]!, (v) => set('set Units Format', () => fmt('units_format', Math.max(0, DIM_UFMT.indexOf(String(v))), ['units'])), { choices: DIM_UFMT }),
    row('Precision', 'choice', PRECISION[f.precision] ?? String(f.precision), (v) => set('set Precision', () => fmt('precision', Math.max(0, PRECISION.indexOf(String(v))), ['units_format'])), { choices: PRECISION }),
    row('Suppress Trailing Zeroes', 'bool', f.suppressZeroes, (v) =>
      set('set Suppress Trailing Zeroes', () => (v === true ? fmt('suppress_zeroes', yesNo(true), ['precision']) : void n.child('format')?.removeChild('suppress_zeroes'))),
    ),
    row('Arrow Direction', 'choice', st?.child('arrow_direction')?.argText(0) === 'inward' ? 'Inward' : 'Outward', (v) =>
      set('set Arrow Direction', () => void n.child('style')?.set('arrow_direction', [sym(String(v).toLowerCase())], ['text_position_mode'])), { choices: ARROWS }),
    row('Line Thickness', 'length', st?.num('thickness', 0.15) ?? 0.15, (v) => (Number(v) > 0 ? set('set Line Thickness', () => sty('thickness', Number(v), [])) : undefined)),
    row('Arrow Length', 'length', st?.num('arrow_length', 1.27) ?? 1.27, (v) => (Number(v) > 0 ? set('set Arrow Length', () => sty('arrow_length', Number(v), ['thickness'])) : undefined)),
    row('Extension Line Offset', 'length', st?.num('extension_offset', 0.5) ?? 0.5, (v) => set('set Extension Line Offset', () => sty('extension_offset', Number(v), ['extension_height', 'text_position_mode']))),
    ...(type === 'radial' ? [] : [row('Crossbar Height', 'length', n.num('height', 0), (v) => set('set Crossbar Height', () => void n.set('height', [r6(Number(v))], ['pts'])))]),
    row('Extension Line Overshoot', 'length', st?.num('extension_height', 0.58642) ?? 0.58642, (v) => set('set Extension Line Overshoot', () => sty('extension_height', Number(v), ['arrow_direction']))),
  ];
  // 群組順序：正交是 Text 在前（pn-dim-orth），對齊是 Dimension 在前（pn-dim）；其他種類沒錄到，照對齊
  if (type === 'orthogonal') return [{ name: 'Basic Properties', rows: basic }, { name: 'Text Properties', rows: text }, { name: 'Dimension Properties', rows: dim }];
  return [{ name: 'Basic Properties', rows: basic }, { name: 'Dimension Properties', rows: dim }, { name: 'Text Properties', rows: text }];
}

const DIM_POSITION = ['Outside', 'Inline', 'Manual'];

/** 標註的訊息面板（rec-pcb10 pn-dim）：數值、前後綴、精度、單位、字型、兩端點、層、高度。 */
function dimMessage(n: SList, host: PropsHost): [string, string][] {
  const f = dimFormat(n);
  const t = n.child('gr_text');
  const font = t?.child('effects')?.child('font');
  const size = font?.child('size');
  const pts = n.child('pts')?.lists() ?? [];
  const at = (i: number): string => `@(${(pts[i]?.argNum(0) ?? 0).toFixed(4)} mm, ${(pts[i]?.argNum(1) ?? 0).toFixed(4)} mm)`;
  const value = f.override ?? formatDimension(dimensionValue(n), { ...f, prefix: '', suffix: '', unitsFormat: 0, override: null });
  return [
    ['Dimension', t?.argText(0) ?? ''],
    ['Prefix', f.prefix],
    ['Value', value],
    ['Precision', PRECISION[f.precision] ?? String(f.precision)],
    ['Suffix', f.suffix],
    ['Units', ['in', 'mils', 'mm', 'mm'][f.units] ?? 'mm'],
    ['Font', font?.text('face') ?? 'Default'],
    ['Text Thickness', f4(font?.num('thickness', 0.15) ?? 0.15)],
    ['Text Width', f4(size?.argNum(1) ?? 1)],
    ['Text Height', f4(size?.argNum(0) ?? 1)],
    [at(0), at(1)],
    ['Layer', host.layerName(n.text('layer') ?? '')],
    ...(n.child('height') ? ([['Height', f4(n.num('height', 0))]] as [string, string][]) : []),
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
  const setAttr = (k: string, v: boolean): void => setFootprintAttr(n, k, v);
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
      return it.node.child('keepout') ? 'Rule Area' : zoneKindOf(it.node) === 'copper' ? 'Copper Zone' : 'Zone';
    case 'shape':
      return { line: 'Segment', rect: 'Rectangle', circle: 'Circle', arc: 'Arc', poly: 'Polygon', curve: 'Curve' }[it.node.head.replace(/^(gr|fp)_/, '')] ?? 'Graphic Shape';
    case 'dimension':
      return 'Dimension';
    case 'group':
      return 'Group';
    case 'tuning':
      return 'Tuning Pattern';
    case 'other':
      return it.node.head === 'point' ? 'Point' : it.node.head === 'barcode' ? 'Barcode' : it.node.head === 'table_cell' ? 'Table Cell' : it.node.head === 'table' ? 'Table' : 'Item';
    default:
      return 'Item';
  }
}

export function rowsFor(it: Pickable, host: PropsHost): RowGroup[] {
  const groups = baseRows(it, host);
  // Layer 列在值前面畫該層的顏色（rec-pcb10 pn-line 等）
  const color = host.layerColor;
  if (color) {
    const byName = new Map(host.layers.map((l) => [host.layerName(l), l]));
    for (const g of groups) for (const r of g.rows) if (r.name === 'Layer') r.swatch = (v) => color(byName.get(v) ?? v);
  }
  return groups;
}

/**
 * Tuning Pattern（rec-pcb75 sel 的截圖）：Basic Properties、Technical Layers、Pattern Properties。Pattern Properties 改了
 * 照新設定重新產生蛇形（和 E 的對話框一樣）；位置、終點、層、寬度與網路只顯示。
 */
function tuningRows(it: Pickable, host: PropsHost): RowGroup[] {
  const n = it.node;
  const info = readPattern(n);
  const st = info.settings;
  const row = rowMaker(noop);
  const edit = host.tuningEdit;
  const re = (patch: Partial<TuneSettings>, extra: Partial<PatternInfo> = {}) =>
    edit ? () => edit(n, { ...info, ...extra, settings: { ...st, ...patch } }) : undefined;
  const set = (name: string, type: Row['type'], value: number | boolean | string, fn: (v: number | boolean | string) => (() => void) | undefined, extra: Partial<Row> = {}): Row =>
    edit ? row(name, type, value, (v) => fn(v)?.(), extra) : roRow(name, type, value);
  const len = (v: unknown, lo = 0): number | null => (Number.isFinite(Number(v)) && Number(v) >= lo ? r6(Number(v)) : null);
  const pos = (name: string, v: number, coord: 'x' | 'y'): Row => ({ ...roRow(name, 'length', v), coord });
  return [
    {
      name: 'Basic Properties',
      rows: [
        pos('Position X', info.origin.x, 'x'),
        pos('Position Y', info.origin.y, 'y'),
        roRow('Locked', 'bool', isLocked(n)),
        roRow('Layer', 'text', host.layerName(info.layer)),
        roRow('Width', 'length', info.width),
        // 差分對顯示排序後的第一條（rec-pcb76 dp30-sel：K_N）
        roRow('Net', 'text', host.tuningLengths?.(n)[0]?.[0] ?? info.net),
      ],
    },
    { name: 'Technical Layers', rows: [roRow('Soldermask', 'bool', false), roRow('Soldermask Margin', 'text', '')] },
    {
      name: 'Pattern Properties',
      rows: [
        pos('End X', info.end.x, 'x'),
        pos('End Y', info.end.y, 'y'),
        roRow('Tuning Mode', 'text', TUNE_MODE_LABEL[info.mode]),
        set('Min Amplitude', 'length', st.minAmp, (v) => (len(v) != null ? re({ minAmp: len(v)! }) : undefined)),
        set('Max Amplitude', 'length', st.maxAmp, (v) => (len(v) != null ? re({ maxAmp: len(v)! }) : undefined)),
        set('Initial Side', 'choice', info.side === 'left' ? 'Left' : 'Right', (v) => re({}, { side: v === 'Left' ? 'left' : 'right' }), { choices: ['Left', 'Right'] }),
        set('Min Spacing', 'length', st.spacing, (v) => (len(v) != null && Number(v) > 0 ? re({ spacing: len(v)! }) : undefined)),
        set('Corner Radius %', 'int', st.radius, (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 100 ? re({ radius: Number(v) }) : undefined)),
        info.mode === 'diff_pair_skew'
          ? set('Target Skew', 'length', st.target ?? 0, (v) => {
              const t = Number(v);
              if (!Number.isFinite(t)) return undefined;
              // 負的目標：KiCad 存 0、範圍 0～2147.483647（rec-pcb77 sktn，對話框）
              return t < 0 ? re({ target: 0 }, { targetMin: 0, targetMax: SKEW_UNSET_MAX }) : re({ target: r6(t) }, { targetMin: r6(t) - TUNE_TOLERANCE, targetMax: r6(t) + TUNE_TOLERANCE });
            })
          : set('Target Length', 'length', st.target ?? 0, (v) => {
              const t = len(v);
              return t == null ? undefined : re({ target: t }, { targetMin: t - TUNE_TOLERANCE, targetMax: t + TUNE_TOLERANCE });
            }),
        set('Override Custom Rules', 'bool', st.overrideRules, (v) => re({ overrideRules: v === true })),
        set('Single-sided', 'bool', st.singleSided, (v) => re({ singleSided: v === true })),
        set('Rounded', 'bool', st.rounded, (v) => re({ rounded: v === true })),
      ],
    },
  ];
}

function baseRows(it: Pickable, host: PropsHost): RowGroup[] {
  switch (it.kind) {
    case 'tuning':
      return tuningRows(it, host);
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
    case 'shape':
      return shapeRows(it, host);
    case 'zone':
      if (it.node.child('keepout')) return ruleAreaRows(it, host);
      if (zoneKindOf(it.node) === 'copper') return zoneRows(it, host);
      break;
    case 'dimension':
      return dimRows(it, host);
    case 'group':
      return groupRows(it, host);
    case 'other':
      if (it.node.head === 'point') return pointRows(it, host);
      if (it.node.head === 'barcode') return barcodeRows(it, host);
      if (it.node.head === 'table_cell') return tableCellRows(it, host);
      if (it.node.head === 'table') return tableRows(it, host);
      break;
  }
  return [{ name: 'Basic Properties', rows: [roRow('Layer', 'text', host.layerName(it.node.text('layer') ?? '')), roRow('Locked', 'bool', it.locked)] }];
}

// ───────────── 訊息面板 ─────────────

const f4 = (v: number): string => `${v.toFixed(4)} mm`;
const deg = (a: number): string => String(Math.round(a * 10) / 10);

/**
 * 走線的 Routed Length（同網路整條連線的長度，過孔加上疊層的厚度）與 Copper Area（rec-pcb65 upad-sel：N3 第一段 18.3079 mm、
 * 0.829 mm²；clsel-list：N4 長段 2.829 mm²），見 copper-area.ts。
 */
export function messageFor(it: Pickable, host: PropsHost): [string, string][] {
  const n = it.node;
  const net = n.text('net') ?? '';
  const ruleClr: [string, string] = [`Min Clearance: ${f4(host.rules.clearance)}`, '(from )'];
  switch (it.kind) {
    // tuning pattern（16-K，rec-pcb75 sel：Routed Length 是整條網路，Target Length 來自圖樣的屬性）
    case 'tuning': {
      // rec-pcb76 dp30-sel／sk0-sel：差分對是 Nets「K_N, K_P」、Routed Lengths 兩個；偏移是 Target Skew
      const info = readPattern(n);
      const nets = host.tuningLengths?.(n) ?? [];
      const pair = nets.length > 1;
      return [
        ['Type', 'Tuning Pattern'],
        [pair ? 'Nets' : 'Net', nets.length ? nets.map(([k]) => k).join(', ') : info.net],
        ['Resolved Netclass', 'Default'],
        ['Layer', host.layerName(info.layer)],
        ['Width', f4(info.width)],
        ...(nets.length ? [[pair ? 'Routed Lengths' : 'Routed Length', nets.map(([, l]) => f4(l)).join(', ')] as [string, string]] : []),
        [`${info.mode === 'diff_pair_skew' ? 'Target Skew' : 'Target Length'}: ${f4(info.settings.target ?? 0)}`, '(from tuning pattern properties)'],
      ];
    }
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
        ...((): [string, string][] => {
          const st = host.trackStats?.(n);
          return st ? [['Routed Length', f4(st.routed)], ['Copper Area', fmtArea(st.area)]] : [];
        })(),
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
        // 板上文字：`PCB Text`（rec-pcb10 pn-text）
        [n.head === 'gr_text' ? 'PCB Text' : 'Text', text],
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
    case 'shape':
      return shapeMessage(shapeItem(n), host.layerName, 'Default') ?? [];
    case 'dimension':
      if (['aligned', 'orthogonal'].includes(dimType(n))) return dimMessage(n, host);
      break;
    case 'group':
      // rec-pcb29 grpsel-p2：Group <unnamed>｜Members 2
      return [['Group', groupName(n) || '<unnamed>'], ['Members', String(groupMembers(n).length)]];
    case 'other':
      if (n.head === 'point')
        return [['PCB Point', ''], ['Position X', f4(num(n, 'at'))], ['Position Y', f4(num(n, 'at', 1))], ['Size', f4(n.num('size', 1))], ['Layer', host.layerName(n.text('layer') ?? '')]];
      // rec-pcb11 bc-rect-sel：Barcode QR_CODE｜Text｜Layer｜Angle｜Text Height
      if (n.head === 'barcode')
        return [['Barcode', BARCODE_TYPE[n.text('type') ?? 'qr'] ?? ''], ['Text', n.text('text') ?? ''], ['Layer', host.layerName(n.text('layer') ?? '')], ['Angle', deg(n.child('at')?.argNum(2) || 0)], ['Text Height', f4(n.num('text_height', 1))]];
      // rec-pcb11 table-big-prev／table-rot-after：Table｜1 Columns
      if (n.head === 'table') return [['Table', `${Math.max(1, n.num('column_count', 1))} Columns`]];
      // rec-pcb11 table-text-dlg：Table Cell A1｜Text｜Layer｜Mirror｜Cell Width｜Cell Height｜Font｜Text Thickness｜Text Width｜Text Height
      if (n.head === 'table_cell') return tableCellMessage(n, host);
      break;
      break;
    case 'zone': {
      if (n.child('keepout')) {
        // rec-pcb36 repgrp-area：Type｜Placement source｜Layer「F.Cu and B.Cu」｜Name｜Outline Area「1647.989 mm²」｜Corner Count。
        // 沒有啟用 placement 時的 Placement source 與三層以上的 Layer 寫法沒有錄到（推定）
        const z = zoneSpecOf(n);
        const pts = n.child('polygon')?.child('pts')?.children('xy') ?? [];
        const ring = pts.map((q) => ({ x: q.argNum(0) ?? 0, y: q.argNum(1) ?? 0 }));
        let a = 0;
        ring.forEach((p, i) => {
          const q = ring[(i + 1) % ring.length]!;
          a += p.x * q.y - q.x * p.y;
        });
        const names = z.layers.map((l) => host.layerName(l));
        return [
          ['Type', 'Rule Area'],
          ['Placement source', z.placement ? z.sheetname : ''],
          ['Layer', names.length === 2 ? `${names[0]} and ${names[1]}` : names.join(', ')],
          ['Name', z.name],
          ['Outline Area', `${(Math.abs(a) / 2).toFixed(3)} mm²`],
          ['Corner Count', String(ring.length)],
        ];
      }
      if (zoneKindOf(n) !== 'copper') break;
      const z = zoneSpecOf(n);
      // Filled Area、Corner Count 是填滿後的多邊形（沒填滿時 0.00 mm²、0；填滿的值等 15-E）
      const filled = n.children('filled_polygon');
      const corners = filled.reduce((a, f) => a + (f.child('pts')?.lists().length ?? 0), 0);
      return [
        ['Type', 'Copper Zone'],
        ['Net', z.net],
        ['Resolved Netclass', 'Default'],
        ['Priority', String(z.priority)],
        ['Layer', z.layers.map((l) => host.layerName(l)).join(', ')],
        ['Fill Mode', z.fillMode === 'hatch' ? 'Hatched' : 'Solid'],
        ['Filled Area', `${zoneFilledArea(filled).toFixed(2)} mm²`],
        [`Min Clearance: ${f4(z.clearance)}`, '(from zone)'],
        ['Corner Count', String(corners)],
      ];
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
  }
  return [['Type', kindTitle(it)], ['Layer', host.layerName(n.text('layer') ?? '')]];
}

function tableCellMessage(n: SList, host: PropsHost): [string, string][] {
  const t = host.root.children('table').find((x) => x.child('cells')?.children('table_cell').includes(n));
  const cols = Math.max(1, t?.num('column_count', 1) ?? 1);
  const i = t?.child('cells')?.children('table_cell').indexOf(n) ?? 0;
  const eff = n.child('effects');
  const font = eff?.child('font');
  const size = font?.child('size');
  const h = size?.argNum(0) ?? 1.27;
  const s = { x: num(n, 'start'), y: num(n, 'start', 1) };
  const e = { x: num(n, 'end'), y: num(n, 'end', 1) };
  const thick = font?.child('thickness')?.argNum(0);
  return [
    ['Table Cell', `${String.fromCharCode(65 + (i % cols))}${Math.floor(i / cols) + 1}`],
    ['Text', n.argText(0) ?? ''],
    ['Layer', host.layerName(n.text('layer') ?? '')],
    ['Mirror', (eff?.child('justify')?.atoms() ?? []).map(String).includes('mirror') ? 'Yes' : 'No'],
    ['Cell Width', f4(Math.abs(e.x - s.x))],
    ['Cell Height', f4(Math.abs(e.y - s.y))],
    ['Font', 'Default'],
    ['Text Thickness', thick === undefined ? 'Auto' : f4(thick)],
    ['Text Width', f4(size?.argNum(1) ?? h)],
    ['Text Height', f4(h)],
  ];
}

/** 填滿多邊形的面積和（mm²，鞋帶公式；KiCad 扣掉的洞已經在 filled_polygon 的外框裡）。 */
function zoneFilledArea(polys: SList[]): number {
  let a = 0;
  for (const f of polys) {
    const p = (f.child('pts')?.lists() ?? []).map((q) => [q.argNum(0), q.argNum(1)] as const);
    let s = 0;
    for (let i = 0; i < p.length; i++) {
      const [x1, y1] = p[i]!;
      const [x2, y2] = p[(i + 1) % p.length]!;
      s += x1 * y2 - x2 * y1;
    }
    a += Math.abs(s) / 2;
  }
  return a;
}

/** 封裝的 (attr …) 旗標：KiCad 的順序是類型（smd／through_hole）在前，旗標依 board_only、exclude_from_pos_files、exclude_from_bom、allow_missing_courtyard、dnp。 */
export function setFootprintAttr(n: SList, k: string, v: boolean): void {
  const cur = (n.child('attr')?.atoms() ?? []).map(String).filter((x) => x !== k);
  const next = v ? [...cur, k] : cur;
  const ORDER = ['smd', 'through_hole', 'board_only', 'exclude_from_pos_files', 'exclude_from_bom', 'allow_soldermask_bridges', 'allow_missing_courtyard', 'dnp'];
  next.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  if (next.length) n.set('attr', next.map((x) => sym(x)), ['property']);
  else n.removeChild('attr');
}
