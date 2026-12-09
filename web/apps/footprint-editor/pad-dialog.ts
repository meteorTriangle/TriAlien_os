// Pad Properties 對話框（D14-10，14-D）：General、Connections、Clearance Overrides、Backdrill 四個分頁，
// 右側上方是通孔的層疊示意、下方是焊盤預覽；底下一行說明所屬封裝與「Preview pad in sketch mode」。
// 版面與選項由 KiCad 10.0.8 錄製（`rec-fpdlg.sh` 的 pad-smd／pad-pth／pad-npth、`rec-fpdlg2.sh` 的 padvar-*），
// 按 OK 寫回檔案的結果對照 `rec-fppad.sh`；資料模型在 `@webos/fp-editor` 的 padprops.ts。
// KiCad 記得上次的分頁（同一次執行中），這裡也一樣。
import { SList } from '@webos/eda-core';
import {
  FAB_PROPERTIES,
  PAD_KINDS,
  PAD_SHAPE_CHOICES,
  PAD_TECH_LAYERS,
  applyKind,
  applyPadstackMode,
  applyShape,
  copperChoices,
  copperLabel,
  geometryOf,
  padErrors,
  padWarnings,
  readPad,
  writePad,
  type PadGeometry,
  type PadProps,
  type PadstackLayer,
  type PadstackMode,
  type PadShapeChoice,
  type PostMachining,
  type PadTypeChoice,
  type UnusedLayers,
} from '@webos/fp-editor';
import { CheckCtrl, ChoiceCtrl, ComboCtrl, KiDialog, TextCtrl, UnitCtrl, formGrid, hbox, kdLabel, notebook, staticBox, vbox } from '@webos/kicad-ui';
import type { ItemDialogCtx } from './item-dialogs';
import { userCoords } from '../shared/user-coords';

export interface PadDialogCtx extends ItemDialogCtx {
  /** 把焊盤（暫時的節點，位置歸零）畫進預覽畫布。 */
  drawPadPreview?(canvas: HTMLCanvasElement, pad: SList, sketch: boolean): void;
  /** 對話框標題（Default Pad Properties 用另一個標題）。 */
  title?: string;
  /** 按 OK 時怎麼寫回；預設是封裝的一步復原「Edit pad」。Default Pad Properties 直接改主焊盤、不進復原。 */
  commit?(write: () => void): void;
}

let lastTab = 0;
let sketchPreview = false;

const PADSTACK_MODES: readonly [PadstackMode, string][] = [
  ['normal', 'Normal'],
  ['front_inner_back', 'Front/Inner/Back'],
  ['custom', 'Custom'],
];

/** Edit layer 的選項（rec-fpstack 的 st-fib／st-cust choices：兩個模式的內層寫法大小寫不同）。值是 padstack 的層名。 */
function editLayerChoices(m: PadstackMode): [string, string][] {
  if (m === 'front_inner_back') return [['F.Cu', 'F.Cu'], ['Inner', 'Inner Layers'], ['B.Cu', 'B.Cu']];
  if (m === 'custom') return [['F.Cu', 'F.Cu'], ['Inner', 'Inner layers'], ['B.Cu', 'B.Cu']];
  return [['F.Cu', 'F.Cu']];
}

const sameGeometry = (a: PadGeometry, b: PadGeometry): boolean => JSON.stringify(geometryOf(a)) === JSON.stringify(geometryOf(b));

const ZONE_CONNECT: readonly [string, number | null][] = [
  ['From parent footprint', null],
  ['Solid', 2],
  ['Thermal relief', 1],
  ['None', 0],
];

const hr = (): HTMLElement => {
  const e = document.createElement('div');
  e.className = 'kd-hsep fp-pad-sep';
  return e;
};
const show = (e: HTMLElement | null | undefined, v: boolean): void => {
  if (e) e.hidden = !v;
};
const row = (...c: (HTMLElement | null)[]): HTMLElement => hbox(...c.filter((x): x is HTMLElement => !!x));

/** 下拉選單換一組選項（Copper layers 隨 Pad type 變）。 */
function setOptions(c: ChoiceCtrl<string>, labels: readonly string[], value: string): void {
  const s = c.select;
  s.replaceChildren(
    ...labels.map((l) => {
      const o = document.createElement('option');
      o.value = l;
      o.textContent = l;
      return o;
    }),
  );
  s.value = labels.includes(value) ? value : (labels[0] ?? '');
}

/** 開啟對話框；OK 時把結果寫回焊盤（一步復原）並回傳 true。 */
export async function padDialog(node: SList, ctx: PadDialogCtx): Promise<boolean> {
  let p: PadProps = readPad(node);
  const d = new KiDialog({
    title: ctx.title ?? 'Pad Properties',
    ok: 'OK',
    cancel: 'Cancel',
    units: ctx.units,
    className: 'fp-pad-dialog',
    onOk: () => {
      gather();
      const errs = padErrors(p);
      const warns = padWarnings(p);
      if (errs.length > 0) {
        void errorList('Pad Properties Errors', [...errs, ...warns]);
        return false;
      }
      if (warns.length > 0 && !warned) {
        // 只有警告：列出後照常套用（推定，見 padWarnings）
        warned = true;
        void errorList('Pad Properties Warnings', warns).then(() => d.ok());
        return false;
      }
      return true;
    },
  });
  const L = (v: number | null, blank = false) => new UnitCtrl(d, v, { blank });
  const N = (v: number | null, unitText: string, blank = false) => new UnitCtrl(d, v, { kind: 'number', unitText, blank });

  // ── General ──
  const type = new ChoiceCtrl<string>(d, PAD_KINDS.map(([, l]) => l), PAD_KINDS.find(([k]) => k === p.kind)?.[1] ?? 'SMD');
  const number = new TextCtrl(d, p.number);
  // 位置跟著 Origins & Axes 的 X／Y 方向（D15-31）
  const posX = new UnitCtrl(d, p.x, { coord: { axis: 'x', t: userCoords } });
  const posY = new UnitCtrl(d, p.y, { coord: { axis: 'y', t: userCoords } });
  const padstack = new ChoiceCtrl<string>(d, PADSTACK_MODES.map(([, l]) => l), PADSTACK_MODES.find(([m]) => m === p.padstackMode)?.[1] ?? 'Normal');
  const editLayer = new ChoiceCtrl<string>(d, editLayerChoices(p.padstackMode).map(([v, l]) => ({ value: v, label: l })), 'F.Cu');
  editLayer.disabled = p.padstackMode === 'normal';
  /** 正在編輯的層；不是 F.Cu 時 F.Cu 的形狀暫存在 fcu，p 的形狀欄位是這一層的。 */
  let curLayer = 'F.Cu';
  let fcu: PadGeometry | null = null;
  /** Custom 模式的 Inner layers：可以編輯，但兩層板的封裝編輯器不寫出（st-cust0 只有 B.Cu）。 */
  const phantom = new Map<string, PadstackLayer>();
  /** 正在編輯 curLayer 時的完整焊盤：這層的形狀放回 padstack 的層、本體換回 F.Cu 的形狀（不改狀態；預覽與按 OK 用）。 */
  const resolved = (q: PadProps): PadProps => {
    if (curLayer === 'F.Cu') return q;
    const g = geometryOf(q);
    const i = q.stackLayers.findIndex((l) => l.layer === curLayer);
    let layers = q.stackLayers;
    const old = layers[i];
    if (old && !sameGeometry(old, g)) {
      layers = [...layers];
      layers[i] = { ...old, ...g, edited: true, ...(q.padstackMode === 'custom' ? { zoneConnect: null } : {}) };
    }
    return { ...q, ...(fcu ?? {}), stackLayers: layers };
  };
  let warned = false;
  const shape = new ChoiceCtrl<string>(d, PAD_SHAPE_CHOICES.map(([, l]) => l), PAD_SHAPE_CHOICES.find(([k]) => k === p.shape)?.[1] ?? 'Rectangular');
  const trapDelta = L(p.delta);
  const trapAxis = new ChoiceCtrl<string>(d, ['Horizontal', 'Vertical'], p.deltaAxis === 'x' ? 'Horizontal' : 'Vertical');
  const minSide = (): number => Math.min(p.sizeX, p.shape === 'circle' ? p.sizeX : p.sizeY);
  const cornerPct = N(round(p.rratio * 100), '%');
  const cornerMm = L(round(p.rratio * minSide()));
  const chamferPct = N(round(p.chamferRatio * 100), '%');
  const corner = (k: 'tl' | 'tr' | 'bl' | 'br', text: string) => new CheckCtrl(d, text, p.chamfer[k]);
  const ch1 = { tl: corner('tl', 'Top left'), tr: corner('tr', 'Top right'), bl: corner('bl', 'Bottom left'), br: corner('br', 'Bottom right') };
  const chamferPct2 = N(round(p.chamferRatio * 100), '%');
  const ch2 = { tl: corner('tl', 'Top left'), tr: corner('tr', 'Top right'), bl: corner('bl', 'Bottom left'), br: corner('br', 'Bottom right') };
  const cornerPct2 = N(round(p.rratio * 100), '%');
  const sizeX = L(p.sizeX);
  const sizeY = L(p.sizeY);
  const angle = new ComboCtrl(d, String(round(p.angle)), () => ['0', '90', '-90', '180']);
  const offset = new CheckCtrl(d, 'Offset shape from hole', p.offset !== null);
  const offX = L(p.offset?.x ?? 0);
  const offY = L(p.offset?.y ?? 0);
  const hole = new ChoiceCtrl<string>(d, ['Round', 'Oblong'], p.holeOblong ? 'Oblong' : 'Round');
  const drillX = L(p.drillX);
  const drillY = L(p.drillY);
  const dieLenOn = new CheckCtrl(d, 'Specify pad to die length', p.dieLength !== null);
  const dieLen = L(p.dieLength ?? 0);
  const dieDelayOn = new CheckCtrl(d, 'Specify pad to die delay', p.dieDelay !== null);
  const dieDelay = N(p.dieDelay ?? 0, 'ps');

  const copper = new ChoiceCtrl<string>(d, [], null as unknown as string);
  setOptions(copper, copperChoices(p.kind).map(([l]) => l), copperLabel(p));
  const tech = PAD_TECH_LAYERS.map(([id, label]) => [id, new CheckCtrl(d, label, p.tech.includes(id))] as const);
  const fab = new ChoiceCtrl<string>(d, FAB_PROPERTIES.map(([, l]) => l), FAB_PROPERTIES.find(([t]) => t === p.fab)?.[1] ?? 'None');

  const lbl = (t: string): HTMLElement => kdLabel(t);
  const numberLabel = lbl('Pad number:');
  const padstackRow = row(lbl('Padstack mode:'), padstack.el, lbl('Edit layer:'), editLayer.el);
  padstack.el.classList.add('fp-pad-padstack');
  editLayer.el.classList.add('fp-pad-editlayer');
  const shapeRow = row(lbl('Pad shape:'), shape.el);
  shape.el.classList.add('fp-pad-shape');
  const trapPanel = formGrid('auto auto auto', lbl('Trapezoid delta:'), trapDelta.el, trapDelta.unitEl, lbl('Trapezoid axis:'), trapAxis.el, lbl(''));
  const roundPanel = formGrid('auto auto auto', lbl('Corner size:'), cornerPct.el, cornerPct.unitEl, lbl('Corner radius:'), cornerMm.el, cornerMm.unitEl);
  const corners = (c: typeof ch1): HTMLElement => vbox(row(c.tl.el, c.tr.el), row(c.bl.el, c.br.el));
  const chamferPanel = formGrid('auto auto auto', lbl('Chamfer size:'), chamferPct.el, chamferPct.unitEl, lbl('Chamfer corners:'), corners(ch1), lbl(''));
  const mixedPanel = formGrid('auto auto auto', lbl('Chamfer size:'), chamferPct2.el, chamferPct2.unitEl, lbl('Chamfer corners:'), corners(ch2), lbl(''), lbl('Corner size:'), cornerPct2.el, cornerPct2.unitEl);
  for (const x of [trapPanel, roundPanel, chamferPanel, mixedPanel]) x.classList.add('fp-pad-shape-panel');
  const sizeXLabel = lbl('Pad size X:');
  const sizeYParts = [lbl('Y:'), sizeY.el, sizeY.unitEl];
  const offRow = row(lbl('X:'), offX.el, offX.unitEl, lbl('Y:'), offY.el, offY.unitEl);
  offRow.classList.add('fp-pad-indent');
  const holeShapeRow = row(lbl('Hole shape:'), hole.el);
  const drillXLabel = lbl('Diameter:');
  const drillYLabel = lbl('Y:');
  const drillRow = row(drillXLabel, drillX.el, drillX.unitEl, drillYLabel, drillY.el, drillY.unitEl);
  const holeSep = hr();
  const dieLenRow = row(lbl('Pad to die length:'), dieLen.el, dieLen.unitEl);
  const dieDelayRow = row(lbl('Pad to die delay:'), dieDelay.el, dieDelay.unitEl);
  dieLenRow.classList.add('fp-pad-indent');
  dieDelayRow.classList.add('fp-pad-indent');

  const left = vbox(
    formGrid('auto 1fr', lbl('Pad type:'), type.el, numberLabel, number.el),
    row(lbl('Position X:'), posX.el, posX.unitEl, lbl('Y:'), posY.el, posY.unitEl),
    hr(),
    padstackRow,
    shapeRow,
    trapPanel,
    roundPanel,
    chamferPanel,
    mixedPanel,
    row(sizeXLabel, sizeX.el, sizeX.unitEl, ...sizeYParts),
    row(lbl('Angle:'), angle.el, lbl('°')),
    offset.el,
    offRow,
    holeSep,
    holeShapeRow,
    drillRow,
    hr(),
    dieLenOn.el,
    dieLenRow,
    dieDelayOn.el,
    dieDelayRow,
  );
  left.classList.add('fp-pad-general-left');
  const flippedNote = lbl('');
  const layersBox = staticBox('', vbox(lbl('Copper layers:'), copper.el, row(lbl('Technical Layers'), hr()), ...tech.map(([, c]) => c.el)));
  const right = vbox(layersBox, flippedNote, lbl('Fabrication property:'), fab.el);
  right.classList.add('fp-pad-general-right');
  const general = hbox(left, right);
  general.classList.add('fp-pad-general');

  // ── Connections ──
  const t = p.teardrops;
  const tdOn = new CheckCtrl(d, "Add teardrops on pad's track connections", t.enabled);
  const tdZone = new CheckCtrl(d, 'Prefer zone connection', t.preferZone);
  const tdTwo = new CheckCtrl(d, 'Allow teardrops to span 2 track segments', t.twoSegments);
  const tdFilter = N(t.filterRatio, '%(w)');
  const tdBestL = N(t.bestLength, '%(w)');
  const tdMaxL = L(t.maxLength);
  const tdBestW = N(t.bestWidth, '%(w)');
  const tdMaxW = L(t.maxWidth);
  const tdCurved = new CheckCtrl(d, 'Curved edges', t.curved);
  const teardrops = staticBox(
    'Teardrops',
    hbox(vbox(tdOn.el, tdZone.el, tdTwo.el), formGrid('auto 1fr auto', lbl('Track width limit:'), tdFilter.el, tdFilter.unitEl)),
    lbl('Teardrop Shape'),
    hbox(
      wrapSvg(teardropIcon()),
      formGrid('auto 1fr auto', lbl('Best length (L):'), tdBestL.el, tdBestL.unitEl, lbl('Maximum length (L):'), tdMaxL.el, tdMaxL.unitEl, lbl('Best width (W):'), tdBestW.el, tdBestW.unitEl, lbl('Maximum width (W):'), tdMaxW.el, tdMaxW.unitEl),
    ),
    tdCurved.el,
  );
  const zc = new ChoiceCtrl<string>(d, ZONE_CONNECT.map(([l]) => l), ZONE_CONNECT.find(([, v]) => v === p.zoneConnect)?.[0] ?? 'From parent footprint');
  const knockout = new ChoiceCtrl<string>(d, ['Pad shape', 'Pad convex hull'], p.hullKnockout ? 'Pad convex hull' : 'Pad shape');
  const gap = L(p.thermalGap, true);
  const spoke = L(p.thermalWidth, true);
  const spokeAngle = new UnitCtrl(d, p.thermalAngle, { kind: 'angle', unitText: '°' });
  const connections = vbox(
    teardrops,
    hbox(
      staticBox('Connection to Copper Zones', formGrid('auto 1fr', lbl('Pad connection:'), zc.el, lbl('Zone knockout:'), knockout.el)),
      staticBox('Thermal Relief Overrides', formGrid('auto 1fr auto', lbl('Relief gap:'), gap.el, gap.unitEl, lbl('Spoke width:'), spoke.el, spoke.unitEl, lbl('Spoke angle:'), spokeAngle.el, spokeAngle.unitEl)),
    ),
  );

  // ── Clearance Overrides ──
  const clr = L(p.clearance, true);
  const mask = L(p.maskMargin, true);
  const paste = new TextCtrl(d, pasteText(p.pasteMargin, p.pasteRatio));
  const clearance = staticBox(
    'Clearance Overrides',
    lbl('Leave values blank to use parent footprint or netclass values.'),
    vbox(lbl('Positive clearance means area bigger than the pad (usual for mask clearance).'), lbl('Negative clearance means area smaller than the pad (usual for paste clearance).')),
    formGrid('auto auto auto', lbl('Pad clearance:'), clr.el, clr.unitEl, lbl('Solder mask expansion:'), mask.el, mask.unitEl, lbl('Solder paste clearance:'), paste.el, lbl('')),
    noteLabel('Note: solder mask and paste values are used only for pads on copper layers.'),
  );

  // ── Backdrill ──（實測 rec-fppad.sh：Top: Countersink → (front_post_machining countersink (size …) (angle …))；
  // Bottom backdrill → (tertiary_drill (size …) (layers "B.Cu" "UNDEFINED"))）
  const pmChoices = ['None', 'Countersink', 'Counterbore'];
  const pmLabel = (v: PostMachining | null): string => (v ? (v.kind === 'countersink' ? 'Countersink' : 'Counterbore') : 'None');
  const pmTop = new ChoiceCtrl<string>(d, pmChoices, pmLabel(p.postTop));
  const pmBot = new ChoiceCtrl<string>(d, pmChoices, pmLabel(p.postBottom));
  // Countersink 的角度預設 82°（rec-fppad3 的 pad-pm-fab／pad-pm-bot 只填了 Size，存出來是 (angle 82)）
  const pmFields = [L(p.postTop?.size ?? 0), L(p.postTop?.angle ?? 82), L(p.postBottom?.size ?? 0), L(p.postBottom?.angle ?? 82)];
  const BD = ['None', 'Top', 'Bottom', 'Top & bottom'];
  const bd = new ChoiceCtrl<string>(d, BD, BD[(p.backdrillTop !== null ? 1 : 0) + (p.backdrillBottom !== null ? 2 : 0)]!);
  const bdTop = L(p.backdrillTop ?? 0);
  const bdBot = L(p.backdrillBottom ?? 0);
  const backdrill = vbox(
    staticBox(
      'Hole Post Machining',
      formGrid('auto auto auto auto auto auto', lbl('Top:'), pmTop.el, lbl(''), lbl('Bottom:'), pmBot.el, lbl(''), lbl('Size:'), pmFields[0]!.el, pmFields[0]!.unitEl, lbl('Size:'), pmFields[2]!.el, pmFields[2]!.unitEl, lbl('Angle:'), pmFields[1]!.el, lbl('°'), lbl('Angle:'), pmFields[3]!.el, lbl('°')),
    ),
    staticBox('Backdrill', bd.el, formGrid('auto auto auto auto auto auto', lbl('Top backdrill size:'), bdTop.el, bdTop.unitEl, lbl('Bottom backdrill size:'), bdBot.el, bdBot.unitEl)),
  );

  // ── 右側預覽與底列 ──
  const stack = document.createElement('div');
  stack.className = 'fp-pad-stack';
  const preview = document.createElement('canvas');
  preview.className = 'fp-pad-preview';
  preview.width = 276;
  preview.height = 480;
  const sketch = new CheckCtrl(d, 'Preview pad in sketch mode', sketchPreview);
  const tabs = notebook(
    [
      { title: 'General', el: general },
      { title: 'Connections', el: connections },
      { title: 'Clearance Overrides', el: clearance },
      { title: 'Backdrill', el: backdrill },
    ],
    { initial: lastTab, onSelect: (i) => (lastTab = i) },
  );
  const body = hbox(tabs, vbox(stack, preview));
  body.classList.add('fp-pad-body');
  d.body.append(body, row(lbl(ctx.footprintInfo), sketch.el));

  // ── 狀態同步 ──
  /** 由欄位讀回目前的值（形狀與類型的切換另外處理）。 */
  const gather = (): void => {
    d.commitAll();
    const kind = PAD_KINDS.find(([, l]) => l === type.value)?.[0] ?? p.kind;
    const sh = PAD_SHAPE_CHOICES.find(([, l]) => l === shape.value)?.[0] ?? p.shape;
    const mixed = sh === 'chamfered_round';
    const cc = mixed ? ch2 : ch1;
    const num = (c: UnitCtrl, f: number): number => c.value ?? f;
    p = {
      ...p,
      kind,
      shape: sh,
      number: number.value ?? p.number,
      x: num(posX, p.x),
      y: num(posY, p.y),
      angle: Number.parseFloat(angle.value ?? '0') || 0,
      sizeX: num(sizeX, p.sizeX),
      sizeY: sh === 'circle' || sh === 'custom_circle' ? num(sizeX, p.sizeX) : num(sizeY, p.sizeY),
      delta: num(trapDelta, p.delta),
      deltaAxis: trapAxis.value === 'Horizontal' ? 'x' : 'y',
      rratio: clampRatio(num(mixed ? cornerPct2 : cornerPct, p.rratio * 100) / 100),
      chamferRatio: clampRatio(num(mixed ? chamferPct2 : chamferPct, p.chamferRatio * 100) / 100),
      chamfer: { tl: cc.tl.value === true, tr: cc.tr.value === true, bl: cc.bl.value === true, br: cc.br.value === true },
      offset: offset.value === true ? { x: num(offX, 0), y: num(offY, 0) } : null,
      holeOblong: hole.value === 'Oblong',
      drillX: num(drillX, p.drillX),
      drillY: hole.value === 'Oblong' ? num(drillY, p.drillY) : num(drillX, p.drillX),
      dieLength: dieLenOn.value === true ? num(dieLen, 0) : null,
      dieDelay: dieDelayOn.value === true ? num(dieDelay, 0) : null,
      copper: copperChoices(kind).find(([l]) => l === copper.value)?.[1] ?? p.copper,
      unused: copperChoices(kind).find(([l]) => l === copper.value)?.[2] ?? p.unused,
      tech: tech.filter(([, c]) => c.value === true).map(([id]) => id),
      fab: FAB_PROPERTIES.find(([, l]) => l === fab.value)?.[0] ?? null,
      zoneConnect: ZONE_CONNECT.find(([l]) => l === zc.value)?.[1] ?? null,
      hullKnockout: knockout.value === 'Pad convex hull',
      thermalGap: gap.value,
      thermalWidth: spoke.value,
      thermalAngle: spokeAngle.value ?? p.thermalAngle,
      clearance: clr.value,
      maskMargin: mask.value,
      ...parsePaste(paste.value ?? ''),
      teardrops: {
        enabled: tdOn.value === true,
        preferZone: tdZone.value === true,
        twoSegments: tdTwo.value === true,
        filterRatio: num(tdFilter, t.filterRatio),
        bestLength: num(tdBestL, t.bestLength),
        maxLength: num(tdMaxL, t.maxLength),
        bestWidth: num(tdBestW, t.bestWidth),
        maxWidth: num(tdMaxW, t.maxWidth),
        curved: tdCurved.value === true,
      },
      postTop: readPm(pmTop, pmFields[0]!, pmFields[1]!),
      postBottom: readPm(pmBot, pmFields[2]!, pmFields[3]!),
      backdrillTop: bd.value === 'Top' || bd.value === 'Top & bottom' ? num(bdTop, 0) : null,
      backdrillBottom: bd.value === 'Bottom' || bd.value === 'Top & bottom' ? num(bdBot, 0) : null,
    };
  };
  const readPm = (c: ChoiceCtrl<string>, size: UnitCtrl, ang: UnitCtrl): PostMachining | null =>
    c.value === 'Countersink' || c.value === 'Counterbore' ? { kind: c.value === 'Countersink' ? 'countersink' : 'counterbore', size: size.value ?? 0, angle: ang.value ?? 0 } : null;

  /** 依類型與形狀顯示／停用欄位，重畫預覽。 */
  const refresh = (): void => {
    const sh = p.shape;
    const round = sh === 'circle' || sh === 'custom_circle';
    const npth = p.kind === 'np_thru_hole';
    const hasHole = p.kind === 'thru_hole' || npth;
    const noNumber = npth || p.kind === 'aperture';
    numberLabel.classList.toggle('disabled', noNumber);
    number.disabled = noNumber;
    if (noNumber) number.el.value = '';
    show(padstackRow, !npth && p.kind !== 'aperture');
    show(trapPanel, sh === 'trapezoid');
    show(roundPanel, sh === 'roundrect');
    show(chamferPanel, sh === 'chamfered');
    show(mixedPanel, sh === 'chamfered_round');
    sizeXLabel.textContent = round ? 'Diameter:' : 'Pad size X:';
    for (const e of sizeYParts) show(e, !round);
    offset.disabled = round;
    show(offRow, offset.value === true);
    show(holeSep, hasHole);
    show(holeShapeRow, hasHole);
    show(drillRow, hasHole);
    drillXLabel.textContent = p.holeOblong ? 'Hole size X:' : 'Diameter:';
    drillY.disabled = !p.holeOblong;
    drillYLabel.classList.toggle('disabled', !p.holeOblong);
    dieLenOn.disabled = npth;
    dieDelayOn.disabled = npth;
    show(dieLenRow, dieLenOn.value === true);
    show(dieDelayRow, dieDelayOn.value === true);
    copper.disabled = p.kind === 'aperture';
    stack.replaceChildren(...(hasHole ? [stackIcon(npth ? 'npth' : p.unused)] : []));
    // 長圓孔不能後加工、不能背鑽（實測：選單停用）
    const canPm = hasHole && !p.holeOblong;
    pmTop.disabled = !canPm;
    pmBot.disabled = !canPm;
    bd.disabled = !canPm;
    pmFields[0]!.disabled = !canPm || !p.postTop;
    pmFields[1]!.disabled = !canPm || p.postTop?.kind !== 'countersink';
    pmFields[2]!.disabled = !canPm || !p.postBottom;
    pmFields[3]!.disabled = !canPm || p.postBottom?.kind !== 'countersink';
    bdTop.disabled = !canPm || p.backdrillTop === null;
    bdBot.disabled = !canPm || p.backdrillBottom === null;
    // Front/Inner/Back：Edit layer 選單照最長的「Inner Layers」放寬，對話框跟著變寬（st-fib-3 截圖）
    d.el.classList.toggle('fp-pad-wide', p.padstackMode === 'front_inner_back');
    d.el.querySelector('.kd-title')!.textContent = `${dirty ? '*' : ''}${ctx.title ?? 'Pad Properties'}`;
    if (ctx.drawPadPreview) {
      const tmp = node.clone();
      writePad(tmp, { ...resolved(p), x: 0, y: 0 });
      ctx.drawPadPreview(preview, tmp, sketch.value === true);
    }
  };
  let dirty = false;
  const changed = (): void => {
    gather();
    dirty = true;
    refresh();
  };

  type.onChange(() => {
    gather();
    p = applyKind(p, p.kind);
    setOptions(copper, copperChoices(p.kind).map(([l]) => l), copperLabel(p));
    for (const [id, c] of tech) {
      c.input.checked = p.tech.includes(id);
      c.input.indeterminate = false;
    }
    if (p.drillX > 0) {
      drillX.setValue(p.drillX);
      drillY.setValue(p.drillY);
    }
    dirty = true;
    refresh();
  });
  /** 形狀相關的欄位依 p 重新填（換形狀、換 Edit layer）。 */
  const loadGeometry = (): void => {
    shape.select.value = PAD_SHAPE_CHOICES.find(([k]) => k === p.shape)?.[1] ?? 'Rectangular';
    sizeX.setValue(p.sizeX);
    sizeY.setValue(p.shape === 'circle' || p.shape === 'custom_circle' ? p.sizeX : p.sizeY);
    trapDelta.setValue(p.delta);
    trapAxis.select.value = p.deltaAxis === 'x' ? 'Horizontal' : 'Vertical';
    cornerPct.setValue(round(p.rratio * 100));
    cornerPct2.setValue(round(p.rratio * 100));
    cornerMm.setValue(round(p.rratio * minSide()));
    chamferPct.setValue(round(p.chamferRatio * 100));
    chamferPct2.setValue(round(p.chamferRatio * 100));
    for (const cc of [ch1, ch2]) for (const k of ['tl', 'tr', 'bl', 'br'] as const) cc[k].input.checked = p.chamfer[k];
  };
  shape.onChange(() => {
    // gather() 會把新形狀讀進 p；applyShape 要看換之前的形狀（圓形→其他形狀時 spoke angle 45°→90°）
    const prev = p.shape;
    gather();
    p = applyShape({ ...p, shape: prev }, PAD_SHAPE_CHOICES.find(([, l]) => l === shape.value)?.[0] as PadShapeChoice);
    loadGeometry();
    // spoke angle 跟著形狀換（45°／90°）：對話框只有一個 spoke 欄位，改別層的形狀也改到它（st-fib）
    spokeAngle.setValue(p.thermalAngle);
    dirty = true;
    refresh();
  });

  /** 目前這層的形狀存回去（F.Cu 存到 fcu，其他層存到 padstack 的層；有改才算編輯過）。 */
  const stashLayer = (): void => {
    const g = geometryOf(p);
    if (curLayer === 'F.Cu') {
      fcu = g;
      return;
    }
    const inStack = p.stackLayers.findIndex((l) => l.layer === curLayer);
    const old = inStack >= 0 ? p.stackLayers[inStack]! : phantom.get(curLayer);
    if (!old) return;
    const next: PadstackLayer = sameGeometry(old, g) ? old : { ...old, ...g, edited: true, ...(p.padstackMode === 'custom' ? { zoneConnect: null } : {}) };
    if (inStack >= 0) {
      const layers = [...p.stackLayers];
      layers[inStack] = next;
      p = { ...p, stackLayers: layers };
    } else phantom.set(curLayer, next);
  };
  /** 換到另一層：形狀欄位換成那一層的。 */
  const showLayer = (name: string): void => {
    gather();
    stashLayer();
    curLayer = name;
    let g: PadGeometry | undefined;
    if (name === 'F.Cu') g = fcu ?? geometryOf(p);
    else {
      const l = p.stackLayers.find((x) => x.layer === name) ?? phantom.get(name);
      if (l) g = geometryOf(l);
      else {
        // Custom 的 Inner layers：第一次選時從 F.Cu 複製
        const base = fcu ?? geometryOf(p);
        phantom.set(name, { layer: name, ...base, thermalAngle: p.thermalAngle, zoneConnect: p.zoneConnect ?? -1, src: null, edited: false });
        g = base;
      }
    }
    p = { ...p, ...g };
    if (name === 'F.Cu') fcu = null;
    loadGeometry();
    editLayer.select.value = name;
    refresh();
  };
  editLayer.onChange((v) => showLayer(v ?? 'F.Cu'));
  padstack.onChange((v) => {
    if (curLayer !== 'F.Cu') showLayer('F.Cu');
    gather();
    const mode = PADSTACK_MODES.find(([, l]) => l === v)?.[0] ?? 'normal';
    p = applyPadstackMode(p, mode);
    phantom.clear();
    editLayer.select.replaceChildren(
      ...editLayerChoices(mode).map(([val, l]) => {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = l;
        return o;
      }),
    );
    editLayer.select.value = 'F.Cu';
    editLayer.disabled = mode === 'normal';
    dirty = true;
    refresh();
  });
  /** 按 OK 前：正在編輯的層存回去，p 的形狀換回 F.Cu。 */
  const finishLayers = (): void => {
    p = resolved(p);
    curLayer = 'F.Cu';
    fcu = null;
  };
  // 圓角：% 與 mm 互相換算（mm＝比例 × 短邊）
  cornerPct.onChange(() => {
    gather();
    cornerMm.setValue(round(p.rratio * minSide()));
  });
  cornerMm.onChange(() => {
    const mm = cornerMm.value ?? 0;
    const side = minSide();
    if (side > 0) cornerPct.setValue(round(clampRatio(mm / side) * 100));
    changed();
  });
  hole.onChange(() => {
    gather();
    if (!p.holeOblong) drillY.setValue(p.drillX);
    refresh();
  });
  for (const c of [type, shape, trapAxis, copper, fab, zc, knockout, hole, pmTop, pmBot, bd]) c.select.addEventListener('change', changed);
  for (const c of [offset, dieLenOn, dieDelayOn, tdOn, tdZone, tdTwo, tdCurved, ...Object.values(ch1), ...Object.values(ch2), ...tech.map(([, c]) => c)]) c.onChange(changed);
  for (const c of [posX, posY, sizeX, sizeY, trapDelta, cornerPct, chamferPct, chamferPct2, cornerPct2, offX, offY, drillX, drillY, dieLen, dieDelay, gap, spoke, spokeAngle, clr, mask, tdFilter, tdBestL, tdMaxL, tdBestW, tdMaxW, ...pmFields, bdTop, bdBot]) c.onChange(changed);
  angle.input.el.addEventListener('change', changed);
  number.el.addEventListener('input', () => {
    dirty = true;
    refresh();
  });
  paste.el.addEventListener('change', changed);
  sketch.onChange((v) => {
    sketchPreview = v;
    refresh();
  });

  refresh();
  d.initialFocus = number.el;
  if (!(await d.show())) return false;
  gather();
  finishLayers();
  const write = (): void => writePad(node, p);
  if (ctx.commit) ctx.commit(write);
  else ctx.editor.edit('Edit pad', [node], write);
  return true;
}

const round = (v: number): number => Math.round(v * 1e6) / 1e6;
const clampRatio = (v: number): number => Math.min(0.5, Math.max(0, v));

/** Solder paste clearance 欄位：`-0.03`（mm）、`-10%`、`-0.02mm - 5%`。 */
export function parsePaste(text: string): { pasteMargin: number | null; pasteRatio: number | null } {
  const s = text.replace(/\s+/g, '');
  if (s === '') return { pasteMargin: null, pasteRatio: null };
  const pct = /([+-]?\d*\.?\d+)%$/.exec(s);
  let rest = s;
  let ratio: number | null = null;
  if (pct) {
    ratio = Number(pct[1]) / 100;
    rest = s.slice(0, pct.index);
    // `-0.02mm-5%`：百分比前面的運算子屬於百分比
    if (rest.endsWith('+') || rest.endsWith('-')) rest = rest.slice(0, -1);
  }
  const mm = /^([+-]?\d*\.?\d+)(mm)?$/.exec(rest);
  return { pasteMargin: mm ? Number(mm[1]) : null, pasteRatio: ratio };
}

/** 檔案值 → Solder paste clearance 欄位的文字。 */
export function pasteText(margin: number | null, ratio: number | null): string {
  const parts: string[] = [];
  if (margin !== null) parts.push(`${round(margin)} mm`);
  if (ratio !== null) {
    const pct = `${round(ratio * 100)}%`;
    parts.push(parts.length > 0 ? (ratio < 0 ? `- ${pct.slice(1)}` : `+ ${pct}`) : pct);
  }
  return parts.join(' ');
}

/** 錯誤清單（KiCad 的 WX_HTML_REPORT_BOX 對話框：每個錯誤一個項目，只有 OK）。 */
async function errorList(title: string, errs: readonly string[]): Promise<void> {
  const d = new KiDialog({ title, ok: 'OK', cancel: false, className: 'fp-error-list' });
  const ul = document.createElement('ul');
  for (const e of errs) {
    const li = document.createElement('li');
    li.textContent = e;
    ul.append(li);
  }
  d.body.append(ul);
  await d.show();
}

function wrapSvg(svg: SVGElement): HTMLElement {
  const w = document.createElement('div');
  w.append(svg);
  return w;
}

function noteLabel(t: string): HTMLElement {
  const e = kdLabel(t);
  e.classList.add('fp-pad-note');
  return e;
}

/**
 * 右上的層疊示意（自繪，對照 fpdlg-pad-pth／fpdlg-pad-npth 截圖的版面）：
 * 鍍通孔 All copper layers 是五層焊盤、綠色孔壁、頂層與第四層各接一段走線；NPTH 是兩端焊盤與分段的空孔壁。
 * Front, back and connected layers 只留兩端與有接線的層、Connected layers only 只留有接線的層（推定：錄製沒有這兩個的截圖）。
 */
function stackIcon(kind: 'npth' | UnusedLayers): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 276 160');
  s.setAttribute('width', '276');
  s.setAttribute('height', '160');
  const add = (tag: string, a: Record<string, string | number>): void => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
    s.append(e);
  };
  const green = '#008a00';
  const wall = '#c8b43c';
  const cx = 138;
  const ys = [19, 48.5, 78, 107.5, 137];
  const pad = (y: number): void => add('ellipse', { cx, cy: y, rx: 30, ry: 10, fill: green });
  if (kind === 'npth') {
    pad(ys[0]!);
    pad(ys[4]!);
    for (let i = 0; i < 4; i++) add('rect', { x: cx - 7, y: 29 + i * 25, width: 14, height: 22, fill: '#fff', stroke: wall, 'stroke-width': 1.2 });
    return s;
  }
  // 有接線的層：頂層（往右）與第四層（往左）
  add('rect', { x: cx, y: ys[0]! - 6, width: 77, height: 12, rx: 6, fill: green });
  add('rect', { x: cx - 78, y: ys[3]! - 6, width: 78, height: 12, rx: 6, fill: green });
  const keep = kind === 'keep' ? [0, 1, 2, 3, 4] : kind === 'ends' ? [0, 3, 4] : [0, 3];
  for (const i of keep) pad(ys[i]!);
  add('rect', { x: cx - 7, y: ys[0], width: 14, height: ys[4]! - ys[0]!, fill: green, stroke: wall, 'stroke-width': 1.2 });
  return s;
}

/** Teardrop Shape 的示意圖（焊盤、淚滴、L 與 W 的標註）。 */
function teardropIcon(): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 280 130');
  s.setAttribute('width', '280');
  s.setAttribute('height', '130');
  const add = (tag: string, a: Record<string, string>, text?: string): void => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    s.append(e);
  };
  add('rect', { x: '40', y: '15', width: '120', height: '80', rx: '6', fill: '#f39200', stroke: '#9a5d00' });
  add('path', { d: 'M160 25 L240 45 L240 65 L160 85 Z', fill: '#2f8f2f', stroke: '#0f5f0f' });
  add('rect', { x: '230', y: '45', width: '45', height: '20', fill: '#006400' });
  add('text', { x: '18', y: '60', fill: '#1c71d8', 'font-style': 'italic', 'font-size': '16' }, 'w');
  add('text', { x: '252', y: '40', fill: '#1c71d8', 'font-size': '16', 'font-weight': 'bold' }, 'W');
  add('text', { x: '190', y: '122', fill: '#1c71d8', 'font-size': '16', 'font-weight': 'bold' }, 'L');
  return s;
}

export type { PadTypeChoice };
