// 封裝編輯器與 PCB 編輯器共用的圖形屬性對話框（D14-10，14-D；電路板 15-D 多 Locked 與 Net）：Segment／Rectangle／Circle／Arc／Polygon／Curve Properties。
// 版面、分頁、選項由 KiCad 10.0.8 錄製（`scripts/kicad10-ui/dialogs/rec-fpdlg.sh`、`rec-fpdlg2.sh` 的 shapetabs），
// 按 OK 寫回檔案的結果對照 `rec-fpshape.sh`（`kicad10/dialogs/footprint-editor/shape-*.txt`）。
//
// 幾何分頁（By Endpoints／By Length and Angle、By Corners／By Corner and Size／By Center and Size、
// By Center/Radius／By Center/Point、By Center/Start/Angle／By Start/Mid/End）共用同一份幾何：
// 換分頁時先把舊分頁的欄位算回幾何，再填新分頁；按 OK 時讀目前的分頁。
import { SList, getAt, list, sym, type EdaEditor, type Vec2 } from '@webos/eda-core';
import { BOARD_LAYERS, type FpItem } from '@webos/fp-editor';
import { CheckCtrl, ChoiceCtrl, ComboCtrl, KiDialog, UnitCtrl, formGrid, hbox, kdLabel, lineStyleIcon, notebook, vbox, type LengthUnits } from '@webos/kicad-ui';
import { LINE_STYLES, round6 } from './kicad-props';
import { userCoords } from './user-coords';
import './shape-dialog.css';

export interface ItemDialogCtx {
  editor: EdaEditor;
  units?: () => LengthUnits;
  /** 層的顏色（下拉選單左側的色塊）。 */
  layerColor?(id: string): string | undefined;
  /** 對話框底下的一行（`Footprint REF** (T), front side, rotated 0 deg`）。 */
  footprintInfo: string;
  /** 層下拉的選項；沒給時用封裝編輯器的清單（Inner layers 合成一項）。 */
  layers?: readonly { value: string; label: string }[];
  /** 電路板上的圖形（15-D，rec-pcb9 的 *-dlg）：多了 Locked 與 Net（只有銅層能選）。 */
  board?: BoardShapeOptions;
}

export interface BoardShapeOptions {
  /** Net 下拉的網路名稱（不含沒有網路）。 */
  nets: readonly string[];
  net(n: SList): string;
  locked(n: SList): boolean;
  /** OK 之後寫回網路與鎖定（在同一個復原步驟裡）。 */
  apply(n: SList, r: { net: string; locked: boolean }): void;
}

/** Net 下拉沒有網路時的文字（rec-pcb9 ln-cu-dlg）。 */
export const NO_NET = '<no net>';

/**
 * 對話框的層下拉（實測 10.0.8）：F.Cu、Inner layers、B.Cu、技術層、使用者層，最後 User.1–4
 * （新封裝的 4 層使用者層；Properties 面板的 Layer 列沒有）。
 */
export const DIALOG_LAYERS: readonly { value: string; label: string }[] = [
  { value: 'F.Cu', label: 'F.Cu' },
  { value: 'In1.Cu', label: 'Inner layers' },
  ...BOARD_LAYERS.filter((l) => l.kind !== 'copper' && !/^User\.[5-9]$/.test(l.id)).reduce<{ value: string; label: string }[]>((acc, l) => {
    if (acc.length === 0) acc.push({ value: 'B.Cu', label: 'B.Cu' });
    acc.push({ value: l.id, label: l.name });
    return acc;
  }, []),
];

/** 層下拉：左側的色塊跟著目前的層。 */
export function layerChoice(d: KiDialog, value: string, ctx: Pick<ItemDialogCtx, 'layerColor' | 'layers'>): ChoiceCtrl<string> {
  const base = ctx.layers ?? DIALOG_LAYERS;
  const opts = base.some((l) => l.value === value) ? base : [...base, { value, label: value }];
  const c = new ChoiceCtrl<string>(d, opts, value, { icon: (v) => swatch(ctx.layerColor?.(v) ?? '#808080') });
  c.el.classList.add('fp-layer-choice');
  return c;
}

function swatch(color: string): SVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 14 14');
  s.setAttribute('width', '14');
  s.setAttribute('height', '14');
  s.setAttribute('aria-hidden', 'true');
  const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r.setAttribute('x', '0.5');
  r.setAttribute('y', '0.5');
  r.setAttribute('width', '13');
  r.setAttribute('height', '13');
  r.setAttribute('fill', color);
  r.setAttribute('stroke', '#000');
  s.append(r);
  return s;
}

const isCopper = (l: string): boolean => l.endsWith('.Cu');

/** 對話框標題的物件名稱（與封裝編輯器 props.ts 的 itemTitle 相同）。 */
export function shapeTitle(kind: string): string {
  return { line: 'Segment', rect: 'Rectangle', circle: 'Circle', arc: 'Arc', poly: 'Polygon', bezier: 'Curve' }[kind] ?? 'Shape';
}

/** 線型下拉的選項（實測：Solid／Dashed／Dotted／Dash-Dot／Dash-Dot-Dot；檔案的 default 顯示成 Solid）。 */
const STYLE_CHOICES = LINE_STYLES.filter(([, f]) => f !== 'default').map(([l]) => l);
/** 填滿下拉（KiCad 10：多了三種網紋）。 */
export const FILL_CHOICES = [
  ['None', 'no'],
  ['Solid', 'yes'],
  ['Hatch', 'hatch'],
  ['Reverse Hatch', 'reverse_hatch'],
  ['Cross-hatch', 'cross_hatch'],
] as const;

export function fillLabel(n: SList): string {
  const f = n.child('fill');
  if (!f) return 'None';
  const t = f.text('type') ?? f.argText(0) ?? 'no';
  if (t === 'solid' || t === 'yes') return 'Solid';
  return FILL_CHOICES.find(([, v]) => v === t)?.[0] ?? 'None';
}

const pt = (n: SList, name: string): Vec2 => ({ x: n.child(name)?.argNum(0) ?? 0, y: n.child(name)?.argNum(1) ?? 0 });
function setPt(n: SList, name: string, p: Vec2): void {
  n.set(name, [round6(p.x), round6(p.y)]);
}
const deg = (r: number): number => (r * 180) / Math.PI;
const rad = (d: number): number => (d * Math.PI) / 180;
/** 繞 c 轉 a 度（KiCad 的正角＝螢幕上順時針，Y 向下座標的數學正向）。 */
function rotateAbout(p: Vec2, c: Vec2, a: number): Vec2 {
  const s = Math.sin(rad(a));
  const k = Math.cos(rad(a));
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * k - dy * s, y: c.y + dx * s + dy * k };
}

/** 三點決定的圓心；共線時回傳 null。 */
export function circumcenter(a: Vec2, b: Vec2, c: Vec2): Vec2 | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  return { x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d };
}

/** 弧的圓心角（度）：由起點經過中點到終點，正值是螢幕上順時針。 */
export function arcSweep(s: Vec2, m: Vec2, e: Vec2): number {
  const c = circumcenter(s, m, e);
  if (!c) return 0;
  const wrap = (a: number): number => ((a % 360) + 360) % 360;
  const a0 = deg(Math.atan2(s.y - c.y, s.x - c.x));
  const am = wrap(deg(Math.atan2(m.y - c.y, m.x - c.x)) - a0);
  const ae = wrap(deg(Math.atan2(e.y - c.y, e.x - c.x)) - a0);
  return am < ae ? ae : ae - 360;
}

/** 一個幾何分頁：欄位、由幾何填入、算回幾何。 */
interface GeoPage {
  title: string;
  el: HTMLElement;
  load(): void;
  store(): void;
}

/** 「Start Point」「End Point」那種上方標題、X／Y 兩列的小格。 */
function pointBlock(title: string, x: UnitCtrl, y: UnitCtrl): HTMLElement {
  const b = vbox(kdLabel(title), formGrid('auto auto auto', kdLabel('X:'), x.el, x.unitEl, kdLabel('Y:'), y.el, y.unitEl));
  b.classList.add('fp-geo-point');
  return b;
}
function valueRows(...rows: [string, UnitCtrl][]): HTMLElement {
  return formGrid('auto 1fr auto', ...rows.flatMap(([l, c]) => [kdLabel(l), c.el, c.unitEl]));
}

export async function shapeDialog(it: FpItem, ctx: ItemDialogCtx): Promise<boolean> {
  const n = it.node;
  const title = `${shapeTitle(it.kind)} Properties`;
  const d = new KiDialog({ title, ok: 'OK', cancel: 'Cancel', units: ctx.units, className: 'fp-shape-dialog' });
  const L = (v: number) => new UnitCtrl(d, round6(v));
  // 點的座標（Start／End／Center／Mid／Control Point）跟著 Origins & Axes（rec-pcb50）；長度、半徑、大小不換算
  const X = (v: number) => new UnitCtrl(d, round6(v), { coord: { axis: 'x', t: userCoords } });
  const Y = (v: number) => new UnitCtrl(d, round6(v), { coord: { axis: 'y', t: userCoords } });
  const A = (v: number) => new UnitCtrl(d, round6(v), { kind: 'angle', unitText: '°' });
  const num = (c: UnitCtrl): number => c.value ?? 0;

  // 幾何
  const pages: GeoPage[] = [];
  let apply: () => void = () => undefined;
  switch (it.kind) {
    case 'line': {
      let s = pt(n, 'start');
      let e = pt(n, 'end');
      const [sx, sy, ex, ey] = [X(s.x), Y(s.y), X(e.x), Y(e.y)];
      const lineLen = (): number => Math.hypot(e.x - s.x, e.y - s.y);
      // 角度：螢幕上逆時針為正（Y 向上），與 KiCad 的線段角度相同
      const lineAng = (): number => deg(Math.atan2(-(e.y - s.y), e.x - s.x));
      const [sx2, sy2, len, ang] = [X(s.x), Y(s.y), L(lineLen()), A(lineAng())];
      pages.push(
        {
          title: 'By Endpoints',
          el: hbox(pointBlock('Start Point', sx, sy), pointBlock('End Point', ex, ey)),
          load: () => void [sx.setValue(round6(s.x)), sy.setValue(round6(s.y)), ex.setValue(round6(e.x)), ey.setValue(round6(e.y))],
          store: () => {
            s = { x: num(sx), y: num(sy) };
            e = { x: num(ex), y: num(ey) };
          },
        },
        {
          title: 'By Length and Angle',
          el: hbox(pointBlock('Start Point', sx2, sy2), vbox(kdLabel(''), valueRows(['Length:', len], ['Angle:', ang]))),
          load: () => {
            sx2.setValue(round6(s.x));
            sy2.setValue(round6(s.y));
            len.setValue(round6(lineLen()));
            ang.setValue(round6(lineAng()));
          },
          store: () => {
            s = { x: num(sx2), y: num(sy2) };
            const l = num(len);
            const a = rad(num(ang));
            e = { x: s.x + l * Math.cos(a), y: s.y - l * Math.sin(a) };
          },
        },
      );
      apply = () => {
        setPt(n, 'start', s);
        setPt(n, 'end', e);
      };
      break;
    }
    case 'rect': {
      let s = pt(n, 'start');
      let e = pt(n, 'end');
      const [sx, sy, ex, ey] = [X(s.x), Y(s.y), X(e.x), Y(e.y)];
      const [sx2, sy2, w2, h2] = [X(s.x), Y(s.y), L(e.x - s.x), L(e.y - s.y)];
      const [cx3, cy3, w3, h3] = [X((s.x + e.x) / 2), Y((s.y + e.y) / 2), L(e.x - s.x), L(e.y - s.y)];
      pages.push(
        {
          title: 'By Corners',
          el: hbox(pointBlock('Start Point', sx, sy), pointBlock('End Point', ex, ey)),
          load: () => void [sx.setValue(round6(s.x)), sy.setValue(round6(s.y)), ex.setValue(round6(e.x)), ey.setValue(round6(e.y))],
          store: () => {
            s = { x: num(sx), y: num(sy) };
            e = { x: num(ex), y: num(ey) };
          },
        },
        {
          title: 'By Corner and Size',
          el: hbox(pointBlock('Start Point', sx2, sy2), pointBlock('Size', w2, h2)),
          load: () => void [sx2.setValue(round6(s.x)), sy2.setValue(round6(s.y)), w2.setValue(round6(e.x - s.x)), h2.setValue(round6(e.y - s.y))],
          store: () => {
            s = { x: num(sx2), y: num(sy2) };
            e = { x: s.x + num(w2), y: s.y + num(h2) };
          },
        },
        {
          title: 'By Center and Size',
          el: hbox(pointBlock('Center', cx3, cy3), pointBlock('Size', w3, h3)),
          load: () => void [cx3.setValue(round6((s.x + e.x) / 2)), cy3.setValue(round6((s.y + e.y) / 2)), w3.setValue(round6(e.x - s.x)), h3.setValue(round6(e.y - s.y))],
          store: () => {
            const c = { x: num(cx3), y: num(cy3) };
            const w = num(w3);
            const h = num(h3);
            s = { x: c.x - w / 2, y: c.y - h / 2 };
            e = { x: c.x + w / 2, y: c.y + h / 2 };
          },
        },
      );
      apply = () => {
        setPt(n, 'start', s);
        setPt(n, 'end', e);
      };
      break;
    }
    case 'circle': {
      let c = pt(n, 'center');
      let p = pt(n, 'end');
      const [cx, cy, r] = [X(c.x), Y(c.y), L(Math.hypot(p.x - c.x, p.y - c.y))];
      const [cx2, cy2, px, py] = [X(c.x), Y(c.y), X(p.x), Y(p.y)];
      pages.push(
        {
          title: 'By Center/Radius',
          el: hbox(pointBlock('Center', cx, cy), vbox(kdLabel(''), valueRows(['Radius:', r]))),
          load: () => void [cx.setValue(round6(c.x)), cy.setValue(round6(c.y)), r.setValue(round6(Math.hypot(p.x - c.x, p.y - c.y)))],
          store: () => {
            const nc = { x: num(cx), y: num(cy) };
            const old = Math.hypot(p.x - c.x, p.y - c.y);
            const dir = old > 0 ? { x: (p.x - c.x) / old, y: (p.y - c.y) / old } : { x: 1, y: 0 };
            const nr = num(r);
            c = nc;
            p = { x: nc.x + dir.x * nr, y: nc.y + dir.y * nr };
          },
        },
        {
          title: 'By Center/Point',
          el: hbox(pointBlock('Center', cx2, cy2), pointBlock('Point on Circle', px, py)),
          load: () => void [cx2.setValue(round6(c.x)), cy2.setValue(round6(c.y)), px.setValue(round6(p.x)), py.setValue(round6(p.y))],
          store: () => {
            c = { x: num(cx2), y: num(cy2) };
            p = { x: num(px), y: num(py) };
          },
        },
      );
      apply = () => {
        setPt(n, 'center', c);
        setPt(n, 'end', p);
      };
      break;
    }
    case 'arc': {
      let s = pt(n, 'start');
      let m = pt(n, 'mid');
      let e = pt(n, 'end');
      const c0 = circumcenter(s, m, e) ?? m;
      const [cx, cy, sx, sy, ia] = [X(c0.x), Y(c0.y), X(s.x), Y(s.y), A(arcSweep(s, m, e))];
      const [sx2, sy2, mx, my, ex, ey] = [X(s.x), Y(s.y), X(m.x), Y(m.y), X(e.x), Y(e.y)];
      pages.push(
        {
          title: 'By Center/Start/Angle',
          el: vbox(hbox(pointBlock('Center', cx, cy), pointBlock('Start Point', sx, sy)), valueRows(['Included Angle:', ia])),
          load: () => {
            const c = circumcenter(s, m, e) ?? m;
            cx.setValue(round6(c.x));
            cy.setValue(round6(c.y));
            sx.setValue(round6(s.x));
            sy.setValue(round6(s.y));
            ia.setValue(round6(arcSweep(s, m, e)));
          },
          store: () => {
            const c = { x: num(cx), y: num(cy) };
            s = { x: num(sx), y: num(sy) };
            const a = num(ia);
            m = rotateAbout(s, c, a / 2);
            e = rotateAbout(s, c, a);
          },
        },
        {
          title: 'By Start/Mid/End',
          el: hbox(pointBlock('Start Point', sx2, sy2), pointBlock('Mid Point', mx, my), pointBlock('End Point', ex, ey)),
          load: () => void [sx2.setValue(round6(s.x)), sy2.setValue(round6(s.y)), mx.setValue(round6(m.x)), my.setValue(round6(m.y)), ex.setValue(round6(e.x)), ey.setValue(round6(e.y))],
          store: () => {
            s = { x: num(sx2), y: num(sy2) };
            m = { x: num(mx), y: num(my) };
            e = { x: num(ex), y: num(ey) };
          },
        },
      );
      apply = () => {
        setPt(n, 'start', s);
        setPt(n, 'mid', m);
        setPt(n, 'end', e);
      };
      break;
    }
    case 'bezier': {
      const q = n.child('pts')?.lists() ?? [];
      const ctl = q.map((x) => [X(x.argNum(0)), Y(x.argNum(1))] as const);
      const names = ['Start Point', 'Control Point 1', 'Control Point 2', 'End Point'];
      pages.push({
        title: 'By Points',
        el: hbox(...ctl.map(([x, y], i) => pointBlock(names[i] ?? `Point ${i + 1}`, x, y))),
        load: () => undefined,
        store: () => undefined,
      });
      apply = () =>
        ctl.forEach(([x, y], i) => {
          const node = q[i];
          if (node) {
            node.items[1] = round6(num(x));
            node.items[2] = round6(num(y));
          }
        });
      break;
    }
  }

  let active = 0;
  const geo =
    pages.length > 0
      ? notebook(
          pages.map((p) => ({ title: p.title, el: p.el })),
          {
            onSelect: (i) => {
              if (i === active) return;
              d.commitAll();
              pages[active]!.store();
              pages[i]!.load();
              active = i;
            },
          },
        )
      : null;

  // 圓角矩形
  const radius = n.child('radius') ?? n.child('corner_radius');
  const rounded = it.kind === 'rect' ? new CheckCtrl(d, 'Rounded rectangle', !!radius && radius.argNum(0) > 0) : null;
  const corner = it.kind === 'rect' ? new UnitCtrl(d, radius && radius.argNum(0) > 0 ? round6(radius.argNum(0)) : null) : null;
  if (corner && !radius) corner.el.value = '';

  // 線寬、線型、填滿、層
  const stroke = n.child('stroke');
  const width = new UnitCtrl(d, round6(stroke?.num('width', 0) ?? 0));
  const styleFile = stroke?.text('type') ?? 'default';
  const styleLabel = LINE_STYLES.find(([, f]) => f === (styleFile === 'default' ? 'solid' : styleFile))?.[0] ?? 'Solid';
  const style = new ChoiceCtrl<string>(d, STYLE_CHOICES, styleLabel, { icon: (v) => lineStyleIcon(v) });
  const closed = it.kind === 'rect' || it.kind === 'circle' || it.kind === 'poly';
  const fill = closed ? new ChoiceCtrl<string>(d, FILL_CHOICES.map(([l]) => l), fillLabel(n)) : null;
  const layer = layerChoice(d, it.layer, ctx);
  const board = ctx.board;
  const locked = board ? new CheckCtrl(d, 'Locked', board.locked(n)) : null;
  const curNet = board?.net(n) ?? '';
  const net = board ? new ComboCtrl(d, curNet === '' ? NO_NET : curNet, () => [NO_NET, ...board.nets]) : null;

  // Technical Layers：只有銅層上的圖形可以開防焊（Solder mask）並設定外擴
  const maskMargin = n.child('solder_mask_margin');
  const onMask = !!maskMargin || (n.child('layers')?.atoms().map(String) ?? []).some((l) => l.endsWith('.Mask'));
  const mask = new CheckCtrl(d, 'Solder mask', onMask);
  const expansion = new UnitCtrl(d, maskMargin ? round6(maskMargin.argNum(0)) : null);
  if (!maskMargin) expansion.el.value = '';
  const sync = (): void => {
    const cu = isCopper(layer.value ?? '');
    mask.disabled = !cu;
    if (net) {
      net.disabled = !cu;
      netLabel.classList.toggle('disabled', !cu);
    }
    expansion.disabled = !cu || mask.value !== true;
    techLabel.classList.toggle('disabled', !cu);
    if (corner) corner.disabled = rounded?.value !== true;
  };
  const techLabel = kdLabel('Technical Layers');
  const netLabel = kdLabel('Net:');
  layer.onChange(sync);
  mask.onChange(sync);
  rounded?.onChange(sync);

  const props = formGrid(
    'auto auto auto',
    ...(rounded && corner ? [hbox(rounded.el, kdLabel('Corner radius:')), corner.el, corner.unitEl] : []),
    kdLabel('Line width:'),
    width.el,
    width.unitEl,
    kdLabel('Line style:'),
    style.el,
    kdLabel(''),
    ...(fill ? [kdLabel('Fill:'), fill.el, kdLabel('')] : []),
    ...(net ? [netLabel, net.el, kdLabel('')] : []),
    kdLabel('Layer:'),
    layer.el,
    kdLabel(''),
  );
  const tech = vbox(hbox(techLabel, sep()), hbox(mask.el, kdLabel('Expansion:'), expansion.el, expansion.unitEl));
  tech.classList.add('fp-tech-layers');
  d.body.append(...(geo ? [geo] : []), ...(locked ? [locked.el] : []), props, tech);
  sync();
  d.initialFocus = (pages[0]?.el.querySelector('input') as HTMLElement | null) ?? width.el;
  if (!(await d.show())) return false;

  pages[active]?.store();
  ctx.editor.edit(`Edit ${shapeTitle(it.kind)}`, [n], () => {
    apply();
    if (rounded && corner) {
      const r = rounded.value === true ? Math.max(0, corner.value ?? 0) : 0;
      if (r > 0) n.set('radius', [round6(r)], ['end']);
      else {
        n.removeChild('radius');
        n.removeChild('corner_radius');
      }
    }
    writeStroke(n, Math.max(0, width.value ?? 0), LINE_STYLES.find(([l]) => l === style.value)?.[1] ?? 'solid');
    if (fill) n.set('fill', [sym(FILL_CHOICES.find(([l]) => l === fill.value)?.[1] ?? 'no')], ['stroke']);
    const lay = layer.value ?? it.layer;
    // 銅層＋Solder mask：KiCad 10 寫 (layers "F.Cu" "F.Mask")，外擴有填才寫 solder_mask_margin（rec-fpshape.sh 的 sh-ln-mask）
    const withMask = isCopper(lay) && mask.value === true;
    const node = withMask ? list('layers', lay, lay.startsWith('B.') ? 'B.Mask' : 'F.Mask') : list('layer', lay);
    const old = n.items.findIndex((x) => x instanceof SList && (x.head === 'layer' || x.head === 'layers'));
    if (old >= 0) n.items.splice(old, 1, node);
    else {
      const at = n.items.findIndex((x) => x instanceof SList && x.head === 'uuid');
      n.items.splice(at < 0 ? n.items.length : at, 0, node);
    }
    if (withMask && expansion.value !== null && expansion.el.value.trim() !== '') n.set('solder_mask_margin', [round6(expansion.value)], ['layer', 'layers']);
    else n.removeChild('solder_mask_margin');
    if (board) {
      const v = (net?.value ?? '').trim();
      board.apply(n, { net: isCopper(lay) && v !== NO_NET ? v : '', locked: locked?.value === true });
    }
  });
  return true;
}

function sep(): HTMLElement {
  const s = document.createElement('div');
  s.className = 'kd-hsep';
  return s;
}

/** `(stroke (width w) (type t))`：沒有就建在 `layer` 之前（檔案順序：幾何、stroke、fill、layer）。 */
function writeStroke(n: SList, width: number, type: string): void {
  let s = n.child('stroke');
  if (!s) {
    s = list('stroke');
    const at = n.items.findIndex((x) => x instanceof SList && (x.head === 'fill' || x.head === 'layer'));
    n.items.splice(at < 0 ? n.items.length : at, 0, s);
  }
  s.set('width', [round6(width)]);
  s.set('type', [sym(type)], ['width']);
}

/** 讀封裝的位置字串（對話框底下那一行）：`Footprint REF** (T), front side, rotated 0 deg`。 */
export function footprintInfoLine(reference: string, name: string, node?: SList, digits = 0): string {
  const a = node ? getAt(node).angle : 0;
  const back = node?.text('layer') === 'B.Cu';
  return `Footprint ${reference} (${name}), ${back ? 'back' : 'front'} side, rotated ${digits ? a.toFixed(digits) : String(Math.round(a))} deg`;
}
