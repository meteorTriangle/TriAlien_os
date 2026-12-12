// 調長工具的畫面（16-K）：Tuning Pattern Properties 對話框（Ctrl+L、選到圖樣按 E）、游標旁的長度小框、拉蛇形中的預覽。
// 外觀照 KiCad 10.0.8 的截圖（rec-pcb73 tset-dlg、rec-pcb74 t30-click／t30-mid、rec-pcb75 seledit-dlg）。
import { arcToPolyline, type Vec2 } from '@webos/eda-core';
import { ChoiceCtrl, KiDialog, UnitCtrl, type LengthUnits } from '@webos/kicad-ui';
import { HEAD_HALO, routeHeadColor } from './route-tool';
import { psText, SKEW_UNSET_MAX, type TuneMode, type TunePiece, type TunePopup, type TuneSettings, type TuneTool } from './length-tune';

const SVG = 'http://www.w3.org/2000/svg';
const MEANDER = 'M45 136H75Q98 136 98 159V188Q98 211 122 211Q146 211 146 188V87Q146 64 170 64Q194 64 194 87V113Q194 136 218 136H248';

/** 對話框左邊的示意圖（250×268：兩個 A、s、r 的標註，KiCad 的圖示重畫）；差分對是兩條平行線、偏移是一條線一個凸起（rec-pcb76 dpidle-dlg、skidle-dlg）。 */
function tuneIllustration(mode: TuneMode = 'single'): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('width', '250');
  s.setAttribute('height', '268');
  s.setAttribute('viewBox', '0 0 250 268');
  s.classList.add('pcb-tune-figure');
  const red = '#c4263c';
  const blue = '#2f7fd0';
  if (mode === 'diff_pair_skew') {
    // 偏移（rec-pcb76 skidle-dlg 量的）：兩條直線、上面那條一個凸起；A 從下面那條的上緣量到凸起的中心線
    s.innerHTML =
      `<g stroke="${blue}" stroke-width="1" stroke-dasharray="6 6" fill="none"><path d="M6 104H112M6 144H36M117 63V104M184 63V104"/></g>` +
      `<g stroke="${blue}" stroke-width="1.5" fill="none"><path d="M5 108V140M122 70.5H180M171 116.5L179 108.5"/></g>` +
      `<g fill="${blue}"><path d="M5 104l-4 8h8zM5 144l-4-8h8zM117 70.5l8-4v8zM184 70.5l-8-4v8zM181 106.5l-7 2 5 5z"/><circle cx="171" cy="116.5" r="3"/></g>` +
      `<g fill="none" stroke="${red}" stroke-width="6"><path d="M40.5 144.5H106.5A10 10 0 0 0 116.5 134.5V116.5A14 14 0 0 1 130.5 102.5H171A14 14 0 0 1 185 116.5V134.5A10 10 0 0 0 195 144.5H248.5"/><path d="M40.5 162.5H248.5"/></g>` +
      `<g fill="${blue}" font-family="sans-serif" font-weight="bold" font-size="22"><text x="9" y="132">A</text><text x="144" y="96">S</text><text x="157.5" y="135">r</text></g>`;
    return s;
  }
  if (mode === 'diff_pair') {
    // 差分對（rec-pcb76 dpidle-dlg 量的）：兩條 6 px 的線相距 18，A 量到內側那條的頂端，s 是兩隻中心腳的距離，r 指到中心線
    const U = 'M40.5 103.5H80A33.5 33.5 0 0 1 113.5 137V155.75A15 15 0 0 0 143.5 155.75V73.25A35 35 0 0 1 213.5 73.25V88.5A15 15 0 0 0 228.5 103.5H247.5';
    const L = 'M40.5 121.5H80A15.5 15.5 0 0 1 95.5 137V155.75A33 33 0 0 0 161.5 155.75V73.25A17 17 0 0 1 195.5 73.25V88.5A33 33 0 0 0 228.5 121.5H247.5';
    s.innerHTML =
      `<g stroke="${blue}" stroke-width="1" stroke-dasharray="6 5.75" fill="none"><path d="M2 56H163M14 112.5H56M14 171H115M102 79V122M152 79V122"/></g>` +
      `<g stroke="${blue}" stroke-width="1.5" fill="none"><path d="M3 60V108M3 117V167M106 87.5H148M180 72L194 54M190.5 48.5L200 58"/></g>` +
      `<g fill="${blue}"><path d="M3 56l-4 8h8zM3 112.5l-4-8h8zM3 112.5l-4 8h8zM3 171l-4-8h8zM102 87.5l8-4v8zM152 87.5l-8-4v8zM196 52l-7 2 5 5z"/><circle cx="180" cy="72" r="3"/></g>` +
      `<g fill="none" stroke="${red}" stroke-width="6"><path d="${U}"/><path d="${L}"/></g>` +
      `<g fill="${blue}" font-family="sans-serif" font-weight="bold" font-size="22"><text x="9" y="92">A</text><text x="9" y="152">A</text><text x="120" y="112">S</text><text x="176.5" y="91">r</text></g>`;
    return s;
  }
  s.innerHTML =
    `<g stroke="${blue}" stroke-width="1" stroke-dasharray="4 3" fill="none">` +
    `<path d="M10 64H180M10 136H70M10 211H140M98 104V112M146 104V112"/></g>` +
    `<g stroke="${blue}" stroke-width="1.5" fill="none"><path d="M10 68V132M10 140V207M101 108H143"/></g>` +
    `<g fill="${blue}"><path d="M10 64l-4 8h8zM10 136l-4-8h8zM10 136l-4 8h8zM10 211l-4-8h8zM98 108l8-4v8zM146 108l-8-4v8z"/></g>` +
    `<path d="${MEANDER}" stroke="${red}" stroke-width="7" fill="none" stroke-linejoin="round"/>` +
    `<g fill="#fff" stroke="#888" stroke-width="0.6"><rect x="46" y="134" width="7" height="4"/><rect x="56" y="134" width="7" height="4"/><rect x="144" y="103" width="4" height="7"/><rect x="144" y="113" width="4" height="7"/><rect x="144" y="123" width="4" height="7"/><rect x="144" y="133" width="4" height="7"/></g>` +
    `<path d="M170 87L186 72" stroke="${blue}" stroke-width="1.5"/><path d="M186 72l-7 2 5 5z" fill="${blue}"/><circle cx="170" cy="87" r="3" fill="${blue}"/>` +
    `<g fill="${blue}" font-family="sans-serif" font-weight="bold" font-size="22"><text x="14" y="109">A</text><text x="14" y="186">A</text><text x="110" y="137">S</text><text x="164" y="108">r</text></g>`;
  return s;
}

/**
 * Tuning Pattern Properties（967×347）：Target Length（空白＝沒有目標）／Target Delay（ps，16-M：選了 radio 才能填，另一個
 * 連同標籤變灰，rec-pcb80 t7-radio；OK 後 settings.delay＝true、target 是延遲）、Override custom rules、
 * 最小／最大振幅、Spacing、Corner style（Chamfer／Fillet）、Radius %、Single-sided。OK 回傳新的設定，Cancel 回傳 null。
 * 偏移模式（rec-pcb76 skidle-dlg，982 寬）：Target Skew（預設 0）／Target Skew Delay，第二欄起往右 15 px；負的目標存成
 * 0、範圍 0～2147.483647（rec-pcb77 sktn）。
 */
export async function tuningPropertiesDialog(cur: TuneSettings, units?: () => LengthUnits, mode: TuneMode = 'single'): Promise<TuneSettings | null> {
  let result: TuneSettings | null = null;
  const skew = mode === 'diff_pair_skew';
  const d: KiDialog = new KiDialog({
    title: 'Tuning Pattern Properties',
    className: `pcb-tune-props${skew ? ' pcb-tune-skew' : ''}`,
    units,
    onOk: () => {
      const useDelay = rDelay.checked;
      const dv = Number.parseFloat(delay.value);
      const t = useDelay ? (Number.isFinite(dv) ? dv : skew ? 0 : null) : target.value;
      if (skew && t === null) return false;
      const minA = minAmp.value;
      const maxA = maxAmp.value;
      const sp = spacing.value;
      const r = radius.value;
      if (minA === null || maxA === null || sp === null || r === null || !(sp > 0) || !(maxA > 0) || minA < 0 || r < 0 || r > 100) return false;
      result = {
        // 偏移：0 或負的目標存成 0、範圍 0～2147.483647（rec-pcb77 sktn、rec-pcb78 ska2）；延遲的偏移 0 照常（rec-pcb80 m9）
        ...(skew && !useDelay && t !== null && t <= 0 ? { range: [0, SKEW_UNSET_MAX] as [number, number] } : {}),
        ...(useDelay ? { delay: true } : {}),
        target: skew ? (useDelay ? (t ?? 0) : Math.max(0, t ?? 0)) : t !== null && t > 0 ? t : null,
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
  const target = new UnitCtrl(d, cur.delay ? (skew ? 0 : null) : cur.target, { blank: !skew });
  const delay = document.createElement('input');
  delay.type = 'text';
  delay.className = 'kd-text';
  delay.value = cur.delay && cur.target !== null ? String(cur.target) : '';
  const [overrideEl, override] = check('Override custom rules', cur.overrideRules);
  const minAmp = new UnitCtrl(d, cur.minAmp);
  const maxAmp = new UnitCtrl(d, cur.maxAmp);
  const spacing = new UnitCtrl(d, cur.spacing);
  const corner = new ChoiceCtrl<'chamfer' | 'fillet'>(d, [{ value: 'chamfer', label: 'Chamfer' }, { value: 'fillet', label: 'Fillet' }], cur.rounded ? 'fillet' : 'chamfer');
  const radius = new UnitCtrl(d, cur.radius, { kind: 'number', unitText: '%' });
  const [singleEl, single] = check('Single-sided', cur.singleSided);
  const ps = document.createElement('span');
  ps.className = 'kd-units';
  ps.textContent = 'ps';
  const rLen = radio(!cur.delay);
  const rDelay = radio(!!cur.delay);
  const lenLab = lab(skew ? 'Target Skew: ' : 'Target Length:');
  const delayLab = lab(skew ? 'Target Skew Delay: ' : 'Target Delay:');
  // 選到的那一個可以填，另一個（欄位、標籤、單位）變灰
  const syncMode = (): void => {
    const dl = rDelay.checked;
    target.el.disabled = dl;
    delay.disabled = !dl;
    lenLab.classList.toggle('kd-disabled', dl);
    target.unitEl.classList.toggle('kd-disabled', dl);
    delayLab.classList.toggle('kd-disabled', !dl);
    ps.classList.toggle('kd-disabled', !dl);
  };
  rLen.addEventListener('change', syncMode);
  rDelay.addEventListener('change', syncMode);
  syncMode();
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
  const k = skew ? 15 : 0;
  body.append(
    at(tuneIllustration(mode), 26, 30),
    at(rLen, 296, 35, 28, 21),
    at(lenLab, 334, 35),
    at(target.el, 456 + k, 30, 126, 34),
    at(target.unitEl, 586 + k, 38),
    at(overrideEl, 631 + k, 36),
    at(rDelay, 296, 73, 28, 21),
    at(delayLab, 334, 73),
    at(delay, 456 + k, 68, 126, 34),
    at(ps, 586 + k, 76),
    at(lab('Minimum amplitude (A):'), 292, 150),
    at(minAmp.el, 456 + k, 142, 126, 34),
    at(minAmp.unitEl, 586 + k, 150),
    at(lab('Maximum amplitude (A):'), 631 + k, 150),
    at(maxAmp.el, 799 + k, 142, 126, 34),
    at(maxAmp.unitEl, 929 + k, 150),
    at(lab('Spacing (s):'), 292, 188),
    at(spacing.el, 456 + k, 180, 126, 34),
    at(spacing.unitEl, 586 + k, 188),
    at(lab('Corner style:'), 292, 238),
    at(corner.el, 456 + k, 230, 157, 34),
    at(lab('Radius (r):'), 631 + k, 238),
    at(radius.el, 799 + k, 230, 126, 34),
    at(radius.unitEl, 929 + k, 238),
    at(singleEl, 456 + k, 268),
  );
  d.body.append(body);
  d.initialFocus = cur.delay ? delay : target.el;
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
    this.label = this.el.querySelector('.pcb-tune-pop-label')!;
    parent.append(this.el);
  }

  private readonly label: HTMLElement;

  show(p: TunePopup | null, at: { x: number; y: number } | null): void {
    if (!p || !at) {
      this.el.hidden = true;
      return;
    }
    const f = (v: number): string => (p.unit === 'ps' ? psText(v) : v.toFixed(4));
    this.label.textContent = p.label;
    const okMin = p.min === null || p.length >= p.min;
    const okMax = p.max === null || p.length <= p.max;
    const set = (e: HTMLElement, text: string, ok: boolean): void => {
      e.textContent = text;
      e.classList.toggle('pcb-tune-bad', !ok);
    };
    set(this.vals[0]!, `${f(p.length)} ${p.unit ?? 'mm'}`, okMin && okMax);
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
  // 差分對兩條都畫（rec-pcb76 dp30-mid）
  const pair = plan.mode === 'diff_pair' && plan.coupled ? plan.coupled : null;
  const tracks = pair ? [...line.tracks, ...pair.tl.line.tracks] : line.tracks;
  const orig: Vec2[][] = tracks.map((t) => (t.kind === 'arc' && t.mid ? arcToPolyline({ start: t.start, mid: t.mid, end: t.end }, 0.001) : [t.start, t.end]));
  const meander: Vec2[][] = [...plan.pieces, ...(pair?.pieces ?? [])].map((p: TunePiece) => (p.kind === 'arc' ? arcToPolyline({ start: p.a, mid: p.mid, end: p.b }, 0.001) : [p.a, p.b]));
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
