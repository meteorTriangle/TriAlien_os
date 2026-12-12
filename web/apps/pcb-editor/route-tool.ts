// 手動佈線（15-I，D15-33）：Route Single Track（X）、Place Vias（Ctrl+Shift+X）與 Interactive Router Settings（Ctrl+<）。
// 依 KiCad 10.0.8 實測（rec-pcb52、53、54，只看輸出）：
// - 從焊盤上按 X 立刻從焊盤中心開始（不用點）；從工具列／選單進來時第一次點擊開始。空白處開始的走線沒有網路。
// - 線頭是兩段 45° 路徑，姿態看滑鼠軌跡（PostureTracer），/ 切換；點擊把到游標為止的段全部固定（Fix all segments on click）；
//   點在同網路的焊盤／走線／過孔上就完成，回到等待起點；雙擊固定後結束；Esc 丟掉沒固定的部分，再按一次離開工具。
// - V 在線頭帶一個過孔（點擊時放下、之後換到另一層）；沒有固定任何段、起點不限層（空白處、通孔焊盤、過孔）時，
//   PgUp／PgDn 只是把整條換層，否則和 V 一樣帶一個過孔。
// - 佈線中：有網路時其他物件變暗（RGB×0.5，背景不變）、同網路的焊盤提亮；線頭畫成飽和的層色加灰色的間距外框；
//   這次已固定的段是層色加較淡的外框；線頭拉一條亮青色的飛線到最近、還沒接上的同網路錨點。
// - 訊息面板：Routing Track／Resolved Netclass、Corner Style、Mode、Track Width（來源）、Min Clearance（來源）。
// - 碰撞（16-A，rec-pcb56）：線頭（與帶著的過孔）碰到別的網路的物件、間距不足時，那個物件畫成亮綠色、外圍一圈要求的間距；
//   這時點擊不會固定（Allow DRC violations 勾了才放下）。Free angle mode：線頭是一條直線到游標，Corner Style 寫 Free-angle。
//   兩個選項都只在 Highlight collisions 模式有效（對話框裡只有那時能勾）。
// - Walk around（16-B，rec-pcb57、58，D16-2）：線頭每次移動都用 `Walker` 繞過別的網路的物件（pcb-core/walkaround.ts），
//   點擊固定繞好的路徑；游標在障礙物裡、被板框擋住時線頭停在前面，點擊照樣固定到那裡（wpadin、wdead、wedge）。
// - 轉角模式（16-C，rec-pcb61，D16-3）：45／90／弧 45／弧 90（pcb-core/corner.ts），線頭先照模式算兩段、弧形模式把轉角
//   換成相切的弧，點擊時弧存成 (arc …)。Walk around 時：弧形模式繞過障礙物的路徑不整理、不加弧（warc 貼著八角形走）；
//   90° 模式繞不過去時沒有線頭（w90、warc90：點擊不放任何東西）。
// - Shove（16-I，rec-pcb69、70，D16-9）：線頭先繞過焊盤等固定物，再用 `ShoveEngine`（track-shove.ts）推開別的網路的走線與
//   過孔，游標拉回時回彈（ShoveStack），點擊時把推過的線、過孔一起寫回；推不動時（被推的線卡在焊盤之間、推太多次）照
//   Highlight collisions 標示碰撞、不給放（推定）。
import { arcGeometry, arcToPolyline, list, newUuid, sym, type BoardShape, type EdaEditor, type SList, type Vec2 } from '@webos/eda-core';
import {
  CORNER_TEXT,
  cornerPath,
  is90,
  isRounded,
  roundPath,
  segsPolyline,
  type HeadSeg,
  type TrackCornerMode,
  isDiagonal,
  itemKey,
  layerSpan,
  mergeTarget,
  netclassRules,
  PostureTracer,
  RouteRatsnest,
  routeItemsAt,
  routeSnap,
  routeStart,
  routeTarget,
  tracksToSplit,
  type RouteItem,
  type RouteRules,
} from '@webos/pcb-core';
import { formGrid, KiDialog, staticBox, UnitCtrl, type LengthUnits } from '@webos/kicad-ui';
import { boardRules, walkAroundHulls, Walker, type Collision, type Obstacle, type RouteWorld } from '@webos/pcb-core';
import { applyShove, EMPTY_SHOVE, ShoveEngine, ShoveStack, shoveHidden, type ShoveHead, type ShoveResult, type ShoveState } from './track-shove';
import { dpComplement, dpEndAt, dpHead, dpIsPositive, dpPartnerPad, dpWalkLine, joinParts, padAnchor, type DpAnchor, type DpHead } from './diff-pair';

export type RouterMode = 'highlight' | 'shove' | 'walkaround';

/** Interactive Router Settings 的值（rec-pcb52 settings：預設 Walk around，General Options 除了 Optimize entire track 都勾）。 */
export interface RouterSettings {
  mode: RouterMode;
  freeAngle: boolean;
  allowViolations: boolean;
  shoveVias: boolean;
  jumpOver: boolean;
  removeRedundant: boolean;
  optimizePads: boolean;
  smoothDragged: boolean;
  optimizeEntire: boolean;
  mousePosture: boolean;
  fixAllOnClick: boolean;
  /** Track Corner Mode（Ctrl+W 等，16-C）；KiCad 離開工具後仍保留（rec-pcb61 keep）。 */
  corner: TrackCornerMode;
}

export const DEFAULT_ROUTER_SETTINGS: RouterSettings = {
  mode: 'walkaround',
  freeAngle: false,
  allowViolations: false,
  shoveVias: true,
  jumpOver: false,
  removeRedundant: true,
  optimizePads: true,
  smoothDragged: true,
  optimizeEntire: false,
  mousePosture: true,
  fixAllOnClick: true,
  corner: 'mitred45',
};

const MODE_TEXT: Record<RouterMode, string> = { highlight: 'Highlight collisions', shove: 'Shove', walkaround: 'Walk around' };

const SETTINGS_KEY = 'webos.pcb.routerSettings';

export function loadRouterSettings(): RouterSettings {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_ROUTER_SETTINGS, ...(JSON.parse(raw) as Partial<RouterSettings>) };
  } catch {
    /* 讀不到就用預設 */
  }
  return { ...DEFAULT_ROUTER_SETTINGS };
}

export function saveRouterSettings(s: RouterSettings): void {
  try {
    globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* 存不了就算了 */
  }
}

/**
 * Interactive Router Settings 對話框（rec-pcb52 settings，526×287）：左邊 Mode 框（Highlight collisions 底下縮排
 * Free angle mode、Allow DRC violations；Shove 底下 Shove vias、Jump over obstacles；Walk around），右邊 General Options 框
 * 六個勾選框（Suggest track finish 隱藏），右下 Cancel、OK。沒有選到的模式，它底下的勾選框停用。
 */
export async function routerSettingsDialog(cur: RouterSettings): Promise<RouterSettings | null> {
  let result: RouterSettings | null = null;
  const d: KiDialog = new KiDialog({
    title: 'Interactive Router Settings',
    className: 'pcb-router-settings',
    onOk: () => {
      result = {
        mode: radios.find((r) => r.input.checked)?.mode ?? cur.mode,
        freeAngle: free.checked,
        allowViolations: allow.checked,
        shoveVias: shoveVias.checked,
        jumpOver: jump.checked,
        removeRedundant: gen[0]!.checked,
        optimizePads: gen[1]!.checked,
        smoothDragged: gen[2]!.checked,
        optimizeEntire: gen[3]!.checked,
        mousePosture: gen[4]!.checked,
        fixAllOnClick: gen[5]!.checked,
        corner: cur.corner,
      };
    },
  });
  const check = (text: string, value: boolean, sub = false): HTMLInputElement => {
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.className = 'kd-check';
    c.checked = value;
    const l = document.createElement('label');
    l.className = `kd-checkbox${sub ? ' pcb-rs-sub' : ''}`;
    l.append(c, document.createTextNode(text));
    return c;
  };
  const radios = (['highlight', 'shove', 'walkaround'] as const).map((mode) => {
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'pcb-router-mode';
    input.className = 'kd-radio';
    input.checked = cur.mode === mode;
    const l = document.createElement('label');
    l.className = 'kd-checkbox pcb-rs-mode';
    l.append(input, document.createTextNode(MODE_TEXT[mode]));
    return { mode, input };
  });
  const free = check('Free angle mode', cur.freeAngle, true);
  const allow = check('Allow DRC violations', cur.allowViolations, true);
  const shoveVias = check('Shove vias', cur.shoveVias, true);
  const jump = check('Jump over obstacles', cur.jumpOver, true);
  const sync = (): void => {
    const m = radios.find((r) => r.input.checked)?.mode;
    for (const c of [free, allow]) c.disabled = m !== 'highlight';
    for (const c of [shoveVias, jump]) c.disabled = m !== 'shove';
    for (const c of [free, allow, shoveVias, jump]) c.parentElement!.classList.toggle('disabled', c.disabled);
  };
  for (const r of radios) r.input.addEventListener('change', sync);
  sync();
  const gen = [
    check('Remove redundant tracks', cur.removeRedundant),
    check('Optimize pad connections', cur.optimizePads),
    check('Smooth dragged segments', cur.smoothDragged),
    check('Optimize entire track being dragged', cur.optimizeEntire),
    check('Use mouse path to set track posture', cur.mousePosture),
    check('Fix all segments on click', cur.fixAllOnClick),
  ];
  const mode = staticBox('Mode', radios[0]!.input.parentElement!, free.parentElement!, allow.parentElement!, radios[1]!.input.parentElement!, shoveVias.parentElement!, jump.parentElement!, radios[2]!.input.parentElement!);
  mode.classList.add('pcb-rs-mode-box');
  const general = staticBox('General Options', ...gen.map((c) => c.parentElement!));
  general.classList.add('pcb-rs-general');
  const row = document.createElement('div');
  row.className = 'pcb-rs-row';
  row.append(mode, general);
  d.body.append(row);
  const ok = await d.show();
  return ok ? result : null;
}

/** Q 設定的自訂線寬與過孔（mm）。 */
export interface CustomTrackVia {
  track: number;
  viaDiameter: number;
  viaDrill: number;
}

/**
 * Custom Track/Via Size（Q）的「Track and Via Dimensions」對話框（rec-pcb62 qdlg，274×223）：三列「Track width:」、
 * 「Via diameter:」、「Via hole:」，欄位右邊是單位，分隔線下 Cancel、OK。開啟時焦點在線寬欄、游標在開頭（不選取）；
 * Enter 等於 OK。
 */
export async function trackViaSizeDialog(cur: CustomTrackVia, units?: () => LengthUnits): Promise<CustomTrackVia | null> {
  let result: CustomTrackVia | null = null;
  const d: KiDialog = new KiDialog({
    title: 'Track and Via Dimensions',
    className: 'pcb-track-via-size',
    units,
    onOk: () => {
      const v = [track.value, dia.value, drill.value];
      if (v.some((x) => x === null || !(x > 0))) return false;
      result = { track: v[0]!, viaDiameter: v[1]!, viaDrill: v[2]! };
    },
  });
  const track = new UnitCtrl(d, cur.track, { label: 'Track width:' });
  const dia = new UnitCtrl(d, cur.viaDiameter, { label: 'Via diameter:' });
  const drill = new UnitCtrl(d, cur.viaDrill, { label: 'Via hole:' });
  const rows = [track, dia, drill].flatMap((c) => [c.labelEl!, c.el, c.unitEl]);
  d.body.append(formGrid('auto 1fr auto', ...rows));
  d.initialFocus = track.el;
  d.selectInitial = false;
  const ok = await d.show();
  return ok ? result : null;
}

/**
 * 右鍵 Select Differential Pair Dimensions › Use Custom Values… 的「Differential Pair Dimensions」對話框（16-J，rec-pcb72
 * dcust-dlg，257×232）：「Width:」「Track gap:」「Via gap:」三列，下面「Via gap same as track gap」勾選框（一開始沒勾），
 * 再下面 Cancel、OK。開啟時焦點在 Width、全選；欄位初值是目前的差分對尺寸（類別的或上次設的）。勾了之後 Via gap 跟著
 * Track gap、不能改（推定，沒錄）。
 */
export async function diffPairSizeDialog(cur: DiffPairSize, units?: () => LengthUnits): Promise<DiffPairSize | null> {
  let result: DiffPairSize | null = null;
  const d: KiDialog = new KiDialog({
    title: 'Differential Pair Dimensions',
    className: 'pcb-diff-pair-size',
    units,
    onOk: () => {
      const v = [width.value, gap.value, same.checked ? gap.value : viaGap.value];
      if (v.some((x) => x === null || !(x > 0))) return false;
      result = { width: v[0]!, gap: v[1]!, viaGap: v[2]! };
    },
  });
  const width = new UnitCtrl(d, cur.width, { label: 'Width:' });
  const gap = new UnitCtrl(d, cur.gap, { label: 'Track gap:' });
  const viaGap = new UnitCtrl(d, cur.viaGap, { label: 'Via gap:' });
  const same = document.createElement('input');
  same.type = 'checkbox';
  same.className = 'kd-check';
  const sameLabel = document.createElement('label');
  sameLabel.className = 'kd-checkbox';
  sameLabel.append(same, document.createTextNode('Via gap same as track gap'));
  const sync = (): void => {
    viaGap.disabled = same.checked;
    if (same.checked && gap.value !== null) viaGap.setValue(gap.value);
  };
  same.addEventListener('change', sync);
  gap.onChange(sync);
  const rows = [width, gap, viaGap].flatMap((c) => [c.labelEl!, c.el, c.unitEl]);
  d.body.append(formGrid('auto 1fr auto', ...rows), sameLabel);
  d.initialFocus = width.el;
  const ok = await d.show();
  return ok ? result : null;
}

/**
 * 過孔種類（16-E，rec-pcb63）：through 一律跨最上到最下層；blind（Alt+Shift+V、Alt+<，內層之間的埋孔也存成 blind，pair12b）
 * 與 micro（Ctrl+V）跨目前這一層到目標層。
 */
export type ViaType = 'through' | 'blind' | 'micro';

/** 過孔要放的種類與跨的層（through 時 layers 省略＝最上、最下層）。 */
export interface ViaSpec {
  type?: ViaType;
  layers?: readonly [string, string];
}

/** 佈線用到的編輯動作（主程式包在一步復原裡）。 */
export interface RouteOps {
  segment(a: Vec2, b: Vec2, width: number, layer: string, net: string): SList;
  /** 弧形走線（16-C）。 */
  arc(a: Vec2, mid: Vec2, b: Vec2, width: number, layer: string, net: string): SList;
  via(at: Vec2, size: number, drill: number, net: string, spec?: ViaSpec): SList;
  /** 改走線的起點或終點。 */
  setEnd(node: SList, which: 'start' | 'end', p: Vec2): void;
  /** 刪掉一條走線（終點和同一條線上的舊段合併時，16-F）。 */
  remove(node: SList): void;
  /** 移動過孔（推擠推開的，16-I；uuid 不變）。 */
  moveVia(node: SList, at: Vec2): void;
}

const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** 新走線：欄位順序同 KiCad 存檔（沒有網路也寫 `(net "")`，rec-pcb52 free）。 */
export function segmentNode(a: Vec2, b: Vec2, width: number, layer: string, net: string): SList {
  return list('segment', list('start', r6(a.x), r6(a.y)), list('end', r6(b.x), r6(b.y)), list('width', width), list('layer', layer), list('net', net), list('uuid', newUuid()));
}

/** 新的弧形走線（rec-pcb61 cyc：start、mid、end、width、layer、net、uuid）。 */
export function arcNode(a: Vec2, mid: Vec2, b: Vec2, width: number, layer: string, net: string): SList {
  return list('arc', list('start', r6(a.x), r6(a.y)), list('mid', r6(mid.x), r6(mid.y)), list('end', r6(b.x), r6(b.y)), list('width', width), list('layer', layer), list('net', net), list('uuid', newUuid()));
}

/**
 * 新的過孔：通孔是最上層到最下層；盲埋孔與微孔是 `(via blind …)`／`(via micro …)`，layers 照疊層順序（上面的在前，
 * rec-pcb63 blindb：B 面出發的盲孔也存成 "F.Cu" "B.Cu"）。
 */
export function viaNode(at: Vec2, size: number, drill: number, net: string, copper: readonly string[], spec: ViaSpec = {}): SList {
  const type = spec.type ?? 'through';
  const top = copper[0] ?? 'F.Cu';
  const bottom = copper[copper.length - 1] ?? 'B.Cu';
  let layers: [string, string] = [top, bottom];
  if (type !== 'through' && spec.layers) {
    const [a, b] = spec.layers;
    layers = copper.indexOf(a) <= copper.indexOf(b) ? [a, b] : [b, a];
  }
  return list('via', ...(type === 'through' ? [] : [sym(type)]), list('at', r6(at.x), r6(at.y)), list('size', size), list('drill', drill), list('layers', ...layers), list('net', net), list('uuid', newUuid()));
}

/** 用編輯器（可復原）實作 RouteOps；要在 history.transaction 裡呼叫。 */
export function routeOps(editor: EdaEditor, root: SList, label: string, copper: readonly string[]): RouteOps {
  return {
    segment: (a, b, width, layer, net) => editor.insert(segmentNode(a, b, width, layer, net), root, undefined, label),
    arc: (a, mid, b, width, layer, net) => editor.insert(arcNode(a, mid, b, width, layer, net), root, undefined, label),
    via: (at, size, drill, net, spec) => editor.insert(viaNode(at, size, drill, net, copper, spec), root, undefined, label),
    setEnd: (node, which, p) => editor.edit(label, node, () => void node.child(which)?.items.splice(1, 2, r6(p.x), r6(p.y))),
    remove: (node) => editor.remove(node, root, label),
    moveVia: (node, at) => editor.edit(label, node, () => void node.child('at')?.items.splice(1, 2, r6(at.x), r6(at.y))),
  };
}

/**
 * Route Selected／From Other End／Attempt Finish Selected 要佈的焊盤中心（rec-pcb64）：選了焊盤就是它，選了封裝是它的每個
 * 焊盤（依檔案順序：rsfp、rsfpf 從 1 號開始）；飛線點不到（rsrat），其他物件不算。
 */
export function selectedRoutePads(board: BoardShape, items: readonly { node: SList; kind: string }[]): Vec2[] {
  const pads = board.footprints.flatMap((f) => f.pads);
  const out: Vec2[] = [];
  for (const it of items) {
    if (it.kind === 'pad') {
      const pp = pads.find((x) => x.pad.node === it.node);
      if (pp) out.push(pp.geometry.at);
    } else if (it.kind === 'footprint') {
      const f = board.footprints.find((x) => x.shape.node === it.node);
      for (const pp of f?.pads ?? []) out.push(pp.geometry.at);
    }
  }
  return out;
}

/** Place Vias：游標下的物件決定過孔的位置（走線上時落在中心線上，焊盤上時在焊盤中心）與網路；尺寸是那個網路類別的。 */
export function viaPlacement(board: BoardShape, project: unknown, p: Vec2, override: { diameter: number; drill: number } | null): { at: Vec2; net: string; size: number; drill: number } {
  const it = routeItemsAt(board, p)[0];
  const at = it && it.kind !== 'via' ? it.at : p;
  const net = it?.net ?? '';
  const rules = netclassRules(project, net);
  return { at, net, size: override?.diameter ?? rules.viaDiameter, drill: override?.drill ?? rules.viaDrill };
}

/** 放一個過孔（rec-pcb52 via1：空白處沒有網路；via2：放在走線上拿到它的網路，走線在過孔處切成兩段）。要在交易裡呼叫。 */
export function placeViaOps(ops: RouteOps, board: BoardShape, v: { at: Vec2; net: string; size: number; drill: number }): void {
  for (const t of tracksToSplit(board, v.at, board.copperLayers)) {
    ops.setEnd(t.node, 'end', v.at);
    ops.segment(v.at, t.end, t.width, t.layer, t.net ?? '');
  }
  ops.via(v.at, v.size, v.drill, v.net);
}

/**
 * Shove 時沒有網路的線頭（16-I，rec-pcb70）：游標 0.5 mm 內有別的網路的走線或過孔時吸到它上面——走線吸到中心線上最近的點、
 * 過孔吸到中心，取最近的（sv100：(100,95) 吸到 Q 的 (100,95.5)；sv105：(102,95) 吸到過孔 V 的中心 (102,94.6)）。
 * 有網路的線頭不會（sw0：(97.5,96.5) 離 P1 只有 0.1 也沒吸過去）；別的模式沒有量，先只在 Shove 做（推定）。
 */
export function snapOtherNet(board: BoardShape, p: Vec2, layer: string, skip: ReadonlySet<object>): Vec2 {
  let best: { d: number; at: Vec2 } | null = null;
  for (const t of board.tracks) {
    if (t.layer !== layer || t.kind !== 'segment' || !t.net || skip.has(t.node)) continue;
    const dx = t.end.x - t.start.x;
    const dy = t.end.y - t.start.y;
    const l2 = dx * dx + dy * dy;
    const k = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - t.start.x) * dx + (p.y - t.start.y) * dy) / l2));
    const q = { x: r6(t.start.x + dx * k), y: r6(t.start.y + dy * k) };
    const d = Math.hypot(p.x - q.x, p.y - q.y) - t.width / 2;
    if (d <= 0.5 + 1e-9 && (!best || d < best.d)) best = { d, at: q };
  }
  for (const v of board.vias) {
    if (!v.net || skip.has(v.node)) continue;
    const d = Math.hypot(p.x - v.at.x, p.y - v.at.y) - v.size / 2;
    if (d <= 0.5 + 1e-9 && (!best || d < best.d)) best = { d, at: v.at };
  }
  return best ? { ...best.at } : p;
}

/** 差分對尺寸（Differential Pair Dimensions 對話框的三個欄位）。 */
export interface DiffPairSize {
  width: number;
  gap: number;
  viaGap: number;
}

export interface RouteHost {
  board(): BoardShape;
  project(): unknown;
  activeLayer(): string;
  /** 只換作用層（工具列、Appearance），不經過佈線。 */
  showLayer(layer: string): void;
  settings(): RouterSettings;
  /** Track 下拉選了預定義線寬或 Q 的自訂線寬（null＝use netclass width）。 */
  trackWidth(): number | null;
  /** 工具列的 Automatically select track width（預設按下）：從既有走線開始時用它的寬度（rec-pcb62 wauto）。 */
  autoTrackWidth?(): boolean;
  viaSize(): { diameter: number; drill: number } | null;
  /** 右鍵 Select Differential Pair Dimensions › Use Custom Values… 設的差分對尺寸（16-J；null＝類別的值）。 */
  diffPairSize?(): DiffPairSize | null;
  /**
   * 層對（Route › Set Layer Pair…、Shift+V 循環預設，16-E）：[上, 下]。盲埋孔與微孔往層對的另一層（目前不在層對裡時往上層）；
   * 通孔不看層對（rec-pcb63 pair12：層對 In1／In2 時在 In1 按 V 還是換到 F.Cu）。沒有時是最上、最下層。
   */
  layerPair?(): readonly [string, string];
  /** 一步復原；結束後主程式重建板子（host.board() 拿到新的）。 */
  commit(label: string, fn: (ops: RouteOps) => void): void;
  /** 復原上一步（Undo Last Segment）。 */
  undo(): void;
  /** 決定姿態的距離（mm，螢幕上約 50 px）。 */
  postureRadius(): number;
  /** 障礙物模型（板子改了要換新的）。 */
  world(): RouteWorld;
  /** 狀態改變：重畫；structural（開始、固定、結束、換層…）時也更新訊息面板與選單。 */
  changed(structural: boolean): void;
  /** 游標跳到 p（KiCad 移動滑鼠指標：Attempt Finish 失敗時、Route Selected From Other End，16-F）。 */
  warp?(p: Vec2): void;
  /** 一條佈完（落在目標上、雙擊結束；Esc 不算）：Route Selected 接著佈下一個焊盤（16-F）。 */
  finished?(): void;
}

interface Step {
  anchor: Vec2;
  anchorLayers: readonly string[];
  layer: string;
  diagonal: boolean | null;
  placed: number;
}

interface Routing {
  net: string;
  rules: RouteRules;
  layer: string;
  /** 這一段的起點。 */
  anchor: Vec2;
  /** 起點下面的物件（不算終點）。 */
  start?: RouteItem;
  /** 起點在走線中間：第一次固定時切斷。 */
  splitStart: SList | null;
  /** 這次佈線按過 W／Shift+W：不再沿用起點走線的寬度。 */
  chosen?: boolean;
  tracer: PostureTracer;
  cursor: Vec2;
  /** 線頭的段（直線與弧）。 */
  segs: HeadSeg[];
  /** 線頭畫出來與檢查碰撞用的折線（弧換成短線段）。 */
  head: Vec2[];
  /** 線頭帶著過孔，放下後換到的層。 */
  viaTo: string | null;
  /** 帶著的過孔的種類。 */
  viaType: ViaType;
  /**
   * 這一段的起點不用打孔就到得了的層（rec-pcb63 plusr、pgr、sixr：起點是剛放下的通孔時，+／PgUp 直接把線頭換層、不再放
   * 過孔；起點是走線的端點時要打孔）。開始時是起點物件的層（空白處開始是全部）。
   */
  anchorLayers: readonly string[];
  /** 這次佈線放下的走線與過孔。 */
  placed: SList[];
  steps: Step[];
  lastDiagonal: boolean | null;
  rats: RouteRatsnest;
  /** 線頭（與帶著的過孔）目前的碰撞。 */
  hits: Collision[];
  /** Walk around 用的繞行器（障礙物模型、層、線寬、這次放下的物件變了就換新的）。 */
  walker: { world: RouteWorld; key: string; w: Walker } | null;
  /** Walk around：線頭到不了游標（停在障礙物或板框前面）。 */
  blocked: boolean;
  /** Shove（16-I）：推擠器與回彈的堆疊（障礙物模型、層、線寬、這次放下的物件變了就換新的）。 */
  shover: { world: RouteWorld; key: string; eng: ShoveEngine; stack: ShoveStack } | null;
  /** Shove：目前推出來的狀態（點擊時一起寫回）、推得動。 */
  shove: ShoveState;
  shoveOk: boolean;
}

/** 差分對佈線中（16-J，Route Differential Pair）。 */
interface DpRouting {
  /** 正端、負端。 */
  nets: [string, string];
  rules: RouteRules;
  layer: string;
  /** 這一段的起點（焊盤、過孔對或上一段的終點）。 */
  anchor: DpAnchor;
  /** 起點的焊盤（不算終點）。 */
  home: Set<object>;
  cursor: Vec2;
  head: DpHead | null;
  /** 中心線第一段的姿態（null＝沿出口方向；/ 換過）。 */
  diagonalFirst: boolean | null;
  /** 游標在對方那一對焊盤上。 */
  end: DpAnchor | null;
  viaTo: string | null;
  placed: SList[];
  /** 兩條線上一次放下的最後一段（下一段共線時延長它，rec-pcb71 dtwo）。 */
  last: [{ node: SList; a: Vec2; b: Vec2 } | null, { node: SList; a: Vec2; b: Vec2 } | null];
  hits: Collision[];
  rats: [RouteRatsnest, RouteRatsnest];
}

export interface RoutePreview {
  net: string;
  layer: string;
  width: number;
  clearance: number;
  head: Vec2[];
  via: { at: Vec2; size: number; drill: number } | null;
  ratsTo: { from: Vec2; to: Vec2 } | null;
  placed: readonly SList[];
  /** 碰到的物件（在碰到的那一層的所有片段）與要求的間距：畫成亮綠色加間距外框。 */
  hits: { pieces: readonly Obstacle[]; need: number }[];
  /** 差分對（16-J）：負端的線頭、過孔、飛線（head／via／ratsTo 是正端的）。 */
  pair?: { net: string; head: Vec2[]; via: { at: Vec2; size: number; drill: number } | null; ratsTo: { from: Vec2; to: Vec2 } | null };
  /** Shove（16-I）：被推開的線（新的點）與過孔、要藏起來的舊物件。 */
  shoved?: { lines: { pts: readonly Vec2[]; width: number; layer: string; net: string }[]; vias: { at: Vec2; size: number; drill: number }[]; hidden: ReadonlySet<object>; clearance: number };
}

const f4 = (v: number): string => `${v.toFixed(4)} mm`;

export class RouteTool {
  private r: Routing | null = null;
  private dp: DpRouting | null = null;
  /** 開始過幾次佈線（主程式用來分辨「這次佈線」，例如佈線中第一下 W 不換線寬，rec-pcb62）。 */
  session = 0;

  constructor(private readonly host: RouteHost) {}

  get routing(): boolean {
    return this.r !== null || this.dp !== null;
  }

  get net(): string | null {
    return this.dp ? this.dp.nets[0] : this.r ? this.r.net : null;
  }

  /** 佈線中的網路（差分對是兩條；底圖提亮用）。 */
  get nets(): readonly string[] {
    return this.dp ? this.dp.nets : this.r?.net ? [this.r.net] : [];
  }

  /** 差分對佈線中。 */
  get diffPair(): boolean {
    return this.dp !== null;
  }

  /** 這次佈線放下的物件（畫變暗的底圖時不畫，由 preview 畫）。 */
  get placed(): readonly SList[] {
    return this.dp?.placed ?? this.r?.placed ?? [];
  }

  /**
   * 線寬與來源（rec-pcb54、rec-pcb62）：從走線上開始、Automatically select track width 按著（預設）＝那條走線的寬度
   * 「(from existing track)」，Track 下拉選了別的也一樣（wauto），這次佈線按過 W 才換；否則 Track 下拉的預定義線寬或
   * Q 的自訂線寬＝「(from user choice)」；都沒有是網路類別的。
   */
  private widthOf(r: Routing): { width: number; from: string } {
    if (r.start?.kind === 'track' && !r.chosen && (this.host.autoTrackWidth?.() ?? true)) return { width: r.start.track.width, from: '(from existing track)' };
    const o = this.host.trackWidth();
    if (o !== null) return { width: o, from: '(from user choice)' };
    return { width: r.rules.trackWidth, from: `(from netclass '${r.rules.netclass}')` };
  }

  /** 佈線中按了 W／Shift+W（第一下不換下拉，只是改用下拉的線寬，rec-pcb62）。 */
  chooseWidth(): void {
    if (this.r) this.r.chosen = true;
  }

  private width(r: Routing): number {
    return this.widthOf(r).width;
  }

  /** 帶著的過孔的尺寸：微孔是類別的微孔尺寸（rec-pcb63 microsz：選了 Via 下拉也一樣），其他照 Via 下拉、Q 或類別。 */
  private viaDims(r: Routing): { diameter: number; drill: number } {
    if (r.viaType === 'micro') return { diameter: r.rules.microviaDiameter, drill: r.rules.microviaDrill };
    return this.host.viaSize() ?? { diameter: r.rules.viaDiameter, drill: r.rules.viaDrill };
  }

  /** 帶著的過孔跨過的層：通孔是全部，盲埋孔與微孔是目前這一層到目標層。 */
  private viaSpan(r: Routing): string[] {
    const cu = this.host.board().copperLayers;
    if (!r.viaTo || r.viaType === 'through') return [...cu];
    return layerSpan(cu, r.layer, r.viaTo);
  }

  /** V／Alt+Shift+V／Ctrl+V 的目標層（rec-pcb63）：通孔在最上層時往最下層，否則往最上層；盲埋孔與微孔照層對。 */
  private viaTarget(layer: string, type: ViaType): string {
    const cu = this.host.board().copperLayers;
    const outer: readonly [string, string] = [cu[0]!, cu[cu.length - 1]!];
    const [top, bottom] = type === 'through' ? outer : this.host.layerPair?.() ?? outer;
    return layer === top ? bottom : top;
  }

  /** 在 p（已吸附格點）開始佈線。 */
  begin(p: Vec2): void {
    // 還沒進入佈線前先取一次障礙物模型：板子改過就重建（佈線中主程式沿用同一個）
    this.host.world();
    this.session++;
    const board = this.host.board();
    const s = routeStart(board, p, this.host.activeLayer());
    if (s.layer !== this.host.activeLayer()) this.host.showLayer(s.layer);
    const tracer = new PostureTracer();
    tracer.reset(s.at, false, this.ignoreTrail(s.item));
    this.r = {
      net: s.net,
      rules: netclassRules(this.host.project(), s.net),
      layer: s.layer,
      anchor: s.at,
      start: s.item,
      splitStart: s.item?.kind === 'track' && !s.item.endpoint ? s.item.track.node : null,
      tracer,
      cursor: s.at,
      segs: [],
      head: [s.at],
      viaTo: null,
      viaType: 'through',
      anchorLayers: s.item ? s.item.layers : board.copperLayers,
      placed: [],
      steps: [],
      lastDiagonal: null,
      rats: new RouteRatsnest(board, s.net, s.item ? [itemKey(s.item)] : []),
      hits: [],
      walker: null,
      blocked: false,
      shover: null,
      shove: EMPTY_SHOVE,
      shoveOk: true,
    };
    this.host.changed(true);
  }

  /**
   * Route Differential Pair（熱鍵 6，16-J，rec-pcb71）：從游標下差分對網路的焊盤開始，另一條是對方網路離它最近的焊盤。
   * 不是差分對（dnodp：X8 的焊盤）或空白處（dnone）時什麼都不做、回傳 false。
   */
  beginDiffPair(p: Vec2): boolean {
    this.host.world();
    const board = this.host.board();
    const s = routeStart(board, p, this.host.activeLayer());
    if (s.item?.kind !== 'pad' || !dpComplement(s.net)) return false;
    const partner = dpPartnerPad(board, s.item.pad, s.layer);
    if (!partner) return false;
    this.session++;
    if (s.layer !== this.host.activeLayer()) this.host.showLayer(s.layer);
    const anchor = padAnchor(s.item.pad, partner);
    const nets: [string, string] = dpIsPositive(s.net) ? [s.net, partner.net ?? ''] : [partner.net ?? '', s.net];
    const home = new Set<object>([s.item.pad.pad.node, partner.pad.node]);
    this.dp = {
      nets,
      rules: netclassRules(this.host.project(), nets[0]),
      layer: s.layer,
      anchor,
      home,
      cursor: s.at,
      head: null,
      diagonalFirst: null,
      end: null,
      viaTo: null,
      placed: [],
      last: [null, null],
      hits: [],
      rats: [new RouteRatsnest(board, nets[0], [anchor.pads![0].pad.node]), new RouteRatsnest(board, nets[1], [anchor.pads![1].pad.node])],
    };
    this.host.changed(true);
    return true;
  }

  /**
   * 差分對的線寬（rec-pcb71）：類別的 DP Width「(from netclass 'X' (diff pair))」；比板子的最小線寬小時用最小線寬「(from board
   * minimum track width)」（dhs：HS 類別 0.15 → 0.2）。
   */
  private dpWidth(dp: DpRouting): { width: number; from: string } {
    const c = this.host.diffPairSize?.();
    if (c) return { width: c.width, from: '(from user choice)' };
    const min = boardRules(this.host.project()).trackWidth;
    if (dp.rules.diffPairWidth < min - 1e-9) return { width: min, from: '(from board minimum track width)' };
    return { width: dp.rules.diffPairWidth, from: dp.rules.defined ? `(from netclass '${dp.rules.netclass}' (diff pair))` : '(from )' };
  }

  /** 線距與過孔間距：自訂的或類別的。 */
  private dpGap(dp: DpRouting): { gap: number; viaGap: number; from: string } {
    const c = this.host.diffPairSize?.();
    if (c) return { gap: c.gap, viaGap: c.viaGap, from: '(from user choice)' };
    return { gap: dp.rules.diffPairGap, viaGap: dp.rules.diffPairViaGap, from: dp.rules.defined ? `(from netclass '${dp.rules.netclass}' (diff pair))` : '(from )' };
  }

  private dpViaDims(dp: DpRouting): { diameter: number; drill: number } {
    return this.host.viaSize() ?? { diameter: dp.rules.viaDiameter, drill: dp.rules.viaDrill };
  }

  /** 差分對的線頭：游標在對方那一對焊盤上時接進去；轉角模式只有 45／90（弧形模式也是直角斜切，darc）。 */
  private dpRoute(dp: DpRouting): void {
    const board = this.host.board();
    dp.end = dp.viaTo ? null : dpEndAt(board, dp.cursor, dp.nets, dp.layer, dp.home);
    const width = this.dpWidth(dp).width;
    const v = this.dpViaDims(dp);
    const g = this.dpGap(dp);
    const dims = { width, gap: g.gap, viaPitch: dp.viaTo ? v.diameter + g.viaGap : null };
    const mode: TrackCornerMode = is90(this.corner()) ? 'mitred90' : 'mitred45';
    let head = dpHead(dp.anchor, dp.cursor, dims, mode, { end: dp.end, diagonalFirst: dp.diagonalFirst });
    if (this.host.settings().mode !== 'highlight') head = this.dpWalk(dp, head, width);
    dp.head = head;
  }

  /** 差分對兩條線的碰撞（同一對的物件與這次放下的不算）。 */
  private dpCheck(dp: DpRouting): void {
    const world = this.host.world();
    const skip = new Set<object>([...dp.home, ...dp.placed]);
    const ignore = (o: Obstacle): boolean => skip.has(o.owner);
    const width = this.dpWidth(dp).width;
    const out = new Map<SList, Collision>();
    const add = (cs: Collision[]): void => {
      for (const c of cs) if (!out.has(c.obstacle.owner)) out.set(c.obstacle.owner, c);
    };
    const h = dp.head;
    if (h) {
      [h.p, h.n].forEach((pts, k) => {
        const n = h.vias ? pts.length - 1 : pts.length;
        for (let i = 1; i < n; i++) add(world.segmentHits(pts[i - 1]!, pts[i]!, width, dp.layer, dp.nets[k], ignore));
        if (h.vias) {
          add(world.segmentHits(pts[n - 1]!, pts[n]!, width, dp.layer, dp.nets[k], ignore));
          add(world.viaHits(h.vias[k], this.dpViaDims(dp).diameter, this.host.board().copperLayers, dp.nets[k], ignore));
        }
      });
    }
    dp.hits = [...out.values()];
  }

  /**
   * 差分對的繞行（Walk around；Shove 時也一樣，rec-pcb72 wshove）：兩條線各自繞過穿過的八角形（dpWalkLine）；同一對的網路、
   * 起點與終點的焊盤、這次放下的不算障礙物。帶著的過孔不繞（推定）。
   */
  private dpWalk(dp: DpRouting, head: DpHead, width: number): DpHead {
    const world = this.host.world();
    const skip = new Set<object>([...dp.home, ...dp.placed, ...(dp.end?.pads?.map((q) => q.pad.node) ?? [])]);
    const ignore = (o: Obstacle): boolean => skip.has(o.owner) || o.net === dp.nets[0] || o.net === dp.nets[1];
    // 接到游標的最後一段不動；後面還有接進焊盤或過孔的段時可以動（rec-pcb72 wofin）
    const walkOne = (k: 0 | 1): Vec2[] => {
      const net = dp.nets[k];
      const part = head.parts[k];
      if (part.mid.length < 2) return k ? head.n : head.p;
      const w = new Walker({ world, net, layer: dp.layer, width, skip: ignore });
      const hulls = w.hullsNear(part.mid);
      if (!hulls.length) return k ? head.n : head.p;
      const collides = (path: readonly Vec2[]): boolean => path.some((p, i) => i > 0 && world.segmentHits(path[i - 1]!, p, width, dp.layer, net, ignore).length > 0);
      const mid = dpWalkLine(part.mid, (path, side) => walkAroundHulls(path, hulls, side), collides, part.post.length === 0);
      return joinParts({ ...part, mid });
    };
    return { ...head, p: walkOne(0), n: walkOne(1) };
  }

  private dpMove(p: Vec2): void {
    const dp = this.dp!;
    dp.cursor = p;
    this.dpRoute(dp);
    this.dpCheck(dp);
    this.host.changed(false);
  }

  /** 差分對的點擊：固定兩條線（共線時延長上一段）與過孔對；落在對方那一對焊盤上時完成。 */
  private dpFix(): boolean {
    const dp = this.dp;
    const h = dp?.head;
    if (!dp || !h || h.p.length < 2) return false;
    if (dp.hits.length && !this.allowViolations()) return false;
    const width = this.dpWidth(dp).width;
    const v = this.dpViaDims(dp);
    const placed: SList[] = [];
    const last: DpRouting['last'] = [dp.last[0], dp.last[1]];
    const viaTo = h.vias ? dp.viaTo : null;
    this.host.commit('Route Track', (ops) => {
      [dropTiny(h.p), dropTiny(h.n)].forEach((pts, k) => {
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1]!;
          const b = pts[i]!;
          const prev = last[k];
          // 共線時延長上一段；往回落在上一段上（轉角內側的那條，16-N）時縮短上一段
          if (i === 1 && prev && Math.hypot(prev.b.x - a.x, prev.b.y - a.y) < 1e-6 && (collinear(prev.a, prev.b, b) || backOnto(prev.a, prev.b, b))) {
            ops.setEnd(prev.node, 'end', b);
            last[k] = { node: prev.node, a: prev.a, b };
            continue;
          }
          const node = ops.segment(a, b, width, dp.layer, dp.nets[k]);
          placed.push(node);
          last[k] = { node, a, b };
        }
      });
      if (viaTo && h.vias) h.vias.forEach((at, k) => placed.push(ops.via(at, v.diameter, v.drill, dp.nets[k], { type: 'through', layers: [dp.layer, viaTo] })));
    });
    dp.placed.push(...placed);
    if (dp.end) {
      this.dp = null;
      this.host.changed(true);
      this.host.finished?.();
      return true;
    }
    const pEnd = h.p[h.p.length - 1]!;
    const nEnd = h.n[h.n.length - 1]!;
    dp.anchor = { p: pEnd, n: nEnd, fan: 0 };
    dp.last = viaTo ? [null, null] : last;
    if (viaTo) {
      dp.layer = viaTo;
      dp.viaTo = null;
      this.host.showLayer(viaTo);
    }
    dp.cursor = { x: (pEnd.x + nEnd.x) / 2, y: (pEnd.y + nEnd.y) / 2 };
    dp.head = null;
    dp.diagonalFirst = null;
    dp.hits = [];
    const board = this.host.board();
    dp.rats = [new RouteRatsnest(board, dp.nets[0], [...dp.home, ...dp.placed]), new RouteRatsnest(board, dp.nets[1], [...dp.home, ...dp.placed])];
    this.host.changed(true);
    return false;
  }

  /**
   * 這一段的姿態不看滑鼠軌跡：沒勾 Use mouse path to set track posture，或從焊盤出發且勾了 Optimize pad connections
   * （rec-pcb52 x3、rec-pcb53 p1 先直；rec-pcb60 x3off 關掉後照軌跡先斜）。
   */
  private ignoreTrail(from: RouteItem | undefined): boolean {
    const st = this.host.settings();
    return !st.mousePosture || (from?.kind === 'pad' && st.optimizePads);
  }

  /** Free angle mode（只在 Highlight collisions 時有效）。 */
  private freeAngle(): boolean {
    const st = this.host.settings();
    return st.mode === 'highlight' && st.freeAngle;
  }

  /** Allow DRC violations（只在 Highlight collisions 時有效）。 */
  private allowViolations(): boolean {
    const st = this.host.settings();
    return st.mode === 'highlight' && st.allowViolations;
  }

  /** 最近一次繞行花的時間（ms，量測用）。 */
  lastWalkMs = 0;
  /** 最近一次推擠的結果（測試用）。 */
  lastShove: ShoveResult | null = null;
  private hiddenCache: { st: ShoveState; set: Set<object> } | null = null;

  /** 推擠中被推動的線與過孔原本的節點（底圖藏掉、改畫推過的位置）；沒有推動時 null。 */
  shovedNodes(): ReadonlySet<object> | null {
    const r = this.r;
    if (!r || this.host.settings().mode !== 'shove' || (!r.shove.lines.size && !r.shove.vias.size)) return null;
    if (this.hiddenCache?.st !== r.shove) this.hiddenCache = { st: r.shove, set: shoveHidden(r.shove) };
    return this.hiddenCache.set;
  }

  /** 這一段用的繞行器。 */
  private walker(r: Routing): Walker {
    const world = this.host.world();
    const width = this.width(r);
    const key = `${r.net}|${r.layer}|${width}|${r.placed.length}`;
    if (!r.walker || r.walker.world !== world || r.walker.key !== key) {
      const skip = this.skip(r);
      r.walker = { world, key, w: new Walker({ world, net: r.net, layer: r.layer, width, skip: (o) => skip.has(o.owner) }) };
    }
    return r.walker.w;
  }

  /** 轉角模式（Free angle mode 時不用）。 */
  private corner(): TrackCornerMode {
    return this.host.settings().corner ?? 'mitred45';
  }

  /**
   * 從這一段的起點到游標的線頭（r.segs 與 r.head）：照轉角模式的兩段（姿態），Free angle mode 是一條直線；Walk around 時
   * 繞過別的網路的物件（rec-pcb57、58）。弧形模式只在沒繞（原樣的兩段）時加弧；繞過的路徑不整理（rec-pcb61 warc）。
   * 90° 模式碰到障礙物時沒有線頭（w90、warc90）。
   */
  private route(r: Routing): void {
    r.blocked = false;
    const mode = this.corner();
    const posture = { diagonalFirst: r.tracer.diagonalFirst(), horizontalFirst: r.tracer.horizontalFirst(r.cursor) };
    let sharp: Vec2[];
    let walked = false;
    if (this.freeAngle()) sharp = r.anchor.x === r.cursor.x && r.anchor.y === r.cursor.y ? [r.anchor] : [r.anchor, r.cursor];
    else if (this.host.settings().mode === 'walkaround') {
      const t0 = performance.now();
      const w = this.walker(r);
      if (is90(mode)) {
        sharp = cornerPath(r.anchor, r.cursor, mode, posture);
        if (!sharp.every((p, i) => i === 0 || w.clear(sharp[i - 1]!, p))) {
          sharp = [r.anchor];
          r.blocked = true;
        }
      } else {
        const res = w.walkHead(r.anchor, r.cursor, posture.diagonalFirst, { smooth: !isRounded(mode) });
        sharp = res.path;
        r.blocked = res.blocked;
        const plain = cornerPath(r.anchor, sharp[sharp.length - 1]!, mode, posture);
        walked = plain.length !== sharp.length || plain.some((p, i) => Math.abs(p.x - sharp[i]!.x) > 1e-9 || Math.abs(p.y - sharp[i]!.y) > 1e-9);
      }
      this.lastWalkMs = performance.now() - t0;
    } else if (this.host.settings().mode === 'shove') {
      const t0 = performance.now();
      sharp = this.shoveRoute(r, mode, posture);
      const plain = cornerPath(r.anchor, sharp[sharp.length - 1]!, mode, posture);
      walked = plain.length !== sharp.length || plain.some((p, i) => Math.abs(p.x - sharp[i]!.x) > 1e-9 || Math.abs(p.y - sharp[i]!.y) > 1e-9);
      this.lastWalkMs = performance.now() - t0;
    } else sharp = cornerPath(r.anchor, r.cursor, mode, posture);
    r.segs = roundPath(sharp, isRounded(mode) && !walked && !this.freeAngle());
    r.head = segsPolyline(r.segs, r.anchor);
  }

  /** 這一段用的推擠器。 */
  private shover(r: Routing): { eng: ShoveEngine; stack: ShoveStack } {
    const world = this.host.world();
    const width = this.width(r);
    const st = this.host.settings();
    const key = `${r.net}|${r.layer}|${width}|${r.placed.length}|${st.shoveVias}`;
    if (!r.shover || r.shover.world !== world || r.shover.key !== key) {
      const skip = this.skip(r);
      const eng = new ShoveEngine({ board: this.host.board(), world, layer: r.layer, shoveVias: st.shoveVias, skip: (o) => skip.has(o.owner) });
      r.shover = { world, key, eng, stack: new ShoveStack(eng) };
      r.shove = EMPTY_SHOVE;
    }
    return r.shover;
  }

  /**
   * Shove（16-I，rec-pcb69、70）：線頭先繞過焊盤等推不動的東西（spad：從較短的下面繞），再推開碰到的走線與過孔（見
   * track-shove）。碰到不能推的過孔（Shove vias 關掉）時線頭像 Walk around 一樣繞過它與旁邊的東西（sviaoff）。
   */
  private shoveRoute(r: Routing, mode: TrackCornerMode, posture: { diagonalFirst: boolean; horizontalFirst: boolean }): Vec2[] {
    const width = this.width(r);
    const { eng, stack } = this.shover(r);
    const skip = this.skip(r);
    let head = cornerPath(r.anchor, r.cursor, mode, posture);
    if (!is90(mode)) {
      const solids = new Walker({ world: this.host.world(), net: r.net, layer: r.layer, width, skip: (o) => skip.has(o.owner) || o.okind === 'track' || o.okind === 'via' });
      const w = solids.walkHead(r.anchor, r.cursor, posture.diagonalFirst, { smooth: !isRounded(mode) });
      if (!w.stuck) {
        head = w.path;
        r.blocked = w.blocked;
      }
    }
    const h: ShoveHead = { pts: head, width, net: r.net };
    const base = stack.base(h);
    let res: ShoveResult = { state: base, ok: true };
    if (eng.headCollides(base, h)) {
      res = eng.shove(base, h);
      if (!res.ok && res.blocker === 'via' && !is90(mode)) {
        const all = new Walker({ world: eng.worldOf(base), net: r.net, layer: r.layer, width, skip: (o) => skip.has(o.owner) });
        const w = all.walkHead(r.anchor, r.cursor, posture.diagonalFirst, { smooth: !isRounded(mode) });
        if (!w.stuck) {
          head = w.path;
          r.blocked = w.blocked;
          const h2: ShoveHead = { pts: head, width, net: r.net };
          res = eng.headCollides(base, h2) ? eng.shove(base, h2) : { state: base, ok: true };
        }
      }
      if (res.ok) stack.push(res.state);
    }
    r.shove = res.ok ? res.state : base;
    r.shoveOk = res.ok;
    this.lastShove = res;
    return head;
  }

  /** Walk around：線頭停在障礙物或板框前面、到不了游標。 */
  get blocked(): boolean {
    return this.r?.blocked ?? false;
  }

  /** 重算線頭的碰撞：每一段走線在作用層、帶著的過孔在它跨過的每一層；同網路與這次放下的物件不算。 */
  private check(r: Routing): void {
    if (this.host.settings().mode === 'shove' && r.shoveOk && !r.viaTo) {
      r.hits = [];
      return;
    }
    const world = this.host.world();
    const skip = this.skip(r);
    const ignore = (o: Obstacle): boolean => skip.has(o.owner);
    const width = this.width(r);
    const out = new Map<SList, Collision>();
    const add = (cs: Collision[]): void => {
      for (const c of cs) if (!out.has(c.obstacle.owner)) out.set(c.obstacle.owner, c);
    };
    for (let i = 1; i < r.head.length; i++) add(world.segmentHits(r.head[i - 1]!, r.head[i]!, width, r.layer, r.net, ignore));
    if (r.viaTo) add(world.viaHits(r.head[r.head.length - 1]!, this.viaDims(r).diameter, this.viaSpan(r), r.net, ignore));
    r.hits = [...out.values()];
  }

  /** 線頭現在碰到的物件數（測試與狀態用）。 */
  get collisions(): readonly Collision[] {
    if (this.dp) return this.dp.hits;
    return this.r?.hits ?? [];
  }

  private skip(r: Routing): Set<object> {
    const s = new Set<object>(r.placed);
    if (r.start) s.add(itemKey(r.start));
    return s;
  }

  /** 游標移動（p 已吸附格點）。 */
  move(p: Vec2): void {
    if (this.dp) return this.dpMove(p);
    this.headTo(p, true);
  }

  /** 線頭拉到 p；trail：p 算進決定姿態的滑鼠軌跡（Attempt Finish 拉到目標時不算）。 */
  private headTo(p: Vec2, trail: boolean): void {
    const r = this.r;
    if (!r) return;
    const snapped = r.net ? routeSnap(this.host.board(), p, r.layer, r.net, this.skip(r)) : { at: this.host.settings().mode === 'shove' ? snapOtherNet(this.host.board(), p, r.layer, this.skip(r)) : p };
    if (trail) r.tracer.add(p, this.host.postureRadius());
    r.cursor = snapped.at;
    this.route(r);
    this.check(r);
    this.host.changed(false);
  }

  /**
   * 點擊：固定到游標為止的段（Fix all segments on click；沒勾時只固定第一段）；落在同網路的物件上時完成。
   */
  click(p: Vec2): void {
    if (this.dp) {
      this.dpMove(p);
      this.dpFix();
      return;
    }
    if (!this.r) return;
    this.move(p);
    this.fix();
  }

  /** 固定目前的線頭（點擊、Attempt Finish）；落在目標上、這條完成時回傳 true。 */
  private fix(): boolean {
    const r = this.r;
    if (!r) return false;
    // 90° 模式繞不過去時沒有線頭，點擊不放任何東西（rec-pcb61 w90）
    if (!r.segs.length && (!r.viaTo || r.blocked)) return false;
    // 碰到別的網路時不固定（rec-pcb56 hlpad、hltrk：存檔沒有新的走線）；Allow DRC violations 時照放（hlallow）
    if (r.hits.length && !this.allowViolations()) return false;
    const fixAll = this.host.settings().fixAllOnClick;
    const segs = fixAll || r.segs.length <= 1 ? r.segs : r.segs.slice(0, 1);
    const end = segs.length ? segs[segs.length - 1]!.b : r.anchor;
    const board = this.host.board();
    const viaTo = fixAll || segs === r.segs ? r.viaTo : null;
    const span = viaTo ? this.viaSpan(r) : [r.layer];
    const target = routeTarget(board, end, span, r.net, this.skip(r));
    const width = this.width(r);
    const via = this.viaDims(r);
    const viaSpec: ViaSpec = { type: r.viaType, layers: [r.layer, viaTo ?? r.layer] };
    const placed: SList[] = [];
    const shoved = this.host.settings().mode === 'shove' ? r.shove : EMPTY_SHOVE;
    const before: Step = { anchor: r.anchor, anchorLayers: r.anchorLayers, layer: r.layer, diagonal: r.lastDiagonal, placed: r.placed.length };
    this.host.commit('Route Track', (ops) => {
      const split = (node: SList, at: Vec2): void => {
        const t = board.tracks.find((x) => x.node === node);
        if (!t) return;
        ops.setEnd(node, 'end', at);
        placed.push(ops.segment(at, t.end, t.width, t.layer, t.net ?? ''));
      };
      if (r.splitStart) {
        split(r.splitStart, r.anchor);
        r.splitStart = null;
      }
      const redundant = this.host.settings().removeRedundant;
      segs.forEach(({ a, b, mid }, i) => {
        if (mid) return void placed.push(ops.arc(a, mid, b, width, r.layer, r.net));
        // 終點落在同網路走線的端點、接在同一條線上：新的段延長到那條的另一端、拿掉那條（rec-pcb64 ctrle：Ctrl+E 從 J1.1 佈回
        // 已固定的 93→100 的端點，存成一條 110→93）
        const em = i === segs.length - 1 && redundant && target?.kind === 'track' && target.endpoint ? mergeTarget(board, b, a, r.layer, width, r.net) : undefined;
        const tail = em && target?.kind === 'track' && em.node === target.track.node ? em : undefined;
        if (tail) ops.remove(tail.node);
        const bEnd = tail ? (Math.hypot(tail.start.x - b.x, tail.start.y - b.y) < 1e-6 ? tail.end : tail.start) : b;
        const m = i === 0 && redundant ? mergeTarget(board, a, b, r.layer, width, r.net) : undefined;
        // 和這次放的段合併；從既有走線的端點接著佈時也和那條合併（rec-pcb62 wauto：存成一條 96→104）
        const fromStart = r.start?.kind === 'track' && r.start.endpoint && r.start.track.node === m?.node;
        if (m && (r.placed.includes(m.node) || fromStart)) ops.setEnd(m.node, Math.hypot(m.end.x - a.x, m.end.y - a.y) < 1e-6 ? 'end' : 'start', bEnd);
        else placed.push(ops.segment(a, bEnd, width, r.layer, r.net));
      });
      // 終點在同網路走線的中間：切斷那條走線（推定，與過孔放在走線上相同，rec-pcb52 via2）
      if (target?.kind === 'track' && !target.endpoint) split(target.track.node, end);
      if (viaTo) placed.push(ops.via(end, via.diameter, via.drill, r.net, viaSpec));
      // Shove：推開的線與過孔一起寫回（rec-pcb69 sw0）
      if (shoved.lines.size || shoved.vias.size) applyShove(ops, shoved);
    });
    r.placed.push(...placed);
    r.steps.push(before);
    const last = segs.length ? endsDiagonal(segs[segs.length - 1]!) : r.lastDiagonal;
    r.lastDiagonal = last;
    r.anchor = end;
    r.anchorLayers = span;
    if (viaTo) {
      r.layer = viaTo;
      r.viaTo = null;
      r.viaType = 'through';
      this.host.showLayer(viaTo);
    }
    if (target) {
      this.r = null;
      this.host.changed(true);
      this.host.finished?.();
      return true;
    }
    r.cursor = end;
    r.segs = [];
    r.head = [end];
    r.hits = [];
    r.blocked = false;
    r.shover = null;
    r.shove = EMPTY_SHOVE;
    r.shoveOk = true;
    r.tracer.reset(end, last ?? false, !this.host.settings().mousePosture);
    r.rats = new RouteRatsnest(this.host.board(), r.net, [...this.skip(r)]);
    this.host.changed(true);
    return false;
  }

  /** Finish（End、右鍵選單）：像在游標處雙擊，固定到游標後結束（推定，沒有錄到）。 */
  finishHere(): void {
    const at = this.dp?.cursor ?? this.r?.cursor;
    if (!at) return;
    this.click(at);
    this.finish();
  }

  /** 雙擊：固定後結束（rec-pcb52 x4：線頭懸空）。 */
  finish(): void {
    if (!this.r && !this.dp) return;
    this.r = null;
    this.dp = null;
    this.host.changed(true);
    this.host.finished?.();
  }

  /** 飛線另一端：線頭到最近、還沒接上的同網路錨點（沒有＝這個網路都接好了）。 */
  private ratsTarget(r: Routing): Vec2 | undefined {
    return r.rats.nearest(r.head[r.head.length - 1]!);
  }

  /**
   * Route Selected（Shift+X）與 Route Selected From Other End（Shift+E），rec-pcb64：從焊盤中心開始，線頭等游標動了才畫
   * （rspad、rsfp）；From Other End 從這個焊盤的飛線另一端開始，游標跳到這個焊盤、線頭立刻拉過來（rsend、rsendfp）。
   * 焊盤沒有網路或已經接好時回傳 false（推定：沒有錄到，主程式跳過它）。
   */
  beginSelected(p: Vec2, fromEnd: boolean): boolean {
    const board = this.host.board();
    const s = routeStart(board, p, this.host.activeLayer());
    if (!s.item || !s.net) return false;
    const to = new RouteRatsnest(board, s.net, [itemKey(s.item)]).nearest(s.at);
    if (!to) return false;
    if (!fromEnd) {
      this.begin(s.at);
      return true;
    }
    this.begin(to);
    this.host.warp?.(s.at);
    this.move(s.at);
    return true;
  }

  /**
   * Ctrl+E（Route From Other End，rec-pcb64 ctrle、ctrle0）：丟掉沒固定的線頭，從飛線另一端（線頭到最近、還沒接上的錨點）
   * 重新開始，線頭立刻拉到游標（游標不動）；已固定的段留著，之後佈回它的端點時合併成一條（ctrle）。
   */
  continueFromEnd(): void {
    const r = this.r;
    if (!r) return;
    const to = this.ratsTarget(r);
    if (!to) return;
    const cursor = r.cursor;
    this.r = null;
    this.begin(to);
    this.move(cursor);
  }

  /**
   * F（Attempt Finish，rec-pcb64）：線頭照目前的模式（Walk around 時繞行）拉到飛線另一端；到得了、在這一層落在目標上、
   * 沒有碰撞時像點在那裡一樣固定並完成（fin、fin2、finmid、fin0；姿態照這一段的滑鼠軌跡，從焊盤出發是先直）。否則線頭
   * 照樣畫到目標、游標跳過去，還在佈線，什麼都沒放（fin3：目標 B1 在 B 面）。回傳是否完成。
   */
  attemptFinish(): boolean {
    const r = this.r;
    if (!r) return false;
    const to = this.ratsTarget(r);
    if (!to) return false;
    this.headTo(to, false);
    const end = r.head[r.head.length - 1]!;
    const reached = Math.hypot(end.x - to.x, end.y - to.y) < 1e-6 && !!routeTarget(this.host.board(), end, [r.layer], r.net, this.skip(r));
    if (!reached || r.blocked || (r.hits.length && !this.allowViolations())) {
      this.host.warp?.(to);
      this.host.changed(true);
      return false;
    }
    return this.fix();
  }

  /** Esc：丟掉沒固定的部分、結束這條（還在工具裡）。沒有在佈線時回傳 false（主程式離開工具）。 */
  cancel(): boolean {
    if (!this.r && !this.dp) return false;
    this.r = null;
    this.dp = null;
    this.host.changed(true);
    return true;
  }

  /** 離開工具：沒固定的部分丟掉。 */
  stop(): void {
    this.r = null;
    this.dp = null;
  }

  /** / （Switch Track Posture）；弧形模式下沒有作用（rec-pcb61 a45p：按 / 之後存下來的和 a45 相同，推定）。 */
  togglePosture(): void {
    const dp = this.dp;
    if (dp) {
      dp.diagonalFirst = !(dp.diagonalFirst ?? (dp.head ? !dp.head.lastDiagonal : false));
      return this.dpMove(dp.cursor);
    }
    const r = this.r;
    if (!r || isRounded(this.corner())) return;
    r.tracer.toggle(is90(this.corner()), r.cursor);
    this.route(r);
    this.check(r);
    this.host.changed(true);
  }

  /** 轉角模式換了（Ctrl+W 等）：線頭照新的模式重畫。 */
  cornerChanged(): void {
    if (this.dp) return this.dpMove(this.dp.cursor);
    const r = this.r;
    if (!r) return;
    this.route(r);
    this.check(r);
    this.host.changed(true);
  }

  /**
   * V（Place Through Via）、Alt+Shift+V（Place Blind/Buried Via）、Ctrl+V（Place Microvia）：線頭帶一個過孔，放下後換到
   * 目標層（viaTarget）；工具列的層要等放下才換（rec-pcb54 x6-via、rec-pcb63 blind-v）。已經帶著過孔時，按哪一種都是取消
   * （rec-pcb63 vtwice：V 兩下；vthenb：V 之後 Alt+Shift+V，都沒有過孔）。
   */
  toggleVia(type: ViaType = 'through'): void {
    const dp = this.dp;
    if (dp) {
      // 差分對只放通孔（推定）
      dp.viaTo = dp.viaTo ? null : this.viaTarget(dp.layer, 'through');
      this.dpMove(dp.cursor);
      this.host.changed(true);
      return;
    }
    const r = this.r;
    if (!r) return;
    if (r.viaTo) {
      r.viaTo = null;
      r.viaType = 'through';
    } else {
      r.viaTo = this.viaTarget(r.layer, type);
      r.viaType = type;
    }
    this.check(r);
    this.host.changed(true);
  }

  /**
   * Select Layer and Place … Via（<、Alt+<、右鍵）：對話框選的層（rec-pcb63 selc、selbc、selmc）。通孔選目前這一層時也放
   * 過孔、留在這一層（selsame）；工具列的層要等放下才換。
   */
  placeViaTo(layer: string, type: ViaType): void {
    const r = this.r;
    if (!r) return;
    r.viaTo = layer;
    r.viaType = type;
    this.check(r);
    this.host.changed(true);
  }

  /** 帶著的過孔（主程式畫工具列與測試用）。 */
  get pendingVia(): { to: string; type: ViaType } | null {
    if (this.dp) return this.dp.viaTo ? { to: this.dp.viaTo, type: 'through' } : null;
    return this.r?.viaTo ? { to: this.r.viaTo, type: this.r.viaType } : null;
  }

  /** 佈線中的層（帶著過孔時是放下前的層）。 */
  get layer(): string | null {
    return this.dp?.layer ?? this.r?.layer ?? null;
  }

  /**
   * 佈線中換層（PgUp／PgDn、+／−、層下拉）：這一段的起點到得了那一層時整段換層、不打孔（rec-pcb53 lay：空白處開始按
   * PgDn，兩段都在 B.Cu；rec-pcb63 plusr、pgr：起點是剛放的通孔時也一樣）；否則線頭帶一個通孔到那一層（plusr 第三下、
   * sixr）。換回目前這一層時取消帶著的過孔（推定）。
   */
  switchLayer(layer: string): void {
    const r = this.r;
    if (!r) return;
    r.viaType = 'through';
    if (layer === r.layer) r.viaTo = null;
    else if (r.anchorLayers.includes(layer)) {
      r.layer = layer;
      r.viaTo = null;
    } else r.viaTo = layer;
    this.check(r);
    // 工具列的層立刻換（rec-pcb54 pg-pgdn：SMD 起點按 PgDn，線頭帶著過孔、層下拉已是 B.Cu；按 V 時要等放下才換，x6-via）
    this.host.showLayer(layer);
    this.host.changed(true);
  }

  /** Backspace（Undo Last Segment）：拿掉上一次固定的段，回到那時的起點；沒有固定的段時結束這條（推定）。 */
  undoLast(): void {
    const r = this.r;
    if (!r) return;
    const st = r.steps.pop();
    if (!st) {
      this.cancel();
      return;
    }
    this.host.undo();
    r.placed.length = st.placed;
    r.anchor = st.anchor;
    r.anchorLayers = st.anchorLayers;
    r.lastDiagonal = st.diagonal;
    if (st.layer !== r.layer) {
      r.layer = st.layer;
      this.host.showLayer(st.layer);
    }
    r.viaTo = null;
    r.viaType = 'through';
    r.tracer.reset(st.anchor, st.diagonal ?? false, this.ignoreTrail(r.steps.length ? undefined : r.start));
    this.route(r);
    r.rats = new RouteRatsnest(this.host.board(), r.net, [...this.skip(r)]);
    this.check(r);
    this.host.changed(true);
  }

  /** 畫面上要畫的東西。 */
  preview(): RoutePreview | null {
    if (this.dp) return this.dpPreview(this.dp);
    const r = this.r;
    if (!r) return null;
    const end = r.head[r.head.length - 1]!;
    const v = this.viaDims(r);
    const to = r.rats.nearest(end);
    return {
      net: r.net,
      layer: r.layer,
      width: this.width(r),
      clearance: r.rules.clearance,
      head: r.head,
      via: r.viaTo ? { at: end, size: v.diameter, drill: v.drill } : null,
      ratsTo: to ? { from: end, to } : null,
      placed: r.placed,
      hits: r.hits.map((h) => ({ pieces: this.host.world().piecesOf(h.obstacle.owner, h.obstacle.layer), need: h.need })),
      ...(this.shovedNodes()
        ? {
            shoved: {
              lines: [...r.shove.lines].map(([l, pts]) => ({ pts, width: l.width, layer: l.layer, net: l.net })),
              vias: [...r.shove.vias].map(([v, at]) => ({ at, size: v.size, drill: v.drill })),
              hidden: this.shovedNodes()!,
              clearance: r.rules.clearance,
            },
          }
        : {}),
    };
  }

  /**
   * 訊息面板（rec-pcb52 x1-mid、rec-pcb53 各 *-end、rec-pcb54）：有網路時 Min Clearance 是類別的間距，來源是
   * 「(from netclass 'X')」，專案檔沒有寫類別（`{}`）時是「(from )」；沒有網路時是 0.0000 mm「(from board minimum clearance)」。
   * KiCad 的 Min Clearance 有時是別的值（rec-pcb54 bk-mid 顯示 0.3000、B.Cu 上的空白走線 0.2000），沒有跟；rec-pcb55 clr 的
   * 線頭滑到 Power 焊盤前面（間距帶沒碰到它的外框）仍是 0.2000，所以不是「靠近」就變，原因待 16-B 量。
   */
  private dpPreview(dp: DpRouting): RoutePreview {
    const h = dp.head;
    const v = this.dpViaDims(dp);
    const pHead = h?.p ?? [dp.anchor.p];
    const nHead = h?.n ?? [dp.anchor.n];
    const pEnd = pHead[pHead.length - 1]!;
    const nEnd = nHead[nHead.length - 1]!;
    const tp = dp.rats[0].nearest(pEnd);
    const tn = dp.rats[1].nearest(nEnd);
    const via = (k: 0 | 1): { at: Vec2; size: number; drill: number } | null => (h?.vias && dp.viaTo ? { at: h.vias[k], size: v.diameter, drill: v.drill } : null);
    return {
      net: dp.nets[0],
      layer: dp.layer,
      width: this.dpWidth(dp).width,
      clearance: dp.rules.clearance,
      head: pHead,
      via: via(0),
      ratsTo: tp ? { from: pEnd, to: tp } : null,
      placed: dp.placed,
      hits: dp.hits.map((c) => ({ pieces: this.host.world().piecesOf(c.obstacle.owner, c.obstacle.layer), need: c.need })),
      pair: { net: dp.nets[1], head: nHead, via: via(1), ratsTo: tn ? { from: nEnd, to: tn } : null },
    };
  }

  /** 差分對的訊息面板（rec-pcb71 d0-mid、dhs-mid）。 */
  private dpMessage(dp: DpRouting): [string, string][] {
    const w = this.dpWidth(dp);
    const cls = dp.rules.defined ? `(from netclass '${dp.rules.netclass}')` : '(from )';
    return [
      [`Routing Diff Pair: ${dp.nets[0]}, ${dp.nets[1]}`, `Resolved Netclass: ${dp.rules.netclass}`],
      ['Corner Style', CORNER_TEXT[this.corner()]],
      ['Mode', MODE_TEXT[this.host.settings().mode]],
      [`Track Width: ${f4(w.width)}`, w.from],
      [`Min Clearance: ${f4(dp.rules.clearance)}`, cls],
      [`Diff Pair Gap: ${f4(this.dpGap(dp).gap)}`, this.dpGap(dp).from],
    ];
  }

  message(): [string, string][] {
    if (this.dp) return this.dpMessage(this.dp);
    const r = this.r;
    if (!r) return [];
    const w = this.widthOf(r);
    const from = r.rules.defined ? `(from netclass '${r.rules.netclass}')` : '(from )';
    return [
      [`Routing Track: ${r.net}`, `Resolved Netclass: ${r.rules.netclass}`],
      ['Corner Style', this.freeAngle() ? 'Free-angle' : CORNER_TEXT[this.corner()]],
      ['Mode', MODE_TEXT[this.host.settings().mode]],
      [`Track Width: ${f4(w.width)}`, w.from],
      // 沒有網路但從既有走線開始時也是類別的間距（rec-pcb62 wauto-1：0.2000 (from netclass 'Default')）
      r.net || r.start?.kind === 'track' ? [`Min Clearance: ${f4(r.rules.clearance)}`, from] : [`Min Clearance: ${f4(0)}`, '(from board minimum clearance)'],
    ];
  }
}

/** 段的結尾是斜的嗎（點擊後下一段的預設姿態，15-I）：弧看結尾的切線方向。 */
function endsDiagonal(s: HeadSeg): boolean {
  if (!s.mid) return isDiagonal(s.a, s.b);
  const g = arcGeometry({ start: s.a, mid: s.mid, end: s.b });
  let tx = -(s.b.y - g.center.y);
  let ty = s.b.x - g.center.x;
  if (tx * (s.b.x - s.mid.x) + ty * (s.b.y - s.mid.y) < 0) {
    tx = -tx;
    ty = -ty;
  }
  const l = Math.hypot(tx, ty) || 1;
  return Math.abs(tx / l) > 0.1 && Math.abs(ty / l) > 0.1;
}

/**
 * 佈線中線頭的顏色：層色調飽和、調亮（F.Cu (200,52,52) → (224,22,25)、B.Cu (77,127,196) → (20,108,229)，
 * rec-pcb53 f1-end、lay-pgdn 量到的；兩者都是 HSV 的 S≈0.9、V≈0.88–0.9）。
 */
export function routeHeadColor(hex: string, v = 0.885): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = [1, 2, 3].map((i) => Number.parseInt(m[i]!, 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 1e-6) return hex;
  const s = 0.905;
  const lo = v * (1 - s);
  const k = (c: number): number => Math.round((lo + ((c - min) / (max - min)) * (v - lo)) * 255);
  return `#${[k(r), k(g), k(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** 線頭的間距外框 rgba(81,81,81,0.8)；已固定的段與帶著的過孔 rgba(101,101,101,0.5)（rec-pcb52 x1-mid、x3-fixed、x6-via）。 */
export const HEAD_HALO = 'rgba(81, 81, 81, 0.8)';
export const FIXED_HALO = 'rgba(101, 101, 101, 0.5)';
/** 碰撞的物件（rec-pcb56 hlpad-mid、hltrk-mid：(0,255,0)，外圍是要求的間距，顏色同 FIXED_HALO）。 */
export const COLLISION_COLOR = '#00ff00';

/** 一個障礙物片段（點、膠囊或多邊形，外擴 r＋grow）的外形。 */
function piecePath(c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, o: Obstacle, grow: number, fill: string): void {
  const r = o.r + grow;
  c.fillStyle = fill;
  c.strokeStyle = fill;
  if (o.pts.length === 1) {
    const p = o.pts[0]!;
    c.beginPath();
    c.arc(p.x, p.y, Math.max(r, 0), 0, Math.PI * 2);
    c.fill();
    return;
  }
  c.beginPath();
  o.pts.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  if (o.pts.length >= 3) {
    c.closePath();
    c.fill();
  }
  if (r > 0) {
    c.lineWidth = 2 * r;
    c.stroke();
  }
}

let haloCanvas: OffscreenCanvas | null = null;

/**
 * 碰撞物件的間距外框：KiCad 的外框之間不會疊色，和線頭外框重疊的地方只看得到線頭外框（hlpad-mid 的 P1 左下：
 * (68,70,73)，就是線頭外框疊在背景上）。先在另一張畫布上以不透明的灰畫出全部外框、挖掉線頭外框的範圍，再以 50% 疊上去。
 */
function drawHitHalos(c: CanvasRenderingContext2D, pv: RoutePreview): void {
  if (!pv.hits.length) return;
  const { width: w, height: h } = c.canvas;
  if (typeof OffscreenCanvas === 'undefined' || !w || !h) {
    for (const x of pv.hits) for (const pc of x.pieces) piecePath(c, pc, x.need, FIXED_HALO);
    return;
  }
  if (!haloCanvas || haloCanvas.width !== w || haloCanvas.height !== h) haloCanvas = new OffscreenCanvas(w, h);
  const oc = haloCanvas.getContext('2d');
  if (!oc) return;
  oc.setTransform(1, 0, 0, 1, 0, 0);
  oc.clearRect(0, 0, w, h);
  oc.setTransform(c.getTransform());
  oc.lineCap = 'round';
  oc.lineJoin = 'round';
  for (const x of pv.hits) for (const pc of x.pieces) piecePath(oc, pc, x.need, 'rgb(101, 101, 101)');
  if (pv.head.length >= 2) {
    oc.globalCompositeOperation = 'destination-out';
    oc.strokeStyle = '#000';
    oc.lineWidth = pv.width + 2 * pv.clearance;
    oc.beginPath();
    pv.head.forEach((p, i) => (i === 0 ? oc.moveTo(p.x, p.y) : oc.lineTo(p.x, p.y)));
    oc.stroke();
    oc.globalCompositeOperation = 'source-over';
  }
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 0.5;
  c.drawImage(haloCanvas, 0, 0);
  c.restore();
}

/**
 * 推擠中被推動的線與過孔（16-I，rec-pcb69 swmid-mid）：間距外框 (59,64,71)＝FIXED_HALO 疊背景、線本身 (174,59,63)，
 * 和已固定的段同一種畫法（層色 80%，算出來 (172,54,56)）；原本的位置在底圖藏掉。
 */
function drawShoved(
  c: CanvasRenderingContext2D,
  sh: NonNullable<RoutePreview['shoved']>,
  o: { layerColor: (layer: string) => string; viaColor: string },
): void {
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const path = (pts: readonly Vec2[]): void => {
    c.beginPath();
    pts.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  };
  c.strokeStyle = FIXED_HALO;
  for (const l of sh.lines) {
    c.lineWidth = l.width + 2 * sh.clearance;
    path(l.pts);
    c.stroke();
  }
  c.fillStyle = FIXED_HALO;
  for (const v of sh.vias) {
    c.beginPath();
    c.arc(v.at.x, v.at.y, v.size / 2 + sh.clearance, 0, Math.PI * 2);
    c.arc(v.at.x, v.at.y, v.size / 2, 0, Math.PI * 2, true);
    c.fill();
  }
  c.globalAlpha = 0.8;
  for (const l of sh.lines) {
    c.strokeStyle = o.layerColor(l.layer);
    c.lineWidth = l.width;
    path(l.pts);
    c.stroke();
  }
  c.fillStyle = o.viaColor;
  for (const v of sh.vias) {
    c.beginPath();
    c.arc(v.at.x, v.at.y, v.size / 2, 0, Math.PI * 2);
    c.arc(v.at.x, v.at.y, v.drill / 2, 0, Math.PI * 2, true);
    c.fill();
  }
  c.restore();
}

/** 在世界座標的畫布上畫佈線中的線頭、已固定的段、帶著的過孔與飛線。 */
export function drawRoutePreview(
  c: CanvasRenderingContext2D,
  pv: RoutePreview,
  scale: number,
  o: { layerColor: (layer: string) => string; viaColor: string; ratsColor: string; placedSegments: { a: Vec2; b: Vec2; mid?: Vec2; width: number; layer: string }[] },
): void {
  const path = (pts: readonly Vec2[]): void => {
    c.beginPath();
    pts.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  };
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // 這次已固定的段：較淡的外框＋層色
  for (const s of o.placedSegments) {
    c.globalAlpha = 1;
    c.strokeStyle = FIXED_HALO;
    c.lineWidth = s.width + 2 * pv.clearance;
    path(s.mid ? arcToPolyline({ start: s.a, mid: s.mid, end: s.b }, 0.001) : [s.a, s.b]);
    c.stroke();
  }
  for (const s of o.placedSegments) {
    c.globalAlpha = 0.8;
    c.strokeStyle = o.layerColor(s.layer);
    c.lineWidth = s.width;
    path(s.mid ? arcToPolyline({ start: s.a, mid: s.mid, end: s.b }, 0.001) : [s.a, s.b]);
    c.stroke();
  }
  c.globalAlpha = 1;
  if (pv.shoved) drawShoved(c, pv.shoved, o);
  // 碰到的物件：要求的間距外框在線頭的外框底下，亮綠色的本體蓋在線頭外框上、線頭本體底下（hlpad-mid、hltrk-mid）
  drawHitHalos(c, pv);
  // 差分對（16-J）：兩條線頭、兩個過孔、兩條飛線，畫法和單線一樣
  const heads = pv.pair ? [pv.head, pv.pair.head] : [pv.head];
  // 兩條的外框是同一條路徑描一次：重疊的地方不會疊兩次半透明（rec-pcb71 d0-mid：兩線之間也是 (68,70,73)）
  const haloPath = (): void => {
    c.beginPath();
    for (const h of heads) if (h.length >= 2) h.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  };
  if (heads.some((h) => h.length >= 2)) {
    c.strokeStyle = HEAD_HALO;
    c.lineWidth = pv.width + 2 * pv.clearance;
    haloPath();
    c.stroke();
  }
  for (const h of pv.hits) for (const pc of h.pieces) piecePath(c, pc, 0, COLLISION_COLOR);
  for (const h of heads) {
    if (h.length < 2) continue;
    c.strokeStyle = routeHeadColor(o.layerColor(pv.layer));
    c.lineWidth = pv.width;
    path(h);
    c.stroke();
  }
  for (const via of [pv.via, pv.pair?.via]) {
    if (!via) continue;
    const { at, size, drill } = via;
    c.fillStyle = FIXED_HALO;
    c.beginPath();
    c.arc(at.x, at.y, size / 2 + pv.clearance, 0, Math.PI * 2);
    c.arc(at.x, at.y, size / 2, 0, Math.PI * 2, true);
    c.fill();
    // 過孔環：過孔色 55%，孔是空的（看得到底下的線頭）
    c.globalAlpha = 0.55;
    c.fillStyle = o.viaColor;
    c.beginPath();
    c.arc(at.x, at.y, size / 2, 0, Math.PI * 2);
    c.arc(at.x, at.y, drill / 2, 0, Math.PI * 2, true);
    c.fill();
    c.globalAlpha = 1;
  }
  for (const r of [pv.ratsTo, pv.pair?.ratsTo]) {
    if (!r) continue;
    c.strokeStyle = o.ratsColor;
    c.globalAlpha = 0.78;
    c.lineWidth = 1 / scale;
    path([r.from, r.to]);
    c.stroke();
  }
  c.restore();
}

/** c 在 a→b 這一段上、a 與 b 之間（往回走）。 */
function backOnto(a: Vec2, b: Vec2, c: Vec2): boolean {
  const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  // 座標取整到 nm，斜線上的外積有 1e-6 量級的誤差：用點到線的距離（< 5 nm）
  return Math.abs(cross) < 5e-6 * Math.hypot(b.x - a.x, b.y - a.y) && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0 && (b.x - a.x) * (c.x - a.x) + (b.y - a.y) * (c.y - a.y) > 0;
}

/** c 在 a→b 的延長線上（同方向）；和 backOnto 一樣容許 nm 取整的誤差（16-N：斜線原本判斷不出共線，多一個分段）。 */
function collinear(a: Vec2, b: Vec2, c: Vec2): boolean {
  const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  return Math.abs(cross) < 5e-6 * Math.hypot(b.x - a.x, b.y - a.y) && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) > 0;
}

/** 拿掉中間離前一點不到 10 nm 的點（偏移線的轉角與過孔那段各算一次，取整後差 1 nm，16-N）；兩端照原樣。 */
export function dropTiny(pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  pts.forEach((q, i) => {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(q.x - prev.x, q.y - prev.y) >= 1e-5) out.push(q);
    else if (i === pts.length - 1 && out.length > 1) out[out.length - 1] = q;
  });
  return out.length < 2 ? [...pts] : out;
}
