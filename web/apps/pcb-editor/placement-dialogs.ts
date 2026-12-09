// Move Item（Shift+M）、Position Relative To Reference Item（Shift+P）、Create Array（Ctrl+T）三個對話框（15-H）。
// 版面照 KiCad 10.0.8 的控制項樹（rec-pcb26 mx-dlg／pr-dlg／arr-dlg、rec-pcb27 *-open、mxpolar-polar、pr-ref、prgrid-cart、
// arrcirc-tab）。三個對話框在同一個工作階段內記住上次的值（KiCad 的對話框選項；錄製每次都是新開的 pcbnew，所以看到的是預設值）。
import {
  CheckCtrl,
  ChoiceCtrl,
  KiDialog,
  RadioCtrl,
  UnitCtrl,
  formGrid,
  hbox,
  kdButton,
  kdLabel,
  notebook,
  staticBox,
  vbox,
  type LengthUnits,
} from '@webos/kicad-ui';
import { deltaToPolar, type CircularArrayOptions, type GridArrayOptions } from '@webos/pcb-core';

export interface PlacementDialogCtx {
  units: () => LengthUnits;
  /** 選了多個物件（Move Item 的旋轉中心選項文字不同）。 */
  multi?: boolean;
}

// ── Move Item ─────────────────────────────────────────────────────────

export type RotateAround = 'anchor' | 'local' | 'origin';

export interface MoveExactValues {
  /** 直角座標時是 X、Y（mm）；極座標時是距離（mm）與角度（°）。 */
  a: number;
  b: number;
  rot: number;
  around: RotateAround;
  polar: boolean;
}

export const MOVE_EXACT_DEFAULTS: MoveExactValues = { a: 0, b: 0, rot: 0, around: 'anchor', polar: false };

/** -0 顯示成「-0」（KiCad 切換到極座標時 (0, 0) 的角度是 atan2(-0, 0)，mxpolar-polar）。 */
function showNegZero(c: UnitCtrl, v: number): void {
  if (Object.is(v, -0)) c.el.value = '-0';
}

/**
 * Move Item（502×230）：Move X／Move Y（mm）、Rotate（°）各有 Reset；Rotate around 下拉（item anchor、local coordinates origin、
 * drill/place origin）；左下 Use polar coordinates。勾選極座標時兩列換成 Distance（mm）、Angle（°），數值換算（0,0 → 0、-0）。
 */
export async function moveExactDialog(ctx: PlacementDialogCtx, prev: MoveExactValues): Promise<MoveExactValues | null> {
  let polar = prev.polar;
  let result: MoveExactValues | null = null;
  const d: KiDialog = new KiDialog({
    title: 'Move Item',
    units: ctx.units,
    className: 'pcb-move-exact',
    onOk: () => {
      result = { a: aCtrl.value ?? 0, b: bCtrl.value ?? 0, rot: rot.value ?? 0, around: around.value ?? 'anchor', polar };
    },
  });
  let aCtrl = new UnitCtrl(d, prev.a, { kind: 'length' });
  let bCtrl = new UnitCtrl(d, prev.b, polar ? { kind: 'angle', unitText: '°' } : { kind: 'length' });
  const rot = new UnitCtrl(d, prev.rot, { kind: 'angle', unitText: '°' });
  const around = new ChoiceCtrl<RotateAround>(
    d,
    [
      // 多選時第一項是 selection center（rec-pcb27 mxmulti-open）
      { value: 'anchor', label: ctx.multi ? 'Rotate around selection center' : 'Rotate around item anchor' },
      { value: 'local', label: 'Rotate around local coordinates origin' },
      { value: 'origin', label: 'Rotate around drill/place origin' },
    ],
    prev.around,
  );
  const usePolar = new CheckCtrl(d, 'Use polar coordinates', polar);
  const grid = formGrid('auto 1fr auto auto');
  const rows = (): void => {
    grid.replaceChildren(
      kdLabel(polar ? 'Distance:' : 'Move X:'),
      aCtrl.el,
      aCtrl.unitEl,
      kdButton('Reset', () => aCtrl.setValue(0)),
      kdLabel(polar ? 'Angle:' : 'Move Y:'),
      bCtrl.el,
      bCtrl.unitEl,
      kdButton('Reset', () => bCtrl.setValue(0)),
      kdLabel('Rotate:'),
      rot.el,
      rot.unitEl,
      kdButton('Reset', () => rot.setValue(0)),
      kdLabel(''),
      around.el,
    );
  };
  usePolar.onChange((on) => {
    if (on === polar) return;
    const x = aCtrl.value ?? 0;
    const y = bCtrl.value ?? 0;
    polar = on;
    if (on) {
      const p = deltaToPolar(x, y);
      aCtrl = new UnitCtrl(d, p.dist, { kind: 'length' });
      bCtrl = new UnitCtrl(d, p.deg, { kind: 'angle', unitText: '°' });
      showNegZero(bCtrl, p.deg);
    } else {
      const r = (y * Math.PI) / 180;
      aCtrl = new UnitCtrl(d, x * Math.cos(r), { kind: 'length' });
      bCtrl = new UnitCtrl(d, -x * Math.sin(r) || 0, { kind: 'length' });
    }
    rows();
  });
  rows();
  d.body.append(grid);
  d.el.querySelector('.kd-footer')?.append(usePolar.el);
  if (!(await d.show())) return null;
  return result;
}

// ── Position Relative To ──────────────────────────────────────────────

export type RelativeRef = { kind: 'none' } | { kind: 'local' } | { kind: 'grid' } | { kind: 'item'; label: string; x: number; y: number } | { kind: 'point'; x: number; y: number };

export interface PositionRelativeValues {
  ref: RelativeRef;
  a: number;
  b: number;
  polar: boolean;
}

export const POSITION_RELATIVE_DEFAULTS: PositionRelativeValues = { ref: { kind: 'none' }, a: 0, b: 0, polar: true };

export interface PositionRelativeCtx extends PlacementDialogCtx {
  /** 隱藏對話框讓使用者在畫布上點選物件（Select Item…）或點（Select Point...）；取消時 null。 */
  pickItem(): Promise<{ label: string; x: number; y: number } | null>;
  pickPoint(): Promise<{ x: number; y: number } | null>;
}

/** 參考的說明文字（pr-open「Reference item: <none selected>」、pr-ref「Reference item: Footprint B1」、prgrid「Reference location: grid origin」）。 */
export function relativeRefText(r: RelativeRef): string {
  switch (r.kind) {
    case 'none':
      return 'Reference item: <none selected>';
    case 'item':
      return `Reference item: ${r.label}`;
    case 'grid':
      return 'Reference location: grid origin';
    case 'local':
      // 推定（沒有錄到按 Use Local Origin 後的文字）
      return 'Reference location: local coordinates origin';
    case 'point':
      // 推定
      return 'Reference location: selected point';
  }
}

/**
 * Position Relative To Reference Item（612×255）：參考說明；Use Local Origin、Use Grid Origin、Select Item…、Select Point...；
 * 分隔線；Distance／Angle（極座標，預設勾）或 Offset X／Offset Y，各有小的 Reset；左下 Use polar coordinates。
 */
export async function positionRelativeDialog(ctx: PositionRelativeCtx, prev: PositionRelativeValues): Promise<PositionRelativeValues | null> {
  let state: PositionRelativeValues = { ...prev };
  for (;;) {
    let pick: 'item' | 'point' | null = null;
    let result: PositionRelativeValues | null = null;
    const d: KiDialog = new KiDialog({
      title: 'Position Relative To Reference Item',
      units: ctx.units,
      className: 'pcb-position-relative',
      onOk: () => {
        result = { ...state, a: aCtrl.value ?? 0, b: bCtrl.value ?? 0 };
      },
    });
    const refText = kdLabel(relativeRefText(state.ref));
    const mk = (): [UnitCtrl, UnitCtrl] => [
      new UnitCtrl(d, state.a, { kind: 'length' }),
      new UnitCtrl(d, state.b, state.polar ? { kind: 'angle', unitText: '°' } : { kind: 'length' }),
    ];
    let [aCtrl, bCtrl] = mk();
    const grid = formGrid('auto 1fr auto auto');
    const small = (c: () => UnitCtrl): HTMLButtonElement => {
      const b = kdButton('Reset', () => c().setValue(0));
      b.classList.add('kd-small');
      return b;
    };
    const rows = (): void =>
      grid.replaceChildren(
        kdLabel(state.polar ? 'Distance:' : 'Offset X:'),
        aCtrl.el,
        aCtrl.unitEl,
        small(() => aCtrl),
        kdLabel(state.polar ? 'Angle:' : 'Offset Y:'),
        bCtrl.el,
        bCtrl.unitEl,
        small(() => bCtrl),
      );
    rows();
    const setRef = (r: RelativeRef): void => {
      state = { ...state, ref: r };
      refText.textContent = relativeRefText(r);
    };
    const usePolar = new CheckCtrl(d, 'Use polar coordinates', state.polar);
    usePolar.onChange((on) => {
      if (on === state.polar) return;
      const x = aCtrl.value ?? 0;
      const y = bCtrl.value ?? 0;
      if (on) {
        const p = deltaToPolar(x, y);
        state = { ...state, polar: true, a: p.dist, b: p.deg };
      } else {
        const r = (y * Math.PI) / 180;
        state = { ...state, polar: false, a: x * Math.cos(r), b: -x * Math.sin(r) || 0 };
      }
      [aCtrl, bCtrl] = mk();
      if (on) showNegZero(bCtrl, state.b);
      rows();
    });
    const leave = (k: 'item' | 'point'): void => {
      state = { ...state, a: aCtrl.value ?? 0, b: bCtrl.value ?? 0 };
      pick = k;
      d.cancel();
    };
    d.body.append(
      vbox(
        refText,
        hbox(
          kdButton('Use Local Origin', () => setRef({ kind: 'local' })),
          kdButton('Use Grid Origin', () => setRef({ kind: 'grid' })),
          kdButton('Select Item…', () => leave('item')),
          kdButton('Select Point...', () => leave('point')),
        ),
        Object.assign(document.createElement('hr'), { className: 'kd-sep' }),
        grid,
      ),
    );
    d.el.querySelector('.kd-footer')?.append(usePolar.el);
    const ok = await d.show();
    if (ok) return result;
    if (!pick) return null;
    // Select Item… ／ Select Point...：對話框暫時關掉，點完再打開（KiCad 也是隱藏對話框讓你在畫布上點）
    if (pick === 'item') {
      const it = await ctx.pickItem();
      if (it) state = { ...state, ref: { kind: 'item', ...it } };
    } else {
      const p = await ctx.pickPoint();
      if (p) state = { ...state, ref: { kind: 'point', ...p } };
    }
  }
}

// ── Create Array ──────────────────────────────────────────────────────

export interface ArrayDialogValues {
  circular: boolean;
  grid: GridArrayOptions;
  circ: CircularArrayOptions;
  /** Item Source：Duplicate selection（預設）或 Arrange selection。 */
  arrange: boolean;
  /** Footprint Annotation：Assign unique reference designators（預設）或 Keep existing。 */
  keepRefs: boolean;
}

export const ARRAY_DEFAULTS: ArrayDialogValues = {
  circular: false,
  grid: { nx: 5, ny: 5, dx: 2.54, dy: 2.54, offsetX: 0, offsetY: 0, stagger: 1, staggerRows: true, centre: true },
  circ: { cx: 0, cy: 0, fullCircle: false, clockwise: true, angle: 90, count: 4, firstAngle: 0, rotateItems: false },
  arrange: false,
  keepRefs: false,
};

export interface ArrayDialogCtx extends PlacementDialogCtx {
  pickItem(): Promise<{ label: string; x: number; y: number } | null>;
  pickPoint(): Promise<{ x: number; y: number } | null>;
}

/**
 * Create Array（637×641）：左邊 Grid Array／Circular Array 兩頁，右邊 Item Source 與 Footprint Annotation。
 * Grid：Grid Array Size（Horizontal／Vertical count 5）、Items Spacing（spacing 2.54、offset 0）、Stagger Settings（Stagger 1、
 * Rows／Columns）、Grid Position（Source items remain in place／Centre on source items，預設後者）。
 * Circular：Center position（X、Y、Select Point...、Select Item…）、Duplication Settings（Full circle、Direction 的
 * Clockwise（預設）／Anti-clockwise、Angle between items 90°、Item count 4、First item angle 0°、Rotate items）。
 * 焊盤編號的選項只在封裝編輯器出現（錄製中是隱藏的）。
 */
export async function arrayDialog(ctx: ArrayDialogCtx, prev: ArrayDialogValues): Promise<ArrayDialogValues | null> {
  let v: ArrayDialogValues = structuredClone(prev);
  for (;;) {
    let pick: 'item' | 'point' | null = null;
    let result: ArrayDialogValues | null = null;
    const d: KiDialog = new KiDialog({ title: 'Create Array', units: ctx.units, className: 'pcb-array', onOk: () => void (result = read()) });
    const num = (x: number): UnitCtrl => new UnitCtrl(d, x, { kind: 'number' });
    const len = (x: number): UnitCtrl => new UnitCtrl(d, x, { kind: 'length' });
    const deg = (x: number): UnitCtrl => new UnitCtrl(d, x, { kind: 'angle', unitText: '°' });
    const g = v.grid;
    const nx = num(g.nx);
    const ny = num(g.ny);
    const dx = len(g.dx);
    const dy = len(g.dy);
    const ox = len(g.offsetX);
    const oy = len(g.offsetY);
    const stagger = num(g.stagger);
    const stRows = new RadioCtrl<'rows' | 'cols'>(d, [{ value: 'rows', label: 'Rows' }, { value: 'cols', label: 'Columns' }], g.staggerRows ? 'rows' : 'cols');
    const place = new RadioCtrl<'keep' | 'centre'>(d, [{ value: 'keep', label: 'Source items remain in place' }, { value: 'centre', label: 'Centre on source items' }], g.centre ? 'centre' : 'keep');
    const c = v.circ;
    const cx = len(c.cx);
    const cy = len(c.cy);
    const full = new CheckCtrl(d, 'Full circle', c.fullCircle);
    const dir = new RadioCtrl<'cw' | 'ccw'>(d, [{ value: 'cw', label: 'Clockwise' }, { value: 'ccw', label: 'Anti-clockwise' }], c.clockwise ? 'cw' : 'ccw');
    const angle = deg(c.angle);
    const count = num(c.count);
    const first = deg(c.firstAngle);
    const rotate = new CheckCtrl(d, 'Rotate items', c.rotateItems);
    const syncFull = (): void => void (angle.disabled = full.value === true);
    full.onChange(syncFull);
    syncFull();
    const source = new RadioCtrl<'dup' | 'arrange'>(d, [{ value: 'dup', label: 'Duplicate selection' }, { value: 'arrange', label: 'Arrange selection' }], v.arrange ? 'arrange' : 'dup');
    const refs = new RadioCtrl<'keep' | 'unique'>(d, [{ value: 'keep', label: 'Keep existing reference designators' }, { value: 'unique', label: 'Assign unique reference designators' }], v.keepRefs ? 'keep' : 'unique');
    let tab = v.circular ? 1 : 0;
    const read = (): ArrayDialogValues => ({
      circular: tab === 1,
      grid: {
        nx: Math.max(1, Math.round(nx.value ?? 1)),
        ny: Math.max(1, Math.round(ny.value ?? 1)),
        dx: dx.value ?? 0,
        dy: dy.value ?? 0,
        offsetX: ox.value ?? 0,
        offsetY: oy.value ?? 0,
        stagger: Math.max(1, Math.round(stagger.value ?? 1)),
        staggerRows: stRows.value !== 'cols',
        centre: place.value === 'centre',
      },
      circ: {
        cx: cx.value ?? 0,
        cy: cy.value ?? 0,
        fullCircle: full.value === true,
        clockwise: dir.value !== 'ccw',
        angle: angle.value ?? 0,
        count: Math.max(1, Math.round(count.value ?? 1)),
        firstAngle: first.value ?? 0,
        rotateItems: rotate.value === true,
      },
      arrange: source.value === 'arrange',
      keepRefs: refs.value === 'keep',
    });
    const leave = (k: 'item' | 'point'): void => {
      v = read();
      pick = k;
      d.cancel();
    };
    const row = (l: string, c2: UnitCtrl): HTMLElement[] => [kdLabel(l), c2.el, c2.unitEl];
    const gridPage = vbox(
      staticBox('Grid Array Size', formGrid('auto 1fr', kdLabel('Horizontal count:'), nx.el, kdLabel('Vertical count:'), ny.el)),
      staticBox(
        'Items Spacing',
        formGrid('auto 1fr auto', ...row('Horizontal spacing:', dx), ...row('Vertical spacing:', dy)),
        formGrid('auto 1fr auto', ...row('Horizontal offset:', ox), ...row('Vertical offset:', oy)),
      ),
      staticBox('Stagger Settings', formGrid('auto 1fr', kdLabel('Stagger:'), stagger.el), stRows.el),
      staticBox('Grid Position', place.el),
    );
    const circPage = vbox(
      staticBox(
        'Center position',
        formGrid('auto 1fr auto', ...row('Center pos X:', cx), ...row('Center pos Y:', cy)),
        hbox(kdButton('Select Point...', () => leave('point')), kdButton('Select Item…', () => leave('item'))),
      ),
      staticBox(
        'Duplication Settings',
        full.el,
        staticBox('Direction', dir.el),
        formGrid('auto 1fr auto', ...row('Angle between items:', angle), kdLabel('Item count:'), count.el, document.createElement('span'), ...row('First item angle:', first)),
        rotate.el,
      ),
    );
    d.body.append(
      hbox(
        notebook(
          [
            { title: 'Grid Array', el: gridPage },
            { title: 'Circular Array', el: circPage },
          ],
          { initial: tab, onSelect: (i) => void (tab = i) },
        ),
        vbox(staticBox('Item Source', source.el), staticBox('Footprint Annotation', refs.el)),
      ),
    );
    const ok = await d.show();
    if (ok) return result;
    if (!pick) return null;
    const p = pick === 'item' ? await ctx.pickItem() : await ctx.pickPoint();
    if (p) v = { ...v, circular: true, circ: { ...v.circ, cx: p.x, cy: p.y } };
  }
}
