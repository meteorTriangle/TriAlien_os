// 調長工具的畫面（16-K）：Tuning Pattern Properties 對話框（Ctrl+L、選到圖樣按 E）、游標旁的長度小框、拉蛇形中的預覽。
// 外觀照 KiCad 10.0.8 的截圖（rec-pcb73 tset-dlg、rec-pcb74 t30-click／t30-mid、rec-pcb75 seledit-dlg）。
import { arcToPolyline, type Vec2 } from '@webos/eda-core';
import { ChoiceCtrl, KiDialog, UnitCtrl, type LengthUnits } from '@webos/kicad-ui';
import { HEAD_HALO, routeHeadColor } from './route-tool';
import type { TunePiece, TunePopup, TuneSettings, TuneTool } from './length-tune';

const SVG = 'http://www.w3.org/2000/svg';

/** 對話框左邊的示意圖（250×268：兩個 A、s、r 的標註，KiCad 的圖示重畫）。 */
function tuneIllustration(): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('width', '250');
  s.setAttribute('height', '268');
  s.setAttribute('viewBox', '0 0 250 268');
  s.classList.add('pcb-tune-figure');
  const red = '#c4263c';
  const blue = '#2f7fd0';
  s.innerHTML =
    `<g stroke="${blue}" stroke-width="1" stroke-dasharray="4 3" fill="none">` +
    `<path d="M10 64H180M10 136H70M10 211H140M98 104V112M146 104V112"/></g>` +
    `<g stroke="${blue}" stroke-width="1.5" fill="none"><path d="M10 68V132M10 140V207M101 108H143"/></g>` +
    `<g fill="${blue}"><path d="M10 64l-4 8h8zM10 136l-4-8h8zM10 136l-4 8h8zM10 211l-4-8h8zM98 108l8-4v8zM146 108l-8-4v8z"/></g>` +
    `<path d="M45 136H75Q98 136 98 159V188Q98 211 122 211Q146 211 146 188V87Q146 64 170 64Q194 64 194 87V113Q194 136 218 136H248" stroke="${red}" stroke-width="7" fill="none" stroke-linejoin="round"/>` +
    `<g fill="#fff" stroke="#888" stroke-width="0.6"><rect x="46" y="134" width="7" height="4"/><rect x="56" y="134" width="7" height="4"/><rect x="144" y="103" width="4" height="7"/><rect x="144" y="113" width="4" height="7"/><rect x="144" y="123" width="4" height="7"/><rect x="144" y="133" width="4" height="7"/></g>` +
    `<path d="M170 87L186 72" stroke="${blue}" stroke-width="1.5"/><path d="M186 72l-7 2 5 5z" fill="${blue}"/><circle cx="170" cy="87" r="3" fill="${blue}"/>` +
    `<g fill="${blue}" font-family="sans-serif" font-weight="bold" font-size="22"><text x="14" y="109">A</text><text x="14" y="186">A</text><text x="110" y="137">S</text><text x="164" y="108">r</text></g>`;
  return s;
}

/**
 * Tuning Pattern Properties（967×347）：Target Length（空白＝沒有目標）、Target Delay（停用）、Override custom rules、
 * 最小／最大振幅、Spacing、Corner style（Chamfer／Fillet）、Radius %、Single-sided。OK 回傳新的設定，Cancel 回傳 null。
 */
export async function tuningPropertiesDialog(cur: TuneSettings, units?: () => LengthUnits): Promise<TuneSettings | null> {
  let result: TuneSettings | null = null;
  const d: KiDialog = new KiDialog({
    title: 'Tuning Pattern Properties',
    className: 'pcb-tune-props',
    units,
    onOk: () => {
      const t = target.value;
      const minA = minAmp.value;
      const maxA = maxAmp.value;
      const sp = spacing.value;
      const r = radius.value;
      if (minA === null || maxA === null || sp === null || r === null || !(sp > 0) || !(maxA > 0) || minA < 0 || r < 0 || r > 100) return false;
      result = {
        target: t !== null && t > 0 ? t : null,
        minAmp: minA,
        maxAmp: Math.max(minA, maxA),
        spacing: sp,
        rounded: corner.value !== 'chamfer',
        radius: r,
        singleSided: single.checked,
        overrideRules: override.checked,
      };
    },
  });
  const radio = (on: boolean): HTMLInputElement => {
    const r = document.createElement('input');
    r.type = 'radio';
    r.name = 'pcb-tune-mode';
    r.className = 'kd-radio';
    r.checked = on;
    return r;
  };
  const check = (text: string, on: boolean): [HTMLLabelElement, HTMLInputElement] => {
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.className = 'kd-check';
    c.checked = on;
    const l = document.createElement('label');
    l.className = 'kd-checkbox';
    l.append(c, document.createTextNode(text));
    return [l, c];
  };
  const lab = (text: string, disabled = false): HTMLElement => {
    const e = document.createElement('span');
    e.className = `kd-label${disabled ? ' kd-disabled' : ''}`;
    e.textContent = text;
    return e;
  };
  const target = new UnitCtrl(d, cur.target, { blank: true });
  const delay = document.createElement('input');
  delay.type = 'text';
  delay.className = 'kd-text';
  delay.disabled = true;
  const [overrideEl, override] = check('Override custom rules', cur.overrideRules);
  const minAmp = new UnitCtrl(d, cur.minAmp);
  const maxAmp = new UnitCtrl(d, cur.maxAmp);
  const spacing = new UnitCtrl(d, cur.spacing);
  const corner = new ChoiceCtrl<'chamfer' | 'fillet'>(d, [{ value: 'chamfer', label: 'Chamfer' }, { value: 'fillet', label: 'Fillet' }], cur.rounded ? 'fillet' : 'chamfer');
  const radius = new UnitCtrl(d, cur.radius, { kind: 'number', unitText: '%' });
  const [singleEl, single] = check('Single-sided', cur.singleSided);
  const ps = document.createElement('span');
  ps.className = 'kd-units kd-disabled';
  ps.textContent = 'ps';
  // 位置照 KiCad 的元件樹（rec-pcb73 tset-dlg，座標相對於對話框內容的左上角）
  const at = <T extends HTMLElement | SVGElement>(e: T, x: number, y: number, w?: number, hgt?: number): T => {
    e.style.position = 'absolute';
    e.style.left = `${x}px`;
    e.style.top = `${y}px`;
    if (w !== undefined) e.style.width = `${w}px`;
    if (hgt !== undefined) e.style.height = `${hgt}px`;
    return e;
  };
  const body = document.createElement('div');
  body.className = 'pcb-tune-body';
  body.append(
    at(tuneIllustration(), 26, 30),
    at(radio(true), 296, 35, 28, 21),
    at(lab('Target Length:'), 334, 35),
    at(target.el, 456, 30, 126, 34),
    at(target.unitEl, 586, 38),
    at(overrideEl, 631, 36),
    at(radio(false), 296, 73, 28, 21),
    at(lab('Target Delay:', true), 334, 73),
    at(delay, 456, 68, 126, 34),
    at(ps, 586, 76),
    at(lab('Minimum amplitude (A):'), 292, 150),
    at(minAmp.el, 456, 142, 126, 34),
    at(minAmp.unitEl, 586, 150),
    at(lab('Maximum amplitude (A):'), 631, 150),
    at(maxAmp.el, 799, 142, 126, 34),
    at(maxAmp.unitEl, 929, 150),
    at(lab('Spacing (s):'), 292, 188),
    at(spacing.el, 456, 180, 126, 34),
    at(spacing.unitEl, 586, 188),
    at(lab('Corner style:'), 292, 238),
    at(corner.el, 456, 230, 157, 34),
    at(lab('Radius (r):'), 631, 238),
    at(radius.el, 799, 230, 126, 34),
    at(radius.unitEl, 929, 238),
    at(singleEl, 456, 268),
  );
  d.body.append(body);
  d.initialFocus = target.el;
  const ok = await d.show();
  return ok ? result : null;
}

/** 游標旁的小框（rec-pcb74 t30-click：游標右上 5 px、上 12 px；長度在範圍內綠色，否則紅色；沒有目標時 ---）。 */
export class TunePopupEl {
  readonly el: HTMLElement;
  private readonly vals: HTMLElement[];

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'pcb-tune-popup';
    this.el.hidden = true;
    const col = (label: string): HTMLElement => {
      const c = document.createElement('div');
      const l = document.createElement('div');
      l.className = 'pcb-tune-pop-label';
      l.textContent = label;
      const v = document.createElement('div');
      v.className = 'pcb-tune-pop-value';
      c.append(l, v);
      this.el.append(c);
      return v;
    };
    this.vals = [col('current length'), col('min'), col('max')];
    parent.append(this.el);
  }

  show(p: TunePopup | null, at: { x: number; y: number } | null): void {
    if (!p || !at) {
      this.el.hidden = true;
      return;
    }
    const f = (v: number): string => v.toFixed(4);
    const okMin = p.min === null || p.length >= p.min;
    const okMax = p.max === null || p.length <= p.max;
    const set = (e: HTMLElement, text: string, ok: boolean): void => {
      e.textContent = text;
      e.classList.toggle('pcb-tune-bad', !ok);
    };
    set(this.vals[0]!, `${f(p.length)} mm`, okMin && okMax);
    set(this.vals[1]!, p.min === null ? '---' : f(p.min), okMin);
    set(this.vals[2]!, p.max === null ? '---' : f(p.max), okMax);
    this.el.hidden = false;
    this.el.style.left = `${Math.round(at.x + 5)}px`;
    this.el.style.top = `${Math.round(at.y - 12 - this.el.offsetHeight)}px`;
  }
}

/** 橘色的 base line 中心線（t30-mid：(255,175,22)，1 px）。 */
const BASE_LINE = '#ffaf16';

/**
 * 拉蛇形中的預覽（t30-mid）：整條線（含起點、終點外面的段）和蛇形用佈線線頭的畫法（灰色外框、亮的層色），base line 上
 * 畫一條 1 px 的橘線。沒有蛇形（還沒設目標）時不畫，由呼叫端照待命的高亮畫。
 */
export function drawTunePreview(c: CanvasRenderingContext2D, tool: TuneTool, scale: number, o: { layerColor: (layer: string) => string; clearance: number }): boolean {
  const plan = tool.plan;
  if (!plan || !plan.pieces.length) return false;
  const line = plan.tl.line;
  const orig: Vec2[][] = line.tracks.map((t) => (t.kind === 'arc' && t.mid ? arcToPolyline({ start: t.start, mid: t.mid, end: t.end }, 0.001) : [t.start, t.end]));
  const meander: Vec2[][] = (plan.pieces as TunePiece[]).map((p) => (p.kind === 'arc' ? arcToPolyline({ start: p.a, mid: p.mid, end: p.b }, 0.001) : [p.a, p.b]));
  const path = (strokes: Vec2[][]): void => {
    c.beginPath();
    for (const s of strokes) s.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  };
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.globalAlpha = 1;
  // KiCad 10.0.8 的畫面（rec-pcb74 t30-mid）：灰框每側寬＝間距；原來的走線比蛇形亮（255,23,23 對 224,22,25）
  c.strokeStyle = HEAD_HALO;
  c.lineWidth = line.width + 2 * o.clearance;
  path([...orig, ...meander]);
  c.stroke();
  c.lineWidth = line.width;
  c.strokeStyle = routeHeadColor(o.layerColor(line.layer), 1);
  path(orig);
  c.stroke();
  c.strokeStyle = routeHeadColor(o.layerColor(line.layer));
  path(meander);
  c.stroke();
  // 中心線畫整條原來的走線（KiCad 從焊盤到焊盤，不只 base line）
  c.strokeStyle = BASE_LINE;
  c.lineWidth = 1 / scale;
  path(orig);
  c.stroke();
  c.restore();
  return true;
}
