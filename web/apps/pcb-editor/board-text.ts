// 板上文字（`gr_text`）與文字框（`gr_text_box`）的讀寫：對話框的值 ↔ 節點。只寫回改過的欄位（其餘照檔案原樣），
// 新物件的欄位順序照 KiCad 10.0.8 存出的檔（closeup 板的 CLOSEUP：text、at、layer、uuid、effects）。
import { SList, Sym, getAt, list, newUuid, sym, yesNo, type Vec2 } from '@webos/eda-core';
import { mm, nm } from '@webos/pcb-core';
import { round6 } from '../shared/kicad-props';
import { layerClassOf } from '../shared/draw';
import type { BoardDefaults } from './board-defaults';
import type { BoardTextBoxSpec, BoardTextSpec, HAlign, VAlign } from './text-dialogs';

const atomStr = (a: unknown): string => String(a instanceof Sym ? a.text : a);
const lockedOf = (n: SList): boolean => n.flag('locked') || n.child('locked')?.argText(0) === 'yes';

function styleOf(n: SList): Omit<BoardTextSpec, 'text' | 'layer' | 'locked' | 'knockout' | 'at' | 'angle'> {
  const e = n.child('effects');
  const f = e?.child('font');
  const size = f?.child('size');
  const j = e?.child('justify')?.atoms().map(atomStr) ?? [];
  return {
    font: f?.text('face') ?? 'KiCad Font',
    bold: f?.flag('bold') ?? false,
    italic: f?.flag('italic') ?? false,
    halign: j.includes('left') ? 'left' : j.includes('right') ? 'right' : 'center',
    valign: j.includes('top') ? 'top' : j.includes('bottom') ? 'bottom' : 'center',
    mirror: j.includes('mirror'),
    width: size ? size.argNum(1) : 1,
    height: size ? size.argNum(0) : 1,
    thickness: f?.num('thickness', 0.15) ?? 0.15,
  };
}

export function boardTextSpec(n: SList): BoardTextSpec {
  const at = getAt(n);
  const layer = n.child('layer');
  return {
    text: n.argText(0) ?? '',
    layer: layer?.argText(0) ?? 'F.SilkS',
    locked: lockedOf(n),
    knockout: layer?.atoms().some((a) => a instanceof Sym && a.text === 'knockout') ?? false,
    ...styleOf(n),
    at: { x: at.x, y: at.y },
    angle: at.angle,
  };
}

export function boardTextBoxSpec(n: SList): BoardTextBoxSpec {
  const stroke = n.child('stroke');
  return {
    text: n.argText(0) ?? '',
    layer: n.child('layer')?.argText(0) ?? 'F.SilkS',
    locked: lockedOf(n),
    ...styleOf(n),
    angle: n.child('angle')?.argNum(0) ?? 0,
    border: n.child('border')?.argText(0) !== 'no',
    borderWidth: stroke?.num('width', 0.1) ?? 0.1,
    borderStyle: stroke?.text('type') ?? 'solid',
  };
}

/** 字型、大小、對齊等共用部分寫回 `(effects …)`。 */
function applyStyle(n: SList, before: ReturnType<typeof styleOf>, r: ReturnType<typeof styleOf>): void {
  let e = n.child('effects');
  if (!e) {
    e = list('effects', list('font', list('size', 1, 1), list('thickness', 0.15)));
    n.push(e);
  }
  let f = e.child('font');
  if (!f) {
    f = list('font');
    e.items.splice(1, 0, f);
  }
  if (r.font !== before.font) {
    if (r.font === 'KiCad Font') f.removeChild('face');
    else if (f.child('face')) f.set('face', [r.font]);
    else f.items.splice(1, 0, list('face', r.font));
  }
  if (r.width !== before.width || r.height !== before.height) f.set('size', [round6(r.height), round6(r.width)], ['face']);
  if (r.thickness !== before.thickness) f.set('thickness', [round6(r.thickness)], ['size']);
  for (const k of ['bold', 'italic'] as const) {
    if (r[k] === before[k]) continue;
    if (r[k]) f.set(k, [yesNo(true)], ['size', 'thickness']);
    else f.removeChild(k);
  }
  if (r.halign !== before.halign || r.valign !== before.valign || r.mirror !== before.mirror) {
    const j = justifyAtoms(r.halign, r.valign, r.mirror);
    if (j.length === 0) e.removeChild('justify');
    else e.set('justify', j.map((x) => sym(x)), ['font']);
  }
}

const justifyAtoms = (h: HAlign, v: VAlign, mirror: boolean): string[] => [h === 'center' ? '' : h, v === 'center' ? '' : v, mirror ? 'mirror' : ''].filter(Boolean);

function applyLocked(n: SList, locked: boolean, after: readonly string[]): void {
  if (locked === lockedOf(n)) return;
  if (locked) n.set('locked', [yesNo(true)], after as string[]);
  else {
    n.removeChild('locked');
    const i = n.items.findIndex((x) => x instanceof Sym && x.text === 'locked');
    if (i > 0) n.items.splice(i, 1);
  }
}

export function applyBoardText(n: SList, before: BoardTextSpec, r: BoardTextSpec): void {
  if (r.text !== before.text) n.items[1] = r.text;
  if (r.at.x !== before.at.x || r.at.y !== before.at.y || r.angle !== before.angle) n.set('at', [round6(r.at.x), round6(r.at.y), round6(r.angle)]);
  if (r.layer !== before.layer || r.knockout !== before.knockout) n.set('layer', [r.layer, ...(r.knockout ? [sym('knockout')] : [])], ['at']);
  applyLocked(n, r.locked, []);
  applyStyle(n, before, r);
}

export function applyBoardTextBox(n: SList, before: BoardTextBoxSpec, r: BoardTextBoxSpec): void {
  if (r.text !== before.text) n.items[1] = r.text;
  if (r.layer !== before.layer) n.set('layer', [r.layer], ['angle', 'end', 'pts', 'margins']);
  if (r.angle !== before.angle) {
    if (r.angle === 0) n.removeChild('angle');
    else n.set('angle', [round6(r.angle)], ['end', 'pts']);
  }
  applyLocked(n, r.locked, []);
  applyStyle(n, before, r);
  if (r.border !== before.border) n.set('border', [yesNo(r.border)], ['effects']);
  if (r.borderWidth !== before.borderWidth || r.borderStyle !== before.borderStyle) {
    n.set('stroke', [list('width', round6(r.borderWidth)), list('type', sym(r.borderStyle))], ['border', 'effects']);
  }
}

/**
 * 預設線寬達到字高的 1/5 時 KiCad 把新文字標成粗體（rec-pcb10 text-cu：銅層 1.5 mm 字、0.3 線寬存成 (bold yes)；
 * 絲印 1 mm、0.1 沒有）。門檻取 1/5 是推定。
 */
const isBold = (c: { textHeight: number; textWidth: number; textThickness: number }): boolean => c.textThickness >= Math.min(c.textHeight, c.textWidth) / 5 - 1e-9;

/** 新文字的預設：作用層類別的字寬、字高、線寬與斜體；水平靠左、垂直靠下（rec-pcb9 text-new）。 */
export function newTextSpec(layer: string, at: Vec2, d: BoardDefaults): BoardTextSpec {
  const c = d.classes[layerClassOf(layer)];
  return {
    text: '',
    layer,
    locked: false,
    knockout: false,
    font: 'KiCad Font',
    bold: isBold(c),
    italic: c.italic,
    halign: 'left',
    valign: 'bottom',
    mirror: layer.startsWith('B.'),
    width: c.textWidth,
    height: c.textHeight,
    thickness: c.textThickness,
    at,
    angle: 0,
  };
}

export function newTextBoxSpec(layer: string, d: BoardDefaults): BoardTextBoxSpec {
  const c = d.classes[layerClassOf(layer)];
  return {
    text: '',
    layer,
    locked: false,
    font: 'KiCad Font',
    bold: isBold(c),
    italic: c.italic,
    halign: 'left',
    valign: 'top',
    mirror: layer.startsWith('B.'),
    width: c.textWidth,
    height: c.textHeight,
    thickness: c.textThickness,
    angle: 0,
    border: true,
    borderWidth: c.lineWidth,
    borderStyle: 'solid',
  };
}

function effectsNode(s: ReturnType<typeof styleOf>): SList {
  const font = list('font');
  if (s.font !== 'KiCad Font') font.push(list('face', s.font));
  font.push(list('size', round6(s.height), round6(s.width)), list('thickness', round6(s.thickness)));
  if (s.bold) font.push(list('bold', yesNo(true)));
  if (s.italic) font.push(list('italic', yesNo(true)));
  const e = list('effects', font);
  const j = justifyAtoms(s.halign, s.valign, s.mirror);
  if (j.length) e.push(list('justify', ...j.map((x) => sym(x))));
  return e;
}

/** 新的 `gr_text`（KiCad 存檔的欄位順序：text、at、layer、uuid、effects）。 */
export function textNode(s: BoardTextSpec, uuid = true): SList {
  const n = list('gr_text', s.text, list('at', round6(s.at.x), round6(s.at.y), round6(s.angle)), list('layer', s.layer, ...(s.knockout ? [sym('knockout')] : [])));
  if (s.locked) n.items.splice(2, 0, list('locked', yesNo(true)));
  if (uuid) n.push(list('uuid', newUuid()));
  n.push(effectsNode(s));
  return n;
}

export const NEW_TEXTBOX_MARGIN = 1.0025;

/**
 * 文字的外框高（mm）：單行 1.17 × 字高 ＋ 3.51 × 線寬，每多一行加行距 1.609944 × 字高（與內容無關：`TB`、`gy`
 * 一樣高）。pcbnew 的 GetTextBox／GetInterline 在 1、1.27、1.5、2 mm 字高與 0.1–0.3 mm 線寬、1–3 行實測吻合
 * （scratch tboxprobe.py）。
 */
export function textBlockHeight(text: string, height: number, thickness: number): number {
  if (text === '') return 0;
  const lines = text.split('\n').length;
  return mm(nm(1.17 * height + 3.51 * thickness) + (lines - 1) * nm(1.609944 * height));
}

/** 文字方塊的最小高度＝上下邊距＋文字外框（pcbnew GetMinSize；rec-pcb10 tbox 3.526、tbox-cu 4.813）。 */
export const textBoxMinHeight = (s: BoardTextBoxSpec, margin = NEW_TEXTBOX_MARGIN): number => (s.text === '' ? 0 : mm(2 * nm(margin) + nm(textBlockHeight(s.text, s.height, s.thickness))));

/** 新的 `gr_text_box`：兩角、邊距、層、uuid、effects、border、stroke。 */
export function textBoxNode(s: BoardTextBoxSpec, a: Vec2, b: Vec2, uuid = true): SList {
  // 邊距：新文字方塊一律 1.0025（rec-pcb10 tbox 1 mm 字、0.1 框線，tbox-cu 1.5 mm 字、0.2 框線，rec-pcb9 table
  // 1.27 mm 字都是 1.0025＝0.75 × 1.27 ＋ 0.1 / 2，看來是建構時的預設字高與線寬算的，不跟著層的預設值）
  const m = NEW_TEXTBOX_MARGIN;
  // 畫出來的框比文字矮時，往下長到最小高度（Draw Text Box 按 OK 之後；rec-pcb10 tbox：點 91,91→96,93.5 存成 end 96 94.526）
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(Math.max(a.y, b.y), top + textBoxMinHeight(s, m));
  const n = list('gr_text_box', s.text, list('start', round6(Math.min(a.x, b.x)), round6(top)), list('end', round6(Math.max(a.x, b.x)), round6(bottom)));
  if (s.angle) n.push(list('angle', round6(s.angle)));
  n.push(list('margins', m, m, m, m), list('layer', s.layer));
  if (s.locked) n.items.splice(2, 0, list('locked', yesNo(true)));
  if (uuid) n.push(list('uuid', newUuid()));
  // 最後是 (knockout no)（rec-pcb10 tbox；文字方塊對話框沒有 Knockout 選項）
  n.push(effectsNode(s), list('border', yesNo(s.border)), list('stroke', list('width', round6(s.borderWidth)), list('type', sym(s.borderStyle))), list('knockout', yesNo(false)));
  return n;
}
